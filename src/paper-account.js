/**
 * Paper Trading account — virtual money options paper trading.
 * ----------------------------------------------------------------
 * Per-region virtual cash account with open positions, closed history,
 * and account-level performance stats. Mirrors how real broker paper
 * accounts work (think ThinkOrSwim paperMoney, Webull paper).
 *
 * Storage shape per region:
 *   paperAccount:<REGION> = {
 *     cash:         current virtual cash balance
 *     startingCash: original deposit (for return % calc)
 *     openedAt:     ms timestamp when account was created/reset
 *     positions:    open contracts [{
 *       id, ticker, type:'call'|'put', side:'long'|'short',
 *       strike, expiry (ms UTC noon), contracts,
 *       openedAt, openPrice (per-share premium),
 *       currentMark (per-share, updated by markToMarket()),
 *       lastMarkAt
 *     }]
 *     history:      closed trades [{
 *       ...all of above, plus
 *       closedAt, closePrice (per-share),
 *       pl (total $), plPct, reason ('manual'|'expired')
 *     }]
 *   }
 *
 * Cash flow:
 *   - Buy to open (long):  cash -= premium * contracts * 100
 *   - Sell to open (short): cash += premium * contracts * 100 (collect)
 *   - Close long: cash += closePrice * contracts * 100
 *   - Close short: cash -= closePrice * contracts * 100
 *
 * Mark-to-market value of an open position (used for unrealized P&L):
 *   long:  currentMark × contracts × 100 - costBasis
 *   short: costBasis - currentMark × contracts × 100
 *
 * Expiration settlement:
 *   intrinsic = max(0, S − strike) for calls; max(0, strike − S) for puts
 *   long settles into +intrinsic per share × contracts × 100
 *   short settles into −intrinsic per share × contracts × 100 (max loss)
 *   Either way: position moves to history; cash updated accordingly.
 * ----------------------------------------------------------------
 */
