import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { mountView } from '../helpers/ViewHost.jsx';
import { loadApp, $, $$, click, key, text, tick, type, until } from '../helpers/app.js';
import { market, NEWS } from '../helpers/fake-api.js';

let env;
beforeAll(async () => { env = await loadApp(); });
beforeEach(() => { market.failing = false; });

describe('Learn', () => {
  const chapters = ['Core Terms', 'Reading Charts', 'Monte Carlo & Optimizer', 'Neural Model Explained'];
  test.each(chapters)('%s renders, and every highlighted term is defined', async (name) => {
    await mountView(render, 'learn'); fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.getByRole('button', { name })).toHaveClass('active'); expect($$('.learn-section').length).toBeGreaterThan(1);
    const terms = $$('#view-root [data-glossary]').map((e) => e.dataset.glossary); expect(terms.length).toBeGreaterThan(0);
    expect(terms.filter((t) => !window.GLOSSARY.get(t))).toEqual([]); expect(text('#view-root')).not.toMatch(/undefined|NaN/);
  });
  test('a term opens its definition', async () => {
    await mountView(render, 'learn'); click('#view-root [data-glossary]'); expect($('.gp-def').textContent.length).toBeGreaterThan(20); window.GLOSSARY.close();
  });
});

describe('News', () => {
  test('loads trending stories, then one ticker', async () => {
    await mountView(render, 'news'); expect($$('.news-item')).toHaveLength(NEWS.length);
    window.api.news.mockResolvedValueOnce([{ title: 'Profits surge to a record', publisher: 'Reuters', link: 'https://a.b/1', providerPublishTime: 1.7e9, summary: 'x'.repeat(400) }, { title: 'Shares plunge, downgrade', publisher: 'CNBC', summary: '' }, { title: 'Profits surge to a record' }, { title: '' }]);
    type('#n-ticker', 'nvda'); key('#n-ticker', 'x'); key('#n-ticker', 'Enter'); await until(() => $$('.news-item').length === 2); expect(text('#n-root')).toContain('positive'); expect(text('#n-root')).toContain('negative');
    click('[data-expand]'); expect(text('[data-expand]')).toBe('Show less'); click('[data-expand]'); click('.news-item .news-title'); expect(window.api.openExternal).toHaveBeenCalledWith('https://a.b/1');
  });
  test('AI summary: loading, shown, hidden again, and errors', async () => {
    window.api.aiSummarizeArticle = vi.fn(async () => ({ ok: true, summary: 'Short\nversion', provider: 'gemini' })); await mountView(render, 'news');
    click('[data-ai="n0"]'); await until(() => $('.ai-summary-body')); expect(text('.ai-summary-body')).toContain('Short'); click('[data-ai="n0"]'); expect($('[data-ai-slot="n0"]').style.display).toBe('none'); click('[data-ai="n0"]');
    window.api.aiSummarizeArticle.mockResolvedValueOnce({ ok: false, error: 'no key' }); click('[data-ai="n1"]'); await until(() => /no key/.test(text('[data-ai-slot="n1"]')));
    window.api.aiSummarizeArticle.mockRejectedValueOnce(new Error('timeout')); click('[data-ai="n2"]'); await until(() => /timeout/.test(text('[data-ai-slot="n2"]')));
  });
  test('opened from Technicals it starts on that ticker; no news and errors are explained', async () => {
    window.NEWS_TARGET = 'TSLA'; window.api.news.mockResolvedValueOnce([]); await mountView(render, 'news'); expect($('#n-ticker').value).toBe('TSLA'); expect(text('#n-root')).toContain('No news');
    window.api.news.mockRejectedValueOnce(new Error('offline')); click('#n-load'); await until(() => /Error: offline/.test(text('#n-root'))); market.failing = true; type('#n-ticker', ''); click('#n-load'); await until(() => /No news/.test(text('#n-root')));
  });
});

describe('Reports', () => {
  const pdf = () => { const calls = [], d = new Proxy({ internal: { pageSize: { getWidth: () => 612, getHeight: () => 400 } }, lastAutoTable: { finalY: 330 }, output: () => new ArrayBuffer(300_000), splitTextToSize: (t) => [t], autoTable: (o) => calls.push(o) }, { get: (t, k) => (k in t ? t[k] : (...a) => { if (k === 'text') calls.push(a[0]); return d; }) }); return { d, calls }; };
  afterEach(() => { delete window.jspdf; delete window.XLSX; });
  test('asks for the Dashboard first, then exports PDF and Excel', async () => {
    await mountView(render, 'reports'); delete window.DASH_LATEST; click('#r-pdf'); click('#r-xlsx'); await tick(); expect(text('#toast')).toContain('Run the Dashboard first');
    const st = { cagr: 0.1, sigma: 0.2, perTicker: [{ cagr: 0.1 }] }, mc = { median: 1, p5: 1, p95: 2, probLoss: 0.1 };
    window.DASH_LATEST = { amount: 1000, horizon: 'YTD', monthly: 0, quotes: [{ symbol: 'JNJ', regularMarketPrice: 10 }], portStats: { low: st, med: st, high: st }, mcResults: { low: mc, med: mc, high: mc } };
    window.PORTFOLIO_LATEST = { rows: [{ h: { ticker: 'AAPL', shares: 1, cost: 2 }, price: 3, value: 3, pl: 1, plPct: 0.5 }, { h: { ticker: 'X', shares: 1, cost: 2 }, price: null, value: 0, pl: -2, plPct: -1 }] };
    const p = pdf(); window.jspdf = { jsPDF: function () { return p.d; } }; click('#r-pdf'); await until(() => /PDF saved/.test(text('#toast')));
    expect(p.calls).toContain('Time horizon: YTD'); expect(JSON.stringify(p.calls)).not.toMatch(/NaN|undefined/); const sent = window.api.saveFile.mock.calls.at(-1)[0]; expect(atob(sent.data)).toHaveLength(300_000);
    const sheets = []; window.XLSX = { utils: { book_new: () => ({}), aoa_to_sheet: (r) => r, book_append_sheet: (_w, s, n) => sheets.push([n, s]) }, write: () => 'eA==' }; click('#r-xlsx'); await until(() => /Excel saved/.test(text('#toast')));
    expect(sheets.map((s) => s[0])).toEqual(['Summary', 'LOW_risk', 'MED_risk', 'HIGH_risk', 'Your_Holdings']); expect(sheets[0][1]).toContainEqual(['Horizon', 'YTD']);
    const go = vi.spyOn(window, 'navigate').mockImplementation(() => {}); click('#r-dash'); expect(go).toHaveBeenCalledWith('dashboard'); go.mockRestore(); delete window.PORTFOLIO_LATEST;
  });
});
