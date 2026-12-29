/**
 * Stock Advisor Pro — Electron main process
 * Creates the window, exposes IPC for:
 *   - Yahoo Finance REST endpoints (historical / fundamentals / search / news / trending)
 *   - Finnhub WebSocket (real-time price streaming)
 *   - electron-store (persistent storage)
 */
const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, Notification, nativeImage, screen, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
// Auto-updater is optional — wrapped in try/catch so the app still works in
// dev mode (where it's not installed) and on machines without network access.
let autoUpdater = null;
try {
  autoUpdater = require('electron-updater').autoUpdater;
} catch (e) {
  console.warn('[updater] electron-updater not installed — auto-update disabled');
}

/* ============================================================
   Single-instance lock
   ------------------------------------------------------------
   Electron apps spawn a fresh OS process on every launch by
   default, which is exactly what produces "multiple instances
   in the taskbar" once auto-start + manual launches mix. Here
   we ask Chromium for an exclusive lock; the first process
   wins and stays alive, every later process gets `false`,
   exits silently, and pings the original via 'second-instance'
   so we can bring its window to front instead of starting
   another copy of the alert monitor.

   Must run BEFORE app.whenReady() — that's why this block sits
   at the very top of main.js, ahead of all other setup.
   ============================================================ */
if (!app.requestSingleInstanceLock()) {
  // We're the second (or third…) instance — bail out immediately.
  // Use app.exit (sync) instead of app.quit (async) so the rest of
  // this file never runs.
  app.exit(0);
}
// Forward second-instance launches to the running window.
app.on('second-instance', (_event, commandLine /*, workingDirectory */) => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
    // If launched with --hidden via auto-start, the second-instance call
    // (a manual click on the desktop shortcut) almost certainly means the
    // user wants the window — so we always show it here regardless of flags.
  }
});

/* ============================================================
   Yahoo Finance — direct REST access
   ------------------------------------------------------------
   yahoo-finance2 v2.14 only exposes `quote` + `autoc` on its
   instance and its crumb flow gets 429-throttled. We bypass the
   wrapper entirely and call Yahoo's public endpoints directly:

     v7  quote          (rate-limited, needs crumb; we avoid it)
     v8  chart          (no crumb — our primary source)
     v10 quoteSummary   (crumb, with graceful chart fallback)
     v1  search         (no crumb)
     v1  trending       (no crumb)

   All responses are normalized into the shapes the renderer
   already expects so no view code changes are required.
   ============================================================ */
const YF_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';
const YF_HOST = 'https://query1.finance.yahoo.com';

async function yFetch(url) {
  const r = await fetch(url, {
    headers: {
      'User-Agent': YF_UA,
      'Accept': 'application/json,text/plain,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
  if (!r.ok) {
    const err = new Error('Yahoo ' + r.status + ' ' + r.statusText);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

/* ------------------------------------------------------------
   Yahoo crumb / cookie jar
   ------------------------------------------------------------
   The v10 `quoteSummary` endpoint requires an authenticated
   crumb string and the matching session cookies (Yahoo tightened
   this in 2024–25 — previously crumbless calls returned 200, now
   they return 401 Unauthorized).

   Flow:
     1. Hit fc.yahoo.com to collect session cookies (A1, A3, B, …)
     2. GET query2/v1/test/getcrumb with those cookies → crumb text
     3. Attach `&crumb=…` + Cookie header to every quoteSummary call
     4. On 401, assume crumb/cookie expired, refresh once, retry

   The crumb is cached for the life of the process and refreshed
   on demand, so we pay the two handshake calls at most once per
   app launch (or after an expiry).
   ------------------------------------------------------------ */
let _yfCookie = '';
let _yfCrumb  = '';
let _yfCrumbPromise = null;
let _yfCrumbWarned = false;

function _extractSetCookies(res) {
  if (!res || !res.headers) return [];
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const one = res.headers.get('set-cookie');
  return one ? [one] : [];
}

async function _collectCookies(url) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': YF_UA, 'Accept': '*/*', 'Accept-Language': 'en-US,en;q=0.9' },
      redirect: 'follow',
    });
    return _extractSetCookies(res)
      .map((s) => (s || '').split(';')[0].trim())
      .filter(Boolean);
  } catch { return []; }
}

async function _initYfCrumb() {
  // Two-step cookie priming — fc.yahoo.com is fastest, finance.yahoo.com is the fallback
  let cookies = await _collectCookies('https://fc.yahoo.com/');
  if (!cookies.length) cookies = await _collectCookies('https://finance.yahoo.com/');
  _yfCookie = cookies.join('; ');
  const crumbRes = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
    headers: {
      'User-Agent': YF_UA,
      'Accept': 'text/plain,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cookie': _yfCookie,
    },
  });
  if (!crumbRes.ok) {
    const err = new Error('crumb ' + crumbRes.status + ' ' + crumbRes.statusText);
    err.status = crumbRes.status;
    throw err;
  }
  const crumb = (await crumbRes.text()).trim();
  if (!crumb) throw new Error('Yahoo returned empty crumb');
  _yfCrumb = crumb;
  console.log('[yahoo] authenticated crumb acquired');
  return crumb;
}

async function getYfCrumb(force = false) {
  if (force) { _yfCrumb = ''; _yfCookie = ''; _yfCrumbPromise = null; }
  if (_yfCrumb) return _yfCrumb;
  if (!_yfCrumbPromise) {
    _yfCrumbPromise = _initYfCrumb().catch((e) => {
      _yfCrumbPromise = null;
      throw e;
    });
  }
  return _yfCrumbPromise;
}

// Authenticated variant of yFetch — pass a builder that receives the crumb
// and returns the final URL. Auto-refreshes crumb once on 401.
async function yFetchAuthed(buildUrl, { retry = true } = {}) {
  const crumb = await getYfCrumb();
  const url = buildUrl(crumb);
  const r = await fetch(url, {
    headers: {
      'User-Agent': YF_UA,
      'Accept': 'application/json,text/plain,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cookie': _yfCookie,
      'Referer': 'https://finance.yahoo.com/',
      'Origin':  'https://finance.yahoo.com',
    },
  });
  if (r.status === 401 && retry) {
    await getYfCrumb(true).catch(() => {}); // refresh once
    return yFetchAuthed(buildUrl, { retry: false });
  }
  if (!r.ok) {
    const err = new Error('Yahoo ' + r.status + ' ' + r.statusText);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

// POST variant for Yahoo's `v1/finance/screener` — same crumb/cookie flow,
// but the filter query goes in the JSON body. Used to pull a slice of the
// US equity universe filtered by market cap, sector, etc.
async function yFetchAuthedPost(buildUrl, body, { retry = true } = {}) {
  const crumb = await getYfCrumb();
  const url = buildUrl(crumb);
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'User-Agent': YF_UA,
      'Accept': 'application/json,text/plain,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Content-Type': 'application/json',
      'Cookie': _yfCookie,
      'Referer': 'https://finance.yahoo.com/',
      'Origin':  'https://finance.yahoo.com',
    },
    body: JSON.stringify(body),
  });
  if (r.status === 401 && retry) {
    await getYfCrumb(true).catch(() => {});
    return yFetchAuthedPost(buildUrl, body, { retry: false });
  }
  if (!r.ok) {
    const err = new Error('Yahoo ' + r.status + ' ' + r.statusText);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

// 404 from Yahoo just means "symbol not found" — don't treat as a real error.
function logYfError(tag, symbol, e) {
  if (e?.status === 404) {
    console.warn(`[${tag}] Symbol not found on Yahoo:`, symbol);
  } else {
    console.error(`[${tag}]`, symbol, e?.message || e);
  }
}

// Bounded-concurrency batch runner so we don't hammer Yahoo
async function runBatch(items, worker, concurrency = 6) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      try { results[i] = await worker(items[i]); }
      catch (e) { results[i] = { symbol: items[i], error: e.message }; }
    }
  });
  await Promise.all(runners);
  return results;
}

// Derive a yahoo-finance2-style quote from the v8/chart meta block.
// Returns the exact shape the renderer already reads (regularMarketPrice,
// regularMarketChangePercent, fiftyTwoWeekHigh/Low, etc.).
async function yQuoteFromChart(symbol) {
  const url = `${YF_HOST}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d&includePrePost=false`;
  const json = await yFetch(url);
  const res = json?.chart?.result?.[0];
  if (!res?.meta) throw new Error('No chart data for ' + symbol);
  const m = res.meta;
  const price = m.regularMarketPrice;
  const prev = m.chartPreviousClose ?? m.previousClose;
  const change = (price != null && prev != null) ? (price - prev) : null;
  const changePct = (price != null && prev) ? ((price - prev) / prev) * 100 : null;
  return {
    symbol: m.symbol,
    shortName: m.shortName || m.symbol,
    longName: m.longName || m.shortName || m.symbol,
    regularMarketPrice: price,
    regularMarketPreviousClose: prev,
    regularMarketChange: change,
    regularMarketChangePercent: changePct,
    regularMarketOpen: m.regularMarketOpen,
    regularMarketDayHigh: m.regularMarketDayHigh,
    regularMarketDayLow: m.regularMarketDayLow,
    regularMarketVolume: m.regularMarketVolume,
    fiftyTwoWeekHigh: m.fiftyTwoWeekHigh,
    fiftyTwoWeekLow: m.fiftyTwoWeekLow,
    currency: m.currency,
    exchange: m.exchangeName,
    fullExchangeName: m.fullExchangeName || m.exchangeName,
    marketState: m.marketState,
    exchangeTimezoneName: m.exchangeTimezoneName,
    priceHint: m.priceHint,
  };
}

// Convert a v8/chart response into an array of OHLCV rows with JS Dates.
function chartToRows(json) {
  const res = json?.chart?.result?.[0];
  if (!res) return [];
  const ts = res.timestamp || [];
  const q = res.indicators?.quote?.[0] || {};
  const adj = res.indicators?.adjclose?.[0]?.adjclose || [];
  const rows = [];
  for (let i = 0; i < ts.length; i++) {
    const c = q.close?.[i];
    if (c == null) continue; // skip holiday/halted rows
    rows.push({
      date: new Date(ts[i] * 1000),
      open: q.open?.[i] ?? null,
      high: q.high?.[i] ?? null,
      low: q.low?.[i] ?? null,
      close: c,
      adjClose: adj[i] != null ? adj[i] : c,
      volume: q.volume?.[i] ?? null,
    });
  }
  return rows;
}

/* ============================================================
   electron-store with at-rest encryption.
   ----------------------------------------------------------------
   The data file (`stock-advisor-pro-data.json` in app userData) is
   encrypted using Electron's `safeStorage` API, which uses the OS
   keychain — Windows DPAPI (tied to the Windows user account),
   macOS Keychain, or libsecret on Linux. The encrypted file looks
   like base64 gibberish on disk; another OS user (or anyone with
   filesystem access) cannot decrypt it.

   Backwards compatible: if the file already exists in plaintext
   (legacy installs), we decode it as plain JSON. The next save
   re-writes it encrypted automatically. New installs are encrypted
   from the very first write.

   Failsafe: if `safeStorage.isEncryptionAvailable()` returns false
   (unusual — happens if the user's OS keychain is broken or under
   sandboxed environments), we fall back to plaintext rather than
   bricking the app. We log a warning so this is visible.
   ============================================================ */
let Store, store;
try {
  Store = require('electron-store');

  // We need to wait until the app is ready before safeStorage is usable.
  // Electron-store reads the file on construction, so we defer construction
  // until after the `ready` event. Until then, IPC reads queue via awaitStore().
  app.whenReady().then(() => {
    const encryptionAvailable = (() => {
      try { return safeStorage.isEncryptionAvailable(); }
      catch { return false; }
    })();
    if (!encryptionAvailable) {
      console.warn('[store] safeStorage not available — falling back to plaintext.');
    }

    const opts = {
      name: 'stock-advisor-pro-data',
    };

    if (encryptionAvailable) {
      // Custom serializers: we encode the entire JSON blob with safeStorage
      // and write it as base64 to disk. Reading does the reverse, with a
      // graceful fall-back to plaintext for legacy data files.
      opts.serialize = (value) => {
        const json = JSON.stringify(value, null, '\t');
        try {
          const enc = safeStorage.encryptString(json);
          // Prefix marker so we can detect on read whether the file is
          // encrypted or plaintext (legacy)
          return 'enc:v1:' + enc.toString('base64');
        } catch (e) {
          console.warn('[store] encrypt failed, writing plaintext:', e.message);
          return json;
        }
      };
      opts.deserialize = (raw) => {
        if (!raw) return {};
        if (raw.startsWith('enc:v1:')) {
          try {
            const buf = Buffer.from(raw.slice('enc:v1:'.length), 'base64');
            const decoded = safeStorage.decryptString(buf);
            return JSON.parse(decoded);
          } catch (e) {
            console.error('[store] decrypt failed — data may be corrupt:', e.message);
            return {};
          }
        }
        // Legacy plaintext JSON (pre-encryption installs). Will be re-saved
        // encrypted on the next write.
        try { return JSON.parse(raw); }
        catch { return {}; }
      };
    }

    store = new Store(opts);

    // One-time legacy migration: if the file was loaded as plaintext,
    // immediately rewrite it encrypted. This is detected by setting an
    // internal flag the very first time we get an encrypted-eligible store.
    if (encryptionAvailable && !store.get('_storage:encrypted', false)) {
      store.set('_storage:encrypted', true);
      // The set() above causes electron-store to write the entire JSON
      // through our serialize() function, which encrypts it. Done.
      console.log('[store] migrated to encrypted-at-rest format');
    }

  });
} catch (e) {
  console.error('[main] electron-store not installed. Run `npm install`. ', e.message);
}

/* ============================================================
   Finnhub WebSocket — real-time trade stream
   ============================================================ */
const finnhub = {
  ws: null,
  apiKey: null,
  connected: false,
  subscribed: new Set(),      // desired subscriptions
  acked: new Set(),           // server-acked subscriptions
  lastQuote: new Map(),       // symbol -> { price, volume, ts }
  reconnectTimer: null,
  reconnectDelay: 2000,
  broadcast(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, payload);
    }
  },
  statusPayload() {
    return {
      connected: this.connected,
      hasKey: !!this.apiKey,
      subscribed: Array.from(this.subscribed),
    };
  },
  setKey(key) {
    this.apiKey = (key || '').trim() || null;
    if (store) store.set('finnhub.apiKey', this.apiKey || '');
    this.reconnect();
  },
  loadKey() {
    if (!store) return;
    const k = store.get('finnhub.apiKey', '');
    this.apiKey = (k || '').trim() || null;
  },
  connect() {
    if (!this.apiKey) return;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    try {
      // Node 20+ ships a native WebSocket; Electron main runs in Node
      this.ws = new WebSocket('wss://ws.finnhub.io?token=' + encodeURIComponent(this.apiKey));
    } catch (e) {
      console.error('[finnhub] cannot open ws:', e.message);
      this.scheduleReconnect();
      return;
    }
    this.ws.addEventListener('open', () => {
      this.connected = true;
      this.reconnectDelay = 2000;
      this.acked.clear();
      // Resubscribe everything
      for (const s of this.subscribed) this.send({ type: 'subscribe', symbol: s });
      this.broadcast('fh:statusChange', this.statusPayload());
    });
    this.ws.addEventListener('message', (evt) => {
      let msg;
      try { msg = JSON.parse(evt.data); } catch { return; }
      if (msg.type === 'trade' && Array.isArray(msg.data)) {
        for (const t of msg.data) {
          const symbol = t.s;
          const price = t.p;
          const ts = t.t;
          const volume = t.v;
          this.lastQuote.set(symbol, { price, volume, ts });
          this.broadcast('fh:tick', { symbol, price, volume, ts });
        }
      } else if (msg.type === 'ping') {
        // Finnhub sends pings; no action required
      } else if (msg.type === 'error') {
        console.warn('[finnhub] error:', msg.msg);
      }
    });
    this.ws.addEventListener('close', () => {
      this.connected = false;
      this.broadcast('fh:statusChange', this.statusPayload());
      this.scheduleReconnect();
    });
    this.ws.addEventListener('error', (err) => {
      console.warn('[finnhub] ws error', err?.message || err);
    });
  },
  scheduleReconnect() {
    if (!this.apiKey) return;
    if (this.reconnectTimer) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, 30000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  },
  reconnect() {
    try { if (this.ws) this.ws.close(); } catch {}
    this.ws = null;
    this.connected = false;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.connect();
  },
  send(obj) {
    if (this.ws && this.ws.readyState === 1) {
      try { this.ws.send(JSON.stringify(obj)); } catch (e) { console.warn('[finnhub] send failed', e.message); }
    }
  },
  subscribe(symbols) {
    const list = Array.isArray(symbols) ? symbols : [symbols];
    for (const s of list) {
      const sym = (s || '').toUpperCase().trim();
      if (!sym) continue;
      if (!this.subscribed.has(sym)) {
        this.subscribed.add(sym);
        this.send({ type: 'subscribe', symbol: sym });
      }
    }
  },
  unsubscribe(symbols) {
    const list = Array.isArray(symbols) ? symbols : [symbols];
    for (const s of list) {
      const sym = (s || '').toUpperCase().trim();
      if (!sym) continue;
      if (this.subscribed.has(sym)) {
        this.subscribed.delete(sym);
        this.send({ type: 'unsubscribe', symbol: sym });
      }
    }
  },
  async restQuote(symbol) {
    if (!this.apiKey) throw new Error('No Finnhub API key configured.');
    const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(this.apiKey)}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Finnhub REST error ' + r.status);
    return r.json(); // { c, d, dp, h, l, o, pc, t }
  },
};

/* ============================================================
   Price Alerts — monitor + dispatcher
   ------------------------------------------------------------
   Schema (persisted in electron-store under 'alerts.list'):
     { id, symbol, condition: 'below'|'above', threshold,
       side: 'buy'|'sell', enabled, mode: 'one_shot'|'cooldown_daily'|'persistent',
       notes, createdAt, triggeredAt|null, lastPrice|null }

   History (persisted under 'alerts.history', max 200 rows):
     { id, alertId, symbol, side, threshold, price, ts, condition }

   The monitor runs every POLL_MS (60s). For every enabled alert it
   reads the latest price (Finnhub live tick if available, else
   Yahoo chart), compares against the threshold, and on a crossing:
     1. shows a desktop notification
     2. appends to history
     3. sets triggeredAt and (for one-shot) disables the alert
     4. broadcasts 'alerts:fired' so the renderer can refresh
   ============================================================ */
const alertsEngine = {
  POLL_MS: 60_000,
  timer: null,
  loadAll() {
    if (!store) return [];
    const list = store.get('alerts.list', []) || [];
    // Migration: legacy alerts have no `region` — default them to US so the
    // region-filtered Alerts view still shows them.
    let mutated = false;
    for (const a of list) {
      if (a && !a.region) { a.region = 'US'; mutated = true; }
    }
    if (mutated) store.set('alerts.list', list);
    return list;
  },
  saveAll(list) { if (store) store.set('alerts.list', list); },
  loadHistory() { return store ? (store.get('alerts.history', []) || []) : []; },
  saveHistory(list) { if (store) store.set('alerts.history', list.slice(0, 200)); },
  list() { return this.loadAll(); },
  add(input) {
    const list = this.loadAll();
    const now = new Date().toISOString();
    const a = {
      id: 'a_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      symbol: (input.symbol || '').toUpperCase().trim(),
      condition: input.condition === 'above' ? 'above' : 'below',
      threshold: Number(input.threshold),
      side: input.side === 'sell' ? 'sell' : 'buy',
      enabled: input.enabled !== false,
      mode: input.mode || 'one_shot',
      notes: input.notes || '',
      region: (input.region || 'US').toUpperCase(),
      createdAt: now,
      triggeredAt: null,
      lastPrice: null,
    };
    if (!a.symbol || !Number.isFinite(a.threshold)) {
      throw new Error('alerts.add: symbol and numeric threshold are required');
    }
    list.push(a);
    this.saveAll(list);
    return a;
  },
  update(id, patch) {
    const list = this.loadAll();
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return null;
    const a = { ...list[i], ...patch };
    // If user re-enables a fired one-shot, clear triggeredAt so it can fire again
    if (patch.enabled === true) a.triggeredAt = null;
    list[i] = a;
    this.saveAll(list);
    return a;
  },
  remove(id) {
    const list = this.loadAll().filter((x) => x.id !== id);
    this.saveAll(list);
    return true;
  },
  history() { return this.loadHistory(); },
  clearHistory() { this.saveHistory([]); return true; },

  // Get the most recent price for a symbol — prefer Finnhub live tick if fresh
  async _quote(symbol) {
    const live = finnhub.lastQuote.get(symbol);
    if (live && live.price && (Date.now() - live.ts) < 5 * 60_000) {
      return Number(live.price);
    }
    try {
      const q = await yQuoteFromChart(symbol);
      return q?.regularMarketPrice != null ? Number(q.regularMarketPrice) : null;
    } catch (e) {
      console.warn('[alerts] quote failed for', symbol, e.message);
      return null;
    }
  },

  _crossed(condition, price, threshold) {
    if (condition === 'below') return price <= threshold;
    if (condition === 'above') return price >= threshold;
    return false;
  },

  _shouldFire(alert, now) {
    if (!alert.enabled) return false;
    if (alert.mode === 'one_shot' && alert.triggeredAt) return false;
    if (alert.mode === 'cooldown_daily' && alert.triggeredAt) {
      const last = new Date(alert.triggeredAt).getTime();
      if (now - last < 22 * 3600_000) return false;
    }
    return true;
  },

  _notify(alert, price) {
    if (!Notification.isSupported()) {
      console.warn('[alerts] OS notifications not supported on this platform');
      return;
    }
    const verb = alert.side === 'buy' ? 'BUY' : 'SELL';
    const arrow = alert.condition === 'below' ? '↓' : '↑';
    const title = `${verb} ${alert.symbol} — ${arrow} $${price.toFixed(2)}`;
    const body = `Price ${alert.condition} your ${alert.condition === 'below' ? 'buy' : 'sell'} threshold of $${alert.threshold.toFixed(2)}.${alert.notes ? '\nNote: ' + alert.notes : ''}`;
    try {
      const n = new Notification({ title, body, urgency: 'normal' });
      n.on('click', () => {
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          if (!mainWindow.isVisible()) mainWindow.show();
          mainWindow.focus();
          mainWindow.webContents.send('alerts:openSymbol', alert.symbol);
        }
      });
      n.show();
    } catch (e) {
      console.warn('[alerts] notification failed:', e.message);
    }
  },

  async tick() {
    const list = this.loadAll();
    if (!list.length) return;
    const now = Date.now();
    const symbols = [...new Set(list.filter((a) => this._shouldFire(a, now)).map((a) => a.symbol))];
    if (!symbols.length) return;
    const prices = {};
    await Promise.all(symbols.map(async (s) => {
      prices[s] = await this._quote(s);
    }));
    let changed = false;
    const fires = [];
    const history = this.loadHistory();
    for (const alert of list) {
      const price = prices[alert.symbol];
      if (price == null) continue;
      alert.lastPrice = price;
      changed = true;
      if (!this._shouldFire(alert, now)) continue;
      if (this._crossed(alert.condition, price, alert.threshold)) {
        alert.triggeredAt = new Date(now).toISOString();
        if (alert.mode === 'one_shot') alert.enabled = false;
        history.unshift({
          id: 'h_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 5),
          alertId: alert.id, symbol: alert.symbol, side: alert.side,
          condition: alert.condition, threshold: alert.threshold,
          price, ts: alert.triggeredAt, mode: alert.mode,
          region: alert.region || 'US',
        });
        fires.push({ alert, price });
      }
    }
    if (changed) this.saveAll(list);
    if (fires.length) {
      this.saveHistory(history);
      for (const f of fires) this._notify(f.alert, f.price);
      // Notify renderer so the Alerts view auto-refreshes
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('alerts:fired', fires.map((f) => ({
          alert: f.alert, price: f.price,
        })));
      }
      // Bump the badge if the user is not actively looking at the window.
      // "Not looking" = hidden, minimized, or not focused.
      const userVisible = mainWindow && !mainWindow.isDestroyed() &&
        mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused();
      if (!userVisible) {
        setUnreadAlerts(unreadAlertCount + fires.length);
      }
    }
  },

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch((e) => console.warn('[alerts] tick error', e.message)), this.POLL_MS);
    // Run a tick almost immediately so a freshly added alert reports its current price quickly.
    setTimeout(() => this.tick().catch(() => {}), 3_000);
    console.log('[alerts] monitor started (poll =', this.POLL_MS, 'ms)');
  },
  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  },
};

