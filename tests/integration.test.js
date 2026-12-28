import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';

import { createRoomDeckServer } from '../src/app.js';
import { ActivityLog } from '../src/store.js';
import { loadConfig, saveConfig, readVersion } from '../src/config.js';
import { LegacyFrameParser, SamsungTizenRemote } from '../src/samsung.js';
import { EiscpStreamParser } from '../src/onkyo.js';

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roomdeck-int-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const loggerStub = { entries: [], log(level, source, message) { this.entries.push({ level, source, message }); } };

async function waitFor(predicate, timeoutMs = 5000, label = 'condition') {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function request({ port, path: requestPath, method = 'GET', headers = {}, body = null, secure = true }) {
  return new Promise((resolve, reject) => {
    const lib = secure ? https : http;
    const req = lib.request({ host: '127.0.0.1', port, path: requestPath, method, headers, rejectUnauthorized: false }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}

/* ------------------------------ mock TV ------------------------------ */
const tvFrame = (payload, tvName = 'MockTV') => {
  const name = Buffer.from(tvName, 'utf8');
  const head = Buffer.alloc(3 + name.length + 2);
  head[0] = 0x02;
  head.writeUInt16LE(name.length, 1);
  name.copy(head, 3);
  head.writeUInt16LE(payload.length, 3 + name.length);
  return Buffer.concat([head, payload]);
};

async function startLegacyTv() {
  const keys = [];
  const handshakes = [];
  const server = net.createServer((socket) => {
    const parser = new LegacyFrameParser();
    socket.on('data', (chunk) => {
      for (const frame of parser.push(chunk)) {
        const p = frame.payload;
        if (p[0] === 0x64) {
          handshakes.push(p);
          socket.write(tvFrame(Buffer.from([0x64, 0x00, 0x01, 0x00])));
        } else if (p[0] === 0x00 && p[1] === 0x00 && p[2] === 0x00) {
          const len = p.readUInt16LE(3);
          keys.push(p.subarray(5, 5 + len).toString('ascii'));
          socket.write(tvFrame(Buffer.from([0x00, 0x00, 0x00, 0x00])));
        }
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port, keys, handshakes };
}

/* ------------------------------ mock Onkyo ------------------------------ */
function onkyoPacket(command) {
  const body = Buffer.from(`!1${command}\r`, 'ascii');
  const header = Buffer.alloc(16);
  header.write('ISCP', 0, 'ascii');
  header.writeUInt32BE(16, 4);
  header.writeUInt32BE(body.length, 8);
  header[12] = 1;
  return Buffer.concat([header, body]);
}

async function startOnkyo() {
  const commands = [];
  const state = {
    power: '01', volume: '28', mute: '00', input: '10', mode: '00',
    zPower: '00', zVolume: '28', zMute: '00', zInput: '23'
  };
  const server = net.createServer((socket) => {
    const parser = new EiscpStreamParser();
    socket.on('data', (chunk) => {
      for (const msg of parser.push(chunk)) {
        commands.push(msg);
        const prefix = msg.slice(0, 3);
        const arg = msg.slice(3);
        const reply = (value) => socket.write(onkyoPacket(`${prefix}${value}`));
        if (arg === 'QSTN') {
          if (prefix === 'ECN') socket.write(onkyoPacket('ECNTX-NR626/60128/XX/ABC123'));
          else if (prefix === 'PWR') reply(state.power);
          else if (prefix === 'MVL') reply(state.volume);
          else if (prefix === 'AMT') reply(state.mute);
          else if (prefix === 'SLI') reply(state.input);
          else if (prefix === 'LMD') reply(state.mode);
          else if (prefix === 'ZPW') reply(state.zPower);
          else if (prefix === 'ZVL') reply(state.zVolume);
          else if (prefix === 'ZMT') reply(state.zMute);
          else if (prefix === 'ZSL') reply(state.zInput);
          continue;
        }
        if (prefix === 'PWR') { state.power = arg; reply(state.power); }
        else if (prefix === 'MVL') { state.volume = arg; reply(state.volume); }
        else if (prefix === 'AMT') { state.mute = arg === 'TG' ? (state.mute === '00' ? '01' : '00') : arg; reply(state.mute); }
        else if (prefix === 'SLI') { state.input = arg; reply(state.input); }
        else if (prefix === 'LMD') {
          if (arg === 'UP') state.mode = '0C';
          else if (arg === 'DOWN') state.mode = '00';
          else state.mode = arg;
          reply(state.mode);
        } else if (prefix === 'ZPW') { state.zPower = arg; reply(state.zPower); }
        else if (prefix === 'ZVL') { state.zVolume = arg; reply(state.zVolume); }
        else if (prefix === 'ZMT') { state.zMute = arg === 'TG' ? (state.zMute === '00' ? '01' : '00') : arg; reply(state.zMute); }
        else if (prefix === 'ZSL') { state.zInput = arg; reply(state.zInput); }
        else if (prefix === 'DIM') reply(arg);
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port, commands, state };
}

/* ------------------------------ mock PC ------------------------------ */
function startMockPc() {
  const pc = new EventEmitter();
  pc.calls = [];
  pc.ready = true;
  pc.host = 'MOCK-PC';
  pc.available = true;
  pc.remoteMouse = { running: true, version: '5.31', authRequired: false };
  pc.lastError = null;
  pc.start = () => {};
  pc.stop = () => {};
  pc.snapshot = () => ({ available: true, ready: true, backend: 'builtin', host: 'MOCK-PC', platform: 'win32', remoteMouse: pc.remoteMouse, lastError: null });
  pc.move = (dx, dy) => pc.calls.push(['move', dx, dy]);
  pc.scroll = (dy, dx) => pc.calls.push(['scroll', dy, dx]);
  pc.click = async (button, action) => {
    if (!['left', 'right', 'middle'].includes(button)) throw new Error('Unknown mouse button.');
    if (!['click', 'down', 'up', 'double'].includes(action)) throw new Error('Unknown mouse action.');
    pc.calls.push(['click', button, action]);
  };
  pc.key = async (combo) => { pc.calls.push(['key', combo]); };
  pc.text = async (text) => { pc.calls.push(['text', text]); };
  pc.media = async (action) => { pc.calls.push(['media', action]); };
  pc.volume = async (direction) => { pc.calls.push(['volume', direction]); };
  pc.launch = async (preset) => { pc.calls.push(['launch', preset]); };
  pc.openUrl = async (url) => { pc.calls.push(['openUrl', url]); };
  pc.windows = async () => ['Notepad', 'Chrome'];
  pc.switchWindow = async (title) => { pc.calls.push(['window', title]); };
  pc.power = async (action) => { pc.calls.push(['power', action]); };
  return pc;
}

test('bridge end-to-end: pairing, PWA files, remote actions and device state (mock TV, Onkyo, PC)', async (t) => {
  const dir = tmp(t);
  const legacy = await startLegacyTv();
  const onkyo = await startOnkyo();
  t.after(() => { legacy.server.close(); onkyo.server.close(); });

  const cfg = loadConfig(dir);
  cfg.pairCode = '246810';
  cfg.devices.tv = { ...cfg.devices.tv, host: '127.0.0.1', protocol: 'legacy', port: legacy.port, mac: 'AA:BB:CC:DD:EE:FF' };
  cfg.devices.onkyo = { ...cfg.devices.onkyo, host: '127.0.0.1', port: onkyo.port, volumeMax: 80 };
  cfg.ui.autoUpdate = false;
  cfg.ui.autoDimSeconds = 0;
  saveConfig(cfg, dir);

  const pc = startMockPc();
  const logger = new ActivityLog({ echo: false });
  const app = await createRoomDeckServer({
    cfg, dataDir: dir, logger, components: { pc }, httpsPort: 0, httpPort: 0, host: '127.0.0.1', udpPort: 0,
    updater: null, autoApplyIdleMs: 999999,
    discoveryFn: async () => [{ type: 'onkyo', host: '10.0.0.55', port: 60128, label: 'Onkyo TX-NR626', detail: 'eISCP on port 60128' }]
  });
  const info = await app.start();
  t.after(async () => { try { await app.close(); } catch { /* ignore */ } });

  /* ---------- LAN discovery advert (used by the Android app to find the PC) ---------- */
  assert.ok(info.udpPort > 0, 'bridge listens for LAN discovery');
  const advert = await new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    const timer = setTimeout(() => { try { sock.close(); } catch { /* ignore */ } reject(new Error('UDP discovery timeout')); }, 2000);
    sock.once('message', (msg) => { clearTimeout(timer); sock.close(); resolve(JSON.parse(msg.toString('utf8'))); });
    sock.once('error', (err) => { clearTimeout(timer); try { sock.close(); } catch { /* ignore */ } reject(err); });
    sock.send('ROOMDECK_DISCOVER', info.udpPort, '127.0.0.1');
  });
  assert.equal(advert.type, 'roomdeck');
  assert.equal(advert.httpsPort, info.httpsPort);
  assert.equal(advert.httpPort, info.httpPort);

  /* ---------- HTTPS static + pairing API + HTTP setup ---------- */
  const html = await request({ port: info.httpsPort, path: '/' });
  assert.equal(html.status, 200);
  assert.match(html.text, /RoomDeck/);
  assert.match(html.headers['content-security-policy'], /default-src 'self'/);
  const manifest = await request({ port: info.httpsPort, path: '/manifest.webmanifest' });
  assert.equal(manifest.status, 200);
  assert.equal(manifest.json.display, 'standalone');
  assert.equal(manifest.json.icons.length, 3);
  assert.equal((await request({ port: info.httpsPort, path: '/app.js' })).status, 200);
  assert.equal((await request({ port: info.httpsPort, path: '/sw.js' })).status, 200);
  assert.equal((await request({ port: info.httpsPort, path: '/icons/icon-192.png' })).status, 200);
  const traversal = await request({ port: info.httpsPort, path: '/..%2fpackage.json' });
  assert.equal(traversal.status, 403);

  const sessionBefore = await request({ port: info.httpsPort, path: '/api/session' });
  assert.equal(sessionBefore.status, 401);
  assert.equal(sessionBefore.json.needsPairing, true);
  const wrong = await request({ port: info.httpsPort, path: '/api/pair', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '000000' }) });
  assert.equal(wrong.status, 403);
  const good = await request({ port: info.httpsPort, path: '/api/pair', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '246810' }) });
  assert.equal(good.status, 200);
  assert.match(good.json.token, /^[a-f0-9]{48}$/);
  const token = good.json.token;
  const session = await request({ port: info.httpsPort, path: '/api/session', headers: { Authorization: `Bearer ${token}` } });
  assert.equal(session.status, 200);
  assert.equal(session.json.paired, true);

  const setup = await request({ port: info.httpPort, path: '/', secure: false });
  assert.equal(setup.status, 200);
  assert.match(setup.text, /Download RoomDeck CA certificate/);
  const ca = await request({ port: info.httpPort, path: '/ca.crt', secure: false });
  assert.equal(ca.status, 200);
  assert.match(ca.text, /BEGIN CERTIFICATE/);

  /* ---------- WebSocket auth ---------- */
  const badWs = new WebSocket(`wss://127.0.0.1:${info.httpsPort}/ws?token=${'0'.repeat(48)}`, { rejectUnauthorized: false });
  const badResult = await new Promise((resolve) => {
    badWs.once('open', () => resolve('open'));
    badWs.once('error', () => resolve('rejected'));
    badWs.once('close', () => resolve('rejected'));
  });
  assert.equal(badResult, 'rejected');

  const ws = new WebSocket(`wss://127.0.0.1:${info.httpsPort}/ws?token=${token}`, { rejectUnauthorized: false });
  t.after(() => { try { ws.terminate(); } catch { /* ignore */ } });
  let latest = null;
  const logs = [];
  const waiters = new Map();
  let rpcSeq = 0;
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString('utf8'));
    if (msg.type === 'state') latest = msg;
    else if (msg.type === 'log') logs.push(msg.entry);
    else if (msg.type === 'result') {
      const waiter = waiters.get(msg.id);
      if (!waiter) return;
      waiters.delete(msg.id);
      clearTimeout(waiter.timer);
      if (msg.ok) waiter.resolve(msg.data); else waiter.reject(new Error(msg.error));
    }
  });
  const rpc = (action, payload = {}) => new Promise((resolve, reject) => {
    const id = `t${++rpcSeq}`;
    const timer = setTimeout(() => { waiters.delete(id); reject(new Error(`RPC timeout: ${action}`)); }, 6000);
    waiters.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, action, ...payload }));
  });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });

  await waitFor(() => latest && latest.tv.connected && latest.onkyo.connected && latest.onkyo.power === true && latest.onkyo.volume === 50, 6000, 'device state');
  assert.equal(latest.version, readVersion());
  assert.equal(latest.tv.activeProtocol, 'legacy');
  assert.equal(latest.tv.port, legacy.port);
  assert.equal(latest.tv.pairing, false);
  assert.equal(latest.onkyo.model, 'TX-NR626');
  assert.equal(latest.onkyo.muted, false);
  assert.equal(latest.onkyo.input, '10');
  assert.equal(latest.onkyo.mode, '00');
  assert.equal(latest.onkyo.zone2.power, false);
  assert.equal(latest.onkyo.zone2.volume, 50);
  assert.equal(latest.onkyo.zone2.input, '23');
  assert.equal(latest.config.devices.tv.host, '127.0.0.1');
  assert.equal('pairCode' in latest.config, false);
  assert.equal(latest.config.devices.tv.mac, 'AA:BB:CC:DD:EE:FF');
  assert.equal(latest.pc.remoteMouse.running, true);
  assert.equal(latest.catalogs.inputs.length, 12);
  assert.ok(legacy.handshakes.length >= 1);
  assert.ok(onkyo.commands.includes('PWRQSTN'));
  assert.ok(onkyo.commands.includes('ECNQSTN'));

  /* ---------- PC actions ---------- */
  await rpc('pc.click', { button: 'left', click: 'click' });
  ws.send(JSON.stringify({ action: 'pc.move', dx: 12, dy: -4 }));
  ws.send(JSON.stringify({ action: 'pc.scroll', dy: -24, dx: 0 }));
  await waitFor(() => pc.calls.some(([m]) => m === 'move') && pc.calls.some(([m]) => m === 'scroll'), 2000, 'fire-and-forget input');
  assert.ok(pc.calls.some(([m, b, a]) => m === 'click' && b === 'left' && a === 'click'));
  await rpc('pc.key', { keys: 'ctrl+c' });
  await rpc('pc.text', { text: 'Hello from RoomDeck' });
  await rpc('pc.media', { media: 'playpause' });
  await rpc('pc.volume', { direction: 'up' });
  await rpc('pc.launch', { preset: 'calculator' });
  await rpc('pc.openUrl', { url: 'https://example.com' });
  assert.deepEqual(await rpc('pc.windows'), { windows: ['Notepad', 'Chrome'] });
  await rpc('pc.window', { title: 'Notepad' });
  await rpc('pc.power', { power: 'monitoroff' });
  for (const expected of [
    ['key', 'ctrl+c'], ['text', 'Hello from RoomDeck'], ['media', 'playpause'], ['volume', 'up'],
    ['launch', 'calculator'], ['openUrl', 'https://example.com'], ['window', 'Notepad'], ['power', 'monitoroff']
  ]) {
    assert.ok(pc.calls.some((call) => JSON.stringify(call) === JSON.stringify(expected)), `missing PC call ${JSON.stringify(expected)}`);
  }
  await assert.rejects(() => rpc('pc.click', { button: 'sideways', click: 'click' }), /Unknown mouse button/);

  /* ---------- TV actions (2013 legacy key names) ---------- */
  await rpc('tv.key', { key: 'home' });
  await rpc('tv.key', { key: 'volup' });
  await rpc('tv.key', { key: 'digit7' });
  await waitFor(() => legacy.keys.length >= 3, 2000, 'TV keys');
  const decodedKeys = legacy.keys.map((b64) => Buffer.from(b64, 'base64').toString('ascii'));
  assert.deepEqual(decodedKeys.slice(-3), ['KEY_CONTENTS', 'KEY_VOLUP', 'KEY_7']);
  await assert.rejects(() => rpc('tv.key', { key: 'NOT_A_KEY' }), /Unknown TV key/);
  await assert.rejects(() => rpc('tv.app', { appId: '111299001912' }), /2013 Samsung TV/);
  await assert.rejects(() => rpc('tv.text', { text: 'hello' }), /does not accept typed text/);
  assert.deepEqual(await rpc('tv.wake'), {});

  /* ---------- Onkyo actions and live state ---------- */
  const before = onkyo.commands.length;
  await rpc('onkyo.power', { on: false });
  await waitFor(() => latest.onkyo.power === false, 2000, 'receiver power off');
  await rpc('onkyo.power', { on: true });
  await waitFor(() => latest.onkyo.power === true, 2000, 'receiver power on');
  await rpc('onkyo.volume', { level: 50 });
  await rpc('onkyo.input', { code: '05' });
  await waitFor(() => latest.onkyo.input === '05' && latest.onkyo.volume === 50, 2000, 'input update');
  await rpc('onkyo.mode', { code: '0C' });
  await waitFor(() => latest.onkyo.mode === '0C', 2000, 'mode update');
  await rpc('onkyo.modeStep', { direction: 'down' });
  await waitFor(() => latest.onkyo.mode === '00', 2000, 'mode step');
  await rpc('onkyo.mute', {});
  await waitFor(() => latest.onkyo.muted === true, 2000, 'mute toggle');
  await rpc('onkyo.volumeStep', { delta: 2 });
  await waitFor(() => latest.onkyo.volume === 53, 2000, 'volume step');
  await rpc('onkyo.zone2.power', { on: true });
  await waitFor(() => latest.onkyo.zone2.power === true, 2000, 'zone 2 on');
  await rpc('onkyo.zone2.input', { code: '29' });
  await rpc('onkyo.zone2.volume', { level: 50 });
  await rpc('onkyo.zone2.mute', {});
  await waitFor(() => latest.onkyo.zone2.input === '29' && latest.onkyo.zone2.muted === true, 2000, 'zone 2 state');
  await rpc('onkyo.raw', { command: 'DIM01' });
  const sent = onkyo.commands.slice(before);
  for (const cmd of ['PWR00', 'PWR01', 'MVL28', 'SLI05', 'LMD0C', 'LMDDOWN', 'AMTTG', 'ZPW01', 'ZSL29', 'ZVL28', 'ZMTTG', 'DIM01']) {
    assert.ok(sent.includes(cmd), `missing Onkyo command ${cmd}`);
  }
  await assert.rejects(() => rpc('onkyo.raw', { command: 'bad command!' }), /three-letter command/);
  await assert.rejects(() => rpc('onkyo.input', { code: 'FF' }), /Unknown input/);

  /* ---------- Settings, discovery, logs, bad actions ---------- */
  const saved = await rpc('config.save', { patch: { pc: { name: 'Predator Test Rig' }, ui: { haptics: false }, onkyo: { host: '127.0.0.1', port: onkyo.port, volumeMax: 80 } } });
  assert.equal(saved.config.devices.pc.name, 'Predator Test Rig');
  await waitFor(() => latest.config.devices.pc.name === 'Predator Test Rig' && latest.config.ui.haptics === false, 2000, 'saved settings');
  await assert.rejects(() => rpc('config.save', { patch: { tv: { protocol: 'nonsense' } } }), /TV protocol/);
  assert.deepEqual(await rpc('discover.start'), { started: true });
  await waitFor(() => latest.discovery.results.length === 1 && latest.discovery.running === false, 3000, 'discovery');
  assert.equal(latest.discovery.results[0].label, 'Onkyo TX-NR626');
  const logData = await rpc('logs.get');
  assert.ok(logData.entries.some((entry) => /Phone paired/.test(entry.message)));
  assert.ok(logData.entries.some((entry) => /Connected to Onkyo/.test(entry.message)));
  await assert.rejects(() => rpc('does.not.exist'), /Unknown action/);
  assert.ok(logs.length >= 0);

  ws.close();
});

