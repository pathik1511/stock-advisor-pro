/** Watchlist, Screener, Alerts, Agent, Desk, Shadow account */
import React from 'react';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { mountView } from '../helpers/ViewHost.jsx';
import { loadApp, $, $$, click, key, text, tick, type, until } from '../helpers/app.js';
import { market, SUMMARY } from '../helpers/fake-api.js';

let env, opened;
beforeAll(async () => {
  const alerts = { list: [], hist: [], on: {} };
  env = await loadApp({ api: {
    alertsList: vi.fn(async () => alerts.list), alertsHistory: vi.fn(async () => alerts.hist), alertsTickNow: vi.fn(async () => true), newsAlertsTickNow: vi.fn(async () => []), alertsClearHistory: vi.fn(async () => { alerts.hist = []; }),
    alertsAdd: vi.fn(async (a) => { alerts.list.push({ id: 'n' + alerts.list.length, enabled: true, ...a }); return { ok: true }; }), alertsDelete: vi.fn(async (id) => { alerts.list = alerts.list.filter((a) => a.id !== id); }), alertsUpdate: vi.fn(async (id, p) => Object.assign(alerts.list.find((a) => a.id === id), p)),
    onAlertFired: (cb) => { alerts.on.fired = cb; return () => {}; }, onNewsAlertFired: (cb) => { alerts.on.news = cb; return () => {}; }, onAlertsOpen: (cb) => { alerts.on.open = cb; },
    screener: vi.fn(async () => [{ symbol: 'AAPL', shortName: 'Apple' }, { symbol: 'JPM', longName: 'JPMorgan', sector: 'Financial Services' }, { symbol: 'KO' }]),
    aiMultiAgent: vi.fn(async () => ({ ok: true, quant: '**Buy** `x`\n\n*maybe*', risk: 'r', coach: 'c', provider: 'gemini' })),
    aiListDeskReports: vi.fn(async () => ({ ok: true, reports: [] })), aiGetDeskReport: vi.fn(), aiRunDesk: vi.fn(),
  } });
  env.alerts = alerts;
});
beforeEach(() => { market.failing = false; opened = vi.spyOn(window, 'openTicker').mockImplementation(() => {}); opened.mockClear(); $('#toast').innerHTML = ''; });
const sparks = (sel) => $$(`${sel} svg`).length;

describe('Watchlist', () => {
  beforeEach(() => { env.store['watchlist:US'] = [{ ticker: 'AAPL', buy: 210, sell: null, notes: '<b>x</b>' }, { symbol: 'msft', note: 'old format', sell: 150 }, { junk: 1 }, null]; });
  test('repairs old entries, shows signals, and never runs HTML from a note', async () => {
    await mountView(render, 'watchlist'); expect(env.store['watchlist:US'].map((w) => w.ticker)).toEqual(['AAPL', 'MSFT']); expect(text('#w-list')).toContain('BUY trigger'); expect(text('#w-list')).toContain('SELL trigger'); expect(text('#w-list')).toContain('<b>x</b>'); expect($('#w-list b')).toBeNull();
  });
  test('trend graphs follow the timeframe', async () => {
    await mountView(render, 'watchlist'); await until(() => sparks('[data-spark]') === 2); click('[data-tf-group="watch-trend"] [data-tf-key="YTD"]'); await until(() => text('[data-trend-head]') === 'YTD trend');
  });
  test('clicking the buy price does not open a buy window (it used to, for a stock called "210")', async () => {
    await mountView(render, 'watchlist'); click('.wl-buy'); expect($('#portfolio-quick-modal')).toBeNull(); click('#w-list [data-open="AAPL"]'); expect(opened).toHaveBeenCalledTimes(1);
  });
  test('add, quick add, refuse duplicates, remove, refresh, alert, live ticks', async () => {
    await mountView(render, 'watchlist'); type('#w-ticker', 'nvda'); type('#w-buy', '100'); click('#w-add'); await until(() => env.store['watchlist:US'].length === 3); await until(() => $('.w-quick')); click('.w-quick'); await until(() => env.store['watchlist:US'].some((w) => w.ticker === 'GLD'));
    await until(() => $('#w-list tr[data-sym="GLD"]')); type('#w-ticker', 'GLD'); click('#w-add'); await until(() => /already in watchlist/.test(text('#toast'))); type('#w-ticker', ''); click('#w-add'); await until(() => /Ticker required/.test(text('#toast')));
    env.emit('tick', { symbol: 'AAPL', price: 205 }); expect(text('tr[data-sym="AAPL"] .wl-price')).toBe('$205.00'); expect(text('tr[data-sym="AAPL"] .wl-chg')).toBe('+3.54%'); env.emit('tick', { symbol: 'MSFT', price: 160 }); expect(text('tr[data-sym="MSFT"] .wl-signal')).toBe('SELL trigger');
    click('#w-list [data-alert-row]'); expect($('#alert-quick-modal')).not.toBeNull(); click('#w-refresh'); await until(() => $('#w-list [data-del]')); click('#w-list [data-del]'); await until(() => env.store['watchlist:US'].length === 3);
    const real = window.openAlertQuickAdd; window.openAlertQuickAdd = null; const go = vi.spyOn(window, 'navigate').mockImplementation(() => {}); await until(() => $('#w-list [data-alert-row]')); click('#w-list [data-alert-row]'); expect(go).toHaveBeenCalledWith('alerts'); window.openAlertQuickAdd = real; go.mockRestore();
  });
  test('empty list', async () => { env.store['watchlist:US'] = []; await mountView(render, 'watchlist'); expect(text('#w-list')).toContain('empty'); });
});

