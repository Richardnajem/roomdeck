import net from 'node:net';
import dgram from 'node:dgram';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

/**
 * Canonical names used by the PWA, with the exact key for each Samsung protocol.
 * The UA85S9AR is a 2013 model, so its "Home" key is KEY_CONTENTS and power-off is KEY_POWEROFF.
 */
export const TV_KEYS = {
  power: { legacy: 'KEY_POWEROFF', tizen: 'KEY_POWER' },
  home: { legacy: 'KEY_CONTENTS', tizen: 'KEY_HOME' },
  back: { legacy: 'KEY_RETURN', tizen: 'KEY_RETURN' },
  up: { legacy: 'KEY_UP', tizen: 'KEY_UP' },
  down: { legacy: 'KEY_DOWN', tizen: 'KEY_DOWN' },
  left: { legacy: 'KEY_LEFT', tizen: 'KEY_LEFT' },
  right: { legacy: 'KEY_RIGHT', tizen: 'KEY_RIGHT' },
  enter: { legacy: 'KEY_ENTER', tizen: 'KEY_ENTER' },
  menu: { legacy: 'KEY_MENU', tizen: 'KEY_MENU' },
  source: { legacy: 'KEY_SOURCE', tizen: 'KEY_SOURCE' },
  guide: { legacy: 'KEY_GUIDE', tizen: 'KEY_GUIDE' },
  info: { legacy: 'KEY_INFO', tizen: 'KEY_INFO' },
  tools: { legacy: 'KEY_TOOLS', tizen: 'KEY_TOOLS' },
  chlist: { legacy: 'KEY_CH_LIST', tizen: 'KEY_CH_LIST' },
  chup: { legacy: 'KEY_CHUP', tizen: 'KEY_CHUP' },
  chdown: { legacy: 'KEY_CHDOWN', tizen: 'KEY_CHDOWN' },
  volup: { legacy: 'KEY_VOLUP', tizen: 'KEY_VOLUP' },
  voldown: { legacy: 'KEY_VOLDOWN', tizen: 'KEY_VOLDOWN' },
  mute: { legacy: 'KEY_MUTE', tizen: 'KEY_MUTE' },
  red: { legacy: 'KEY_RED', tizen: 'KEY_RED' },
  green: { legacy: 'KEY_GREEN', tizen: 'KEY_GREEN' },
  yellow: { legacy: 'KEY_YELLOW', tizen: 'KEY_YELLOW' },
  blue: { legacy: 'KEY_BLUE', tizen: 'KEY_BLUE' },
  play: { legacy: 'KEY_PLAY', tizen: 'KEY_PLAY' },
  pause: { legacy: 'KEY_PAUSE', tizen: 'KEY_PAUSE' },
  stop: { legacy: 'KEY_STOP', tizen: 'KEY_STOP' },
  rewind: { legacy: 'KEY_REWIND', tizen: 'KEY_REWIND' },
  ff: { legacy: 'KEY_FF', tizen: 'KEY_FF' },
  record: { legacy: 'KEY_REC', tizen: 'KEY_REC' },
  media: { legacy: 'KEY_MEDIA', tizen: 'KEY_MEDIA' },
  hdmi: { legacy: 'KEY_HDMI', tizen: 'KEY_HDMI' },
  tv: { legacy: 'KEY_TV', tizen: 'KEY_TV' },
  sleep: { legacy: 'KEY_SLEEP', tizen: 'KEY_SLEEP' },
  exit: { legacy: 'KEY_EXIT', tizen: 'KEY_EXIT' },
  pip: { legacy: 'KEY_PIP', tizen: 'KEY_PIP' },
  subtitle: { legacy: 'KEY_SUBTITLE', tizen: 'KEY_SUBTITLE' },
  channel: { legacy: 'KEY_CHANNEL', tizen: 'KEY_CHANNEL' },
  search: { legacy: 'KEY_SEARCH', tizen: 'KEY_SEARCH' },
  ...Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`digit${n}`, { legacy: `KEY_${n}`, tizen: `KEY_${n}` }]))
};

