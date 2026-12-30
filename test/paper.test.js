// Run: npm test   (no network, no Electron: a fake store stands in for both)
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
function boot() {
  const store = {};
  const w = { api: {
    storeGet: async (k, d) => (k in store ? JSON.parse(JSON.stringify(store[k])) : d),
    storeSet: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); } } };
  for (const f of ['paper-account.js', 'options-engine.js'])
    new Function('window', fs.readFileSync(path.join(__dirname, '../src', f), 'utf8'))(w);
  return { P: w.PaperAccount, E: w.OptionsEngine, store, w };
}
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.005, `${m || ''} expected ${b}, got ${a}`);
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
    const { P } = boot();
    const r = await P.placeStrategy('US', legs, { ticker: 'XYZ', strategyName: name });
    assert.ok(r.ok, r.error);
    near((await invariant(P, 'open')).equity, 100000, 'equity unchanged by opening');
    const marks = Object.fromEntries(r.positions.map((p, i) => [p.id, p.openPrice * (1.3 + i * 0.4)]));
    await P.markToMarket('US', { XYZ: 104 }, marks);
    const f = await invariant(P, 'marked');
    let a = await P.getAccount('US');
    let g = P.groupPositions(a.positions, a.history);
    assert.equal(g.length, 1, 'one row per strategy'); near(g[0].pl, f.openUnrealizedPL);
    const rolling = a.positions.filter((p) => !P.isStock(p));
    const eq = f.equity;
    const roll = await P.rollLegs('US', {
      closes: rolling.map((p) => ({ id: p.id, price: p.currentMark })),
      opens: rolling.map((p) => ({ type: p.type, side: p.side, strike: p.strike + 5, expiry: day(70), contracts: p.contracts, premium: 2.5 })) });
    assert.ok(roll.ok, roll.error);
    near((await invariant(P, 'rolled')).equity, eq, 'rolling at mark keeps equity');
    a = await P.getAccount('US'); g = P.groupPositions(a.positions, a.history);
    assert.equal(g.length, 1); assert.equal(g[0].rolls, 1); assert.equal(g[0].legs.length, legs.length); assert.equal(g[0].name, name);
    near(g[0].totalPL, eq - 100000, 'running P&L across the roll');
    const c = await P.closeLegs('US', a.positions.map((p) => ({ id: p.id, price: p.currentMark })));
    assert.ok(c.ok, c.error);
    const end = await invariant(P, 'closed'); a = await P.getAccount('US');
    near(end.equity, a.cash); near(end.equity, eq); assert.equal(end.tradesOpen, 0); assert.equal(end.tradesClosed, 2);
  });
}
test('reported bug: red short positions must not lift equity', async () => {
  const { P } = boot();
  const r = await P.placeStrategy('US', [opt('put', 'short', 95, 3)], { ticker: 'XYZ' });
  await P.markToMarket('US', {}, { [r.positions[0].id]: 5 });
  near(P.performance(await P.getAccount('US')).equity, 99800);
});
test('failures change nothing', async () => {
  const { P, store } = boot();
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
  bad.forEach((r, i) => assert.equal(r.ok, false, 'case ' + i));
  assert.equal(JSON.stringify(store), snap); assert.ok(q);
});
test('simultaneous mark refresh cannot undo a close', async () => {
  const { P } = boot();
  const r = await P.placeStrategy('US', STRATS.Condor, { ticker: 'XYZ' });
  await Promise.all([P.markToMarket('US', { XYZ: 100 }, {}), P.closeLegs('US', r.positions.map((p) => ({ id: p.id, price: 1 }))), P.markToMarket('US', { XYZ: 101 }, {})]);
  const a = await P.getAccount('US'); assert.equal(a.positions.length, 0); assert.equal(a.history.length, 4); await invariant(P);
});
test('expiry: settles at close price, waits for a price, not early', async () => {
  const { P } = boot();
  const past = day(-3);
  await P.placeStrategy('US', [opt('call', 'long', 100, 3, past), opt('call', 'short', 110, 1, past)], { ticker: 'XYZ' });
  assert.equal((await P.settleExpirations('US', {})).settled, 0);
  assert.equal((await P.settleExpirations('US', { ['XYZ|' + past]: 107 })).settled, 2);
  near((await invariant(P)).totalRealizedPL, 500);
  const e = Date.UTC(2027, 0, 15, 12);
  assert.equal(P.isExpired({ type: 'call', expiry: e }, Date.UTC(2027, 0, 15, 18)), false);
  assert.equal(P.isExpired({ type: 'call', expiry: e }, Date.UTC(2027, 0, 15, 22)), true);
  assert.equal(P.daysToExpiry(e, new Date(2027, 0, 15, 9)), 0); assert.equal(P.daysToExpiry(e, new Date(2027, 0, 13, 23)), 2);
});
test('missing quote keeps last mark instead of showing -100%', async () => {
  const { P } = boot();
  const r = await P.placeStrategy('US', [opt('call', 'long', 120, 3)], { ticker: 'XYZ' });
  await P.markToMarket('US', { XYZ: 100 }, { [r.positions[0].id]: 2.8 });
  const a = await P.markToMarket('US', { XYZ: 100 }, {});
  near(a.positions[0].currentMark, 2.8); assert.equal(a.positions[0].markSource, 'stale');
});
test('notes follow a strategy through a roll into history', async () => {
  const { P } = boot();
  const r = await P.placeTrade('US', { ticker: 'XYZ', type: 'put', side: 'short', strike: 95, expiry: day(20), contracts: 1, fillPrice: 2 });
  assert.ok(await P.setNotes('US', r.position.id, 'earnings play'));
  const roll = await P.rollLegs('US', { closes: [{ id: r.position.id, price: 3 }], opens: [opt('put', 'short', 90, 3.5, day(50))] });
  assert.equal(roll.opened[0].notes, 'earnings play'); near(roll.netCash, 50);
  await P.setNotes('US', roll.strategyId, 'v2');
  const a = await P.getAccount('US'); assert.equal(a.positions[0].notes, 'v2'); assert.equal(a.history[0].notes, 'v2');
});
test('payoff limits', () => {
  const { E } = boot(); const A = (n) => E.analyze(STRATS[n]);
  assert.deepEqual([A('Long Call').maxProfit, A('Long Call').maxLoss, A('Long Call').breakevens], [Infinity, -300, [103]]);
  assert.deepEqual([A('Bull Call').maxProfit, A('Bull Call').maxLoss, A('Bull Call').breakevens], [800, -200, [102]]);
  assert.deepEqual([A('Condor').maxProfit, A('Condor').maxLoss, A('Condor').breakevens], [200, -300, [93, 107]]);
  assert.deepEqual([A('Short Put').maxProfit, A('Short Put').maxLoss], [200, -9300]);
  assert.deepEqual([A('Covered Call').maxProfit, A('Covered Call').maxLoss, A('Covered Call').breakevens], [700, -9800, [98]]);
  assert.equal(E.analyze([opt('call', 'short', 100, 3)]).maxLoss, -Infinity);
  assert.deepEqual(A('Straddle').breakevens, [94, 106]);
});
test('IV solver, history rebuild and realized vol', () => {
  const { E } = boot();
  near(E.bsPrice('call', 100, 100, 1, 0.2, 0.05), 10.4506, 'textbook value');
  for (const t of ['call', 'put']) for (const s of [0.15, 0.4, 1.2])
    assert.ok(Math.abs(E.impliedVol(t, E.bsPrice(t, 100, 105, 0.25, s), 100, 105, 0.25) - s) < 1e-4);
  assert.equal(E.impliedVol('call', 1, 100, 50, 0.1), null);
  const d = day(-10), exp = day(30), T = E.yearsTo(exp, Date.parse(d + 'T20:30:00Z'));
  const h = E.ivFromHistory([{ date: d + 'T14:30:00Z', close: E.bsPrice('call', 100, 100, T, 0.33) }], [{ date: d + 'T14:30:00Z', close: 100 }], 'call', 100, exp);
  assert.ok(Math.abs(h[0].iv - 0.33) < 1e-3);
  assert.equal(E.contractIV({ bid: 0, ask: 0, lastPrice: 4, strike: 100, impliedVolatility: 0.00001 }, 'call', 100, exp).est, true);
});
test('chain lookup matches noon-UTC positions to midnight-UTC Yahoo dates', async () => {
  const { E, w } = boot();
  const u = (n) => Date.parse(day(n) + 'T00:00:00Z') / 1000, asked = [];
  const mk = (n, m) => ({ quote: { regularMarketPrice: 100 }, expirationDates: [u(5), u(33)], options: [{ expirationDate: u(n), calls: [{ strike: 100, bid: m, ask: m + 0.2 }], puts: [] }] });
  w.api.options = async (t, x) => { asked.push(x); return x === u(33) ? mk(33, 4) : mk(5, 1); };
  const pos = (id, n) => ({ id, ticker: 'XYZ', type: 'call', strike: 100, expiry: Date.parse(day(n) + 'T12:00:00Z') });
  const m = await E.fetchMarks([pos('a', 33), pos('b', 5), pos('c', 12)]);
  near(m.a, 4.1); near(m.b, 1.1); assert.equal('c' in m, false); assert.equal(asked.length, 2);
});