/* ============================================================
   News Alerts Engine
   ----------------------------------------------------------------
   Background poller that surfaces "major" news for tickers in the
   user's portfolio. Runs every NEWS_POLL_MS (30min by default), so:

     1. Reads `portfolio:US` + `portfolio:IN` from the encrypted store
     2. For each unique ticker, fetches Yahoo + Google News RSS feeds
     3. Scores each headline against a "major news" keyword dictionary
        (earnings, downgrades, M&A, FDA, dividends, layoffs, etc.)
     4. Articles meeting threshold + recency get pushed into alerts.list
        with `kind:'news'` so they render alongside price alerts.
     5. Fires a desktop notification + tray badge bump.

   Dedupe: each article is keyed by `ticker + normalized title hash`.
   Already-alerted keys live in `news.alertedKeys` (capped to 500).
   Articles older than 12h are ignored even if new (avoids alerting
   on backfilled feed data on first launch after install).
   ============================================================ */
const newsAlertsEngine = {
  NEWS_POLL_MS: 30 * 60_000,        // 30 minutes
  MAX_ARTICLE_AGE_MS: 12 * 3600_000, // 12 hours — anything older is ignored
  MAX_ALERTED_KEYS: 500,             // dedup cache cap
  timer: null,

  // Keyword dictionary — each match contributes its weight to the article's
  // "majorness" score. We trigger when score >= MAJOR_THRESHOLD.
  // Tuned conservatively so headlines about generic market chatter don't fire.
  // Minimum keyword score for a headline to count as "major". At 2 a single
  // mid-weight keyword trips it, which floods the user with routine coverage;
  // 4 requires either one high-weight event word or several corroborating hits.
  MAJOR_THRESHOLD: 4,
  KEYWORDS: [
    // Earnings (weight 2 — almost always material)
    { re: /\b(earnings|results|q[1-4]\s*\d{2,4}|quarterly|annual)\b/i,    w: 2 },
    { re: /\b(beat|beats|topped|surpassed)\s+(?:estimates?|expectations?|forecasts?)\b/i, w: 2 },
    { re: /\b(missed|misses|fell short of)\s+(?:estimates?|expectations?|forecasts?)\b/i, w: 2 },
    { re: /\b(raises?|raised|hikes?|hiked|boosts?|boosted)\s+(?:guidance|outlook|forecast)\b/i, w: 2 },
    { re: /\b(lowers?|lowered|cuts?|cut|slashes?|slashed)\s+(?:guidance|outlook|forecast)\b/i, w: 2 },
    // Analyst actions (weight 2)
    { re: /\b(upgrade[ds]?|downgrade[ds]?)\b/i,                  w: 2 },
    { re: /\b(price target|raises target|cuts target|lifts target)\b/i, w: 2 },
    { re: /\b(buy rating|sell rating|hold rating|outperform|underperform)\b/i, w: 1 },
    // M&A / corporate action (weight 3 — these are huge)
    { re: /\b(acquires?|acquired|acquisition|merger|merges? with|takeover|buyout)\b/i, w: 3 },
    { re: /\b(spins? off|spinoff|divests?|divestiture|carve-?out)\b/i, w: 2 },
    { re: /\b(IPO|going public|public offering|secondary offering)\b/i, w: 2 },
    // Capital returns (weight 2)
    { re: /\b(dividend|special dividend|buyback|share repurchase)\b/i, w: 2 },
    { re: /\b(stock split|reverse split)\b/i,                  w: 2 },
    // Regulatory / legal (weight 2)
    { re: /\b(FDA|approval|approved|rejection|rejected|fast track|breakthrough)\b/i, w: 2 },
    { re: /\b(SEC|investigation|subpoena|lawsuit|settlement|fine|penalty)\b/i, w: 2 },
    { re: /\b(antitrust|monopoly)\b/i,                         w: 2 },
    // Leadership / restructuring (weight 1–2)
    { re: /\b(CEO|CFO|chairman|founder)\s+(?:resigns?|steps down|fired|out|appointed|named)\b/i, w: 2 },
    { re: /\b(layoffs?|restructuring|workforce reduction|hiring freeze)\b/i, w: 2 },
    { re: /\b(bankruptcy|chapter 11|insolvency)\b/i,           w: 3 },
    // Dramatic price moves (weight 1 — already in price alerts but useful context)
    { re: /\b(soars?|surges?|skyrockets?|plummets?|tanks?|crashes?)\b/i, w: 1 },
    { re: /\b(\d{2,}\s*%\s*(?:up|down|gain|loss|drop|jump|surge))\b/i, w: 1 },
    // India-specific (weight 2)
    { re: /\b(SEBI|BSE|NSE)\s+(?:approval|action|investigation|order)\b/i, w: 2 },
  ],

  loadAlertedKeys() {
    if (!store) return new Set();
    const arr = store.get('news.alertedKeys', []) || [];
    return new Set(arr);
  },
  saveAlertedKeys(set) {
    if (!store) return;
    // Cap the size — drop the oldest by relying on insertion order (Set preserves it)
    const arr = Array.from(set).slice(-this.MAX_ALERTED_KEYS);
    store.set('news.alertedKeys', arr);
  },

  /**
   * Score an article. Returns the number of keyword-weight points.
   * The check runs on title + summary (lowercased once each).
   */
  scoreArticle(item) {
    const text = `${item.title || ''}\n${item.summary || ''}`;
    let score = 0;
    for (const k of this.KEYWORDS) {
      if (k.re.test(text)) score += k.w;
    }
    return score;
  },

  /**
   * Build a stable dedup key per (ticker, article).
   * Normalize the title to lowercase letters/digits so trivial publisher
   * tweaks don't beat the cache.
   */
  articleKey(ticker, item) {
    const t = (item.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
    return `${ticker}|${t}`;
  },

  /**
   * Read all portfolio tickers across both regions, dedupe, return as
   * { ticker, region } pairs so we know which region's news endpoint
   * to query.
   */
  collectPortfolioTickers() {
    if (!store) return [];
    const out = [];
    const seen = new Set();
    for (const region of ['US', 'IN', 'CA']) {
      const list = store.get(`portfolio:${region}`, []) || [];
      if (!Array.isArray(list)) continue;
      for (const h of list) {
        const t = (h?.ticker || '').toUpperCase().trim();
        if (!t || seen.has(t)) continue;
        seen.add(t);
        out.push({ ticker: t, region });
      }
    }
    return out;
  },

  /**
   * Fetch news for a single ticker via the existing yf:news handler logic.
   * We invoke it directly (not through IPC) since we're in the main process.
   */
  async fetchNewsForTicker(ticker, region) {
    // Reuse the same logic as ipcMain.handle('yf:news') — but call it
    // directly. Easiest: use the existing private functions via a synthetic
    // invocation. The handler returns an array of article items.
    try {
      // The handler is registered as ipcMain.handle so we don't have direct
      // access. Inline the same fetch logic here:
      const lang   = region === 'IN' ? 'en-IN' : region === 'CA' ? 'en-CA' : 'en-US';
      const ceid   = region === 'IN' ? 'IN:en' : region === 'CA' ? 'CA:en' : 'US:en';
      const headers = { 'User-Agent': YF_UA, 'Accept': 'application/rss+xml,text/xml,*/*' };
      const yahooUrl = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(ticker)}&region=${region}&lang=${lang}`;
      const gquery   = region === 'IN' ? `${ticker} share price OR ${ticker} stock` : `${ticker} stock OR ${ticker} earnings`;
      const googleUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(gquery)}&hl=${lang}&gl=${region}&ceid=${ceid}`;
      async function fetchRss(url) {
        try { const r = await fetch(url, { headers }); if (!r.ok) return ''; return await r.text(); }
        catch { return ''; }
      }
      const [yahooXml, googleXml] = await Promise.all([fetchRss(yahooUrl), fetchRss(googleUrl)]);
      const yahooItems  = yahooXml  ? _parseYahooRss(yahooXml, ticker)        : [];
      const googleItems = googleXml ? _parseGoogleNewsRss(googleXml, ticker)  : [];
      const merged = [];
      const seen = new Set();
      function pushUnique(item) {
        const key = (item.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
        if (!key || seen.has(key)) return;
        seen.add(key); merged.push(item);
      }
      for (const it of googleItems) pushUnique(it);
      for (const it of yahooItems)  pushUnique(it);
      return merged;
    } catch (e) {
      console.warn('[news-alerts] fetch failed for', ticker, e?.message);
      return [];
    }
  },

  /**
   * Append a news alert to the existing alerts.list so it shows up in the
   * Alerts view alongside price alerts. We mark it with kind:'news' so the
   * UI can render it differently (no threshold, just a clickable headline).
   */
  pushNewsAlert(ticker, region, article, score) {
    const list = alertsEngine.loadAll();
    const a = {
      id: 'n_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      kind: 'news',
      symbol: ticker,
      region,
      title: article.title || '',
      summary: (article.summary || '').slice(0, 400),
      url: article.link || article.url || '',
      publisher: article.publisher || article.source || '',
      pubTime: article.providerPublishTime || Math.floor(Date.now() / 1000),
      score,
      createdAt: new Date().toISOString(),
      // Also seed the price-alert fields so existing code that reads
      // .enabled / .triggeredAt / .threshold doesn't crash on news rows.
      enabled: false,        // news alerts aren't "monitored" — they're already fired
      threshold: 0,
      condition: 'above',
      side: 'buy',
      mode: 'one_shot',
      triggeredAt: new Date().toISOString(),
      lastPrice: null,
    };
    // Newest at the top
    list.unshift(a);
    alertsEngine.saveAll(list);
    return a;
  },

  /**
   * Fire a desktop notification for a news alert. Click → focus window
   * and open the article URL in the renderer.
   */
  notify(ticker, article, score) {
    if (!Notification.isSupported()) return;
    try {
      const title = `📰 ${ticker} — major news`;
      const body  = (article.title || '').slice(0, 180);
      const n = new Notification({ title, body, urgency: 'normal' });
      n.on('click', () => {
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          if (!mainWindow.isVisible()) mainWindow.show();
          mainWindow.focus();
          mainWindow.webContents.send('news-alerts:open', { ticker, article });
        }
      });
      n.show();
    } catch (e) {
      console.warn('[news-alerts] notify failed:', e?.message);
    }
  },

  async tick() {
    if (!store) return;
    // Honor the user's enable/disable preference. Defaults to OFF — news
    // alerts fire desktop notifications, so they must be armed deliberately
    // in Settings rather than surprising the user on first launch.
    const enabled = store.get('newsAlerts.enabled', false);
    if (!enabled) return;

    const tickers = this.collectPortfolioTickers();
    if (!tickers.length) return;

    const alertedKeys = this.loadAlertedKeys();
    const now = Date.now();
    const newAlerts = [];

    // Fetch news for each ticker (sequentially with a tiny delay to be polite to RSS feeds)
    for (const { ticker, region } of tickers) {
      const articles = await this.fetchNewsForTicker(ticker, region);
      for (const item of articles) {
        const pubMs = (item.providerPublishTime || 0) * 1000;
        // Skip stale articles (older than MAX_ARTICLE_AGE_MS) so we don't
        // alert on a 6-month-old article we just discovered
        if (pubMs && now - pubMs > this.MAX_ARTICLE_AGE_MS) continue;
        const score = this.scoreArticle(item);
        if (score < this.MAJOR_THRESHOLD) continue;
        const key = this.articleKey(ticker, item);
        if (alertedKeys.has(key)) continue;
        // Fire it
        alertedKeys.add(key);
        const a = this.pushNewsAlert(ticker, region, item, score);
        newAlerts.push({ ticker, article: item, alert: a, score });
      }
      // Tiny delay between tickers to avoid being rate-limited
      await new Promise((r) => setTimeout(r, 300));
    }

    if (newAlerts.length) {
      this.saveAlertedKeys(alertedKeys);
      // Limit to 3 simultaneous OS notifications so a big news day doesn't
      // bury the user. Surface the rest only in the in-app Alerts view.
      for (const a of newAlerts.slice(0, 3)) this.notify(a.ticker, a.article, a.score);
      // Tell the renderer so the Alerts view auto-refreshes + show toast
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('news-alerts:fired', newAlerts.map((a) => ({
          ticker: a.ticker, article: a.article, alert: a.alert, score: a.score,
        })));
      }
      const userVisible = mainWindow && !mainWindow.isDestroyed() &&
        mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused();
      if (!userVisible) {
        setUnreadAlerts(unreadAlertCount + newAlerts.length);
      }
      console.log(`[news-alerts] fired ${newAlerts.length} new alert(s)`);
    } else {
      console.log('[news-alerts] tick — no major news for portfolio');
    }
  },

  start() {
    if (this.timer) return;
    this.timer = setInterval(
      () => this.tick().catch((e) => console.warn('[news-alerts] tick error', e?.message)),
      this.NEWS_POLL_MS
    );
    // First check 30 seconds after launch — gives the rest of the app time
    // to settle, plus picks up overnight major news right away.
    setTimeout(() => this.tick().catch(() => {}), 30_000);
    console.log('[news-alerts] monitor started (poll =', this.NEWS_POLL_MS, 'ms)');
  },
  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  },
};

