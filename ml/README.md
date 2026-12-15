# Stock Advisor Pro — Neural Recommendation Pipeline

A self-contained PyTorch training pipeline that produces buy/hold/sell predictions
for the Electron app to consume. Designed for local training on a single
NVIDIA GPU (tested target: RTX 4070, 12 GB VRAM).

## What it does

Given an arbitrary list of US tickers, the pipeline:

1. Pulls multi-year daily OHLCV history + fundamentals from Yahoo (the same
   endpoints the Electron app already uses, hit directly with `yfinance`).
2. Engineers ~80 features per ticker — log returns, rolling moments, technical
   indicators, fundamental ratios, sector encoding.
3. Trains a **multi-task transformer**: a PatchTST-style time-series encoder
   fused with a tabular MLP via cross-attention. Two heads:
   - **Classification head** — 4 classes matching the rule engine's labels
     (Strong Buy / Buy / Hold / Avoid).
   - **Regression head** — expected forward excess return vs SPY over the
     selected horizon (auxiliary loss, sharpens the classification gradient).
4. Validates with **walk-forward cross-validation** — train on a window,
   validate on the next 6 months, slide forward. This is the only honest way
   to evaluate a financial model; standard k-fold is meaningless here because
   it leaks future information.
5. Writes a JSON predictions file the Electron app reads on demand:
   `ml/predictions/<YYYY-MM-DD>.json`.

## Why this design

- **Python over JS for training** — PyTorch + CUDA is unbeatable for transformer
  training; TensorFlow.js GPU bindings are 5-10× slower and lack many ops.
- **Disk-based handoff over runtime IPC** — keeps Electron lean; predictions
  are intrinsically batch (you compute them once a day or on-demand, not in
  real-time), so a daemon would be overkill.
- **Multi-task over single-task** — the regression head pulls richer signal
  from the same forward returns and acts as auxiliary supervision; networks
  trained this way generalize noticeably better in finance specifically.
- **PatchTST over LSTM/raw transformer** — patches reduce sequence length
  16× without losing local structure, fits the 4070's memory comfortably,
  and reaches SOTA on most public time-series benchmarks (Nie et al. 2023).
- **Walk-forward CV over k-fold** — the only validation scheme that
  doesn't leak.

## Hardware requirements

- **Minimum**: any CUDA-capable GPU with 6 GB+ VRAM. Will train ~2× slower
  than the target.
- **Target**: RTX 4070 / 4070 Super / 4070 Ti (12 GB). Trains the default
  config in ~30-60 minutes per fold.
- **Without a GPU**: CPU training works but is impractically slow (a single
  epoch on 2,000 stocks × 8 years takes 3+ hours).

## Setup

### 1. Install Python 3.10 or 3.11

3.12 also works but PyTorch wheels lag occasionally. 3.10/3.11 is the safe path.

### 2. Install PyTorch with CUDA

The exact command depends on your CUDA toolkit version. For CUDA 12.1
(the default for the 4070 driver stack):

```bash
pip install torch==2.3.1+cu121 --index-url https://download.pytorch.org/whl/cu121
```

Verify:

```bash
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
# → True NVIDIA GeForce RTX 4070
```

### 3. Install the rest

```bash
cd ml/
pip install -r requirements.txt
```

### 4. (One-time) Pre-download data

```bash
python -m data.fetch --tickers ../data/sp500.txt --years 8 --out ./cache
```

This pulls daily OHLCV + quarterly fundamentals for every ticker in
`sp500.txt` covering the last 8 years. It takes ~10-20 minutes and ~500 MB
of disk. Cached locally, so subsequent runs are instant.

## Training

```bash
# Default: 1-month forward horizon, all S&P 500 tickers, 30 epochs
python train.py

# Custom: 1-week horizon, top 1000 by mcap, longer training
python train.py --horizon 1w --universe top1000 --epochs 50

# Resume from checkpoint
python train.py --resume checkpoints/best.pt
```

Output:
- `checkpoints/best.pt` — best val accuracy
- `checkpoints/last.pt` — most recent epoch
- `checkpoints/best.onnx` — ONNX export for fast inference
- `runs/<timestamp>/` — TensorBoard logs (`tensorboard --logdir runs/`)

## Inference

```bash
# Score every ticker the screener returns; write JSON for the app
python predict.py --universe all --horizon 1m
```

Writes:
- `predictions/<YYYY-MM-DD>.json` — per-ticker class probabilities + expected return

The Electron app picks up the latest predictions file automatically when
"Neural mode" is toggled on in the Recommendations view.

## Honest caveats — read before trusting any output

Financial ML is a graveyard of papers that look great on training data and
collapse out-of-sample. **This pipeline does not guarantee profitable trades.**
A few things to keep front of mind:

1. **Survivorship bias** — Yahoo only serves data for tickers still listed.
   A model trained without delisted stocks will overestimate forward returns.
2. **Look-ahead bias** — fundamentals are reported with a lag. The pipeline
   shifts quarterly fundamentals by 60 days to approximate when they were
   actually known, but earnings restatements aren't accounted for.
3. **Regime change** — a model trained on 2018-2024 data has never seen
   sustained high inflation + rising rates as a training signal.
4. **Walk-forward ≠ live trading** — backtests still don't model slippage,
   borrow costs, taxes, or your own market impact.
5. **The rule-based engine is a strong baseline** — multi-factor scoring is
   well-understood and works. The neural model often *underperforms* it on
   small training sets. Train on at least 1,500+ tickers × 5+ years to give
   the network a fair shot.

The Electron app intentionally **shows neural predictions next to the rules
score, not instead of it**. Disagreements between the two are signal: when
they agree, confidence is higher; when they disagree, dig into the evidence.

## Architecture details

```
Inputs:
  prices  : (B, 252, 5)   — OHLCV, last year of daily bars, log-normalized
  tabular : (B, ~80)      — fundamentals + sector one-hot + market regime

Time-series branch (PatchTST):
  patch_size = 16   →  16 patches × (16 timesteps × 5 features)
  patch_embed → d_model=256
  + learned positional embedding
  → 4 × TransformerEncoder layers (8 heads, GELU, pre-norm, dropout 0.1)
  → mean-pool over patches  →  (B, 256)

Tabular branch:
  MLP(80 → 256 → 128 → 256), GELU, dropout 0.1

Fusion:
  cross-attention(query=tabular, key/value=time-series patches)
  → fused token (B, 256)

Heads:
  classification: LayerNorm → Linear(256→128) → GELU → Linear(128→4)  → softmax
  regression:     Linear(256 → 1)  → expected excess return over horizon

Loss:
  L = 0.7 * CrossEntropy(class_logits, target_class)
    + 0.3 * Huber(reg_pred, target_excess_return)

Optimizer:
  AdamW, lr=3e-4, weight_decay=0.05
  cosine schedule with 5% warmup
  gradient clip 1.0
```

Roughly 2.4M trainable parameters — fits FP32 in <1 GB VRAM, with full
batch size 256 sequences in <4 GB. Plenty of headroom on a 4070 for
larger models if you want to experiment (try `--d-model 512 --layers 8`
for ~9M params, still fits).
