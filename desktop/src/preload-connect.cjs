const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('connect', {
  start: () => ipcRenderer.invoke('connect:start'),
  paste: code => ipcRenderer.invoke('connect:paste', code),
});
