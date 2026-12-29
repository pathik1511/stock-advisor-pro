/**
 * Technicals view — candlestick chart + SMA/EMA overlays and RSI/MACD panels.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  // Time-frame presets — each maps to lookback months + an interval the chart looks
  // good at. "1D" gives intraday minute bars; everything else uses daily/weekly bars.
  const TIMEFRAMES = [
    { key: '1D',  months: 0.05, interval: '5m'  },   // ~1.5 trading days of 5-min bars
    { key: '1W',  months: 0.25, interval: '15m' },
    { key: '1M',  months: 1,    interval: '1d'  },
    { key: '3M',  months: 3,    interval: '1d'  },
    { key: '1Y',  months: 12,   interval: '1d'  },
    { key: '5Y',  months: 60,   interval: '1wk' },
    { key: 'ALL', months: 240,  interval: '1mo' },
  ];
  let activeTF = '1Y';

  async function render(root) {
    const initial = window.TECHNICALS_TARGET || 'AAPL';
    window.TECHNICALS_TARGET = null;
    activeTF = '1Y';

    const chips = TIMEFRAMES.map(t =>
      `<button class="tf-chip ${t.key === activeTF ? 'active' : ''}" data-tf="${t.key}">${t.key}</button>`
    ).join('');

    root.innerHTML = `
      <section class="card" style="margin-bottom:16px">
        <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:end;justify-content:space-between">
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;flex:1">
            <div style="flex:1;min-width:220px;max-width:340px">
              <label>Ticker</label>
              <input id="t-ticker" type="text" value="${initial}" placeholder="e.g. AAPL, NVDA, GLD, BTC-USD" />
            </div>
            <button class="btn" id="t-load">Load</button>
          </div>
          <div class="tf-chips" id="t-tf">${chips}</div>
        </div>
      </section>

      <!-- Big ticker header (logo + symbol + name + price + actions) -->
      <section class="ticker-hero" id="t-hero">
        <div class="ticker-hero-left">
          <div id="t-logo-large"></div>
          <div>
            <div class="ticker-hero-symbol" id="t-symbol-big">—</div>
            <div class="ticker-hero-name" id="t-name-big">—</div>
          </div>
        </div>
        <div class="ticker-hero-right">
          <div class="ticker-hero-price" id="t-price-big">$—</div>
          <div class="ticker-hero-change" id="t-change-big">—</div>
          <div class="ticker-hero-actions" id="t-actions" style="display:none">
            <button class="btn" id="t-act-buy" title="Add to portfolio">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:14px;height:14px"><path d="M12 5v14M5 12h14"/></svg>
              Add to portfolio
            </button>
            <button class="btn ghost" id="t-act-watch" title="Add to watchlist">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M12 2l3 7h7l-5.5 4.5L18 22l-6-4-6 4 1.5-8.5L2 9h7z"/></svg>
              Watch
            </button>
            <button class="btn ghost" id="t-act-alert" title="Set price alert">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>
              Alert
            </button>
          </div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div id="t-quote" class="grid g-4"></div>
      </section>

      <!-- Company description card (populated from quoteSummary) -->
      <section class="card profile-card" id="t-profile" style="margin-bottom:16px;display:none">
        <div class="section-head">
          <div>
            <h2 id="t-profile-title">About</h2>
            <div class="sub" id="t-profile-meta">—</div>
          </div>
          <a class="btn ghost" id="t-profile-website" target="_blank" rel="noopener" style="display:none">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>
            Website
          </a>
        </div>
        <p class="profile-desc" id="t-profile-desc">—</p>
        <button class="profile-toggle" id="t-profile-toggle" style="display:none">Show more</button>
      </section>

      <!-- Wall Street analyst price targets (populated from financialData)
           Hidden by default — only shown if the ticker has analyst coverage -->
      <section class="card target-card" id="t-target" style="margin-bottom:16px;display:none">
        <div class="section-head">
          <div>
            <h2 style="display:flex;align-items:center;gap:8px">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>
              Wall Street price target
            </h2>
            <div class="sub" id="t-target-sub">Where analysts think the stock is heading over the next 12 months.</div>
          </div>
          <div class="target-rec-badge" id="t-target-rec" style="display:none"></div>
        </div>

        <div class="target-grid">
          <div class="target-stat">
            <div class="l">Low target</div>
            <div class="v" id="t-target-low">—</div>
          </div>
          <div class="target-stat target-stat-mean">
            <div class="l">Mean target</div>
            <div class="v gradient" id="t-target-mean">—</div>
            <div class="d" id="t-target-upside">—</div>
          </div>
          <div class="target-stat">
            <div class="l">High target</div>
            <div class="v" id="t-target-high">—</div>
          </div>
          <div class="target-stat">
            <div class="l">Analysts</div>
            <div class="v" id="t-target-count">—</div>
            <div class="d sub" id="t-target-52w" style="font-size:11px"></div>
          </div>
        </div>

        <!-- Range bar: low ─── current ─── mean ─── high -->
        <div class="target-range" id="t-target-range">
          <div class="target-range-track">
            <div class="target-range-fill" id="t-target-range-fill"></div>
            <div class="target-range-marker target-range-marker-current" id="t-target-range-current" title="Current price"></div>
            <div class="target-range-marker target-range-marker-mean" id="t-target-range-mean" title="Mean target"></div>
          </div>
          <div class="target-range-labels">
            <span id="t-target-range-low">$0</span>
            <span id="t-target-range-high">$0</span>
          </div>
        </div>

        <div class="target-explain sub" id="t-target-explain">
          The mean target is the average 12-month price target across all covering analysts.
          For non-finance reading: numbers shown here are <strong>forecasts</strong>, not guarantees.
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head"><div><h2 id="t-title">—</h2><div class="sub"><span data-glossary="candlestick">Candlestick</span> + <span data-glossary="sma">SMA</span>(20) + <span data-glossary="sma">SMA</span>(50) + <span data-glossary="ema">EMA</span>(20) + <span data-glossary="bollinger">Bollinger bands</span></div></div></div>
        <div class="chart-wrap" style="height:420px"><canvas id="t-price"></canvas></div>
        <div class="chart-explainer" id="t-price-explain">
          <svg class="ce-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
          <div class="ce-body">
            <strong>How to read this:</strong> green candles closed up; red candles closed down. The cyan and purple lines are 20- and 50-day moving averages; price above both = uptrend. Red/green band = Bollinger ±2σ — touching the top suggests overbought, the bottom suggests oversold.
          </div>
        </div>
      </section>

      <section class="grid g-2" style="gap:16px;margin-bottom:16px">
        <div class="card">
          <h2><span data-glossary="rsi">RSI</span>(14)</h2>
          <div class="chart-wrap" style="height:180px"><canvas id="t-rsi"></canvas></div>
          <div class="chart-explainer" id="t-rsi-explain">
            <svg class="ce-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
            <div class="ce-body">
              <strong>RSI</strong> rates recent momentum on a 0–100 scale. <strong>Above 70</strong> (red dashed) = overbought, possible pullback ahead. <strong>Below 30</strong> (green dashed) = oversold, possible bounce. Current: <span class="reading" id="rsi-reading">—</span>
            </div>
          </div>
        </div>
        <div class="card">
          <h2><span data-glossary="macd">MACD</span>(12, 26, 9)</h2>
          <div class="chart-wrap" style="height:180px"><canvas id="t-macd"></canvas></div>
          <div class="chart-explainer" id="t-macd-explain">
            <svg class="ce-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
            <div class="ce-body">
              <strong>MACD</strong> = fast trend minus slow trend. The <strong>green/red bars</strong> show the gap between MACD (cyan) and signal (orange) lines — taller green bars = momentum building up; taller red bars = momentum building down. A cyan-line crossover above the orange line is a classic bullish signal. Current: <span class="reading" id="macd-reading">—</span>
            </div>
          </div>
        </div>
      </section>

      <!-- OPTIONS CHAIN — calls + puts for this ticker (Yahoo v7 endpoint) -->
      <section class="card options-chain-card" id="t-options-card" style="margin-bottom:16px;display:none">
        <div class="section-head">
          <div>
            <h2 style="display:flex;align-items:center;gap:8px">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 12h18M12 3v18"/></svg>
              Options chain
            </h2>
            <div class="sub" id="t-options-sub">Calls and puts available for this ticker.</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center">
            <label style="font-size:11px;color:var(--muted)">Expiry:</label>
            <select id="t-options-expiry" style="padding:6px 10px"></select>
          </div>
        </div>
        <div id="t-options-body" style="overflow-x:auto"></div>
      </section>

      <!-- LATEST NEWS for the loaded ticker (SoFi-style detail-page bottom) -->
      <section class="card">
        <div class="section-head">
          <div>
            <h2>Latest news</h2>
            <div class="sub" id="t-news-sub">Loading headlines…</div>
          </div>
          <button class="btn ghost" id="t-news-more" style="display:none">All news →</button>
        </div>
        <div id="t-news-root"></div>
      </section>
    `;

    document.getElementById('t-load').addEventListener('click', load);
    document.getElementById('t-ticker').addEventListener('keydown', (e) => { if (e.key === 'Enter') load(); });

    // Time-frame chip handlers
    document.querySelectorAll('#t-tf .tf-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeTF = chip.dataset.tf;
        document.querySelectorAll('#t-tf .tf-chip').forEach(c => c.classList.toggle('active', c === chip));
        load();
      });
    });

    await load();
  }

  async function load() {
    const sym = (document.getElementById('t-ticker').value || '').toUpperCase().trim();
    if (!sym) return;
    const tf = TIMEFRAMES.find(t => t.key === activeTF) || TIMEFRAMES[4];
    const months = tf.months;
    const interval = tf.interval;

    document.getElementById('t-title').textContent = sym + ' · loading…';
    document.getElementById('t-quote').innerHTML = `<div class="loading"><span class="spinner"></span> Loading…</div>`;

    // Fetch quote + historical + news + company profile in parallel — the
    // last three are independent of the chart timeframe so they could be
    // cached, but for simplicity we let them piggyback on every load.
    const period1 = new Date(Date.now() - months * 30 * 24 * 3600 * 1000);
    const period2 = new Date();
    const [qRaw, rows, newsItems, profileSummary] = await Promise.all([
      window.api.quote([sym]).catch(() => []),
      window.api.historical(sym, { period1, period2, interval }).catch(() => []),
      window.api.news(sym, { region: window.UI?.getRegion?.()?.key || 'US' }).catch(() => []),
      window.api.quoteSummary(sym, ['assetProfile', 'summaryProfile', 'financialData', 'defaultKeyStatistics']).catch(() => null),
    ]);
    const q = Array.isArray(qRaw) ? qRaw[0] : qRaw;
    const arr = Array.isArray(rows) ? rows : (rows?.quotes || []);

    // Always populate the hero header + wire action buttons FIRST, even if
    // historical data is missing (delisted / low-volume / brand-new tickers).
    // The user still needs to be able to add such a ticker to portfolio /
    // watchlist / set an alert, regardless of chart availability.
    document.getElementById('t-title').textContent = (q?.shortName || q?.longName || sym) + ' · ' + sym;
    const heroLogo = document.getElementById('t-logo-large');
    const heroSym  = document.getElementById('t-symbol-big');
    const heroName = document.getElementById('t-name-big');
    const heroPrice = document.getElementById('t-price-big');
    const heroChg = document.getElementById('t-change-big');
    const heroActions = document.getElementById('t-actions');
    if (heroLogo && window.UI) heroLogo.innerHTML = window.UI.tickerLogo(sym, 64);
    if (heroSym)  heroSym.textContent  = sym;
    if (heroName) heroName.textContent = q?.longName || q?.shortName || '';
    if (heroPrice) {
      heroPrice.textContent = q?.regularMarketPrice != null ? fmt.usd(q.regularMarketPrice, 2) : 'No live price';
    }
    if (heroChg && q && q.regularMarketChangePercent != null) {
      const pct = q.regularMarketChangePercent;
      const dollar = q.regularMarketChange;
      const up = (pct ?? 0) >= 0;
      heroChg.className = 'ticker-hero-change ' + (up ? 'up' : 'down');
      heroChg.textContent = (up ? '↑ +' : '↓ ') + (Math.abs(dollar ?? 0)).toFixed(2) + ' (' + (up ? '+' : '') + (pct ?? 0).toFixed(2) + '%) today';
    } else if (heroChg) {
      heroChg.className = 'ticker-hero-change';
      heroChg.textContent = '';
    }
    if (heroActions) heroActions.style.display = 'flex';

    // Wire the three action buttons unconditionally — they only need the
    // symbol + best-effort price, not historical data.
    const watchBtn = document.getElementById('t-act-watch');
    const alertBtn = document.getElementById('t-act-alert');
    const buyBtn   = document.getElementById('t-act-buy');
    if (watchBtn) watchBtn.onclick = async () => {
      const wl = await window.UI.regionStoreGet('watchlist', []);
      const list = Array.isArray(wl) ? wl : [];
      if (list.some(w => (w.ticker || w.symbol) === sym)) { toast('Already in watchlist', 'info'); return; }
      list.push({ ticker: sym, buy: null, sell: null, notes: '', addedAt: Date.now() });
      await window.UI.regionStoreSet('watchlist', list);
      toast(`Added ${sym} to watchlist`, 'success');
    };
    if (alertBtn) alertBtn.onclick = () => {
      if (typeof window.openAlertQuickAdd === 'function') window.openAlertQuickAdd(sym, q?.regularMarketPrice ?? 0);
      else if (window.navigate) { window.navigate('alerts'); toast(`Add an alert for ${sym} on the Alerts view`, 'info'); }
    };
    if (buyBtn) buyBtn.onclick = () => {
      const name = q?.longName || q?.shortName || sym;
      openPortfolioQuickAdd(sym, q?.regularMarketPrice ?? 0, name);
    };

    if (!arr || arr.length < 5) {
      document.getElementById('t-quote').innerHTML = `<div class="empty">Historical chart data unavailable for "${sym}" — but you can still add it to your portfolio, watchlist, or set price alerts via the buttons above.</div>`;
      // Clear chart panels so we don't render stale state from a previous ticker
      const priceCanvas = document.getElementById('t-price');
      const rsiCanvas   = document.getElementById('t-rsi');
      const macdCanvas  = document.getElementById('t-macd');
      if (priceCanvas?._chart) { priceCanvas._chart.destroy(); priceCanvas._chart = null; }
      if (rsiCanvas?._chart)   { rsiCanvas._chart.destroy();   rsiCanvas._chart   = null; }
      if (macdCanvas?._chart)  { macdCanvas._chart.destroy();  macdCanvas._chart  = null; }
      // Still try to surface news + profile if Yahoo had them
      renderTickerNews(sym, newsItems || []);
      renderTickerProfile(sym, q, profileSummary);
      renderAnalystTargets(q, profileSummary);
      renderOptionsChain(sym, q);
      return;
    }

    // (Hero + action buttons were wired above, before any data-availability
    //  early-return, so they always work even if charts couldn't render.)

    const quote = document.getElementById('t-quote');
    if (q) {
      quote.innerHTML = `
        <div class="stat"><div class="k">Last price</div><div class="v">${fmt.usd(q.regularMarketPrice, 2)}</div>
          <div class="d ${q.regularMarketChangePercent>=0?'up':'down'}">${fmt.change(q.regularMarketChangePercent)}</div></div>
        <div class="stat"><div class="k">Day range</div><div class="v" style="font-size:14px">${fmt.usd(q.regularMarketDayLow,2)} – ${fmt.usd(q.regularMarketDayHigh,2)}</div></div>
        <div class="stat"><div class="k">52-wk range</div><div class="v" style="font-size:14px">${fmt.usd(q.fiftyTwoWeekLow,2)} – ${fmt.usd(q.fiftyTwoWeekHigh,2)}</div></div>
        <div class="stat"><div class="k">Market cap</div><div class="v" style="font-size:14px">${fmt.mcap(q.marketCap)}</div></div>
      `;
    }

    // Prepare OHLC and closes. Require all four OHLC values to be finite
    // numbers — the candlestick plugin does min/max math on them and any null
    // will crash the chart. closes/dates are kept aligned with arr so overlay
    // indices (SMA, EMA, Bollinger, etc.) line up with the candle x-values.
    const ohlc = arr
      .filter(r => [r.open, r.high, r.low, r.close].every(v => v != null && isFinite(v)))
      .map(r => ({
        x: new Date(r.date).getTime(),
        o: r.open, h: r.high, l: r.low, c: r.close,
      }));
    const closes = arr.map(r => (r.close != null && isFinite(r.close)) ? r.close : null);
    const dates  = arr.map(r => r.date);

    // Indicators
    const sma20 = Analytics.sma(closes, 20);
    const sma50 = Analytics.sma(closes, 50);
    const ema20 = Analytics.ema(closes, 20);
    const bb    = Analytics.bollinger(closes, 20, 2);
    const rsi   = Analytics.rsi(closes, 14);
    const macd  = Analytics.macd(closes, 12, 26, 9);

    // Price chart with candlesticks + overlays
    // NOTE: the candlestick chart uses a timeseries x-axis, so every overlay point
    // must be {x, y} — bare null entries crash Chart.js (it dereferences .x). For
    // missing indicator values we emit {x, y:null} so Chart.js just draws a gap.
    const overlayPoint = (arr2) => arr2.map((v, i) => ({
      x: new Date(dates[i]).getTime(),
      y: (v == null || !isFinite(v)) ? null : v,
    }));
    ChartingHelpers.candlestick(document.getElementById('t-price'), {
      ohlc,
      overlays: [
        { type: 'line', label: 'SMA 20', data: overlayPoint(sma20), borderColor: '#4cc9f0', borderWidth: 1.5, pointRadius: 0, tension: 0 },
        { type: 'line', label: 'SMA 50', data: overlayPoint(sma50), borderColor: '#7c4dff', borderWidth: 1.5, pointRadius: 0, tension: 0 },
        { type: 'line', label: 'EMA 20', data: overlayPoint(ema20), borderColor: '#f5a524', borderWidth: 1.2, pointRadius: 0, borderDash: [4, 4], tension: 0 },
        { type: 'line', label: 'Bollinger upper', data: overlayPoint(bb.upper), borderColor: 'rgba(239,68,68,.55)', borderWidth: 1, pointRadius: 0, tension: 0 },
        { type: 'line', label: 'Bollinger lower', data: overlayPoint(bb.lower), borderColor: 'rgba(46,204,113,.55)', borderWidth: 1, pointRadius: 0, tension: 0 },
      ],
    });

    // RSI
    ChartingHelpers.line(document.getElementById('t-rsi'), {
      labels: dates.map(d => fmt.date(d)),
      datasets: [
        { label: 'RSI 14', data: rsi, borderColor: '#4cc9f0', pointRadius: 0, tension: 0, borderWidth: 1.5 },
        { label: 'Overbought 70', data: new Array(rsi.length).fill(70), borderColor: 'rgba(239,68,68,.6)', pointRadius: 0, borderDash: [3, 3], borderWidth: 1 },
        { label: 'Oversold 30',   data: new Array(rsi.length).fill(30), borderColor: 'rgba(46,204,113,.6)', pointRadius: 0, borderDash: [3, 3], borderWidth: 1 },
      ],
      options: {
        plugins: { legend: { display: false } },
        scales: {
          x: { display: false },
          y: { min: 0, max: 100, ticks: { color: ChartingHelpers.palette.axis }, grid: { color: ChartingHelpers.palette.grid } },
        },
      },
    });

    // MACD (bar histogram + two lines)
    const macdCanvas = document.getElementById('t-macd');
    if (macdCanvas._chart) macdCanvas._chart.destroy();
    macdCanvas._chart = new Chart(macdCanvas.getContext('2d'), {
      data: {
        labels: dates.map(d => fmt.date(d)),
        datasets: [
          { type: 'bar', label: 'Histogram', data: macd.hist,
            backgroundColor: macd.hist.map(v => v == null ? 'transparent' : (v >= 0 ? 'rgba(0,208,156,.65)' : 'rgba(255,84,112,.65)')),
            borderWidth: 0, barThickness: 2 },
          { type: 'line', label: 'MACD',   data: macd.macd,   borderColor: '#00d4ff', pointRadius: 0, tension: 0, borderWidth: 1.5 },
          { type: 'line', label: 'Signal', data: macd.signal, borderColor: '#ffb547', pointRadius: 0, tension: 0, borderWidth: 1.5 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: ChartingHelpers.palette.axis } },
          tooltip: ChartingHelpers.tooltip('number2'),
        },
        scales: {
          x: { display: false },
          y: { ticks: { color: ChartingHelpers.palette.axis }, grid: { color: ChartingHelpers.palette.grid } },
        },
        animation: { duration: 480, easing: 'easeOutCubic' },
      },
    });

    // Update live readings under each chart with plain-English interpretation
    const rsiNow  = [...rsi].reverse().find(v => v != null && isFinite(v));
    const rsiEl = document.getElementById('rsi-reading');
    if (rsiEl) {
      if (rsiNow == null) {
        rsiEl.textContent = '—';
        rsiEl.className = 'reading';
      } else {
        const cls = rsiNow > 70 ? 'warn' : rsiNow < 30 ? 'warn' : rsiNow >= 50 ? 'up' : 'down';
        const verdict = rsiNow > 70 ? 'overbought' :
                        rsiNow < 30 ? 'oversold' :
                        rsiNow >= 50 ? 'healthy momentum' : 'weak momentum';
        rsiEl.textContent = `${rsiNow.toFixed(0)} · ${verdict}`;
        rsiEl.className = 'reading ' + cls;
      }
    }

    const macdNow  = [...macd.macd].reverse().find(v => v != null && isFinite(v));
    const sigNow   = [...macd.signal].reverse().find(v => v != null && isFinite(v));
    const histNow  = [...macd.hist].reverse().find(v => v != null && isFinite(v));
    const macdEl = document.getElementById('macd-reading');
    if (macdEl) {
      if (macdNow == null || sigNow == null) {
        macdEl.textContent = '—';
        macdEl.className = 'reading';
      } else {
        const bullish = macdNow > sigNow;
        const histAccel = histNow != null && Math.abs(histNow) > 0.01;
        const verdict = bullish
          ? (histAccel ? 'bullish (momentum building)' : 'bullish (weak)')
          : (histAccel ? 'bearish (momentum building)' : 'bearish (weak)');
        macdEl.textContent = `MACD ${macdNow.toFixed(2)} · ${verdict}`;
        macdEl.className = 'reading ' + (bullish ? 'up' : 'down');
      }
    }

    // Latest news for this ticker — render inline (SoFi-style detail page)
    renderTickerNews(sym, newsItems || []);

    // Company description card
    renderTickerProfile(sym, q, profileSummary);

    // Options chain (Yahoo). Renders the available expirations + a table of
    // calls + puts for the user to scan and one-click into the portfolio
    // contract form.
    renderOptionsChain(sym, q);
  }

  /**
   * Render the options chain panel. Fetches Yahoo's v7/finance/options for
   * the ticker, populates the expiry dropdown, and renders a calls / puts
   * side-by-side table grouped by strike. Each row has an "Add to portfolio"
   * button that pre-fills the options form on the Portfolio view.
   *
   * Hidden gracefully if Yahoo returns no chain (most Indian tickers, some
   * Canadian small-caps, and stocks without listed options).
   */
  let _chainCache = null; // { symbol, data }
  async function renderOptionsChain(symbol, quote, expiryOverride) {
    const card = document.getElementById('t-options-card');
    if (!card) return;
    const body = document.getElementById('t-options-body');
    const expirySel = document.getElementById('t-options-expiry');
    const subEl = document.getElementById('t-options-sub');
    if (!body || !expirySel || !subEl) return;

    // Cache: when only expiry changes we reuse the expirationDates list
    let data;
    if (_chainCache?.symbol === symbol && expiryOverride) {
      data = await window.api.options(symbol, expiryOverride).catch(() => null);
    } else {
      body.innerHTML = `<div class="loading"><span class="spinner"></span> Loading options chain…</div>`;
      data = await window.api.options(symbol).catch(() => null);
      _chainCache = { symbol, data };
    }

    if (!data || !data.options?.length) {
      // No chain returned (small caps, ETFs without options, indices, etc).
      // Show the card with an explanation rather than silently hiding it —
      // otherwise users wonder why the chain panel doesn't appear at all.
      card.style.display = 'block';
      const sub = document.getElementById('t-options-sub');
      if (sub) sub.textContent = `No options chain available for ${symbol} on Yahoo Finance. Try a larger-cap ticker like AAPL, SPY, NVDA, or TSLA.`;
      const body2 = document.getElementById('t-options-body');
      if (body2) body2.innerHTML = `<div class="empty" style="border:none;padding:24px;text-align:center"><div style="font-size:32px;margin-bottom:8px">📭</div><div>Options trading isn't listed for this stock.</div><div class="sub" style="margin-top:6px;font-size:12px">Small-caps, recently IPO'd companies, and most foreign tickers don't have a public options market on Yahoo.</div></div>`;
      const expirySel = document.getElementById('t-options-expiry');
      if (expirySel) expirySel.style.display = 'none';
      return;
    }
    // (Restore the dropdown visibility for valid chains)
    const expirySel2 = document.getElementById('t-options-expiry');
    if (expirySel2) expirySel2.style.display = '';
    card.style.display = 'block';

    const underlying = quote?.regularMarketPrice ?? data?.quote?.regularMarketPrice;
    const curSym = window.UI?.getRegion?.()?.currencySymbol || '$';

    // Populate expiry dropdown
    const dates = data.expirationDates || [];
    expirySel.innerHTML = dates.map((d) => {
      const ms = d * 1000;
      const label = new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
      const selected = expiryOverride === d ? 'selected' : '';
      return `<option value="${d}" ${selected}>${label}</option>`;
    }).join('');
    expirySel.onchange = () => renderOptionsChain(symbol, quote, parseInt(expirySel.value, 10));

    // Render the calls + puts for the first (or requested) expiry
    const chain = data.options[0];
    const calls = chain.calls || [];
    const puts  = chain.puts  || [];
    // Merge by strike — show calls on the left, puts on the right
    const strikeSet = new Set([...calls.map((c) => c.strike), ...puts.map((p) => p.strike)]);
    const strikes = [...strikeSet].sort((a, b) => a - b);
    const callByStrike = Object.fromEntries(calls.map((c) => [c.strike, c]));
    const putByStrike  = Object.fromEntries(puts.map((p)  => [p.strike,  p]));

    // Highlight strikes closest to the underlying — "at the money" within 5%
    function isATM(strike) {
      if (!Number.isFinite(underlying) || underlying <= 0) return false;
      return Math.abs(strike - underlying) / underlying < 0.05;
    }
    // Build cells for one side of the chain — calls render left-to-right
    // (Last → Bid/Ask → Vol → +), puts render mirrored (+ → Vol → Bid/Ask → Last)
    // so the strike is the center of symmetry.
    function callCells(c) {
      if (!c) return '<td colspan="4" class="opt-empty"></td>';
      const itm = Number.isFinite(underlying) && c.strike < underlying;
      const ba = `${Number.isFinite(c.bid) ? curSym + c.bid.toFixed(2) : '—'} / ${Number.isFinite(c.ask) ? curSym + c.ask.toFixed(2) : '—'}`;
      const premium = Number.isFinite(c.lastPrice) ? c.lastPrice : (c.ask || 0);
      return `
        <td class="opt-cell ${itm ? 'itm' : ''}">${Number.isFinite(c.lastPrice) ? curSym + c.lastPrice.toFixed(2) : '—'}</td>
        <td class="opt-cell ${itm ? 'itm' : ''}">${ba}</td>
        <td class="opt-cell">${Number.isFinite(c.volume) ? c.volume.toLocaleString() : '—'}</td>
        <td class="opt-cell">
          <button class="btn ghost btn-icon" data-add-opt-strike="${c.strike}" data-add-opt-type="call" data-add-opt-expiry="${chain.expirationDate}" data-add-opt-premium="${premium}" title="Add to real portfolio">+</button>
          <button class="btn ghost btn-icon" data-paper-strike="${c.strike}" data-paper-type="call" data-paper-expiry="${chain.expirationDate}" data-paper-ask="${Number.isFinite(c.ask) ? c.ask : (c.lastPrice || 0)}" data-paper-bid="${Number.isFinite(c.bid) ? c.bid : (c.lastPrice || 0)}" title="Paper trade with virtual money">💵</button>
        </td>
      `;
    }
    function putCells(p) {
      if (!p) return '<td colspan="4" class="opt-empty"></td>';
      const itm = Number.isFinite(underlying) && p.strike > underlying;
      const ba = `${Number.isFinite(p.bid) ? curSym + p.bid.toFixed(2) : '—'} / ${Number.isFinite(p.ask) ? curSym + p.ask.toFixed(2) : '—'}`;
      const premium = Number.isFinite(p.lastPrice) ? p.lastPrice : (p.ask || 0);
      return `
        <td class="opt-cell">
          <button class="btn ghost btn-icon" data-add-opt-strike="${p.strike}" data-add-opt-type="put" data-add-opt-expiry="${chain.expirationDate}" data-add-opt-premium="${premium}" title="Add to real portfolio">+</button>
          <button class="btn ghost btn-icon" data-paper-strike="${p.strike}" data-paper-type="put" data-paper-expiry="${chain.expirationDate}" data-paper-ask="${Number.isFinite(p.ask) ? p.ask : (p.lastPrice || 0)}" data-paper-bid="${Number.isFinite(p.bid) ? p.bid : (p.lastPrice || 0)}" title="Paper trade with virtual money">💵</button>
        </td>
        <td class="opt-cell">${Number.isFinite(p.volume) ? p.volume.toLocaleString() : '—'}</td>
        <td class="opt-cell ${itm ? 'itm' : ''}">${ba}</td>
        <td class="opt-cell ${itm ? 'itm' : ''}">${Number.isFinite(p.lastPrice) ? curSym + p.lastPrice.toFixed(2) : '—'}</td>
      `;
    }

    body.innerHTML = `
      <table class="opt-chain-table">
        <thead>
          <tr>
            <th colspan="4" class="opt-side-head">CALLS</th>
            <th class="opt-strike-head">Strike</th>
            <th colspan="4" class="opt-side-head">PUTS</th>
          </tr>
          <tr>
            <th>Last</th><th>Bid / Ask</th><th>Vol</th><th></th>
            <th></th>
            <th></th><th>Vol</th><th>Bid / Ask</th><th>Last</th>
          </tr>
        </thead>
        <tbody>
          ${strikes.map((s) => {
            const c = callByStrike[s];
            const p = putByStrike[s];
            const atm = isATM(s);
            return `
              <tr class="${atm ? 'opt-atm' : ''}">
                ${callCells(c)}
                <td class="opt-strike">${curSym}${s}</td>
                ${putCells(p)}
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;

    subEl.textContent = `${strikes.length} strike${strikes.length === 1 ? '' : 's'} at this expiry · "+" = real portfolio, 💵 = paper trade with virtual money.`;

    // Wire paper-trade buttons — opens a small inline modal to place a
    // virtual trade. We can't use window.prompt() because Electron disables
    // it in renderer processes for security.
    body.querySelectorAll('[data-paper-strike]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openPaperTradeModal({
          symbol,
          strike: parseFloat(btn.dataset.paperStrike),
          type:   btn.dataset.paperType,
          expiryUnix: parseInt(btn.dataset.paperExpiry, 10),
          ask: parseFloat(btn.dataset.paperAsk) || 0,
          bid: parseFloat(btn.dataset.paperBid) || 0,
        });
      });
    });

    // Wire the "add to portfolio" buttons — pre-fills the portfolio form
    body.querySelectorAll('[data-add-opt-strike]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const strike = parseFloat(btn.dataset.addOptStrike);
        const type   = btn.dataset.addOptType;
        const expiryUnix = parseInt(btn.dataset.addOptExpiry, 10);
        const premium = parseFloat(btn.dataset.addOptPremium);
        const expiryDate = new Date(expiryUnix * 1000);
        const expiryStr = expiryDate.toISOString().slice(0, 10);
        const region = window.UI?.getRegion?.()?.key || 'US';
        try {
          await window.OPTIONS.add(region, {
            ticker: symbol, type, side: 'long', strike, expiry: expiryStr, contracts: 1, premium, notes: 'From chain'
          });
          // Name the destination explicitly. "+" writes to the real options
          // book and 💵 writes to the paper account; a toast that just says
          // "Added" leaves people hunting for the position in the wrong tab.
          toast(
            `Added 1 ${type.toUpperCase()} ${symbol} @ ${curSym}${strike} to Portfolio → Options (real holdings). ` +
            `Use 💵 to paper trade instead.`,
            'success',
          );
        } catch (err) {
          toast('Add failed: ' + (err?.message || err), 'error');
        }
      });
    });
  }

  function renderTickerProfile(sym, quote, summary) {
    const card = document.getElementById('t-profile');
    if (!card) return;
    const profile = summary?.summaryProfile || summary?.assetProfile || null;
    const desc = profile?.longBusinessSummary || '';
    if (!desc) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    document.getElementById('t-profile-title').textContent = `About ${quote?.shortName || quote?.longName || sym}`;
    const metaParts = [];
    if (profile.sector)   metaParts.push(profile.sector);
    if (profile.industry) metaParts.push(profile.industry);
    if (profile.fullTimeEmployees) metaParts.push(profile.fullTimeEmployees.toLocaleString() + ' employees');
    if (profile.country)  metaParts.push(profile.country);
    document.getElementById('t-profile-meta').textContent = metaParts.join(' · ') || '—';

    const descEl = document.getElementById('t-profile-desc');
    descEl.textContent = desc;
    descEl.classList.remove('expanded');

    const toggle = document.getElementById('t-profile-toggle');
    // Show "Show more" only if the description overflows the clamp (rough heuristic: > 380 chars)
    if (desc.length > 380) {
      toggle.style.display = 'inline-block';
      toggle.textContent = 'Show more';
      toggle.onclick = () => {
        const isExpanded = descEl.classList.toggle('expanded');
        toggle.textContent = isExpanded ? 'Show less' : 'Show more';
      };
    } else {
      toggle.style.display = 'none';
    }

    const websiteBtn = document.getElementById('t-profile-website');
    if (profile.website) {
      websiteBtn.style.display = 'inline-flex';
      websiteBtn.onclick = (e) => {
        e.preventDefault();
        if (window.api?.openExternal) window.api.openExternal(profile.website);
      };
    } else {
      websiteBtn.style.display = 'none';
    }
  }

  /**
   * Render Wall Street analyst price targets (low / mean / high) + the broker
   * recommendation tier, vs the current price. Hidden gracefully if the ticker
   * has no analyst coverage (small-caps, ETFs, futures, etc).
   */
  function renderAnalystTargets(quote, summary) {
    const card = document.getElementById('t-target');
    if (!card) return;
    const fin = summary?.financialData;
    const stats = summary?.defaultKeyStatistics;
    if (!fin) { card.style.display = 'none'; return; }

    const raw = (v) => (v == null ? null : (typeof v === 'object' ? v.raw : v));
    const low  = raw(fin.targetLowPrice);
    const mean = raw(fin.targetMeanPrice);
    const high = raw(fin.targetHighPrice);
    const median = raw(fin.targetMedianPrice);
    const count = raw(fin.numberOfAnalystOpinions);
    const recKey = fin.recommendationKey;
    const recMean = raw(fin.recommendationMean);
    const current = quote?.regularMarketPrice;

    // Need at least a mean target to be useful
    if (!Number.isFinite(mean) || mean <= 0) { card.style.display = 'none'; return; }

    card.style.display = 'block';
    const curSym = window.UI?.getRegion?.()?.currencySymbol || '$';
    const fmt = (n) => curSym + Number(n).toFixed(2);

    document.getElementById('t-target-low').textContent  = Number.isFinite(low)  ? fmt(low)  : '—';
    document.getElementById('t-target-mean').textContent = fmt(mean);
    document.getElementById('t-target-high').textContent = Number.isFinite(high) ? fmt(high) : '—';
    document.getElementById('t-target-count').textContent = Number.isFinite(count) ? String(count) : '—';

    // Upside / downside vs current price
    const upsideEl = document.getElementById('t-target-upside');
    if (Number.isFinite(current) && current > 0) {
      const diff = mean - current;
      const pct  = (diff / current) * 100;
      const arrow = diff >= 0 ? '↑' : '↓';
      upsideEl.textContent = `${arrow} ${(diff >= 0 ? '+' : '')}${pct.toFixed(1)}% from ${fmt(current)}`;
      upsideEl.className = 'd ' + (diff >= 0 ? 'up' : 'down');
    } else {
      upsideEl.textContent = '';
    }

    // 52-week range underneath (since defaultKeyStatistics has it)
    const fiftyHigh = raw(stats?.fiftyTwoWeekHigh) ?? raw(summary?.summaryDetail?.fiftyTwoWeekHigh);
    const fiftyLow  = raw(stats?.fiftyTwoWeekLow)  ?? raw(summary?.summaryDetail?.fiftyTwoWeekLow);
    const tEl = document.getElementById('t-target-52w');
    if (Number.isFinite(fiftyLow) && Number.isFinite(fiftyHigh)) {
      tEl.textContent = `52w: ${fmt(fiftyLow)} – ${fmt(fiftyHigh)}`;
    } else {
      tEl.textContent = '';
    }

    // Recommendation tier pill — colors map to buy strength
    const recEl = document.getElementById('t-target-rec');
    if (recKey || Number.isFinite(recMean)) {
      const labelMap = {
        'strong_buy': 'STRONG BUY',
        'buy':        'BUY',
        'hold':       'HOLD',
        'sell':       'SELL',
        'strong_sell':'STRONG SELL',
      };
      const colorClass = (() => {
        if (recKey === 'strong_buy' || (Number.isFinite(recMean) && recMean <= 1.5)) return 'rec-strong-buy';
        if (recKey === 'buy'        || (Number.isFinite(recMean) && recMean <= 2.5)) return 'rec-buy';
        if (recKey === 'hold'       || (Number.isFinite(recMean) && recMean <= 3.5)) return 'rec-hold';
        if (recKey === 'sell'       || (Number.isFinite(recMean) && recMean <= 4.5)) return 'rec-sell';
        return 'rec-strong-sell';
      })();
      const label = labelMap[recKey] || (Number.isFinite(recMean)
        ? (recMean <= 1.5 ? 'STRONG BUY' : recMean <= 2.5 ? 'BUY' : recMean <= 3.5 ? 'HOLD' : recMean <= 4.5 ? 'SELL' : 'STRONG SELL')
        : 'N/A');
      recEl.textContent = label;
      recEl.className = 'target-rec-badge ' + colorClass;
      recEl.style.display = 'inline-flex';
    } else {
      recEl.style.display = 'none';
    }

    // Build the visual range bar:
    //   ────────────────────────
    //   ^low      ^current    ^mean    ^high
    // We span from min(low, current, 52wLow ?? low) to max(high, current, 52wHigh ?? high)
    const lo = Math.min(...[low, current, fiftyLow].filter(Number.isFinite));
    const hi = Math.max(...[high, current, fiftyHigh].filter(Number.isFinite));
    const span = hi - lo;
    function pct(value) {
      if (!Number.isFinite(value) || span <= 0) return 50;
      return Math.max(0, Math.min(100, ((value - lo) / span) * 100));
    }
    const fill = document.getElementById('t-target-range-fill');
    if (Number.isFinite(low) && Number.isFinite(high)) {
      const lp = pct(low);
      const hp = pct(high);
      fill.style.left = lp + '%';
      fill.style.width = Math.max(0, hp - lp) + '%';
      fill.style.display = 'block';
    } else {
      fill.style.display = 'none';
    }
    const curMarker = document.getElementById('t-target-range-current');
    if (Number.isFinite(current)) {
      curMarker.style.left = pct(current) + '%';
      curMarker.style.display = 'block';
    } else {
      curMarker.style.display = 'none';
    }
    const meanMarker = document.getElementById('t-target-range-mean');
    meanMarker.style.left = pct(mean) + '%';
    meanMarker.style.display = 'block';
    document.getElementById('t-target-range-low').textContent  = fmt(lo);
    document.getElementById('t-target-range-high').textContent = fmt(hi);

    // Subtitle: brief plain-English read of the analyst consensus
    const subEl = document.getElementById('t-target-sub');
    if (Number.isFinite(current) && Number.isFinite(mean)) {
      const diffPct = ((mean - current) / current) * 100;
      const dir = diffPct >= 0 ? 'higher' : 'lower';
      subEl.textContent = `${count || 'Multiple'} analyst${count === 1 ? '' : 's'} see ${dir} prices ahead — mean target ${Math.abs(diffPct).toFixed(1)}% ${dir} than today.`;
    }
  }

  // Score a headline for crude positive/negative sentiment (matches news.js)
  const NEWS_POS = ['beat','beats','rally','surge','upgrade','record','strong','growth','wins','positive','gain','outperform','jumps','soars','profit','bullish','raised','tops','exceed'];
  const NEWS_NEG = ['miss','misses','fall','drop','downgrade','weak','loss','losses','cuts','cut','negative','decline','underperform','plunges','sinks','bearish','lowered','slump','warning'];
  function scoreHeadline(t) {
    const tl = (t || '').toLowerCase();
    let s = 0;
    for (const w of NEWS_POS) if (tl.includes(w)) s++;
    for (const w of NEWS_NEG) if (tl.includes(w)) s--;
    return s;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function renderTickerNews(sym, items) {
    const root = document.getElementById('t-news-root');
    const sub  = document.getElementById('t-news-sub');
    const more = document.getElementById('t-news-more');
    if (!root) return;

    if (!items || !items.length) {
      root.innerHTML = `<div class="empty" style="border:none;padding:24px">No recent news for ${sym}.</div>`;
      if (sub) sub.textContent = `No headlines found.`;
      if (more) more.style.display = 'none';
      return;
    }

    // Take the 5 most recent (data is already sorted newest-first by main process)
    const top = items.slice(0, 5);
    const sources = new Set(top.map(n => (n.publisher || 'News').trim()));
    if (sub) sub.textContent = `${top.length} of ${items.length} stories from ${sources.size} publication${sources.size === 1 ? '' : 's'}`;
    if (more) {
      more.style.display = 'inline-flex';
      more.onclick = () => {
        if (window.navigate) {
          // Pre-fill ticker for the News view
          window.NEWS_TARGET = sym;
          window.navigate('news');
        }
      };
    }

    // Reuse the same source brand colors as news.js
    const SOURCE_COLORS = {
      'Reuters': '#fa6400', 'Bloomberg': '#000000', 'CNBC': '#000080',
      'MarketWatch': '#017a40', 'Wall Street Journal': '#1a1a1a', 'WSJ': '#1a1a1a',
      'Seeking Alpha': '#fa6400', 'Benzinga': '#ed1c24', 'Yahoo Finance': '#7c4dff',
      'The Motley Fool': '#5a3da7', 'Investopedia': '#3469a3', 'Forbes': '#fa0000',
      'Business Insider': '#185adb',
    };
    const sourceBadge = (publisher) => {
      const p = (publisher || 'News').trim();
      return `<span class="news-source" style="--src-bg: ${SOURCE_COLORS[p] || 'var(--accent-2)'}">${escapeHtml(p)}</span>`;
    };

    root.innerHTML = `
      <div class="grid news-grid" style="gap:10px">
        ${top.map((n, i) => {
          const ts = n.providerPublishTime?._seconds || n.providerPublishTime || 0;
          const when = ts ? new Date(ts * 1000).toLocaleString() : '';
          const score = scoreHeadline(n.title);
          let pill = '<span class="pill">neutral</span>';
          if (score > 0) pill = '<span class="pill green">positive</span>';
          if (score < 0) pill = '<span class="pill red">negative</span>';
          const summary = (n.summary || '').trim();
          const idx = i;
          const isLongSummary = summary.length > 280;
          return `
            <article class="news-item" data-idx="${idx}" data-url="${escapeHtml(n.link || '')}" style="animation-delay:${i * 60}ms">
              <div class="news-headline-row">
                ${sourceBadge(n.publisher)}
                <div class="news-title">${escapeHtml(n.title || '')}</div>
              </div>
              ${summary ? `
                <div class="news-summary ${isLongSummary ? 'news-summary-collapsed' : ''}" data-summary="${idx}">${escapeHtml(summary)}</div>
                ${isLongSummary ? `<button class="news-expand" data-expand="${idx}" type="button">Show full summary</button>` : ''}
              ` : ''}
              <div class="news-meta">
                <span>${when}</span>
                <span style="margin-left:auto;display:inline-flex;align-items:center;gap:10px">
                  ${pill}
                  <button class="news-readmore" data-open="${idx}" type="button">Open in browser ↗</button>
                </span>
              </div>
            </article>`;
        }).join('')}
      </div>
    `;
    // Wire expand toggle (inline, no navigation)
    root.querySelectorAll('[data-expand]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = btn.dataset.expand;
        const sumEl = root.querySelector(`[data-summary="${idx}"]`);
        if (!sumEl) return;
        const expanded = sumEl.classList.toggle('news-summary-collapsed');
        // toggle returns new state — `false` means class was removed (now expanded)
        const isExpanded = !expanded;
        btn.textContent = isExpanded ? 'Show less' : 'Show full summary';
      });
    });
    // Wire "Open in browser" buttons
    root.querySelectorAll('[data-open]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = btn.dataset.open;
        const article = btn.closest('.news-item');
        const url = article?.dataset.url;
        if (url && window.api?.openExternal) window.api.openExternal(url);
      });
    });
    // Click anywhere on the card (outside buttons) also opens in browser
    root.querySelectorAll('.news-item').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const u = el.dataset.url;
        if (u && window.api?.openExternal) window.api.openExternal(u);
      });
    });
  }

  /* ----------------------------------------------------------------
     Quick-add to portfolio modal — pre-fills ticker and suggests the
     current price as the cost basis. Saves to current region's portfolio.
     Exposed on window so any view (Recommendations / global search)
     can invoke it without duplicating the markup.
     ---------------------------------------------------------------- */
  window.openPortfolioQuickAdd = openPortfolioQuickAdd;
  function openPortfolioQuickAdd(symbol, currentPrice, displayName) {
    const old = document.getElementById('portfolio-quick-modal');
    if (old) old.remove();

    const sym = (symbol || '').toUpperCase().trim();
    const priceFmt = currentPrice ? Number(currentPrice).toFixed(2) : '';
    const sym$ = (window.UI?.getRegion?.()?.currencySymbol) || '$';
    const name = displayName || sym;

    const modal = document.createElement('div');
    modal.id = 'portfolio-quick-modal';
    modal.className = 'aq-overlay';
    modal.innerHTML = `
      <div class="aq-modal" role="dialog" aria-modal="true">
        <div class="aq-head">
          <div>
            <div class="aq-eyebrow">Add to portfolio</div>
            <h3>${escapeHtml(name)}${currentPrice ? ' &middot; <span class="aq-price">' + sym$ + priceFmt + ' now</span>' : ''}</h3>
          </div>
          <button class="aq-close" aria-label="Close">&times;</button>
        </div>

        <div class="aq-body">
          <label>Number of shares</label>
          <input type="number" id="pq-shares" step="any" min="0" placeholder="e.g. 100 or 0.5 for fractional" autocomplete="off" />

          <label style="margin-top:14px">Cost basis per share (${sym$})</label>
          <input type="number" id="pq-cost" step="any" min="0" value="${priceFmt}" placeholder="e.g. ${priceFmt || '1.50'}" />
          <div class="aq-hint">${currentPrice ? `Suggested at the current price (${sym$}${priceFmt}). Edit to your actual cost.` : 'Enter the price you paid per share. Use 0 for gift shares.'}</div>

          <label style="margin-top:14px">Purchase date <span style="font-weight:400;color:var(--muted);text-transform:none">(optional)</span></label>
          <input type="text" id="pq-date" placeholder="YYYY-MM-DD" autocomplete="off" />
        </div>

        <div class="aq-foot">
          <button class="btn ghost" data-pq-cancel>Cancel</button>
          <button class="btn" data-pq-save>Add to portfolio</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const close = () => modal.remove();
    modal.querySelector('.aq-close').addEventListener('click', close);
    modal.querySelector('[data-pq-cancel]').addEventListener('click', close);
    modal.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
    document.addEventListener('keydown', function escClose(ev) {
      if (ev.key === 'Escape') { close(); document.removeEventListener('keydown', escClose); }
    });
    setTimeout(() => modal.querySelector('#pq-shares').focus(), 50);

    modal.querySelector('[data-pq-save]').addEventListener('click', async () => {
      const parseNum = (s) => {
        const v = parseFloat(String(s || '').trim().replace(/,/g, '.'));
        return Number.isFinite(v) ? v : NaN;
      };
      const shares = parseNum(modal.querySelector('#pq-shares').value);
      const cost   = parseNum(modal.querySelector('#pq-cost').value);
      const date   = (modal.querySelector('#pq-date').value || '').trim();

      if (!Number.isFinite(shares) || shares <= 0) {
        if (typeof toast === 'function') toast('Enter a positive share count.', 'error');
        modal.querySelector('#pq-shares').focus(); return;
      }
      if (!Number.isFinite(cost) || cost < 0) {
        if (typeof toast === 'function') toast('Cost basis must be a number 0 or greater.', 'error');
        modal.querySelector('#pq-cost').focus(); return;
      }

      const region = window.UI?.getRegion?.() || { key: 'US', flag: '🇺🇸', label: 'US' };
      // Use colon separator — `portfolio.US` collides with electron-store's
      // nested-key handling when a legacy flat `portfolio` array also exists.
      const storageKey = `portfolio:${region.key}`;

      try {
        // Read direct from electron-store (skip the regional helper) so we can
        // see exactly what's there before write. Some electron-store versions
        // interpret dotted keys as nested paths, which can collide with legacy
        // flat-key data — by talking to storeGet/Set directly with the literal
        // dotted key we keep the read/write symmetric.
        const before = await window.api.storeGet(storageKey, []);
        const baseList = Array.isArray(before) ? before.slice() : [];
        const newEntry = { ticker: sym, shares, cost, date, addedAt: Date.now() };
        // Merge into existing position if the ticker is already held —
        // weighted-avg cost basis, summed shares, earliest addedAt.
        let mergeResult;
        if (window.PortfolioMerge?.mergeIntoExisting) {
          mergeResult = window.PortfolioMerge.mergeIntoExisting(baseList, newEntry);
        } else {
          baseList.push(newEntry);
          mergeResult = { list: baseList, merged: false, index: baseList.length - 1 };
        }
        const list = mergeResult.list;
        const mergedRow = list[mergeResult.index];

        console.log('[portfolio quick-add]', {
          region: region.key, storageKey,
          beforeCount: Array.isArray(before) ? before.length : 'not-array',
          afterCount: list.length,
          merged: mergeResult.merged,
        });
        await window.api.storeSet(storageKey, list);
        if (typeof toast === "function") toast(`Added ${shares}x ${sym}`, "success");
        close();
      } catch (e) { console.error(e); alert("Save failed: " + (e?.message || e)); }
    });
  }

  /**
   * Inline paper-trade modal — used by the 💵 button on the options chain.
   * Replaces window.prompt() (which Electron disables in renderer processes).
   */

  function openPaperTradeModal(opts) {
    document.getElementById('paper-trade-modal')?.remove();
    const region = window.UI?.getRegion?.()?.key || 'US';
    const sym = window.UI?.getRegion?.()?.currencySymbol || '$';
    const expiryStr = new Date(opts.expiryUnix * 1000).toISOString().slice(0, 10);
    const overlay = document.createElement('div');
    overlay.id = 'paper-trade-modal';
    overlay.className = 'aq-overlay';
    overlay.innerHTML =
      '<div class="aq-modal" style="max-width:420px"><div class="aq-head"><div><div class="aq-eyebrow">Paper trade</div><h3>' +
      opts.symbol + ' ' + opts.type.toUpperCase() + ' ' + sym + opts.strike + '</h3><div class="sub">Expires ' + expiryStr +
      '</div></div><button class="aq-close">&times;</button></div><div class="aq-body"><label>Side</label>' +
      '<div style="display:flex;gap:8px;margin-bottom:14px"><button class="btn success" id="pt-buy" style="flex:1">BUY @ ' + sym + opts.ask.toFixed(2) + '</button>' +
      '<button class="btn danger" id="pt-sell" style="flex:1">SELL @ ' + sym + opts.bid.toFixed(2) + '</button></div>' +
      '<label>Contracts</label><input type="number" id="pt-n" min="1" value="1" /></div>' +
      '<div class="aq-foot"><button class="btn ghost" id="pt-cancel">Cancel</button></div></div>';
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.querySelector('.aq-close').onclick = close;
    overlay.querySelector('#pt-cancel').onclick = close;
    overlay.onclick = (e) => { if (e.target === overlay) close(); };
    async function place(side, price) {
      if (price <= 0) { toast('No live quote — cannot trade.', 'error'); return; }
      const n = parseInt(overlay.querySelector('#pt-n').value, 10) || 1;
      const res = await window.PaperAccount.placeTrade(region, {
        ticker: opts.symbol, type: opts.type, side,
        strike: opts.strike, expiry: expiryStr, contracts: n, fillPrice: price,
      });
      if (res.ok) {
        toast((side === 'long' ? 'Bought ' : 'Sold ') + n + 'x ' + opts.symbol + ' ' + opts.type.toUpperCase() + ' ' + sym + opts.strike + ' @ ' + sym + price.toFixed(2) + ' — virtual money, see Options → Paper Account', 'success');
        close();
        if (typeof window.refreshPaperAccount === 'function') { try { await window.refreshPaperAccount(); } catch {} }
      } else toast('Trade failed: ' + res.error, 'error');
    }
    overlay.querySelector('#pt-buy').onclick = () => place('long', opts.ask);
    overlay.querySelector('#pt-sell').onclick = () => place('short', opts.bid);
  }

  window.VIEWS.technicals = render;
})();
