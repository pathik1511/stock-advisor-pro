/**
 * Shadow Account — behavior profiling from broker CSV exports.
 * ----------------------------------------------------------------
 * Inspired by HKUDS/Vibe-Trading's Shadow Account concept. Takes a
 * broker trade export, extracts your actual trading rules from the
 * pattern of what you did, and generates a report card showing what
 * your bad habits cost you.
 *
 * Storage per region:
 *   shadowTrades:<REGION> = [{
 *     ticker, action ('buy'|'sell'),
 *     shares, price, date (ms), fee,
 *     matched (id of the closing trade, for FIFO round-trips)
 *   }, ...]
 *
 * Report shape (computed on demand):
 *   {
 *     totalTrades, buyCount, sellCount,
 *     roundTrips: [{ ticker, openedAt, closedAt, holdingDays,
 *                    pl, plPct, wasWinner }],
 *     stats: {
 *       winRate, avgWinPct, avgLossPct, expectancy,
 *       avgHoldDaysWinners, avgHoldDaysLosers,
 *       dispositionEffect,     // 0 = healthy; positive = holds losers longer
 *       overtradingScore,      // trades / month vs benchmark 4
 *       turnoverPct,           // annual turnover vs portfolio
 *       biggestWinner, biggestLoser,
 *       longestHold, shortestHold,
 *       fomoChasers,           // buys near 52-week high that lost money
 *       panicSells,            // sells within 3 days of buy at a loss
 *     },
 *     insights: [ "You held losing trades 2.4x longer than winners...", ... ]
 *   }
 * ----------------------------------------------------------------
 */
