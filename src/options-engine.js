/**
 * Options engine — chain access, implied volatility and payoff maths.
 * Shared by Technicals, the Options tab, the paper account and Portfolio so
 * they all agree on what a contract is worth. No DOM in this file.
 *
 * Two date conventions meet here: we store expiries at NOON UTC, Yahoo uses
 * MIDNIGHT UTC. Always match by UTC calendar day, always send Yahoo its own
 * unix timestamp, and always format with timeZone:'UTC' (otherwise North
 * American users see every expiry a day early).
 */
(function () {
  'use strict';

  const YEAR_MS = 365 * 86_400_000;
  const RISK_FREE = 0.04;

  const dayOf = (ms) => {
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
  };
  const fmtDay = (ms) => new Date(ms).toLocaleDateString(undefined,
    { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });

  // ---------- Chain ----------
  const TTL = 60_000;
  const _cache = new Map();   // 'AAPL|unix' -> { t, promise }

  /**
   * Load one expiry. `day` is 'YYYY-MM-DD' or omitted for the nearest.
   * Returns null when Yahoo has no chain or doesn't list that day.
   */
  const loadChain = (ticker, day) => _load(ticker, day).catch(() => null);   // never throws

  async function _load(ticker, day) {
    const base = await _fetch(ticker);
    if (!base?.options?.length) return null;
    const expirations = (base.expirationDates || []).map((u) => ({ unix: Number(u), day: dayOf(u * 1000) }));
    const baseDay = dayOf((base.options[0].expirationDate || 0) * 1000);
    let raw = base;
    if (day && day !== baseDay) {
      const hit = expirations.find((e) => e.day === day);
      if (!hit) return null;
      raw = await _fetch(ticker, hit.unix);
      // Yahoo answers with its default expiry when it dislikes the date.
      if (!raw?.options?.length || dayOf((raw.options[0].expirationDate || 0) * 1000) !== day) return null;
    }
    const o = raw.options[0];
    return {
      ticker, day: day || baseDay, expirations,
      spot: Number(raw.quote?.regularMarketPrice) || null,
      quote: raw.quote || null,
      calls: o.calls || [], puts: o.puts || [],
    };
  }

  function _fetch(ticker, unix) {
    const key = `${ticker}|${unix || ''}`;
    const hit = _cache.get(key);
    if (hit && Date.now() - hit.t < TTL) return hit.promise;
    const promise = Promise.resolve(window.api.options(ticker, unix)).catch(() => null);
    _cache.set(key, { t: Date.now(), promise });
    promise.then((v) => { if (!v) _cache.delete(key); });   // don't cache failures
    return promise;
  }
  const clearCache = () => _cache.clear();

  const findContract = (chain, type, strike) =>
    (type === 'put' ? chain.puts : chain.calls)
      .find((c) => Math.abs(Number(c.strike) - Number(strike)) < 0.005) || null;

  /** Mid of a two-sided quote, else last trade, else null. */
  function markOf(c) {
    if (!c) return null;
    const bid = Number(c.bid), ask = Number(c.ask);
    if (bid > 0 && ask > 0) return (bid + ask) / 2;
    const last = Number(c.lastPrice);
    return last > 0 ? last : null;
  }

  /** Live marks for option legs: { [id]: pricePerShare }. Misses are omitted. */
  async function fetchMarks(positions) {
    const marks = {};
    const jobs = new Map();
    for (const p of positions || []) {
      if (p.type !== 'call' && p.type !== 'put') continue;
      const day = dayOf(typeof p.expiry === 'number' ? p.expiry : Date.parse(p.expiry));
      if (!day) continue;
      const k = `${p.ticker}|${day}`;
      if (!jobs.has(k)) jobs.set(k, { ticker: p.ticker, day, legs: [] });
      jobs.get(k).legs.push(p);
    }
    await Promise.all([...jobs.values()].map(async ({ ticker, day, legs }) => {
      const chain = await loadChain(ticker, day);
      if (!chain) return;
      for (const p of legs) {
        const m = markOf(findContract(chain, p.type, p.strike));
        if (m != null) marks[p.id] = m;
      }
    }));
    return marks;
  }

  // ---------- Black-Scholes ----------
  function _cdf(x) {   // Abramowitz-Stegun 26.2.17, |error| < 7.5e-8
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.3989422804014327 * Math.exp(-x * x / 2);
    const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return x >= 0 ? 1 - p : p;
  }
  /**
   * European option value. Always a finite number ≥ 0: at expiry it is
   * intrinsic value, with no volatility it is the discounted certain payoff,
   * and inputs that make no sense (missing, negative strike) are worth 0.
   */
  function bsPrice(type, S, K, T, sigma, r = RISK_FREE) {
    if (![S, K, T, sigma, r].every(Number.isFinite) || K <= 0) return 0;
    const s = Math.max(0, S);
    const flat = (k) => Math.max(0, type === 'call' ? s - k : k - s);
    if (T <= 0) return flat(K);
    if (sigma <= 0 || s === 0) return flat(K * Math.exp(-r * T));
    const sq = sigma * Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + sigma * sigma / 2) * T) / sq;
    const d2 = d1 - sq;
    const disc = K * Math.exp(-r * T);
    return type === 'call' ? S * _cdf(d1) - disc * _cdf(d2) : disc * _cdf(-d2) - S * _cdf(-d1);
  }
  /**
   * How the price reacts to everything else:
   *   delta  per $1 on the stock          gamma  change in delta per $1
   *   theta  per calendar day             vega   per 1 point of volatility
   *   rho    per 1 point of interest rate
   */
  function greeks(type, S, K, T, sigma, r = RISK_FREE) {
    const zero = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
    if (![S, K, T, sigma, r].every(Number.isFinite) || S <= 0 || K <= 0) return zero;
    const call = type === 'call';
    if (T <= 0 || sigma <= 0) {      // no uncertainty left: it moves 1:1 or not at all
      const k = K * Math.exp(-r * Math.max(0, T));
      return { ...zero, delta: call ? (S > k ? 1 : 0) : (S < k ? -1 : 0) };
    }
    const sq = sigma * Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + sigma * sigma / 2) * T) / sq, d2 = d1 - sq;
    const pdf = Math.exp(-d1 * d1 / 2) / Math.sqrt(2 * Math.PI);
    const disc = K * Math.exp(-r * T);
    const sign = call ? 1 : -1;
    return {
      delta: call ? _cdf(d1) : _cdf(d1) - 1,
      gamma: pdf / (S * sq),
      theta: (-S * pdf * sigma / (2 * Math.sqrt(T)) - sign * r * disc * _cdf(sign * d2)) / 365,
      vega: S * pdf * Math.sqrt(T) / 100,
      rho: sign * T * disc * _cdf(sign * d2) / 100,
    };
  }

  /** Volatility that reproduces `price`; null when no volatility can. */
  function impliedVol(type, price, S, K, T, r = RISK_FREE) {
    if (![price, S, K, T].every((v) => Number.isFinite(v) && v > 0)) return null;
    let lo = 0.01, hi = 5;
    if (price <= bsPrice(type, S, K, T, lo, r) || price >= bsPrice(type, S, K, T, hi, r)) return null;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (bsPrice(type, S, K, T, mid, r) < price) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }
  /** Years from `now` to the 4pm close on expiry day. */
  const yearsTo = (day, now = Date.now()) => (Date.parse(day + 'T20:30:00Z') - now) / YEAR_MS;

  /**
   * IV for a chain contract as { iv, est }. Yahoo sends its own figure, but
   * with no live quotes it degrades to placeholders like 0.00001 — in that
   * case solve for it from the price and mark it as an estimate.
   */
  function contractIV(c, type, spot, day) {
    if (!c) return null;
    const y = Number(c.impliedVolatility);
    if (Number(c.bid) > 0 && Number(c.ask) > 0 && y >= 0.03 && y < 5) return { iv: y, est: false };
    const solved = impliedVol(type, markOf(c), spot, Number(c.strike), yearsTo(day));
    return solved ? { iv: solved, est: true } : null;
  }

  /** At-the-money IV: average of call and put at the strike nearest spot. */
  function atmIV(chain) {
    if (!chain?.spot) return null;
    const strikes = [...new Set([...chain.calls, ...chain.puts].map((c) => Number(c.strike)))]
      .sort((a, b) => Math.abs(a - chain.spot) - Math.abs(b - chain.spot));
    for (const K of strikes.slice(0, 4)) {
      const ivs = ['call', 'put']
        .map((t) => contractIV(findContract(chain, t, K), t, chain.spot, chain.day)?.iv)
        .filter(Number.isFinite);
      if (ivs.length) return { iv: ivs.reduce((a, b) => a + b, 0) / ivs.length, strike: K };
    }
    return null;
  }

  /** Chain whose expiry is nearest 30 days out — the usual IV yardstick. */
  async function loadThirtyDayChain(ticker) {
    const base = await loadChain(ticker);
    if (!base) return null;
    const target = Date.now() + 30 * 86_400_000;
    const pick = base.expirations
      .filter((e) => e.unix * 1000 > Date.now() + 7 * 86_400_000)
      .sort((a, b) => Math.abs(a.unix * 1000 - target) - Math.abs(b.unix * 1000 - target))[0];
    return pick ? loadChain(ticker, pick.day) : base;
  }

  // ---------- IV history ----------
  const _ivKey = (t) => 'ivHistory:' + String(t).toUpperCase().replace(/\./g, '_');

  /** Save today's 30-day ATM IV (one point per ticker per day). */
  async function recordIV(ticker, iv) {
    if (!(iv > 0)) return;
    const today = dayOf(Date.now());
    const list = (await window.api.storeGet(_ivKey(ticker), [])) || [];
    const next = (Array.isArray(list) ? list : []).filter((p) => p.d !== today);
    next.push({ d: today, iv: Math.round(iv * 1e4) / 1e4 });
    await window.api.storeSet(_ivKey(ticker), next.slice(-800));
  }
  async function savedIV(ticker) {
    const v = await window.api.storeGet(_ivKey(ticker), []);
    return Array.isArray(v) ? v : [];
  }

  /**
   * Rebuild past IV from a contract's own daily closes and the stock's closes
   * on the same days: [{ d, iv }]. Needs Yahoo to have history for that
   * contract, so it can legitimately come back empty.
   */
  function ivFromHistory(optRows, stockRows, type, strike, expiryDay) {
    const S = new Map((stockRows || []).map((r) => [dayOf(new Date(r.date).getTime()), Number(r.close)]));
    const out = [];
    for (const r of optRows || []) {
      const d = dayOf(new Date(r.date).getTime());
      const T = yearsTo(expiryDay, Date.parse(d + 'T20:30:00Z'));
      if (!(T > 3 / 365)) continue;            // final days are mostly noise
      const iv = impliedVol(type, Number(r.close), S.get(d), strike, T);
      if (iv && iv < 4) out.push({ d, iv });
    }
    return out;
  }

  /** Rolling realized volatility from daily closes: [{ d, hv }]. */
  function realizedVol(rows, window_ = 30) {
    const pts = (rows || [])
      .map((r) => ({ d: dayOf(new Date(r.date).getTime()), c: Number(r.adjClose ?? r.close) }))
      .filter((p) => p.c > 0);
    const rets = pts.slice(1).map((p, i) => Math.log(p.c / pts[i].c));
    const out = [];
    for (let i = window_ - 1; i < rets.length; i++) {
      const w = rets.slice(i - window_ + 1, i + 1);
      const m = w.reduce((a, b) => a + b, 0) / w.length;
      const v = w.reduce((a, b) => a + (b - m) ** 2, 0) / (w.length - 1);
      out.push({ d: pts[i + 1].d, hv: Math.sqrt(v * 252) });
    }
    return out;
  }

  // ---------- Payoff at expiry ----------
  function payoffAt(legs, S) {
    return (legs || []).reduce((sum, l) => {
      const sign = l.side === 'short' ? -1 : 1;
      if (l.kind === 'stock' || l.type === 'stock') {
        return sum + sign * (S - Number(l.costBasis || 0)) * Number(l.shares || 0);
      }
      const K = Number(l.strike) || 0;
      const intr = l.type === 'call' ? Math.max(0, S - K) : Math.max(0, K - S);
      return sum + sign * (intr - Number(l.premium || 0)) * Number(l.contracts || 0) * 100;
    }, 0);
  }

  const _isStock = (l) => l.kind === 'stock' || l.type === 'stock';
  const _size = (l) => (l.side === 'short' ? -1 : 1) * (_isStock(l) ? Number(l.shares) || 0 : (Number(l.contracts) || 0) * 100);

  /**
   * Profit or loss if the stock is at S on a given date (ms). Each leg needs
   * `day` (its expiry) and `iv`; legs past their expiry count at intrinsic.
   */
  function valueOn(legs, S, when) {
    return (legs || []).reduce((sum, l) => sum + _size(l) * (_isStock(l)
      ? S - (Number(l.costBasis) || 0)
      : bsPrice(l.type, S, Number(l.strike), Math.max(0, yearsTo(l.day, when)), Number(l.iv) || 0) - (Number(l.premium) || 0)), 0);
  }

  /** Greeks for the whole position, in dollars. Shares add delta only. */
  function netGreeks(legs, S, when = Date.now()) {
    const out = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
    for (const l of legs || []) {
      const g = _isStock(l) ? { ...out, delta: 1, gamma: 0, theta: 0, vega: 0, rho: 0 }
        : greeks(l.type, S, Number(l.strike), Math.max(0, yearsTo(l.day, when)), Number(l.iv) || 0);
      for (const k of Object.keys(out)) out[k] += _size(l) * g[k];
    }
    return out;
  }

  /** Where a sampled curve crosses zero. */
  function crossings(xs, ys) {
    const out = [];
    for (let i = 1; i < ys.length; i++) {
      if (ys[i - 1] === 0 || ys[i - 1] * ys[i] >= 0) continue;
      out.push(xs[i - 1] + (ys[i - 1] / (ys[i - 1] - ys[i])) * (xs[i] - xs[i - 1]));
    }
    return out;
  }

  /**
   * Exact max profit, max loss and break-evens. The payoff is a straight line
   * between strikes, so its extremes sit at 0 or a strike; beyond the highest
   * strike only the slope matters, and a non-zero slope means unlimited.
   */
  function analyze(legs) {
    const ks = [...new Set((legs || []).filter((l) => l.kind !== 'stock' && l.type !== 'stock').map((l) => Number(l.strike)))]
      .filter((k) => k > 0).sort((a, b) => a - b);
    const top = ks.length ? ks[ks.length - 1] : Math.max(1, ...(legs || []).map((l) => Number(l.costBasis) || 0));
    const slope = payoffAt(legs, top + 1) - payoffAt(legs, top);
    const nodes = [0, ...ks.length ? ks : [top]];
    const ys = nodes.map((x) => payoffAt(legs, x));
    const EPS = 1e-6;
    const breakevens = [];
    for (let i = 1; i < nodes.length; i++) {
      const [a, b] = [ys[i - 1], ys[i]];
      if ((a < -EPS && b > EPS) || (a > EPS && b < -EPS)) {
        breakevens.push(nodes[i - 1] + (a / (a - b)) * (nodes[i] - nodes[i - 1]));
      } else if (Math.abs(b) <= EPS && Math.abs(a) > EPS) breakevens.push(nodes[i]);
    }
    const yTop = ys[ys.length - 1];
    if (Math.abs(slope) > EPS && yTop * slope < -EPS) breakevens.push(top - yTop / slope);
    return {
      maxProfit: slope > EPS ? Infinity : Math.max(...ys),
      maxLoss:   slope < -EPS ? -Infinity : Math.min(...ys),
      breakevens,
    };
  }

  window.OptionsEngine = {
    dayOf, fmtDay, loadChain, loadThirtyDayChain, clearCache, findContract, markOf, fetchMarks,
    bsPrice, greeks, impliedVol, contractIV, atmIV, yearsTo,
    recordIV, savedIV, ivFromHistory, realizedVol,
    payoffAt, valueOn, netGreeks, crossings, analyze,
  };
})();
