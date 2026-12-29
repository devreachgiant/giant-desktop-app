# Giant — desktop app

A lightweight Electron shell that opens the live Giant web app (`https://giant.reachgiant.com`)
in its own window, with a real app icon, native menus, and system notifications.

**Updates:** Giant itself updates automatically — every Netlify deploy is reflected the next
time the app loads. You only need to rebuild this desktop shell if you change something native
(icon, app name, menus, window behaviour), which is rare.

---

## Run in development

Requires [Node.js](https://nodejs.org) 18+.

```bash
npm install
npm start
```

## Build the installers

You build each platform **on that platform** (a `.dmg` is built on a Mac, a `.exe` on Windows).
Output lands in `dist/`.

> **Mac builds show a security warning on first launch**, because the app is not notarized
> by Apple yet. Users get past it with right-click → Open, once. Fixing that properly needs
> an Apple Developer account — see **[SIGNING.md](SIGNING.md)** for the checklist. Do not
> work around it by shipping an unsigned build; macOS blocks those outright as malware.

```bash
npm run build:mac     # → dist/Giant-1.0.0.dmg      (run on macOS)
npm run build:win     # → dist/Giant Setup 1.0.0.exe (run on Windows)
npm run build:linux   # → dist/Giant-1.0.0.AppImage  (run on Linux)
```

### Don't have both machines? Use the free CI

`.github/workflows/build.yml` builds **both** Mac and Windows automatically on GitHub's runners
(free for public repos; generous free quota for private). To use it:

1. Push this folder to a GitHub repo.
2. Create a tag: `git tag v1.0.0 && git push --tags` (or run the workflow manually from the **Actions** tab).
3. Download the built `.dmg` / `.exe` from the workflow run's **Artifacts**.

---

## First launch (unsigned build)

These builds are **not code-signed** (no paid Apple/Windows certificate), so the OS shows a
one-time warning. This is expected and safe for internal use:

- **macOS:** right-click the app → **Open** → confirm (only the first time).
- **Windows:** on the blue "Windows protected your PC" screen → **More info** → **Run anyway** (only the first time).

If you later want a clean, warning-free install for external clients, add an Apple Developer
certificate (99 $/yr) and/or a Windows code-signing certificate, then enable signing in
`package.json` → `build`.

---

## Customise

- **App URL:** change `GIANT_URL` at the top of `main.js` (or set the `GIANT_URL` env var).
- **Icon:** replace `build/icon.png` with a 1024×1024 PNG. electron-builder generates the
  `.icns` / `.ico` automatically.
- **App name:** change `productName` in `package.json`.
- **Version:** bump `version` in `package.json` before each release.
