#!/usr/bin/env node
/**
 * Pre-flight check — run before `npm start` or shipping.
 *
 *   npm run check
 *
 * Catches the failure mode that bit this project repeatedly: a file getting
 * truncated or corrupted mid-edit, which only shows up as a blank window and
 * a cryptic console error at runtime. Parsing every file takes under a second
 * and tells you exactly which one and which line.
 *
 * Checks performed:
 *   1. Every .js file parses (node --check equivalent, via vm.Script).
 *   2. styles.css has balanced braces (an orphaned `}` silently kills the
 *      rules after it).
 *   3. Every <script src> in index.html points at a file that exists.
 *   4. No duplicate ipcMain.handle() channel registrations in main.js
 *      (Electron throws at boot on the second one).
 *
 * Exits non-zero if anything fails, so it can gate a build.
 */
const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['node_modules', 'dist', '.git', '.venv', 'out']);

let failures = 0;
const fail = (msg) => { console.error('  FAIL  ' + msg); failures++; };
const pass = (msg) => console.log('  ok    ' + msg);

/** Recursively collect files with the given extension. */
function walk(dir, ext, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, acc);
    else if (entry.name.endsWith(ext)) acc.push(full);
  }
  return acc;
}

// ---- 1. JavaScript parses -------------------------------------------------
console.log('\nParsing JavaScript...');
const jsFiles = walk(ROOT, '.js');
for (const file of jsFiles) {
  const rel = path.relative(ROOT, file);
  try {
    new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });
  } catch (e) {
    fail(`${rel} — ${e.message}`);
  }
}
if (!failures) pass(`${jsFiles.length} files parse`);

// ---- 2. CSS braces balance ------------------------------------------------
console.log('\nChecking CSS...');
const cssPath = path.join(ROOT, 'src', 'styles.css');
if (fs.existsSync(cssPath)) {
  // Blank out comments so braces inside them don't count.
  const css = fs.readFileSync(cssPath, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, (m) => '\n'.repeat((m.match(/\n/g) || []).length));
  let depth = 0, stray = 0, line = 1;
  for (const ch of css) {
    if (ch === '\n') line++;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth < 0) { fail(`styles.css — stray '}' at line ${line}`); stray++; depth = 0; }
    }
  }
  if (depth > 0) fail(`styles.css — ${depth} unclosed '{'`);
  if (!stray && depth === 0) pass('styles.css braces balanced');
}

// ---- 3. index.html script tags resolve ------------------------------------
console.log('\nChecking index.html script tags...');
const htmlPath = path.join(ROOT, 'src', 'index.html');
if (fs.existsSync(htmlPath)) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const srcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  const local = srcs.filter((s) => !/^https?:/.test(s));
  let missing = 0;
  for (const src of local) {
    if (!fs.existsSync(path.join(ROOT, 'src', src))) { fail(`index.html references missing ${src}`); missing++; }
  }
  if (!missing) pass(`${local.length} local scripts resolve (${srcs.length - local.length} from CDN)`);
}

// ---- 4. No duplicate IPC channels -----------------------------------------
console.log('\nChecking IPC handlers...');
const mainPath = path.join(ROOT, 'main.js');
if (fs.existsSync(mainPath)) {
  // Strip comments first — main.js documents its own handlers in prose
  // (e.g. "Reuse the same logic as ipcMain.handle('yf:news')"), and counting
  // those as registrations produces false alarms. The `(^|[^:])` guard keeps
  // `https://` from being treated as the start of a line comment.
  const main = fs.readFileSync(mainPath, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

  const seen = new Map();
  for (const m of main.matchAll(/ipcMain\.handle\(\s*['"]([^'"]+)['"]/g)) {
    seen.set(m[1], (seen.get(m[1]) || 0) + 1);
  }
  const dupes = [...seen.entries()].filter(([, n]) => n > 1);
  for (const [ch, n] of dupes) fail(`main.js registers '${ch}' ${n} times — Electron throws on the second`);
  if (!dupes.length) pass(`${seen.size} unique IPC channels, no duplicates`);
}

// ---- Result ---------------------------------------------------------------
console.log('');
if (failures) {
  console.error(`${failures} problem${failures === 1 ? '' : 's'} found.\n`);
  process.exit(1);
}
console.log('All checks passed.\n');
