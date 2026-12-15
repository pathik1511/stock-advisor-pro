"""
Multi-task stock-recommendation model.

Two input streams:
  prices  : (B, T, n_price_feat) — last T daily bars, normalized
  tabular : (B, n_tab)            — fundamentals + sector + regime

The price stream is patched (PatchTST-style — Nie et al., ICLR 2023) and
encoded by a stack of standard transformer encoder layers with pre-norm
and GELU. The tabular stream is encoded by a small MLP. The two are
fused via cross-attention (tabular query, price keys/values), and two
heads emit:

  cls_logits : (B, n_classes) — Strong Buy / Buy / Hold / Avoid
  reg_pred   : (B,)           — expected forward excess return

Multi-task loss in the trainer:
  L = w_cls * CrossEntropy(cls_logits) + w_reg * Huber(reg_pred)
"""
from __future__ import annotations

from dataclasses import dataclass

import torch
import torch.nn as nn


@dataclass
class ModelConfig:
    # NOTE: seq_len MUST be evenly divisible by patch_size — PatchEmbed asserts
    # this. 252/14 = 18 patches (~3 trading weeks per patch). If you change
    # seq_len, pick a patch_size that divides it cleanly (e.g. 252→14, 240→12,
    # 224→16). 252/16 = 15.75, which crashes — don't.
    seq_len: int = 252
    n_price_feat: int = 12        # v2: 5 OHLCV channels + 7 technical indicators
    n_tabular: int = 57           # v2: 21 fund + 12 sec + 4 reg + 2 spy + 8 ptech + 10 xs
    patch_size: int = 14
    d_model: int = 256
    nhead: int = 8
    num_layers: int = 4
    ff_mult: int = 4
    dropout: float = 0.1
    n_classes: int = 4


class PatchEmbed(nn.Module):
    """Reshape (B, T, F) → (B, T/P, P*F) and linearly embed."""
    def __init__(self, patch_size: int, n_feat: int, d_model: int):
        super().__init__()
        self.patch_size = patch_size
        self.proj = nn.Linear(patch_size * n_feat, d_model)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        B, T, F = x.shape
        assert T % self.patch_size == 0, \
            f"seq_len {T} must be divisible by patch_size {self.patch_size}"
        x = x.reshape(B, T // self.patch_size, self.patch_size * F)
        return self.proj(x)


class TabularEncoder(nn.Module):
    def __init__(self, n_tab: int, d_model: int, dropout: float = 0.1):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(n_tab, d_model),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_model, d_model // 2),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_model // 2, d_model),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


class StockTransformer(nn.Module):
    def __init__(self, cfg: ModelConfig):
        super().__init__()
        self.cfg = cfg

        # Time-series branch
        self.patch_embed = PatchEmbed(cfg.patch_size, cfg.n_price_feat, cfg.d_model)
        n_patches = cfg.seq_len // cfg.patch_size
        self.pos_embed = nn.Parameter(torch.zeros(1, n_patches, cfg.d_model))
        nn.init.trunc_normal_(self.pos_embed, std=0.02)

        encoder_layer = nn.TransformerEncoderLayer(
            d_model=cfg.d_model,
            nhead=cfg.nhead,
            dim_feedforward=cfg.d_model * cfg.ff_mult,
            dropout=cfg.dropout,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.ts_encoder = nn.TransformerEncoder(encoder_layer, num_layers=cfg.num_layers)
        self.ts_norm = nn.LayerNorm(cfg.d_model)

        # Tabular branch
        self.tab_encoder = TabularEncoder(cfg.n_tabular, cfg.d_model, cfg.dropout)

        # Cross-attention fusion: tabular queries the time-series patches.
        # This lets the model say "given this fundamental profile, what does
        # the price history matter most?" — a richer interaction than concat.
        self.fusion = nn.MultiheadAttention(
            embed_dim=cfg.d_model, num_heads=cfg.nhead,
            dropout=cfg.dropout, batch_first=True,
        )
        self.fusion_norm = nn.LayerNorm(cfg.d_model)

        # Heads
        self.head_cls = nn.Sequential(
            nn.Linear(cfg.d_model, cfg.d_model // 2),
            nn.GELU(),
            nn.Dropout(cfg.dropout),
            nn.Linear(cfg.d_model // 2, cfg.n_classes),
        )
        self.head_reg = nn.Linear(cfg.d_model, 1)

        self.apply(self._init_weights)

    @staticmethod
    def _init_weights(m: nn.Module):
        if isinstance(m, nn.Linear):
            nn.init.trunc_normal_(m.weight, std=0.02)
            if m.bias is not None:
                nn.init.zeros_(m.bias)
        elif isinstance(m, nn.LayerNorm):
            nn.init.ones_(m.weight)
            nn.init.zeros_(m.bias)

    def forward(self, prices: torch.Tensor, tabular: torch.Tensor):
        # Time-series → patches
        x_ts = self.patch_embed(prices) + self.pos_embed
        x_ts = self.ts_encoder(x_ts)
        x_ts = self.ts_norm(x_ts)                  # (B, n_patches, d_model)

        # Tabular → query token
        x_tab = self.tab_encoder(tabular).unsqueeze(1)  # (B, 1, d_model)

        # Cross-attend tabular onto price patches
        fused, _ = self.fusion(x_tab, x_ts, x_ts)
        z = self.fusion_norm(fused.squeeze(1) + x_ts.mean(dim=1))  # (B, d_model)

        cls_logits = self.head_cls(z)              # (B, n_classes)
        reg_pred = self.head_reg(z).squeeze(-1)    # (B,)
        return cls_logits, reg_pred

    def num_parameters(self) -> int:
        return sum(p.numel() for p in self.parameters() if p.requires_grad)
