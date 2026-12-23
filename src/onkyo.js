import net from 'node:net';
import dgram from 'node:dgram';
import os from 'node:os';
import { EventEmitter } from 'node:events';

/** Input selectors for the TX-NR626. Values are the hex codes used by SLI / SLZ. */
export const INPUTS = [
  { code: '10', label: 'BD/DVD' },
  { code: '01', label: 'CBL/SAT' },
  { code: '02', label: 'GAME' },
  { code: '05', label: 'PC' },
  { code: '03', label: 'AUX' },
  { code: '23', label: 'TV/CD' },
  { code: '22', label: 'PHONO' },
  { code: '27', label: 'NET' },
  { code: '29', label: 'USB' },
  { code: '2E', label: 'BLUETOOTH' },
  { code: '24', label: 'FM' },
  { code: '25', label: 'AM' }
];

export const ZONE2_INPUTS = [
  { code: '23', label: 'TV/CD' },
  { code: '22', label: 'PHONO' },
  { code: '27', label: 'NET' },
  { code: '29', label: 'USB' },
  { code: '24', label: 'FM' },
  { code: '25', label: 'AM' }
];

/** Common listening-mode codes. The receiver ignores modes that do not fit the current source. */
export const LISTENING_MODES = [
  { code: '00', label: 'Stereo' },
  { code: '01', label: 'Direct' },
  { code: '0C', label: 'All Ch Stereo' },
  { code: '11', label: 'Pure Audio' },
  { code: '0D', label: 'Theater-Dim' },
  { code: '0F', label: 'Mono' },
  { code: '13', label: 'Full Mono' },
  { code: '40', label: 'Straight Decode' }
];

export const RAW_COMMAND_RE = /^[A-Z0-9]{3}[A-Z0-9+\-]{0,12}$/;

/** Normal remote keys (the receiver's on-screen menu / NET navigation). */
export const ONKYO_KEYS = {
  up: 'OSDUP',
  down: 'OSDDOWN',
  left: 'OSDLEFT',
  right: 'OSDRIGHT',
  enter: 'OSDENTER',
  exit: 'OSDEXIT',
  back: 'OSDEXIT',
  home: 'OSDHOME',
  menu: 'OSDMENU',
  quick: 'OSDQUICK'
};

/** Build one eISCP packet. Data is an ISCP message such as "PWR01" or "MVL32". */
export function buildIscpPacket(command, unit = '1') {
  if (!RAW_COMMAND_RE.test(command) && command !== 'ECNQSTN') {
    throw new Error('Invalid eISCP command.');
  }
  const body = Buffer.from(`!${unit}${command}\r`, 'ascii');
  const header = Buffer.alloc(16);
  header.write('ISCP', 0, 'ascii');
  header.writeUInt32BE(16, 4);
  header.writeUInt32BE(body.length, 8);
  header[12] = 1;
  return Buffer.concat([header, body]);
}

/** Strip the ISCP wrapper from one message: "!1PWR01\x1a\r\n" -> "PWR01". */
export function parseIscpMessage(input) {
  let text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  text = text.replace(/^\uFEFF/, '');
  if (text.startsWith('!')) text = text.slice(2);
  return text.replace(/[\x1a\r\n]+$/g, '').trim();
}

/** Incremental parser for a TCP stream of eISCP packets. */
export class EiscpStreamParser {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data;
    const messages = [];
    while (this.buffer.length >= 16) {
      if (this.buffer.subarray(0, 4).toString('ascii') !== 'ISCP') {
        const next = this.buffer.indexOf('ISCP', 1);
        if (next === -1) {
          this.buffer = this.buffer.subarray(Math.max(0, this.buffer.length - 3));
          break;
        }
        this.buffer = this.buffer.subarray(next);
        continue;
      }
      const headerSize = this.buffer.readUInt32BE(4);
      const dataSize = this.buffer.readUInt32BE(8);
      if (headerSize < 16 || headerSize > 64 || dataSize > 64 * 1024) {
        this.buffer = this.buffer.subarray(4);
        continue;
      }
      const total = headerSize + dataSize;
      if (this.buffer.length < total) break;
      const body = this.buffer.subarray(headerSize, total);
      this.buffer = this.buffer.subarray(total);
      const message = parseIscpMessage(body);
      if (message) messages.push(message);
    }
    return messages;
  }
}

/** Convert the receiver's hex volume (0x00–0x50 on a 0–80 model) to a 0–100 slider value. */
export function decodeVolume(hex, volumeMax = 80) {
  const raw = parseInt(hex, 16);
  if (!Number.isFinite(raw)) return null;
  return Math.max(0, Math.min(100, Math.round((Math.min(raw, volumeMax) / volumeMax) * 100)));
}