describe('Screener', () => {
  const run = async () => { click('#f-run'); await until(() => /Results \(/.test(text('#f-count'))); };
  test('shows real percentages and ratios, and filters by them', async () => {
    window.api.quoteSummary.mockImplementation(async (s) => ({ ...SUMMARY, assetProfile: { sector: { JPM: 'Financial Services', KO: 'Consumer Defensive' }[s] || 'Technology' }, price: { ...SUMMARY.price, marketCap: s === 'KO' ? 5e9 : 3e12 }, financialData: { ...SUMMARY.financialData, revenueGrowth: s === 'KO' ? 0.02 : 0.12 } }));
    await mountView(render, 'screener'); click('#f-csv'); expect(text('#toast')).toContain('run screener first'); type('#f-mcap', '0', 'change'); await run(); const row = text('tr[data-symbol="AAPL"]');
    expect(row).toContain('+1.01%'); expect(row).toContain('0.80'); expect(row).toContain('40.0'); expect(row).not.toMatch(/NaN/); $('#f-mcap').innerHTML += '<option value="0">0</option>'; type('#f-mcap', '0', 'change'); expect(text('#f-count')).toBe('Results (3)');
    const only = (id, v) => { type(id, v, 'change'); const r = $$('#f-table tbody tr').map((t) => t.dataset.symbol); type(id, id === '#f-universe' ? 'all' : ''); return r; };
    expect(only('#f-sector', 'Financials')).toEqual(['JPM']); expect(only('#f-sector', 'Consumer Staples')).toEqual(['KO']); expect(only('#f-universe', 'large')).toEqual(expect.not.arrayContaining(['KO'])); expect(only('#f-universe', 'growth')).toHaveLength(2);
    expect(only('#f-de', '1')).toHaveLength(3); expect(only('#f-de', '0.5')).toHaveLength(0); expect(only('#f-pe-max', '5')).toHaveLength(0); expect(only('#f-pe-min', '99')).toHaveLength(0); expect(only('#f-roe', '50')).toHaveLength(0); expect(only('#f-div', '9')).toHaveLength(0);
  });
  test('sorts, draws trends, opens a stock, exports CSV, resets', async () => {
    await mountView(render, 'screener'); await until(() => $('#f-table')); click('th[data-key="symbol"]'); click('th[data-key="symbol"]'); expect($('#f-table tbody tr').dataset.symbol).toBe('AAPL'); click('th[data-key="pe"]'); click('[data-tf-group="screen-trend"] [data-tf-key="6M"]'); await until(() => sparks('[data-sspark]') > 0);
    click('#f-table tbody tr'); expect(opened).toHaveBeenCalled(); click('#f-csv'); await until(() => /CSV saved/.test(text('#toast'))); const csv = atob(window.api.saveFile.mock.calls.at(-1)[0].data); expect(csv.split('\n')).toHaveLength(4); expect(csv).not.toContain('NaN'); type('#f-roe', '99'); click('#f-reset'); expect($('#f-roe').value).toBe('');
  });
  test('missing figures show a dash; a failing service falls back to the built-in list', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); window.api.quoteSummary.mockImplementation(async () => null); window.APP_STATE.cache.clear(); window.api.screener.mockRejectedValueOnce(new Error('x')); await mountView(render, 'screener'); $('#f-mcap').innerHTML = '<option value="0" selected></option>'; await run(); await until(() => $$('#f-table tbody tr').length > 30); expect(text('#f-table')).not.toMatch(/NaN|undefined/);
    const real = window.dataLayer.getQuoteSummary; window.dataLayer.getQuoteSummary = async () => { throw new Error('x'); }; window.api.screener.mockResolvedValueOnce([]); await window.UI.setRegion('IN'); click('#f-run'); await until(() => text('#f-count') === 'Results (0)'); await window.UI.setRegion('US'); window.dataLayer.getQuoteSummary = real; window.api.quoteSummary.mockImplementation(async () => SUMMARY); window.APP_STATE.cache.clear();
  });
});