let mainWindow = null;
let tray = null;
let isQuitting = false;
// Started with --hidden / --autostart? Means launch silently to the tray —
// price alerts run in the background, no window appears until the user clicks
// the tray icon or a notification.
const STARTED_HIDDEN = process.argv.some((a) => a === '--hidden' || a === '--autostart');

/* ============================================================
   Auto-start with system (Login Items / Startup registry)
   ------------------------------------------------------------
   Electron's setLoginItemSettings registers the app to run when
   the OS user logs in. We pass --hidden so it boots straight to
   the tray without flashing a window.
     - Windows: writes HKCU\Software\Microsoft\Windows\CurrentVersion\Run
     - macOS:   adds to System Preferences > Login Items
     - Linux:   not supported by Electron; user can wire systemd/autostart
   ============================================================ */
function getAutoStartConfig() {
  if (!app.getLoginItemSettings) return { enabled: false, hidden: true };
  const s = app.getLoginItemSettings({ args: ['--hidden'] });
  return { enabled: !!s.openAtLogin, hidden: !!s.openAsHidden };
}

function setAutoStart(enabled, hidden = true) {
  // Skip silently in unpackaged dev mode — pointing the registry at
  // electron.exe would break on next install. Only register when packaged.
  if (!app.isPackaged) {
    if (store) store.set('autostart', { enabled: !!enabled, hidden: !!hidden });
    return { enabled: !!enabled, hidden: !!hidden, dev: true };
  }
  app.setLoginItemSettings({
    openAtLogin: !!enabled,
    openAsHidden: !!hidden,
    args: hidden ? ['--hidden'] : [],
  });
  if (store) store.set('autostart', { enabled: !!enabled, hidden: !!hidden });
  return getAutoStartConfig();
}

// On first launch after install, default auto-start to ON so the user
// gets the "set it and forget it" experience they asked for. Subsequent
// launches respect whatever they've toggled in Settings.
function applyAutoStartFromStore() {
  if (!app.isPackaged) return; // never touch login items in dev mode
  const saved = store ? store.get('autostart', null) : null;
  if (saved == null) {
    // First run: enable by default
    setAutoStart(true, true);
    return;
  }
  // Reapply on each launch in case the user installed to a new path
  setAutoStart(!!saved.enabled, saved.hidden !== false);
}

function getTrayImage(badged = false) {
  // Prefer 32px on HiDPI Windows; fall back to 16px. The "badged" variant has
  // a small red dot in the top-right corner to indicate unread alerts.
  const suffix = badged ? '-badged' : '';
  const candidates = [
    `src/icons/tray-32${suffix}.png`,
    `src/icons/tray-16${suffix}.png`,
  ];
  for (const rel of candidates) {
    const full = path.join(__dirname, rel);
    if (fs.existsSync(full)) {
      const img = nativeImage.createFromPath(full);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createEmpty();
}

// Tracks alerts that fired while the user wasn't looking at the window.
// Cleared whenever the main window is shown / focused.
let unreadAlertCount = 0;
function setUnreadAlerts(n) {
  unreadAlertCount = Math.max(0, n);
  // Update tray icon + tooltip
  if (tray) {
    try {
      tray.setImage(getTrayImage(unreadAlertCount > 0));
      const base = 'Stock Advisor Pro — monitoring price alerts';
      tray.setToolTip(unreadAlertCount > 0
        ? `${base}\n${unreadAlertCount} new alert${unreadAlertCount === 1 ? '' : 's'}`
        : base);
    } catch (e) { /* swallow — tray destroyed during quit */ }
  }
  // macOS dock badge (Mac only — silently no-ops on Windows)
  if (process.platform === 'darwin' && app.dock && typeof app.dock.setBadge === 'function') {
    app.dock.setBadge(unreadAlertCount > 0 ? String(unreadAlertCount) : '');
  }
  // Windows taskbar overlay icon for the same purpose
  if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
    try {
      if (unreadAlertCount > 0) {
        mainWindow.setOverlayIcon(getTrayImage(true), `${unreadAlertCount} alert${unreadAlertCount === 1 ? '' : 's'}`);
      } else {
        mainWindow.setOverlayIcon(null, '');
      }
    } catch {}
  }
}

function createTray() {
  if (tray) return;
  try {
    tray = new Tray(getTrayImage());
    tray.setToolTip('Stock Advisor Pro — monitoring price alerts');
    const menu = Menu.buildFromTemplate([
      { label: 'Show window', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } } },
      { label: 'Open Alerts',  click: () => {
        if (mainWindow) { mainWindow.show(); mainWindow.focus(); mainWindow.webContents.send('alerts:open'); }
      } },
      { type: 'separator' },
      { label: 'Quit Stock Advisor', click: () => { isQuitting = true; app.quit(); } },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
  } catch (e) {
    console.warn('[tray] could not create tray icon:', e.message);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0b1220',
    title: 'Stock Advisor Pro',
    icon: getTrayImage(),
    show: false,                  // delay show until ready-to-show to avoid white flash
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.removeMenu();

  // Force every asset load (HTML, JS, CSS) to bypass all caches. This is
  // belt-and-suspenders: clearCache() alone doesn't reliably invalidate V8's
  // per-URL compiled-JS cache, and once V8 has a stale AST for a file it
  // will happily throw phantom "line N" errors for lines that don't exist
  // in the source anymore. Rewriting Cache-Control on every response cures
  // the whole class of "why is it still showing the old code" bugs.
  const sess = mainWindow.webContents.session;
  sess.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders };
    delete headers['cache-control']; delete headers['Cache-Control'];
    delete headers['pragma'];        delete headers['Pragma'];
    delete headers['expires'];       delete headers['Expires'];
    headers['Cache-Control'] = ['no-store, no-cache, must-revalidate, max-age=0'];
    headers['Pragma']        = ['no-cache'];
    headers['Expires']       = ['0'];
    callback({ responseHeaders: headers });
  });

  Promise.all([
    sess.clearCache(),
    sess.clearCodeCaches({ urls: [] }),
    sess.clearStorageData({ storages: ['shadercache', 'cachestorage'] }),
  ]).catch(() => {}).finally(() => {
    mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'), {
      query: { _v: String(Date.now()) },
    });
  });

  // Re-enable DevTools + Zoom shortcuts (F12 / Ctrl+Shift+I / Ctrl+Shift+R
  // / Ctrl+= / Ctrl+- / Ctrl+0) — calling removeMenu() above strips the
  // default menu accelerators, so wire them back manually here.
  function _setZoomAndPersist(z) {
    const clamped = Math.max(0.5, Math.min(2.0, Number(z) || 1.0));
    mainWindow.webContents.setZoomFactor(clamped);
    if (store) store.set('app.zoom', clamped);
  }
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toLowerCase();
    if (key === 'f12' || (input.control && input.shift && key === 'i')) {
      mainWindow.webContents.toggleDevTools();
    } else if (input.control && input.shift && key === 'r') {
      mainWindow.webContents.reload();
    } else if (input.control && (key === '=' || key === '+')) {
      _setZoomAndPersist(mainWindow.webContents.getZoomFactor() + 0.1);
    } else if (input.control && key === '-') {
      _setZoomAndPersist(mainWindow.webContents.getZoomFactor() - 0.1);
    } else if (input.control && key === '0') {
      _setZoomAndPersist(1.0);
    }
  });

  // Apply saved (or auto-detected) zoom factor as soon as the renderer loads.
  // First launch picks a sensible default based on the primary display's width,
  // so a 1366×768 laptop and a 4K external monitor both feel right out of the
  // box without manual fiddling.
  mainWindow.webContents.once('did-finish-load', () => {
    if (!store) return;
    let zoom = store.get('app.zoom', null);
    if (zoom == null) {
      try {
        const w = screen.getPrimaryDisplay().workAreaSize.width;
        zoom = w >= 3200 ? 1.30   // 4K+
             : w >= 2400 ? 1.15   // 1440p / ultrawide
             : w >= 1850 ? 1.00   // 1080p
             : w >= 1450 ? 0.90   // small laptop
             :             0.85;  // tiny / netbook
      } catch { zoom = 1.0; }
      store.set('app.zoom', zoom);
    }
    mainWindow.webContents.setZoomFactor(zoom);
  });

  // Show only when the renderer is ready — and only if the app wasn't started
  // with --hidden (auto-start path). This is what makes "wake up silently to
  // the tray" actually feel silent: no flash, no taskbar icon at boot.
  mainWindow.once('ready-to-show', () => {
    if (!STARTED_HIDDEN) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // Clear the unread-alert badge whenever the user surfaces the window,
  // and send a `window:show` event to the renderer so it can clear any
  // stuck modal overlays + restore keyboard focus to inputs.
  mainWindow.on('focus', () => {
    setUnreadAlerts(0);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('window:show');
  });
  mainWindow.on('show',  () => {
    setUnreadAlerts(0);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('window:show');
  });

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Closing the window hides it (keeps the alert monitor alive in the tray).
  // Real quit only happens via the tray menu's "Quit" item.
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
      if (Notification.isSupported() && !mainWindow._hideNoticeShown) {
        mainWindow._hideNoticeShown = true;
        try {
          new Notification({
            title: 'Stock Advisor Pro is still running',
            body: 'Price alerts will keep firing in the background. Right-click the tray icon to quit.',
          }).show();
        } catch {}
      }
    }
  });
}

