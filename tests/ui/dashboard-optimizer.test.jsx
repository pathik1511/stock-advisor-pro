import React from 'react';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { mountView } from '../helpers/ViewHost.jsx';
import { boot, charts, loadApp, $, $$, click, readLabels, text, tick, type, until } from '../helpers/app.js';
import { market } from '../helpers/fake-api.js';

let env;
const HOLD = [{ ticker: 'AAPL', shares: 10, cost: 150, addedAt: 1 }];
beforeAll(async () => { env = await loadApp({ store: { 'dashboard.inputs:US': { amount: 10000, monthly: 100, horizon: '1Y', paths: 2000 } } }); });
beforeEach(() => { market.failing = false; charts.length = 0; window.APP_STATE.cache.clear(); });
const chart = (id) => document.getElementById(id)._chart;
const pick = async (id, k) => { click(`[data-tf-group="${id}"] [data-tf-key="${k}"]`); await tick(30); };

describe('Dashboard', () => {
  test('leads with what the portfolio is worth now, and sets the light by today’s change', async () => {
    env.store['portfolio:US'] = HOLD; $('.nav-item[data-view="dashboard"]').classList.add('active'); await mountView(render, 'dashboard');
    await until(() => text('#hero-current') === '$2,000'); expect(text('#hero-invested')).toBe('$1,500'); expect(text('#hero-pl')).toBe('+$500'); expect(document.body.dataset.mood).toBe('up'); expect(text('#view-title')).toContain('Sam');
    market.prevClose = 205; window.APP_STATE.cache.clear(); await mountView(render, 'dashboard'); await until(() => document.body.dataset.mood === 'down'); market.prevClose = 198;
  });
  test('offers months and YTD, and no 10, 20 or 30 years', async () => {
    await mountView(render, 'dashboard');
    for (const id of ['dash-mc', 'dash-growth']) expect($$(`[data-tf-group="${id}"] button`).map((b) => b.textContent)).toEqual(['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y']);
  });
  test('every window redraws both charts with real numbers', async () => {
    await mountView(render, 'dashboard');
    for (const k of ['1M', '3M', '6M', 'YTD', '1Y', '3Y', '5Y']) {
      await pick('dash-growth', k); const g = chart('dash-growth-chart'); expect(g.data.datasets).toHaveLength(3); expect(g.data.labels.length).toBeGreaterThan(k === 'YTD' ? 0 : 5); readLabels(g);   // YTD is nearly empty in early January
      await pick('dash-mc', k); await until(() => text('#customize-summary').includes(k) && chart('dash-mc-chart').data.datasets[0].data.length > (k === 'YTD' ? 1 : 5)); readLabels(chart('dash-mc-chart'));
    }
    await pick('dash-mc', 'YTD'); await until(() => text('#dash-projection-when') === 'on January 1'); expect(env.store['dashboard.inputs:US'].horizon).toBe('YTD'); expect(window.DASH_LATEST.horizon).toBe('YTD'); expect(text('#dash-portfolios')).toContain('Median (YTD)');
  });
  test('on January 1 the year-to-date charts still say and show something', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 9) }); window.APP_STATE.cache.clear();
    await mountView(render, 'dashboard'); await pick('dash-growth', 'YTD'); const g = chart('dash-growth-chart'); expect(g.data.datasets[0].pointRadius).toBe(4); expect(text('#dash-growth-sub')).toMatch(g.data.labels.length === 1 ? /No trading days in this window yet/ : /^Growth of/);
    await pick('dash-mc', 'YTD'); await until(() => text('#dash-projection-when') === 'on January 1'); expect(chart('dash-mc-chart').data.datasets[0].data.length).toBeGreaterThan(1); expect(text('#view-root')).not.toMatch(/NaN|undefined/); vi.useRealTimers(); window.APP_STATE.cache.clear();
  });
  test('amount and path changes rerun it; live ticks update the cards and tiles', async () => {
    await mountView(render, 'dashboard'); type('#dash-amount', '20000'); type('#dash-amount', '20000', 'change'); await until(() => window.DASH_LATEST.amount === 20000); click('#dash-run'); click('#dash-run-mc'); await tick(200);
    await until(() => $('#dash-portfolios tr[data-sym="AAPL"]')); env.emit('tick', { symbol: 'AAPL', price: 210 }); env.emit('tick', { symbol: 'SPY', price: 190 }); env.emit('tick', { symbol: 'KO', price: 100 });
    expect(text('#dash-portfolios tr[data-sym="AAPL"] .d-price')).toBe('$210.00'); expect(text('#dash-portfolios tr[data-sym="AAPL"] .d-chg')).toBe('+6.06%'); expect(text('#dash-market [data-sym="SPY"] .m-chg')).toBe('-4.04%');
  });
  test('no holdings and no internet: still usable', async () => {
    env.store['portfolio:US'] = []; market.failing = true; window.APP_STATE.cache.clear(); vi.spyOn(console, 'error').mockImplementation(() => {}); delete env.store['dashboard.inputs:US'];
    await mountView(render, 'dashboard'); expect(text('#hero-change-text')).toMatch(/no holdings yet/); expect(document.body.dataset.mood).toBe(''); expect(text('#dash-growth-sub')).toMatch(/No price history/); expect(text('#view-root')).not.toMatch(/NaN|undefined/); window.APP_STATE.cache.clear();
  });
});

describe('Optimizer', () => {
  test('draws the frontier for each window and warns about short ones', async () => {
    await mountView(render, 'optimizer'); expect(chart('o-chart').data.datasets[0].data).toHaveLength(4000); expect(readLabels(chart('o-chart')).join()).toContain('Max Sharpe'); expect($('#o-results .aq-hint')).toBeNull();
    for (const k of ['1M', 'YTD', '3Y']) { await pick('frontier', k); await until(() => $('#o-chart') || (k === 'YTD' && /Try a longer one/.test(text('#o-results')))); expect($(`[data-tf-key="${k}"]`)).toHaveClass('active'); } await pick('frontier', '3M'); await until(() => $('#o-results .aq-hint'));
    const w = $$('#o-results .grid .card:first-child tbody tr td:nth-child(2)').reduce((s, td) => s + parseFloat(td.textContent), 0); expect(w).toBeCloseTo(100, 0);
  });
  test('needs two tickers with prices', async () => {
    await mountView(render, 'optimizer'); type('#o-tickers', 'AAPL'); click('#o-run'); await until(() => /at least 2/.test(text('#o-results')));
    vi.spyOn(console, 'error').mockImplementation(() => {}); market.failing = true; window.APP_STATE.cache.clear(); type('#o-tickers', 'Q1,Q2'); click('#o-run'); await until(() => /Not enough price history/.test(text('#o-results'))); market.failing = false; await pick('frontier', '5Y'); await until(() => $('#o-chart'));
  });
});