describe('Alerts', () => {
  const A = (o) => ({ id: o.id, symbol: 'TSLA', side: 'buy', condition: 'below', threshold: 100, enabled: true, mode: 'one_shot', region: 'US', ...o });
  test('add one, with checks', async () => {
    await mountView(render, 'alerts'); expect(text('#al-tbody')).toContain('No alerts yet'); click('#al-add'); expect(text('#al-add-msg')).toContain('ticker'); type('#al-symbol', 'aapl'); click('#al-add'); expect(text('#al-add-msg')).toContain('threshold');
    type('#al-threshold', '180'); click('#al-add'); await until(() => /AAPL/.test(text('#al-tbody'))); expect(window.api.alertsAdd).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'AAPL', condition: 'below', threshold: 180 }));
    window.api.alertsAdd.mockResolvedValueOnce({ ok: false, error: 'full' }); type('#al-symbol', 'X'); type('#al-threshold', '1'); click('#al-add'); await until(() => /full/.test(text('#al-add-msg'))); vi.useFakeTimers(); type('#al-symbol', ''); click('#al-add'); vi.advanceTimersByTime(5000); expect($('#al-add-msg').style.display).toBe('none'); vi.useRealTimers();
  });
  test('each state is labelled, and Chart opens that stock (it used to always open AAPL)', async () => {
    env.alerts.list = [A({ id: 'a', lastPrice: 120 }), A({ id: 'b', lastPrice: 90, mode: 'persistent' }), A({ id: 'c', triggeredAt: 1 }), A({ id: 'd', enabled: false, mode: 'cooldown_daily' }), A({ id: 'e', side: 'sell', condition: 'above', lastPrice: 90 }), A({ id: 'f' }), A({ id: 'z', region: 'IN' })]; env.alerts.hist = [{ ts: '2026-01-05T10:00:00Z', symbol: 'TSLA', side: 'buy', threshold: 1, price: 1 }, { symbol: 'X', side: 'sell' }];
    await mountView(render, 'alerts'); const t = text('#al-tbody'); for (const s of ['Armed', 'Triggered', 'Fired', 'Disabled', 'Pending', 'Daily cooldown', 'Persistent', '+20.00 (+20.0%)']) expect(t).toContain(s); expect($$('#al-tbody tr')).toHaveLength(6);
    click('[data-act="open"][data-id="a"]'); await until(() => opened.mock.calls.length); expect(opened).toHaveBeenCalledWith('TSLA'); click('[data-act="disable"][data-id="a"]'); await until(() => env.alerts.list[0].enabled === false); await until(() => $('[data-act="enable"][data-id="a"]')); click('[data-act="enable"][data-id="a"]'); await until(() => env.alerts.list[0].enabled);
    window.confirm.mockReturnValueOnce(false); click('[data-act="delete"][data-id="a"]'); await tick(); click('[data-act="delete"][data-id="a"]'); await until(() => env.alerts.list.length === 6); click('#al-refresh'); await until(() => !$('#al-refresh').disabled); window.confirm.mockReturnValueOnce(false); click('#al-clear-history'); click('#al-clear-history'); await until(() => /No alerts have fired/.test(text('#al-hist-tbody')));
  });
  test('news cards: read, chart, dismiss; live pushes refresh', async () => {
    const n = (id, ago, o) => A({ id, kind: 'news', title: 'Big <i>news</i>', url: 'https://n.t', publisher: 'WSJ', summary: 's', createdAt: Date.now() - ago, ...o }); env.alerts.list = [n('1', 1e3), n('2', 6e5), n('3', 4e6), n('4', 2e8), n('5', 0, { createdAt: 0, pubTime: Date.now() / 1000 - 90, url: '', summary: '', publisher: '' }), n('6', 0, { createdAt: '' })];
    await mountView(render, 'alerts'); expect(text('#al-news-list')).toMatch(/just now.*10m ago.*1h ago.*2d ago/); click('[data-news-act="open"]'); expect(window.api.openExternal).toHaveBeenCalledWith('https://n.t'); click('[data-news-act="chart"]'); expect(opened).toHaveBeenCalledWith('TSLA'); click('[data-news-act="dismiss"]'); await until(() => env.alerts.list.length === 5); click('#al-news-refresh'); await until(() => !$('#al-news-refresh').disabled);
    env.alerts.on.fired(); env.alerts.on.news([{ ticker: 'KO', article: { title: 'Merger' } }]); env.alerts.on.news(null); expect(text('#toast')).toContain('KO: Merger'); const go = vi.spyOn(window, 'navigate').mockImplementation(() => {}); env.alerts.on.open(); expect(go).toHaveBeenCalledWith('alerts'); go.mockRestore(); await mountView(render, 'alerts');
  });
});

