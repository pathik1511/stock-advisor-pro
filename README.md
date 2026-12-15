# Stock Advisor Pro

**Enterprise-grade US stock investment advisor** built with Electron. Runs as a native-style desktop app on both **Windows and macOS**. Streams **real-time prices** via Finnhub WebSocket, simulates thousands of Monte-Carlo outcomes, optimizes portfolios via Modern Portfolio Theory, and exports professional PDF / Excel reports.

---

## Features

**Dashboard** — Three risk-based portfolios (Low / Medium / High) with:
- **Real-time streaming prices** (Finnhub WebSocket) — prices tick live with flash animation
- Historical CAGR & volatility computed from 5y of daily data
- Monte Carlo simulation (up to 10,000 paths) — P5, median, P95, probability of loss
- Side-by-side comparison chart
- **LIVE / DELAYED** badge in the topbar reflects real-time stream status

**Screener** — Fundamental filter across the curated universe:
- P/E, Forward P/E, P/B, ROE, Debt/Equity, Dividend Yield, Market Cap
- Sector filtering, CSV export
- Click any row to open full technicals

**Technicals** — Professional chart analysis per ticker:
- Candlestick chart + SMA(20), SMA(50), EMA(20), Bollinger Bands
- RSI(14) panel with 30/70 reference lines
- MACD(12,26,9) panel with histogram
- Day range, 52-week range, market cap

**Optimizer (MPT)** — Modern Portfolio Theory:
- Monte-Carlo sampled efficient frontier (up to 8,000 random long-only portfolios)
- Max-Sharpe portfolio + Min-Variance portfolio
- Full annualized covariance matrix from daily log returns
- Interactive scatter plot colored by Sharpe ratio

**Portfolio Tracking** — Persist your real holdings:
- Cost basis, live value, unrealized P&L, today's gain
- Doughnut allocation chart
- Saved locally via `electron-store`

**Watchlist** — Track tickers with buy/sell price targets:
- Live BUY / SELL trigger signals
- Notes per entry

**News & Sentiment** — Headlines per ticker:
- Lexical sentiment scoring (positive / negative / neutral)
- Click any headline to open in your browser

**Reports** — Professional exports:
- PDF with branded header, per-portfolio tables, Monte-Carlo metrics, your holdings
- Multi-sheet Excel workbook with summary + one sheet per portfolio

---

## Setup (one-time)

