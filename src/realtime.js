/**
 * Real-time helper — global dispatcher for Finnhub ticks to views.
 * Usage in a view:
 *   const rt = Realtime.subscribe(['AAPL','MSFT'], (symbol, tick) => { ... });
 *   // later, on view unmount:
 *   rt.dispose();
 */
(function () {
  'use strict';

  const subs = new Map();   // symbol -> count of subscribers
  const handlers = [];      // [{ symbols: Set, cb }]
  const LAST = new Map();   // symbol -> { price, prev, ts }

  window.Realtime = {
    /**
     * Subscribe to live ticks for a list of symbols.
     * Returns an object with .dispose() to unsubscribe.
     */
    subscribe(symbols, cb) {
      const set = new Set((symbols || []).map(s => (s || '').toUpperCase().trim()).filter(Boolean));
      const entry = { symbols: set, cb };
      handlers.push(entry);
      // Tell main process to subscribe for symbols we don't already have
      const toSubscribe = [];
      for (const s of set) {
        const n = (subs.get(s) || 0) + 1;
        subs.set(s, n);
        if (n === 1) toSubscribe.push(s);
      }
      if (toSubscribe.length && window.api?.finnhubSubscribe) {
        window.api.finnhubSubscribe(toSubscribe).catch(() => {});
      }
      return {
        dispose() {
          const idx = handlers.indexOf(entry);
          if (idx >= 0) handlers.splice(idx, 1);
          const toUnsubscribe = [];
          for (const s of set) {
            const n = (subs.get(s) || 0) - 1;
            if (n <= 0) {
              subs.delete(s);
              toUnsubscribe.push(s);
            } else subs.set(s, n);
          }
          if (toUnsubscribe.length && window.api?.finnhubUnsubscribe) {
            window.api.finnhubUnsubscribe(toUnsubscribe).catch(() => {});
          }
        },
      };
    },
    /** Returns last seen tick for a symbol (or undefined) */
    last(symbol) {
      return LAST.get((symbol || '').toUpperCase());
    },
  };

  function dispatch(payload) {
    const sym = (payload.symbol || '').toUpperCase();
    const prev = LAST.get(sym)?.price;
    LAST.set(sym, { price: payload.price, prev, ts: payload.ts, volume: payload.volume });
    for (const h of handlers) {
      if (h.symbols.has(sym)) {
        try { h.cb(sym, payload, prev); } catch (e) { console.warn('[rt cb]', e); }
      }
    }
  }

  // Listen for ticks from main process
  if (window.api?.onTick) {
    window.api.onTick(dispatch);
  }

  /* ---------- Live badge in topbar ---------- */
  function setBadge(state) {
    const el = document.getElementById('live-badge');
    const lbl = document.getElementById('live-label');
    if (!el || !lbl) return;
    el.classList.remove('live', 'delayed', 'offline');
    if (state === 'live')      { el.classList.add('live');     lbl.textContent = 'LIVE'; }
    else if (state === 'offline') { el.classList.add('offline'); lbl.textContent = 'OFFLINE'; }
    else                        { el.classList.add('delayed');  lbl.textContent = 'DELAYED'; }
  }

  async function refreshBadge() {
    try {
      const s = await window.api.finnhubStatus();
      if (!s.hasKey) setBadge('delayed');
      else if (s.connected) setBadge('live');
      else setBadge('offline');
    } catch { setBadge('delayed'); }
  }

  window.addEventListener('DOMContentLoaded', refreshBadge);
  if (window.api?.onFinnhubStatus) window.api.onFinnhubStatus(refreshBadge);
  // Also refresh periodically (in case WS drops silently)
  setInterval(refreshBadge, 10000);

  /* ---------- Price flash helper (for views) ---------- */
  window.flashPrice = function (el, newPrice, prev) {
    if (!el) return;
    if (prev != null && newPrice !== prev) {
      el.classList.remove('tick-up', 'tick-down');
      // Force reflow so the animation can restart
      void el.offsetWidth;
      el.classList.add(newPrice > prev ? 'tick-up' : 'tick-down');
    }
  };
})();
