const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('connect', {
  start: viaChat => ipcRenderer.invoke('connect:start', viaChat),
  paste: code => ipcRenderer.invoke('connect:paste', code),
});
