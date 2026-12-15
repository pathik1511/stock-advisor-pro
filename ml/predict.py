"""
Inference entry point — score every ticker with the trained model.

Usage
-----
    python predict.py                                          # uses best fold
    python predict.py --checkpoint checkpoints/fold_05/best.pt
    python predict.py --tickers ../data/sp500.txt --horizon 1m
    python predict.py --as-of 2026-04-23                       # backtest a date

Output
------
Writes `predictions/<YYYY-MM-DD>.json` with the schema:

    {
      "as_of": "2026-04-23",
      "horizon": "1m",
      "model_checkpoint": "checkpoints/fold_05/best.pt",
      "n_classes": 4,
      "class_labels": ["Strong Buy", "Buy", "Hold", "Avoid"],
      "predictions": {
        "AAPL": {
          "class": 1,
          "class_label": "Buy",
          "probs": [0.34, 0.41, 0.20, 0.05],
          "expected_return": 0.027,
          "confidence": 0.41
        },
        ...
      }
    }

This file is what the Electron app reads when "Neural mode" is on. The
JSON is intentionally simple — there's no protobuf or shared memory; the
ML side just dumps predictions to disk and the app picks them up.

Design notes
------------
* We score in eval mode with no_grad and run AMP autocast on CUDA — this
  matches training and gives a ~2x speedup on the 4070.
* Tickers without enough history (or with stale fundamentals) are
  skipped silently and reported in the summary, not crashed on.
* If multiple fold checkpoints exist and no `--checkpoint` is given, we
  pick the fold with the highest val accuracy from `fold_summary.json`.
"""
from __future__ import annotations

import argparse
import json
import logging
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from torch.cuda.amp import autocast
from tqdm import tqdm

from data.dataset import horizon_to_days
from data.features import (
    feature_dim, load_ticker, make_price_window, make_tabular,
)
from data.fetch import load_tickers
from models.transformer import ModelConfig, StockTransformer

log = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

CLASS_LABELS = ["Strong Buy", "Buy", "Hold", "Avoid"]


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--tickers", default="../data/sp500.txt")
    p.add_argument("--cache",   default="./cache")
    p.add_argument("--checkpoint", default=None,
                   help="Path to .pt checkpoint. If omitted, picks the best "
                        "fold from fold_summary.json.")
    p.add_argument("--checkpoints-root", default="./checkpoints")
    p.add_argument("--horizon", default="1m", choices=["1w", "1m", "1y", "5y"])
    p.add_argument("--seq-len", type=int, default=252)
    p.add_argument("--batch-size", type=int, default=128)
    p.add_argument("--as-of", default=None,
                   help="ISO date (YYYY-MM-DD) to score for. Defaults to the "
                        "latest date present in the SPY cache.")
    p.add_argument("--out-dir", default="./predictions")
    return p.parse_args()


def pick_best_checkpoint(args) -> Path:
    if args.checkpoint:
        return Path(args.checkpoint)
    summary_path = Path(args.checkpoints_root) / "fold_summary.json"
    if summary_path.exists():
        with summary_path.open() as f:
            summary = json.load(f)
        folds = summary.get("folds", [])
        if folds:
            best = max(folds, key=lambda f: f.get("best_acc", 0))
            ckpt = Path(best["fold_dir"]) / "best.pt"
            if ckpt.exists():
                log.info("Picked %s (val acc %.3f)", ckpt, best["best_acc"])
                return ckpt
    # Fallback: any best.pt under checkpoints/
    candidates = sorted(Path(args.checkpoints_root).glob("**/best.pt"))
    if not candidates:
        raise SystemExit(
            f"No checkpoint found under {args.checkpoints_root}. Train first."
        )
    log.info("Falling back to %s", candidates[-1])
    return candidates[-1]


def load_model(ckpt_path: Path, device) -> tuple[StockTransformer, ModelConfig]:
    sd = torch.load(ckpt_path, map_location=device)
    cfg_dict = sd.get("model_cfg")
    if cfg_dict is None:
        raise SystemExit(
            f"Checkpoint {ckpt_path} missing model_cfg — was it saved by an "
            "older version of train.py? Re-train with the current trainer."
        )
    cfg = ModelConfig(**cfg_dict)
    model = StockTransformer(cfg).to(device)
    model.load_state_dict(sd["model"])
    model.eval()
    return model, cfg


