/**
 * Recommendations view — multi-factor scoring engine with evidence trail,
 * separate tabs for Large/Mid-Cap vs Small-Cap, and recent news per stock.
 *
 * For every ticker in the active universe we fetch:
 *   - Quote (price, 52-wk range, day change, market cap)
 *   - QuoteSummary (P/E, forward P/E, PEG, P/B, ROE, margins, D/E,
 *     revenue growth, earnings growth, dividend yield)
 *   - 1y daily history (CAGR, volatility, Sharpe, SMA50/200, RSI, MACD)
 *   - Latest news headlines (from Yahoo, up to 5 per ticker)
 *
 * Five factor scores (0–100) map to a composite: Strong Buy / Buy / Hold / Avoid.
 * Every factor shows the raw inputs that produced the score, and each row has a
 * written rationale plus the latest news — the recommendation is backed by
 * visible proof, not a black box.
 *
 * Educational only; not financial advice.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  /* ---------------- scoring helpers ---------------- */

  function lerp(x, a, b, lo, hi) {
    if (x == null || !isFinite(x)) return null;
    if (a === b) return (lo + hi) / 2;
    const t = (x - a) / (b - a);
    const clamped = Math.max(0, Math.min(1, t));
    return lo + clamped * (hi - lo);
  }

  function avgNonNull(xs) {
    const v = xs.filter(x => x != null && isFinite(x));
    if (!v.length) return null;
    return v.reduce((a, b) => a + b, 0) / v.length;
  }

  function num(x) {
    if (x == null) return null;
    if (typeof x === 'number') return isFinite(x) ? x : null;
    if (typeof x === 'object' && 'raw' in x) {
      const r = x.raw;
      return (typeof r === 'number' && isFinite(r)) ? r : null;
    }
    return null;
  }

  /* ---------------- factor scoring ---------------- */

  function scoreValuation(m) {
    const pe  = num(m.trailingPE);
    const fpe = num(m.forwardPE);
    const peg = num(m.pegRatio);
    const pb  = num(m.priceToBook);

    const sPe  = lerp(pe,  10, 40, 100, 25);
    const sFpe = lerp(fpe, 10, 35, 100, 30);
    const sPeg = lerp(peg, 0.8, 3.5, 100, 20);
    const sPb  = lerp(pb,  1.5, 10, 100, 30);

    const subs = [sPe, sFpe, sPeg, sPb];
    const score = avgNonNull(subs);
    return {
      score: score == null ? 50 : Math.round(score),
      inputs: { pe, forwardPE: fpe, peg, pb },
      subs: { pe: sPe, forwardPE: sFpe, peg: sPeg, pb: sPb },
      dataOk: subs.some(v => v != null),
    };
  }

  function scoreQuality(m) {
    const roe = num(m.returnOnEquity);
    const gm  = num(m.grossMargins);
    const om  = num(m.operatingMargins);
    const pm  = num(m.profitMargins);
    const de  = num(m.debtToEquity);

    const deNorm = de != null ? (de > 5 ? de / 100 : de) : null;

    const sRoe = lerp(roe, 0.05, 0.30, 30,  100);
    const sGm  = lerp(gm,  0.15, 0.60, 30,  100);
    const sOm  = lerp(om,  0.05, 0.30, 30,  100);
    const sPm  = lerp(pm,  0.03, 0.25, 30,  100);
    const sDe  = lerp(deNorm, 0.25, 2.5, 100, 25);

    const subs = [sRoe, sGm, sOm, sPm, sDe];
    const score = avgNonNull(subs);
    return {
      score: score == null ? 50 : Math.round(score),
      inputs: { roe, grossMargin: gm, operatingMargin: om, profitMargin: pm, debtToEquity: deNorm },
      subs:   { roe: sRoe, grossMargin: sGm, operatingMargin: sOm, profitMargin: sPm, debtToEquity: sDe },
      dataOk: subs.some(v => v != null),
    };
  }

  function scoreGrowth(m) {
    const rev = num(m.revenueGrowth);
    const eps = num(m.earningsGrowth);
    const epsQ = num(m.earningsQuarterlyGrowth);

    const sRev  = lerp(rev,  0, 0.25, 25, 100);
    const sEps  = lerp(eps,  0, 0.25, 25, 100);
    const sEpsQ = lerp(epsQ, 0, 0.40, 25, 100);

    const subs = [sRev, sEps, sEpsQ];
    const score = avgNonNull(subs);
    return {
      score: score == null ? 50 : Math.round(score),
      inputs: { revenueGrowth: rev, earningsGrowth: eps, earningsQuarterlyGrowth: epsQ },
      subs:   { revenueGrowth: sRev, earningsGrowth: sEps, earningsQuarterlyGrowth: sEpsQ },
      dataOk: subs.some(v => v != null),
    };
  }

  function scoreMomentum(tech, tf = TIMEFRAMES['1y']) {
    const { lastPrice, sma50, sma200, rsi, oneYearReturn, macdHist } = tech;

    const aboveSma50  = (lastPrice != null && sma50  != null) ? (lastPrice > sma50  ? 1 : 0) : null;
    const aboveSma200 = (lastPrice != null && sma200 != null) ? (lastPrice > sma200 ? 1 : 0) : null;

    // For short timeframes (1w/1m) sma200 may be null — fall back to short-MA only.
    const sTrend = (aboveSma50 != null && aboveSma200 != null)
      ? (aboveSma50 * 50 + aboveSma200 * 50)
      : (aboveSma50 != null ? aboveSma50 * 100 : null);

    const sYr = oneYearReturn == null ? null
      : lerp(oneYearReturn, tf.returnLow, tf.returnHigh, 20, 100);

    let sRsi = null;
    if (rsi != null) {
      if (rsi >= 50 && rsi <= 70) sRsi = 90;
      else if (rsi > 70 && rsi <= 80) sRsi = 60;
      else if (rsi > 80) sRsi = 30;
      else if (rsi >= 40 && rsi < 50) sRsi = 55;
      else if (rsi >= 30 && rsi < 40) sRsi = 40;
      else sRsi = 25;
    }

    const sMacd = macdHist == null ? null : (macdHist > 0 ? 80 : 40);

    const subs = [sTrend, sYr, sRsi, sMacd];
    const score = avgNonNull(subs);
    return {
      score: score == null ? 50 : Math.round(score),
      inputs: { lastPrice, sma50, sma200, rsi, oneYearReturn, macdHist, aboveSma50, aboveSma200 },
      subs:   { trend: sTrend, oneYearReturn: sYr, rsi: sRsi, macd: sMacd },
      dataOk: subs.some(v => v != null),
    };
  }

  function scoreRisk(tech, tf = TIMEFRAMES['1y']) {
    const { cagr, sigma, sharpe, drawdown } = tech;

    const sSharpe = lerp(sharpe, -0.5, 2.0, 10, 100);
    const sVol    = lerp(sigma,   tf.volLow, tf.volHigh, 100, 25);
    const sDd     = drawdown == null ? null
                    : lerp(drawdown, tf.ddLow, tf.ddHigh, 20, 100);

    const subs = [sSharpe, sVol, sDd];
    const score = avgNonNull(subs);
    return {
      score: score == null ? 50 : Math.round(score),
      inputs: { cagr, sigma, sharpe, drawdown },
      subs:   { sharpe: sSharpe, volatility: sVol, drawdown: sDd },
      dataOk: subs.some(v => v != null),
    };
  }

  /* ---------------- timeframe config ----------------
   *
   * Each entry tunes the entire scan to a specific lookback window:
   *   - yearsBack   : how much daily history to fetch from Yahoo
   *   - minBars     : minimum bars required for technicals (else returns null)
   *   - smaShort/Long: which moving-average windows to compute (was 50/200)
   *   - perfLabel   : column header + rationale wording
   *   - returnLow/High: lerp band for the period-return momentum sub-score
   *   - ddLow/High  : lerp band for max-drawdown risk sub-score
   *   - volLow/High : lerp band for annualized-vol risk sub-score
   *
   * Fundamental factors (Valuation, Quality, Growth) do NOT change with
   * timeframe — they reflect the company, not the lookback window. Only
   * Momentum and Risk-adjusted scoring scale.
   * ---------------------------------------------------- */
  const TIMEFRAMES = {
    '1w': { key: '1w', label: '1 Week',   yearsBack: 14 / 365,  minBars: 4,
            smaShort: 3,  smaLong: null,  perfLabel: '1W',
            returnLow: -0.05, returnHigh: 0.05,
            ddLow: -0.10, ddHigh: -0.02, volLow: 0.30, volHigh: 1.20 },
    '1m': { key: '1m', label: '1 Month',  yearsBack: 35 / 365,  minBars: 12,
            smaShort: 5,  smaLong: 20,    perfLabel: '1M',
            returnLow: -0.10, returnHigh: 0.10,
            ddLow: -0.15, ddHigh: -0.03, volLow: 0.20, volHigh: 0.80 },
    '1y': { key: '1y', label: '1 Year',   yearsBack: 1,         minBars: 30,
            smaShort: 50, smaLong: 200,   perfLabel: '1Y',
            returnLow: -0.15, returnHigh: 0.30,
            ddLow: -0.50, ddHigh: -0.10, volLow: 0.15, volHigh: 0.60 },
    '5y': { key: '5y', label: '5 Years',  yearsBack: 5,         minBars: 100,
            smaShort: 50, smaLong: 200,   perfLabel: '5Y',
            returnLow: -0.30, returnHigh: 1.50,
            ddLow: -0.70, ddHigh: -0.15, volLow: 0.15, volHigh: 0.60 },
  };

  const WEIGHTS = {
    valuation: 0.22,
    quality:   0.22,
    growth:    0.20,
    momentum:  0.20,
    risk:      0.16,
  };

  function compositeScore(fs) {
    const active = Object.entries(WEIGHTS).filter(([k]) => fs[k].dataOk);
    const totalW = active.reduce((a, [, w]) => a + w, 0) || 1;
    let sum = 0;
    for (const [k, w] of active) sum += fs[k].score * (w / totalW);
    return Math.round(sum);
  }

  function label(score) {
    if (score >= 80) return { text: 'Strong Buy', cls: 'green',  rank: 1 };
    if (score >= 65) return { text: 'Buy',        cls: 'green',  rank: 2 };
    if (score >= 50) return { text: 'Hold',       cls: 'amber',  rank: 3 };
    return               { text: 'Avoid',      cls: 'red',    rank: 4 };
  }

  /* ---------------- technical computation from history ---------------- */

  function computeTech(rows, tf = TIMEFRAMES['1y']) {
    const closes = rows.map(r => r.close).filter(v => v != null && isFinite(v));
    if (closes.length < tf.minBars) return null;

    const lastPrice = closes[closes.length - 1];
    const firstPrice = closes[0];
    // Field name `oneYearReturn` is preserved for compatibility — semantically
    // it is now the period return for whatever timeframe the user picked.
    const oneYearReturn = firstPrice > 0 ? (lastPrice / firstPrice - 1) : null;

    // SMAs: use timeframe-tuned windows. For 1w there is no long MA — sma200
    // will be null and scoreMomentum's trend sub-score gracefully degrades.
    const smaShortArr = Analytics.sma(closes, tf.smaShort);
    const smaLongArr  = tf.smaLong != null ? Analytics.sma(closes, tf.smaLong) : null;
    const sma50  = smaShortArr.length ? smaShortArr[smaShortArr.length - 1] : null;
    const sma200 = (smaLongArr && smaLongArr.length) ? smaLongArr[smaLongArr.length - 1] : null;

    // RSI(14) and MACD(12,26,9) need enough bars to be meaningful — if not,
    // their last value will be NaN/undefined and the sub-score is dropped.
    const rsiArr  = closes.length >= 15 ? Analytics.rsi(closes, 14) : [];
    const macdObj = closes.length >= 35 ? Analytics.macd(closes, 12, 26, 9) : { hist: [] };
    const rsiLast = rsiArr.length ? rsiArr[rsiArr.length - 1] : null;
    const rsi = (typeof rsiLast === 'number' && isFinite(rsiLast)) ? rsiLast : null;
    const macdLast = macdObj.hist.length ? macdObj.hist[macdObj.hist.length - 1] : null;
    const macdHist = (typeof macdLast === 'number' && isFinite(macdLast)) ? macdLast : null;

    const logR = Analytics.logReturns(closes);
    const { mu, sigma, cagr } = Analytics.annualize(logR);
    const rf = 0.04;
    const sharpe = sigma > 0 ? (mu - rf) / sigma : null;

    let peak = closes[0];
    let maxDD = 0;
    for (const c of closes) {
      if (c > peak) peak = c;
      const dd = (c - peak) / peak;
      if (dd < maxDD) maxDD = dd;
    }

    return {
      lastPrice, oneYearReturn,
      sma50, sma200, rsi, macdHist,
      cagr, sigma, sharpe, drawdown: maxDD,
    };
  }

  /* ---------------- rationale writer ---------------- */

  function writeRationale(row, tf = TIMEFRAMES['1y']) {
    const { valuation, quality, growth, tech } = row;
    const strengths = [];
    const risks = [];
    const periodWord = tf.label.toLowerCase(); // "1 week", "1 month", "1 year", "5 years"

    const pe = valuation.inputs.pe;
    if (pe != null) {
      if (pe < 20) strengths.push(`P/E of ${pe.toFixed(1)} — reasonable valuation.`);
      else if (pe > 35) risks.push(`P/E of ${pe.toFixed(1)} — trading at a premium.`);
    }
    const peg = valuation.inputs.peg;
    if (peg != null) {
      if (peg < 1.2) strengths.push(`PEG of ${peg.toFixed(2)} — growth justifies the price.`);
      else if (peg > 2.5) risks.push(`PEG of ${peg.toFixed(2)} — growth may not justify valuation.`);
    }

    const roe = quality.inputs.roe;
    if (roe != null) {
      if (roe > 0.20) strengths.push(`ROE of ${(roe*100).toFixed(0)}% — strong capital efficiency.`);
      else if (roe < 0.05) risks.push(`ROE of ${(roe*100).toFixed(0)}% — weak return on equity.`);
    }
    const de = quality.inputs.debtToEquity;
    if (de != null) {
      if (de < 0.5) strengths.push(`Debt/Equity of ${de.toFixed(2)} — conservatively financed.`);
      else if (de > 2) risks.push(`Debt/Equity of ${de.toFixed(2)} — elevated leverage.`);
    }
    const pm = quality.inputs.profitMargin;
    if (pm != null && pm > 0.20) strengths.push(`Profit margin of ${(pm*100).toFixed(0)}%.`);
    else if (pm != null && pm < 0.03) risks.push(`Profit margin only ${(pm*100).toFixed(1)}%.`);

    const rev = growth.inputs.revenueGrowth;
    if (rev != null) {
      if (rev > 0.15) strengths.push(`Revenue growth ${(rev*100).toFixed(0)}% YoY.`);
      else if (rev < 0) risks.push(`Revenue declining ${(rev*100).toFixed(1)}% YoY.`);
    }
    const eps = growth.inputs.earningsGrowth;
    if (eps != null) {
      if (eps > 0.15) strengths.push(`Earnings growth ${(eps*100).toFixed(0)}% YoY.`);
      else if (eps < 0) risks.push(`Earnings declining ${(eps*100).toFixed(1)}% YoY.`);
    }

    if (tech) {
      // Period-return thresholds scale with timeframe so a 5% gain over a week
      // doesn't read the same as a 5% gain over five years.
      const upHigh   = tf.returnHigh * 0.7;
      const downLow  = tf.returnLow  * 0.7;
      const ddRiskTh = tf.ddLow      * 0.65;
      if (tech.oneYearReturn != null) {
        if (tech.oneYearReturn > upHigh) strengths.push(`Up ${(tech.oneYearReturn*100).toFixed(0)}% over the past ${periodWord}.`);
        else if (tech.oneYearReturn < downLow) risks.push(`Down ${(Math.abs(tech.oneYearReturn)*100).toFixed(0)}% over the past ${periodWord}.`);
      }
      const shortLbl = tf.smaShort + 'd';
      const longLbl  = tf.smaLong != null ? tf.smaLong + 'd' : null;
      if (tech.sma50 != null && tech.sma200 != null && tech.lastPrice != null) {
        if (tech.lastPrice > tech.sma50 && tech.sma50 > tech.sma200) strengths.push(`Trading above both ${shortLbl} and ${longLbl} moving averages — uptrend confirmed.`);
        else if (tech.lastPrice < tech.sma200) risks.push(`Below ${longLbl} moving average — downtrend.`);
      } else if (tech.sma50 != null && tech.lastPrice != null) {
        if (tech.lastPrice > tech.sma50) strengths.push(`Trading above ${shortLbl} moving average.`);
        else risks.push(`Below ${shortLbl} moving average.`);
      }
      if (tech.rsi != null) {
        if (tech.rsi >= 50 && tech.rsi <= 70) strengths.push(`RSI ${tech.rsi.toFixed(0)} — healthy momentum, not overbought.`);
        else if (tech.rsi > 80) risks.push(`RSI ${tech.rsi.toFixed(0)} — overbought, near-term pullback risk.`);
        else if (tech.rsi < 30) risks.push(`RSI ${tech.rsi.toFixed(0)} — oversold.`);
      }
      if (tech.sharpe != null) {
        if (tech.sharpe > 1.0) strengths.push(`Sharpe ratio ${tech.sharpe.toFixed(2)} — strong risk-adjusted returns.`);
        else if (tech.sharpe < 0) risks.push(`Sharpe ratio ${tech.sharpe.toFixed(2)} — negative risk-adjusted returns.`);
      }
      if (tech.drawdown != null && tech.drawdown < ddRiskTh) {
        risks.push(`Max drawdown of ${(Math.abs(tech.drawdown)*100).toFixed(0)}% in the past ${periodWord}.`);
      }
    }

    return { strengths, risks };
  }

  /* ---------------- pretty formatters ---------------- */

  const pctSigned = (x) => x == null ? '—' : (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + '%';

  // Compact relative time, e.g. "2h ago", "3d ago"
  function timeAgo(unixSec) {
    if (!unixSec) return '';
    const diff = Date.now() / 1000 - unixSec;
    if (diff < 0 || !isFinite(diff)) return '';
    if (diff < 60) return 'just now';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    if (diff < 604800) return Math.floor(diff / 86400) + 'd ago';
    return Math.floor(diff / 604800) + 'w ago';
  }

  function escapeHtml(s) {
    return (s || '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  /* ---------------- news fetch + render ---------------- */

  // Normalize Yahoo news items — handles both the legacy flat shape and the
  // newer `content`-wrapped shape.
  function normalizeNews(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((n) => {
        const c = n?.content || n;
        const title = c.title || n.title;
        const link  = c.clickThroughUrl?.url || c.canonicalUrl?.url || n.link;
        const publisher = (c.provider?.displayName) || n.publisher || '';
        // Yahoo returns either a unix second timestamp (providerPublishTime)
        // or an ISO pubDate on the new shape.
        let ts = n.providerPublishTime;
        if (!ts && c.pubDate) ts = Math.floor(new Date(c.pubDate).getTime() / 1000);
        return title && link ? { title, link, publisher, ts } : null;
      })
      .filter(Boolean)
      .slice(0, 5);
  }

  async function fetchNews(symbol) {
    try {
      const raw = await window.api.news(symbol);
      return normalizeNews(raw);
    } catch {
      return [];
    }
  }

  function newsItemsHtml(items, limit) {
    if (!items || !items.length) {
      return `<div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);opacity:.7">No recent headlines.</div>`;
    }
    return items.slice(0, limit).map(n => `
      <a href="#" class="news-link" data-newsurl="${escapeHtml(n.link)}"
         style="display:block;padding:4px 0;border-bottom:1px solid var(--border-soft);text-decoration:none;color:var(--text)">
        <div style="font-size:var(--fs-1);line-height:var(--lh-1);font-weight:600">${escapeHtml(n.title)}</div>
        <div style="font-size:var(--fs-1);line-height:var(--lh-1);color:var(--muted);margin-top:4px">
          ${escapeHtml(n.publisher)}${n.ts ? ' · ' + timeAgo(n.ts) : ''}
        </div>
      </a>
    `).join('');
  }

  /* ---------------- one-ticker evaluation ----------------
   *
   * Note: news is NOT fetched during the scoring pass anymore — with up to
   * 250 stocks per universe, the extra HTTP per-symbol would noticeably slow
   * the scan and risk Yahoo rate-limits. Instead, news is prefetched only
   * for the top picks shown as cards, and lazy-loaded for the full ranking
   * table when a user expands a row.
   * ----------------------------------------------------- */

  async function evaluate(item, tf = TIMEFRAMES['1y']) {
    const sym = item.s;
    const period1 = new Date(Date.now() - tf.yearsBack * 365 * 24 * 3600 * 1000);
    const period2 = new Date();

    const [quoteList, qs, rows] = await Promise.all([
      window.api.quote([sym]).catch(() => []),
      window.api.quoteSummary(sym, ['price', 'summaryDetail', 'defaultKeyStatistics', 'financialData']).catch(() => null),
      window.api.historical(sym, { period1, period2, interval: '1d' }).catch(() => []),
    ]);

    const quote = Array.isArray(quoteList) ? quoteList[0] : quoteList;
    if (!quote && (!rows || rows.length < tf.minBars)) return null;

    const merged = {
      ...(qs?.summaryDetail || {}),
      ...(qs?.defaultKeyStatistics || {}),
      ...(qs?.financialData || {}),
      ...(qs?.price || {}),
    };

    const tech = Array.isArray(rows) && rows.length >= tf.minBars ? computeTech(rows, tf) : null;

    const valuation = scoreValuation(merged);
    const quality   = scoreQuality(merged);
    const growth    = scoreGrowth(merged);
    const momentum  = scoreMomentum(tech || {}, tf);
    const risk      = scoreRisk(tech || {}, tf);

    const composite = compositeScore({ valuation, quality, growth, momentum, risk });
    const rec = label(composite);
    const { strengths, risks } = writeRationale({ valuation, quality, growth, momentum, risk, tech }, tf);

    // Extract Wall Street analyst price targets + recommendation tier from
    // the financialData module. Fields come back as { raw, fmt, longFmt }
    // when formatted=true is set on the quoteSummary call — we just need raw.
    const fin = qs?.financialData || {};
    const rawV = (v) => (v == null ? null : (typeof v === 'object' ? v.raw : v));
    const target = {
      low:   rawV(fin.targetLowPrice),
      mean:  rawV(fin.targetMeanPrice),
      high:  rawV(fin.targetHighPrice),
      count: rawV(fin.numberOfAnalystOpinions),
      recKey: fin.recommendationKey || null,
      recMean: rawV(fin.recommendationMean),
    };

    return {
      symbol: sym,
      name: item.n,
      sector: item.sector,
      quote,
      tech,
      tfKey: tf.key,
      tfLabel: tf.label,
      tfPerfLabel: tf.perfLabel,
      smaShortWindow: tf.smaShort,
      smaLongWindow: tf.smaLong,
      valuation, quality, growth, momentum, risk,
      score: composite,
      rec,
      strengths, risks,
      target,
      news: null, // filled in lazily — see prefetchTopPicksNews + ensureNewsLoaded
      dataQuality: {
        quote: !!quote,
        fundamentals: !!(qs?.summaryDetail || qs?.financialData),
        history: !!tech,
        news: false,
      },
    };
  }

  // Prefetch headlines for the top N picks — runs after scoring completes
  // so the cards fill in quickly without delaying the table.
  async function prefetchTopPicksNews(rows, topN = 6) {
    const top = rows.filter(r => r.rec.rank <= 2).slice(0, topN);
    await Promise.all(top.map(async (r) => {
      if (r.news) return;
      r.news = await fetchNews(r.symbol);
      r.dataQuality.news = !!(r.news && r.news.length);
    }));
  }

  // Lazy-fetch news on detail expand. Caches result on the row so a second
  // open is instant. Re-renders the detail container in place.
  async function ensureNewsLoaded(row, container) {
    const slot = container.querySelector('.r-news-slot');
    if (!slot) return;
    // Top picks have theirs fetched ahead of time, after this row was drawn
    if (row.news) { slot.innerHTML = newsItemsHtml(row.news, 5); return; }
    slot.innerHTML = `<div class="loading"><span class="spinner"></span> Loading headlines…</div>`;
    row.news = await fetchNews(row.symbol);
    row.dataQuality.news = !!(row.news && row.news.length);
    // Re-resolve slot in case the detail row was collapsed/re-rendered mid-fetch
    if (!document.body.contains(slot)) return;
    slot.innerHTML = newsItemsHtml(row.news, 5);
  }

  /* ---------------- tab state (dynamic universes from Yahoo screener) ----------------
   *
   * Each tab's universe is fetched live from Yahoo's screener endpoint with a
   * market-cap range filter, so the engine sees the entire US equity market —
   * not a hardcoded list. Results are cached per tab + size key, so flipping
   * tabs or switching size shows previous scans instantly.
   * ----------------------------------------------------------------------------------- */

  const TABS = {
    large: {
      label: 'Large &amp; Mid-Cap',
      blurb: 'Established US companies with market cap above $2B — pulled live from Yahoo and filtered by market cap.',
      // marketCap >= $2B. No upper bound (mega-caps included).
      screener: { minCap: 2_000_000_000, maxCap: null, sortField: 'intradaymarketcap', sortType: 'desc' },
      fallback: () => window.UNIVERSE || [],
      cache: new Map(), // key: cacheKey(size, timeframe) -> rows[]
      universeCache: new Map(), // key: size -> universe[] (timeframe-independent)
      running: false,
    },
    small: {
      label: 'Small-Cap',
      blurb: 'US small-caps with market cap between $300M and $2B — pulled live from Yahoo and filtered by market cap.',
      screener: { minCap: 300_000_000, maxCap: 2_000_000_000, sortField: 'intradaymarketcap', sortType: 'desc' },
      fallback: () => window.UNIVERSE_SMALLCAP || [],
      cache: new Map(),
      universeCache: new Map(),
      running: false,
    },
  };

  let activeTab = 'large';
  let universeSize = 200; // user-controlled via dropdown
  let timeframe = '1y';   // user-controlled via dropdown — '1w' | '1m' | '1y' | '5y'

  // Cache key combining size and timeframe so flipping either re-uses prior
  // scoring results without re-fetching.
  const cacheKey = (size, tf) => size + '|' + tf;

  /* ---------------- neural-network predictions (offline-trained) ----------------
   *
   * The Electron app does not run PyTorch. The user trains the model in the
   * `ml/` Python project (see ml/README.md) on their local 4070, which writes
   * predictions/<YYYY-MM-DD>.json + predictions/latest.json. When the user
   * toggles "Neural mode" we read latest.json via the IPC bridge, build a
   * symbol → prediction map, and overlay the neural class label + confidence
   * onto each row alongside the rules-based score.
   *
   * Important: predictions augment the rules engine, they don't replace it.
   * The user always sees both, and we surface model-vs-rules disagreement so
   * they can investigate the trade.
   */
  let neuralMode = false;          // toggled by the "Neural" button
  let neuralStatus = null;         // last result of api.mlStatus()
  let neuralIndex = null;          // { symbol -> {class, class_label, probs, expected_return, confidence} }
  let neuralPayload = null;        // raw payload (for as_of, horizon, checkpoint)

  const NN_PILL_BY_CLASS = ['green', 'green', 'amber', 'red'];
  const NN_LABEL_SHORT   = ['Strong Buy', 'Buy', 'Hold', 'Avoid'];

  function applyNeuralToRows(rows) {
    if (!neuralIndex) return;
    for (const r of rows) {
      r.neural = neuralIndex[r.symbol] || null;
    }
  }

  async function ensureNeuralLoaded() {
    if (neuralIndex) return true;
    try {
      const payload = await window.api.mlPredictions();
      if (!payload || !payload.predictions) {
        neuralIndex = null;
        return false;
      }
      neuralPayload = payload;
      neuralIndex = payload.predictions;
      return true;
    } catch (e) {
      console.warn('[reco] neural predictions load failed:', e?.message);
      return false;
    }
  }

  function neuralPillHtml(neural) {
    if (!neural) return '';
    const cls = NN_PILL_BY_CLASS[neural.class] || 'amber';
    const lbl = NN_LABEL_SHORT[neural.class] || neural.class_label || '?';
    const conf = (neural.confidence * 100).toFixed(0);
    const horizon = neuralPayload?.horizon || 'forward';
    return `<span class="pill ${cls}" title="Neural network — confidence ${conf}%, expected ${horizon} excess return ${(neural.expected_return * 100).toFixed(1)}%" style="margin-left:8px;font-size:var(--fs-1);line-height:var(--lh-1);font-weight:700;letter-spacing:.3px">NN&nbsp;${lbl}</span>`;
  }

  function neuralEvidenceHtml(r) {
    if (!neuralMode || !r.neural) return '';
    const n = r.neural;
    const probsRow = (n.probs || []).map((p, i) => {
      const pct = (p * 100).toFixed(0);
      const isMax = i === n.class;
      return `<div style="flex:1;text-align:center">
        <div style="font-size:var(--fs-1);line-height:var(--lh-1);color:var(--muted);">${NN_LABEL_SHORT[i]}</div>
        <div class="bar" style="margin:4px 0"><span style="width:${pct}%;background:${isMax ? 'var(--accent)' : 'var(--border-soft)'}"></span></div>
        <div style="font-size:var(--fs-1);line-height:var(--lh-1);font-weight:${isMax ? '800' : '500'}">${pct}%</div>
      </div>`;
    }).join('');
    const expRet = (n.expected_return * 100).toFixed(2);
    const expCls = n.expected_return >= 0 ? 'pos' : 'neg';
    return `
      <div style="margin-top:16px;padding-top:8px;border-top:1px dashed var(--border-soft)">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <h4 style="margin:0;font-size:var(--fs-1);line-height:var(--lh-1)">Neural model — ${escapeHtml(neuralPayload?.horizon || '')} horizon</h4>
          <span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">as of ${escapeHtml(neuralPayload?.as_of || '')}</span>
        </div>
        <div style="display:flex;gap:8px;align-items:flex-end">${probsRow}</div>
        <div style="display:flex;justify-content:space-between;margin-top:8px;font-size:var(--fs-1);line-height:var(--lh-1)">
          <span style="color:var(--muted)">Expected excess return vs SPY</span>
          <span class="${expCls}" style="font-weight:700">${expRet}%</span>
        </div>
      </div>
    `;
  }

  /* ---------------- view render ---------------- */

  async function render(root) {
    root.innerHTML = `
      <section class="card" style="margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap">
          <div>
            <h2 style="margin:0">Stock Recommendations — multi-factor engine</h2>
            <div class="sub" style="margin-top:8px;max-width:760px;line-height:1.55">
              Each stock in the selected universe is scored 0–100 on five factors: <strong>Valuation</strong> (<span data-glossary="pe">P/E</span>, <span data-glossary="peg">PEG</span>, <span data-glossary="pb">P/B</span>),
              <strong>Quality</strong> (<span data-glossary="roe">ROE</span>, margins, <span data-glossary="debtequity">debt</span>), <strong>Growth</strong> (revenue &amp; earnings YoY),
              <strong>Momentum</strong> (price vs 50/200-day <span data-glossary="sma">MA</span>, <span data-glossary="rsi">RSI</span>, 1y return) and
              <strong>Risk-adjusted</strong> (<span data-glossary="sharpe">Sharpe</span>, <span data-glossary="volatility">volatility</span>, <span data-glossary="drawdown">drawdown</span>). The composite maps to
              <span class="pill green">Strong&nbsp;Buy 80+</span>
              <span class="pill green" style="opacity:.8">Buy 65–79</span>
              <span class="pill amber">Hold 50–64</span>
              <span class="pill red">Avoid &lt;50</span>.
              Click any row for full evidence and the latest news.
              <br><br>
              <span style="opacity:.85">Universe size is a scan-time tradeoff, not a coverage limit. The
              full US market has ~5,000 tradable stocks; the top 2,000 by market cap cover
              &gt;99% of total US equity value. Each stock requires 3 API calls — a 5,000-stock
              scan can take 5–10 minutes.</span>
            </div>
          </div>
          <div class="filter-row">
            <select id="r-timeframe" title="Lookback window — controls history fetched, MA windows, period-return / drawdown / volatility scoring thresholds">
              <option value="1w">1 Week</option>
              <option value="1m">1 Month</option>
              <option value="1y" selected>1 Year</option>
              <option value="5y">5 Years</option>
            </select>
            <select id="r-size" title="How many stocks to fetch and score. Each stock = 3 API calls + a fundamentals fetch, so larger universes take minutes. The full US market has ~5,000 tradable stocks; the largest 2,000 cover &gt;99% of total market cap.">
              <option value="100">Top 100</option>
              <option value="200" selected>Top 200</option>
              <option value="350">Top 350</option>
              <option value="500">Top 500</option>
              <option value="1000">Top 1,000</option>
              <option value="2000">Top 2,000 (slow)</option>
              <option value="5000">All (5,000 — very slow)</option>
            </select>
            <select id="r-filter">
              <option value="all">All ratings</option>
              <option value="buy">Buy + Strong Buy</option>
              <option value="strong">Strong Buy only</option>
            </select>
            <select id="r-sector">
              <option value="all">All sectors</option>
            </select>
            <button id="r-refresh" class="btn ghost" title="Rescore the active tab">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M3 12a9 9 0 1 1 3 6.7"/><path d="M3 21v-6h6"/></svg>
              Rescore
            </button>
            <button id="r-neural" class="btn ghost" disabled
                    title="Overlay neural-network predictions trained locally on your 4070 (see ml/README.md to train)">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="12" r="2"/><path d="M8 6h6M8 18h6M8 6l8 6M8 18l8-6"/></svg>
              <span id="r-neural-label">Neural: off</span>
            </button>
          </div>
        </div>
        <div id="r-neural-meta" class="sub" style="margin-top:8px;font-size:var(--fs-1);line-height:var(--lh-1);display:none"></div>

        <!-- Tab switcher -->
        <div class="r-tabs" style="display:flex;gap:4px;margin-top:16px;border-bottom:1px solid var(--border-soft)">
          <button class="r-tab" data-tab="large"
                  style="padding:8px 16px;background:none;border:none;border-bottom:2px solid transparent;color:var(--muted);font-weight:600;cursor:pointer;font-size:var(--fs-2);line-height:var(--lh-2)">
            Large &amp; Mid-Cap
            <span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);font-weight:400;margin-left:8px" id="r-tab-count-large"></span>
          </button>
          <button class="r-tab" data-tab="small"
                  style="padding:8px 16px;background:none;border:none;border-bottom:2px solid transparent;color:var(--muted);font-weight:600;cursor:pointer;font-size:var(--fs-2);line-height:var(--lh-2)">
            Small-Cap
            <span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);font-weight:400;margin-left:8px" id="r-tab-count-small"></span>
          </button>
        </div>

        <div class="sub" id="r-tab-blurb" style="margin-top:8px;font-size:var(--fs-1);line-height:var(--lh-1)"></div>
        <div style="margin-top:8px">
          <div class="bar"><span id="r-progress" style="width:0%"></span></div>
          <div class="sub" id="r-progress-label" style="margin-top:8px">Starting…</div>
        </div>
      </section>

      <div class="section-head"><h2>Top picks</h2><div class="trend-bar"><span class="sub" id="r-picks-label">1M trend</span><div id="r-picks-tf"></div></div></div>
      <section id="r-picks" class="grid g-3" style="gap:16px;margin-bottom:16px"></section>

      <section class="card">
        <div class="section-head">
          <div><h2 id="r-table-heading">Full ranking</h2><div class="sub">Click a row to expand factor breakdown, written rationale, and latest news.</div></div>
          <div class="trend-bar"><span class="sub">Trend</span><div id="r-rank-tf"></div></div>
        </div>
        <div style="max-height:640px;overflow:auto;border:1px solid var(--border-soft);border-radius:16px">
          <table id="r-table">
            <thead>
              <tr>
                <th style="width:48px">#</th>
                <th>Ticker</th>
                <th>Recommendation</th>
                <th style="width:110px">Score</th>
                <th>Price</th>
                <th title="Wall Street analyst price targets: mean target with low–high range. Shows what analysts forecast for the next 12 months.">Analyst target</th>
                <th id="r-th-perf">1Y</th>
                <th class="sparkline-cell" id="r-th-trend">1M trend</th>
                <th><span data-glossary="pe">P/E</span></th>
                <th><span data-glossary="roe">ROE</span></th>
                <th>Rev Gr</th>
                <th><span data-glossary="sharpe">Sharpe</span></th>
              </tr>
            </thead>
            <tbody id="r-tbody">
              <tr><td colspan="12" class="empty" style="border:none">Loading universe…</td></tr>
            </tbody>
          </table>
        </div>
        <div class="sub" style="margin-top:8px;font-style:italic">
          Educational only. Not financial advice. Past performance does not guarantee future returns.
        </div>
      </section>
    `;

    // Initial tab counts (will refresh once the screener returns)
    updateTabCounts();

    // Tab wiring
    document.querySelectorAll('.r-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Universe size selector
    const sizeSelect = document.getElementById('r-size');
    sizeSelect.value = String(universeSize);
    sizeSelect.addEventListener('change', () => {
      universeSize = parseInt(sizeSelect.value, 10) || 200;
      loadActiveTab();
    });

    // Timeframe selector — drives history window + scoring thresholds
    const tfSelect = document.getElementById('r-timeframe');
    tfSelect.value = timeframe;
    tfSelect.addEventListener('change', () => {
      const v = tfSelect.value;
      if (TIMEFRAMES[v]) {
        timeframe = v;
        updatePerfHeader();
        loadActiveTab();
      }
    });
    updatePerfHeader();

    document.getElementById('r-refresh').addEventListener('click', () => {
      // Invalidate the active tab's cache for the current (size, timeframe), then reload
      const entry = TABS[activeTab];
      entry.cache.delete(cacheKey(universeSize, timeframe));
      entry.universeCache.delete(universeSize);
      loadActiveTab();
    });

    // Neural mode — query availability up front so we can disable the button
    // when no predictions JSON exists (i.e. user hasn't trained yet).
    const neuralBtn = document.getElementById('r-neural');
    const neuralLbl = document.getElementById('r-neural-label');
    const neuralMeta = document.getElementById('r-neural-meta');
    if (neuralBtn && window.api?.mlStatus) {
      window.api.mlStatus().then((status) => {
        neuralStatus = status || { ready: false };
        if (!viewAlive()) return;
        if (neuralStatus.ready) {
          neuralBtn.disabled = false;
          neuralBtn.title = `Neural predictions ready — ${neuralStatus.nScored} stocks scored as of ${neuralStatus.asOf} (${neuralStatus.horizon} horizon).`;
        } else {
          neuralBtn.disabled = true;
          neuralBtn.title = 'No neural predictions found. Train the model in ml/ first (see ml/README.md), then run `python predict.py`.';
        }
      }).catch(() => {});
    }
    if (neuralBtn) {
      neuralBtn.addEventListener('click', async () => {
        if (neuralBtn.disabled) return;
        if (!neuralMode) {
          // Turn on
          neuralBtn.disabled = true;
          neuralLbl.textContent = 'Loading…';
          const ok = await ensureNeuralLoaded();
          if (!viewAlive()) return;
          if (!ok) {
            neuralLbl.textContent = 'Neural: unavailable';
            neuralBtn.disabled = false;
            return;
          }
          neuralMode = true;
          neuralLbl.textContent = 'Neural: on';
          neuralBtn.classList.remove('ghost');
          neuralBtn.classList.add('secondary');
          if (neuralMeta) {
            neuralMeta.style.display = '';
            neuralMeta.innerHTML = `Neural overlay: <strong>${neuralPayload.n_scored}</strong> stocks scored as of <strong>${escapeHtml(neuralPayload.as_of)}</strong> · horizon <strong>${escapeHtml(neuralPayload.horizon)}</strong> · checkpoint <code style="font-size:var(--fs-1);line-height:var(--lh-1)">${escapeHtml(neuralPayload.model_checkpoint || '')}</code>`;
          }
        } else {
          // Turn off
          neuralMode = false;
          neuralLbl.textContent = 'Neural: off';
          neuralBtn.classList.remove('secondary');
          neuralBtn.classList.add('ghost');
          if (neuralMeta) neuralMeta.style.display = 'none';
        }
        neuralBtn.disabled = false;
        // Re-render whatever's currently shown so the NN pills/details appear
        const cached = TABS[activeTab].cache.get(cacheKey(universeSize, timeframe));
        if (cached) {
          if (neuralMode) applyNeuralToRows(cached);
          renderTopPicks(cached);
          applyFilters(cached);
        }
      });
    }

    document.getElementById('r-filter').addEventListener('change', () => {
      const rows = TABS[activeTab].cache.get(cacheKey(universeSize, timeframe));
      if (rows) applyFilters(rows);
    });
    document.getElementById('r-sector').addEventListener('change', () => {
      const rows = TABS[activeTab].cache.get(cacheKey(universeSize, timeframe));
      if (rows) applyFilters(rows);
    });

    // Initial tab
    await switchTab(activeTab);
  }

  // Update the period-return column header to match the active timeframe.
  function updatePerfHeader() {
    const th = $('r-th-perf');
    const tf = TIMEFRAMES[timeframe];
    if (th && tf) th.textContent = tf.perfLabel;
  }

  /* ---------------- DOM safety helpers ----------------
   *
   * Any DOM access after an `await` may hit a stale handle if the user
   * re-navigated mid-fetch (app.js nukes view-root on every navigate). $()
   * returns null instead of throwing; viewAlive() is a one-shot canary based
   * on the presence of the table tbody we always render.
   * ----------------------------------------------------- */
  const $ = (id) => document.getElementById(id);
  const viewAlive = () => !!document.getElementById('r-tbody');

  function updateTabCounts() {
    const lg = TABS.large.universeCache.get(universeSize);
    const sm = TABS.small.universeCache.get(universeSize);
    const lgEl = $('r-tab-count-large');
    const smEl = $('r-tab-count-small');
    if (lgEl) lgEl.textContent = lg ? '(' + lg.length + ')' : '(live)';
    if (smEl) smEl.textContent = sm ? '(' + sm.length + ')' : '(live)';
  }

  async function switchTab(tab) {
    if (!TABS[tab]) return;
    if (!viewAlive()) return;
    activeTab = tab;

    // Visual tab state
    document.querySelectorAll('.r-tab').forEach(btn => {
      const on = btn.dataset.tab === tab;
      btn.style.color = on ? 'var(--text)' : 'var(--muted)';
      btn.style.borderBottomColor = on ? 'var(--accent)' : 'transparent';
    });
    const blurb = $('r-tab-blurb');
    if (blurb) blurb.textContent = TABS[tab].blurb;

    // Reset filter + sector dropdowns for fresh tab
    const sectorSelect = $('r-sector');
    if (sectorSelect) {
      while (sectorSelect.children.length > 1) sectorSelect.removeChild(sectorSelect.lastChild);
      sectorSelect.value = 'all';
    }

    const table = $('r-tbody');
    if (table) table.innerHTML = `<tr><td colspan="12" class="empty" style="border:none">Loading universe…</td></tr>`;
    const picks = $('r-picks');
    if (picks) picks.innerHTML = '';

    await loadActiveTab();
  }

  // Fetch the live universe from Yahoo's screener, falling back to the curated
  // hardcoded list if the screener is unreachable. Results are cached per
  // (tab, size) so repeated activations are instant.
  async function getUniverse(entry, size) {
    if (entry.universeCache.has(size)) return entry.universeCache.get(size);

    const region = window.UI?.getRegion?.() || { key: 'US', label: 'US', screenerArgs: { region: 'us' } };
    const progressLabel = $('r-progress-label');
    if (progressLabel) progressLabel.textContent = `Pulling top ${size} ${region.label} stocks from Yahoo screener…`;

    let raw = [];
    try {
      raw = await window.api.screener({
        size,
        minCap: entry.screener.minCap,
        maxCap: entry.screener.maxCap,
        sortField: entry.screener.sortField,
        sortType: entry.screener.sortType,
        ...region.screenerArgs,
      });
    } catch (e) {
      console.warn('[reco] screener call failed:', e?.message || e);
      raw = [];
    }

    let universe;
    if (Array.isArray(raw) && raw.length > 0) {
      // Map screener shape → evaluator shape
      universe = raw.map(q => ({
        s: q.symbol,
        n: q.shortName || q.longName || q.symbol,
        sector: q.sector || q.industry || '',
        marketCap: q.marketCap,
      }));
    } else {
      // Fallback: curated list (still better than nothing)
      console.warn('[reco] using curated fallback universe — screener returned 0');
      universe = (entry.fallback() || []).slice();
    }

    entry.universeCache.set(size, universe);
    // Tab count spans may have been wiped by user re-navigating mid-fetch
    if (viewAlive()) updateTabCounts();
    return universe;
  }

  // Helper: did the user navigate away or switch tab/size/timeframe mid-scan?
  // If yes, drop the stale work without touching the DOM.
  function stillActiveTf(tabAtStart, sizeAtStart, tfAtStart) {
    return viewAlive()
      && activeTab === tabAtStart
      && universeSize === sizeAtStart
      && timeframe === tfAtStart;
  }

  async function loadActiveTab() {
    const entry = TABS[activeTab];
    const size = universeSize;
    const tfKey = timeframe;
    const tf = TIMEFRAMES[tfKey] || TIMEFRAMES['1y'];
    const key = cacheKey(size, tfKey);

    // Reuse cached scoring results for this (tab, size, timeframe)
    if (entry.cache.has(key)) {
      const rows = entry.cache.get(key);
      if (!viewAlive()) return;
      if (neuralMode) applyNeuralToRows(rows);
      populateSectorFilter(rows);
      applyFilters(rows);
      renderTopPicks(rows);
      updatePerfHeader();
      const pb = $('r-progress');
      const pl = $('r-progress-label');
      if (pb) pb.style.width = '100%';
      if (pl) pl.textContent =
        `Scored ${rows.length} stocks (${tf.label}) — ${rows.filter(r => r.rec.rank <= 2).length} rated Buy or higher.`;
      return;
    }

    if (entry.running) return;
    entry.running = true;

    const tabAtStart = activeTab;
    const sizeAtStart = size;
    const tfAtStart = tfKey;

    try {
      const universe = await getUniverse(entry, size);
      if (!stillActiveTf(tabAtStart, sizeAtStart, tfAtStart)) return;

      if (!universe.length) {
        const tbody = $('r-tbody');
        if (tbody) tbody.innerHTML =
          `<tr><td colspan="12" class="empty" style="border:none">Screener returned no stocks. Try Rescore or check your network.</td></tr>`;
        return;
      }

      const rows = [];
      // Scale concurrency with universe size to keep large scans tolerable
      // without hammering Yahoo. Empirically 8 is the sweet spot before
      // 429s start showing up; we stay below that for the Top-500 case and
      // only push higher when the user is opting into a long scan.
      const CONCURRENCY = universe.length >= 1000 ? 10
                        : universe.length >= 500  ? 8
                        : 5;
      let completed = 0;

      const pbInit = $('r-progress');
      const plInit = $('r-progress-label');
      if (pbInit) pbInit.style.width = '0%';
      // Rough time estimate: ~0.6s per stock at concurrency=8 → linear scale
      const estSec = Math.round(universe.length * 0.6 / CONCURRENCY);
      const estStr = estSec > 90 ? `~${Math.round(estSec / 60)} min` : `~${estSec}s`;
      if (plInit) plInit.textContent = `Scoring ${universe.length} stocks (${tf.label} window) — estimated ${estStr}…`;
      updatePerfHeader();

      let idx = 0;
      await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
        while (idx < universe.length) {
          // Bail out cleanly if user switched tab/size/timeframe or navigated away
          if (!stillActiveTf(tabAtStart, sizeAtStart, tfAtStart)) return;
          const i = idx++;
          const item = universe[i];
          try {
            const row = await evaluate(item, tf);
            if (row) rows.push(row);
          } catch (e) {
            console.warn('[reco] evaluate failed', item.s, e?.message);
          }
          completed++;
          // Re-resolve elements each tick — the view may have been re-rendered
          if (!stillActiveTf(tabAtStart, sizeAtStart, tfAtStart)) return;
          const pct = Math.round(100 * completed / universe.length);
          const pb = $('r-progress');
          const pl = $('r-progress-label');
          if (pb) pb.style.width = pct + '%';
          if (pl) pl.textContent = `Scored ${completed} / ${universe.length} — ${item.s} (${tf.perfLabel})`;
        }
      }));

      // If user switched away mid-scan, drop these results
      if (!stillActiveTf(tabAtStart, sizeAtStart, tfAtStart)) return;

      rows.sort((a, b) => b.score - a.score);
      entry.cache.set(key, rows);
      if (neuralMode) applyNeuralToRows(rows);

      const plPost = $('r-progress-label');
      if (plPost) plPost.textContent =
        `Scored ${rows.length} stocks (${tf.label}) — ${rows.filter(r => r.rec.rank <= 2).length} rated Buy or higher. Loading headlines for top picks…`;
      populateSectorFilter(rows);
      renderTopPicks(rows);
      applyFilters(rows);

      // Async — top picks cards re-render once news lands
      await prefetchTopPicksNews(rows, 6);
      if (stillActiveTf(tabAtStart, sizeAtStart, tfAtStart)) {
        renderTopPicks(rows);
        const plDone = $('r-progress-label');
        if (plDone) plDone.textContent =
          `Scored ${rows.length} stocks (${tf.label}) — ${rows.filter(r => r.rec.rank <= 2).length} rated Buy or higher.`;
      }
    } finally {
      entry.running = false;
      // The size or timeframe changed during the scan: start the new one,
      // which was turned away above while this was still running.
      if (viewAlive() && activeTab === tabAtStart && !stillActiveTf(tabAtStart, sizeAtStart, tfAtStart)) loadActiveTab();
    }
  }

  function populateSectorFilter(rows) {
    const sectorSelect = $('r-sector');
    if (!sectorSelect) return;
    while (sectorSelect.children.length > 1) sectorSelect.removeChild(sectorSelect.lastChild);
    const sectors = Array.from(new Set(rows.map(r => r.sector).filter(Boolean))).sort();
    for (const s of sectors) {
      const o = document.createElement('option');
      o.value = s; o.textContent = s;
      sectorSelect.appendChild(o);
    }
  }

  /* ---------------- top picks cards ---------------- */

  function renderTopPicks(rows) {
    const host = $('r-picks');
    if (!host) return; // view was unmounted
    const top = rows.filter(r => r.rec.rank <= 2).slice(0, 6);
    if (!top.length) {
      host.innerHTML = `<div class="card empty" style="grid-column:1 / -1">No Buy-rated stocks in the current universe. Consider revisiting in a few weeks.</div>`;
      return;
    }
    host.innerHTML = top.map(r => {
      const q = r.quote || {};
      const chg = q.regularMarketChangePercent;
      const logo = window.UI ? window.UI.tickerLogo(r.symbol, 40) : '';
      return `
        <div class="card" style="cursor:pointer;display:flex;flex-direction:column" data-picksym="${r.symbol}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
            <div style="display:flex;gap:16px;align-items:flex-start;min-width:0">
              ${logo}
              <div style="min-width:0">
                <div style="font-weight:700;font-size:var(--fs-3);line-height:var(--lh-3);letter-spacing:-0.01em">${r.symbol}</div>
                <div class="sub" style="margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px">${escapeHtml(r.name || '')}</div>
                <div class="sub" style="margin-top:4px;opacity:.75">${escapeHtml(r.sector || '')}</div>
              </div>
            </div>
            <span class="pill ${r.rec.cls}">${r.rec.text}</span>${neuralMode ? neuralPillHtml(r.neural) : ''}
          </div>
          <div style="display:flex;gap:16px;align-items:baseline;margin-top:16px">
            <div style="font-size:var(--fs-3);line-height:var(--lh-3);font-weight:700">${q.regularMarketPrice != null ? fmt.usd(q.regularMarketPrice, 2) : '—'}</div>
            <div class="${chg >= 0 ? 'pos' : 'neg'}">${chg != null ? (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%' : ''}</div>
            <div style="margin-left:auto;font-size:var(--fs-3);line-height:var(--lh-3);font-weight:700">${r.score}</div>
          </div>
          <div data-pick-spark="${r.symbol}" style="margin-top:8px;height:36px"></div>
          ${r.strengths.length ? `<ul style="margin:16px 0 0;padding-left:16px;color:var(--muted);font-size:var(--fs-1);line-height:var(--lh-1);">
            ${r.strengths.slice(0, 2).map(s => `<li>${escapeHtml(s)}</li>`).join('')}
          </ul>` : ''}
          <div style="margin-top:16px;padding-top:8px;border-top:1px solid var(--border-soft)">
            <div style="font-size:var(--fs-1);line-height:var(--lh-1);color:var(--muted);font-weight:600;margin-bottom:4px">Latest news</div>
            ${newsItemsHtml(r.news, 2)}
          </div>
        </div>
      `;
    }).join('');

    window.Timeframe.trend({
      id: 'pick-trend', attr: 'data-pick-spark', tickers: top.map((t) => t.symbol), cells: host,
      slot: $('r-picks-tf'), header: $('r-picks-label'), size: { width: 240, height: 36 },
    });
    host.querySelectorAll('[data-picksym]').forEach(el => {
      el.addEventListener('click', (e) => {
        // Don't navigate if the click was on a news link — that opens external
        if (e.target.closest('.news-link')) return;
        window.openTicker(el.dataset.picksym);
      });
    });
  }

  /* ---------------- table rendering + filters ---------------- */

  function applyFilters(rows) {
    const filterEl = $('r-filter');
    const sectorEl = $('r-sector');
    if (!filterEl || !sectorEl) return; // view was unmounted
    const f = filterEl.value;
    const sec = sectorEl.value;
    let list = rows.slice();
    if (f === 'buy') list = list.filter(r => r.rec.rank <= 2);
    else if (f === 'strong') list = list.filter(r => r.rec.rank === 1);
    if (sec !== 'all') list = list.filter(r => r.sector === sec);
    renderTable(list);
  }

  function renderTable(rows) {
    const body = $('r-tbody');
    if (!body) return; // view was unmounted
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="12" class="empty" style="border:none">No stocks match the current filters.</td></tr>`;
      return;
    }
    body.innerHTML = rows.map((r, i) => {
      const q = r.quote || {};
      const oneYr = r.tech?.oneYearReturn;
      const peDisplay   = r.valuation.inputs.pe != null ? r.valuation.inputs.pe.toFixed(1) : '—';
      const roeDisplay  = r.quality.inputs.roe != null ? (r.quality.inputs.roe * 100).toFixed(0) + '%' : '—';
      const revDisplay  = r.growth.inputs.revenueGrowth != null ? (r.growth.inputs.revenueGrowth * 100).toFixed(0) + '%' : '—';
      const sharpeDisp  = r.tech?.sharpe != null ? r.tech.sharpe.toFixed(2) : '—';
      const logo = window.UI ? window.UI.tickerLogo(r.symbol, 30) : '';

      // Render the Wall Street analyst target cell.
      // Compact two-line layout:
      //   mean target  (with up/down arrow + % vs current)
      //   low – high   (small, muted)
      // Falls back to '—' for stocks without analyst coverage.
      const t = r.target || {};
      const cur = q?.regularMarketPrice;
      let targetCell = '<span class="sub">—</span>';
      if (Number.isFinite(t.mean) && t.mean > 0) {
        const upPct = Number.isFinite(cur) && cur > 0 ? ((t.mean - cur) / cur) * 100 : null;
        const upClass = upPct == null ? 'sub' : (upPct >= 0 ? 'pos' : 'neg');
        const arrow   = upPct == null ? '' : (upPct >= 0 ? '↑' : '↓');
        const upStr   = upPct == null ? '' : ` ${arrow}${Math.abs(upPct).toFixed(1)}%`;
        const lowStr  = Number.isFinite(t.low)  ? fmt.usd(t.low, 0)  : '—';
        const highStr = Number.isFinite(t.high) ? fmt.usd(t.high, 0) : '—';
        const countTip = Number.isFinite(t.count) ? ` from ${t.count} analyst${t.count === 1 ? '' : 's'}` : '';
        targetCell = `
          <div class="r-target" title="Mean ${fmt.usd(t.mean, 2)}${countTip}. Low ${lowStr}, High ${highStr}.">
            <div class="r-target-mean"><strong>${fmt.usd(t.mean, 2)}</strong><span class="${upClass}">${upStr}</span></div>
            <div class="r-target-range sub">${lowStr} – ${highStr}</div>
          </div>`;
      }

      return `
        <tr class="r-row" data-sym="${r.symbol}">
          <td style="color:var(--muted);font-weight:600">${i + 1}</td>
          <td class="cell-ticker with-logo">${logo}<span class="tl-text"><strong>${r.symbol}</strong><small>${escapeHtml(r.name || '')}</small></span></td>
          <td><span class="pill ${r.rec.cls}">${r.rec.text}</span>${neuralMode ? neuralPillHtml(r.neural) : ''}</td>
          <td>
            <div class="score-cell">
              <div class="score-track ${r.rec.cls}">
                <span class="score-fill" style="--w:${r.score}%"></span>
              </div>
              <span class="score-value">${r.score}</span>
            </div>
          </td>
          <td>${q.regularMarketPrice != null ? fmt.usd(q.regularMarketPrice, 2) : '—'}</td>
          <td>${targetCell}</td>
          <td class="${oneYr >= 0 ? 'pos' : 'neg'}">${pctSigned(oneYr)}</td>
          <td class="sparkline-cell" data-rspark="${r.symbol}"><span class="skeleton" style="width:80px;height:24px"></span></td>
          <td>${peDisplay}</td>
          <td>${roeDisplay}</td>
          <td class="${r.growth.inputs.revenueGrowth >= 0 ? 'pos' : 'neg'}">${revDisplay}</td>
          <td>${sharpeDisp}</td>
        </tr>
        <tr class="r-detail" id="r-det-${r.symbol}" style="display:none">
          <td colspan="12" style="background:var(--glass-2);padding:16px 24px">
            ${renderDetail(r)}
          </td>
        </tr>
      `;
    }).join('');

    window.Timeframe.trend({
      id: 'rank-trend', attr: 'data-rspark', tickers: rows.map((r) => r.symbol), cells: body,
      slot: $('r-rank-tf'), header: $('r-th-trend'),
    });
    body.querySelectorAll('.r-row').forEach(rowEl => {
      rowEl.addEventListener('click', () => {
        const sym = rowEl.dataset.sym;
        const d = document.getElementById('r-det-' + sym);
        if (!d) return;
        const willOpen = d.style.display === 'none';
        d.style.display = willOpen ? 'table-row' : 'none';
        // Lazy-load news the first time this row is expanded
        if (willOpen) {
          const cached = TABS[activeTab].cache.get(cacheKey(universeSize, timeframe)) || [];
          const rowData = cached.find(r => r.symbol === sym);
          if (rowData) ensureNewsLoaded(rowData, d);
        }
      });
    });
  }

  /* ---------------- evidence panel ---------------- */

  function factorBar(labelText, score) {
    const s = score == null ? 0 : score;
    const color = s >= 75 ? 'var(--green)' : s >= 55 ? 'var(--accent)' : s >= 40 ? 'var(--amber)' : 'var(--red)';
    return `
      <div style="display:flex;align-items:center;gap:8px">
        <div style="width:110px;font-size:var(--fs-1);line-height:var(--lh-1);color:var(--muted)">${labelText}</div>
        <div class="bar" style="flex:1"><span style="width:${s}%;background:${color}"></span></div>
        <div style="width:34px;text-align:right;font-weight:700;font-size:var(--fs-2);line-height:var(--lh-2)">${score == null ? '—' : score}</div>
      </div>
    `;
  }

  function evidenceRow(labelText, value) {
    return `<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:var(--fs-1);line-height:var(--lh-1)">
      <span style="color:var(--muted)">${labelText}</span>
      <span style="font-weight:600">${value}</span>
    </div>`;
  }

  function renderDetail(r) {
    const v = r.valuation.inputs, q = r.quality.inputs, g = r.growth.inputs, t = r.tech || {};
    return `
      <div class="grid g-3" style="gap:16px;align-items:start">
        <div>
          <h3 style="margin:0 0 8px;font-size:var(--fs-2);line-height:var(--lh-2)">Factor breakdown</h3>
          <div style="display:flex;flex-direction:column;gap:8px">
            ${factorBar('Valuation',     r.valuation.score)}
            ${factorBar('Quality',       r.quality.score)}
            ${factorBar('Growth',        r.growth.score)}
            ${factorBar('Momentum',      r.momentum.score)}
            ${factorBar('Risk-adjusted', r.risk.score)}
          </div>
          <div style="margin-top:16px;padding-top:8px;border-top:1px solid var(--border-soft);display:flex;justify-content:space-between">
            <span style="color:var(--muted);font-size:var(--fs-1);line-height:var(--lh-1)">Composite</span>
            <span style="font-weight:700;font-size:var(--fs-3);line-height:var(--lh-3)">${r.score} → ${r.rec.text}</span>
          </div>
          ${neuralEvidenceHtml(r)}

          <h3 style="margin:16px 0 8px;font-size:var(--fs-2);line-height:var(--lh-2)">Why this rating</h3>
          ${r.strengths.length ? `
            <div class="pill green" style="margin-bottom:8px">Strengths</div>
            <ul style="margin:0 0 8px;padding-left:16px;color:var(--text);font-size:var(--fs-1);line-height:var(--lh-1);">
              ${r.strengths.map(s => `<li>${escapeHtml(s)}</li>`).join('')}
            </ul>
          ` : ''}
          ${r.risks.length ? `
            <div class="pill red" style="margin-bottom:8px">Risks</div>
            <ul style="margin:0 0 8px;padding-left:16px;color:var(--text);font-size:var(--fs-1);line-height:var(--lh-1);">
              ${r.risks.map(s => `<li>${escapeHtml(s)}</li>`).join('')}
            </ul>
          ` : ''}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <button class="btn" data-buy="${r.symbol}" data-price="${(r.quote?.regularMarketPrice ?? 0).toFixed(2)}" data-name="${escapeHtml(r.name || r.symbol)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:14px;height:14px"><path d="M12 5v14M5 12h14"/></svg>
              Add to portfolio
            </button>
            <button class="btn secondary" data-open="${r.symbol}">Open chart</button>
            <button class="btn ghost" data-watch="${r.symbol}">Add to watchlist</button>
            <button class="btn ghost" data-alert="${r.symbol}" data-price="${(r.quote?.regularMarketPrice ?? 0).toFixed(2)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>
              Set price alert
            </button>
          </div>
        </div>

        <div>
          <h3 style="margin:0 0 8px;font-size:var(--fs-2);line-height:var(--lh-2)">Key metrics — the proof</h3>
          <div style="font-size:var(--fs-1);line-height:var(--lh-1)">
            ${evidenceRow('Trailing <span data-glossary="pe">P/E</span>',    v.pe != null ? v.pe.toFixed(2) : '—')}
            ${evidenceRow('Forward <span data-glossary="pe">P/E</span>',     v.forwardPE != null ? v.forwardPE.toFixed(2) : '—')}
            ${evidenceRow('<span data-glossary="peg">PEG ratio</span>',       v.peg != null ? v.peg.toFixed(2) : '—')}
            ${evidenceRow('<span data-glossary="pb">Price / Book</span>',    v.pb  != null ? v.pb.toFixed(2)  : '—')}
            ${evidenceRow('<span data-glossary="roe">ROE</span>',             q.roe != null ? (q.roe*100).toFixed(1) + '%' : '—')}
            ${evidenceRow('Profit margin',   q.profitMargin != null ? (q.profitMargin*100).toFixed(1) + '%' : '—')}
            ${evidenceRow('Operating margin', q.operatingMargin != null ? (q.operatingMargin*100).toFixed(1) + '%' : '—')}
            ${evidenceRow('<span data-glossary="debtequity">Debt / Equity</span>',   q.debtToEquity != null ? q.debtToEquity.toFixed(2) : '—')}
            ${evidenceRow('Revenue growth',  g.revenueGrowth != null ? (g.revenueGrowth*100).toFixed(1) + '%' : '—')}
            ${evidenceRow('Earnings growth', g.earningsGrowth != null ? (g.earningsGrowth*100).toFixed(1) + '%' : '—')}
          </div>
          <h3 style="margin:16px 0 8px;font-size:var(--fs-2);line-height:var(--lh-2)">Technical snapshot — ${escapeHtml(r.tfLabel || '1 Year')}</h3>
          <div style="font-size:var(--fs-1);line-height:var(--lh-1)">
            ${evidenceRow((r.tfPerfLabel || '1Y') + ' return', pctSigned(t.oneYearReturn))}
            ${evidenceRow('Annualized <span data-glossary="volatility">vol</span>', t.sigma != null ? (t.sigma*100).toFixed(1) + '%' : '—')}
            ${evidenceRow('<span data-glossary="sharpe">Sharpe</span> (rf=4%)', t.sharpe != null ? t.sharpe.toFixed(2) : '—')}
            ${evidenceRow('Max <span data-glossary="drawdown">drawdown</span>',  t.drawdown != null ? (t.drawdown*100).toFixed(1) + '%' : '—')}
            ${evidenceRow('Last / SMA-' + (r.smaShortWindow || 50), t.lastPrice != null && t.sma50 != null ? `${t.lastPrice.toFixed(2)} / ${t.sma50.toFixed(2)}` : '—')}
            ${r.smaLongWindow != null
              ? evidenceRow('Last / SMA-' + r.smaLongWindow, t.lastPrice != null && t.sma200 != null ? `${t.lastPrice.toFixed(2)} / ${t.sma200.toFixed(2)}` : '—')
              : ''}
            ${evidenceRow('<span data-glossary="rsi">RSI(14)</span>',       t.rsi != null ? t.rsi.toFixed(0) : '—')}
            ${evidenceRow('<span data-glossary="macd">MACD</span> histogram', t.macdHist != null ? t.macdHist.toFixed(3) : '—')}
          </div>
        </div>

        <div>
          <h3 style="margin:0 0 8px;font-size:var(--fs-2);line-height:var(--lh-2)">Latest news</h3>
          <div class="r-news-slot" style="max-height:360px;overflow:auto;padding-right:4px">
            ${r.news ? newsItemsHtml(r.news, 5) : `<div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);opacity:.7">Headlines load on first expand…</div>`}
          </div>
          <div class="sub" style="margin-top:16px;font-size:var(--fs-1);line-height:var(--lh-1);">
            Data quality — quote: ${r.dataQuality.quote ? '✓' : '—'},
            fundamentals: ${r.dataQuality.fundamentals ? '✓' : '—'},
            history: ${r.dataQuality.history ? '✓' : '—'}.
            Missing factors are excluded from the composite and weights renormalized.
          </div>
        </div>
      </div>
    `;
  }

  /* ---------------- event delegation (detail buttons + news links) ---------------- */

  document.addEventListener('click', (e) => {
    // Only buttons inside this view's detail rows. Other views use the same
    // attribute names for other things (Watchlist's data-buy is a price).
    const own = (attr) => e.target.closest(`.r-detail [${attr}]`);
    const openBtn  = own('data-open');
    const watchBtn = own('data-watch');
    const alertBtn = own('data-alert');
    const newsLink = e.target.closest('.news-link');

    if (openBtn)  { e.stopPropagation(); window.openTicker(openBtn.dataset.open); }
    if (watchBtn) {
      e.stopPropagation();
      const sym = watchBtn.dataset.watch;
      window.UI.regionStoreGet('watchlist', []).then((wl) => {
        const list = Array.isArray(wl) ? wl : [];
        // Use the same schema the Watchlist view reads: { ticker, buy, sell, notes, addedAt }
        if (list.some(w => (w.ticker || w.symbol) === sym)) {
          if (typeof toast === 'function') toast('Already in watchlist', 'info');
          return;
        }
        list.push({ ticker: sym, buy: null, sell: null, notes: '', addedAt: Date.now() });
        window.UI.regionStoreSet('watchlist', list);
        if (typeof toast === 'function') toast(`Added ${sym} to watchlist`, 'success');
      });
    }
    if (alertBtn) {
      e.stopPropagation();
      const sym = alertBtn.dataset.alert;
      const price = parseFloat(alertBtn.dataset.price) || 0;
      openAlertQuickAdd(sym, price);
    }
    const buyBtn = own('data-buy');
    if (buyBtn) {
      e.stopPropagation();
      const sym = buyBtn.dataset.buy;
      const price = parseFloat(buyBtn.dataset.price) || 0;
      const name = buyBtn.dataset.name || sym;
      if (typeof window.openPortfolioQuickAdd === 'function') {
        window.openPortfolioQuickAdd(sym, price, name);
      } else {
        toast('Open the Technicals tab once to load the portfolio modal helper.', 'info');
      }
    }
    if (newsLink) {
      e.preventDefault();
      e.stopPropagation();
      const url = newsLink.dataset.newsurl;
      if (url && window.api?.openExternal) window.api.openExternal(url);
    }
  });

  /* ----------------------------------------------------------------
     Quick-add alert modal — opens centered, lets the user pick side +
     threshold + note + behavior mode, then calls window.api.alertsAdd.
     Exposed on window so other views (Technicals) can reuse it.
     ---------------------------------------------------------------- */
  window.openAlertQuickAdd = openAlertQuickAdd;
  function openAlertQuickAdd(symbol, currentPrice) {
    // Remove any existing modal
    const old = document.getElementById('alert-quick-modal');
    if (old) old.remove();

    const buyDefault  = currentPrice ? (currentPrice * 0.95).toFixed(2) : '';
    const sellDefault = currentPrice ? (currentPrice * 1.05).toFixed(2) : '';

    const modal = document.createElement('div');
    modal.id = 'alert-quick-modal';
    modal.className = 'aq-overlay';
    modal.innerHTML = `
      <div class="aq-modal" role="dialog" aria-modal="true" aria-labelledby="aq-title">
        <div class="aq-head">
          <div>
            <div class="aq-eyebrow">Set price alert</div>
            <h3 id="aq-title">${symbol}${currentPrice ? ' &middot; <span class="aq-price">' + fmt.usd(currentPrice, 2) + ' now</span>' : ''}</h3>
          </div>
          <button class="aq-close" aria-label="Close">&times;</button>
        </div>

        <div class="aq-body">
          <div class="aq-side-toggle" role="tablist">
            <button class="aq-side aq-side-buy active" data-side="buy">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M7 17l9-9M9 7h7v7"/></svg>
              Buy when below
            </button>
            <button class="aq-side aq-side-sell" data-side="sell">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M7 7l9 9M9 17h7V10"/></svg>
              Sell when above
            </button>
          </div>

          <label>Threshold ($)</label>
          <input type="number" id="aq-threshold" step="0.01" min="0" value="${buyDefault}" />
          <div class="aq-hint" id="aq-hint">${currentPrice ? `${((currentPrice - parseFloat(buyDefault)) / currentPrice * 100).toFixed(1)}% below current price` : 'enter a target price'}</div>

          <label style="margin-top:16px">Behavior</label>
          <select id="aq-mode">
            <option value="one_shot" selected>One-shot (fire once, then auto-disable)</option>
            <option value="cooldown_daily">Daily cooldown (fire at most once per day)</option>
            <option value="persistent">Persistent (every check while condition is true)</option>
          </select>

          <label style="margin-top:16px">Note (optional)</label>
          <input type="text" id="aq-note" placeholder="earnings next week, support level, etc." />
        </div>

        <div class="aq-foot">
          <button class="btn ghost" data-aq-cancel>Cancel</button>
          <button class="btn" data-aq-save>Set alert</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    // Wire interactions
    const close = () => { modal.remove(); };
    modal.querySelector('.aq-close').addEventListener('click', close);
    modal.querySelector('[data-aq-cancel]').addEventListener('click', close);
    modal.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
    document.addEventListener('keydown', function escClose(ev) {
      if (ev.key === 'Escape') { close(); document.removeEventListener('keydown', escClose); }
    });

    let activeSide = 'buy';
    const thresholdInput = modal.querySelector('#aq-threshold');
    const hintEl = modal.querySelector('#aq-hint');
    function refreshHint() {
      if (!currentPrice) { hintEl.textContent = 'enter a target price'; return; }
      const t = parseFloat(thresholdInput.value);
      if (!Number.isFinite(t)) { hintEl.textContent = ''; return; }
      const pct = ((currentPrice - t) / currentPrice) * 100;
      const cls = activeSide === 'buy'
        ? (t < currentPrice ? 'down' : 'up')
        : (t > currentPrice ? 'up'   : 'down');
      hintEl.className = 'aq-hint ' + cls;
      hintEl.textContent =
        (activeSide === 'buy'
          ? (t < currentPrice ? `${Math.abs(pct).toFixed(1)}% below current price` : `${Math.abs(pct).toFixed(1)}% above current price (will fire immediately)`)
          : (t > currentPrice ? `${Math.abs(pct).toFixed(1)}% above current price` : `${Math.abs(pct).toFixed(1)}% below current price (will fire immediately)`));
    }

    modal.querySelectorAll('.aq-side').forEach(btn => {
      btn.addEventListener('click', () => {
        activeSide = btn.dataset.side;
        modal.querySelectorAll('.aq-side').forEach(b => b.classList.toggle('active', b === btn));
        thresholdInput.value = activeSide === 'buy' ? buyDefault : sellDefault;
        refreshHint();
      });
    });
    thresholdInput.addEventListener('input', refreshHint);

    modal.querySelector('[data-aq-save]').addEventListener('click', async () => {
      const threshold = parseFloat(thresholdInput.value);
      if (!Number.isFinite(threshold) || threshold <= 0) {
        toast('Enter a positive threshold.', 'error');
        return;
      }
      const mode = modal.querySelector('#aq-mode').value;
      const note = modal.querySelector('#aq-note').value.trim();
      const condition = activeSide === 'buy' ? 'below' : 'above';
      try {
        const region = window.UI?.getRegion?.()?.key || 'US';
        const res = await window.api.alertsAdd({
          symbol, condition, threshold, side: activeSide, mode, notes: note, region,
        });
        if (res?.ok) {
          toast(`Alert set for ${symbol} ${activeSide === 'buy' ? 'below' : 'above'} ${fmt.usd(threshold, 2)}`, 'success');
          close();
        } else {
          toast('Could not set alert: ' + (res?.error || 'unknown'), 'error');
        }
      } catch (e) {
        toast('Could not set alert: ' + e.message, 'error');
      }
    });

    // Focus threshold input
    setTimeout(() => thresholdInput.focus(), 50);
  }

  window.VIEWS.recommendations = render;
})();
