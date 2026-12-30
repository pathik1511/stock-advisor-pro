/**
 * Options Strategy Simulator
 * ----------------------------------------------------------------
 * Build a multi-leg options strategy and visualize its payoff at
 * expiration across a range of underlying prices. Helps users see:
 *   - Break-even point(s)
 *   - Maximum profit
 *   - Maximum loss
 *   - The full shape of the payoff curve (so they understand whether
 *     they're betting on a move up, down, sideways, or volatility)
 *
 * Strategy templates pre-fill the legs for common setups:
 *   Long Call          — buy 1 call (bullish, defined risk, unlimited upside)
 *   Long Put           — buy 1 put (bearish, defined risk, big upside if drop)
 *   Covered Call       — own 100 shares + sell 1 call (income on a stock you hold)
 *   Cash-Secured Put   — sell 1 put (collect premium, willing to buy at strike)
 *   Bull Call Spread   — buy lower call + sell higher call (defined-risk bullish)
 *   Bear Put Spread    — buy higher put + sell lower put (defined-risk bearish)
 *   Long Straddle      — buy call + buy put at same strike (bet on big move either way)
 *   Long Strangle      — buy OTM call + buy OTM put (cheaper straddle, needs bigger move)
 *   Iron Condor        — sell OTM call spread + sell OTM put spread (income, range-bound)
 *
 * Payoff math (at expiry, intrinsic only):
 *   Each leg contributes (per share):
 *     LONG  CALL: max(0, S − strike) − premium
 *     SHORT CALL: premium − max(0, S − strike)
 *     LONG  PUT : max(0, strike − S) − premium
 *     SHORT PUT : premium − max(0, strike − S)
 *     LONG  STK : S − costBasis        (stock leg, used for covered call)
 *     SHORT STK : costBasis − S
 *   Per leg: payoff_per_share × contracts × 100 (for option legs)
 *            payoff_per_share × shares           (for stock legs)
 *
 * "Underlying" price for the X-axis sweeps from 50% to 150% of the
 * current price (or strike-anchored if no live price is available).
 * The chart highlights the current spot with a dashed vertical line.
 * ----------------------------------------------------------------
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  const SHARES_PER_CONTRACT = 100;

  // ---------- Strategy templates ----------
  // Each template returns a fresh array of legs given (ticker, spot, atmStrike).
  const STRATEGIES = {
    long_call: {
      name: 'Long Call',
      blurb: 'You think the stock will go up. Bought a call — pay premium upfront, unlimited upside above the strike, max loss = premium paid.',
      build: (sym, spot, atm) => [
        { kind: 'option', type: 'call', side: 'long', strike: atm, premium: estimatePremium('call', atm, spot), contracts: 1 },
      ],
    },
    long_put: {
      name: 'Long Put',
      blurb: 'You think the stock will go down. Bought a put — pay premium upfront, profit accelerates as stock drops, max loss = premium paid.',
      build: (sym, spot, atm) => [
        { kind: 'option', type: 'put', side: 'long', strike: atm, premium: estimatePremium('put', atm, spot), contracts: 1 },
      ],
    },
    covered_call: {
      name: 'Covered Call',
      blurb: 'You own 100 shares already. Sell a call above current price to collect premium. Income strategy on stock you hold long-term.',
      build: (sym, spot, atm) => {
        const otmStrike = round1(spot * 1.05);
        return [
          { kind: 'stock', side: 'long', shares: 100, costBasis: spot },
          { kind: 'option', type: 'call', side: 'short', strike: otmStrike, premium: estimatePremium('call', otmStrike, spot), contracts: 1 },
        ];
      },
    },
    cash_secured_put: {
      name: 'Cash-Secured Put',
      blurb: 'You want to buy the stock cheaper. Sell a put below current price — collect premium, and if assigned you buy at the strike.',
      build: (sym, spot, atm) => {
        const otmStrike = round1(spot * 0.95);
        return [
          { kind: 'option', type: 'put', side: 'short', strike: otmStrike, premium: estimatePremium('put', otmStrike, spot), contracts: 1 },
        ];
      },
    },
    bull_call_spread: {
      name: 'Bull Call Spread',
      blurb: 'Bullish but defined-risk. Buy a call at one strike, sell a call at a higher strike — caps both your max profit and max loss.',
      build: (sym, spot, atm) => {
        const lower = atm;
        const upper = round1(atm * 1.1);
        return [
          { kind: 'option', type: 'call', side: 'long',  strike: lower, premium: estimatePremium('call', lower, spot), contracts: 1 },
          { kind: 'option', type: 'call', side: 'short', strike: upper, premium: estimatePremium('call', upper, spot), contracts: 1 },
        ];
      },
    },
    bear_put_spread: {
      name: 'Bear Put Spread',
      blurb: 'Bearish but defined-risk. Buy a higher-strike put, sell a lower-strike put — caps max profit and max loss.',
      build: (sym, spot, atm) => {
        const higher = atm;
        const lower  = round1(atm * 0.9);
        return [
          { kind: 'option', type: 'put', side: 'long',  strike: higher, premium: estimatePremium('put', higher, spot), contracts: 1 },
          { kind: 'option', type: 'put', side: 'short', strike: lower,  premium: estimatePremium('put', lower,  spot), contracts: 1 },
        ];
      },
    },
    long_straddle: {
      name: 'Long Straddle',
      blurb: 'You expect a big move but don\'t know which way (e.g. before earnings). Buy a call AND a put at the same strike.',
      build: (sym, spot, atm) => [
        { kind: 'option', type: 'call', side: 'long', strike: atm, premium: estimatePremium('call', atm, spot), contracts: 1 },
        { kind: 'option', type: 'put',  side: 'long', strike: atm, premium: estimatePremium('put',  atm, spot), contracts: 1 },
      ],
    },
    long_strangle: {
      name: 'Long Strangle',
      blurb: 'Like a straddle but cheaper — buy OTM call + OTM put. Needs a bigger move than a straddle to break even, but costs less.',
      build: (sym, spot, atm) => {
        const callStrike = round1(spot * 1.05);
        const putStrike  = round1(spot * 0.95);
        return [
          { kind: 'option', type: 'call', side: 'long', strike: callStrike, premium: estimatePremium('call', callStrike, spot), contracts: 1 },
          { kind: 'option', type: 'put',  side: 'long', strike: putStrike,  premium: estimatePremium('put',  putStrike,  spot), contracts: 1 },
        ];
      },
    },
    iron_condor: {
      name: 'Iron Condor',
      blurb: 'Range-bound income strategy. Sell an OTM call spread + sell an OTM put spread. Profits if the stock stays between the short strikes.',
      build: (sym, spot, atm) => {
        const cSellStrike = round1(spot * 1.05);
        const cBuyStrike  = round1(spot * 1.10);
        const pSellStrike = round1(spot * 0.95);
        const pBuyStrike  = round1(spot * 0.90);
        return [
          { kind: 'option', type: 'call', side: 'short', strike: cSellStrike, premium: estimatePremium('call', cSellStrike, spot), contracts: 1 },
          { kind: 'option', type: 'call', side: 'long',  strike: cBuyStrike,  premium: estimatePremium('call', cBuyStrike,  spot), contracts: 1 },
          { kind: 'option', type: 'put',  side: 'short', strike: pSellStrike, premium: estimatePremium('put',  pSellStrike, spot), contracts: 1 },
          { kind: 'option', type: 'put',  side: 'long',  strike: pBuyStrike,  premium: estimatePremium('put',  pBuyStrike,  spot), contracts: 1 },
        ];
      },
    },
  };

  function round1(x) { return Math.round(Number(x) * 2) / 2; } // nearest 0.5

  /**
   * Rough premium estimator when the user hasn't pulled a live chain.
   * Crude intrinsic + 3% of spot for time value — replaced by Yahoo's
   * lastPrice if the user uses the "Load chain" button.
   */
  function estimatePremium(type, strike, spot) {
    if (!Number.isFinite(spot) || !Number.isFinite(strike) || spot <= 0) return 1.0;
    const intrinsic = type === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
    const timeValue = spot * 0.03; // ~3% — totally a guess, user can edit
    return round1(intrinsic + timeValue);
  }

  // ---------- View state ----------
  let _legs = [];
  let _ticker = '';
  let _spot = null;
  let _strategyKey = 'long_call';

  /**
   * Expiry for the whole strategy.
   *
   * The built-in templates build legs with strike/premium/contracts but no
   * expiry — the payoff chart doesn't need one, since it plots value AT
   * expiry whenever that is. Executing does need one, so the builder carries
   * a single expiry that every leg inherits. A leg that already has its own
   * expiry (the AI path sets one per leg) keeps it.
   *
   * Defaults to the third Friday of next month — the standard monthly expiry,
   * and a sane default for a strategy you're modelling rather than scalping.
   */
  let _expiry = defaultExpiry();

  function defaultExpiry() {
    const now = new Date();
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    // Walk to the first Friday, then add two weeks for the third Friday.
    while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() + 1);
    d.setUTCDate(d.getUTCDate() + 14);
    return d.toISOString().slice(0, 10);
  }

  /** The expiry a given leg should use. */
  function legExpiry(leg) {
    return leg.expiry || _expiry;
  }

  // ---------- Render ----------
  async function render(root) {
    root.innerHTML = `
      <div class="opt-tabs">
        <button class="opt-tab active" data-opt-tab="sim">Simulator</button>
        <button class="opt-tab" data-opt-tab="chain">Chain</button>
        <button class="opt-tab" data-opt-tab="paper">Paper account</button>
      </div>
      <div id="opt-tab-sim">${viewHtml()}</div>
      <div id="opt-tab-chain" style="display:none"></div>
      <div id="opt-tab-paper" style="display:none"></div>
    `;
    // Wire tab switching
    root.querySelectorAll('.opt-tab').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const which = btn.dataset.optTab;
        root.querySelectorAll('.opt-tab').forEach((b) => b.classList.toggle('active', b === btn));
        for (const t of ['sim', 'chain', 'paper']) {
          document.getElementById('opt-tab-' + t).style.display = which === t ? 'block' : 'none';
        }
        if (which === 'paper') await window.PaperAccountView.render();
        if (which === 'chain') await renderChainTab();
      });
    });

    bindHeader();
    bindStrategyPicker();
    bindLegsTable();
    bindActions();
    bindAIWizard();
    // Default ticker = first portfolio holding's symbol if available
    let defaultTicker = 'AAPL';
    try {
      const region = window.UI?.getRegion?.()?.key || 'US';
      const pf = await window.UI.regionStoreGet('portfolio', []);
      if (Array.isArray(pf) && pf.length) defaultTicker = pf[0].ticker;
    } catch {}
    document.getElementById('os-ticker').value = defaultTicker;
    await loadSpotAndBuild(defaultTicker, 'long_call');
  }

  /** Chain tab: pick any ticker here instead of going through Technicals. */
  async function renderChainTab() {
    const root = document.getElementById('opt-tab-chain');
    const esc = window.UIDialog.esc;
    const [pf, wl] = await Promise.all([
      window.UI.regionStoreGet('portfolio', []), window.UI.regionStoreGet('watchlist', [])]);
    const quick = [...new Set([...(pf || []), ...(wl || [])].map((x) => x.ticker || x.symbol).filter(Boolean))].slice(0, 14);
    root.innerHTML = `
      <section class="card" style="margin:16px 0 16px">
        <div class="section-head">
          <div><h2>Options chain</h2><div class="sub">Type a ticker, or pick one you hold or watch.</div></div>
          <form id="oc-form" style="display:flex;gap:8px">
            <input id="oc-ticker" type="text" value="${esc(_ticker)}" placeholder="AAPL" aria-label="Ticker" style="width:130px;padding:8px 8px" />
            <button class="btn">Show options</button>
          </form>
        </div>
        ${quick.length ? `<div class="oc-quick">${quick.map((t) => `<button class="pill" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
        <div id="oc-body"></div>
      </section>`;
    const show = (t) => {
      t = (t || '').toUpperCase().trim();
      if (!t) return;
      document.getElementById('oc-ticker').value = t;
      root.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('blue', b.dataset.t === t));
      window.OptionsChainView.render(document.getElementById('oc-body'), t);
    };
    document.getElementById('oc-form').addEventListener('submit', (e) => { e.preventDefault(); show(document.getElementById('oc-ticker').value); });
    root.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => show(b.dataset.t)));
    show(_ticker || quick[0] || 'AAPL');
  }

  function viewHtml() {
    const region = window.UI?.getRegion?.() || { currencySymbol: '$', label: 'US' };
    return `
      <section class="mini-hero">
        <div>
          <div class="mh-label">Options strategy simulator</div>
          <div class="mh-value" id="os-strat-title">Long Call</div>
          <div class="mh-change" id="os-strat-blurb"><span>Bullish bet with defined risk and unlimited upside.</span></div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">Net cost</div><div class="v" id="os-net">${region.currencySymbol}0</div></div>
          <div class="mh-stat"><div class="l">Max profit</div><div class="v" id="os-maxprofit">—</div></div>
          <div class="mh-stat"><div class="l">Max loss</div><div class="v" id="os-maxloss">—</div></div>
        </div>
      </section>

      <!-- AI strategy wizard: beginner-friendly tap-the-button experience.
           No options jargon needed — user answers four simple questions in
           plain English, AI translates that into a real strategy with strikes
           and legs, populates the simulator. -->
      <section class="card os-ai-card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2 style="display:flex;align-items:center;gap:8px">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><path d="M12 2l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/></svg>
              Ask AI to pick a strategy
            </h2>
            <div class="sub">Don't know which strategy fits your view? Answer 4 simple questions and we'll suggest one with reasoning.</div>
          </div>
        </div>

        <div class="os-wizard-grid">
          <div class="os-q">
            <div class="os-q-label">1. What do you think will happen?</div>
            <div class="os-q-opts" data-q="direction">
              <button class="os-q-opt" data-v="up_a_lot">📈 Up a lot</button>
              <button class="os-q-opt active" data-v="up_a_bit">↗️ Up a little</button>
              <button class="os-q-opt" data-v="sideways">↔️ Stay flat</button>
              <button class="os-q-opt" data-v="down_a_bit">↘️ Down a little</button>
              <button class="os-q-opt" data-v="down_a_lot">📉 Down a lot</button>
              <button class="os-q-opt" data-v="big_move">⚡ Big move (unsure direction)</button>
            </div>
          </div>

          <div class="os-q">
            <div class="os-q-label">2. By when?</div>
            <div class="os-q-opts" data-q="timeframe">
              <button class="os-q-opt" data-v="1w">This week</button>
              <button class="os-q-opt active" data-v="1m">This month</button>
              <button class="os-q-opt" data-v="3m">1–3 months</button>
              <button class="os-q-opt" data-v="6m">3–6 months</button>
            </div>
          </div>

          <div class="os-q">
            <div class="os-q-label">3. How much can you afford to lose if you're wrong?</div>
            <div class="os-q-opts" data-q="risk">
              <button class="os-q-opt" data-v="50">~$50</button>
              <button class="os-q-opt" data-v="200">~$200</button>
              <button class="os-q-opt active" data-v="500">~$500</button>
              <button class="os-q-opt" data-v="1000">~$1,000</button>
              <button class="os-q-opt" data-v="higher">More</button>
            </div>
          </div>

          <div class="os-q">
            <div class="os-q-label">4. Do you already own 100+ shares of this stock?</div>
            <div class="os-q-opts" data-q="ownsShares">
              <button class="os-q-opt" data-v="true">Yes</button>
              <button class="os-q-opt active" data-v="false">No</button>
            </div>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:16px;flex-wrap:wrap;gap:8px">
          <span class="sub" id="os-ai-hint" style="font-size:var(--fs-1);line-height:var(--lh-1)">We'll use ${(window.api?.aiSuggestStrategy ? 'your configured AI provider' : 'rule-based logic')} to pick a strategy.</span>
          <button class="btn" id="os-ai-suggest">Suggest a strategy for me ✨</button>
        </div>

        <!-- AI response callout (hidden until first suggestion) -->
        <div id="os-ai-result" class="os-ai-result" style="display:none">
          <div class="os-ai-result-head">
            <div class="os-ai-result-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><path d="M12 2l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/></svg>
            </div>
            <div class="os-ai-result-title" id="os-ai-strategy">—</div>
            <div class="os-ai-result-provider" id="os-ai-provider"></div>
          </div>
          <div class="os-ai-result-body" id="os-ai-reasoning">—</div>
          <div class="os-ai-result-warnings" id="os-ai-warnings"></div>
          <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:8px">The strategy has been loaded into the simulator below — tweak strikes, premiums, or contracts to taste.</div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>Or pick a strategy yourself</h2>
            <div class="sub">Common option setups — click any to load its legs into the builder below.</div>
          </div>
        </div>
        <div class="os-strategy-grid" id="os-strategy-grid">
          ${Object.entries(STRATEGIES).map(([key, s]) => `
            <button class="os-strat-card" data-strat="${key}">
              <div class="os-strat-name">${s.name}</div>
              <div class="os-strat-blurb">${s.blurb}</div>
            </button>
          `).join('')}
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>2. Configure</h2>
            <div class="sub">Pick the underlying, then tweak strikes / premiums / contracts on each leg.</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <label class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">Ticker</label>
            <input id="os-ticker" type="text" placeholder="AAPL" style="width:140px;padding:8px 8px" />
            <button class="btn ghost" id="os-load">Load spot price</button>
            <span class="sub" id="os-spot-display">Spot: —</span>
            <label class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-left:8px">Expiry</label>
            <select id="os-expiry" style="width:190px;padding:8px 8px"></select>
          </div>
        </div>
        <div id="os-legs-wrap" style="overflow-x:auto">
          <table class="os-legs-table">
            <thead>
              <tr>
                <th>Leg</th><th>Side</th><th>Type</th><th>Strike</th>
                <th>Premium/sh</th><th>Contracts</th><th>Live quote</th><th></th>
              </tr>
            </thead>
            <tbody id="os-legs-body"></tbody>
          </table>
        </div>
        <div style="margin-top:16px;display:flex;gap:8px">
          <button class="btn ghost" id="os-add-leg">+ Add leg</button>
          <button class="btn ghost" id="os-add-stock">+ Add 100 shares</button>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>3. Profit and loss</h2>
            <div class="sub" id="os-payoff-sub"></div>
          </div>
          <div id="os-when"></div>
        </div>
        <div class="os-be-pills" id="os-be-pills" style="margin-bottom:16px"></div>
        <div class="chart-wrap" style="height:384px"><canvas id="os-chart"></canvas></div>
        <div class="chart-explainer">
          <svg class="ce-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
          <div class="ce-body">
            <strong>How to read this:</strong> the filled curve is your profit or loss at every possible stock price on the date you pick above.
            The dashed line is the same thing on expiry day. Where a curve crosses zero is your <em>break-even</em>. Before expiry an option still holds
            time value, so the two differ. Dates before expiry assume volatility stays where it is now.
            For real-world use, add commissions/fees (typically $0.65/contract on US brokers).
          </div>
        </div>
      </section>

      <!-- 4. EXECUTE — turn the modelled legs into real paper positions -->
      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>4. Execute</h2>
            <div class="sub">
              Open every leg above in your paper account in one go, using virtual money.
              Nothing here touches a real broker or your real holdings.
            </div>
          </div>
          <button class="btn" id="os-execute" disabled>Execute in paper account</button>
        </div>
        <div class="sub" id="os-execute-msg" style="font-size:var(--fs-1);line-height:var(--lh-1);min-height:18px"></div>
      </section>
    `;
  }

  function bindHeader() {
    document.getElementById('os-load').addEventListener('click', async () => {
      const t = (document.getElementById('os-ticker').value || '').toUpperCase().trim();
      if (!t) return;
      await loadSpotAndBuild(t, _strategyKey);
    });
    document.getElementById('os-ticker').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') document.getElementById('os-load').click();
    });
  }

  function bindStrategyPicker() {
    document.querySelectorAll('.os-strat-card').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const k = btn.dataset.strat;
        document.querySelectorAll('.os-strat-card').forEach(b => b.classList.toggle('active', b === btn));
        _strategyKey = k;
        const sym = (document.getElementById('os-ticker').value || '').toUpperCase().trim();
        await loadSpotAndBuild(sym || 'AAPL', k);
      });
    });
    // Mark default active
    const def = document.querySelector(`.os-strat-card[data-strat="long_call"]`);
    if (def) def.classList.add('active');
  }

  function bindLegsTable() {
    // Delegate input + remove handling at the tbody level
    const body = document.getElementById('os-legs-body');
    body.addEventListener('input', (e) => {
      const tr = e.target.closest('tr[data-idx]');
      if (!tr) return;
      const idx = parseInt(tr.dataset.idx);
      const leg = _legs[idx];
      if (!leg) return;
      const field = e.target.dataset.f;
      const v = e.target.value;
      if (field === 'side' || field === 'type') {
        leg[field] = v;
      } else if (field === 'strike' || field === 'premium' || field === 'contracts' || field === 'shares' || field === 'costBasis') {
        leg[field] = parseFloat(v) || 0;
      }
      renderPayoff();
    });
    // Once a strike, type or side is settled, refill the live premium for it.
    body.addEventListener('change', (e) => {
      const leg = _legs[parseInt(e.target.closest('tr[data-idx]')?.dataset.idx)];
      if (!leg || leg.kind === 'stock' || !['strike', 'type'].includes(e.target.dataset.f)) return;
      const mark = window.OptionsEngine.markOf(legContract(leg));
      if (mark != null) leg.premium = Number(mark.toFixed(2));
      renderLegsTable();
      renderPayoff();
    });
    body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rm]');
      if (!btn) return;
      const idx = parseInt(btn.dataset.rm);
      _legs.splice(idx, 1);
      renderLegsTable();
      renderPayoff();
    });
  }

  /**
   * Wires the AI strategy wizard. Each question is a row of pill buttons —
   * exactly one is "active" at any time per question. On submit, we collect
   * the active picks, call the AI (or fall back to deterministic), and apply
   * the returned strategy + legs to the simulator state.
   */
  function bindAIWizard() {
    const answers = {
      direction:   'up_a_bit',
      timeframe:   '1m',
      risk:        '500',
      ownsShares:  false,
    };

    // Pill toggle for each question — make exactly one active per row
    document.querySelectorAll('.os-q-opts').forEach((row) => {
      const q = row.dataset.q;
      row.querySelectorAll('.os-q-opt').forEach((btn) => {
        btn.addEventListener('click', () => {
          row.querySelectorAll('.os-q-opt').forEach((b) => b.classList.toggle('active', b === btn));
          const v = btn.dataset.v;
          answers[q] = (q === 'ownsShares') ? (v === 'true') : v;
        });
      });
    });

    document.getElementById('os-ai-suggest').addEventListener('click', async () => {
      const btn  = document.getElementById('os-ai-suggest');
      const orig = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner" style="width:14px;height:14px"></span> Thinking…';

      const ticker = (document.getElementById('os-ticker').value || '').toUpperCase().trim() || _ticker || 'AAPL';

      // Pull live spot first so the AI has it
      try {
        const q = await window.api.quote([ticker]);
        const price = Array.isArray(q) && q[0]?.regularMarketPrice;
        _spot = Number.isFinite(price) ? Number(price) : _spot;
      } catch {}

      // Call the IPC handler (it falls back to rule-based if no AI key)
      let res;
      try {
        res = await window.api.aiSuggestStrategy({ inputs: answers, spot: _spot, ticker });
      } catch (e) {
        res = { ok: false, error: 'Strategy lookup failed: ' + (e?.message || e) };
      }

      btn.disabled = false;
      btn.innerHTML = orig;

      if (!res || (!res.ok && !res.strategy)) {
        toast('Strategy lookup failed: ' + (res?.error || 'unknown'), 'error');
        return;
      }

      // Apply legs + render
      _ticker = ticker;
      _legs = Array.isArray(res.legs) ? res.legs : [];
      // Move the suggestion onto strikes and prices that really exist.
      await syncToChain(_legs.find((l) => l.expiry)?.expiry || _expiry);
      // The form's "Strategy name" / "Blurb" hero — we override since this is custom
      const titleEl = document.getElementById('os-strat-title');
      const blurbEl = document.getElementById('os-strat-blurb');
      if (titleEl) titleEl.textContent = res.strategy || 'Custom strategy';
      if (blurbEl) blurbEl.innerHTML = `<span>${(res.reasoning || '').split('.')[0]}.</span>`;
      // Clear "active" highlight on strategy cards since the AI picked something custom
      document.querySelectorAll('.os-strat-card').forEach((b) => b.classList.remove('active'));

      // Show the AI result callout
      const resultEl = document.getElementById('os-ai-result');
      const stratEl  = document.getElementById('os-ai-strategy');
      const reasonEl = document.getElementById('os-ai-reasoning');
      const warnEl   = document.getElementById('os-ai-warnings');
      const provEl   = document.getElementById('os-ai-provider');
      if (resultEl) resultEl.style.display = 'block';
      if (stratEl)  stratEl.textContent = res.strategy || 'Strategy';
      if (reasonEl) reasonEl.textContent = res.reasoning || '';
      if (warnEl) {
        const w = Array.isArray(res.warnings) ? res.warnings : [];
        warnEl.innerHTML = w.length ? `<strong>Heads-up:</strong><ul>${w.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '';
      }
      if (provEl) {
        if (res.usedFallback) {
          provEl.textContent = res.error ? `via rule-based fallback · ${res.error.slice(0, 60)}` : 'via rule-based fallback';
          provEl.className = 'os-ai-result-provider fallback';
        } else {
          provEl.textContent = res.provider ? `via ${res.provider}` : '';
          provEl.className = 'os-ai-result-provider';
        }
      }
      // Scroll the result into view
      resultEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      // Re-render the legs table + payoff with the AI's legs
      renderLegsTable();
      renderPayoff();
    });
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function bindActions() {
    document.getElementById('os-add-leg').addEventListener('click', () => {
      const atm = _spot || 100;
      _legs.push({ kind: 'option', type: 'call', side: 'long', strike: atm, premium: estimatePremium('call', atm, _spot || atm), contracts: 1 });
      renderLegsTable();
      renderPayoff();
    });
    document.getElementById('os-add-stock').addEventListener('click', () => {
      _legs.push({ kind: 'stock', side: 'long', shares: 100, costBasis: _spot || 100 });
      renderLegsTable();
      renderPayoff();
    });

    document.getElementById('os-execute')?.addEventListener('click', openExecuteConfirm);

    fillExpiries([]);
    document.getElementById('os-expiry').addEventListener('change', async (e) => {
      _legs.forEach((l) => { delete l.expiry; });    // the picker applies to every leg
      await syncToChain(e.target.value);
      renderLegsTable();
      renderPayoff();
    });
  }

  // ---------- Live chain ----------
  // Template strikes ("5% above the price") often don't exist, and a contract
  // that doesn't exist can never be priced, closed or rolled. So every leg is
  // moved to the nearest listed strike and filled at its live price.
  let _chains = new Map();   // expiry day -> chain
  let _syncRun = 0;

  const legContract = (leg) => {
    const chain = _chains.get(legExpiry(leg));
    return chain ? window.OptionsEngine.findContract(chain, leg.type, leg.strike) : null;
  };

  function fillExpiries(expirations) {
    const sel = document.getElementById('os-expiry');
    if (!sel) return;
    const today = window.OptionsEngine.dayOf(Date.now());
    let days = expirations.map((e) => e.day).filter((d) => d >= today);
    if (!days.length) days = [_expiry];
    sel.innerHTML = days.map((d) => `<option value="${d}" ${d === _expiry ? 'selected' : ''}>${window.OptionsEngine.fmtDay(Date.parse(d))}</option>`).join('');
  }

  /** Point the builder at the listed expiry nearest `wanted` and reprice legs. */
  async function syncToChain(wanted) {
    const E = window.OptionsEngine, run = ++_syncRun, ticker = _ticker;
    const nearest = (days, d) => days.reduce((b, x) => (Math.abs(Date.parse(x) - Date.parse(d)) < Math.abs(Date.parse(b) - Date.parse(d)) ? x : b), days[0]);
    const base = await E.loadChain(ticker);
    if (run !== _syncRun) return;
    _chains = new Map();
    const today = E.dayOf(Date.now());
    const days = (base?.expirations || []).map((e) => e.day).filter((d) => d > today);
    if (!days.length) { _expiry = wanted || defaultExpiry(); fillExpiries([]); return; }

    _expiry = nearest(days, wanted || defaultExpiry());
    for (const l of _legs) if (l.expiry) l.expiry = nearest(days, l.expiry);
    const need = [...new Set([_expiry, ..._legs.filter((l) => l.kind !== 'stock').map(legExpiry)])];
    const loaded = await Promise.all(need.map((d) => E.loadChain(ticker, d)));
    if (run !== _syncRun) return;
    need.forEach((d, i) => { if (loaded[i]) _chains.set(d, loaded[i]); });

    const used = new Set();
    for (const leg of _legs) {
      if (leg.kind === 'stock') continue;
      const chain = _chains.get(legExpiry(leg));
      const ks = (chain ? (leg.type === 'put' ? chain.puts : chain.calls) : []).map((c) => Number(c.strike)).sort((a, b) => a - b);
      if (!ks.length) continue;
      let i = ks.reduce((b, k, n) => (Math.abs(k - leg.strike) < Math.abs(ks[b] - leg.strike) ? n : b), 0);
      // Two legs of a spread must not land on the same strike.
      const key = () => `${leg.type}|${legExpiry(leg)}|${ks[i]}`, step = leg.type === 'put' ? -1 : 1;
      while (used.has(key()) && ks[i + step] != null) i += step;
      used.add(key());
      leg.strike = ks[i];
      const mark = E.markOf(E.findContract(chain, leg.type, ks[i]));
      if (mark != null) leg.premium = Number(mark.toFixed(2));
    }
    fillExpiries(base.expirations.filter((e) => e.day > today));
  }

  /** Enable Execute only when there's something executable on the table. */
  function syncExecuteButton() {
    const btn = document.getElementById('os-execute');
    const msg = document.getElementById('os-execute-msg');
    if (!btn) return;

    const n = _legs.length;
    btn.disabled = !n;
    if (!msg) return;
    msg.style.color = 'var(--muted)';
    const shares = _legs.filter((l) => l.kind === 'stock').reduce((s, l) => s + Number(l.shares || 0), 0);
    msg.textContent = !n ? 'Build a strategy above first.'
      : `${n} leg${n === 1 ? '' : 's'} ready to open.` + (shares ? ` Includes ${shares} shares, held in the paper account with the options.` : '');
  }

  /**
   * Confirmation sheet listing exactly what will be opened, the net debit or
   * credit, and the modelled max loss — so the cost is visible before
   * anything is placed.
   */
  function openExecuteConfirm() {
    const legs = _legs.slice();
    if (!legs.length) return;
    const region = window.UI?.getRegion?.()?.key || 'US';
    const E = window.OptionsEngine, esc = window.UIDialog.esc;
    const usd = (v, d = 2) => (v < 0 ? '-' : '') + window.fmt.usd(Math.abs(v), d);
    const isStk = (l) => l.kind === 'stock';
    const cash = legs.reduce((s, l) => s + (l.side === 'short' ? 1 : -1)
      * (isStk(l) ? Number(l.costBasis) * Number(l.shares) : Number(l.premium) * Number(l.contracts) * SHARES_PER_CONTRACT), 0);
    const a = E.analyze(legs);
    const oneExpiry = new Set(legs.filter((l) => !isStk(l)).map(legExpiry)).size <= 1;
    const name = document.getElementById('os-strat-title')?.textContent || 'Strategy';
    const row = (l, v, c = '') => `<div><span>${l}</span><strong class="${c}">${v}</strong></div>`;

    const d = window.UIDialog.open({
      id: 'os-exec-modal', width: 620, eyebrow: 'Paper account, virtual money', title: `Open ${_ticker} ${name}`,
      body: `<div style="overflow-x:auto;margin-bottom:16px"><table>
          <thead><tr><th>Side</th><th>Leg</th><th>Expiry</th><th>Qty</th><th>Price</th></tr></thead>
          <tbody>${legs.map((l) => `<tr>
            <td><span class="pill ${l.side === 'short' ? 'red' : 'green'}">${l.side === 'short' ? 'SELL' : 'BUY'}</span></td>
            <td>${isStk(l) ? esc(_ticker) + ' shares' : `${usd(Number(l.strike))} ${l.type === 'put' ? 'Put' : 'Call'}`}</td>
            <td style="white-space:nowrap">${isStk(l) ? '—' : E.fmtDay(Date.parse(legExpiry(l)))}</td>
            <td>${isStk(l) ? l.shares : l.contracts}</td>
            <td>${usd(Number(isStk(l) ? l.costBasis : l.premium))}</td></tr>`).join('')}</tbody></table></div>
        <div class="ui-summary">
          ${row(cash >= 0 ? 'You collect' : 'You pay', usd(Math.abs(cash)))}
          ${oneExpiry ? row('Most you can make', a.maxProfit === Infinity ? 'Unlimited' : usd(a.maxProfit, 0), 'pos')
            + row('Most you can lose', a.maxLoss === -Infinity ? 'Unlimited' : usd(Math.abs(Math.min(0, a.maxLoss)), 0), 'neg') : ''}
        </div>
        <label for="os-exec-note" style="margin-top:16px;display:block">Note (optional)</label>
        <textarea id="os-exec-note" class="ui-note" rows="2" placeholder="Why this trade?"></textarea>
        <div class="aq-hint">Filled at the prices shown, with no commission. Real fills will differ.</div>
        <div class="ui-err" id="os-exec-err"></div>`,
      foot: `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="os-exec-go">Open position</button>`,
    });
    d.$('#os-exec-go').addEventListener('click', async () => {
      const go = d.$('#os-exec-go');
      go.disabled = true;
      const res = await window.PaperAccount.placeStrategy(region,
        legs.map((l) => (isStk(l) ? l : { ...l, expiry: legExpiry(l) })),
        { ticker: _ticker, strategyName: name, notes: d.$('#os-exec-note').value.trim() });
      if (!res.ok) { d.$('#os-exec-err').textContent = res.error; go.disabled = false; return; }
      d.close();
      toast(`Opened ${_ticker} ${name}. See the Paper account tab.`, 'success');
      window.refreshPaperAccount?.();
    });
  }

  async function loadSpotAndBuild(ticker, strategyKey) {
    _ticker = ticker.toUpperCase();
    _strategyKey = strategyKey;

    // Fetch live spot
    try {
      const q = await window.api.quote([_ticker]);
      const price = Array.isArray(q) && q[0]?.regularMarketPrice;
      _spot = Number.isFinite(price) ? Number(price) : null;
    } catch {
      _spot = null;
    }
    const display = document.getElementById('os-spot-display');
    const curSym = window.UI?.getRegion?.()?.currencySymbol || '$';
    if (display) display.textContent = _spot ? `Spot: ${curSym}${_spot.toFixed(2)}` : 'Spot: not found — using $100 placeholder';

    const spot = _spot || 100;
    const atm = round1(spot);
    const strat = STRATEGIES[strategyKey] || STRATEGIES.long_call;
    _legs = strat.build(_ticker, spot, atm);

    // Header
    document.getElementById('os-strat-title').textContent = strat.name;
    document.getElementById('os-strat-blurb').innerHTML = `<span>${strat.blurb}</span>`;

    renderLegsTable();
    renderPayoff();
    const mine = _legs;
    await syncToChain(_expiry);
    if (_legs !== mine) return;        // user moved on while prices loaded
    renderLegsTable();
    renderPayoff();
  }

  /** Bid/ask and IV for a leg, or a warning if that contract isn't listed. */
  function legQuote(leg) {
    const E = window.OptionsEngine, chain = _chains.get(legExpiry(leg));
    if (!chain) return '<small class="sub">—</small>';
    const c = legContract(leg);
    if (!c) return '<small style="color:var(--amber)">Not listed</small>';
    const iv = E.contractIV(c, leg.type, chain.spot, chain.day);
    const n = (v) => (Number(v) > 0 ? Number(v).toFixed(2) : '—');
    return `<small class="sub">${n(c.bid)} / ${n(c.ask)}${iv ? ` · IV ${iv.est ? '~' : ''}${(iv.iv * 100).toFixed(0)}%` : ''}</small>`;
  }

  function renderLegsTable() {
    const body = document.getElementById('os-legs-body');
    if (!body) return;
    body.innerHTML = _legs.map((leg, i) => {
      if (leg.kind === 'stock') {
        return `
          <tr data-idx="${i}">
            <td><strong>Stock</strong><br><small class="sub">${_ticker}</small></td>
            <td>
              <select data-f="side">
                <option value="long"  ${leg.side === 'long' ? 'selected' : ''}>Long</option>
                <option value="short" ${leg.side === 'short' ? 'selected' : ''}>Short</option>
              </select>
            </td>
            <td>—</td>
            <td>—</td>
            <td><input type="number" step="any" data-f="costBasis" value="${leg.costBasis}" style="width:90px" placeholder="cost/sh" /></td>
            <td><input type="number" step="1" min="0" data-f="shares" value="${leg.shares}" style="width:90px" placeholder="shares" /></td>
            <td>—</td>
            <td><button class="btn ghost btn-icon" data-rm="${i}" title="Remove">✕</button></td>
          </tr>`;
      }
      return `
        <tr data-idx="${i}">
          <td><strong>${leg.type === 'call' ? 'Call' : 'Put'}</strong></td>
          <td>
            <select data-f="side">
              <option value="long"  ${leg.side === 'long' ? 'selected' : ''}>Long</option>
              <option value="short" ${leg.side === 'short' ? 'selected' : ''}>Short</option>
            </select>
          </td>
          <td>
            <select data-f="type">
              <option value="call" ${leg.type === 'call' ? 'selected' : ''}>Call</option>
              <option value="put"  ${leg.type === 'put'  ? 'selected' : ''}>Put</option>
            </select>
          </td>
          <td><input type="number" step="any" data-f="strike"  value="${leg.strike}"   style="width:90px" /></td>
          <td><input type="number" step="any" data-f="premium" value="${leg.premium}"  style="width:90px" /></td>
          <td><input type="number" step="1" min="1" data-f="contracts" value="${leg.contracts}" style="width:70px" /></td>
          <td style="white-space:nowrap">${legQuote(leg)}</td>
          <td><button class="btn ghost btn-icon" data-rm="${i}" title="Remove">✕</button></td>
        </tr>`;
    }).join('');

    // Keep the Execute button in step with what's actually on the table.
    syncExecuteButton();
  }

  // ---------- Payoff timeframe ----------
  let _when = 'Expiry';

  /** Dates to choose from: today, expiry, and evenly spaced stops between. */
  function payoffDates(legs) {
    const E = window.OptionsEngine, now = Date.now();
    const days = legs.map((l) => l.day).filter(Boolean).sort();
    const end = days.length ? Date.parse(days[0] + 'T20:30:00Z') : now;
    const name = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const mid = end - now > 4 * 86_400_000
      ? [0.25, 0.5, 0.75].map((f) => now + f * (end - now)).map((ms) => ({ key: name(ms), label: name(ms), ms })) : [];
    return [{ key: 'Today', label: 'today', ms: now }, ...mid, { key: 'Expiry', label: E.fmtDay(end), ms: end }];
  }

  function drawWhen(when, pick) {
    const slot = document.getElementById('os-when');
    if (!slot) return;
    _when = pick.key;
    window.Timeframe.mark(slot, 'payoff', pick.key);
    slot.innerHTML = window.Timeframe.html('payoff', when.map((w) => w.key), pick.key, 'Date to value the trade on');
    window.Timeframe.bind(slot, 'payoff', (key) => { _when = key; renderPayoff(); });
  }

  /** A leg's volatility: its live quote, else whatever its premium implies. */
  function legVol(leg, spot) {
    const E = window.OptionsEngine, chain = _chains.get(legExpiry(leg));
    return E.contractIV(legContract(leg), leg.type, chain?.spot, legExpiry(leg))?.iv
      || E.impliedVol(leg.type, Number(leg.premium), spot, Number(leg.strike), E.yearsTo(legExpiry(leg))) || 0.3;
  }

  function drawGreeks(g, pick) {
    const el = document.getElementById('os-payoff-sub');
    if (!el) return;
    const usd = (v) => (v < 0 ? '-' : '+') + window.fmt.usd(Math.abs(v), 2).replace(/^-/, '');
    el.innerHTML = `On ${pick.label} at today's price: <span title="Delta: what you make if the stock rises 1">${usd(g.delta)} per $1 rise</span>
      · <span title="Theta: what one more day costs or earns you">${usd(g.theta)} per day</span>
      · <span title="Vega: what you make if implied volatility rises 1 point">${usd(g.vega)} per +1% IV</span>`;
  }

  function renderPayoff() {
    const canvas = document.getElementById('os-chart');
    if (!canvas || typeof Chart === 'undefined') return;
    const curSym = window.UI?.getRegion?.()?.currencySymbol || '$';
    const spot = _spot || 100;
    const lo = spot * 0.5, hi = spot * 1.5;
    const N = 200;
    const E = window.OptionsEngine;
    const xs = Array.from({ length: N + 1 }, (_, i) => lo + (i / N) * (hi - lo));
    const legs = _legs.map((l) => (l.kind === 'stock' ? l : { ...l, day: legExpiry(l), iv: legVol(l, spot) }));
    const when = payoffDates(legs);
    const pick = when.find((w) => w.key === _when) || when[when.length - 1];
    drawWhen(when, pick);
    // On expiry day use the exact payoff; with mixed expiries later legs still
    // hold time value, so those always go through the pricing model.
    const oneDay = new Set(legs.filter((l) => l.day).map((l) => l.day)).size <= 1;
    const atExpiry = xs.map((S) => (oneDay ? E.payoffAt(legs, S) : E.valueOn(legs, S, when[when.length - 1].ms)));
    const ys = pick.key === 'Expiry' ? atExpiry : xs.map((S) => E.valueOn(legs, S, pick.ms));
    const { maxProfit, maxLoss, breakevens: exact } = E.analyze(_legs);
    const breakevens = pick.key === 'Expiry' && oneDay ? exact : E.crossings(xs, ys);
    let net = 0;
    for (const leg of _legs) {
      if (leg.kind !== 'option') continue;
      const sign = leg.side === 'short' ? +1 : -1;
      net += sign * Number(leg.premium || 0) * Number(leg.contracts || 0) * 100;
    }
    const fmtMoney = (v) => Number.isFinite(v) ? `${v < 0 ? '-' : ''}${curSym}${Math.abs(Math.round(v)).toLocaleString()}` : '—';
    // Header tiles
    const netEl = document.getElementById('os-net');
    if (netEl) {
      netEl.textContent = (net >= 0 ? '+' : '') + fmtMoney(net);
      netEl.style.color = net >= 0 ? 'var(--green-2)' : 'var(--red-2)';
    }
    const mpEl = document.getElementById('os-maxprofit');
    const mlEl = document.getElementById('os-maxloss');
    if (mpEl) { mpEl.textContent = maxProfit === Infinity ? 'Unlimited' : fmtMoney(maxProfit); mpEl.style.color = 'var(--green-2)'; }
    if (mlEl) { mlEl.textContent = maxLoss === -Infinity ? 'Unlimited' : fmtMoney(maxLoss); mlEl.style.color = 'var(--red-2)'; }
    // Break-even pills
    const bePillsEl = document.getElementById('os-be-pills');
    if (bePillsEl) {
      bePillsEl.innerHTML = breakevens.length
        ? breakevens.map((b) => `<span class="os-be-pill">Break-even: ${curSym}${b.toFixed(2)}</span>`).join('')
        : '<span class="os-be-pill os-be-pill-empty">No break-even in this price range</span>';
    }
    drawGreeks(E.netGreeks(legs, spot, pick.ms), pick);
    // Chart
    if (canvas._chart) canvas._chart.destroy();
    const greenSeg = ys.map((y) => y >= 0 ? y : null);
    const redSeg   = ys.map((y) => y < 0 ? y : null);
    canvas._chart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: xs.map((x) => x.toFixed(2)),
        datasets: [
          { data: greenSeg, borderColor: '#00d09c', backgroundColor: 'rgba(0,208,156,0.18)', fill: { target: { value: 0 } }, tension: 0.1, pointRadius: 0, borderWidth: 2, spanGaps: false },
          { data: redSeg,   borderColor: '#ff5470', backgroundColor: 'rgba(255,84,112,0.18)', fill: { target: { value: 0 } }, tension: 0.1, pointRadius: 0, borderWidth: 2, spanGaps: false },
          { data: pick.key === 'Expiry' ? [] : atExpiry, borderColor: '#8893ae', borderDash: [4, 4], fill: false, tension: 0, pointRadius: 0, borderWidth: 1 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (it) => `${curSym}${parseFloat(it[0].label).toFixed(2)}`,
              label: (it) => `${it.datasetIndex === 2 ? 'At expiry' : 'P&L'}: ${it.parsed.y >= 0 ? '+' : ''}${fmtMoney(it.parsed.y)}`,
            },
          },
        },
        interaction: { intersect: false, mode: 'index' },
        scales: {
          x: { ticks: { color: '#aab4cf', maxTicksLimit: 10 }, grid: { color: 'rgba(255,255,255,0.05)' }, title: { display: true, text: `Stock price on ${pick.label} (now ${curSym}${spot.toFixed(2)})`, color: '#6e7a99' } },
          y: { ticks: { color: '#aab4cf' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        },
      },
    });
  }

  window.VIEWS.optionsSim = render;
})();