def determine_as_of(args) -> pd.Timestamp:
    if args.as_of:
        return pd.Timestamp(args.as_of)
    spy = load_ticker("SPY", Path(args.cache))
    if spy is None:
        raise SystemExit(
            "SPY not found in cache; pass --as-of explicitly or run data fetch."
        )
    spy_ohlcv, _ = spy
    return spy_ohlcv.index.max()


def build_inputs(symbols, args, as_of, cfg):
    """Compute features for every ticker we have data for at as_of.

    Two-pass: first collect per-ticker raw values needed for cross-sectional
    ranking (PE, ROE, momentum, vol, etc.), compute the percentile ranks
    across the full universe at this as_of, then assemble tabular vectors
    with the ranks attached. Doing it in one pass would force every ticker's
    ranks to be NaN until the very end of the loop.

    Returns
    -------
    valid : list[str]            symbols we could featurize
    skipped : dict[str, str]     symbols → reason
    prices_arr : (N, T, n_price) float32
    tab_arr    : (N, n_tab)      float32
    """
    from data.features import XS_RANK_KEYS, N_XS_RANK
    from data.dataset import _cross_sectional_value

    cache_dir = Path(args.cache)
    spy = load_ticker("SPY", cache_dir)
    if spy is None:
        raise SystemExit("SPY missing in cache")
    spy_ohlcv, _ = spy
    # fetch.py lowercases column names before writing parquet (rename(columns=str.lower)),
    # so the cached frame has 'close' not 'Close'. Tolerate either to avoid silent breakage
    # if the cache format ever shifts.
    close_col = "close" if "close" in spy_ohlcv.columns else "Close"
    spy_returns = spy_ohlcv[close_col].pct_change()
    spy_log_ret = pd.Series(np.log(spy_ohlcv[close_col].astype(float))).diff().dropna()

    # ---- Pass 1: load + compute raw cross-section values ----
    cache_entries: dict[str, tuple] = {}   # sym -> (ohlcv, fund, local_as_of)
    raw_xs: dict[str, dict[str, float]] = {}
    skipped: dict[str, str] = {}

    for sym in tqdm(symbols, desc="featurizing"):
        if sym == "SPY":
            continue
        loaded = load_ticker(sym, cache_dir)
        if loaded is None:
            skipped[sym] = "no cache"
            continue
        ohlcv, fundamentals = loaded
        if ohlcv.empty:
            skipped[sym] = "empty ohlcv"
            continue
        if as_of not in ohlcv.index:
            sub = ohlcv.loc[:as_of]
            if sub.empty:
                skipped[sym] = "no bars before as_of"
                continue
            local_as_of = sub.index[-1]
        else:
            local_as_of = as_of

        cache_entries[sym] = (ohlcv, fundamentals, local_as_of)
        v = _cross_sectional_value(sym, local_as_of, ohlcv, fundamentals, spy_log_ret)
        if v is not None:
            raw_xs[sym] = v

    # ---- Compute cross-sectional ranks across the universe ----
    xs_ranks: dict[str, np.ndarray] = {}
    if len(raw_xs) >= 8:
        rank_vecs = {key: pd.Series({s: v.get(key, np.nan)
                                     for s, v in raw_xs.items()})
                     for key in XS_RANK_KEYS}
        ranks_by_key: dict[str, pd.Series] = {}
        for key, ser in rank_vecs.items():
            valid_ser = ser.dropna()
            if len(valid_ser) < 4:
                ranks_by_key[key] = pd.Series(0.0, index=ser.index)
                continue
            r = valid_ser.rank(method="average")
            r = (r - 1) / (len(r) - 1)            # [0, 1]
            r = 2.0 * r - 1.0                     # [-1, 1]
            full = pd.Series(0.0, index=ser.index)
            full.loc[r.index] = r
            ranks_by_key[key] = full
        for sym in raw_xs.keys():
            xs_ranks[sym] = np.array(
                [float(ranks_by_key[k].get(sym, 0.0)) for k in XS_RANK_KEYS],
                dtype=np.float32,
            )

    # ---- Pass 2: featurize with ranks attached ----
    valid: list[str] = []
    prices_list = []
    tab_list = []
    for sym, (ohlcv, fundamentals, local_as_of) in cache_entries.items():
        try:
            pwin = make_price_window(ohlcv, local_as_of, cfg.seq_len)
        except Exception as e:
            skipped[sym] = f"price window error: {e}"
            continue
        if pwin is None:
            skipped[sym] = "insufficient price history"
            continue
        try:
            tab = make_tabular(ohlcv, fundamentals, local_as_of, spy_returns,
                               xs_ranks=xs_ranks.get(sym))
        except Exception as e:
            skipped[sym] = f"tabular error: {e}"
            continue
        valid.append(sym)
        prices_list.append(pwin.astype(np.float32))
        tab_list.append(tab.astype(np.float32))

    if not valid:
        return valid, skipped, None, None
    return valid, skipped, np.stack(prices_list), np.stack(tab_list)


