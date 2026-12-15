/**
 * Release-notes prompt — runs as part of `npm run ship:win`.
 * ----------------------------------------------------------------
 * Asks the user what changed in this version, then writes the answer
 * to TWO files:
 *
 *   1. release-notes.md   → consumed by electron-builder via
 *                            `releaseInfo.releaseNotesFile`. The text
 *                            is shown verbatim as the body of the
 *                            GitHub Release for this version.
 *
 *   2. CHANGELOG.md       → permanent history. A new section is
 *                            prepended for each release so the user
 *                            (and reviewers) can see every change.
 *
 * Input UX:
 *   - Multi-line input. Type your notes, hit Enter between lines.
 *   - End with a SINGLE "." (period) on its own line to submit.
 *   - Hit "." immediately to use a default note.
 *
 * Auto-formatting:
 *   - Lines you type become a Markdown bullet list automatically,
 *     unless you already used `-` / `*` for list markers.
 * ----------------------------------------------------------------
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');

async function main() {
  const root = path.join(__dirname, '..');
  const pkgPath = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const version = pkg.version;
  const date = new Date().toISOString().slice(0, 10);

  console.log('');
  console.log('============================================================');
  console.log(`  Release notes for v${version}  (${date})`);
  console.log('============================================================');
  console.log('  Type one bullet per line. Press Enter after each line.');
  console.log('  When done, type just  .  on a blank line and press Enter.');
  console.log('  (Or just  .  immediately to use a default note.)');
  console.log('------------------------------------------------------------');
  console.log('');

  const lines = await readMultilineUntilDot();

  let body = lines.join('\n').trim();
  if (!body) {
    body = '- Bug fixes and minor improvements.';
  } else if (!body.split('\n').some((l) => /^\s*[-*]/.test(l))) {
    // Auto-format raw lines into bullets unless user already used -/*
    body = body
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => `- ${l}`)
      .join('\n');
  }

  // 1. Write release-notes.md (read by electron-builder for the GH release)
  const notesPath = path.join(root, 'release-notes.md');
  fs.writeFileSync(notesPath, body + '\n', 'utf8');

  // 2. Append to CHANGELOG.md (permanent history)
  const changelogPath = path.join(root, 'CHANGELOG.md');
  const existing = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : '# Changelog\n\nAll notable changes to Stock Advisor Pro.\n\n';
  const newEntry = `## [${version}] - ${date}\n\n${body}\n\n`;

  // Insert the new entry just after the top-of-file header so the
  // newest version is always at the top of the file.
  const headerMatch = existing.match(/^(#[^\n]*\n[\s\S]*?\n\n)/);
  let combined;
  if (headerMatch) {
    combined =
      headerMatch[0] + newEntry + existing.slice(headerMatch[0].length);
  } else {
    combined = `# Changelog\n\nAll notable changes to Stock Advisor Pro.\n\n${newEntry}${existing}`;
  }
  fs.writeFileSync(changelogPath, combined, 'utf8');

  console.log('');
  console.log('------------------------------------------------------------');
  console.log(`  Saved release notes for v${version}`);
  console.log('  → release-notes.md  (will appear on GitHub Release)');
  console.log('  → CHANGELOG.md       (permanent history)');
  console.log('------------------------------------------------------------');
  console.log('');
  console.log('Preview of GitHub Release body:');
  console.log('------------------------------------------------------------');
  console.log(body);
  console.log('------------------------------------------------------------');
  console.log('');
}

/**
 * Reads stdin lines until the user enters a single "." on its own line.
 * Each line gets a visible "> " prompt so it's obvious that the script
 * is waiting for input (otherwise users see a blinking cursor on a
 * blank line and assume the script is stuck).
 *
 * Returns an array of lines (without the terminator).
 */
function readMultilineUntilDot() {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: process.stdin.isTTY,
      prompt: '> ',
    });
    const lines = [];
    rl.prompt();
    rl.on('line', (line) => {
      if (line.trim() === '.') {
        rl.close();
      } else {
        lines.push(line);
        rl.prompt();
      }
    });
    rl.on('close', () => resolve(lines));
  });
}

main().catch((e) => {
  console.error('[release-notes] failed:', e);
  process.exit(1);
});
