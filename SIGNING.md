# Signing and notarizing the Mac app

Everything here is already wired up **except an Apple Developer account**. Once that
exists, this is a half-hour job. Until then, the Mac app opens with a warning.

---

## Why this matters

Right now the DMG is **ad-hoc signed** — signed by this machine, vouched for by nobody.
macOS lets it run, but the first launch shows an "unidentified developer" warning, and
every person installing Giant has to know the trick:

> Open the DMG, drag Giant to Applications, then **right-click Giant → Open** (not
> double-click) and confirm. Once only.

That is the current state and it is fine for a handful of people. It does not scale, and
it trains everybody to click past security warnings, which is a bad habit to teach.

**Do not ship an unsigned build to get around it.** An unsigned bundle is not treated as
merely unsigned — macOS reports it as *revoked* and shows "Giant was not opened because
it contains malware", a dialog with **no Open Anyway at all**. That happened on
2026-12-29 and is what `build/after-pack.js` now prevents.

---

## Step 1 — enrol in the Apple Developer Program

**US$99/year.** Enrol as an **Organization**, not an Individual. Individual is faster and
skips the D-U-N-S number below, but then the app shows a person's name as the developer
rather than ReachGiant.

Have ready before you start:

- [ ] ReachGiant's legal entity name and registered address, **exactly as filed**
- [ ] A **D-U-N-S number** for the company — [free from Dun & Bradstreet][duns], takes a
      few days. Do not pay a reseller for this; several charge for something Apple
      requires to be free.
- [ ] An Apple Account with **two-factor authentication** on. Whoever owns this account
      becomes the Account Holder, and **only the Account Holder can create the
      certificate in Step 2** — so do not use a personal account somebody might take with
      them when they leave.
- [ ] A card for the annual fee

Enrol at <https://developer.apple.com/programs/enroll/>. Apple verifies the organization
against the D-U-N-S record, so a mismatched address will stall it.

[duns]: https://developer.apple.com/support/D-U-N-S/

---

## Step 2 — collect three things

Once the account is approved:

**1. The Team ID** — 10 characters, e.g. `A1B2C3D4E5`.
Developer account → Membership details.

**2. A Developer ID Application certificate**, exported as `.p12` with a password.

> It must be **"Developer ID Application"**. Not "Mac App Distribution" and not "Apple
> Development" — those are for the App Store and for local testing, and neither will
> notarize. Only the Account Holder can create this one.

Create it at Certificates, IDs & Profiles, download it, double-click to add it to
Keychain Access, then right-click it in Keychain → Export → `.p12`, and set a password.

**3. An app-specific password** for notarization.
<https://account.apple.com> → Sign-In and Security → App-Specific Passwords. This is
*not* the Apple Account password.

---

## Step 3 — put them where the build expects them

**Two places. Neither is the codebase.**

### GitHub repository secrets

Settings → Secrets and variables → Actions. The workflow in
`.github/workflows/build-mac.yml` already reads exactly these names:

| Secret | What goes in it |
|---|---|
| `MAC_CSC_LINK` | the `.p12`, **base64 encoded**: `base64 -i cert.p12 \| pbcopy` |
| `MAC_CSC_KEY_PASSWORD` | the password you set when exporting the `.p12` |
| `APPLE_ID` | the Apple Account email |
| `APPLE_APP_SPECIFIC_PASSWORD` | from Step 2.3 — not the account password |
| `APPLE_TEAM_ID` | the 10-character Team ID |

### package.json

One line, and it is the only code change this whole process needs:

```json
"notarize": { "teamId": "REPLACE_WITH_APPLE_TEAM_ID" }
```

Put the real Team ID there. **If you forget, the build stops and tells you** — the
`afterPack` hook refuses as soon as it sees a certificate alongside the placeholder,
rather than letting Apple reject the upload with an error that never mentions this file.

**Never commit the `.p12`, the base64 of it, or any password.** The `.p12` is the
company's identity: anyone holding it can sign software as ReachGiant.

---

## Step 4 — build it

Push a tag. The workflow only runs on `v*` tags and manual dispatch, never on ordinary
pushes:

```bash
git tag v1.0.1 && git push origin v1.0.1
```

Then Actions → Build Giant desktop (macOS) → download the `giant-macos` artifact.

**Build it in CI, not on a laptop.** That is deliberate: a DMG built locally depends on
whose keychain happened to be unlocked, which is exactly how the arm64-only build shipped
unnoticed for months.

---

## Step 5 — check it actually worked

A notarized app and a merely-signed one look identical until a stranger downloads it.
Run this on the downloaded DMG, not on the one you built:

```bash
hdiutil attach Giant-*.dmg -nobrowse -mountpoint /tmp/gm

# 1. signed by us, not ad-hoc. Must name ReachGiant and show a Team ID.
codesign -dv --verbose=4 /tmp/gm/Giant.app 2>&1 | grep -E 'Authority|TeamIdentifier|flags'

# 2. the hardened runtime is on. Look for "runtime" in the flags above --
#    notarization is refused without it.

# 3. the verdict that matters. Must say "accepted" and "source=Notarized Developer ID".
spctl --assess --type execute --verbose=4 /tmp/gm/Giant.app

# 4. the ticket is stapled, so it works offline too.
xcrun stapler validate /tmp/gm/Giant.app

hdiutil detach /tmp/gm
```

`spctl` saying **accepted** is the finish line. Anything else means it is not done,
whatever the build log said.

Also confirm it is still universal — signing and notarizing have nothing to do with
architecture, and it is easy to fix one while breaking the other:

```bash
lipo -archs /tmp/gm/Giant.app/Contents/MacOS/Giant   # expect: x86_64 arm64
```

---

## Things that waste an afternoon

- **The certificate expires**, usually after five years, and **a revoked certificate stops
  apps that were already installed from launching at all**. Put the expiry in a calendar.
- **Notarization needs the hardened runtime**, which needs the entitlements in
  `build/entitlements.mac.plist`. They are already there. Electron will not start without
  the JIT and unsigned-executable-memory ones, so do not "tidy" them away.
- **Notarization is not instant.** Usually minutes, occasionally much longer. A slow
  submission is not a failed one.
- **Apple only notarizes what you upload.** Changing a single byte of the app afterwards
  invalidates the ticket. Never edit a notarized bundle.
- **This work existed once already.** It was written in July 2026 on
  `feature/mac-sign-notarize`, never merged, and the same bug resurfaced five months
  later. If something here is wrong, fix it on `main` rather than on a branch that waits.