test('Android/desktop bridge access: CORS for the APK origin and loopback-only desktop WebSocket', async (t) => {
  const dir = tmp(t);
  const cfg = loadConfig(dir);
  cfg.pairCode = '112233';
  saveConfig(cfg, dir);

  const pc = startMockPc();
  const logger = new ActivityLog({ echo: false });
  const app = await createRoomDeckServer({
    cfg, dataDir: dir, logger, components: { pc }, httpsPort: 0, httpPort: 0, host: '127.0.0.1', udpPort: 0,
    updater: null, autoApplyIdleMs: 999999, desktopLocal: true
  });
  const info = await app.start();
  t.after(async () => { try { await app.close(); } catch { /* ignore */ } });

  const preflight = await request({
    port: info.httpsPort, path: '/api/session', method: 'OPTIONS',
    headers: {
      Origin: 'https://localhost',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,authorization'
    }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], 'https://localhost');
  assert.match(preflight.headers['access-control-allow-headers'], /Authorization/i);
  assert.equal(preflight.headers['access-control-allow-origin'] === '*', false);

  const session = await request({ port: info.httpsPort, path: '/api/session', headers: { Origin: 'https://localhost' } });
  assert.equal(session.status, 401);
  assert.equal(session.headers['access-control-allow-origin'], 'https://localhost');
  assert.equal(session.headers.vary, 'Origin');

  const otherOrigin = await request({ port: info.httpsPort, path: '/api/session', headers: { Origin: 'https://evil.example' } });
  assert.equal(otherOrigin.status, 401);
  assert.equal(otherOrigin.headers['access-control-allow-origin'], undefined);

  const pair = await request({
    port: info.httpsPort, path: '/api/pair', method: 'POST',
    headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: '112233' })
  });
  assert.equal(pair.status, 200);
  assert.match(pair.json.token, /^[a-f0-9]{48}$/);
  assert.equal(pair.headers['access-control-allow-origin'], 'https://localhost');

  // The desktop EXE connects from loopback without a phone token.
  const desktopWs = new WebSocket(`wss://127.0.0.1:${info.httpsPort}/ws`, { rejectUnauthorized: false });
  t.after(() => { try { desktopWs.terminate(); } catch { /* ignore */ } });
  const first = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('desktop WebSocket timeout')), 4000);
    desktopWs.once('error', (err) => { clearTimeout(timer); reject(err); });
    desktopWs.once('message', (raw) => {
      clearTimeout(timer);
      resolve(JSON.parse(raw.toString('utf8')));
    });
  });
  assert.equal(first.type, 'state');
  assert.equal(first.pc.ready, true);
  const metas = [...app.deck.clients.values()];
  assert.equal(metas.length, 1);
  assert.equal(metas[0].desktopLocal, true, 'the loopback desktop socket is marked as the desktop shell');
  desktopWs.close();
});

