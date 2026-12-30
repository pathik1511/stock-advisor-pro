/**
 * Shadow view — upload broker CSV, view your behavior report.
 * Renders three sections: upload zone, stats grid, insights list.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  async function render(root) {
    const region = window.UI?.getRegion?.() || { key: 'US', currencySymbol: '$' };
    const trades = await window.ShadowAccount.getTrades(region.key);
    const hasData = trades.length > 0;
    const report = hasData ? window.ShadowAccount.computeReport(trades) : null;

    root.innerHTML = viewHtml(report, region, hasData, trades.length);
    bindEvents(root, region);
  }

  function viewHtml(report, region, hasData, tradeCount) {
    const sym = region.currencySymbol;
    if (!hasData) {
      return uploadZoneHtml();
    }
    const s = report.stats;
    const fmtMoney = (v) => `${sym}${Math.round(v).toLocaleString()}`;
    const fmtPct = (v) => `${(v * 100).toFixed(1)}%`;

    return `
      <section class="mini-hero">
        <div>
          <div class="mh-label">Shadow account behavior report</div>
          <div class="mh-value gradient">${tradeCount} trades analyzed</div>
          <div class="mh-change ${s.totalPL >= 0 ? 'up' : 'down'}">
            <span>Total realized P&L: ${s.totalPL >= 0 ? '+' : ''}${fmtMoney(s.totalPL)}</span>
          </div>
        </div>
        <div class="mh-stats">
          <div class="mh-stat"><div class="l">Win rate</div><div class="v">${fmtPct(s.winRate)}</div></div>
          <div class="mh-stat"><div class="l">Round trips</div><div class="v">${report.roundTrips.length}</div></div>
          <div class="mh-stat"><div class="l">Avg trades/mo</div><div class="v">${s.tradesPerMonth.toFixed(1)}</div></div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head">
          <div>
            <h2>What your trades say about you</h2>
            <div class="sub">Behavioral insights extracted from your trading pattern.</div>
          </div>
          <button class="btn ghost" id="sh-reupload">Re-upload / add more</button>
        </div>
        <div id="sh-insights"></div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <div class="section-head"><div><h2>Numbers behind the story</h2></div></div>
        <div class="grid g-4" id="sh-numbers"></div>
      </section>

      <section class="card">
        <div class="section-head"><div><h2>Round-trip history</h2><div class="sub">Each closed position, FIFO-matched.</div></div></div>
        <div id="sh-trips" style="overflow-x:auto"></div>
      </section>
    `;
  }

  function uploadZoneHtml() {
    return `
      <section class="card" style="margin-bottom:16px;text-align:center;padding:48px 24px">
        <div style="font-size:var(--fs-4);line-height:var(--lh-4);margin-bottom:16px">📊</div>
        <h2 style="margin-bottom:8px">Upload your broker trade history</h2>
        <p class="sub" style="max-width:520px;margin:0 auto 24px;line-height:1.6">
          Get a report showing exactly how much your bad habits (disposition effect,
          overtrading, panic selling) cost you. Export a CSV from your broker and
          drop it here.
        </p>
        <input type="file" id="sh-file" accept=".csv,.pdf" style="display:none" />
        <button class="btn" id="sh-upload">Choose CSV or PDF file</button>
        <div class="sub" style="margin-top:16px;font-size:var(--fs-1);line-height:var(--lh-1);max-width:520px;margin-left:auto;margin-right:auto;">
          <strong>CSV formats autodetected:</strong> Schwab, Fidelity, Robinhood, Zerodha, Questrade, IBKR.<br>
          <strong>PDF statements:</strong> SoFi and other brokers — parsed <strong style="color:var(--green-2)">100% locally on your device</strong> with regex, no data leaves your computer.<br>
          <span style="color:var(--muted)">🔒 Statements never sent to any AI or cloud service. If the local parser misses trades, you'll be asked before any fallback happens.</span>
        </div>
      </section>

      <section class="card">
        <h2>How to export from SoFi (PDF)</h2>
        <ol class="sub" style="line-height:1.7;padding-left:24px">
          <li>Open the SoFi app → Investing → your account</li>
          <li>Tap your profile icon → <strong>Statements & documents</strong></li>
          <li>Pick <strong>Trade confirmations</strong> or <strong>Monthly statements</strong></li>
          <li>Select any statement and download the PDF</li>
          <li>Come back here and upload it — parsed locally on your device</li>
        </ol>
        <div class="sub" style="margin-top:8px;font-size:var(--fs-1);line-height:var(--lh-1);padding:16px;background:var(--green-soft);border-left:3px solid var(--green);border-radius:8px">
          🔒 <strong>Privacy:</strong> All parsing runs in this app on your machine. Your statement text is never uploaded, sent, or shared with anyone. Trades stored locally are encrypted at rest via your OS keychain.
        </div>
      </section>
    `;
  }

  function bindEvents(root, region) {
    const upload = root.querySelector('#sh-upload');
    const file   = root.querySelector('#sh-file');
    if (upload && file) {
      upload.addEventListener('click', () => file.click());
      file.addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const isPdf = /\.pdf$/i.test(f.name);
        upload.disabled = true;
        const origLabel = upload.textContent;
        upload.textContent = isPdf ? 'Extracting PDF text…' : 'Parsing CSV…';
        try {
          let trades = [];
          let sourceLabel = 'CSV';
          if (isPdf) {
            const text = await extractPdfText(f);
            if (!text.trim()) throw new Error('PDF appears empty or scanned as images (no extractable text).');
            upload.textContent = 'Parsing trades locally…';
            // LOCAL PARSER — no data leaves your device
            const result = window.ShadowAccount.parsePDFText(text);
            trades = result.trades;
            sourceLabel = `PDF · ${result.format} · parsed locally`;
            if (!trades.length) {
              // Show a preview of what got extracted so we can debug format
              window._shadowLastPdfText = text;
              const preview = text.slice(0, 2000);
              const showDebug = confirm(
                'Local parser found 0 trades in this PDF.\n\n' +
                'Would you like to see a preview of the extracted text? ' +
                'It stays on your device — just helps you (or me) understand ' +
                'what format the PDF uses so we can tune the parser.\n\n' +
                'Click OK to see the preview.\nClick Cancel to try AI fallback instead.'
              );
              if (showDebug) {
                console.log('=== EXTRACTED PDF TEXT (first 2000 chars) ===');
                console.log(preview);
                console.log('=== END PREVIEW · full text at window._shadowLastPdfText ===');
                toast('Preview logged to DevTools console. Press Ctrl+Shift+I → Console to see it. Copy a few trade-looking rows and share with me to tune the parser.', 'info');
                return;
              }
              // Offer AI fallback ONLY with explicit consent showing what's at stake
              const consent = confirm(
                'Local parser couldn\'t identify trades in this PDF (format may be new/unusual).\n\n' +
                '⚠️ FALLBACK OPTION: Send the PDF text to your configured AI provider ' +
                '(Gemini / OpenAI / Anthropic) to extract trades.\n\n' +
                'PRIVACY WARNING: The AI provider will process your statement text on ' +
                'their servers. It contains sensitive financial data (tickers, shares, ' +
                'prices, dates). Only click OK if you\'re comfortable with that.\n\n' +
                'Click Cancel to skip and instead paste trades manually.'
              );
              if (!consent) {
                toast('Local parser found no trades. Try uploading a different PDF or paste trades manually.', 'info');
                return;
              }
              upload.textContent = 'Sending to AI (with your consent)…';
              const aiRes = await window.api.aiParseTradePDF({ text });
              if (!aiRes.ok) throw new Error(aiRes.error);
              trades = aiRes.trades || [];
              sourceLabel = `PDF · parsed by ${aiRes.provider} (sensitive data sent to third party per your consent)`;
              if (!trades.length) {
                toast('Neither local nor AI could identify trades in this PDF.', 'error');
                return;
              }
            }
          } else {
            const text = await f.text();
            const result = window.ShadowAccount.parseCSV(text);
            if (!result.trades.length) {
              toast(`Couldn't parse trades. Detected format: ${result.format}. ${result.errors.slice(0, 2).join(' ')}`, 'error');
              return;
            }
            trades = result.trades;
            sourceLabel = `CSV · format ${result.format}`;
          }
          const merged = await window.ShadowAccount.importTrades(region.key, trades);
          toast(`Imported ${merged.added} new trades (${sourceLabel}). Total on file: ${merged.total}.`, 'success');
          await render(root);     // this page's own element, even if you've moved on
        } catch (err) {
          console.error('[shadow] parse failed', err);
          toast('Import failed: ' + (err?.message || err), 'error');
        } finally {
          upload.disabled = false;
          upload.textContent = origLabel;
        }
      });
    }
    const reup = root.querySelector('#sh-reupload');
    if (reup) reup.addEventListener('click', async () => {
      if (!confirm('Add more trades from a new CSV?\n\nThis merges into your existing shadow trades (dupes are skipped).')) return;
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.csv';
      inp.onchange = async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const text = await f.text();
        const result = window.ShadowAccount.parseCSV(text);
        const merged = await window.ShadowAccount.importTrades(region.key, result.trades);
        toast(`Imported ${merged.added} new trades. Total: ${merged.total}.`, 'success');
        await render(root);     // this page's own element, even if you've moved on
      };
      inp.click();
    });

    renderInsights(root);
    renderNumbers(root, region);
    renderTrips(root, region);
  }

  async function renderInsights(root) {
    const box = root.querySelector('#sh-insights');
    if (!box) return;
    const region = window.UI?.getRegion?.() || { key: 'US' };
    const trades = await window.ShadowAccount.getTrades(region.key);
    if (!trades.length) return;
    const report = window.ShadowAccount.computeReport(trades);
    box.innerHTML = report.insights.map((i) => `
      <div class="sh-insight sh-${i.level}">
        <div class="sh-insight-icon">${_iconFor(i.level)}</div>
        <div class="sh-insight-text">${_esc(i.text)}</div>
      </div>
    `).join('');
  }

  async function renderNumbers(root, region) {
    const box = root.querySelector('#sh-numbers');
    if (!box) return;
    const trades = await window.ShadowAccount.getTrades(region.key);
    if (!trades.length) return;
    const s = window.ShadowAccount.computeReport(trades).stats;
    const sym = region.currencySymbol;
    const cell = (k, v, cls = '') => `<div class="stat"><div class="k">${k}</div><div class="v ${cls}">${v}</div></div>`;
    const fmtDays = (n) => (Number.isFinite(n) ? `${n.toFixed(1)} days` : '—');
    box.innerHTML = [
      cell('Win rate', `${(s.winRate * 100).toFixed(1)}%`),
      cell('Expectancy per trade', `${(s.expectancy * 100).toFixed(2)}%`, s.expectancy >= 0 ? 'pos' : 'neg'),
      cell('Avg win %', `${(s.avgWinPct * 100).toFixed(1)}%`, 'pos'),
      cell('Avg loss %', `${(s.avgLossPct * 100).toFixed(1)}%`, 'neg'),
      cell('Hold winners', fmtDays(s.avgHoldDaysWinners)),
      cell('Hold losers', fmtDays(s.avgHoldDaysLosers), s.dispositionEffect > 0.1 ? 'neg' : ''),
      cell('Trades/month', s.tradesPerMonth.toFixed(1)),
      cell('Panic sells', String(s.panicSells), s.panicSells > 0 ? 'neg' : ''),
    ].join('');
  }




  async function renderTrips(root, region) {
    const box = root.querySelector('#sh-trips');
    if (!box) return;
    const trades = await window.ShadowAccount.getTrades(region.key);
    if (!trades.length) return;
    const rtrips = window.ShadowAccount.buildRoundTrips(trades);
    if (!rtrips.length) { box.innerHTML = '<div class="empty" style="padding:24px;border:none">No round-trips yet.</div>'; return; }
    const sym = region.currencySymbol;
    const sorted = rtrips.slice().sort((a, b) => b.closedAt - a.closedAt);
    const rows = sorted.map((r) => {
      const cls = r.wasWinner ? 'pos' : 'neg';
      const openD = new Date(r.openedAt).toLocaleDateString();
      const closeD = new Date(r.closedAt).toLocaleDateString();
      return '<tr><td><strong>' + r.ticker + '</strong></td><td>' + openD +
        '</td><td>' + closeD + '</td><td>' + Math.round(r.holdingDays) + 'd</td><td>' +
        r.shares + '</td><td>' + sym + r.openPrice.toFixed(2) + '</td><td>' + sym +
        r.closePrice.toFixed(2) + '</td><td class="' + cls + '"><strong>' +
        (r.pl >= 0 ? '+' : '') + sym + r.pl.toFixed(2) + '</strong></td></tr>';
    }).join('');
    box.innerHTML = '<table><thead><tr><th>Ticker</th><th>Opened</th><th>Closed</th><th>Held</th><th>Shares</th><th>Open</th><th>Close</th><th>P&L</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function _iconFor(l) { return l === 'good' ? '✅' : l === 'ok' ? '⚖️' : l === 'bad' ? '⚠️' : 'ℹ️'; }
  function _esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  async function extractPdfText(file) {
    if (typeof pdfjsLib === 'undefined') throw new Error('PDF.js not loaded.');
    const buf = await file.arrayBuffer();
    const doc = await pdfjsLib.getDocument({ data: buf }).promise;
    const chunks = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      chunks.push(content.items.map((it) => it.str).join(' '));
    }
    return chunks.join('\n\n');
  }

  window.VIEWS.shadow = render;
})();
