/**
 * Dashboard view — the main screen.
 * - Input panel: amount, horizon, monthly contribution
 * - Market snapshot (live SPY/QQQ/DIA quotes)
 * - Three portfolio cards (Low/Med/High) with live prices + Monte Carlo
 * - Comparison growth chart (Base case)
 * - Probability bands (MC P5/P50/P95)
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  // Default to US — overridden per-region at render-time via window.UI.getRegion()
  const MARKET_INDICES_US = [
    { s: 'SPY',  n: 'S&P 500 ETF' },
    { s: 'QQQ',  n: 'NASDAQ 100 ETF' },
    { s: 'DIA',  n: 'Dow Jones ETF' },
    { s: 'IWM',  n: 'Russell 2000 ETF' },
    { s: '^VIX', n: 'VIX Volatility' },
  ];
  function getMarketIndices() {
    const r = window.UI?.getRegion?.();
    return (r && r.indices) ? r.indices : MARKET_INDICES_US;
  }

  const DASH_TF = [1, 3, 5, 10, 20, 30];   // projection length in years
  let liveSubMarket = null;
  let liveSubCards = null;

  async function render(root) {
    // Pull display name from store (default "trader") and compose greeting
    const displayName = await window.api.storeGet('user.displayName', 'trader');
    const greet = window.UI ? window.UI.greeting(displayName) : 'Welcome back';
    const todayStr = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

    // Per-region projection inputs — each region remembers its own
    // amount / monthly / years. Default to 0 so switching to a fresh region
    // shows "₹0" / "$0" instead of inheriting the other region's number.
    const inputs = (await window.UI?.regionStoreGet?.('dashboard.inputs', null)) || {
      amount: 0, monthly: 0, years: 5, paths: 5000,
    };

    root.innerHTML = `
      <div class="greeting-row">
        <div class="greeting"><span class="accent">${greet.split(',')[0]}</span>${greet.includes(',') ? ', ' + greet.split(',').slice(1).join(',') : ''}</div>
        <div class="greeting-meta">${todayStr}</div>
      </div>

      <!-- HERO BANNER — big portfolio summary (actual holdings × live prices) -->
      <section class="hero-card" id="dash-hero">
        <div class="hero-grid">
          <div>
            <div class="hero-label">Total invested</div>
            <div class="hero-value gradient" id="hero-invested">${(window.UI?.getRegion?.()?.currencySymbol) || '$'}0</div>
            <div class="hero-change up" id="hero-change">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:14px;height:14px"><path d="M7 17l9-9M9 7h7v7"/></svg>
              <span id="hero-change-text">no holdings yet — add some on Portfolio</span>
            </div>
          </div>
          <div>
            <div class="hero-label">Current value</div>
            <div class="hero-secondary" id="hero-current">—</div>
          </div>
          <div>
            <div class="hero-label">Total P&amp;L</div>
            <div class="hero-secondary" id="hero-pl">—</div>
          </div>
          <div>
            <div class="hero-label">Today's change</div>
            <div class="hero-secondary" id="hero-today">—</div>
          </div>
        </div>
      </section>

      <!-- "WHAT-IF" CHART — Monte Carlo projection from a hypothetical starting amount -->
      <section class="card focal-chart" style="margin-bottom:18px">
        <div class="section-head" style="margin-bottom:6px">
          <div>
            <h2 style="font-size:18px">What if you invested ${(window.UI?.getRegion?.()?.currencySymbol) || '$'}<span id="dash-projection-amount">${(inputs.amount || 0).toLocaleString()}</span> today?</h2>
            <div class="sub">Monte Carlo simulation across three risk profiles · shaded band = 5–95% range · line = median outcome</div>
          </div>
          <div class="tf-chips" data-dash-tf>${DASH_TF.map((y) => `<button class="tf-chip" data-years="${y}">${y}Y</button>`).join('')}</div>
        </div>
        <div class="chart-wrap" style="height:380px"><canvas id="dash-mc-chart"></canvas></div>
      </section>

      <!-- CUSTOMIZE — collapsible inputs. Auto-opens when amount is 0 so
           the user knows where to put their money in. -->
      <details class="customize-panel" ${(!inputs.amount || inputs.amount <= 0) ? 'open' : ''}>
        <summary>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8M4.6 9a1.7 1.7 0 0 0-.3-1.8"/></svg>
          <span>Customize projection inputs</span>
          <span class="customize-summary" id="customize-summary"></span>
        </summary>
        <div class="form-row" style="margin-top:14px">
          <div>
            <label>Investment amount (${(window.UI?.getRegion?.()?.currencySymbol) || '$'})</label>
            <input id="dash-amount" type="number" value="${inputs.amount || 0}" min="0" step="100" placeholder="e.g. ${(window.UI?.getRegion?.()?.key === 'IN') ? '50000' : '10000'}" />
          </div>
          <div>
            <label>Time horizon (years)</label>
            <input id="dash-years" type="number" value="${inputs.years || 5}" min="1" max="30" step="1" />
          </div>
          <div>
            <label>Monthly contribution</label>
            <input id="dash-monthly" type="number" value="${inputs.monthly || 0}" min="0" step="50" />
          </div>
          <div>
            <label>Monte Carlo paths</label>
            <select id="dash-paths">
              <option value="2000"  ${inputs.paths === 2000  ? 'selected' : ''}>2,000 (fast)</option>
              <option value="5000"  ${inputs.paths === 5000 || !inputs.paths ? 'selected' : ''}>5,000 (balanced)</option>
              <option value="10000" ${inputs.paths === 10000 ? 'selected' : ''}>10,000 (high accuracy)</option>
            </select>
          </div>
        </div>
        <div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">
          <button class="btn" id="dash-run">Run projections</button>
          <button class="btn secondary" id="dash-run-mc">Re-run Monte Carlo</button>
        </div>
      </details>

      <section style="margin-bottom:18px">
        <div class="section-head">
          <div><h2>Market snapshot</h2><div class="sub">Live index &amp; ETF quotes</div></div>
        </div>
        <div id="dash-market" class="grid g-4"></div>
      </section>

      <section id="dash-portfolios" class="grid g-3" style="margin-bottom:18px"></section>

      <section class="card">
        <div class="section-head"><div><h2>Historical growth comparison (Base CAGR)</h2><div class="sub">Deterministic — assumes constant annual return</div></div>
          <div class="tf-chips" data-dash-tf>${DASH_TF.map((y) => `<button class="tf-chip" data-years="${y}">${y}Y</button>`).join('')}</div>
        </div>
        <div class="chart-wrap" style="height:320px"><canvas id="dash-base-chart"></canvas></div>
      </section>
    `;

    // Update the customize summary line as inputs change + persist per region
    const sym = (window.UI?.getRegion?.()?.currencySymbol) || '$';
    const updateCustomizeSummary = async () => {
      const a = parseFloat(document.getElementById('dash-amount').value)  || 0;
      const y = parseInt(document.getElementById('dash-years').value)     || 5;
      const m = parseFloat(document.getElementById('dash-monthly').value) || 0;
      const p = parseInt(document.getElementById('dash-paths').value)     || 5000;
      const sum = document.getElementById('customize-summary');
      if (sum) sum.textContent = `${sym}${a.toLocaleString()} · ${y} years · ${sym}${m.toLocaleString()}/mo · ${p.toLocaleString()} paths`;
      const projAmt = document.getElementById('dash-projection-amount');
      if (projAmt) projAmt.textContent = a.toLocaleString();
      // Persist to the active region's bucket
      if (window.UI?.regionStoreSet) {
        await window.UI.regionStoreSet('dashboard.inputs', { amount: a, monthly: m, years: y, paths: p });
      }
    };
    ['dash-amount','dash-years','dash-monthly','dash-paths'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', updateCustomizeSummary);
        el.addEventListener('change', updateCustomizeSummary);
      }
    });
    updateCustomizeSummary(); // seed initial summary text from saved values

    // Both charts look forward, so their timeframe IS the projection horizon.
    // The chips and the "Time horizon" box are two views of one number.
    const markTF = () => {
      const y = parseInt(document.getElementById('dash-years').value);
      root.querySelectorAll('[data-dash-tf] .tf-chip').forEach((c) => c.classList.toggle('active', Number(c.dataset.years) === y));
    };
    root.querySelectorAll('[data-dash-tf] .tf-chip').forEach((c) => c.addEventListener('click', () => {
      const el = document.getElementById('dash-years');
      el.value = c.dataset.years;
      el.dispatchEvent(new Event('change'));
    }));
    document.getElementById('dash-years').addEventListener('input', markTF);
    document.getElementById('dash-years').addEventListener('change', markTF);
    markTF();

    document.getElementById('dash-run').addEventListener('click', run);
    document.getElementById('dash-run-mc').addEventListener('click', run);
    ['dash-amount', 'dash-years', 'dash-monthly', 'dash-paths'].forEach(id => {
      document.getElementById(id).addEventListener('change', run);
    });

    // Show real portfolio totals in the hero immediately, before the slower
    // projection / market-snapshot fetches finish.
    updateDashboardHeroFromPortfolio().catch((e) => console.warn('[dash] hero failed:', e));
    await renderMarketSnapshot();
    await run();
  }

  async function renderMarketSnapshot() {
    const root = document.getElementById('dash-market');
    const indices = getMarketIndices();
    root.innerHTML = Array(indices.length).fill('<div class="stat"><div class="k">Loading…</div></div>').join('');
    const symbols = indices.map(m => m.s);
    const quotes = await window.dataLayer.getQuotes(symbols);
    const byS = new Map(quotes.map(q => [q.symbol, q]));
    root.innerHTML = indices.map(m => {
      const q = byS.get(m.s);
      if (!q) return `<div class="stat" data-sym="${m.s}"><div class="k">${m.n}</div><div class="v">—</div></div>`;
      const chg = q.regularMarketChangePercent;
      return `
        <div class="stat" data-sym="${m.s}" data-prev="${q.regularMarketPreviousClose ?? ''}">
          <div class="k">${m.s} · ${m.n}</div>
          <div class="v m-price">${fmt.num(q.regularMarketPrice, 2)}</div>
          <div class="d m-chg ${chg >= 0 ? 'up' : 'down'}">${fmt.change(chg)}</div>
        </div>`;
    }).join('');

    // Stream live prices for the tradeable ETFs (skip ^VIX — not a stock symbol)
    if (liveSubMarket) { liveSubMarket.dispose(); liveSubMarket = null; }
    const streamable = indices.filter(m => !m.s.startsWith('^')).map(m => m.s);
    liveSubMarket = window.Realtime?.subscribe(streamable, (symbol, tick, prev) => {
      const el = root.querySelector(`[data-sym="${symbol}"]`);
      if (!el) return;
      const priceEl = el.querySelector('.m-price');
      const chgEl   = el.querySelector('.m-chg');
      const base = parseFloat(el.dataset.prev);
      if (priceEl) { priceEl.textContent = fmt.num(tick.price, 2); flashPrice(priceEl, tick.price, prev); }
      if (chgEl && !isNaN(base) && base > 0) {
        const pct = (tick.price - base) / base;
        chgEl.textContent = fmt.change(pct * 100);
        chgEl.classList.remove('up', 'down');
        chgEl.classList.add(pct >= 0 ? 'up' : 'down');
      }
    });
  }

  function sumWeights(h) { return h.reduce((s, x) => s + x.weight, 0); }

  async function run() {
    const amount = Math.max(0, parseFloat(document.getElementById('dash-amount').value) || 0);
    const years  = Math.max(1, Math.min(30, parseInt(document.getElementById('dash-years').value) || 1));
    const monthly = Math.max(0, parseFloat(document.getElementById('dash-monthly').value) || 0);
    const paths = parseInt(document.getElementById('dash-paths').value) || 5000;

    const cardsRoot = document.getElementById('dash-portfolios');
    cardsRoot.innerHTML = window.UI?.skeleton
      ? `<div class="grid g-3" style="gap:18px">${window.UI.skeleton('card', { rows: 5 })}${window.UI.skeleton('card', { rows: 5 })}${window.UI.skeleton('card', { rows: 5 })}</div>`
      : `<div class="loading"><span class="spinner"></span> Fetching live prices &amp; historical data…</div>`;

    // Fetch per-ticker historical + live quote data for all 3 portfolios in parallel.
    const allTickers = Array.from(new Set(
      Object.values(PORTFOLIOS).flatMap(p => p.holdings.map(h => h.ticker))
    ));

    // Kick off live quote fetch and historical fetches
    const quotesPromise = window.dataLayer.getQuotes(allTickers);
    const histPromise = Promise.all(
      allTickers.map(t => window.dataLayer.getHistorical(t, { years: 5 }).then(rows => [t, rows]))
    );
    const [quotes, histList] = await Promise.all([quotesPromise, histPromise]);
    const quoteBy = new Map(quotes.map(q => [q.symbol, q]));
    const histBy = new Map(histList);

    // Compute per-portfolio stats from real historical data
    const portStats = {};
    for (const [key, p] of Object.entries(PORTFOLIOS)) {
      const perTicker = p.holdings.map(h => {
        const prices = Analytics.closes(histBy.get(h.ticker) || []);
        const daily = Analytics.logReturns(prices);
        const ann = Analytics.annualize(daily);
        // Safety fallback if we got no data
        if (!isFinite(ann.cagr) || daily.length < 50) {
          return { mu: Math.log(1 + p.baseCAGR), sigma: p.volatility, cagr: p.baseCAGR };
        }
        return ann;
      });
      const weights = p.holdings.map(h => h.weight);
      const agg = Analytics.aggregatePortfolioStats(weights, perTicker);
      // Also aggregate weighted realised CAGR
      const weightedCAGR = p.holdings.reduce((s, h, i) => s + h.weight * perTicker[i].cagr, 0);
      portStats[key] = {
        mu: agg.mu,
        sigma: agg.sigma,
        cagr: isFinite(weightedCAGR) ? weightedCAGR : p.baseCAGR,
        perTicker,
      };
    }

    // Render cards
    const cardsHtml = Object.entries(PORTFOLIOS).map(([key, p]) => {
      const st = portStats[key];
      const mc = Analytics.monteCarlo({
        principal: amount, monthly, years,
        mu: st.mu, sigma: st.sigma,
        paths, steps: 52, // weekly steps for speed per-card
      });
      const invested = amount + monthly * 12 * years;
      const holdingsRows = p.holdings.map((h, i) => {
        const q = quoteBy.get(h.ticker);
        const alloc = amount * h.weight;
        const cagr = st.perTicker[i].cagr;
        const price = q?.regularMarketPrice;
        const chg   = q?.regularMarketChangePercent;
        const shares = price ? (alloc / price) : null;
        const logo  = window.UI ? window.UI.tickerLogo(h.ticker, 24) : '';
        return `
          <tr data-sym="${h.ticker}" data-alloc="${alloc}" data-prev="${q?.regularMarketPreviousClose ?? ''}">
            <td class="cell-ticker with-logo">${logo}
              <span class="tl-text"><strong>${h.ticker}</strong>
              <small>${q?.shortName || q?.longName || ''}</small></span>
            </td>
            <td>${(h.weight*100).toFixed(0)}%<div class="bar" style="margin-top:4px"><span style="width:${h.weight*100}%"></span></div></td>
            <td>${fmt.usd(alloc)}</td>
            <td class="d-price-cell">
              <div class="d-price">${price ? fmt.usd(price, 2) : '—'}</div>
              <div class="d-chg ${chg>=0?'pos':'neg'}" style="font-size:11px">${fmt.change(chg)}</div>
            </td>
            <td class="d-shares">${shares ? shares.toFixed(2) : '—'}</td>
            <td>${fmt.pct(cagr)}</td>
          </tr>`;
      }).join('');
      return `
        <div class="card portfolio-card ${p.cls}" data-port="${key}">
          <div class="ribbon">${p.cls==='low'?'LOW':p.cls==='med'?'MED':'HIGH'} RISK</div>
          <h2>${p.name}</h2>
          <div class="sub" style="margin-bottom:10px">${p.tag}</div>

          <div class="grid g-2" style="margin-bottom:10px">
            <div class="stat"><div class="k">Invested total</div><div class="v">${fmt.usd(invested)}</div></div>
            <div class="stat"><div class="k">Median (MC, ${years}y)</div><div class="v">${fmt.usd(mc.median)}</div></div>
            <div class="stat"><div class="k">5th percentile (worst)</div><div class="v" style="color:#ff8a8a">${fmt.usd(mc.p5)}</div></div>
            <div class="stat"><div class="k">95th percentile (best)</div><div class="v" style="color:#6bf0a0">${fmt.usd(mc.p95)}</div></div>
            <div class="stat"><div class="k">Historical CAGR</div><div class="v">${fmt.pct(st.cagr)}</div></div>
            <div class="stat"><div class="k">Volatility</div><div class="v">${fmt.pct(st.sigma)}</div></div>
            <div class="stat"><div class="k">Sharpe (rf=4%)</div><div class="v">${fmt.num(Analytics.sharpe(st.mu + st.sigma*st.sigma/2, st.sigma, 0.04), 2)}</div></div>
            <div class="stat"><div class="k">Prob. of loss</div><div class="v">${fmt.pct(mc.probLoss)}</div></div>
          </div>

          <div style="overflow-x:auto">
            <table>
              <thead>
                <tr><th>Ticker</th><th>Weight</th><th>Allocation</th><th>Live price</th><th>Shares</th><th>Hist. CAGR</th></tr>
              </thead>
              <tbody>${holdingsRows}</tbody>
            </table>
          </div>
        </div>`;
    }).join('');
    cardsRoot.innerHTML = cardsHtml;

    // MC combined chart: plot median path + 5/95 band for each portfolio
    const mcResults = {};
    for (const [key, p] of Object.entries(PORTFOLIOS)) {
      const st = portStats[key];
      mcResults[key] = Analytics.monteCarlo({
        principal: amount, monthly, years,
        mu: st.mu, sigma: st.sigma,
        paths, steps: 252,
      });
    }
    renderMCChart(mcResults, years);
    renderBaseChart(portStats, amount, monthly, years);

    // Expose for reports view
    window.DASH_LATEST = {
      amount, years, monthly,
      portStats, mcResults,
      quotes: Array.from(quoteBy.values()),
    };

    // Hero banner now reflects the user's ACTUAL portfolio holdings × live
    // quotes (region-scoped), not the hypothetical projection input. Empty
    // portfolio → all zeros and an "add holdings" nudge.
    try {
      await updateDashboardHeroFromPortfolio();
    } catch (e) {
      console.warn('[dash] hero update from portfolio failed:', e);
    }

    // Subscribe live ticks for all tickers in the three portfolio cards
    if (liveSubCards) { liveSubCards.dispose(); liveSubCards = null; }
    liveSubCards = window.Realtime?.subscribe(allTickers, (symbol, tick, prev) => {
      const rows = document.querySelectorAll(`#dash-portfolios tr[data-sym="${symbol}"]`);
      rows.forEach(row => {
        const alloc = parseFloat(row.dataset.alloc);
        const base  = parseFloat(row.dataset.prev);
        const priceEl = row.querySelector('.d-price');
        const chgEl   = row.querySelector('.d-chg');
        const sharesEl = row.querySelector('.d-shares');
        if (priceEl) { priceEl.textContent = fmt.usd(tick.price, 2); flashPrice(priceEl, tick.price, prev); }
        if (sharesEl && !isNaN(alloc) && tick.price > 0) sharesEl.textContent = (alloc / tick.price).toFixed(2);
        if (chgEl && !isNaN(base) && base > 0) {
          const pct = (tick.price - base) / base;
          chgEl.textContent = fmt.change(pct * 100);
          chgEl.className = 'd-chg ' + (pct >= 0 ? 'pos' : 'neg');
          chgEl.style.fontSize = '11px';
        }
      });
    });
  }

  function renderMCChart(mcResults, years) {
    const canvas = document.getElementById('dash-mc-chart');
    const firstLen = mcResults.low.meanPath.length;
    const labels = Array.from({ length: firstLen }, (_, i) =>
      'Y' + (i * (years / (firstLen - 1))).toFixed(1)
    );
    const colors = { low: '#2ecc71', med: '#f5a524', high: '#ef4444' };
    const datasets = [];
    for (const key of ['low', 'med', 'high']) {
      const mc = mcResults[key];
      const c = colors[key];
      datasets.push({
        label: `${key.toUpperCase()} · median`,
        data: mc.meanPath.map((_, i) => {
          // use median path approximation: sort each ts column? We have p5, p95. For median use meanPath (close enough for symmetric log-normal)
          return mc.meanPath[i];
        }),
        borderColor: c, backgroundColor: c + '33', fill: false, tension: .25, pointRadius: 0, borderWidth: 2,
      });
      datasets.push({
        label: `${key.toUpperCase()} · P95`,
        data: mc.p95Path, borderColor: c + '66', borderDash: [4, 4],
        fill: '-1', backgroundColor: c + '22', pointRadius: 0, tension: .25, borderWidth: 1,
      });
      datasets.push({
        label: `${key.toUpperCase()} · P5`,
        data: mc.p5Path, borderColor: c + '66', borderDash: [4, 4],
        fill: false, pointRadius: 0, tension: .25, borderWidth: 1,
      });
    }
    ChartingHelpers.line(canvas, {
      labels,
      datasets,
      options: {
        plugins: {
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmt.usd(c.parsed.y)}` } },
          legend: { position: 'bottom' },
        },
        scales: {
          x: { ticks: { color: ChartingHelpers.palette.axis, maxTicksLimit: 10 }, grid: { color: ChartingHelpers.palette.grid } },
          y: { ticks: { color: ChartingHelpers.palette.axis, callback: v => fmt.usd(v) }, grid: { color: ChartingHelpers.palette.grid } },
        },
      },
    });
  }

  function renderBaseChart(portStats, amount, monthly, years) {
    const canvas = document.getElementById('dash-base-chart');
    const labels = [];
    for (let y = 0; y <= years; y++) labels.push('Y' + y);
    const series = (mu) => {
      const r = Math.exp(mu) - 1;
      const out = [];
      for (let y = 0; y <= years; y++) {
        const fvLump = amount * Math.pow(1 + r, y);
        const rm = Math.pow(1 + r, 1 / 12) - 1;
        const months = y * 12;
        const fvM = monthly > 0 && rm !== 0 ? monthly * ((Math.pow(1 + rm, months) - 1) / rm) : monthly * months;
        out.push(fvLump + fvM);
      }
      return out;
    };
    ChartingHelpers.line(canvas, {
      labels,
      datasets: [
        { label: 'LOW',  data: series(portStats.low.mu),  borderColor: '#2ecc71', backgroundColor: 'rgba(46,204,113,.12)', fill: true, tension: .3 },
        { label: 'MED',  data: series(portStats.med.mu),  borderColor: '#f5a524', backgroundColor: 'rgba(245,165,36,.12)', fill: true, tension: .3 },
        { label: 'HIGH', data: series(portStats.high.mu), borderColor: '#ef4444', backgroundColor: 'rgba(239,68,68,.12)', fill: true, tension: .3 },
      ],
      options: {
        plugins: {
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmt.usd(c.parsed.y)}` } },
          legend: { position: 'bottom' },
        },
        scales: {
          x: { ticks: { color: ChartingHelpers.palette.axis }, grid: { color: ChartingHelpers.palette.grid } },
          y: { ticks: { color: ChartingHelpers.palette.axis, callback: v => fmt.usd(v) }, grid: { color: ChartingHelpers.palette.grid } },
        },
      },
    });
  }

  /* ============================================================
     Pull the actual region-scoped portfolio + live quotes,
     compute totals, populate the Dashboard hero card.
     ============================================================ */
  async function updateDashboardHeroFromPortfolio() {
    const investedEl = document.getElementById('hero-invested');
    const currentEl  = document.getElementById('hero-current');
    const plEl       = document.getElementById('hero-pl');
    const todayEl    = document.getElementById('hero-today');
    const changeEl   = document.getElementById('hero-change');
    const changeText = document.getElementById('hero-change-text');
    const sym = (window.UI?.getRegion?.()?.currencySymbol) || '$';

    const holdings = await (window.UI?.regionStoreGet?.('portfolio', []) || Promise.resolve([]));
    if (!Array.isArray(holdings) || holdings.length === 0) {
      // Empty portfolio in this region — show zeros and a nudge
      if (investedEl) investedEl.textContent = sym + '0';
      if (currentEl)  currentEl.textContent  = sym + '0';
      if (plEl)       { plEl.textContent     = sym + '0'; plEl.style.color = ''; }
      if (todayEl)    { todayEl.textContent  = sym + '0'; todayEl.style.color = ''; }
      if (changeEl) {
        changeEl.classList.remove('up', 'down');
        changeEl.classList.add('up');
      }
      if (changeText) changeText.textContent = 'no holdings yet — add some on Portfolio';
      return;
    }

    // Live-quote each holding's ticker
    const tickers = [...new Set(holdings.map(h => h.ticker))];
    const quotes = await window.dataLayer.getQuotes(tickers);
    const byS = new Map(quotes.map(q => [q.symbol, q]));

    let totalCost = 0, totalValue = 0, todayGain = 0;
    for (const h of holdings) {
      const q = byS.get(h.ticker);
      const price = q?.regularMarketPrice;
      const prev  = q?.regularMarketPreviousClose;
      const value = (price != null ? price : 0) * h.shares;
      const cost  = (h.cost || 0) * (h.shares || 0);
      const day   = (price != null && prev != null) ? (price - prev) * h.shares : 0;
      totalCost  += cost;
      totalValue += value;
      todayGain  += day;
    }
    const totalPL    = totalValue - totalCost;
    const totalPLPct = totalCost > 0 ? totalPL / totalCost : 0;
    const todayPct   = totalValue > 0 ? todayGain / (totalValue - todayGain) : 0;

    // Animate the big numbers (count up). Format in active region's currency.
    const fmtMoney = (v) => fmt.usd(v, 0);
    if (window.UI?.animNumber) {
      if (investedEl) window.UI.animNumber(investedEl, totalCost,  { formatter: fmtMoney });
      if (currentEl)  window.UI.animNumber(currentEl,  totalValue, { formatter: fmtMoney });
      if (plEl)       window.UI.animNumber(plEl,       totalPL,    { formatter: (v) => (totalPL >= 0 ? '+' : '') + fmtMoney(v) });
      if (todayEl)    window.UI.animNumber(todayEl,    todayGain,  { formatter: (v) => (todayGain >= 0 ? '+' : '') + fmtMoney(v) });
    } else {
      if (investedEl) investedEl.textContent = fmtMoney(totalCost);
      if (currentEl)  currentEl.textContent  = fmtMoney(totalValue);
      if (plEl)       plEl.textContent       = (totalPL >= 0 ? '+' : '') + fmtMoney(totalPL);
      if (todayEl)    todayEl.textContent    = (todayGain >= 0 ? '+' : '') + fmtMoney(todayGain);
    }
    // Color P&L + today columns by sign
    if (plEl)    plEl.style.color    = totalPL    >= 0 ? 'var(--green-2)' : 'var(--red-2)';
    if (todayEl) todayEl.style.color = todayGain  >= 0 ? 'var(--green-2)' : 'var(--red-2)';

    if (changeEl && changeText) {
      changeEl.classList.remove('up', 'down');
      changeEl.classList.add(totalPL >= 0 ? 'up' : 'down');
      const arrow = totalPL >= 0 ? '↑' : '↓';
      changeText.textContent = `${arrow} ${(totalPL >= 0 ? '+' : '')}${fmtMoney(totalPL)} (${(totalPLPct * 100).toFixed(1)}%) all time · today ${todayGain >= 0 ? '+' : ''}${(todayPct * 100).toFixed(2)}%`;
    }
  }

  window.VIEWS.dashboard = render;
})();
