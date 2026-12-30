/**
 * Options chain panel — used by both Technicals and Options → Chain.
 * Shows calls/puts with IV for one expiry, plus an IV history chart.
 */
(function () {
  'use strict';

  const E = () => window.OptionsEngine;
  const cur = () => window.UI?.getRegion?.()?.currencySymbol || '$';
  const pct = (v, d = 1) => (Number.isFinite(v) ? (v * 100).toFixed(d) + '%' : '—');
  const NEAR = 15;   // strikes shown each side of the money by default
  const IV_TF = { '1M': 31, '3M': 92, '6M': 183, '1Y': 366 };

  /** Draw the chain for `symbol` into `root`. Safe to call repeatedly. */
  async function render(root, symbol, keep = {}) {
    if (!root) return;
    const esc = window.UIDialog.esc;
    const token = (root._chainToken = {});         // newer calls win
    const stale = () => root._chainToken !== token || !root.isConnected;
    const st = { day: keep.day, all: !!keep.all };

    root.innerHTML = `<div class="loading"><span class="spinner"></span> Loading ${esc(symbol)} options…</div>`;
    const chain = await E().loadChain(symbol, st.day).catch(() => null);
    if (stale()) return;
    if (!chain) {
      root.innerHTML = `<div class="empty" style="border:none;padding:24px;text-align:center">
        <div>No options found for ${esc(symbol)}.</div>
        <div class="sub" style="margin-top:6px;font-size:12px">Yahoo Finance has no option chain for this ticker, or it couldn't be reached. Small companies and most non-US tickers don't have one.</div></div>`;
      return;
    }

    root.innerHTML = `
      <div class="oc-bar">
        <label>Expiry <select data-oc="expiry">${chain.expirations.map((e) =>
          `<option value="${e.day}" ${e.day === chain.day ? 'selected' : ''}>${E().fmtDay(e.unix * 1000)} · ${window.PaperAccount.daysToExpiry(e.unix * 1000)}d</option>`).join('')}</select></label>
        <div class="tf-chips">
          <button class="tf-chip ${st.all ? '' : 'active'}" data-oc="near">Near the money</button>
          <button class="tf-chip ${st.all ? 'active' : ''}" data-oc="all">All strikes</button>
        </div>
        <div class="oc-stats">
          <span>Price <strong>${chain.spot ? cur() + chain.spot.toFixed(2) : '—'}</strong></span>
          <span title="Implied volatility at the strike nearest the current price, for this expiry"><span data-glossary="iv">IV</span> <strong>${pct(E().atmIV(chain)?.iv)}</strong></span>
        </div>
      </div>
      <div data-oc="table" style="overflow-x:auto"></div>
      <div class="sub" style="font-size:11.5px;margin-top:10px"><strong>+</strong> adds to your real holdings. <strong>💵</strong> paper trades with virtual money. IV with a ~ is estimated from the last trade because there's no live quote.</div>
      <details class="customize-panel" data-oc="iv" style="margin-top:14px">
        <summary><span>Historic IV</span><span class="customize-summary">Is this option expensive compared with its own past?</span></summary>
        <div data-oc="ivbody" style="margin-top:14px"></div>
      </details>`;
    const q = (n) => root.querySelector(`[data-oc="${n}"]`);

    drawTable(q('table'), chain, st.all);
    const again = (patch) => render(root, symbol, { day: chain.day, all: st.all, ...patch });
    q('expiry').onchange = (e) => again({ day: e.target.value });
    q('near').onclick = () => again({ all: false });
    q('all').onclick  = () => again({ all: true });
    q('iv').addEventListener('toggle', () => {
      if (q('iv').open && !root._ivDrawn?.[symbol]) { root._ivDrawn = { [symbol]: true }; drawIV(q('ivbody'), symbol); }
    });
    root._ivDrawn = null;

    // Save one IV reading per day so history builds up even where Yahoo
    // has no past option prices.
    E().loadThirtyDayChain(symbol).then((c) => c && E().recordIV(symbol, E().atmIV(c)?.iv)).catch(() => {});
  }

  function drawTable(box, chain, all) {
    const spot = chain.spot;
    const calls = new Map(chain.calls.map((c) => [c.strike, c]));
    const puts  = new Map(chain.puts.map((c) => [c.strike, c]));
    let strikes = [...new Set([...calls.keys(), ...puts.keys()])].sort((a, b) => a - b);
    const atm = spot ? strikes.reduce((b, k) => (Math.abs(k - spot) < Math.abs(b - spot) ? k : b), strikes[0]) : null;
    if (!all && atm != null) {
      const i = strikes.indexOf(atm);
      strikes = strikes.slice(Math.max(0, i - NEAR), i + NEAR + 1);
    }
    const money = (v) => (Number.isFinite(v) ? cur() + v.toFixed(2) : '—');

    const cells = (c, type) => {
      if (!c) return '<td colspan="5" class="opt-empty"></td>';
      const itm = spot && (type === 'call' ? c.strike < spot : c.strike > spot) ? 'itm' : '';
      const iv = E().contractIV(c, type, spot, chain.day);
      const t = [
        `<td class="opt-cell ${itm}">${money(c.lastPrice)}</td>`,
        `<td class="opt-cell ${itm}">${money(c.bid)} / ${money(c.ask)}</td>`,
        `<td class="opt-cell oc-iv" ${iv?.est ? 'title="Estimated from the last traded price"' : ''}>${iv ? (iv.est ? '~' : '') + pct(iv.iv) : '—'}</td>`,
        `<td class="opt-cell">${Number.isFinite(c.volume) ? c.volume.toLocaleString() : '—'}</td>`,
        `<td class="opt-cell" style="white-space:nowrap">
          <button class="btn ghost btn-icon" data-act="real" data-type="${type}" data-strike="${c.strike}" title="Add to real holdings" aria-label="Add ${c.strike} ${type} to real holdings">+</button>
          <button class="btn ghost btn-icon" data-act="paper" data-type="${type}" data-strike="${c.strike}" title="Paper trade with virtual money" aria-label="Paper trade ${c.strike} ${type}">💵</button></td>`];
      return (type === 'call' ? t : t.reverse()).join('');
    };

    box.innerHTML = `
      <table class="opt-chain-table">
        <thead>
          <tr><th colspan="5" class="opt-side-head">CALLS</th><th class="opt-strike-head">Strike</th><th colspan="5" class="opt-side-head">PUTS</th></tr>
          <tr><th>Last</th><th>Bid / Ask</th><th>IV</th><th>Vol</th><th></th><th></th><th></th><th>Vol</th><th>IV</th><th>Bid / Ask</th><th>Last</th></tr>
        </thead>
        <tbody>${strikes.map((k) => `<tr class="${k === atm ? 'opt-atm' : ''}">${cells(calls.get(k), 'call')}<td class="opt-strike">${cur()}${k}</td>${cells(puts.get(k), 'put')}</tr>`).join('')}</tbody>
      </table>`;

    box.onclick = (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const type = b.dataset.type, strike = Number(b.dataset.strike);
      const c = (type === 'call' ? calls : puts).get(strike);
      openTrade({ symbol: chain.ticker, type, strike, day: chain.day, contract: c, real: b.dataset.act === 'real' });
    };
  }

  /** Buy/sell ticket for one contract — paper money or a real-holding record. */
  function openTrade({ symbol, type, strike, day, contract, real }) {
    const region = window.UI?.getRegion?.()?.key || 'US';
    const last = Number(contract.lastPrice) || 0;
    const price = { long: Number(contract.ask) || last, short: Number(contract.bid) || last };
    let side = 'long';
    const d = window.UIDialog.open({
      id: 'paper-trade-modal', eyebrow: real ? 'Record a real position' : 'Paper trade',
      title: `${symbol} ${cur()}${strike} ${type === 'call' ? 'Call' : 'Put'}`,
      sub: `Expires ${E().fmtDay(Date.parse(day))}`,
      body: `
        <div class="aq-side-toggle">
          <button class="aq-side aq-side-buy active" data-side="long">Buy</button>
          <button class="aq-side aq-side-sell" data-side="short">Sell</button>
        </div>
        <div class="form-row" style="margin-bottom:12px">
          <div><label for="pt-n">Contracts</label><input id="pt-n" type="number" min="1" step="1" value="1" /></div>
          <div><label for="pt-px">Price per share</label><input id="pt-px" type="number" min="0" step="0.01" value="${price.long.toFixed(2)}" /></div>
        </div>
        <label for="pt-note">Note (optional)</label>
        <textarea id="pt-note" class="ui-note" rows="2" placeholder="Why this trade?"></textarea>
        <div class="ui-summary" id="pt-sum" style="margin-top:12px"></div>
        <div class="ui-err" id="pt-err"></div>`,
      foot: `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="pt-go"></button>`,
    });
    const read = () => ({ n: Math.floor(Number(d.$('#pt-n').value)), px: Number(d.$('#pt-px').value) });
    const sync = () => {
      const { n, px } = read();
      const ok = n >= 1 && px > 0;
      const total = ok ? n * px * 100 : 0;
      d.$('#pt-sum').innerHTML = `<div><span>${side === 'long' ? 'You pay' : 'You collect'}</span><strong>${cur()}${total.toFixed(2)}</strong></div>`;
      d.$('#pt-go').textContent = real ? 'Add to holdings' : side === 'long' ? 'Buy with paper money' : 'Sell with paper money';
      d.$('#pt-go').disabled = !ok;
      d.$('#pt-err').textContent = ok ? '' : 'Enter at least 1 contract and a price above 0.';
    };
    d.$$('[data-side]').forEach((b) => (b.onclick = () => {
      side = b.dataset.side;
      d.$$('[data-side]').forEach((x) => x.classList.toggle('active', x === b));
      d.$('#pt-px').value = price[side].toFixed(2);
      sync();
    }));
    ['#pt-n', '#pt-px'].forEach((s) => d.$(s).addEventListener('input', sync));
    sync();

    d.$('#pt-go').onclick = async () => {
      const { n, px } = read();
      const notes = d.$('#pt-note').value.trim();
      const leg = { ticker: symbol, type, side, strike, expiry: day, contracts: n, notes };
      d.$('#pt-go').disabled = true;
      try {
        if (real) await window.OPTIONS.add(region, { ...leg, premium: px });
        else {
          const res = await window.PaperAccount.placeTrade(region, { ...leg, fillPrice: px });
          if (!res.ok) throw new Error(res.error);
        }
        d.close();
        toast(`${side === 'long' ? 'Bought' : 'Sold'} ${n}× ${symbol} ${strike} ${type}. See ${real ? 'Portfolio → Options' : 'Options → Paper account'}.`, 'success');
        if (!real) window.refreshPaperAccount?.();
      } catch (err) {
        d.$('#pt-err').textContent = err.message;
        d.$('#pt-go').disabled = false;
      }
    };
  }

  // ---------- IV history ----------
  /**
   * Yahoo publishes no IV history, but it does keep daily prices for many
   * individual contracts. Solving those for volatility gives real past IV for
   * that contract. Alongside: our own daily readings, and realized volatility
   * (how much the stock actually moved), which is the usual yardstick.
   */
  async function drawIV(box, symbol) {
    box.innerHTML = `<div class="loading"><span class="spinner"></span> Working out past IV…</div>`;
    const base = await E().loadChain(symbol).catch(() => null);
    const now = Date.now();
    const range = { period1: new Date(now - 420 * 864e5), period2: new Date(now), interval: '1d' };

    // A contract a few months out has the longest price history; among strikes
    // near the money, the most-held one trades most days.
    const far = base?.expirations.filter((e) => e.unix * 1000 > now + 45 * 864e5)
      .sort((a, b) => Math.abs(a.unix * 1000 - now - 120 * 864e5) - Math.abs(b.unix * 1000 - now - 120 * 864e5))[0];
    const chain = far ? await E().loadChain(symbol, far.day).catch(() => null) : base;
    const pick = chain?.spot ? chain.calls
      .filter((c) => c.contractSymbol && Math.abs(c.strike - chain.spot) / chain.spot < 0.06)
      .sort((a, b) => (b.openInterest || 0) - (a.openInterest || 0))[0] : null;

    const [stock, opt, saved] = await Promise.all([
      window.api.historical(symbol, range).catch(() => []),
      pick ? window.api.historical(pick.contractSymbol, range).catch(() => []) : [],
      E().savedIV(symbol)]);
    if (!box.isConnected) return;

    const past = pick ? E().ivFromHistory(opt, stock, 'call', Number(pick.strike), chain.day) : [];
    const hv = E().realizedVol(stock, 30);
    if (!hv.length && !past.length && saved.length < 2) {
      box.innerHTML = `<div class="empty" style="border:none;padding:16px">No price history available for ${window.UIDialog.esc(symbol)} yet.</div>`;
      return;
    }

    box.innerHTML = `
      <div class="oc-bar"><div class="tf-chips">${Object.keys(IV_TF).map((k) => `<button class="tf-chip ${k === '6M' ? 'active' : ''}" data-tf="${k}">${k}</button>`).join('')}</div>
        <div class="oc-stats" data-iv="stats"></div></div>
      <div class="chart-wrap" style="height:260px"><canvas></canvas></div>
      <div class="sub" style="font-size:11.5px;margin-top:10px">
        ${past.length ? `<strong>Implied</strong> is rebuilt from past prices of one contract (${cur()}${pick.strike} call, ${E().fmtDay(Date.parse(chain.day))}), so days it didn't trade are missing. ` : `Yahoo has no past option prices for this ticker, so implied volatility builds up from today, one reading for each day you open the chain. `}
        <strong>Realized</strong> is how much the stock actually moved over the previous 30 trading days. Implied well above realized means options are pricing in bigger moves than the stock has been making.
      </div>`;

    const draw = (tf) => {
      const from = E().dayOf(now - IV_TF[tf] * 864e5);
      const cut = (a) => a.filter((p) => p.d >= from);
      const [a, b, c] = [cut(past), cut(hv), cut(saved)];
      const days = [...new Set([...a, ...b, ...c].map((p) => p.d))].sort();
      const line = (arr, f) => { const m = new Map(arr.map((p) => [p.d, p[f]])); return days.map((d) => m.get(d) ?? null); };
      const ds = (label, data, color, extra = {}) => ({ label, data, borderColor: color, backgroundColor: color, pointRadius: days.length < 12 ? 3 : 0, borderWidth: 2, tension: 0.2, spanGaps: true, ...extra });
      const sets = [];
      if (a.length) sets.push(ds('Implied', line(a, 'iv'), '#00d4ff'));
      if (c.length) sets.push(ds('Implied, 30-day (saved daily)', line(c, 'iv'), '#ffb547', { pointRadius: 3 }));
      sets.push(ds('Realized', line(b, 'hv'), '#8893ae', { borderDash: [4, 4] }));
      const H = window.ChartingHelpers;
      H.line(box.querySelector('canvas'), {
        labels: days.map((d) => new Date(d).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' })),
        datasets: sets,
        options: {
          plugins: { tooltip: H.tooltip('percent1') },
          scales: { x: { ticks: { color: H.palette.axis, maxTicksLimit: 8, maxRotation: 0 }, grid: { color: H.palette.grid } },
                    y: { ticks: { color: H.palette.axis, callback: (v) => Math.round(v * 100) + '%' }, grid: { color: H.palette.grid } } } } });
      const ivs = (a.length ? a : c).map((p) => p.iv);
      box.querySelector('[data-iv="stats"]').innerHTML = ivs.length > 1
        ? `<span>Now <strong>${pct(ivs[ivs.length - 1])}</strong></span><span>Low <strong>${pct(Math.min(...ivs))}</strong></span><span>High <strong>${pct(Math.max(...ivs))}</strong></span>` : '';
    };
    box.querySelectorAll('[data-tf]').forEach((b) => (b.onclick = () => {
      box.querySelectorAll('[data-tf]').forEach((x) => x.classList.toggle('active', x === b));
      draw(b.dataset.tf);
    }));
    draw('6M');
  }

  window.OptionsChainView = { render, openTrade };
})();
