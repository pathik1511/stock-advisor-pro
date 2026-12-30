import { beforeAll, describe, expect, test, vi } from 'vitest';
import { loadApp } from '../helpers/app.js';

let A;
beforeAll(async () => { await loadApp({ only: ['analytics.js'] }); A = window.Analytics; });

describe('statistics', () => {
  test('mean, standard deviation, covariance', () => {
    expect(A.mean([2, 4, 4, 4, 5, 5, 7, 9])).toBe(5);
    expect(A.stddev([2, 4, 4, 4, 5, 5, 7, 9], false)).toBeCloseTo(2, 10);          // textbook example
    expect(A.stddev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
    expect(A.cov([1, 2, 3], [2, 4, 6])).toBeCloseTo(2, 10);
    expect(A.covMatrix([[1, 2, 3], [3, 2, 1]])).toEqual([[1, -1], [-1, 1]]);
  });
  test('empty and tiny inputs give 0, not NaN', () => {
    expect([A.mean([]), A.mean(null), A.stddev([]), A.stddev([5]), A.cov([1], [1])]).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('returns', () => {
  test('closes prefers the adjusted price and drops bad rows', () => {
    expect(A.closes([{ adjClose: 9, close: 10 }, { close: 11 }, { close: null }, { close: NaN }])).toEqual([9, 11]);
    expect(A.closes(null)).toEqual([]);
  });
  test('log returns skip zero and negative prices', () => {
    expect(A.logReturns([100, 110])[0]).toBeCloseTo(0.0953, 4);
    expect(A.logReturns([100, 0, -5, 100])).toEqual([]);
  });
  test('annualize', () => {
    const r = A.annualize(new Array(252).fill(Math.log(1.1) / 252));
    expect(r.cagr).toBeCloseTo(0.1, 6); expect(r.sigma).toBeCloseTo(0, 10);
  });
});

describe('Monte Carlo', () => {
  test('with no volatility every path is the compound growth formula', () => {
    const m = A.monteCarlo({ principal: 1000, years: 2, mu: Math.log(1.1), sigma: 0, paths: 200, steps: 252 });
    expect(m.median).toBeCloseTo(1210, 2); expect(m.p5).toBeCloseTo(1210, 2); expect(m.probLoss).toBe(0);
  });
  test('the median follows the average log return (volatility drag is not taken off twice)', () => {
    const m = A.monteCarlo({ principal: 1000, years: 1, mu: 0.08, sigma: 0.3, paths: 20000, steps: 50 });
    expect(m.median / (1000 * Math.exp(0.08))).toBeGreaterThan(0.98);
    expect(m.median / (1000 * Math.exp(0.08))).toBeLessThan(1.02);
    expect(m.mean).toBeGreaterThan(m.median);
    expect(m.p5).toBeLessThan(m.p25); expect(m.p25).toBeLessThan(m.p75); expect(m.p75).toBeLessThan(m.p95);
  });
  test('part-year windows and monthly deposits', () => {
    const m = A.monteCarlo({ principal: 1000, monthly: 100, years: 0.25, mu: 0, sigma: 0, paths: 200, steps: 252 });
    expect(m.invested).toBe(1300); expect(m.median).toBeCloseTo(1300, 6);
    expect(m.medianPath[0]).toBe(1000); expect(m.medianPath.at(-1)).toBeCloseTo(1300, 6);
  });
  test('nonsense inputs still give finite numbers', () => {
    const m = A.monteCarlo({ years: -3, mu: undefined, sigma: null, paths: 1 });
    for (const v of [m.median, m.mean, m.p5, m.p95, m.probLoss, m.invested]) expect(Number.isFinite(v)).toBe(true);
    expect(m.paths).toBe(200);
  });
  test('randn is centred with unit spread, and survives a zero draw', () => {
    const xs = Array.from({ length: 20000 }, A.randn);
    expect(Math.abs(A.mean(xs))).toBeLessThan(0.05); expect(Math.abs(A.stddev(xs) - 1)).toBeLessThan(0.05);
    const spy = vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.5).mockReturnValueOnce(0).mockReturnValueOnce(0.25);
    expect(Number.isFinite(A.randn())).toBe(true); spy.mockRestore();
  });
});

describe('portfolio theory', () => {
  const cov = [[0.04, 0.01], [0.01, 0.09]];
  test('two-asset return, variance and Sharpe', () => {
    expect(A.portReturn([0.5, 0.5], [0.1, 0.2])).toBeCloseTo(0.15, 10);
    expect(A.portVariance([0.5, 0.5], cov)).toBeCloseTo(0.0375, 10);
    expect(A.portStd([0.5, 0.5], cov)).toBeCloseTo(0.1936, 4);
    expect(A.sharpe(0.12, 0.2, 0.04)).toBeCloseTo(0.4, 10);
    expect(A.sharpe(0.12, 0)).toBe(0);
  });
  test('the frontier finds the known minimum-variance mix', () => {
    const f = A.efficientFrontier([0.1, 0.2], cov, { n: 4000, rf: 0.04 });
    expect(f.points).toHaveLength(4000);
    expect(f.minVariance.w[0]).toBeCloseTo(0.727, 1);           // (0.09-0.01)/(0.04+0.09-0.02)
    expect(f.minVariance.w[0] + f.minVariance.w[1]).toBeCloseTo(1, 10);
    expect(f.maxSharpe.sh).toBe(Math.max(...f.points.map((p) => p.sh)));
    expect(A.efficientFrontier([0.1], [[0.04]]).points).toHaveLength(4000);
  });
  test('aggregate stats of one holding are that holding', () => {
    const r = A.aggregatePortfolioStats([1], [{ mu: 0.1, sigma: 0.2 }]);
    expect(r.mu).toBeCloseTo(0.1, 10); expect(r.sigma).toBeCloseTo(0.2, 10);
  });
});

describe('indicators', () => {
  test('SMA and EMA', () => {
    expect(A.sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(A.ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
  test('RSI matches the published 14-day example', () => {
    // StockCharts / Wilder worked example
    const c = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64];
    const r = A.rsi(c, 14);
    expect(r[13]).toBeNull(); expect(r[14]).toBeCloseTo(70.46, 1); expect(r[15]).toBeCloseTo(66.25, 1);
  });
  test('RSI extremes: only gains 100, only losses 0, no movement 50', () => {
    const run = (step) => A.rsi(Array.from({ length: 20 }, (_, i) => 100 + i * step), 14).at(-1);
    expect([run(1), run(-1), run(0)]).toEqual([100, 0, 50]);
    expect(A.rsi([1, 2, 3], 14)).toEqual([null, null, null]);
  });
  test('MACD of a steady climb is flat, and the signal is not dragged to zero', () => {
    const m = A.macd(Array.from({ length: 80 }, (_, i) => 100 + i));
    const first = m.signal.findIndex((v) => v != null);
    expect(first).toBe(33);                                      // 26 bars + 9-bar signal
    expect(m.macd.at(-1)).toBeCloseTo(7, 6); expect(m.signal[first]).toBeCloseTo(7, 6); expect(m.hist.at(-1)).toBeCloseTo(0, 6);
    expect(A.macd([1, 2, 3]).signal).toEqual([null, null, null]);
  });
  test('Bollinger bands sit two deviations from the average', () => {
    const b = A.bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
    expect([b.lower.at(-1), b.middle.at(-1), b.upper.at(-1)]).toEqual([1, 5, 9]); expect(b.upper[0]).toBeNull();
  });
});

describe('basketGrowth', () => {
  const D = 86_400_000, t0 = Date.UTC(2026, 0, 5);
  const rows = (...p) => p.map((close, i) => ({ date: new Date(t0 + i * D).toISOString(), close }));
  test('weights each holding from its own starting price', () => {
    const h = new Map([['A', rows(100, 110, 120)], ['B', rows(50, 50, 25)]]);
    const g = A.basketGrowth([{ ticker: 'A', weight: 0.5 }, { ticker: 'B', weight: 0.5 }], h, t0, 1000);
    expect(g.map((x) => x.v)).toEqual([1000, 1050, 850]);
  });
  test('leaves out holdings too young for the window', () => {
    const h = new Map([['A', rows(100, 110, 120)], ['NEW', [{ date: new Date(t0 + 30 * D).toISOString(), close: 5 }]]]);
    const g = A.basketGrowth([{ ticker: 'A', weight: 0.5 }, { ticker: 'NEW', weight: 0.5 }], h, t0, 1000);
    expect(g.at(-1).v).toBeCloseTo(1200, 8);
  });
  test('starts at the next open day after a holiday, and copes with no data', () => {
    const h = new Map([['A', rows(100, 110)]]);
    expect(A.basketGrowth([{ ticker: 'A', weight: 1 }], h, t0 - 2 * D, 100)[0].v).toBe(100);
    expect(A.basketGrowth([{ ticker: 'A', weight: 1 }], h, t0 + 60 * D, 100)).toHaveLength(1);
    expect(A.basketGrowth([{ ticker: 'X', weight: 1 }], h, t0, 100)).toEqual([]);
  });
});
