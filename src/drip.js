/**
 * DRIP (Dividend Reinvestment Plan) engine.
 * ----------------------------------------------------------------
 * What it does:
 *   - Per-holding `drip` flag enables auto-reinvestment of dividend
 *     distributions into more shares.
 *   - Backfill: when DRIP is first enabled (or on demand), scans
 *     dividend history since the holding's add date and applies
 *     each distribution as new fractional shares purchased at the
 *     historical close on the ex-date.
 *   - Daily check: on app boot (and once per day) re-scans for any
 *     new dividends that posted since the last check. Idempotent —
 *     each distribution is only applied once (deduped by exDate).
 *   - Sync with broker: lets the user paste the actual share count
 *     from SoFi to correct any drift between estimated and real fills.
 *
 * Storage shape on each holding (per region):
 *   {
 *     ticker, shares, cost, date, addedAt,
 *     drip: true | false,
 *     dripHistory: [{
 *       exDate (ms),
 *       perShare,        // dividend $ per share
 *       sharesBefore,
 *       fillPrice,       // close on ex-date (proxy for pay-date fill)
 *       sharesAdded,
 *       sharesAfter,
 *       cashAmount       // dollars distributed before reinvest
 *     }],
 *     dripLastCheck (ms)
 *   }
 *
 * The cost basis (`cost` per share) is recomputed as the weighted
 * average across original buy + every reinvested chunk so P&L stays
 * accurate.
 * ----------------------------------------------------------------
 */
