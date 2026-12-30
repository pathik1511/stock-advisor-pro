/**
 * electron-builder afterPack hook — ad-hoc sign the macOS app bundle.
 *
 * Why this exists
 * ---------------
 * Apple Silicon refuses to execute arm64 binaries without a valid code
 * signature. Electron's prebuilt binaries ship ad-hoc signed, but
 * electron-builder rewrites the bundle (icon, Info.plist, resources), which
 * invalidates that signature, and `mac.identity: null` tells it to skip
 * re-signing:
 *
 *     • skipped macOS code signing  reason=identity explicitly is set to null
 *
 * On Intel that still launches. On an M-series Mac macOS kills it with
 * "is damaged and can't be opened" — which reads like a corrupt download but
 * is a broken signature.
 *
 * Why NOT `--deep`
 * ----------------
 * The obvious one-liner, `codesign --force --deep --sign - App.app`, appears
 * to work and then produces an app that launches to a BLACK WINDOW. Apple
 * deprecates --deep for precisely this reason. An Electron bundle nests
 * Helper apps (Renderer / GPU / Plugin) and frameworks, and every nested
 * code object must be signed BEFORE the bundle that contains it — otherwise
 * the outer signature seals over contents that are then re-signed, and the
 * helper processes fail to launch. The main process comes up, the renderer
 * never does, and you get a window with nothing in it.
 *
 * So: collect every nested code object, sign deepest-path-first, then the
 * outer bundle last.
 *
 * This needs no Apple Developer account. It does NOT notarize — users still
 * get Gatekeeper's "developer cannot be verified" prompt, which has an
 * "Open Anyway" path, unlike "damaged".
 */
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

/** Sign one path ad-hoc. */
function sign(target) {
  execFileSync('codesign', ['--force', '--sign', '-', '--timestamp=none', target], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

/**
 * Every nested thing that needs its own signature, deepest first.
 * Order is what matters here, not cleverness.
 */
function nestedCodeObjects(appPath) {
  const out = [];
  const frameworks = path.join(appPath, 'Contents', 'Frameworks');

  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.endsWith('.app') || entry.name.endsWith('.framework')) {
          walk(full);          // descend first — inner objects sign before their container
          out.push(full);
        } else {
          walk(full);
        }
      } else if (entry.isFile()) {
        // Loose Mach-O payloads: dylibs, .node addons, and the crashpad helper.
        if (/\.(dylib|so|node)$/.test(entry.name) || entry.name === 'chrome_crashpad_handler') {
          out.push(full);
        }
      }
    }
  };

  walk(frameworks);
  // Deepest paths first, so a nested .app inside a .framework is signed
  // before the framework that holds it.
  out.sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
  return out;
}

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  if (!fs.existsSync(appPath)) {
    throw new Error(`adhoc-sign: expected app bundle at ${appPath}, not found`);
  }

  const nested = nestedCodeObjects(appPath);
  console.log(`  • ad-hoc signing ${nested.length} nested code objects`);
  for (const target of nested) sign(target);

  console.log(`  • ad-hoc signing  ${appPath}`);
  sign(appPath);

  // Verify rather than trust. A silent signing failure is the exact bug this
  // hook exists to fix, and it would only surface on a user's Mac.
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  console.log('  • ad-hoc signature verified');
};
