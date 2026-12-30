import { beforeAll, describe, expect, test } from 'vitest';
import { loadApp } from '../helpers/app.js';

let env, S;
beforeAll(async () => { env = await loadApp({ only: ['shadow-account.js'] }); S = window.ShadowAccount; });
const D = 86_400_000, t = (ticker, action, day, shares, price, fee = 0) => ({ ticker, action, date: Date.UTC(2026, 0, 1) + day * D, shares, price, fee });

describe('broker files', () => {
  const FILES = {
    sofi: 'Date,Symbol,Description,Type,Quantity,Price,Fees,Amount\n01/05/2026,aapl,"Apple, Inc",Buy,10,"$1,150.50",1.00,x\n01/06/2026,AAPL,x,Dividend,0,0,0,1',
    schwab: 'Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount\n01/05/2026,Sell,AAPL,Apple,10,150,0.5,x\n01/05/2026,Interest,,,,,,',
    fidelity: 'Run Date,Action,Symbol,Description,Type,Quantity,Price ($),Commission ($),Fees ($),Amount\n01/05/2026,YOU SOLD APPLE,AAPL,Apple,Cash,-10,150,1,0.5,x\n01/05/2026,DIVIDEND,AAPL,,,,,,,',
    robinhood: 'Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n1/5/2026,x,x,AAPL,Apple,Buy,10,$150.00,x\n1/5/2026,x,x,,,ACH,,,',
    zerodha: 'Trade Date,Instrument,Trade Type,Quantity,Price,Order ID\n2026-01-05,TCS,buy,10,3000,1\n2026-01-05,TCS,x,1,1,1',
    questrade: 'Transaction Date,Settlement Date,Action,Symbol,Description,Quantity,Price,Commission\n2026-01-05,x,Sell,RY.TO,Royal,-10,120,4.95\n2026-01-05,x,FEE,,,,,',
    ibkr: 'Symbol,Side,Shares,T. Price,Date\nAAPL,BOUGHT,10,150,2026-01-05',
    generic: 'when,ticker,side,shares,price,date\nx,MSFT,sold,5,400,2026-01-05\nx,MSFT,hold,5,400,2026-01-05\nx,,buy,5,400,2026-01-05',
  };
  test.each(Object.entries(FILES))('%s', (format, csv) => {
    const r = S.parseCSV(csv); expect(r.format).toBe(format); expect(r.errors).toEqual([]);
    expect(r.trades).toHaveLength(1); expect(r.trades[0].shares).toBeGreaterThan(0); expect(r.trades[0].price).toBeGreaterThan(0);
  });
  test('reads money, quotes and fees correctly', () => {
    expect(S.parseCSV(FILES.sofi).trades[0]).toMatchObject({ ticker: 'AAPL', action: 'buy', price: 1150.5, fee: 1 });
    expect(S.parseCSV(FILES.fidelity).trades[0]).toMatchObject({ action: 'sell', shares: 10, fee: 1.5 }); expect(S.parseCSV('')).toMatchObject({ trades: [], errors: ['Empty CSV'] });
  });
  test('statements: finds trades in either word order, ignores the rest', () => {
    const r = S.parsePDFText('SoFi Invest statement of account for the month\n01/05/2026 Bought AAPL Apple Inc 10 shares @ $150.25\nSold MSFT 5 shares @ 400.00 on 01/09/2026\n01/05/2026 Bought AAPL Apple Inc 10 shares @ $150.25\n99/99/2026 Bought AAPL x 10 shares @ $1');
    expect(r.format).toBe('sofi'); expect(r.trades.map((x) => [x.ticker, x.action, x.shares, x.price])).toEqual([['AAPL', 'buy', 10, 150.25], ['MSFT', 'sell', 5, 400]]);
    const pad = ' '.padEnd(5) + 'x'.repeat(60); for (const f of ['robinhood', 'fidelity', 'schwab']) expect(S.parsePDFText(f + pad).format).toBe(f);
    expect(S.parsePDFText('').trades).toEqual([]); expect(S.parsePDFText('z'.repeat(80)).format).toBe('generic');
  });
});

describe('round trips', () => {
  test('first in, first out, with the fee shared between lots', () => {
    const r = S.buildRoundTrips([t('A', 'buy', 0, 10, 10), t('A', 'buy', 5, 10, 20), t('A', 'sell', 10, 15, 30, 3), t('B', 'sell', 1, 1, 1)]);
    expect(r).toHaveLength(2); expect(r[0]).toMatchObject({ shares: 10, pl: 198, holdingDays: 10 }); expect(r[1]).toMatchObject({ shares: 5, pl: 49, holdingDays: 5 });
  });
});

describe('report', () => {
  const cycle = (n, buyDay, sellDay, buy, sell) => [t('T' + n, 'buy', buyDay, 1, buy), t('T' + n, 'sell', sellDay, 1, sell)];
  const levels = (trades) => S.computeReport(trades).insights.map((i) => i.level);
  test('no closed trades', () => { const r = S.computeReport([]); expect(r.stats.winRate).toBe(0); expect(r.insights[0].text).toMatch(/Not enough/); expect(JSON.stringify(r)).not.toMatch(/NaN/); });
  test('holding losers too long, trading too much and panic selling are called out', () => {
    const bad = [...cycle(1, 0, 2, 10, 12), ...cycle(2, 0, 25, 10, 5), ...[3, 4, 5, 6, 7, 8, 9].flatMap((n) => cycle(n, n, n + 1, 10, 9))];
    const r = S.computeReport(bad); expect(r.stats.panicSells).toBe(7); expect(r.insights.filter((i) => i.level === 'bad').length).toBeGreaterThanOrEqual(3);
    expect(r.stats.biggestLoser.pl).toBe(-5); expect(r.stats.totalPL).toBe(-10); expect(r.stats.longestHold.holdingDays).toBe(25);
  });
  test('good habits are praised, average ones noted', () => {
    expect(levels([...cycle(1, 0, 90, 10, 20), ...cycle(2, 0, 10, 10, 9), ...cycle(3, 0, 80, 10, 15)]).slice(0, 3)).toEqual(['good', 'good', 'good']);
    const mid = [...cycle(1, 0, 20, 10, 11), ...cycle(2, 0, 24, 10, 9), ...cycle(3, 1, 21, 10, 11), ...cycle(4, 1, 25, 10, 9), ...cycle(5, 1, 21, 10, 11), ...cycle(6, 1, 25, 10, 9)];
    expect(levels(mid).slice(0, 3)).toEqual(['ok', 'ok', 'ok']);
  });
});

test('storage: duplicates are skipped, bad data ignored', async () => {
  const a = [t('A', 'buy', 0, 1, 1), t('A', 'sell', 1, 1, 2)];
  expect(await S.importTrades(undefined, a)).toEqual({ added: 2, total: 2 }); expect(await S.importTrades('US', a)).toEqual({ added: 0, total: 2 });
  await S.saveTrades(undefined, 'junk'); expect(await S.getTrades()).toEqual([]); env.store['shadowTrades:US'] = 'x'; expect(await S.getTrades('us')).toEqual([]); await S.clearTrades('US');
});
