// Minimal, safe bridge for pages shown in the main popup window.
// Mainsail itself runs without Node access; only the local setup page uses this.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trayApp', {
    getSettings: () => ipcRenderer.invoke('get-settings'),
    openSettings: () => ipcRenderer.send('open-settings'),
    retry: () => ipcRenderer.send('reload-dashboard'),
    onTheme: (cb) => ipcRenderer.on('theme-updated', (e, theme) => cb(theme))
});
