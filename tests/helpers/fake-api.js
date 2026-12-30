/**
 * A stand-in for preload.js: an in-memory store plus a small, predictable
 * market. Everything is deterministic, so expected values can be worked out.
 */
import { vi } from 'vitest';

const DAY = 86_400_000;
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
export const dayStr = (n) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
const unix = (day) => Date.parse(day + 'T00:00:00Z') / 1000;

export const market = { spot: 200, prevClose: 198, failing: false };
export const EXPIRIES = [3, 10, 17, 31, 45, 80, 115, 170];

/** A gently wavy price path that ends at the spot price. */
export const pathPrice = (daysAgo) => market.spot + 10 * Math.sin(daysAgo / 9) - daysAgo * 0.03;

export function bars({ period1, interval = '1d' } = {}) {
  const from = new Date(period1 ?? Date.now() - 365 * DAY).getTime();
  const step = { '5m': 300_000, '15m': 900_000, '1wk': 7 * DAY, '1mo': 30 * DAY }[interval] || DAY;
  const out = [];
  for (let t = Date.now() - 3600_000; t >= from && out.length < 3000; t -= step) {
    const d = new Date(t);
    if (step >= DAY && [0, 6].includes(d.getUTCDay()) && step === DAY) continue;
    const c = pathPrice((Date.now() - t) / DAY);
    out.push({ date: d.toISOString(), open: c - 1, high: c + 2, low: c - 2, close: c, adjClose: c, volume: 1e6 });
  }
  return out.reverse();
}

export const quoteOf = (symbol, extra = {}) => ({
  symbol, shortName: `${symbol} Inc`, longName: `${symbol} Incorporated`, currency: 'USD', quoteType: 'EQUITY',
  regularMarketPrice: market.spot, regularMarketPreviousClose: market.prevClose,
  regularMarketChange: market.spot - market.prevClose,
  regularMarketChangePercent: ((market.spot - market.prevClose) / market.prevClose) * 100,
  regularMarketDayLow: 197, regularMarketDayHigh: 203, fiftyTwoWeekLow: 150, fiftyTwoWeekHigh: 240,
  regularMarketVolume: 4e7, averageDailyVolume3Month: 5e7, marketCap: 2.8e12, trailingPE: 28, forwardPE: 24,
  priceToBook: 9, trailingAnnualDividendYield: 0.006, epsTrailingTwelveMonths: 7, ...extra });

export const SUMMARY = {
  summaryProfile: { sector: 'Technology', industry: 'Consumer Electronics', website: 'https://example.com', fullTimeEmployees: 1000, city: 'Cupertino', state: 'CA', country: 'United States', longBusinessSummary: 'Makes phones and computers. '.repeat(30) },
  assetProfile: { sector: 'Technology', industry: 'Consumer Electronics', longBusinessSummary: 'Makes phones.' },
  financialData: { targetMeanPrice: 230, targetLowPrice: 180, targetHighPrice: 280, targetMedianPrice: 232, numberOfAnalystOpinions: 38, recommendationKey: 'buy', recommendationMean: 1.9, returnOnEquity: 0.4, debtToEquity: 80, profitMargins: 0.25, revenueGrowth: 0.12, earningsGrowth: 0.15, currentRatio: 1.2, freeCashflow: 9e10, grossMargins: 0.45, operatingMargins: 0.3 },
  defaultKeyStatistics: { pegRatio: 1.4, beta: 1.1, priceToBook: 9, forwardPE: 24, trailingEps: 7, enterpriseToEbitda: 20 },
  summaryDetail: { trailingPE: 28, forwardPE: 24, dividendYield: 0.006, priceToSalesTrailing12Months: 7, beta: 1.1, marketCap: 2.8e12 },
  price: { marketCap: 2.8e12, longName: 'Test Incorporated', regularMarketPrice: 200, regularMarketPreviousClose: 198, regularMarketChangePercent: 0.0101 },
};