test('Tizen adapter: ws mock, token save/reuse, text and app launch messages', async (t) => {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => wss.once('listening', resolve));
  const port = wss.address().port;
  const seenTokens = [];
  const seenMessages = [];
  wss.on('connection', (socket, req) => {
    const url = new URL(req.url, 'http://localhost');
    seenTokens.push(url.searchParams.get('token') || '');
    socket.send(JSON.stringify({ event: 'ms.channel.connect', data: { token: 'token-abc-123' } }));
    socket.on('message', (raw) => {
      try { seenMessages.push(JSON.parse(raw.toString('utf8'))); } catch { /* ignore */ }
    });
  });
  t.after(() => {
    for (const client of wss.clients) client.terminate();
    wss.close();
  });

  let savedToken = '';
  const adapter = new SamsungTizenRemote({ host: '127.0.0.1', port, token: '', name: 'RoomDeck', logger: loggerStub, onToken: (value) => { savedToken = value; } });
  t.after(() => adapter.stop());
  let state = adapter.snapshot();
  adapter.on('state', (next) => { state = next; });
  adapter.start();
  await waitFor(() => state.connected === true, 3000, 'Tizen connect');
  assert.equal(savedToken, 'token-abc-123');
  assert.equal(state.pairing, false);
  assert.equal(state.power, 'on');

  await adapter.key('home');
  await adapter.text('Hi TV');
  await adapter.app('111299001912');
  await waitFor(() => seenMessages.length >= 5, 2000, 'Tizen messages');
  assert.equal(seenMessages[0].method, 'ms.remote.control');
  assert.equal(seenMessages[0].params.DataOfCmd, 'KEY_HOME');
  assert.equal(seenMessages[1].params.event, 'custom.remote.textReceived');
  assert.equal(Buffer.from(seenMessages[2].params.Cmd, 'base64').toString('utf8'), 'Hi TV');
  assert.equal(seenMessages[3].params.TypeOfRemote, 'SendInputEnd');
  assert.equal(seenMessages[4].params.event, 'ed.apps.launch');
  assert.equal(seenMessages[4].params.data.appId, '111299001912');
  await assert.rejects(() => adapter.app('bad id!'), /Unknown app/);
  adapter.stop();

  // A second session uses the saved token and must not show the pairing prompt state.
  const second = new SamsungTizenRemote({ host: '127.0.0.1', port, token: savedToken, logger: loggerStub });
  t.after(() => second.stop());
  let secondState = second.snapshot();
  second.on('state', (next) => { secondState = next; });
  second.start();
  await waitFor(() => secondState.connected === true, 3000, 'second Tizen connect');
  assert.equal(seenTokens[1], 'token-abc-123');
});

