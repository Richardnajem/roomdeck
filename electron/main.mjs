/* RoomDeck Desktop (Electron): runs the bridge in-process and opens the remote UI. */
import { app, BrowserWindow, dialog, shell, session, ipcMain, Tray, Menu, nativeImage } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

if (process.platform === 'win32') app.setAppUserModelId('com.richardnajem.roomdeck');
// Software rendering keeps the background app small: no 100+ MB GPU process held after the window closes.
app.disableHardwareAcceleration();

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;
let tray = null;
let server = null;
let info = null;
let logger = null;
let bridgeCfg = null;
let quitting = false;
let shellTrusted = false;
// Launched by Windows at sign-in: start the bridge and stay in the tray (no window).
const HIDDEN_START = process.argv.includes('--hidden');
let openWindowWhenReady = !HIDDEN_START;

const dataDir = path.join(app.getPath('userData'), 'data');
process.env.ROOMDECK_DATA_DIR = dataDir;
process.env.ROOMDECK_PC_AGENT = process.env.ROOMDECK_PC_AGENT
  || (app.isPackaged ? path.join(process.resourcesPath, 'pc-agent.ps1') : path.join(root, 'src', 'pc-agent.ps1'));

async function startBridge() {
  const { loadConfig } = await import('../src/config.js');
  // startBridge runs once at launch; pairing helpers are imported below on demand.
  const { ActivityLog } = await import('../src/store.js');
  const { Updater } = await import('../src/updater.js');
  const { createRoomDeckServer } = await import('../src/app.js');
  const cfg = loadConfig(dataDir);
  bridgeCfg = cfg;
  applyAutoStart(cfg);
  logger = new ActivityLog();
  const httpsPort = Number(process.env.ROOMDECK_HTTPS_PORT || 8443);
  const httpPort = Number(process.env.ROOMDECK_HTTP_PORT || 8080);
  const updater = new Updater({ feedUrl: cfg.update.feedUrl, logger, autoApply: cfg.ui.autoUpdate !== false });
  // An automatic update restarts the whole app (bridge + window), not only the bridge process.
  const restart = () => {
    if (quitting) return;
    logger?.log('info', 'bridge', 'Restarting RoomDeck for an update…');
    quitting = true;
    try { tray?.destroy(); } catch { /* ignore */ }
    tray = null;
    try { server?.close?.().catch(() => {}); } catch { /* ignore */ }
    setTimeout(() => {
      try { app.relaunch(); } catch { /* ignore */ }
      app.exit(0);
    }, 250);
  };
  server = await createRoomDeckServer({
    cfg,
    dataDir,
    logger,
    updater,
    restart,
    httpsPort,
    httpPort,
    host: '0.0.0.0',
    desktopLocal: true,
    autoPorts: !process.env.ROOMDECK_HTTPS_PORT && !process.env.ROOMDECK_HTTP_PORT
  });
  server.deck.on('config', (next) => {
    bridgeCfg = next;
    applyAutoStart(next);
  });
  info = await server.start();
}

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_APPROVED_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
const STARTUP_VALUE = 'RoomDeck';
const LEGACY_STARTUP_VALUES = ['com.richardnajem.roomdeck'];

