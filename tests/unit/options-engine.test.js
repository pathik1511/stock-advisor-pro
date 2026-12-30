import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadApp } from '../helpers/app.js';
import { bars, dayStr, market } from '../helpers/fake-api.js';

let E, env;
beforeAll(async () => { env = await loadApp(); E = window.OptionsEngine; });
beforeEach(() => { E.clearCache(); market.spot = 200; market.failing = false; });

const T = { S: 100, K: 100, T: 1, v: 0.2, r: 0.05 };        // Hull's standard example
const call = (o = {}) => { const p = { ...T, ...o }; return E.bsPrice('call', p.S, p.K, p.T, p.v, p.r); };
const put  = (o = {}) => { const p = { ...T, ...o }; return E.bsPrice('put', p.S, p.K, p.T, p.v, p.r); };

describe('pricing', () => {
  test('textbook values', () => {
    expect(call()).toBeCloseTo(10.45, 2);
    expect(put()).toBeCloseTo(5.57, 2);
    expect(E.bsPrice('call', 42, 40, 0.5, 0.2, 0.1)).toBeCloseTo(4.76, 2);       // Hull, ch. 15
    expect(E.bsPrice('put', 42, 40, 0.5, 0.2, 0.1)).toBeCloseTo(0.81, 2);
  });
  test('put-call parity holds everywhere', () => {
    for (const S of [50, 100, 180]) for (const t of [0.02, 0.5, 2]) for (const v of [0.1, 0.6])
      expect(call({ S, T: t, v }) - put({ S, T: t, v })).toBeCloseTo(S - 100 * Math.exp(-0.05 * t), 2);
  });
  test('0 days left is intrinsic value; 0% volatility is the discounted certain payoff', () => {
    expect([call({ S: 110, T: 0 }), put({ S: 110, T: 0 }), put({ S: 90, T: 0 })]).toEqual([10, 0, 10]);
    expect(call({ S: 110, v: 0 })).toBeCloseTo(110 - 100 * Math.exp(-0.05), 6);
    expect(put({ S: 110, v: 0 })).toBe(0);
  });
  test('zero, negative, empty and invalid inputs never give NaN', () => {
    const odd = [0, -5, NaN, undefined, null, '', Infinity];
    for (const type of ['call', 'put']) for (const x of odd) for (let i = 0; i < 4; i++) {
      const a = [100, 100, 0.5, 0.3]; a[i] = x;
      const p = E.bsPrice(type, ...a), g = E.greeks(type, ...a);
      expect(Number.isFinite(p) && p >= 0, `${type} ${a} = ${p}`).toBe(true);
      for (const [k, v] of Object.entries(g)) expect(Number.isFinite(v), `${k} of ${type} ${a}`).toBe(true);
    }
    expect(E.bsPrice('put', 0, 100, 1, 0.2, 0.05)).toBeCloseTo(95.12, 2);          // worthless stock
  });
});