/** App IDs for the modern Tizen launch API. Legacy 2013 TVs open apps from Smart Hub instead. */
export const TIZEN_APPS = [
  { id: '3201907018807', label: 'Netflix' },
  { id: '111299001912', label: 'YouTube' },
  { id: '3201910019365', label: 'Prime Video' },
  { id: '3201901017640', label: 'Disney+' },
  { id: '3201512006963', label: 'Plex' },
  { id: '3201606009684', label: 'Spotify' },
  { id: '3201807016597', label: 'Apple TV' }
];

export function tvBaseState(protocol, host = '') {
  return {
    configured: Boolean(host),
    protocol,
    activeProtocol: null,
    host,
    port: null,
    connected: false,
    pairing: false,
    power: null,
    lastError: null
  };
}

/* ------------------------------------------------------------------ */
/* Wake-on-LAN                                                         */
/* ------------------------------------------------------------------ */

export function macToBytes(mac) {
  const clean = String(mac || '').trim().toUpperCase().replace(/-/g, ':');
  if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(clean)) throw new Error('Add a valid TV MAC address in Settings first.');
  return Buffer.from(clean.split(':').map((part) => parseInt(part, 16)));
}

export function buildMagicPacket(mac) {
  const bytes = macToBytes(mac);
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i += 1) bytes.copy(packet, 6 + i * 6);
  return packet;
}

function lanTargets() {
  const targets = new Set(['255.255.255.255']);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      const a = entry.address.split('.').map(Number);
      const m = entry.netmask.split('.').map(Number);
      targets.add(a.map((part, i) => (part & m[i]) | (~m[i] & 255)).join('.'));
    }
  }
  return [...targets];
}

export async function sendWakeOnLan(mac, { port = 9, count = 3 } = {}) {
  const packet = buildMagicPacket(mac);
  const targets = lanTargets();
  const socket = dgram.createSocket('udp4');
  await new Promise((resolve) => {
    socket.once('error', resolve);
    socket.bind(0, () => {
      try { socket.setBroadcast(true); } catch { /* ignore */ }
      resolve();
    });
  });
  await new Promise((resolve) => {
    let pending = targets.length * count;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const timer = setTimeout(finish, 350);
    for (const target of targets) {
      for (let i = 0; i < count; i += 1) {
        socket.send(packet, port, target, () => {
          pending -= 1;
          if (pending <= 0) {
            clearTimeout(timer);
            finish();
          }
        });
      }
    }
  });
  try { socket.close(); } catch { /* ignore */ }
  return targets;
}

/* ------------------------------------------------------------------ */
/* Legacy Samsung remote (2013 and older, TCP 55000)                   */
/* ------------------------------------------------------------------ */

function serializeB64(value) {
  const data = Buffer.from(String(value), 'utf8').toString('base64');
  const out = Buffer.alloc(2 + data.length);
  out.writeUInt16LE(data.length, 0);
  out.write(data, 2, 'ascii');
  return out;
}

/** Frame used for every legacy request: 0x00, app-name length 0, payload length, payload. */
export function buildLegacyFrame(payload) {
  const head = Buffer.alloc(5);
  head[0] = 0x00;
  head.writeUInt16LE(0, 1);
  head.writeUInt16LE(payload.length, 3);
  return Buffer.concat([head, payload]);
}

export function buildLegacyHandshake({ ip = '0.0.0.0', remoteId = 'roomdeck', name = 'RoomDeck' } = {}) {
  const payload = Buffer.concat([
    Buffer.from([0x64, 0x00]),
    serializeB64(ip),
    serializeB64(remoteId),
    serializeB64(name)
  ]);
  return buildLegacyFrame(payload);
}

export function buildLegacyKeyFrame(key) {
  return buildLegacyFrame(Buffer.concat([Buffer.from([0x00, 0x00, 0x00]), serializeB64(key)]));
}

/** Parse the response frames TV -> remote: 3-byte header, TV name, 2-byte payload length, payload. */
export class LegacyFrameParser {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data;
    const frames = [];
    while (this.buffer.length >= 5) {
      const nameLen = this.buffer.readUInt16LE(1);
      if (nameLen > 1024) {
        this.buffer = this.buffer.subarray(1);
        continue;
      }
      const payloadLenOffset = 3 + nameLen;
      if (this.buffer.length < payloadLenOffset + 2) break;
      const payloadLen = this.buffer.readUInt16LE(payloadLenOffset);
      if (payloadLen > 8192) {
        this.buffer = this.buffer.subarray(1);
        continue;
      }
      const total = payloadLenOffset + 2 + payloadLen;
      if (this.buffer.length < total) break;
      const tvName = this.buffer.subarray(3, 3 + nameLen).toString('utf8');
      const payload = this.buffer.subarray(payloadLenOffset + 2, total);
      this.buffer = this.buffer.subarray(total);
      frames.push({ tvName, payload });
    }
    return frames;
  }
}