/** Convert a 0–100 slider value to the receiver's two-digit hex volume. */
export function encodeVolume(percent, volumeMax = 80) {
  const pct = Math.max(0, Math.min(100, Number(percent)));
  if (!Number.isFinite(pct)) throw new Error('Volume must be a number.');
  const raw = Math.round((pct / 100) * volumeMax);
  return raw.toString(16).toUpperCase().padStart(2, '0');
}

export function onkyoState({ configured = false, volumeMax = 80 } = {}) {
  return {
    configured,
    connected: false,
    model: null,
    power: null,
    volume: null,
    volumeMax,
    muted: null,
    input: null,
    mode: null,
    zone2: { power: null, volume: null, muted: null, input: null },
    lastError: null
  };
}

export class OnkyoClient extends EventEmitter {
  constructor({ host = '', port = 60128, volumeMax = 80, logger = null, reconnectMs = 3000 } = {}) {
    super();
    this.host = host;
    this.port = port;
    this.volumeMax = volumeMax;
    this.logger = logger;
    this.reconnectMs = reconnectMs;
    this.state = onkyoState({ configured: Boolean(host), volumeMax });
    this.rawVolume = null;
    this.zone2RawVolume = null;
    this.pendingMvl = null;
    this.pendingZvl = null;
    this.socket = null;
    this.parser = new EiscpStreamParser();
    this.stopped = true;
    this.timer = null;
    this.generation = 0;
  }

  snapshot() {
    return structuredClone(this.state);
  }

  _emit() {
    this.emit('state', this.snapshot());
  }

  _log(level, message) {
    this.logger?.log(level, 'onkyo', message);
  }

  configure({ host, port, volumeMax } = {}) {
    const nextHost = host ?? this.host;
    const nextPort = port ?? this.port;
    const nextMax = volumeMax ?? this.volumeMax;
    const changed = nextHost !== this.host || nextPort !== this.port || nextMax !== this.volumeMax;
    this.host = nextHost;
    this.port = nextPort;
    this.volumeMax = nextMax;
    this.state.volumeMax = nextMax;
    this.state.configured = Boolean(nextHost);
    if (!nextHost) {
      this._teardown();
      this.state = onkyoState({ configured: false, volumeMax: nextMax });
      this.rawVolume = null;
      this.zone2RawVolume = null;
      this.pendingMvl = null;
      this.pendingZvl = null;
      this._emit();
      return;
    }
    if (changed || this.stopped) {
      this._teardown();
      this.start();
    }
  }

  start() {
    if (!this.host) return;
    this.stopped = false;
    this.generation += 1;
    const gen = this.generation;
    this._connectLoop(gen);
  }

  stop() {
    this.stopped = true;
    this.generation += 1;
    this._teardown();
  }

  /** Drop the current socket and connect again at once (manual Reconnect button). */
  reconnect() {
    if (!this.host) return;
    this.stopped = false;
    this.generation += 1;
    this._teardown();
    this.start();
  }

