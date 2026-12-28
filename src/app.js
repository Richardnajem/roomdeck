import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dgram from 'node:dgram';
import os from 'node:os';
import { WebSocketServer } from 'ws';
import {
  PUBLIC_DIR, DEFAULT_DATA_DIR, saveConfig, readVersion
} from './config.js';
import { ensureCertificates, localAddresses } from './certs.js';
import { checkPairCode, isValidToken, issueToken, PairLimiter } from './auth.js';
import { ActivityLog } from './store.js';
import { RoomDeck, maxMessageBytes } from './roomdeck.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' wss: ws:; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function readBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Request is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extraHeaders
  });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let relative;
  try {
    relative = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  if (relative === '/' || relative === '') relative = '/index.html';
  const target = path.resolve(PUBLIC_DIR, `.${relative}`);
  const root = path.resolve(PUBLIC_DIR) + path.sep;
  if (!target.startsWith(root)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  fs.stat(target, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      res.end('Not found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': (ext === '.png' || ext === '.svg' || ext === '.ico') ? 'public, max-age=3600' : 'no-cache',
      ...SECURITY_HEADERS
    };
    if (ext === '.js') headers['Service-Worker-Allowed'] = '/';
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(target).pipe(res);
  });
}

function firstLanIp() {
  // Use the ranked Wi-Fi/Ethernet LAN address, not the first adapter (Tailscale, VMware, link-local).
  return localAddresses().find((ip) => ip !== '127.0.0.1') || '127.0.0.1';
}

