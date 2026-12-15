"""
Training entry point for the neural recommendation model.

Usage
-----
    python train.py                                 # defaults
    python train.py --horizon 1m --epochs 50
    python train.py --tickers ../data/sp500.txt --cache ./cache
    python train.py --resume checkpoints/best.pt    # warm start

Default training schedule
-------------------------
1. Walk-forward split: train on 5 years, validate on next 6 months,
   slide forward by 6 months. Train one model per fold.
2. AdamW, lr=3e-4, weight decay 0.05, cosine schedule with 5% warmup.
3. Multi-task loss: 0.7 * cross-entropy + 0.3 * Huber(reg).
4. Mixed-precision (fp16) on CUDA. Gradient clip at 1.0.
5. Save best-by-IC checkpoint per fold (IC = ranking skill, the metric
   that actually matters for portfolio decisions). Mean IC + top-decile
   precision + long-short spread reported at the end.
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import os
import time
from contextlib import nullcontext
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.cuda.amp import GradScaler, autocast
from torch.utils.data import DataLoader, RandomSampler
from torch.utils.tensorboard import SummaryWriter
from tqdm import tqdm

from data.dataset import DatasetConfig, StockSampleDataset, horizon_to_days
from data.fetch import load_tickers
from data.features import feature_dim
from models.transformer import ModelConfig, StockTransformer
from utils.walk_forward import walk_forward_splits

log = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--tickers", default="../data/sp500.txt")
    p.add_argument("--cache",   default="./cache")
    p.add_argument("--horizon", default="1m", choices=["1w", "1m", "1y", "5y"])
    p.add_argument("--seq-len", type=int, default=252)
    # seq_len MUST be divisible by patch_size (PatchEmbed asserts this).
    # 252/14 = 18 patches. If you override --seq-len, override this too.
    p.add_argument("--patch-size", type=int, default=14)
    p.add_argument("--d-model", type=int, default=256)
    p.add_argument("--layers", type=int, default=4)
    p.add_argument("--heads", type=int, default=8)
    p.add_argument("--dropout", type=float, default=0.1)
    p.add_argument("--batch-size", type=int, default=256)
    p.add_argument("--epochs", type=int, default=30)
    p.add_argument("--lr", type=float, default=3e-4)
    p.add_argument("--weight-decay", type=float, default=0.05)
    p.add_argument("--w-cls", type=float, default=0.7)
    p.add_argument("--w-reg", type=float, default=0.3)
    p.add_argument("--num-workers", type=int, default=4)
    p.add_argument("--resume", default=None)
    p.add_argument("--folds", type=int, default=0,
                   help="Number of walk-forward folds (0 = all available)")
    p.add_argument("--out", default="./checkpoints")
    p.add_argument("--runs", default="./runs")
    return p.parse_args()


def build_loaders(symbols, args, train_lo, train_hi, val_lo, val_hi):
    cfg = DatasetConfig(
        cache_dir=Path(args.cache),
        seq_len=args.seq_len,
        horizon_days=horizon_to_days(args.horizon),
        sample_stride_days=5,
    )
    log.info("Building train dataset (%s..%s)", train_lo.date(), train_hi.date())
    train_ds = StockSampleDataset(symbols, cfg, train_lo, train_hi)
    log.info("Building val dataset (%s..%s)", val_lo.date(), val_hi.date())
    val_ds = StockSampleDataset(symbols, cfg, val_lo, val_hi)

    train_loader = DataLoader(
        train_ds, batch_size=args.batch_size, shuffle=True,
        num_workers=args.num_workers, pin_memory=True, drop_last=True,
    )
    val_loader = DataLoader(
        val_ds, batch_size=args.batch_size, shuffle=False,
        num_workers=args.num_workers, pin_memory=True,
    )
    return train_loader, val_loader, train_ds.tabular_dim


def cosine_lr(step: int, warmup: int, total: int, base_lr: float, min_lr: float = 1e-6):
    if step < warmup:
        return base_lr * step / max(1, warmup)
    progress = (step - warmup) / max(1, total - warmup)
    return min_lr + 0.5 * (base_lr - min_lr) * (1 + math.cos(math.pi * progress))


def _ranking_metrics(reg_pred: np.ndarray, reg_y: np.ndarray,
                     cls_y: np.ndarray) -> dict:
    """Compute IC + top-decile precision + long-short spread.

    Why these matter
    ----------------
    Quartile accuracy hides the only thing a portfolio actually cares about:
    "do my top picks beat my bottom picks?" Three metrics make this concrete:

    * IC (Information Coefficient): Spearman rank correlation between the
      model's predicted excess return and the actual excess return. Ranges
      [-1, 1]. Quant shops consider 0.03-0.05 a real edge; >0.05 is
      excellent. 0.0 = no signal. Negative = the model is anti-skilled
      (you'd make money flipping the sign).

    * top_decile_precision: of the model's top 10% picks (by predicted
      excess return), what fraction were actually in the true top quartile?
      Random would give 25% (since 25% of all stocks are in top quartile).
      Anything materially > 0.25 means the extreme predictions carry signal
      even if mid-rank predictions are noisy.

    * long_short_spread: mean actual excess return of the predicted top 10%
      minus the predicted bottom 10%. This is what a long/short portfolio
      built on these signals would have earned per period (in log-return
      units). Positive = the model orders stocks correctly at the extremes.
    """
    out = {"ic": 0.0, "top_decile_precision": 0.0, "long_short_spread": 0.0}
    n = len(reg_pred)
    if n < 20:
        return out
    # Spearman rank correlation = Pearson on ranks.
    pred_rank = pd.Series(reg_pred).rank(method="average").to_numpy()
    actual_rank = pd.Series(reg_y).rank(method="average").to_numpy()
    if pred_rank.std() > 0 and actual_rank.std() > 0:
        out["ic"] = float(np.corrcoef(pred_rank, actual_rank)[0, 1])
    # Top-decile precision: of the top 10% predictions, what fraction landed
    # in the true top quartile (cls_y == 0, since label 0 = top 25%)?
    k = max(1, n // 10)
    top_pred_idx = np.argpartition(-reg_pred, k - 1)[:k]
    out["top_decile_precision"] = float((cls_y[top_pred_idx] == 0).mean())
    # Long-short spread: mean(actual return of top 10% predicted) - mean(bottom 10%)
    bot_pred_idx = np.argpartition(reg_pred, k - 1)[:k]
    out["long_short_spread"] = float(reg_y[top_pred_idx].mean() - reg_y[bot_pred_idx].mean())
    return out


@torch.no_grad()
def evaluate(model, loader, device, args):
    model.eval()
    n = 0
    n_correct = 0
    loss_sum = 0.0
    cls_loss_sum = 0.0
    reg_loss_sum = 0.0
    reg_preds: list = []
    reg_ys: list = []
    cls_ys: list = []
    for prices, tabular, cls_y, reg_y in loader:
        prices = prices.to(device, non_blocking=True)
        tabular = tabular.to(device, non_blocking=True)
        cls_y = cls_y.to(device, non_blocking=True)
        reg_y = reg_y.to(device, non_blocking=True)
        cls_logits, reg_pred = model(prices, tabular)
        cls_loss = F.cross_entropy(cls_logits, cls_y)
        reg_loss = F.smooth_l1_loss(reg_pred, reg_y)
        loss = args.w_cls * cls_loss + args.w_reg * reg_loss
        bs = cls_y.size(0)
        loss_sum += loss.item() * bs
        cls_loss_sum += cls_loss.item() * bs
        reg_loss_sum += reg_loss.item() * bs
        n_correct += (cls_logits.argmax(dim=1) == cls_y).sum().item()
        n += bs
        reg_preds.append(reg_pred.float().cpu().numpy())
        reg_ys.append(reg_y.float().cpu().numpy())
        cls_ys.append(cls_y.cpu().numpy())
    rank = _ranking_metrics(
        np.concatenate(reg_preds) if reg_preds else np.empty(0),
        np.concatenate(reg_ys) if reg_ys else np.empty(0),
        np.concatenate(cls_ys) if cls_ys else np.empty(0, dtype=np.int64),
    )
    return {
        "loss": loss_sum / max(1, n),
        "cls_loss": cls_loss_sum / max(1, n),
        "reg_loss": reg_loss_sum / max(1, n),
        "accuracy": n_correct / max(1, n),
        "ic": rank["ic"],
        "top_decile_precision": rank["top_decile_precision"],
        "long_short_spread": rank["long_short_spread"],
        "n": n,
    }


def train_one_fold(symbols, args, fold_idx, split, out_root: Path, runs_root: Path):
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    log.info("Fold %d device: %s", fold_idx, device)
    if device.type == "cuda":
        log.info("CUDA: %s, %.1f GB",
                 torch.cuda.get_device_name(0),
                 torch.cuda.get_device_properties(0).total_memory / 1e9)

    train_loader, val_loader, n_tab = build_loaders(
        symbols, args, split.train_start, split.train_end,
        split.val_start, split.val_end,
    )
    if len(train_loader.dataset) == 0 or len(val_loader.dataset) == 0:
        log.warning("Fold %d has empty dataset, skipping", fold_idx)
        return None

    from data.features import N_PRICE_FEAT
    cfg = ModelConfig(
        seq_len=args.seq_len, patch_size=args.patch_size,
        n_price_feat=N_PRICE_FEAT, n_tabular=n_tab,
        d_model=args.d_model, nhead=args.heads, num_layers=args.layers,
        dropout=args.dropout, n_classes=4,
    )
    model = StockTransformer(cfg).to(device)
    log.info("Model: %d trainable params", model.num_parameters())

    if args.resume:
        sd = torch.load(args.resume, map_location=device)
        model.load_state_dict(sd["model"])
        log.info("Resumed from %s", args.resume)

    optim = torch.optim.AdamW(
        model.parameters(), lr=args.lr, weight_decay=args.weight_decay,
        betas=(0.9, 0.95),
    )
    use_amp = device.type == "cuda"
    scaler = GradScaler(enabled=use_amp)

    total_steps = len(train_loader) * args.epochs
    warmup_steps = max(50, int(0.05 * total_steps))

    fold_dir = out_root / f"fold_{fold_idx:02d}"
    fold_dir.mkdir(parents=True, exist_ok=True)
    writer = SummaryWriter(runs_root / f"fold_{fold_idx:02d}")

    best_acc = 0.0
    best_ic = -1.0
    best_metrics: dict = {}
    step = 0
    for epoch in range(args.epochs):
        model.train()
        pbar = tqdm(train_loader, desc=f"Fold {fold_idx} epoch {epoch+1}/{args.epochs}")
        running = []
        for prices, tabular, cls_y, reg_y in pbar:
            prices = prices.to(device, non_blocking=True)
            tabular = tabular.to(device, non_blocking=True)
            cls_y = cls_y.to(device, non_blocking=True)
            reg_y = reg_y.to(device, non_blocking=True)

            lr = cosine_lr(step, warmup_steps, total_steps, args.lr)
            for g in optim.param_groups:
                g["lr"] = lr

            optim.zero_grad(set_to_none=True)
            ctx = autocast(dtype=torch.float16) if use_amp else nullcontext()
            with ctx:
                cls_logits, reg_pred = model(prices, tabular)
                cls_loss = F.cross_entropy(cls_logits, cls_y)
                reg_loss = F.smooth_l1_loss(reg_pred, reg_y)
                loss = args.w_cls * cls_loss + args.w_reg * reg_loss

            scaler.scale(loss).backward()
            scaler.unscale_(optim)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scaler.step(optim)
            scaler.update()

            running.append(loss.item())
            if len(running) > 50:
                running = running[-50:]
            pbar.set_postfix(loss=f"{np.mean(running):.3f}", lr=f"{lr:.1e}")
            writer.add_scalar("train/loss", loss.item(), step)
            writer.add_scalar("train/lr", lr, step)
            step += 1

        metrics = evaluate(model, val_loader, device, args)
        log.info(
            "Fold %d epoch %d val: loss=%.3f acc=%.3f IC=%+.4f "
            "P@10=%.3f LS=%+.4f n=%d",
            fold_idx, epoch + 1,
            metrics["loss"], metrics["accuracy"],
            metrics["ic"], metrics["top_decile_precision"],
            metrics["long_short_spread"], metrics["n"],
        )
        writer.add_scalar("val/loss", metrics["loss"], epoch)
        writer.add_scalar("val/cls_loss", metrics["cls_loss"], epoch)
        writer.add_scalar("val/reg_loss", metrics["reg_loss"], epoch)
        writer.add_scalar("val/accuracy", metrics["accuracy"], epoch)
        writer.add_scalar("val/ic", metrics["ic"], epoch)
        writer.add_scalar("val/top_decile_precision",
                          metrics["top_decile_precision"], epoch)
        writer.add_scalar("val/long_short_spread",
                          metrics["long_short_spread"], epoch)

        torch.save({
            "model": model.state_dict(),
            "model_cfg": asdict(cfg),
            "epoch": epoch,
            "metrics": metrics,
        }, fold_dir / "last.pt")
        if metrics["accuracy"] > best_acc:
            best_acc = metrics["accuracy"]
        if metrics["ic"] > best_ic:
            best_ic = metrics["ic"]
            best_metrics = dict(metrics)
            best_metrics["epoch"] = epoch
            torch.save({
                "model": model.state_dict(),
                "model_cfg": asdict(cfg),
                "epoch": epoch,
                "metrics": metrics,
            }, fold_dir / "best.pt")
            log.info("Fold %d new best: IC=%+.4f acc=%.3f P@10=%.3f",
                     fold_idx, best_ic, metrics["accuracy"],
                     metrics["top_decile_precision"])

    writer.close()
    return {
        "fold": fold_idx,
        "best_acc": best_acc,
        "best_ic": best_ic,
        "best_metrics": best_metrics,
        "fold_dir": str(fold_dir),
    }


def main():
    args = parse_args()
    out_root = Path(args.out)
    runs_root = Path(args.runs)
    out_root.mkdir(parents=True, exist_ok=True)
    runs_root.mkdir(parents=True, exist_ok=True)

    symbols = load_tickers(Path(args.tickers))
    log.info("Loaded %d symbols", len(symbols))

    from data.features import load_ticker
    spy = load_ticker("SPY", Path(args.cache))
    if spy is None:
        raise SystemExit(
            "SPY not found in cache. Run `python -m data.fetch --tickers "
            f"{args.tickers}` (and make sure SPY is in your ticker list) first."
        )
    spy_ohlcv, _ = spy
    data_start = spy_ohlcv.index.min()
    data_end = spy_ohlcv.index.max()
    log.info("Cached date range: %s .. %s", data_start.date(), data_end.date())

    splits = walk_forward_splits(data_start, data_end,
                                 train_years=5.0, val_months=6, step_months=6)
    if args.folds > 0:
        splits = splits[-args.folds:]
    log.info("Walk-forward folds: %d", len(splits))

    fold_summaries = []
    for i, sp in enumerate(splits):
        log.info("=== Fold %d/%d ===", i + 1, len(splits))
        log.info("  train: %s .. %s", sp.train_start.date(), sp.train_end.date())
        log.info("  val:   %s .. %s", sp.val_start.date(), sp.val_end.date())
        s = train_one_fold(symbols, args, i, sp, out_root, runs_root)
        if s:
            fold_summaries.append(s)

    if fold_summaries:
        accs = [f["best_acc"] for f in fold_summaries]
        ics = [f["best_ic"] for f in fold_summaries]
        p10s = [f["best_metrics"].get("top_decile_precision", 0.0) for f in fold_summaries]
        ls_spreads = [f["best_metrics"].get("long_short_spread", 0.0) for f in fold_summaries]
        log.info("Folds done.")
        log.info("  Mean best val acc:      %.3f +/- %.3f", np.mean(accs), np.std(accs))
        log.info("  Mean best IC:           %+.4f +/- %.4f", np.mean(ics), np.std(ics))
        log.info("  Mean P@10 at best IC:   %.3f +/- %.3f  (random = 0.250)",
                 np.mean(p10s), np.std(p10s))
        log.info("  Mean long-short spread: %+.4f +/- %.4f  (per %s, log-return)",
                 np.mean(ls_spreads), np.std(ls_spreads), args.horizon)
        ic_mean = float(np.mean(ics))
        if ic_mean < 0.0:
            verdict = "ANTI-SIGNAL - flipping the sign would make money on this val set"
        elif ic_mean < 0.01:
            verdict = "no usable signal"
        elif ic_mean < 0.03:
            verdict = "very weak signal"
        elif ic_mean < 0.05:
            verdict = "real signal (typical pro quant range)"
        else:
            verdict = "strong signal (verify there's no leakage)"
        log.info("  Verdict: %s", verdict)
        with (out_root / "fold_summary.json").open("w") as f:
            json.dump({"folds": fold_summaries, "args": vars(args)}, f, indent=2)


if __name__ == "__main__":
    main()
