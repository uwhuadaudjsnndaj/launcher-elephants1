'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = ['progress', 'play:state', 'update'];

contextBridge.exposeInMainWorld('api', {
  boot: () => ipcRenderer.invoke('app:boot'),
  loginDiscord: () => ipcRenderer.invoke('discord:login'),
  cancelDiscord: () => ipcRenderer.invoke('discord:cancel'),
  logoutDiscord: () => ipcRenderer.invoke('discord:logout'),
  loginPremium: () => ipcRenderer.invoke('auth:premium'),
  loginOffline: (nick) => ipcRenderer.invoke('auth:offline', nick),
  logout: () => ipcRenderer.invoke('auth:logout'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  play: () => ipcRenderer.invoke('game:play'),
  openLog: () => ipcRenderer.invoke('app:openLog'),
  getLog: () => ipcRenderer.invoke('app:getLog'),
  copyLog: () => ipcRenderer.invoke('app:copyLog'),
  clearLog: () => ipcRenderer.invoke('app:clearLog'),
  diagnostics: () => ipcRenderer.invoke('app:diagnostics'),
  openLink: (url) => ipcRenderer.invoke('app:openLink', url),
  pickFolder: () => ipcRenderer.invoke('app:pickFolder'),
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  repair: () => ipcRenderer.invoke('game:repair'),
  clearCache: () => ipcRenderer.invoke('app:clearCache'),
  openFolder: () => ipcRenderer.invoke('game:openFolder'),
  serverStatus: () => ipcRenderer.invoke('server:status'),
  minimize: () => ipcRenderer.send('win:minimize'),
  close: () => ipcRenderer.send('win:close'),
  installUpdate: () => ipcRenderer.send('update:install'),
  on: (channel, cb) => {
    if (CHANNELS.includes(channel)) ipcRenderer.on(channel, (_e, data) => cb(data));
  },
});
