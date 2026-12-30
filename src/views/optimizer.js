/**
 * Optimizer view — Modern Portfolio Theory.
 * Enter a set of tickers (from universe or custom), samples 4000 random portfolios
 * to plot the efficient frontier, and shows max-Sharpe + min-variance optimal weights.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  const DEFAULT_TICKERS = ['AAPL', 'MSFT', 'GOOGL', 'JPM', 'JNJ', 'KO', 'NVDA', 'AMZN'];

  async function render(root) {
    root.innerHTML = `
      <section class="card" style="margin-bottom:16px">
        <h2>Inputs</h2>
        <div class="form-row">
          <div style="grid-column:span 2">
            <label>Tickers (comma-separated, 3–15 recommended)</label>
            <input id="o-tickers" type="text" value="${DEFAULT_TICKERS.join(', ')}" />
          </div>
          <div><label>Risk-free rate (%)</label><input id="o-rf" type="number" value="4" step="0.1" /></div>
          <div><label>Samples</label>
            <select id="o-n">
              <option value="2000">2,000</option>
              <option value="4000" selected>4,000</option>
              <option value="8000">8,000</option>
            </select>
          </div>
        </div>
        <div style="margin-top:16px"><button class="btn" id="o-run">Run optimizer</button></div>
      </section>
      <section id="o-results"></section>
    `;
    document.getElementById('o-run').addEventListener('click', run);
    await run();
  }

  const TF = () => window.Timeframe;

  async function run() {
    const tickers = (document.getElementById('o-tickers').value || '')
      .split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
    const rf = (parseFloat(document.getElementById('o-rf').value) || 4) / 100;
    const n = parseInt(document.getElementById('o-n').value) || 4000;
    const root = document.getElementById('o-results');
    if (tickers.length < 2) { root.innerHTML = '<div class="empty">Enter at least 2 tickers.</div>'; return; }
    root.innerHTML = `<div class="loading"><span class="spinner"></span> Loading daily prices for ${tickers.length} tickers…</div>`;

    // Fetch historical for each ticker in parallel
    const tf = TF().current('frontier', TF().WINDOWS, '5Y');
    const from = TF().start(tf);
    const series = await Promise.all(tickers.map(t => window.dataLayer.getHistorical(t, { years: 5 })
      .then(rows => [t, Analytics.closes((rows || []).filter(r => new Date(r.date).getTime() >= from))])));
    const valid = series.filter(([, closes]) => closes.length >= 10);
    if (valid.length < 2) { root.innerHTML = `<div class="section-head"><span></span>${TF().html('frontier', TF().WINDOWS, '5Y')}</div><div class="empty">Not enough price history for these tickers in this window. Try a longer one.</div>`; TF().bind(root, 'frontier', run); return; }

    // Align by index length (truncate to min)
    const minLen = Math.min(...valid.map(v => v[1].length));
    const aligned = valid.map(([t, closes]) => [t, closes.slice(closes.length - minLen)]);
    const returns = aligned.map(([, closes]) => Analytics.logReturns(closes));
    const mu = returns.map(r => Analytics.mean(r) * 252);
    // Full daily cov matrix, annualized ×252
    const dailyCov = Analytics.covMatrix(returns);
    const cov = dailyCov.map(row => row.map(v => v * 252));

    const frontier = Analytics.efficientFrontier(mu, cov, { n, rf });

    root.innerHTML = `
      <section class="card" style="margin-bottom:16px">
        <div class="section-head"><div><h2><span data-glossary="efficientfrontier">Efficient Frontier</span></h2><div class="sub">${n.toLocaleString()} random long-only portfolios · risk-free ${fmt.pct(rf)} · powered by <span data-glossary="mpt">Modern Portfolio Theory</span></div></div>
          ${TF().html('frontier', TF().WINDOWS, '5Y', 'How much price history to learn from')}
        </div>
        ${minLen < 200 ? '<div class="aq-hint" style="margin-bottom:16px;color:var(--amber)">Under a year of prices says little about the future. Use this window to see recent behaviour, not to choose weights.</div>' : ''}
        <div class="chart-wrap" style="height:416px"><canvas id="o-chart"></canvas></div>
      </section>
      <section class="grid g-2" style="gap:16px">
        <div class="card">
          <h2>Maximum <span data-glossary="sharpe">Sharpe</span> portfolio</h2>
          <div class="grid g-2" style="margin-bottom:8px">
            <div class="stat"><div class="k">Expected return</div><div class="v">${fmt.pct(frontier.maxSharpe.r)}</div></div>
            <div class="stat"><div class="k"><span data-glossary="volatility">Volatility</span></div><div class="v">${fmt.pct(frontier.maxSharpe.s)}</div></div>
            <div class="stat"><div class="k"><span data-glossary="sharpe">Sharpe ratio</span></div><div class="v">${fmt.num(frontier.maxSharpe.sh, 2)}</div></div>
            <div class="stat"><div class="k">Tickers</div><div class="v" style="font-size:var(--fs-2);line-height:var(--lh-2)">${aligned.length}</div></div>
          </div>
          <table><thead><tr><th>Ticker</th><th>Weight</th><th></th></tr></thead><tbody>
            ${aligned.map(([t], i) => {
              const logo = window.UI ? window.UI.tickerLogo(t, 24) : '';
              return `
              <tr><td class="cell-ticker with-logo">${logo}<span class="tl-text"><strong>${t}</strong></span></td>
                  <td>${fmt.pct(frontier.maxSharpe.w[i], 2)}</td>
                  <td><div class="bar"><span style="width:${(frontier.maxSharpe.w[i]*100).toFixed(1)}%"></span></div></td>
              </tr>`;
            }).join('')}
          </tbody></table>
        </div>
        <div class="card">
          <h2>Minimum <span data-glossary="volatility">Variance</span> portfolio</h2>
          <div class="grid g-2" style="margin-bottom:8px">
            <div class="stat"><div class="k">Expected return</div><div class="v">${fmt.pct(frontier.minVariance.r)}</div></div>
            <div class="stat"><div class="k"><span data-glossary="volatility">Volatility</span></div><div class="v">${fmt.pct(frontier.minVariance.s)}</div></div>
            <div class="stat"><div class="k"><span data-glossary="sharpe">Sharpe ratio</span></div><div class="v">${fmt.num(frontier.minVariance.sh, 2)}</div></div>
            <div class="stat"><div class="k">Tickers</div><div class="v" style="font-size:var(--fs-2);line-height:var(--lh-2)">${aligned.length}</div></div>
          </div>
          <table><thead><tr><th>Ticker</th><th>Weight</th><th></th></tr></thead><tbody>
            ${aligned.map(([t], i) => {
              const logo = window.UI ? window.UI.tickerLogo(t, 24) : '';
              return `
              <tr><td class="cell-ticker with-logo">${logo}<span class="tl-text"><strong>${t}</strong></span></td>
                  <td>${fmt.pct(frontier.minVariance.w[i], 2)}</td>
                  <td><div class="bar"><span style="width:${(frontier.minVariance.w[i]*100).toFixed(1)}%"></span></div></td>
              </tr>`;
            }).join('')}
          </tbody></table>
        </div>
      </section>
    `;

    TF().bind(root, 'frontier', run);

    // Scatter with points colored by Sharpe
    const points = frontier.points.map(p => ({ x: p.s, y: p.r, sh: p.sh }));
    const maxSh = Math.max(...points.map(p => p.sh));
    const minSh = Math.min(...points.map(p => p.sh));
    const color = (sh) => {
      const t = (sh - minSh) / Math.max(1e-9, (maxSh - minSh));
      const r = Math.round(239 + (76 - 239) * t);
      const g = Math.round(68 + (201 - 68) * t);
      const b = Math.round(68 + (240 - 68) * t);
      return `rgba(${r},${g},${b},.55)`;
    };
    ChartingHelpers.scatter(document.getElementById('o-chart'), {
      datasets: [
        {
          label: 'Random portfolios',
          data: points,
          backgroundColor: points.map(p => color(p.sh)),
          pointRadius: 2.2,
        },
        {
          label: 'Max Sharpe',
          data: [{ x: frontier.maxSharpe.s, y: frontier.maxSharpe.r }],
          backgroundColor: '#ffd580', borderColor: '#f5a524', pointRadius: 8, pointStyle: 'star', borderWidth: 2,
        },
        {
          label: 'Min Variance',
          data: [{ x: frontier.minVariance.s, y: frontier.minVariance.r }],
          backgroundColor: '#6bf0a0', borderColor: '#2ecc71', pointRadius: 8, pointStyle: 'rectRot', borderWidth: 2,
        },
      ],
      options: {
        plugins: {
          tooltip: {
            callbacks: {
              label: (c) => c.dataset.label === 'Random portfolios'
                ? `σ ${fmt.pct(c.parsed.x)} · μ ${fmt.pct(c.parsed.y)}`
                : `${c.dataset.label}: σ ${fmt.pct(c.parsed.x)} · μ ${fmt.pct(c.parsed.y)}`,
            },
          },
          legend: { position: 'bottom' },
        },
        scales: {
          x: { title: { display: true, text: 'Volatility (annualized σ)', color: '#9aa6bd' }, ticks: { color: '#9aa6bd', callback: v => fmt.pct(v) }, grid: { color: 'rgba(255,255,255,.06)' } },
          y: { title: { display: true, text: 'Expected return (μ)', color: '#9aa6bd' }, ticks: { color: '#9aa6bd', callback: v => fmt.pct(v) }, grid: { color: 'rgba(255,255,255,.06)' } },
        },
      },
    });

    window.OPTIMIZER_LATEST = { tickers: aligned.map(([t]) => t), frontier };
  }

  window.VIEWS.optimizer = render;
})();