describe('Research agent', () => {
  test('asks, shows three answers, clears; notes are sent only if ticked', async () => {
    env.store['portfolio:US'] = [{ ticker: 'AAPL', shares: 1, cost: 1, notes: 'private note' }]; await mountView(render, 'agent'); click('#ag-ask'); expect(text('#toast')).toContain('Type a question');
    type('#ag-input', 'Should I <b>sell</b>?'); key('#ag-input', 'Enter'); key('#ag-input', 'Enter', { ctrlKey: true }); await until(() => $('.ag-turn')); expect($('.ag-turn strong')).not.toBeNull(); expect($('.ag-user-text b')).toBeNull(); expect(window.api.aiMultiAgent.mock.calls[0][0].context).not.toContain('private note');
    type('#ag-journal', true, 'change'); type('#ag-input', 'again'); click('#ag-ask'); await until(() => window.api.aiMultiAgent.mock.calls.length === 2); expect(window.api.aiMultiAgent.mock.calls[1][0].context).toContain('private note'); expect(env.store['agent.includeJournal']).toBe(true); await until(() => $$('.ag-turn').length === 2);
    window.api.aiMultiAgent.mockResolvedValueOnce({ ok: false, error: 'no key' }); type('#ag-input', 'x'); click('#ag-ask'); await until(() => /no key/.test(text('#toast'))); click('#ag-export'); await until(() => $('#journal-export')); window.confirm.mockReturnValueOnce(false); click('#ag-clear'); click('#ag-clear'); await until(() => /No conversations/.test(text('#ag-history')));
    env.store['agentChats:US'] = [{ role: 'quant', text: 'orphan' }, { role: 'user', text: 'q', at: 1 }]; await mountView(render, 'agent'); expect($$('.ag-turn')).toHaveLength(1);
  });
});

describe('Intelligence desk', () => {
  const REPORT = { ok: true, ticker: 'AAPL', provider: 'gemini', generatedAt: Date.now(), validator: 'ok', brief: '## Plan\n- **Buy** some', leads: { fundamental: 'VERDICT: Bull', technical: 'VERDICT: Bear', macro: 'VERDICT: Neutral', sentiment: '<script>' } };
  test('builds context from local data, runs, and shows the brief', async () => {
    const raw = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? { raw: v } : v])); window.api.quoteSummary.mockResolvedValueOnce(Object.fromEntries(Object.entries(SUMMARY).map(([k, v]) => [k, raw(v)])));
    env.store['portfolio:US'] = [{ ticker: 'AAPL', shares: 1, cost: 100 }]; env.store['watchlist:US'] = [{ ticker: 'AAPL' }]; env.store['shadowTrades:US'] = Array.from({ length: 8 }, (_, i) => ({ ticker: 'T', action: i % 2 ? 'sell' : 'buy', date: i * 864e5, shares: 1, price: 10 }));
    window.api.aiRunDesk.mockResolvedValue(REPORT); window.api.aiListDeskReports.mockResolvedValue({ reports: [{ ...REPORT, generatedAt: Date.now() - 4e6 }, { ...REPORT, ticker: 'B', generatedAt: Date.now() - 6e5 }, { ...REPORT, ticker: 'C', generatedAt: Date.now() - 2e8, brief: 'y'.repeat(200) }] });
    await mountView(render, 'desk'); expect(text('#desk-history')).toMatch(/h ago.*m ago.*d ago/); click('#desk-run'); expect(text('#toast')).toContain('Enter a ticker'); type('#desk-ticker', 'aapl'); key('#desk-ticker', 'a'); key('#desk-ticker', 'Enter'); await until(() => /Client action plan/.test(text('#desk-output')));
    const ctx = window.api.aiRunDesk.mock.calls[0][0].context; for (const s of ['Market cap: 2.80T', 'ROE: 40.0%', '3-month price action', 'Recent headlines', 'portfolio weight: 100.0%', 'watchlist', 'win rate']) expect(ctx).toContain(s); expect(ctx).not.toMatch(/NaN|undefined/); expect($('#desk-output h3')).toHaveTextContent('Plan'); expect($('#desk-output script')).toBeNull();
    window.api.aiRunDesk.mockResolvedValueOnce({ ok: false, error: 'quota' }); click('#desk-rerun'); await until(() => /quota/.test(text('#desk-status'))); window.api.aiGetDeskReport.mockResolvedValue({ ok: true, report: { ...REPORT, ticker: 'B' } }); click('[data-desk-ticker="B"]'); await until(() => /brief — B/.test(text('#desk-output')));
  });
  test('with nothing available it still asks', async () => {
    market.failing = true; for (const k of ['portfolio:US', 'watchlist:US', 'shadowTrades:US']) delete env.store[k]; await mountView(render, 'desk'); type('#desk-ticker', 'ZZ'); window.api.aiRunDesk.mockClear(); click('#desk-run'); await until(() => window.api.aiRunDesk.mock.calls.length); expect(window.api.aiRunDesk.mock.calls[0][0].context).toContain('does not currently hold ZZ'); await tick(20);
  });
});

