import React from 'react';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { render } from '@testing-library/react';
import { mountView } from '../helpers/ViewHost.jsx';
import { loadApp, $, $$, click, key, readLabels, text, tick, type, until } from '../helpers/app.js';
import { dayStr, market } from '../helpers/fake-api.js';

let env;
const acc = () => window.PaperAccount.getAccount('US');
const STRATS = ['long_call', 'long_put', 'covered_call', 'cash_secured_put', 'bull_call_spread', 'bear_put_spread', 'long_straddle', 'long_strangle', 'iron_condor'];
beforeAll(async () => { env = await loadApp({ api: { aiSuggestStrategy: vi.fn() } }); });
beforeEach(() => { market.failing = false; market.spot = 200; window.OptionsEngine.clearCache(); window.APP_STATE.cache.clear(); delete env.store['paperAccount:US']; $('#toast').innerHTML = ''; });
const ready = () => until(() => /IV/.test(text('#os-legs-body')));
const open = async (tab) => { await mountView(render, 'optionsSim'); await ready(); if (tab) click(`[data-opt-tab="${tab}"]`); await tick(20); };
const strat = async (k) => { click(`[data-strat="${k}"]`); await tick(20); await ready(); };
const execute = async () => { click('#os-execute'); click('#os-exec-go'); await until(() => !$('#os-exec-modal')); };
const row = (name) => $$('#opt-tab-paper .pa-row').find((r) => r.textContent.includes(name));
const btn = (name, act) => row(name).querySelector(`[data-pa="${act}"]`);
const paper = async (n) => { click('[data-opt-tab="paper"]'); await until(() => $$('#opt-tab-paper .pa-table')[0]?.querySelectorAll('.pa-row').length >= n && !/Updating/.test(text('#opt-tab-paper'))); };

