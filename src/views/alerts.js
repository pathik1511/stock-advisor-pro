/* ==========================================================
   Stock Advisor Pro — Alerts view
   ----------------------------------------------------------
   UI for buy-below / sell-above price alerts. Persistence and
   the actual price polling live in main.js (so alerts keep
   firing when the window is closed). This view just renders
   state and dispatches CRUD via window.api.alerts*.
   ========================================================== */
(function () {
  'use strict';

  let unsubFired = null;
  let unsubOpenSym = null;

  function fmtMoney(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    // Region-aware: ₹ in India, $ in US (fmt.usd is the global region-aware formatter)
    return (window.fmt && window.fmt.usd) ? window.fmt.usd(n, 2) : '$' + Number(n).toFixed(2);
  }
  function fmtTime(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      return d.toLocaleString();
    } catch { return iso; }
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  function statusPill(a) {
    if (!a.enabled) {
      return `<span class="pill" style="background:#1f2b4a;color:var(--muted)">Disabled</span>`;
    }
    if (a.triggeredAt && a.mode === 'one_shot') {
      return `<span class="pill amber">Fired</span>`;
    }
    if (a.lastPrice != null) {
      const armed = a.condition === 'below'
        ? a.lastPrice > a.threshold
        : a.lastPrice < a.threshold;
      return armed
        ? `<span class="pill green">Armed</span>`
        : `<span class="pill red">Triggered</span>`;
    }
    return `<span class="pill" style="background:#1a2440;color:var(--accent)">Pending</span>`;
  }

  function distanceLabel(a) {
    if (a.lastPrice == null) return '';
    const diff = a.lastPrice - a.threshold;
    const pct = (diff / a.threshold) * 100;
    const sign = diff >= 0 ? '+' : '';
    return `<span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);color:${diff >= 0 ? 'var(--green)' : 'var(--red)'}">${sign}${diff.toFixed(2)} (${sign}${pct.toFixed(1)}%)</span>`;
  }

  function modeLabel(mode) {
    if (mode === 'cooldown_daily') return 'Daily cooldown';
    if (mode === 'persistent') return 'Persistent';
    return 'One-shot';
  }

  // ---------- HTML scaffolding ----------
  function viewHtml() {
    return `
      <!-- HERO -->
      <section class="mini-hero">
        <div>
          <div class="mh-label">Active alerts</div>
          <div class="mh-value gradient" id="al-hero-active">0</div>
          <div class="mh-change">
            <span id="al-hero-sub">monitor runs every 60s in the background</span>
          </div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">Armed</div><div class="v" id="al-hero-armed">0</div></div>
          <div class="mh-stat"><div class="l">Fired</div><div class="v" id="al-hero-fired">0</div></div>
          <div class="mh-stat"><div class="l">Disabled</div><div class="v" id="al-hero-disabled">0</div></div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>How alerts work</h2>
            <div class="sub" style="max-width:760px;line-height:1.55">
              Get a desktop notification when a stock crosses a price you set. The monitor runs every 60 seconds
              while the app is open <strong>and</strong> in the background (system tray) — close the window and the
              watcher keeps running.
              <br><br>
              <span style="opacity:.85">By default each alert is <em>one-shot</em>: it fires once, then auto-disables
              so you don't get spammed if the price oscillates around your threshold. Re-arm it from the row controls.</span>
            </div>
          </div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2 style="margin:0 0 8px;font-size:var(--fs-2);line-height:var(--lh-2)">Add an alert</h2>
        <div class="grid" style="grid-template-columns: 130px 130px 110px 130px 1fr 100px;gap:8px;align-items:end">
          <div>
            <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-bottom:4px">Ticker</div>
            <input id="al-symbol" type="text" placeholder="AAPL" style="width:100%;" />
          </div>
          <div>
            <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-bottom:4px">Side</div>
            <select id="al-side">
              <option value="buy">Buy when below</option>
              <option value="sell">Sell when above</option>
            </select>
          </div>
          <div>
            <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-bottom:4px">Threshold ($)</div>
            <input id="al-threshold" type="number" step="0.01" min="0" placeholder="180.00" style="width:100%" />
          </div>
          <div>
            <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-bottom:4px">Behavior</div>
            <select id="al-mode">
              <option value="one_shot" selected>One-shot</option>
              <option value="cooldown_daily">Daily cooldown</option>
              <option value="persistent">Persistent (every check)</option>
            </select>
          </div>
          <div>
            <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-bottom:4px">Notes (optional)</div>
            <input id="al-notes" type="text" placeholder="earnings next week, support level, etc." style="width:100%" />
          </div>
          <div>
            <button class="btn primary" id="al-add" style="width:100%">Add alert</button>
          </div>
        </div>
        <div class="sub" id="al-add-msg" style="margin-top:8px;font-size:var(--fs-1);line-height:var(--lh-1);display:none"></div>
      </section>

      <!-- News alerts — major headlines for portfolio tickers, populated
           by the background news-alerts engine in main.js -->
      <section class="card" id="al-news-card" style="margin-bottom:16px;display:none">
        <div class="section-head">
          <div>
            <h2 style="display:flex;align-items:center;gap:8px">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/></svg>
              Major portfolio news
            </h2>
            <div class="sub" id="al-news-sub">Important headlines for stocks you own — earnings, M&amp;A, downgrades, FDA, dividends, layoffs.</div>
          </div>
          <div style="display:flex;gap:8px">
            <button class="btn ghost" id="al-news-refresh" title="Check for major news now">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M3 12a9 9 0 1 1 3 6.7"/><path d="M3 21v-6h6"/></svg>
              Check news
            </button>
          </div>
        </div>
        <div id="al-news-list" class="news-alerts-list"></div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Active alerts</h2>
            <div class="sub" id="al-active-sub">No alerts yet.</div>
          </div>
          <div style="display:flex;gap:8px">
            <button class="btn ghost" id="al-refresh" title="Force re-check now">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M3 12a9 9 0 1 1 3 6.7"/><path d="M3 21v-6h6"/></svg>
              Check now
            </button>
          </div>
        </div>
        <div style="overflow:auto;border:1px solid var(--border-soft);border-radius:16px">
          <table id="al-table" style="width:100%">
            <thead>
              <tr>
                <th style="width:80px">Ticker</th>
                <th style="width:120px">Side</th>
                <th style="width:120px">Threshold</th>
                <th style="width:120px">Last price</th>
                <th style="width:130px">Distance</th>
                <th style="width:120px">Status</th>
                <th style="width:130px">Mode</th>
                <th>Notes</th>
                <th style="width:200px"></th>
              </tr>
            </thead>
            <tbody id="al-tbody"></tbody>
          </table>
        </div>
      </section>

      <section class="card">
        <div class="section-head">
          <div>
            <h2>History</h2>
            <div class="sub">Last 200 fires. Click "Check now" above to force a poll.</div>
          </div>
          <div><button class="btn ghost" id="al-clear-history">Clear history</button></div>
        </div>
        <div style="overflow:auto;border:1px solid var(--border-soft);border-radius:16px">
          <table style="width:100%">
            <thead>
              <tr>
                <th style="width:160px">When</th>
                <th style="width:80px">Ticker</th>
                <th style="width:120px">Side</th>
                <th style="width:120px">Threshold</th>
                <th style="width:120px">Price at fire</th>
                <th>Mode</th>
              </tr>
            </thead>
            <tbody id="al-hist-tbody"></tbody>
          </table>
        </div>
      </section>
    `;
  }

  // ---------- Renderers ----------
  /**
   * Render the major-portfolio-news alerts as headline cards.
   * Each card shows: ticker logo + headline + source pill + relative time +
   * "Open" button (links to article) + dismiss button.
   */
  function renderNewsAlerts(rows) {
    const card = document.getElementById('al-news-card');
    const list = document.getElementById('al-news-list');
    const sub  = document.getElementById('al-news-sub');
    if (!card || !list) return;
    if (!rows.length) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    if (sub) sub.textContent = `${rows.length} major headline${rows.length === 1 ? '' : 's'} on stocks in your portfolio.`;

    function fmtRelative(ts) {
      const ms = typeof ts === 'string' ? new Date(ts).getTime() : Number(ts);
      if (!ms) return '';
      const d = Date.now() - ms;
      if (d < 60_000) return 'just now';
      if (d < 3600_000) return `${Math.floor(d / 60_000)}m ago`;
      if (d < 86_400_000) return `${Math.floor(d / 3600_000)}h ago`;
      return `${Math.floor(d / 86_400_000)}d ago`;
    }

    list.innerHTML = rows.map((a) => {
      const logo = window.UI ? window.UI.tickerLogo(a.symbol, 28) : '';
      const when = a.pubTime ? fmtRelative(a.pubTime * 1000) : fmtRelative(a.createdAt);
      const source = a.publisher ? `<span class="news-alert-src">${escapeHtml(a.publisher)}</span>` : '';
      return `
        <div class="news-alert-row" data-id="${a.id}">
          <div class="news-alert-head">
            <div class="news-alert-ticker">${logo}<strong>${escapeHtml(a.symbol)}</strong></div>
            <div class="news-alert-meta">
              ${source}
              <span class="news-alert-when">${when}</span>
            </div>
          </div>
          <div class="news-alert-title">${escapeHtml(a.title || '')}</div>
          ${a.summary ? `<div class="news-alert-summary">${escapeHtml(a.summary)}</div>` : ''}
          <div class="news-alert-actions">
            ${a.url ? `<button class="btn" data-news-act="open" data-url="${escapeHtml(a.url)}">Read article</button>` : ''}
            <button class="btn ghost" data-news-act="chart" data-sym="${escapeHtml(a.symbol)}">Open chart</button>
            <button class="btn ghost" data-news-act="dismiss" data-id="${a.id}">Dismiss</button>
          </div>
        </div>
      `;
    }).join('');

    // Wire actions
    list.querySelectorAll('[data-news-act]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const act = btn.dataset.newsAct;
        if (act === 'open') {
          const url = btn.dataset.url;
          if (url && window.api?.openExternal) window.api.openExternal(url);
        } else if (act === 'chart') {
          const sym = btn.dataset.sym;
          if (sym && typeof window.openTicker === 'function') window.openTicker(sym);
          else if (window.navigate) window.navigate('technicals');
        } else if (act === 'dismiss') {
          const id = btn.dataset.id;
          if (id && window.api?.alertsDelete) {
            await window.api.alertsDelete(id);
            await refresh();
          }
        }
      });
    });
  }

  function renderActive(rows) {
    const body = document.getElementById('al-tbody');
    const sub = document.getElementById('al-active-sub');
    if (!body) return;
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="9" class="sub" style="text-align:center;padding:16px">No alerts yet — add one above.</td></tr>`;
      if (sub) sub.textContent = 'No alerts yet.';
      return;
    }
    if (sub) sub.textContent = `${rows.length} alert${rows.length === 1 ? '' : 's'}.`;

    body.innerHTML = rows.map((a) => {
      const sideLabel = a.side === 'buy'
        ? `<span class="pill green">BUY ${a.condition === 'below' ? '↓' : '↑'}</span>`
        : `<span class="pill red">SELL ${a.condition === 'above' ? '↑' : '↓'}</span>`;
      const reEnable = (!a.enabled || (a.triggeredAt && a.mode === 'one_shot'))
        ? `<button class="btn ghost" data-act="enable" data-id="${a.id}">Re-arm</button>`
        : `<button class="btn ghost" data-act="disable" data-id="${a.id}">Disable</button>`;
      const logo = window.UI ? window.UI.tickerLogo(a.symbol, 26) : '';
      return `
        <tr data-id="${a.id}">
          <td class="cell-ticker with-logo">${logo}<span class="tl-text"><strong>${escapeHtml(a.symbol)}</strong></span></td>
          <td>${sideLabel}</td>
          <td>${fmtMoney(a.threshold)}</td>
          <td>${fmtMoney(a.lastPrice)}</td>
          <td>${distanceLabel(a)}</td>
          <td>${statusPill(a)}</td>
          <td><span class="sub">${modeLabel(a.mode)}</span></td>
          <td><span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">${escapeHtml(a.notes || '')}</span></td>
          <td style="text-align:right">
            ${reEnable}
            <button class="btn ghost" data-act="open"   data-id="${a.id}" title="Open chart">Chart</button>
            <button class="btn ghost" data-act="delete" data-id="${a.id}">×</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  function renderHistory(rows) {
    const body = document.getElementById('al-hist-tbody');
    if (!body) return;
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="6" class="sub" style="text-align:center;padding:16px">No alerts have fired yet.</td></tr>`;
      return;
    }
    body.innerHTML = rows.map((h) => {
      const side = h.side === 'buy'
        ? `<span class="pill green">BUY</span>`
        : `<span class="pill red">SELL</span>`;
      const logo = window.UI ? window.UI.tickerLogo(h.symbol, 22) : '';
      return `
        <tr>
          <td><span class="sub">${escapeHtml(fmtTime(h.ts))}</span></td>
          <td class="cell-ticker with-logo">${logo}<span class="tl-text"><strong>${escapeHtml(h.symbol)}</strong></span></td>
          <td>${side}</td>
          <td>${fmtMoney(h.threshold)}</td>
          <td>${fmtMoney(h.price)}</td>
          <td><span class="sub">${modeLabel(h.mode)}</span></td>
        </tr>
      `;
    }).join('');
  }

  async function refresh() {
    if (!window.api?.alertsList) return;
    const [allList, allHist] = await Promise.all([
      window.api.alertsList(),
      window.api.alertsHistory(),
    ]);
    // Filter to the current region (alerts are tagged on creation with the
    // region the user was in at the time). Legacy alerts default to 'US'.
    const region = window.UI?.getRegion?.()?.key || 'US';
    const list = (allList || []).filter(a => (a.region || 'US') === region);
    const hist = (allHist || []).filter(h => (h.region || 'US') === region);
    // Split: news alerts render as headline cards above the price table
    const priceAlerts = list.filter(a => a.kind !== 'news');
    const newsAlerts  = list.filter(a => a.kind === 'news')
      // Newest first
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    renderNewsAlerts(newsAlerts);
    renderActive(priceAlerts);
    renderHistory(hist);
    // Update hero
    const armed = list.filter(a => a.enabled && !(a.triggeredAt && a.mode === 'one_shot')).length;
    const fired = list.filter(a => a.triggeredAt && a.mode === 'one_shot').length;
    const disabled = list.filter(a => !a.enabled).length;
    const intFmt = (v) => Math.round(v).toString();
    const setNum = (id, val) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (window.UI?.animNumber) window.UI.animNumber(el, val, { formatter: intFmt, duration: 600 });
      else el.textContent = val;
    };
    setNum('al-hero-active', list.length);
    setNum('al-hero-armed', armed);
    setNum('al-hero-fired', fired);
    setNum('al-hero-disabled', disabled);
    const subEl = document.getElementById('al-hero-sub');
    const regionLabel = window.UI?.getRegion?.()?.label || 'US';
    if (subEl) {
      if (list.length === 0) subEl.textContent = `no alerts yet for ${regionLabel} — add one below to start watching`;
      else if (armed > 0) subEl.textContent = `${armed} armed in ${regionLabel} · monitor runs every 60s for all regions`;
      else subEl.textContent = `all ${regionLabel} alerts have fired or are disabled — re-arm or add new ones`;
    }
  }

  // ---------- Event wiring ----------
  function bindAddForm() {
    const btn = document.getElementById('al-add');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const symbol    = (document.getElementById('al-symbol').value || '').trim().toUpperCase();
      const side      = document.getElementById('al-side').value;
      const threshold = parseFloat(document.getElementById('al-threshold').value);
      const mode      = document.getElementById('al-mode').value;
      const notes     = (document.getElementById('al-notes').value || '').trim();
      const msg       = document.getElementById('al-add-msg');

      if (!symbol) { showMsg(msg, 'Enter a ticker.', 'red'); return; }
      if (!Number.isFinite(threshold) || threshold <= 0) { showMsg(msg, 'Enter a positive threshold.', 'red'); return; }

      const condition = side === 'buy' ? 'below' : 'above';
      const region = window.UI?.getRegion?.()?.key || 'US';
      const result = await window.api.alertsAdd({ symbol, side, condition, threshold, mode, notes, region });
      if (!result?.ok) {
        showMsg(msg, 'Could not add: ' + (result?.error || 'unknown'), 'red');
        return;
      }
      // Clear form, refresh, force a quick re-check so the row shows a price right away
      document.getElementById('al-symbol').value = '';
      document.getElementById('al-threshold').value = '';
      document.getElementById('al-notes').value = '';
      showMsg(msg, `Alert added for ${symbol}. Checking current price…`, 'green');
      await window.api.alertsTickNow();
      await refresh();
    });
  }

  function showMsg(el, text, color) {
    if (!el) return;
    el.textContent = text;
    el.style.color = color === 'red' ? 'var(--red)' : color === 'green' ? 'var(--green)' : 'var(--muted)';
    el.style.display = 'block';
    clearTimeout(showMsg._t);
    showMsg._t = setTimeout(() => { el.style.display = 'none'; }, 4500);
  }

  function bindRowActions(root) {
    root.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const id  = btn.dataset.id;
      if (act === 'delete') {
        if (!confirm('Delete this alert?')) return;
        await window.api.alertsDelete(id);
      } else if (act === 'enable') {
        await window.api.alertsUpdate(id, { enabled: true, triggeredAt: null });
      } else if (act === 'disable') {
        await window.api.alertsUpdate(id, { enabled: false });
      } else if (act === 'open') {
        const list = await window.api.alertsList();
        const a = (list || []).find((x) => x.id === id);
        if (a) window.openTicker(a.symbol);
        return;
      }
      await refresh();
    });
  }

  function bindGlobal() {
    const refreshBtn = document.getElementById('al-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = 'Checking…';
      try { await window.api.alertsTickNow(); await refresh(); }
      finally {
        refreshBtn.disabled = false;
        refreshBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M3 12a9 9 0 1 1 3 6.7"/><path d="M3 21v-6h6"/></svg> Check now`;
      }
    });

    const clearBtn = document.getElementById('al-clear-history');
    if (clearBtn) clearBtn.addEventListener('click', async () => {
      if (!confirm('Clear all alert history?')) return;
      await window.api.alertsClearHistory();
      await refresh();
    });

    // News-alerts "Check news" button — forces an immediate poll of portfolio
    // tickers' news feeds and refreshes the list.
    const newsBtn = document.getElementById('al-news-refresh');
    if (newsBtn) newsBtn.addEventListener('click', async () => {
      newsBtn.disabled = true;
      const orig = newsBtn.innerHTML;
      newsBtn.textContent = 'Checking…';
      try {
        if (window.api?.newsAlertsTickNow) await window.api.newsAlertsTickNow();
        await refresh();
      } finally {
        newsBtn.disabled = false;
        newsBtn.innerHTML = orig;
      }
    });
  }

  // ---------- Public render fn ----------
  async function render(root) {
    root.innerHTML = viewHtml();
    bindAddForm();
    bindRowActions(root);
    bindGlobal();
    await refresh();

    // Subscribe to live "alert fired" pushes from main process so the UI
    // refreshes the instant a notification fires.
    if (unsubFired) { try { unsubFired(); } catch {} unsubFired = null; }
    if (window.api?.onAlertFired) {
      unsubFired = window.api.onAlertFired(() => { refresh(); });
    }
    // Same listener for news alerts
    if (window.api?.onNewsAlertFired) {
      const u2 = window.api.onNewsAlertFired((payload) => {
        refresh();
        if (Array.isArray(payload) && payload.length && typeof toast === 'function') {
          const top = payload[0];
          toast(`📰 ${top.ticker}: ${top.article?.title?.slice(0, 80) || 'major news'}`, 'info');
        }
      });
      const oldUnsub = unsubFired;
      unsubFired = () => { try { oldUnsub?.(); } catch {} try { u2?.(); } catch {} };
    }
  }

  // Listen for global "open Alerts" requests from the tray menu — we register
  // this once at module load (not inside render) so it survives view switches.
  if (window.api?.onAlertsOpen) {
    window.api.onAlertsOpen(() => { if (window.navigate) window.navigate('alerts'); });
  }

  window.VIEWS = window.VIEWS || {};
  window.VIEWS.alerts = render;
})();
