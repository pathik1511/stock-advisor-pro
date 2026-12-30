/* ==========================================================
   Stock Advisor Pro — fintech UI helpers
   ----------------------------------------------------------
   Three pieces of polish glue used across the app:

     1. Sparkline   — tiny inline SVG line chart, takes an array
                      of prices and renders 80x24 of green-or-red
                      depending on first vs last value.
     2. TickerLogo  — branded logo for any US-listed ticker, with
                      a graceful colored-letter fallback.
     3. AnimNumber  — requestAnimationFrame count-up from 0 to a
                      target value with cubic-out easing.

   Exposed as window.UI.{sparkline, tickerLogo, animNumber}.
   ========================================================== */
(function () {
  'use strict';

  // ---------- Sparkline (SVG) ----------
  /**
   * Render a tiny SVG sparkline from a price array.
   * @param {number[]} prices  - chronological closes (oldest first)
   * @param {object}   opts    - { width, height, stroke }
   * @returns {string}         - SVG markup ready for innerHTML
   */
  function sparkline(prices, opts = {}) {
    const w = opts.width  || 80;
    const h = opts.height || 24;
    const valid = (prices || []).filter((p) => p != null && Number.isFinite(p));
    if (valid.length < 2) {
      return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
        <line x1="0" y1="${h/2}" x2="${w}" y2="${h/2}" stroke="rgba(255,255,255,0.15)" stroke-width="1"/>
      </svg>`;
    }
    const min = Math.min(...valid);
    const max = Math.max(...valid);
    const range = max - min || 1;
    const stepX = w / (valid.length - 1);
    const points = valid.map((p, i) => {
      const x = (i * stepX).toFixed(1);
      const y = (h - 2 - ((p - min) / range) * (h - 4)).toFixed(1);
      return `${x},${y}`;
    }).join(' ');

    const up = valid[valid.length - 1] >= valid[0];
    const stroke = opts.stroke || (up ? '#00d09c' : '#ff5470');
    const fill   = up ? 'rgba(0,208,156,0.18)' : 'rgba(255,84,112,0.18)';

    // Build a closed area path for the soft fill underneath
    const areaPoints = `0,${h} ${points} ${w},${h}`;

    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" style="display:block">
      <polygon points="${areaPoints}" fill="${fill}"/>
      <polyline points="${points}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
    </svg>`;
  }

  // ---------- Ticker logo ----------
  // financialmodelingprep serves a free no-key image endpoint at
  // /image-stock/<SYMBOL>.png that covers most US-listed tickers. When it
  // 404s (small caps, ETFs, futures, crypto), we fall back to a colored
  // circle with the first 1–2 letters of the symbol — the same pattern
  // Robinhood uses when it has no brand asset for an instrument.
  const _logoCache = new Map(); // symbol -> 'ok' | 'fail'

  // Deterministic palette — same ticker always gets the same color so they
  // feel "branded" even without a real logo.
  const _LOGO_PALETTE = [
    ['#00d4ff', '#5b8cff'],
    ['#a855f7', '#ec4899'],
    ['#00d09c', '#0ea5e9'],
    ['#fbbf24', '#fb923c'],
    ['#f43f5e', '#e11d48'],
    ['#22c55e', '#10b981'],
    ['#8b5cf6', '#6366f1'],
    ['#06b6d4', '#3b82f6'],
  ];

  function _hash(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function _fallbackLogo(symbol, size) {
    const sym = (symbol || '?').toUpperCase();
    const letters = sym.slice(0, 2);
    const palette = _LOGO_PALETTE[_hash(sym) % _LOGO_PALETTE.length];
    return `<div class="ticker-logo ticker-logo-fallback"
      style="width:${size}px;height:${size}px;background:linear-gradient(135deg, ${palette[0]}, ${palette[1]})">
      <span>${letters}</span>
    </div>`;
  }

  /**
   * Returns HTML for a ticker logo. Tries multiple free brand image sources
   * in chain — first hit wins, last falls through to the colored letter
   * circle. Indian / foreign tickers have their `.NS` / `.BO` suffix stripped
   * before lookup since the image services don't index by suffix.
   *
   * Optional Logo.dev token (in store key 'logodev.token') is preferred when
   * present — free tier gives full ticker coverage at logo.dev.
   *
   * @param {string} symbol
   * @param {number} size  - pixel size, default 28
   */
  function tickerLogo(symbol, size = 28) {
    const sym = (symbol || '').toUpperCase().trim();
    if (!sym) return _fallbackLogo('?', size);
    if (_logoCache.get(sym) === 'fail') return _fallbackLogo(sym, size);

    // Strip exchange suffix for image lookup (image APIs are indexed by base
    // ticker, not by exchange suffix).
    //   RELIANCE.NS  → RELIANCE
    //   TCS.NS       → TCS
    //   BTC-USD      → BTC
    //   GC=F         → GC
    const baseSymbol = sym
      .replace(/\.(NS|BO|TO|HK|L|AX|SI)$/i, '')
      .replace(/-USD$/i, '')
      .replace(/=F$/i, '');

    // Build the source chain. The first that loads wins; if all 404, we fall
    // through to the colored letter fallback.
    const sources = [];
    // 1. Logo.dev (if user pasted a token in Settings — full coverage)
    const lv = _logoDevToken;
    if (lv) {
      sources.push(`https://img.logo.dev/ticker/${encodeURIComponent(sym)}?token=${encodeURIComponent(lv)}&format=png&size=128`);
      if (baseSymbol !== sym) sources.push(`https://img.logo.dev/ticker/${encodeURIComponent(baseSymbol)}?token=${encodeURIComponent(lv)}&format=png&size=128`);
    }
    // 2. financialmodelingprep — free, no key, ~40% US coverage
    sources.push(`https://financialmodelingprep.com/image-stock/${encodeURIComponent(sym)}.png`);
    if (baseSymbol !== sym) sources.push(`https://financialmodelingprep.com/image-stock/${encodeURIComponent(baseSymbol)}.png`);
    // 3. assets-netstorage (alternate FMP CDN — sometimes has tickers FMP main misses)
    sources.push(`https://assets-netstorage.groww.in/intl-stocks/logos/${encodeURIComponent(baseSymbol)}.png`);
    // 4. eodhd-style logo path (good Indian coverage)
    if (baseSymbol !== sym && /\.(NS|BO)$/i.test(sym)) {
      sources.push(`https://eodhistoricaldata.com/img/logos/India/${encodeURIComponent(baseSymbol)}.png`);
    }

    const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return `<div class="ticker-logo" style="width:${size}px;height:${size}px">
      <img src="${attr(sources[0])}" alt="${attr(sym)}" loading="lazy" data-logo="${attr(sym)}" data-logo-size="${size}"
           data-logo-next="${attr(sources.slice(1).join(' '))}"
           onload="this.parentElement.classList.add('loaded')" />
    </div>`;
  }

  // One listener walks every failed logo through its remaining sources, then
  // swaps in the letter badge. (This used to be nested inline onerror code,
  // whose quotes broke after the first level.) `error` doesn't bubble, so
  // listen in the capture phase.
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!img?.dataset?.logo) return;
    const [next, ...rest] = (img.dataset.logoNext || '').split(' ').filter(Boolean);
    if (next) {
      img.dataset.logoNext = rest.join(' ');
      img.src = next;
    } else {
      _markLogoFail(img.dataset.logo);
      if (img.parentElement) img.parentElement.outerHTML = _fallbackLogo(img.dataset.logo, Number(img.dataset.logoSize) || 28);
    }
  }, true);

  // Cache the Logo.dev token after Settings sets it (so we don't hit electron-store
  // on every logo render). Loaded by app.js after the store is ready.
  let _logoDevToken = null;
  function setLogoDevToken(token) { _logoDevToken = (token || '').trim() || null; }
  async function loadLogoDevToken() {
    if (!window.api?.storeGet) return;
    const t = await window.api.storeGet('logodev.token', '');
    _logoDevToken = (t || '').trim() || null;
  }

  function _markLogoFail(sym) { _logoCache.set(sym, 'fail'); }

  // ---------- Animated number counter ----------
  /**
   * Count from 0 (or current shown value) up to `target` over `duration` ms.
   * @param {HTMLElement} el
   * @param {number}      target
   * @param {object}      opts  { duration, formatter, from }
   */
  function animNumber(el, target, opts = {}) {
    if (!el || !Number.isFinite(target)) return;
    const duration  = opts.duration  || 800;
    const formatter = opts.formatter || ((v) => v.toLocaleString(undefined, { maximumFractionDigits: 0 }));
    const from      = Number.isFinite(opts.from) ? opts.from : 0;
    const start     = performance.now();

    function frame(now) {
      const t = Math.min(1, (now - start) / duration);
      // cubic-out easing — feels snappy at the start, settles smoothly
      const eased = 1 - Math.pow(1 - t, 3);
      const value = from + (target - from) * eased;
      el.textContent = formatter(value);
      if (t < 1) requestAnimationFrame(frame);
      else el.textContent = formatter(target);
    }
    requestAnimationFrame(frame);
  }

  // ---------- Bulk historical loader for sparklines ----------
  // Fetches closes for each symbol over the last `days`, caches per window.
  // Used by views that render many sparklines so we don't hammer Yahoo.
  const _histCache = new Map(); // 'AAPL|31' -> { ts, prices }
  async function loadSparklineHistory(symbols, opts = {}) {
    const ttlMs = opts.ttlMs || 15 * 60_000;
    const days  = opts.days  || 30;
    const need = [];
    const now = Date.now();
    for (const s of symbols) {
      const cached = _histCache.get(`${s}|${days}`);
      if (cached && (now - cached.ts) < ttlMs) continue;
      need.push(s);
    }
    if (need.length && window.api?.historical) {
      const period1 = new Date(now - days * 24 * 3600 * 1000);
      const period2 = new Date(now);
      // Concurrency is bounded by main process's runBatch (6); we just await all
      const results = await Promise.all(
        need.map((s) =>
          window.api.historical(s, { period1, period2, interval: days > 800 ? '1wk' : '1d' })
            .catch(() => [])
        )
      );
      for (let i = 0; i < need.length; i++) {
        const rows = Array.isArray(results[i]) ? results[i] : (results[i]?.quotes || []);
        const prices = rows
          .map(r => (r.close != null && Number.isFinite(r.close)) ? r.close : null)
          .filter(p => p != null);
        if (prices.length) _histCache.set(`${need[i]}|${days}`, { ts: now, prices });   // retry misses
      }
    }
    const out = {};
    for (const s of symbols) out[s] = (_histCache.get(`${s}|${days}`) || { prices: [] }).prices;
    return out;
  }

  // ---------- Greeting ----------
  function greeting(name = '') {
    const h = new Date().getHours();
    let when = 'Hi';
    if (h < 5)       when = 'Up late';
    else if (h < 12) when = 'Good morning';
    else if (h < 18) when = 'Good afternoon';
    else             when = 'Good evening';
    return name ? `${when}, ${name}` : when;
  }

  // ---------- Skeleton loader builder ----------
  /**
   * Builds skeleton placeholder HTML shaped like the final content. Use during
   * loading to give a "real app" feel instead of a generic spinner.
   *
   * Variants:
   *   skeleton('rows', { count: 5, height: 56 })       — table rows
   *   skeleton('card', { rows: 3 })                    — a card with text rows
   *   skeleton('hero')                                 — hero number block
   *   skeleton('chart', { height: 360 })               — chart placeholder
   *   skeleton('news', { count: 3 })                   — news article cards
   */
  function skeleton(variant, opts = {}) {
    if (variant === 'rows') {
      const count = opts.count || 5;
      const h = opts.height || 56;
      let out = '<div class="sk-list">';
      for (let i = 0; i < count; i++) {
        out += `<div class="sk-row" style="height:${h}px;animation-delay:${i * 60}ms">
          <div class="skeleton sk-circle"></div>
          <div class="sk-row-text">
            <div class="skeleton sk-line" style="width:${50 + (i * 7) % 30}%"></div>
            <div class="skeleton sk-line short" style="width:${30 + (i * 11) % 25}%"></div>
          </div>
          <div class="skeleton" style="width:80px;height:24px"></div>
          <div class="skeleton" style="width:60px;height:18px"></div>
        </div>`;
      }
      return out + '</div>';
    }
    if (variant === 'card') {
      const rows = opts.rows || 3;
      let out = '<div class="sk-card">';
      out += '<div class="skeleton sk-line" style="width:30%;height:14px"></div>';
      out += '<div class="skeleton sk-line" style="width:55%;height:28px;margin-top:8px"></div>';
      for (let i = 0; i < rows; i++) {
        out += `<div class="skeleton sk-line" style="width:${85 - i * 12}%;height:11px;margin-top:${i ? 8 : 16}px;animation-delay:${i * 50}ms"></div>`;
      }
      return out + '</div>';
    }
    if (variant === 'hero') {
      return `<div class="sk-card" style="background:linear-gradient(180deg,#0d1428,#0a0f1f);padding:24px 32px;border-radius:16px;border:1px solid rgba(255,255,255,0.08)">
        <div class="skeleton sk-line" style="width:120px;height:11px"></div>
        <div class="skeleton sk-line" style="width:200px;height:38px;margin-top:16px"></div>
        <div class="skeleton sk-line" style="width:160px;height:14px;margin-top:8px"></div>
      </div>`;
    }
    if (variant === 'chart') {
      const h = opts.height || 320;
      return `<div class="skeleton" style="width:100%;height:${h}px;border-radius:16px"></div>`;
    }
    if (variant === 'news') {
      const count = opts.count || 3;
      let out = '<div class="sk-list">';
      for (let i = 0; i < count; i++) {
        out += `<div class="sk-news" style="animation-delay:${i * 80}ms">
          <div class="skeleton sk-line" style="width:80px;height:18px;border-radius:999px"></div>
          <div class="skeleton sk-line" style="width:90%;height:16px;margin-top:8px"></div>
          <div class="skeleton sk-line" style="width:80%;height:11px;margin-top:8px"></div>
          <div class="skeleton sk-line" style="width:60%;height:11px;margin-top:8px"></div>
        </div>`;
      }
      return out + '</div>';
    }
    return `<div class="skeleton" style="width:${opts.width || '100%'};height:${opts.height || 32}px"></div>`;
  }

  // ---------- Region (USA / India) ----------
  // Each region defines its currency symbol, default-watchlist tickers, screener
  // exchange filters (passed to main process yf:screener), market-hours window,
  // and a hint string for the news search query.
  const REGIONS = {
    US: {
      key: 'US',
      label: 'United States',
      flag: '🇺🇸',
      currency: 'USD',
      currencySymbol: '$',
      currencyLocale: 'en-US',
      defaultIndex: 'SPY',
      indices: [
        { s: 'SPY',  n: 'S&P 500 ETF' },
        { s: 'QQQ',  n: 'NASDAQ 100 ETF' },
        { s: 'DIA',  n: 'Dow Jones ETF' },
        { s: 'IWM',  n: 'Russell 2000 ETF' },
        { s: '^VIX', n: 'VIX Volatility' },
      ],
      sampleTickers: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL'],
      screenerArgs: { region: 'us', exchanges: ['NMS', 'NYQ', 'NCM', 'NGM', 'PCX', 'ASE'] },
      newsRegion: 'US',
      newsLang: 'en-US',
      marketTimezone: 'America/New_York',
      marketOpen: { h: 9, m: 30 },
      marketClose: { h: 16, m: 0 },
    },
    IN: {
      key: 'IN',
      label: 'India',
      flag: '🇮🇳',
      currency: 'INR',
      currencySymbol: '₹',
      currencyLocale: 'en-IN',
      defaultIndex: '^NSEI',
      indices: [
        { s: '^NSEI',  n: 'Nifty 50' },
        { s: '^BSESN', n: 'Sensex' },
        { s: 'NIFTYBEES.NS', n: 'Nifty 50 ETF' },
        { s: 'BANKBEES.NS',  n: 'Nifty Bank ETF' },
        { s: '^INDIAVIX',    n: 'India VIX' },
      ],
      sampleTickers: ['RELIANCE.NS', 'TCS.NS', 'INFY.NS', 'HDFCBANK.NS', 'ICICIBANK.NS'],
      screenerArgs: { region: 'in', exchanges: ['NSI', 'BSE'] },
      newsRegion: 'IN',
      newsLang: 'en-IN',
      marketTimezone: 'Asia/Kolkata',
      marketOpen: { h: 9, m: 15 },
      marketClose: { h: 15, m: 30 },
    },
    CA: {
      key: 'CA',
      label: 'Canada',
      flag: '🇨🇦',
      currency: 'CAD',
      currencySymbol: 'C$',
      currencyLocale: 'en-CA',
      defaultIndex: '^GSPTSE',
      indices: [
        { s: '^GSPTSE', n: 'S&P/TSX Composite' },
        { s: 'XIC.TO',  n: 'iShares S&P/TSX Capped Composite ETF' },
        { s: 'XIU.TO',  n: 'iShares S&P/TSX 60 Index ETF' },
        { s: 'VFV.TO',  n: 'Vanguard S&P 500 (CAD)' },
        { s: 'XEQT.TO', n: 'iShares All-Equity ETF Portfolio' },
      ],
      sampleTickers: ['RY.TO', 'TD.TO', 'BNS.TO', 'ENB.TO', 'SHOP.TO'],
      screenerArgs: { region: 'ca', exchanges: ['TOR', 'VAN', 'CVE'] },
      newsRegion: 'CA',
      newsLang: 'en-CA',
      // TSX runs on Eastern time (same as NYSE), 9:30am – 4:00pm ET
      marketTimezone: 'America/Toronto',
      marketOpen: { h: 9, m: 30 },
      marketClose: { h: 16, m: 0 },
    },
  };

  let _activeRegion = 'US';

  async function loadRegion() {
    if (!window.api?.storeGet) return REGIONS.US;
    const k = await window.api.storeGet('region', 'US');
    _activeRegion = REGIONS[k] ? k : 'US';
    document.body.dataset.region = _activeRegion;
    return REGIONS[_activeRegion];
  }
  function getRegion()      { return REGIONS[_activeRegion] || REGIONS.US; }
  async function setRegion(key) {
    if (!REGIONS[key]) return;
    _activeRegion = key;
    document.body.dataset.region = key;
    if (window.api?.storeSet) await window.api.storeSet('region', key);
  }

  /**
   * Region-scoped store helpers.
   *
   * IMPORTANT — key separator: we use `:` not `.` because electron-store
   * (via dot-prop) treats `.` as nested object access. With a flat array
   * already at `portfolio`, writing to `portfolio.US` would try to set a
   * `.US` property on the array — JSON.stringify silently drops that on
   * serialize, and the data is lost on disk. `:` is treated as a literal
   * key character, no nesting, no collision.
   */
  function _regKey(base) {
    return `${base}:${getRegion().key}`;
  }

  async function regionStoreGet(base, def) {
    const v = await window.api.storeGet(_regKey(base), undefined);
    if (v !== undefined && v !== null) return v;
    return def === undefined ? null : def;
  }
  async function regionStoreSet(base, value) {
    return window.api.storeSet(_regKey(base), value);
  }

  /**
   * One-time migration of pre-colon storage layout.
   *
   * Lifts data from legacy keys into the new colon-separated region keys.
   * Sources checked in order:
   *   1. `<base>` (flat array, from very early builds before region split)
   *   2. `<base>.<REGION>` (an earlier broken attempt — the dot was treated
   *      as nesting, so this might have stored as either an array or
   *      `{US: [...]}` depending on the user's history).
   *
   * After migration the legacy keys are deleted so they can never be the
   * source of truth again. Idempotent — safe to call on every app launch.
   */
  async function migrateRegionStorageOnce() {
    const flag = await window.api.storeGet('storage:migratedToColon', false);
    if (flag) return;

    for (const base of ['portfolio', 'watchlist', 'dashboard.inputs']) {
      for (const region of ['US', 'IN']) {
        const newKey = `${base}:${region}`;
        const dotKey = `${base}.${region}`;
        const cur = await window.api.storeGet(newKey, undefined);
        if (cur !== undefined && cur !== null) continue; // already migrated

        // Try the dot-key path first (might have data, might not)
        let legacyVal = await window.api.storeGet(dotKey, undefined);
        // Fallback to the very-old flat key — only counts as a US source
        if ((legacyVal === undefined || legacyVal === null) && region === 'US') {
          legacyVal = await window.api.storeGet(base, undefined);
        }
        // Some users saw nested-object damage like { US: [...] } stored under
        // the flat key — handle that shape too.
        if (legacyVal && !Array.isArray(legacyVal) && typeof legacyVal === 'object' && Array.isArray(legacyVal[region])) {
          legacyVal = legacyVal[region];
        }
        if (Array.isArray(legacyVal) && legacyVal.length > 0) {
          await window.api.storeSet(newKey, legacyVal);
          console.log(`[migrate] ${dotKey || base} → ${newKey} (${legacyVal.length} entries)`);
        }
      }
      // After migrating both regions, delete the dotted legacy keys for cleanliness.
      // Keep the very-old flat key around as a safety belt; users can wipe it
      // via the diagnostics panel later if they want.
      try {
        await window.api.storeDelete(`${base}.US`);
        await window.api.storeDelete(`${base}.IN`);
      } catch {}
    }
    await window.api.storeSet('storage:migratedToColon', true);
    console.log('[migrate] storage migration complete');
  }

  /**
   * Region-aware currency formatter. Used as a drop-in replacement for the
   * old fmt.usd helper — automatically renders ₹ vs $ depending on region.
   */
  function fmtMoney(n, decimals) {
    const r = getRegion();
    if (n == null || !Number.isFinite(n)) return '—';
    const opts = {
      style: 'currency',
      currency: r.currency,
      maximumFractionDigits: decimals == null ? 2 : decimals,
      minimumFractionDigits: decimals == null ? 2 : decimals,
    };
    try {
      return new Intl.NumberFormat(r.currencyLocale, opts).format(n);
    } catch {
      return r.currencySymbol + Number(n).toFixed(decimals == null ? 2 : decimals);
    }
  }

  // ---------- Public API ----------
  window.UI = {
    sparkline,
    tickerLogo,
    animNumber,
    loadSparklineHistory,
    greeting,
    skeleton,
    REGIONS,
    loadRegion,
    getRegion,
    setRegion,
    regionStoreGet,
    regionStoreSet,
    migrateRegionStorageOnce,
    setLogoDevToken,
    loadLogoDevToken,
    fmtMoney,
    _markLogoFail,
  };
})();
