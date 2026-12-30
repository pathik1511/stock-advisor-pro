import { beforeAll, describe, expect, test, vi } from 'vitest';
import { loadApp, $, tick, until } from '../helpers/app.js';

let env, UI;
beforeAll(async () => { env = await loadApp(); UI = window.UI; });
const el = (html = '') => { const d = document.createElement('div'); d.innerHTML = html; document.body.append(d); return d; };

test('sparkline: green when up, red when down, flat line with no data', () => {
  expect(UI.sparkline([1, 2])).toContain('#00d09c'); expect(UI.sparkline([2, 1])).toContain('#ff5470');
  for (const v of [[], null, [NaN, 1], [5, 5]]) expect(UI.sparkline(v)).not.toContain('NaN'); expect(UI.sparkline([1, 2], { width: 9, height: 9, stroke: 'red' })).toContain('red');
});
describe('logos', () => {
  test('try each source, then show a letter badge, and remember', () => {
    const box = el(UI.tickerLogo('zz.to', 20)), fail = () => $('img', box).dispatchEvent(new Event('error')); let n = 0;
    while ($('img', box) && n++ < 9) fail(); expect($('.ticker-logo-fallback', box)).toHaveTextContent('ZZ'); expect(UI.tickerLogo('ZZ.TO')).toContain('fallback');
    el('<img>').firstChild.dispatchEvent(new Event('error')); expect(UI.tickerLogo('')).toContain('?');
  });
  test('uses a Logo.dev token when there is one', async () => {
    env.store['logodev.token'] = ' tok '; await UI.loadLogoDevToken(); expect(UI.tickerLogo('RELIANCE.NS')).toContain('token=tok'); UI.setLogoDevToken(''); expect(UI.tickerLogo('AAPL')).not.toContain('token=');
  });
});
test('numbers count up to their exact target', async () => {
  const d = el(); UI.animNumber(d, 1234, { duration: 20 }); await until(() => d.textContent === '1,234'); UI.animNumber(d, 5, { duration: 20, from: 1, formatter: (v) => '$' + v.toFixed(0) }); await until(() => d.textContent === '$5');
  UI.animNumber(null, 1); UI.animNumber(d, NaN); expect(d.textContent).toBe('$5');
});
test('trend prices are cached per window, and misses are retried', async () => {
  window.api.historical.mockClear(); const w = await UI.loadSparklineHistory(['Q1'], { days: 7 }), m = await UI.loadSparklineHistory(['Q1'], { days: 92 }); expect(m.Q1.length).toBeGreaterThan(w.Q1.length);
  await UI.loadSparklineHistory(['Q1'], { days: 7 }); expect(window.api.historical).toHaveBeenCalledTimes(2); await UI.loadSparklineHistory(['Q1'], { days: 1827 }); expect(window.api.historical.mock.calls.at(-1)[1].interval).toBe('1wk');
  window.api.historical.mockRejectedValueOnce(new Error('x')); expect(await UI.loadSparklineHistory(['Q2'])).toEqual({ Q2: [] }); window.api.historical.mockResolvedValueOnce({ quotes: [{ close: 1 }, { close: null }] }); expect(await UI.loadSparklineHistory(['Q2'])).toEqual({ Q2: [1] });
});
test('greeting follows the clock', () => {
  vi.useFakeTimers(); const at = (h) => { vi.setSystemTime(new Date(2026, 0, 5, h)); return UI.greeting('Sam'); };
  expect([3, 9, 14, 20].map(at)).toEqual(['Up late, Sam', 'Good morning, Sam', 'Good afternoon, Sam', 'Good evening, Sam']); expect(UI.greeting()).toBe('Good evening'); vi.useRealTimers();
});
test('loading placeholders', () => { for (const v of ['rows', 'card', 'hero', 'chart', 'news', 'other']) { expect(UI.skeleton(v)).toContain('skeleton'); expect(UI.skeleton(v, { count: 2, rows: 2, height: 9 })).not.toMatch(/NaN|undefined/); } });
describe('regions', () => {
  test('switch currency, storage and formatting together', async () => {
    expect(UI.fmtMoney(1234.5)).toBe('$1,234.50'); await UI.setRegion('IN'); expect(UI.getRegion().currencySymbol).toBe('₹'); expect(UI.fmtMoney(100000, 0)).toBe('₹1,00,000');
    await UI.regionStoreSet('demo', [1]); expect(env.store['demo:IN']).toEqual([1]); expect(await UI.regionStoreGet('demo')).toEqual([1]); expect(await UI.regionStoreGet('none')).toBeNull(); expect(await UI.regionStoreGet('none', 5)).toBe(5);
    await UI.setRegion('XX'); expect(UI.getRegion().key).toBe('IN'); env.store.region = 'CA'; expect((await UI.loadRegion()).key).toBe('CA'); env.store.region = '??'; expect((await UI.loadRegion()).key).toBe('US'); await UI.setRegion('US'); expect(UI.fmtMoney(NaN)).toBe('—');
    const real = Intl.NumberFormat; Intl.NumberFormat = function () { throw new Error('no locale'); }; expect(UI.fmtMoney(5)).toBe('$5.00'); Intl.NumberFormat = real;
  });
  test('old saved data moves to the new keys once', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {}); Object.assign(env.store, { portfolio: [{ ticker: 'A' }], 'watchlist.US': { US: [{ ticker: 'B' }] }, 'watchlist.IN': [{ ticker: 'C' }], 'portfolio:IN': [{ ticker: 'KEEP' }] }); delete env.store['storage:migratedToColon'];
    await UI.migrateRegionStorageOnce(); expect(env.store['portfolio:US'][0].ticker).toBe('A'); expect(env.store['watchlist:US'][0].ticker).toBe('B'); expect(env.store['watchlist:IN'][0].ticker).toBe('C'); expect(env.store['portfolio:IN'][0].ticker).toBe('KEEP');
    window.api.storeDelete.mockClear(); await UI.migrateRegionStorageOnce(); expect(window.api.storeDelete).not.toHaveBeenCalled(); await tick();
  });
});
