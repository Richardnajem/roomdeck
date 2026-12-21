/* RoomDeck Desktop (Electron): runs the bridge in-process and opens the remote UI. */
import { app, BrowserWindow, dialog, shell, session } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

if (process.platform === 'win32') app.setAppUserModelId('com.richardnajem.roomdeck');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;
let server = null;
let info = null;
let logger = null;
let quitting = false;

const dataDir = path.join(app.getPath('userData'), 'data');
process.env.ROOMDECK_DATA_DIR = dataDir;
process.env.ROOMDECK_PC_AGENT = process.env.ROOMDECK_PC_AGENT
  || (app.isPackaged ? path.join(process.resourcesPath, 'pc-agent.ps1') : path.join(root, 'src', 'pc-agent.ps1'));

async function startBridge() {
  const { loadConfig } = await import('../src/config.js');
  const { ActivityLog } = await import('../src/store.js');
  const { Updater } = await import('../src/updater.js');
  const { createRoomDeckServer } = await import('../src/app.js');
  const cfg = loadConfig(dataDir);
  logger = new ActivityLog();
  const httpsPort = Number(process.env.ROOMDECK_HTTPS_PORT || 8443);
  const httpPort = Number(process.env.ROOMDECK_HTTP_PORT || 8080);
  const updater = new Updater({ feedUrl: cfg.update.feedUrl, logger, autoApply: false });
  server = await createRoomDeckServer({
    cfg,
    dataDir,
    logger,
    updater,
    httpsPort,
    httpPort,
    host: '0.0.0.0',
    desktopLocal: true,
    autoPorts: !process.env.ROOMDECK_HTTPS_PORT && !process.env.ROOMDECK_HTTP_PORT
  });
  info = await server.start();
}

function trustLocalBridge() {
  const port = info.httpsPort;
  session.defaultSession.setCertificateVerifyProc((request, callback) => {
    if (request.hostname === '127.0.0.1' && Number(request.port) === Number(port)) {
      callback(0); // trust only this running bridge on loopback
      return;
    }
    callback(-3); // use Chromium's normal verification for everything else
  });
  // The desktop shell shows the phone and desktop GUI in frames of the same bridge.
  // Allow framing only for this loopback bridge; other origins keep their headers.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    try {
      const u = new URL(details.url);
      if (u.hostname === '127.0.0.1' && Number(u.port) === Number(port)) {
        const headers = { ...details.responseHeaders };
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase();
          if (lower === 'x-frame-options') delete headers[key];
          if (lower === 'content-security-policy') {
            headers[key] = headers[key].map((value) => value.replace(/frame-ancestors[^;]*;?/gi, ''));
          }
        }
        callback({ responseHeaders: headers });
        return;
      }
    } catch { /* fall through */ }
    callback({});
  });
}

function shellPage() {
  return path.join(__dirname, 'shell.html');
}

function createWindow() {
  const iconPath = path.join(root, 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 980,
    minHeight: 660,
    backgroundColor: '#000000',
    show: false,
    autoHideMenuBar: true,
    title: 'RoomDeck',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  const localOrigin = `https://127.0.0.1:${info.httpsPort}`;
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://') && !url.startsWith(localOrigin)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    }
  });
  const query = { url: localOrigin };
  mainWindow.loadFile(shellPage(), { query }).catch(() => {});
}

app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
  try {
    const parsed = new URL(url);
    if (info && parsed.hostname === '127.0.0.1' && Number(parsed.port) === Number(info.httpsPort)) {
      event.preventDefault();
      callback(true);
      return;
    }
  } catch { /* ignore */ }
  callback(false);
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  try {
    await startBridge();
    trustLocalBridge();
    createWindow();
  } catch (err) {
    const portInUse = err?.code === 'EADDRINUSE';
    dialog.showErrorBox(
      'RoomDeck could not start',
      portInUse
        ? `Port ${err.port || ''} is already in use. Close the other RoomDeck bridge window, or set ROOMDECK_HTTPS_PORT and ROOMDECK_HTTP_PORT.`
        : (err?.message || String(err))
    );
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && info) createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', () => {
  if (quitting) return;
  quitting = true;
  try { server?.close?.().catch(() => {}); } catch { /* ignore */ }
});