(function () {
  'use strict';

  // 24h between automatic checks
  const DAY_MS = 24 * 60 * 60 * 1000;
  // Tolerate a small mismatch when matching ex-dates against close dates
  const ONE_DAY = 24 * 60 * 60 * 1000;

  /**
   * Find the close price for a given timestamp (or the next available
   * trading day forward). Yahoo's daily-close timestamps are at the
   * exchange's session close, while the dividend ex-date is at midnight
   * UTC — so an exact match is rare. We pick the closest close on or
   * after the ex-date (within 7 trading days).
   */
  function _closeOnOrAfter(closes, exDate) {
    if (!closes?.length) return null;
    let best = null;
    let bestDist = Infinity;
    for (const c of closes) {
      const dist = c.date - exDate;
      // Prefer closes within ±7 days of the ex-date
      const absDist = Math.abs(dist);
      if (absDist < bestDist && absDist <= 7 * ONE_DAY) {
        best = c;
        bestDist = absDist;
      }
    }
    return best ? best.close : null;
  }

  /**
   * Apply a single dividend distribution to a holding (in-place).
   * Returns the new history entry.
   */
  function _applyDividend(holding, exDate, perShare, fillPrice) {
    const sharesBefore = Number(holding.shares) || 0;
    const cashAmount = sharesBefore * perShare;
    const sharesAdded = fillPrice > 0 ? cashAmount / fillPrice : 0;
    const sharesAfter = sharesBefore + sharesAdded;

    // Recompute weighted-average cost basis
    const oldCost = Number(holding.cost) || 0;
    const newBasis =
      sharesAfter > 0
        ? (oldCost * sharesBefore + fillPrice * sharesAdded) / sharesAfter
        : oldCost;

    holding.shares = sharesAfter;
    holding.cost = newBasis;

    const entry = {
      exDate,
      perShare,
      sharesBefore,
      fillPrice,
      sharesAdded,
      sharesAfter,
      cashAmount,
    };
    holding.dripHistory = holding.dripHistory || [];
    holding.dripHistory.push(entry);
    holding.dripHistory.sort((a, b) => a.exDate - b.exDate);
    return entry;
  }

  /**
   * Run a full DRIP scan for one holding. Called either after the user
   * toggles DRIP on (backfill from add-date forward) or daily for any
   * already-enabled holdings.
   *
   * @returns {{ added: number, ticker: string, applied: Array }}
   */
  async function checkOne(holding) {
    if (!holding || !holding.drip) return { added: 0, ticker: holding?.ticker, applied: [] };

    const ticker = holding.ticker;
    // Determine the lookback window. We pick the most-recent of:
    //   (a) addedAt timestamp if present
    //   (b) user-entered purchase date string (YYYY-MM-DD) if present
    //   (c) "now" — i.e. don't backfill at all if neither (a) nor (b)
    //       is available (legacy holdings without an add-date — safer
    //       to skip backfill than to retroactively grant past dividends
    //       the user didn't actually own)
    let since = holding.addedAt;
    if (!since && holding.date) {
      const t = Date.parse(holding.date);
      if (Number.isFinite(t)) since = t;
    }
    if (!since) since = Date.now();

    // Already-applied ex-dates so we don't double-count
    const seen = new Set((holding.dripHistory || []).map((h) => h.exDate));

    let res;
    try {
      res = await window.api.dividends(ticker, {
        period1: new Date(since),
        period2: new Date(),
      });
    } catch (e) {
      console.warn('[drip] dividends fetch failed for', ticker, e?.message);
      return { added: 0, ticker, applied: [] };
    }
    const dividends = res?.dividends || [];
    const closes = res?.closes || [];

    const applied = [];
    for (const div of dividends) {
      // Skip dividends from before the holding's add date — the user
      // didn't own shares yet.
      if (div.exDate < since) continue;
      // Skip already-recorded distributions
      if (seen.has(div.exDate)) continue;

      const fillPrice = _closeOnOrAfter(closes, div.exDate);
      if (!fillPrice || fillPrice <= 0) continue;

      const entry = _applyDividend(holding, div.exDate, div.amount, fillPrice);
      applied.push(entry);
    }

    holding.dripLastCheck = Date.now();
    return { added: applied.length, ticker, applied };
  }

  // Direct (region-explicit) store helpers — used for cross-region
  // daily scans and the per-row mutations (backfill / disable / sync).
  // The `regionStoreGet/Set` helpers in fintech-ui.js auto-bind to the
  // *current* region, which is the wrong granularity here.
  async function _getList(region) {
    const key = `portfolio:${region}`;
    const v = await window.api.storeGet(key, []);
    return Array.isArray(v) ? v : [];
  }
  async function _setList(region, list, quiet = false) {
    const key = `portfolio:${region}`;
    return window.api.storeSet(key, list, quiet);
  }

  /**
   * Backfill DRIP on a holding (used when the toggle is first switched on).
   * Saves the holding back to storage when done.
   */
  async function backfill(region, idx) {
    const list = await _getList(region);
    if (!list[idx]) return null;
    const h = list[idx];
    h.drip = true;
    const result = await checkOne(h);
    list[idx] = h;
    await _setList(region, list);
    return result;
  }

  /**
   * Disable DRIP on a holding. Doesn't undo past reinvestments —
   * those stay in dripHistory and the share count keeps the new total
   * (what was actually deposited). User can manually edit if needed.
   */
  async function disable(region, idx) {
    const list = await _getList(region);
    if (!list[idx]) return null;
    list[idx].drip = false;
    await _setList(region, list);
    return list[idx];
  }

  /**
   * Daily check across all regions. Runs after app boot.
   * Returns a flat array of `{ region, ticker, added }` summaries.
   */
  async function dailyCheck() {
    const summaries = [];
    const REGIONS = ['US', 'IN', 'CA'];
    for (const region of REGIONS) {
      let list;
      try {
        list = await _getList(region);
      } catch {
        continue;
      }
      if (!list.length) continue;
      let dirty = false;
      for (let i = 0; i < list.length; i++) {
        const h = list[i];
        if (!h?.drip) continue;
        // Skip if checked in the last 24h
        if (h.dripLastCheck && Date.now() - h.dripLastCheck < DAY_MS) continue;
        const res = await checkOne(h);
        dirty = true;      // even with no dividend: saves dripLastCheck
        if (res.added > 0) summaries.push({ region, ticker: h.ticker, added: res.added });
      }
      if (dirty) await _setList(region, list, true);
    }
    return summaries;
  }

  /**
   * Manual "set actual share count" — for when the user wants to
   * reconcile the in-app number against SoFi's reported number.
   * The new cost-basis isn't changed (we keep the same per-share avg)
   * since the user only knows shares, not dollar adjustments.
   */
  async function syncShares(region, idx, actualShares) {
    const list = await _getList(region);
    if (!list[idx]) return null;
    const n = Number(actualShares);
    if (!Number.isFinite(n) || n <= 0) return null;
    list[idx].shares = n;
    list[idx].dripLastSync = Date.now();
    await _setList(region, list);
    return list[idx];
  }

  // Expose
  window.DRIP = {
    checkOne,
    backfill,
    disable,
    dailyCheck,
    syncShares,
  };
})();
