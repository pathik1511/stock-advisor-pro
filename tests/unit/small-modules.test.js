/** realtime, options, agent, journal, dialogs, glossary, charting, config */
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadApp, $, $$, charts, click, key, readLabels, text, tick, type } from '../helpers/app.js';
import { dayStr } from '../helpers/fake-api.js';

let env;
beforeAll(async () => { env = await loadApp(); });
const say = () => text('#toast');

test('config ships a project URL and a public key, never a secret one', async () => {
  vi.resetModules(); await import('../../src/config.js');
  expect(window.APP_CONFIG.SUPABASE_URL).toMatch(/^https:\/\//); expect(window.APP_CONFIG.SUPABASE_ANON_KEY).not.toMatch(/service_role/);
  const claims = window.APP_CONFIG.SUPABASE_ANON_KEY.split('.')[1]; if (claims) expect(JSON.parse(atob(claims)).role).toBe('anon');
});

describe('realtime prices', () => {
  test('shares one feed between listeners and closes it after the last one', () => {
    window.api.finnhubSubscribe.mockClear(); const a = vi.fn(), b = vi.fn(() => { throw new Error('bad view'); });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const x = window.Realtime.subscribe(['aapl', '', null], a), y = window.Realtime.subscribe(['AAPL'], b);
    expect(window.api.finnhubSubscribe).toHaveBeenCalledTimes(1);
    env.emit('tick', { symbol: 'aapl', price: 10 }); env.emit('tick', { symbol: 'AAPL', price: 11 });
    expect(a).toHaveBeenLastCalledWith('AAPL', expect.objectContaining({ price: 11 }), 10); expect(window.Realtime.last('aapl').price).toBe(11);
    x.dispose(); expect(window.api.finnhubUnsubscribe).not.toHaveBeenCalled(); y.dispose(); y.dispose(); expect(window.api.finnhubUnsubscribe).toHaveBeenCalledWith(['AAPL']);
    expect(window.Realtime.last()).toBeUndefined(); window.Realtime.subscribe(null, a).dispose();
  });
  test('a failed subscription is not fatal', async () => {
    window.api.finnhubSubscribe.mockRejectedValueOnce(new Error('x')); window.api.finnhubUnsubscribe.mockRejectedValueOnce(new Error('x'));
    window.Realtime.subscribe(['ZZ'], () => {}).dispose(); await tick();
  });
  test('badge shows live, offline or delayed', async () => {
    const show = async (s) => { window.api.finnhubStatus.mockImplementationOnce(s); env.emit('status'); await tick(); return text('#live-label'); };
    expect(await show(async () => ({ hasKey: true, connected: true }))).toBe('LIVE'); expect(await show(async () => ({ hasKey: true }))).toBe('OFFLINE');
    expect(await show(async () => ({}))).toBe('DELAYED'); expect(await show(async () => { throw new Error('x'); })).toBe('DELAYED');
    const el = $('#live-badge'); el.remove(); await show(async () => ({})); $('.topbar-actions').prepend(el);
  });
  test('price flash', () => {
    const el = document.createElement('b'); window.flashPrice(el, 2, 1); expect(el).toHaveClass('tick-up'); window.flashPrice(el, 1, 2); expect(el).toHaveClass('tick-down');
    window.flashPrice(null, 1, 2); el.className = ''; window.flashPrice(el, 1, 1); expect(el.className).toBe('');
  });
});

describe('real option holdings', () => {
  const O = () => window.OPTIONS, base = { ticker: 'aapl', type: 'put', side: 'short', strike: 100, expiry: '2027-01-15', contracts: 2, premium: 3 };
  test('add, edit, remove', async () => {
    const e = await O().add(undefined, base); expect(e).toMatchObject({ ticker: 'AAPL', type: 'put', side: 'short', contracts: 2 });
    expect((await O().update('US', e.id, { notes: 'n', expiry: '2027-02-19' })).expiry).toBe(Date.UTC(2027, 1, 19, 12)); expect(await O().update('US', 'x', {})).toBeNull();
    await expect(O().add('US', { ...base, strike: 0 })).rejects.toThrow('required'); await O().remove('US', e.id); expect(await O().getAll()).toEqual([]);
    await O().saveAll(undefined, 'junk'); expect(await O().getAll('us')).toEqual([]); expect((await O().add('US', { ...base, expiry: 1.7e12 })).expiry).toBe(1.7e12); await expect(O().add('US', { ...base, expiry: 'junk' })).rejects.toThrow(); await O().saveAll('US', []);
  });
  test('profit uses the live price, and falls back to intrinsic value', () => {
    expect(O().computePnL(base, 90, 12)).toMatchObject({ live: true, marketValue: 2400, pl: -1800 }); expect(O().computePnL(base, 90)).toMatchObject({ live: false, intrinsic: 10, pl: -1400 });
    expect(O().computePnL({ type: 'call', side: 'long', strike: 80, contracts: 1, premium: 0 }, 90)).toMatchObject({ pl: 1000, plPct: 0 }); expect(O().computePnL({}, NaN).pl).toBe(0);
  });
  test('dates', () => {
    expect([O().daysToExpiry(null), O().daysToExpiry('junk'), O().fmtExpiry(null), O().fmtExpiry('junk')]).toEqual([null, null, '—', 'junk']);
    expect(O().isExpired({ expiry: dayStr(-3) })).toBe(true); expect(O().isExpired({ expiry: dayStr(3) })).toBe(false); expect(O().fmtExpiry(Date.UTC(2027, 0, 15, 12))).toMatch(/2027/);
  });
});

describe('dialogs', () => {
  const U = () => window.UIDialog;
  test('answers with what was typed; cancel, Esc and clicking outside answer null', async () => {
    let p = U().ask({ title: 'T', sub: 's', label: 'L', value: '5', type: 'number', hint: 'h' }); type('#ui-ask-in', '7'); click('#ui-ask-ok'); expect(await p).toBe('7');
    p = U().ask({ title: 'T' }); type('#ui-ask-in', 'x'); key('#ui-ask-in', 'Enter'); expect(await p).toBe('x');
    p = U().ask({ title: 'T' }); click('.aq-foot [data-close]'); expect(await p).toBeNull();
    p = U().ask({ title: 'T' }); key('#ui-ask-in', 'a'); key('#ui-ask-in', 'Escape'); expect(await p).toBeNull(); expect(say()).toBe('');   // no "stuck overlay" message
    p = U().ask({ title: 'T' }); $('.aq-modal').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); $('#ui-ask').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); expect(await p).toBeNull();
  });
  test('notes are multi-line and Ctrl+Enter saves', async () => {
    const p = U().askNote('AAPL', 'old'); expect($('#ui-ask-in').tagName).toBe('TEXTAREA'); type('#ui-ask-in', 'a\nb'); key('#ui-ask-in', 'Enter'); expect($('#ui-ask')).not.toBeNull();
    key('#ui-ask-in', 'Enter', { ctrlKey: true }); expect(await p).toBe('a\nb'); const q = U().askNote('X', ''); expect(text('.aq-head h3')).toBe('Add note'); key('#ui-ask-in', 'Escape'); await q;
  });
  test('escapes text, replaces a dialog with the same id, and closes once', () => {
    expect(U().esc('<a href="x">\'&')).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;'); expect(U().esc(null)).toBe('');
    const onClose = vi.fn(), d = U().open({ title: '<b>', eyebrow: 'e', body: '<i></i>', onClose }); expect(d.$('h3')).toHaveTextContent('<b>'); expect(d.$$('i')).toHaveLength(1);
    U().open({ title: 'again' }); expect($$('#ui-dialog')).toHaveLength(1); d.close(); d.close(); expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('journal and AI context', () => {
  beforeAll(async () => {
    env.store['portfolio:US'] = [{ ticker: 'AAPL', shares: 10, cost: 150, addedAt: Date.UTC(2026, 0, 5), notes: 'core\nholding' }]; env.store['watchlist:US'] = [{ ticker: 'NVDA' }, { symbol: 'AMD' }];
    env.store['options:US'] = [{ ticker: 'AAPL', side: 'long', type: 'call', strike: 200, expiry: Date.UTC(2027, 0, 15, 12), contracts: 1, premium: 5, notes: '' }];
    env.store['realizedTrades:US'] = [{ ticker: 'KO', shares: 5, costBasis: 60, salePrice: 66, realized: 30, soldAt: 1.7e12 }, { ticker: 'T', shares: 100, costBasis: 2, salePrice: 1, realized: -100, soldAt: 1.71e12, option: { side: 'long', type: 'put', strike: 20, expiry: 1.72e12, contracts: 1 } }];
    env.store['shadowTrades:US'] = Array.from({ length: 8 }, (_, i) => ({ ticker: 'SECRET', action: i % 2 ? 'sell' : 'buy', date: 1.7e12 + i * 864e5, shares: 1, price: 10 + i }));
    const r = await window.PaperAccount.placeStrategy('US', [{ kind: 'stock', side: 'long', shares: 100, costBasis: 200 }, { type: 'call', side: 'short', strike: 210, expiry: dayStr(20), contracts: 1, premium: 2 }], { ticker: 'MSFT', strategyName: 'Covered Call', notes: 'income' });
    const c = r.positions.find((p) => p.type === 'call'); await window.PaperAccount.rollLegs('US', { closes: [{ id: c.id, price: 3 }], opens: [{ type: 'call', side: 'short', strike: 215, expiry: dayStr(50), contracts: 1, premium: 4 }] });
  });
  test('lists holdings, notes and trades, and never broker-statement trades', async () => {
    const j = await window.Journal.build(), md = window.Journal.toMarkdown(j);
    for (const s of ['AAPL: 10 shares', 'core / holding', 'MSFT Covered Call', 'rolled 1x', 'Note: income', 'KO 5 shares', '1x long put 20', '(rolled)', 'P&L -100.00']) expect(md).toContain(s);
    expect(md + JSON.stringify(j)).not.toMatch(/SECRET|NaN|undefined/);
    env.store['portfolio:IN'] = 'junk'; expect(window.Journal.toMarkdown(await window.Journal.build('IN'))).toContain('Paper account');
  });
  test('export dialog copies and saves', async () => {
    const write = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText: write } });
    await window.Journal.openExport(); click('#jr-copy'); await tick(); expect(write.mock.calls[0][0]).toContain('# Trade journal');
    write.mockRejectedValueOnce(new Error('denied')); document.execCommand = vi.fn(); click('#jr-copy'); await tick(); expect(document.execCommand).toHaveBeenCalledWith('copy');
    click('#jr-json'); await tick(); expect(JSON.parse(window.api.saveFile.mock.calls.at(-1)[0].data).region).toBe('US');
    window.api.saveFile.mockResolvedValueOnce({ ok: false, error: 'disk full' }); click('#jr-md'); await tick(); expect(say()).toContain('disk full'); vi.unstubAllGlobals();
  });
  test('notes and trades reach the AI only when asked', async () => {
    const off = await window.Agent.buildContext(), on = await window.Agent.buildContext({ journal: true });
    expect(off).toContain('AAPL: 10 shares'); expect(off).toContain('NVDA, AMD'); expect(off).toContain('Win rate'); expect(off).not.toContain('Trade journal'); expect(on).toContain('Trade journal'); expect(on).not.toContain('SECRET');
  });
  test('chat history is capped at 200 and clears', async () => {
    const A = window.Agent; await A.saveHistory(undefined, Array.from({ length: 250 }, (_, i) => ({ id: i }))); expect(await A.getHistory()).toHaveLength(200); await A.clearHistory('US'); expect(await A.getHistory('us')).toEqual([]); await A.saveHistory('US', null);
    env.store['agentChats:US'] = 'x'; expect(await A.getHistory()).toEqual([]);
  });
});

