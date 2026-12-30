/**
 * Stock Advisor Pro — app shell
 * Handles routing between views, global search, market-status, toasts
 * and a shared cache layer over window.api (live data).
 */
(function () {
  'use strict';

  // ---------- Universe: curated US stock pool ----------
  const UNIVERSE = [
    // Mega-cap tech / growth
    { s: 'AAPL',  n: 'Apple Inc.',                sector: 'Technology' },
    { s: 'MSFT',  n: 'Microsoft Corp.',           sector: 'Technology' },
    { s: 'GOOGL', n: 'Alphabet Inc. Class A',     sector: 'Communication Services' },
    { s: 'AMZN',  n: 'Amazon.com Inc.',           sector: 'Consumer Discretionary' },
    { s: 'META',  n: 'Meta Platforms Inc.',       sector: 'Communication Services' },
    { s: 'NVDA',  n: 'NVIDIA Corp.',              sector: 'Technology' },
    { s: 'TSLA',  n: 'Tesla Inc.',                sector: 'Consumer Discretionary' },
    { s: 'AVGO',  n: 'Broadcom Inc.',             sector: 'Technology' },
    { s: 'AMD',   n: 'Advanced Micro Devices',    sector: 'Technology' },
    { s: 'CRM',   n: 'Salesforce Inc.',           sector: 'Technology' },
    { s: 'ORCL',  n: 'Oracle Corp.',              sector: 'Technology' },
    { s: 'ADBE',  n: 'Adobe Inc.',                sector: 'Technology' },
    { s: 'NFLX',  n: 'Netflix Inc.',              sector: 'Communication Services' },
    // Financial
    { s: 'JPM',   n: 'JPMorgan Chase & Co.',      sector: 'Financials' },
    { s: 'BAC',   n: 'Bank of America',           sector: 'Financials' },
    { s: 'V',     n: 'Visa Inc.',                 sector: 'Financials' },
    { s: 'MA',    n: 'Mastercard Inc.',           sector: 'Financials' },
    { s: 'BRK-B', n: 'Berkshire Hathaway B',      sector: 'Financials' },
    { s: 'GS',    n: 'Goldman Sachs Group',       sector: 'Financials' },
    // Consumer
    { s: 'WMT',   n: 'Walmart Inc.',              sector: 'Consumer Staples' },
    { s: 'PG',    n: 'Procter & Gamble',          sector: 'Consumer Staples' },
    { s: 'KO',    n: 'Coca-Cola Company',         sector: 'Consumer Staples' },
    { s: 'PEP',   n: 'PepsiCo Inc.',              sector: 'Consumer Staples' },
    { s: 'COST',  n: 'Costco Wholesale',          sector: 'Consumer Staples' },
    { s: 'MCD',   n: "McDonald's Corp.",          sector: 'Consumer Discretionary' },
    { s: 'NKE',   n: 'Nike Inc.',                 sector: 'Consumer Discretionary' },
    { s: 'HD',    n: 'Home Depot Inc.',           sector: 'Consumer Discretionary' },
    // Healthcare
    { s: 'JNJ',   n: 'Johnson & Johnson',         sector: 'Healthcare' },
    { s: 'UNH',   n: 'UnitedHealth Group',        sector: 'Healthcare' },
    { s: 'LLY',   n: 'Eli Lilly and Co.',         sector: 'Healthcare' },
    { s: 'PFE',   n: 'Pfizer Inc.',               sector: 'Healthcare' },
    { s: 'MRK',   n: 'Merck & Co.',               sector: 'Healthcare' },
    { s: 'ABBV',  n: 'AbbVie Inc.',               sector: 'Healthcare' },
    // Energy / Industrial
    { s: 'XOM',   n: 'Exxon Mobil Corp.',         sector: 'Energy' },
    { s: 'CVX',   n: 'Chevron Corp.',             sector: 'Energy' },
    { s: 'BA',    n: 'Boeing Company',            sector: 'Industrials' },
    { s: 'CAT',   n: 'Caterpillar Inc.',          sector: 'Industrials' },
    // High-growth / speculative
    { s: 'PLTR',  n: 'Palantir Technologies',     sector: 'Technology' },
    { s: 'CRWD',  n: 'CrowdStrike Holdings',      sector: 'Technology' },
    { s: 'SNOW',  n: 'Snowflake Inc.',            sector: 'Technology' },
    { s: 'SHOP',  n: 'Shopify Inc.',              sector: 'Technology' },
    { s: 'NET',   n: 'Cloudflare Inc.',           sector: 'Technology' },
    { s: 'MELI',  n: 'MercadoLibre Inc.',         sector: 'Consumer Discretionary' },
    { s: 'UBER',  n: 'Uber Technologies',         sector: 'Industrials' },
    { s: 'COIN',  n: 'Coinbase Global',           sector: 'Financials' },
  ];

  // ---------- Small-cap universe ----------
  // Curated list of popular US small-to-mid-cap names (approx. <$10B mkt cap
  // at selection time). These companies are more volatile and less covered by
  // analysts — higher reward + higher risk. Yahoo will report the live market
  // cap, so the scoring engine can rate them consistently with the main list.
  const UNIVERSE_SMALLCAP = [
    // Tech / Software
    { s: 'FROG',  n: 'JFrog Ltd.',                sector: 'Technology' },
    { s: 'BOX',   n: 'Box Inc.',                  sector: 'Technology' },
    { s: 'DOCN',  n: 'DigitalOcean Holdings',     sector: 'Technology' },
    { s: 'PD',    n: 'PagerDuty Inc.',            sector: 'Technology' },
    { s: 'FSLY',  n: 'Fastly Inc.',               sector: 'Technology' },
    { s: 'APPS',  n: 'Digital Turbine Inc.',      sector: 'Technology' },
    { s: 'BILL',  n: 'BILL Holdings Inc.',        sector: 'Technology' },
    { s: 'MNDY',  n: 'monday.com Ltd.',           sector: 'Technology' },
    // Biotech / Healthcare
    { s: 'CRSP',  n: 'CRISPR Therapeutics',       sector: 'Healthcare' },
    { s: 'BEAM',  n: 'Beam Therapeutics',         sector: 'Healthcare' },
    { s: 'NTLA',  n: 'Intellia Therapeutics',     sector: 'Healthcare' },
    { s: 'EDIT',  n: 'Editas Medicine',           sector: 'Healthcare' },
    { s: 'ARWR',  n: 'Arrowhead Pharmaceuticals', sector: 'Healthcare' },
    { s: 'RARE',  n: 'Ultragenyx Pharmaceutical', sector: 'Healthcare' },
    { s: 'TDOC',  n: 'Teladoc Health',            sector: 'Healthcare' },
    { s: 'IRTC',  n: 'iRhythm Technologies',      sector: 'Healthcare' },
    // Consumer
    { s: 'CHWY',  n: 'Chewy Inc.',                sector: 'Consumer Discretionary' },
    { s: 'YETI',  n: 'YETI Holdings',             sector: 'Consumer Discretionary' },
    { s: 'CROX',  n: 'Crocs Inc.',                sector: 'Consumer Discretionary' },
    { s: 'FIGS',  n: 'FIGS Inc.',                 sector: 'Consumer Discretionary' },
    { s: 'BIRK',  n: 'Birkenstock Holding',       sector: 'Consumer Discretionary' },
    { s: 'PTON',  n: 'Peloton Interactive',       sector: 'Consumer Discretionary' },
    // Fintech
    { s: 'SOFI',  n: 'SoFi Technologies',         sector: 'Financials' },
    { s: 'UPST',  n: 'Upstart Holdings',          sector: 'Financials' },
    { s: 'LC',    n: 'LendingClub Corp.',         sector: 'Financials' },
    { s: 'LMND',  n: 'Lemonade Inc.',             sector: 'Financials' },
    { s: 'AFRM',  n: 'Affirm Holdings',           sector: 'Financials' },
    // Industrials / Space / EV
    { s: 'RKLB',  n: 'Rocket Lab USA',            sector: 'Industrials' },
    { s: 'ACHR',  n: 'Archer Aviation',           sector: 'Industrials' },
    { s: 'JOBY',  n: 'Joby Aviation',             sector: 'Industrials' },
    { s: 'ASTS',  n: 'AST SpaceMobile',           sector: 'Communication Services' },
    { s: 'PLUG',  n: 'Plug Power Inc.',           sector: 'Industrials' },
    { s: 'QS',    n: 'QuantumScape Corp.',        sector: 'Industrials' },
    // Energy / Crypto-miners / Solar
    { s: 'RIOT',  n: 'Riot Platforms Inc.',       sector: 'Technology' },
    { s: 'CLSK',  n: 'CleanSpark Inc.',           sector: 'Technology' },
    { s: 'RUN',   n: 'Sunrun Inc.',               sector: 'Energy' },
  ];

  // Preset portfolio definitions (weights sum to 1.0 per portfolio)
  const PORTFOLIOS = {
    low: {
      name: 'Low Risk — Blue Chip & Dividend',
      tag:  'Stable large-caps, consumer staples, financial giants',
      baseCAGR: 0.09, bullCAGR: 0.13, bearCAGR: 0.02, volatility: 0.12,
      cls: 'low',
      holdings: [
        { ticker: 'JNJ',   weight: 0.14 }, { ticker: 'PG',  weight: 0.12 },
        { ticker: 'KO',    weight: 0.10 }, { ticker: 'WMT', weight: 0.12 },
        { ticker: 'JPM',   weight: 0.14 }, { ticker: 'BRK-B', weight: 0.14 },
        { ticker: 'V',     weight: 0.12 }, { ticker: 'HD',  weight: 0.12 },
      ],
    },
    med: {
      name: 'Medium Risk — Large-Cap Growth',
      tag:  'Mega-cap tech and growth leaders with solid fundamentals',
      baseCAGR: 0.14, bullCAGR: 0.20, bearCAGR: -0.05, volatility: 0.22,
      cls: 'med',
      holdings: [
        { ticker: 'AAPL', weight: 0.14 }, { ticker: 'MSFT', weight: 0.14 },
        { ticker: 'GOOGL',weight: 0.12 }, { ticker: 'AMZN', weight: 0.12 },
        { ticker: 'META', weight: 0.10 }, { ticker: 'COST', weight: 0.10 },
        { ticker: 'MA',   weight: 0.10 }, { ticker: 'UNH',  weight: 0.08 },
        { ticker: 'LLY',  weight: 0.10 },
      ],
    },
    high: {
      name: 'High Risk — Aggressive Growth',
      tag:  'High-beta growth: AI, cloud, semis, disruptive tech',
      baseCAGR: 0.22, bullCAGR: 0.35, bearCAGR: -0.20, volatility: 0.38,
      cls: 'high',
      holdings: [
        { ticker: 'NVDA', weight: 0.16 }, { ticker: 'TSLA', weight: 0.12 },
        { ticker: 'AMD',  weight: 0.12 }, { ticker: 'CRWD', weight: 0.10 },
        { ticker: 'SHOP', weight: 0.10 }, { ticker: 'NET',  weight: 0.10 },
        { ticker: 'PLTR', weight: 0.10 }, { ticker: 'SNOW', weight: 0.10 },
        { ticker: 'MELI', weight: 0.10 },
      ],
    },
  };

  // ---------- Global state ----------
  const state = {
    currentView: 'dashboard',
    cache: new Map(),
    universe: UNIVERSE,
    portfolios: PORTFOLIOS,
  };
  window.APP_STATE = state;
  window.state = state;        // alias used by views to check current view
  window.PORTFOLIOS = PORTFOLIOS;
  window.UNIVERSE = UNIVERSE;
  window.UNIVERSE_SMALLCAP = UNIVERSE_SMALLCAP;

  // ---------- Utility: format helpers (region-aware) ----------
  // The 'usd' name is a legacy holdover — when the active region is India the
  // helper will emit ₹ via Intl.NumberFormat. Same name kept everywhere so we
  // don't have to touch every view.
  function _curSym() { return window.UI?.getRegion?.()?.currencySymbol || '$'; }
  function _curLocale() { return window.UI?.getRegion?.()?.currencyLocale || 'en-US'; }
  const fmt = {
    usd(x, d = 0) {
      if (x == null || !isFinite(x)) return '—';
      if (x < 0) {                              // -$5, not $-5; and never -$0
        const abs = fmt.usd(-x, d);
        return /[1-9]/.test(abs) ? '-' + abs : abs;
      }
      const sym = _curSym();
      if (Math.abs(x) >= 1e12) return sym + (x / 1e12).toFixed(2) + 'T';
      if (Math.abs(x) >= 1e9)  return sym + (x / 1e9).toFixed(2) + 'B';
      if (Math.abs(x) >= 1e6)  return sym + (x / 1e6).toFixed(2) + 'M';
      return sym + Number(x).toLocaleString(_curLocale(), { minimumFractionDigits: d, maximumFractionDigits: d });
    },
    pct(x, d = 2) {
      if (x == null || !isFinite(x)) return '—';
      return (x * 100).toFixed(d) + '%';
    },
    num(x, d = 2) {
      if (x == null || !isFinite(x)) return '—';
      return Number(x).toFixed(d);
    },
    mcap(x) {
      if (x == null || !isFinite(x)) return '—';
      const sym = _curSym();
      if (x >= 1e12) return sym + (x / 1e12).toFixed(2) + 'T';
      if (x >= 1e9)  return sym + (x / 1e9).toFixed(2) + 'B';
      if (x >= 1e6)  return sym + (x / 1e6).toFixed(2) + 'M';
      return sym + Math.round(x).toLocaleString(_curLocale());
    },
    change(x) {
      if (x == null || !isFinite(x)) return '';
      const sign = x >= 0 ? '+' : '';
      return `${sign}${x.toFixed(2)}%`;
    },
    date(d) {
      try { return new Date(d).toLocaleDateString(_curLocale(), { year:'numeric', month:'short', day:'numeric' }); }
      catch { return String(d); }
    },
    /**
     * Shares formatter — strips trailing zeros after the decimal point,
     * so 50.00000 renders as "50" but 50.5 stays "50.5" and 50.123456
     * trims to a sane 4-decimal max.
     */
    shares(n) {
      if (n == null || !isFinite(n)) return '—';
      const num = Number(n);
      if (Number.isInteger(num)) return num.toLocaleString(_curLocale());
      // Round to 4 dp, then trim trailing zeros
      const fixed = num.toFixed(4);
      const trimmed = fixed.replace(/\.?0+$/, '');
      // Add thousand separators on the integer part
      const [intPart, decPart] = trimmed.split('.');
      const intFmt = parseInt(intPart, 10).toLocaleString(_curLocale());
      return decPart ? `${intFmt}.${decPart}` : intFmt;
    },
  };
  window.fmt = fmt;

  // ---------- Toast ----------
  function toast(msg, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast-item ' + kind;
    el.textContent = msg;
    document.getElementById('toast').appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 2600);
  }
  window.toast = toast;

  // ---------- Cached data helpers ----------
  async function getQuotes(symbols) {
    if (!symbols || symbols.length === 0) return [];
    const key = 'q:' + symbols.slice().sort().join(',');
    const cached = state.cache.get(key);
    if (cached && Date.now() - cached.t < 60_000) return cached.v;
    try {
      const res = await window.api.quote(symbols);
      state.cache.set(key, { t: Date.now(), v: res });
      return res;
    } catch (e) {
      console.error('[getQuotes]', e);
      toast('Could not fetch live quotes', 'error');
      return [];
    }
  }
  async function getQuoteSummary(symbol) {
    const key = 'qs:' + symbol;
    const cached = state.cache.get(key);
    if (cached && Date.now() - cached.t < 5 * 60_000) return cached.v;
    try {
      const res = await window.api.quoteSummary(symbol);
      state.cache.set(key, { t: Date.now(), v: res });
      return res;
    } catch (e) {
      console.error('[getQuoteSummary]', e);
      return null;
    }
  }
  async function getHistorical(symbol, opts) {
    const key = 'h:' + symbol + ':' + (opts?.interval || '1d') + ':' + (opts?.years || 5);
    const cached = state.cache.get(key);
    if (cached && Date.now() - cached.t < 10 * 60_000) return cached.v;
    const years = opts?.years || 5;
    const period1 = new Date(Date.now() - years * 365 * 24 * 3600 * 1000);
    const period2 = new Date();
    try {
      const res = await window.api.historical(symbol, { period1, period2, interval: opts?.interval || '1d' });
      const arr = Array.isArray(res) ? res : (res?.quotes || []);
      state.cache.set(key, { t: Date.now(), v: arr });
      return arr;
    } catch (e) {
      console.error('[getHistorical]', e);
      return [];
    }
  }
  window.dataLayer = { getQuotes, getQuoteSummary, getHistorical };

  // ---------- View routing ----------
  const VIEW_META = {
    dashboard:       { title: 'Dashboard',       sub: 'Live market snapshot and recommended portfolios' },
    recommendations: { title: 'Recommendations', sub: 'Multi-factor buy ratings with full evidence trail' },
    screener:        { title: 'Screener',        sub: 'Fundamental filter on the stock universe' },
    technicals:{ title: 'Technicals', sub: 'Candlestick chart with SMA / EMA / RSI / MACD' },
    optimizer: { title: 'Optimizer',  sub: 'Modern Portfolio Theory — efficient frontier & Sharpe' },
    optionsSim:{ title: 'Options', sub: 'Strategy simulator + chain explorer · build a multi-leg trade and see profit/loss at every possible stock price' },
    shadow:    { title: 'Shadow Account', sub: 'Upload your broker CSV — see how much your bad habits (disposition effect, overtrading, panic sells) cost you' },
    agent:     { title: 'Research Agent',  sub: 'Three AI specialists — Quant, Risk, Coach — analyze your question in parallel using your portfolio as context' },
    desk:      { title: 'Intelligence Desk', sub: 'A full research desk on one ticker — Fundamental, Technical, Macro, Sentiment, Risk analysts brief the CMIO, who writes your final action plan' },
    portfolio: { title: 'Portfolio',  sub: 'Your holdings, cost basis, and live P&L' },
    watchlist: { title: 'Watchlist',  sub: 'Stocks you are tracking' },
    alerts:    { title: 'Alerts',     sub: 'Buy-below / sell-above price triggers with desktop notifications' },
    news:      { title: 'News',       sub: 'Latest headlines per ticker' },
    reports:   { title: 'Reports',    sub: 'Export PDF / Excel of recommendations' },
    learn:     { title: 'Learn',      sub: 'Plain-English guide to every concept used in this app' },
    settings:  { title: 'Settings',   sub: 'Real-time data keys and app preferences' },
  };

  function navigate(view) {
    // Accept any view that has either a meta entry or a registered render function.
    const hasMeta = !!VIEW_META[view];
    const hasView = !!(window.VIEWS && typeof window.VIEWS[view] === 'function');
    if (!hasMeta && !hasView) view = 'dashboard';
    state.currentView = view;
    document.querySelectorAll('.nav-item, .nav-more-item').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
    // If the active view lives in the More dropdown, also mark the More toggle as active
    const inMore = !!document.querySelector(`.nav-more-item.active`);
    const moreBtn = document.getElementById('nav-more-btn');
    if (moreBtn) moreBtn.classList.toggle('active', inMore);
    // Close the More menu when navigating
    const moreWrap = document.querySelector('.nav-more-wrap');
    if (moreWrap) moreWrap.classList.remove('open');
    const meta = VIEW_META[view] || { title: view, sub: '' };
    document.getElementById('view-title').textContent = meta.title;
    document.getElementById('view-sub').textContent   = meta.sub;
    document.querySelector('.app').scrollTop = 0;   // the shell scrolls, not the view
    // A fresh element for every page. A slow page that finishes after you've
    // moved on then writes to its old, detached one instead of over this one.
    const old = document.getElementById('view-root');
    const root = old.cloneNode(false);
    old.replaceWith(root);
    root.innerHTML = window.UI?.skeleton
      ? window.UI.skeleton('hero') + '<div style="height:16px"></div>' + window.UI.skeleton('chart', { height: 280 })
      : '<div class="loading"><span class="spinner"></span> Loading…</div>';
    const renderFn = window.VIEWS && window.VIEWS[view];
    if (typeof renderFn === 'function') {
      Promise.resolve(renderFn(root)).catch((e) => {
        if (!root.isConnected) return;        // that page is already gone
        console.error('[navigate] render failed for "' + view + '":', e);
        root.innerHTML = `<div class="empty">Failed to render <strong>${view}</strong>.<br><small style="color:var(--muted)">${(e && (e.stack || e.message)) || e}</small></div>`;
      });
    } else {
      root.innerHTML = `<div class="empty">View "${view}" is not registered. Check that its script tag is in <code>index.html</code>.</div>`;
    }
  }
  window.navigate = navigate;

  // ---------- Topbar user menu (avatar + sign-out) ----------
  // Renders a circular avatar pill in the topbar that opens a dropdown
  // with the user's email, a sync-now button, and a sign-out button.
  // Replaces the old in-Settings-only sign-out path.
  async function setupUserMenu() {
    const wrap   = document.getElementById('user-menu-wrap');
    const btn    = document.getElementById('user-avatar-btn');
    const menu   = document.getElementById('user-menu');
    if (!wrap || !btn || !menu) return;

    // Show the menu only when there's an active cloud session
    const session = await window.Cloud?.getSession?.().catch(() => null);
    const email = session?.user?.email || (await window.Cloud?.getUserEmail?.().catch(() => ''));
    if (!email) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'inline-flex';

    // Initial = first letter of email (fallback to "?" if missing)
    const initial = (email[0] || '?').toUpperCase();
    document.getElementById('user-avatar-initial').textContent = initial;
    document.getElementById('user-menu-initial').textContent   = initial;
    document.getElementById('user-menu-email').textContent     = email;
    const displayName = await window.api.storeGet('user.displayName', '').catch(() => '');
    document.getElementById('user-menu-name').textContent = displayName || email.split('@')[0];

    // Format a "last synced" relative timestamp for the indicator
    function formatRelativeTime(ms) {
      if (!ms) return 'never';
      const d = Date.now() - ms;
      if (d < 30_000) return 'just now';
      if (d < 60_000) return `${Math.floor(d / 1000)}s ago`;
      if (d < 3600_000) return `${Math.floor(d / 60_000)}m ago`;
      if (d < 86400_000) return `${Math.floor(d / 3600_000)}h ago`;
      return `${Math.floor(d / 86400_000)}d ago`;
    }
    async function refreshSyncStatus() {
      const el = document.getElementById('user-menu-syncstatus');
      if (!el) return;
      const last = await window.api.storeGet('cloud.lastSync', 0).catch(() => 0);
      el.textContent = last ? `· ${formatRelativeTime(last)}` : '';
    }
    refreshSyncStatus();
    // Listen for sync events from the auto-sync engine
    window.addEventListener('cloud:synced', () => {
      // The lastSync timestamp is updated by Cloud.push/syncNow themselves
      refreshSyncStatus();
    });

    // Guard against duplicate handler attachment. setupUserMenu is called
    // from two places — the DOMContentLoaded auth path AND the auth-gate
    // success path. Without this flag, each click would fire N stacked
    // handlers, toggling `open` an even number of times and making the
    // menu silently never appear.
    if (!wrap._handlersWired) {
      wrap._handlersWired = true;

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        wrap.classList.toggle('open');
        if (wrap.classList.contains('open')) refreshSyncStatus();
      });
      // Close on outside click + Escape
      document.addEventListener('click', (e) => {
        if (!wrap.contains(e.target)) wrap.classList.remove('open');
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') wrap.classList.remove('open');
      });
    }

    // Wire menu actions (also guarded so we don't stack handlers there either)
    if (menu._actionsWired) return;
    menu._actionsWired = true;
    menu.querySelectorAll('[data-act]').forEach((it) => {
      it.addEventListener('click', async (e) => {
        e.stopPropagation();
        wrap.classList.remove('open');
        const act = it.dataset.act;
        if (act === 'settings') {
          navigate('settings');
        } else if (act === 'sync') {
          if (!window.Cloud?.syncNow) return;
          toast('Syncing…', 'info');
          try {
            await window.Cloud.syncNow();
            toast('Synced', 'success');
          } catch (err) {
            toast('Sync failed: ' + (err?.message || err), 'error');
          }
        } else if (act === 'signout') {
          if (!confirm('Sign out of Stock Advisor Pro?\n\nYour cloud-synced data stays safe in your account — it just won\'t auto-load until you sign in again.')) return;
          try {
            await window.Cloud?.signOut?.();
          } catch (err) {
            console.warn('[signout] failed:', err);
          }
          // Hide the menu and show the auth gate
          wrap.style.display = 'none';
          if (typeof window.showAuthGate === 'function') {
            window.showAuthGate();
          } else {
            location.reload();
          }
        }
      });
    });
  }
  // Expose so we can re-run after a successful sign-in
  window.setupUserMenu = setupUserMenu;

  // ---------- Global search ----------
  // Searches the curated UNIVERSE first (fast, offline) and then falls back
  // to Yahoo's public search endpoint so any US-listed ticker — stocks, ETFs,
  // ADRs, indices — is reachable, not just the 44 we ship.
  function setupSearch() {
    const input = document.getElementById('global-search');
    const box = document.getElementById('search-results');
    let tid;
    let seq = 0; // guards against out-of-order async responses

    function renderRows(matches) {
      if (!matches.length) {
        box.innerHTML = `<div class="search-row" style="opacity:.6;cursor:default">No matches. Try a ticker (e.g. <strong>INTC</strong>) or company name.</div>`;
        box.classList.add('show');
        return;
      }
      box.innerHTML = matches.map(m => {
        const meta = [m.sector, m.exchange].filter(Boolean).join(' · ');
        return `<div class="search-row" data-symbol="${m.s}">
           <div><strong>${m.s}</strong> ${meta ? `<small style="color:var(--muted)">· ${meta}</small>` : ''}</div>
           <div style="color:var(--muted);font-size:var(--fs-1);line-height:var(--lh-1)">${m.n || ''}</div>
         </div>`;
      }).join('');
      box.classList.add('show');
    }

    async function runSearch(q) {
      const qLower = q.toLowerCase();
      // 1) Local curated universe — instant
      const local = UNIVERSE
        .filter(u => u.s.toLowerCase().includes(qLower) || u.n.toLowerCase().includes(qLower))
        .slice(0, 6)
        .map(u => ({ s: u.s, n: u.n, sector: u.sector }));
      // 2) Live Yahoo search — covers every US security
      let remote = [];
      try {
        const res = await window.api.search(q);
        const seen = new Set(local.map(l => l.s));
        remote = (res?.quotes || [])
          .filter(x => x && x.symbol && !seen.has(x.symbol))
          .filter(x => !x.quoteType || ['EQUITY', 'ETF', 'INDEX', 'MUTUALFUND'].includes(x.quoteType))
          .slice(0, 12)
          .map(x => ({
            s: x.symbol,
            n: x.shortname || x.longname || x.symbol,
            sector: x.sector || x.typeDisp || x.quoteType || '',
            exchange: x.exchDisp || x.exchange || '',
          }));
      } catch (e) {
        console.warn('[search] Yahoo lookup failed:', e?.message || e);
      }
      return [...local, ...remote];
    }

    input.addEventListener('input', () => {
      const q = input.value.trim();
      clearTimeout(tid);
      if (!q) { box.classList.remove('show'); return; }
      const mySeq = ++seq;
      tid = setTimeout(async () => {
        const matches = await runSearch(q);
        if (mySeq !== seq) return; // a newer keystroke has superseded this response
        renderRows(matches);
      }, 220);
    });
    box.addEventListener('click', (e) => {
      const row = e.target.closest('.search-row');
      if (!row || !row.dataset.symbol) return;
      const sym = row.dataset.symbol;
      window.openTicker(sym);
      box.classList.remove('show');
      input.value = '';
    });
    document.addEventListener('click', (e) => {
      if (!input.contains(e.target) && !box.contains(e.target)) box.classList.remove('show');
    });
  }

  window.openTicker = function (symbol) {
    window.TECHNICALS_TARGET = symbol;
    navigate('technicals');
  };

  // ---------- Market status (region-aware) ----------
  // US: NYSE hours 9:30am–4:00pm America/New_York, weekdays. Pre-market 4–9:30am, after-hours 4–8pm.
  // IN: NSE hours 9:15am–3:30pm Asia/Kolkata, weekdays. (No pre/after concept on retail NSE; we just show open/closed.)
  function updateMarketStatus() {
    const label = document.getElementById('market-label');
    const pill  = document.getElementById('market-status');
    if (!label || !pill) return;
    const r = window.UI?.getRegion?.() || { key: 'US', label: 'US', marketTimezone: 'America/New_York', marketOpen: { h: 9, m: 30 }, marketClose: { h: 16, m: 0 } };

    const now = new Date();
    const tz  = r.marketTimezone || 'America/New_York';
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour12: false,
      weekday: 'short', hour: '2-digit', minute: '2-digit',
    });
    const parts = fmt.formatToParts(now).reduce((o, p) => (o[p.type] = p.value, o), {});
    const day  = parts.weekday;
    const h    = parseInt(parts.hour, 10);
    const m    = parseInt(parts.minute, 10);
    const mins = h * 60 + m;
    const isWeekday = !['Sat', 'Sun'].includes(day);

    const openMins  = (r.marketOpen?.h  ?? 9)  * 60 + (r.marketOpen?.m  ?? 30);
    const closeMins = (r.marketClose?.h ?? 16) * 60 + (r.marketClose?.m ?? 0);

    const isOpen = isWeekday && mins >= openMins && mins < closeMins;

    // Pre/after-hours only meaningful on US — NSE doesn't have a retail equivalent
    const isPre  = (r.key === 'US') && isWeekday && mins >= 4 * 60     && mins < openMins;
    const isPost = (r.key === 'US') && isWeekday && mins >= closeMins  && mins < 20 * 60;

    // Short timezone label for the pill ("NY", "IST")
    const tzLabel = r.key === 'IN' ? 'IST' : 'NY';
    const timeStr = parts.hour + ':' + parts.minute;
    const market  = r.key === 'IN' ? 'NSE' : 'US';

    pill.classList.remove('open', 'closed');
    if (isOpen) {
      pill.classList.add('open');
      label.textContent = `${market} market OPEN · ${tzLabel} ${timeStr}`;
    } else if (isPre) {
      label.textContent = `Pre-market · ${tzLabel} ${timeStr}`;
    } else if (isPost) {
      label.textContent = `After-hours · ${tzLabel} ${timeStr}`;
    } else {
      pill.classList.add('closed');
      label.textContent = `${market} market CLOSED · ${tzLabel} ${timeStr}`;
    }
  }
  // Expose so the region toggle can re-trigger immediately
  window.updateMarketStatus = updateMarketStatus;

  // ---------- Boot ----------
  /* ============================================================
     Theme system — System / Dark / Light.
     "system" follows prefers-color-scheme and updates live as the
     OS theme changes; "dark" / "light" are explicit overrides.
     Persisted under store key 'theme'.
     ============================================================ */
  function applyTheme(mode) {
    const sys = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    const effective = (mode === 'system' || !mode) ? sys : mode;
    document.body.dataset.theme = effective;
  }
  async function initTheme() {
    const saved = await window.api.storeGet('theme', 'system');
    applyTheme(saved);
    // Re-apply when OS theme changes (only if user is on "system")
    const mql = window.matchMedia('(prefers-color-scheme: light)');
    mql.addEventListener('change', async () => {
      const cur = await window.api.storeGet('theme', 'system');
      if (cur === 'system') applyTheme('system');
    });
  }
  // Expose so Settings view can call it after the user picks a theme
  window.applyTheme = applyTheme;

  /* ============================================================
     First-launch onboarding modal — ask Name / Region / Theme.
     Persists answers and sets user.onboarded so it never re-shows.
     ============================================================ */
  function showOnboardingModal() {
    if (document.getElementById('onb-overlay')) return; // already showing
    const overlay = document.createElement('div');
    overlay.id = 'onb-overlay';
    overlay.className = 'onb-overlay';
    overlay.innerHTML = `
      <div class="onb-modal" role="dialog" aria-modal="true" aria-labelledby="onb-title">
        <div class="onb-head">
          <div class="onb-logo"><div class="brand-logo">SA</div></div>
          <h2 id="onb-title">Welcome to Stock Advisor Pro</h2>
          <div class="onb-sub">Three quick questions and you're in.</div>
        </div>

        <div class="onb-body">
          <label>What should we call you?</label>
          <input id="onb-name" type="text" placeholder="Your name" autocomplete="off" />

          <label style="margin-top:16px">Where do you trade?</label>
          <div class="onb-region-grid">
            <button type="button" class="onb-region active" data-region="US">
              <span class="flag">🇺🇸</span>
              <div><strong>United States</strong><span class="sub">NYSE · NASDAQ · USD</span></div>
            </button>
            <button type="button" class="onb-region" data-region="IN">
              <span class="flag">🇮🇳</span>
              <div><strong>India</strong><span class="sub">NSE · BSE · INR</span></div>
            </button>
          </div>

          <label style="margin-top:16px">Theme</label>
          <div class="onb-theme-grid">
            <button type="button" class="onb-theme active" data-theme="system">System</button>
            <button type="button" class="onb-theme" data-theme="dark">Dark</button>
            <button type="button" class="onb-theme" data-theme="light">Light</button>
          </div>
        </div>

        <div class="onb-foot">
          <div class="onb-disclaimer">For education only. Not financial advice.</div>
          <button class="btn" id="onb-go">Get started →</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    let chosenRegion = 'US';
    let chosenTheme  = 'system';
    overlay.querySelectorAll('.onb-region').forEach(btn => {
      btn.addEventListener('click', () => {
        chosenRegion = btn.dataset.region;
        overlay.querySelectorAll('.onb-region').forEach(b => b.classList.toggle('active', b === btn));
      });
    });
    overlay.querySelectorAll('.onb-theme').forEach(btn => {
      btn.addEventListener('click', () => {
        chosenTheme = btn.dataset.theme;
        overlay.querySelectorAll('.onb-theme').forEach(b => b.classList.toggle('active', b === btn));
        applyTheme(chosenTheme);
      });
    });
    overlay.querySelector('#onb-name').focus();

    overlay.querySelector('#onb-go').addEventListener('click', async () => {
      const name = (overlay.querySelector('#onb-name').value || '').trim() || 'trader';
      await window.api.storeSet('user.displayName', name);
      await window.api.storeSet('theme', chosenTheme);
      if (window.UI?.setRegion) await window.UI.setRegion(chosenRegion);
      await window.api.storeSet('user.onboarded', true);
      // Sync the topbar pill flag in case region changed
      const flag = document.getElementById('region-flag');
      const lbl  = document.getElementById('region-label');
      if (flag) flag.textContent = chosenRegion === 'IN' ? '🇮🇳' : '🇺🇸';
      if (lbl)  lbl.textContent = chosenRegion;
      // Smooth fade out
      overlay.classList.add('onb-leaving');
      setTimeout(() => overlay.remove(), 240);
      // Re-render the active view so the greeting picks up the new name
      navigate(state.currentView);
    });
  }
  window.showOnboardingModal = showOnboardingModal;

  /* ============================================================
     Auth gate — when Supabase is configured (baked-in or saved),
     require sign-in / sign-up before the app is usable. Acts as
     a full-screen modal that blocks all other UI until success.
     ============================================================ */
  window.showAuthGate = showAuthGate;
  function showAuthGate() {
    // Tear down any stale or animating-out gate first so a sign-out → re-show
    // sequence always lands on a fresh, fully-interactive overlay.
    document.querySelectorAll('#auth-gate, .auth-gate, .auth-gate-leaving').forEach(el => el.remove());
    const overlay = document.createElement('div');
    overlay.id = 'auth-gate';
    overlay.className = 'auth-gate';
    overlay.innerHTML = `
      <div class="auth-card">
        <div class="auth-head">
          <div class="brand-logo">SA</div>
          <h2>Stock Advisor Pro</h2>
          <div class="sub" id="auth-sub">Sign in to sync your portfolio across devices</div>
        </div>
        <div class="auth-tabs">
          <button class="auth-tab active" data-tab="signin">Sign in</button>
          <button class="auth-tab"        data-tab="signup">Create account</button>
        </div>
        <div class="auth-body">
          <label>Email</label>
          <input id="auth-email" type="email" placeholder="you@example.com" autocomplete="username" />
          <label style="margin-top:16px">Password</label>
          <input id="auth-pass" type="password" placeholder="••••••••" autocomplete="current-password" />
          <div class="sub auth-hint" id="auth-hint" style="margin-top:8px;font-size:var(--fs-1);line-height:var(--lh-1);min-height:18px"></div>
          <label class="auth-remember" style="display:flex;align-items:center;gap:8px;margin-top:16px;font-size:var(--fs-1);line-height:var(--lh-1);color:var(--text-2);cursor:pointer">
            <input type="checkbox" id="auth-remember">
            <span>Remember me on this device</span>
          </label>
          <button class="btn auth-submit" id="auth-submit" style="margin-top:16px;width:100%">Sign in</button>
          <div class="sub" style="margin-top:16px;text-align:center;font-size:var(--fs-1);line-height:var(--lh-1);color:var(--muted)">
            <a href="#" id="auth-forgot" style="color:var(--accent)">Forgot password?</a>
          </div>
        </div>
        <div class="auth-foot">
          For education only. Not financial advice.
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    let mode = 'signin';
    const submitBtn = overlay.querySelector('#auth-submit');
    const subEl     = overlay.querySelector('#auth-sub');
    const hintEl    = overlay.querySelector('#auth-hint');

    overlay.querySelectorAll('.auth-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        mode = tab.dataset.tab;
        overlay.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('active', t === tab));
        if (mode === 'signup') {
          submitBtn.textContent = 'Create account';
          subEl.textContent = 'Create your account — we\'ll sync your portfolio to the cloud';
        } else {
          submitBtn.textContent = 'Sign in';
          subEl.textContent = 'Sign in to sync your portfolio across devices';
        }
        hintEl.textContent = '';
        overlay.querySelector('#auth-email').focus();
      });
    });

    function setHint(text, color) {
      hintEl.textContent = text;
      hintEl.style.color = color === 'red'   ? 'var(--red-2)'
                         : color === 'green' ? 'var(--green-2)'
                         : color === 'amber' ? 'var(--amber, #ffb547)'
                         : 'var(--muted)';
    }

    // Pre-fill the Remember-me checkbox from the user's last choice (default: off)
    window.api.storeGet('auth.rememberMe', false).then((v) => {
      const cb = overlay.querySelector('#auth-remember');
      if (cb) cb.checked = !!v;
    }).catch(() => {});   // unreadable setting: leave the box unticked

    submitBtn.addEventListener('click', async () => {
      const email = (overlay.querySelector('#auth-email').value || '').trim();
      const pass  = overlay.querySelector('#auth-pass').value;
      const rememberMe = !!overlay.querySelector('#auth-remember')?.checked;
      // Persist the user's preference so the checkbox state survives across launches
      await window.api.storeSet('auth.rememberMe', rememberMe);
      if (!email || !pass) { setHint('Enter email and password.', 'red'); return; }
      if (mode === 'signup' && pass.length < 6) { setHint('Password must be at least 6 characters.', 'red'); return; }
      submitBtn.disabled = true;
      const orig = submitBtn.textContent;
      submitBtn.textContent = mode === 'signup' ? 'Creating account…' : 'Signing in…';
      setHint(mode === 'signup' ? 'Creating your account…' : 'Signing in…');
      // Shown while we wait out a waking Supabase project (502/503/504).
      const onRetry = (n, total, waitMs) => {
        setHint(
          `Cloud server is waking up — retrying in ${Math.round(waitMs / 1000)}s (attempt ${n} of ${total}). ` +
          'This happens the first time you sign in after the project was resumed.',
          'amber',
        );
        submitBtn.textContent = 'Waiting for server…';
      };
      try {
        if (mode === 'signup') {
          const r = await window.Cloud.signUp(email, pass, onRetry);
          if (r.needsConfirm) {
            setHint('Check your email to confirm. Then come back and sign in.', 'green');
            submitBtn.disabled = false;
            submitBtn.textContent = orig;
            return;
          }
        } else {
          await window.Cloud.signIn(email, pass, onRetry);
        }
        setHint('Signed in. Pulling your data…', 'green');
        await window.Cloud.autoSyncOnLogin().catch(() => {});
        // Start the auto-sync engine for this session
        window.Cloud.startAutoSync?.();
        // Tear down the gate; tell the rest of the app to proceed.
        overlay.classList.add('auth-gate-leaving');
        setTimeout(() => overlay.remove(), 220);
        // Refresh the topbar user menu with the new session
        if (typeof window.setupUserMenu === 'function') {
          window.setupUserMenu().catch(() => {});
        }
        // Continue normal app initialization
        await afterAuthInit();
      } catch (e) {
        setHint((mode === 'signup' ? 'Sign up failed: ' : 'Sign in failed: ') + e.message, 'red');
        submitBtn.disabled = false;
        submitBtn.textContent = orig;
      }
    });

    // Allow Enter to submit
    overlay.querySelector('#auth-pass').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitBtn.click();
    });

    overlay.querySelector('#auth-forgot').addEventListener('click', async (e) => {
      e.preventDefault();
      const link = overlay.querySelector('#auth-forgot');
      const email = (overlay.querySelector('#auth-email').value || '').trim();

      if (!email || !email.includes('@')) {
        setHint('Type your email address above first, then click "Forgot password?".', 'amber');
        overlay.querySelector('#auth-email').focus();
        return;
      }

      const original = link.textContent;
      link.textContent = 'Sending…';
      link.style.pointerEvents = 'none';
      try {
        await window.Cloud.resetPassword(email, (n, total, waitMs) => {
          setHint(`Cloud server is waking up — retrying in ${Math.round(waitMs / 1000)}s (attempt ${n} of ${total}).`, 'amber');
        });
        // Supabase returns 200 whether or not the account exists, so the
        // wording must not reveal which.
        setHint(`If an account exists for ${email}, a reset link is on its way. Check your inbox and spam folder.`, 'green');
      } catch (err) {
        setHint('Could not send the reset email: ' + (err?.message || err), 'red');
      } finally {
        link.textContent = original;
        link.style.pointerEvents = '';
      }
    });

    setTimeout(() => overlay.querySelector('#auth-email').focus(), 60);
  }

  async function afterAuthInit() {
    // First-launch onboarding (only after authentication)
    const onboarded = await window.api.storeGet('user.onboarded', false);
    if (!onboarded) setTimeout(() => showOnboardingModal(), 50);
    // Render the active view (or default dashboard)
    navigate(state.currentView || 'dashboard');
  }

  /* ============================================================
     Panic handlers — protection against the "I can't type in
     any input" bug caused by an orphaned modal overlay swallowing
     pointer + keyboard events.

     1. Escape always removes every known overlay class — cheapest
        possible "unstick the app" reset.
     2. The renderer listens for `window:show` from main (fired
        when the user surfaces the window from the tray) and
        explicitly hands focus back to the body, since Electron
        doesn't always do that automatically on Windows.
     ============================================================ */
  function panicCloseAllOverlays() {
    // NOTE: never include `.auth-gate` here — that overlay is intentionally
    // unbypassable. Same for `.onb-overlay` because dismissing it without
    // saving leaves the app in a half-onboarded state.
    const sels = [
      '.aq-overlay',                 // alert quick-add + portfolio quick-add
      '#portfolio-quick-modal',
      '#alert-quick-modal',
      '.glossary-popover',           // glossary tooltips
    ];
    let removed = 0;
    document.querySelectorAll(sels.join(',')).forEach((el) => {
      el.remove();
      removed++;
    });
    if (removed > 0 && typeof toast === 'function') toast(`Cleared ${removed} stuck overlay${removed === 1 ? '' : 's'}`, 'info');
    return removed;
  }
  // Global Escape panic key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') panicCloseAllOverlays();
  });
  window.panicCloseAllOverlays = panicCloseAllOverlays;

  // When the OS-level window is shown again (after tray-hide), restore
  // focus to the renderer's body so the next click on an input works.
  if (window.api?.onWindowShow) {
    window.api.onWindowShow(() => {
      // Auto-clear any stale overlays first (in case they outlived a hide)
      panicCloseAllOverlays();
      // Hand focus back so the next keystroke goes somewhere
      document.body.focus();
      // If a search box exists in the topbar, give it a hint of focus on
      // explicit show (so the user can immediately type to look up a ticker)
      const search = document.getElementById('global-search');
      if (search) search.removeAttribute('disabled');
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    // Theme: kick off before anything renders so the first paint matches
    initTheme();
    // Region: load saved preference (US/IN) so views can branch on it
    if (window.UI?.loadRegion) await window.UI.loadRegion();
    // Logo.dev token (if user pasted one in Settings, used as the first
    // logo-source choice for full ticker coverage)
    if (window.UI?.loadLogoDevToken) await window.UI.loadLogoDevToken();
    // One-time migration: lift data from legacy `portfolio` (flat) and
    // broken `portfolio.US` (dot collided with array) into `portfolio:US`.
    // Safe to call on every launch — guarded by a flag in the store.
    if (window.UI?.migrateRegionStorageOnce) {
      try { await window.UI.migrateRegionStorageOnce(); }
      catch (e) { console.warn('[migrate] failed:', e); }
    }

    // Daily DRIP check — looks at every region's portfolio for holdings
    // with `drip:true`, fetches any new dividends since the last check, and
    // applies them as fractional shares + cost-basis adjustments. Idempotent
    // (24h debounce + per-distribution dedupe), so it's safe to run on every
    // boot. Runs in the background — doesn't block the UI.
    setTimeout(async () => {
      if (!window.DRIP?.dailyCheck) return;
      try {
        const summaries = await window.DRIP.dailyCheck();
        if (summaries.length) {
          const total = summaries.reduce((s, x) => s + x.added, 0);
          const tickers = summaries.map(s => `${s.ticker} (+${s.added})`).join(', ');
          if (typeof toast === 'function') {
            toast(`DRIP: ${total} new reinvestment${total===1?'':'s'} applied — ${tickers}`, 'success');
          }
          console.log('[drip] daily check applied', summaries);
        } else {
          console.log('[drip] daily check — no new dividends');
        }
      } catch (e) {
        console.warn('[drip] daily check failed:', e);
      }
    }, 4000);
    // (onboarding is now triggered after successful auth — see afterAuthInit)
    // Sync the topbar region pill to current region + jumps to Settings on click
    function syncRegionPill() {
      const r = window.UI?.getRegion?.() || { key: 'US', flag: '🇺🇸' };
      const flag = document.getElementById('region-flag');
      const label = document.getElementById('region-label');
      if (flag)  flag.textContent  = r.flag || '';
      if (label) label.textContent = r.key  || '';
    }
    syncRegionPill();
    const regionPill = document.getElementById('region-pill');
    if (regionPill) regionPill.addEventListener('click', () => navigate('settings'));
    // Patch UI.setRegion to also resync the pill + market-hours indicator,
    // so switching regions instantly updates both without waiting for the
    // 30-second market-status poll.
    if (window.UI?.setRegion) {
      const origSet = window.UI.setRegion;
      window.UI.setRegion = async (k) => {
        await origSet(k);
        syncRegionPill();
        try { updateMarketStatus(); } catch {}
      };
    }

    // Top nav items
    document.querySelectorAll('.nav-item[data-view]').forEach((a) => {
      a.addEventListener('click', () => navigate(a.dataset.view));
    });
    // "More" dropdown items
    document.querySelectorAll('.nav-more-item[data-view]').forEach((a) => {
      a.addEventListener('click', () => navigate(a.dataset.view));
    });
    // "More" toggle button
    const moreBtn  = document.getElementById('nav-more-btn');
    const moreWrap = document.querySelector('.nav-more-wrap');
    if (moreBtn && moreWrap) {
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        moreWrap.classList.toggle('open');
      });
      // Click outside closes the dropdown
      document.addEventListener('click', (e) => {
        if (!moreWrap.contains(e.target)) moreWrap.classList.remove('open');
      });
      // Escape closes it
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') moreWrap.classList.remove('open');
      });
    }

    document.getElementById('refresh-btn').addEventListener('click', () => {
      state.cache.clear();
      navigate(state.currentView);
      toast('Refreshed', 'success');
    });

    // ---- News-alert notification clicks ----
    // When the user clicks a desktop notification for a major-news alert,
    // main.js fires `news-alerts:open` with the ticker + article. We jump
    // straight to the Alerts view so they can read the headline cards.
    if (window.api?.onNewsAlertOpen) {
      window.api.onNewsAlertOpen(({ ticker, article }) => {
        navigate('alerts');
        if (article?.link && window.api?.openExternal) {
          // Optional: also open the article in their default browser
          // window.api.openExternal(article.link);
        }
      });
    }

    // ---- Topbar user menu ----
    // Shows the user's initial + email + sign-out option. Hidden until
    // a successful cloud-auth login. Consolidates auth actions out of
    // Settings into a single, visible spot.
    setupUserMenu();
    setupSearch();
    updateMarketStatus();
    setInterval(updateMarketStatus, 30_000);

    // ---- Auth gate ----
    // If Supabase is configured we always show the auth gate on launch UNLESS
    // the user previously checked "Remember me on this device" AND a valid
    // session is available. This is the security default users expect from
    // banking / fintech apps: re-enter your credentials each time, unless you
    // explicitly opt in to staying signed in on a trusted device.
    let authedOrSkipped = false;
    if (window.Cloud && await window.Cloud.isConfigured()) {
      const rememberMe = await window.api.storeGet('auth.rememberMe', false).catch(() => false);
      const sess = rememberMe
        ? await window.Cloud.getSession().catch(() => null)
        : null;
      if (!sess) {
        // If Remember-me wasn't checked we deliberately discard any saved
        // session so the next launch is a clean sign-in. (The DB-side data
        // stays intact — only the local session token is wiped.)
        if (!rememberMe) {
          await window.Cloud.signOut?.().catch(() => {});
        }
        showAuthGate();
        return; // afterAuthInit() will run navigate() once auth succeeds
      }
      authedOrSkipped = true;
      // Show the user menu in the topbar now that we're signed in
      if (typeof window.setupUserMenu === 'function') {
        window.setupUserMenu().catch(() => {});
      }
      // Kick off auto-sync — debounced push after writes + 5-min pull.
      // Idempotent, safe to call multiple times.
      window.Cloud?.startAutoSync?.();
      // First run on launch: auto-sync any pending changes from before
      // (in case the previous session crashed before the last debounced
      // push could fire).
      window.Cloud?.syncNow?.().catch(() => {});
    } else {
      // No Supabase configured at all — fall through to local-only mode.
      // (config.js wasn't filled in. Useful for dev / single-machine use.)
      authedOrSkipped = true;
    }

    if (authedOrSkipped) {
      // Run onboarding if not yet done, then navigate
      const onboarded = await window.api.storeGet('user.onboarded', false);
      if (!onboarded) setTimeout(() => showOnboardingModal(), 50);
      navigate('dashboard');
    }
  });

  window.VIEW_META = VIEW_META;
})();
