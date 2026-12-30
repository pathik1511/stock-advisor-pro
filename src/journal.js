/**
 * Trade journal — every position, note and closed trade in one document that
 * can be exported or handed to an AI.
 *
 * Trades imported from broker statements (shadowTrades) are deliberately NOT
 * included: the user asked that statement data never leave the machine.
 */
(function () {
  'use strict';

  const iso = (ms) => (ms && Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString().slice(0, 10) : '');
  const r2 = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : null);
  const signed = (v) => (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(2);

  const legData = (p) => {
    const P = window.PaperAccount;
    return {
      side: p.side, type: p.type,
      ...(P.isStock(p) ? { shares: p.shares } : { strike: p.strike, expiry: iso(p.expiry), contracts: p.contracts }),
      openPrice: r2(p.openPrice),
      ...(p.closedAt ? { closePrice: r2(p.closePrice), pl: r2(p.pl) } : { mark: r2(p.currentMark) }),
    };
  };

  async function build(regionKey) {
    const region = regionKey || window.UI?.getRegion?.()?.key || 'US';
    const P = window.PaperAccount;
    const list = async (k) => { const v = await window.api.storeGet(`${k}:${region}`, []); return Array.isArray(v) ? v : []; };
    const [acc, stocks, options, realized] = await Promise.all([
      P.getAccount(region), list('portfolio'), list('options'), list('realizedTrades')]);
    const perf = P.performance(acc);

    return {
      generatedAt: new Date().toISOString(), region,
      realHoldings: {
        stocks: stocks.map((h) => ({ ticker: h.ticker, shares: Number(h.shares), avgCost: r2(h.cost), since: h.date || iso(h.addedAt), notes: h.notes || '' })),
        options: options.map((o) => ({ ticker: o.ticker, side: o.side, type: o.type, strike: o.strike, expiry: iso(o.expiry), contracts: o.contracts, premium: r2(o.premium), opened: iso(o.addedAt), notes: o.notes || '' })),
        closedTrades: realized.slice().sort((a, b) => (b.soldAt || 0) - (a.soldAt || 0)).map((t) => ({
          ticker: t.ticker, ...(t.option ? { option: `${t.option.side} ${t.option.type} ${t.option.strike} exp ${iso(t.option.expiry)}`, contracts: t.option.contracts } : { shares: Number(t.shares) }),
          openPrice: r2(t.costBasis), closePrice: r2(t.salePrice), closed: iso(t.soldAt), pl: r2(t.realized), notes: t.notes || '' })),
      },
      paperAccount: {
        summary: {
          startingCash: acc.startingCash, cash: r2(acc.cash), equity: r2(perf.equity),
          realizedPL: r2(perf.totalRealizedPL), unrealizedPL: r2(perf.openUnrealizedPL),
          closedTrades: perf.tradesClosed, winRatePct: r2(perf.winRate * 100),
        },
        open: P.groupPositions(acc.positions, acc.history).map((g) => ({
          ticker: g.ticker, strategy: g.name, opened: iso(g.openedAt),
          netOpen: r2(g.netOpen), unrealizedPL: r2(g.pl),
          ...(g.rolls ? { timesRolled: g.rolls, plIncludingRolls: r2(g.totalPL) } : {}),
          notes: g.notes, legs: g.legs.map(legData) })),
        closed: P.groupHistory(acc.history).map((g) => ({
          ticker: g.ticker, strategy: g.name, opened: iso(g.openedAt), closed: iso(g.closedAt),
          how: g.reason, pl: r2(g.pl), notes: g.notes, legs: g.legs.map(legData) })),
      },
    };
  }

  const legLine = (l) => {
    const what = l.type === 'stock' ? `${l.shares} shares` : `${l.contracts}x ${l.strike} ${l.type} exp ${l.expiry}`;
    return `${l.side} ${what} @ ${l.openPrice}` + (l.closePrice != null ? ` -> ${l.closePrice}` : ` (now ${l.mark})`);
  };
  const noteLine = (n) => (n ? `\n  - Note: ${n.replace(/\s*\n\s*/g, ' / ')}` : '');

  /** Newest trades first, so a length cap drops the oldest ones. */
  function toMarkdown(j) {
    const out = [], real = j.realHoldings, paper = j.paperAccount, s = paper.summary;
    const section = (title, rows) => { if (rows.length) out.push(`## ${title}\n${rows.join('\n')}`); };
    out.push(`# Trade journal (${j.region}, ${j.generatedAt.slice(0, 10)})`);
    section('Real stock holdings', real.stocks.map((h) => `- ${h.ticker}: ${h.shares} shares @ avg ${h.avgCost}${h.since ? `, since ${h.since}` : ''}${noteLine(h.notes)}`));
    section('Real option holdings', real.options.map((o) => `- ${o.ticker}: ${o.side} ${o.contracts}x ${o.strike} ${o.type} exp ${o.expiry} @ ${o.premium}${noteLine(o.notes)}`));
    out.push(`## Paper account (virtual money)\nEquity ${s.equity} from ${s.startingCash}. Realized ${signed(s.realizedPL)}, unrealized ${signed(s.unrealizedPL)}. ${s.closedTrades} closed trades, ${s.winRatePct}% won.`);
    section('Paper: open positions', paper.open.map((g) => `- ${g.ticker} ${g.strategy}, opened ${g.opened}, unrealized ${signed(g.unrealizedPL)}${g.timesRolled ? `, rolled ${g.timesRolled}x, ${signed(g.plIncludingRolls)} including rolls` : ''}\n${g.legs.map((l) => '  - ' + legLine(l)).join('\n')}${noteLine(g.notes)}`));
    section('Real closed trades', real.closedTrades.map((t) => `- ${t.closed} ${t.ticker} ${t.option ? `${t.contracts}x ${t.option}` : `${t.shares} shares`}: ${t.openPrice} -> ${t.closePrice}, P&L ${signed(t.pl)}${noteLine(t.notes)}`));
    section('Paper: closed trades', paper.closed.map((g) => `- ${g.closed} ${g.ticker} ${g.strategy} (${g.how}): P&L ${signed(g.pl)}\n${g.legs.map((l) => '  - ' + legLine(l)).join('\n')}${noteLine(g.notes)}`));
    return out.join('\n\n') + '\n';
  }

  /** Export dialog: copy as text, or save as Markdown / JSON. */
  async function openExport() {
    const j = await build();
    const md = toMarkdown(j);
    const { open, esc } = window.UIDialog;
    const d = open({
      id: 'journal-export', width: 760, title: 'Export journal for AI',
      sub: 'Your positions, notes and trade history. Nothing is sent anywhere: copy it or save it, then paste it into any AI you like.',
      body: `<textarea class="ui-note" id="jr-text" rows="16" readonly style="font-family:var(--font-mono);font-size:var(--fs-1);line-height:var(--lh-1)">${esc(md)}</textarea>
        <div class="aq-hint">Trades imported from broker statements are left out.</div>`,
      foot: `<button class="btn ghost" id="jr-json">Save JSON</button><button class="btn ghost" id="jr-md">Save text file</button><button class="btn" id="jr-copy">Copy to clipboard</button>`,
    });
    const save = async (ext, name, data) => {
      const res = await window.api.saveFile({
        defaultName: `trade-journal-${j.region}-${j.generatedAt.slice(0, 10)}.${ext}`,
        filters: [{ name, extensions: [ext] }], data });
      if (res?.ok) toast('Journal saved', 'success');
      else if (res?.error) toast('Save failed: ' + res.error, 'error');
    };
    d.$('#jr-md').onclick   = () => save('md', 'Markdown', md);
    d.$('#jr-json').onclick = () => save('json', 'JSON', JSON.stringify(j, null, 2));
    d.$('#jr-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(md); }
      catch { d.$('#jr-text').select(); document.execCommand('copy'); }
      toast('Journal copied', 'success');
    };
  }

  window.Journal = { build, toMarkdown, openExport };
})();
