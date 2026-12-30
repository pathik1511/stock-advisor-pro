import { beforeAll, describe, expect, test, vi } from 'vitest';
import { loadApp } from '../helpers/app.js';

let env;
beforeAll(async () => { env = await loadApp({ only: ['paper-account.js'] }); });
/** An empty $100k account. */
const fresh = () => { delete env.store['paperAccount:US']; return window.PaperAccount; };

const near = (a, b, m) => expect(a, m).toBeCloseTo(b, 2);
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const opt = (type, side, strike, premium, expiry = day(30), contracts = 1) => ({ kind: 'option', type, side, strike, premium, expiry, contracts });
const STRATS = {
  'Long Call': [opt('call', 'long', 100, 3)], 'Short Put': [opt('put', 'short', 95, 2)],
  'Bull Call': [opt('call', 'long', 100, 3), opt('call', 'short', 110, 1)],
  'Bear Put': [opt('put', 'long', 100, 3), opt('put', 'short', 90, 1)],
  Straddle: [opt('call', 'long', 100, 3), opt('put', 'long', 100, 3)],
  Condor: [opt('call', 'short', 105, 2), opt('call', 'long', 110, 1), opt('put', 'short', 95, 2), opt('put', 'long', 90, 1)],
  'Covered Call': [{ kind: 'stock', side: 'long', shares: 100, costBasis: 100 }, opt('call', 'short', 105, 2)],
  Calendar: [opt('call', 'short', 100, 2, day(10)), opt('call', 'long', 100, 4, day(40))],
};
async function invariant(P, m) {
  const a = await P.getAccount('US'), f = P.performance(a);
  near(f.equity, a.startingCash + f.totalRealizedPL + f.openUnrealizedPL, m);
  return f;
}
for (const [name, legs] of Object.entries(STRATS)) {
  test(`${name}: equity right at open, after marks, after roll, after close`, async () => {
    const P = fresh();
    const r = await P.placeStrategy('US', legs, { ticker: 'XYZ', strategyName: name });
    expect(r.ok, r.error).toBe(true);
    near((await invariant(P, 'open')).equity, 100000, 'equity unchanged by opening');
    const marks = Object.fromEntries(r.positions.map((p, i) => [p.id, p.openPrice * (1.3 + i * 0.4)]));
    await P.markToMarket('US', { XYZ: 104 }, marks);
    const f = await invariant(P, 'marked');
    let a = await P.getAccount('US');
    let g = P.groupPositions(a.positions, a.history);
    expect(g.length).toBe(1); near(g[0].pl, f.openUnrealizedPL);
    const rolling = a.positions.filter((p) => !P.isStock(p));
    const eq = f.equity;
    const roll = await P.rollLegs('US', {
      closes: rolling.map((p) => ({ id: p.id, price: p.currentMark })),
      opens: rolling.map((p) => ({ type: p.type, side: p.side, strike: p.strike + 5, expiry: day(70), contracts: p.contracts, premium: 2.5 })) });
    expect(roll.ok, roll.error).toBe(true);
    near((await invariant(P, 'rolled')).equity, eq, 'rolling at mark keeps equity');
    a = await P.getAccount('US'); g = P.groupPositions(a.positions, a.history);
    expect(g.length).toBe(1); expect(g[0].rolls).toBe(1); expect(g[0].legs.length).toBe(legs.length); expect(g[0].name).toBe(name);
    near(g[0].totalPL, eq - 100000, 'running P&L across the roll');
    const c = await P.closeLegs('US', a.positions.map((p) => ({ id: p.id, price: p.currentMark })));
    expect(c.ok, c.error).toBe(true);
    const end = await invariant(P, 'closed'); a = await P.getAccount('US');
    near(end.equity, a.cash); near(end.equity, eq); expect(end.tradesOpen).toBe(0); expect(end.tradesClosed).toBe(2);
  });
}
test('reported bug: red short positions must not lift equity', async () => {
  const P = fresh();
  const r = await P.placeStrategy('US', [opt('put', 'short', 95, 3)], { ticker: 'XYZ' });
  await P.markToMarket('US', {}, { [r.positions[0].id]: 5 });
  near(P.performance(await P.getAccount('US')).equity, 99800);
});
test('failures change nothing', async () => {
  const P = fresh(); const { store } = env;
  await P.placeStrategy('US', STRATS['Bull Call'], { ticker: 'XYZ' });
  const snap = JSON.stringify(store), a = await P.getAccount('US'), [p, q] = a.positions;
  const bad = [
    await P.closeLegs('US', [{ id: p.id, price: 1 }, { id: 'nope', price: 1 }]),
    await P.closePosition('US', p.id, null), await P.closePosition('US', p.id, ''),
    await P.rollLegs('US', { closes: [{ id: p.id, price: 1 }], opens: [opt('call', 'long', 0, 1)] }),
    await P.rollLegs('US', { closes: [{ id: p.id, price: 1 }], opens: [opt('call', 'long', 100, 1, day(-5))] }),
    await P.rollLegs('US', { closes: [{ id: p.id, price: 1 }], opens: [opt('call', 'long', 100, 5000)] }),
    await P.placeStrategy('US', [opt('call', 'long', 100, 1), opt('call', 'long', 100, 1, null)], { ticker: 'XYZ' }),
    await P.placeTrade('US', { ticker: 'XYZ', type: 'call', side: 'long', strike: 1, expiry: day(9), contracts: 1, fillPrice: 9999 }),
  ];
  bad.forEach((r, i) => expect(r.ok, 'case ' + i).toBe(false));
  expect(JSON.stringify(store)).toBe(snap); expect(q).toBeTruthy();
});
test('simultaneous mark refresh cannot undo a close', async () => {
  const P = fresh();
  const r = await P.placeStrategy('US', STRATS.Condor, { ticker: 'XYZ' });
  await Promise.all([P.markToMarket('US', { XYZ: 100 }, {}), P.closeLegs('US', r.positions.map((p) => ({ id: p.id, price: 1 }))), P.markToMarket('US', { XYZ: 101 }, {})]);
  const a = await P.getAccount('US'); expect(a.positions.length).toBe(0); expect(a.history.length).toBe(4); await invariant(P);
});
test('expiry: settles at close price, waits for a price, not early', async () => {
  const P = fresh();
  const past = day(-3);
  await P.placeStrategy('US', [opt('call', 'long', 100, 3, past), opt('call', 'short', 110, 1, past)], { ticker: 'XYZ' });
  expect((await P.settleExpirations('US', {})).settled).toBe(0);
  expect((await P.settleExpirations('US', { ['XYZ|' + past]: 107 })).settled).toBe(2);
  near((await invariant(P)).totalRealizedPL, 500);
  const e = Date.UTC(2027, 0, 15, 12);
  expect(P.isExpired({ type: 'call', expiry: e }, Date.UTC(2027, 0, 15, 18))).toBe(false);
  expect(P.isExpired({ type: 'call', expiry: e }, Date.UTC(2027, 0, 15, 22))).toBe(true);
  expect(P.daysToExpiry(e, new Date(2027, 0, 15, 9))).toBe(0); expect(P.daysToExpiry(e, new Date(2027, 0, 13, 23))).toBe(2);
});
test('missing quote keeps last mark instead of showing -100%', async () => {
  const P = fresh();
  const r = await P.placeStrategy('US', [opt('call', 'long', 120, 3)], { ticker: 'XYZ' });
  await P.markToMarket('US', { XYZ: 100 }, { [r.positions[0].id]: 2.8 });
  const a = await P.markToMarket('US', { XYZ: 100 }, {});
  near(a.positions[0].currentMark, 2.8); expect(a.positions[0].markSource).toBe('stale');
});
test('notes follow a strategy through a roll into history', async () => {
  const P = fresh();
  const r = await P.placeTrade('US', { ticker: 'XYZ', type: 'put', side: 'short', strike: 95, expiry: day(20), contracts: 1, fillPrice: 2 });
  expect(await P.setNotes('US', r.position.id, 'earnings play')).toBeTruthy();
  const roll = await P.rollLegs('US', { closes: [{ id: r.position.id, price: 3 }], opens: [opt('put', 'short', 90, 3.5, day(50))] });
  expect(roll.opened[0].notes).toBe('earnings play'); near(roll.netCash, 50);
  await P.setNotes('US', roll.strategyId, 'v2');
  const a = await P.getAccount('US'); expect(a.positions[0].notes).toBe('v2'); expect(a.history[0].notes).toBe('v2');
});