describe('Greeks', () => {
  const g = (type, o = {}) => { const p = { ...T, ...o }; return E.greeks(type, p.S, p.K, p.T, p.v, p.r); };
  test('textbook values', () => {
    const c = g('call'), p = g('put');
    expect(c.delta).toBeCloseTo(0.64, 2); expect(p.delta).toBeCloseTo(-0.36, 2);
    expect(c.gamma).toBeCloseTo(0.0188, 4); expect(p.gamma).toBeCloseTo(c.gamma, 10);
    expect(c.vega).toBeCloseTo(0.38, 2);                         // per 1 point of volatility
    expect(c.theta * 365).toBeCloseTo(-6.41, 2); expect(p.theta * 365).toBeCloseTo(-1.66, 2);
    expect(c.rho).toBeCloseTo(0.53, 2); expect(p.rho).toBeCloseTo(-0.42, 2);
  });
  test('each one matches what the price really does when you nudge the input', () => {
    for (const type of ['call', 'put']) {
      const f = (o) => (type === 'call' ? call(o) : put(o)), a = g(type), h = 0.01;
      expect(a.delta).toBeCloseTo((f({ S: 100 + h }) - f({ S: 100 - h })) / (2 * h), 3);
      expect(a.gamma).toBeCloseTo((f({ S: 101 }) - 2 * f() + f({ S: 99 })), 3);
      expect(a.vega).toBeCloseTo((f({ v: 0.21 }) - f({ v: 0.19 })) / 2, 2);
      expect(a.theta).toBeCloseTo(f({ T: 1 - 1 / 365 }) - f(), 3);
      expect(a.rho).toBeCloseTo((f({ r: 0.06 }) - f({ r: 0.04 })) / 2, 2);
    }
  });
  test('at expiry delta is all or nothing', () => {
    expect([g('call', { S: 110, T: 0 }).delta, g('call', { S: 90, T: 0 }).delta]).toEqual([1, 0]);
    expect([g('put', { S: 90, T: 0 }).delta, g('put', { S: 110, v: 0 }).delta]).toEqual([-1, 0]);
  });
  test('net Greeks: shares are pure delta, a sold leg flips every sign', () => {
    const leg = { type: 'call', side: 'long', strike: 100, contracts: 1, day: dayStr(30), iv: 0.3 };
    vi.useFakeTimers({ toFake: ['Date'] });   // both sides must see the same time to expiry
    const long = E.netGreeks([leg], 100), short = E.netGreeks([{ ...leg, side: 'short' }], 100);
    for (const k of Object.keys(long)) expect(short[k]).toBeCloseTo(-long[k], 10);
    expect(E.netGreeks([{ kind: 'stock', side: 'long', shares: 100 }], 100)).toEqual({ delta: 100, gamma: 0, theta: 0, vega: 0, rho: 0 });
    expect(E.netGreeks(null, 100).delta).toBe(0);
    vi.useRealTimers();
  });
});

describe('implied volatility', () => {
  test('recovers the volatility a price was made with', () => {
    for (const type of ['call', 'put']) for (const v of [0.15, 0.4, 1.2])
      expect(E.impliedVol(type, E.bsPrice(type, 100, 105, 0.25, v), 100, 105, 0.25)).toBeCloseTo(v, 3);
    expect(E.impliedVol('call', 10.45, 100, 100, 1, 0.05)).toBeCloseTo(0.2, 2);
  });
  test('says "unknown" instead of guessing', () => {
    expect(E.impliedVol('call', 1, 100, 50, 0.1)).toBeNull();     // below intrinsic value
    expect(E.impliedVol('call', 500, 100, 100, 1)).toBeNull();    // dearer than the stock
    for (const bad of [0, -1, NaN, null, undefined]) expect(E.impliedVol('call', bad, 100, 100, 1)).toBeNull();
    expect(E.impliedVol('call', 5, 100, 100, 0)).toBeNull();
  });
  test('uses Yahoo’s figure with a live quote, otherwise solves for it', () => {
    const d = dayStr(30);
    expect(E.contractIV({ bid: 3, ask: 4, impliedVolatility: 0.31, strike: 100 }, 'call', 100, d)).toEqual({ iv: 0.31, est: false });
    const est = E.contractIV({ bid: 0, ask: 0, lastPrice: 4, strike: 100, impliedVolatility: 0.00001 }, 'call', 100, d);
    expect(est.est).toBe(true); expect(est.iv).toBeGreaterThan(0.2);
    expect(E.contractIV(null, 'call', 100, d)).toBeNull();
    expect(E.contractIV({ strike: 100 }, 'call', 100, d)).toBeNull();
  });
  test('at-the-money IV averages the call and the put', async () => {
    expect(E.atmIV(await E.loadChain('AAPL')).iv).toBeCloseTo(0.3, 6);
    expect(E.atmIV(null)).toBeNull(); expect(E.atmIV({ spot: 100, calls: [], puts: [], day: dayStr(5) })).toBeNull();
  });
  test('rebuilds past IV from option and stock prices', () => {
    const d = dayStr(-10), exp = dayStr(30), t = E.yearsTo(exp, Date.parse(d + 'T20:30:00Z')), at = d + 'T14:30:00Z';
    const h = E.ivFromHistory([{ date: at, close: E.bsPrice('call', 100, 100, t, 0.33) }], [{ date: at, close: 100 }], 'call', 100, exp);
    expect(h).toHaveLength(1); expect(h[0].iv).toBeCloseTo(0.33, 3);
    expect(E.ivFromHistory([{ date: dayStr(29) + 'T14:30:00Z', close: 1 }], [], 'call', 100, exp)).toEqual([]);
    expect(E.ivFromHistory(null, null, 'call', 100, exp)).toEqual([]);
  });
  test('realized volatility', () => {
    const up = Array.from({ length: 40 }, (_, i) => ({ date: dayStr(i - 50), close: 100 * 1.01 ** i }));
    expect(E.realizedVol(up).at(-1).hv).toBeCloseTo(0, 6);
    const zig = up.map((r, i) => ({ ...r, close: i % 2 ? 101 : 100 }));
    expect(E.realizedVol(zig).at(-1).hv).toBeCloseTo(0.0099503 * Math.sqrt(252 * 30 / 29), 3);
    expect(E.realizedVol(null)).toEqual([]);
  });
  test('daily readings: one per day, junk ignored', async () => {
    await E.recordIV('BRK.B', 0.25); await E.recordIV('BRK.B', 0.27); await E.recordIV('BRK.B', NaN);
    expect(await E.savedIV('BRK.B')).toEqual([{ d: dayStr(0), iv: 0.27 }]);
    env.store['ivHistory:X'] = 'corrupt'; expect(await E.savedIV('X')).toEqual([]); await E.recordIV('X', 0.2);
    expect(await E.savedIV('X')).toHaveLength(1);
  });
});

