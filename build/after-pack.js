// Ad-hoc sign the packaged .app when there is no Developer ID certificate.
//
// WHY THIS EXISTS. @electron/universal lipos the x64 and arm64 builds together,
// and that merge invalidates every signature it touches: the bundle comes out
// with `Sealed Resources=none` and `codesign --verify` says "code object is not
// signed at all". electron-builder would normally re-sign afterwards, but on a
// machine with no signing identity it logs "skipped macOS code signing" and
// ships the broken bundle as-is.
//
// An unsigned bundle is not merely unsigned to macOS. XProtect refuses it with
// "Giant was not opened because it contains malware" -- a dialog with no
// "Open Anyway" escape, which is what a Giant user hit on 2026-12-29. Ad-hoc
// signing turns that into the ordinary unidentified-developer warning, which a
// right-click -> Open does get past.
//
// This is a floor, not a fix. `syspolicy_check distribution` still reports
// "Notary Ticket Missing -- Severity: Fatal". Only a Developer ID certificate
// plus notarization removes the warning entirely.
//
// If a real identity IS configured, this hook stands aside and lets
// electron-builder do the proper signing.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function sign(target) {
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', target], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

// codesign writes -dv/--verify output to STDERR, not stdout. Reading stdout
// returns an empty string, which reads exactly like "no sealed resources" --
// so fold stderr in rather than silently checking nothing.
function codesignSays(args) {
  return execFileSync('/bin/sh', ['-c', 'codesign "$@" 2>&1', 'sh'].concat(args), {
    encoding: 'utf8',
  });
}

function hasRealIdentity() {
  if (process.env.CSC_LINK || process.env.CSC_NAME || process.env.CSC_KEY_PASSWORD) return true;
  try {
    const out = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
      encoding: 'utf8',
    });
    return /Developer ID Application/.test(out);
  } catch (_) {
    return false;
  }
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  // A universal build packs x64 and arm64 into "<dir>-x64-temp" and
  // "<dir>-arm64-temp" first, and afterPack fires for each of those as well as
  // for the merged bundle. Signing a half that lipo is about to consume costs a
  // minute and buys nothing -- the merge invalidates it either way.
  if (/-(x64|arm64)-temp$/.test(context.appOutDir)) return;

  if (hasRealIdentity()) {
    // The placeholder is harmless while nothing signs -- notarization never runs, so it
    // is never read. The moment a certificate exists it IS read, and Apple rejects the
    // submission with an error that does not mention package.json at all. Say it plainly
    // here instead, at the only moment anyone can act on it.
    const notarize = (context.packager.config.mac || {}).notarize;
    const teamId = notarize && notarize.teamId;
    if (teamId && /REPLACE_WITH/i.test(teamId)) {
      throw new Error(
        'after-pack: a Developer ID certificate is present, but package.json still has\n' +
        '  build.mac.notarize.teamId = "' + teamId + '"\n' +
        'Notarization would fail. Put the real 10-character Apple Team ID there first.'
      );
    }
    console.log('  • after-pack: a Developer ID identity exists, leaving signing to electron-builder');
    return;
  }

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  if (!fs.existsSync(appPath)) {
    throw new Error(`after-pack: expected an app bundle at ${appPath} and found none`);
  }

  console.log(`  • after-pack: no Developer ID certificate, ad-hoc signing ${path.basename(appPath)}`);

  // Deepest first. Signing the outer bundle before its frameworks seals a
  // hash of code that is about to change, and the result verifies as broken.
  const fw = path.join(appPath, 'Contents', 'Frameworks');
  if (fs.existsSync(fw)) {
    const inner = fs.readdirSync(fw);
    for (const name of inner.filter((n) => n.endsWith('.app'))) sign(path.join(fw, name));
    for (const name of inner.filter((n) => n.endsWith('.framework'))) sign(path.join(fw, name));
  }
  sign(appPath);

  // Prove it, rather than trusting that codesign exited 0. An invalid
  // signature and a missing one both exit 0 above and differ only here.
  const verify = codesignSays(['--verify', '--deep', '--strict', '--verbose=2', appPath]);
  const info = codesignSays(['-dv', '--verbose=2', appPath]);
  const detail = info + verify;
  if (!/satisfies its Designated Requirement/.test(detail)) {
    throw new Error(`after-pack: the signature does not verify:\n${detail}`);
  }
  if (!/Sealed Resources version=\d/.test(detail)) {
    throw new Error(`after-pack: signed the bundle but it has no sealed resources:\n${detail}`);
  }
  console.log('  • after-pack: ad-hoc signature verified (sealed resources present)');
};
