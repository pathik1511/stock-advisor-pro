/**
 * Options → Paper account. One row per strategy; click it for the legs.
 * Close, roll and notes all act on the whole strategy or on chosen legs.
 */
(function () {
  'use strict';

  const P = window.PaperAccount, E = window.OptionsEngine, D = window.UIDialog, esc = D.esc;
  const region = () => window.UI?.getRegion?.()?.key || 'US';
  const usd = (v, d = 2) => (v < 0 ? '-' : '') + window.fmt.usd(Math.abs(v), d);
  const gain = (v, d = 2) => (v > 0 ? '+' : '') + usd(v, d);
  const cls = (v) => (v > 0.004 ? 'pos' : v < -0.004 ? 'neg' : '');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const typePill = (p) => (P.isStock(p) ? '<span class="pill">SHARES</span>'
    : p.type === 'call' ? '<span class="pill blue">CALL</span>' : '<span class="pill purple">PUT</span>');
  const sidePill = (p) => (p.side === 'long' ? '<span class="pill green">LONG</span>' : '<span class="pill red">SHORT</span>');
  const qty = (p) => (P.isStock(p) ? `${p.shares} sh` : p.contracts);
  const legName = (p) => (P.isStock(p) ? `${p.shares} shares`
    : `${p.side === 'short' ? 'Short' : 'Long'} ${window.fmt.usd(p.strike, 2)} ${p.type}, ${E.fmtDay(p.expiry)}`);
  const netText = (v) => `${usd(Math.abs(v))} <small class="sub">${v >= 0 ? 'paid' : 'collected'}</small>`;

  let _open = new Set();      // expanded rows survive a refresh
  let _timer = null, _run = 0;

  async function render() {
    const root = document.getElementById('opt-tab-paper');
    if (!root) return;
    const run = ++_run, key = region();
    draw(root, await P.getAccount(key), true);          // instant, from saved marks
    const acc = await refreshMarks(key);
    if (run !== _run || !root.isConnected || key !== region()) return;
    draw(root, acc, false);
    clearInterval(_timer);
    _timer = setInterval(async () => {                  // keep marks live while visible
      if (!root.isConnected) { clearInterval(_timer); return; }
      if (root.offsetParent === null || document.hidden) return;
      if (document.querySelector('.aq-overlay') || root.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      const mine = ++_run, fresh = await refreshMarks(key).catch(() => null);
      if (fresh && mine === _run && root.isConnected && key === region()) draw(root, fresh, false);
    }, 60_000);
  }

  async function refreshMarks(key) {
    let acc = await P.getAccount(key);
    if (!acc.positions.length) return acc;
    const settled = await settleExpired(key, acc).catch(() => null);
    if (settled?.settled) {
      const pl = settled.closed.reduce((s, c) => s + c.pl, 0);
      toast(`${plural(settled.settled, 'expired leg')} settled: ${gain(pl)}`, pl >= 0 ? 'success' : 'info');
      acc = settled.account;
    }
    const live = acc.positions.filter((p) => !P.isExpired(p));
    const [quotes, marks] = await Promise.all([
      window.dataLayer.getQuotes([...new Set(live.map((p) => p.ticker))]).catch(() => []),
      E.fetchMarks(live).catch(() => ({}))]);
    return P.markToMarket(key, Object.fromEntries((quotes || []).map((q) => [q.symbol, q.regularMarketPrice])), marks);
  }

  /** Settle expired legs using the stock's actual close on expiry day. */
  async function settleExpired(key, acc) {
    const due = acc.positions.filter((p) => P.isExpired(p));
    if (!due.length) return null;
    const closes = {};
    await Promise.all([...new Set(due.map((p) => `${p.ticker}|${P.dayOf(p.expiry)}`))].map(async (k) => {
      const [ticker, day] = k.split('|'), ms = Date.parse(day);
      const rows = await window.api.historical(ticker, { period1: new Date(ms - 6 * 864e5), period2: new Date(ms + 2 * 864e5), interval: '1d' }).catch(() => []);
      const row = (rows || []).filter((r) => E.dayOf(new Date(r.date).getTime()) <= day).pop();
      // An older close is only acceptable once expiry day's own bar is clearly
      // never coming (market holiday), not just late.
      const exact = row && E.dayOf(new Date(row.date).getTime()) === day;
      if (row?.close > 0 && (exact || Date.now() > ms + 4 * 864e5)) closes[k] = row.close;
    }));
    return P.settleExpirations(key, closes);
  }

  // ---------- Drawing ----------
  function draw(root, acc, updating) {
    const f = P.performance(acc);
    const groups = P.groupPositions(acc.positions, acc.history).sort((a, b) => b.openedAt - a.openedAt);
    const trades = P.groupHistory(acc.history);
    root.innerHTML = `
      <section class="paper-hero">
        <div class="paper-hero-main">
          <div class="paper-hero-label">Account equity</div>
          <div class="paper-hero-value">${usd(f.equity)}</div>
          <div class="paper-hero-change ${f.totalReturn >= 0 ? 'pos' : 'neg'}">${gain(f.totalReturn)} (${window.fmt.pct(f.totalReturnPct)})
            <span class="sub">since ${new Date(acc.openedAt).toLocaleDateString()}</span></div>
          <div class="paper-math">${usd(acc.startingCash)} start
            <span class="${cls(f.totalRealizedPL)}">${gain(f.totalRealizedPL)} closed trades</span>
            <span class="${cls(f.openUnrealizedPL)}">${gain(f.openUnrealizedPL)} open positions</span></div>
        </div>
        <div class="paper-hero-stats">
          <div class="paper-hero-stat"><div class="l">Cash</div><div class="v">${usd(acc.cash)}</div></div>
          <div class="paper-hero-stat"><div class="l">Open positions</div><div class="v">${f.tradesOpen}</div></div>
          <div class="paper-hero-stat"><div class="l">Closed trades</div><div class="v">${f.tradesClosed}</div></div>
          <div class="paper-hero-stat"><div class="l">Win rate</div><div class="v">${f.tradesClosed ? (f.winRate * 100).toFixed(0) + '%' : '—'}</div></div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div><h2>Open positions</h2><div class="sub">${updating && groups.length ? 'Updating prices…' : 'Click a position to see its legs. Prices are the middle of the bid and ask, about 15 minutes delayed.'}</div></div>
          <button class="btn ghost" data-pa="refresh">Refresh prices</button>
        </div>
        <div style="overflow-x:auto">${groups.length ? openTable(groups) : `<div class="empty" style="border:none;padding:20px">No open positions. Use 💵 on the Chain tab, or Execute in the simulator.</div>`}</div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div><h2>Trade history</h2><div class="sub">Closed trades, newest first.</div></div>
          <div class="paper-extremes" style="align-items:center">
            ${f.biggestWin ? `<span class="paper-extreme pos">Best ${gain(f.biggestWin.pl, 0)} ${esc(f.biggestWin.ticker)}</span>` : ''}
            ${f.biggestLoss ? `<span class="paper-extreme neg">Worst ${gain(f.biggestLoss.pl, 0)} ${esc(f.biggestLoss.ticker)}</span>` : ''}
            <button class="btn ghost" data-pa="export">Export for AI</button>
          </div>
        </div>
        <div style="overflow-x:auto">${trades.length ? historyTable(trades) : `<div class="empty" style="border:none;padding:20px">No closed trades yet.</div>`}</div>
      </section>

      <section class="card">
        <div class="section-head"><div><h2>Reset account</h2><div class="sub">Deletes every open position and all history, and starts again with fresh cash.</div></div></div>
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
          <label class="sub" for="pa-starting" style="font-size:11px">Starting cash</label>
          <input id="pa-starting" type="number" step="1000" min="1000" value="${acc.startingCash}" style="width:130px;padding:8px 10px" />
          <button class="btn ghost" data-pa="reset">Reset account</button>
        </div>
      </section>`;

    root.onclick = async (e) => {
      const b = e.target.closest('[data-pa]');
      if (!b) return;
      const k = b.dataset.key, g = groups.find((x) => x.key === k);
      switch (b.dataset.pa) {
        case 'toggle': {
          if (_open.has(k)) _open.delete(k); else _open.add(k);
          const on = _open.has(k);
          root.querySelectorAll(`[data-legs="${k}"]`).forEach((r) => (r.hidden = !on));
          b.closest('tr').querySelector('.pa-caret').setAttribute('aria-expanded', on);
          break;
        }
        case 'close':     openClose(g); break;
        case 'close-leg': openClose(g, b.dataset.leg); break;
        case 'roll':      openRoll(g); break;
        case 'note': {
          const cur = g?.notes ?? trades.find((t) => t.noteKey === k)?.notes ?? '';
          const text = await D.askNote(b.dataset.what, cur);
          if (text !== null) { await P.setNotes(region(), k, text); toast(text.trim() ? 'Note saved' : 'Note removed', 'success'); render(); }
          break;
        }
        case 'refresh': E.clearCache(); b.disabled = true; b.textContent = 'Refreshing…'; render(); break;
        case 'export':  window.Journal.openExport(); break;
        case 'reset': {
          const cash = Number(document.getElementById('pa-starting').value) || P.DEFAULT_STARTING_CASH;
          if (!confirm(`Reset the paper account to ${usd(cash, 0)}?\n\nThis permanently deletes ${plural(groups.length, 'open position')} and ${plural(trades.length, 'closed trade')}, including their notes.`)) return;
          await P.resetAccount(region(), cash); _open.clear(); toast('Paper account reset', 'success'); render();
        }
      }
    };
  }

  const noteBtn = (key, what, notes) => `<button class="btn ghost btn-icon ${notes ? 'has-note' : ''}" data-pa="note" data-key="${key}" data-what="${esc(what)}" title="${notes ? esc(notes) : 'Add a note'}">${notes ? 'Note ●' : 'Note'}</button>`;

  function openTable(groups) {
    return `<table class="pa-table"><thead><tr>
        <th>Position</th><th>Opened for</th><th>Worth now</th><th>Expires</th><th>P&amp;L</th><th></th>
      </tr></thead><tbody>${groups.map((g) => {
        const on = _open.has(g.key), d = g.nearestExpiry ? P.daysToExpiry(g.nearestExpiry) : null;
        const expired = g.legs.some((p) => P.isExpired(p));
        return `<tr class="pa-row">
          <td class="pa-main" data-pa="toggle" data-key="${g.key}">
            <button class="pa-caret" aria-expanded="${on}" aria-label="Show legs">▸</button>
            <span><strong>${esc(g.ticker)}</strong> ${esc(g.name)}
            <small class="sub">${g.legs.length === 1 ? `${legName(g.legs[0])} · ${qty(g.legs[0])}×`.replace(' sh×', ' sh') : plural(g.legs.length, 'leg')}${g.rolls ? ` · rolled ${g.rolls}×` : ''}</small></span></td>
          <td>${netText(g.netOpen)}</td>
          <td>${g.netMark < 0 ? `${usd(-g.netMark)} <small class="sub">to close</small>` : usd(g.netMark)}${g.stale ? ' <span class="pill amber" title="No live quote for at least one leg, so its last known price is used">old price</span>' : ''}</td>
          <td class="opt-dte ${expired ? '' : d != null && d <= 7 ? 'urgent' : ''}">${d == null ? '—' : expired ? 'Expired, settling' : `${E.fmtDay(g.nearestExpiry)}<small class="sub"> ${d}d${g.expiries.length > 1 ? ' (first leg)' : ''}</small>`}</td>
          <td class="${cls(g.pl)}"><strong>${gain(g.pl)}</strong>${g.plPct != null ? ` <small>${window.fmt.pct(g.plPct)}</small>` : ''}
            ${g.rolls ? `<small class="sub" style="display:block">${gain(g.totalPL)} incl. rolls</small>` : ''}</td>
          <td class="pa-actions">
            ${g.expiries.length ? `<button class="btn ghost btn-icon" data-pa="roll" data-key="${g.key}" ${expired ? 'disabled' : ''}>Roll</button>` : ''}
            <button class="btn ghost btn-icon" data-pa="close" data-key="${g.key}">Close</button>
            ${noteBtn(g.key, `${g.ticker} ${g.name}`, g.notes)}</td>
        </tr>
        <tr data-legs="${g.key}" ${on ? '' : 'hidden'}><td colspan="6" class="pa-legs">
          <table><thead><tr><th>Leg</th><th>Strike</th><th>Qty</th><th>Open</th><th>Now</th><th>Expires</th><th>P&amp;L</th><th></th></tr></thead><tbody>
          ${g.legs.map((p) => { const u = P.unrealizedPnL(p); return `<tr>
            <td>${sidePill(p)} ${typePill(p)}</td><td>${P.isStock(p) ? '—' : usd(p.strike)}</td><td>${qty(p)}</td>
            <td>${usd(p.openPrice)}</td><td>${usd(p.currentMark || 0)}</td><td>${P.isStock(p) ? '—' : E.fmtDay(p.expiry)}</td>
            <td class="${cls(u.pl)}">${gain(u.pl)}</td>
            <td>${g.legs.length > 1 ? `<button class="btn ghost btn-icon" data-pa="close-leg" data-key="${g.key}" data-leg="${p.id}">Close leg</button>` : ''}</td></tr>`; }).join('')}
          </tbody></table>${g.notes ? `<div class="pa-note">${esc(g.notes)}</div>` : ''}</td></tr>`;
      }).join('')}</tbody></table>`;
  }

  function historyTable(trades) {
    const how = { manual: 'Closed', expired: 'Expired', rolled: 'Rolled' };
    return `<table class="pa-table"><thead><tr><th>Trade</th><th>Closed</th><th>How</th><th>P&amp;L</th><th></th></tr></thead><tbody>
      ${trades.map((t) => `<tr class="pa-row">
        <td class="pa-main" data-pa="toggle" data-key="${t.key}"><button class="pa-caret" aria-expanded="${_open.has(t.key)}" aria-label="Show legs">▸</button>
          <span><strong>${esc(t.ticker)}</strong> ${esc(t.name)}<small class="sub">${t.legs.length === 1 ? legName(t.legs[0]) : plural(t.legs.length, 'leg')}</small></span></td>
        <td class="sub">${new Date(t.closedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
        <td>${how[t.reason] || 'Closed'}</td>
        <td class="${cls(t.pl)}"><strong>${gain(t.pl)}</strong>${t.plPct != null ? ` <small>${window.fmt.pct(t.plPct)}</small>` : ''}</td>
        <td class="pa-actions">${noteBtn(t.noteKey, `${t.ticker} ${t.name}`, t.notes)}</td></tr>
      <tr data-legs="${t.key}" ${_open.has(t.key) ? '' : 'hidden'}><td colspan="5" class="pa-legs">
        <table><thead><tr><th>Leg</th><th>Strike</th><th>Qty</th><th>Open</th><th>Close</th><th>P&amp;L</th></tr></thead><tbody>
        ${t.legs.map((h) => `<tr><td>${sidePill(h)} ${typePill(h)}</td><td>${P.isStock(h) ? '—' : usd(h.strike)}</td><td>${qty(h)}</td><td>${usd(h.openPrice)}</td><td>${usd(h.closePrice)}</td><td class="${cls(h.pl)}">${gain(h.pl)}</td></tr>`).join('')}
        </tbody></table>${t.notes ? `<div class="pa-note">${esc(t.notes)}</div>` : ''}</td></tr>`).join('')}</tbody></table>`;
  }

  // ---------- Close ----------
  function openClose(g, onlyLeg) {
    if (!g) return;
    const legs = onlyLeg ? g.legs.filter((p) => p.id === onlyLeg) : g.legs;
    const d = D.open({
      id: 'pa-close-modal', width: 600, eyebrow: 'Paper account',
      title: `Close ${g.ticker} ${onlyLeg ? 'leg' : g.name}`,
      sub: 'Prices are filled in from the latest quote. Change them if you want a different fill.',
      body: `<div style="overflow-x:auto"><table class="os-legs-table"><thead><tr>${legs.length > 1 ? '<th></th>' : ''}<th>Leg</th><th>Opened at</th><th>Close at</th></tr></thead><tbody>
        ${legs.map((p) => `<tr data-id="${p.id}">${legs.length > 1 ? `<td><input type="checkbox" data-f="on" checked aria-label="Close this leg" style="width:auto" /></td>` : ''}
          <td>${legName(p)}${P.isStock(p) ? '' : ` · ${p.contracts}×`}</td><td>${usd(p.openPrice)}</td>
          <td><input type="number" min="0" step="0.01" data-f="px" value="${Number(p.currentMark || 0).toFixed(2)}" style="width:110px" /></td></tr>`).join('')}
        </tbody></table></div>
        ${legs.some((p) => p.markSource === 'stale') ? '<div class="aq-hint" style="color:var(--amber)">No live quote for at least one leg. Check its price before closing.</div>' : ''}
        <div class="ui-summary" id="pc-sum" style="margin-top:14px"></div><div class="ui-err" id="pc-err"></div>`,
      foot: `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="pc-go">Close position</button>`,
    });
    const read = () => d.$$('tr[data-id]').filter((tr) => tr.querySelector('[data-f="on"]')?.checked ?? true)
      .map((tr) => ({ id: tr.dataset.id, price: tr.querySelector('[data-f="px"]').value, p: legs.find((x) => x.id === tr.dataset.id) }));
    const sync = () => {
      const sel = read(), bad = !sel.length || sel.some((s) => s.price === '' || !(Number(s.price) >= 0));
      const cash = sel.reduce((s, x) => s + P.signOf(x.p) * Number(x.price) * P.unitsOf(x.p), 0);
      const pl = sel.reduce((s, x) => s + P.signOf(x.p) * (Number(x.price) - x.p.openPrice) * P.unitsOf(x.p), 0);
      d.$('#pc-sum').innerHTML = bad ? '' : `<div><span>${cash >= 0 ? 'You receive' : 'You pay'}</span><strong>${usd(Math.abs(cash))}</strong></div><div><span>Profit / loss</span><strong class="${cls(pl)}">${gain(pl)}</strong></div>`;
      d.$('#pc-err').textContent = !sel.length ? 'Tick at least one leg.' : bad ? 'Enter a price for every leg. Use 0 if it is worthless.' : '';
      d.$('#pc-go').disabled = bad;
      d.$('#pc-go').textContent = sel.length < g.legs.length ? `Close ${plural(sel.length, 'leg')}` : 'Close position';
    };
    d.el.addEventListener('input', sync); sync();
    d.$('#pc-go').onclick = async () => {
      d.$('#pc-go').disabled = true;
      const res = await P.closeLegs(region(), read().map(({ id, price }) => ({ id, price })), 'manual');
      if (!res.ok) { d.$('#pc-err').textContent = res.error; d.$('#pc-go').disabled = false; return; }
      d.close();
      toast(`Closed ${g.ticker}: ${gain(res.pl)}`, res.pl >= 0 ? 'success' : 'info');
      render();
    };
  }

  // ---------- Roll ----------
  /**
   * Close the ticked legs and reopen them at a later expiry and/or different
   * strikes. Every leg has its own expiry, so calendars and diagonals work;
   * unticked legs and shares simply stay in the position.
   */
  async function openRoll(g) {
    if (!g) return;
    const d = D.open({
      id: 'pa-roll-modal', width: 900, eyebrow: 'Roll position', title: `${g.ticker} ${g.name}`,
      sub: 'Closes the ticked legs and opens new ones in a single step. Nothing changes until you confirm.',
      body: `<div class="loading"><span class="spinner"></span> Loading live option prices…</div>`,
      foot: `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="rl-go" disabled>Roll</button>`,
    });
    const alive = () => d.el.isConnected;
    const base = await E.loadChain(g.ticker).catch(() => null);
    if (!alive()) return;
    if (!base) { d.$('.aq-body').innerHTML = `<div class="empty" style="border:none">Couldn't load option prices for ${esc(g.ticker)}. Check your connection and try again.</div>`; return; }

    const optLegs = g.legs.filter((p) => !P.isStock(p));
    const kept = g.legs.filter((p) => P.isStock(p));
    const days = base.expirations.map((e) => e.day);
    const plus = (day, n) => E.dayOf(Date.parse(day) + n * 864e5);
    // Legs with different expiries: assume the nearest is the one to roll.
    const near = P.dayOf(g.nearestExpiry);
    const rows = optLegs.map((p) => {
      const from = P.dayOf(p.expiry);
      return { p, from, on: from === near, day: days.find((x) => x >= plus(from, 7)) || days[days.length - 1] || from,
        strike: p.strike, closePx: Number(p.currentMark || 0).toFixed(2), openPx: '', msg: '' };
    });
    const chains = new Map();
    const getChain = async (day) => { if (!chains.has(day)) chains.set(day, await E.loadChain(g.ticker, day).catch(() => null)); return chains.get(day); };
    const listed = (r) => { const c = chains.get(r.day); return c ? (r.p.type === 'put' ? c.puts : c.calls).map((x) => Number(x.strike)).sort((a, b) => a - b) : []; };

    /** Snap the row to a listed strike and fill in its live price. */
    async function price(r) {
      await getChain(r.day);
      const ks = listed(r);
      r.msg = '';
      if (!ks.length) { r.openPx = ''; r.msg = 'No prices for this expiry'; return; }
      const best = ks.reduce((b, k) => (Math.abs(k - r.strike) < Math.abs(b - r.strike) ? k : b), ks[0]);
      if (Math.abs(best - r.strike) > 0.005) r.msg = `${usd(r.strike)} isn't listed for this expiry, using the nearest`;
      r.strike = best;
      const m = E.markOf(E.findContract(chains.get(r.day), r.p.type, best));
      r.openPx = m == null ? '' : m.toFixed(2);
      if (m == null) r.msg = 'No live price. Enter one yourself';
    }
    // Fresh closing prices, too: the saved marks may be a minute or more old.
    const [marks] = await Promise.all([E.fetchMarks(optLegs), ...rows.map(price)]);
    if (!alive()) return;
    rows.forEach((r) => { if (marks[r.p.id] != null) r.closePx = marks[r.p.id].toFixed(2); else r.stale = true; });

    const dayOpts = (sel) => days.map((x) => `<option value="${x}" ${x === sel ? 'selected' : ''}>${E.fmtDay(Date.parse(x))} · ${P.daysToExpiry(Date.parse(x))}d</option>`).join('');
    d.$('.aq-body').innerHTML = `
      <div class="oc-bar">
        <label>Roll to <select id="rl-all">${dayOpts(rows.find((r) => r.on)?.day)}</select></label>
        <div style="display:flex;gap:6px"><button class="btn ghost btn-icon" data-shift="-1">Strikes down</button><button class="btn ghost btn-icon" data-shift="1">Strikes up</button></div>
        <div class="oc-stats"><span>${esc(g.ticker)} <strong>${base.spot ? usd(base.spot) : '—'}</strong></span></div>
      </div>
      <div style="overflow-x:auto"><table class="os-legs-table"><thead><tr><th>Roll</th><th>Current leg</th><th>Close at</th><th>New expiry</th><th>New strike</th><th>Open at</th></tr></thead><tbody id="rl-rows"></tbody></table></div>
      ${kept.length ? `<div class="aq-hint">Your ${kept.map((p) => `${p.shares} shares`).join(' and ')} stay in the position.</div>` : ''}
      <div class="ui-summary" id="rl-sum" style="margin-top:14px"></div><div class="ui-err" id="rl-err"></div>`;

    const drawRows = () => {
      d.$('#rl-rows').innerHTML = rows.map((r, i) => {
        const off = r.on ? '' : 'disabled', ks = listed(r);
        return `<tr data-i="${i}" class="${r.on ? '' : 'rl-off'}">
          <td><input type="checkbox" data-f="on" ${r.on ? 'checked' : ''} aria-label="Roll this leg" style="width:auto" /></td>
          <td>${legName(r.p)} · ${r.p.contracts}×${r.on && r.stale ? '<div class="aq-hint" style="color:var(--amber)">No live quote. Check the close price</div>' : ''}</td>
          <td><input type="number" min="0" step="0.01" data-f="closePx" value="${r.closePx}" ${off} style="width:86px" /></td>
          <td><select data-f="day" ${off}>${dayOpts(r.day)}</select></td>
          <td><select data-f="strike" ${off}>${(ks.length ? ks : [r.strike]).map((k) => `<option value="${k}" ${Math.abs(k - r.strike) < 0.005 ? 'selected' : ''}>${usd(k)}</option>`).join('')}</select>
            ${r.on && r.msg ? `<div class="aq-hint" style="color:var(--amber)">${esc(r.msg)}</div>` : ''}</td>
          <td><input type="number" min="0" step="0.01" data-f="openPx" value="${r.openPx}" ${off} style="width:86px" /></td></tr>`;
      }).join('');
      sum();
    };

    const sim = (p) => (P.isStock(p) ? { kind: 'stock', side: p.side, shares: p.shares, costBasis: p.openPrice }
      : { type: p.type, side: p.side, strike: p.strike, premium: p.openPrice, contracts: p.contracts });

    function sum() {
      const sel = rows.filter((r) => r.on), go = d.$('#rl-go');
      const same = sel.find((r) => r.day === r.from && Math.abs(r.strike - r.p.strike) < 0.005);
      const blank = sel.find((r) => r.closePx === '' || r.openPx === '' || !(Number(r.closePx) >= 0) || !(Number(r.openPx) > 0));
      const err = !sel.length ? 'Tick at least one leg to roll.'
        : same ? `${legName(same.p)} is unchanged. Pick a new expiry or strike, or untick it.`
        : blank ? 'Every rolled leg needs a close price and an open price above 0.' : '';
      d.$('#rl-err').textContent = err;
      go.disabled = !!err;
      go.textContent = sel.length ? `Roll ${plural(sel.length, 'leg')}` : 'Roll';
      if (err) { d.$('#rl-sum').innerHTML = ''; return; }
      const sg = (r) => P.signOf(r.p) * r.p.contracts * 100;
      const closeCash = sel.reduce((s, r) => s + sg(r) * Number(r.closePx), 0);
      const openCash  = sel.reduce((s, r) => s - sg(r) * Number(r.openPx), 0);
      const net = closeCash + openCash;
      const booked = sel.reduce((s, r) => s + sg(r) * (Number(r.closePx) - r.p.openPrice), 0);
      const newLegs = [...kept.map(sim), ...rows.map((r) => (r.on ? { ...sim(r.p), strike: r.strike, premium: Number(r.openPx) } : sim(r.p)))];
      const oneDay = new Set(rows.map((r) => (r.on ? r.day : r.from))).size === 1;
      const a = oneDay ? E.analyze(newLegs) : null;
      const line = (l, v, c = '') => `<div><span>${l}</span><strong class="${c}">${v}</strong></div>`;
      d.$('#rl-sum').innerHTML =
        line(closeCash >= 0 ? 'Selling the old legs brings in' : 'Buying back the old legs costs', usd(Math.abs(closeCash)))
        + line(openCash >= 0 ? 'Opening the new legs brings in' : 'Opening the new legs costs', usd(Math.abs(openCash)))
        + line(net >= 0 ? '<b>Net credit (you receive)</b>' : '<b>Net debit (you pay)</b>', usd(Math.abs(net)), cls(net))
        + line('Profit / loss booked now on the old legs', gain(booked), cls(booked))
        + (g.rolls ? line('Booked so far, including earlier rolls', gain(g.priorPL + booked), cls(g.priorPL + booked)) : '')
        + (a ? line('New legs at expiry: best / worst case', `${a.maxProfit === Infinity ? 'Unlimited' : gain(a.maxProfit, 0)} / ${a.maxLoss === -Infinity ? 'Unlimited loss' : gain(a.maxLoss, 0)}`)
              + line('New break-even', a.breakevens.length ? a.breakevens.map((b) => usd(b)).join(' and ') : '—')
            : `<div class="sub" style="font-size:11.5px">Best and worst case aren't shown because the legs expire on different dates.</div>`);
    }

    const busy = async (fn) => {
      d.$('#rl-go').disabled = true; d.$('#rl-err').textContent = 'Loading prices…';
      await fn(); if (alive()) drawRows();
    };
    d.$('#rl-all').onchange = (e) => { const day = e.target.value; busy(() => Promise.all(rows.filter((r) => r.on).map((r) => { r.day = day; return price(r); }))); };
    d.$$('[data-shift]').forEach((b) => (b.onclick = () => busy(() => Promise.all(rows.filter((r) => r.on).map((r) => {
      const ks = listed(r), i = ks.findIndex((k) => Math.abs(k - r.strike) < 0.005);
      r.strike = ks[Math.max(0, Math.min(ks.length - 1, i + Number(b.dataset.shift)))] ?? r.strike;
      return price(r);
    })))));
    d.$('#rl-rows').addEventListener('input', (e) => {
      const r = rows[e.target.closest('tr')?.dataset.i], f = e.target.dataset.f;
      if (r && (f === 'closePx' || f === 'openPx')) { r[f] = e.target.value; sum(); }
    });
    d.$('#rl-rows').addEventListener('change', (e) => {
      const r = rows[e.target.closest('tr')?.dataset.i], f = e.target.dataset.f;
      if (!r) return;
      if (f === 'on') { r.on = e.target.checked; drawRows(); }
      if (f === 'day') busy(() => { r.day = e.target.value; return price(r); });
      if (f === 'strike') busy(() => { r.strike = Number(e.target.value); return price(r); });
    });
    d.$('#rl-go').onclick = async () => {
      const sel = rows.filter((r) => r.on);
      d.$('#rl-go').disabled = true;
      const res = await P.rollLegs(region(), {
        closes: sel.map((r) => ({ id: r.p.id, price: r.closePx })),
        opens: sel.map((r) => ({ type: r.p.type, side: r.p.side, strike: r.strike, expiry: r.day, contracts: r.p.contracts, premium: Number(r.openPx) })),
        strategyName: g.name });
      if (!res.ok) { d.$('#rl-err').textContent = res.error; d.$('#rl-go').disabled = false; return; }
      d.close();
      toast(`Rolled ${g.ticker} for a ${usd(Math.abs(res.netCash))} ${res.netCash >= 0 ? 'credit' : 'debit'}`, 'success');
      render();
    };
    drawRows();
  }

  window.PaperAccountView = { render };
  window.refreshPaperAccount = render;
})();
