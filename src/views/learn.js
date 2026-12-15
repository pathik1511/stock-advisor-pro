/* ==========================================================
   Stock Advisor Pro — Learn view
   Plain-English education layer for non-finance users.
   ========================================================== */
(function () {
  'use strict';

  const G = (key, text) => `<span data-glossary="${key}">${text || (window.GLOSSARY && window.GLOSSARY.get(key)?.term) || key}</span>`;

  const CHAPTERS = [
    { id: 'core',   title: 'Core Terms',          render: renderCore },
    { id: 'charts', title: 'Reading Charts',      render: renderCharts },
    { id: 'mc',     title: 'Monte Carlo & Optimizer', render: renderMC },
    { id: 'model',  title: 'Neural Model Explained', render: renderModel },
  ];

  let activeChapter = 'core';

  function renderCore() {
    return `
      <div class="learn-chapter">
        <h2>Core Terms — the vocabulary of investing</h2>
        <div class="chapter-sub">
          Everything in this app — every score, ranking, chart label — is built from these basic concepts.
          Hover any underlined term anywhere in the app for a quick definition.
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">1</span>What is a stock, really?</h3>
          <p>
            A share of stock is a tiny ownership slice of a company. If a company is split into 1 billion shares
            and you own 100, you own 0.00001% of the business — including its profits, assets, and risks.
          </p>
          <p>
            The ${G('marketcap', 'market cap')} is what the market thinks the whole company is worth right now,
            and ${G('eps', 'EPS')} is the slice of yearly profit that belongs to one share.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">2</span>Is a stock cheap or expensive?</h3>
          <p>
            "Cheap" doesn't mean low price — a $5 stock can be wildly overpriced and a $500 stock can be a bargain.
            What matters is what you're getting for that price. The standard yardsticks:
          </p>
          <ul>
            <li>${G('pe', 'P/E ratio')} — how many years of current profit you're paying for. Lower can mean cheap.</li>
            <li>${G('peg', 'PEG ratio')} — P/E adjusted for growth. Below 1.0 is often considered attractive.</li>
            <li>${G('pb', 'P/B ratio')} — price vs the company's accounting net worth.</li>
            <li>${G('dividendyield', 'Dividend yield')} — the cash payout you receive just for holding the stock.</li>
          </ul>
          <div class="callout">
            <strong>Reality check:</strong> these ratios tell you the market's expectations, not the future.
            A high P/E means people <em>expect</em> growth; if it doesn't show up, the stock can fall hard.
          </div>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">3</span>How risky is a stock?</h3>
          <p>
            Two stocks can have the same expected return but very different rides. The most useful risk numbers:
          </p>
          <ul>
            <li>${G('beta', 'Beta')} — how much the stock moves relative to the overall market.</li>
            <li>${G('volatility', 'Volatility')} — the size of typical swings, expressed as an annual percentage.</li>
            <li>${G('drawdown', 'Max drawdown')} — the worst peak-to-trough loss the stock has ever inflicted.</li>
            <li>${G('debtequity', 'Debt-to-Equity')} — how much the company has borrowed; high leverage amplifies both gains and losses.</li>
          </ul>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">4</span>How do you compare two investments?</h3>
          <p>
            "Which made more money?" is the wrong question. The right question is
            "which delivered more return per unit of risk taken?" That's exactly what the
            ${G('sharpe', 'Sharpe ratio')} measures.
          </p>
          <div class="formula">Sharpe = (return − risk-free rate) ÷ volatility</div>
          <div class="metric-grid">
            <div class="metric-cell"><div class="label">Sharpe &lt; 0.5</div><div class="value">Mediocre</div></div>
            <div class="metric-cell"><div class="label">0.5 - 1.0</div><div class="value">Decent</div></div>
            <div class="metric-cell"><div class="label">1.0 - 2.0</div><div class="value">Good</div></div>
            <div class="metric-cell"><div class="label">&gt; 2.0</div><div class="value">Excellent</div></div>
          </div>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">5</span>Why hold more than one stock?</h3>
          <p>
            ${G('diversification', 'Diversification')} works because not all stocks move together — when tech falls,
            energy might rise. The ${G('correlation', 'correlation')} between two stocks tells you how much they move in sync.
            Combining low-correlation assets reduces overall portfolio volatility <em>without</em> reducing expected return.
            That's the closest thing to a free lunch that finance offers.
          </p>
          <div class="callout good">
            <strong>Rule of thumb:</strong> 20-30 stocks across at least 6-8 sectors removes most single-stock risk.
            Beyond ~30, you're mostly just adding bookkeeping.
          </div>
        </div>
      </div>
    `;
  }

  function renderCharts() {
    return `
      <div class="learn-chapter">
        <h2>Reading Charts — what the squiggles actually mean</h2>
        <div class="chapter-sub">
          Open the Technicals view and you'll see candles, moving averages, RSI, MACD. Here's what each one is telling you.
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">1</span>Candlesticks</h3>
          <p>
            A ${G('candlestick', 'candlestick')} packs four numbers into one shape: the open, high, low, and close
            of a trading period. The fat "body" is the open-to-close range; the thin "wicks" reach to the high and low.
          </p>
          <ul>
            <li><strong>Green/white</strong> body = closed higher than it opened (buyers won the day).</li>
            <li><strong>Red/black</strong> body = closed lower than it opened (sellers won).</li>
            <li>Long lower wick at a low (a "hammer") = sellers tried, buyers stepped back in.</li>
            <li>Long upper wick at a high (a "shooting star") = buyers tried, sellers swatted them down.</li>
          </ul>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">2</span>Moving averages: ${G('sma', 'SMA')} and ${G('ema', 'EMA')}</h3>
          <p>
            A moving average is just the average of the last N closing prices, replotted each day.
            It strips out the daily noise so you can see the trend underneath.
          </p>
          <p>
            The ${G('sma', 'SMA')} (simple) weights every day equally. The ${G('ema', 'EMA')} (exponential) weights
            recent days more heavily, so it turns sooner. Day traders prefer EMAs; long-term investors prefer SMAs.
          </p>
          <div class="callout">
            <strong>Golden cross:</strong> 50-day SMA crosses above the 200-day SMA → classic bullish trend signal.<br>
            <strong>Death cross:</strong> 50-day crosses below the 200-day → classic bearish signal.
          </div>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">3</span>${G('rsi', 'RSI')} — momentum oscillator</h3>
          <p>
            RSI is a 0-100 score of recent up-days vs down-days. Above 70 means the stock has rallied so hard recently
            it's "overbought" and may be due for a pullback. Below 30 means it's "oversold" and may be due for a bounce.
          </p>
          <p>
            RSI is a <em>condition</em>, not a trade signal. A strong stock can stay above 70 for weeks. Use it
            with trend, not against it.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">4</span>${G('macd', 'MACD')} — momentum shifts</h3>
          <p>
            MACD is the difference between a fast EMA and a slow EMA, plotted together with a signal line.
            When the MACD line crosses above its signal line, momentum is shifting up. When it crosses below, it's shifting down.
          </p>
          <p>
            The histogram (vertical bars) shows the gap between the two — taller bars = stronger momentum;
            shrinking bars = momentum fading even if the price hasn't turned yet.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">5</span>${G('volume', 'Volume')} — the conviction check</h3>
          <p>
            Volume is the number of shares traded. <strong>Price tells you what; volume tells you how serious people are about it.</strong>
            A breakout to new highs on heavy volume is much more reliable than the same move on thin volume —
            the second one usually fades.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">6</span>Putting it together</h3>
          <p>
            No single indicator works alone. The classic confluence:
          </p>
          <ul>
            <li>Price above the 200-day SMA (long-term uptrend) ✓</li>
            <li>RSI above 50 but below 70 (momentum, not exhaustion) ✓</li>
            <li>MACD above signal line (momentum confirmed) ✓</li>
            <li>Recent breakout on above-average volume (conviction) ✓</li>
          </ul>
          <div class="callout warn">
            <strong>None of this predicts the future.</strong> Technicals describe the current condition.
            Use them to manage risk and timing, not as a crystal ball.
          </div>
        </div>
      </div>
    `;
  }

  function renderMC() {
    return `
      <div class="learn-chapter">
        <h2>Monte Carlo & Portfolio Optimization</h2>
        <div class="chapter-sub">
          The Optimizer view runs two heavy pieces of math behind the scenes. Here's what they actually do.
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">1</span>The big idea: there's no single "future"</h3>
          <p>
            Stock prices don't have a single predictable path. They're a <em>distribution of possible futures</em>.
            Saying "AAPL will be at $250 in a year" is wrong; the right statement is "there's a 50% chance
            AAPL is between $200-$280, and a 5% chance it's below $160."
          </p>
          <p>
            ${G('montecarlo', 'Monte Carlo simulation')} is how you compute that distribution.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">2</span>How Monte Carlo works (in 4 steps)</h3>
          <ul>
            <li><strong>Step 1.</strong> Measure the stock's historical mean daily return and ${G('volatility', 'volatility')}.</li>
            <li><strong>Step 2.</strong> Generate 10,000 random future paths, each one a sequence of 252 daily returns drawn from those statistics.</li>
            <li><strong>Step 3.</strong> Each path ends at a different price. Some paths end up; some end down.</li>
            <li><strong>Step 4.</strong> Sort the 10,000 endings. The median is the typical outcome; the 5th percentile is the bad case; the 95th is the good case.</li>
          </ul>
          <div class="callout">
            <strong>Why it matters:</strong> instead of one fake "forecast," you get an honest range.
            That's what lets the app show you "5% chance you lose more than X" — a number you can plan around.
          </div>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">3</span>Portfolio optimization (${G('mpt', 'Modern Portfolio Theory')})</h3>
          <p>
            Given a list of stocks, what mix maximizes return for the risk you're willing to take?
            That's the question Markowitz solved in 1952. The answer depends on three things:
          </p>
          <ul>
            <li>Each stock's expected return.</li>
            <li>Each stock's volatility.</li>
            <li>The ${G('correlation', 'correlation')} between every pair of stocks.</li>
          </ul>
          <p>
            The math finds weights (e.g. 30% AAPL, 25% MSFT, 20% JNJ, 15% XOM, 10% TLT) that minimize portfolio
            volatility for a given target return — or maximize the ${G('sharpe', 'Sharpe ratio')}.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">4</span>The ${G('efficientfrontier', 'efficient frontier')}</h3>
          <p>
            Plot every possible weighting of your stocks with risk on the X-axis and return on the Y-axis.
            You get a cloud of dots. The upper edge of that cloud is the efficient frontier — the set of portfolios
            where you cannot get more return without taking more risk, and you cannot reduce risk without giving up return.
          </p>
          <p>
            The Optimizer view shows you this curve and marks the <strong>max-Sharpe portfolio</strong>
            (best reward-to-risk) and the <strong>min-volatility portfolio</strong> (smoothest ride).
          </p>
          <div class="callout warn">
            <strong>Caveat:</strong> MPT assumes the future will look statistically like the past. In a regime shift
            (2008, 2020, 2022), correlations spike and "diversified" portfolios can all fall together.
            The frontier is a planning tool, not a guarantee.
          </div>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">5</span>${G('rebalance', 'Rebalancing')}</h3>
          <p>
            Even a perfect portfolio drifts. If tech rallies and bonds fall, your 60/40 might become 70/30 —
            now you're taking more risk than you signed up for. Rebalancing means selling the winners and buying
            the losers to restore your targets. It's mechanically counter-intuitive but historically profitable
            because it forces "buy low, sell high."
          </p>
        </div>
      </div>
    `;
  }

  function renderModel() {
    return `
      <div class="learn-chapter">
        <h2>The Neural Model — how the recommendations are made</h2>
        <div class="chapter-sub">
          The Recommendations view is powered by a deep-learning model. Here's what it does, what it doesn't,
          and how to read its output honestly.
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">1</span>What the model predicts</h3>
          <p>
            For every stock in the universe, the model predicts <strong>21-day-ahead excess return</strong> —
            how much the stock is expected to return over the next month, relative to the average stock.
            It then assigns each stock to one of 4 buckets:
          </p>
          <div class="metric-grid">
            <div class="metric-cell"><div class="label">Strong Buy</div><div class="value">Top quartile</div></div>
            <div class="metric-cell"><div class="label">Buy</div><div class="value">2nd quartile</div></div>
            <div class="metric-cell"><div class="label">Hold</div><div class="value">3rd quartile</div></div>
            <div class="metric-cell"><div class="label">Avoid</div><div class="value">Bottom quartile</div></div>
          </div>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">2</span>What's inside (the architecture)</h3>
          <p>
            We use a ${G('transformer', 'PatchTST-style transformer')} — the same family of model behind ChatGPT,
            adapted for time-series. For each stock, the model gets two streams of input:
          </p>
          <ul>
            <li><strong>Price stream:</strong> 12 channels per day for the last several months — close, volume, return, ${G('rsi', 'RSI')}, ${G('macd', 'MACD')}, ${G('bollinger', 'Bollinger')} position, etc.</li>
            <li><strong>Tabular features:</strong> 57 fundamental and cross-sectional features per stock — ${G('pe', 'P/E')}, ${G('peg', 'PEG')}, ${G('roe', 'ROE')}, sector relative strength, momentum ranks, etc.</li>
          </ul>
          <p>
            The model splits the price history into 14-day "patches" and uses self-attention to learn which patches
            of history matter for predicting the next 21 days.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">3</span>How we know if it actually works</h3>
          <p>
            ${G('accuracy', 'Accuracy')} alone is misleading for stock prediction — random guessing gets you 25% on a 4-class problem,
            and the theoretical ceiling for monthly equity returns is around 30-33% because returns are mostly noise.
            So we look at three quant-industry metrics instead:
          </p>
          <div class="metric-grid">
            <div class="metric-cell"><div class="label">${G('ic', 'IC')}</div><div class="value">&gt; 0.03 = real edge</div></div>
            <div class="metric-cell"><div class="label">${G('topdecile', 'Top-decile precision')}</div><div class="value">&gt; 0.30 = useful</div></div>
            <div class="metric-cell"><div class="label">${G('longshort', 'Long-short spread')}</div><div class="value">&gt; 0 = monetizable</div></div>
          </div>
          <p>
            ${G('ic', 'IC')} is the gold standard — it asks "did the model rank the stocks correctly?"
            even if it got the absolute return wrong. An IC of 0.03 sounds tiny but is roughly what
            top-tier hedge funds operate on.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">4</span>${G('walkforward', 'Walk-forward validation')}</h3>
          <p>
            We train the model on (say) 2010-2018, test it on 2019. Then train on 2010-2019, test on 2020. And so on.
            This mimics how the model would have actually been deployed and is the only honest way to estimate
            real-world performance. Any model that backtests great but fails walk-forward is ${G('overfitting', 'overfitting')} —
            memorizing the past, not learning structure.
          </p>
        </div>

        <div class="learn-section">
          <h3><span class="badge-num">5</span>What the model can't do</h3>
          <ul>
            <li><strong>Predict events.</strong> No model anticipates a war, a pandemic, or a CEO scandal.</li>
            <li><strong>Predict short-term moves.</strong> Daily price moves are dominated by news and order flow, not patterns.</li>
            <li><strong>Replace your judgement.</strong> The model has no idea whether you can stomach a 30% drawdown.</li>
          </ul>
          <div class="callout warn">
            <strong>How to use this app:</strong> treat the rankings as a starting list, not a final answer.
            Look at the evidence trail (multi-factor scores), check the Technicals chart, sanity-check against
            news and your own conviction. The app is a research assistant, not an oracle —
            and it's for education only, not financial advice.
          </div>
        </div>
      </div>
    `;
  }

  function render(root) {
    const tabs = CHAPTERS.map(c =>
      `<button class="learn-tab ${c.id === activeChapter ? 'active' : ''}" data-chapter="${c.id}">${c.title}</button>`
    ).join('');

    const current = CHAPTERS.find(c => c.id === activeChapter) || CHAPTERS[0];

    root.innerHTML = `
      <div class="learn-tabs">${tabs}</div>
      <div class="learn-content">${current.render()}</div>
    `;

    // Tab switching
    root.querySelectorAll('.learn-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        activeChapter = btn.dataset.chapter;
        render(root);
      });
    });
  }

  window.VIEWS = window.VIEWS || {};
  window.VIEWS.learn = render;
})();