app.whenReady().then(() => {
  finnhub.loadKey();
  // Apply saved auto-start preference (default ON on first run after install).
  applyAutoStartFromStore();
  createWindow();
  createTray();
  // Start WS after window is created (so broadcasts reach renderer)
  finnhub.connect();
  // Start the price-alerts monitor (runs even if window is hidden)
  alertsEngine.start();
  // Start the news-alerts monitor — surfaces major portfolio-stock news
  // (earnings, M&A, downgrades, FDA approvals, etc) as in-app alerts +
  // desktop notifications. Runs in background, respects the user's toggle.
  newsAlertsEngine.start();
  // Pre-warm the Yahoo crumb so the first quoteSummary batch is fast.
  // Failures are non-fatal — the handler will retry lazily.
  getYfCrumb().catch((e) => console.warn('[yahoo] crumb pre-warm failed (will retry on demand):', e.message));
  // Auto-update check — only meaningful for the packaged build, not in dev mode.
  // We delay 5 seconds so first-launch UX (window appearing, etc.) happens
  // without a parallel background download in flight.
  if (autoUpdater && app.isPackaged && UPDATES_SUPPORTED) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch((e) => console.warn('[updater] initial check failed:', e?.message || e));
    }, 5_000);
    // Re-check every 4 hours for long-running sessions
    setInterval(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 4 * 60 * 60_000);
  }
});

/* ============================================================
   Can this build actually apply an update in place?
   ----------------------------------------------------------------
   On macOS, electron-updater delegates to Squirrel.Mac, which
   verifies the running app's code signature before swapping in a
   new version. This app is built with `identity: null` (see
   package.json build.mac) — deliberately, because signing requires
   a paid Apple Developer certificate — so Squirrel refuses with
   "Could not get code signature for running application" and the
   user sees a raw error.
   Windows (NSIS) has no such requirement and updates fine.
   So on macOS we don't pretend: no background checks, and the UI
   points at the Releases page instead of a button that can't work.
   ============================================================ */
const UPDATES_SUPPORTED = process.platform !== 'darwin';
const RELEASES_URL = 'https://github.com/pathik1511/stock-advisor-pro/releases/latest';

