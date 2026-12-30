/**
 * Agent module — collects app context (portfolio, watchlist, current
 * market prices for mentioned tickers, shadow-account stats) and
 * feeds it to the multi-agent IPC handler for research chats.
 *
 * Storage per region:
 *   agentChats:<REGION> = [{
 *     id, role ('user'|'quant'|'risk'|'coach'),
 *     text, provider, at (ms)
 *   }]
 */
(function () {
  'use strict';

  function _key(region) { return `agentChats:${(region || 'US').toUpperCase()}`; }

  async function getHistory(region) {
    region = region || (window.UI?.getRegion?.()?.key || 'US');
    const v = await window.api.storeGet(_key(region), []);
    return Array.isArray(v) ? v : [];
  }

  async function saveHistory(region, msgs) {
    region = region || (window.UI?.getRegion?.()?.key || 'US');
    // Cap at 200 messages per region so storage doesn't grow forever
    const capped = Array.isArray(msgs) ? msgs.slice(-200) : [];
    return window.api.storeSet(_key(region), capped);
  }

  async function clearHistory(region) {
    return saveHistory(region, []);
  }

  /**
   * Build a compact string of app context to prepend to every agent
   * question. Includes portfolio snapshot, watchlist, top movers, and
   * shadow-account behavior summary if available.
   */
  async function buildContext({ journal = false } = {}) {
    const region = window.UI?.getRegion?.() || { key: 'US', currencySymbol: '$' };
    const parts = [];
    const sym = region.currencySymbol;

    // Portfolio snapshot
    try {
      const port = await window.UI.regionStoreGet('portfolio', []);
      if (Array.isArray(port) && port.length) {
        const lines = port.slice(0, 20).map((h) =>
          `- ${h.ticker}: ${h.shares} shares @ avg cost ${sym}${Number(h.cost).toFixed(2)}`
        );
        parts.push(`User's portfolio (${region.label || region.key}):\n${lines.join('\n')}`);
      }
    } catch {}

    // Watchlist
    try {
      const wl = await window.UI.regionStoreGet('watchlist', []);
      if (Array.isArray(wl) && wl.length) {
        const tks = wl.slice(0, 20).map((w) => w.ticker || w.symbol).filter(Boolean);
        if (tks.length) parts.push(`Watchlist: ${tks.join(', ')}`);
      }
    } catch {}

    // Shadow account behavior (if imported)
    try {
      if (window.ShadowAccount?.getTrades) {
        const trades = await window.ShadowAccount.getTrades(region.key);
        if (trades.length > 5) {
          const r = window.ShadowAccount.computeReport(trades);
          const s = r.stats;
          parts.push(
            `User's historical trading behavior (from ${trades.length} imported trades):\n` +
            `- Win rate: ${(s.winRate * 100).toFixed(0)}%\n` +
            `- Avg hold time (winners / losers): ${s.avgHoldDaysWinners.toFixed(0)}d / ${s.avgHoldDaysLosers.toFixed(0)}d\n` +
            `- Disposition tendency: ${s.dispositionEffect > 0.3 ? 'holds losers too long' : 'healthy'}\n` +
            `- Trades per month: ${s.tradesPerMonth.toFixed(1)}`
          );
        }
      }
    } catch {}

    // Notes + trade history, only when the user ticked the box. Last, because
    // main.js caps the context and the oldest trades are the ones to lose.
    if (journal && window.Journal) {
      try { parts.push(window.Journal.toMarkdown(await window.Journal.build(region.key))); } catch {}
    }

    return parts.join('\n\n');
  }

  window.Agent = { getHistory, saveHistory, clearHistory, buildContext };
})();