const o = (type, side, strike, premium, contracts = 1) => ({ kind: 'option', type, side, strike, premium, contracts });
const SPREADS = {
  'long call':        [[o('call', 'long', 100, 3)], Infinity, -300, [103]],
  'long put':         [[o('put', 'long', 100, 3)], 9700, -300, [97]],
  'short call':       [[o('call', 'short', 100, 3)], 300, -Infinity, [103]],
  'short put':        [[o('put', 'short', 95, 2)], 200, -9300, [93]],
  'covered call':     [[{ kind: 'stock', side: 'long', shares: 100, costBasis: 100 }, o('call', 'short', 105, 2)], 700, -9800, [98]],
  'bull call spread': [[o('call', 'long', 100, 3), o('call', 'short', 110, 1)], 800, -200, [102]],
  'bear put spread':  [[o('put', 'long', 100, 3), o('put', 'short', 90, 1)], 800, -200, [98]],
  straddle:           [[o('call', 'long', 100, 3), o('put', 'long', 100, 3)], Infinity, -600, [94, 106]],
  strangle:           [[o('call', 'long', 105, 2), o('put', 'long', 95, 2)], Infinity, -400, [91, 109]],
  'iron condor':      [[o('call', 'short', 105, 2), o('call', 'long', 110, 1), o('put', 'short', 95, 2), o('put', 'long', 90, 1)], 200, -300, [93, 107]],
  butterfly:          [[o('call', 'long', 95, 7), o('call', 'short', 100, 4, 2), o('call', 'long', 105, 2)], 400, -100, [96, 104]],
};
describe('payoffs at expiry', () => {
  test.each(Object.entries(SPREADS))('%s: max profit, max loss, break-evens', (_n, [legs, best, worst, be]) => {
    const a = E.analyze(legs);
    expect(a.maxProfit).toBe(best); expect(a.maxLoss).toBe(worst);
    expect(a.breakevens).toHaveLength(be.length); be.forEach((x, i) => expect(a.breakevens[i]).toBeCloseTo(x, 2));
    be.forEach((x) => expect(E.payoffAt(legs, x)).toBeCloseTo(0, 2));
  });
  test('no legs, or shares alone', () => {
    expect(E.analyze([])).toEqual({ maxProfit: 0, maxLoss: 0, breakevens: [] }); expect(E.analyze(null).maxLoss).toBe(0);
    const s = E.analyze([{ kind: 'stock', side: 'long', shares: 10, costBasis: 50 }]);
    expect([s.maxProfit, s.maxLoss, s.breakevens]).toEqual([Infinity, -500, [50]]);
    expect(E.payoffAt([{ type: 'call' }], 100)).not.toBeNaN(); expect(E.payoffAt(null, 5)).toBe(0);
  });
});

