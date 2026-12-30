/**
 * Portfolio view — user's real holdings with cost basis + live P&L.
 * Persists via electron-store (store:portfolio).
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  let liveSub = null;
  const VALUE_TF = ['1W', '1M', '3M', '6M', 'YTD', '1Y', 'ALL'];
  const ALLOC_TF = ['Now', '1M', '3M', '6M', 'YTD', '1Y', '5Y'];

  /* ============================================================
     Position merging — when a user buys more shares of a ticker
     they already own, we collapse it into a single row with a
     weighted-average cost basis instead of leaving multiple rows.
     ============================================================ */

  /**
   * Merge a new lot into a portfolio list.
   * If the ticker already exists → recompute weighted-avg cost,
   * sum shares, preserve DRIP state + earliest addedAt/date.
   * Otherwise → append as a new row.
   *
   * Returns { list, merged: boolean, index: number }
   *   - list: the updated list (mutated in place)
   *   - merged: true if combined with an existing row
   *   - index: position of the (possibly merged) row in the list
   */
  function mergeIntoExisting(list, newLot) {
    const arr = Array.isArray(list) ? list : [];
    const t = (newLot.ticker || '').toUpperCase().trim();
    const idx = arr.findIndex((h) => (h.ticker || '').toUpperCase() === t);

    if (idx === -1) {
      arr.push({ ...newLot, ticker: t });
      return { list: arr, merged: false, index: arr.length - 1 };
    }

    const existing = arr[idx];
    const oldShares = Number(existing.shares) || 0;
    const oldCost   = Number(existing.cost)   || 0;
    const addShares = Number(newLot.shares)   || 0;
    const addCost   = Number(newLot.cost)     || 0;

    const totalShares = oldShares + addShares;
    const totalValue  = oldShares * oldCost + addShares * addCost;
    const avgCost     = totalShares > 0 ? totalValue / totalShares : 0;

    // Earliest addedAt — DRIP backfill needs the actual first-buy date
    const oldAddedAt = Number(existing.addedAt) || 0;
    const newAddedAt = Number(newLot.addedAt)   || Date.now();
    const earliestAddedAt =
      oldAddedAt && newAddedAt
        ? Math.min(oldAddedAt, newAddedAt)
        : (oldAddedAt || newAddedAt);

    // Earliest user-entered purchase date string (YYYY-MM-DD)
    function _earliestDate(a, b) {
      if (!a) return b || '';
      if (!b) return a || '';
      const ta = Date.parse(a), tb = Date.parse(b);
      if (!Number.isFinite(ta)) return b;
      if (!Number.isFinite(tb)) return a;
      return ta <= tb ? a : b;
    }

    arr[idx] = {
      // Preserve DRIP state from the EXISTING row — the new lot inherits
      // its parent's reinvestment behavior automatically.
      ...existing,
      ticker: t,
      shares: totalShares,
      cost: avgCost,
      addedAt: earliestAddedAt,
      date: _earliestDate(existing.date, newLot.date),
    };
    return { list: arr, merged: true, index: idx };
  }

  /**
   * Collapse all duplicate-ticker rows in a list into single positions.
   * Used by the one-time legacy migration on first render after this
   * feature ships.
   */
  function consolidateDuplicates(list) {
    const arr = Array.isArray(list) ? list : [];
    const out = [];
    for (const h of arr) {
      mergeIntoExisting(out, h);
    }
    return out;
  }

  // Expose for technicals.js quick-add modal + other call sites
  window.PortfolioMerge = { mergeIntoExisting, consolidateDuplicates };

  async function render(root) {
    if (liveSub) { liveSub.dispose(); liveSub = null; }
    // Read via the regional helper which uses the colon-separated key
    // (`portfolio:US`) — the dot version collides with electron-store's
    // nested-key handling and silently loses writes.
    let holdings = await window.UI.regionStoreGet('portfolio', []);
    if (!Array.isArray(holdings)) holdings = [];
    const region = window.UI?.getRegion?.()?.key || 'US';
    console.log('[portfolio] render', { region, key: `portfolio:${region}`, count: holdings.length });

    // One-time legacy auto-merge: collapse duplicate-ticker rows (e.g. JEPQ
    // bought across multiple sessions) into single positions with weighted-
    // average cost basis. Guarded by a per-region flag so it only runs once.
    try {
      const flagKey = `portfolio:mergedDupes:${region}`;
      const alreadyDone = await window.api.storeGet(flagKey, false);
      const tickers = holdings.map(h => (h.ticker || '').toUpperCase());
      const hasDupes = new Set(tickers).size !== tickers.length;
      if (!alreadyDone && hasDupes) {
        const before = holdings.length;
        holdings = consolidateDuplicates(holdings);
        await window.UI.regionStoreSet('portfolio', holdings);
        await window.api.storeSet(flagKey, true);
        const collapsed = before - holdings.length;
        console.log(`[portfolio] auto-merged ${collapsed} duplicate row(s) for ${region}`);
        if (typeof toast === 'function' && collapsed > 0) {
          toast(`Cleaned up ${collapsed} duplicate row${collapsed === 1 ? '' : 's'} — positions merged with weighted-avg cost`, 'info');
        }
      } else if (!alreadyDone) {
        // No dupes, but still mark done so we don't run the check every render
        await window.api.storeSet(flagKey, true);
      }
    } catch (e) {
      console.warn('[portfolio] dupe-merge failed (non-fatal):', e);
    }

    root.innerHTML = `
      <!-- HERO -->
      <section class="mini-hero" id="p-hero">
        <div>
          <div class="mh-label">Total portfolio value</div>
          <div class="mh-value gradient" id="p-hero-value">$0.00</div>
          <div class="mh-change" id="p-hero-change">
            <span id="p-hero-change-text">add a holding to begin</span>
          </div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">Cost basis</div><div class="v" id="p-hero-cost">$0</div></div>
          <div class="mh-stat"><div class="l">Total P&amp;L</div><div class="v" id="p-hero-pl">$0</div></div>
          <div class="mh-stat"><div class="l">Today</div><div class="v" id="p-hero-today">$0</div></div>
        </div>
      </section>

      <!-- BIG CHART — total portfolio value over time (the showpiece) -->
      <section class="card focal-chart" id="p-chart-card" style="margin-bottom:16px;display:${holdings.length ? 'block' : 'none'}">
        <div class="section-head">
          <div>
            <h2 style="font-size:var(--fs-3);line-height:var(--lh-3)">Portfolio value over time</h2>
            <div class="sub" id="p-chart-sub">Computed from your holdings × historical closes</div>
          </div>
          ${window.Timeframe.html('p-value', VALUE_TF, '1Y')}
        </div>
        <div class="chart-wrap" style="height:336px;position:relative">
          <canvas id="p-value-chart"></canvas>
        </div>
      </section>

      <details class="customize-panel" ${holdings.length === 0 ? 'open' : ''} style="margin-bottom:16px">
        <summary>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px"><path d="M12 5v14M5 12h14"/></svg>
          <span>Add a holding</span>
          <span class="customize-summary">${holdings.length} holding${holdings.length === 1 ? '' : 's'} tracked</span>
        </summary>
        <div class="form-row" style="margin-top:16px">
          <div><label>Ticker</label><input id="p-ticker" type="text" placeholder="e.g. AAPL" /></div>
          <div><label>Shares</label><input id="p-shares" type="number" min="0" step="any" placeholder="10" /></div>
          <div><label>Cost basis per share ($)</label><input id="p-cost" type="number" min="0" step="any" placeholder="150.00" /></div>
          <div><label>Purchase date (optional)</label><input id="p-date" type="text" placeholder="YYYY-MM-DD" /></div>
        </div>
        <div style="margin-top:16px"><button class="btn" id="p-add">Add to portfolio</button></div>
      </details>

      <section class="card" style="margin-bottom:16px;display:none" id="p-summary-card">
        <div class="section-head"><div><h2>Summary</h2><div class="sub">Live values recalculated on each view load</div></div></div>
        <div id="p-summary" class="grid g-4"></div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head"><div><h2>Holdings</h2><div class="sub">Click a ticker to open technicals</div></div>
          <div class="trend-bar"><span class="sub">Trend</span><div id="p-trend-tf"></div></div></div>
        <div id="p-holdings"></div>
      </section>

      <!-- REALIZED — closed sales, booked gains/losses -->
      <section class="card" style="margin-bottom:16px" id="p-realized-card">
        <div class="section-head">
          <div>
            <h2>Realized P&amp;L</h2>
            <div class="sub">Gains and losses you've actually booked by selling</div>
          </div>
          <div style="display:flex;gap:8px"><button class="btn ghost" id="p-journal">Export for AI</button><button class="btn ghost" id="p-realized-export">Export CSV</button></div>
        </div>
        <div id="p-realized"></div>
      </section>

      <!-- OPTIONS — calls and puts the user owns -->
      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Options</h2>
            <div class="sub" id="p-opt-sub">Calls and puts in your ${window.UI?.getRegion?.()?.label || 'US'} account · 100 shares per contract</div>
          </div>
          <div class="p-opt-totals" id="p-opt-totals" style="display:none">
            <span class="p-opt-totals-item">Cost: <strong id="p-opt-cost">$0</strong></span>
            <span class="p-opt-totals-item">Value: <strong id="p-opt-value">$0</strong></span>
            <span class="p-opt-totals-item">P&amp;L: <strong id="p-opt-pl">$0</strong></span>
          </div>
        </div>

        <details class="customize-panel" id="p-opt-form-panel" style="margin-bottom:16px">
          <summary>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px"><path d="M12 5v14M5 12h14"/></svg>
            <span>Add an option contract</span>
            <span class="customize-summary" id="p-opt-count-sum">no contracts yet</span>
          </summary>
          <div class="opt-add-grid" style="margin-top:16px">
            <div><label>Ticker</label><input id="po-ticker" type="text" placeholder="AAPL / RY.TO / RELIANCE.NS" /></div>
            <div>
              <label>Type</label>
              <select id="po-type">
                <option value="call">Call</option>
                <option value="put">Put</option>
              </select>
            </div>
            <div>
              <label>Side</label>
              <select id="po-side">
                <option value="long">Long (bought)</option>
                <option value="short">Short (sold)</option>
              </select>
            </div>
            <div><label>Strike</label><input id="po-strike" type="number" step="any" min="0" placeholder="150" /></div>
            <div><label>Expiry</label><input id="po-expiry" type="text" placeholder="YYYY-MM-DD" /></div>
            <div><label>Contracts</label><input id="po-contracts" type="number" min="1" step="1" placeholder="1" value="1" /></div>
            <div><label>Premium per share</label><input id="po-premium" type="number" min="0" step="any" placeholder="2.45" /></div>
            <div><label>Notes (optional)</label><input id="po-notes" type="text" placeholder="e.g. earnings play" /></div>
          </div>
          <div style="margin-top:16px"><button class="btn" id="p-opt-add">Add contract</button></div>
        </details>

        <div id="p-opt-list"></div>
      </section>

      <section class="card">
        <div class="section-head"><div><h2>Allocation</h2><div class="sub"><span id="p-alloc-sub">By current market value</span> · spreading weight reduces risk through <span data-glossary="diversification">diversification</span></div></div>
          ${window.Timeframe.html('p-alloc', ALLOC_TF, 'Now')}</div>
        <div class="chart-wrap" style="height:320px"><canvas id="p-alloc"></canvas></div>
      </section>
    `;

    document.getElementById('p-add').addEventListener('click', async () => {
      const addBtn = document.getElementById('p-add');
      const tickerEl = document.getElementById('p-ticker');
      const sharesEl = document.getElementById('p-shares');
      const costEl   = document.getElementById('p-cost');
      const dateEl   = document.getElementById('p-date');

      try {
        // Normalize ticker (uppercase, trim, strip whitespace; keep '.' and '-'
        // and '=' so suffixes like .NS / .BO / -USD / =F all survive)
        const ticker = (tickerEl.value || '').toUpperCase().trim();

        // Numeric fields — accept comma-decimals (e.g. "0,50" → 0.50) for
        // users in regions that use commas. parseFloat alone would stop at
        // the comma, silently giving wrong numbers.
        const parseNum = (s) => {
          const cleaned = String(s || '').trim().replace(/,/g, '.');
          const v = parseFloat(cleaned);
          return Number.isFinite(v) ? v : NaN;
        };
        const shares = parseNum(sharesEl.value);
        const cost   = parseNum(costEl.value);
        const date   = (dateEl.value || '').trim();

        // Per-field validation with specific messages — generic
        // "Enter ticker, shares and cost" hides which field is wrong.
        if (!ticker) {
          toast('Ticker is required (e.g. FRMI, AAPL, RELIANCE.NS).', 'error');
          tickerEl.focus(); return;
        }
        if (!Number.isFinite(shares) || shares <= 0) {
          toast('Enter a positive share count (e.g. 100 or 0.5 for fractional).', 'error');
          sharesEl.focus(); return;
        }
        // Cost = 0 is allowed (gift shares, IPO allotment, free stock). Only
        // reject negative or non-numeric.
        if (!Number.isFinite(cost) || cost < 0) {
          toast('Cost basis must be a number 0 or greater (e.g. 1.50). For gift shares, enter 0.', 'error');
          costEl.focus(); return;
        }

        // Confirm the ticker actually resolves on Yahoo before saving — this
        // catches typos like "FRMII" or "AAPP" early, instead of you only
        // discovering it when the row shows "—" forever. If the lookup itself
        // fails (network), we still allow the save with a warning.
        const origLabel = addBtn.textContent;
        addBtn.disabled = true;
        addBtn.textContent = 'Verifying ticker…';
        let quoteOk = null;
        try {
          const qs = await window.api.quote([ticker]);
          quoteOk = Array.isArray(qs) && qs.length > 0 && qs[0]?.regularMarketPrice != null;
        } catch (e) {
          console.warn('[portfolio] ticker verify failed (saving anyway):', e?.message);
          quoteOk = null; // unknown — allow save
        }
        addBtn.disabled = false;
        addBtn.textContent = origLabel;

        if (quoteOk === false) {
          // Definitively no data on Yahoo — likely a typo. Confirm before saving.
          if (!confirm(`We couldn't find live data for "${ticker}" on Yahoo Finance.\n\nThis usually means a typo or a delisted ticker. Common formats:\n  US stocks    AAPL, NVDA, FRMI\n  Indian       RELIANCE.NS, TCS.NS\n  ETFs/futures GLD, GC=F\n  Crypto       BTC-USD\n\nAdd it anyway?`)) {
            tickerEl.focus(); return;
          }
        }

        const cur = await window.UI.regionStoreGet('portfolio', []);
        const baseList = Array.isArray(cur) ? cur : [];
        // Merge into existing position if this ticker is already in the
        // portfolio (weighted-avg cost basis, summed shares, earliest
        // addedAt). Otherwise append a new row.
        const { list, merged, index } = mergeIntoExisting(baseList, {
          ticker, shares, cost, date, addedAt: Date.now(),
        });
        await window.UI.regionStoreSet('portfolio', list);
        const mergedRow = list[index];

        // Auto-mirror into the current region's watchlist (no buy/sell targets).
        // The user can always add targets later or remove from watchlist.
        const wl = await window.UI.regionStoreGet('watchlist', []);
        const wlList = Array.isArray(wl) ? wl : [];
        if (!wlList.some(w => (w.ticker || w.symbol) === ticker)) {
          wlList.push({ ticker, buy: null, sell: null, notes: 'From portfolio', addedAt: Date.now() });
          await window.UI.regionStoreSet('watchlist', wlList);
        }

        if (merged) {
          toast(
            `Merged into existing ${ticker}: now ${fmt.shares(mergedRow.shares)} shares at avg ${fmt.usd(mergedRow.cost, 2)}`,
            'success'
          );
        } else {
          toast(`Added ${fmt.shares(shares)} × ${ticker} at ${fmt.usd(cost, 2)}`, 'success');
        }
        // Clear form for the next entry
        tickerEl.value = '';
        sharesEl.value = '';
        costEl.value = '';
        dateEl.value = '';
        await render(root);
      } catch (e) {
        console.error('[portfolio] add failed:', e);
        toast('Add failed: ' + (e?.message || e), 'error');
      }
    });

    document.getElementById('p-journal').addEventListener('click', () => window.Journal.openExport());

    await refresh(holdings);
    await refreshOptions();
    wireOptionsForm();
  }

  /* ============================================================
     Options — render + form wiring (called from render())
     ============================================================ */

  function wireOptionsForm() {
    const btn = document.getElementById('p-opt-add');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const region = window.UI?.getRegion?.()?.key || 'US';
      const ticker = (document.getElementById('po-ticker').value || '').toUpperCase().trim();
      const type   = document.getElementById('po-type').value;
      const side   = document.getElementById('po-side').value;
      const strike = parseFloat(document.getElementById('po-strike').value);
      const expiry = (document.getElementById('po-expiry').value || '').trim();
      const contracts = parseInt(document.getElementById('po-contracts').value);
      const premium = parseFloat(document.getElementById('po-premium').value);
      const notes  = (document.getElementById('po-notes').value || '').trim();

      try {
        if (!ticker) { toast('Ticker is required.', 'error'); return; }
        if (!Number.isFinite(strike) || strike <= 0) { toast('Strike must be > 0.', 'error'); return; }
        if (!expiry) { toast('Expiry date is required (YYYY-MM-DD).', 'error'); return; }
        if (!Number.isFinite(contracts) || contracts < 1) { toast('Contracts must be a positive integer.', 'error'); return; }
        if (!Number.isFinite(premium) || premium < 0) { toast('Premium per share must be ≥ 0.', 'error'); return; }

        await window.OPTIONS.add(region, { ticker, type, side, strike, expiry, contracts, premium, notes });
        toast(`Added ${contracts} ${type.toUpperCase()} ${ticker} @ ${fmt.usd(strike, 2)} exp ${window.OPTIONS.fmtExpiry(expiry)}`, 'success');
        // Clear form
        document.getElementById('po-ticker').value = '';
        document.getElementById('po-strike').value = '';
        document.getElementById('po-expiry').value = '';
        document.getElementById('po-contracts').value = '1';
        document.getElementById('po-premium').value = '';
        document.getElementById('po-notes').value = '';
        await refreshOptions();
      } catch (e) {
        console.error('[options] add failed:', e);
        toast('Add failed: ' + (e?.message || e), 'error');
      }
    });
  }

  async function refreshOptions() {
    const root = document.getElementById('p-opt-list');
    if (!root) return;
    const region = window.UI?.getRegion?.()?.key || 'US';
    const opts = await window.OPTIONS.getAll(region);
    const countSum = document.getElementById('p-opt-count-sum');
    if (countSum) countSum.textContent = `${opts.length} contract${opts.length === 1 ? '' : 's'} tracked`;
    if (!opts.length) {
      root.innerHTML = `<div class="empty" style="border:none;padding:24px">No option contracts yet — add one above.</div>`;
      const t = document.getElementById('p-opt-totals');
      if (t) t.style.display = 'none';
      return;
    }

    // Auto-expand the form-only when there are zero contracts;
    // once you have some, the panel collapses by default.
    const panel = document.getElementById('p-opt-form-panel');
    if (panel && opts.length === 0) panel.setAttribute('open', '');

    // Fetch live underlying quotes for each unique ticker
    const tickers = [...new Set(opts.map((o) => o.ticker))];
    let priceByT = {};
    try {
      const quotes = await window.dataLayer.getQuotes(tickers);
      priceByT = Object.fromEntries(quotes.map((q) => [q.symbol, q.regularMarketPrice]));
    } catch {
      // Fall through with empty prices — rows show "—" for live values
    }
    const marks = await window.OptionsEngine.fetchMarks(opts);

    let totalCost = 0, totalValue = 0, totalPL = 0;
    const rowsHtml = opts.map((o) => {
      const underlying = priceByT[o.ticker];
      const pnl = window.OPTIONS.computePnL(o, underlying, marks[o.id]);
      // A sold option is a liability: its premium came in, its value is owed.
      const sign = o.side === 'short' ? -1 : 1;
      totalCost  += sign * pnl.costBasis;
      totalValue += sign * pnl.marketValue;
      totalPL    += pnl.pl;
      const dte = window.PaperAccount.daysToExpiry(o.expiry);
      const expired = window.PaperAccount.isExpired(o);
      const moneynessClass = (() => {
        if (!Number.isFinite(underlying)) return '';
        if (o.type === 'call') return underlying > o.strike ? 'itm' : underlying < o.strike ? 'otm' : 'atm';
        return underlying < o.strike ? 'itm' : underlying > o.strike ? 'otm' : 'atm';
      })();
      const dteClass = expired ? 'expired' : (dte != null && dte <= 7 ? 'urgent' : dte != null && dte <= 30 ? 'soon' : '');
      const sideLabel = o.side === 'short' ? '<span class="pill red">SHORT</span>' : '<span class="pill green">LONG</span>';
      const typeLabel = o.type === 'call' ? '<span class="pill blue">CALL</span>' : '<span class="pill purple">PUT</span>';
      const logo = window.UI ? window.UI.tickerLogo(o.ticker, 28) : '';
      const plClass = pnl.pl >= 0 ? 'pos' : 'neg';
      return `
        <tr data-id="${o.id}">
          <td class="cell-ticker with-logo">${logo}<span class="tl-text"><strong>${o.ticker}</strong><small>${typeLabel} ${sideLabel}</small></span></td>
          <td>${fmt.usd(o.strike, 2)}</td>
          <td>${o.contracts}</td>
          <td>${fmt.usd(o.premium, 2)}/sh</td>
          <td class="opt-underlying">${Number.isFinite(underlying) ? fmt.usd(underlying, 2) : '—'}</td>
          <td class="opt-money ${moneynessClass}">${moneynessClass ? moneynessClass.toUpperCase() : '—'}</td>
          <td class="opt-dte ${dteClass}">${expired ? 'EXPIRED' : (dte != null ? `${dte}d` : '—')}</td>
          <td>${window.OPTIONS.fmtExpiry(o.expiry)}</td>
          <td>${fmt.usd(pnl.costBasis, 2)}</td>
          <td>${fmt.usd(pnl.marketValue, 2)}${pnl.live ? '' : ' <span class="pill amber" title="No live quote, so this ignores time value">estimate</span>'}</td>
          <td class="${plClass}"><strong>${pnl.pl >= 0 ? '+' : ''}${fmt.usd(pnl.pl, 2)}</strong><br><small>${fmt.pct(pnl.plPct)}</small></td>
          <td style="white-space:nowrap">
            <button class="btn ghost btn-icon" data-opt-close="${o.id}" data-mark="${Number.isFinite(marks[o.id]) ? marks[o.id].toFixed(2) : ''}" title="Record that you closed this">Close</button>
            <button class="btn ghost btn-icon ${o.notes ? 'has-note' : ''}" data-opt-note="${o.id}" title="${window.UIDialog.esc(o.notes || 'Add a note')}">${o.notes ? 'Note ●' : 'Note'}</button>
            <button class="btn ghost btn-icon" data-opt-del="${o.id}" title="Delete without recording a trade">✕</button></td>
        </tr>
      `;
    }).join('');

    root.innerHTML = `
      <div style="overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th>Ticker</th><th>Strike</th><th>#</th><th>Premium</th>
              <th>Underlying</th><th>Moneyness</th><th>DTE</th><th>Expires</th>
              <th>Cost</th><th>Market value</th><th>P&amp;L</th><th></th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    // Totals strip
    const totals = document.getElementById('p-opt-totals');
    document.getElementById('p-opt-cost').textContent  = fmt.usd(totalCost, 2);
    document.getElementById('p-opt-value').textContent = fmt.usd(totalValue, 2);
    const plEl = document.getElementById('p-opt-pl');
    plEl.textContent = (totalPL >= 0 ? '+' : '') + fmt.usd(totalPL, 2);
    plEl.className = totalPL >= 0 ? 'pos' : 'neg';
    if (totals) totals.style.display = 'flex';

    root.querySelectorAll('[data-opt-note]').forEach((btn) => btn.addEventListener('click', async () => {
      const o = opts.find((x) => x.id === btn.dataset.optNote);
      const text = await window.UIDialog.askNote(`${o.ticker} ${o.strike} ${o.type}`, o.notes || '');
      if (text === null) return;
      await window.OPTIONS.update(region, o.id, { notes: text.trim() });
      toast('Note saved', 'success');
      await refreshOptions();
    }));

    // Close = book the result in Realized P&L, then drop the position.
    root.querySelectorAll('[data-opt-close]').forEach((btn) => btn.addEventListener('click', async () => {
      const o = opts.find((x) => x.id === btn.dataset.optClose);
      const v = await window.UIDialog.ask({
        title: `Close ${o.ticker} ${o.strike} ${o.type}`, type: 'number', value: btn.dataset.mark, ok: 'Record close',
        label: `Price per share you ${o.side === 'short' ? 'bought it back' : 'sold it'} at`,
        sub: `${o.contracts} contract${o.contracts === 1 ? '' : 's'}, opened at ${fmt.usd(o.premium, 2)}`,
        hint: 'Use 0 if it expired worthless. This only records the trade; place the real order with your broker.' });
      if (v === null) return;
      const px = Number(v);
      if (v === '' || !Number.isFinite(px) || px < 0) { toast('Enter a price of 0 or more.', 'error'); return; }
      const shares = o.contracts * 100, sign = o.side === 'short' ? -1 : 1;
      await addRealizedTrade(region, {
        id: 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        ticker: o.ticker, shares, costBasis: o.premium, salePrice: px, fee: 0,
        proceeds: sign * px * shares, realized: sign * (px - o.premium) * shares,
        soldAt: Date.now(), closedPosition: true, notes: o.notes || '',
        option: { side: o.side, type: o.type, strike: o.strike, expiry: o.expiry, contracts: o.contracts, addedAt: o.addedAt },
      });
      await window.OPTIONS.remove(region, o.id);
      toast(`Closed ${o.ticker}: ${fmt.usd(sign * (px - o.premium) * shares, 2)}`, 'success');
      await refreshOptions();
      await renderRealized();
    }));

    // Wire delete buttons
    root.querySelectorAll('[data-opt-del]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm('Remove this option contract from your portfolio?')) return;
        await window.OPTIONS.remove(region, btn.dataset.optDel);
        toast('Contract removed.', 'success');
        await refreshOptions();
      });
    });
  }

  async function refresh(holdings) {
    const holdingsRoot = document.getElementById('p-holdings');
    const summary = document.getElementById('p-summary');

    if (!holdings.length) {
      summary.innerHTML = '';
      holdingsRoot.innerHTML = '<div class="empty">No holdings yet. Add one above to start tracking P&amp;L.</div>';
      const canvas = document.getElementById('p-alloc');
      if (canvas._chart) canvas._chart.destroy();
      // Still render realized — you can have booked sales with nothing open.
      renderRealized().catch(() => {});
      return;
    }

    const tickers = Array.from(new Set(holdings.map(h => h.ticker)));
    holdingsRoot.innerHTML = window.UI?.skeleton ? window.UI.skeleton('rows', { count: Math.min(holdings.length, 6), height: 56 }) : `<div class="loading"><span class="spinner"></span> Fetching live quotes…</div>`;
    const quotes = await window.dataLayer.getQuotes(tickers);
    const byS = new Map(quotes.map(q => [q.symbol, q]));

    let totalValue = 0, totalCost = 0, todayGain = 0;
    const rows = holdings.map((h, idx) => {
      const q = byS.get(h.ticker);
      const price = q?.regularMarketPrice;
      const prev  = q?.regularMarketPreviousClose;
      const value = (price != null ? price : 0) * h.shares;
      const cost  = h.cost * h.shares;
      const pl    = value - cost;
      const plPct = cost > 0 ? pl / cost : 0;
      const day   = (price != null && prev != null) ? (price - prev) * h.shares : 0;
      totalValue += value; totalCost += cost; todayGain += day;
      return { idx, h, q, price, value, cost, pl, plPct, day };
    });

    const totalPL = totalValue - totalCost;
    const totalPLPct = totalCost > 0 ? totalPL / totalCost : 0;
    const todayPct = totalValue > 0 ? todayGain / (totalValue - todayGain) : 0;

    summary.innerHTML = `
      <div class="stat"><div class="k">Total market value</div><div class="v">${fmt.usd(totalValue, 2)}</div></div>
      <div class="stat"><div class="k">Total cost basis</div><div class="v">${fmt.usd(totalCost, 2)}</div></div>
      <div class="stat"><div class="k">Unrealized P&amp;L</div><div class="v ${totalPL>=0?'pos':'neg'}">${fmt.usd(totalPL, 2)}</div><div class="d ${totalPL>=0?'up':'down'}">${fmt.pct(totalPLPct)}</div></div>
      <div class="stat"><div class="k">Today's change</div><div class="v ${todayGain>=0?'pos':'neg'}">${fmt.usd(todayGain, 2)}</div><div class="d ${todayGain>=0?'up':'down'}">${fmt.pct(todayPct)}</div></div>
    `;

    // Hero card update
    const hValue  = document.getElementById('p-hero-value');
    const hChange = document.getElementById('p-hero-change');
    const hChangeText = document.getElementById('p-hero-change-text');
    const hCost  = document.getElementById('p-hero-cost');
    const hPL    = document.getElementById('p-hero-pl');
    const hToday = document.getElementById('p-hero-today');
    if (hValue)  hValue.textContent = fmt.usd(totalValue, 2);
    if (hCost)   hCost.textContent  = fmt.usd(totalCost, 0);
    if (hPL) {
      hPL.textContent = (totalPL >= 0 ? '+' : '') + fmt.usd(totalPL, 0);
      hPL.style.color = totalPL >= 0 ? 'var(--green-2)' : 'var(--red-2)';
    }
    if (hToday) {
      hToday.textContent = (todayGain >= 0 ? '+' : '') + fmt.usd(todayGain, 0);
      hToday.style.color = todayGain >= 0 ? 'var(--green-2)' : 'var(--red-2)';
    }
    if (hChange && hChangeText) {
      hChange.classList.remove('up', 'down');
      hChange.classList.add(totalPL >= 0 ? 'up' : 'down');
      const arrow = totalPL >= 0 ? '↑' : '↓';
      hChangeText.textContent = `${arrow} ${(totalPL >= 0 ? '+' : '')}${fmt.usd(totalPL, 0)} (${fmt.pct(totalPLPct)}) all time`;
    }

    // Determine which filter is active (default: all). Persisted in-memory
    // for the lifetime of the view so re-renders preserve the user's choice.
    const activeFilter = window._pFilter || 'all';
    const filteredRows =
      activeFilter === 'gainers' ? rows.filter(r => r.pl >  0) :
      activeFilter === 'losers'  ? rows.filter(r => r.pl <  0) :
                                   rows;
    const gainCount = rows.filter(r => r.pl > 0).length;
    const lossCount = rows.filter(r => r.pl < 0).length;

    holdingsRoot.innerHTML = `
      <!-- Totals comparison strip + filter chips -->
      <div class="p-totals-row">
        <div class="p-totals">
          <div class="p-total-cell">
            <div class="l">Total invested</div>
            <div class="v">${fmt.usd(totalCost, 2)}</div>
          </div>
          <div class="p-total-arrow">→</div>
          <div class="p-total-cell">
            <div class="l">Market value</div>
            <div class="v gradient">${fmt.usd(totalValue, 2)}</div>
          </div>
          <div class="p-total-cell">
            <div class="l">Gain / loss</div>
            <div class="v ${totalPL>=0?'pos':'neg'}">${(totalPL >= 0 ? '+' : '')}${fmt.usd(totalPL, 2)} (${fmt.pct(totalPLPct)})</div>
          </div>
        </div>
        <div class="p-filters">
          <button class="p-filter ${activeFilter === 'all'     ? 'active' : ''}" data-filter="all">All <span class="sub">${rows.length}</span></button>
          <button class="p-filter ${activeFilter === 'gainers' ? 'active' : ''}" data-filter="gainers">Gainers <span class="sub pos">${gainCount}</span></button>
          <button class="p-filter ${activeFilter === 'losers'  ? 'active' : ''}" data-filter="losers">Losers <span class="sub neg">${lossCount}</span></button>
        </div>
      </div>

      <div style="overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th>Ticker</th><th>Shares</th><th>Cost basis</th><th>Current price</th>
              <th class="sparkline-cell" data-trend-head>1M trend</th>
              <th>Market value</th><th>P&amp;L ($)</th><th>P&amp;L (%)</th><th>Today</th><th></th>
            </tr>
          </thead>
          <tbody>
            ${filteredRows.length === 0 ? `
              <tr><td colspan="10" class="empty" style="border:none">No ${activeFilter === 'gainers' ? 'gainers' : activeFilter === 'losers' ? 'losers' : 'holdings'} in your current portfolio.</td></tr>
            ` : ''}
            ${filteredRows.map(r => {
              const logo = window.UI ? window.UI.tickerLogo(r.h.ticker, 30) : '';
              return `
              <tr data-idx="${r.idx}" data-sym="${r.h.ticker}"
                  data-shares="${r.h.shares}" data-cost="${r.h.cost}"
                  data-prev="${r.q?.regularMarketPreviousClose ?? ''}">
                <td class="cell-ticker with-logo" style="cursor:pointer" data-open="${r.h.ticker}">
                  ${logo}
                  <span class="tl-text">
                    <strong>${r.h.ticker}${r.h.drip ? ' <span class="drip-badge" title="Dividend Reinvestment ON">DRIP</span>' : ''}</strong>
                    <small>${r.q?.shortName || ''}</small>
                  </span>
                </td>
                <td>${fmt.shares(r.h.shares)}</td>
                <td>${fmt.usd(r.h.cost, 2)}</td>
                <td class="p-price">${r.price != null ? fmt.usd(r.price, 2) : '—'}</td>
                <td class="sparkline-cell" data-spark="${r.h.ticker}"><span class="skeleton" style="width:80px;height:24px"></span></td>
                <td class="p-value">${fmt.usd(r.value, 2)}</td>
                <td class="p-pl ${r.pl>=0?'pos':'neg'}">${fmt.usd(r.pl, 2)}</td>
                <td class="p-plpct ${r.pl>=0?'pos':'neg'}">${fmt.pct(r.plPct)}</td>
                <td class="p-day ${r.day>=0?'pos':'neg'}">${fmt.usd(r.day, 2)}</td>
                <td style="white-space:nowrap">
                  <button
                    class="btn ghost btn-icon drip-toggle ${r.h.drip ? 'on' : ''}"
                    data-drip-row="${r.idx}"
                    title="${r.h.drip
                      ? `DRIP ON — ${r.h.dripHistory?.length || 0} reinvestment${(r.h.dripHistory?.length || 0) === 1 ? '' : 's'} so far · click for history`
                      : 'Turn on Dividend Reinvestment (DRIP)'}"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>
                  </button>
                  <button class="btn ghost btn-icon" data-alert-row="${r.h.ticker}" data-alert-price="${r.price ?? 0}" title="Set price alert">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>
                  </button>
                  <button class="btn ghost btn-icon" data-sync-row="${r.idx}" data-sym="${r.h.ticker}" title="Sync share count with your broker (e.g. SoFi)">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/></svg>
                  </button>
                  <button class="btn ghost btn-icon" data-sell="${r.idx}" data-sell-price="${r.price ?? 0}" title="Record a sale (partial or full)">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M12 1v22"/><path d="M17 8c0-2.2-2.2-3.5-5-3.5S7 5.8 7 8s2.2 3 5 3.5 5 1.3 5 3.5-2.2 3.5-5 3.5-5-1.3-5-3.5"/></svg>
                  </button>
                  <button class="btn ghost btn-icon ${r.h.notes ? 'has-note' : ''}" data-note-row="${r.idx}" title="${window.UIDialog.esc(r.h.notes || 'Add a note')}">${r.h.notes ? 'Note ●' : 'Note'}</button>
                  <button class="btn ghost btn-icon" data-del="${r.idx}" title="Remove holding (no sale recorded)">✕</button>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;

    holdingsRoot.querySelectorAll('[data-open]').forEach(td => {
      td.addEventListener('click', () => window.openTicker(td.dataset.open));
    });

    // Filter chips (All / Gainers / Losers)
    holdingsRoot.querySelectorAll('.p-filter').forEach((btn) => {
      btn.addEventListener('click', () => {
        window._pFilter = btn.dataset.filter;
        refresh(holdings);
      });
    });

    // Per-row alert button — opens the same quick-add modal we use elsewhere
    holdingsRoot.querySelectorAll('[data-alert-row]').forEach((btn) => {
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

    // Per-row DRIP toggle — first click backfills past dividends + enables;
    // subsequent clicks open a history popover. Long-press / right-click
    // disables.
    holdingsRoot.querySelectorAll('[data-drip-row]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.dripRow);
        const region = window.UI?.getRegion?.()?.key || 'US';
        const cur = await window.UI.regionStoreGet('portfolio', []);
        const h = cur[idx];
        if (!h) return;

        if (!h.drip) {
          // Turn ON + backfill
          if (!confirm(
`Turn on Dividend Reinvestment for ${h.ticker}?

This will scan dividend history since you added ${h.ticker} (${h.date || new Date(h.addedAt || Date.now()).toISOString().slice(0,10)}) and add fractional shares for each past distribution.

Each past distribution adds shares = (cash dividend × shares held on ex-date) ÷ (close price on ex-date).

Your cost basis will be re-averaged. You can turn this off any time.

Continue?`
          )) return;

          const origLabel = btn.innerHTML;
          btn.disabled = true;
          btn.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span>';
          try {
            const result = await window.DRIP.backfill(region, idx);
            const added = result?.added || 0;
            const newShares = result?.applied?.length
              ? (result.applied[result.applied.length - 1].sharesAfter)
              : h.shares;
            if (added > 0) {
              toast(`DRIP ON — backfilled ${added} reinvestment${added===1?'':'s'} for ${h.ticker}. New share count: ${fmt.shares(newShares)}`, 'success');
            } else {
              toast(`DRIP ON for ${h.ticker} — no past dividends found yet.`, 'info');
            }
          } catch (e) {
            console.error('[drip] backfill failed:', e);
            toast(`DRIP backfill failed: ${e?.message || e}`, 'error');
          } finally {
            btn.disabled = false;
            btn.innerHTML = origLabel;
          }
          await refresh(await window.UI.regionStoreGet('portfolio', []));
        } else {
          // Already on — open history popover
          openDripHistory(h, idx);
        }
      });

      // Right-click → disable DRIP
      btn.addEventListener('contextmenu', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = parseInt(btn.dataset.dripRow);
        const region = window.UI?.getRegion?.()?.key || 'US';
        const cur = await window.UI.regionStoreGet('portfolio', []);
        const h = cur[idx];
        if (!h?.drip) return;
        if (!confirm(`Turn OFF DRIP for ${h.ticker}?\n\nPast reinvestments stay applied — only future ones stop.`)) return;
        await window.DRIP.disable(region, idx);
        toast(`DRIP OFF for ${h.ticker}`, 'info');
        await refresh(await window.UI.regionStoreGet('portfolio', []));
      });
    });

    // Per-row sync-with-broker button — lets the user paste in the actual
    // share count from SoFi (or another broker) to correct any drift between
    // the DRIP estimator's fill price and the broker's actual fill.
    holdingsRoot.querySelectorAll('[data-sync-row]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const idx = parseInt(btn.dataset.syncRow);
        const sym = btn.dataset.sym;
        const region = window.UI?.getRegion?.()?.key || 'US';
        const cur = await window.UI.regionStoreGet('portfolio', []);
        const h = cur[idx];
        if (!h) return;

        const v = await window.UIDialog.ask({
          title: `Sync ${sym} shares`, label: 'Shares shown by your broker', type: 'number', value: h.shares, ok: 'Update shares',
          sub: `The app has ${fmt.shares(h.shares)}.${h.dripLastSync ? ` Last synced ${new Date(h.dripLastSync).toLocaleString()}.` : ''}`,
          hint: 'Copy the exact share count from SoFi or your broker.' });
        if (v == null) return;
        const n = parseFloat(String(v).replace(/,/g, '.'));
        if (!Number.isFinite(n) || n <= 0) {
          toast('Share count must be a positive number.', 'error');
          return;
        }
        const updated = await window.DRIP.syncShares(region, idx, n);
        if (updated) {
          toast(`Synced ${sym}: ${fmt.shares(h.shares)} → ${fmt.shares(n)} shares`, 'success');
          await refresh(await window.UI.regionStoreGet('portfolio', []));
        }
      });
    });

    holdingsRoot.querySelectorAll('[data-note-row]').forEach((btn) => btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const ticker = holdings[btn.dataset.noteRow]?.ticker;
      const text = await window.UIDialog.askNote(ticker, holdings[btn.dataset.noteRow]?.notes || '');
      if (text === null) return;
      const cur = await window.UI.regionStoreGet('portfolio', []);
      const h = cur.find((x) => x.ticker === ticker);
      if (!h) return;
      h.notes = text.trim();
      await window.UI.regionStoreSet('portfolio', cur);
      toast('Note saved', 'success');
      refresh(cur);
    }));

    window.Timeframe.trend({
      id: 'hold-trend', attr: 'data-spark', tickers, cells: holdingsRoot,
      slot: document.getElementById('p-trend-tf'), header: holdingsRoot.querySelector('[data-trend-head]'),
    });

    // Animate hero numbers from 0 → target (fintech-style count-up)
    if (window.UI?.animNumber) {
      if (hValue)  window.UI.animNumber(hValue, totalValue, { formatter: (v) => fmt.usd(v, 2) });
      if (hCost)   window.UI.animNumber(hCost,  totalCost,  { formatter: (v) => fmt.usd(v, 0) });
      if (hPL)     window.UI.animNumber(hPL,    totalPL,    { formatter: (v) => (totalPL >= 0 ? '+' : '') + fmt.usd(v, 0) });
      if (hToday)  window.UI.animNumber(hToday, todayGain,  { formatter: (v) => (todayGain >= 0 ? '+' : '') + fmt.usd(v, 0) });
    }

    const drawValue = (key) => renderPortfolioValueChart(holdings, key);
    window.Timeframe.bind(document, 'p-value', drawValue);
    drawValue(window.Timeframe.current('p-value', VALUE_TF, '1Y'));

    holdingsRoot.querySelectorAll('[data-sell]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const i = parseInt(btn.dataset.sell);
        const mktPrice = parseFloat(btn.dataset.sellPrice) || 0;
        const cur = await window.UI.regionStoreGet('portfolio', []);
        const h = cur[i];
        if (!h) return;
        openSellModal(h, i, mktPrice, refresh);
      });
    });

    holdingsRoot.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const i = parseInt(btn.dataset.del);
        const cur = await window.UI.regionStoreGet('portfolio', []);
        const h = cur[i];
        if (!confirm(
`Remove ${h?.ticker || 'this holding'} from your portfolio?

This just deletes the row — it does NOT record a sale, so nothing lands in your realized P&L.
If you actually sold these shares, cancel and use the Sell (💲) button instead.`
        )) return;
        cur.splice(i, 1);
        await window.UI.regionStoreSet('portfolio', cur);
        toast('Removed', 'success');
        refresh(cur);
      });
    });

    const drawAlloc = (key) => renderAllocation(rows, key);
    window.Timeframe.bind(document, 'p-alloc', drawAlloc);
    drawAlloc(window.Timeframe.current('p-alloc', ALLOC_TF, 'Now'));

    // Expose to reports
    window.PORTFOLIO_LATEST = { holdings, rows, totalValue, totalCost, totalPL, totalPLPct };

    // Realized P&L panel — independent of live quotes, so failures here
    // must not block the holdings table from rendering.
    renderRealized().catch((e) => console.warn('[portfolio] realized render failed', e?.message));

    // Subscribe to live ticks for every unique ticker
    if (liveSub) { liveSub.dispose(); liveSub = null; }
    liveSub = window.Realtime?.subscribe(tickers, (symbol, tick, prev) => {
      const matches = document.querySelectorAll(`tr[data-sym="${symbol}"]`);
      if (!matches.length) return;
      let newTotalValue = 0, newTotalCost = 0, newTodayGain = 0;
      document.querySelectorAll('#p-holdings tr[data-sym]').forEach(r => {
        const shares = parseFloat(r.dataset.shares);
        const costBasis = parseFloat(r.dataset.cost);
        const prevClose = parseFloat(r.dataset.prev);
        const sym = r.dataset.sym;
        let p;
        if (sym === symbol) p = tick.price;
        else {
          const last = window.Realtime?.last(sym);
          // Pull last streamed price if available, else the current displayed price
          if (last) p = last.price;
          else {
            const txt = r.querySelector('.p-price')?.textContent?.replace(/[^\d.-]/g,'');
            p = txt ? parseFloat(txt) : NaN;
          }
        }
        if (isNaN(p)) return;
        const value = p * shares;
        const cost  = costBasis * shares;
        const pl    = value - cost;
        const plPct = cost > 0 ? pl / cost : 0;
        const day   = !isNaN(prevClose) ? (p - prevClose) * shares : 0;
        newTotalValue += value; newTotalCost += cost; newTodayGain += day;

        if (sym === symbol) {
          const priceEl = r.querySelector('.p-price');
          priceEl.textContent = fmt.usd(p, 2);
          flashPrice(priceEl, p, prev);
        }
        r.querySelector('.p-value').textContent = fmt.usd(value, 2);
        const plEl = r.querySelector('.p-pl');
        const pctEl = r.querySelector('.p-plpct');
        const dayEl = r.querySelector('.p-day');
        plEl.textContent = fmt.usd(pl, 2);  plEl.className = 'p-pl ' + (pl>=0?'pos':'neg');
        pctEl.textContent = fmt.pct(plPct); pctEl.className = 'p-plpct ' + (pl>=0?'pos':'neg');
        dayEl.textContent = fmt.usd(day, 2); dayEl.className = 'p-day ' + (day>=0?'pos':'neg');
      });

      // Update summary stats
      const totalPL = newTotalValue - newTotalCost;
      const totalPLPct = newTotalCost > 0 ? totalPL / newTotalCost : 0;
      const todayPct = newTotalValue > 0 ? newTodayGain / (newTotalValue - newTodayGain) : 0;
      const s = document.getElementById('p-summary');
      if (s) {
        s.innerHTML = `
          <div class="stat"><div class="k">Total market value</div><div class="v">${fmt.usd(newTotalValue, 2)}</div></div>
          <div class="stat"><div class="k">Total cost basis</div><div class="v">${fmt.usd(newTotalCost, 2)}</div></div>
          <div class="stat"><div class="k">Unrealized P&amp;L</div><div class="v ${totalPL>=0?'pos':'neg'}">${fmt.usd(totalPL, 2)}</div><div class="d ${totalPL>=0?'up':'down'}">${fmt.pct(totalPLPct)}</div></div>
          <div class="stat"><div class="k">Today's change</div><div class="v ${newTodayGain>=0?'pos':'neg'}">${fmt.usd(newTodayGain, 2)}</div><div class="d ${newTodayGain>=0?'up':'down'}">${fmt.pct(todayPct)}</div></div>
        `;
      }
    });
  }

  /* ============================================================
     Portfolio value over time
     ------------------------------------------------------------
     For each holding, fetch daily closes for the chosen timeframe.
     For each day, value(day) = sum_over_holdings(shares × close_on_day).
     A holding contributes 0 on days before its purchase date.
     Skipped if no holdings.
     ============================================================ */
  const _histCache = new Map(); // ticker -> { ts, rows[] (daily) }

  async function _loadHistoricalForChart(ticker, days) {
    const cacheKey = ticker;
    const cached = _histCache.get(cacheKey);
    const now = Date.now();
    // 15-min TTL is plenty for a daily chart
    if (cached && (now - cached.ts) < 15 * 60_000 && cached.daysCovered >= days) {
      return cached.rows;
    }
    const period1 = new Date(now - days * 24 * 3600 * 1000);
    const period2 = new Date(now);
    try {
      const rows = await window.api.historical(ticker, { period1, period2, interval: '1d' });
      const arr = Array.isArray(rows) ? rows : (rows?.quotes || []);
      _histCache.set(cacheKey, { ts: now, rows: arr, daysCovered: days });
      return arr;
    } catch {
      return [];
    }
  }

  /**
   * Allocation ring. Past dates answer "how would these same shares have been
   * weighted back then?", which shows drift: a winner that quietly grew from
   * 20% to 45% of the portfolio is a risk you never chose.
   */
  let _allocRun = 0;
  async function renderAllocation(rows, tf) {
    const run = ++_allocRun;
    const value = {};
    const missing = [];
    let label = 'By current market value';
    if (tf === 'Now') {
      for (const r of rows) value[r.h.ticker] = (value[r.h.ticker] || 0) + r.value;
    } else {
      const days = window.Timeframe.days(tf);
      const cutoff = window.Timeframe.start(tf);
      await Promise.all(rows.map(async (r) => {
        const hist = await _loadHistoricalForChart(r.h.ticker, days + 10);
        const past = hist.filter((x) => new Date(x.date).getTime() <= cutoff).pop();
        if (past?.close > 0) value[r.h.ticker] = (value[r.h.ticker] || 0) + past.close * r.h.shares;
        else missing.push(r.h.ticker);
      }));
      label = `Today's shares at their ${fmt.date(cutoff)} prices`
        + (missing.length ? ` (no price that far back for ${missing.join(', ')})` : '');
    }
    const canvas = document.getElementById('p-alloc');
    if (run !== _allocRun || !canvas) return;
    document.getElementById('p-alloc-sub').textContent = label;
    // Colour by position in today's list so a ticker keeps its colour over time
    const all = [...new Set(rows.map((r) => r.h.ticker))];
    const labels = all.filter((t) => value[t] > 0);
    const total = labels.reduce((s, t) => s + value[t], 0);
    ChartingHelpers.doughnut(canvas, {
      labels: labels.map((t) => `${t} ${fmt.pct(value[t] / total, 1)}`),
      data: labels.map((t) => value[t]),
      colors: labels.map((t) => `hsl(${(all.indexOf(t) * 47) % 360} 70% 55%)`),
    });
  }

  async function renderPortfolioValueChart(holdings, tf) {
    const card = document.getElementById('p-chart-card');
    const canvas = document.getElementById('p-value-chart');
    const sub = document.getElementById('p-chart-sub');
    if (!card || !canvas) return;
    if (!holdings.length) { card.style.display = 'none'; return; }
    card.style.display = 'block';

    const days = window.Timeframe.days(tf);

    if (sub) sub.textContent = 'Loading historical prices…';

    // Fetch each ticker's history in parallel (cached)
    const tickers = [...new Set(holdings.map(h => h.ticker))];
    const histArr = await Promise.all(tickers.map(t => _loadHistoricalForChart(t, Math.max(days, 31))));
    const histByTicker = {};
    tickers.forEach((t, i) => { histByTicker[t] = histArr[i] || []; });

    // Build a date axis from the union of all dates returned, filtered to the
    // requested window. Use the most-traded ticker's date set as the spine.
    const spine = histArr.find(a => a && a.length) || [];
    if (!spine.length) {
      if (sub) sub.textContent = 'No historical data available for these tickers.';
      return;
    }
    const cutoff = Date.now() - days * 24 * 3600 * 1000;
    const dates = spine
      .map(r => new Date(r.date).getTime())
      .filter(ts => ts >= cutoff)
      .sort((a, b) => a - b);

    // For each holding, build a price-by-date map for fast lookup
    const priceMaps = {};
    for (const t of tickers) {
      const m = new Map();
      let lastClose = null;
      for (const r of histByTicker[t]) {
        const ts = new Date(r.date).getTime();
        if (r.close != null && Number.isFinite(r.close)) {
          lastClose = r.close;
          m.set(ts, lastClose);
        } else if (lastClose != null) {
          m.set(ts, lastClose);
        }
      }
      priceMaps[t] = m;
    }

    // Compute portfolio value per day
    const labels = [];
    const values = [];
    const costSeries = [];
    let totalCost = 0;
    for (const h of holdings) totalCost += (h.cost || 0) * (h.shares || 0);

    for (const ts of dates) {
      let v = 0;
      for (const h of holdings) {
        const purchaseTs = h.addedAt || 0;
        if (ts < purchaseTs) continue;
        const m = priceMaps[h.ticker];
        if (!m) continue;
        // Find the closest price on/before this date
        let price = m.get(ts);
        if (price == null) {
          // Fallback: walk backwards up to 7 days
          for (let off = 1; off <= 7 && price == null; off++) {
            price = m.get(ts - off * 24 * 3600_000);
          }
        }
        if (price != null) v += price * (h.shares || 0);
      }
      labels.push(new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
      values.push(v);
      costSeries.push(totalCost);
    }

    // Decide line color: green if ending higher than starting, red otherwise
    const first = values.find(v => v > 0) || 0;
    const last = values[values.length - 1] || 0;
    const up = last >= first;
    const lineColor = up ? '#00d09c' : '#ff5470';
    const fillColor = up ? 'rgba(0,208,156,0.18)' : 'rgba(255,84,112,0.18)';

    if (canvas._chart) canvas._chart.destroy();
    canvas._chart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Portfolio value',
            data: values,
            borderColor: lineColor,
            backgroundColor: fillColor,
            fill: 'origin',
            tension: 0.25,
            pointRadius: 0,
            pointHoverRadius: 4,
            borderWidth: 2,
          },
          {
            label: 'Cost basis',
            data: costSeries,
            borderColor: 'rgba(255,255,255,0.3)',
            borderDash: [4, 4],
            pointRadius: 0,
            tension: 0,
            borderWidth: 1,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: ChartingHelpers.tooltip('currency'),
        },
        interaction: { intersect: false, mode: 'index' },
        animation: { duration: 600, easing: 'easeOutCubic' },
        scales: {
          x: { ticks: { color: ChartingHelpers.palette.axis, maxTicksLimit: 8 }, grid: { color: ChartingHelpers.palette.grid } },
          y: { ticks: { color: ChartingHelpers.palette.axis, callback: (v) => fmt.usd(v, 0) }, grid: { color: ChartingHelpers.palette.grid } },
        },
      },
    });

    // Helpful sub-line
    const change = last - first;
    const pct = first > 0 ? (change / first) * 100 : 0;
    if (sub) {
      const arrow = change >= 0 ? '↑' : '↓';
      sub.innerHTML = `${tf} · ${arrow} ${fmt.usd(Math.abs(change), 0)} (${(change >= 0 ? '+' : '−')}${Math.abs(pct).toFixed(2)}%)`;
      sub.style.color = change >= 0 ? 'var(--green-2)' : 'var(--red-2)';
    }
  }

  /**
   * DRIP history popover. Shows every reinvested distribution and lets
   * the user disable DRIP. Mounted under #drip-history-modal so the
   * panic-overlay clearer can sweep it.
   */
  function openDripHistory(holding, idx) {
    document.getElementById('drip-history-modal')?.remove();
    const region = window.UI?.getRegion?.()?.key || 'US';
    const hist = (holding.dripHistory || []).slice().reverse(); // newest first
    const totalAdded = hist.reduce((s, h) => s + (h.sharesAdded || 0), 0);
    const totalCash = hist.reduce((s, h) => s + (h.cashAmount || 0), 0);

    const overlay = document.createElement('div');
    overlay.id = 'drip-history-modal';
    overlay.className = 'aq-overlay';
    overlay.innerHTML = `
      <div class="aq-modal" style="max-width:640px">
        <header>
          <div>
            <h3 style="margin:0">DRIP history · ${holding.ticker}</h3>
            <div class="sub">Dividend reinvestments applied to your holding</div>
          </div>
          <button class="btn ghost btn-icon" data-close>✕</button>
        </header>
        <div class="aq-body">
          <div class="drip-summary">
            <div class="drip-summary-cell">
              <div class="l">Reinvestments</div>
              <div class="v">${hist.length}</div>
            </div>
            <div class="drip-summary-cell">
              <div class="l">Total cash distributed</div>
              <div class="v">${fmt.usd(totalCash, 2)}</div>
            </div>
            <div class="drip-summary-cell">
              <div class="l">Total shares added</div>
              <div class="v gradient">${fmt.shares(totalAdded)}</div>
            </div>
            <div class="drip-summary-cell">
              <div class="l">Current shares</div>
              <div class="v">${fmt.shares(holding.shares)}</div>
            </div>
          </div>

          ${hist.length === 0 ? `
            <div class="empty" style="border:none;padding:24px 0">
              No reinvestments yet — the next ETF distribution will be added automatically.
            </div>
          ` : `
            <div style="overflow-x:auto;margin-top:16px">
              <table>
                <thead><tr>
                  <th>Ex-date</th>
                  <th>Per share</th>
                  <th>Shares before</th>
                  <th>Fill price</th>
                  <th>Cash</th>
                  <th>Shares added</th>
                </tr></thead>
                <tbody>
                  ${hist.map(h => `
                    <tr>
                      <td>${new Date(h.exDate).toLocaleDateString()}</td>
                      <td>${fmt.usd(h.perShare, 4)}</td>
                      <td>${fmt.shares(h.sharesBefore)}</td>
                      <td>${fmt.usd(h.fillPrice, 2)}</td>
                      <td>${fmt.usd(h.cashAmount, 2)}</td>
                      <td class="pos">+${fmt.shares(h.sharesAdded)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
            <div class="sub" style="margin-top:16px;font-size:var(--fs-1);line-height:var(--lh-1)">
              Fill price is the close on each ex-dividend date — used as a proxy for SoFi's actual reinvestment fill. Use the sync button (↻) on the holding row if you want to match SoFi's exact share count.
            </div>
          `}
        </div>
        <footer>
          <button class="btn ghost" data-disable>Turn DRIP off</button>
          <button class="btn" data-recheck>Re-check now</button>
        </footer>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    overlay.querySelector('[data-close]')?.addEventListener('click', () => overlay.remove());
    overlay.querySelector('[data-disable]')?.addEventListener('click', async () => {
      if (!confirm(`Turn OFF DRIP for ${holding.ticker}?\n\nPast reinvestments stay applied — only future ones stop.`)) return;
      await window.DRIP.disable(region, idx);
      overlay.remove();
      toast(`DRIP OFF for ${holding.ticker}`, 'info');
      const cur = await window.UI.regionStoreGet('portfolio', []);
      refresh(cur);
    });
    overlay.querySelector('[data-recheck]')?.addEventListener('click', async () => {
      const btn = overlay.querySelector('[data-recheck]');
      btn.disabled = true; btn.textContent = 'Checking…';
      const list = await window.UI.regionStoreGet('portfolio', []);
      const h = list[idx];
      if (h) {
        const res = await window.DRIP.checkOne(h);
        list[idx] = h;
        // Persist via the helper that uses the region-specific colon key
        await window.UI.regionStoreSet('portfolio', list);
        if (res.added > 0) {
          toast(`Found ${res.added} new reinvestment${res.added===1?'':'s'} for ${h.ticker}`, 'success');
        } else {
          toast(`No new dividends for ${h.ticker} since last check`, 'info');
        }
      }
      overlay.remove();
      const cur = await window.UI.regionStoreGet('portfolio', []);
      refresh(cur);
    });
  }
  // Expose so other views could open it if needed
  window.openDripHistory = openDripHistory;

  /* ======================================================================
     SELL FLOW
     ----------------------------------------------------------------------
     Records a real (partial or full) sale against a holding.

     Cost basis uses the average-cost method, which is what the rest of the
     app already assumes: `mergeIntoExisting` blends every buy into a single
     weighted-average `cost`, so individual purchase lots no longer exist by
     the time we get here. A partial sale therefore leaves `cost` untouched
     and only reduces `shares` — the remaining position keeps the same
     average basis, which is the mathematically consistent choice.

     Realized results are appended to `realizedTrades:<REGION>` so they
     survive independently of the (possibly deleted) position.
     ====================================================================== */

  function _realizedKey(region) {
    return `realizedTrades:${(region || 'US').toUpperCase()}`;
  }

  async function getRealizedTrades(region) {
    region = region || window.UI?.getRegion?.()?.key || 'US';
    const v = await window.api.storeGet(_realizedKey(region), []);
    return Array.isArray(v) ? v : [];
  }

  async function addRealizedTrade(region, trade) {
    region = region || window.UI?.getRegion?.()?.key || 'US';
    const list = await getRealizedTrades(region);
    list.push(trade);
    await window.api.storeSet(_realizedKey(region), list);
    return list;
  }
  window.PortfolioRealized = { getRealizedTrades, addRealizedTrade };

  /** Render the Realized P&L panel from the realizedTrades ledger. */
  async function renderRealized() {
    const box = document.getElementById('p-realized');
    if (!box) return;
    const region  = window.UI?.getRegion?.() || { key: 'US' };
    const trades  = await getRealizedTrades(region.key);

    if (!trades.length) {
      box.innerHTML = `<div class="empty">
        No sales recorded yet. Use the 💲 button on any holding to record a sale —
        it books the gain or loss here and adjusts your share count.
      </div>`;
      return;
    }

    const sorted   = trades.slice().sort((a, b) => (b.soldAt || 0) - (a.soldAt || 0));
    const total    = sorted.reduce((s, t) => s + (Number(t.realized) || 0), 0);
    const proceeds = sorted.reduce((s, t) => s + (Number(t.proceeds) || 0), 0);
    const wins     = sorted.filter((t) => (Number(t.realized) || 0) > 0).length;
    const winRate  = sorted.length ? (wins / sorted.length) * 100 : 0;
    const thisYear = sorted
      .filter((t) => new Date(t.soldAt || 0).getFullYear() === new Date().getFullYear())
      .reduce((s, t) => s + (Number(t.realized) || 0), 0);

    box.innerHTML = `
      <div class="grid g-4" style="gap:16px;margin-bottom:16px">
        <div class="stat">
          <div class="k">Total realized</div>
          <div class="v ${total >= 0 ? 'pos' : 'neg'}">${fmt.usd(total, 2)}</div>
        </div>
        <div class="stat">
          <div class="k">This year</div>
          <div class="v ${thisYear >= 0 ? 'pos' : 'neg'}">${fmt.usd(thisYear, 2)}</div>
        </div>
        <div class="stat">
          <div class="k">Sales</div>
          <div class="v">${sorted.length}</div>
        </div>
        <div class="stat">
          <div class="k">Win rate</div>
          <div class="v">${winRate.toFixed(0)}%</div>
        </div>
      </div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr>
            <th>Date</th><th>Ticker</th><th>Shares / contract</th>
            <th>Avg cost</th><th>Sale price</th><th>Proceeds</th><th>Realized</th><th></th>
          </tr></thead>
          <tbody>
            ${sorted.map((t) => {
              const r = Number(t.realized) || 0;
              const pct = (Number(t.costBasis) || 0) > 0
                ? (r / ((Number(t.costBasis) || 0) * (Number(t.shares) || 0))) * 100 : 0;
              return `<tr>
                <td style="white-space:nowrap">${new Date(t.soldAt || 0).toISOString().slice(0, 10)}</td>
                <td><strong${t.notes ? ` title="${window.UIDialog.esc(t.notes)}"` : ''}>${t.ticker}</strong>${t.closedPosition ? ' <span class="pill" style="font-size:var(--fs-1);line-height:var(--lh-1)">closed</span>' : ''}</td>
                <td>${t.option ? `${t.option.contracts}× ${t.option.strike} ${t.option.type}${t.option.side === 'short' ? ' (short)' : ''}` : fmt.shares(t.shares)}</td>
                <td>${fmt.usd(t.costBasis, 2)}</td>
                <td>${fmt.usd(t.salePrice, 2)}</td>
                <td>${fmt.usd(t.proceeds, 2)}</td>
                <td class="${r >= 0 ? 'pos' : 'neg'}">${fmt.usd(r, 2)} <span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">(${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)</span></td>
                <td><button class="btn ghost btn-icon" data-undo-sale="${t.id}" title="Undo this sale — restores the shares to your portfolio">↩</button></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;

    // Undo — puts the shares back and drops the ledger entry. Useful for typos.
    box.querySelectorAll('[data-undo-sale]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.undoSale;
        const list = await getRealizedTrades(region.key);
        const t = list.find((x) => x.id === id);
        if (!t) return;
        if (t.option) {
          if (!confirm(`Undo closing ${t.option.contracts}× ${t.ticker} ${t.option.strike} ${t.option.type}?\n\nIt goes back into your option holdings and leaves realized P&L.`)) return;
          const { addedAt, ...leg } = t.option;
          const back = await window.OPTIONS.add(region.key, { ...leg, ticker: t.ticker, premium: t.costBasis, notes: t.notes });
          if (addedAt) await window.OPTIONS.update(region.key, back.id, { addedAt });
          await window.api.storeSet(_realizedKey(region.key), list.filter((x) => x.id !== id));
          toast(`Restored ${t.ticker} option`, 'success');
          if (window.navigate) window.navigate('portfolio');
          return;
        }
        if (!confirm(
`Undo the sale of ${fmt.shares(t.shares)} ${t.ticker}?

The shares go back into your portfolio at their original ${fmt.usd(t.costBasis, 2)} average cost, and this entry is removed from realized P&L.`
        )) return;

        const cur = await window.UI.regionStoreGet('portfolio', []);
        window.PortfolioMerge.mergeIntoExisting(cur, {
          ticker: t.ticker,
          shares: Number(t.shares) || 0,
          cost:   Number(t.costBasis) || 0,
          addedAt: t.soldAt || Date.now(),
          date: new Date(t.soldAt || Date.now()).toISOString().slice(0, 10),
        });
        await window.UI.regionStoreSet('portfolio', cur);
        await window.api.storeSet(_realizedKey(region.key), list.filter((x) => x.id !== id));
        toast(`Restored ${fmt.shares(t.shares)} ${t.ticker}`, 'success');
        if (window.navigate) window.navigate('portfolio');
      });
    });

    // onclick, not addEventListener: this runs on every refresh and stacked
    // listeners would open one save dialog each.
    const exportBtn = document.getElementById('p-realized-export');
    if (exportBtn) exportBtn.onclick = async () => {
      const header = 'Date,Ticker,Option,Shares,AvgCost,SalePrice,Fee,Proceeds,Realized\n';
      const body = sorted.map((t) => [
        new Date(t.soldAt || 0).toISOString().slice(0, 10),
        t.ticker, t.option ? `${t.option.side} ${t.option.type} ${t.option.strike}` : '', t.shares, t.costBasis, t.salePrice, t.fee || 0, t.proceeds, t.realized,
      ].join(',')).join('\n');
      const res = await window.api.saveFile({
        defaultName: `realized-pl-${region.key}-${new Date().toISOString().slice(0, 10)}.csv`,
        filters: [{ name: 'CSV', extensions: ['csv'] }],
        data: header + body,
      });
      if (res?.ok) toast('Exported realized P&L', 'success');
    };
  }
  window.renderRealized = renderRealized;

  function openSellModal(holding, idx, marketPrice, refresh) {
    document.getElementById('sell-modal')?.remove();
    const region  = window.UI?.getRegion?.() || { key: 'US', currencySymbol: '$' };
    const held    = Number(holding.shares) || 0;
    const basis   = Number(holding.cost)   || 0;
    const defPrice = marketPrice > 0 ? marketPrice : basis;
    const today   = new Date().toISOString().slice(0, 10);

    const overlay = document.createElement('div');
    overlay.id = 'sell-modal';
    overlay.className = 'aq-overlay';
    overlay.innerHTML = `
      <div class="aq-modal" style="max-width:520px">
        <header>
          <div>
            <h3 style="margin:0">Sell ${holding.ticker}</h3>
            <div class="sub">You hold ${fmt.shares(held)} shares at an average cost of ${fmt.usd(basis, 2)}</div>
          </div>
          <button class="btn ghost btn-icon" data-close>✕</button>
        </header>
        <div class="aq-body">
          <div class="form-row" style="margin-bottom:16px">
            <div>
              <label>Quantity sold</label>
              <input id="sell-qty" type="number" step="any" min="0" max="${held}" value="${held}"
                     style="font-family:var(--font-mono)" />
              <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
                <button class="btn ghost" data-frac="0.25" style="padding:4px 8px;font-size:var(--fs-1);line-height:var(--lh-1)">25%</button>
                <button class="btn ghost" data-frac="0.5"  style="padding:4px 8px;font-size:var(--fs-1);line-height:var(--lh-1)">50%</button>
                <button class="btn ghost" data-frac="1"    style="padding:4px 8px;font-size:var(--fs-1);line-height:var(--lh-1)">All</button>
              </div>
            </div>
            <div>
              <label>Sale price per share</label>
              <input id="sell-price" type="number" step="any" min="0" value="${defPrice ? defPrice.toFixed(2) : ''}"
                     style="font-family:var(--font-mono)" />
              <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:8px">
                ${marketPrice > 0 ? `Prefilled with the current market price (${fmt.usd(marketPrice, 2)}). Change it to your actual fill.` : 'Enter the price you actually sold at.'}
              </div>
            </div>
          </div>
          <div class="form-row" style="margin-bottom:16px">
            <div>
              <label>Sale date</label>
              <input id="sell-date" type="date" value="${today}" max="${today}" />
            </div>
            <div>
              <label>Fees / commission (optional)</label>
              <input id="sell-fee" type="number" step="any" min="0" value="0" style="font-family:var(--font-mono)" />
            </div>
          </div>

          <div id="sell-preview" style="padding:16px;border-radius:8px;background:var(--glass-2);border:1px solid var(--border-soft);margin-bottom:8px"></div>
          <div class="sub" id="sell-warn" style="font-size:var(--fs-1);line-height:var(--lh-1);min-height:16px;color:var(--red-2)"></div>
        </div>
        <footer style="display:flex;justify-content:flex-end;gap:8px;padding:16px 24px;border-top:1px solid var(--border-soft)">
          <button class="btn ghost" data-close>Cancel</button>
          <button class="btn" id="sell-confirm">Record sale</button>
        </footer>
      </div>
    `;
    document.body.appendChild(overlay);

    const qtyEl   = overlay.querySelector('#sell-qty');
    const priceEl = overlay.querySelector('#sell-price');
    const feeEl   = overlay.querySelector('#sell-fee');
    const dateEl  = overlay.querySelector('#sell-date');
    const prevEl  = overlay.querySelector('#sell-preview');
    const warnEl  = overlay.querySelector('#sell-warn');
    const okBtn   = overlay.querySelector('#sell-confirm');

    function readInputs() {
      return {
        qty:   parseFloat(qtyEl.value)   || 0,
        price: parseFloat(priceEl.value) || 0,
        fee:   parseFloat(feeEl.value)   || 0,
        date:  dateEl.value || today,
      };
    }

    function updatePreview() {
      const { qty, price, fee } = readInputs();
      const proceeds  = qty * price - fee;
      const costOfSold = qty * basis;
      const realized  = proceeds - costOfSold;
      const pctGain   = costOfSold > 0 ? (realized / costOfSold) * 100 : 0;
      const remaining = held - qty;

      let problem = '';
      if (qty <= 0)        problem = 'Enter a quantity greater than zero.';
      else if (qty > held + 1e-9) problem = `You only hold ${fmt.shares(held)} shares.`;
      else if (price <= 0) problem = 'Enter the price you sold at.';
      warnEl.textContent = problem;
      okBtn.disabled = !!problem;
      okBtn.style.opacity = problem ? '0.5' : '1';

      const cls = realized >= 0 ? 'pos' : 'neg';
      prevEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:var(--fs-2);line-height:var(--lh-2)">
          <span class="sub">Gross proceeds</span><span>${fmt.usd(qty * price, 2)}</span>
        </div>
        ${fee > 0 ? `<div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:var(--fs-2);line-height:var(--lh-2)">
          <span class="sub">Less fees</span><span>−${fmt.usd(fee, 2)}</span>
        </div>` : ''}
        <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:var(--fs-2);line-height:var(--lh-2)">
          <span class="sub">Cost basis of shares sold</span><span>−${fmt.usd(costOfSold, 2)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;padding-top:8px;border-top:1px solid var(--border-soft);font-weight:700">
          <span>Realized ${realized >= 0 ? 'gain' : 'loss'}</span>
          <span class="${cls}">${fmt.usd(realized, 2)} (${pctGain >= 0 ? '+' : ''}${pctGain.toFixed(2)}%)</span>
        </div>
        <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:8px">
          ${remaining > 1e-9
            ? `${fmt.shares(remaining)} shares will remain, still at ${fmt.usd(basis, 2)} average cost.`
            : 'This closes the position entirely — the row will be removed from your holdings.'}
        </div>`;
    }

    [qtyEl, priceEl, feeEl].forEach((el) => el.addEventListener('input', updatePreview));
    overlay.querySelectorAll('[data-frac]').forEach((b) => {
      b.addEventListener('click', () => {
        const f = parseFloat(b.dataset.frac);
        // Round to 4dp so fractional-share positions stay representable
        qtyEl.value = f === 1 ? held : Math.round(held * f * 10000) / 10000;
        updatePreview();
      });
    });
    updatePreview();

    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

    okBtn.addEventListener('click', async () => {
      const { qty, price, fee, date } = readInputs();
      if (qty <= 0 || qty > held + 1e-9 || price <= 0) return;

      const proceeds   = qty * price - fee;
      const costOfSold = qty * basis;
      const realized   = proceeds - costOfSold;

      // Re-read rather than trusting the snapshot we opened with — the user
      // may have changed the portfolio in another view while this was open.
      const cur = await window.UI.regionStoreGet('portfolio', []);
      const liveIdx = cur.findIndex((x) => (x.ticker || '').toUpperCase() === (holding.ticker || '').toUpperCase());
      const target = liveIdx >= 0 ? cur[liveIdx] : null;
      if (!target) {
        toast('That holding is no longer in your portfolio.', 'error');
        close();
        return;
      }
      if (qty > (Number(target.shares) || 0) + 1e-9) {
        toast(`Only ${fmt.shares(target.shares)} shares available now — refresh and retry.`, 'error');
        return;
      }

      const remaining = (Number(target.shares) || 0) - qty;
      if (remaining > 1e-9) {
        // Partial: average cost is unchanged, only the share count drops.
        cur[liveIdx] = { ...target, shares: remaining };
      } else {
        cur.splice(liveIdx, 1);
      }
      await window.UI.regionStoreSet('portfolio', cur);

      await addRealizedTrade(region.key, {
        id: 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        ticker: (holding.ticker || '').toUpperCase(),
        shares: qty,
        costBasis: basis,
        salePrice: price,
        fee,
        proceeds,
        realized,
        soldAt: Date.parse(date) || Date.now(),
        closedPosition: remaining <= 1e-9,
        notes: target.notes || '',
      });

      toast(
        `Sold ${fmt.shares(qty)} ${holding.ticker} — realized ${realized >= 0 ? 'gain' : 'loss'} ${fmt.usd(realized, 2)}`,
        realized >= 0 ? 'success' : 'info',
      );
      close();
      refresh(cur);
    });

    setTimeout(() => qtyEl.focus(), 40);
  }
  window.openSellModal = openSellModal;

  window.VIEWS.portfolio = render;
})();
