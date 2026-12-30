import React from 'react';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { render } from '@testing-library/react';
import { mountView } from '../helpers/ViewHost.jsx';
import { loadApp, $, $$, click, readLabels, text, tick, type, until } from '../helpers/app.js';
import { dayStr, market } from '../helpers/fake-api.js';

let env, opened;
const DAY = 86_400_000, H = (o = {}) => ({ ticker: 'AAPL', shares: 10, cost: 150, addedAt: Date.now() - 200 * DAY, ...o });
beforeAll(async () => { env = await loadApp(); });
beforeEach(() => {
  market.failing = false; window.APP_STATE.cache.clear(); $('#toast').innerHTML = ''; window._pFilter = 'all'; vi.spyOn(console, 'log').mockImplementation(() => {});
  env.store['portfolio:US'] = [H(), H({ ticker: 'MSFT', cost: 300, notes: 'watch this' })]; env.store['options:US'] = []; env.store['realizedTrades:US'] = []; opened = vi.spyOn(window, 'openTicker').mockImplementation(() => {});
});
const mount = async () => { await mountView(render, 'portfolio'); await until(() => $('#p-holdings tr[data-sym]') || !env.store['portfolio:US'].length); };
const chart = (id) => document.getElementById(id)._chart;
const pick = async (g, k) => { click(`[data-tf-group="${g}"] [data-tf-key="${k}"]`); await tick(40); };