@torch.no_grad()
def score_in_batches(model, prices_arr, tab_arr, device, batch_size: int):
    use_amp = device.type == "cuda"
    n = prices_arr.shape[0]
    all_probs = np.zeros((n, model.cfg.n_classes), dtype=np.float32)
    all_reg = np.zeros(n, dtype=np.float32)
    for lo in range(0, n, batch_size):
        hi = min(lo + batch_size, n)
        prices = torch.from_numpy(prices_arr[lo:hi]).to(device, non_blocking=True)
        tab = torch.from_numpy(tab_arr[lo:hi]).to(device, non_blocking=True)
        if use_amp:
            with autocast(dtype=torch.float16):
                cls_logits, reg_pred = model(prices, tab)
        else:
            cls_logits, reg_pred = model(prices, tab)
        probs = torch.softmax(cls_logits.float(), dim=-1)
        all_probs[lo:hi] = probs.cpu().numpy()
        all_reg[lo:hi] = reg_pred.float().cpu().numpy()
    return all_probs, all_reg


def main():
    args = parse_args()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    log.info("Device: %s", device)

    ckpt = pick_best_checkpoint(args)
    model, cfg = load_model(ckpt, device)
    log.info("Loaded model: seq_len=%d d_model=%d n_tab=%d",
             cfg.seq_len, cfg.d_model, cfg.n_tabular)
    if cfg.n_tabular != feature_dim():
        log.warning(
            "Checkpoint expects n_tab=%d but current feature_dim()=%d. "
            "Features may have changed since training — predictions could be "
            "miscalibrated.", cfg.n_tabular, feature_dim(),
        )

    symbols = load_tickers(Path(args.tickers))
    as_of = determine_as_of(args)
    log.info("Scoring %d symbols as of %s", len(symbols), as_of.date())

    valid, skipped, prices_arr, tab_arr = build_inputs(symbols, args, as_of, cfg)
    log.info("Featurized %d / %d symbols (%d skipped)",
             len(valid), len(symbols), len(skipped))
    if not valid:
        raise SystemExit("Nothing to score; check cache and --as-of.")

    probs, reg = score_in_batches(
        model, prices_arr, tab_arr, device, args.batch_size,
    )

    # Build predictions dict.
    predictions = {}
    for i, sym in enumerate(valid):
        cls_idx = int(probs[i].argmax())
        predictions[sym] = {
            "class": cls_idx,
            "class_label": CLASS_LABELS[cls_idx],
            "probs": [round(float(p), 4) for p in probs[i]],
            "expected_return": round(float(reg[i]), 4),
            "confidence": round(float(probs[i, cls_idx]), 4),
        }

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{as_of.date().isoformat()}.json"
    payload = {
        "as_of": as_of.date().isoformat(),
        "horizon": args.horizon,
        "horizon_days": horizon_to_days(args.horizon),
        "model_checkpoint": str(ckpt),
        "n_classes": cfg.n_classes,
        "class_labels": CLASS_LABELS,
        "n_scored": len(valid),
        "n_skipped": len(skipped),
        "generated_at": datetime.utcnow().isoformat() + "Z",
        "predictions": predictions,
    }
    with out_path.open("w") as f:
        json.dump(payload, f, indent=2)
    log.info("Wrote %s (%d predictions)", out_path, len(predictions))

    # Also write a "latest.json" pointer for convenience.
    latest_path = out_dir / "latest.json"
    with latest_path.open("w") as f:
        json.dump(payload, f, indent=2)
    log.info("Wrote %s", latest_path)

    # Sanity summary
    by_class = pd.Series([p["class_label"] for p in predictions.values()]).value_counts()
    log.info("Class distribution:\n%s", by_class.to_string())


if __name__ == "__main__":
    main()
