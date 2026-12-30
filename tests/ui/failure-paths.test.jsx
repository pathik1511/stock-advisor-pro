/** What happens when the disk, the network or the cloud lets us down. */
import React from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render } from '@testing-library/react';
import { mountView } from '../helpers/ViewHost.jsx';
import { loadApp, $, click, key, text, tick, type, until } from '../helpers/app.js';
import { dayStr, market, SUMMARY } from '../helpers/fake-api.js';

let env;
beforeEach(() => { vi.resetModules(); for (const m of ['log', 'warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {}); });
/** Make reads of one saved key fail, as if the file were damaged. */
const breakKey = (name) => { const real = window.api.storeGet.getMockImplementation(); window.api.storeGet.mockImplementation(async (k, d) => { if (k === name) throw new Error('disk'); return real(k, d); }); };
const CONFIG = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'k' };

describe('starting up', () => {
  const start = async (over, store = {}, broken) => { env = await loadApp({ config: CONFIG, light: true, store }); Object.assign(window.Cloud, { signOut: vi.fn(async () => true), getSession: async () => null, getUserEmail: async () => '', startAutoSync() {}, ...over }); if (broken) breakKey(broken); document.dispatchEvent(new Event('DOMContentLoaded')); await tick(40); };
  test('a damaged "remember me" setting or failed sign-out still leads to sign-in', async () => { await start({ signOut: async () => { throw new Error('x'); } }, {}, 'auth.rememberMe'); expect($('#auth-gate')).not.toBeNull(); window.showAuthGate(); expect(document.querySelectorAll('.auth-gate')).toHaveLength(1); });
  test('an unreadable session counts as signed out', async () => { await start({ getSession: async () => { throw new Error('x'); } }, { 'auth.rememberMe': true }); expect($('#auth-gate')).not.toBeNull(); });
  test('a failing sync or account menu never blocks the app', async () => {
    env = await loadApp({ config: CONFIG, light: true, store: { 'auth.rememberMe': true } }); Object.assign(window.Cloud, { getSession: async () => ({ user: { email: 'z@z.z' } }), startAutoSync() {}, syncNow: async () => { throw new Error('net'); }, signIn: async () => ({}), autoSyncOnLogin: async () => ({}) }); breakKey('user.displayName'); const menu = window.setupUserMenu; await menu(); breakKey('cloud.lastSync'); await menu(); expect(text('#user-menu-name')).toBe('z');
    window.setupUserMenu = async () => { throw new Error('menu'); }; document.dispatchEvent(new Event('DOMContentLoaded')); await until(() => text('#view-root') === 'dashboard'); window.showAuthGate(); type('#auth-email', 'a@b.c'); type('#auth-pass', 'x'); click('#auth-submit'); await until(() => !$('#auth-gate'));
  });
  test('a slow page can’t paint over the one you moved on to', async () => {
    env = await loadApp({ light: true }); let finish; window.VIEWS.slow = (root) => new Promise((r) => { finish = () => { root.innerHTML = 'SLOW'; r(); }; }); let fail; window.VIEWS.bad = () => new Promise((_r, no) => { fail = no; }); window.navigate('slow'); window.navigate('bad'); window.navigate('learn'); finish(); fail(new Error('late')); await tick(); expect(text('#view-root')).toContain('Core Terms'); expect(text('#view-root')).not.toContain('late');
  });
});

test('cloud errors are reported even when the reply can’t be read', async () => {
  env = await loadApp({ only: ['config.js', 'cloud.js'], config: CONFIG, store: { 'cloud.session': { access_token: 't', expires_at: 9e9, user: { id: 'u' } } } }); vi.stubGlobal('fetch', async () => ({ ok: false, status: 502, text: async () => { throw new Error('cut off'); } })); await expect(window.Cloud.pull()).rejects.toThrow('Pull failed: 502'); await expect(window.Cloud.push()).rejects.toThrow('Push failed: 502'); vi.unstubAllGlobals();
});

test('paper account: a failed read doesn’t block later trades; best trade is the best', async () => {
  env = await loadApp(); const P = window.PaperAccount; window.api.storeGet.mockRejectedValueOnce(new Error('disk')); await expect(P.setNotes('US', 'x', 'y')).rejects.toThrow('disk'); const ids = []; for (const px of [1, 1, 1]) ids.push((await P.placeTrade('US', { ticker: 'A', type: 'call', side: 'long', strike: 1, expiry: dayStr(9), contracts: 1, fillPrice: px })).position.id); await P.closePosition('US', ids[0], 2); await P.closePosition('US', ids[1], 5); await P.closePosition('US', ids[2], 3); expect(P.performance(await P.getAccount('US')).biggestWin.pl).toBe(400);
});

test('malformed option data is treated as "no chain"', async () => { env = await loadApp(); window.api.options.mockResolvedValue({ options: [{}], expirationDates: 'junk' }); expect(await window.OptionsEngine.loadChain('X')).toBeNull(); });

describe('pages with a failing part', () => {
  test('Dashboard and Portfolio render without the piece that failed', async () => {
    env = await loadApp({ store: { 'portfolio:US': [{ ticker: 'AAPL', shares: 1, cost: 1, addedAt: 1 }], 'dashboard.inputs:US': { amount: 1, monthly: 0, horizon: '1M', paths: 2000 } } }); breakKey('portfolio:US'); await mountView(render, 'dashboard'); expect($('#dash-growth-chart')._chart).toBeTruthy();
    env = await loadApp({ store: { 'portfolio:US': [{ ticker: 'AAPL', shares: 1, cost: 1, addedAt: 1 }] } }); breakKey('realizedTrades:US'); await mountView(render, 'portfolio'); expect(text('#p-holdings')).toContain('AAPL'); env.store['portfolio:US'] = []; await mountView(render, 'portfolio'); expect(text('#p-holdings')).toContain('No holdings yet');
  });
  test('Options: IV can’t be saved, prices can’t be refreshed, an expired price is missing', async () => {
    env = await loadApp(); const set = window.api.storeSet.getMockImplementation(); window.api.storeSet.mockImplementation(async (k, ...a) => { if (k.startsWith('ivHistory')) throw new Error('full'); return set(k, ...a); }); await mountView(render, 'optionsSim'); click('[data-opt-tab="chain"]'); await until(() => $('.opt-chain-table')); await tick(20);
    await window.PaperAccount.placeTrade('US', { ticker: 'AAPL', type: 'call', side: 'long', strike: 200, expiry: dayStr(-6), contracts: 1, fillPrice: 4 }); window.api.historical.mockRejectedValueOnce(new Error('x')); click('[data-opt-tab="paper"]'); await until(() => /Expired, settling/.test(text('#opt-tab-paper'))); const real = window.PaperAccount.settleExpirations; window.PaperAccount.settleExpirations = async () => { throw new Error('x'); }; await window.PaperAccountView.render(); window.PaperAccount.settleExpirations = real; expect((await window.PaperAccount.getAccount('US')).positions).toHaveLength(1);
    Object.defineProperty($('#opt-tab-paper'), 'offsetParent', { get: () => document.body }); vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); await window.PaperAccountView.render(); breakKey('paperAccount:US'); vi.advanceTimersByTime(60_000); await tick(20); expect(text('.paper-hero-value')).toMatch(/\$/); vi.useRealTimers();
  });
  test('Recommendations: unusual names are escaped, missing fundamentals tolerated, built-in list used', async () => {
    env = await loadApp({ api: { screener: vi.fn(async () => [{ symbol: 'ATT', shortName: 'A&T <b>', sector: 'Tech' }]), mlStatus: async () => null } }); window.api.quoteSummary.mockRejectedValueOnce(new Error('x')); await mountView(render, 'recommendations'); await until(() => $('.r-row')); expect(text('.r-row small')).toBe('A&T <b>'); expect($('.r-row b')).toBeNull(); window.api.quoteSummary.mockResolvedValue(SUMMARY); window.api.screener.mockResolvedValue(null); click('#r-refresh'); await until(() => /Scored 45 stocks .*higher\./.test(text('#r-progress-label')));
  });
  test('Technicals: "Add to portfolio" opens with the live price', async () => { env = await loadApp(); await mountView(render, 'technicals'); click('#t-act-buy'); expect($('#pq-cost').value).toBe('200.00'); market.failing = false; key(document.body, 'Escape'); });
});