function reg(args) {
  try {
    execFileSync('reg.exe', args, { windowsHide: true, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Command that Windows runs at sign-in. Uses the original file for the portable build. */
function autoStartCommand() {
  if (app.isPackaged) {
    const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    return `"${exe}" --hidden`;
  }
  return `"${process.execPath}" "${path.join(root, 'electron', 'main.mjs')}" --hidden`;
}

/**
 * Keep one startup entry in HKCU Run, so Task Manager > Startup apps shows "RoomDeck"
 * and can switch it off and on. Older entries are removed so two bridges never start.
 */
function applyAutoStart(cfg) {
  if (process.platform !== 'win32') return;
  const enabled = cfg?.ui?.startOnBoot !== false;
  try {
    for (const name of LEGACY_STARTUP_VALUES) {
      reg(['delete', RUN_KEY, '/v', name, '/f']);
      reg(['delete', RUN_APPROVED_KEY, '/v', name, '/f']);
    }
    // The old bridge-only Startup folder script would start a second bridge at sign-in.
    const startupDir = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    try { fs.unlinkSync(path.join(startupDir, 'RoomDeckBridge.vbs')); } catch { /* not there */ }
    if (enabled) {
      // Leave StartupApproved alone: a disable made in Task Manager must stay respected.
      reg(['add', RUN_KEY, '/v', STARTUP_VALUE, '/t', 'REG_SZ', '/d', autoStartCommand(), '/f']);
    } else {
      reg(['delete', RUN_KEY, '/v', STARTUP_VALUE, '/f']);
      reg(['delete', RUN_APPROVED_KEY, '/v', STARTUP_VALUE, '/f']);
    }
  } catch { /* startup entry is optional */ }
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

async function pairingInfo() {
  const { localAddresses } = await import('../src/certs.js');
  const { readVersion } = await import('../src/config.js');
  const ips = localAddresses().filter((ip) => ip !== '127.0.0.1');
  const primary = ips[0] || '127.0.0.1';
  const appUrl = `https://${primary}:${info.httpsPort}/`;
  const setupUrl = `http://${primary}:${info.httpPort}/`;
  const pairCode = bridgeCfg?.pairCode || '';
  const connectUrl = `${appUrl}?code=${pairCode}`;
  const apkUrl = 'https://github.com/Richardnajem/roomdeck/releases/latest';
  let qrApp = '';
  let qrSetup = '';
  let qrConnect = '';
  let qrApk = '';
  try {
    const { default: QRCode } = await import('qrcode');
    qrApp = await QRCode.toDataURL(appUrl, { margin: 1, width: 220 });
    qrSetup = await QRCode.toDataURL(setupUrl, { margin: 1, width: 220 });
    qrConnect = await QRCode.toDataURL(connectUrl, { margin: 1, width: 220 });
    qrApk = await QRCode.toDataURL(apkUrl, { margin: 1, width: 220 });
  } catch { /* QR is optional */ }
  return {
    version: readVersion(),
    pairCode,
    appUrl,
    setupUrl,
    connectUrl,
    apkUrl,
    qrConnect,
    qrApk,
    otherApps: ips.slice(1).map((ip) => `https://${ip}:${info.httpsPort}/`),
    httpPort: info.httpPort,
    httpsPort: info.httpsPort,
    caFingerprint: info.caFingerprint,
    qrApp,
    qrSetup,
    paired: Boolean(bridgeCfg?.tokenHash)
  };
}

const FIREWALL_RULE = 'RoomDeck app';
function runNetsh(args) {
  return new Promise((resolve) => {
    execFile('netsh', args, { windowsHide: true }, (err, stdout) => resolve({ ok: !err, stdout: String(stdout || '') }));
  });
}

/** Windows only: is there an inbound allow rule for THIS RoomDeck program file? */
async function firewallStatus() {
  if (process.platform !== 'win32') return { supported: false, allowed: true };
  const exe = path.basename(process.execPath).toLowerCase();
  const rule = await runNetsh(['advfirewall', 'firewall', 'show', 'rule', `name=${FIREWALL_RULE}`]);
  const allowed = rule.ok && rule.stdout.toLowerCase().includes(exe);
  return { supported: true, allowed };
}

/** Ask Windows (UAC prompt) to allow the phone to reach this program and LAN discovery. */
async function fixFirewall() {
  if (process.platform !== 'win32') return { supported: false, allowed: true };
  const scriptPath = path.join(os.tmpdir(), 'roomdeck-firewall.ps1');
  const exe = process.execPath.replace(/'/g, "''");
  fs.writeFileSync(scriptPath, [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `netsh advfirewall firewall delete rule name="${FIREWALL_RULE}" | Out-Null`,
    `netsh advfirewall firewall delete rule name="RoomDeck discovery UDP" | Out-Null`,
    `netsh advfirewall firewall add rule name="${FIREWALL_RULE}" dir=in action=allow program='${exe}' enable=yes profile=any | Out-Null`,
    'netsh advfirewall firewall add rule name="RoomDeck discovery UDP" dir=in action=allow protocol=UDP localport=45678 enable=yes profile=any | Out-Null',
    ''
  ].join('\r\n'), 'utf8');
  await new Promise((resolve) => {
    const psScript = `Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','${scriptPath.replace(/'/g, "''")}')`;
    const child = spawn('powershell.exe', ['-NoProfile', '-Command', psScript], { windowsHide: true });
    child.on('exit', () => resolve());
    child.on('error', () => resolve());
  });
  try { fs.unlinkSync(scriptPath); } catch { /* ignore */ }
  return firewallStatus();
}

function registerShellIpc() {
  ipcMain.handle('bridge:info', () => pairingInfo());
  ipcMain.handle('bridge:firewall', () => firewallStatus());
  ipcMain.handle('bridge:fix-firewall', () => fixFirewall());
  ipcMain.handle('bridge:new-code', async () => {
    const { newPairCode, saveConfig } = await import('../src/config.js');
    if (!bridgeCfg) throw new Error('The bridge is not running.');
    bridgeCfg.pairCode = newPairCode();
    bridgeCfg.tokenHash = null;
    saveConfig(bridgeCfg, dataDir);
    for (const ws of server?.wss?.clients || []) {
      try { ws.close(4001, 'New pairing code'); } catch { /* ignore */ }
    }
    logger?.log('info', 'settings', 'New pairing code created from the desktop window.');
    return pairingInfo();
  });
}

function createWindow() {
  // Touch the Chromium session only when a window exists: at sign-in the app stays main-process only.
  if (!shellTrusted) {
    trustLocalBridge();
    shellTrusted = true;
  }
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
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs')
    }
  });
  // The window is only created when the user asks for it, so show it at once.
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  // Closing the window destroys it (freeing its renderer processes). The bridge stays in the tray.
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

function showMainWindow() {
  if (!info) return;
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return;
  try {
    const iconPath = path.join(root, 'build', 'icon.ico');
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    tray.setToolTip(`RoomDeck — bridge running on port ${info?.httpsPort || 8443}`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open RoomDeck', click: () => showMainWindow() },
      { label: 'Bridge is running for your phone', enabled: false },
      { type: 'separator' },
      { label: 'Quit RoomDeck (stops the bridge)', click: () => { quitting = true; app.quit(); } }
    ]));
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
  } catch { /* tray is optional */ }
}

app.on('second-instance', () => {
  openWindowWhenReady = true;
  if (info) showMainWindow();
});

app.whenReady().then(async () => {
  try {
    await startBridge();
    registerShellIpc();
    createTray();
    if (openWindowWhenReady) createWindow();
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
  // Stay in the tray so the phone keeps its bridge (TV, Onkyo and PC helper) while the window is closed.
});

app.on('before-quit', () => {
  quitting = true;
  try { tray?.destroy(); } catch { /* ignore */ }
  tray = null;
  try { server?.close?.().catch(() => {}); } catch { /* ignore */ }
});