describe('simulator', () => {
  test.each(STRATS)('%s: listed strikes, a curve without gaps, and it can be opened', async (k) => {
    env.store['portfolio:US'] = [{ ticker: 'AAPL' }]; await open(); await strat(k); expect(text('#os-legs-body')).not.toContain('Not listed'); const c = $('#os-chart')._chart; readLabels(c); expect(c.data.datasets[0].data.map((v, i) => v ?? c.data.datasets[1].data[i]).every(Number.isFinite)).toBe(true); await execute(); expect((await acc()).positions.length).toBeGreaterThan(0);
  });
  test('the payoff graph has a date window; earlier dates differ from expiry', async () => {
    await open(); await strat('iron_condor'); const keys = () => $$('[data-tf-group="payoff"] button').map((b) => b.dataset.tfKey); expect(keys()[0]).toBe('Today'); expect(keys().at(-1)).toBe('Expiry'); expect(keys()).toHaveLength(5); const at = () => $('#os-chart')._chart.data.datasets.slice(0, 2).map((d) => d.data).reduce((a, b) => a.map((v, i) => v ?? b[i]));
    const end = at(); for (const k of keys()) { click(`[data-tf-group="payoff"] [data-tf-key="${k}"]`); expect(readLabels($('#os-chart')._chart).length).toBeGreaterThan(0); if (k === 'Today') expect(at()[100]).not.toBeCloseTo(end[100], 0); } expect(text('#os-payoff-sub')).toMatch(/per \$1 rise.*per day.*IV/);
  });
  test('editing legs, expiry and ticker', async () => {
    await open(); type('[data-f="strike"]', '205'); type('[data-f="strike"]', '205', 'change'); expect(Number($('[data-f="premium"]').value)).toBeGreaterThan(0); type('[data-f="strike"]', '203', 'change'); type('[data-f="strike"]', '203'); type('[data-f="strike"]', '203', 'change'); expect(text('#os-legs-body')).toContain('Not listed'); type('[data-f="type"]', 'put'); type('[data-f="type"]', 'put', 'change'); type('[data-f="side"]', 'short'); type('[data-f="side"]', 'short', 'change'); expect(text('#os-maxprofit')).not.toBe('Unlimited');
    click('#os-add-leg'); click('#os-add-stock'); expect($$('#os-legs-body tr')).toHaveLength(3); type('[data-f="shares"]', '50'); expect(text('#os-net')).toMatch(/\$/); type('#os-expiry', dayStr(45), 'change'); await tick(30); expect($('#os-expiry').value).toBe(dayStr(45)); $$('[data-rm]').forEach(() => click('[data-rm]')); expect($('#os-execute').disabled).toBe(true); expect(text('#os-be-pills')).toContain('No break-even'); click('#os-legs-body');
    type('#os-ticker', 'msft'); key('#os-ticker', 'x'); key('#os-ticker', 'Enter'); await ready(); expect(text('#os-spot-display')).toBe('Spot: $200.00'); type('#os-ticker', ''); click('#os-load');
  });
  test('works with no internet, using estimates', async () => {
    market.failing = true; await mountView(render, 'optionsSim'); await tick(30); expect(text('#os-spot-display')).toContain('not found'); expect($$('#os-expiry option')).toHaveLength(1); expect(text('#os-legs-body')).not.toMatch(/NaN/); click('#os-execute'); click('#os-exec-modal [data-close]');
  });
  test('refuses what the account can’t afford, and says why', async () => { await open(); await window.PaperAccount.resetAccount('US', 1); click('#os-execute'); click('#os-exec-go'); await until(() => /Not enough virtual cash/.test(text('#os-exec-err'))); });
  test('AI suggestion: moved onto real strikes; mixed expiries; errors', async () => {
    await open(); click('[data-q="direction"] [data-v="sideways"]'); click('[data-q="ownsShares"] [data-v="true"]'); const S = window.api.aiSuggestStrategy; S.mockResolvedValueOnce({ ok: true, strategy: 'Bull Call Spread', reasoning: 'Up. More.', provider: 'gemini', warnings: ['<i>risk</i>'], legs: [{ kind: 'option', type: 'call', side: 'long', strike: 201, premium: 9, contracts: 1, expiry: dayStr(29) }, { kind: 'option', type: 'call', side: 'short', strike: 202, premium: 1, contracts: 1, expiry: dayStr(29) }] });
    click('#os-ai-suggest'); await until(() => /Bull Call Spread/.test(text('#os-ai-strategy'))); expect(S.mock.calls[0][0].inputs).toMatchObject({ direction: 'sideways', ownsShares: true }); expect($$('[data-f="strike"]').map((i) => i.value)).toEqual(['200', '205']); expect($('#os-ai-warnings i')).toBeNull();
    S.mockResolvedValueOnce({ ok: false, usedFallback: true, error: 'no key', strategy: 'Calendar', legs: [{ kind: 'option', type: 'call', side: 'short', strike: 200, premium: 1, contracts: 1, expiry: dayStr(17) }, { kind: 'option', type: 'call', side: 'long', strike: 200, premium: 1, contracts: 1, expiry: dayStr(45) }] }); click('#os-ai-suggest'); await until(() => /fallback · no key/.test(text('#os-ai-provider'))); readLabels($('#os-chart')._chart); click('#os-execute'); expect(text('#os-exec-modal')).not.toContain('Most you can make'); click('#os-exec-modal [data-close]');
    S.mockResolvedValueOnce({ ok: false, error: 'bad' }); click('#os-ai-suggest'); await until(() => /lookup failed: bad/.test(text('#toast'))); S.mockRejectedValueOnce(new Error('net')); window.api.quote.mockRejectedValueOnce(new Error('x')); click('#os-ai-suggest'); await until(() => /net/.test(text('#toast'))); S.mockResolvedValueOnce({ ok: true, strategy: 'None' }); click('#os-ai-suggest'); await until(() => text('#os-ai-strategy') === 'None');
  });
});

