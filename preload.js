/**
 * Secure IPC bridge between main process and renderer.
 * Exposes a minimal, typed surface via window.api.*
 */
const { contextBridge, ipcRenderer } = require('electron');

const storeListeners = [];

contextBridge.exposeInMainWorld('api', {
  // Market data (Yahoo — historical / fundamentals / news)
  quote: (symbols) => ipcRenderer.invoke('yf:quote', symbols),
  quoteSummary: (symbol, modules) => ipcRenderer.invoke('yf:quoteSummary', symbol, modules),
  chart: (symbol, opts) => ipcRenderer.invoke('yf:chart', symbol, opts),
  historical: (symbol, opts) => ipcRenderer.invoke('yf:historical', symbol, opts),
  dividends: (symbol, opts) => ipcRenderer.invoke('yf:dividends', symbol, opts),
  options:   (symbol, date) => ipcRenderer.invoke('yf:options', symbol, date),
  search: (query) => ipcRenderer.invoke('yf:search', query),
  news: (symbol, opts) => ipcRenderer.invoke('yf:news', symbol, opts),
  trending: () => ipcRenderer.invoke('yf:trending'),
  screener: (opts) => ipcRenderer.invoke('yf:screener', opts),

  // Real-time (Finnhub WebSocket)
  finnhubSetKey:    (key) => ipcRenderer.invoke('fh:setKey', key),
  finnhubGetKey:    () => ipcRenderer.invoke('fh:getKey'),
  finnhubSubscribe: (symbols) => ipcRenderer.invoke('fh:subscribe', symbols),
  finnhubUnsubscribe: (symbols) => ipcRenderer.invoke('fh:unsubscribe', symbols),
  finnhubStatus:    () => ipcRenderer.invoke('fh:status'),
  finnhubQuote:     (symbol) => ipcRenderer.invoke('fh:quote', symbol),
  onTick: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('fh:tick', h);
    return () => ipcRenderer.removeListener('fh:tick', h);
  },
  onFinnhubStatus: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('fh:statusChange', h);
    return () => ipcRenderer.removeListener('fh:statusChange', h);
  },

  // Persistent storage
  storeGet: (key, def) => ipcRenderer.invoke('store:get', key, def),
  // `quiet` is for housekeeping the user didn't do (price marks, dividend
  // checks): saved here, but not treated as an edit worth syncing.
  storeSet: async (key, value, quiet = false) => {
    const ok = await ipcRenderer.invoke('store:set', key, value);
    if (!quiet) storeListeners.forEach((cb) => { try { cb(key); } catch { /* a listener must not break a save */ } });
    return ok;
  },
  // Lets cloud sync hear about every save. (window.api is frozen by
  // contextBridge, so the page can't wrap storeSet itself.)
  onStoreChange: (cb) => { storeListeners.push(cb); },
  storeDelete: (key) => ipcRenderer.invoke('store:delete', key),

  // Files
  saveFile: (payload) => ipcRenderer.invoke('file:save', payload),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),

  // Neural-network predictions (offline-trained, read from ml/predictions/)
  mlStatus:          ()        => ipcRenderer.invoke('ml:status'),
  mlPredictions:     (opts)    => ipcRenderer.invoke('ml:loadPredictions', opts || {}),
  mlListRuns:        ()        => ipcRenderer.invoke('ml:listRuns'),

  // App / OS integration
  appGetAutoStart:    ()              => ipcRenderer.invoke('app:getAutoStart'),
  appSetAutoStart:    (enabled, hidden) => ipcRenderer.invoke('app:setAutoStart', enabled, hidden),
  appIsPackaged:      ()              => ipcRenderer.invoke('app:isPackaged'),
  appGetZoom:         ()              => ipcRenderer.invoke('app:getZoom'),
  appSetZoom:         (zoom)          => ipcRenderer.invoke('app:setZoom', zoom),
  appGetVersion:      ()              => ipcRenderer.invoke('app:getVersion'),

  // Auto-updater
  updaterCheck:       ()              => ipcRenderer.invoke('updater:check'),
  updaterInstallNow:  ()              => ipcRenderer.invoke('updater:installNow'),
  onUpdaterEvent: (cb) => {
    const channels = ['updater:checking', 'updater:available', 'updater:up-to-date', 'updater:progress', 'updater:downloaded', 'updater:error'];
    const handlers = channels.map((ch) => {
      const h = (_e, payload) => cb(ch.replace('updater:', ''), payload || {});
      ipcRenderer.on(ch, h);
      return [ch, h];
    });
    return () => handlers.forEach(([ch, h]) => ipcRenderer.removeListener(ch, h));
  },

  onWindowShow: (cb) => {
    const h = () => cb();
    ipcRenderer.on('window:show', h);
    return () => ipcRenderer.removeListener('window:show', h);
  },

  // AI summaries (user-configured Gemini / OpenAI / Anthropic)
  aiSummarizeArticle: (payload)       => ipcRenderer.invoke('ai:summarizeArticle', payload),
  aiSuggestStrategy:  (payload)       => ipcRenderer.invoke('ai:suggestStrategy', payload),
  aiParseTradePDF:    (payload)       => ipcRenderer.invoke('ai:parseTradePDF', payload),
  aiMultiAgent:       (payload)       => ipcRenderer.invoke('ai:multiAgent', payload),
  aiRunDesk:          (payload)       => ipcRenderer.invoke('ai:runDesk', payload),
  aiGetDeskReport:    (payload)       => ipcRenderer.invoke('ai:getDeskReport', payload),
  aiListDeskReports:  ()              => ipcRenderer.invoke('ai:listDeskReports'),
  aiGetConfig:        ()              => ipcRenderer.invoke('ai:getConfig'),
  aiSetConfig:        (cfg)           => ipcRenderer.invoke('ai:setConfig', cfg),

  // Price alerts (monitor lives in main process; survives window close)
  alertsList:         ()              => ipcRenderer.invoke('alerts:list'),
  alertsAdd:          (a)             => ipcRenderer.invoke('alerts:add', a),
  alertsUpdate:       (id, patch)     => ipcRenderer.invoke('alerts:update', id, patch),
  alertsDelete:       (id)            => ipcRenderer.invoke('alerts:delete', id),
  alertsHistory:      ()              => ipcRenderer.invoke('alerts:history'),
  alertsClearHistory: ()              => ipcRenderer.invoke('alerts:clearHistory'),
  alertsTickNow:      ()              => ipcRenderer.invoke('alerts:tickNow'),
  // News-alerts (background poller for major news on portfolio tickers)
  newsAlertsTickNow:  ()              => ipcRenderer.invoke('newsAlerts:tickNow'),
  newsAlertsClearAll: ()              => ipcRenderer.invoke('newsAlerts:clearAll'),
  onNewsAlertFired: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('news-alerts:fired', h);
    return () => ipcRenderer.removeListener('news-alerts:fired', h);
  },
  onNewsAlertOpen: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('news-alerts:open', h);
    return () => ipcRenderer.removeListener('news-alerts:open', h);
  },
  onAlertFired: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('alerts:fired', h);
    return () => ipcRenderer.removeListener('alerts:fired', h);
  },
  onAlertsOpen: (cb) => {
    const h = () => cb();
    ipcRenderer.on('alerts:open', h);
    return () => ipcRenderer.removeListener('alerts:open', h);
  },
  onAlertsOpenSymbol: (cb) => {
    const h = (_e, sym) => cb(sym);
    ipcRenderer.on('alerts:openSymbol', h);
    return () => ipcRenderer.removeListener('alerts:openSymbol', h);
  },
});
