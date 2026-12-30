import { beforeEach, expect, test, vi } from 'vitest';
import { loadApp } from '../helpers/app.js';

const DAY = 86_400_000, ex = Date.UTC(2026, 2, 10);
let env, D;
const paid = (n = 1) => ({ dividends: Array.from({ length: n }, (_, i) => ({ exDate: ex + i * 90 * DAY, amount: 1 })), closes: Array.from({ length: n }, (_, i) => ({ date: ex + (i * 90 + 1) * DAY, close: 50 })) });
const hold = (o = {}) => ({ ticker: 'KO', shares: 100, cost: 40, addedAt: ex - DAY, drip: true, ...o });
beforeEach(async () => { env = await loadApp({ only: ['drip.js'] }); D = window.DRIP; window.api.dividends.mockResolvedValue(paid()); });

test('reinvests: $100 at $50 buys 2 shares and re-averages the cost', async () => {
  const h = hold(), r = await D.checkOne(h);
  expect(r.added).toBe(1); expect(h.shares).toBe(102); expect(h.cost).toBeCloseTo((40 * 100 + 50 * 2) / 102, 6);
  expect((await D.checkOne(h)).added).toBe(0);                    // the same dividend is never applied twice
});
test('skips dividends from before you owned it, and days with no price', async () => {
  expect((await D.checkOne(hold({ addedAt: ex + DAY }))).added).toBe(0);
  expect((await D.checkOne(hold({ addedAt: 0, date: '2026-03-01' }))).added).toBe(1);
  expect((await D.checkOne(hold({ addedAt: 0, date: 'junk' }))).added).toBe(0);
  window.api.dividends.mockResolvedValue({ ...paid(), closes: [] }); expect((await D.checkOne(hold())).added).toBe(0);
  window.api.dividends.mockResolvedValue({ ...paid(), closes: [{ date: ex + 30 * DAY, close: 9 }] }); expect((await D.checkOne(hold())).added).toBe(0);
  window.api.dividends.mockResolvedValue(paid(2)); const h = hold(); await D.checkOne(h); expect(h.dripHistory.map((x) => x.exDate)).toEqual([ex, ex + 90 * DAY]);
});
test('off, missing or offline: nothing happens', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect((await D.checkOne(null)).added).toBe(0); expect((await D.checkOne(hold({ drip: false }))).added).toBe(0);
  window.api.dividends.mockRejectedValue(new Error('x')); expect((await D.checkOne(hold())).added).toBe(0);
});
test('turn on, turn off, match the broker', async () => {
  env.store['portfolio:US'] = [hold({ drip: false })];
  expect((await D.backfill('US', 0)).added).toBe(1); expect(env.store['portfolio:US'][0].shares).toBe(102);
  expect((await D.disable('US', 0)).drip).toBe(false); expect((await D.syncShares('US', 0, '101.5')).shares).toBe(101.5);
  expect(await D.syncShares('US', 0, 'abc')).toBeNull(); expect([await D.backfill('US', 9), await D.disable('US', 9), await D.syncShares('US', 9, 1)]).toEqual([null, null, null]);
});
test('daily check covers every region, once a day, and is not an edit', async () => {
  const edits = vi.fn(); window.api.onStoreChange(edits);
  env.store['portfolio:US'] = [hold(), hold({ ticker: 'X', drip: false }), hold({ ticker: 'Y', dripLastCheck: Date.now() })]; env.store['portfolio:CA'] = [hold({ ticker: 'RY.TO' })];
  expect(await D.dailyCheck()).toEqual([{ region: 'US', ticker: 'KO', added: 1 }, { region: 'CA', ticker: 'RY.TO', added: 1 }]);
  window.api.dividends.mockClear(); expect(await D.dailyCheck()).toEqual([]); expect(window.api.dividends).not.toHaveBeenCalled(); expect(edits).not.toHaveBeenCalled();
  window.api.storeGet.mockRejectedValueOnce(new Error('disk')); expect(await D.dailyCheck()).toEqual([]);
});