test('bridge reclaims its default port when the other app releases it', async (t) => {
  const dir = tmp(t);
  const cfg = loadConfig(dir);
  // Another app holds the default phone port (like LogicalDOC held 8443).
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
  const busyPort = blocker.address().port;
  const app = await createRoomDeckServer({
    cfg, dataDir: dir, logger: new ActivityLog({ echo: false }), httpsPort: busyPort, httpPort: 0, host: '127.0.0.1',
    udpPort: 0, autoPorts: true, portRetryMs: 80, autoApplyIdleMs: 999999
  });
  const info = await app.start();
  t.after(async () => { try { await app.close(); } catch { /* ignore */ } });
  assert.notEqual(info.httpsPort, busyPort, 'bridge moved to another port while the default was busy');
  assert.equal((await request({ port: info.httpsPort, path: '/api/session' })).status, 401);

  // The other app stops: the bridge must serve the old address again without a restart.
  await new Promise((resolve) => blocker.close(resolve));
  const reclaimed = await (async () => {
    for (let i = 0; i < 80; i++) {
      try {
        const res = await request({ port: busyPort, path: '/api/session' });
        if (res.json && res.json.ok === false && res.json.needsPairing === true) return res;
      } catch { /* not bound yet */ }
      await sleep(50);
    }
    return null;
  })();
  assert.ok(reclaimed, 'the default port is served again after the other app stops');
  assert.equal(reclaimed.status, 401);
  assert.equal(reclaimed.json.needsPairing, true);
});