/** Compare two semver-ish strings. Returns >0 if a is newer than b. */
function _cmpVersion(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/**
 * macOS update check.
 *
 * Squirrel.Mac won't swap in an unsigned build, so we can't auto-install.
 * What we CAN do is everything up to that point: read the same
 * latest-mac.yml that electron-updater publishes alongside the release,
 * compare versions, and hand back a direct .dmg link. The user gets a real
 * "update available" answer and a one-click download instead of a signature
 * error — the only manual part is dragging the new app to Applications.
 *
 * Returns the same { ok, info } shape the Windows path uses, plus
 * `manualDownload` and `downloadUrl` so the renderer knows to offer a link.
 */
async function _macCheckUpdate() {
  const current = app.getVersion();
  try {
    const r = await fetch(`${RELEASES_URL}/download/latest-mac.yml`, {
      redirect: 'follow',
      headers: { 'Accept': 'text/yaml,text/plain,*/*' },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const yml = await r.text();

    // latest-mac.yml is small and flat; a regex avoids pulling in a parser.
    const version = (yml.match(/^version:\s*(.+)$/m) || [])[1]?.trim();
    const file = (yml.match(/^\s*-?\s*url:\s*(.+\.dmg)\s*$/m) || [])[1]?.trim();
    if (!version) throw new Error('could not read version from latest-mac.yml');

    const downloadUrl = file
      ? `${RELEASES_URL}/download/${encodeURIComponent(file)}`
      : RELEASES_URL;

    if (_cmpVersion(version, current) <= 0) {
      return { ok: true, upToDate: true, info: { version }, current };
    }
    return {
      ok: true,
      updateAvailable: true,
      manualDownload: true,          // macOS can't self-install unsigned
      info: { version },
      current,
      downloadUrl,
    };
  } catch (e) {
    return {
      ok: false,
      manualDownload: true,
      downloadUrl: RELEASES_URL,
      error: `Could not check for updates (${e?.message || e}).`,
    };
  }
}

/* ============================================================
   Auto-update events — broadcast to renderer + show notifications
   ============================================================ */
if (autoUpdater) {
  autoUpdater.autoDownload = true;          // download immediately if newer
  autoUpdater.autoInstallOnAppQuit = true;  // apply on next quit (or sooner via UI)
  const broadcast = (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  };
  autoUpdater.on('checking-for-update',  () => broadcast('updater:checking'));
  autoUpdater.on('update-available',     (info) => {
    broadcast('updater:available', { version: info.version, releaseDate: info.releaseDate });
    if (Notification.isSupported()) {
      try {
        new Notification({
          title: `Stock Advisor Pro update available`,
          body: `Version ${info.version} is downloading in the background.`,
        }).show();
      } catch {}
    }
  });
  autoUpdater.on('update-not-available', (info) => broadcast('updater:up-to-date', { version: info.version }));
  autoUpdater.on('download-progress',    (p) => broadcast('updater:progress', {
    percent: Math.round(p.percent || 0), bytesPerSecond: p.bytesPerSecond, transferred: p.transferred, total: p.total,
  }));
  autoUpdater.on('update-downloaded',    (info) => {
    broadcast('updater:downloaded', { version: info.version, releaseNotes: info.releaseNotes });
    if (Notification.isSupported()) {
      try {
        const n = new Notification({
          title: 'Update ready to install',
          body: `Version ${info.version} will install when you restart Stock Advisor Pro. Click here to restart now.`,
        });
        n.on('click', () => {
          isQuitting = true;
          autoUpdater.quitAndInstall();
        });
        n.show();
      } catch {}
    }
  });
  autoUpdater.on('error', (err) => broadcast('updater:error', { message: err?.message || String(err) }));
}

ipcMain.handle('updater:check', async () => {
  if (!autoUpdater) return { ok: false, error: 'auto-updater unavailable' };
  if (!app.isPackaged) return { ok: false, error: 'auto-update only works in the packaged build, not in dev mode' };
  if (!UPDATES_SUPPORTED) return _macCheckUpdate();
  try {
    const r = await autoUpdater.checkForUpdates();
    return { ok: true, info: r ? { version: r.updateInfo?.version } : null };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
});
ipcMain.handle('updater:installNow', () => {
  if (!autoUpdater) return false;
  isQuitting = true;
  setImmediate(() => autoUpdater.quitAndInstall());
  return true;
});
ipcMain.handle('app:getVersion', () => app.getVersion());

// Window-all-closed normally quits — but with tray-mode we keep running.
// Only quit if explicitly requested via the tray menu.
app.on('window-all-closed', () => {
  if (!isQuitting) return; // stay alive in tray
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', () => { isQuitting = true; alertsEngine.stop(); newsAlertsEngine.stop(); });

// IPC: force a news-alerts tick now (used by the "Check for major news" button
// in Settings + by the alerts.js view's manual refresh).
ipcMain.handle('newsAlerts:tickNow', async () => {
  await newsAlertsEngine.tick().catch((e) => console.warn('[news-alerts] manual tick failed', e?.message));
  return alertsEngine.list().filter((a) => a.kind === 'news');
});

/**
 * Remove every news-kind alert from alerts.list and forget which articles we
 * already fired on. Price alerts the user armed by hand are left untouched.
 */
ipcMain.handle('newsAlerts:clearAll', () => {
  if (!store) return { ok: false, removed: 0 };
  const list = store.get('alerts.list', []) || [];
  const kept = list.filter((a) => a && a.kind !== 'news');
  const removed = list.length - kept.length;
  store.set('alerts.list', kept);
  store.set('news.alertedKeys', []);
  setUnreadAlerts(0);
  console.log(`[news-alerts] cleared ${removed} news alert(s)`);
  return { ok: true, removed };
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  else if (mainWindow) mainWindow.show();
});

/* ============================================================
   IPC: Market data (Yahoo public REST endpoints, called directly)
   ============================================================ */
ipcMain.handle('yf:quote', async (_evt, symbols) => {
  const list = (Array.isArray(symbols) ? symbols : [symbols])
    .map((s) => (s || '').toString().trim())
    .filter(Boolean);
  if (!list.length) return [];
  const results = await runBatch(list, yQuoteFromChart, 6);
  // Keep only resolved quotes; log any failures quietly.
  const ok = [];
  for (const r of results) {
    if (r && !r.error && r.regularMarketPrice != null) ok.push(r);
    else if (r?.error) {
      if (/\b404\b/.test(r.error)) console.warn('[yf:quote] Symbol not found on Yahoo:', r.symbol);
      else console.warn('[yf:quote]', r.symbol, r.error);
    }
  }
  return ok;
});

ipcMain.handle('yf:quoteSummary', async (_evt, symbol, modules) => {
  const mods = (modules || [
    'price',
    'summaryDetail',
    'defaultKeyStatistics',
    'financialData',
    'assetProfile',
    'summaryProfile',
    'earnings',
    'incomeStatementHistory',
    'cashflowStatementHistory',
    'balanceSheetHistory',
  ]).join(',');
  // v10 quoteSummary is crumb-authenticated. yFetchAuthed handles the
  // crumb handshake and auto-retries on 401. On any failure (symbol not
  // found, network, crumb service down), we fall back to the chart-derived
  // minimal summary so the UI still has something to show.
  try {
    const json = await yFetchAuthed((crumb) =>
      `${YF_HOST}/v10/finance/quoteSummary/${encodeURIComponent(symbol)}`
      + `?modules=${encodeURIComponent(mods)}`
      + `&crumb=${encodeURIComponent(crumb)}`
      + `&lang=en-US&region=US&corsDomain=finance.yahoo.com&formatted=true`);
    const result = json?.quoteSummary?.result?.[0];
    if (result) return result;
  } catch (e) {
    // Suppress 404 (bad ticker) and per-symbol 401 spam; only the first
    // underlying crumb failure is announced (once, at warn level).
    if (e?.status !== 404 && e?.status !== 401 && !_yfCrumbWarned) {
      _yfCrumbWarned = true;
      console.warn('[yf:quoteSummary] fundamentals unavailable — falling back to chart-only for this session:', e.message);
    }
  }
  const q = await yQuoteFromChart(symbol).catch(() => null);
  if (!q) return null;
  return {
    price: {
      regularMarketPrice: { raw: q.regularMarketPrice },
      regularMarketChange: { raw: q.regularMarketChange },
      regularMarketChangePercent: { raw: q.regularMarketChangePercent },
      regularMarketVolume: { raw: q.regularMarketVolume },
      shortName: q.shortName,
      longName: q.longName,
      currency: q.currency,
      exchange: q.exchange,
    },
    summaryDetail: {
      previousClose: { raw: q.regularMarketPreviousClose },
      open: { raw: q.regularMarketOpen },
      dayHigh: { raw: q.regularMarketDayHigh },
      dayLow: { raw: q.regularMarketDayLow },
      fiftyTwoWeekHigh: { raw: q.fiftyTwoWeekHigh },
      fiftyTwoWeekLow: { raw: q.fiftyTwoWeekLow },
      volume: { raw: q.regularMarketVolume },
    },
  };
});

ipcMain.handle('yf:chart', async (_evt, symbol, opts) => {
  const p1 = opts?.period1
    ? Math.floor(new Date(opts.period1).getTime() / 1000)
    : Math.floor((Date.now() - 365 * 24 * 3600 * 1000) / 1000);
  const p2 = opts?.period2
    ? Math.floor(new Date(opts.period2).getTime() / 1000)
    : Math.floor(Date.now() / 1000);
  const interval = opts?.interval || '1d';
  const url = `${YF_HOST}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=${interval}&includePrePost=false&events=div%2Csplits`;
  try {
    const json = await yFetch(url);
    return { quotes: chartToRows(json), meta: json?.chart?.result?.[0]?.meta || null };
  } catch (e) {
    logYfError('yf:chart', symbol, e);
    return { quotes: [], meta: null };
  }
});

ipcMain.handle('yf:historical', async (_evt, symbol, opts) => {
  const p1 = opts?.period1
    ? Math.floor(new Date(opts.period1).getTime() / 1000)
    : Math.floor((Date.now() - 5 * 365 * 24 * 3600 * 1000) / 1000);
  const p2 = opts?.period2
    ? Math.floor(new Date(opts.period2).getTime() / 1000)
    : Math.floor(Date.now() / 1000);
  const interval = opts?.interval || '1d';
  const url = `${YF_HOST}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=${interval}&events=div%2Csplits`;
  try {
    const json = await yFetch(url);
    return chartToRows(json);
  } catch (e) {
    logYfError('yf:historical', symbol, e);
    return [];
  }
});

/* ------------------------------------------------------------
   Dividend history — used by the DRIP engine to backfill
   reinvested shares for ETF holdings.

   Returns:
     {
       dividends: [{ exDate (ms), amount (per share) }],
       closes:    [{ date (ms), close }]            // daily closes
     }

   `closes` lets the DRIP engine compute fill price as the close on
   the dividend's pay date. Yahoo's "events.dividends" key is the
   ex-dividend timestamp; ETFs typically pay 1–2 business days
   later, but using the close on the ex-date is a fine approximation
   (and what most public dividend trackers do).
   ------------------------------------------------------------ */
ipcMain.handle('yf:dividends', async (_evt, symbol, opts) => {
  const p1 = opts?.period1
    ? Math.floor(new Date(opts.period1).getTime() / 1000)
    : Math.floor((Date.now() - 5 * 365 * 24 * 3600 * 1000) / 1000);
  const p2 = opts?.period2
    ? Math.floor(new Date(opts.period2).getTime() / 1000)
    : Math.floor(Date.now() / 1000);
  const url = `${YF_HOST}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d&events=div`;
  try {
    const json = await yFetch(url);
    const res = json?.chart?.result?.[0];
    if (!res) return { dividends: [], closes: [] };

    // events.dividends is { "<unix-ts>": { amount, date }, ... }
    const divObj = res.events?.dividends || {};
    const dividends = Object.values(divObj)
      .map((d) => ({
        exDate: (d.date || 0) * 1000,
        amount: Number(d.amount) || 0,
      }))
      .filter((d) => d.exDate > 0 && d.amount > 0)
      .sort((a, b) => a.exDate - b.exDate);

    // Daily closes — used to look up the fill price on each ex-date
    const ts = res.timestamp || [];
    const closeArr = res.indicators?.quote?.[0]?.close || [];
    const closes = [];
    for (let i = 0; i < ts.length; i++) {
      if (closeArr[i] == null) continue;
      closes.push({ date: ts[i] * 1000, close: closeArr[i] });
    }
    return { dividends, closes };
  } catch (e) {
    logYfError('yf:dividends', symbol, e);
    return { dividends: [], closes: [] };
  }
});

/* ------------------------------------------------------------
   Options chain — Yahoo v7 options endpoint.
   ----------------------------------------------------------------
   Returns:
     {
       expirationDates: [unix_ts, …]      // available expirations
       strikes:         [number, …]       // available strike prices
       quote:           { regularMarketPrice, ... }
       options: [{
         expirationDate: unix_ts,
         calls: [{ contractSymbol, strike, lastPrice, bid, ask, change,
                   percentChange, volume, openInterest, impliedVolatility,
                   inTheMoney, expiration, ... }],
         puts: [...same shape]
       }]
     }

   For a specific expiration, pass it as the `date` (unix seconds).
   Without date, Yahoo returns the nearest expiration's chain.

   Works for US (AAPL), Canada (RY.TO — limited coverage), and is
   mostly unsupported for Indian tickers (NSE/BSE options live on
   the NSE site, not Yahoo). The renderer is responsible for showing
   a graceful "no chain available" message in that case.
   ------------------------------------------------------------ */
ipcMain.handle('yf:options', async (_evt, symbol, date) => {
  // Yahoo's /v7/finance/options endpoint rejects unauthenticated requests with
  // 401/404 — same crumb-cookie handshake that quoteSummary needs. We try the
  // authenticated path first, then fall back to plain v7 (some installations
  // still get away with no crumb).
  const dateParam = date ? `&date=${encodeURIComponent(date)}` : '';
  try {
    const json = await yFetchAuthed((crumb) =>
      `${YF_HOST}/v7/finance/options/${encodeURIComponent(symbol)}?crumb=${encodeURIComponent(crumb)}${dateParam}`
    );
    const result = json?.optionChain?.result?.[0];
    if (result) {
      return {
        symbol: result.underlyingSymbol,
        quote: result.quote,
        expirationDates: result.expirationDates || [],
        strikes: result.strikes || [],
        options: result.options || [],
      };
    }
  } catch (e) {
    // Authenticated request failed — fall through to plain fetch
    if (!/\b(401|404)\b/.test(e?.message || '')) {
      logYfError('yf:options(auth)', symbol, e);
    }
  }
  // Fallback: plain v7 (legacy, sometimes still works for popular tickers)
  try {
    const params = date ? `?date=${encodeURIComponent(date)}` : '';
    const url = `${YF_HOST}/v7/finance/options/${encodeURIComponent(symbol)}${params}`;
    const json = await yFetch(url);
    const result = json?.optionChain?.result?.[0];
    if (!result) return null;
    return {
      symbol: result.underlyingSymbol,
      quote: result.quote,
      expirationDates: result.expirationDates || [],
      strikes: result.strikes || [],
      options: result.options || [],
    };
  } catch (e) {
    logYfError('yf:options', symbol, e);
    return null;
  }
});

ipcMain.handle('yf:search', async (_evt, query) => {
  const url = `${YF_HOST}/v1/finance/search?q=${encodeURIComponent(query)}&lang=en-US&region=US&quotesCount=15&newsCount=0&enableFuzzyQuery=false&enableEnhancedTrivialQuery=true`;
  try {
    return await yFetch(url);
  } catch (e) {
    console.error('[yf:search]', e.message);
    return { quotes: [], news: [] };
  }
});

/* ------------------------------------------------------------
   Yahoo RSS news → returns headline + 1–2 sentence summary
   ------------------------------------------------------------
   Yahoo's `/v1/finance/search` news endpoint only returns title /
   publisher / link, no body. The legacy RSS feed at
   feeds.finance.yahoo.com has been around for 20 years and
   includes a <description> with the article excerpt — exactly
   what we need to surface a preview in the News view.

   We parse with regex (no XML parser dep). The format is simple
   RSS 2.0 with <item><title/><link/><pubDate/><description/>.
   Descriptions sometimes contain HTML and CDATA — we strip both.
   ------------------------------------------------------------ */
function _decodeHtmlEntities(s) {
  return s
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&#x2019;/g, "’").replace(/&#8217;/g, "’")
    .replace(/&#x2018;/g, "‘").replace(/&#8216;/g, "‘")
    .replace(/&#x201[CD];/g, '"').replace(/&#822[01];/g, '"');
}

function _grabRssTag(block, tag) {
  const tm = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
  if (!tm) return '';
  let s = tm[1].trim();
  s = s.replace(/^<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '').trim();
  s = s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return _decodeHtmlEntities(s);
}

// Yahoo RSS — items have <title>/<link>/<pubDate>/<description>
function _parseYahooRss(xml, symbol) {
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRegex.exec(xml)) !== null) {
    const block = m[1];
    const title = _grabRssTag(block, 'title');
    const link  = _grabRssTag(block, 'link');
    const pubDate = _grabRssTag(block, 'pubDate');
    let description = _grabRssTag(block, 'description');
    if (!title) continue;
    // Cap the description at ~1500 chars so the inline expand actually shows
    // meaningfully more text than the collapsed 4-line preview. Anything past
    // 1500 is usually boilerplate / related-article links from the RSS feed.
    if (description.length > 1500) description = description.slice(0, 1497).trimEnd() + '…';
    const ts = pubDate ? Math.floor(new Date(pubDate).getTime() / 1000) : Math.floor(Date.now() / 1000);
    items.push({
      title, link,
      summary: description,
      providerPublishTime: ts,
      publisher: 'Yahoo Finance',
      relatedTickers: symbol ? [symbol] : [],
    });
  }
  return items;
}

// Google News RSS — items have <title> ("Headline - Reuters"), <link>,
// <pubDate>, <description> (often a list of sub-articles HTML), and a
// <source url="...">SourceName</source> tag with the actual publisher.
function _parseGoogleNewsRss(xml, symbol) {
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRegex.exec(xml)) !== null) {
    const block = m[1];
    const titleRaw = _grabRssTag(block, 'title');
    const link     = _grabRssTag(block, 'link');
    const pubDate  = _grabRssTag(block, 'pubDate');
    let description = _grabRssTag(block, 'description');

    // Source: <source url="https://reuters.com">Reuters</source>
    let publisher = '';
    const srcMatch = /<source[^>]*>([\s\S]*?)<\/source>/i.exec(block);
    if (srcMatch) publisher = _decodeHtmlEntities(srcMatch[1].replace(/<[^>]+>/g, '').trim());

    // Title from Google News usually ends with " - SourceName" — strip it for cleanliness
    let title = titleRaw;
    if (publisher && title.endsWith(' - ' + publisher)) {
      title = title.slice(0, -(publisher.length + 3));
    } else if (!publisher) {
      const dashIdx = title.lastIndexOf(' - ');
      if (dashIdx > 0 && dashIdx > title.length - 50) {
        publisher = title.slice(dashIdx + 3).trim();
        title = title.slice(0, dashIdx);
      }
    }

    if (!title) continue;
    // Google's description is often noisy (links to related articles). Strip
    // anything that looks like a list of headlines and keep the lead sentence.
    description = description.replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    if (description.length > 1500) description = description.slice(0, 1497).trimEnd() + '…';

    const ts = pubDate ? Math.floor(new Date(pubDate).getTime() / 1000) : Math.floor(Date.now() / 1000);
    items.push({
      title, link,
      summary: description,
      providerPublishTime: ts,
      publisher: publisher || 'Google News',
      relatedTickers: symbol ? [symbol] : [],
    });
  }
  return items;
}

ipcMain.handle('yf:news', async (_evt, symbol, opts) => {
  // Aggregate from Yahoo RSS + Google News RSS in parallel. Google News
  // pulls headlines from Reuters, Bloomberg, CNBC, WSJ, MarketWatch,
  // Seeking Alpha, Benzinga, etc. — exactly the spread the user asked for.
  // Region defaults to US; the renderer passes 'IN' for Indian users so news
  // is sourced from Indian publications.
  const region = (opts && opts.region) || 'US';
  const lang   = region === 'IN' ? 'en-IN' : region === 'CA' ? 'en-CA' : 'en-US';
  const ceid   = region === 'IN' ? 'IN:en' : region === 'CA' ? 'CA:en' : 'US:en';
  const headers = { 'User-Agent': YF_UA, 'Accept': 'application/rss+xml,text/xml,*/*' };
  const yahooUrl = symbol
    ? `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(symbol)}&region=${region}&lang=${lang}`
    : `https://finance.yahoo.com/rss/headline?region=${region}&lang=${lang}`;
  const gquery = symbol
    ? (region === 'IN' ? `${symbol} share price OR ${symbol} stock` : `${symbol} stock OR ${symbol} earnings`)
    : (region === 'IN' ? 'NSE BSE stock market India' : 'stock market');
  const googleUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(gquery)}&hl=${lang}&gl=${region}&ceid=${ceid}`;

  async function fetchRss(url) {
    try {
      const r = await fetch(url, { headers });
      if (!r.ok) return '';
      return await r.text();
    } catch { return ''; }
  }

  const [yahooXml, googleXml] = await Promise.all([fetchRss(yahooUrl), fetchRss(googleUrl)]);
  const yahooItems  = yahooXml  ? _parseYahooRss(yahooXml, symbol)        : [];
  const googleItems = googleXml ? _parseGoogleNewsRss(googleXml, symbol)  : [];

  // Merge + dedupe — prefer Google News entries for source diversity, fall
  // back to Yahoo for the ones with better summaries. Dedupe by normalized title.
  const merged = [];
  const seen = new Set();
  function pushUnique(item) {
    const key = (item.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
    if (!key || seen.has(key)) return;
    seen.add(key);
    merged.push(item);
  }
  for (const it of googleItems) pushUnique(it);
  for (const it of yahooItems)  pushUnique(it);

  // Sort newest first
  merged.sort((a, b) => (b.providerPublishTime || 0) - (a.providerPublishTime || 0));

  if (merged.length) return merged.slice(0, 25);

  // If both feeds empty, last-resort fall back to the v1 search endpoint
  try {
    const fbUrl = `${YF_HOST}/v1/finance/search?q=${encodeURIComponent(symbol || 'market')}&lang=en-US&region=US&quotesCount=0&newsCount=10`;
    const json = await yFetch(fbUrl);
    return (json?.news || []).map(n => ({ ...n, summary: n.summary || '' }));
  } catch (e) {
    console.error('[yf:news] all sources failed', e.message);
    return [];
  }
});

ipcMain.handle('yf:trending', async () => {
  const url = `${YF_HOST}/v1/finance/trending/US?count=15`;
  try {
    const json = await yFetch(url);
    return json?.finance?.result?.[0]?.quotes || [];
  } catch (e) {
    console.error('[yf:trending]', e.message);
    return [];
  }
});

/* ------------------------------------------------------------
   yf:screener — dynamic universe discovery
   ------------------------------------------------------------
   Hits Yahoo's `v1/finance/screener` endpoint with a market-cap
   filter and pages through results so the renderer can score the
   FULL US equity universe (not just a hardcoded list of 35).

   Args:
     opts.minCap         — e.g. 300_000_000        (inclusive lower bound)
     opts.maxCap         — e.g. 2_000_000_000      (inclusive upper bound, optional)
     opts.size           — total target count (default 250)
     opts.sortField      — 'intradaymarketcap' | 'dayvolume' (default mktcap)
     opts.sortType       — 'desc' | 'asc'           (default desc)
     opts.region         — 'us' (default)
     opts.exchanges      — array of ['NMS','NYQ','PCX','ASE','BTS','NCM','NGM']
                           (NASDAQ family + NYSE + AMEX + Cboe BZX); default = US majors

   Returns: [{symbol, shortName, longName, marketCap, sector, exchange, ...}]
   ------------------------------------------------------------ */
ipcMain.handle('yf:screener', async (_evt, opts = {}) => {
  // Cap at 5000 — that comfortably covers the entire US large/mid-cap universe
  // and most of small-caps too. Yahoo's screener paginates 250-per-page so even
  // 5000 only needs 20 backend calls. Higher numbers risk rate-limits without
  // adding real coverage, since liquid tradable US equities top out around 5000.
  const size      = Math.max(1, Math.min(opts.size || 250, 5000));
  const minCap    = opts.minCap ?? null;
  const maxCap    = opts.maxCap ?? null;
  const sortField = opts.sortField || 'intradaymarketcap';
  const sortType  = opts.sortType  || 'desc';
  const region    = (opts.region   || 'us').toLowerCase();
  // US major exchanges by Yahoo code:
  //   NMS  = NASDAQ National Market   NCM = NASDAQ Capital Market
  //   NGM  = NASDAQ Global Market     NYQ = NYSE
  //   PCX  = NYSE Arca                ASE = NYSE American
  //   BTS  = Cboe BZX
  const exchanges = opts.exchanges && opts.exchanges.length
    ? opts.exchanges
    : ['NMS', 'NYQ', 'NCM', 'NGM', 'PCX', 'ASE'];

  const operands = [
    { operator: 'eq', operands: ['region', region] },
    { operator: 'or', operands: exchanges.map(e => ({ operator: 'eq', operands: ['exchange', e] })) },
  ];
  if (minCap != null && maxCap != null) {
    operands.push({ operator: 'BTWN', operands: ['intradaymarketcap', minCap, maxCap] });
  } else if (minCap != null) {
    operands.push({ operator: 'GT', operands: ['intradaymarketcap', minCap] });
  } else if (maxCap != null) {
    operands.push({ operator: 'LT', operands: ['intradaymarketcap', maxCap] });
  }

  // Yahoo's screener returns max 250 per page → loop with offset until size reached.
  const PAGE = 250;
  const out = [];
  let offset = 0;
  try {
    while (out.length < size) {
      const want = Math.min(PAGE, size - out.length);
      const body = {
        size: want,
        offset,
        sortField,
        sortType,
        quoteType: 'EQUITY',
        topOperator: 'AND',
        query: { operator: 'AND', operands },
        userId: '',
        userIdType: 'guid',
      };
      const json = await yFetchAuthedPost(
        (crumb) => `${YF_HOST}/v1/finance/screener?crumb=${encodeURIComponent(crumb)}&formatted=true&lang=en-US&region=US`,
        body,
      );
      const result = json?.finance?.result?.[0];
      const quotes = result?.quotes || [];
      if (!quotes.length) break;
      for (const q of quotes) {
        out.push({
          symbol: q.symbol,
          shortName: q.shortName || q.symbol,
          longName: q.longName || q.shortName || q.symbol,
          marketCap: q.marketCap?.raw ?? q.marketCap ?? null,
          sector: q.sector || q.sectorDisp || null,
          industry: q.industry || q.industryDisp || null,
          exchange: q.fullExchangeName || q.exchange || null,
          quoteType: q.quoteType || 'EQUITY',
        });
      }
      offset += quotes.length;
      // If Yahoo says there are no more results, stop early.
      const total = result?.total;
      if (typeof total === 'number' && offset >= total) break;
      if (quotes.length < want) break;
    }
  } catch (e) {
    console.warn('[yf:screener]', e.message);
  }
  return out;
});

/* ============================================================
   IPC: Finnhub real-time
   ============================================================ */
ipcMain.handle('fh:setKey', (_e, key) => { finnhub.setKey(key); return finnhub.statusPayload(); });
ipcMain.handle('fh:getKey', () => finnhub.apiKey || '');
ipcMain.handle('fh:subscribe', (_e, symbols) => { finnhub.subscribe(symbols); return finnhub.statusPayload(); });
ipcMain.handle('fh:unsubscribe', (_e, symbols) => { finnhub.unsubscribe(symbols); return finnhub.statusPayload(); });
ipcMain.handle('fh:status', () => finnhub.statusPayload());
ipcMain.handle('fh:quote', async (_e, symbol) => {
  try { return await finnhub.restQuote(symbol); }
  catch (e) { return { error: e.message }; }
});

/* ============================================================
   IPC: AI article summarization
   ------------------------------------------------------------
   Fetches a news URL → extracts the article body via lightweight
   regex-based readability → sends it to the user-configured LLM
   provider (Gemini / OpenAI / Anthropic) with a "summarize this
   for a non-finance reader" prompt → returns the summary text.

   The user pastes their own API key in Settings → it lives in
   electron-store under `ai.providerKey.<provider>`. We never
   send the key anywhere except the provider's official API.

   Caches summaries per-URL in memory so repeated clicks on the
   same article don't burn API quota.
   ============================================================ */
const _aiSummaryCache = new Map(); // url -> { ts, summary }
const AI_TTL_MS = 24 * 3600_000;   // 24h

function _stripHtmlForArticle(html) {
  if (!html) return '';
  // Strip script/style/svg blocks first (they contain noise that hurts extraction)
  let h = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ');
  // Try to isolate the article body — most news sites use one of these.
  // We pick the first non-empty match, longest content wins.
  const candidates = [];
  const tryGrab = (re) => {
    let m;
    while ((m = re.exec(h)) !== null) {
      const text = m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (text.length > 200) candidates.push(text);
    }
  };
  tryGrab(/<article\b[^>]*>([\s\S]*?)<\/article>/gi);
  tryGrab(/<main\b[^>]*>([\s\S]*?)<\/main>/gi);
  tryGrab(/<div[^>]*\b(?:class|id)\s*=\s*["'][^"']*(?:article-body|story-body|post-content|entry-content|article__body|content__body|body-content|caas-body)[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi);
  if (candidates.length === 0) {
    // Final fallback: just strip ALL tags from the page and trim. Will include
    // navigation noise but at least produces *something* for the LLM to work with.
    const bare = h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (bare.length > 400) candidates.push(bare);
  }
  candidates.sort((a, b) => b.length - a.length);
  let body = candidates[0] || '';
  // Decode common entities + cap to ~12,000 chars (LLM context budget)
  body = body
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&rsquo;|&#8217;|&#x2019;/g, '’')
    .replace(/&lsquo;|&#8216;|&#x2018;/g, '‘')
    .replace(/&ldquo;|&#8220;|&#x201C;/g, '“')
    .replace(/&rdquo;|&#8221;|&#x201D;/g, '”')
    .replace(/&mdash;|&#8212;/g, '—')
    .replace(/&hellip;|&#8230;/g, '…');
  if (body.length > 12000) body = body.slice(0, 12000) + '…';
  return body;
}

async function _fetchArticleBody(url) {
  const r = await fetch(url, {
    headers: {
      'User-Agent': YF_UA,
      'Accept': 'text/html,application/xhtml+xml,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    redirect: 'follow',
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} fetching article`);
  const html = await r.text();
  const body = _stripHtmlForArticle(html);
  if (body.length < 200) throw new Error('Could not extract article body (paywall, JS-only page, or anti-scraping protection).');
  return body;
}

/**
 * Default model per provider, used whenever the user leaves the Model field
 * blank in Settings. Providers retire model IDs periodically — when a call
 * starts failing with a 404 saying the model "is no longer available", update
 * the ID here and every AI feature picks it up at once.
 *   Last reviewed: 2026-09 (gemini-2.0-flash retired -> gemini-3.6-flash)
 */
const DEFAULT_MODELS = {
  gemini:    'gemini-3.6-flash',
  openai:    'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5-20251001',
  bedrock:   'anthropic.claude-3-5-haiku-20241022-v1:0',
  grok:      'grok-4',
};

/** Providers that speak the OpenAI chat-completions wire format. */
const OPENAI_COMPATIBLE_BASE = {
  openai: 'https://api.openai.com/v1',
  grok:   'https://api.x.ai/v1',   // xAI is drop-in OpenAI-compatible
};

const AI_SYSTEM_PROMPT =
  'You are a financial news summarizer for a non-finance reader. ' +
  'Summarize the article in 4–6 short bullet points using plain English. ' +
  'Define any finance jargon inline. Lead with what the company did and why it matters. ' +
  'Skip filler, opinion, and adjectives. Use the article\'s facts only — do not invent numbers or quotes. ' +
  'If the article is paywalled, says "Subscribe", or has no real content, reply only: "Article body unavailable — try Read full article."';

async function _callGemini(apiKey, model, articleText, articleTitle) {
  const m = model || DEFAULT_MODELS.gemini;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    systemInstruction: { parts: [{ text: AI_SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: `Title: ${articleTitle}\n\nArticle:\n${articleText}` }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 600 },
  };
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const errText = await r.text().catch(() => '');
    throw new Error(`Gemini ${r.status}: ${errText.slice(0, 200)}`);
  }
  const j = await r.json();
  const text = j?.candidates?.[0]?.content?.parts?.map(p => p.text).filter(Boolean).join('').trim();
  if (!text) throw new Error('Gemini returned empty response');
  return text;
}

async function _callOpenAI(apiKey, model, articleText, articleTitle) {
  const m = model || DEFAULT_MODELS.openai;
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: m,
      messages: [
        { role: 'system', content: AI_SYSTEM_PROMPT },
        { role: 'user',   content: `Title: ${articleTitle}\n\nArticle:\n${articleText}` },
      ],
      temperature: 0.2,
      max_tokens: 600,
    }),
  });
  if (!r.ok) {
    const errText = await r.text().catch(() => '');
    throw new Error(`OpenAI ${r.status}: ${errText.slice(0, 200)}`);
  }
  const j = await r.json();
  const text = j?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('OpenAI returned empty response');
  return text;
}