export function classifyLegacyResponse(payload) {
  if (payload.length >= 4 && payload[0] === 0x64 && payload[2] === 0x01) return 'granted';
  if (payload.length >= 4 && payload[0] === 0x64 && payload[2] === 0x00) return 'denied';
  if (payload.length >= 4 && payload[0] === 0x00 && payload[1] === 0x00 && payload[2] === 0x00 && payload[3] === 0x00) return 'accepted';
  if (payload.length >= 2 && payload[0] === 0x0a) return 'waiting';
  if (payload.length >= 1 && payload[0] === 0x65) return 'cancelled';
  return 'unknown';
}

export class SamsungLegacyRemote extends EventEmitter {
  constructor({ host, port = 55000, name = 'RoomDeck', remoteId = 'roomdeck', logger = null, reconnectMs = 3000 } = {}) {
    super();
    this.protocol = 'legacy';
    this.host = host;
    this.port = port;
    this.name = name;
    this.remoteId = remoteId;
    this.logger = logger;
    this.reconnectMs = reconnectMs;
    this.state = tvBaseState('legacy', host);
    this.socket = null;
    this.parser = new LegacyFrameParser();
    this.stopped = true;
    this.generation = 0;
    this.timer = null;
    this.keyChain = Promise.resolve();
    this._lastLoggedError = null;
  }

  snapshot() {
    return structuredClone(this.state);
  }

  _log(level, message) {
    this.logger?.log(level, 'tv', message);
  }

  _emit() {
    this.emit('state', this.snapshot());
  }

  _set(patch) {
    Object.assign(this.state, patch);
    this._emit();
  }

  start() {
    if (!this.host) return;
    this.stopped = false;
    this.generation += 1;
    this._connectLoop(this.generation);
  }

