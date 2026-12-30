/**
 * Lightweight wrappers around Chart.js so views can declare
 * charts with minimal boilerplate.
 */
(function () {
  'use strict';
  const C = {};
  const palette = {
    low:  '#00d09c',
    med:  '#ffb547',
    high: '#ff5470',
    accent: '#00d4ff',
    accent2: '#a855f7',
    grid: 'rgba(255,255,255,.06)',
    axis: '#8893ae',
    positive: '#00d09c',
    negative: '#ff5470',
  };
  C.palette = palette;

  C.baseScales = () => ({
    x: { ticks: { color: palette.axis, maxRotation: 0 }, grid: { color: palette.grid } },
    y: { ticks: { color: palette.axis }, grid: { color: palette.grid } },
  });

  // ---------- Tooltip styling presets ----------
  // Rich, dark, blurred-glass tooltip card. Use as ...spread inside plugins.tooltip.
  // Pass a `format` to customize how the y-value renders in each row.
  // Region-aware currency symbol getter — recomputes on every render so a
  // mid-session region switch flips chart tooltips without a reload.
  const _curSym = () => (window.UI?.getRegion?.()?.currencySymbol) || '$';

  C.tooltip = (format = 'currency', extraOpts = {}) => {
    const fmt = (v) => {
      if (v == null || !Number.isFinite(v)) return '—';
      const sym = _curSym();
      switch (format) {
        case 'currency':  return sym + Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        case 'currency0': return sym + Math.round(Number(v)).toLocaleString();
        case 'percent':   return (Number(v) * 100).toFixed(2) + '%';
        case 'percent1':  return (Number(v) * 100).toFixed(1) + '%';
        case 'number2':   return Number(v).toFixed(2);
        case 'number0':   return Math.round(Number(v)).toLocaleString();
        default:          return String(v);
      }
    };
    return {
      enabled: true,
      backgroundColor: 'rgba(15, 20, 36, 0.95)',
      titleColor: '#f1f4fb',
      titleFont: { weight: '700', size: 12 },
      bodyColor: '#d4dbeb',
      bodyFont: { size: 12 },
      footerColor: '#8893ae',
      footerFont: { size: 12, weight: '500' },
      padding: 10,
      cornerRadius: 10,
      borderColor: 'rgba(0, 212, 255, 0.4)',
      borderWidth: 1,
      boxPadding: 6,
      caretSize: 6,
      displayColors: true,
      callbacks: {
        label: (ctx) => {
          const lbl = ctx.dataset.label || '';
          const v = ctx.parsed?.y ?? ctx.parsed;
          return `${lbl}: ${fmt(v)}`;
        },
        ...(extraOpts.callbacks || {}),
      },
      ...extraOpts,
    };
  };

  C.destroy = (ctx) => {
    if (ctx && ctx._chart) { ctx._chart.destroy(); ctx._chart = null; }
  };

  C.line = (canvas, { labels, datasets, options = {} }) => {
    if (canvas._chart) canvas._chart.destroy();
    // Default to currency tooltips on line charts (most are price/portfolio value).
    // Views can override by passing options.plugins.tooltip explicitly.
    const defaultPlugins = {
      legend: { labels: { color: palette.axis } },
      tooltip: C.tooltip('currency'),
    };
    canvas._chart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { ...defaultPlugins, ...(options.plugins || {}) },
        scales: C.baseScales(),
        interaction: { intersect: false, mode: 'index' },
        animation: { duration: 480, easing: 'easeOutCubic' },
        ...options,
      },
    });
    return canvas._chart;
  };

  C.bar = (canvas, { labels, datasets, options = {} }) => {
    if (canvas._chart) canvas._chart.destroy();
    const defaultPlugins = {
      legend: { labels: { color: palette.axis } },
      tooltip: C.tooltip('number2'),
    };
    canvas._chart = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { ...defaultPlugins, ...(options.plugins || {}) },
        scales: C.baseScales(),
        animation: { duration: 480, easing: 'easeOutCubic' },
        ...options,
      },
    });
    return canvas._chart;
  };

  C.doughnut = (canvas, { labels, data, colors, options = {} }) => {
    if (canvas._chart) canvas._chart.destroy();
    canvas._chart = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{ data, backgroundColor: colors || undefined, borderColor: '#0f172e', borderWidth: 2 }],
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '65%',
        plugins: {
          legend: { position: 'right', labels: { color: palette.axis, boxWidth: 10 } },
          ...(options.plugins || {}),
        },
        ...options,
      },
    });
    return canvas._chart;
  };

  C.scatter = (canvas, { datasets, options = {} }) => {
    if (canvas._chart) canvas._chart.destroy();
    // Optimizer's efficient frontier: x = volatility, y = expected return — both percentages
    const defaultPlugins = {
      legend: { labels: { color: palette.axis } },
      tooltip: C.tooltip('percent', {
        callbacks: {
          label: (ctx) => {
            const x = ctx.parsed.x, y = ctx.parsed.y;
            const sh = ctx.raw?.sh;
            return [
              `Return:    ${(y * 100).toFixed(2)}%`,
              `Volatility: ${(x * 100).toFixed(2)}%`,
              ...(sh != null ? [`Sharpe:    ${sh.toFixed(2)}`] : []),
            ];
          },
        },
      }),
    };
    canvas._chart = new Chart(canvas.getContext('2d'), {
      type: 'scatter',
      data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { ...defaultPlugins, ...(options.plugins || {}) },
        scales: C.baseScales(),
        ...options,
      },
    });
    return canvas._chart;
  };

  // Candlestick / OHLC chart (from chartjs-chart-financial)
  C.candlestick = (canvas, { ohlc, overlays = [], unit = 'month', options = {} }) => {
    if (canvas._chart) canvas._chart.destroy();
    const datasets = [
      {
        label: 'Price',
        type: 'candlestick',
        data: ohlc,
        color: { up: palette.positive, down: palette.negative, unchanged: '#999' },
        borderColor: { up: palette.positive, down: palette.negative, unchanged: '#999' },
      },
      ...overlays,
    ];
    // Custom tooltip with full OHLC breakdown for the candlestick + currency
    // formatted overlay values (SMA, EMA, Bollinger lines).
    const ohlcTooltip = C.tooltip('currency', {
      callbacks: {
        title: (ctxs) => {
          const ts = ctxs[0]?.raw?.x ?? ctxs[0]?.parsed?.x;
          if (!ts) return '';
          return unit === 'hour'
            ? new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
            : new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        },
        label: (ctx) => {
          if (ctx.dataset?.type === 'candlestick' || ctx.dataset?.label === 'Price') {
            const r = ctx.raw || {};
            const sym = _curSym();
            const fmt = (v) => v == null ? '—' : sym + Number(v).toFixed(2);
            return [
              `Open  ${fmt(r.o)}`,
              `High  ${fmt(r.h)}`,
              `Low   ${fmt(r.l)}`,
              `Close ${fmt(r.c)}`,
            ];
          }
          const lbl = ctx.dataset.label || '';
          const v = ctx.parsed?.y;
          const sym = _curSym();
          return `${lbl}: ${v == null ? '—' : sym + Number(v).toFixed(2)}`;
        },
      },
    });
    canvas._chart = new Chart(canvas.getContext('2d'), {
      type: 'candlestick',
      data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: palette.axis } },
          tooltip: ohlcTooltip,
          ...(options.plugins || {}),
        },
        scales: {
          x: { type: 'timeseries', time: { unit }, ticks: { color: palette.axis }, grid: { color: palette.grid } },
          y: { ticks: { color: palette.axis, callback: (v) => _curSym() + Number(v).toFixed(0) }, grid: { color: palette.grid } },
        },
        interaction: { intersect: false, mode: 'index' },
        animation: { duration: 480, easing: 'easeOutCubic' },
        ...options,
      },
    });
    return canvas._chart;
  };

  window.ChartingHelpers = C;
})();