async function _callAnthropic(apiKey, model, articleText, articleTitle) {
  const m = model || DEFAULT_MODELS.anthropic;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: m,
      max_tokens: 700,
      system: AI_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: `Title: ${articleTitle}\n\nArticle:\n${articleText}` }],
    }),
  });
  if (!r.ok) {
    const errText = await r.text().catch(() => '');
    throw new Error(`Anthropic ${r.status}: ${errText.slice(0, 200)}`);
  }
  const j = await r.json();
  const text = j?.content?.map(c => c.text).filter(Boolean).join('').trim();
  if (!text) throw new Error('Anthropic returned empty response');
  return text;
}

ipcMain.handle('ai:summarizeArticle', async (_e, payload) => {
  const url   = payload?.url;
  const title = payload?.title || '';
  if (!url) return { ok: false, error: 'No URL provided' };

  // Check cache
  const cached = _aiSummaryCache.get(url);
  if (cached && (Date.now() - cached.ts) < AI_TTL_MS) {
    return { ok: true, summary: cached.summary, cached: true };
  }

  if (!store) return { ok: false, error: 'electron-store unavailable' };
  const provider = (store.get('ai.provider', 'gemini') || 'gemini').toLowerCase();
  const apiKey   = store.get(`ai.key.${provider}`, '') || '';
  const model    = store.get(`ai.model.${provider}`, '') || '';
  if (!apiKey) {
    return {
      ok: false,
      error: `No API key configured for ${provider}. Open Settings → AI summaries to add one (Gemini has a free tier with no credit card).`,
    };
  }

  // Fetch + extract article body
  let body;
  try {
    body = await _fetchArticleBody(url);
  } catch (e) {
    return { ok: false, error: 'Article fetch failed: ' + e.message };
  }

  // Call configured LLM
  try {
    let summary;
    if (provider === 'gemini')         summary = await _callGemini(apiKey, model, body, title);
    else if (provider === 'openai')    summary = await _callOpenAI(apiKey, model, body, title);
    else if (provider === 'anthropic') summary = await _callAnthropic(apiKey, model, body, title);
    else return { ok: false, error: `Unknown AI provider: ${provider}` };

    _aiSummaryCache.set(url, { ts: Date.now(), summary });
    return { ok: true, summary, cached: false, provider };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

/* ------------------------------------------------------------
   AI Option Strategy suggester
   ----------------------------------------------------------------
   Beginner-friendly: user picks plain-English answers in a wizard
   on the renderer side ({ direction, magnitude, timeframe, risk,
   ownsShares }), this handler builds a structured LLM prompt that
   asks for JSON output:

     {
       strategy: "<short name>",
       reasoning: "<2-4 sentences in plain English>",
       warnings: ["<short risk warnings>"],
       legs: [
         { kind:'option', type:'call'|'put', side:'long'|'short',
           strike:number, premium:number, contracts:number,
           expiry:'YYYY-MM-DD' }
         | { kind:'stock', side:'long'|'short', shares:number, costBasis:number }
       ]
     }

   The renderer applies `legs` to the simulator, displays
   reasoning + warnings as a callout, and shows the strategy name.

   Fallback: if no AI key is configured, we return a deterministic
   rule-based suggestion derived from the wizard answers alone, so
   the feature works out of the box.
   ------------------------------------------------------------ */
/* ------------------------------------------------------------
   AI trade extractor — parses broker statement text into a
   structured JSON list of trades. Used by the Shadow Account
   feature to import PDF statements (SoFi, Fidelity, IBKR,
   etc.) without needing per-broker regex parsers.

   Renderer extracts text from PDF via pdf.js, sends it here,
   we prompt the LLM with a specific JSON schema and validate.
   ------------------------------------------------------------ */
/* ------------------------------------------------------------
   Multi-agent research chat — the "vibe" of Vibe-Trading.
   Runs three specialist agents in parallel over the same question
   and returns all three replies for side-by-side display in the
   Agent view.

   Agents:
     Quant — momentum, valuation, technicals
     Risk  — concentration, correlation, position sizing
     Coach — synthesizes and gives behavior-aware guidance

   Input payload:
     { question: string, context: string (portfolio snapshot, etc) }

   Output:
     { ok:true, quant, risk, coach, provider } — three markdown strings
   ------------------------------------------------------------ */
ipcMain.handle('ai:multiAgent', async (_e, payload) => {
  const question = String(payload?.question || '').slice(0, 4000);
  const context  = String(payload?.context  || '').slice(0, 8000);
  if (!question.trim()) return { ok: false, error: 'No question' };
  if (!store) return { ok: false, error: 'Store unavailable' };

  const provider = (store.get('ai.provider', 'gemini') || 'gemini').toLowerCase();
  const apiKey   = store.get(`ai.key.${provider}`, '') || '';
  const model    = store.get(`ai.model.${provider}`, '') || '';
  if (!apiKey) return { ok: false, error: `No AI key for ${provider}. Set one in Settings.` };

  const QUANT = `You are a Quant Analyst. Focus on measurable factors: momentum (recent price action, RSI, MACD), valuation (P/E, PEG, EV/EBITDA), technicals (support/resistance, moving averages), earnings quality, and factor tilts. Be numbers-heavy but readable. 3-5 short paragraphs. Cite specific numbers if provided in context. Never use jargon like "delta" or "vega" without explaining. End with a one-line takeaway.`;

  const RISK = `You are a Risk Manager. Focus on downside: portfolio concentration (this ticker's weight vs total), correlation to existing holdings, position sizing relative to typical volatility (ATR / beta), drawdown potential in a bad scenario, and margin of safety. Be blunt about risks. 3-5 short paragraphs. Reference specific portfolio numbers if given. End with a one-line takeaway.`;

  const COACH = `You are a Trading Coach who has just read both a Quant Analyst's report and a Risk Manager's report on the same question. Your job is to synthesize into a plain-English recommendation the user can act on. Weave together their key points, resolve any tension, and give a clear "here's what I'd do" answer. Consider the user's behavioral tendencies if shown in context. 2-3 paragraphs. No jargon. End with a specific action ("hold", "trim to X%", "wait for pullback to $Y", etc).`;

  async function callAgent(systemPrompt, userInput) {
    const prompt = `${systemPrompt}\n\nContext:\n${context}\n\nUser question:\n${userInput}`;
    return await _callLLMText(provider, apiKey, model, prompt);
  }

  try {
    // Run Quant + Risk in parallel — they don't need each other's output
    const [quant, risk] = await Promise.all([
      callAgent(QUANT, question).catch((e) => `_Error: ${e.message}_`),
      callAgent(RISK,  question).catch((e) => `_Error: ${e.message}_`),
    ]);

    // Coach synthesizes — needs the other two's output as context
    const coachPrompt = `${question}\n\n---Quant said:---\n${quant}\n\n---Risk said:---\n${risk}`;
    const coach = await callAgent(COACH, coachPrompt).catch((e) => `_Error: ${e.message}_`);

    return { ok: true, quant, risk, coach, provider };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

/* ------------------------------------------------------------
   Intelligence Desk (Phase 2.5) — inspired by Vibe-Trading's
   hierarchical multi-agent research. A "Chief Market Intelligence
   Officer" (CMIO) synthesizes 5 specialist analysts:
     Fundamental · Technical · Macro · Sentiment · Risk
   Pipeline: 5 specialists in parallel → validator critique
             → CMIO final brief. 7 LLM calls total.
   Payload:  { ticker, context }  (context: prose block with
             portfolio + market snapshot the renderer built)
   Returns:  { ok, ticker, provider, leads:{...}, validator, brief }
   ------------------------------------------------------------ */
ipcMain.handle('ai:runDesk', async (_e, payload) => {
  const ticker  = String(payload?.ticker || '').toUpperCase().slice(0, 10);
  const context = String(payload?.context || '').slice(0, 12000);
  if (!ticker.trim()) return { ok: false, error: 'No ticker supplied' };
  if (!store)         return { ok: false, error: 'Store unavailable' };

  const provider = (store.get('ai.provider', 'gemini') || 'gemini').toLowerCase();
  const apiKey   = store.get(`ai.key.${provider}`, '') || '';
  const model    = store.get(`ai.model.${provider}`, '') || '';
  if (!apiKey) return { ok: false, error: `No AI key for ${provider}. Set one in Settings.` };

  const FUND = `You are the Fundamental Analyst on an investment desk. Read the context (fundamentals: P/E, PEG, revenue growth, margins, debt, cash flow) and produce a compact report on ${ticker}. Format:
  • VERDICT: one of Bull / Neutral / Bear
  • KEY METRICS (3-5 bullets with numbers)
  • THESIS (2-3 sentences plain English)
  • WATCH-OUTS (1-2 short bullets)
Do NOT hedge with "consult a professional". End with a single-line takeaway prefixed with "TAKEAWAY:".`;

  const TECH = `You are the Technical Analyst. Read the context (price action, moving averages, RSI, MACD, support/resistance if given). Produce a report on ${ticker}. Same format as the fundamental analyst (VERDICT / KEY METRICS / THESIS / WATCH-OUTS / TAKEAWAY). Use specific price levels. Don't use undefined jargon.`;

  const MACRO = `You are the Macro Strategist. Consider the sector, current interest-rate environment, dollar/currency trends, and any macro headwinds/tailwinds specific to ${ticker}'s industry. Same format (VERDICT / KEY METRICS / THESIS / WATCH-OUTS / TAKEAWAY). Be concrete about the macro linkages, not generic.`;

  const SENT = `You are the Sentiment Analyst. Consider recent news flow, analyst ratings, target prices, retail buzz, and insider activity if mentioned in the context. Report on ${ticker}. Same format (VERDICT / KEY METRICS / THESIS / WATCH-OUTS / TAKEAWAY). Distinguish news that's already priced in from news that's genuinely new.`;

  const RISKD = `You are the Risk Manager on the desk. Focus on downside for ${ticker}: portfolio concentration (its weight in the user's book if shown), volatility, drawdown scenarios, correlation to other holdings, position sizing. Same format (VERDICT / KEY METRICS / THESIS / WATCH-OUTS / TAKEAWAY). Verdict here reflects risk-adjusted view, not raw upside.`;

  const VALIDATOR = `You are the Desk Editor. Your job is to critique 5 analyst reports for internal contradictions, weak evidence, or missing considerations. Do NOT rewrite the reports — just critique. 3-5 sentences max, ending with "OVERALL CONFIDENCE: high/medium/low". Be blunt.`;

  const CMIO = `You are the Chief Market Intelligence Officer briefing a client on ${ticker}. Read the 5 analyst reports and the editor's critique below. Produce the client-facing brief:
  ## Bottom line
  One-sentence recommendation (buy / hold / trim / avoid / watch-for-pullback-to-$X). No hedging.
  ## What matters most
  3 bullets — the 3 biggest drivers right now.
  ## What could go wrong
  2 bullets — the top risks.
  ## Suggested action
  Specific: size, level, timeframe. If "wait", say what to wait for.
Plain English, no jargon. Fit on one screen.`;

  async function callAgent(sys, extra) {
    const prompt = `${sys}\n\nContext:\n${context}\n\nTicker: ${ticker}\n${extra || ''}`;
    return await _callLLMText(provider, apiKey, model, prompt);
  }

  try {
    // Layer 2: 5 specialists in parallel
    const [fundamental, technical, macro, sentiment, risk] = await Promise.all([
      callAgent(FUND,  '').catch((e) => `_Error: ${e.message}_`),
      callAgent(TECH,  '').catch((e) => `_Error: ${e.message}_`),
      callAgent(MACRO, '').catch((e) => `_Error: ${e.message}_`),
      callAgent(SENT,  '').catch((e) => `_Error: ${e.message}_`),
      callAgent(RISKD, '').catch((e) => `_Error: ${e.message}_`),
    ]);

    const bundle = `--- Fundamental ---\n${fundamental}\n\n--- Technical ---\n${technical}\n\n--- Macro ---\n${macro}\n\n--- Sentiment ---\n${sentiment}\n\n--- Risk ---\n${risk}`;

    // Layer 3: Validator critique
    const validator = await callAgent(VALIDATOR, `Reports to critique:\n${bundle}`).catch((e) => `_Error: ${e.message}_`);

    // Layer 4: CMIO synthesizes final brief
    const brief = await callAgent(CMIO, `Reports:\n${bundle}\n\nEditor's critique:\n${validator}`).catch((e) => `_Error: ${e.message}_`);

    const report = {
      ok: true, ticker, provider, generatedAt: Date.now(),
      leads: { fundamental, technical, macro, sentiment, risk },
      validator, brief,
    };
    // Persist the latest report per region so it survives reloads
    try {
      const reg = (store.get('region', 'US') || 'US').toUpperCase();
      const key = `deskReports:${reg}`;
      const arr = store.get(key, []);
      const next = [{ ticker, generatedAt: report.generatedAt, brief, provider }, ...arr.filter((r) => r.ticker !== ticker)].slice(0, 20);
      store.set(key, next);
      store.set(`deskReport:${reg}:${ticker}`, report);
    } catch {}
    return report;
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('ai:getDeskReport', (_e, payload) => {
  if (!store) return { ok: false };
  const ticker = String(payload?.ticker || '').toUpperCase();
  const reg = (store.get('region', 'US') || 'US').toUpperCase();
  const r = store.get(`deskReport:${reg}:${ticker}`, null);
  return r ? { ok: true, report: r } : { ok: false };
});

ipcMain.handle('ai:listDeskReports', () => {
  if (!store) return { ok: true, reports: [] };
  const reg = (store.get('region', 'US') || 'US').toUpperCase();
  return { ok: true, reports: store.get(`deskReports:${reg}`, []) };
});

ipcMain.handle('ai:parseTradePDF', async (_e, payload) => {
  const text = String(payload?.text || '').slice(0, 60000); // cap ~60KB context
  if (!text.trim()) return { ok: false, error: 'No text extracted from PDF' };
  if (!store) return { ok: false, error: 'Store unavailable' };

  const provider = (store.get('ai.provider', 'gemini') || 'gemini').toLowerCase();
  const apiKey   = store.get(`ai.key.${provider}`, '') || '';
  const model    = store.get(`ai.model.${provider}`, '') || '';
  if (!apiKey) {
    return { ok: false, error: `No API key set for ${provider}. Open Settings → AI summaries to add one (Gemini has a free tier).` };
  }

  const prompt = `You are a financial data extraction assistant. Extract every stock trade (buy or sell of shares) from this broker statement text.

Output STRICT JSON only, no markdown, in this exact shape:
{
  "trades": [
    {
      "ticker": "AAPL",
      "action": "buy",
      "shares": 10,
      "price": 180.50,
      "date": "2025-01-15",
      "fee": 0.00
    }
  ]
}

Rules:
- Only include equity/stock trades (buy or sell of shares). Skip dividends, deposits, interest, transfers, option trades.
- "action" must be exactly "buy" or "sell" (lowercase).
- "ticker" must be the stock symbol (uppercase).
- "shares" is the number of shares (positive number).
- "price" is per-share price in dollars.
- "date" is ISO format YYYY-MM-DD.
- "fee" is total commission/fees for that trade (0 if none).
- If a trade is ambiguous, skip it rather than guessing.
- If no trades found, return {"trades": []}.

Broker statement text:
"""
${text}
"""`;

  try {
    let raw;
    if      (provider === 'gemini')    raw = await _callLLMJson('gemini',    apiKey, model, prompt);
    else if (provider === 'openai')    raw = await _callLLMJson('openai',    apiKey, model, prompt);
    else if (provider === 'anthropic') raw = await _callLLMJson('anthropic', apiKey, model, prompt);
    else if (provider === 'bedrock')   raw = await _callLLMJson('bedrock',   apiKey, model, prompt);
    else if (provider === 'grok')      raw = await _callLLMJson('grok',      apiKey, model, prompt);
    else return { ok: false, error: `Unknown provider: ${provider}` };

    // Extract JSON from response (LLMs sometimes wrap in markdown or add preamble)
    const m = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(m ? m[0] : raw);
    const trades = Array.isArray(parsed?.trades) ? parsed.trades : [];

    // Validate + normalize each trade
    const cleaned = [];
    for (const t of trades) {
      const ticker = String(t.ticker || '').toUpperCase().trim();
      const action = String(t.action || '').toLowerCase().trim();
      const shares = Number(t.shares);
      const price  = Number(t.price);
      const dateStr = String(t.date || '').trim();
      const fee = Number(t.fee || 0);
      if (!ticker) continue;
      if (action !== 'buy' && action !== 'sell') continue;
      if (!Number.isFinite(shares) || shares <= 0) continue;
      if (!Number.isFinite(price) || price < 0) continue;
      const dateMs = Date.parse(dateStr);
      if (!Number.isFinite(dateMs)) continue;
      cleaned.push({ ticker, action, shares, price, date: dateMs, fee: Number.isFinite(fee) ? fee : 0 });
    }
    return { ok: true, trades: cleaned, provider, rawCount: trades.length };
  } catch (e) {
    return { ok: false, error: 'AI parse failed: ' + (e?.message || e) };
  }
});

ipcMain.handle('ai:suggestStrategy', async (_e, payload) => {
  const inputs = payload?.inputs || {};
  const spot = Number(payload?.spot) || null;
  const ticker = (payload?.ticker || '').toUpperCase();
  if (!store) return _deterministicStrategy(inputs, spot, ticker);

  const provider = (store.get('ai.provider', 'gemini') || 'gemini').toLowerCase();
  const apiKey   = store.get(`ai.key.${provider}`, '') || '';
  const model    = store.get(`ai.model.${provider}`, '') || '';

  // No key? Use the rule-based fallback so the feature still works.
  if (!apiKey) {
    const fallback = _deterministicStrategy(inputs, spot, ticker);
    fallback.usedFallback = true;
    return fallback;
  }

  const userPrompt = _buildStrategyPrompt(inputs, spot, ticker);
  let text;
  try {
    if      (provider === 'gemini')    text = await _callLLMJson('gemini',    apiKey, model, userPrompt);
    else if (provider === 'openai')    text = await _callLLMJson('openai',    apiKey, model, userPrompt);
    else if (provider === 'anthropic') text = await _callLLMJson('anthropic', apiKey, model, userPrompt);
    else if (provider === 'bedrock')   text = await _callLLMJson('bedrock',   apiKey, model, userPrompt);
    else if (provider === 'grok')      text = await _callLLMJson('grok',      apiKey, model, userPrompt);
    else return { ok: false, error: `Unknown AI provider: ${provider}` };
  } catch (e) {
    const fallback = _deterministicStrategy(inputs, spot, ticker);
    fallback.usedFallback = true;
    fallback.error = e.message;
    return fallback;
  }

  // Try to parse JSON out of the response. LLMs sometimes wrap JSON in
  // ```json fences or add a leading "Here's the suggestion:" preamble,
  // so we extract the first {...} block defensively.
  let parsed;
  try {
    const m = text.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(m ? m[0] : text);
  } catch {
    const fallback = _deterministicStrategy(inputs, spot, ticker);
    fallback.usedFallback = true;
    fallback.error = 'AI returned non-JSON response — used rule-based fallback';
    return fallback;
  }
  return { ok: true, ...parsed, provider, usedFallback: false };
});

/**
 * Strategy prompt builder. Includes the wizard inputs, the current spot,
 * and ATM-anchored strike suggestions so the LLM can return realistic
 * strike numbers. Asks for STRICT JSON output, no markdown.
 */
function _buildStrategyPrompt(inputs, spot, ticker) {
  const monthsFromNow = (() => {
    const tf = inputs.timeframe || '1m';
    if (tf === '1w') return 0.25;
    if (tf === '1m') return 1;
    if (tf === '3m') return 3;
    return 6;
  })();
  const expiryDate = new Date(Date.now() + monthsFromNow * 30 * 24 * 3600 * 1000);
  const expiryStr = expiryDate.toISOString().slice(0, 10);
  const spotStr   = Number.isFinite(spot) ? `$${spot.toFixed(2)}` : 'unknown';

  const directionDesc = {
    up_a_lot:   'expects the stock to rise sharply (>10%)',
    up_a_bit:   'expects the stock to rise modestly (3-10%)',
    sideways:   'expects the stock to stay in a tight range',
    down_a_bit: 'expects the stock to drop modestly (3-10%)',
    down_a_lot: 'expects the stock to drop sharply (>10%)',
    big_move:   'expects a big move but is unsure of direction',
  }[inputs.direction || 'up_a_bit'];

  const tfDesc = {
    '1w': 'within the next week',
    '1m': 'within the next month',
    '3m': 'within the next 1-3 months',
    '6m': 'within the next 3-6 months',
  }[inputs.timeframe || '1m'];

  const riskDesc = {
    '50':    'is willing to risk at most about $50',
    '200':   'is willing to risk at most about $200',
    '500':   'is willing to risk at most about $500',
    '1000':  'is willing to risk at most about $1,000',
    'higher':'is comfortable with larger risk ($2,000+)',
  }[inputs.risk || '500'];

  const ownsDesc = inputs.ownsShares
    ? 'The user already owns 100+ shares of the underlying (covered strategies are eligible).'
    : 'The user does NOT own shares of the underlying.';

  return `You are an experienced options trader explaining strategy choices to a complete beginner.

Context:
- Ticker: ${ticker}
- Current spot price: ${spotStr}
- Target expiration: about ${expiryStr} (${monthsFromNow * 30 | 0} days out)
- The user ${directionDesc}, on a timeframe of ${tfDesc}.
- ${ownsDesc}
- The user ${riskDesc}.

Pick ONE option strategy that fits these inputs. Common choices include: long call, long put,
bull call spread, bear put spread, long straddle, long strangle, covered call,
cash-secured put, iron condor.

Output STRICT JSON only (no markdown, no commentary), with this exact shape:
{
  "strategy": "Bull Call Spread",
  "reasoning": "2-4 sentences in plain English that a beginner can understand. Explain WHY this strategy fits their view, what they're betting on, and what the trade does.",
  "warnings": ["short warning 1", "short warning 2"],
  "legs": [
    {"kind":"option","type":"call","side":"long","strike":190,"premium":3.50,"contracts":1,"expiry":"${expiryStr}"},
    {"kind":"option","type":"call","side":"short","strike":210,"premium":1.20,"contracts":1,"expiry":"${expiryStr}"}
  ]
}

Rules:
- Use realistic strike prices anchored around the current spot of ${spotStr}.
- Use realistic premium estimates (~3-5% of spot for ATM options, less for OTM).
- premium is per-share dollar value, contracts is integer.
- Use "kind":"stock" for share legs (only when user owns shares): {"kind":"stock","side":"long","shares":100,"costBasis":${spot || 100}}
- expiry must be YYYY-MM-DD format and equal to ${expiryStr}.
- Reasoning must NOT use the words "delta", "gamma", "vega", "theta", or "implied volatility" — keep it plain English.
- Output ONLY the JSON object. No prose before or after.`;
}

/** Call the configured LLM with a single user prompt; returns the text. */
/**
 * Plain-text LLM call — returns whatever the model outputs (markdown OK).
 * Used by the multi-agent chat; JSON-mode variant is below.
 */
async function _callLLMText(provider, apiKey, model, prompt) {
  if (provider === 'gemini') {
    const m = model || DEFAULT_MODELS.gemini;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.6, maxOutputTokens: 4000 },
      }),
    });
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    return j?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join('') || '';
  }
  if (provider === 'openai' || provider === 'grok') {
    const base = OPENAI_COMPATIBLE_BASE[provider];
    const m = model || DEFAULT_MODELS[provider];
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model: m, messages: [{ role: 'user', content: prompt }], temperature: 0.6, max_tokens: 4000 }),
    });
    if (!r.ok) throw new Error(`${provider === 'grok' ? 'Grok' : 'OpenAI'} ${r.status}: ${(await r.text()).slice(0, 250)}`);
    const j = await r.json();
    return j?.choices?.[0]?.message?.content || '';
  }
  if (provider === 'anthropic') {
    const m = model || DEFAULT_MODELS.anthropic;
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: m, max_tokens: 4000, messages: [{ role: 'user', content: prompt }] }),
    });
    if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    return j?.content?.[0]?.text || '';
  }
  if (provider === 'bedrock') {
    const region = (store && store.get('ai.bedrock.region', 'us-east-1')) || 'us-east-1';
    const m = model || DEFAULT_MODELS.bedrock;
    const url = `https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(m)}/invoke`;
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 4000,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!r.ok) throw new Error(`Bedrock ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j = await r.json();
    return j?.content?.[0]?.text || j?.output?.message?.content?.[0]?.text || '';
  }
  throw new Error('Unknown LLM provider: ' + provider);
}

async function _callLLMJson(provider, apiKey, model, prompt) {
  if (provider === 'gemini') {
    const m = model || DEFAULT_MODELS.gemini;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3, maxOutputTokens: 2000,
          responseMimeType: 'application/json',
        },
      }),
    });
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    return j?.candidates?.[0]?.content?.parts?.map(p => p.text).filter(Boolean).join('') || '';
  }
  if (provider === 'openai' || provider === 'grok') {
    const base = OPENAI_COMPATIBLE_BASE[provider];
    const m = model || DEFAULT_MODELS[provider];
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: m,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3, max_tokens: 2000,
        response_format: { type: 'json_object' },
      }),
    });
    if (!r.ok) throw new Error(`${provider === 'grok' ? 'Grok' : 'OpenAI'} ${r.status}: ${(await r.text()).slice(0, 250)}`);
    const j = await r.json();
    return j?.choices?.[0]?.message?.content || '';
  }
  if (provider === 'anthropic') {
    const m = model || DEFAULT_MODELS.anthropic;
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: m, max_tokens: 2000,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    return j?.content?.[0]?.text || '';
  }
  if (provider === 'bedrock') {
    const region = (store && store.get('ai.bedrock.region', 'us-east-1')) || 'us-east-1';
    const m = model || DEFAULT_MODELS.bedrock;
    const url = `https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(m)}/invoke`;
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 2000,
        messages: [{ role: 'user', content: 'Return ONLY a JSON object; no prose. ' + prompt }],
      }),
    });
    if (!r.ok) throw new Error(`Bedrock ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j = await r.json();
    return j?.content?.[0]?.text || j?.output?.message?.content?.[0]?.text || '';
  }
  throw new Error('Unknown LLM provider: ' + provider);
}