  stop() {
    this.stopped = true;
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.on('error', () => {});
      this.socket.destroy();
      this.socket = null;
    }
    if (this.state.connected || this.state.pairing) {
      this.state.connected = false;
      this.state.pairing = false;
      this.state.power = null;
      this._emit();
    }
  }

  _schedule(gen) {
    if (this.stopped || gen !== this.generation) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this._connectLoop(gen), this.reconnectMs);
    this.timer.unref?.();
  }

  _connectLoop(gen) {
    if (this.stopped || gen !== this.generation) return;
    const socket = net.createConnection({ host: this.host, port: this.port });
    this.socket = socket;
    this.parser = new LegacyFrameParser();
    let closed = false;
    let connected = false;

    const finish = (err) => {
      if (closed) return;
      closed = true;
      if (this.socket === socket) this.socket = null;
      if (gen !== this.generation) return;
      const message = err || 'TV connection closed.';
      this.state.connected = false;
      this.state.pairing = false;
      this.state.power = null;
      this.state.lastError = message;
      if (this._lastLoggedError !== message) {
        this._lastLoggedError = message;
        this._log('warn', message);
      }
      this._emit();
      this._schedule(gen);
    };

    socket.setNoDelay(true);
    socket.setTimeout(6000);
    socket.on('timeout', () => {
      if (!connected) {
        socket.destroy(new Error(this.state.lastError || `TV did not answer at ${this.host}:${this.port}.`));
      }
    });
    socket.on('connect', () => {
      connected = true;
      socket.setTimeout(0);
      const local = socket.localAddress && socket.localAddress.startsWith('::ffff:') ? socket.localAddress.slice(7) : socket.localAddress;
      this._set({ connected: false, pairing: true, power: null, lastError: null });
      this._log('info', `Connected to the TV at ${this.host}:${this.port}. Approve "RoomDeck" on the TV if it asks.`);
      socket.write(buildLegacyHandshake({ ip: local || '0.0.0.0', remoteId: this.remoteId, name: this.name }));
    });
    socket.on('data', (chunk) => {
      if (gen !== this.generation) return;
      for (const frame of this.parser.push(chunk)) this._handleResponse(frame.payload, socket);
    });
    socket.on('error', (err) => {
      const message = err.code === 'ECONNREFUSED'
        ? `TV is off or not reachable at ${this.host}:${this.port}.`
        : err.message || 'TV connection error.';
      finish(message);
    });
    socket.on('close', () => finish(this.state.lastError || `TV is off or not reachable at ${this.host}:${this.port}.`));
  }

  _handleResponse(payload, socket) {
    const kind = classifyLegacyResponse(payload);
    if (kind === 'granted') {
      this._lastLoggedError = null;
      this.state.connected = true;
      this.state.pairing = false;
      this.state.power = 'on';
      this.state.lastError = null;
      this._log('info', 'TV remote approved and connected.');
      this._emit();
    } else if (kind === 'waiting') {
      if (!this.state.pairing) this._set({ pairing: true });
    } else if (kind === 'denied' || kind === 'cancelled') {
      const message = 'The TV denied the remote connection. Reconnect and choose Allow on the TV.';
      this._lastLoggedError = message;
      this.state.connected = false;
      this.state.pairing = false;
      this.state.power = null;
      this.state.lastError = message;
      this._log('warn', message);
      this._emit();
      if (this.socket === socket) socket.destroy();
    }
  }

  _resolveKey(nameOrKey) {
    if (nameOrKey && typeof nameOrKey === 'object' && nameOrKey.legacy) return nameOrKey.legacy;
    const canonical = TV_KEYS[String(nameOrKey)];
    if (canonical) return canonical.legacy;
    if (/^KEY_[A-Z0-9_]+$/.test(String(nameOrKey))) return String(nameOrKey);
    throw new Error('Unknown TV key.');
  }

  key(nameOrKey) {
    const key = this._resolveKey(nameOrKey);
    const run = async () => {
      if (!this.socket || !this.state.connected) {
        throw new Error('The TV is not connected. Turn it on and approve RoomDeck on the TV.');
      }
      this.socket.write(buildLegacyKeyFrame(key));
      await new Promise((resolve) => setTimeout(resolve, 65));
    };
    const next = this.keyChain.then(run, run);
    this.keyChain = next.catch(() => {});
    return next;
  }

  text() {
    throw new Error('This 2013 Samsung TV does not accept typed text over the remote connection. Use the on-screen keyboard with the arrow keys.');
  }

  app() {
    throw new Error('This 2013 Samsung TV opens apps from Smart Hub. Use Home, then the arrow keys.');
  }

  async refresh() {
    // The legacy connection is a live socket: connected means the TV is on.
    return this.snapshot();
  }
}

/* ------------------------------------------------------------------ */
/* Modern Samsung Tizen remote (2016+, WebSocket 8001/8002)            */
/* ------------------------------------------------------------------ */

export function buildTizenUrl({ host, port = 8002, token = '', name = 'RoomDeck' }) {
  const secure = Number(port) === 8002;
  const scheme = secure ? 'wss' : 'ws';
  const encodedName = Buffer.from(name, 'utf8').toString('base64');
  let url = `${scheme}://${host}:${port}/api/v2/channels/samsung.remote.control?name=${encodeURIComponent(encodedName)}`;
  if (token) url += `&token=${encodeURIComponent(token)}`;
  return url;
}

export function buildTizenKeyMessage(key) {
  return JSON.stringify({
    method: 'ms.remote.control',
    params: { Cmd: 'Click', DataOfCmd: key, Option: 'false', TypeOfRemote: 'SendRemoteKey' }
  });
}

export function buildTizenTextMessages(text) {
  return [
    JSON.stringify({ method: 'ms.channel.emit', params: { event: 'custom.remote.textReceived', to: 'broadcast' } }),
    JSON.stringify({
      method: 'ms.remote.control',
      params: { Cmd: Buffer.from(text, 'utf8').toString('base64'), DataOfCmd: 'base64', TypeOfRemote: 'SendInputString' }
    }),
    JSON.stringify({ method: 'ms.remote.control', params: { TypeOfRemote: 'SendInputEnd' } })
  ];
}

export function buildTizenAppMessage(appId) {
  return JSON.stringify({
    method: 'ms.channel.emit',
    params: { event: 'ed.apps.launch', to: 'host', data: { appId, action_type: 'DEEP_LINK', metaTag: '' } }
  });
}

