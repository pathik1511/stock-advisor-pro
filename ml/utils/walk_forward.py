"""
Walk-forward cross-validation splits.

Why walk-forward
----------------
Standard k-fold CV mixes future and past samples in the training set,
which leaks information and produces wildly optimistic metrics. In
walk-forward CV you train on a contiguous window and validate on the
*next* contiguous window — exactly how you'd deploy in production.

A typical configuration:

    train_years = 5
    val_months  = 6
    step_months = 6   # how far to slide each fold

With 8 years of data you get ~6 folds. The model is retrained from
scratch on each fold; final metrics are averaged across folds.
"""
from __future__ import annotations

from dataclasses import dataclass

import pandas as pd


@dataclass
class WalkForwardSplit:
    train_start: pd.Timestamp
    train_end:   pd.Timestamp
    val_start:   pd.Timestamp
    val_end:     pd.Timestamp


def walk_forward_splits(
    data_start: pd.Timestamp, data_end: pd.Timestamp,
    train_years: float = 5.0, val_months: int = 6, step_months: int = 6,
    embargo_days: int = 21,
) -> list[WalkForwardSplit]:
    """Generate non-overlapping (train, val) date windows.

    `embargo_days` excludes a buffer immediately before val_start from
    training to prevent label leakage when the prediction target spans
    multiple days (a sample dated train_end - 5 has a target that
    extends into the val window if horizon=21).
    """
    splits = []
    train_td = pd.DateOffset(years=int(train_years), days=int((train_years % 1) * 365))
    val_td = pd.DateOffset(months=val_months)
    step = pd.DateOffset(months=step_months)
    embargo = pd.Timedelta(days=embargo_days)

    val_start = data_start + train_td
    while True:
        val_end = val_start + val_td
        if val_end > data_end:
            break
        train_start = val_start - train_td
        train_end = val_start - embargo
        if train_end <= train_start:
            break
        splits.append(WalkForwardSplit(
            train_start=train_start,
            train_end=train_end,
            val_start=val_start,
            val_end=val_end,
        ))
        val_start = val_start + step

    return splits
