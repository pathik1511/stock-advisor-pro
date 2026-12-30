/**
 * Paper Trading account — virtual money options paper trading.
 * ----------------------------------------------------------------
 * Storage shape per region:
 *   paperAccount:<REGION> = {
 *     cash, startingCash, openedAt,
 *     positions: open legs [{
 *       id, ticker, type:'call'|'put'|'stock', side:'long'|'short',
 *       strike, expiry (ms, noon UTC), contracts,      // option legs
 *       shares,                                        // stock legs
 *       openedAt, openPrice, currentMark, lastMarkAt,
 *       markSource: 'fill'|'live'|'stale',
 *       strategyId?, strategyName?, notes?
 *     }],
 *     history: closed legs [{ ...all of the above, closedAt, closePrice,
 *       pl, plPct, reason:'manual'|'expired'|'rolled', closeGroupId }]
 *   }
 *
 * Accounting
 *   Opening a long pays cash out; opening a short takes cash in. An open short
 *   is therefore a LIABILITY: the cash is already in the account, and buying
 *   the contract back will cost its current mark. Equity must subtract it:
 *
 *     equity = cash + Σ(long marks) − Σ(short marks)
 *
 *   which gives an identity that always holds, and which the tests assert:
 *
 *     equity === startingCash + realized P&L + unrealized P&L
 *
 * Every mutation goes through _locked(), so a background mark refresh can't
 * overwrite a close or a roll that happens at the same moment. Multi-leg
 * operations validate everything first and save once: all legs or none.
 * ----------------------------------------------------------------
 */
