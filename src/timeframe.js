/**
 * Timeframe control — the one component every graph uses.
 *
 *   Timeframe.html('trend', ['1W','1M'], '1M')  -> chip markup
 *   Timeframe.bind(root, 'trend', (key) => …)   -> click + keyboard handling
 *   Timeframe.trend({ … })                      -> chips + sparklines for a table
 *
 * The last choice for each id is remembered until the app closes, so changing
 * page and coming back doesn't reset the graph.
 */
(function () {
  'use strict';

  const DAY = 86_400_000;
  const DAYS = { '1D': 1, '1W': 7, '1M': 31, '3M': 92, '6M': 183, '1Y': 366, '3Y': 1096, '5Y': 1827, 'ALL': 1827 };
  const YEARS = { '1M': 1 / 12, '3M': 0.25, '6M': 0.5, '1Y': 1, '3Y': 3, '5Y': 5 };
  /** The standard windows. Every graph offers these or a close subset. */
  const WINDOWS = ['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y'];
  const TREND_KEYS = ['1W', '1M', '3M', '6M', 'YTD', '1Y', '5Y'];

  const _jan1 = (now) => new Date(new Date(now).getFullYear(), 0, 1).getTime();
  /** When a window starts, in ms. YTD starts at midnight on January 1. */
  const start = (key, now = Date.now()) => (key === 'YTD' ? _jan1(now) : now - (DAYS[key] || 366) * DAY);
  /**
   * How many days of prices to load. YTD reaches back a week further so the
   * last close of the old year, which YTD is measured from, is included.
   */
  const days = (key, now = Date.now()) => (key === 'YTD' ? Math.ceil((now - _jan1(now)) / DAY) + 7 : DAYS[key] || 366);
  /** Length in years, for projections. */
  const years = (key, now = Date.now()) => (key === 'YTD' ? Math.max(1 / 252, (now - _jan1(now)) / (365.25 * DAY)) : YEARS[key] || 1);
  const _chosen = new Map();

  /** Remembered choice for a graph, if it's still one of the options. */
  function current(id, keys, fallback) {
    const v = _chosen.get(id);
    return keys.includes(v) ? v : fallback;
  }

  function html(id, keys, active, label = 'Timeframe') {
    const on = current(id, keys, active);
    return `<div class="tf-chips" role="group" aria-label="${label}" data-tf-group="${id}">${keys.map((k) =>
      `<button type="button" class="tf-chip ${k === on ? 'active' : ''}" aria-pressed="${k === on}" data-tf-key="${k}">${k}</button>`).join('')}</div>`;
  }

  /** Highlight `key` in every group with this id. */
  function mark(root, id, key) {
    _chosen.set(id, key);
    root.querySelectorAll(`[data-tf-group="${id}"] [data-tf-key]`).forEach((b) => {
      const on = b.dataset.tfKey === key;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function bind(root, id, onPick) {
    root.querySelectorAll(`[data-tf-group="${id}"]`).forEach((g) => {
      g.onclick = (e) => {
        const b = e.target.closest('[data-tf-key]');
        if (!b) return;
        e.stopPropagation();          // chips can sit inside clickable cards
        mark(root, id, b.dataset.tfKey);
        onPick(b.dataset.tfKey);
      };
    });
  }

  /**
   * Trend graphs for a list of tickers, with one shared timeframe.
   *   slot    element that receives the chips
   *   cells   element containing the [attr="TICKER"] cells
   *   header  optional element whose text becomes "3M trend"
   */
  function trend({ id, slot, cells, header, attr, tickers, size }) {
    if (!cells || !tickers.length) { if (slot) slot.innerHTML = ''; return Promise.resolve(); }
    let run = 0;
    const draw = async (key) => {
      const mine = ++run;
      if (header) header.textContent = `${key} trend`;
      const hist = await window.UI.loadSparklineHistory(tickers, { days: days(key) }).catch(() => ({}));
      if (mine !== run) return;       // a newer pick is already loading
      const by = new Map([...cells.querySelectorAll(`[${attr}]`)].map((c) => [c.getAttribute(attr), c]));
      for (const t of tickers) {
        const cell = by.get(t);
        if (cell) cell.innerHTML = window.UI.sparkline(hist[t] || [], size);
      }
    };
    if (slot) {
      slot.innerHTML = html(id, TREND_KEYS, '1M', 'Trend timeframe');
      bind(slot, id, draw);
    }
    return draw(current(id, TREND_KEYS, '1M'));
  }

  window.Timeframe = { WINDOWS, TREND_KEYS, start, days, years, html, bind, mark, current, trend };
})();