export const NEWS = [1, 2, 3, 4].map((i) => ({
  uuid: 'n' + i, title: `Headline ${i} about earnings`, publisher: 'Newswire', link: `https://news.test/${i}`,
  providerPublishTime: Math.floor(Date.now() / 1000) - i * 3600, pubDate: new Date(Date.now() - i * 3600_000).toISOString(),
  summary: 'Two sentences of summary. Here is the second.', relatedTickers: ['AAPL'] }));

export function chain(symbol, date) {
  const E = window.OptionsEngine;
  const days = EXPIRIES.map(dayStr);
  const day = date ? days.find((d) => unix(d) === date) : days[0];
  if (!day) return null;
  const T = Math.max(0.002, E.yearsTo(day));
  const side = (type) => Array.from({ length: 41 }, (_, i) => {
    const strike = 100 + i * 5, iv = 0.3, m = E.bsPrice(type, market.spot, strike, T, iv);
    return { strike, contractSymbol: `${symbol}|${type}|${strike}|${day}`, bid: +(m * 0.98).toFixed(2), ask: +(m * 1.02 + 0.01).toFixed(2), lastPrice: +m.toFixed(2), volume: 100 + i, openInterest: 5000 - Math.abs(strike - market.spot) * 10, impliedVolatility: iv };
  });
  return { symbol, quote: quoteOf(symbol), expirationDates: days.map(unix), options: [{ expirationDate: unix(day), calls: side('call'), puts: side('put') }] };
}

/** Prices for one option contract, so IV can be rebuilt from them. */
function contractBars(id, range) {
  const [, type, strike, day] = id.split('|');
  return bars(range).slice(-120).map((b) => ({ ...b,
    close: window.OptionsEngine.bsPrice(type, b.close, +strike, window.OptionsEngine.yearsTo(day, Date.parse(b.date)), 0.35) }));
}

export function createApi(initial = {}) {
  const store = clone(initial);
  const listeners = {};
  const on = (name) => vi.fn((cb) => { (listeners[name] ||= []).push(cb); return () => {}; });
  const live = (fn) => vi.fn(async (...a) => { if (market.failing) throw new Error('offline'); return fn(...a); });

  const api = {
    storeGet: vi.fn(async (k, d) => (k in store ? clone(store[k]) : d)),
    storeSet: vi.fn(async (k, v, quiet) => { store[k] = clone(v); if (!quiet) (listeners.store || []).forEach((cb) => cb(k)); return true; }),
    storeDelete: vi.fn(async (k) => { delete store[k]; return true; }),
    onStoreChange: on('store'),
    quote: live((s) => s.map((x) => quoteOf(x))),
    quoteSummary: live(() => clone(SUMMARY)),
    historical: live((s, o) => (s.includes('|') ? contractBars(s, o) : bars(o))),
    chart: live((s, o) => ({ quotes: bars(o), meta: null })),
    options: live(chain),
    dividends: live(() => ({ dividends: [], closes: [] })),
    news: live(() => clone(NEWS)),
    search: live((q) => ({ quotes: [{ symbol: q.toUpperCase() + 'X', shortname: 'Remote match', quoteType: 'EQUITY', exchDisp: 'NYSE' }], news: clone(NEWS) })),
    saveFile: vi.fn(async (p) => ({ ok: true, path: '/tmp/' + p.defaultName })),
    openExternal: vi.fn(async () => true),
    finnhubSubscribe: vi.fn(async () => true), finnhubUnsubscribe: vi.fn(async () => true),
    finnhubStatus: vi.fn(async () => ({ hasKey: false, connected: false })),
    finnhubGetKey: vi.fn(async () => ''), finnhubSetKey: vi.fn(async () => ({ ok: true })),
    onTick: on('tick'), onFinnhubStatus: on('status'), onWindowShow: on('show'), onNewsAlertOpen: on('newsOpen'), onUpdaterEvent: on('updater'),
  };
  return { api, store, emit: (name, ...args) => (listeners[name] || []).map((cb) => cb(...args)) };
}
