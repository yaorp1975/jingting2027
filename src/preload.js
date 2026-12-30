'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openDialog: () => ipcRenderer.invoke('dialog:open'),
  scanPaths: (paths) => ipcRenderer.invoke('files:scan', paths),
  lyricFor: (audioPath) => ipcRenderer.invoke('lyric:for', audioPath),
  readLyric: (lrcPath) => ipcRenderer.invoke('lyric:read', lrcPath),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch (err) {
      return '';
    }
  },
  winMinimize: () => ipcRenderer.send('win:minimize'),
  winClose: () => ipcRenderer.send('win:close'),
  winToggleTop: () => ipcRenderer.invoke('win:toggle-top'),
  getInitialFiles: () => ipcRenderer.invoke('app:initial-files'),
  onExternalFiles: (cb) => {
    ipcRenderer.on('external:files', (_event, paths) => cb(paths));
  }
});
