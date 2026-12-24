const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mini', {
  command: (name, value) => ipcRenderer.send('mini:command', name, value),
  menu: () => ipcRenderer.send('mini:menu'),
  open: () => ipcRenderer.send('mini:open'),
  onState: handler => { ipcRenderer.on('player:state', (_event, state) => handler(state)); },
  onLanguage: handler => { ipcRenderer.on('language', (_event, language) => handler(language)); },
  onVisible: handler => { ipcRenderer.on('panel:visible', (_event, visible) => handler(visible)); },
  ready: () => ipcRenderer.send('mini:ready'),
});