describe('holdings', () => {
  test('totals, filters, opening a stock', async () => {
    await mount(); expect(text('.p-totals')).toContain('$4,500.00'); expect(text('.p-totals')).toContain('-$500.00'); click('[data-filter="gainers"]'); await until(() => $$('#p-holdings tr[data-sym]').length === 1); click('[data-filter="losers"]'); await until(() => $('#p-holdings tr[data-sym="MSFT"]')); click('#p-holdings [data-open]'); expect(opened).toHaveBeenCalledTimes(1);
  });
  test('every graph has months and YTD, and each window draws real values', async () => {
    await mount(); for (const k of ['1W', '1M', '3M', '6M', 'YTD', '1Y', 'ALL']) { await pick('p-value', k); await until(() => chart('p-value-chart')); readLabels(chart('p-value-chart')); }
    await until(() => chart('p-alloc')); expect(chart('p-alloc').data.labels[0]).toBe('AAPL 50.0%');
    for (const k of ['1M', '3M', '6M', 'YTD', '1Y', '5Y', 'Now']) { await pick('p-alloc', k); await until(() => (k === 'Now' ? /current market/ : /Today's shares/).test(text('#p-alloc-sub'))); }
    await pick('hold-trend', '6M'); await until(() => text('#p-holdings [data-trend-head]') === '6M trend'); expect(chart('p-value-chart').options.plugins.tooltip.callbacks.label({ dataset: { label: 'v' }, parsed: { y: 1 } })).toBe('v: $1.00');
  });
  test('allocation names holdings with no price that far back', async () => {
    const normal = window.api.historical.getMockImplementation(); window.api.historical.mockImplementation(async () => []); env.store['portfolio:US'] = [H({ ticker: 'NEWCO' })]; await mount(); await pick('p-alloc', '1Y'); await until(() => /no price that far back for NEWCO/.test(text('#p-alloc-sub'))); expect(text('#p-chart-sub')).toContain('No historical data'); window.api.historical.mockRejectedValue(new Error('x')); env.store['portfolio:US'] = [H({ ticker: 'NEWCO2' })]; await mount(); await tick(20); await pick('p-alloc', 'Now');
    window.api.historical.mockImplementation(normal);
  });
  test('add with checks, merge, unknown ticker, lookup failure', async () => {
    await mount(); const add = (t, s, c, d = '') => { type('#p-ticker', t); type('#p-shares', s); type('#p-cost', c); type('#p-date', d); click('#p-add'); };
    add('', 1, 1); expect(text('#toast')).toContain('Ticker is required'); add('X', '', 1); expect(text('#toast')).toContain('positive share count'); add('X', 1, -1); expect(text('#toast')).toContain('Cost basis');
    add('aapl', 10, 250, '2020-01-01'); await until(() => env.store['portfolio:US'][0].shares === 20); expect(env.store['portfolio:US'][0].cost).toBe(200); expect(env.store['portfolio:US'][0].date).toBe('2020-01-01');
    await until(() => $('#p-add') && !$('#p-add').disabled); window.api.quote.mockResolvedValueOnce([]); window.confirm.mockReturnValueOnce(false); add('ZZZZ', 1, 1); await tick(30); expect(env.store['portfolio:US']).toHaveLength(2); vi.spyOn(console, 'warn').mockImplementation(() => {}); window.api.quote.mockRejectedValueOnce(new Error('x')); add('NVDA', 1, 0); await until(() => env.store['portfolio:US'].length === 3); expect(env.store['watchlist:US'].some((w) => w.ticker === 'NVDA')).toBe(true);
    await until(() => $('#p-ticker')); vi.spyOn(console, 'error').mockImplementation(() => {}); window.api.storeSet.mockRejectedValueOnce(new Error('disk')); add('AMD', 1, 1); await until(() => /Add failed: disk/.test(text('#toast')));
  });
  test('merging keeps the earliest date and averages the cost', () => {
    const M = window.PortfolioMerge, r = M.mergeIntoExisting([{ ticker: 'a', shares: 1, cost: 10, date: '2024-05-01' }], { ticker: 'A', shares: 3, cost: 20, date: '2024-01-01' }); expect(r).toMatchObject({ merged: true, index: 0 }); expect(r.list[0]).toMatchObject({ shares: 4, cost: 17.5, date: '2024-01-01' });
    for (const [a, b, want] of [['', '2024-01-01', '2024-01-01'], ['2024-01-01', '', '2024-01-01'], ['bad', '2024-01-01', '2024-01-01'], ['2024-01-01', 'bad', '2024-01-01']]) expect(M.mergeIntoExisting([{ ticker: 'A', shares: 0, cost: 0, date: a }], { ticker: 'A', date: b }).list[0].date).toBe(want); expect(M.consolidateDuplicates(null)).toEqual([]);
  });
  test('old duplicate rows are merged once', async () => { delete env.store['portfolio:mergedDupes:US']; env.store['portfolio:US'] = [H(), H()]; await mount(); expect(env.store['portfolio:US']).toHaveLength(1); });
  test('alert, note, broker sync, remove', async () => {
    await mount(); click('[data-alert-row]'); expect($('#alert-quick-modal')).not.toBeNull(); click('[data-aq-cancel]'); const real = window.openAlertQuickAdd, go = vi.spyOn(window, 'navigate').mockImplementation(() => {}); window.openAlertQuickAdd = null; click('[data-alert-row]'); expect(go).toHaveBeenCalledWith('alerts'); window.openAlertQuickAdd = real; go.mockRestore();
    click('[data-note-row="0"]'); type('#ui-ask-in', 'long term'); click('#ui-ask-ok'); await until(() => env.store['portfolio:US'][0].notes === 'long term'); await until(() => $('[data-note-row="0"]')); click('[data-note-row="0"]'); click('.aq-close'); await tick();
    click('[data-sync-row="0"]'); await until(() => $('#ui-ask-in')); type('#ui-ask-in', '-1'); click('#ui-ask-ok'); await until(() => /positive number/.test(text('#toast'))); click('[data-sync-row="0"]'); await until(() => $('#ui-ask-in')); type('#ui-ask-in', '12.5'); click('#ui-ask-ok'); await until(() => env.store['portfolio:US'][0].shares === 12.5); await until(() => $('[data-sync-row="0"]')); click('[data-sync-row="0"]'); await until(() => $('#ui-ask-in')); click('.aq-close'); await tick();
    window.confirm.mockReturnValueOnce(false); click('[data-del="0"]'); await tick(); click('[data-del="0"]'); await until(() => env.store['portfolio:US'].length === 1);
  });
  test('dividend reinvestment: on, history, re-check, off', async () => {
    const ex = Date.now() - 50 * DAY; window.api.dividends.mockResolvedValue({ dividends: [{ exDate: ex, amount: 1 }], closes: [{ date: ex, close: 100 }] }); await mount(); window.confirm.mockReturnValueOnce(false); click('[data-drip-row="0"]'); await tick(); click('[data-drip-row="0"]'); await until(() => env.store['portfolio:US'][0].drip); await until(() => $('.drip-badge')); expect(env.store['portfolio:US'][0].shares).toBeCloseTo(10.1, 6);
    click('[data-drip-row="0"]'); await until(() => $('#drip-history-modal')); expect(text('#drip-history-modal')).toContain('$10.00'); click('#drip-history-modal [data-recheck]'); await until(() => /No new dividends/.test(text('#toast'))); window.api.dividends.mockResolvedValue({ dividends: [{ exDate: ex + DAY, amount: 1 }], closes: [{ date: ex, close: 100 }] }); await until(() => $('.drip-badge')); click('[data-drip-row="0"]'); await until(() => $('#drip-history-modal')); click('#drip-history-modal [data-recheck]'); await until(() => /Found 1 new/.test(text('#toast')));
    await until(() => $('.drip-badge')); click('[data-drip-row="0"]'); await until(() => $('#drip-history-modal')); click('#drip-history-modal [data-close]'); click('[data-drip-row="0"]'); await until(() => $('#drip-history-modal')); click($('#drip-history-modal')); window.openDripHistory({ ...H(), dripHistory: [] }, 0); expect(text('#drip-history-modal')).toContain('No reinvestments yet'); window.confirm.mockReturnValueOnce(false); click('#drip-history-modal [data-disable]'); click('#drip-history-modal [data-disable]'); await until(() => env.store['portfolio:US'][0].drip === false);
    await until(() => $('[data-drip-row="0"]')); const rc = () => $('[data-drip-row="0"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); rc(); await tick(); window.api.dividends.mockResolvedValue({ dividends: [], closes: [] }); click('[data-drip-row="0"]'); await until(() => /no past dividends/.test(text('#toast'))); await until(() => $('.drip-badge')); window.confirm.mockReturnValueOnce(false); rc(); await tick(10); rc(); await until(() => env.store['portfolio:US'][0].drip === false);
    vi.spyOn(console, 'error').mockImplementation(() => {}); await until(() => !$('.drip-badge')); const bf = window.DRIP.backfill; window.DRIP.backfill = async () => { throw new Error('x'); }; click('[data-drip-row="0"]'); await until(() => /backfill failed/.test(text('#toast'))); window.DRIP.backfill = bf;
  });
  test('live prices update rows and totals', async () => {
    await mount(); env.emit('tick', { symbol: 'AAPL', price: 300 }); expect(text('#p-holdings tr[data-sym="AAPL"] .p-pl')).toBe('$1,500.00'); expect(text('#p-summary')).toContain('$5,000.00'); env.emit('tick', { symbol: 'MSFT', price: 100 }); expect(text('#p-summary')).toContain('$4,000.00');
    click('[data-del="1"]'); await until(() => env.store['portfolio:US'].length === 1); await until(() => $$('#p-holdings tr[data-sym]').length === 1); env.emit('tick', { symbol: 'MSFT', price: 1 });
  });
  test('nothing owned, or no internet', async () => { env.store['portfolio:US'] = []; await mount(); expect(text('#p-holdings')).toContain('No holdings yet'); env.store['portfolio:US'] = [H()]; market.failing = true; window.APP_STATE.cache.clear(); vi.spyOn(console, 'error').mockImplementation(() => {}); await mount(); expect(text('#p-holdings')).toContain('—'); expect(text('#view-root')).not.toMatch(/NaN|undefined/); });
});

describe('selling', () => {
  test('part, then all, then undo', async () => {
    await mount(); click('[data-sell="0"]'); await until(() => $('#sell-modal')); expect(text('#sell-preview')).toContain('$500.00 (+33.33%)'); type('#sell-qty', '99'); expect($('#sell-confirm').disabled).toBe(true); type('#sell-qty', '0'); expect(text('#sell-warn')).toContain('greater than zero'); type('#sell-qty', '1'); type('#sell-price', '0'); expect(text('#sell-warn')).toContain('price'); $('#sell-confirm').disabled = false; click('#sell-confirm');
    type('#sell-price', '200'); click('[data-frac="0.5"]'); type('#sell-fee', '10'); expect(text('#sell-preview')).toContain('$240.00'); click('#sell-confirm'); await until(() => env.store['realizedTrades:US'].length === 1); expect(env.store['portfolio:US'][0].shares).toBe(5); expect(env.store['realizedTrades:US'][0]).toMatchObject({ realized: 240, shares: 5 });
    await until(() => $('[data-undo-sale]')); expect(text('#p-realized')).toContain('$240.00'); window.api.saveFile.mockClear(); click('#p-realized-export'); await tick(10); expect(window.api.saveFile).toHaveBeenCalledTimes(1); expect(window.api.saveFile.mock.calls[0][0].data).toContain('AAPL,,5,150,200,10');
    click('[data-sell="1"]'); await until(() => $('#sell-modal')); click('#sell-confirm'); await until(() => env.store['portfolio:US'].length === 1); await until(() => $$('[data-undo-sale]').length === 2); window.confirm.mockReturnValueOnce(false); click('[data-undo-sale]'); await tick(); const go = vi.spyOn(window, 'navigate').mockImplementation(() => {}); $$('[data-undo-sale]').forEach((b) => b.click()); await until(() => env.store['realizedTrades:US'].length < 2); expect(go).toHaveBeenCalledWith('portfolio'); go.mockRestore();
  });
  test('the holding changed while the window was open', async () => {
    window.openSellModal(H(), 0, 0, vi.fn()); expect($('#sell-price').value).toBe('150.00'); env.store['portfolio:US'] = [H({ shares: 1 })]; click('#sell-confirm'); await until(() => /Only 1 shares/.test(text('#toast'))); env.store['portfolio:US'] = []; click('#sell-confirm'); await until(() => /no longer in your portfolio/.test(text('#toast'))); window.openSellModal(H(), 0, 5, vi.fn()); click('#sell-modal [data-close]'); window.openSellModal(H(), 0, 5, vi.fn()); click($('#sell-modal')); expect($('#sell-modal')).toBeNull(); await tick(50); env.store['realizedTrades:US'] = 'x'; expect(await window.PortfolioRealized.getRealizedTrades()).toEqual([]); await window.PortfolioRealized.addRealizedTrade(undefined, { id: 1 });
  });
});

describe('real options', () => {
  const add = (o) => window.OPTIONS.add('US', { ticker: 'AAPL', type: 'call', side: 'long', strike: 200, expiry: dayStr(31), contracts: 1, premium: 5, ...o });
  test('use live prices, and a sold option counts against you', async () => {
    await add(); await add({ side: 'short', type: 'put', strike: 190, premium: 8, notes: 'income' }); await add({ expiry: dayStr(12), strike: 150 }); await add({ expiry: dayStr(-5) }); await mount(); await until(() => $$('#p-opt-list tbody tr').length === 4); const t = text('#p-opt-list'); for (const s of ['SHORT', 'PUT', 'ITM', 'OTM', 'estimate', 'EXPIRED', 'Note ●']) expect(t).toContain(s); expect(t).not.toMatch(/NaN/);
    const num = (id) => Number(text(id).replace(/[$,+]/g, '')); expect(num('#p-opt-pl')).toBeCloseTo(num('#p-opt-value') - num('#p-opt-cost'), 1);
  });
  test('add by hand with checks', async () => {
    await mount(); const go = (o) => { for (const [k, v] of Object.entries({ ticker: 'AAPL', strike: 200, expiry: dayStr(31), contracts: 1, premium: 5, notes: 'n', ...o })) type('#po-' + k, v); click('#p-opt-add'); return tick(10); };
    for (const [o, msg] of [[{ ticker: '' }, 'Ticker'], [{ strike: 0 }, 'Strike'], [{ expiry: '' }, 'Expiry'], [{ contracts: 0 }, 'Contracts'], [{ premium: -1 }, 'Premium'], [{ expiry: 'junk' }, 'Add failed']]) { vi.spyOn(console, 'error').mockImplementation(() => {}); await go(o); expect(text('#toast')).toContain(msg); } await go(); await until(() => env.store['options:US'].length === 1); await until(() => $('[data-opt-close]'));
  });
  test('note, close at a price, undo, delete', async () => {
    await add({ side: 'short' }); await mount(); await until(() => $('[data-opt-note]')); click('[data-opt-note]'); click('.aq-close'); await tick(); click('[data-opt-note]'); type('#ui-ask-in', 'wheel'); click('#ui-ask-ok'); await until(() => env.store['options:US'][0].notes === 'wheel'); await until(() => $('[data-opt-close]')); click('[data-opt-close]'); click('.aq-close'); await tick(); click('[data-opt-close]'); type('#ui-ask-in', ''); click('#ui-ask-ok'); await until(() => /0 or more/.test(text('#toast')));
    click('[data-opt-close]'); type('#ui-ask-in', '2'); click('#ui-ask-ok'); await until(() => env.store['realizedTrades:US'].length === 1); expect(env.store['realizedTrades:US'][0]).toMatchObject({ realized: 300, notes: 'wheel' }); expect(env.store['options:US']).toHaveLength(0); await until(() => $('[data-undo-sale]')); expect(text('#p-realized')).toContain('1× 200 call (short)'); const go = vi.spyOn(window, 'navigate').mockImplementation(() => {}); window.confirm.mockReturnValueOnce(false); click('[data-undo-sale]'); await tick(); click('[data-undo-sale]'); await until(() => env.store['options:US'].length === 1); go.mockRestore(); expect(env.store['options:US'][0]).toMatchObject({ side: 'short', premium: 5 });
    await mount(); await until(() => $('[data-opt-del]')); window.confirm.mockReturnValueOnce(false); click('[data-opt-del]'); click('[data-opt-del]'); await until(() => env.store['options:US'].length === 0); click('#p-journal'); await until(() => $('#journal-export')); market.failing = true; window.OptionsEngine.clearCache(); vi.spyOn(console, 'error').mockImplementation(() => {}); await add(); await mount(); await until(() => /estimate/.test(text('#p-opt-list')));
  });
});
