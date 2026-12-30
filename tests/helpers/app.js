/**
 * Loads the real app into jsdom: the markup from src/index.html and every
 * local script it lists, in the same order the browser would run them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import { createApi, market } from './fake-api.js';

const html = fs.readFileSync(path.resolve('src/index.html'), 'utf8');
const scripts = import.meta.glob('../../src/**/*.js');

export const charts = [];
/** Records what each chart was asked to draw. */
export class FakeChart {
  constructor(ctx, config) { Object.assign(this, config); this.config = config; this.destroyed = false; charts.push(this); }
  destroy() { this.destroyed = true; }
  update() {}
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Wait until `fn` stops throwing and returns something truthy. */
export const until = (fn, timeout = 6000) => vi.waitFor(() => { const v = fn(); if (!v) throw new Error('not yet: ' + fn); return v; }, { timeout, interval: 10 });

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const text = (s) => { const el = typeof s === 'string' ? $(s) : s; return el ? el.textContent.replace(/\s+/g, ' ').trim() : null; };
export const click = (s) => { const el = typeof s === 'string' ? $(s) : s; if (!el) throw new Error('nothing to click: ' + s); el.click(); return el; };
export function type(s, value, event = 'input') {
  const el = typeof s === 'string' ? $(s) : s;
  if (!el) throw new Error('no field: ' + s);
  if (el.type === 'checkbox') el.checked = value; else el.value = value;
  el.dispatchEvent(new Event(event, { bubbles: true }));
  return el;
}
export const key = (s, k, init = {}) => (typeof s === 'string' ? $(s) : s).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));

/**
 * @param store  initial saved data
 * @param light  swap the data-heavy pages for empty ones (for app-shell tests)
 * @param only   load just these files (e.g. ['analytics.js']) for unit tests
 */
export async function loadApp({ store = {}, only = null, config = {}, api: extra = {}, light = false } = {}) {
  if (window.VIEWS) stopPreviousApp();
  charts.length = 0;
  Object.assign(market, { spot: 200, prevClose: 198, failing: false });
  const env = createApi({ 'user.onboarded': true, 'user.displayName': 'Sam', ...store });
  Object.assign(env.api, extra);
  window.api = env.api;
  window.Chart = FakeChart;
  document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  const order = [...html.matchAll(/<script src="(?!https?:)([^"]+)"/g)].map((m) => m[1]);
  for (const file of order) {
    if (only && !only.includes(file)) continue;
    await scripts['../../src/' + file]();
    if (file === 'config.js') window.APP_CONFIG = config;     // never the real project
  }
  if (light) for (const v of ['dashboard', 'technicals', 'recommendations', 'news']) window.VIEWS[v] = async (root) => { root.textContent = v; };
  return env;
}

/** Start the app the way the browser does. */
export async function boot(opts) {
  const env = await loadApp(opts);
  document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
  await tick(20);
  return env;
}

// The app listens on document and window for its whole life. When a test file
// starts it again, the previous copy has to let go first.
const attached = [], timers = [];
for (const target of [document, window]) {
  const add = target.addEventListener.bind(target);
  target.addEventListener = (type, fn, opts) => { attached.push([target, type, fn, opts]); add(type, fn, opts); };
}
const every = window.setInterval;
window.setInterval = globalThis.setInterval = (...a) => { const id = every(...a); timers.push(id); return id; };
function stopPreviousApp() {
  attached.splice(0).forEach(([t, type, fn, opts]) => t.removeEventListener(type, fn, opts));
  timers.splice(0).forEach((id) => clearInterval(id));
}

const SKIP = /^(NaN|undefined|null)$/;
/**
 * Call every formatter a chart was given (tooltips, axis labels) the way
 * Chart.js would, and fail on NaN / undefined reaching the user.
 */
export function readLabels(chart) {
  const out = [];
  const check = (v) => { [v].flat().forEach((x) => { if (SKIP.test(String(x)) || /NaN|undefined/.test(String(x))) throw new Error('bad chart label: ' + x); out.push(String(x)); }); };
  const { options = {}, data = { datasets: [] } } = chart.config;
  for (const axis of Object.values(options.scales || {})) if (axis?.ticks?.callback) check(axis.ticks.callback(12.5, 0, []));
  const cb = options.plugins?.tooltip?.callbacks || {};
  data.datasets.forEach((dataset, datasetIndex) => {
    const i = dataset.data.findIndex((v) => v != null && (typeof v !== 'object' || v.y != null || v.c != null));
    if (i < 0) return;
    const raw = dataset.data[i];
    const y = typeof raw === 'object' ? raw.y ?? raw.c : raw;
    const item = { dataset, datasetIndex, raw, dataIndex: i, label: String(data.labels?.[i] ?? '100'), parsed: { x: raw?.x ?? i, y } };
    if (cb.title) check(cb.title([item]));
    if (cb.label) check(cb.label(item));
  });
  return out;
}
