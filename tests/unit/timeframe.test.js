import { beforeAll, describe, expect, test, vi } from 'vitest';
import { loadApp, $, $$, tick } from '../helpers/app.js';
import { market } from '../helpers/fake-api.js';

let T;
beforeAll(async () => { await loadApp(); T = window.Timeframe; });
const DAY = 86_400_000;

describe('windows', () => {
  const now = new Date(2026, 6, 1, 12).getTime();
  test('months and YTD are offered; nothing longer than 5 years', () => {
    expect(T.WINDOWS).toEqual(['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y']);
    expect(T.TREND_KEYS).toContain('YTD');
  });
  test('YTD starts on January 1 and loads the last close of the old year', () => {
    expect(new Date(T.start('YTD', now)).toString()).toContain('Jan 01 2026');
    expect(T.days('YTD', now)).toBeGreaterThanOrEqual(188);
    expect(T.years('YTD', now)).toBeCloseTo(0.5, 1);
    const jan1 = new Date(2026, 0, 1, 1).getTime();
    expect(T.years('YTD', jan1)).toBeGreaterThan(0); expect(T.days('YTD', jan1)).toBeGreaterThan(6);
  });
  test('the others count back from today; unknown keys mean a year', () => {
    expect((now - T.start('1W', now)) / DAY).toBe(7); expect(T.days('3M')).toBe(92); expect(T.years('6M')).toBe(0.5);
    expect([T.days('??'), T.years('??')]).toEqual([366, 1]); expect((now - T.start('??', now)) / DAY).toBe(366);
  });
});

describe('chips', () => {
  test('click selects, reports, and is remembered', () => {
    const box = document.createElement('div'); document.body.append(box);
    box.innerHTML = T.html('demo', ['1M', 'YTD'], '1M') + T.html('demo', ['1M', 'YTD'], '1M');
    const pick = vi.fn(), outer = vi.fn(); box.onclick = outer; T.bind(box, 'demo', pick);
    $('[data-tf-key="YTD"]', box).click();
    expect(pick).toHaveBeenCalledWith('YTD'); expect(outer).not.toHaveBeenCalled();
    expect($$('.active', box)).toHaveLength(2); expect($('[data-tf-key="YTD"]', box)).toHaveAttribute('aria-pressed', 'true');
    $('[data-tf-group]', box).click(); expect(pick).toHaveBeenCalledTimes(1);
    expect(T.current('demo', ['1M', 'YTD'], '1M')).toBe('YTD'); expect(T.current('demo', ['1M'], '1M')).toBe('1M');
    box.remove();
  });
});

describe('trend graphs', () => {
  const make = () => { const el = document.createElement('div'); el.innerHTML = '<div class="slot"></div><b class="head"></b><i data-x="AAPL"></i><i data-x="BRK.B"></i>'; document.body.append(el); return el; };
  test('draws every cell, and redraws for a new window', async () => {
    const el = make();
    await T.trend({ id: 'tr', attr: 'data-x', tickers: ['AAPL', 'BRK.B', 'GONE'], cells: el, slot: $('.slot', el), header: $('.head', el) });
    expect($$('i svg', el)).toHaveLength(2); expect($('.head', el)).toHaveTextContent('1M trend');
    const before = $('i', el).innerHTML; window.api.historical.mockClear();
    $('[data-tf-key="6M"]', el).click(); await tick(20);
    expect($('.head', el)).toHaveTextContent('6M trend'); expect($('i', el).innerHTML).not.toBe(before);
    expect(window.api.historical).toHaveBeenCalled();
  });
  test('a slow old answer cannot overwrite a newer pick', async () => {
    const el = make(), real = window.UI.loadSparklineHistory; let slow;
    window.UI.loadSparklineHistory = vi.fn(({}, { days }) => (days === 7 ? new Promise((r) => (slow = r)) : Promise.resolve({ AAPL: [1, 2] })));
    await T.trend({ id: 'race', attr: 'data-x', tickers: ['AAPL'], cells: el, slot: $('.slot', el) });
    $('[data-tf-key="1W"]', el).click(); $('[data-tf-key="1Y"]', el).click(); await tick(); const good = $('i', el).innerHTML;
    slow({ AAPL: [9, 1, 9] }); await tick(); expect($('i', el).innerHTML).toBe(good); window.UI.loadSparklineHistory = real;
  });
  test('nothing to draw, no slot, or offline: no crash', async () => {
    const el = make(); $('.slot', el).innerHTML = 'old';
    await T.trend({ id: 'e', attr: 'data-x', tickers: [], cells: el, slot: $('.slot', el) }); expect($('.slot', el).innerHTML).toBe('');
    await T.trend({ id: 'e', attr: 'data-x', tickers: [], cells: null });
    const real = window.UI.loadSparklineHistory; window.UI.loadSparklineHistory = async () => { throw new Error('x'); };
    await T.trend({ id: 'e', attr: 'data-x', tickers: ['AAPL'], cells: el }); window.UI.loadSparklineHistory = real; expect(market.failing).toBe(false);
  });
});