function setupPage({ httpsPort, httpPort, appUrl, fingerprint }) {
  const url = escapeHtml(appUrl);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#000000">
<title>RoomDeck setup</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #000; color: #c9c9cf; font: 16px/1.5 system-ui, sans-serif; padding: 28px 20px 48px; }
  main { max-width: 560px; margin: 0 auto; }
  .mark { width: 36px; height: 36px; border-radius: 12px; background: radial-gradient(circle at 30% 30%, #d7a64a, #6d4b16); display: inline-block; vertical-align: middle; margin-right: 10px; }
  h1 { font-size: 26px; font-weight: 600; color: #f0f0f2; margin: 0 0 6px; display: flex; align-items: center; }
  p { color: #9a9aa3; margin: 10px 0; }
  ol { padding-left: 22px; }
  li { margin: 12px 0; }
  code { background: #111; border: 1px solid #222; padding: 2px 6px; border-radius: 6px; color: #d7a64a; }
  a.btn { display: block; text-align: center; text-decoration: none; padding: 15px 18px; border-radius: 14px; margin: 14px 0; font-weight: 600; }
  .primary { background: #d7a64a; color: #1a1305; }
  .secondary { background: #0b0b0c; border: 1px solid #2a2a2e; color: #e7e7ea; }
  .small { font-size: 13px; color: #77777f; }
  .note { background: #0a0a0b; border: 1px solid #222226; border-radius: 14px; padding: 14px 16px; margin-top: 22px; }
  .fp { word-break: break-all; font-family: ui-monospace, monospace; font-size: 11px; color: #77777f; }
</style>
</head>
<body>
<main>
  <h1><span class="mark"></span>RoomDeck setup</h1>
  <p>One-time setup for your Galaxy S24 Ultra. Keep the phone and PC on the same Wi-Fi.</p>
  <ol>
    <li><strong>Download and install the local certificate.</strong> Tap the button below, then open <em>Settings → Security and privacy → More security settings → Install a certificate → CA certificate → Install anyway</em> and pick the downloaded file.
      <a class="btn secondary" href="/ca.crt" download="roomdeck-ca.crt">Download RoomDeck CA certificate</a>
      <div class="fp">SHA-256: ${escapeHtml(fingerprint)}</div>
    </li>
    <li><strong>Open the remote.</strong> After Android accepts the certificate, Chrome opens it without a warning.
      <a class="btn primary" href="${url}">Open RoomDeck</a>
    </li>
    <li><strong>Install the app.</strong> In Chrome tap <em>⋮ → Install app</em> (or <em>Add to Home screen</em>).</li>
    <li><strong>Pair.</strong> Type the 6-digit code shown in the RoomDeck window on the PC.</li>
  </ol>
  <div class="note small">
    The certificate is only trusted on this phone and only for RoomDeck. The phone talks straight to this PC over your local network. No account and no cloud relay.
  </div>
  <p class="small">Secure address: <code>https://&lt;PC-IP&gt;:${httpsPort}</code> · Setup address: <code>http://&lt;PC-IP&gt;:${httpPort}</code></p>
</main>
</body>
</html>`;
}

/**
 * Build the HTTPS PWA server, the HTTP certificate setup server, pairing API and WebSocket endpoint.
 * Tests can pass port 0, temp dataDir and mock components.
 */
export async function createRoomDeckServer({
  cfg, dataDir = DEFAULT_DATA_DIR, logger = null, components = {}, updater = null,
  restart = null, httpsPort = 8443, httpPort = 8080, host = '0.0.0.0', certDir = null,
  discoveryFn = undefined, autoApplyIdleMs = 4000, enablePortScan = undefined, desktopLocal = false,
  autoPorts = false, udpPort = Number(process.env.ROOMDECK_UDP_PORT || 45678),
  portRetryMs = 30000
} = {}) {
  if (!cfg) throw new Error('createRoomDeckServer needs a config object.');
  if (!logger) logger = new ActivityLog({ echo: false });
  const certs = ensureCertificates({ certDir: certDir || path.join(dataDir, 'certs'), ips: localAddresses() });
  const deck = new RoomDeck({
    cfg, dataDir, logger, components, updater, restart, discoveryFn, autoApplyIdleMs,
    version: readVersion()
  });
  const limiter = new PairLimiter();
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes });
  // The Android APK serves its page from https://localhost and calls this bridge across origins.
  const CORS_ORIGINS = new Set(['https://localhost', 'http://localhost', 'capacitor://localhost']);
  const isLoopback = (address) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
  let sessions = new Map(); // ws -> ip

  async function handleHttpsRequest(req, res) {
    try {
      const url = new URL(req.url, 'https://roomdeck.local');
      const pathname = url.pathname;
      const ip = req.socket.remoteAddress || 'unknown';
      const origin = String(req.headers.origin || '');
      const corsAllowed = CORS_ORIGINS.has(origin);
      const cors = corsAllowed ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};

      if (req.method === 'OPTIONS' && pathname.startsWith('/api/') && corsAllowed) {
        res.writeHead(204, {
          ...SECURITY_HEADERS,
          ...cors,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Max-Age': '600'
        });
        res.end();
        return;
      }

      if (pathname === '/api/session' && req.method === 'GET') {
        const auth = String(req.headers.authorization || '');
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        const valid = isValidToken(token, cfg);
        if (valid) sendJson(res, 200, { ok: true, paired: true, version: readVersion() }, cors);
        else sendJson(res, 401, { ok: false, paired: false, needsPairing: !cfg.tokenHash }, cors);
        return;
      }

      if (pathname === '/api/pair' && req.method === 'POST') {
        const brake = limiter.check(ip);
        if (!brake.allowed) {
          sendJson(res, 429, { ok: false, error: `Too many wrong codes. Try again in ${brake.retryAfter} seconds.` }, { ...cors, 'Retry-After': String(brake.retryAfter) });
          return;
        }
        let payload;
        try {
          payload = JSON.parse(await readBody(req, 2048));
        } catch {
          sendJson(res, 400, { ok: false, error: 'Pairing request is not valid.' }, cors);
          return;
        }
        // No code supplied: pair automatically over the local network. Any code is still accepted.
        const supplied = String(payload?.code ?? '').trim();
        if (supplied && !checkPairCode(supplied, cfg)) {
          limiter.fail(ip);
          logger.log('warn', 'phone', `Wrong pairing code from ${ip}.`);
          sendJson(res, 403, { ok: false, error: 'Wrong pairing code. Use the 6 digits in the RoomDeck window on the PC.' }, cors);
          return;
        }
        const token = issueToken(cfg);
        cfg.pairedAt = new Date().toISOString();
        saveConfig(cfg, dataDir);
        limiter.succeed(ip);
        logger.log('info', 'phone', supplied ? `Phone paired with code from ${ip}.` : `Phone auto-paired without code from ${ip}.`);
        // Drop any older phone session: one active pairing at a time.
        for (const [ws, meta] of sessions) {
          if (meta.ip !== ip) {
            try { ws.close(4001, 'Paired from another phone'); } catch { /* ignore */ }
          }
        }
        sendJson(res, 200, { ok: true, token }, cors);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { ok: false, error: 'Not found.' });
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
        res.end('Method not allowed');
        return;
      }
      serveStatic(req, res, pathname);
    } catch (err) {
      logger.log('error', 'bridge', `HTTPS request failed: ${err.message}`);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'Bridge error.' });
      else res.end();
    }
  }
  const httpsServer = https.createServer({ cert: certs.serverCertPem, key: certs.serverKeyPem }, handleHttpsRequest);

  function handleUpgrade(req, socket, head) {
    let url;
    try {
      url = new URL(req.url, 'https://roomdeck.local');
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const token = url.searchParams.get('token') || '';
    const localDesktop = desktopLocal && isLoopback(req.socket.remoteAddress);
    if (!isValidToken(token, cfg) && !localDesktop) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const ip = req.socket.remoteAddress || 'unknown';
      sessions.set(ws, { ip });
      ws.on('close', () => sessions.delete(ws));
      deck.addClient(ws, { ip, desktopLocal: localDesktop });
    });
  }
  httpsServer.on('upgrade', handleUpgrade);

  let publicUrl = `https://${firstLanIp()}:${httpsPort === 0 ? 'PORT' : httpsPort}`;
  function handleHttpRequest(req, res) {
    try {
      const url = new URL(req.url, 'http://roomdeck.local');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method not allowed');
        return;
      }
      if (url.pathname === '/ca.crt') {
        res.writeHead(200, {
          'Content-Type': 'application/x-x509-ca-cert',
          'Content-Disposition': 'attachment; filename="roomdeck-ca.crt"',
          'Content-Length': Buffer.byteLength(certs.caCertPem),
          'Cache-Control': 'no-store'
        });
        res.end(req.method === 'HEAD' ? undefined : certs.caCertPem);
        return;
      }
      const hostHeader = String(req.headers.host || '').split(':')[0] || firstLanIp();
      const actualHttps = httpsServer.address()?.port || httpsPort;
      const actualHttp = httpServer.address()?.port || httpPort;
      const httpsSuffix = actualHttps ? `:${actualHttps}` : '';
      const appUrl = `https://${hostHeader}${httpsSuffix}/`;
      const html = setupPage({ httpsPort: actualHttps || 8443, httpPort: actualHttp || 8080, appUrl, fingerprint: certs.caFingerprint });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html), 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : html);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Setup page error');
    }
  }
  const httpServer = http.createServer(handleHttpRequest);

  httpServer.on('clientError', (err, socket) => {
    try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch { /* ignore */ }
  });

  function portAvailable(port, h) {
    return new Promise((resolve) => {
      const probe = net.createServer();
      probe.once('error', () => resolve(false));
      probe.once('listening', () => probe.close(() => resolve(true)));
      probe.listen(port, h);
    });
  }

  async function freePortNear(firstPort, h, tries = 20) {
    for (let port = firstPort; port < firstPort + tries && port <= 65535; port++) {
      if (await portAvailable(port, h)) return port;
    }
    return null;
  }

  let udpSocket = null;
  function startUdpAdvert() {
    if (udpPort === null || udpPort === false) return Promise.resolve(null);
    return new Promise((resolve) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      let settled = false;
      const done = (port) => { if (!settled) { settled = true; resolve(port); } };
      socket.on('error', (err) => {
        logger.log('warn', 'bridge', `LAN discovery is off: ${err.message}`);
        try { socket.close(); } catch { /* ignore */ }
        if (udpSocket === socket) udpSocket = null;
        done(null);
      });
      socket.on('message', (msg, rinfo) => {
        if (msg.toString('utf8').trim() !== 'ROOMDECK_DISCOVER') return;
        const https = httpsServer.address()?.port;
        const http = httpServer.address()?.port;
        if (!https) return;
        const hosts = localAddresses().filter((ip) => !ip.startsWith('127.') && !ip.startsWith('169.254.'));
        const reply = Buffer.from(JSON.stringify({
          type: 'roomdeck',
          httpsPort: https,
          httpPort: http,
          version: readVersion(),
          urls: hosts.map((ip) => `https://${ip}:${https}`)
        }));
        socket.send(reply, rinfo.port, rinfo.address, () => {});
        // Also answer from each LAN interface, so a VPN or virtual adapter on the PC
        // cannot route the reply (and its source address) away from the Wi-Fi network.
        for (const ip of hosts) {
          let sender = null;
          try {
            sender = dgram.createSocket('udp4');
            sender.bind({ address: ip, port: 0 }, () => {
              sender.send(reply, rinfo.port, rinfo.address, () => {
                try { sender.close(); } catch { /* ignore */ }
              });
            });
            sender.on('error', () => { try { sender.close(); } catch { /* ignore */ } });
          } catch {
            try { sender?.close(); } catch { /* ignore */ }
          }
        }
      });
      socket.bind(udpPort, '0.0.0.0', () => {
        udpSocket = socket;
        done(socket.address().port);
      });
    });
  }

  function listen(server, port) {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve(server.address());
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    });
  }

  // When another app held 8443/8080 at start, RoomDeck moved to the next free port.
  // Keep checking the default ports and serve there too once they are free again, so
  // phones with the old address saved (the installed PWA) work without re-pairing.
  const extraServers = [];
  let reclaimTimer = null;
  function stopReclaim() {
    if (reclaimTimer) { clearInterval(reclaimTimer); reclaimTimer = null; }
  }
  function makeExtraHttpsServer() {
    const server = https.createServer({ cert: certs.serverCertPem, key: certs.serverKeyPem }, handleHttpsRequest);
    server.on('upgrade', handleUpgrade);
    return server;
  }
  function bindExtra(makeServer, port) {
    return new Promise((resolve) => {
      const server = makeServer();
      server.once('error', () => { try { server.close(); } catch { /* ignore */ } resolve(false); });
      server.once('listening', () => { extraServers.push(server); resolve(true); });
      server.listen(port, host);
    });
  }
  function startReclaimPreferredPorts(pendingHttps, pendingHttp) {
    const state = { https: pendingHttps, http: pendingHttp };
    const check = async () => {
      if (state.https && await portAvailable(state.https, host)) {
        if (await bindExtra(makeExtraHttpsServer, state.https)) {
          logger.log('ok', 'bridge', `Port ${state.https} is free again. The phone app now also works on its old address.`);
          state.https = null;
        }
      }
      if (state.http && await portAvailable(state.http, host)) {
        if (await bindExtra(() => http.createServer(handleHttpRequest), state.http)) {
          logger.log('ok', 'bridge', `Port ${state.http} is free again. The setup page now also works on its old address.`);
          state.http = null;
        }
      }
      if (!state.https && !state.http) stopReclaim();
    };
    reclaimTimer = setInterval(() => { check().catch(() => {}); }, Math.max(50, portRetryMs));
    if (reclaimTimer.unref) reclaimTimer.unref();
  }

  return {
    deck, httpsServer, httpServer, wss, logger, certs,
    get httpsPort() { return httpsServer.address()?.port ?? null; },
    get httpPort() { return httpServer.address()?.port ?? null; },
    get publicUrl() { return publicUrl; },
    async start() {
      let wantedHttps = httpsPort;
      let wantedHttp = httpPort;
      let usedFallback = false;
      let fellBackHttps = false;
      let fellBackHttp = false;
      if (autoPorts) {
        if (wantedHttps !== 0 && !(await portAvailable(wantedHttps, host))) {
          const found = await freePortNear(wantedHttps + 1, host);
          if (found == null) throw Object.assign(new Error(`Port ${wantedHttps} is already in use.`), { code: 'EADDRINUSE', port: wantedHttps });
          usedFallback = true;
          fellBackHttps = true;
          logger.log('warn', 'bridge', `Port ${wantedHttps} is in use by another app. Using ${found} for the phone app instead.`);
          wantedHttps = found;
        }
        if (wantedHttp !== 0 && !(await portAvailable(wantedHttp, host))) {
          const found = await freePortNear(wantedHttp + 1, host);
          if (found == null) throw Object.assign(new Error(`Port ${wantedHttp} is already in use.`), { code: 'EADDRINUSE', port: wantedHttp });
          usedFallback = true;
          fellBackHttp = true;
          logger.log('warn', 'bridge', `Port ${wantedHttp} is in use by another app. Using ${found} for the setup page instead.`);
          wantedHttp = found;
        }
      }
      const h = await listen(httpsServer, wantedHttps);
      let s = null;
      try {
        s = await listen(httpServer, wantedHttp);
      } catch (err) {
        await new Promise((resolve) => httpsServer.close(resolve));
        throw err;
      }
      if (httpsPort === 0 || usedFallback) publicUrl = `https://${firstLanIp()}:${h.port}`;
      const udp = await startUdpAdvert();
      deck.start();
      if (autoPorts && (fellBackHttps || fellBackHttp)) {
        startReclaimPreferredPorts(fellBackHttps ? httpsPort : null, fellBackHttp ? httpPort : null);
      }
      return { httpsPort: h.port, httpPort: s.port, udpPort: udp, publicUrl, caCertPath: certs.caCertPath, caFingerprint: certs.caFingerprint };
    },
    async close() {
      deck.stop();
      if (udpSocket) {
        const socket = udpSocket;
        udpSocket = null;
        try { socket.close(); } catch { /* ignore */ }
      }
      stopReclaim();
      for (const ws of wss.clients) {
        try { ws.close(1001, 'Server closing'); } catch { /* ignore */ }
      }
      await Promise.all([
        new Promise((resolve) => httpServer.close(() => resolve())),
        new Promise((resolve) => httpsServer.close(() => resolve())),
        ...extraServers.map((server) => new Promise((resolve) => server.close(() => resolve()))),
        new Promise((resolve) => wss.close(() => resolve()))
      ]);
    }
  };
}
