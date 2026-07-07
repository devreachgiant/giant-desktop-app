// Minimal, safe bridge between the page and the Electron shell.
// Only exposes a single reload function used by the update banner.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('giantShell', {
  reload: () => ipcRenderer.send('giant-reload')
});
