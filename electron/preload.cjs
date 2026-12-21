/* Preload for the desktop shell: exposes only bridge pairing information and code reset. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('roomdeckInfo', {
  get: () => ipcRenderer.invoke('bridge:info'),
  newCode: () => ipcRenderer.invoke('bridge:new-code')
});
