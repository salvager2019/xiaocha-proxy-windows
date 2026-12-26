'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  onState: cb => ipcRenderer.on('state', (_e, s) => cb(s)),
  onTraffic: cb => ipcRenderer.on('traffic', (_e, t) => cb(t)),
  onLog: cb => ipcRenderer.on('log', (_e, l) => cb(l)),
});