(function () {
  'use strict';

  const SHARES_PER_CONTRACT = 100;
  const DEFAULT_STARTING_CASH = 100000; // $100k virtual
  const DAY = 86_400_000;

  // ---------- Small pure helpers ----------
  const _uid = (prefix) =>
    prefix + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const _regionKey = (region) => region || (window.UI?.getRegion?.()?.key || 'US');
  const _key = (region) => `paperAccount:${_regionKey(region).toUpperCase()}`;

  const isStock = (p) => p.type === 'stock' || p.kind === 'stock';
  const signOf  = (p) => (p.side === 'short' ? -1 : 1);
  /** Shares controlled by a leg — the multiplier for every dollar figure. */
  const unitsOf = (p) => (isStock(p)
    ? Number(p.shares) || 0
    : (Number(p.contracts) || 0) * SHARES_PER_CONTRACT);
  /** Legs of one strategy share a key; a lone leg is its own group. */
  const groupKey = (p) => p.strategyId || p.id;

  function _empty(startingCash = DEFAULT_STARTING_CASH) {
    const cash = Number(startingCash) || DEFAULT_STARTING_CASH;
    return { cash, startingCash: cash, openedAt: Date.now(), positions: [], history: [] };
  }

  let _queue = Promise.resolve();
  function _locked(fn) {
    const run = _queue.then(fn, fn);
    _queue = run.catch(() => {});
    return run;
  }

  // ---------- Storage ----------
  async function getAccount(region) {
    const raw = await window.api.storeGet(_key(region), null);
    if (!raw || typeof raw !== 'object') {
      const acc = _empty();
      await window.api.storeSet(_key(region), acc);
      return acc;
    }
    return {
      cash:         Number(raw.cash) || 0,
      startingCash: Number(raw.startingCash) || DEFAULT_STARTING_CASH,
      openedAt:     Number(raw.openedAt) || Date.now(),
      positions:    Array.isArray(raw.positions) ? raw.positions : [],
      history:      Array.isArray(raw.history) ? raw.history : [],
    };
  }

  async function saveAccount(region, account, quiet = false) {
    return window.api.storeSet(_key(region), account, quiet);
  }

  function resetAccount(region, startingCash) {
    return _locked(async () => {
      const fresh = _empty(startingCash);
      await saveAccount(region, fresh);
      return fresh;
    });
  }

  // ---------- Internals: operate on an in-memory account, never save ----------

  /** Validate a leg and turn it into a position. Throws on bad input. */
  function _makePosition(input) {
    const ticker = (input.ticker || '').toUpperCase().trim();
    if (!ticker) throw new Error('ticker required.');
    const side  = input.side === 'short' ? 'short' : 'long';
    const price = Number(input.fillPrice);
    if (!Number.isFinite(price) || price < 0) throw new Error('invalid premium / price.');

    const base = {
      id: _uid('pp_'),
      ticker, side,
      openedAt: Date.now(),
      openPrice: price,
      currentMark: price,          // first mark = fill
      lastMarkAt: Date.now(),
      markSource: 'fill',
      ...(input.strategyId
        ? { strategyId: input.strategyId, strategyName: input.strategyName || '' } : {}),
      ...(input.notes ? { notes: String(input.notes) } : {}),
    };

    if (isStock(input)) {
      const shares = Number(input.shares);
      if (!Number.isFinite(shares) || shares <= 0) throw new Error('shares must be greater than 0.');
      if (price <= 0) throw new Error('share price must be greater than 0.');
      return { ...base, type: 'stock', shares };
    }

    if (input.type !== 'call' && input.type !== 'put') throw new Error('type must be call or put.');
    const strike = Number(input.strike);
    if (!Number.isFinite(strike) || strike <= 0) throw new Error('invalid strike.');
    const expiry = _normalizeExpiry(input.expiry);
    if (!expiry) throw new Error('invalid or missing expiry.');
    const contracts = Math.floor(Number(input.contracts));
    if (!Number.isFinite(contracts) || contracts < 1) throw new Error('contracts must be at least 1.');
    return { ...base, type: input.type, strike, expiry, contracts };
  }

  /** Add a position and move the cash. */
  function _open(acc, pos) {
    acc.cash -= signOf(pos) * pos.openPrice * unitsOf(pos);
    acc.positions.push(pos);
    return pos;
  }

  /** Close one leg at `price`, move the cash, push it to history. */
  function _close(acc, id, price, reason, extra = {}) {
    const i = acc.positions.findIndex((p) => p.id === id);
    if (i < 0) throw new Error('Position not found — it may already be closed.');
    if (price === null || price === undefined || price === '') throw new Error('Enter a close price.');
    const px = Number(price);
    if (!Number.isFinite(px) || px < 0) throw new Error('Invalid close price.');
    const pos   = acc.positions[i];
    const units = unitsOf(pos);
    const cost  = pos.openPrice * units;
    const pl    = signOf(pos) * (px - pos.openPrice) * units;
    acc.cash += signOf(pos) * px * units;
    const closed = {
      ...pos, ...extra,
      closedAt: Date.now(), closePrice: px,
      pl, plPct: cost > 0 ? pl / cost : 0,
      reason: reason || 'manual',
    };
    acc.positions.splice(i, 1);
    acc.history.unshift(closed);   // newest first
    return closed;
  }

  const _fail = (e) => ({ ok: false, error: e?.message || String(e) });
  const _money = (v) => '$' + Math.abs(v).toFixed(2);

  /** Reject only if this action spends cash the account doesn't have. */
  function _checkCash(before, after, what) {
    if (after < before && after < -0.005) {
      throw new Error(`Not enough virtual cash. ${what} costs ${_money(before - after)} and you have ${_money(before)}.`);
    }
  }

  // ---------- Opening ----------
  function placeTrade(region, input) {
    return _locked(async () => {
      try {
        const acc = await getAccount(region);
        const before = acc.cash;
        const position = _open(acc, _makePosition(input));
        _checkCash(before, acc.cash, 'This trade');
        await saveAccount(region, acc);
        return { ok: true, position, account: acc };
      } catch (e) { return _fail(e); }
    });
  }

  /**
   * Open every leg of a strategy as one unit — all legs or none.
   * Legs use the simulator's shape:
   *   { kind:'option', type, side, strike, expiry, contracts, premium }
   *   { kind:'stock',  side, shares, costBasis }
   */
  function placeStrategy(region, legs, meta = {}) {
    return _locked(async () => {
      try {
        const list = Array.isArray(legs) ? legs : [];
        if (!list.length) throw new Error('No legs to open.');
        if (!(meta.ticker || '').trim()) throw new Error('Ticker required.');

        const acc = await getAccount(region);
        const before = acc.cash;
        const strategyId   = _uid('st_');
        const strategyName = meta.strategyName || 'Strategy';
        const positions = list.map((leg, i) => {
          try {
            return _makePosition(_legToInput(leg, { ticker: meta.ticker, strategyId, strategyName, notes: meta.notes }));
          } catch (e) { throw new Error(`Leg ${i + 1}: ${e.message}`); }
        });
        positions.forEach((p) => _open(acc, p));
        _checkCash(before, acc.cash, 'This strategy');
        await saveAccount(region, acc);
        return { ok: true, positions, account: acc, netCash: acc.cash - before, strategyId, strategyName };
      } catch (e) { return _fail(e); }
    });
  }

  function _legToInput(leg, common) {
    return leg.kind === 'stock' || leg.type === 'stock'
      ? { ...common, type: 'stock', side: leg.side, shares: leg.shares, fillPrice: leg.costBasis ?? leg.premium }
      : { ...common, type: leg.type, side: leg.side, strike: leg.strike, expiry: leg.expiry,
          contracts: leg.contracts, fillPrice: leg.premium };
  }

  // ---------- Closing ----------
  /** Close several legs as one trade: closes = [{ id, price }]. */
  function closeLegs(region, closes, reason) {
    return _locked(async () => {
      try {
        if (!Array.isArray(closes) || !closes.length) throw new Error('Nothing selected to close.');
        const acc = await getAccount(region);
        const before = acc.cash;
        const closeGroupId = _uid('cl_');
        const closed = closes.map((c) => _close(acc, c.id, c.price, reason, { closeGroupId }));
        await saveAccount(region, acc);
        return {
          ok: true, closed, account: acc,
          netCash: acc.cash - before,
          pl: closed.reduce((s, c) => s + c.pl, 0),
        };
      } catch (e) { return _fail(e); }
    });
  }

  async function closePosition(region, positionId, closePrice, reason) {
    const res = await closeLegs(region, [{ id: positionId, price: closePrice }], reason);
    return res.ok ? { ...res, closed: res.closed[0] } : res;
  }

  // ---------- Rolling ----------
  /**
   * Roll: close the chosen legs and open their replacements in one step.
   *   closes: [{ id, price }]
   *   opens:  [{ type, side, strike, expiry, contracts, premium }]
   *
   * The new legs keep the strategyId, so legs you didn't roll (the shares of a
   * covered call, the back month of a calendar) stay grouped with them, and
   * every earlier roll stays attached to the strategy for running P&L.
   */
  function rollLegs(region, { closes, opens, strategyName } = {}) {
    return _locked(async () => {
      try {
        if (!Array.isArray(closes) || !closes.length) throw new Error('Pick at least one leg to roll.');
        if (!Array.isArray(opens) || !opens.length)   throw new Error('Nothing to roll into.');
        const acc = await getAccount(region);
        const before = acc.cash;

        const current = closes.map((c) => acc.positions.find((p) => p.id === c.id));
        if (current.some((p) => !p)) throw new Error('One of these legs is no longer open. Refresh and try again.');
        if (current.some(isStock))   throw new Error('Shares have no expiry, so they can’t be rolled.');
        if (new Set(current.map(groupKey)).size > 1) throw new Error('Those legs belong to different positions.');

        const first = current[0];
        const strategyId = first.strategyId || _uid('st_');
        const name  = first.strategyName || strategyName || '';
        const notes = current.find((p) => p.notes)?.notes || '';
        const rollId = _uid('rl_');

        const replacements = opens.map((leg, i) => {
          try {
            const p = _makePosition(_legToInput(leg, { ticker: first.ticker, strategyId, strategyName: name, notes }));
            if (isExpired(p)) throw new Error('that expiry has already passed.');
            return p;
          } catch (e) { throw new Error(`New leg ${i + 1}: ${e.message}`); }
        });

        const closed = closes.map((c) => _close(acc, c.id, c.price, 'rolled', {
          strategyId, strategyName: name, closeGroupId: rollId,
        }));
        const closeCash = acc.cash - before;
        replacements.forEach((p) => _open(acc, p));
        const netCash = acc.cash - before;
        _checkCash(before, acc.cash, 'This roll');
        await saveAccount(region, acc);
        return {
          ok: true, closed, opened: replacements, account: acc, strategyId,
          closeCash, openCash: netCash - closeCash, netCash,
          realized: closed.reduce((s, c) => s + c.pl, 0),
        };
      } catch (e) { return _fail(e); }
    });
  }

  // ---------- Notes ----------
  /** Set the note on a whole strategy (or lone leg), open and closed parts. */
  function setNotes(region, key, text) {
    return _locked(async () => {
      const acc = await getAccount(region);
      let hits = 0;
      for (const p of [...acc.positions, ...acc.history]) {
        if (groupKey(p) === key) { p.notes = String(text || '').trim(); hits++; }
      }
      if (hits) await saveAccount(region, acc);
      return hits > 0;
    });
  }

  // ---------- Marks ----------
  /**
   * Refresh marks. `explicitMarks` ({ positionId: price }) comes from the live
   * chain. With no live quote for a leg we keep its last mark (never below
   * intrinsic) and flag it stale: marking straight to intrinsic would show any
   * out-of-the-money option as a 100% loss.
   */
  function markToMarket(region, underlyingPrices = {}, explicitMarks = {}) {
    return _locked(async () => {
      const acc = await getAccount(region);
      if (!acc.positions.length) return acc;
      for (const p of acc.positions) {
        const S = Number(underlyingPrices[p.ticker]);
        const haveS = Number.isFinite(S) && S > 0;
        const live = explicitMarks[p.id];
        if (isStock(p)) {
          if (haveS) { p.currentMark = S; p.markSource = 'live'; p.lastMarkAt = Date.now(); }
          else p.markSource = 'stale';
        } else if (live != null && Number.isFinite(Number(live))) {
          p.currentMark = Number(live); p.markSource = 'live'; p.lastMarkAt = Date.now();
        } else {
          if (haveS) p.currentMark = Math.max(Number(p.currentMark) || 0, intrinsic(p, S));
          p.markSource = 'stale';
        }
      }
      await saveAccount(region, acc, true);     // new prices, not an edit
      return acc;
    });
  }

  function intrinsic(p, S) {
    if (isStock(p)) return S;
    return p.type === 'call' ? Math.max(0, S - p.strike) : Math.max(0, p.strike - S);
  }

  // ---------- P&L ----------
  /** marketValue is the absolute size; signedValue is negative for shorts. */
  function unrealizedPnL(pos) {
    const units = unitsOf(pos);
    const cost = pos.openPrice * units;
    const mv   = (Number(pos.currentMark) || 0) * units;
    const pl   = signOf(pos) * (mv - cost);
    return { costBasis: cost, marketValue: mv, signedValue: signOf(pos) * mv, pl, plPct: cost > 0 ? pl / cost : 0 };
  }

  /**
   * Collapse legs into one entry per strategy. Net figures are signed dollars:
   * positive netOpen = you paid (debit), negative = you collected (credit).
   */
  function groupPositions(list, history = []) {
    const groups = new Map();
    for (const p of list || []) {
      const k = groupKey(p);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(p);
    }
    return [...groups.entries()].map(([key, legs]) => {
      const sum = (f) => legs.reduce((s, p) => s + f(p), 0);
      const netOpen = sum((p) => signOf(p) * p.openPrice * unitsOf(p));
      const netMark = sum((p) => signOf(p) * (Number(p.currentMark) || 0) * unitsOf(p));
      const pl = netMark - netOpen;
      const expiries = [...new Set(legs.filter((p) => !isStock(p)).map((p) => p.expiry))].sort((a, b) => a - b);
      const past = history.filter((h) => h.strategyId && h.strategyId === key);
      const priorPL = past.reduce((s, h) => s + (h.pl || 0), 0);
      return {
        key, legs,
        ticker: legs[0].ticker,
        name: strategyLabel(legs),
        netOpen, netMark, pl,
        plPct: Math.abs(netOpen) > 1 ? pl / Math.abs(netOpen) : null,
        expiries,
        nearestExpiry: expiries[0] ?? null,
        openedAt: Math.min(...legs.map((p) => p.openedAt || Date.now())),
        notes: legs.find((p) => p.notes)?.notes || '',
        stale: legs.some((p) => p.markSource === 'stale'),
        rolls: new Set(past.filter((h) => h.reason === 'rolled').map((h) => h.closeGroupId)).size,
        priorPL, totalPL: pl + priorPL,
      };
    });
  }

  function strategyLabel(legs) {
    const named = legs.find((p) => p.strategyName)?.strategyName;
    if (named) return named;
    const p = legs[0];
    if (legs.length > 1) return `${legs.length}-leg strategy`;
    const kind = isStock(p) ? 'Shares' : p.type === 'call' ? 'Call' : 'Put';
    return `${p.side === 'short' ? 'Short' : 'Long'} ${kind}`;
  }

  /** Closed legs grouped into the trades they were closed as, newest first. */
  function groupHistory(history) {
    const groups = new Map();
    for (const h of history || []) {
      const k = h.closeGroupId || h.id;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(h);
    }
    return [...groups.entries()].map(([key, legs]) => {
      const cost = legs.reduce((s, h) => s + signOf(h) * h.openPrice * unitsOf(h), 0);
      const pl = legs.reduce((s, h) => s + (h.pl || 0), 0);
      return {
        key, legs, noteKey: groupKey(legs[0]),
        ticker: legs[0].ticker, name: strategyLabel(legs),
        openedAt: Math.min(...legs.map((h) => h.openedAt || h.closedAt)),
        closedAt: Math.max(...legs.map((h) => h.closedAt || 0)),
        netOpen: cost, pl, plPct: Math.abs(cost) > 1 ? pl / Math.abs(cost) : null,
        reason: legs[0].reason || 'manual',
        notes: legs.find((h) => h.notes)?.notes || '',
      };
    }).sort((a, b) => b.closedAt - a.closedAt);
  }

  /** Account summary. A 4-leg condor counts as one trade, not four. */
  function performance(account) {
    const trades = groupHistory(account.history);
    const wins   = trades.filter((t) => t.pl > 0);
    const losses = trades.filter((t) => t.pl <= 0);
    const totalRealizedPL  = account.history.reduce((s, h) => s + (h.pl || 0), 0);
    const openMarkValue    = account.positions.reduce((s, p) => s + unrealizedPnL(p).signedValue, 0);
    const openUnrealizedPL = account.positions.reduce((s, p) => s + unrealizedPnL(p).pl, 0);
    const equity      = account.cash + openMarkValue;
    const totalReturn = equity - account.startingCash;
    const best = (list, better) => list.reduce((b, t) => (!b || better(t.pl, b.pl) ? t : b), null);
    return {
      equity, openMarkValue, openUnrealizedPL, totalRealizedPL,
      totalReturn,
      totalReturnPct: account.startingCash > 0 ? totalReturn / account.startingCash : 0,
      tradesClosed: trades.length,
      tradesOpen: new Set(account.positions.map(groupKey)).size,
      wins: wins.length, losses: losses.length,
      winRate: trades.length ? wins.length / trades.length : 0,
      biggestWin:  best(wins,   (a, b) => a > b),
      biggestLoss: best(losses.filter((t) => t.pl < 0), (a, b) => a < b),
    };
  }

  // ---------- Expiry ----------
  const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

  /** Options trade through 4pm New York on expiry day (20:00 or 21:00 UTC). */
  function isExpired(p, now = Date.now()) {
    if (isStock(p)) return false;
    const ms = typeof p.expiry === 'number' ? p.expiry : Date.parse(p.expiry);
    if (!Number.isFinite(ms)) return false;
    return now > Math.floor(ms / DAY) * DAY + 21 * 3600_000;
  }

  /** Whole calendar days left; 0 on expiry day itself. */
  function daysToExpiry(expiry, now = new Date()) {
    const ms = typeof expiry === 'number' ? expiry : Date.parse(expiry);
    if (!Number.isFinite(ms)) return null;
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((Math.floor(ms / DAY) * DAY - today) / DAY);
  }

  /**
   * Cash-settle expired option legs at intrinsic value.
   * `closes` = { 'TICKER|YYYY-MM-DD': underlying close on expiry day }.
   * A leg with no price is left open rather than guessed at zero.
   */
  function settleExpirations(region, closes = {}) {
    return _locked(async () => {
      const acc = await getAccount(region);
      const groupIds = {};
      const settled = [];
      for (const p of acc.positions.filter((x) => isExpired(x))) {
        const S = Number(closes[`${p.ticker}|${dayOf(p.expiry)}`]);
        if (!Number.isFinite(S) || S <= 0) continue;
        const gid = (groupIds[groupKey(p)] = groupIds[groupKey(p)] || _uid('ex_'));
        settled.push(_close(acc, p.id, intrinsic(p, S), 'expired', { closeGroupId: gid, underlyingAtExpiry: S }));
      }
      if (settled.length) await saveAccount(region, acc);
      return { settled: settled.length, closed: settled, account: acc };
    });
  }

  function _normalizeExpiry(input) {
    if (input == null || input === '') return null;
    if (typeof input === 'number') return Number.isFinite(input) ? input : null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(input).trim());
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], 12, 0, 0);
    const t = Date.parse(input);
    return Number.isFinite(t) ? t : null;
  }

  window.PaperAccount = {
    getAccount, saveAccount, resetAccount,
    placeTrade, placeStrategy, closePosition, closeLegs, rollLegs, setNotes,
    markToMarket, settleExpirations,
    unrealizedPnL, performance, groupPositions, groupHistory,
    isExpired, daysToExpiry, isStock, unitsOf, signOf, intrinsic, dayOf,
    SHARES_PER_CONTRACT, DEFAULT_STARTING_CASH,
  };
})();