describe('the rest of the account', () => {
  test('starts with $100,000, repairs bad data, and resets', async () => {
    const P = fresh();
    expect((await P.getAccount()).cash).toBe(100000);
    env.store['paperAccount:US'] = { cash: 'x', positions: 'y' };
    expect(await P.getAccount('us')).toMatchObject({ cash: 0, startingCash: 100000, positions: [], history: [] });
    expect((await P.resetAccount('US', 5000)).cash).toBe(5000); expect((await P.resetAccount('US', 0)).cash).toBe(100000);
  });
  test('rejects nonsense orders with a reason', async () => {
    const P = fresh(), ok = { ticker: 'X', type: 'call', side: 'long', strike: 100, expiry: day(9), contracts: 1, fillPrice: 1 };
    const why = async (o) => (await P.placeTrade('US', { ...ok, ...o })).error;
    expect(await why({ ticker: ' ' })).toMatch(/ticker/); expect(await why({ fillPrice: -1 })).toMatch(/price/); expect(await why({ type: 'x' })).toMatch(/call or put/);
    expect(await why({ strike: 0 })).toMatch(/strike/); expect(await why({ expiry: 'junk' })).toMatch(/expiry/); expect(await why({ contracts: 0.4 })).toMatch(/contracts/);
    expect(await why({ type: 'stock', shares: 0 })).toMatch(/shares/); expect(await why({ type: 'stock', shares: 5, fillPrice: 0 })).toMatch(/share price/);
    expect((await P.placeStrategy('US', [], { ticker: 'X' })).error).toMatch(/No legs/); expect((await P.placeStrategy('US', [ok], {})).error).toMatch(/Ticker/);
    expect((await P.closeLegs('US', [])).error).toMatch(/Nothing/); expect((await P.closePosition('US', 'gone', 1)).error).toMatch(/not found/i);
    expect((await P.getAccount('US')).positions).toHaveLength(0);
  });
  test('rolling refuses shares, strangers and empty requests', async () => {
    const P = fresh(); const cc = await P.placeStrategy('US', STRATS['Covered Call'], { ticker: 'X' });
    const other = await P.placeTrade('US', { ticker: 'Y', type: 'put', side: 'short', strike: 50, expiry: day(9), contracts: 1, fillPrice: 1 });
    const id = (t) => cc.positions.find((p) => p.type === t).id, into = [opt('call', 'short', 110, 1, day(40))];
    const why = async (closes, opens = into) => (await P.rollLegs('US', { closes, opens })).error;
    expect(await why([])).toMatch(/at least one/); expect(await why([{ id: id('call'), price: 1 }], [])).toMatch(/Nothing/);
    expect(await why([{ id: 'x', price: 1 }])).toMatch(/no longer open/); expect(await why([{ id: id('stock'), price: 1 }])).toMatch(/Shares/);
    expect(await why([{ id: id('call'), price: 1 }, { id: other.position.id, price: 1 }])).toMatch(/different positions/); expect((await P.rollLegs('US')).ok).toBe(false);
  });
  test('labels, groups, best and worst trade', async () => {
    const P = fresh();
    for (const [type, side] of [['call', 'long'], ['put', 'short'], ['stock', 'long']])
      await P.placeTrade('US', { ticker: 'X', type, side, strike: 100, shares: 10, expiry: day(9), contracts: 1, fillPrice: 2 });
    let a = await P.getAccount('US');
    expect(P.groupPositions(a.positions).map((g) => g.name)).toEqual(['Long Call', 'Short Put', 'Long Shares']);
    expect(P.groupPositions(null)).toEqual([]); expect(P.groupHistory(null)).toEqual([]);
    expect(P.groupPositions(a.positions.map((p) => ({ ...p, strategyId: 'S' })))[0].name).toBe('3-leg strategy');
    await P.closePosition('US', a.positions[0].id, 5); await P.closePosition('US', a.positions[1].id, 6);
    const f = P.performance(await P.getAccount('US'));
    expect([f.biggestWin.pl, f.biggestLoss.pl, f.winRate]).toEqual([300, -400, 0.5]);
    expect(await P.setNotes('US', 'nobody', 'x')).toBe(false);
  });
  test('marks: shares follow the stock, intrinsic value is a floor, refreshes are not edits', async () => {
    const P = fresh(), edits = vi.fn(); window.api.onStoreChange(edits);
    await P.placeStrategy('US', STRATS['Covered Call'], { ticker: 'X' }); edits.mockClear();
    let a = await P.markToMarket('US', { X: 120 }, {});
    expect(a.positions.find((p) => p.type === 'stock').currentMark).toBe(120); expect(a.positions.find((p) => p.type === 'call').currentMark).toBe(15);
    a = await P.markToMarket('US', {}, {}); expect(a.positions.every((p) => p.markSource === 'stale')).toBe(true);
    expect(edits).not.toHaveBeenCalled(); expect((await P.markToMarket('IN')).positions).toEqual([]);
  });
  test('expiry helpers with shares, text dates and junk', () => {
    const P = fresh();
    expect(P.isExpired({ type: 'stock' })).toBe(false); expect(P.isExpired({ type: 'call', expiry: 'junk' })).toBe(false); expect(P.isExpired({ type: 'call', expiry: day(-4) })).toBe(true);
    expect(P.daysToExpiry('junk')).toBeNull(); expect(P.intrinsic({ type: 'stock' }, 7)).toBe(7); expect(P.intrinsic({ type: 'put', strike: 10 }, 7)).toBe(3);
    expect(P.unrealizedPnL({ type: 'call', side: 'long', openPrice: 0, contracts: 1 })).toMatchObject({ pl: 0, plPct: 0 }); expect(P.unitsOf({ type: 'stock' })).toBe(0);
  });
});
