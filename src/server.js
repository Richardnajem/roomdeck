import path from 'node:path';
import os from 'node:os';
import qrcode from 'qrcode-terminal';
import {
  DEFAULT_DATA_DIR, loadConfig, resetPairing, readVersion
} from './config.js';
import { localAddresses } from './certs.js';
import { ActivityLog } from './store.js';
import { Updater } from './updater.js';
import { createRoomDeckServer } from './app.js';

function lanUrls(port) {
  return localAddresses().filter((ip) => ip !== '127.0.0.1').map((ip) => `https://${ip}:${port}`);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dataDir = DEFAULT_DATA_DIR;
  const version = readVersion();

  if (args.has('--new-code')) {
    const cfg = resetPairing(dataDir);
    console.log('');
    console.log(`RoomDeck ${version} — new pairing code: ${cfg.pairCode}`);
    console.log('Start the bridge again and enter this code on the phone.');
    console.log('Any phone paired before is now disconnected.');
    console.log('');
    return;
  }

  const cfg = loadConfig(dataDir);
  const logger = new ActivityLog({ echo: true });
  const httpsPort = Number(process.env.ROOMDECK_HTTPS_PORT || 8443);
  const httpPort = Number(process.env.ROOMDECK_HTTP_PORT || 8080);
  const host = process.env.ROOMDECK_HOST || '0.0.0.0';

  const updater = new Updater({
    currentVersion: version,
    feedUrl: cfg.update.feedUrl,
    logger,
    autoApply: Boolean(cfg.ui.autoUpdate)
  });

  let app = null;
  const restart = () => {
    logger.log('info', 'bridge', 'Restarting for an update…');
    const finish = () => process.exit(75);
    if (app) app.close().then(finish).catch(finish);
    else finish();
  };

  app = await createRoomDeckServer({
    cfg, dataDir, logger, updater, restart, httpsPort, httpPort, host,
    autoPorts: !process.env.ROOMDECK_HTTPS_PORT && !process.env.ROOMDECK_HTTP_PORT
  });

  let info;
  try {
    info = await app.start();
  } catch (err) {
    console.error('');
    console.error(`RoomDeck could not start: ${err.message}`);
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${err.port || ''} is already in use. Close the other RoomDeck window or set ROOMDECK_HTTPS_PORT / ROOMDECK_HTTP_PORT.`);
    }
    console.error('');
    process.exitCode = 1;
    return;
  }

  const urls = lanUrls(info.httpsPort);
  const appUrl = urls[0] || info.publicUrl;
  const setupUrl = urls[0] ? `http://${urls[0].split('://')[1].replace(`:${info.httpsPort}`, `:${info.httpPort}`)}` : `http://127.0.0.1:${info.httpPort}`;

  console.log('');
  console.log('  ┌──────────────────────────────────────────────────────┐');
  console.log(`  │  RoomDeck ${version.padEnd(40)} │`);
  console.log('  └──────────────────────────────────────────────────────┘');
  console.log('');
  console.log(`  Pairing code:  ${cfg.pairCode}`);
  console.log('  (Type this in the phone app. It stays the same until you run "npm run new-code".)');
  console.log('');
  console.log(`  Phone app:     ${appUrl}`);
  console.log(`  First-time setup (certificate + steps): ${setupUrl}`);
  console.log(`  Connect link (opens the app and pairs by itself): ${appUrl}/?code=${cfg.pairCode}`);
  console.log('  Android app: https://github.com/Richardnajem/roomdeck/releases/latest');
  console.log(`  PC helper:     ${process.platform === 'win32' ? 'built-in Windows input' : 'not available on this OS'}`);
  console.log('');
  if (!urls.length) {
    console.log('  No Wi-Fi/LAN IPv4 address was found. Connect this PC to the same Wi-Fi as the phone.');
  } else if (urls.length > 1) {
    console.log('  Other addresses for this PC:');
    for (const url of urls.slice(1)) console.log(`    ${url}`);
    console.log('');
  }
  console.log('  First time on the phone:');
  console.log('   1. Open the setup address above and install the RoomDeck CA certificate.');
  console.log('   2. Open the phone app address and install RoomDeck from Chrome (⋮ → Install app).');
  console.log('   3. Enter the pairing code, then add the TV and receiver IP addresses in Settings.');
  console.log('');
  console.log('  If Windows asks about the firewall, allow Node.js on Private networks.');
  console.log('  Phone and PC must be on the same Wi-Fi. Press Ctrl+C to stop.');
  console.log('');
  console.log('  Setup QR (certificate + steps):');
  qrcode.generate(setupUrl, { small: true });
  console.log('  Connect QR (scan with the phone camera: installs the app and pairs by itself):');
  qrcode.generate(`${appUrl}/?code=${cfg.pairCode}`, { small: true });

  const shutdown = async () => {
    console.log('\nStopping RoomDeck…');
    try { await app.close(); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('RoomDeck failed to start:', err);
  process.exit(1);
});
