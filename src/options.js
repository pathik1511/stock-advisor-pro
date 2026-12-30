/**
 * Options tracking module — manages the user's option contracts.
 * ----------------------------------------------------------------
 * What it does:
 *   - Per-region storage of option positions (calls / puts) the user
 *     has bought or sold. Mirrors the per-region storage pattern used
 *     by `portfolio:<region>`.
 *   - Computes live P&L: intrinsic value (max(0, underlyingPrice − strike)
 *     for calls, max(0, strike − underlyingPrice) for puts) compared
 *     against the premium paid per share × contracts × 100 multiplier.
 *   - Tracks days-to-expiry so the UI can highlight near-expiry positions.
 *
 * Storage shape per holding:
 *   {
 *     id, ticker, type ('call'|'put'), strike, expiry (YYYY-MM-DD or ms),
 *     contracts, premium (per-share cost basis, dollars/cents),
 *     side ('long'|'short'),     // long = bought, short = sold (writer)
 *     notes, addedAt
 *   }
 *
 * P&L math (long call, simplified intrinsic-only):
 *   sharesPerContract = 100       (US standard; 100 also for Canadian options on TSX)
 *   costBasis  = premium × contracts × sharesPerContract
 *   intrinsic  = max(0, underlying − strike)  for calls
 *              = max(0, strike − underlying)  for puts
 *   marketVal  = intrinsic × contracts × sharesPerContract
 *   pl         = marketVal − costBasis        (for long positions)
 *              = costBasis − marketVal        (for short positions; capped at premium)
 *
 * Callers pass the live mark from OptionsEngine.fetchMarks(); intrinsic is
 * only the fallback when no quote is available.
 * ----------------------------------------------------------------
 */
(function () {
  'use strict';

  const SHARES_PER_CONTRACT = 100;

  /** Storage key for a given region's options list */
  function _key(region) {
    return `options:${(region || 'US').toUpperCase()}`;
  }

  async function getAll(region) {
    region = region || (window.UI?.getRegion?.()?.key || 'US');
    const v = await window.api.storeGet(_key(region), []);
    return Array.isArray(v) ? v : [];
  }

  async function saveAll(region, list) {
    region = region || (window.UI?.getRegion?.()?.key || 'US');
    return window.api.storeSet(_key(region), Array.isArray(list) ? list : []);
  }

  /**
   * Add a new option contract.
   * Returns the saved entry (with generated id).
   */
  async function add(region, input) {
    const list = await getAll(region);
    const id = 'opt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const expiry = _normalizeExpiry(input.expiry);
    const entry = {
      id,
      ticker:    (input.ticker || '').toUpperCase().trim(),
      type:      input.type === 'put' ? 'put' : 'call',
      side:      input.side === 'short' ? 'short' : 'long',
      strike:    Number(input.strike),
      expiry,
      contracts: Math.max(1, Math.floor(Number(input.contracts) || 1)),
      premium:   Number(input.premium),  // per-share premium
      notes:     input.notes || '',
      addedAt:   Date.now(),
    };
    // Basic validation
    if (!entry.ticker || !Number.isFinite(entry.strike) || entry.strike <= 0 ||
        !Number.isFinite(entry.premium) || entry.premium < 0 || !entry.expiry) {
      throw new Error('options.add: ticker, strike, expiry, contracts, premium required');
    }
    list.push(entry);
    await saveAll(region, list);
    return entry;
  }

  async function remove(region, id) {
    const list = await getAll(region);
    const next = list.filter((o) => o.id !== id);
    await saveAll(region, next);
    return true;
  }

  async function update(region, id, patch) {
    const list = await getAll(region);
    const i = list.findIndex((o) => o.id === id);
    if (i < 0) return null;
    list[i] = { ...list[i], ...patch };
    if (patch.expiry) list[i].expiry = _normalizeExpiry(patch.expiry);
    await saveAll(region, list);
    return list[i];
  }

  /** Normalize 'YYYY-MM-DD' or millis → millis at noon UTC for stable sorting */
  function _normalizeExpiry(input) {
    if (input == null || input === '') return null;
    if (typeof input === 'number') return input;
    // Anchor at noon UTC so off-by-one timezone bugs don't shift the day
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(input).trim());
    if (m) {
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
    }
    const t = Date.parse(input);
    return Number.isFinite(t) ? t : null;
  }

  function daysToExpiry(expiry) {
    if (!expiry) return null;
    const now = Date.now();
    const ms = (typeof expiry === 'number' ? expiry : Date.parse(expiry));
    if (!Number.isFinite(ms)) return null;
    return Math.ceil((ms - now) / (24 * 3600 * 1000));
  }

  /**
   * Compute P&L for one contract given the current underlying price.
   * Returns { intrinsic, costBasis, marketValue, pl, plPct }.
   * `mark` is the contract's live price; without it we fall back to intrinsic
   * value, which ignores time value and understates the option.
   */
  function computePnL(opt, underlyingPrice, mark) {
    const cb = (Number(opt.premium) || 0) * (Number(opt.contracts) || 0) * SHARES_PER_CONTRACT;
    let intrinsic = 0;
    if (Number.isFinite(underlyingPrice) && underlyingPrice > 0) {
      if (opt.type === 'call') {
        intrinsic = Math.max(0, underlyingPrice - Number(opt.strike));
      } else {
        intrinsic = Math.max(0, Number(opt.strike) - underlyingPrice);
      }
    }
    const live = Number.isFinite(mark);
    const mv = (live ? mark : intrinsic) * (Number(opt.contracts) || 0) * SHARES_PER_CONTRACT;
    const pl = opt.side === 'short' ? (cb - mv) : (mv - cb);
    const plPct = cb > 0 ? pl / cb : 0;
    return { live, intrinsic, costBasis: cb, marketValue: mv, pl, plPct, sharesPerContract: SHARES_PER_CONTRACT };
  }

  function isExpired(opt) {
    const d = daysToExpiry(opt.expiry);
    return d != null && d < 0;
  }

  // Format an expiry as 'Dec 19, 2026' for display
  function fmtExpiry(expiry) {
    if (!expiry) return '—';
    const ms = (typeof expiry === 'number' ? expiry : Date.parse(expiry));
    if (!Number.isFinite(ms)) return String(expiry);
    return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  window.OPTIONS = {
    getAll, saveAll, add, remove, update,
    computePnL, daysToExpiry, isExpired, fmtExpiry,
    SHARES_PER_CONTRACT,
  };
})();