describe('chain', () => {
  const chainReady = () => until(() => $('#oc-body .opt-chain-table'));
  test('IV for each contract; near the money or all strikes; other expiries', async () => {
    env.store['watchlist:US'] = [{ ticker: 'NVDA' }]; await open('chain'); await chainReady(); expect(text('.opt-atm .oc-iv')).toBe('30.0%'); const near = $$('#oc-body tbody tr').length; click('[data-oc="all"]'); await until(() => $$('#oc-body tbody tr').length > near); click('[data-oc="near"]'); await until(() => $$('#oc-body tbody tr').length === near); type('[data-oc="expiry"]', dayStr(31), 'change'); await until(() => $('[data-oc="expiry"]')?.value === dayStr(31)); click('.oc-quick [data-t="NVDA"]'); await chainReady();
    type('#oc-ticker', ''); $('#oc-form').dispatchEvent(new Event('submit', { cancelable: true })); type('#oc-ticker', 'tsla'); $('#oc-form').dispatchEvent(new Event('submit', { cancelable: true })); await until(() => $('#oc-ticker').value === 'TSLA'); await chainReady(); await tick(20); expect(env.store['ivHistory:TSLA']).toHaveLength(1);
  });
  test('historic IV graph follows its window', async () => {
    await open('chain'); await chainReady(); const d = $('[data-oc="iv"]'); d.open = true; d.dispatchEvent(new Event('toggle')); await until(() => $('[data-oc="ivbody"] canvas')?._chart); const c = () => $('[data-oc="ivbody"] canvas')._chart; expect(c().data.datasets[0].data.filter(Boolean).at(-1)).toBeCloseTo(0.35, 2); const n = c().data.labels.length; for (const k of ['1M', 'YTD', '1Y']) { click(`[data-tf-group="iv"] [data-tf-key="${k}"]`); readLabels(c()); } click('[data-tf-group="iv"] [data-tf-key="1M"]'); expect(c().data.labels.length).toBeLessThan(n);
  });
  test('no past prices, and no chain at all', async () => {
    await open('chain'); await chainReady(); window.api.historical.mockRejectedValueOnce(new Error('x')).mockRejectedValueOnce(new Error('x')); const d = $('[data-oc="iv"]'); d.open = true; d.dispatchEvent(new Event('toggle')); await until(() => /No price history/.test(text('[data-oc="ivbody"]'))); market.failing = true; window.OptionsEngine.clearCache(); type('#oc-ticker', 'zz'); $('#oc-form').dispatchEvent(new Event('submit', { cancelable: true })); await until(() => /No options found for ZZ/.test(text('#oc-body')));
  });
  test('ticket: paper buy and sell, real holding, errors', async () => {
    await open('chain'); await chainReady(); click('#oc-body tbody'); click('.opt-atm [data-act="paper"][data-type="call"]'); type('#pt-n', '2'); type('#pt-note', 'why'); click('#pt-go'); await until(() => !$('#paper-trade-modal')); expect((await acc()).positions[0]).toMatchObject({ side: 'long', contracts: 2, notes: 'why' }); click('.opt-atm [data-act="paper"][data-type="put"]'); click('[data-side="short"]'); type('#pt-px', '0'); expect($('#pt-go').disabled).toBe(true); type('#pt-px', '3'); click('#pt-go'); await until(() => !$('#paper-trade-modal')); expect((await acc()).positions[1]).toMatchObject({ side: 'short', openPrice: 3 });
    click('.opt-atm [data-act="real"][data-type="call"]'); expect(text('#pt-go')).toBe('Add to holdings'); click('#pt-go'); await until(() => env.store['options:US']?.length === 1); click('.opt-atm [data-act="paper"]'); type('#pt-px', '99999'); click('#pt-go'); await until(() => /Not enough/.test(text('#pt-err')));
  });
});

