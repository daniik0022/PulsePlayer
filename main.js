const { app, BrowserWindow } = require('electron');
const path = require('path');
const discordRpc = require('./discordRpc');
const LastFmManager = require('./lastFm');
const { safeOpenExternal } = require('./main/config');
const { loadAllowedAudioPathsFromBackups } = require('./main/audioFiles');
const { checkYtDlp } = require('./main/providers');
const { registerPulseAudioScheme, setupPulseAudioProtocol } = require('./main/protocol');
const { registerIpcHandlers } = require('./main/ipcHandlers');

let mainWindow = null;
let lastFm = null;

registerPulseAudioScheme();

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 650,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0c0e14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    safeOpenExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      safeOpenExternal(url);
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.on('app-command', (e, cmd) => {
    if (cmd === 'browser-backward') {
      mainWindow.webContents.send('nav-back');
    } else if (cmd === 'browser-forward') {
      mainWindow.webContents.send('nav-forward');
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  loadAllowedAudioPathsFromBackups();
  setupPulseAudioProtocol();
  await checkYtDlp();
  createWindow();
  discordRpc.init();
  lastFm = new LastFmManager();

  registerIpcHandlers({
    getMainWindow: () => mainWindow,
    discordRpc,
    getLastFm: () => lastFm
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  discordRpc.destroy();
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  discordRpc.destroy();
});