  _teardown() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.on('error', () => {});
      this.socket.destroy();
      this.socket = null;
    }
    this.parser = new EiscpStreamParser();
    if (this.state.connected) {
      this.state.connected = false;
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
    if (this.stopped || gen !== this.generation || !this.host) return;
    const socket = net.createConnection({ host: this.host, port: this.port });
    this.socket = socket;
    this.parser = new EiscpStreamParser();
    let settled = false;
    const connectTimer = setTimeout(() => {
      if (!settled) socket.destroy(new Error('Connection timed out'));
    }, 2500);

    const fail = (err) => {
      if (gen !== this.generation) return;
      const message = err?.code === 'ECONNREFUSED'
        ? `No answer from ${this.host}:${this.port}. Check the receiver is on, on Wi-Fi, and Network Standby is on.`
        : err?.message || 'Receiver connection closed.';
      const changed = this.state.lastError !== message || this.state.connected;
      this.state.connected = false;
      this.state.lastError = message;
      if (this.socket === socket) this.socket = null;
      if (changed) this._emit();
      this._schedule(gen);
    };

    socket.setNoDelay(true);
    socket.on('connect', () => {
      settled = true;
      clearTimeout(connectTimer);
      if (gen !== this.generation) {
        socket.destroy();
        return;
      }
      this.state.connected = true;
      this.state.lastError = null;
      this._log('info', `Connected to Onkyo at ${this.host}:${this.port}.`);
      this._emit();
      this._sendQueries();
    });
    socket.on('data', (chunk) => {
      if (gen !== this.generation) return;
      for (const message of this.parser.push(chunk)) this._handleMessage(message);
    });
    socket.on('error', (err) => {
      clearTimeout(connectTimer);
      if (!settled) settled = true;
      fail(err);
    });
    socket.on('close', () => {
      clearTimeout(connectTimer);
      if (!settled) settled = true;
      fail(new Error('Receiver connection closed.'));
    });
  }

  _sendQueries() {
    for (const command of ['PWRQSTN', 'MVLQSTN', 'AMTQSTN', 'SLIQSTN', 'LMDQSTN', 'ZPWQSTN', 'ZVLQSTN', 'ZMTQSTN', 'ZSLQSTN', 'ECNQSTN']) {
      try {
        this.send(command, { silent: true });
      } catch {
        break;
      }
    }
  }

  _handleMessage(message) {
    if (!message || message.length < 3) return;
    const command = message.slice(0, 3);
    const arg = message.slice(3).trim();
    const upper = arg.toUpperCase();
    let changed = false;
    const set = (key, value) => {
      if (this.state[key] !== value) {
        this.state[key] = value;
        changed = true;
      }
    };
    const setZ = (key, value) => {
      if (this.state.zone2[key] !== value) {
        this.state.zone2[key] = value;
        changed = true;
      }
    };

    switch (command) {
      case 'ECN': {
        const model = arg.split('/')[0];
        if (model) set('model', model);
        break;
      }
      case 'PWR':
        if (upper === '00' || upper === '01') set('power', upper === '01');
        break;
      case 'MVL':
        if (/^[0-9A-F]{2}$/.test(upper)) {
          const raw = parseInt(upper, 16);
          // Ignore a late echo of the old level while our new level is on its way to the receiver.
          if (this.pendingMvl && Date.now() < this.pendingMvl.until && raw !== this.pendingMvl.raw) break;
          if (this.pendingMvl && raw === this.pendingMvl.raw) this.pendingMvl = null;
          this.rawVolume = raw;
          set('volume', decodeVolume(upper, this.volumeMax));
        }
        break;
      case 'AMT':
        if (upper === '00') set('muted', false);
        else if (upper === '01') set('muted', true);
        else if (upper === 'TG') set('muted', !this.state.muted);
        break;
      case 'SLI':
        if (/^[0-9A-F]{2}$/.test(upper)) set('input', upper);
        break;
      case 'LMD':
        if (upper && upper !== 'N/A') set('mode', upper.slice(0, 2));
        break;
      case 'ZPW':
        if (upper === '00' || upper === '01') setZ('power', upper === '01');
        break;
      case 'ZVL':
        if (/^[0-9A-F]{2}$/.test(upper)) {
          const raw = parseInt(upper, 16);
          if (this.pendingZvl && Date.now() < this.pendingZvl.until && raw !== this.pendingZvl.raw) break;
          if (this.pendingZvl && raw === this.pendingZvl.raw) this.pendingZvl = null;
          this.zone2RawVolume = raw;
          setZ('volume', decodeVolume(upper, this.volumeMax));
        }
        break;
      case 'ZMT':
        if (upper === '00') setZ('muted', false);
        else if (upper === '01') setZ('muted', true);
        else if (upper === 'TG') setZ('muted', !this.state.zone2.muted);
        break;
      case 'ZSL':
        if (/^[0-9A-F]{2}$/.test(upper)) setZ('input', upper);
        break;
      default:
        break;
    }
    if (changed) this._emit();
  }

  send(command, { silent = false } = {}) {
    const cmd = String(command).toUpperCase();
    if (!RAW_COMMAND_RE.test(cmd) && cmd !== 'ECNQSTN') throw new Error('Invalid eISCP command.');
    if (!this.socket || !this.state.connected) {
      throw new Error('The Onkyo receiver is not connected. Check that it is on and on the same network.');
    }
    this.socket.write(buildIscpPacket(cmd));
    if (!silent) this._emit();
  }

  power(on) {
    this.send(on ? 'PWR01' : 'PWR00');
    setTimeout(() => {
      if (this.state.connected) {
        try { this.send('PWRQSTN', { silent: true }); } catch { /* ignore */ }
      }
    }, 1200).unref?.();
  }

  _rawFromPercent(percent) {
    const pct = Math.max(0, Math.min(100, Number(percent)));
    if (!Number.isFinite(pct)) return 0;
    return Math.max(0, Math.min(this.volumeMax, Math.round((pct / 100) * this.volumeMax)));
  }

  /** Set the receiver volume in raw steps (0..volumeMax). Updates the phone at once to avoid slider drift. */
  setRawVolume(raw) {
    const value = Math.max(0, Math.min(this.volumeMax, Math.round(raw)));
    const hex = value.toString(16).toUpperCase().padStart(2, '0');
    this.rawVolume = value;
    this.pendingMvl = { raw: value, until: Date.now() + 1100 };
    this.state.volume = decodeVolume(hex, this.volumeMax);
    this.send(`MVL${hex}`);
  }

  setVolume(level) {
    this.setRawVolume(this._rawFromPercent(level));
  }

  /** Move by delta percent, using the real raw step so repeated taps never drift. */
  stepVolume(delta, limitPercent = 100) {
    const cur = Number.isFinite(this.rawVolume) ? this.rawVolume : this._rawFromPercent(this.state.volume ?? 40);
    const maxRaw = Math.min(this.volumeMax, this._rawFromPercent(limitPercent));
    const step = Math.max(1, Math.round((Math.abs(Number(delta) || 0) / 100) * this.volumeMax));
    const next = Math.max(0, Math.min(maxRaw, cur + Math.sign(Number(delta) || 0) * step));
    this.setRawVolume(next);
  }

  mute(on) {
    if (on === undefined) this.send('AMTTG');
    else this.send(on ? 'AMT01' : 'AMT00');
  }

  setInput(code) {
    const item = INPUTS.find((entry) => entry.code === String(code).toUpperCase());
    if (!item) throw new Error('Unknown input.');
    this.send(`SLI${item.code}`);
  }

  setMode(code) {
    const item = LISTENING_MODES.find((entry) => entry.code === String(code).toUpperCase());
    if (!item) throw new Error('Unknown listening mode.');
    this.send(`LMD${item.code}`);
  }

  stepMode(direction) {
    this.send(direction === 'up' ? 'LMDUP' : 'LMDDOWN');
  }

  /** Send a normal remote key (up/down/left/right/OK/back/home/menu). */
  key(name) {
    const cmd = ONKYO_KEYS[String(name || '').toLowerCase()];
    if (!cmd) throw new Error('Unknown receiver key.');
    this.send(cmd);
  }

  zone2Power(on) {
    this.send(on ? 'ZPW01' : 'ZPW00');
  }

  zone2Volume(level) {
    const value = this._rawFromPercent(level);
    const hex = value.toString(16).toUpperCase().padStart(2, '0');
    this.zone2RawVolume = value;
    this.pendingZvl = { raw: value, until: Date.now() + 1100 };
    this.state.zone2.volume = decodeVolume(hex, this.volumeMax);
    this.send(`ZVL${hex}`);
  }

  zone2Mute(on) {
    this.send(on === undefined ? 'ZMTTG' : on ? 'ZMT01' : 'ZMT00');
  }

  zone2Input(code) {
    const item = ZONE2_INPUTS.find((entry) => entry.code === String(code).toUpperCase());
    if (!item) throw new Error('Unknown Zone 2 input.');
    this.send(`ZSL${item.code}`);
  }

  raw(command) {
    const cmd = String(command || '').trim().toUpperCase();
    if (!RAW_COMMAND_RE.test(cmd)) throw new Error('Use a three-letter command plus value, for example MVL32.');
    this.send(cmd);
  }

  refresh() {
    this.pendingMvl = null;
    this.pendingZvl = null;
    if (!this.socket || !this.state.connected) {
      this._teardown();
      this.start();
      return;
    }
    this._sendQueries();
  }
}