export class SamsungTizenRemote extends EventEmitter {
  constructor({ host, port = 8002, token = '', onToken = null, name = 'RoomDeck', logger = null, reconnectMs = 3000 } = {}) {
    super();
    this.protocol = 'tizen';
    this.host = host;
    this.port = port;
    this.token = token || '';
    this.onToken = onToken;
    this.name = name;
    this.logger = logger;
    this.reconnectMs = reconnectMs;
    this.state = tvBaseState('tizen', host);
    this.ws = null;
    this.stopped = true;
    this.generation = 0;
    this.timer = null;
    this.connectTimer = null;
    this.keyChain = Promise.resolve();
  }

  snapshot() {
    return structuredClone(this.state);
  }

  _log(level, message) {
    this.logger?.log(level, 'tv', message);
  }

  _emit() {
    this.emit('state', this.snapshot());
  }

  _set(patch) {
    Object.assign(this.state, patch);
    this._emit();
  }

  start() {
    if (!this.host) return;
    this.stopped = false;
    this.generation += 1;
    this._connectLoop(this.generation);
  }

  stop() {
    this.stopped = true;
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.timer = null;
    this.connectTimer = null;
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.on('error', () => {});
      try { this.ws.terminate(); } catch { /* ignore */ }
      this.ws = null;
    }
    if (this.state.connected || this.state.pairing) {
      this.state.connected = false;
      this.state.pairing = false;
      this.state.power = null;
      this._emit();
    }
  }

  _schedule(gen) {
    if (this.stopped || gen !== this.generation) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this._connectLoop(gen), this.reconnectMs);
    this.timer.unref?.();
  }

  _connectLoop(gen) {
    if (this.stopped || gen !== this.generation) return;
    const url = buildTizenUrl({ host: this.host, port: this.port, token: this.token, name: this.name });
    let ws;
    try {
      ws = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: 8000, perMessageDeflate: false });
    } catch (err) {
      this._fail(gen, `TV connection failed: ${err.message}`);
      return;
    }
    this.ws = ws;
    this._set({ pairing: !this.token, connected: false, lastError: null });

    const finish = (message) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      if (gen !== this.generation) return;
      this.state.connected = false;
      this.state.pairing = false;
      this.state.power = null;
      this.state.lastError = message;
      this._emit();
      this._schedule(gen);
    };

    this.connectTimer = setTimeout(() => {
      if (!this.state.connected) {
        try { ws.terminate(); } catch { /* ignore */ }
        finish('TV did not finish pairing. Choose Allow on the TV, then reconnect.');
      }
    }, 60_000);
    this.connectTimer.unref?.();

    ws.on('open', () => {
      if (gen !== this.generation) return;
      this._log('info', `Connected to the Tizen remote socket at ${this.host}:${this.port}.`);
    });

    ws.on('message', (raw) => {
      if (gen !== this.generation) return;
      let msg;
      try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
      const event = msg.event;
      if (event === 'ms.channel.connect') {
        const token = msg.data?.token;
        if (token && token !== this.token) {
          this.token = String(token);
          try { this.onToken?.(this.token); } catch { /* ignore */ }
        }
        if (this.connectTimer) clearTimeout(this.connectTimer);
        this.connectTimer = null;
        this.state.connected = true;
        this.state.pairing = false;
        this.state.power = 'on';
        this.state.lastError = null;
        this._log('info', 'Tizen TV remote connected.');
        this._emit();
      } else if (event === 'ms.channel.unauthorized') {
        this._log('warn', 'The TV rejected the saved token. Re-pairing; choose Allow on the TV.');
        this.token = '';
        try { this.onToken?.(''); } catch { /* ignore */ }
        try { ws.close(); } catch { /* ignore */ }
        finish('TV token rejected. Reconnect and choose Allow on the TV.');
      }
    });

    ws.on('error', (err) => {
      const message = err.code === 'ECONNREFUSED'
        ? `TV is off or not reachable at ${this.host}:${this.port}.`
        : err.message || 'TV connection error.';
      finish(message);
    });
    ws.on('close', () => {
      finish(this.state.connected ? 'TV connection closed.' : (this.state.lastError || `TV is off or not reachable at ${this.host}:${this.port}.`));
      void ws;
    });
  }

  _fail(gen, message) {
    this.state.connected = false;
    this.state.pairing = false;
    this.state.power = null;
    this.state.lastError = message;
    this._emit();
    this._schedule(gen);
  }

  _resolveKey(nameOrKey) {
    if (nameOrKey && typeof nameOrKey === 'object' && nameOrKey.tizen) return nameOrKey.tizen;
    const canonical = TV_KEYS[String(nameOrKey)];
    if (canonical) return canonical.tizen;
    if (/^KEY_[A-Z0-9_]+$/.test(String(nameOrKey))) return String(nameOrKey);
    throw new Error('Unknown TV key.');
  }

  _send(message) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.state.connected) {
      throw new Error('The TV is not connected. Turn it on and pair RoomDeck with the TV.');
    }
    this.ws.send(message);
  }

  key(nameOrKey) {
    const key = this._resolveKey(nameOrKey);
    const message = buildTizenKeyMessage(key);
    const run = async () => {
      this._send(message);
      await new Promise((resolve) => setTimeout(resolve, 45));
    };
    const next = this.keyChain.then(run, run);
    this.keyChain = next.catch(() => {});
    return next;
  }

  text(value) {
    const text = String(value ?? '');
    if (!text) return Promise.resolve();
    if (text.length > 1000) return Promise.reject(new Error('Text is too long.'));
    const messages = buildTizenTextMessages(text);
    const run = async () => {
      for (let i = 0; i < messages.length; i += 1) {
        this._send(messages[i]);
        await new Promise((resolve) => setTimeout(resolve, i === 0 ? 60 : 90));
      }
    };
    const next = this.keyChain.then(run, run);
    this.keyChain = next.catch(() => {});
    return next;
  }

  app(appId) {
    const id = String(appId ?? '').trim();
    if (!/^[A-Za-z0-9._-]{3,64}$/.test(id)) return Promise.reject(new Error('Unknown app ID.'));
    const message = buildTizenAppMessage(id);
    const run = async () => {
      this._send(message);
      await new Promise((resolve) => setTimeout(resolve, 45));
    };
    const next = this.keyChain.then(run, run);
    this.keyChain = next.catch(() => {});
    return next;
  }

  async refresh() {
    return this.snapshot();
  }
}

