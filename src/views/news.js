/**
 * News view — latest headlines for a ticker or a mixed feed across the universe.
 * Simple lexical sentiment scoring on titles.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  const POSITIVE = ['beat','beats','rally','surge','upgrade','record','strong','growth','wins','positive','gain','outperform','jumps','soars','profit','bullish','raised','tops','exceed'];
  const NEGATIVE = ['miss','misses','fall','drop','downgrade','weak','loss','losses','cuts','cut','negative','decline','underperform','plunges','sinks','bearish','lowered','slump','warning'];

  function scoreTitle(t) {
    if (!t) return 0;
    const tl = t.toLowerCase();
    let s = 0;
    for (const w of POSITIVE) if (tl.includes(w)) s += 1;
    for (const w of NEGATIVE) if (tl.includes(w)) s -= 1;
    return s;
  }

  async function render(root) {
    root.innerHTML = `
      <!-- HERO -->
      <section class="mini-hero">
        <div>
          <div class="mh-label">Market news</div>
          <div class="mh-value gradient" id="n-hero-count">—</div>
          <div class="mh-change up">
            <span id="n-hero-sub">type a ticker or leave blank for trending headlines</span>
          </div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">Positive</div><div class="v pos" id="n-hero-pos">0</div></div>
          <div class="mh-stat"><div class="l">Negative</div><div class="v neg" id="n-hero-neg">0</div></div>
          <div class="mh-stat"><div class="l">Neutral</div><div class="v" id="n-hero-neu">0</div></div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
          <div style="flex:1;min-width:240px">
            <label>Ticker (leave blank for trending)</label>
            <input id="n-ticker" type="text" placeholder="e.g. AAPL, NVDA, GLD" />
          </div>
          <button class="btn" id="n-load">Load news</button>
        </div>
      </section>
      <section id="n-root"></section>
    `;
    document.getElementById('n-load').addEventListener('click', load);
    document.getElementById('n-ticker').addEventListener('keydown', e => { if (e.key === 'Enter') load(); });

    // If another view set a target ticker (e.g. Technicals "All news →" link), pre-fill it
    if (window.NEWS_TARGET) {
      document.getElementById('n-ticker').value = window.NEWS_TARGET;
      window.NEWS_TARGET = null;
    }

    await load();
  }

  async function load() {
    const sym = (document.getElementById('n-ticker').value || '').toUpperCase().trim();
    const root = document.getElementById('n-root');
    root.innerHTML = `<div class="loading"><span class="spinner"></span> Fetching headlines…</div>`;

    try {
      const region = window.UI?.getRegion?.()?.key || 'US';
      let items = [];
      if (sym) {
        items = await window.api.news(sym, { region });
      } else {
        // Aggregate across 5 random tickers from the active region's sample list
        const pool = window.UI?.getRegion?.()?.sampleTickers || UNIVERSE.map(u => u.s);
        const pick = pool.slice().sort(() => Math.random() - 0.5).slice(0, 5);
        const batches = await Promise.all(pick.map(s => window.api.news(s, { region }).catch(() => [])));
        items = batches.flat();
      }
      if (!items || !items.length) {
        root.innerHTML = `<div class="empty">No news available right now.</div>`;
        return;
      }
      // Deduplicate by title
      const seen = new Set();
      items = items.filter(x => {
        const t = (x.title || '').trim();
        if (!t || seen.has(t)) return false;
        seen.add(t); return true;
      });
      items.forEach(x => x._score = scoreTitle(x.title));
      items.sort((a, b) => {
        const ad = a.providerPublishTime?._seconds || a.providerPublishTime || 0;
        const bd = b.providerPublishTime?._seconds || b.providerPublishTime || 0;
        return bd - ad;
      });

      const posCount = items.filter(x => x._score > 0).length;
      const negCount = items.filter(x => x._score < 0).length;
      const neuCount = items.length - posCount - negCount;
      const sources = new Set(items.map(x => (x.publisher || 'Unknown').trim()).filter(Boolean));

      // Update hero (animated counters)
      const intFmt = (v) => Math.round(v).toString();
      const setNum = (id, val) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (window.UI?.animNumber) window.UI.animNumber(el, val, { formatter: intFmt, duration: 600 });
        else el.textContent = val;
      };
      setNum('n-hero-count', items.length);
      setNum('n-hero-pos', posCount);
      setNum('n-hero-neg', negCount);
      setNum('n-hero-neu', neuCount);
      const subEl = document.getElementById('n-hero-sub');
      if (subEl) {
        const srcSummary = sources.size > 0
          ? `from ${sources.size} publication${sources.size === 1 ? '' : 's'}`
          : '';
        subEl.textContent = sym
          ? `${items.length} recent stories about ${sym} ${srcSummary}`
          : `${items.length} trending stories ${srcSummary}`;
      }

      const escape = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

      // Curated brand colors for major publishers — fall back to a neutral pill otherwise
      const SOURCE_COLORS = {
        'Reuters':       '#fa6400',
        'Bloomberg':     '#000000',
        'CNBC':          '#000080',
        'MarketWatch':   '#017a40',
        'Wall Street Journal': '#1a1a1a',
        'WSJ':           '#1a1a1a',
        'Seeking Alpha': '#fa6400',
        'Benzinga':      '#ed1c24',
        'Yahoo Finance': '#7c4dff',
        'The Motley Fool': '#5a3da7',
        'Investopedia':  '#3469a3',
        'Forbes':        '#fa0000',
        'Business Insider': '#185adb',
      };
      const sourceBadge = (publisher) => {
        const p = (publisher || 'News').trim();
        return `<span class="news-source" style="--src-bg: ${SOURCE_COLORS[p] || 'var(--accent-2)'}">${escape(p)}</span>`;
      };

      // Source-diversity strip
      const topSources = Array.from(sources).slice(0, 8);
      const sourceStrip = topSources.length > 1
        ? `<div class="source-strip">
             <span class="ss-label">Sources:</span>
             ${topSources.map(s => sourceBadge(s)).join('')}
             ${sources.size > 8 ? `<span class="ss-more">+${sources.size - 8} more</span>` : ''}
           </div>`
        : '';

      root.innerHTML = `
        ${sourceStrip}
        <section class="grid news-grid" style="gap:12px">
          ${items.map((n, i) => {
            const ts = n.providerPublishTime?._seconds || n.providerPublishTime || 0;
            const when = ts ? new Date(ts * 1000).toLocaleString() : '';
            let pill = '<span class="pill">neutral</span>';
            if (n._score > 0) pill = '<span class="pill green">positive</span>';
            if (n._score < 0) pill = '<span class="pill red">negative</span>';
            const rel = Array.isArray(n.relatedTickers) ? n.relatedTickers.filter(Boolean).join(', ') : '';
            const summary = (n.summary || '').trim();
            const idx = i;
            // Only show the inline-expand button when the summary is long
            // enough to benefit from expanding. ~280 chars ≈ 4 lines at our
            // card width; shorter than that and clicking expand reveals
            // nothing new (which felt like a broken button).
            const isLongSummary = summary.length > 280;
            return `
              <div class="news-item" data-url="${escape(n.link || '')}" style="animation-delay:${i * 50}ms" role="article">
                <div class="news-headline-row">
                  ${sourceBadge(n.publisher)}
                  <div class="news-title">${escape(n.title || '')}</div>
                </div>
                ${summary
                  ? `<div class="news-summary ${isLongSummary ? 'news-summary-collapsed' : ''}" data-summary="n${idx}">${escape(summary)}</div>
                     ${isLongSummary ? `<button class="news-expand" data-expand="n${idx}" type="button">Show full summary</button>` : ''}`
                  : '<div class="news-summary news-summary-missing">No summary available — click "Read full article" below.</div>'}
                <div class="ai-summary-slot" data-ai-slot="n${idx}"></div>
                <div class="news-meta">
                  <span>${when}</span>
                  ${rel ? `<span>·</span><span style="color:var(--accent)">${escape(rel)}</span>` : ''}
                  <span style="margin-left:auto;display:inline-flex;align-items:center;gap:10px">
                    <button class="news-ai-btn" data-ai="n${idx}" data-aitext="${escape(n.title || '')}" data-aiurl="${escape(n.link || '')}" type="button" title="Get an AI-generated plain-English summary">
                      ✨ AI summary
                    </button>
                    ${pill}
                    <span class="news-readmore">Read full article →</span>
                  </span>
                </div>
              </div>`;
          }).join('')}
        </section>
      `;
      // Expand-toggle for summaries (inline; doesn't navigate)
      root.querySelectorAll('[data-expand]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          const id = btn.dataset.expand;
          const sumEl = root.querySelector(`[data-summary="${id}"]`);
          if (!sumEl) return;
          const wasCollapsed = sumEl.classList.contains('news-summary-collapsed');
          sumEl.classList.toggle('news-summary-collapsed');
          btn.textContent = wasCollapsed ? 'Show less' : 'Show full summary';
        });
      });
      // ✨ AI summary button — fetch + extract + LLM summarize
      root.querySelectorAll('[data-ai]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          e.preventDefault();
          const id   = btn.dataset.ai;
          const url  = btn.dataset.aiurl;
          const ttl  = btn.dataset.aitext;
          const slot = root.querySelector(`[data-ai-slot="${id}"]`);
          if (!slot) return;
          if (slot.dataset.loaded === '1') {
            // Toggle visibility on second click
            slot.style.display = slot.style.display === 'none' ? 'block' : 'none';
            return;
          }
          btn.disabled = true;
          const orig = btn.textContent;
          btn.textContent = '✨ Summarizing…';
          slot.style.display = 'block';
          slot.innerHTML = `<div class="ai-summary"><div class="ai-summary-loading"><span class="spinner"></span> Reading the article and writing a plain-English summary…</div></div>`;
          try {
            const res = await window.api.aiSummarizeArticle({ url, title: ttl });
            if (res?.ok && res.summary) {
              slot.innerHTML = `
                <div class="ai-summary">
                  <div class="ai-summary-head">
                    <span class="ai-summary-badge">✨ AI summary</span>
                    <span class="ai-summary-meta">${res.cached ? 'cached' : (res.provider || 'gemini')}</span>
                  </div>
                  <div class="ai-summary-body">${escape(res.summary).replace(/\n/g, '<br>')}</div>
                </div>`;
              slot.dataset.loaded = '1';
            } else {
              slot.innerHTML = `<div class="ai-summary ai-summary-error">⚠ ${escape(res?.error || 'AI summary failed')}</div>`;
            }
          } catch (err) {
            slot.innerHTML = `<div class="ai-summary ai-summary-error">⚠ ${escape(err.message || String(err))}</div>`;
          } finally {
            btn.disabled = false;
            btn.textContent = orig;
          }
        });
      });
      root.querySelectorAll('.news-item').forEach(el => {
        el.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          const u = el.dataset.url;
          if (u) window.api.openExternal(u);
        });
      });
    } catch (e) {
      root.innerHTML = `<div class="empty">Error: ${e.message || e}</div>`;
    }
  }

  window.VIEWS.news = render;
})();