### Prerequisites
- **Node.js** ≥ 18 installed ([download](https://nodejs.org)).
- Works on Windows 10/11 and macOS 11+.

### Install
```bash
cd StockAdvisorPro
npm install
```
This installs Electron, `electron-store` (persistence), and `electron-packager` (for building installers). Yahoo Finance data is fetched directly from the public REST endpoints (no wrapper library), and real-time streaming uses Finnhub's native WebSocket — neither needs an npm dependency.

### Run
```bash
npm start
```
A desktop window opens. You're running Stock Advisor Pro.

### Run in dev mode (with DevTools)
```bash
npm run dev
```

---

## Real-time streaming (Finnhub)

By default the app runs on **Yahoo Finance**, which is **15–20 minutes delayed** (regulatory rule for free consolidated feeds). To get Robinhood/SoFi-style real-time ticks:

1. Sign up for a **free Finnhub API key** at [finnhub.io/register](https://finnhub.io/register) — email only, no card.
2. Launch the app → sidebar → **Settings**.
3. Paste your API key into **Finnhub API key** and click **Save & connect**.
4. The topbar badge flips to **LIVE** (green) during market hours (9:30am–4pm ET, Mon–Fri).

**What's real-time once connected:**
- Dashboard — per-holding live prices on all 3 portfolio cards + market snapshot (SPY/QQQ/DIA/IWM)
- Portfolio — P&L and "Today's change" update on every tick
- Watchlist — BUY/SELL trigger pills fire instantly when price crosses your target

**Still via Yahoo:** historical prices, fundamentals (P/E, Debt/Equity, ROE), Screener, Technicals, News.

**Upgrade path:** For professional SIP consolidated feed (what brokers license), swap in [Polygon.io](https://polygon.io) Advanced ($199/mo) — edit `finnhub.connect()` in `main.js` to point at Polygon's WebSocket.

---

## Building a real installer (.exe / .dmg)

This project uses **electron-builder** to produce a proper Windows NSIS installer
(`Stock Advisor Pro Setup x.x.x.exe`) and a macOS disk image (`Stock Advisor Pro-x.x.x.dmg`).
Once installed, the app runs without Node, npm, or any terminal — double-click the
desktop / Start-menu shortcut and you're done.

### Build prerequisites (one-time, on the dev machine only)

1. Install [Node.js 20+](https://nodejs.org/)
2. From the project root, install dependencies:

   ```
   npm install
   ```

This pulls down Electron, electron-builder, and electron-store. End users **never**
need to run this — they just install the .exe / .dmg you produce.

### Build the Windows installer (run on Windows)

```
npm run build:win
```

Output: `dist/Stock Advisor Pro Setup 1.0.0.exe` — a single-file installer that:
- prompts for install location,
- adds **Start Menu** + **Desktop** shortcuts,
- registers an entry in *Add or Remove Programs* (with a working uninstaller),
- bundles the Electron runtime so the user needs nothing else.

Double-click the `.exe`, follow the prompts, launch Stock Advisor Pro from the
Start Menu — no terminal involved.

### Build the macOS .dmg

The cleanest path is to **build on a Mac** (`npm run build:mac`). Output is
`dist/Stock Advisor Pro-1.0.0.dmg` — open the DMG and drag the app to
`/Applications`.

Cross-building from Windows works (`npm run build:mac` will run the macOS
target if the host has the right tools), but the produced DMG is **unsigned**
— on first launch macOS will show a *"developer cannot be verified"* warning.
Right-click the app → **Open** → **Open** to override Gatekeeper (only needed
once). For distribution to other users you'd want an Apple Developer ID
certificate ($99/year) and notarization; for personal use on your own Mac the
unsigned DMG is fine.

### Build both at once
```
npm run build:all
```

---

## Auto-start on login (Windows + macOS)

After installing, open **Settings → Startup & background** and check
**Start with system**. The next time you sign in to your computer, Stock
Advisor Pro will launch automatically and live in the system tray —
the price-alert monitor will keep firing notifications even if you never
open the window.

The toggle adds the app to:

- **Windows:** `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
- **macOS:** *System Settings → General → Login Items*

Sub-option **"Start hidden in tray"** boots the app silently — no window
flash at login, just the tray icon. Click the tray icon when you want to
see the dashboard. Right-click the tray icon → **Quit** to stop the
monitor entirely.

> The auto-start setting only takes effect when running the *installed*
> app. In dev mode (`npm start`) it's a no-op so it can't accidentally
> point Windows Startup at a development electron.exe.

### Receiving alerts at boot

If you've added a price alert (e.g. *Buy AAPL when below $180*) in the
Alerts view, the monitor begins polling within seconds of system login —
even if you never open the main window. When the threshold is crossed
you'll see a Windows toast / macOS notification:

> **BUY AAPL — ↓ $179.50**
> Price below your buy threshold of $180.00.

Click the notification to bring up the app focused on that ticker.

---

## Project structure

```
StockAdvisorPro/
├── package.json          # deps + scripts
├── main.js               # Electron main process (window + IPC)
├── preload.js            # Secure IPC bridge exposed as window.api
├── README.md
└── src/
    ├── index.html        # UI shell (sidebar + topbar + view root)
    ├── styles.css        # Dark-mode design system
    ├── app.js            # Router, search, market status, cache
    ├── analytics.js      # MC, MPT, SMA/EMA/RSI/MACD/Bollinger
    ├── charting.js       # Chart.js wrappers
    ├── realtime.js       # Finnhub WebSocket subscription manager + tick dispatcher
    └── views/
        ├── dashboard.js
        ├── screener.js
        ├── technicals.js
        ├── optimizer.js
        ├── portfolio.js
        ├── watchlist.js
        ├── news.js
        ├── reports.js
        └── settings.js   # Finnhub API key management
```

---

## Data sources

Two sources work together:

| Data | Source | Real-time? |
|------|--------|------------|
| Live prices (Dashboard / Portfolio / Watchlist) | **Finnhub** WebSocket | **Yes** — when API key is configured (see Settings) |
| Historical 5y prices, fundamentals (P/E, ROE, etc.), screener, technicals, news | Yahoo Finance public REST (`query1.finance.yahoo.com` — v8 chart, v10 quoteSummary, v1 search/trending) | No — 15-min delayed |

Finnhub free tier has no cost and no card, just email signup. For full SIP consolidated feed (what brokers like Robinhood license), upgrade path is Polygon.io Advanced ($199/mo) — swap the WebSocket URL in `main.js`.

---

## Disclaimer

This software is for **educational purposes only** and does **not** constitute financial, investment, legal, or tax advice. Past performance does not guarantee future returns. Stock markets involve risk of loss. Consult a licensed financial advisor before investing real money.

© 2026 — MIT License
