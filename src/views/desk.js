/**
 * Intelligence Desk view — Phase 2.5.
 *
 * A full research desk for one ticker. 5 specialists in parallel
 * (Fundamental / Technical / Macro / Sentiment / Risk), then a validator
 * critiques, then the CMIO writes a client-facing brief.
 *
 * All 7 LLM calls happen in the main process via ai:runDesk. The renderer
 * only assembles the context (quote, fundamentals, price action, news,
 * portfolio position) and displays the resulting report.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  const LEAD_META = {
    fundamental: { icon: '📊', label: 'Fundamental Analyst', color: '#00d09c' },
    technical:   { icon: '📈', label: 'Technical Analyst',   color: '#5ea9ff' },
    macro:       { icon: '🌐', label: 'Macro Strategist',    color: '#c084fc' },
    sentiment:   { icon: '💬', label: 'Sentiment Analyst',   color: '#ffb547' },
    risk:        { icon: '🛡',  label: 'Risk Manager',        color: '#ef5b6b' },
  };

  async function render(root) {
    const region = window.UI?.getRegion?.() || { key: 'US', currencySymbol: '$' };
    const reports = await window.api.aiListDeskReports?.() ?? { ok: true, reports: [] };
    const list = reports.reports || [];

    root.innerHTML = `
      <section class="mini-hero">
        <div>
          <div class="mh-label">Research desk</div>
          <div class="mh-value">The full team on one ticker</div>
          <div class="mh-change">
            <span>5 specialists brief the CMIO — 7 AI calls, one action plan.</span>
          </div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">Briefs</div><div class="v">${list.length}</div></div>
          <div class="mh-stat"><div class="l">Region</div><div class="v">${region.key}</div></div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Run a brief</h2>
            <div class="sub">Enter a ticker. Roughly 10–30 seconds while 7 AI calls run. Uses your configured provider from Settings.</div>
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
          <input id="desk-ticker" type="text" placeholder="AAPL" style="text-transform:uppercase;font-family:var(--font-mono);font-size:var(--fs-2);line-height:var(--lh-2);padding:8px 16px;background:var(--glass-2);border:1px solid var(--border-soft);border-radius:8px;color:var(--text);width:160px" />
          <button class="btn" id="desk-run">Run brief</button>
          <span class="sub" id="desk-status" style="font-size:var(--fs-1);line-height:var(--lh-1);color:var(--muted)"></span>
        </div>
      </section>

      <section id="desk-output"></section>

      <section class="card" id="desk-history-card" style="margin-top:16px;${list.length ? '' : 'display:none'}">
        <div class="section-head"><div><h2>Recent briefs</h2><div class="sub">Tap to open again.</div></div></div>
        <div id="desk-history" class="grid g-2" style="gap:8px"></div>
      </section>
    `;

    renderHistory(root, list);
    bindEvents(root, region);
  }

  function renderHistory(root, list) {
    const box = root.querySelector('#desk-history');
    if (!box) return;
    box.innerHTML = list.map((r) => {
      const dt = new Date(r.generatedAt);
      const ago = _timeAgo(r.generatedAt);
      const firstLine = String(r.brief || '').split('\n').find((s) => s.trim() && !s.startsWith('#')) || '';
      return `
        <button class="card" data-desk-ticker="${r.ticker}" style="text-align:left;cursor:pointer;padding:16px;background:var(--glass-2);border:1px solid var(--border-soft);border-radius:8px">
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:8px">
            <strong style="font-family:var(--font-mono);font-size:var(--fs-2);line-height:var(--lh-2)">${r.ticker}</strong>
            <span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">${ago}</span>
          </div>
          <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);">${_escape(firstLine.slice(0, 140))}${firstLine.length > 140 ? '…' : ''}</div>
          <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:8px;color:var(--muted)">via ${r.provider}</div>
        </button>`;
    }).join('');
    box.querySelectorAll('[data-desk-ticker]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const t = btn.getAttribute('data-desk-ticker');
        const inp = root.querySelector('#desk-ticker'); if (inp) inp.value = t;
        const r = await window.api.aiGetDeskReport({ ticker: t });
        if (r?.ok) renderReport(root, r.report);
      });
    });
  }

  function bindEvents(root, region) {
    const runBtn = root.querySelector('#desk-run');
    const input  = root.querySelector('#desk-ticker');
    const status = root.querySelector('#desk-status');
    if (!runBtn || !input) return;

    async function run() {
      const ticker = (input.value || '').trim().toUpperCase();
      if (!ticker) { toast('Enter a ticker first.', 'error'); return; }
      runBtn.disabled = true;
      const origLabel = runBtn.textContent;
      runBtn.textContent = 'Building brief…';
      status.style.display = 'inline';
      status.textContent = 'Collecting market data…';
      try {
        const context = await buildContext(ticker, region);
        status.textContent = 'Running 5 specialists in parallel…';
        const r = await window.api.aiRunDesk({ ticker, context });
        if (!r?.ok) throw new Error(r?.error || 'AI call failed');
        status.textContent = '';
        status.style.display = 'none';
        renderReport(root, r);
        // Refresh recent-briefs strip
        const listR = await window.api.aiListDeskReports?.() ?? { reports: [] };
        renderHistory(root, listR.reports || []);
        const card = root.querySelector('#desk-history-card');
        if (card && (listR.reports || []).length) card.style.display = 'block';
      } catch (e) {
        status.style.color = 'var(--red-2)';
        status.textContent = 'Failed: ' + (e?.message || e);
        toast('Brief failed: ' + (e?.message || e), 'error');
      } finally {
        runBtn.disabled = false;
        runBtn.textContent = origLabel;
      }
    }

    runBtn.addEventListener('click', run);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  }

  /* -------- Context assembly (all local — no third-party server) -------- */
  async function buildContext(ticker, region) {
    const sym = region.currencySymbol || '$';
    const lines = [];

    // Quote + fundamentals
    try {
      const q = await window.api.quote([ticker]);
      const row = Array.isArray(q) ? q.find((x) => (x.symbol || '').toUpperCase() === ticker) : null;
      if (row) {
        lines.push(`Current price: ${sym}${_num(row.regularMarketPrice)} (day change ${_num(row.regularMarketChangePercent, 2)}%). 52-week range: ${sym}${_num(row.fiftyTwoWeekLow)} – ${sym}${_num(row.fiftyTwoWeekHigh)}. Volume: ${_bignum(row.regularMarketVolume)} (avg ${_bignum(row.averageDailyVolume3Month)}).`);
        if (Number.isFinite(row.marketCap)) lines.push(`Market cap: ${_bignum(row.marketCap)}. Currency: ${row.currency || sym}.`);
      }
    } catch {}

    // Deeper fundamentals via quoteSummary
    try {
      const mods = ['summaryDetail', 'defaultKeyStatistics', 'financialData', 'assetProfile', 'recommendationTrend', 'earnings'];
      const qs = await window.api.quoteSummary(ticker, mods);
      const sd = qs?.summaryDetail || {};
      const dks = qs?.defaultKeyStatistics || {};
      const fd = qs?.financialData || {};
      const ap = qs?.assetProfile || {};
      if (ap?.sector) lines.push(`Sector / industry: ${ap.sector} / ${ap.industry || '—'}. HQ: ${ap.country || '—'}. Employees: ${_bignum(ap.fullTimeEmployees)}.`);
      if (sd?.trailingPE?.raw || dks?.forwardPE?.raw) lines.push(`Valuation — P/E (TTM): ${_num(sd?.trailingPE?.raw)}, Forward P/E: ${_num(dks?.forwardPE?.raw)}, PEG: ${_num(dks?.pegRatio?.raw)}, P/S: ${_num(sd?.priceToSalesTrailing12Months?.raw)}, P/B: ${_num(dks?.priceToBook?.raw)}, EV/EBITDA: ${_num(dks?.enterpriseToEbitda?.raw)}.`);
      if (fd?.grossMargins?.raw != null) lines.push(`Profitability — Gross margin: ${_pct(fd?.grossMargins?.raw)}, Op margin: ${_pct(fd?.operatingMargins?.raw)}, ROE: ${_pct(fd?.returnOnEquity?.raw)}, ROA: ${_pct(fd?.returnOnAssets?.raw)}. Debt/Equity: ${_num(fd?.debtToEquity?.raw)}.`);
      if (fd?.revenueGrowth?.raw != null) lines.push(`Growth — Rev growth (yoy): ${_pct(fd?.revenueGrowth?.raw)}, Earnings growth: ${_pct(fd?.earningsGrowth?.raw)}. Total cash: ${_bignum(fd?.totalCash?.raw)}. Free cash flow: ${_bignum(fd?.freeCashflow?.raw)}.`);
      if (fd?.recommendationKey) lines.push(`Street rec: ${fd.recommendationKey} (mean rating ${_num(fd?.recommendationMean?.raw)}). Analyst target — mean ${sym}${_num(fd?.targetMeanPrice?.raw)}, high ${sym}${_num(fd?.targetHighPrice?.raw)}, low ${sym}${_num(fd?.targetLowPrice?.raw)}, count ${_num(fd?.numberOfAnalystOpinions?.raw, 0)}.`);
    } catch {}

    // Recent price action
    try {
      const hist = await window.api.historical(ticker, { range: '3mo', interval: '1d' });
      const rows = Array.isArray(hist) ? hist : (hist?.rows || []);
      if (rows && rows.length > 10) {
        const closes = rows.map((r) => Number(r.close)).filter(Number.isFinite);
        const first = closes[0]; const last = closes.at(-1);
        const chg = (last / first - 1) * 100;
        const highs = Math.max(...closes); const lows = Math.min(...closes);
        const sma20 = _mean(closes.slice(-20));
        const sma50 = _mean(closes.slice(-50));
        lines.push(`3-month price action: ${sym}${_num(first)} → ${sym}${_num(last)} (${chg.toFixed(1)}%). 3-mo high ${sym}${_num(highs)}, low ${sym}${_num(lows)}. 20-day MA ${sym}${_num(sma20)}, 50-day MA ${sym}${_num(sma50)}. Current price is ${last > sma50 ? 'above' : 'below'} the 50-day.`);
      }
    } catch {}

    // Recent news headlines (top 6)
    try {
      const news = await window.api.news(ticker, { count: 6 });
      const items = Array.isArray(news) ? news : (news?.items || []);
      if (items.length) {
        lines.push('Recent headlines:');
        items.slice(0, 6).forEach((n) => {
          const t = n.title || '';
          const src = n.publisher || n.source || '';
          const d = n.providerPublishTime ? new Date(n.providerPublishTime * 1000).toISOString().slice(0, 10) : (n.date || '');
          lines.push(`  - [${d}] "${t}" — ${src}`);
        });
      }
    } catch {}

    // Portfolio position (if any)
    try {
      const port = await window.UI.regionStoreGet('portfolio', []);
      const held = Array.isArray(port) ? port.find((h) => (h.ticker || '').toUpperCase() === ticker) : null;
      if (held) {
        const totalCost = (Array.isArray(port) ? port : []).reduce((s, h) => s + (Number(h.shares) || 0) * (Number(h.cost) || 0), 0);
        const thisCost = (Number(held.shares) || 0) * (Number(held.cost) || 0);
        const weight = totalCost > 0 ? (thisCost / totalCost) * 100 : 0;
        lines.push(`User holds this: ${held.shares} shares at avg cost ${sym}${Number(held.cost).toFixed(2)}. Approx portfolio weight: ${weight.toFixed(1)}%.`);
      } else {
        lines.push(`User does not currently hold ${ticker}.`);
      }
    } catch {}

    // Watchlist flag
    try {
      const wl = await window.UI.regionStoreGet('watchlist', []);
      if (Array.isArray(wl) && wl.some((w) => (w.ticker || w.symbol || '').toUpperCase() === ticker)) {
        lines.push(`${ticker} is on the user's watchlist.`);
      }
    } catch {}

    // Shadow-behavior tag if available
    try {
      if (window.ShadowAccount?.getTrades) {
        const trades = await window.ShadowAccount.getTrades(region.key);
        if (trades && trades.length > 5) {
          const r = window.ShadowAccount.computeReport(trades);
          const s = r.stats;
          lines.push(`User's trading tendencies (from ${trades.length} imported trades): win rate ${(s.winRate * 100).toFixed(0)}%, avg holds W/L ${s.avgHoldDaysWinners.toFixed(0)}d/${s.avgHoldDaysLosers.toFixed(0)}d, disposition ${s.dispositionEffect > 0.3 ? 'holds losers too long' : 'healthy'}, trades/month ${s.tradesPerMonth.toFixed(1)}.`);
        }
      }
    } catch {}

    return lines.join('\n');
  }

  /* -------- Rendering the finished report -------- */
  function renderReport(root, r) {
    const box = root.querySelector('#desk-output');
    if (!box) return;
    const generated = r.generatedAt ? new Date(r.generatedAt).toLocaleString() : '';
    const leadCards = Object.keys(LEAD_META).map((k) => {
      const meta = LEAD_META[k];
      const text = r.leads?.[k] || '';
      const verdict = _pickVerdict(text);
      return `
        <details class="card" style="margin-bottom:8px;padding:0;background:var(--glass-2);border:1px solid var(--border-soft);border-radius:8px">
          <summary style="cursor:pointer;padding:16px 16px;display:flex;justify-content:space-between;align-items:center;list-style:none">
            <span style="display:flex;align-items:center;gap:8px">
              <span style="font-size:var(--fs-3);line-height:var(--lh-3)">${meta.icon}</span>
              <strong style="color:${meta.color}">${meta.label}</strong>
            </span>
            <span style="display:flex;gap:8px;align-items:center">
              ${verdict ? `<span class="pill" style="background:${_verdictColor(verdict)};color:#fff;font-size:var(--fs-1);line-height:var(--lh-1)">${verdict}</span>` : ''}
              <span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">expand ▾</span>
            </span>
          </summary>
          <div style="padding:0 16px 16px 16px;color:var(--text-2);font-size:var(--fs-2);line-height:var(--lh-2);white-space:pre-wrap">${_escape(text)}</div>
        </details>`;
    }).join('');

    box.innerHTML = `
      <section class="card" style="margin-bottom:16px;border-left:3px solid var(--accent);background:linear-gradient(180deg, rgba(0,208,156,.04), transparent)">
        <div class="section-head">
          <div>
            <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);color:var(--accent);margin-bottom:4px">CMIO brief — ${r.ticker}</div>
            <h2 style="margin:0">Client action plan</h2>
            <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:4px">Generated ${generated} · via ${r.provider} · 7 AI calls (5 analysts + validator + CMIO)</div>
          </div>
          <button class="btn ghost" id="desk-rerun">Re-run</button>
        </div>
        <div style="color:var(--text);font-size:var(--fs-2);line-height:var(--lh-2);white-space:pre-wrap;margin-top:16px">${_mdish(r.brief || '')}</div>
      </section>

      <section class="card" style="margin-bottom:16px;border-left:3px solid var(--amber);background:rgba(255,181,71,.03)">
        <h3 style="margin:0 0 8px 0;font-size:var(--fs-2);line-height:var(--lh-2)">📝 Desk editor's critique</h3>
        <div style="color:var(--text-2);font-size:var(--fs-2);line-height:var(--lh-2);white-space:pre-wrap">${_escape(r.validator || '')}</div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head"><div><h2>Analyst reports</h2><div class="sub">Each specialist ran independently. Click to open.</div></div></div>
        ${leadCards}
      </section>
    `;

    root.querySelector('#desk-rerun')?.addEventListener('click', () => {
      root.querySelector('#desk-run')?.click();
    });
  }

  /* -------- Small helpers -------- */
  function _num(v, dp = 2) {
    const n = Number(v?.raw ?? v);
    return Number.isFinite(n) ? n.toFixed(dp) : '—';
  }
  function _pct(v) {
    const n = Number(v?.raw ?? v);
    return Number.isFinite(n) ? (n * 100).toFixed(1) + '%' : '—';
  }
  function _bignum(v) {
    const n = Number(v?.raw ?? v);
    if (!Number.isFinite(n)) return '—';
    if (Math.abs(n) >= 1e12) return (n / 1e12).toFixed(2) + 'T';
    if (Math.abs(n) >= 1e9)  return (n / 1e9).toFixed(2)  + 'B';
    if (Math.abs(n) >= 1e6)  return (n / 1e6).toFixed(2)  + 'M';
    if (Math.abs(n) >= 1e3)  return (n / 1e3).toFixed(1)  + 'K';
    return n.toFixed(0);
  }
  function _mean(a) {
    if (!a || !a.length) return 0;
    return a.reduce((s, x) => s + x, 0) / a.length;
  }
  function _escape(s) {
    return String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }
  function _mdish(s) {
    // Very light markdown — ## headings + bullets
    return _escape(s)
      .replace(/^##\s+(.+)$/gm, '<h3 style="margin:16px 0 8px 0;font-size:var(--fs-2);line-height:var(--lh-2);color:var(--accent)">$1</h3>')
      .replace(/^\s*[-•]\s+(.+)$/gm, '<div style="padding-left:16px;position:relative;margin:4px 0"><span style="position:absolute;left:2px;color:var(--accent)">•</span>$1</div>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  }
  function _pickVerdict(text) {
    const m = String(text || '').match(/VERDICT[:\s]+(Bull|Neutral|Bear)/i);
    return m ? m[1] : '';
  }
  function _verdictColor(v) {
    const s = v.toLowerCase();
    return s === 'bull' ? 'var(--green-2, #00d09c)' : s === 'bear' ? 'var(--red-2, #ef5b6b)' : 'var(--muted, #8a97ac)';
  }
  function _timeAgo(ms) {
    const s = Math.round((Date.now() - Number(ms || 0)) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  }

  window.VIEWS.desk = render;
})();