describe('Shadow account', () => {
  const CSV = 'Date,Symbol,Description,Type,Quantity,Price,Fees\n01/05/2026,AAPL,x,Buy,10,100,0\n01/20/2026,AAPL,x,Sell,10,120,0\n02/05/2026,KO,x,Buy,1,60,0\n02/06/2026,KO,x,Sell,1,50,0';
  const file = (body, name) => { const f = new File([body], name); f.text ??= async () => body; f.arrayBuffer ??= async () => new ArrayBuffer(1); return f; };
  const upload = async (f, input = $('#sh-file')) => { Object.defineProperty(input, 'files', { value: f ? [f] : [], configurable: true }); fireEvent.change(input); await tick(30); };
  const pdf = (body) => { window.pdfjsLib = { getDocument: () => ({ promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [{ str: body }] }) }) }) }) }; return file('x', 's.pdf'); };
  beforeEach(() => { delete env.store['shadowTrades:US']; vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); });
  test('CSV import produces the report', async () => {
    await mountView(render, 'shadow'); const spy = vi.spyOn($('#sh-file'), 'click').mockImplementation(() => {}); click('#sh-upload'); expect(spy).toHaveBeenCalled(); await upload(null); await upload(file('nothing', 'a.csv')); expect(text('#toast')).toContain("Couldn't parse"); await upload(file(CSV, 'a.csv')); await until(() => $('#sh-trips table')); expect(text('#sh-trips')).toContain('+$200.00'); expect(text('#sh-numbers')).toContain('50.0%'); expect($$('.sh-insight').length).toBeGreaterThan(2);
    let made; const real = document.createElement.bind(document); vi.spyOn(document, 'createElement').mockImplementation((t) => { const e = real(t); if (t === 'input') { made = e; e.click = () => {}; } return e; }); window.confirm.mockReturnValueOnce(false); click('#sh-reupload'); click('#sh-reupload'); await tick(); document.createElement.mockRestore(); await upload(null, made); await upload(file(CSV.replace('01/05', '03/05').replace('01/20', '03/20'), 'b.csv'), made); await until(() => $$('#sh-trips tbody tr').length === 3);
    env.store['shadowTrades:US'] = [{ ticker: 'A', action: 'buy', date: 1, shares: 1, price: 1 }]; await mountView(render, 'shadow'); await until(() => /No round-trips/.test(text('#sh-trips')));
  });
  test('statements are read on this computer and never sent without a yes', async () => {
    window.api.aiParseTradePDF = vi.fn(async () => ({ ok: true, trades: [], provider: 'gemini' })); await mountView(render, 'shadow'); await upload(file('x', 's.pdf')); expect(text('#toast')).toContain('PDF.js not loaded'); await upload(pdf('  ')); expect(text('#toast')).toContain('empty or scanned');
    window.confirm.mockReturnValueOnce(true); await upload(pdf('no trades in here')); window.confirm.mockReturnValueOnce(false).mockReturnValueOnce(false); await upload(pdf('no trades in here')); expect(window.api.aiParseTradePDF).not.toHaveBeenCalled();
    window.confirm.mockReturnValueOnce(false).mockReturnValueOnce(true); await upload(pdf('no trades in here')); expect(text('#toast')).toContain('Neither local nor AI'); await upload(pdf('SoFi statement for your invest account, trade confirmations 01/05/2026 Bought AAPL 10 shares @ $100')); await until(() => env.store['shadowTrades:US']?.length === 1); delete window.pdfjsLib;
  });
});
