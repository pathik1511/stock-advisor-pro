/**
 * Screener view — fundamental filtering over the curated universe.
 * Pulls quoteSummary for each ticker and applies user filters.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  // Persist filter state across view switches
  let lastData = null;

  async function render(root) {
    root.innerHTML = `
      <section class="card" style="margin-bottom:16px">
        <h2>Filters</h2>
        <div class="form-row">
          <div>
            <label>Min market cap (USD)</label>
            <select id="f-mcap">
              <option value="0">Any</option>
              <option value="2e9">$2B (Mid+)</option>
              <option value="10e9" selected>$10B (Large)</option>
              <option value="100e9">$100B (Mega)</option>
              <option value="500e9">$500B</option>
            </select>
          </div>
          <div><label>Max P/E</label><input id="f-pe-max" type="number" placeholder="e.g. 40"/></div>
          <div><label>Min P/E</label><input id="f-pe-min" type="number" placeholder="e.g. 5"/></div>
          <div><label>Min ROE (%)</label><input id="f-roe" type="number" placeholder="e.g. 15"/></div>
          <div><label>Max Debt/Equity</label><input id="f-de" type="number" placeholder="e.g. 2.0" step="0.1"/></div>
          <div><label>Min dividend yield (%)</label><input id="f-div" type="number" placeholder="e.g. 2.0" step="0.1"/></div>
          <div><label>Sector</label>
            <select id="f-sector">
              <option value="">Any</option>
              <option>Technology</option>
              <option>Healthcare</option>
              <option>Financials</option>
              <option>Consumer Staples</option>
              <option>Consumer Discretionary</option>
              <option>Communication Services</option>
              <option>Energy</option>
              <option>Industrials</option>
            </select>
          </div>
          <div>
            <label>Universe</label>
            <select id="f-universe">
              <option value="all" selected>Everything</option>
              <option value="large">Large companies ($10B+)</option>
              <option value="growth">Growing 10%+ a year</option>
            </select>
          </div>
        </div>
        <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
          <button class="btn" id="f-run">Load &amp; screen</button>
          <button class="btn secondary" id="f-reset">Reset filters</button>
          <button class="btn ghost" id="f-csv">Export CSV</button>
        </div>
      </section>

      <section class="card">
        <div class="section-head">
          <div><h2 id="f-count">Results</h2><div class="sub">Click a row to open full technicals for that ticker.</div></div>
        </div>
        <div id="f-results"><div class="empty">Click <strong>Load &amp; screen</strong> to pull live fundamentals.</div></div>
      </section>
    `;

    document.getElementById('f-run').addEventListener('click', runScreener);
    document.getElementById('f-reset').addEventListener('click', () => {
      ['f-pe-max','f-pe-min','f-roe','f-de','f-div'].forEach(id => document.getElementById(id).value = '');
      document.getElementById('f-sector').value = '';
      document.getElementById('f-mcap').value = '10e9';
      document.getElementById('f-universe').value = 'all';
      if (lastData) applyFilters();
    });
    document.getElementById('f-csv').addEventListener('click', exportCSV);

    ['f-mcap','f-pe-max','f-pe-min','f-roe','f-de','f-div','f-sector','f-universe'].forEach(id => {
      document.getElementById(id).addEventListener('input', () => { if (lastData) applyFilters(); });
      document.getElementById(id).addEventListener('change', () => { if (lastData) applyFilters(); });
    });

    if (lastData) applyFilters();
  }

  async function runScreener() {
    const root = document.getElementById('f-results');
    const region = window.UI?.getRegion?.() || { key: 'US', label: 'US', screenerArgs: { region: 'us' } };

    // Pull a region-specific universe live from Yahoo's screener (NSE+BSE for
    // India, NYSE/NASDAQ/etc. for US). Fallback to the curated US list if the
    // screener call fails (offline / API hiccup).
    root.innerHTML = window.UI?.skeleton
      ? window.UI.skeleton('rows', { count: 10, height: 56 })
      : `<div class="loading"><span class="spinner"></span> Loading ${region.label} stocks…</div>`;

    let pool;
    try {
      const screened = await window.api.screener({
        size: 80,
        sortField: 'intradaymarketcap',
        sortType: 'desc',
        ...region.screenerArgs,
      });
      if (Array.isArray(screened) && screened.length) {
        pool = screened.map(q => ({
          s: q.symbol,
          n: q.shortName || q.longName || q.symbol,
          sector: q.sector || null,
        }));
      }
    } catch (e) {
      console.warn('[screener] live universe fetch failed:', e?.message || e);
    }
    if (!pool || !pool.length) {
      // Fallback: in US fall back to curated UNIVERSE; in India use a small
      // hand-picked list so the view still shows something useful.
      if (region.key === 'IN') {
        pool = (region.sampleTickers || []).map(s => ({ s, n: s.replace(/\.NS$|\.BO$/, ''), sector: null }));
      } else {
        pool = UNIVERSE.slice();
      }
    }
    root.innerHTML = `<div class="loading"><span class="spinner"></span> Pulling fundamentals for ${pool.length} ${region.label} tickers…</div>`;
    const rows = [];
    const batchSize = 6;
    for (let i = 0; i < pool.length; i += batchSize) {
      const batch = pool.slice(i, i + batchSize);
      const results = await Promise.all(batch.map(async (u) => {
        try {
          const qs = await window.dataLayer.getQuoteSummary(u.s);
          const price = qs?.price || {};
          const sd = qs?.summaryDetail || {};
          const ks = qs?.defaultKeyStatistics || {};
          const fd = qs?.financialData || {};
          const ap = qs?.assetProfile || qs?.summaryProfile || {};
          const val = (v) => { const n = Number(v?.raw ?? v ?? NaN); return Number.isFinite(n) ? n : null; };
          const pctOf = (v) => (val(v) == null ? null : val(v) * 100);
          const last = val(price.regularMarketPrice), prev = val(price.regularMarketPreviousClose);
          return {
            symbol: u.s,
            name: price.longName || price.shortName || u.n,
            sector: ap.sector || u.sector || '—',
            industry: ap.industry || '—',
            price: last,
            // This endpoint gives the change as a fraction, not a percent
            change: last && prev ? (last / prev - 1) * 100 : pctOf(price.regularMarketChangePercent),
            mcap: val(price.marketCap),
            pe: val(sd.trailingPE),
            peFwd: val(sd.forwardPE),
            pb: val(ks.priceToBook),
            roe: pctOf(fd.returnOnEquity),
            // Yahoo reports 80 for a ratio of 0.80
            de: val(fd.debtToEquity) == null ? null : val(fd.debtToEquity) / 100,
            divYield: pctOf(sd.dividendYield),
            epsGrowth: pctOf(fd.earningsGrowth),
            revGrowth: pctOf(fd.revenueGrowth),
            profitMargin: pctOf(fd.profitMargins),
          };
        } catch (e) {
          return { symbol: u.s, name: u.n, sector: u.sector, error: true };
        }
      }));
      rows.push(...results);
    }
    lastData = rows.filter(r => !r.error);
    applyFilters();
  }

  // Yahoo's sector names → the ones in our dropdown
  const YAHOO_SECTOR = {
    'Financial Services': 'Financials', 'Consumer Defensive': 'Consumer Staples', 'Consumer Cyclical': 'Consumer Discretionary',
  };

  function applyFilters() {
    const mcap = parseFloat(document.getElementById('f-mcap').value) || 0;
    const peMax = parseFloat(document.getElementById('f-pe-max').value);
    const peMin = parseFloat(document.getElementById('f-pe-min').value);
    const roe = parseFloat(document.getElementById('f-roe').value);
    const de = parseFloat(document.getElementById('f-de').value);
    const div = parseFloat(document.getElementById('f-div').value);
    const sector = document.getElementById('f-sector').value;
    const universe = document.getElementById('f-universe').value;

    const filtered = lastData.filter(r => {
      if (mcap && !(r.mcap >= mcap)) return false;
      if (isFinite(peMax) && !(r.pe && r.pe <= peMax)) return false;
      if (isFinite(peMin) && !(r.pe && r.pe >= peMin)) return false;
      if (isFinite(roe) && !(r.roe && r.roe >= roe)) return false;
      if (isFinite(de) && !(r.de != null && r.de <= de)) return false;
      if (isFinite(div) && !(r.divYield && r.divYield >= div)) return false;
      if (sector && (YAHOO_SECTOR[r.sector] || r.sector) !== sector) return false;
      if (universe === 'large' && !(r.mcap >= 10e9)) return false;
      if (universe === 'growth' && !(r.revGrowth >= 10)) return false;
      return true;
    });

    renderTable(filtered);
  }

  let sortKey = 'mcap', sortDir = -1;
  function renderTable(rows) {
    document.getElementById('f-count').textContent = `Results (${rows.length})`;
    const root = document.getElementById('f-results');
    if (rows.length === 0) { root.innerHTML = '<div class="empty">No stocks match the current filters.</div>'; return; }

    const cols = [
      { k: 'symbol',   l: 'Ticker' },
      { k: 'sector',   l: 'Sector' },
      { k: 'price',    l: 'Price',   fmt: v => fmt.usd(v, 2) },
      { k: 'change',   l: 'Chg %',   fmt: v => `<span class="${v>=0?'pos':'neg'}">${fmt.change(v)}</span>` },
      { k: 'mcap',     l: 'Mkt Cap', fmt: v => fmt.mcap(v) },
      { k: 'pe',       l: 'P/E',     fmt: v => fmt.num(v, 1) },
      { k: 'peFwd',    l: 'Fwd P/E', fmt: v => fmt.num(v, 1) },
      { k: 'pb',       l: 'P/B',     fmt: v => fmt.num(v, 1) },
      { k: 'roe',      l: 'ROE %',   fmt: v => fmt.num(v, 1) },
      { k: 'de',       l: 'D/E',     fmt: v => fmt.num(v, 2) },
      { k: 'divYield', l: 'Div Y %', fmt: v => fmt.num(v, 2) },
      { k: 'revGrowth',l: 'Rev Gr%', fmt: v => fmt.num(v, 1) },
      { k: 'profitMargin', l: 'Mgn %', fmt: v => fmt.num(v, 1) },
    ];
    const sorted = rows.slice().sort((a, b) => {
      const av = a[sortKey], bv = b[sortKey];
      if (av == null) return 1; if (bv == null) return -1;
      if (typeof av === 'string') return sortDir * av.localeCompare(bv);
      return sortDir * (av - bv);
    });

    root.innerHTML = `
      <div class="trend-bar"><span class="sub">Trend</span><div data-trend-slot></div></div>
      <div style="overflow-x:auto">
        <table id="f-table">
          <thead>
            <tr>
              ${cols.map(c => `<th class="sortable" data-key="${c.k}">${c.l}${sortKey===c.k ? (sortDir===-1?' ▼':' ▲') : ''}</th>`).join('')}
              <th class="sparkline-cell" data-trend-head>1M trend</th>
            </tr>
          </thead>
          <tbody>
            ${sorted.map(r => {
              const logo = window.UI ? window.UI.tickerLogo(r.symbol, 28) : '';
              return `
              <tr data-symbol="${r.symbol}">
                <td class="cell-ticker with-logo">${logo}<span class="tl-text"><strong>${r.symbol}</strong><small>${r.name || ''}</small></span></td>
                <td>${r.sector || '—'}</td>
                ${cols.slice(2).map(c => `<td>${r[c.k] != null ? c.fmt(r[c.k]) : '—'}</td>`).join('')}
                <td class="sparkline-cell" data-sspark="${r.symbol}"><span class="skeleton" style="width:80px;height:24px"></span></td>
              </tr>
            `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;

    // Capped to the first 50 rows to avoid hammering Yahoo
    window.Timeframe.trend({
      id: 'screen-trend', attr: 'data-sspark', tickers: sorted.slice(0, 50).map((r) => r.symbol), cells: root,
      slot: root.querySelector('[data-trend-slot]'), header: root.querySelector('[data-trend-head]'),
    });

    root.querySelectorAll('th.sortable').forEach(th => {
      th.addEventListener('click', () => {
        const k = th.dataset.key;
        if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = -1; }
        renderTable(rows);
      });
    });
    root.querySelectorAll('tbody tr').forEach(tr => {
      tr.addEventListener('click', () => window.openTicker(tr.dataset.symbol));
    });
  }

  function exportCSV() {
    if (!lastData || !lastData.length) { toast('No data to export — run screener first', 'error'); return; }
    const headers = ['symbol','name','sector','industry','price','change','mcap','pe','peFwd','pb','roe','de','divYield','revGrowth','profitMargin'];
    const rows = lastData.map(r => headers.map(h => {
      const v = r[h];
      if (v == null) return '';
      const s = String(v).replace(/"/g, '""');
      return /[",\n]/.test(s) ? `"${s}"` : s;
    }).join(','));
    const csv = headers.join(',') + '\n' + rows.join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = reader.result.split(',')[1];
      const r = await window.api.saveFile({
        defaultName: `screener-export-${new Date().toISOString().slice(0,10)}.csv`,
        filters: [{ name: 'CSV', extensions: ['csv'] }],
        data: b64, encoding: 'base64',
      });
      if (r.ok) toast('CSV saved: ' + r.path, 'success');
    };
    reader.readAsDataURL(blob);
  }

  window.VIEWS.screener = render;
})();
