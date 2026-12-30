/**
 * Agent view — multi-agent research chat. Sends the user's question
 * to three parallel LLM agents (Quant / Risk / Coach) and renders
 * their responses side-by-side.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  async function render(root) {
    const region = window.UI?.getRegion?.() || { key: 'US', currencySymbol: '$' };
    const history = await window.Agent.getHistory(region.key);
    // Off until the user opts in: notes and trades leave the machine.
    const withJournal = (await window.api.storeGet('agent.includeJournal', false)) === true;

    root.innerHTML = `
      <section class="mini-hero">
        <div>
          <div class="mh-label">Research chat</div>
          <div class="mh-value">Ask 3 specialists at once</div>
          <div class="mh-change">
            <span>📈 Quant, 🛡 Risk, and 🧭 Coach analyze your question in parallel, then synthesize.</span>
          </div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">Chats</div><div class="v">${history.length}</div></div>
          <div class="mh-stat"><div class="l">Region</div><div class="v">${region.key}</div></div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div><h2>Ask the team</h2><div class="sub">Uses your Gemini / OpenAI / Anthropic key from Settings. Sends portfolio + watchlist as context.</div></div>
          <div style="display:flex;gap:8px"><button class="btn ghost" id="ag-export">Export journal</button><button class="btn ghost" id="ag-clear">Clear chat</button></div>
        </div>
        <textarea id="ag-input" placeholder="e.g. Should I add to my NVDA position? Or: Is JEPQ still a good income play at these rates? Or: What's the risk of my portfolio being too tech-heavy?" style="width:100%;min-height:80px;padding:16px;background:var(--glass-2);border:1px solid var(--border-soft);border-radius:8px;color:var(--text);font-family:inherit;font-size:var(--fs-2);line-height:var(--lh-2);resize:vertical"></textarea>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;flex-wrap:wrap;gap:8px">
          <span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">Portfolio, watchlist, and shadow-trades stats (if any) auto-included as context.
            <label style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer"><input type="checkbox" id="ag-journal" ${withJournal ? 'checked' : ''} /> Also send my notes and trade history to the AI provider</label></span>
          <button class="btn" id="ag-ask">Ask the team</button>
        </div>
        <div id="ag-status" class="sub" style="margin-top:8px;font-size:var(--fs-1);line-height:var(--lh-1);display:none"></div>
      </section>

      <div id="ag-history"></div>
    `;

    renderHistory(root, history);
    bindEvents(root, region);
  }

  function renderHistory(root, history) {
    const box = root.querySelector('#ag-history');
    if (!box) return;
    if (!history.length) {
      box.innerHTML = `<section class="card" style="text-align:center;padding:32px 24px"><div style="font-size:var(--fs-4);line-height:var(--lh-4);margin-bottom:8px">💬</div><h3 style="margin-bottom:8px">No conversations yet</h3><p class="sub">Ask a question above and see how three specialists analyze it.</p></section>`;
      return;
    }
    // Group by conversation turn (user message + its 3 responses)
    const turns = groupTurns(history);
    box.innerHTML = turns.reverse().map(renderTurn).join('');
  }

  function groupTurns(history) {
    const turns = [];
    let cur = null;
    for (const m of history) {
      if (m.role === 'user') {
        if (cur) turns.push(cur);
        cur = { user: m, quant: null, risk: null, coach: null };
      } else if (cur) {
        cur[m.role] = m;
      }
    }
    if (cur) turns.push(cur);
    return turns;
  }

  function renderTurn(t) {
    const time = t.user?.at ? new Date(t.user.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    return `
      <section class="card ag-turn" style="margin-bottom:16px">
        <div class="ag-user"><strong>You</strong> <span class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">· ${time}</span><div class="ag-user-text">${_esc(t.user?.text || '')}</div></div>
        <div class="ag-agents-grid">
          ${agentPanel('📈 Quant',  'quant', t.quant)}
          ${agentPanel('🛡 Risk',   'risk',  t.risk)}
          ${agentPanel('🧭 Coach',  'coach', t.coach)}
        </div>
      </section>
    `;
  }

  function agentPanel(label, cls, msg) {
    return `<div class="ag-panel ag-${cls}"><div class="ag-panel-head">${label}</div><div class="ag-panel-body">${msg ? _md(msg.text) : '<span class="sub">…</span>'}</div></div>`;
  }

  function bindEvents(root, region) {
    const askBtn = root.querySelector('#ag-ask');
    const input  = root.querySelector('#ag-input');
    const status = root.querySelector('#ag-status');
    const clear  = root.querySelector('#ag-clear');

    async function doAsk() {
      const q = (input.value || '').trim();
      if (!q) { toast('Type a question first.', 'error'); return; }
      askBtn.disabled = true;
      const orig = askBtn.textContent;
      askBtn.textContent = 'Asking Quant + Risk in parallel…';
      status.style.display = 'block';
      status.textContent = 'Building context from your portfolio + watchlist…';
      try {
        const context = await window.Agent.buildContext({ journal: root.querySelector('#ag-journal').checked });
        status.textContent = 'Sending to your AI provider…';
        const now = Date.now();
        const res = await window.api.aiMultiAgent({ question: q, context });
        if (!res.ok) throw new Error(res.error);
        // Save all four messages to history
        const history = await window.Agent.getHistory(region.key);
        history.push({ id: 'u_' + now, role: 'user',  text: q,          at: now });
        history.push({ id: 'q_' + now, role: 'quant', text: res.quant,  at: Date.now(), provider: res.provider });
        history.push({ id: 'r_' + now, role: 'risk',  text: res.risk,   at: Date.now(), provider: res.provider });
        history.push({ id: 'c_' + now, role: 'coach', text: res.coach,  at: Date.now(), provider: res.provider });
        await window.Agent.saveHistory(region.key, history);
        input.value = '';
        await render(root);     // this page's own element, even if you've moved on
      } catch (err) {
        toast('Agent chat failed: ' + (err?.message || err), 'error');
      } finally {
        askBtn.disabled = false;
        askBtn.textContent = orig;
        status.style.display = 'none';
      }
    }

    root.querySelector('#ag-journal').addEventListener('change', (e) => window.api.storeSet('agent.includeJournal', e.target.checked));
    root.querySelector('#ag-export').addEventListener('click', () => window.Journal.openExport());
    if (askBtn) askBtn.addEventListener('click', doAsk);
    if (input) input.addEventListener('keydown', (e) => {
      // Cmd/Ctrl + Enter submits
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); doAsk(); }
    });
    if (clear) clear.addEventListener('click', async () => {
      if (!confirm('Clear all chat history for this region?\n\nThe cloud copy is also wiped on next sync.')) return;
      await window.Agent.clearHistory(region.key);
      await render(root);     // this page's own element, even if you've moved on
    });
  }

  // Very small markdown-ish renderer: bold, italic, code, paragraph breaks
  function _md(text) {
    if (!text) return '';
    return _esc(text)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\n\n/g, '</p><p>')
      .replace(/^/, '<p>')
      .replace(/$/, '</p>');
  }
  function _esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  window.VIEWS.agent = render;
})();