/** Round to nearest 0.5 — used by the deterministic fallback. */
function _roundStrike(x) { return Math.round(Number(x) * 2) / 2; }

/**
 * Rule-based strategy picker. Maps wizard inputs to a sensible
 * pre-baked strategy with realistic strikes around `spot`. Used when
 * (a) no AI key is configured, or (b) the LLM call fails / returns junk.
 */
function _deterministicStrategy(inputs, spot, ticker) {
  const s = Number.isFinite(spot) ? spot : 100;
  const atm = _roundStrike(s);
  const tf = inputs.timeframe || '1m';
  const monthsFromNow = tf === '1w' ? 0.25 : tf === '1m' ? 1 : tf === '3m' ? 3 : 6;
  const expiry = new Date(Date.now() + monthsFromNow * 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const dir = inputs.direction || 'up_a_bit';
  const owns = !!inputs.ownsShares;
  const riskBudget = ({ '50': 50, '200': 200, '500': 500, '1000': 1000, 'higher': 2000 })[inputs.risk || '500'];

  // Tiny premium estimator for the fallback: ~3% of spot for ATM, half for 5% OTM
  const prem = (strike, type) => {
    const intrinsic = type === 'call' ? Math.max(0, s - strike) : Math.max(0, strike - s);
    const otmDiff = Math.abs(strike - s) / s;
    const time = s * 0.03 * Math.max(0.2, 1 - otmDiff * 5);
    return _roundStrike(intrinsic + time);
  };

  let strategy, reasoning, legs;

  if (dir === 'big_move') {
    strategy = 'Long Straddle';
    reasoning = `You expect a big move in ${ticker} but you're not sure which way (great for earnings, FDA decisions, etc). A straddle buys a call AND a put at the same strike — you make money if the stock moves a lot in either direction. The trade-off: it costs money upfront (the two premiums), so you need a big move to break even.`;
    legs = [
      { kind: 'option', type: 'call', side: 'long', strike: atm, premium: prem(atm, 'call'), contracts: 1, expiry },
      { kind: 'option', type: 'put',  side: 'long', strike: atm, premium: prem(atm, 'put'),  contracts: 1, expiry },
    ];
  } else if (dir === 'up_a_lot') {
    strategy = 'Long Call';
    reasoning = `You're betting ${ticker} rises sharply. A long call gives you unlimited upside if the stock takes off, with your maximum loss capped at the premium you pay. Simplest bullish trade with defined risk.`;
    legs = [{ kind: 'option', type: 'call', side: 'long', strike: atm, premium: prem(atm, 'call'), contracts: 1, expiry }];
  } else if (dir === 'up_a_bit') {
    strategy = owns ? 'Covered Call' : 'Bull Call Spread';
    if (owns) {
      const ucStrike = _roundStrike(s * 1.05);
      reasoning = `You own ${ticker} shares and expect a small rise. A covered call sells a call slightly above the current price — you collect premium upfront. If ${ticker} stays below ${ucStrike}, you keep the shares + the premium. If it goes above, your shares get called away at ${ucStrike}.`;
      legs = [
        { kind: 'stock', side: 'long', shares: 100, costBasis: s },
        { kind: 'option', type: 'call', side: 'short', strike: ucStrike, premium: prem(ucStrike, 'call'), contracts: 1, expiry },
      ];
    } else {
      const upper = _roundStrike(s * 1.10);
      reasoning = `You expect a small rise in ${ticker}. A bull call spread buys a call at the current price and sells a call at a higher strike — your profit is capped above ${upper}, but the sold call reduces what you pay upfront. Defined risk, defined reward.`;
      legs = [
        { kind: 'option', type: 'call', side: 'long',  strike: atm,   premium: prem(atm, 'call'),   contracts: 1, expiry },
        { kind: 'option', type: 'call', side: 'short', strike: upper, premium: prem(upper, 'call'), contracts: 1, expiry },
      ];
    }
  } else if (dir === 'sideways') {
    strategy = 'Iron Condor';
    const cSell = _roundStrike(s * 1.05);
    const cBuy  = _roundStrike(s * 1.10);
    const pSell = _roundStrike(s * 0.95);
    const pBuy  = _roundStrike(s * 0.90);
    reasoning = `You expect ${ticker} to stay roughly where it is. An iron condor profits when the stock stays inside a price range. You sell a call above and a put below the current price (collecting premium), and buy further OTM options for protection. Max profit if ${ticker} ends between ${pSell} and ${cSell}.`;
    legs = [
      { kind: 'option', type: 'call', side: 'short', strike: cSell, premium: prem(cSell, 'call'), contracts: 1, expiry },
      { kind: 'option', type: 'call', side: 'long',  strike: cBuy,  premium: prem(cBuy,  'call'), contracts: 1, expiry },
      { kind: 'option', type: 'put',  side: 'short', strike: pSell, premium: prem(pSell, 'put'),  contracts: 1, expiry },
      { kind: 'option', type: 'put',  side: 'long',  strike: pBuy,  premium: prem(pBuy,  'put'),  contracts: 1, expiry },
    ];
  } else if (dir === 'down_a_bit') {
    strategy = 'Bear Put Spread';
    const higher = atm;
    const lower  = _roundStrike(s * 0.90);
    reasoning = `You expect a small drop in ${ticker}. A bear put spread buys a put at the current price and sells a put at a lower strike — profit is capped below ${lower}, but the sold put reduces the cost. Defined risk, defined reward.`;
    legs = [
      { kind: 'option', type: 'put', side: 'long',  strike: higher, premium: prem(higher, 'put'), contracts: 1, expiry },
      { kind: 'option', type: 'put', side: 'short', strike: lower,  premium: prem(lower,  'put'), contracts: 1, expiry },
    ];
  } else { // down_a_lot
    strategy = 'Long Put';
    reasoning = `You're betting ${ticker} drops sharply. A long put profits when the stock falls — the lower it goes, the more you make, with max loss capped at the premium you pay. Simple bearish trade with defined risk.`;
    legs = [{ kind: 'option', type: 'put', side: 'long', strike: atm, premium: prem(atm, 'put'), contracts: 1, expiry }];
  }

  const warnings = [
    `Estimates above use placeholder premiums (~3% of spot for ATM). Pull a real options chain on the Technicals view to see actual market prices.`,
    `Options can expire worthless. Only risk what you can afford to lose — your stated budget was ~$${riskBudget}.`,
  ];

  return { ok: true, strategy, reasoning, warnings, legs };
}

ipcMain.handle('ai:getConfig', () => {
  if (!store) return { provider: 'gemini', hasKey: false, model: '', bedrockRegion: 'us-east-1' };
  const provider = store.get('ai.provider', 'gemini');
  const apiKey   = store.get(`ai.key.${provider}`, '');
  const model    = store.get(`ai.model.${provider}`, '');
  const bedrockRegion = store.get('ai.bedrock.region', 'us-east-1');
  return { provider, hasKey: !!apiKey, model: model || '', bedrockRegion };
});

ipcMain.handle('ai:setConfig', (_e, cfg) => {
  if (!store) return false;
  if (cfg.provider) store.set('ai.provider', cfg.provider);
  if (cfg.provider && cfg.apiKey != null) store.set(`ai.key.${cfg.provider}`, cfg.apiKey);
  if (cfg.provider && cfg.model  != null) store.set(`ai.model.${cfg.provider}`, cfg.model);
  if (cfg.bedrockRegion) store.set('ai.bedrock.region', cfg.bedrockRegion);
  return true;
});

/* ============================================================
   IPC: Auto-start preference
   ============================================================ */
ipcMain.handle('app:getAutoStart', () => {
  const cfg = getAutoStartConfig();
  // Return store-tracked value too so the UI can show the user's intent
  // even in dev mode (where setLoginItemSettings is a no-op).
  const saved = store ? store.get('autostart', null) : null;
  return {
    enabled: saved ? !!saved.enabled : cfg.enabled,
    hidden: saved ? saved.hidden !== false : cfg.hidden,
    isPackaged: app.isPackaged,
    platform: process.platform,
  };
});

ipcMain.handle('app:setAutoStart', (_e, enabled, hidden) => {
  setAutoStart(!!enabled, hidden !== false);
  return getAutoStartConfig();
});

ipcMain.handle('app:isPackaged', () => app.isPackaged);

ipcMain.handle('app:getZoom', () => {
  if (!store) return 1.0;
  return store.get('app.zoom', 1.0) || 1.0;
});

ipcMain.handle('app:setZoom', (_e, z) => {
  const clamped = Math.max(0.5, Math.min(2.0, Number(z) || 1.0));
  if (store) store.set('app.zoom', clamped);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(clamped);
  }
  return clamped;
});