/* ------------------------------------------------------------------ */
/* Controller: chooses the protocol and owns the active TV adapter     */
/* ------------------------------------------------------------------ */

function probePort(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.removeAllListeners();
      socket.on('error', () => {});
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

export class SamsungController extends EventEmitter {
  constructor({ host = '', protocol = 'auto', port = null, mac = '', name = 'RoomDeck', tokenStore = null, logger = null, probeMs = 4000 } = {}) {
    super();
    this.host = host;
    this.protocol = protocol;
    this.port = port;
    this.mac = mac;
    this.name = name;
    this.tokenStore = tokenStore;
    this.logger = logger;
    this.probeMs = probeMs;
    this.adapter = null;
    this.timer = null;
    this.stopped = true;
    this.generation = 0;
    this.state = tvBaseState(protocol, host);
  }

  snapshot() {
    return structuredClone(this.state);
  }

  _emit() {
    this.emit('state', this.snapshot());
  }

  _log(level, message) {
    this.logger?.log(level, 'tv', message);
  }

  _setState(next) {
    const previous = JSON.stringify(this.state);
    this.state = { ...tvBaseState(this.protocol, this.host), ...next };
    if (JSON.stringify(this.state) !== previous) this._emit();
  }

  configure({ host, protocol, port, mac } = {}) {
    const next = {
      host: host ?? this.host,
      protocol: protocol ?? this.protocol,
      port: port ?? (protocol ? (protocol === 'tizen' ? 8002 : protocol === 'legacy' ? 55000 : null) : this.port),
      mac: mac ?? this.mac
    };
    const changed = next.host !== this.host || next.protocol !== this.protocol || next.port !== this.port || next.mac !== this.mac;
    this.host = next.host;
    this.protocol = next.protocol;
    this.port = next.port;
    this.mac = next.mac;
    if (changed || this.stopped) {
      this._stopAdapter();
      this.start();
    }
  }

  _stopAdapter() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.generation += 1;
    if (this.adapter) {
      this.adapter.removeAllListeners();
      this.adapter.stop();
      this.adapter = null;
    }
  }

  start() {
    this._stopAdapter();
    this.stopped = false;
    const gen = this.generation;
    if (!this.host) {
      this._setState(tvBaseState(this.protocol, ''));
      return;
    }
    if (this.protocol === 'legacy' || this.protocol === 'tizen') {
      this._attach(this.protocol, gen);
    } else {
      this._probeLoop(gen);
    }
  }

  stop() {
    this.stopped = true;
    this._stopAdapter();
    this._setState({ ...tvBaseState(this.protocol, this.host), configured: Boolean(this.host) });
  }

  reconnect() {
    this.start();
  }

  async _probeLoop(gen) {
    if (this.stopped || gen !== this.generation) return;
    const host = this.host;
    this._setState({ ...tvBaseState('auto', host), lastError: 'Checking how to reach the TV…' });
    // 2016+ Tizen answers on 8002 (TLS) or 8001; 2013 and older use 55000.
    if (await probePort(host, 8002, 600)) {
      if (this.stopped || gen !== this.generation) return;
      this._attach('tizen', gen, 8002);
      return;
    }
    if (await probePort(host, 55000, 600)) {
      if (this.stopped || gen !== this.generation) return;
      this._attach('legacy', gen, 55000);
      return;
    }
    if (await probePort(host, 8001, 600)) {
      if (this.stopped || gen !== this.generation) return;
      this._attach('tizen', gen, 8001);
      return;
    }
    if (this.stopped || gen !== this.generation) return;
    this._setState({
      ...tvBaseState('auto', host),
      lastError: `TV is off or not reachable at ${host}. Turn it on, or set its protocol and port in Settings.`
    });
    this.timer = setTimeout(() => this._probeLoop(gen), this.probeMs);
    this.timer.unref?.();
  }

  _attach(kind, gen, forcedPort = null) {
    if (this.stopped || gen !== this.generation) return;
    const port = forcedPort ?? (kind === 'tizen' ? (this.port || 8002) : (this.port || 55000));
    let adapter;
    if (kind === 'legacy') {
      adapter = new SamsungLegacyRemote({ host: this.host, port, name: this.name, logger: this.logger });
    } else {
      const tokenKey = `${this.host}:${port}`;
      const token = this.tokenStore?.get(tokenKey) || '';
      adapter = new SamsungTizenRemote({
        host: this.host,
        port,
        token,
        name: this.name,
        logger: this.logger,
        onToken: (next) => this.tokenStore?.set(tokenKey, next)
      });
    }
    this.adapter = adapter;
    adapter.on('state', (adapterState) => {
      if (this.adapter !== adapter) return;
      this._setState({
        ...adapterState,
        protocol: this.protocol,
        activeProtocol: kind,
        host: this.host,
        port,
        configured: true
      });
    });
    adapter.start();
  }

  _active() {
    return this.adapter && this.adapter.state.connected ? this.adapter : null;
  }

  async key(name) {
    if (!this.adapter) throw new Error('The TV is not reachable yet. Check that it is on and the IP is right.');
    if (!this.adapter.state.connected) throw new Error('The TV is not connected. Turn it on and approve RoomDeck on the TV.');
    return this.adapter.key(name);
  }

  async text(value) {
    if (!this.adapter) throw new Error('The TV is not reachable yet.');
    if (!this.adapter.state.connected) throw new Error('The TV is not connected.');
    return this.adapter.text(value);
  }

  async app(appId) {
    if (!this.adapter) throw new Error('The TV is not reachable yet.');
    if (!this.adapter.state.connected) throw new Error('The TV is not connected.');
    return this.adapter.app(appId);
  }

  async wake() {
    const targets = await sendWakeOnLan(this.mac);
    this._log('info', `Sent a Wake-on-LAN packet for the TV to ${targets.join(', ')}.`);
    if (this.adapter && !this.adapter.state.connected) {
      // The adapter reconnects on its own; nudge it sooner.
      if (this.protocol === 'auto' && !this.adapter.state.lastError?.includes('denied')) this.adapter.start();
    } else if (!this.adapter) {
      this.start();
    }
    return { sent: true };
  }

  async refresh() {
    if (this.adapter) return this.adapter.refresh();
    return this.snapshot();
  }
}
