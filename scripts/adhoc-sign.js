/**
 * electron-builder afterPack hook — ad-hoc sign the macOS app.
 *
 * Why this exists
 * ---------------
 * Apple Silicon refuses to execute arm64 binaries that don't carry a valid
 * code signature. Electron's prebuilt binaries ship ad-hoc signed, but
 * electron-builder rewrites the bundle (icon, Info.plist, app resources),
 * which invalidates that signature. With `mac.identity: null` it then skips
 * re-signing — the log line is:
 *
 *     • skipped macOS code signing  reason=identity explicitly is set to null
 *
 * The result launches fine on Intel but on an M-series Mac macOS kills it
 * with "is damaged and can't be opened. You should move it to the Trash."
 * That message reads like a corrupt download, but the download is fine — the
 * signature is broken.
 *
 * Ad-hoc signing (`codesign --sign -`) fixes it. It needs no Apple Developer
 * account and no certificate. It does NOT make the app notarized: a user who
 * downloads it still sees Gatekeeper's "developer cannot be verified" prompt,
 * but that one has an "Open Anyway" path in Privacy & Security, whereas
 * "damaged" is a dead end.
 *
 * Signing order matters: nested frameworks and helper apps must be signed
 * before the outer bundle, otherwise the outer signature seals over
 * unsigned contents and verification fails. `--deep` handles that walk.
 */
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);

  if (!fs.existsSync(appPath)) {
    throw new Error(`adhoc-sign: expected app bundle at ${appPath}, not found`);
  }

  console.log(`  • ad-hoc signing  ${appPath}`);
  execFileSync('codesign', [
    '--force',
    '--deep',
    '--sign', '-',          // "-" is codesign's ad-hoc identity
    appPath,
  ], { stdio: 'inherit' });

  // Verify rather than trust — a silent failure here is exactly the bug we
  // are fixing, and it only shows up on a user's Mac.
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
  console.log('  • ad-hoc signature verified');
};
