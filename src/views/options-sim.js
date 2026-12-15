/**
 * Options Strategy Simulator
 * ----------------------------------------------------------------
 * Build a multi-leg options strategy and visualize its payoff at
 * expiration across a range of underlying prices. Helps users see:
 *   - Break-even point(s)
 *   - Maximum profit
 *   - Maximum loss
 *   - The full shape of the payoff curve (so they understand whether
 *     they're betting on a move up, down, sideways, or volatility)
 *
 * Strategy templates pre-fill the legs for common setups:
 *   Long Call          — buy 1 call (bullish, defined risk, unlimited upside)
 *   Long Put           — buy 1 put (bearish, defined risk, big upside if drop)
 *   Covered Call       — own 100 shares + sell 1 call (income on a stock you hold)
 *   Cash-Secured Put   — sell 1 put (collect premium, willing to buy at strike)
 *   Bull Call Spread   — buy lower call + sell higher call (defined-risk bullish)
 *   Bear Put Spread    — buy higher put + sell lower put (defined-risk bearish)
 *   Long Straddle      — buy call + buy put at same strike (bet on big move either way)
 *   Long Strangle      — buy OTM call + buy OTM put (cheaper straddle, needs bigger move)
 *   Iron Condor        — sell OTM call spread + sell OTM put spread (income, range-bound)
 *
 * Payoff math (at expiry, intrinsic only):
 *   Each leg contributes (per share):
 *     LONG  CALL: max(0, S − strike) − premium
 *     SHORT CALL: premium − max(0, S − strike)
 *     LONG  PUT : max(0, strike − S) − premium
 *     SHORT PUT : premium − max(0, strike − S)
 *     LONG  STK : S − costBasis        (stock leg, used for covered call)
 *     SHORT STK : costBasis − S
 *   Per leg: payoff_per_share × contracts × 100 (for option legs)
 *            payoff_per_share × shares           (for stock legs)
 *
 * "Underlying" price for the X-axis sweeps from 50% to 150% of the
 * current price (or strike-anchored if no live price is available).
 * The chart highlights the current spot with a dashed vertical line.
 * ----------------------------------------------------------------
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  const SHARES_PER_CONTRACT = 100;

  // ---------- Strategy templates ----------
  // Each template returns a fresh array of legs given (ticker, spot, atmStrike).
  const STRATEGIES = {
    long_call: {
      name: 'Long Call',
      blurb: 'You think the stock will go up. Bought a call — pay premium upfront, unlimited upside above the strike, max loss = premium paid.',
      build: (sym, spot, atm) => [
        { kind: 'option', type: 'call', side: 'long', strike: atm, premium: estimatePremium('call', atm, spot), contracts: 1 },
      ],
    },
    long_put: {
      name: 'Long Put',
      blurb: 'You think the stock will go down. Bought a put — pay premium upfront, profit accelerates as stock drops, max loss = premium paid.',
      build: (sym, spot, atm) => [
        { kind: 'option', type: 'put', side: 'long', strike: atm, premium: estimatePremium('put', atm, spot), contracts: 1 },
      ],
    },
    covered_call: {
      name: 'Covered Call',
      blurb: 'You own 100 shares already. Sell a call above current price to collect premium. Income strategy on stock you hold long-term.',
      build: (sym, spot, atm) => {
        const otmStrike = round1(spot * 1.05);
        return [
          { kind: 'stock', side: 'long', shares: 100, costBasis: spot },
          { kind: 'option', type: 'call', side: 'short', strike: otmStrike, premium: estimatePremium('call', otmStrike, spot), contracts: 1 },
        ];
      },
    },
    cash_secured_put: {
      name: 'Cash-Secured Put',
      blurb: 'You want to buy the stock cheaper. Sell a put below current price — collect premium, and if assigned you buy at the strike.',
      build: (sym, spot, atm) => {
        const otmStrike = round1(spot * 0.95);
        return [
          { kind: 'option', type: 'put', side: 'short', strike: otmStrike, premium: estimatePremium('put', otmStrike, spot), contracts: 1 },
        ];
      },
    },
    bull_call_spread: {
      name: 'Bull Call Spread',
      blurb: 'Bullish but defined-risk. Buy a call at one strike, sell a call at a higher strike — caps both your max profit and max loss.',
      build: (sym, spot, atm) => {
        const lower = atm;
        const upper = round1(atm * 1.1);
        return [
          { kind: 'option', type: 'call', side: 'long',  strike: lower, premium: estimatePremium('call', lower, spot), contracts: 1 },
          { kind: 'option', type: 'call', side: 'short', strike: upper, premium: estimatePremium('call', upper, spot), contracts: 1 },
        ];
      },
    },
    bear_put_spread: {
      name: 'Bear Put Spread',
      blurb: 'Bearish but defined-risk. Buy a higher-strike put, sell a lower-strike put — caps max profit and max loss.',
      build: (sym, spot, atm) => {
        const higher = atm;
        const lower  = round1(atm * 0.9);
        return [
          { kind: 'option', type: 'put', side: 'long',  strike: higher, premium: estimatePremium('put', higher, spot), contracts: 1 },
          { kind: 'option', type: 'put', side: 'short', strike: lower,  premium: estimatePremium('put', lower,  spot), contracts: 1 },
        ];
      },
    },
    long_straddle: {
      name: 'Long Straddle',
      blurb: 'You expect a big move but don\'t know which way (e.g. before earnings). Buy a call AND a put at the same strike.',
      build: (sym, spot, atm) => [
        { kind: 'option', type: 'call', side: 'long', strike: atm, premium: estimatePremium('call', atm, spot), contracts: 1 },
        { kind: 'option', type: 'put',  side: 'long', strike: atm, premium: estimatePremium('put',  atm, spot), contracts: 1 },
      ],
    },
    long_strangle: {
      name: 'Long Strangle',
      blurb: 'Like a straddle but cheaper — buy OTM call + OTM put. Needs a bigger move than a straddle to break even, but costs less.',
      build: (sym, spot, atm) => {
        const callStrike = round1(spot * 1.05);
        const putStrike  = round1(spot * 0.95);
        return [
          { kind: 'option', type: 'call', side: 'long', strike: callStrike, premium: estimatePremium('call', callStrike, spot), contracts: 1 },
          { kind: 'option', type: 'put',  side: 'long', strike: putStrike,  premium: estimatePremium('put',  putStrike,  spot), contracts: 1 },
        ];
      },
    },
    iron_condor: {
      name: 'Iron Condor',
      blurb: 'Range-bound income strategy. Sell an OTM call spread + sell an OTM put spread. Profits if the stock stays between the short strikes.',
      build: (sym, spot, atm) => {
        const cSellStrike = round1(spot * 1.05);
        const cBuyStrike  = round1(spot * 1.10);
        const pSellStrike = round1(spot * 0.95);
        const pBuyStrike  = round1(spot * 0.90);
        return [
          { kind: 'option', type: 'call', side: 'short', strike: cSellStrike, premium: estimatePremium('call', cSellStrike, spot), contracts: 1 },
          { kind: 'option', type: 'call', side: 'long',  strike: cBuyStrike,  premium: estimatePremium('call', cBuyStrike,  spot), contracts: 1 },
          { kind: 'option', type: 'put',  side: 'short', strike: pSellStrike, premium: estimatePremium('put',  pSellStrike, spot), contracts: 1 },
          { kind: 'option', type: 'put',  side: 'long',  strike: pBuyStrike,  premium: estimatePremium('put',  pBuyStrike,  spot), contracts: 1 },
        ];
      },
    },
  };

  function round1(x) { return Math.round(Number(x) * 2) / 2; } // nearest 0.5

  /**
   * Rough premium estimator when the user hasn't pulled a live chain.
   * Crude intrinsic + 3% of spot for time value — replaced by Yahoo's
   * lastPrice if the user uses the "Load chain" button.
   */
  function estimatePremium(type, strike, spot) {
    if (!Number.isFinite(spot) || !Number.isFinite(strike) || spot <= 0) return 1.0;
    const intrinsic = type === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
    const timeValue = spot * 0.03; // ~3% — totally a guess, user can edit
    return round1(intrinsic + timeValue);
  }

  // ---------- Payoff math ----------

  function legPayoffPerShare(leg, S) {
    if (leg.kind === 'stock') {
      const sign = leg.side === 'short' ? -1 : 1;
      return sign * (S - Number(leg.costBasis || 0));
    }
    const strike  = Number(leg.strike);
    const premium = Number(leg.premium);
    const isCall  = leg.type === 'call';
    const intrinsic = isCall ? Math.max(0, S - strike) : Math.max(0, strike - S);
    const sign = leg.side === 'short' ? -1 : 1;
    return sign * (intrinsic - premium);
  }

  /** Total dollar payoff for the strategy at underlying price S. */
  function strategyPayoff(legs, S) {
    let total = 0;
    for (const leg of legs) {
      const perShare = legPayoffPerShare(leg, S);
      const multiplier = leg.kind === 'stock'
        ? Number(leg.shares || 0)
        : Number(leg.contracts || 0) * SHARES_PER_CONTRACT;
      total += perShare * multiplier;
    }
    return total;
  }

  /** Net premium / debit — what you pay (negative) or collect (positive) upfront. */
  function netPremium(legs) {
    let net = 0;
    for (const leg of legs) {
      if (leg.kind !== 'option') continue;
      const sign = leg.side === 'short' ? +1 : -1; // shorts collect, longs pay
      net += sign * Number(leg.premium || 0) * Number(leg.contracts || 0) * SHARES_PER_CONTRACT;
    }
    return net;
  }

  /** Find break-even prices by scanning the payoff curve for sign changes. */
  function findBreakevens(legs, lo, hi) {
    const STEP = (hi - lo) / 400;
    const points = [];
    let prevP = strategyPayoff(legs, lo);
    let prevS = lo;
    for (let S = lo + STEP; S <= hi; S += STEP) {
      const p = strategyPayoff(legs, S);
      if ((prevP <= 0 && p > 0) || (prevP >= 0 && p < 0)) {
        // Linear interpolate to zero
        const t = prevP / (prevP - p);
        const be = prevS + t * (S - prevS);
        points.push(be);
      }
      prevP = p;
      prevS = S;
    }
    return points;
  }

  // ---------- View state ----------
  let _legs = [];
  let _ticker = '';
  let _spot = null;
  let _strategyKey = 'long_call';

  // ---------- Render ----------
  async function render(root) {
    root.innerHTML = `
      <div class="opt-tabs">
        <button class="opt-tab active" data-opt-tab="sim">📊 Strategy Simulator</button>
        <button class="opt-tab" data-opt-tab="paper">💵 Paper Trading Account</button>
      </div>
      <div id="opt-tab-sim">${viewHtml()}</div>
      <div id="opt-tab-paper" style="display:none"></div>
    `;
    // Wire tab switching
    root.querySelectorAll('.opt-tab').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const which = btn.dataset.optTab;
        root.querySelectorAll('.opt-tab').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('opt-tab-sim').style.display   = which === 'sim'   ? 'block' : 'none';
        document.getElementById('opt-tab-paper').style.display = which === 'paper' ? 'block' : 'none';
        if (which === 'paper') await renderPaperAccount();
      });
    });

    bindHeader();
    bindStrategyPicker();
    bindLegsTable();
    bindActions();
    bindAIWizard();
    // Default ticker = first portfolio holding's symbol if available
    let defaultTicker = 'AAPL';
    try {
      const region = window.UI?.getRegion?.()?.key || 'US';
      const pf = await window.UI.regionStoreGet('portfolio', []);
      if (Array.isArray(pf) && pf.length) defaultTicker = pf[0].ticker;
    } catch {}
    document.getElementById('os-ticker').value = defaultTicker;
    await loadSpotAndBuild(defaultTicker, 'long_call');
  }

  /* ============================================================
     PAPER ACCOUNT — virtual money options paper trading.
     Tab contents are rendered lazily on first switch.
     ============================================================ */
  async function renderPaperAccount() {
    const root = document.getElementById('opt-tab-paper');
    if (!root) return;
    const region = window.UI?.getRegion?.() || { key: 'US', currencySymbol: '$', label: 'US' };
    const account = await window.PaperAccount.getAccount(region.key);

    // Live mark-to-market: fetch live underlying for every unique ticker
    const tickers = [...new Set(account.positions.map((p) => p.ticker))];
    let priceByT = {};
    if (tickers.length) {
      try {
        const quotes = await window.dataLayer.getQuotes(tickers);
        priceByT = Object.fromEntries(quotes.map((q) => [q.symbol, q.regularMarketPrice]));
        await window.PaperAccount.markToMarket(region.key, priceByT);
      } catch {}
    }
    const fresh = await window.PaperAccount.getAccount(region.key);
    const perf = window.PaperAccount.performance(fresh);
    const sym = region.currencySymbol;
    const fmtUsd = (v, d = 2) =>
      (typeof window.fmt?.usd === 'function' ? window.fmt.usd(v, d) : `${sym}${Number(v).toFixed(d)}`);
    const fmtPct = (v) =>
      (typeof window.fmt?.pct === 'function' ? window.fmt.pct(v) : `${(v * 100).toFixed(2)}%`);

    const fmtExp = (e) => {
      const ms = (typeof e === 'number' ? e : Date.parse(e));
      return Number.isFinite(ms) ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
    };
    const dte = (e) => {
      const ms = (typeof e === 'number' ? e : Date.parse(e));
      if (!Number.isFinite(ms)) return null;
      return Math.ceil((ms - Date.now()) / 86_400_000);
    };

    const equityClass = perf.totalReturn >= 0 ? 'pos' : 'neg';

    root.innerHTML = `
      <!-- Cash + performance hero -->
      <section class="paper-hero">
        <div class="paper-hero-main">
          <div class="paper-hero-label">Account equity (cash + open positions)</div>
          <div class="paper-hero-value">${fmtUsd(perf.equity, 0)}</div>
          <div class="paper-hero-change ${equityClass}">
            ${perf.totalReturn >= 0 ? '↑' : '↓'}
            ${perf.totalReturn >= 0 ? '+' : ''}${fmtUsd(perf.totalReturn, 0)}
            (${fmtPct(perf.totalReturnPct)})
            <span class="sub">since ${new Date(fresh.openedAt).toLocaleDateString()}</span>
          </div>
        </div>
        <div class="paper-hero-stats">
          <div class="paper-hero-stat"><div class="l">Cash available</div><div class="v">${fmtUsd(fresh.cash, 2)}</div></div>
          <div class="paper-hero-stat"><div class="l">Open positions</div><div class="v">${perf.tradesOpen}</div></div>
          <div class="paper-hero-stat"><div class="l">Closed trades</div><div class="v">${perf.tradesClosed}</div></div>
          <div class="paper-hero-stat"><div class="l">Win rate</div><div class="v">${perf.tradesClosed > 0 ? (perf.winRate * 100).toFixed(0) + '%' : '—'}</div></div>
        </div>
      </section>

      <!-- Open positions -->
      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Open positions</h2>
            <div class="sub">Mark-to-market uses intrinsic value at the latest underlying price. For accurate mid-quote marks, open the chain on the Technicals view.</div>
          </div>
          <button class="btn ghost" id="pa-refresh">Refresh marks</button>
        </div>
        <div id="pa-open-body" style="overflow-x:auto"></div>
      </section>

      <!-- Trade history -->
      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Trade history</h2>
            <div class="sub">All closed positions, newest first.</div>
          </div>
          ${perf.biggestWin || perf.biggestLoss ? `
            <div class="paper-extremes">
              ${perf.biggestWin ? `<span class="paper-extreme pos">Best: +${fmtUsd(perf.biggestWin.pl, 0)} on ${perf.biggestWin.ticker}</span>` : ''}
              ${perf.biggestLoss ? `<span class="paper-extreme neg">Worst: ${fmtUsd(perf.biggestLoss.pl, 0)} on ${perf.biggestLoss.ticker}</span>` : ''}
            </div>
          ` : ''}
        </div>
        <div id="pa-hist-body" style="overflow-x:auto"></div>
      </section>

      <!-- Account controls -->
      <section class="card">
        <div class="section-head">
          <div>
            <h2>Account controls</h2>
            <div class="sub">Reset wipes all open positions + history and gives you a fresh starting balance.</div>
          </div>
        </div>
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <label class="sub" style="font-size:11px">Starting cash:</label>
          <input id="pa-starting" type="number" step="1000" min="1000" value="${fresh.startingCash}" style="width:120px;padding:8px 10px" />
          <button class="btn ghost" id="pa-reset">Reset account</button>
        </div>
      </section>
    `;

    renderOpenPositions(fresh);
    renderHistory(fresh);

    document.getElementById('pa-refresh').addEventListener('click', () => renderPaperAccount());
    document.getElementById('pa-reset').addEventListener('click', async () => {
      const startVal = Number(document.getElementById('pa-starting').value) || window.PaperAccount.DEFAULT_STARTING_CASH;
      if (!confirm(`Reset paper account?\n\nAll ${fresh.positions.length} open positions and ${fresh.history.length} closed trades will be wiped. New starting cash: ${fmtUsd(startVal, 0)}.\n\nContinue?`)) return;
      await window.PaperAccount.resetAccount(region.key, startVal);
      toast(`Paper account reset to ${fmtUsd(startVal, 0)}`, 'success');
      await renderPaperAccount();
    });
  }

  function renderOpenPositions(account) {
    const root = document.getElementById('pa-open-body');
    if (!root) return;
    const region = window.UI?.getRegion?.() || { currencySymbol: '$' };
    const sym = region.currencySymbol;
    const fmtUsd = (v, d = 2) =>
      (typeof window.fmt?.usd === 'function' ? window.fmt.usd(v, d) : `${sym}${Number(v).toFixed(d)}`);
    const fmtPct = (v) =>
      (typeof window.fmt?.pct === 'function' ? window.fmt.pct(v) : `${(v * 100).toFixed(2)}%`);
    if (!account.positions.length) {
      root.innerHTML = `<div class="empty" style="border:none;padding:20px">No open positions. Find a contract on the Technicals → Options chain panel and click the 💵 button to paper-trade it.</div>`;
      return;
    }
    const fmtExp = (e) => {
      const ms = (typeof e === 'number' ? e : Date.parse(e));
      return Number.isFinite(ms) ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
    };
    const dte = (e) => {
      const ms = (typeof e === 'number' ? e : Date.parse(e));
      return Number.isFinite(ms) ? Math.ceil((ms - Date.now()) / 86_400_000) : null;
    };
    root.innerHTML = `
      <table>
        <thead><tr>
          <th>Ticker</th><th>Type</th><th>Side</th><th>Strike</th><th>#</th>
          <th>Open price</th><th>Current mark</th><th>Expires</th><th>DTE</th>
          <th>Unrealized P&amp;L</th><th></th>
        </tr></thead>
        <tbody>
          ${account.positions.map((p) => {
            const u = window.PaperAccount.unrealizedPnL(p);
            const cls = u.pl >= 0 ? 'pos' : 'neg';
            const d = dte(p.expiry);
            const dteCls = d != null && d < 0 ? 'expired' : d != null && d <= 7 ? 'urgent' : '';
            return `
              <tr data-id="${p.id}">
                <td><strong>${p.ticker}</strong></td>
                <td>${p.type === 'call' ? '<span class="pill blue">CALL</span>' : '<span class="pill purple">PUT</span>'}</td>
                <td>${p.side === 'long' ? '<span class="pill green">LONG</span>' : '<span class="pill red">SHORT</span>'}</td>
                <td>${fmtUsd(p.strike, 2)}</td>
                <td>${p.contracts}</td>
                <td>${fmtUsd(p.openPrice, 2)}</td>
                <td>${fmtUsd(p.currentMark || 0, 2)}</td>
                <td>${fmtExp(p.expiry)}</td>
                <td class="opt-dte ${dteCls}">${d != null ? (d < 0 ? 'EXPIRED' : `${d}d`) : '—'}</td>
                <td class="${cls}"><strong>${u.pl >= 0 ? '+' : ''}${fmtUsd(u.pl, 2)}</strong> <small>${fmtPct(u.plPct)}</small></td>
                <td><button class="btn ghost btn-icon" data-close-pp="${p.id}" title="Close at current mark">Close</button></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
    // Wire close buttons
    root.querySelectorAll('[data-close-pp]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.closePp;
        const p = account.positions.find((x) => x.id === id);
        if (!p) return;
        const region = window.UI?.getRegion?.()?.key || 'US';
        const closePrice = Number(prompt(`Close ${p.contracts}× ${p.ticker} ${p.type.toUpperCase()} ${p.strike} at what price per share?\n\nCurrent mark: ${fmtUsd(p.currentMark || 0, 2)}`, String(p.currentMark || 0)));
        if (!Number.isFinite(closePrice)) return;
        const res = await window.PaperAccount.closePosition(region, id, closePrice, 'manual');
        if (res.ok) {
          toast(`Closed ${p.ticker} — P&L: ${res.closed.pl >= 0 ? '+' : ''}${fmtUsd(res.closed.pl, 2)}`, res.closed.pl >= 0 ? 'success' : 'info');
          await renderPaperAccount();
        } else {
          toast('Close failed: ' + res.error, 'error');
        }
      });
    });
  }

  function renderHistory(account) {
    const root = document.getElementById('pa-hist-body');
    if (!root) return;
    const region = window.UI?.getRegion?.() || { currencySymbol: '$' };
    const sym = region.currencySymbol;
    const fmtUsd = (v, d = 2) =>
      (typeof window.fmt?.usd === 'function' ? window.fmt.usd(v, d) : `${sym}${Number(v).toFixed(d)}`);
    const fmtPct = (v) =>
      (typeof window.fmt?.pct === 'function' ? window.fmt.pct(v) : `${(v * 100).toFixed(2)}%`);
    if (!account.history.length) {
      root.innerHTML = `<div class="empty" style="border:none;padding:20px">No closed trades yet.</div>`;
      return;
    }
    const fmtDate = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    root.innerHTML = `
      <table>
        <thead><tr>
          <th>Closed</th><th>Ticker</th><th>Type</th><th>Side</th><th>Strike</th>
          <th>#</th><th>Open</th><th>Close</th><th>Reason</th><th>P&amp;L</th>
        </tr></thead>
        <tbody>
          ${account.history.map((h) => {
            const cls = h.pl >= 0 ? 'pos' : 'neg';
            return `
              <tr>
                <td><span class="sub">${fmtDate(h.closedAt)}</span></td>
                <td><strong>${h.ticker}</strong></td>
                <td>${h.type === 'call' ? '<span class="pill blue">CALL</span>' : '<span class="pill purple">PUT</span>'}</td>
                <td>${h.side === 'long' ? '<span class="pill green">LONG</span>' : '<span class="pill red">SHORT</span>'}</td>
                <td>${fmtUsd(h.strike, 2)}</td>
                <td>${h.contracts}</td>
                <td>${fmtUsd(h.openPrice, 2)}</td>
                <td>${fmtUsd(h.closePrice, 2)}</td>
                <td><span class="sub">${h.reason === 'expired' ? 'expired' : 'manual'}</span></td>
                <td class="${cls}"><strong>${h.pl >= 0 ? '+' : ''}${fmtUsd(h.pl, 2)}</strong> <small>${fmtPct(h.plPct)}</small></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
  }

  // Expose so the chain's paper-trade button can refresh this view if open
  window.refreshPaperAccount = renderPaperAccount;

  function viewHtml() {
    const region = window.UI?.getRegion?.() || { currencySymbol: '$', label: 'US' };
    return `
      <section class="mini-hero">
        <div>
          <div class="mh-label">Options strategy simulator</div>
          <div class="mh-value" id="os-strat-title">Long Call</div>
          <div class="mh-change" id="os-strat-blurb"><span>Bullish bet with defined risk and unlimited upside.</span></div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">Net cost</div><div class="v" id="os-net">${region.currencySymbol}0</div></div>
          <div class="mh-stat"><div class="l">Max profit</div><div class="v" id="os-maxprofit">—</div></div>
          <div class="mh-stat"><div class="l">Max loss</div><div class="v" id="os-maxloss">—</div></div>
        </div>
      </section>

      <!-- AI strategy wizard: beginner-friendly tap-the-button experience.
           No options jargon needed — user answers four simple questions in
           plain English, AI translates that into a real strategy with strikes
           and legs, populates the simulator. -->
      <section class="card os-ai-card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2 style="display:flex;align-items:center;gap:8px">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><path d="M12 2l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/></svg>
              Ask AI to pick a strategy
            </h2>
            <div class="sub">Don't know which strategy fits your view? Answer 4 simple questions and we'll suggest one with reasoning.</div>
          </div>
        </div>

        <div class="os-wizard-grid">
          <div class="os-q">
            <div class="os-q-label">1. What do you think will happen?</div>
            <div class="os-q-opts" data-q="direction">
              <button class="os-q-opt" data-v="up_a_lot">📈 Up a lot</button>
              <button class="os-q-opt active" data-v="up_a_bit">↗️ Up a little</button>
              <button class="os-q-opt" data-v="sideways">↔️ Stay flat</button>
              <button class="os-q-opt" data-v="down_a_bit">↘️ Down a little</button>
              <button class="os-q-opt" data-v="down_a_lot">📉 Down a lot</button>
              <button class="os-q-opt" data-v="big_move">⚡ Big move (unsure direction)</button>
            </div>
          </div>

          <div class="os-q">
            <div class="os-q-label">2. By when?</div>
            <div class="os-q-opts" data-q="timeframe">
              <button class="os-q-opt" data-v="1w">This week</button>
              <button class="os-q-opt active" data-v="1m">This month</button>
              <button class="os-q-opt" data-v="3m">1–3 months</button>
              <button class="os-q-opt" data-v="6m">3–6 months</button>
            </div>
          </div>

          <div class="os-q">
            <div class="os-q-label">3. How much can you afford to lose if you're wrong?</div>
            <div class="os-q-opts" data-q="risk">
              <button class="os-q-opt" data-v="50">~$50</button>
              <button class="os-q-opt" data-v="200">~$200</button>
              <button class="os-q-opt active" data-v="500">~$500</button>
              <button class="os-q-opt" data-v="1000">~$1,000</button>
              <button class="os-q-opt" data-v="higher">More</button>
            </div>
          </div>

          <div class="os-q">
            <div class="os-q-label">4. Do you already own 100+ shares of this stock?</div>
            <div class="os-q-opts" data-q="ownsShares">
              <button class="os-q-opt" data-v="true">Yes</button>
              <button class="os-q-opt active" data-v="false">No</button>
            </div>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:16px;flex-wrap:wrap;gap:8px">
          <span class="sub" id="os-ai-hint" style="font-size:12px">We'll use ${(window.api?.aiSuggestStrategy ? 'your configured AI provider' : 'rule-based logic')} to pick a strategy.</span>
          <button class="btn" id="os-ai-suggest">Suggest a strategy for me ✨</button>
        </div>

        <!-- AI response callout (hidden until first suggestion) -->
        <div id="os-ai-result" class="os-ai-result" style="display:none">
          <div class="os-ai-result-head">
            <div class="os-ai-result-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><path d="M12 2l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/></svg>
            </div>
            <div class="os-ai-result-title" id="os-ai-strategy">—</div>
            <div class="os-ai-result-provider" id="os-ai-provider"></div>
          </div>
          <div class="os-ai-result-body" id="os-ai-reasoning">—</div>
          <div class="os-ai-result-warnings" id="os-ai-warnings"></div>
          <div class="sub" style="font-size:11px;margin-top:10px">The strategy has been loaded into the simulator below — tweak strikes, premiums, or contracts to taste.</div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Or pick a strategy yourself</h2>
            <div class="sub">Common option setups — click any to load its legs into the builder below.</div>
          </div>
        </div>
        <div class="os-strategy-grid" id="os-strategy-grid">
          ${Object.entries(STRATEGIES).map(([key, s]) => `
            <button class="os-strat-card" data-strat="${key}">
              <div class="os-strat-name">${s.name}</div>
              <div class="os-strat-blurb">${s.blurb}</div>
            </button>
          `).join('')}
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>2. Configure</h2>
            <div class="sub">Pick the underlying, then tweak strikes / premiums / contracts on each leg.</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <label class="sub" style="font-size:11px">Ticker</label>
            <input id="os-ticker" type="text" placeholder="AAPL" style="width:140px;padding:8px 10px" />
            <button class="btn ghost" id="os-load">Load spot price</button>
            <span class="sub" id="os-spot-display">Spot: —</span>
          </div>
        </div>
        <div id="os-legs-wrap" style="overflow-x:auto">
          <table class="os-legs-table">
            <thead>
              <tr>
                <th>Leg</th><th>Side</th><th>Type</th><th>Strike</th>
                <th>Premium/sh</th><th>Contracts</th><th></th>
              </tr>
            </thead>
            <tbody id="os-legs-body"></tbody>
          </table>
        </div>
        <div style="margin-top:12px;display:flex;gap:8px">
          <button class="btn ghost" id="os-add-leg">+ Add leg</button>
          <button class="btn ghost" id="os-add-stock">+ Add 100 shares</button>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>3. Payoff at expiry</h2>
            <div class="sub" id="os-payoff-sub">Sweeping the underlying price from 50% below spot to 50% above. Dashed line = current spot. Green area = profit zones.</div>
          </div>
          <div class="os-be-pills" id="os-be-pills"></div>
        </div>
        <div class="chart-wrap" style="height:380px"><canvas id="os-chart"></canvas></div>
        <div class="chart-explainer">
          <svg class="ce-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
          <div class="ce-body">
            <strong>How to read this:</strong> the curve shows your dollar P&amp;L on expiration day at every possible underlying price.
            Where the curve crosses zero (horizontal line) = <em>break-even</em>. The top of the curve = your max profit, the bottom = your max loss.
            For real-world use, add commissions/fees (typically $0.65/contract on US brokers).
          </div>
        </div>
      </section>
    `;
  }

  function bindHeader() {
    document.getElementById('os-load').addEventListener('click', async () => {
      const t = (document.getElementById('os-ticker').value || '').toUpperCase().trim();
      if (!t) return;
      await loadSpotAndBuild(t, _strategyKey);
    });
    document.getElementById('os-ticker').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.getElementById('os-load').click();
    });
  }

  function bindStrategyPicker() {
    document.querySelectorAll('.os-strat-card').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const k = btn.dataset.strat;
        document.querySelectorAll('.os-strat-card').forEach(b => b.classList.toggle('active', b === btn));
        _strategyKey = k;
        const sym = (document.getElementById('os-ticker').value || '').toUpperCase().trim();
        await loadSpotAndBuild(sym || 'AAPL', k);
      });
    });
    // Mark default active
    const def = document.querySelector(`.os-strat-card[data-strat="long_call"]`);
    if (def) def.classList.add('active');
  }

  function bindLegsTable() {
    // Delegate input + remove handling at the tbody level
    const body = document.getElementById('os-legs-body');
    body.addEventListener('input', (e) => {
      const tr = e.target.closest('tr[data-idx]');
      if (!tr) return;
      const idx = parseInt(tr.dataset.idx);
      const leg = _legs[idx];
      if (!leg) return;
      const field = e.target.dataset.f;
      const v = e.target.value;
      if (field === 'side' || field === 'type') {
        leg[field] = v;
      } else if (field === 'strike' || field === 'premium' || field === 'contracts' || field === 'shares' || field === 'costBasis') {
        leg[field] = parseFloat(v) || 0;
      }
      renderPayoff();
    });
    body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rm]');
      if (!btn) return;
      const idx = parseInt(btn.dataset.rm);
      _legs.splice(idx, 1);
      renderLegsTable();
      renderPayoff();
    });
  }

  /**
   * Wires the AI strategy wizard. Each question is a row of pill buttons —
   * exactly one is "active" at any time per question. On submit, we collect
   * the active picks, call the AI (or fall back to deterministic), and apply
   * the returned strategy + legs to the simulator state.
   */
  function bindAIWizard() {
    const answers = {
      direction:   'up_a_bit',
      timeframe:   '1m',
      risk:        '500',
      ownsShares:  false,
    };

    // Pill toggle for each question — make exactly one active per row
    document.querySelectorAll('.os-q-opts').forEach((row) => {
      const q = row.dataset.q;
      row.querySelectorAll('.os-q-opt').forEach((btn) => {
        btn.addEventListener('click', () => {
          row.querySelectorAll('.os-q-opt').forEach((b) => b.classList.toggle('active', b === btn));
          const v = btn.dataset.v;
          answers[q] = (q === 'ownsShares') ? (v === 'true') : v;
        });
      });
    });

    document.getElementById('os-ai-suggest').addEventListener('click', async () => {
      const btn  = document.getElementById('os-ai-suggest');
      const orig = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span> Thinking…';

      const ticker = (document.getElementById('os-ticker').value || '').toUpperCase().trim() || _ticker || 'AAPL';

      // Pull live spot first so the AI has it
      try {
        const q = await window.api.quote([ticker]);
        const price = Array.isArray(q) && q[0]?.regularMarketPrice;
        _spot = Number.isFinite(price) ? Number(price) : _spot;
      } catch {}

      // Call the IPC handler (it falls back to rule-based if no AI key)
      let res;
      try {
        res = await window.api.aiSuggestStrategy({ inputs: answers, spot: _spot, ticker });
      } catch (e) {
        res = { ok: false, error: 'Strategy lookup failed: ' + (e?.message || e) };
      }

      btn.disabled = false;
      btn.innerHTML = orig;

      if (!res || (!res.ok && !res.strategy)) {
        toast('Strategy lookup failed: ' + (res?.error || 'unknown'), 'error');
        return;
      }

      // Apply legs + render
      _ticker = ticker;
      _legs = Array.isArray(res.legs) ? res.legs : [];
      // The form's "Strategy name" / "Blurb" hero — we override since this is custom
      const titleEl = document.getElementById('os-strat-title');
      const blurbEl = document.getElementById('os-strat-blurb');
      if (titleEl) titleEl.textContent = res.strategy || 'Custom strategy';
      if (blurbEl) blurbEl.innerHTML = `<span>${(res.reasoning || '').split('.')[0]}.</span>`;
      // Clear "active" highlight on strategy cards since the AI picked something custom
      document.querySelectorAll('.os-strat-card').forEach((b) => b.classList.remove('active'));

      // Show the AI result callout
      const resultEl = document.getElementById('os-ai-result');
      const stratEl  = document.getElementById('os-ai-strategy');
      const reasonEl = document.getElementById('os-ai-reasoning');
      const warnEl   = document.getElementById('os-ai-warnings');
      const provEl   = document.getElementById('os-ai-provider');
      if (resultEl) resultEl.style.display = 'block';
      if (stratEl)  stratEl.textContent = res.strategy || 'Strategy';
      if (reasonEl) reasonEl.textContent = res.reasoning || '';
      if (warnEl) {
        const w = Array.isArray(res.warnings) ? res.warnings : [];
        warnEl.innerHTML = w.length ? `<strong>Heads-up:</strong><ul>${w.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '';
      }
      if (provEl) {
        if (res.usedFallback) {
          provEl.textContent = res.error ? `via rule-based fallback · ${res.error.slice(0, 60)}` : 'via rule-based fallback';
          provEl.className = 'os-ai-result-provider fallback';
        } else {
          provEl.textContent = res.provider ? `via ${res.provider}` : '';
          provEl.className = 'os-ai-result-provider';
        }
      }
      // Scroll the result into view
      resultEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      // Re-render the legs table + payoff with the AI's legs
      renderLegsTable();
      renderPayoff();
    });
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function bindActions() {
    document.getElementById('os-add-leg').addEventListener('click', () => {
      const atm = _spot || 100;
      _legs.push({ kind: 'option', type: 'call', side: 'long', strike: atm, premium: estimatePremium('call', atm, _spot || atm), contracts: 1 });
      renderLegsTable();
      renderPayoff();
    });
    document.getElementById('os-add-stock').addEventListener('click', () => {
      _legs.push({ kind: 'stock', side: 'long', shares: 100, costBasis: _spot || 100 });
      renderLegsTable();
      renderPayoff();
    });
  }

  async function loadSpotAndBuild(ticker, strategyKey) {
    _ticker = ticker.toUpperCase();
    _strategyKey = strategyKey;

    // Fetch live spot
    try {
      const q = await window.api.quote([_ticker]);
      const price = Array.isArray(q) && q[0]?.regularMarketPrice;
      _spot = Number.isFinite(price) ? Number(price) : null;
    } catch {
      _spot = null;
    }
    const display = document.getElementById('os-spot-display');
    const curSym = window.UI?.getRegion?.()?.currencySymbol || '$';
    if (display) display.textContent = _spot ? `Spot: ${curSym}${_spot.toFixed(2)}` : 'Spot: not found — using $100 placeholder';

    const spot = _spot || 100;
    const atm = round1(spot);
    const strat = STRATEGIES[strategyKey] || STRATEGIES.long_call;
    _legs = strat.build(_ticker, spot, atm);

    // Header
    document.getElementById('os-strat-title').textContent = strat.name;
    document.getElementById('os-strat-blurb').innerHTML = `<span>${strat.blurb}</span>`;

    renderLegsTable();
    renderPayoff();
  }

  function renderLegsTable() {
    const body = document.getElementById('os-legs-body');
    if (!body) return;
    body.innerHTML = _legs.map((leg, i) => {
      if (leg.kind === 'stock') {
        return `
          <tr data-idx="${i}">
            <td><strong>Stock</strong><br><small class="sub">${_ticker}</small></td>
            <td>
              <select data-f="side">
                <option value="long"  ${leg.side === 'long' ? 'selected' : ''}>Long</option>
                <option value="short" ${leg.side === 'short' ? 'selected' : ''}>Short</option>
              </select>
            </td>
            <td>—</td>
            <td>—</td>
            <td><input type="number" step="any" data-f="costBasis" value="${leg.costBasis}" style="width:90px" placeholder="cost/sh" /></td>
            <td><input type="number" step="1" min="0" data-f="shares" value="${leg.shares}" style="width:90px" placeholder="shares" /></td>
            <td><button class="btn ghost btn-icon" data-rm="${i}" title="Remove">✕</button></td>
          </tr>`;
      }
      return `
        <tr data-idx="${i}">
          <td><strong>${leg.type === 'call' ? 'Call' : 'Put'}</strong></td>
          <td>
            <select data-f="side">
              <option value="long"  ${leg.side === 'long' ? 'selected' : ''}>Long</option>
              <option value="short" ${leg.side === 'short' ? 'selected' : ''}>Short</option>
            </select>
          </td>
          <td>
            <select data-f="type">
              <option value="call" ${leg.type === 'call' ? 'selected' : ''}>Call</option>
              <option value="put"  ${leg.type === 'put'  ? 'selected' : ''}>Put</option>
            </select>
          </td>
          <td><input type="number" step="any" data-f="strike"  value="${leg.strike}"   style="width:90px" /></td>
          <td><input type="number" step="any" data-f="premium" value="${leg.premium}"  style="width:90px" /></td>
          <td><input type="number" step="1" min="1" data-f="contracts" value="${leg.contracts}" style="width:70px" /></td>
          <td><button class="btn ghost btn-icon" data-rm="${i}" title="Remove">✕</button></td>
        </tr>`;
    }).join('');
  }

  function renderPayoff() {
    const canvas = document.getElementById('os-chart');
    if (!canvas || typeof Chart === 'undefined') return;
    const curSym = window.UI?.getRegion?.()?.currencySymbol || '$';
    const spot = _spot || 100;
    const lo = spot * 0.5, hi = spot * 1.5;
    const N = 200;
    const xs = [], ys = [];
    for (let i = 0; i <= N; i++) {
      const S = lo + (i / N) * (hi - lo);
      xs.push(S);
      let p = 0;
      for (const leg of _legs) {
        if (leg.kind === 'stock') {
          const sign = leg.side === 'short' ? -1 : 1;
          p += sign * (S - Number(leg.costBasis || 0)) * Number(leg.shares || 0);
        } else {
          const isCall = leg.type === 'call';
          const intrinsic = isCall ? Math.max(0, S - leg.strike) : Math.max(0, leg.strike - S);
          const sign = leg.side === 'short' ? -1 : 1;
          p += sign * (intrinsic - Number(leg.premium)) * Number(leg.contracts || 0) * 100;
        }
      }
      ys.push(p);
    }
    // Stats
    const maxProfit = Math.max(...ys);
    const maxLoss   = Math.min(...ys);
    let net = 0;
    for (const leg of _legs) {
      if (leg.kind !== 'option') continue;
      const sign = leg.side === 'short' ? +1 : -1;
      net += sign * Number(leg.premium || 0) * Number(leg.contracts || 0) * 100;
    }
    // Break-evens (sign changes in payoff curve)
    const breakevens = [];
    for (let i = 1; i < ys.length; i++) {
      if ((ys[i-1] <= 0 && ys[i] > 0) || (ys[i-1] >= 0 && ys[i] < 0)) {
        const t = ys[i-1] / (ys[i-1] - ys[i]);
        breakevens.push(xs[i-1] + t * (xs[i] - xs[i-1]));
      }
    }
    const fmtMoney = (v) => Number.isFinite(v) ? `${curSym}${Math.round(v).toLocaleString()}` : '—';
    // Header tiles
    const netEl = document.getElementById('os-net');
    if (netEl) {
      netEl.textContent = (net >= 0 ? '+' : '') + fmtMoney(net);
      netEl.style.color = net >= 0 ? 'var(--green-2)' : 'var(--red-2)';
    }
    const mpEl = document.getElementById('os-maxprofit');
    const mlEl = document.getElementById('os-maxloss');
    // Detect "unlimited" — payoff still rising at chart boundary
    const profitUnlimited = ys[ys.length - 1] >= maxProfit - 0.01;
    const lossUnlimited   = ys[0] <= maxLoss + 0.01 && ys[0] < 0;
    if (mpEl) { mpEl.textContent = profitUnlimited && maxProfit > 0 ? 'Unlimited' : fmtMoney(maxProfit); mpEl.style.color = 'var(--green-2)'; }
    if (mlEl) { mlEl.textContent = lossUnlimited ? 'Unlimited' : fmtMoney(maxLoss); mlEl.style.color = 'var(--red-2)'; }
    // Break-even pills
    const bePillsEl = document.getElementById('os-be-pills');
    if (bePillsEl) {
      bePillsEl.innerHTML = breakevens.length
        ? breakevens.map((b) => `<span class="os-be-pill">Break-even: ${curSym}${b.toFixed(2)}</span>`).join('')
        : '<span class="os-be-pill os-be-pill-empty">No break-even in range</span>';
    }
    // Chart
    if (canvas._chart) canvas._chart.destroy();
    const greenSeg = ys.map((y) => y >= 0 ? y : null);
    const redSeg   = ys.map((y) => y < 0 ? y : null);
    canvas._chart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: xs.map((x) => x.toFixed(2)),
        datasets: [
          { data: greenSeg, borderColor: '#00d09c', backgroundColor: 'rgba(0,208,156,0.18)', fill: { target: { value: 0 } }, tension: 0.1, pointRadius: 0, borderWidth: 2, spanGaps: false },
          { data: redSeg,   borderColor: '#ff5470', backgroundColor: 'rgba(255,84,112,0.18)', fill: { target: { value: 0 } }, tension: 0.1, pointRadius: 0, borderWidth: 2, spanGaps: false },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (it) => `${curSym}${parseFloat(it[0].label).toFixed(2)}`,
              label: (it) => `P&L: ${it.parsed.y >= 0 ? '+' : ''}${curSym}${Math.round(it.parsed.y).toLocaleString()}`,
            },
          },
        },
        interaction: { intersect: false, mode: 'index' },
        scales: {
          x: { ticks: { color: '#aab4cf', maxTicksLimit: 10 }, grid: { color: 'rgba(255,255,255,0.05)' }, title: { display: true, text: `Underlying price at expiry (spot ${curSym}${spot.toFixed(2)})`, color: '#6e7a99' } },
          y: { ticks: { color: '#aab4cf' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        },
      },
    });
  }

  window.VIEWS.optionsSim = render;
})();
