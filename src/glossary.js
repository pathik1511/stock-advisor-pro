/* ==========================================================
   Stock Advisor Pro — Glossary / Tooltip system
   ----------------------------------------------------------
   Usage in any view:
     <span data-glossary="rsi">RSI</span>
     <span data-glossary="sharpe">Sharpe ratio</span>
   Hover or click the term to see a plain-English definition.
   ========================================================== */
(function () {
  'use strict';

  const TERMS = {
    // ---------- Core valuation ----------
    iv: {
      term: 'Implied volatility (IV)',
      def: 'How big a move the option market is pricing in, as a yearly percentage. Higher IV makes every option on the stock more expensive.',
      example: 'IV of 30% means the market expects the stock to stay within roughly 30% up or down over a year. IV often jumps before earnings and falls right after.'
    },
    pe: {
      term: 'P/E ratio',
      def: 'Price-to-Earnings. The stock price divided by the company\'s annual earnings per share. It tells you how many years of current profits you\'re paying for.',
      example: 'A P/E of 25 means investors are paying $25 for every $1 of yearly profit. Lower can mean cheap; higher often means investors expect strong growth.'
    },
    peg: {
      term: 'PEG ratio',
      def: 'P/E ratio divided by expected earnings growth. It adjusts the P/E for how fast the company is growing.',
      example: 'A PEG below 1.0 is often considered attractive — you\'re paying less per unit of growth than the market average.'
    },
    pb: {
      term: 'P/B ratio',
      def: 'Price-to-Book. Stock price divided by the company\'s book value (assets minus liabilities) per share.',
      example: 'A P/B of 1.0 means the market values the company at exactly its accounting net worth. Banks and industrials are often judged by this.'
    },
    eps: {
      term: 'EPS (Earnings per Share)',
      def: 'Total profit divided by the number of shares outstanding. The slice of profit that belongs to one share.',
      example: 'If a company earns $1B and has 500M shares, EPS = $2.00.'
    },
    marketcap: {
      term: 'Market capitalization',
      def: 'Total value of all shares: price × shares outstanding. The market\'s estimate of what the whole company is worth.',
      example: 'A $200 stock with 1B shares = $200B market cap (large-cap).'
    },
    dividendyield: {
      term: 'Dividend yield',
      def: 'Annual dividend per share divided by stock price, expressed as a percent. The "interest rate" you earn just from holding the stock.',
      example: 'A $100 stock paying $3/yr in dividends has a 3% yield.'
    },
    roe: {
      term: 'ROE (Return on Equity)',
      def: 'Net profit divided by shareholder equity. Measures how efficiently management turns shareholder money into profit.',
      example: 'ROE above 15% is generally considered strong.'
    },
    debtequity: {
      term: 'Debt-to-Equity',
      def: 'Total debt divided by shareholder equity. How much the company borrows relative to what shareholders have put in.',
      example: 'Above 2.0 is usually considered highly leveraged and riskier.'
    },

    // ---------- Risk / portfolio ----------
    beta: {
      term: 'Beta',
      def: 'How much a stock moves relative to the overall market. Beta of 1 = moves with the market; 1.5 = 50% more volatile; 0.5 = half as volatile.',
      example: 'Tech stocks often have betas of 1.2-1.8. Utilities are typically 0.4-0.7.'
    },
    volatility: {
      term: 'Volatility',
      def: 'How much a stock\'s price swings around its average, usually measured as annualized standard deviation of returns. Higher = bumpier ride.',
      example: 'A 30% volatility means in any given year the stock could plausibly be up or down 30% from its mean trend.'
    },
    sharpe: {
      term: 'Sharpe ratio',
      def: 'Excess return over the risk-free rate, divided by volatility. Reward per unit of risk taken. Higher is better.',
      example: 'Above 1.0 is good, above 2.0 is excellent. The S&P 500 long-term Sharpe is around 0.5.'
    },
    drawdown: {
      term: 'Max drawdown',
      def: 'The biggest peak-to-trough loss the strategy or stock has ever experienced. Tells you the worst pain you would have endured.',
      example: 'A -40% drawdown means the strategy lost 40% from its highest point before recovering.'
    },
    var: {
      term: 'VaR (Value at Risk)',
      def: 'The most you can expect to lose on a given day with X% confidence. A standardized "worst plausible loss" estimate.',
      example: 'A 1-day 95% VaR of $5,000 means: 95% of days you\'ll lose less than $5,000; about 1 in 20 days will be worse.'
    },
    diversification: {
      term: 'Diversification',
      def: 'Spreading money across stocks/sectors that don\'t move in sync, so a bad event in one position doesn\'t sink the whole portfolio.',
      example: 'Holding 20 stocks across 8 sectors typically removes most single-stock risk.'
    },
    correlation: {
      term: 'Correlation',
      def: 'How closely two stocks move together. +1 = identical, 0 = unrelated, -1 = opposite. Low/negative correlations are what make diversification work.',
      example: 'Gold miners often have low correlation with tech, which is why people add them to portfolios.'
    },

    // ---------- Technical indicators ----------
    rsi: {
      term: 'RSI (Relative Strength Index)',
      def: 'Momentum oscillator from 0-100. Above 70 = overbought (potentially due for pullback); below 30 = oversold (potentially due for bounce).',
      example: 'A stock with RSI of 82 has rallied hard recently and may pause; RSI of 22 has been beaten down and may bounce.'
    },
    macd: {
      term: 'MACD',
      def: 'Moving Average Convergence Divergence. Difference between a short-term and long-term moving average, plotted with a signal line. Crossovers mark momentum shifts.',
      example: 'When MACD crosses above its signal line, traders read that as a bullish momentum signal.'
    },
    sma: {
      term: 'SMA (Simple Moving Average)',
      def: 'Average price over the last N days, recalculated each day. Smooths out daily noise to reveal trend.',
      example: 'A 50-day SMA above a 200-day SMA ("golden cross") is a classic bullish trend signal.'
    },
    ema: {
      term: 'EMA (Exponential Moving Average)',
      def: 'Like SMA but weights recent prices more heavily, so it reacts faster to new moves.',
      example: 'Day traders prefer EMAs because they turn sooner; long-term investors prefer SMAs because they\'re less noisy.'
    },
    bollinger: {
      term: 'Bollinger Bands',
      def: 'A moving average with bands plotted 2 standard deviations above and below it. Bands widen in volatile periods, narrow in calm ones.',
      example: 'Price touching the upper band can suggest overbought; a "band squeeze" often precedes a big move.'
    },
    candlestick: {
      term: 'Candlestick chart',
      def: 'Price chart where each "candle" shows open, high, low and close for a period. Green/white = closed up; red/black = closed down.',
      example: 'A long lower shadow ("hammer") at a low can signal that buyers stepped in and the trend may turn.'
    },
    volume: {
      term: 'Volume',
      def: 'Number of shares traded in a period. High volume on a price move = strong conviction; low volume = weak signal.',
      example: 'A breakout to new highs on heavy volume is much more reliable than the same move on thin volume.'
    },

    // ---------- Portfolio theory ----------
    montecarlo: {
      term: 'Monte Carlo simulation',
      def: 'Run thousands of random "what if" scenarios using a stock\'s historical statistics, to estimate the range of plausible future outcomes.',
      example: 'We simulate 10,000 possible 12-month paths for your portfolio to estimate the median outcome, the 5th-percentile (bad case), and 95th (good case).'
    },
    efficientfrontier: {
      term: 'Efficient frontier',
      def: 'The curve of portfolios that give the highest expected return for each level of risk. Sitting on the frontier means no other mix of these stocks would be better at the same risk.',
      example: 'If your portfolio is below the frontier, there\'s a different weighting that gives more return for the same volatility.'
    },
    mpt: {
      term: 'Modern Portfolio Theory',
      def: 'Markowitz\'s framework: pick weights across stocks so the portfolio gives the best possible return for a chosen level of risk, by exploiting the fact that uncorrelated stocks reduce overall volatility.',
      example: 'MPT is the math behind robo-advisors and "efficient frontier" charts.'
    },
    rebalance: {
      term: 'Rebalancing',
      def: 'Periodically returning your portfolio weights back to the targets. Forces you to sell what\'s gotten expensive and buy what\'s gotten cheap.',
      example: 'If your 60/40 stocks/bonds drifted to 70/30 after a rally, rebalancing trims stocks back to 60% and adds to bonds.'
    },

    // ---------- ML model ----------
    ic: {
      term: 'IC (Information Coefficient)',
      def: 'Spearman rank correlation between predicted returns and actual returns. The single most important quant metric: does the model rank stocks correctly?',
      example: 'IC of 0.03-0.05 is considered a real edge in equity prediction. IC of 0 means the model has no ranking ability.'
    },
    topdecile: {
      term: 'Top-decile precision',
      def: 'Of the top 10% of stocks the model predicted, what fraction actually ended up in the top quartile of returns. Random baseline is 25%.',
      example: 'Top-decile precision of 0.40 means 40% of the model\'s top picks actually outperformed — meaningfully better than chance.'
    },
    longshort: {
      term: 'Long-short spread',
      def: 'Average return of the model\'s top 10% picks minus average return of its bottom 10%. The actual P&L of a market-neutral portfolio built from the rankings.',
      example: 'A long-short spread of +2% per month means going long the top decile and short the bottom decile would earn 2% monthly on average.'
    },
    accuracy: {
      term: 'Accuracy',
      def: 'For a 4-class classifier (Strong Buy / Buy / Hold / Avoid), the fraction of predictions in the correct bucket. Random baseline is 25%.',
      example: 'Equity return classification has a noise ceiling around 30-33% — so an accuracy of 0.30 isn\'t failure, it\'s near the theoretical limit.'
    },
    transformer: {
      term: 'Transformer (PatchTST)',
      def: 'A neural network architecture originally from language models, adapted for time-series. It splits the price history into "patches" and uses attention to learn cross-time patterns.',
      example: 'Our model uses 14-day patches of 12 price/volume channels plus 57 fundamental features to predict 21-day-ahead returns.'
    },
    walkforward: {
      term: 'Walk-forward CV',
      def: 'Train on a window of past data, test on the next window, then slide forward. Mimics how you\'d actually deploy the model — never test on data the model could have seen.',
      example: 'We use 5 walk-forward folds with no overlap between train and validation periods.'
    },
    feature: {
      term: 'Feature',
      def: 'A single input number to the model, derived from raw data. Examples: 14-day RSI, P/E, dividend yield, debt/equity.',
      example: 'Our model uses 12 price/volume channels per day plus 57 tabular fundamentals — a total of 57 + (12 × N days) features.'
    },
    overfitting: {
      term: 'Overfitting',
      def: 'When a model memorizes training data instead of learning real patterns. Performs great on past data, terribly on new data.',
      example: 'Walk-forward validation is specifically designed to catch overfitting — if validation IC drops every fold, the model is memorizing not learning.'
    },

    // ---------- Trading basics ----------
    bid: { term: 'Bid', def: 'Highest price a buyer is currently willing to pay for a share.', example: 'Bid $99.95 means someone will buy from you at $99.95 right now.' },
    ask: { term: 'Ask', def: 'Lowest price a seller is currently willing to accept.', example: 'Ask $100.05 means you can buy immediately at $100.05.' },
    spread: { term: 'Bid-ask spread', def: 'Ask minus bid. The cost of trading instantly. Tighter spread = more liquid stock.', example: 'AAPL\'s spread is usually a penny; a thinly-traded small-cap might be 50¢ wide.' },
    short: { term: 'Short selling', def: 'Borrow shares and sell them, hoping to buy back lower. Profits when the stock falls.', example: 'Short 100 shares at $50, buy back at $40 → +$1,000 (minus fees).' },
    long: { term: 'Long position', def: 'Buying and holding shares, betting the price will go up.', example: 'A "long-only" portfolio never short-sells.' }
  };

  // ---------- Popover state ----------
  let activePopover = null;
  let activeTrigger = null;

  function closePopover() {
    if (activePopover && activePopover.parentNode) {
      activePopover.parentNode.removeChild(activePopover);
    }
    activePopover = null;
    activeTrigger = null;
  }

  function openPopover(trigger) {
    closePopover();
    const key = trigger.dataset.glossary;
    const entry = TERMS[key];
    if (!entry) return;

    const pop = document.createElement('div');
    pop.className = 'glossary-popover';
    pop.innerHTML = `
      <div class="gp-term">
        <span>${entry.term}</span>
        <button class="gp-close" aria-label="Close">×</button>
      </div>
      <div class="gp-def">${entry.def}</div>
      ${entry.example ? `<div class="gp-example">${entry.example}</div>` : ''}
      <a class="gp-learn" data-learn>Open the Learn view →</a>
    `;
    document.body.appendChild(pop);

    // Position near the trigger
    const r = trigger.getBoundingClientRect();
    const popR = pop.getBoundingClientRect();
    const margin = 8;
    let top = r.bottom + window.scrollY + margin;
    let left = r.left + window.scrollX;
    // Clamp to viewport
    if (left + popR.width > window.innerWidth - 16) {
      left = window.innerWidth - popR.width - 16;
    }
    if (left < 8) left = 8;
    // If would go off bottom, flip above
    if (r.bottom + popR.height + margin > window.innerHeight) {
      top = r.top + window.scrollY - popR.height - margin;
    }
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;

    activePopover = pop;
    activeTrigger = trigger;

    pop.querySelector('.gp-close').addEventListener('click', (e) => {
      e.stopPropagation();
      closePopover();
    });
    const learn = pop.querySelector('[data-learn]');
    if (learn) {
      learn.addEventListener('click', (e) => {
        e.stopPropagation();
        closePopover();
        if (window.navigate) window.navigate('learn');
      });
    }
  }

  // ---------- Global event delegation ----------
  // Hover (mouseenter via delegation isn't trivial — use mouseover/mouseout)
  let hoverTimer = null;
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest('[data-glossary]');
    if (!t) return;
    if (t === activeTrigger) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => openPopover(t), 220);
  });
  document.addEventListener('mouseout', (e) => {
    const t = e.target.closest('[data-glossary]');
    if (!t) return;
    clearTimeout(hoverTimer);
  });

  // Click toggles
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-glossary]');
    if (t) {
      e.preventDefault();
      e.stopPropagation();
      if (t === activeTrigger) {
        closePopover();
      } else {
        openPopover(t);
      }
      return;
    }
    // Click outside popover closes it
    if (activePopover && !e.target.closest('.glossary-popover')) {
      closePopover();
    }
  });

  // Escape closes
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePopover();
  });

  // Re-position on scroll/resize
  window.addEventListener('scroll', closePopover, true);
  window.addEventListener('resize', closePopover);

  // Expose for views
  window.GLOSSARY = {
    terms: TERMS,
    open: openPopover,
    close: closePopover,
    /** Get the definition object for a key. */
    get(key) { return TERMS[key] || null; },
    /** Quick helper to wrap text inline: GLOSSARY.tag('rsi', 'RSI') -> '<span data-glossary="rsi">RSI</span>' */
    tag(key, text) { return `<span data-glossary="${key}">${text || (TERMS[key] && TERMS[key].term) || key}</span>`; }
  };
})();
