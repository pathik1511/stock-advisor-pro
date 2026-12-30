/**
 * Watchlist view — track tickers with live quotes, with price targets per entry.
 * Persisted via electron-store under key 'watchlist'.
 *
 * Entry schema: { ticker, buy, sell, notes, addedAt }
 *
 * Older versions of the app (and the Recommendations view, before May 2026)
 * wrote entries with `symbol` / `note` instead of `ticker` / `notes`, which
 * caused them to render as "undefined" in this view. We now migrate those
 * entries on load and accept either field name when reading.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  let liveSub = null;

  // Curated list of liquid US-listed ETFs that track precious metals + commodities.
  // We use ETFs (not futures like GC=F) because they trade during regular market
  // hours, work with Finnhub real-time streaming, and behave like normal stocks.
  const COMMODITIES = [
    { ticker: 'GLD',  label: 'Gold',        emoji: '🥇' },
    { ticker: 'SLV',  label: 'Silver',      emoji: '🥈' },
    { ticker: 'PPLT', label: 'Platinum',    emoji: '⚪' },
    { ticker: 'PALL', label: 'Palladium',   emoji: '⚪' },
    { ticker: 'CPER', label: 'Copper',      emoji: '🟫' },
    { ticker: 'USO',  label: 'Oil (WTI)',   emoji: '🛢️' },
    { ticker: 'UNG',  label: 'Natural Gas', emoji: '🔥' },
    { ticker: 'DBA',  label: 'Agriculture', emoji: '🌾' },
    { ticker: 'URA',  label: 'Uranium',     emoji: '☢️' },
  ];

  // Normalize any legacy entries so the rest of the view can rely on { ticker, notes }.
  function migrate(entries) {
    let changed = false;
    const out = (Array.isArray(entries) ? entries : []).map((w) => {
      if (!w || typeof w !== 'object') return null;
      const ticker = (w.ticker || w.symbol || '').toString().toUpperCase().trim();
      if (!ticker) { changed = true; return null; }
      const fixed = {
        ticker,
        buy:    w.buy ?? null,
        sell:   w.sell ?? null,
        notes:  w.notes ?? w.note ?? '',
        addedAt: w.addedAt || Date.now(),
      };
      if (w.ticker !== ticker || w.notes === undefined || w.symbol || w.note !== undefined) {
        changed = true;
      }
      return fixed;
    }).filter(Boolean);
    return { list: out, changed };
  }

  async function render(root) {
    // Clean up previous subscription on re-render
    if (liveSub) { liveSub.dispose(); liveSub = null; }
    const raw = await window.UI.regionStoreGet('watchlist', []);
    const { list: wl, changed } = migrate(raw);
    if (changed) {
      // Persist the cleaned-up list so future loads are fast and the user
      // never sees "undefined" again, even if they had broken entries from
      // older builds.
      await window.UI.regionStoreSet('watchlist',wl);
    }

    const commodityChips = COMMODITIES.map(c =>
      `<button class="btn ghost w-quick" data-quick="${c.ticker}" title="${c.label} ETF — adds ${c.ticker} to your watchlist">${c.emoji} ${c.label} <span class="sub" style="font-size:10.5px;margin-left:4px">${c.ticker}</span></button>`
    ).join('');

    root.innerHTML = `
      <!-- HERO -->
      <section class="mini-hero">
        <div>
          <div class="mh-label">Watchlist</div>
          <div class="mh-value gradient" id="w-hero-count">0</div>
          <div class="mh-change up">
            <span>${wl.length === 0 ? 'add a ticker to start tracking' : `${wl.length} ticker${wl.length === 1 ? '' : 's'} watched`}</span>
          </div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">With buy target</div><div class="v" id="w-hero-buy">0</div></div>
          <div class="mh-stat"><div class="l">With sell target</div><div class="v" id="w-hero-sell">0</div></div>
        </div>
      </section>

      <details class="customize-panel" ${wl.length === 0 ? 'open' : ''} style="margin-bottom:16px">
        <summary>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px"><path d="M12 5v14M5 12h14"/></svg>
          <span>Add to watchlist</span>
          <span class="customize-summary">${wl.length} ticker${wl.length === 1 ? '' : 's'} watched · gold/silver chips inside</span>
        </summary>
        <div style="padding:14px 0 0">
          <div class="sub" style="margin-bottom:14px;font-size:12.5px;line-height:1.55">
            Type any US ticker, or click a quick-add chip for the most common metals &amp; commodity ETFs.
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px">
            ${commodityChips}
          </div>
          <div class="form-row">
            <div><label>Ticker</label><input id="w-ticker" type="text" placeholder="e.g. NVDA, GLD, BTC-USD" autocomplete="off" /></div>
            <div><label>Buy below ($, optional)</label><input id="w-buy" type="number" step="any" placeholder="800"/></div>
            <div><label>Sell above ($, optional)</label><input id="w-sell" type="number" step="any" placeholder="1200"/></div>
            <div><label>Notes</label><input id="w-notes" type="text" placeholder="AI beneficiary"/></div>
          </div>
          <div style="margin-top:12px">
            <button class="btn" id="w-add">Add</button>
            <button class="btn secondary" id="w-refresh">Refresh live prices</button>
          </div>
        </div>
      </details>

      <section class="card">
        <div class="section-head"><div><h2>Your watchlist (${wl.length})</h2><div class="sub">Click ticker to open technicals</div></div></div>
        <div id="w-list"></div>
      </section>
    `;

    // Animate the hero counters from 0 to their targets
    if (window.UI?.animNumber) {
      const intFmt = (v) => Math.round(v).toString();
      const c = document.getElementById('w-hero-count');
      const b = document.getElementById('w-hero-buy');
      const s = document.getElementById('w-hero-sell');
      if (c) window.UI.animNumber(c, wl.length, { formatter: intFmt, duration: 600 });
      if (b) window.UI.animNumber(b, wl.filter(w => w.buy  != null).length, { formatter: intFmt, duration: 600 });
      if (s) window.UI.animNumber(s, wl.filter(w => w.sell != null).length, { formatter: intFmt, duration: 600 });
    }

    async function addEntry(ticker, opts = {}) {
      ticker = (ticker || '').toUpperCase().trim();
      if (!ticker) { toast('Ticker required', 'error'); return false; }
      const cur = migrate(await window.UI.regionStoreGet('watchlist', [])).list;
      if (cur.find(w => w.ticker === ticker)) {
        toast(`${ticker} already in watchlist`, 'error');
        return false;
      }
      cur.push({
        ticker,
        buy:   opts.buy   ?? null,
        sell:  opts.sell  ?? null,
        notes: opts.notes ?? '',
        addedAt: Date.now(),
      });
      await window.UI.regionStoreSet('watchlist',cur);
      toast(`Added ${ticker}`, 'success');
      render(root);
      return true;
    }

    document.getElementById('w-add').addEventListener('click', async () => {
      const ticker = document.getElementById('w-ticker').value.toUpperCase().trim();
      const buy  = parseFloat(document.getElementById('w-buy').value)  || null;
      const sell = parseFloat(document.getElementById('w-sell').value) || null;
      const notes = document.getElementById('w-notes').value.trim();
      await addEntry(ticker, { buy, sell, notes });
    });

    // Quick-add commodity chips — one click adds the ETF
    root.querySelectorAll('.w-quick').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.quick;
        const meta = COMMODITIES.find(c => c.ticker === t);
        const notes = meta ? `${meta.label} ETF` : '';
        addEntry(t, { notes });
      });
    });

    document.getElementById('w-refresh').addEventListener('click', () => refresh(wl, true));

    await refresh(wl);
  }

  async function refresh(wl, clearCache = false) {
    const root = document.getElementById('w-list');
    if (!wl.length) { root.innerHTML = '<div class="empty">Watchlist is empty. Add tickers above.</div>'; return; }
    root.innerHTML = window.UI?.skeleton ? window.UI.skeleton('rows', { count: Math.min(wl.length, 6), height: 56 }) : `<div class="loading"><span class="spinner"></span> Loading live prices…</div>`;
    if (clearCache) window.APP_STATE.cache.clear();

    const tickers = wl.map(w => w.ticker);
    const quotes = await window.dataLayer.getQuotes(tickers);
    const byS = new Map(quotes.map(q => [q.symbol, q]));

    root.innerHTML = `
      <div style="overflow-x:auto">
        <table>
          <thead><tr>
            <th>Ticker</th><th>Price</th><th>Chg %</th>
            <th class="sparkline-cell">30d trend</th>
            <th>52-wk range</th>
            <th>Buy below</th><th>Sell above</th><th>Signal</th><th>Notes</th><th></th>
          </tr></thead>
          <tbody>
            ${wl.map((w, i) => {
              const q = byS.get(w.ticker);
              const price = q?.regularMarketPrice;
              const chg   = q?.regularMarketChangePercent;
              const name  = q?.shortName || q?.longName || '';
              let signal = '<span class="pill">watch</span>';
              if (price != null && w.buy != null && price <= w.buy) signal = '<span class="pill green">BUY trigger</span>';
              if (price != null && w.sell != null && price >= w.sell) signal = '<span class="pill red">SELL trigger</span>';
              const logo = window.UI ? window.UI.tickerLogo(w.ticker, 30) : '';
              return `
                <tr data-sym="${w.ticker}">
                  <td class="cell-ticker with-logo" style="cursor:pointer" data-open="${w.ticker}">
                    ${logo}
                    <span class="tl-text">
                      <strong>${w.ticker}</strong>
                      <small>${name}</small>
                    </span>
                  </td>
                  <td class="wl-price" data-base="${q?.regularMarketPreviousClose ?? price ?? ''}">${price != null ? fmt.usd(price, 2) : '—'}</td>
                  <td class="wl-chg ${chg>=0?'pos':'neg'}">${fmt.change(chg)}</td>
                  <td class="sparkline-cell" data-spark="${w.ticker}"><span class="skeleton" style="width:80px;height:24px"></span></td>
                  <td>${q ? fmt.usd(q.fiftyTwoWeekLow,2) + ' – ' + fmt.usd(q.fiftyTwoWeekHigh,2) : '—'}</td>
                  <td class="wl-buy" data-buy="${w.buy ?? ''}">${w.buy != null ? fmt.usd(w.buy, 2) : '—'}</td>
                  <td class="wl-sell" data-sell="${w.sell ?? ''}">${w.sell != null ? fmt.usd(w.sell, 2) : '—'}</td>
                  <td class="wl-signal">${signal}</td>
                  <td>${w.notes || ''}</td>
                  <td style="white-space:nowrap">
                    <button class="btn ghost btn-icon" data-alert-row="${w.ticker}" data-alert-price="${price ?? 0}" title="Set price alert">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>
                    </button>
                    <button class="btn ghost btn-icon" data-del="${i}" title="Remove from watchlist">✕</button>
                  </td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
    root.querySelectorAll('[data-open]').forEach(td => td.addEventListener('click', () => window.openTicker(td.dataset.open)));

    // Per-row alert button — opens the same alert quick-add modal we use elsewhere
    root.querySelectorAll('[data-alert-row]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const sym = btn.dataset.alertRow;
        const price = parseFloat(btn.dataset.alertPrice) || 0;
        if (typeof window.openAlertQuickAdd === 'function') {
          window.openAlertQuickAdd(sym, price);
        } else if (window.navigate) {
          window.navigate('alerts');
          toast(`Set an alert for ${sym} on the Alerts view`, 'info');
        }
      });
    });

    // Fetch sparkline history for all tickers in parallel, then render
    if (window.UI?.loadSparklineHistory) {
      window.UI.loadSparklineHistory(tickers, { days: 30 }).then((histBy) => {
        for (const t of tickers) {
          const cell = root.querySelector(`[data-spark="${t}"]`);
          if (cell) cell.innerHTML = window.UI.sparkline(histBy[t] || []);
        }
      }).catch(() => { /* sparklines are best-effort polish */ });
    }
    root.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async () => {
      const i = parseInt(btn.dataset.del);
      const cur = await window.UI.regionStoreGet('watchlist', []);
      cur.splice(i, 1);
      await window.UI.regionStoreSet('watchlist',cur);
      refresh(cur);
    }));

    // Subscribe to live ticks for all watchlist symbols
    if (liveSub) { liveSub.dispose(); liveSub = null; }
    liveSub = window.Realtime?.subscribe(wl.map(w => w.ticker), (symbol, tick, prev) => {
      const row = root.querySelector(`tr[data-sym="${symbol}"]`);
      if (!row) return;
      const priceEl = row.querySelector('.wl-price');
      const chgEl   = row.querySelector('.wl-chg');
      const sigEl   = row.querySelector('.wl-signal');
      const buy  = parseFloat(row.querySelector('.wl-buy')?.dataset.buy);
      const sell = parseFloat(row.querySelector('.wl-sell')?.dataset.sell);
      const base = parseFloat(priceEl?.dataset.base);
      if (priceEl) {
        priceEl.textContent = fmt.usd(tick.price, 2);
        flashPrice(priceEl, tick.price, prev);
      }
      if (chgEl && !isNaN(base) && base > 0) {
        const pct = (tick.price - base) / base;
        chgEl.textContent = fmt.change(pct * 100);
        chgEl.classList.remove('pos', 'neg');
        chgEl.classList.add(pct >= 0 ? 'pos' : 'neg');
      }
      if (sigEl) {
        let signal = '<span class="pill">watch</span>';
        if (!isNaN(buy)  && tick.price <= buy)  signal = '<span class="pill green">BUY trigger</span>';
        if (!isNaN(sell) && tick.price >= sell) signal = '<span class="pill red">SELL trigger</span>';
        sigEl.innerHTML = signal;
      }
    });
  }

  window.VIEWS.watchlist = render;
})();
