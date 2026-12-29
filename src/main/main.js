'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const database = require('./database');
const { registerIpcHandlers } = require('./ipc-handlers');
const updater = require('./updater');

let mainWindow = null;

// Enforce single instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 1000,
    minHeight: 700,
    title: 'Scout Code Analysis',
    backgroundColor: '#0a0a1a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // The page is local and has no links out, so it may never open or load another one, only reload
  const { webContents } = mainWindow;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event) => {
    if (event.url.split('#')[0] !== webContents.getURL().split('#')[0]) event.preventDefault();
  });

  // Load renderer: `npm run dev` passes --dev so that an old build in dist/ is not shown
  const distPath = path.join(__dirname, '../../dist/index.html');
  if (!process.argv.includes('--dev') && fs.existsSync(distPath)) {
    mainWindow.loadFile(distPath);
  } else {
    mainWindow.loadURL('http://localhost:5173');
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Register IPC Handlers
  registerIpcHandlers(mainWindow);

  // Initialize Auto-Updater
  updater.initUpdater(mainWindow);
}

app.whenReady().then(() => {
  // Initialize SQLite Database
  database.initDatabase();

  createWindow();
});

app.on('window-all-closed', () => app.quit());
