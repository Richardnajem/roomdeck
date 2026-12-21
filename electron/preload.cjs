/* Preload for the desktop shell: exposes only bridge pairing information, code reset and firewall helper. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('roomdeckInfo', {
  get: () => ipcRenderer.invoke('bridge:info'),
  newCode: () => ipcRenderer.invoke('bridge:new-code'),
  firewall: () => ipcRenderer.invoke('bridge:firewall'),
  fixFirewall: () => ipcRenderer.invoke('bridge:fix-firewall')
});
