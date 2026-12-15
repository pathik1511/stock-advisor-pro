/**
 * Analytics engine:
 *  - Statistics (mean, stddev, cov matrix)
 *  - Returns from price series (daily log-returns -> annualized)
 *  - Monte Carlo simulation (geometric Brownian motion)
 *  - Modern Portfolio Theory: efficient frontier, Sharpe, min-variance
 *  - Technical indicators: SMA, EMA, RSI, MACD, Bollinger Bands
 */
(function () {
  'use strict';
  const A = {};

  // ---------- Statistics ----------
  A.mean = function (arr) {
    if (!arr || !arr.length) return 0;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  };
  A.stddev = function (arr, sample = true) {
    if (!arr || arr.length < 2) return 0;
    const m = A.mean(arr);
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += (arr[i] - m) ** 2;
    return Math.sqrt(s / (arr.length - (sample ? 1 : 0)));
  };
  A.cov = function (a, b, sample = true) {
    const n = Math.min(a.length, b.length);
    if (n < 2) return 0;
    const ma = A.mean(a), mb = A.mean(b);
    let s = 0;
    for (let i = 0; i < n; i++) s += (a[i] - ma) * (b[i] - mb);
    return s / (n - (sample ? 1 : 0));
  };
  A.covMatrix = function (seriesArray) {
    const k = seriesArray.length;
    const m = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let i = 0; i < k; i++) {
      for (let j = i; j < k; j++) {
        const c = A.cov(seriesArray[i], seriesArray[j]);
        m[i][j] = c; m[j][i] = c;
      }
    }
    return m;
  };

  // ---------- Returns ----------
  // Extract close prices from yahoo-finance2 historical row
  A.closes = function (rows) {
    if (!Array.isArray(rows)) return [];
    return rows.map(r => (r.adjClose ?? r.adjclose ?? r.close)).filter(v => typeof v === 'number' && isFinite(v));
  };
  // Daily log returns
  A.logReturns = function (prices) {
    const out = [];
    for (let i = 1; i < prices.length; i++) {
      if (prices[i - 1] > 0 && prices[i] > 0) out.push(Math.log(prices[i] / prices[i - 1]));
    }
    return out;
  };
  // Annualize daily log return stats. 252 trading days.
  A.annualize = function (dailyLogReturns) {
    const mu = A.mean(dailyLogReturns) * 252;
    const sigma = A.stddev(dailyLogReturns) * Math.sqrt(252);
    const cagr = Math.exp(mu) - 1;
    return { cagr, mu, sigma };
  };

  // ---------- Random (Box-Muller) ----------
  A.randn = function () {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  /**
   * Monte Carlo simulation of portfolio value using GBM.
   * @param {object} p
   *   - principal {number}
   *   - monthly {number}  monthly contribution (USD)
   *   - years {number}
   *   - mu {number}      annualized log drift (use annualize().mu, or Math.log(1+cagr))
   *   - sigma {number}   annualized volatility
   *   - paths {number}   number of simulated paths (default 5000)
   *   - steps {number}   steps per year (default 252)
   * @returns {object}
   *   - finalValues Float64Array of length paths
   *   - median number
   *   - p5, p25, p75, p95 percentiles
   *   - probLoss probability final value < invested
   *   - meanPath Array[steps+1]    mean trajectory
   *   - p5Path, p95Path trajectories
   */
  A.monteCarlo = function (p) {
    const principal = +p.principal || 0;
    const monthly = +p.monthly || 0;
    const years = Math.max(1, +p.years || 1);
    const mu = +p.mu || 0;
    const sigma = +p.sigma || 0;
    const paths = Math.max(200, Math.min(20000, +p.paths || 5000));
    const stepsPerYear = Math.max(12, +p.steps || 252);
    const steps = stepsPerYear * years;
    const dt = 1 / stepsPerYear;
    const monthlyStep = Math.round(stepsPerYear / 12);

    const final = new Float64Array(paths);
    // Collect decile trajectories by storing a sparse set
    const sampleInterval = Math.max(1, Math.floor(steps / 50));
    const tsCount = Math.floor(steps / sampleInterval) + 1;
    const tsMatrix = new Array(tsCount);
    for (let i = 0; i < tsCount; i++) tsMatrix[i] = new Float64Array(paths);

    for (let pi = 0; pi < paths; pi++) {
      let v = principal;
      let tsIdx = 0;
      tsMatrix[0][pi] = v;
      for (let s = 1; s <= steps; s++) {
        const z = A.randn();
        const growth = Math.exp((mu - 0.5 * sigma * sigma) * dt + sigma * Math.sqrt(dt) * z);
        v *= growth;
        if (monthly > 0 && s % monthlyStep === 0) v += monthly;
        if (s % sampleInterval === 0 && tsIdx + 1 < tsCount) {
          tsIdx += 1;
          tsMatrix[tsIdx][pi] = v;
        }
      }
      final[pi] = v;
    }

    const sorted = Array.from(final).sort((a, b) => a - b);
    const pct = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)))];
    const invested = principal + monthly * 12 * years;
    let lossCount = 0;
    for (let i = 0; i < sorted.length; i++) if (sorted[i] < invested) lossCount++;

    const meanPath = new Array(tsCount);
    const p5Path   = new Array(tsCount);
    const p95Path  = new Array(tsCount);
    const p25Path  = new Array(tsCount);
    const p75Path  = new Array(tsCount);
    for (let i = 0; i < tsCount; i++) {
      const row = Array.from(tsMatrix[i]).sort((a, b) => a - b);
      meanPath[i] = row.reduce((a, b) => a + b, 0) / row.length;
      p5Path[i]   = row[Math.floor(0.05 * row.length)];
      p95Path[i]  = row[Math.floor(0.95 * row.length)];
      p25Path[i]  = row[Math.floor(0.25 * row.length)];
      p75Path[i]  = row[Math.floor(0.75 * row.length)];
    }

    return {
      paths,
      invested,
      median: pct(0.5),
      mean:  sorted.reduce((a, b) => a + b, 0) / sorted.length,
      p5: pct(0.05), p25: pct(0.25), p75: pct(0.75), p95: pct(0.95),
      probLoss: lossCount / sorted.length,
      meanPath, p5Path, p95Path, p25Path, p75Path,
      sampleInterval, steps,
    };
  };

  // ---------- MPT: portfolio statistics ----------
  // Given weights w (length k) and mu (length k), Sigma (k x k) annualized:
  //   portfolio return = w · mu
  //   portfolio variance = w' Σ w
  A.portReturn = function (w, mu) {
    let s = 0;
    for (let i = 0; i < w.length; i++) s += w[i] * mu[i];
    return s;
  };
  A.portVariance = function (w, cov) {
    let s = 0;
    for (let i = 0; i < w.length; i++) {
      for (let j = 0; j < w.length; j++) s += w[i] * w[j] * cov[i][j];
    }
    return s;
  };
  A.portStd = function (w, cov) { return Math.sqrt(Math.max(0, A.portVariance(w, cov))); };
  A.sharpe = function (r, s, rf = 0.04) { if (s === 0) return 0; return (r - rf) / s; };

  /**
   * Random-sampled efficient frontier (long-only, sum(w)=1).
   * Generates N random portfolios via Dirichlet sampling, returns array of points + optimal.
   */
  A.efficientFrontier = function (mu, cov, { n = 4000, rf = 0.04 } = {}) {
    const k = mu.length;
    const points = [];
    let best = null;
    let minVar = null;

    // Dirichlet sampling with gamma(1, 1) = exponential
    for (let i = 0; i < n; i++) {
      const w = new Array(k);
      let sum = 0;
      for (let j = 0; j < k; j++) {
        const x = -Math.log(Math.random() + 1e-12);
        w[j] = x;
        sum += x;
      }
      for (let j = 0; j < k; j++) w[j] = w[j] / sum;
      const r = A.portReturn(w, mu);
      const s = A.portStd(w, cov);
      const sh = A.sharpe(r, s, rf);
      const pt = { w, r, s, sh };
      points.push(pt);
      if (!best || sh > best.sh) best = pt;
      if (!minVar || s < minVar.s) minVar = pt;
    }
    return { points, maxSharpe: best, minVariance: minVar };
  };

  // ---------- Technical indicators ----------
  A.sma = function (arr, period) {
    const out = new Array(arr.length).fill(null);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      sum += arr[i];
      if (i >= period) sum -= arr[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  };
  A.ema = function (arr, period) {
    const out = new Array(arr.length).fill(null);
    const k = 2 / (period + 1);
    let prev = null;
    // Seed with SMA of first `period`
    let seed = 0;
    for (let i = 0; i < arr.length; i++) {
      if (i < period - 1) { seed += arr[i]; continue; }
      if (i === period - 1) { seed += arr[i]; prev = seed / period; out[i] = prev; continue; }
      prev = arr[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  };
  A.rsi = function (closes, period = 14) {
    const out = new Array(closes.length).fill(null);
    if (closes.length < period + 1) return out;
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const d = closes[i] - closes[i - 1];
      if (d > 0) gains += d; else losses -= d;
    }
    let avgG = gains / period, avgL = losses / period;
    out[period] = 100 - 100 / (1 + (avgL === 0 ? Infinity : avgG / avgL));
    for (let i = period + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      const g = Math.max(d, 0), l = Math.max(-d, 0);
      avgG = (avgG * (period - 1) + g) / period;
      avgL = (avgL * (period - 1) + l) / period;
      const rs = avgL === 0 ? Infinity : avgG / avgL;
      out[i] = 100 - 100 / (1 + rs);
    }
    return out;
  };
  A.macd = function (closes, fast = 12, slow = 26, signal = 9) {
    const emaFast = A.ema(closes, fast);
    const emaSlow = A.ema(closes, slow);
    const macd = closes.map((_, i) =>
      (emaFast[i] != null && emaSlow[i] != null) ? emaFast[i] - emaSlow[i] : null
    );
    // Signal = EMA of macd where non-null
    const clean = macd.map(v => v == null ? 0 : v);
    const sig = A.ema(clean, signal);
    const signalLine = macd.map((v, i) => v == null ? null : sig[i]);
    const hist = macd.map((v, i) => (v != null && signalLine[i] != null) ? v - signalLine[i] : null);
    return { macd, signal: signalLine, hist };
  };
  A.bollinger = function (closes, period = 20, k = 2) {
    const middle = A.sma(closes, period);
    const upper = new Array(closes.length).fill(null);
    const lower = new Array(closes.length).fill(null);
    for (let i = 0; i < closes.length; i++) {
      if (i < period - 1) continue;
      const slice = closes.slice(i - period + 1, i + 1);
      const sd = A.stddev(slice, false);
      upper[i] = middle[i] + k * sd;
      lower[i] = middle[i] - k * sd;
    }
    return { upper, middle, lower };
  };

  // ---------- Weighted aggregate CAGR / sigma from historical per-ticker stats ----------
  A.aggregatePortfolioStats = function (weights, perTickerMuSigma) {
    // perTickerMuSigma: array of {mu, sigma}
    // For MPT we'd need full cov matrix; for a quick aggregate we assume avg correlation 0.4.
    const k = weights.length;
    let mu = 0;
    for (let i = 0; i < k; i++) mu += weights[i] * perTickerMuSigma[i].mu;
    let var2 = 0;
    const rho = 0.4; // approximate within-portfolio correlation
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) {
        const r = i === j ? 1 : rho;
        var2 += weights[i] * weights[j] * perTickerMuSigma[i].sigma * perTickerMuSigma[j].sigma * r;
      }
    }
    return { mu, sigma: Math.sqrt(Math.max(0, var2)) };
  };

  window.Analytics = A;
})();