(function () {
  'use strict';

  function _key(region) {
    return `shadowTrades:${(region || 'US').toUpperCase()}`;
  }

  async function getTrades(region) {
    region = region || (window.UI?.getRegion?.()?.key || 'US');
    const v = await window.api.storeGet(_key(region), []);
    return Array.isArray(v) ? v : [];
  }

  async function saveTrades(region, trades) {
    region = region || (window.UI?.getRegion?.()?.key || 'US');
    return window.api.storeSet(_key(region), Array.isArray(trades) ? trades : []);
  }

  async function clearTrades(region) {
    return saveTrades(region, []);
  }

  /**
   * Parse a broker CSV. Autodetects common formats (SoFi, Schwab,
   * Fidelity, Zerodha, Questrade, IBKR).
   * Returns { trades: [...], format: 'sofi'|'schwab'|... , errors: [...] }
   */
  function parseCSV(csvText) {
    const lines = csvText.split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return { trades: [], format: 'unknown', errors: ['Empty CSV'] };

    // Split first line into columns (handles quoted commas)
    const header = _splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    const format = _detectFormat(header);

    const trades = [];
    const errors = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = _splitCsvLine(lines[i]);
      try {
        const t = _parseRow(format, header, cols);
        if (t) trades.push(t);
      } catch (e) {
        errors.push(`Row ${i + 1}: ${e.message}`);
      }
    }
    return { trades, format, errors };
  }

  function _splitCsvLine(line) {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { inQ = !inQ; continue; }
      if (c === ',' && !inQ) { out.push(cur); cur = ''; continue; }
      cur += c;
    }
    out.push(cur);
    return out;
  }

  function _detectFormat(header) {
    const has = (s) => header.some((h) => h.includes(s));
    // Fidelity goes first: its export has every column SoFi's does, so the
    // SoFi test below would claim it and then reject every row.
    if (has('run date') && has('action') && has('symbol')) return 'fidelity';
    // SoFi: "Date, Symbol, Description, Type, Quantity, Price, Fees, Amount"
    if (has('symbol') && has('quantity') && has('type') && has('fees')) return 'sofi';
    // Schwab: "Date, Action, Symbol, Description, Quantity, Price, Fees & Comm, Amount"
    if (has('action') && has('symbol') && has('fees & comm')) return 'schwab';
    // Robinhood: "Activity Date, Process Date, Settle Date, Instrument, Description, Trans Code, Quantity, Price, Amount"
    if (has('trans code') && has('instrument')) return 'robinhood';
    // Zerodha: "Trade Date, Instrument, Trade Type, Quantity, Price, Order ID"
    if (has('trade date') && has('trade type')) return 'zerodha';
    // IBKR: contains "Trades", "Symbol", "T. Price", etc. (already-filtered)
    if (has('t. price') || has('t.price')) return 'ibkr';
    // Questrade: "Transaction Date, Settlement Date, Action, Symbol, Description, Quantity, Price, ..."
    if (has('transaction date') && has('settlement date')) return 'questrade';
    // Generic: try to fall back
    return 'generic';
  }

  function _parseRow(format, header, cols) {
    const col = (name) => {
      // Exact name first: "transaction date" also contains "action".
      let idx = header.indexOf(name);
      if (idx < 0) idx = header.findIndex((h) => h.includes(name));
      return idx >= 0 ? (cols[idx] || '').trim() : '';
    };
    const num = (s) => {
      const n = parseFloat(String(s || '').replace(/[$,\s]/g, ''));
      return Number.isFinite(n) ? n : 0;
    };

    let action, ticker, shares, price, date, fee = 0;

    if (format === 'sofi') {
      const type = col('type').toLowerCase();
      if (!/buy|sell/i.test(type)) return null;
      action = /buy/i.test(type) ? 'buy' : 'sell';
      ticker = col('symbol').toUpperCase();
      shares = num(col('quantity'));
      price = num(col('price'));
      fee = num(col('fees'));
      date = Date.parse(col('date'));
    } else if (format === 'schwab') {
      const a = col('action').toLowerCase();
      if (!/buy|sell/i.test(a)) return null;
      action = /buy/i.test(a) ? 'buy' : 'sell';
      ticker = col('symbol').toUpperCase();
      shares = num(col('quantity'));
      price = num(col('price'));
      fee = num(col('fees'));
      date = Date.parse(col('date'));
    } else if (format === 'fidelity') {
      const a = col('action').toLowerCase();
      if (!/bought|sold|buy|sell/i.test(a)) return null;
      action = /bought|buy/i.test(a) ? 'buy' : 'sell';
      ticker = col('symbol').toUpperCase();
      shares = Math.abs(num(col('quantity')));
      price = num(col('price'));
      fee = num(col('commission')) + num(col('fees'));
      date = Date.parse(col('run date'));
    } else if (format === 'robinhood') {
      const code = col('trans code').toLowerCase();
      if (code !== 'buy' && code !== 'sell') return null;
      action = code;
      ticker = col('instrument').toUpperCase();
      shares = num(col('quantity'));
      price = num(col('price'));
      fee = 0;
      date = Date.parse(col('activity date'));
    } else if (format === 'zerodha') {
      const tt = col('trade type').toLowerCase();
      if (!/buy|sell/i.test(tt)) return null;
      action = /buy/i.test(tt) ? 'buy' : 'sell';
      ticker = col('instrument').toUpperCase();
      shares = num(col('quantity'));
      price = num(col('price'));
      fee = 0;
      date = Date.parse(col('trade date'));
    } else if (format === 'questrade') {
      const a = col('action').toLowerCase();
      if (!/buy|sell/i.test(a)) return null;
      action = /buy/i.test(a) ? 'buy' : 'sell';
      ticker = col('symbol').toUpperCase();
      shares = Math.abs(num(col('quantity')));
      price = num(col('price'));
      fee = num(col('commission'));
      date = Date.parse(col('transaction date'));
    } else {
      // Generic: try to find columns by keyword
      const a = (col('action') || col('type') || col('side')).toLowerCase();
      if (!/buy|sell|bought|sold/i.test(a)) return null;
      action = /buy|bought/i.test(a) ? 'buy' : 'sell';
      ticker = (col('symbol') || col('ticker') || col('instrument')).toUpperCase();
      shares = Math.abs(num(col('quantity') || col('shares')));
      price = num(col('price'));
      fee = num(col('fee') || col('commission') || 0);
      date = Date.parse(col('date') || col('trade date') || col('activity date'));
    }

    if (!ticker || !Number.isFinite(shares) || shares <= 0 || !Number.isFinite(price) || !Number.isFinite(date)) {
      return null;
    }
    return { ticker, action, shares, price, date, fee };
  }

  /**
   * Given a list of imported trades, build FIFO round-trips (a buy
   * matched with subsequent sells until the position is flat).
   */
  function buildRoundTrips(trades) {
    const sorted = [...trades].sort((a, b) => a.date - b.date);
    const openLots = {}; // ticker -> [{ shares, price, date }]
    const rtrips = [];
    for (const t of sorted) {
      openLots[t.ticker] = openLots[t.ticker] || [];
      if (t.action === 'buy') {
        openLots[t.ticker].push({ shares: t.shares, price: t.price, date: t.date });
      } else {
        // FIFO close
        let remaining = t.shares;
        const lots = openLots[t.ticker];
        while (remaining > 0 && lots.length) {
          const lot = lots[0];
          const closed = Math.min(remaining, lot.shares);
          const cost = closed * lot.price;
          const proceeds = closed * t.price;
          // One sale can close several lots; each carries its share of the fee.
          const pl = proceeds - cost - (t.fee || 0) * (closed / t.shares);
          const plPct = cost > 0 ? pl / cost : 0;
          rtrips.push({
            ticker: t.ticker,
            openedAt: lot.date,
            closedAt: t.date,
            holdingDays: Math.max(0, (t.date - lot.date) / 86_400_000),
            shares: closed,
            openPrice: lot.price,
            closePrice: t.price,
            pl, plPct,
            wasWinner: pl > 0,
          });
          lot.shares -= closed;
          remaining -= closed;
          if (lot.shares <= 1e-9) lots.shift();
        }
      }
    }
    return rtrips;
  }

  /**
   * Compute the full behavior report from a trades list.
   */
  function computeReport(trades) {
    const rtrips = buildRoundTrips(trades);
    const closed = rtrips.length;
    const wins = rtrips.filter((r) => r.wasWinner);
    const losses = rtrips.filter((r) => !r.wasWinner);

    const winRate = closed > 0 ? wins.length / closed : 0;
    const avgWinPct = wins.length ? _mean(wins.map((r) => r.plPct)) : 0;
    const avgLossPct = losses.length ? _mean(losses.map((r) => r.plPct)) : 0;
    const expectancy = (winRate * avgWinPct) + ((1 - winRate) * avgLossPct);

    const avgHoldDaysWinners = wins.length ? _mean(wins.map((r) => r.holdingDays)) : 0;
    const avgHoldDaysLosers  = losses.length ? _mean(losses.map((r) => r.holdingDays)) : 0;

    // Disposition effect: healthy traders hold winners longer than losers.
    // Positive = you hold LOSERS longer than winners (bad — snake bit).
    // Robust ratio to avoid divide-by-zero.
    const dispositionEffect = avgHoldDaysWinners > 0
      ? (avgHoldDaysLosers - avgHoldDaysWinners) / avgHoldDaysWinners
      : 0;

    // Overtrading: monthly trade count normalized.
    const monthsSpan = _spanMonths(trades);
    const tradesPerMonth = monthsSpan > 0 ? trades.length / monthsSpan : trades.length;
    const overtradingScore = tradesPerMonth / 4; // 4 trades/month = "normal"; >2.5 = high

    // Turnover: total buys $ / avg deployed capital
    const totalBuysUsd = trades.filter((t) => t.action === 'buy').reduce((s, t) => s + t.shares * t.price, 0);
    // Rough proxy for avg deployed — sum of round-trip opens
    const avgDeployed = rtrips.length ? _mean(rtrips.map((r) => r.shares * r.openPrice)) * rtrips.length / Math.max(1, monthsSpan) * 12 : totalBuysUsd;
    const turnoverPct = avgDeployed > 0 ? totalBuysUsd / avgDeployed : 0;

    const biggestWinner = wins.reduce((best, r) => (r.pl > (best?.pl ?? -Infinity) ? r : best), null);
    const biggestLoser  = losses.reduce((worst, r) => (r.pl < (worst?.pl ?? Infinity) ? r : worst), null);
    const longestHold   = rtrips.reduce((max, r) => (r.holdingDays > (max?.holdingDays ?? -Infinity) ? r : max), null);
    const shortestHold  = rtrips.reduce((min, r) => (r.holdingDays < (min?.holdingDays ?? Infinity) ? r : min), null);
    const panicSells    = rtrips.filter((r) => r.holdingDays < 3 && !r.wasWinner);

    return {
      totalTrades: trades.length,
      buyCount: trades.filter((t) => t.action === 'buy').length,
      sellCount: trades.filter((t) => t.action === 'sell').length,
      roundTrips: rtrips,
      stats: {
        winRate, avgWinPct, avgLossPct, expectancy,
        avgHoldDaysWinners, avgHoldDaysLosers,
        dispositionEffect,
        tradesPerMonth,
        overtradingScore,
        turnoverPct,
        biggestWinner, biggestLoser,
        longestHold, shortestHold,
        panicSells: panicSells.length,
        totalPL: rtrips.reduce((s, r) => s + r.pl, 0),
      },
      insights: _generateInsights({
        winRate, dispositionEffect, avgHoldDaysWinners, avgHoldDaysLosers,
        tradesPerMonth, overtradingScore, panicSells: panicSells.length,
        biggestWinner, biggestLoser, closed,
      }),
    };
  }

  function _generateInsights(s) {
    const out = [];
    if (s.closed === 0) {
      out.push({ level: 'info', text: 'Not enough closed trades to profile yet. Upload more history or come back after you\'ve closed a few positions.' });
      return out;
    }
    // Win rate
    if (s.winRate >= 0.55) out.push({ level: 'good', text: `Your win rate is ${(s.winRate * 100).toFixed(0)}% — above average. Strong stock picking.` });
    else if (s.winRate >= 0.45) out.push({ level: 'ok', text: `Your win rate is ${(s.winRate * 100).toFixed(0)}% — roughly average. Focus on cutting losers faster.` });
    else out.push({ level: 'bad', text: `Your win rate is only ${(s.winRate * 100).toFixed(0)}%. Something is off in your entry criteria — you're being wrong more than half the time.` });

    // Disposition effect
    if (s.dispositionEffect > 0.5) {
      out.push({ level: 'bad', text: `You hold losers ${(1 + s.dispositionEffect).toFixed(1)}x longer than winners. Classic disposition effect — you're hoping losses come back but selling winners too fast. Set stop-losses.` });
    } else if (s.dispositionEffect > 0.1) {
      out.push({ level: 'ok', text: `Mild disposition tendency — losers held ${((s.avgHoldDaysLosers / Math.max(1, s.avgHoldDaysWinners)) * 100 - 100).toFixed(0)}% longer than winners.` });
    } else {
      out.push({ level: 'good', text: `Healthy exit discipline — you don't hold losers longer than winners.` });
    }

    // Overtrading
    if (s.tradesPerMonth > 15) {
      out.push({ level: 'bad', text: `You averaged ${s.tradesPerMonth.toFixed(0)} trades per month. That's overtrading — commissions and spreads add up, and your best trades likely came from patience.` });
    } else if (s.tradesPerMonth > 8) {
      out.push({ level: 'ok', text: `${s.tradesPerMonth.toFixed(0)} trades per month is active. Watch your fees and taxes.` });
    } else {
      out.push({ level: 'good', text: `${s.tradesPerMonth.toFixed(1)} trades per month — you're patient. Big edge over most retail traders.` });
    }

    // Panic sells
    if (s.panicSells > 3) {
      out.push({ level: 'bad', text: `${s.panicSells} trades closed at a loss within 3 days of buying. That's panic-selling on noise. Consider a mandatory 2-week hold rule.` });
    }

    // Big winner
    if (s.biggestWinner) {
      const days = Math.round(s.biggestWinner.holdingDays);
      out.push({ level: 'info', text: `Biggest winner: ${s.biggestWinner.ticker} for +$${s.biggestWinner.pl.toFixed(0)} over ${days} days. What did you do right there?` });
    }
    if (s.biggestLoser) {
      const days = Math.round(s.biggestLoser.holdingDays);
      out.push({ level: 'info', text: `Biggest loser: ${s.biggestLoser.ticker} for $${s.biggestLoser.pl.toFixed(0)} over ${days} days. What tipped you off (or should have)?` });
    }
    return out;
  }

  function _mean(arr) { return arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0; }

  function _spanMonths(trades) {
    if (!trades.length) return 0;
    const dates = trades.map((t) => t.date).filter(Number.isFinite);
    if (!dates.length) return 0;
    const min = Math.min(...dates), max = Math.max(...dates);
    return Math.max(1, (max - min) / (30 * 86_400_000));
  }

  /**
   * Import trades: merges CSV into existing shadow storage, dedupes
   * by (ticker + action + date + shares + price) tuple.
   */
  async function importTrades(region, newTrades) {
    const existing = await getTrades(region);
    const seen = new Set(existing.map(_tradeKey));
    const merged = [...existing];
    let added = 0;
    for (const t of newTrades) {
      const k = _tradeKey(t);
      if (!seen.has(k)) { seen.add(k); merged.push(t); added++; }
    }
    await saveTrades(region, merged);
    return { added, total: merged.length };
  }

  function _tradeKey(t) {
    return `${t.ticker}|${t.action}|${t.date}|${t.shares}|${t.price}`;
  }


  function parsePDFText(text) {
    if (!text || text.length < 50) return { trades: [], format: 'unknown', matched: [] };
    const norm = text.replace(/[ \t]+/g, ' ').replace(/\r/g, '');
    const lower = norm.toLowerCase();
    let format = 'generic';
    if (lower.includes('sofi')) format = 'sofi';
    else if (lower.includes('robinhood')) format = 'robinhood';
    else if (lower.includes('fidelity')) format = 'fidelity';
    else if (lower.includes('schwab')) format = 'schwab';
    const trades = [];
    const matched = [];
    const patterns = [
      /\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b[^\n]{0,80}?\b(bought|sold|buy|sell)\b[^\n]{0,60}?\b([A-Z]{1,5}(?:\.[A-Z]{1,3})?)\b[^\n]{0,80}?\b(\d+(?:\.\d+)?)\s*(?:shares?)?[^\n]{0,20}?[@]\s*\$?(\d+(?:\.\d+)?)/gi,
      /\b(bought|sold|buy|sell)\b[^\n]{0,40}?\b([A-Z]{1,5}(?:\.[A-Z]{1,3})?)\b[^\n]{0,60}?\b(\d+(?:\.\d+)?)\s*shares?\s*[@]\s*\$?(\d+(?:\.\d+)?)[^\n]{0,60}?\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b/gi,
    ];
    const seen = new Set();
    for (const re of patterns) {
      let m; re.lastIndex = 0;
      while ((m = re.exec(norm)) !== null) {
        let dateStr, action, ticker, shares, price;
        if (re === patterns[0]) [, dateStr, action, ticker, shares, price] = m;
        else                    [, action, ticker, shares, price, dateStr] = m;
        const dateMs = Date.parse(dateStr);
        const sharesN = parseFloat(shares);
        const priceN = parseFloat(price);
        if (!Number.isFinite(dateMs)) continue;
        if (!Number.isFinite(sharesN) || sharesN <= 0 || sharesN > 100000) continue;
        if (!Number.isFinite(priceN) || priceN <= 0 || priceN > 100000) continue;
        if (!/^[A-Z]{1,5}(\.[A-Z]{1,3})?$/.test(ticker)) continue;
        const act = /buy|bought/i.test(action) ? 'buy' : 'sell';
        const key = ticker + '|' + act + '|' + dateMs + '|' + sharesN + '|' + priceN;
        if (seen.has(key)) continue;
        seen.add(key);
        trades.push({ ticker, action: act, shares: sharesN, price: priceN, date: dateMs, fee: 0 });
        matched.push(m[0].slice(0, 100));
      }
    }
    trades.sort((a, b) => a.date - b.date);
    return { trades, format, matched };
  }

  window.ShadowAccount = {
    getTrades, saveTrades, clearTrades,
    parseCSV, parsePDFText, buildRoundTrips, computeReport, importTrades,
  };
})();