describe('value before expiry', () => {
  const day = dayStr(30), legs = [{ ...o('call', 'long', 100, 3), day, iv: 0.3 }];
  test('on expiry day it equals the payoff; earlier it still holds time value', () => {
    const end = Date.parse(day + 'T20:30:00Z');
    for (const S of [80, 100, 120]) expect(E.valueOn(legs, S, end)).toBeCloseTo(E.payoffAt(legs, S), 2);
    expect(E.valueOn(legs, 100, Date.now())).toBeGreaterThan(E.payoffAt(legs, 100));
  });
  test('shares, and legs with missing figures', () => {
    expect(E.valueOn([{ kind: 'stock', side: 'short', shares: 10, costBasis: 100 }], 90, Date.now())).toBe(100);
    expect(E.valueOn([{ type: 'call', side: 'long', strike: 100, day }], 100, Date.now())).toBe(0); expect(E.valueOn(null, 1, 1)).toBe(0);
  });
  test('crossings', () => {
    expect(E.crossings([0, 1, 2, 3], [-1, 1, 1, -3])).toEqual([0.5, 2.25]); expect(E.crossings([0, 1], [0, 1])).toEqual([]);
  });
});

describe('option chains', () => {
  test('finds an expiry by calendar day and caches it', async () => {
    window.api.options.mockClear();
    const c = await E.loadChain('AAPL', dayStr(31)); await E.loadChain('AAPL', dayStr(31));
    expect(c.day).toBe(dayStr(31)); expect(c.spot).toBe(200); expect(window.api.options).toHaveBeenCalledTimes(2);
    expect(await E.loadChain('AAPL', dayStr(32))).toBeNull();
    expect(E.findContract(c, 'put', 200.0000001).strike).toBe(200); expect(E.findContract(c, 'call', 1)).toBeNull();
  });
  test('rejects a different expiry than the one asked for', async () => {
    const real = window.api.options; const first = await real('AAPL');
    window.api.options = async () => first;
    expect(await E.loadChain('ZZZ', dayStr(31))).toBeNull(); window.api.options = real;
  });
  test('a failed request is retried next time, not remembered', async () => {
    market.failing = true; expect(await E.loadChain('MSFT')).toBeNull(); market.failing = false;
    expect(await E.loadChain('MSFT')).not.toBeNull(); expect(await E.loadThirtyDayChain('MSFT')).toMatchObject({ day: dayStr(31) });
    market.failing = true; E.clearCache(); expect(await E.loadThirtyDayChain('MSFT')).toBeNull();
  });
  test('marks: middle of the quote, else last trade, else nothing', () => {
    expect([E.markOf({ bid: 1, ask: 2 }), E.markOf({ bid: 0, ask: 2, lastPrice: 1.2 }), E.markOf({}), E.markOf(null)]).toEqual([1.5, 1.2, null, null]);
  });
  test('marks positions saved at noon UTC, skipping shares and unlisted dates', async () => {
    const p = (id, n, type = 'call') => ({ id, ticker: 'AAPL', type, strike: 200, expiry: Date.parse(dayStr(n) + 'T12:00:00Z') });
    const m = await E.fetchMarks([p('a', 31), p('b', 12), p('s', 31, 'stock'), { ...p('c', 31), expiry: 'junk' }, { ...p('d', 31), expiry: dayStr(31) }]);
    expect(Object.keys(m).sort()).toEqual(['a', 'd']); expect(m.a).toBeGreaterThan(5); expect(await E.fetchMarks(null)).toEqual({});
  });
  test('dates are shown in UTC, so nobody sees them a day early', () => {
    expect(E.fmtDay(Date.UTC(2027, 0, 15))).toMatch(/15/); expect(E.dayOf(NaN)).toBeNull(); expect(bars().length).toBeGreaterThan(200);
  });
});
