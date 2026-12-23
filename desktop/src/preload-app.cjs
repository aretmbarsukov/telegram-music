// The bridge for the Luna page (public/js/desktop-bridge.js). The page is
// remote, so it gets only what the mini-player and signing in need.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lunaDesktop', {
  getInitData: () => ipcRenderer.invoke('session:get'),
  requestLogin: () => ipcRenderer.send('session:expired'),
  publish: state => ipcRenderer.send('player:state', state),
  onCommand: handler => { ipcRenderer.on('player:command', (_event, name, value) => handler(name, value)); },
  // Chromium keeps the page running while nobody can see it (see reportShown() in main.js).
  onShown: handler => { ipcRenderer.on('window:shown', (_event, shown) => handler(shown)); },
  onSession: handler => { ipcRenderer.on('session:changed', () => handler()); },
});