describe('paper account', () => {
  test('one row per strategy, legs on click, notes escaped, equity adds up', async () => {
    await open(); await strat('iron_condor'); click('#os-execute'); type('#os-exec-note', '<b>plan</b>'); click('#os-exec-go'); await until(() => !$('#os-exec-modal')); await strat('covered_call'); await execute(); await paper(2); expect($$('.pa-table')[0].querySelectorAll('.pa-row')).toHaveLength(2); expect($('.pa-note b')).toBeNull(); click(row('Iron Condor').querySelector('.pa-main')); expect($$('[data-legs]').filter((r) => !r.hidden)[0].querySelectorAll('td > table > tbody > tr')).toHaveLength(4); click(row('Iron Condor').querySelector('.pa-main')); expect($$('[data-legs]').every((r) => r.hidden)).toBe(true); click('.paper-hero');
    market.spot = 215; click('[data-pa="refresh"]'); await until(async () => true); await until(() => !/Updating|\$0\.00 open/.test(text('#opt-tab-paper'))); const f = window.PaperAccount.performance(await acc()); expect(f.equity).toBeCloseTo(100000 + f.openUnrealizedPL, 2); expect(f.openUnrealizedPL).not.toBe(0);
  });
  test('close one leg, then the rest; blank prices are refused', async () => {
    await open(); await strat('bull_call_spread'); await execute(); await paper(1); click(row('Bull Call').querySelector('.pa-main')); click('[data-pa="close-leg"]'); type('#pa-close-modal [data-f="px"]', ''); expect($('#pc-go').disabled).toBe(true); type('#pa-close-modal [data-f="px"]', '4'); click('#pc-go'); await until(async () => true); await until(() => !$('#pa-close-modal')); expect((await acc()).positions).toHaveLength(1); await paper(1); click(btn('Bull Call', 'close')); await window.PaperAccount.closeLegs('US', (await acc()).positions.map((p) => ({ id: p.id, price: 1 }))); click('#pc-go'); await until(() => /not found/.test(text('#pc-err')));
  });
  test('untick a leg to close only part', async () => { await open(); await strat('long_straddle'); await execute(); await paper(1); click(btn('Straddle', 'close')); $$('#pa-close-modal [data-f="on"]').forEach((c) => type(c, false)); expect(text('#pc-err')).toContain('Tick at least one'); type('#pa-close-modal [data-f="on"]', true); expect(text('#pc-go')).toBe('Close 1 leg'); click('#pc-go'); await until(() => !$('#pa-close-modal')); expect((await acc()).positions).toHaveLength(1); });
  test.each(STRATS)('roll %s: same equity, still one row, history kept', async (k) => {
    await open(); await strat(k); const name = text('#os-strat-title'); await execute(); await paper(1); const before = window.PaperAccount.performance(await acc()).equity; click(btn(name, 'roll')); await until(() => $('#rl-rows') && !$('#rl-go').disabled); expect(text('#rl-sum')).toMatch(/Net (credit|debit)/); click('#rl-go'); await until(() => !$('#pa-roll-modal')); const a = await acc(); expect(Math.abs(window.PaperAccount.performance(a).equity - before)).toBeLessThan(3); expect(a.history.every((h) => h.reason === 'rolled')).toBe(true); await until(() => /rolled 1×/.test(row(name)?.textContent)); expect(a.positions.filter((p) => p.type !== 'stock').every((p) => p.expiry > a.history[0].expiry)).toBe(true);
  });
  test('roll window controls', async () => {
    await open(); await strat('bull_call_spread'); await execute(); await paper(1); click(btn('Bull Call', 'roll')); await until(() => $('#rl-rows') && !$('#rl-go').disabled); const strike = () => Number($('#rl-rows [data-f="strike"]').value), k0 = strike(), idle = () => until(() => !/Loading/.test(text('#rl-err'))); click('[data-shift="1"]'); await idle(); expect(strike()).toBe(k0 + 5); click('[data-shift="-1"]'); await idle(); type('#rl-all', dayStr(80), 'change'); await idle(); expect($('#rl-rows [data-f="day"]').value).toBe(dayStr(80)); type('#rl-rows [data-f="strike"]', '180', 'change'); await idle(); expect(strike()).toBe(180); type('#rl-rows [data-f="day"]', dayStr(45), 'change'); await idle(); expect(text('#rl-sum')).toContain('different dates');
    type('#rl-rows [data-f="openPx"]', ''); expect(text('#rl-err')).toContain('needs a close price'); type('#rl-rows [data-f="closePx"]', '1'); $$('#rl-rows [data-f="on"]').map((_, i) => type($$('#rl-rows [data-f="on"]')[i], false, 'change')); expect(text('#rl-err')).toContain('Tick at least one'); type('#rl-rows [data-f="on"]', true, 'change'); type('#rl-rows [data-f="openPx"]', '5'); const own = (await acc()).positions.find((p) => p.side === 'long'); type('#rl-rows [data-f="day"]', window.PaperAccount.dayOf(own.expiry), 'change'); await idle(); type('#rl-rows [data-f="strike"]', String(own.strike), 'change'); await until(() => /unchanged/.test(text('#rl-err'))); $('#rl-rows').dispatchEvent(new Event('change', { bubbles: true })); $('#rl-rows').dispatchEvent(new Event('input', { bubbles: true }));
    type('#rl-rows [data-f="day"]', dayStr(80), 'change'); await idle(); await window.PaperAccount.closeLegs('US', [{ id: own.id, price: 1 }]); click('#rl-go'); await until(() => /no longer open/.test(text('#rl-err')));
  });
  test('rolling twice shows the running total; unlisted strikes and dead quotes are flagged', async () => {
    await open(); await strat('cash_secured_put'); await execute(); await paper(1); for (let i = 0; i < 2; i++) { click(btn('Cash-Secured', 'roll')); await until(() => $('#rl-rows') && !$('#rl-go').disabled); if (i) expect(text('#rl-sum')).toContain('earlier rolls'); click('#rl-go'); await until(() => !$('#pa-roll-modal')); await until(() => new RegExp(`rolled ${i + 1}×`).test(row('Cash-Secured')?.textContent)); }
    await window.PaperAccount.placeTrade('US', { ticker: 'AAPL', type: 'call', side: 'long', strike: 203, expiry: dayStr(31), contracts: 1, fillPrice: 5 }); await window.PaperAccountView.render(); await until(() => row('Long Call')); expect(row('Long Call').textContent).toContain('old price'); click(btn('Long Call', 'close')); expect(text('#pa-close-modal')).toContain('No live quote'); click('#pa-close-modal .aq-close'); click(btn('Long Call', 'roll')); await until(() => /isn't listed/.test(text('#rl-rows'))); click('#pa-roll-modal .aq-close'); market.failing = true; window.OptionsEngine.clearCache(); click(btn('Long Call', 'roll')); await until(() => /Couldn't load/.test(text('#pa-roll-modal')));
  });
  test('notes, history, export, reset', async () => {
    await open(); await execute(); await paper(1); click(btn('Long Call', 'note')); type('#ui-ask-in', 'my plan'); click('#ui-ask-ok'); await until(() => /Note ●/.test(row('Long Call')?.textContent)); click(btn('Long Call', 'note')); click('.aq-close'); await tick(); click(btn('Long Call', 'close')); click('#pc-go'); await until(() => /Closed/.test(row('Long Call')?.textContent)); const h = row('Long Call'); click(h.querySelector('.pa-main')); expect($('.pa-note').textContent).toBe('my plan'); click(h.querySelector('[data-pa="note"]')); type('#ui-ask-in', ''); click('#ui-ask-ok'); await until(() => /Note removed/.test(text('#toast')));
    click('#opt-tab-paper [data-pa="export"]'); await until(() => $('#journal-export')); click('#journal-export .aq-close'); window.confirm.mockReturnValueOnce(false); click('[data-pa="reset"]'); type('#pa-starting', '50000'); click('[data-pa="reset"]'); await until(() => /\$50,000\.00/.test(text('.paper-hero-value')));
  });
  test('expired options settle at the real closing price', async () => {
    const d = dayStr(-1); window.api.historical.mockResolvedValueOnce([{ date: d + 'T21:00:00Z', close: 210 }]); await window.PaperAccount.placeTrade('US', { ticker: 'AAPL', type: 'call', side: 'long', strike: 200, expiry: d, contracts: 1, fillPrice: 4 }); if (!window.PaperAccount.isExpired({ type: 'call', expiry: d })) return; await open('paper'); await until(() => /expired leg settled/.test(text('#toast'))); expect((await acc()).history[0]).toMatchObject({ reason: 'expired', pl: 600 });
  });
  test('prices refresh each minute while the page is open', async () => {
    await open(); await execute(); await paper(1); Object.defineProperty($('#opt-tab-paper'), 'offsetParent', { get: () => document.body, configurable: true }); vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); await window.PaperAccountView.render(); market.spot = 230; window.OptionsEngine.clearCache(); window.APP_STATE.cache.clear(); vi.advanceTimersByTime(60_000); await until(() => Number(text('.paper-hero-value').replace(/[$,]/g, '')) > 100500); Object.defineProperty($('#opt-tab-paper'), 'offsetParent', { get: () => null, configurable: true }); vi.advanceTimersByTime(60_000); $('#opt-tab-paper').remove(); vi.advanceTimersByTime(60_000); await window.PaperAccountView.render(); vi.useRealTimers();
  });
});