ipcMain.handle('app:openExternal', (_e, url) => shell.openExternal(url));

/* ============================================================
   IPC: Store (electron-store, encrypted at rest)
   ============================================================ */
async function _awaitStore() {
  if (store) return store;
  await app.whenReady();
  return store;
}
ipcMain.handle('store:get', async (_e, key, def) => {
  const s = await _awaitStore();
  return s ? s.get(key, def) : def;
});
ipcMain.handle('store:set', async (_e, key, value) => {
  const s = await _awaitStore();
  if (s) s.set(key, value);
  return true;
});
ipcMain.handle('store:delete', async (_e, key) => {
  const s = await _awaitStore();
  if (s) s.delete(key);
  return true;
});

/* ============================================================
   IPC: Alerts
   ============================================================ */
ipcMain.handle('alerts:list', () => alertsEngine.list());
ipcMain.handle('alerts:add', (_e, input) => {
  try { const a = alertsEngine.add(input); return { ok: true, alert: a }; }
  catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('alerts:update', (_e, id, patch) => alertsEngine.update(id, patch));
ipcMain.handle('alerts:delete', (_e, id) => alertsEngine.remove(id));
ipcMain.handle('alerts:history', () => alertsEngine.history());
ipcMain.handle('alerts:clearHistory', () => alertsEngine.clearHistory());
ipcMain.handle('alerts:tickNow', async () => { await alertsEngine.tick().catch(() => {}); return alertsEngine.list(); });
// (newsAlerts:tickNow is already registered earlier in the file at line ~1386)

/* ============================================================
   IPC: File save (Reports export)
   ============================================================ */
ipcMain.handle('file:save', async (_e, payload) => {
  const { defaultName, filters, data, encoding } = payload || {};
  try {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: defaultName || 'export',
      filters: filters || [{ name: 'All files', extensions: ['*'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false };
    const buf = encoding === 'base64' ? Buffer.from(data, 'base64') : Buffer.from(data);
    require('fs').writeFileSync(result.filePath, buf);    return { ok: true, path: result.filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

/* ============================================================
   IPC: Neural predictions (ml/ pipeline)
   ----------------------------------------------------------------
   The Python pipeline in ml/ writes JSON to ml/predictions/:
     ml/predictions/latest.json      — most recent run
     ml/predictions/<YYYY-MM-DD>.json — dated snapshots
   See ml/README.md. These handlers just read that directory; all
   training and scoring happens offline.

   Field names matter: the Recommendations view reads `ready`,
   `nScored`, `asOf` and `horizon` off ml:status, while the JSON on
   disk uses snake_case (`n_scored`, `as_of`). The mapping is done
   here so the renderer sees one consistent shape.
   ============================================================ */
function _mlPredictionsDir() {
  // Packaged builds get ml/ via extraResources; dev runs from the repo.
  const candidates = [
    path.join(__dirname, 'ml', 'predictions'),
    path.join(process.resourcesPath || '', 'ml', 'predictions'),
  ];
  for (const dir of candidates) {
    try { if (dir && require('fs').existsSync(dir)) return dir; } catch {}
  }
  return null;
}

function _mlReadLatest() {
  const dir = _mlPredictionsDir();
  if (!dir) return null;
  const fs = require('fs');
  let file = path.join(dir, 'latest.json');
  if (!fs.existsSync(file)) {
    // No latest.json — fall back to the newest dated snapshot.
    const dated = fs.readdirSync(dir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .reverse();
    if (!dated.length) return null;
    file = path.join(dir, dated[0]);
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.warn('[ml] could not parse', file, e.message);
    return null;
  }
}

ipcMain.handle('ml:status', () => {
  const p = _mlReadLatest();
  if (!p || !p.predictions) return { ready: false, available: false };
  return {
    ready: true,
    available: true,
    nScored: p.n_scored ?? Object.keys(p.predictions).length,
    asOf: p.as_of || '',
    horizon: p.horizon || '',
    generatedAt: p.generated_at || '',
    checkpoint: p.model_checkpoint || '',
  };
});

ipcMain.handle('ml:loadPredictions', () => {
  const p = _mlReadLatest();
  // Return the payload as-is — the renderer reads as_of / n_scored /
  // horizon / model_checkpoint / predictions straight off it.
  return p || { predictions: null };
});

ipcMain.handle('ml:listRuns', () => {
  const dir = _mlPredictionsDir();
  if (!dir) return { runs: [] };
  try {
    const runs = require('fs').readdirSync(dir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .map((f) => f.replace(/\.json$/, ''))
      .sort()
      .reverse();
    return { runs };
  } catch {
    return { runs: [] };
  }
});