describe('glossary', () => {
  const G = () => window.GLOSSARY;
  let word; beforeEach(() => { G().close(); word = document.createElement('span'); word.dataset.glossary = 'rsi'; document.body.append(word); });
  test('every term has a name and a definition', () => { for (const [k, t] of Object.entries(G().terms)) { expect(t.term, k).toBeTruthy(); expect(t.def.length, k).toBeGreaterThan(20); } });
  test('click opens and closes; the link goes to Learn', () => {
    word.click(); expect(text('.gp-term')).toContain('RSI'); word.click(); expect($('.glossary-popover')).toBeNull();
    word.click(); click('.gp-close'); word.click(); $('.gp-def').click(); expect($('.glossary-popover')).not.toBeNull(); document.body.click(); expect($('.glossary-popover')).toBeNull();
    const go = vi.spyOn(window, 'navigate').mockImplementation(() => {}); word.click(); click('.gp-learn'); expect(go).toHaveBeenCalledWith('learn'); go.mockRestore();
  });
  test('hover waits a moment; leaving, Esc, scrolling or resizing dismisses', async () => {
    vi.useFakeTimers(); const ev = (n, el = word) => el.dispatchEvent(new MouseEvent(n, { bubbles: true }));
    ev('mouseover'); ev('mouseout'); vi.advanceTimersByTime(300); expect($('.glossary-popover')).toBeNull();
    ev('mouseover'); vi.advanceTimersByTime(300); expect($('.glossary-popover')).not.toBeNull(); ev('mouseover'); ev('mouseover', document.body); ev('mouseout', document.body); vi.useRealTimers();
    key(document.body, 'Escape'); expect($('.glossary-popover')).toBeNull(); word.click(); window.dispatchEvent(new Event('scroll')); expect($('.glossary-popover')).toBeNull(); word.click(); window.dispatchEvent(new Event('resize')); expect($('.glossary-popover')).toBeNull();
  });
  test('stays on screen near the edges, ignores unknown words', () => {
    word.getBoundingClientRect = () => ({ left: 5000, right: 5050, top: 5000, bottom: 5010, width: 50, height: 10 }); word.click(); expect(parseFloat($('.glossary-popover').style.left)).toBeLessThan(window.innerWidth);
    G().close(); word.dataset.glossary = 'nope'; G().open(word); expect($('.glossary-popover')).toBeNull(); expect(G().get('nope')).toBeNull(); expect(G().tag('rsi')).toContain('data-glossary="rsi"'); expect(G().tag('nope')).toContain('>nope<');
  });
});

