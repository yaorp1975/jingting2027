'use strict';
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { AUDIO_EXTS, scanPaths, readLyric, findLyricFor } = require('./metadata');

const APP_TITLE = '静听2027';

// 允许无手势自动播放（命令行/关联打开文件时）
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let mainWin = null;
const pendingExternal = [];

function isMediaArg(p) {
  if (!p || typeof p !== 'string' || p.startsWith('-')) return false;
  try {
    if (!fs.existsSync(p)) return false;
    if (fs.statSync(p).isDirectory()) return true;
    const ext = path.extname(p).toLowerCase();
    return AUDIO_EXTS.has(ext) || ext === '.lrc';
  } catch (err) {
    return false;
  }
}

function collectExternalArgs(argv) {
  const out = [];
  for (const a of argv || []) {
    if (isMediaArg(a)) out.push(path.resolve(a));
  }
  return out;
}

function sendExternal(paths) {
  if (!paths.length) return;
  if (mainWin && !mainWin.isDestroyed() && mainWin.webContents) {
    mainWin.webContents.send('external:files', paths);
  } else {
    pendingExternal.push(...paths);
  }
}

function createWindow() {
  Menu.setApplicationMenu(null);
  mainWin = new BrowserWindow({
    width: 900,
    height: 668,
    minWidth: 780,
    minHeight: 600,
    frame: false,
    backgroundColor: '#081f3d',
    show: false,
    title: APP_TITLE,
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false
    }
  });

  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWin.once('ready-to-show', () => {
    mainWin.show();
  });

  mainWin.on('closed', () => {
    mainWin = null;
  });

  mainWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWin.webContents.on('will-navigate', (event) => event.preventDefault());
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWin) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.show();
      mainWin.focus();
    }
    sendExternal(collectExternalArgs(argv.slice(app.isPackaged ? 1 : 2)));
  });

  app.whenReady().then(() => {
    pendingExternal.push(...collectExternalArgs(process.argv.slice(app.isPackaged ? 1 : 2)));
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}

/* ----------------------------- IPC ----------------------------- */

ipcMain.handle('dialog:open', async () => {
  const result = await dialog.showOpenDialog(mainWin, {
    title: '打开音乐文件',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: '音频文件', extensions: ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'] },
      { name: '歌词文件', extensions: ['lrc'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePaths.length) return { tracks: [], lyrics: [] };
  return scanPaths(result.filePaths);
});

ipcMain.handle('files:scan', (_event, paths) => {
  return scanPaths(Array.isArray(paths) ? paths : []);
});

ipcMain.handle('lyric:for', (_event, audioPath) => {
  if (typeof audioPath !== 'string') return null;
  const lrc = findLyricFor(audioPath);
  return lrc ? readLyric(lrc) : null;
});

ipcMain.handle('lyric:read', (_event, lrcPath) => {
  if (typeof lrcPath !== 'string') return null;
  return readLyric(lrcPath);
});

ipcMain.handle('app:initial-files', () => {
  return pendingExternal.splice(0, pendingExternal.length);
});

ipcMain.handle('win:toggle-top', () => {
  if (!mainWin) return false;
  const next = !mainWin.isAlwaysOnTop();
  mainWin.setAlwaysOnTop(next);
  return next;
});

ipcMain.on('win:minimize', () => {
  if (mainWin) mainWin.minimize();
});

ipcMain.on('win:close', () => {
  if (mainWin) mainWin.close();
});
