'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('classdash', {
  /* ---- 看板 ---- */
  getData: () => ipcRenderer.invoke('board:get'),
  hide: () => ipcRenderer.send('board:hide'),
  show: () => ipcRenderer.send('board:show'),

  onData: (cb) => {
    ipcRenderer.on('board:data', (_e, d) => cb(d));
  },
  onReset: (cb) => {
    ipcRenderer.on('board:reset', () => cb());
  },
  onLayout: (cb) => {
    ipcRenderer.on('board:layout', (_e, m) => cb(m));
  },

  /* ---- 配置 ---- */
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (d) => ipcRenderer.invoke('settings:save', d),
    close: () => ipcRenderer.send('settings:close'),
    path: () => ipcRenderer.invoke('settings:path'),
    openFile: () => ipcRenderer.send('settings:open-file'),
    clearScore: () => ipcRenderer.invoke('score:clear'),
    exportData: () => ipcRenderer.invoke('data:export'),
    importData: () => ipcRenderer.invoke('data:import'),
    openBackupFolder: () => ipcRenderer.send('data:open-backup'),
    onReload: (cb) => ipcRenderer.on('settings:reload', (_e, d) => cb(d))
  },

  platform: process.platform
});