describe('charts', () => {
  const C = () => window.ChartingHelpers, canvas = () => document.createElement('canvas');
  test('each kind draws, replaces the previous chart, and labels without NaN', () => {
    const c = canvas(), line = C().line(c, { labels: ['a'], datasets: [{ label: 'x', data: [1.5] }] }); expect(readLabels(line)).toContain('x: $1.50');
    const bar = C().bar(c, { labels: ['a'], datasets: [{ label: 'x', data: [2] }] }); expect(line.destroyed).toBe(true); expect(readLabels(bar)).toContain('x: 2.00');
    C().doughnut(c, { labels: ['a'], data: [1], colors: ['red'] }); C().doughnut(c, { labels: ['a'], data: [1] });
    const s = C().scatter(c, { datasets: [{ label: 'p', data: [{ x: 0.2, y: 0.1, sh: 0.5 }, { x: 1, y: 1 }] }] }); expect(readLabels(s).join()).toMatch(/Return: +10\.00%/); expect(readLabels(s).join()).toContain('Sharpe');
    C().destroy(c); expect(c._chart).toBeNull(); C().destroy(null);
  });
  test('candles show open, high, low, close; hours appear on intraday charts', () => {
    const ohlc = [{ x: Date.UTC(2026, 5, 1, 15), o: 1, h: 3, l: 0.5, c: 2 }], over = [{ type: 'line', label: 'SMA', data: [{ x: 1, y: 2 }] }];
    const day = C().candlestick(canvas(), { ohlc, overlays: over }), hour = C().candlestick(canvas(), { ohlc, unit: 'hour' });
    expect(readLabels(day)).toEqual(expect.arrayContaining(['Open  $1.00', 'Close $2.00', 'SMA: $2.00'])); expect(readLabels(hour)[1]).toMatch(/:\d\d/); expect(hour.options.scales.x.time.unit).toBe('hour');
    const cb = day.options.plugins.tooltip.callbacks; expect(cb.title([])).toBe(''); expect(cb.label({ dataset: { label: 'Price' } })[0]).toContain('—'); expect(cb.label({ dataset: {} })).toContain('—');
  });
  test('tooltip number formats', () => {
    const f = (kind, v) => C().tooltip(kind).callbacks.label({ dataset: { label: 'v' }, parsed: { y: v } });
    expect(['currency', 'currency0', 'percent', 'percent1', 'number2', 'number0', 'other'].map((k) => f(k, 0.1234))).toEqual(['v: $0.12', 'v: $0', 'v: 12.34%', 'v: 12.3%', 'v: 0.12', 'v: 0', 'v: 0.1234']);
    expect(f('currency', NaN)).toBe('v: —'); expect(C().tooltip().callbacks.label({ dataset: {}, parsed: 3 })).toBe(': $3.00'); expect(charts.length).toBeGreaterThan(5); expect(C().baseScales().x).toBeTruthy();
  });
});