(function () {
  'use strict';

  const SHARES_PER_CONTRACT = 100;
  const DEFAULT_STARTING_CASH = 100000; // $100k virtual

  function _key(region) {
    return `paperAccount:${(region || 'US').toUpperCase()}`;
  }

  function _empty(startingCash = DEFAULT_STARTING_CASH) {
    return {
      cash: Number(startingCash) || DEFAULT_STARTING_CASH,
      startingCash: Number(startingCash) || DEFAULT_STARTING_CASH,
      openedAt: Date.now(),
      positions: [],
      history: [],
    };
  }

  async function getAccount(region) {
    region = region || (window.UI?.getRegion?.()?.key || 'US');
    const raw = await window.api.storeGet(_key(region), null);
    if (!raw || typeof raw !== 'object') {
      // First-time: create with default starting cash
      const acc = _empty();
      await window.api.storeSet(_key(region), acc);
      return acc;
    }
    // Defensive defaults
    return {
      cash:         Number(raw.cash) || 0,
      startingCash: Number(raw.startingCash) || DEFAULT_STARTING_CASH,
      openedAt:     Number(raw.openedAt) || Date.now(),
      positions:    Array.isArray(raw.positions) ? raw.positions : [],
      history:      Array.isArray(raw.history) ? raw.history : [],
    };
  }

  async function saveAccount(region, account) {
    region = region || (window.UI?.getRegion?.()?.key || 'US');
    return window.api.storeSet(_key(region), account);
  }

  /**
   * Reset the account to a fresh balance. Wipes all open positions and
   * history. Returns the new empty account.
   */
  async function resetAccount(region, startingCash) {
    const fresh = _empty(startingCash);
    await saveAccount(region, fresh);
    return fresh;
  }

  /**
   * Open a new paper position.
   * Returns { ok:true, position, account } or { ok:false, error }.
   */
  async function placeTrade(region, input) {
    const acc = await getAccount(region);
    const ticker    = (input.ticker || '').toUpperCase().trim();
    const type      = input.type === 'put' ? 'put' : 'call';
    const side      = input.side === 'short' ? 'short' : 'long';
    const strike    = Number(input.strike);
    const expiry    = _normalizeExpiry(input.expiry);
    const contracts = Math.max(1, Math.floor(Number(input.contracts) || 1));
    const fillPrice = Number(input.fillPrice);  // per-share premium

    if (!ticker || !Number.isFinite(strike) || strike <= 0 || !expiry ||
        !Number.isFinite(fillPrice) || fillPrice < 0) {
      return { ok: false, error: 'Ticker, strike, expiry, and fill price required.' };
    }

    const tradeDollars = fillPrice * contracts * SHARES_PER_CONTRACT;
    if (side === 'long') {
      if (acc.cash < tradeDollars) {
        return { ok: false, error: `Not enough virtual cash. You have $${acc.cash.toFixed(2)}, this trade costs $${tradeDollars.toFixed(2)}.` };
      }
      acc.cash -= tradeDollars;
    } else {
      // Short — collect premium
      acc.cash += tradeDollars;
    }

    const position = {
      id: 'pp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      ticker, type, side, strike, expiry, contracts,
      openedAt: Date.now(),
      openPrice: fillPrice,
      currentMark: fillPrice,  // initial mark = fill (will be updated)
      lastMarkAt: Date.now(),
      // Optional grouping — set when the leg was opened as part of a
      // multi-leg strategy from the Options Simulator, so the UI can show
      // "Iron Condor" rather than four unrelated positions.
      ...(input.strategyId
        ? { strategyId: input.strategyId, strategyName: input.strategyName || '' }
        : {}),
    };
    acc.positions.push(position);
    await saveAccount(region, acc);
    return { ok: true, position, account: acc };
  }

  /**
   * Open every leg of a multi-leg strategy as one unit.
   *
   * placeTrade() saves the account on each call, so calling it in a loop can
   * leave you holding half an iron condor if leg 3 fails the cash check. This
   * wrapper avoids that:
   *
   *   1. Rejects the whole thing up front if any leg is malformed, or if any
   *      leg is a stock leg (the paper account only models options — a
   *      covered call's share position has nowhere to live).
   *   2. Snapshots the account, then restores it if any leg fails, so a
   *      partial fill is never persisted.
   *   3. Opens short legs first. Shorts collect premium, so doing them first
   *      means a net-credit or low-net-debit spread doesn't fail a cash check
   *      it would otherwise pass.
   *
   * `legs` use the Options Simulator's shape:
   *   { kind:'option', type:'call'|'put', side:'long'|'short',
   *     strike, expiry, contracts, premium }
   *
   * Returns { ok:true, positions, account, netCash } or { ok:false, error }.
   */
  async function placeStrategy(region, legs, meta = {}) {
    const list = Array.isArray(legs) ? legs : [];
    if (!list.length) return { ok: false, error: 'No legs to open.' };

    const ticker = (meta.ticker || '').toUpperCase().trim();
    if (!ticker) return { ok: false, error: 'Ticker required.' };

    const stockLegs = list.filter((l) => l.kind === 'stock');
    if (stockLegs.length) {
      return {
        ok: false,
        error: 'This strategy includes a stock leg, and the paper account only tracks options. '
             + 'Open the option legs individually, or pick a strategy without shares.',
      };
    }

    // Validate every leg before touching the account.
    for (const [i, leg] of list.entries()) {
      const strike = Number(leg.strike);
      const prem   = Number(leg.premium);
      const n      = Math.floor(Number(leg.contracts) || 0);
      if (!Number.isFinite(strike) || strike <= 0) return { ok: false, error: `Leg ${i + 1}: invalid strike.` };
      if (!Number.isFinite(prem) || prem < 0)      return { ok: false, error: `Leg ${i + 1}: invalid premium.` };
      if (n < 1)                                   return { ok: false, error: `Leg ${i + 1}: contracts must be at least 1.` };
      if (!_normalizeExpiry(leg.expiry))           return { ok: false, error: `Leg ${i + 1}: invalid or missing expiry.` };
      if (leg.type !== 'call' && leg.type !== 'put') return { ok: false, error: `Leg ${i + 1}: type must be call or put.` };
    }

    // Net cash: longs pay out, shorts take in.
    const netCash = list.reduce((sum, leg) => {
      const dollars = Number(leg.premium) * Math.floor(Number(leg.contracts) || 1) * SHARES_PER_CONTRACT;
      return sum + (leg.side === 'short' ? dollars : -dollars);
    }, 0);

    const before = await getAccount(region);
    if (netCash < 0 && before.cash < Math.abs(netCash)) {
      return {
        ok: false,
        error: `Not enough virtual cash. This strategy costs $${Math.abs(netCash).toFixed(2)} `
             + `and you have $${before.cash.toFixed(2)}. Reset the paper account or reduce contracts.`,
      };
    }

    // Deep snapshot for rollback.
    const snapshot = JSON.parse(JSON.stringify(before));
    const strategyId = 'st_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const strategyName = meta.strategyName || 'Strategy';

    const ordered = [...list].sort((a, b) => (a.side === 'short' ? -1 : 1) - (b.side === 'short' ? -1 : 1));
    const opened = [];

    for (const leg of ordered) {
      const res = await placeTrade(region, {
        ticker,
        type: leg.type,
        side: leg.side,
        strike: leg.strike,
        expiry: leg.expiry,
        contracts: leg.contracts,
        fillPrice: leg.premium,
        strategyId,
        strategyName,
      });
      if (!res.ok) {
        await saveAccount(region, snapshot);   // roll back — no partial fills
        return { ok: false, error: `Could not open all legs (${res.error}). Nothing was placed.` };
      }
      opened.push(res.position);
    }

    const account = await getAccount(region);
    return { ok: true, positions: opened, account, netCash, strategyId, strategyName };
  }

  /**
   * Close an open paper position at a given fill price.
   */
  async function closePosition(region, positionId, closePrice, reason) {
    const acc = await getAccount(region);
    const i = acc.positions.findIndex((p) => p.id === positionId);
    if (i < 0) return { ok: false, error: 'Position not found.' };
    const pos = acc.positions[i];
    const px = Number(closePrice);
    if (!Number.isFinite(px) || px < 0) return { ok: false, error: 'Invalid close price.' };

    const closeDollars = px * pos.contracts * SHARES_PER_CONTRACT;
    const costDollars  = pos.openPrice * pos.contracts * SHARES_PER_CONTRACT;
    let pl;
    if (pos.side === 'long') {
      acc.cash += closeDollars;
      pl = closeDollars - costDollars;
    } else {
      // Short: closing means buying back
      acc.cash -= closeDollars;
      pl = costDollars - closeDollars;
    }
    const plPct = costDollars > 0 ? pl / costDollars : 0;
    const closed = {
      ...pos,
      closedAt: Date.now(),
      closePrice: px,
      pl, plPct,
      reason: reason || 'manual',
    };
    acc.positions.splice(i, 1);
    acc.history.unshift(closed); // newest first
    await saveAccount(region, acc);
    return { ok: true, closed, account: acc };
  }

  /**
   * Update currentMark for every open position. The caller passes a map
   * of { ticker -> underlyingPrice }. Mark for each position is computed
   * as max(0, S - strike) for calls / max(0, strike - S) for puts —
   * the intrinsic-value approximation we already use elsewhere.
   *
   * For more accurate marks (with time value), the caller can pass a
   * { positionId -> markPrice } map directly as `explicitMarks`.
   */
  async function markToMarket(region, underlyingPrices = {}, explicitMarks = {}) {
    const acc = await getAccount(region);
    if (!acc.positions.length) return acc;
    let dirty = false;
    for (const p of acc.positions) {
      if (explicitMarks[p.id] != null) {
        p.currentMark = Number(explicitMarks[p.id]) || 0;
      } else {
        const S = Number(underlyingPrices[p.ticker]);
        if (Number.isFinite(S) && S > 0) {
          p.currentMark = p.type === 'call'
            ? Math.max(0, S - p.strike)
            : Math.max(0, p.strike - S);
        }
      }
      p.lastMarkAt = Date.now();
      dirty = true;
    }
    if (dirty) await saveAccount(region, acc);
    return acc;
  }

  /**
   * Compute unrealized P&L for a single open position given its currentMark.
   */
  function unrealizedPnL(pos) {
    const cost = pos.openPrice * pos.contracts * SHARES_PER_CONTRACT;
    const mv   = (pos.currentMark || 0) * pos.contracts * SHARES_PER_CONTRACT;
    let pl;
    if (pos.side === 'long') pl = mv - cost;
    else                     pl = cost - mv;
    const plPct = cost > 0 ? pl / cost : 0;
    return { costBasis: cost, marketValue: mv, pl, plPct };
  }

  /**
   * Settle any expired positions to intrinsic value at the supplied
   * `underlyingAtExpiry` map { ticker -> price } (or use the open mark
   * if no price is supplied). Moves each settled position to history.
   *
   * Returns { settled: number, account }.
   */
  async function settleExpirations(region, underlyingAtExpiry = {}) {
    const acc = await getAccount(region);
    if (!acc.positions.length) return { settled: 0, account: acc };
    const now = Date.now();
    let settled = 0;
    const stillOpen = [];
    for (const p of acc.positions) {
      const expMs = (typeof p.expiry === 'number' ? p.expiry : Date.parse(p.expiry));
      const expired = Number.isFinite(expMs) && expMs < now;
      if (!expired) { stillOpen.push(p); continue; }
      // Compute intrinsic at expiry
      const S = Number(underlyingAtExpiry[p.ticker]);
      const intrinsic = Number.isFinite(S) && S > 0
        ? (p.type === 'call' ? Math.max(0, S - p.strike) : Math.max(0, p.strike - S))
        : 0;
      const res = await closePosition(region, p.id, intrinsic, 'expired');
      if (res.ok) settled++;
    }
    // closePosition has already saved, so re-read
    const fresh = await getAccount(region);
    return { settled, account: fresh };
  }

  /**
   * Account performance summary across history + open positions.
   */
  function performance(account) {
    const closedCount = account.history.length;
    const wins   = account.history.filter((h) => h.pl > 0);
    const losses = account.history.filter((h) => h.pl <= 0);
    const totalRealizedPL = account.history.reduce((s, h) => s + (h.pl || 0), 0);
    const openMarkValue = account.positions.reduce((s, p) => {
      const u = unrealizedPnL(p);
      return s + u.marketValue;
    }, 0);
    const openUnrealizedPL = account.positions.reduce((s, p) => {
      const u = unrealizedPnL(p);
      return s + u.pl;
    }, 0);
    const equity = account.cash + openMarkValue;
    const totalReturn = equity - account.startingCash;
    const totalReturnPct = account.startingCash > 0
      ? totalReturn / account.startingCash : 0;
    const winRate = closedCount > 0 ? wins.length / closedCount : 0;
    const biggestWin  = wins.reduce((best, h) => (h.pl > (best?.pl ?? -Infinity) ? h : best), null);
    const biggestLoss = losses.reduce((worst, h) => (h.pl < (worst?.pl ?? Infinity) ? h : worst), null);
    return {
      equity, openMarkValue, openUnrealizedPL, totalRealizedPL,
      totalReturn, totalReturnPct,
      tradesClosed: closedCount,
      tradesOpen: account.positions.length,
      wins: wins.length, losses: losses.length,
      winRate,
      biggestWin, biggestLoss,
    };
  }

  function _normalizeExpiry(input) {
    if (input == null || input === '') return null;
    if (typeof input === 'number') return input;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(input).trim());
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], 12, 0, 0);
    const t = Date.parse(input);
    return Number.isFinite(t) ? t : null;
  }

  window.PaperAccount = {
    getAccount, saveAccount, resetAccount,
    placeTrade, placeStrategy, closePosition,
    markToMarket, settleExpirations,
    unrealizedPnL, performance,
    SHARES_PER_CONTRACT, DEFAULT_STARTING_CASH,
  };
})();