function broadcastAddress(address, netmask) {
  try {
    const a = address.split('.').map(Number);
    const m = netmask.split('.').map(Number);
    return a.map((part, i) => (part & m[i]) | (~m[i] & 255)).join('.');
  } catch {
    return null;
  }
}

/** Ask every Onkyo receiver on the local network to identify itself. */
export async function discoverOnkyo({ timeoutMs = 1300, port = 60128 } = {}) {
  const targets = new Set(['255.255.255.255']);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        const b = broadcastAddress(entry.address, entry.netmask);
        if (b) targets.add(b);
      }
    }
  }
  const found = new Map();
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  await new Promise((resolve) => {
    socket.once('error', resolve);
    socket.bind(0, () => {
      try { socket.setBroadcast(true); } catch { /* ignore */ }
      resolve();
    });
  });
  const packet = buildIscpPacket('ECNQSTN', 'x');
  socket.on('message', (msg, rinfo) => {
    try {
      const parser = new EiscpStreamParser();
      for (const message of parser.push(msg)) {
        if (!message.startsWith('ECN')) continue;
        const model = message.slice(3).split('/')[0] || 'Onkyo';
        found.set(rinfo.address, { type: 'onkyo', host: rinfo.address, port, model, label: `Onkyo ${model}` });
      }
    } catch { /* ignore malformed replies */ }
  });
  for (const target of targets) {
    socket.send(packet, port, target, () => {});
  }
  await new Promise((resolve) => setTimeout(resolve, timeoutMs));
  try { socket.close(); } catch { /* ignore */ }
  return [...found.values()];
}
