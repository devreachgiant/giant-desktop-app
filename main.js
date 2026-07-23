// Giant — desktop shell (Electron)
// Loads the live Giant web app from Netlify, so every Netlify deploy updates the app
// automatically. This shell rarely changes (icon, menus, window behaviour only).

const { app, BrowserWindow, shell, Menu, nativeImage, ipcMain, session, desktopCapturer } = require('electron');
const path = require('path');

// The live Giant URL. Change this if the domain changes.
const GIANT_URL = process.env.GIANT_URL || 'https://giant.reachgiant.com';

let mainWindow = null;

// Ensure a single running instance — focus the existing window instead of opening a new one.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 380,
    minHeight: 600,
    backgroundColor: '#070707',
    title: 'Giant',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
      // Electron throttles JS timers and background network/WebSocket activity by default
      // once the window loses focus or is occluded. That delays the realtime chat
      // subscription and its notification callbacks — messages arrive late and desktop
      // notifications fire inconsistently. Disabled so chat stays live in the background,
      // matching how Slack/Discord's Electron shells behave.
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  // Load the live app.
  mainWindow.loadURL(GIANT_URL);

  // Open target=_blank / window.open links in the user's default browser, not a new Electron window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      const appHost = new URL(GIANT_URL).host;
      // Keep same-host navigation inside the app; send everything else to the OS browser.
      if (u.host && u.host !== appHost) {
        shell.openExternal(url);
        return { action: 'deny' };
      }
    } catch (_) {}
    return { action: 'allow' };
  });

  // Same logic for in-page navigations to external sites (e.g. Google Docs links).
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const u = new URL(url);
      const appHost = new URL(GIANT_URL).host;
      if (u.host && u.host !== appHost) {
        event.preventDefault();
        shell.openExternal(url);
      }
    } catch (_) {}
  });

  // If the app fails to load (offline at launch), show a simple retry screen.
  mainWindow.webContents.on('did-fail-load', (e, errorCode, errorDesc, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    const html = `data:text/html,${encodeURIComponent(`
      <html><head><meta charset="utf-8"><style>
        html,body{height:100%;margin:0;background:#070707;color:#fff;font-family:-apple-system,Segoe UI,Roboto,sans-serif;display:flex;align-items:center;justify-content:center;}
        .box{text-align:center;max-width:420px;padding:24px}
        h1{font-size:20px;margin:0 0 8px;font-weight:800;letter-spacing:-.02em}
        p{color:#A8A8A8;font-size:14px;line-height:1.55;margin:0 0 20px}
        button{background:#D00400;color:#fff;border:none;border-radius:10px;padding:11px 22px;font-size:14px;font-weight:700;cursor:pointer}
      </style></head><body><div class="box">
        <h1>Can't reach Giant</h1>
        <p>You appear to be offline, or the server isn't responding. Check your connection and try again.</p>
        <button onclick="location.href='${GIANT_URL}'">Retry</button>
      </div></body></html>`)}`;
    mainWindow.loadURL(html);
  });

  buildMenu();

  // ---- Auto-update banner ----
  // Poll a tiny version.json on the live site. When the deployed version differs from
  // the one currently loaded, show a non-intrusive banner letting the user reload when ready.
  mainWindow.webContents.on('did-finish-load', async () => {
    const v = await fetchDeployedVersion();
    if (v) loadedVersion = v;
    updateBannerShown = false;
    startUpdateWatcher();
  });
}

// How often to check for a new deploy (3 minutes).
const UPDATE_POLL_MS = 3 * 60 * 1000;
let loadedVersion = null;
let updateBannerShown = false;
let updateTimer = null;

async function fetchDeployedVersion() {
  try {
    const res = await fetch(GIANT_URL + '/version.json?_=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return null;
    const j = await res.json();
    return (j && j.version) ? String(j.version) : null;
  } catch (_) { return null; }
}

function injectUpdateBanner() {
  if (!mainWindow) return;
  const js = `(function(){
    if (document.getElementById('giant-update-banner')) return;
    var b=document.createElement('div'); b.id='giant-update-banner';
    b.style.cssText='position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#D00400;color:#fff;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:14px;padding:9px 14px;box-shadow:0 4px 20px rgba(0,0,0,.35);';
    var s=document.createElement('span'); s.textContent='A new version of Giant is available.'; b.appendChild(s);
    var r=document.createElement('button'); r.textContent='Reload now';
    r.style.cssText='background:#fff;color:#D00400;border:none;border-radius:7px;padding:6px 14px;font-weight:700;font-size:12.5px;cursor:pointer;font-family:inherit;';
    r.onclick=function(){ if(window.giantShell&&window.giantShell.reload){window.giantShell.reload();}else{location.reload();} };
    var x=document.createElement('button'); x.textContent='Later';
    x.style.cssText='background:transparent;color:#fff;border:1px solid rgba(255,255,255,.55);border-radius:7px;padding:6px 12px;font-weight:600;font-size:12.5px;cursor:pointer;font-family:inherit;';
    x.onclick=function(){ b.remove(); };
    b.appendChild(r); b.appendChild(x);
    document.body.appendChild(b);
  })();`;
  mainWindow.webContents.executeJavaScript(js).catch(() => {});
}

function startUpdateWatcher() {
  if (updateTimer) clearInterval(updateTimer);
  updateTimer = setInterval(async () => {
    if (updateBannerShown) return;
    const v = await fetchDeployedVersion();
    if (v && loadedVersion && v !== loadedVersion) {
      updateBannerShown = true;
      injectUpdateBanner();
    }
  }, UPDATE_POLL_MS);
}

// Page → shell: reload ignoring cache so the new deploy is fetched fresh.
ipcMain.on('giant-reload', () => {
  if (mainWindow) mainWindow.webContents.reloadIgnoringCache();
});

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: 'Giant',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'File',
      submenu: [ isMac ? { role: 'close' } : { role: 'quit' } ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => mainWindow && mainWindow.loadURL(GIANT_URL) },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [ { role: 'minimize' }, { role: 'zoom' }, ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }]) ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  // Set the dock icon on macOS (dev mode).
  if (process.platform === 'darwin' && app.dock) {
    try { app.dock.setIcon(nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png'))); } catch (_) {}
  }

  // Grant media permissions (microphone + camera) so getUserMedia works in the desktop app.
  // Without this, Electron denies getUserMedia → screen recordings capture no microphone/voice,
  // and video meetings have no camera/mic.
  try {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      callback(true); // trusted first-party app (Giant only)
    });
    session.defaultSession.setPermissionCheckHandler(() => true);
  } catch (_) {}

  // Screen sharing / recording: Electron does NOT support navigator.mediaDevices.getDisplayMedia()
  // out of the box — the request must be handled here with desktopCapturer, otherwise screen
  // recording silently fails in the desktop app (while working fine in the browser).
  try {
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      desktopCapturer.getSources({ types: ['screen', 'window'] }).then((sources) => {
        // Prefer a full screen; fall back to the first available source.
        const screenSrc = sources.find(s => s.id.startsWith('screen:')) || sources[0];
        if (screenSrc) callback({ video: screenSrc, audio: 'loopback' });
        else callback({});
      }).catch(() => callback({}));
    }, { useSystemPicker: true });
  } catch (e) {
    // Older Electron without the picker option — register without it.
    try {
      session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
        desktopCapturer.getSources({ types: ['screen', 'window'] }).then((sources) => {
          callback(sources[0] ? { video: sources[0] } : {});
        }).catch(() => callback({}));
      });
    } catch (_) {}
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
