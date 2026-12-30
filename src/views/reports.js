/**
 * Reports view — PDF & Excel export of the current Dashboard recommendations
 * and (if present) portfolio holdings.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  async function render(root) {
    root.innerHTML = `
      <section class="card" style="margin-bottom:16px">
        <h2>Export reports</h2>
        <div class="sub" style="margin-bottom:16px">
          Generate a professional report of the recommended portfolios (Low / Medium / High risk),
          Monte-Carlo projections, and your current holdings. Export as PDF or Excel.
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" id="r-pdf">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>
            Export PDF
          </button>
          <button class="btn success" id="r-xlsx">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>
            Export Excel
          </button>
          <button class="btn secondary" id="r-dash">Refresh Dashboard data first</button>
        </div>
      </section>

      <section class="card">
        <div class="section-head"><div><h2>What's included</h2></div></div>
        <ul style="color:var(--muted);font-size:var(--fs-2);line-height:var(--lh-2);list-style:square inside;padding-left:8px">
          <li>Investment inputs (amount, horizon, monthly contribution)</li>
          <li>Three risk-based portfolios with allocations and live prices</li>
          <li>Historical CAGR, volatility, Sharpe ratio for each portfolio</li>
          <li>Monte-Carlo projections: 5th, 50th (median) and 95th percentile outcomes</li>
          <li>Probability of loss at end of horizon</li>
          <li>Your current portfolio holdings (if any)</li>
        </ul>
      </section>
    `;

    document.getElementById('r-pdf').addEventListener('click', exportPDF);
    document.getElementById('r-xlsx').addEventListener('click', exportXLSX);
    document.getElementById('r-dash').addEventListener('click', () => navigate('dashboard'));
  }

  function ensureDashData() {
    if (!window.DASH_LATEST) {
      toast('Run the Dashboard first to populate projections.', 'error');
      return null;
    }
    return window.DASH_LATEST;
  }

  async function exportPDF() {
    const data = ensureDashData();
    if (!data) return;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'letter' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();

    // Header
    doc.setFillColor(19, 28, 47);
    doc.rect(0, 0, pageW, 70, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(20).setFont('helvetica', 'bold');
    doc.text('Stock Advisor Pro — Investment Report', 40, 40);
    doc.setFontSize(10).setFont('helvetica', 'normal');
    doc.text(new Date().toLocaleString(), 40, 58);

    let y = 100;
    doc.setTextColor(30, 30, 30);
    doc.setFontSize(12).setFont('helvetica', 'bold');
    doc.text('Investor inputs', 40, y); y += 16;
    doc.setFontSize(10).setFont('helvetica', 'normal');
    doc.text(`Investment amount: $${data.amount.toLocaleString()}`, 40, y); y += 14;
    doc.text(`Time horizon: ${data.horizon}`, 40, y); y += 14;
    doc.text(`Monthly contribution: $${data.monthly.toLocaleString()}`, 40, y); y += 20;

    for (const [key, p] of Object.entries(PORTFOLIOS)) {
      const st = data.portStats[key];
      const mc = data.mcResults[key];
      doc.setFontSize(13).setFont('helvetica', 'bold');
      doc.text(`${p.name}`, 40, y); y += 16;
      doc.setFontSize(9).setFont('helvetica', 'italic');
      doc.text(p.tag, 40, y); y += 14;
      doc.setFontSize(10).setFont('helvetica', 'normal');
      // Region-aware money formatter for the report (₹ when in India region)
      const sym = (window.UI?.getRegion?.()?.currencySymbol) || '$';
      const moneyR = (n) => sym + Math.round(n).toLocaleString();
      const money2 = (n) => sym + Number(n).toFixed(2);

      const summary = [
        ['CAGR (historical)', (st.cagr * 100).toFixed(2) + '%'],
        ['Annual volatility', (st.sigma * 100).toFixed(2) + '%'],
        ['MC median value',   moneyR(mc.median)],
        ['MC 5th percentile', moneyR(mc.p5)],
        ['MC 95th percentile',moneyR(mc.p95)],
        ['Probability of loss', (mc.probLoss * 100).toFixed(1) + '%'],
      ];
      doc.autoTable({
        startY: y,
        head: [['Metric', 'Value']],
        body: summary,
        theme: 'grid',
        headStyles: { fillColor: [76, 201, 240], textColor: 20 },
        styles: { fontSize: 9 },
        margin: { left: 40, right: 40 },
      });
      y = doc.lastAutoTable.finalY + 10;

      const rows = p.holdings.map(h => {
        const q = (data.quotes || []).find(q => q.symbol === h.ticker);
        const price = q?.regularMarketPrice;
        const alloc = data.amount * h.weight;
        const shares = price ? alloc / price : null;
        return [
          h.ticker,
          (h.weight * 100).toFixed(0) + '%',
          moneyR(alloc),
          price != null ? money2(price) : '—',
          shares != null ? shares.toFixed(2) : '—',
        ];
      });
      doc.autoTable({
        startY: y,
        head: [['Ticker', 'Weight', 'Allocation', 'Live price', 'Shares']],
        body: rows,
        theme: 'striped',
        headStyles: { fillColor: [26, 36, 64], textColor: 255 },
        styles: { fontSize: 9 },
        margin: { left: 40, right: 40 },
      });
      y = doc.lastAutoTable.finalY + 18;
      if (y > pageH - 160) { doc.addPage(); y = 60; }
    }

    // Portfolio holdings (if present)
    if (window.PORTFOLIO_LATEST?.rows?.length) {
      if (y > pageH - 160) { doc.addPage(); y = 60; }
      doc.setFontSize(13).setFont('helvetica', 'bold');
      doc.text('Your current holdings', 40, y); y += 14;
      const sym2 = (window.UI?.getRegion?.()?.currencySymbol) || '$';
      const m2 = (n) => sym2 + Number(n).toFixed(2);
      const hh = window.PORTFOLIO_LATEST.rows.map(r => [
        r.h.ticker,
        r.h.shares.toFixed(4),
        m2(r.h.cost),
        r.price != null ? m2(r.price) : '—',
        m2(r.value),
        (r.pl >= 0 ? '+' : '') + m2(r.pl),
        (r.plPct * 100).toFixed(2) + '%',
      ]);
      doc.autoTable({
        startY: y,
        head: [['Ticker', 'Shares', 'Cost basis', 'Price', 'Value', 'P&L', 'P&L %']],
        body: hh,
        theme: 'grid',
        headStyles: { fillColor: [46, 204, 113], textColor: 20 },
        styles: { fontSize: 9 },
        margin: { left: 40, right: 40 },
      });
      y = doc.lastAutoTable.finalY + 16;
    }

    // Footer disclaimer
    if (y > pageH - 80) { doc.addPage(); y = 60; }
    doc.setFontSize(8).setTextColor(120);
    const disclaimer = 'This report is for educational purposes only and does not constitute financial advice. Past performance is not indicative of future results. Markets are volatile. Consult a licensed financial advisor before investing.';
    const lines = doc.splitTextToSize(disclaimer, pageW - 80);
    doc.text(lines, 40, y);

    const pdfBytes = doc.output('arraybuffer');
    // In slices: spreading a big file into one call overflows the stack.
    const bytes = new Uint8Array(pdfBytes);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const b64 = btoa(bin);
    const r = await window.api.saveFile({
      defaultName: `StockAdvisorPro-Report-${new Date().toISOString().slice(0,10)}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      data: b64, encoding: 'base64',
    });
    if (r.ok) toast('PDF saved: ' + r.path, 'success');
  }

  async function exportXLSX() {
    const data = ensureDashData();
    if (!data) return;
    const wb = XLSX.utils.book_new();

    // Summary sheet
    const summary = [
      ['Stock Advisor Pro — Investment Report'],
      ['Generated', new Date().toLocaleString()],
      [],
      ['Investor inputs'],
      ['Amount',   data.amount],
      ['Horizon',  data.horizon],
      ['Monthly',  data.monthly],
      [],
      ['Portfolio projections'],
      ['Portfolio', 'Hist CAGR', 'Volatility', 'MC median', 'P5', 'P95', 'Prob loss'],
    ];
    for (const [key, p] of Object.entries(PORTFOLIOS)) {
      const st = data.portStats[key];
      const mc = data.mcResults[key];
      summary.push([p.name, st.cagr, st.sigma, Math.round(mc.median), Math.round(mc.p5), Math.round(mc.p95), mc.probLoss]);
    }
    const ws = XLSX.utils.aoa_to_sheet(summary);
    XLSX.utils.book_append_sheet(wb, ws, 'Summary');

    // One sheet per portfolio with holdings
    for (const [key, p] of Object.entries(PORTFOLIOS)) {
      const rows = [['Ticker', 'Weight', 'Allocation', 'Live price', 'Shares (approx)', 'Hist CAGR']];
      p.holdings.forEach((h, i) => {
        const q = (data.quotes || []).find(qq => qq.symbol === h.ticker);
        const alloc = data.amount * h.weight;
        const price = q?.regularMarketPrice;
        const shares = price ? alloc / price : '';
        rows.push([h.ticker, h.weight, alloc, price || '', shares, data.portStats[key].perTicker[i]?.cagr || '']);
      });
      const sheet = XLSX.utils.aoa_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, sheet, p.cls.toUpperCase() + '_risk');
    }

    // Portfolio holdings sheet (if any)
    if (window.PORTFOLIO_LATEST?.rows?.length) {
      const rows = [['Ticker', 'Shares', 'Cost basis', 'Current price', 'Market value', 'P&L ($)', 'P&L (%)']];
      window.PORTFOLIO_LATEST.rows.forEach(r => {
        rows.push([r.h.ticker, r.h.shares, r.h.cost, r.price ?? '', r.value, r.pl, r.plPct]);
      });
      const sheet = XLSX.utils.aoa_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, sheet, 'Your_Holdings');
    }

    const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
    const r = await window.api.saveFile({
      defaultName: `StockAdvisorPro-Report-${new Date().toISOString().slice(0,10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      data: b64, encoding: 'base64',
    });
    if (r.ok) toast('Excel saved: ' + r.path, 'success');
  }

  window.VIEWS.reports = render;
})();
