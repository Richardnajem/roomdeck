import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const DEFAULT_DATA_DIR = process.env.ROOMDECK_DATA_DIR
  ? path.resolve(process.env.ROOMDECK_DATA_DIR)
  : path.join(ROOT_DIR, 'data');

export function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function newPairCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function defaultConfig() {
  return {
    pairCode: null,
    tokenHash: null,
    devices: {
      autoFind: true,
      tv: {
        name: 'Samsung UA85S9AR',
        subtitle: 'One Connect Box',
        host: '',
        protocol: 'auto',
        port: null,
        mac: ''
      },
      onkyo: {
        name: 'Onkyo TX-NR626',
        host: '',
        port: 60128,
        volumeMax: 80
      },
      pc: {
        name: 'Acer Predator Helios Neo 16S AI'
      }
    },
    ui: {
      autoDimSeconds: 60,
      dimLevel: 75,
      keepAwake: true,
      haptics: true,
      pointerSpeed: 1,
      autoUpdate: true,
      autoReconnect: true
    },
    update: {
      feedUrl: ''
    }
  };
}

export function configPath(dataDir = DEFAULT_DATA_DIR) {
  return path.join(dataDir, 'config.json');
}

function mergeConfig(raw) {
  const base = defaultConfig();
  const input = raw && typeof raw === 'object' ? raw : {};
  const devices = input.devices && typeof input.devices === 'object' ? input.devices : {};
  const ui = input.ui && typeof input.ui === 'object' ? input.ui : {};
  const update = input.update && typeof input.update === 'object' ? input.update : {};
  return {
    ...base,
    pairCode: typeof input.pairCode === 'string' ? input.pairCode : null,
    tokenHash: typeof input.tokenHash === 'string' ? input.tokenHash : null,
    devices: {
      autoFind: typeof devices.autoFind === 'boolean' ? devices.autoFind : base.devices.autoFind,
      tv: { ...base.devices.tv, ...(devices.tv || {}) },
      onkyo: { ...base.devices.onkyo, ...(devices.onkyo || {}) },
      pc: { ...base.devices.pc, ...(devices.pc || {}) }
    },
    ui: { ...base.ui, ...ui },
    update: { ...base.update, ...update }
  };
}

export function loadConfig(dataDir = DEFAULT_DATA_DIR) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = configPath(dataDir);
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    raw = null;
  }
  const cfg = mergeConfig(raw);
  let changed = !raw;
  if (!/^\d{6}$/.test(cfg.pairCode || '')) {
    cfg.pairCode = newPairCode();
    cfg.tokenHash = null;
    changed = true;
  }
  if (changed) saveConfig(cfg, dataDir);
  return cfg;
}

export function saveConfig(cfg, dataDir = DEFAULT_DATA_DIR) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = configPath(dataDir);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function resetPairing(dataDir = DEFAULT_DATA_DIR) {
  const cfg = loadConfig(dataDir);
  cfg.pairCode = newPairCode();
  cfg.tokenHash = null;
  saveConfig(cfg, dataDir);
  return cfg;
}

/** The settings that are safe to send to a paired phone. Never include codes or hashes. */
export function publicConfig(cfg) {
  return {
    devices: {
      autoFind: cfg.devices.autoFind !== false,
      tv: { ...cfg.devices.tv },
      onkyo: { ...cfg.devices.onkyo },
      pc: { ...cfg.devices.pc }
    },
    ui: { ...cfg.ui },
    update: { feedUrl: cfg.update?.feedUrl || '' }
  };
}

const HOST_RE = /^(?=.{1,253}$)([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const MAC_RE = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/;

export function cleanHost(value) {
  if (value == null) return '';
  const host = String(value).trim();
  if (!host) return '';
  if (!HOST_RE.test(host) && !IPV4_RE.test(host)) {
    throw new Error('Enter an IP address or a host name, without http:// or a path.');
  }
  return host;
}

export function cleanPort(value, fallback) {
  if (value === '' || value == null) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Port must be a whole number from 1 to 65535.');
  }
  return port;
}

export function cleanMac(value) {
  if (value == null) return '';
  const mac = String(value).trim().toUpperCase().replace(/-/g, ':');
  if (!mac) return '';
  if (!MAC_RE.test(mac)) throw new Error('MAC address looks wrong. Use AA:BB:CC:DD:EE:FF.');
  return mac;
}

function pickEnum(value, allowed, name) {
  if (!allowed.includes(value)) throw new Error(`${name} must be one of: ${allowed.join(', ')}.`);
  return value;
}

/** Validate and apply a partial settings object from the phone. Returns a new config. */
export function applyConfigPatch(cfg, patch) {
  if (!patch || typeof patch !== 'object') throw new Error('Settings are missing.');
  const next = structuredClone(cfg);

  if ('autoFind' in patch) next.devices.autoFind = Boolean(patch.autoFind);

  if (patch.tv && typeof patch.tv === 'object') {
    const tv = patch.tv;
    if ('host' in tv) next.devices.tv.host = cleanHost(tv.host);
    if ('protocol' in tv) next.devices.tv.protocol = pickEnum(tv.protocol, ['auto', 'legacy', 'tizen'], 'TV protocol');
    if ('port' in tv) {
      const proto = next.devices.tv.protocol;
      const fallback = proto === 'tizen' ? 8002 : proto === 'legacy' ? 55000 : null;
      next.devices.tv.port = cleanPort(tv.port, fallback);
    }
    if ('mac' in tv) next.devices.tv.mac = cleanMac(tv.mac);
    if ('name' in tv) next.devices.tv.name = String(tv.name).trim().slice(0, 60) || 'Samsung TV';
    if ('subtitle' in tv) next.devices.tv.subtitle = String(tv.subtitle).trim().slice(0, 60);
  }

  if (patch.onkyo && typeof patch.onkyo === 'object') {
    const onkyo = patch.onkyo;
    if ('host' in onkyo) next.devices.onkyo.host = cleanHost(onkyo.host);
    if ('port' in onkyo) next.devices.onkyo.port = cleanPort(onkyo.port, 60128);
    if ('volumeMax' in onkyo) {
      const max = Number(onkyo.volumeMax);
      if (max !== 80 && max !== 100) throw new Error('Onkyo volume scale must be 0–80 or 0–100.');
      next.devices.onkyo.volumeMax = max;
    }
  }

  if (patch.pc && typeof patch.pc === 'object') {
    if ('name' in patch.pc) next.devices.pc.name = String(patch.pc.name).trim().slice(0, 80) || 'Windows PC';
  }

  if (patch.ui && typeof patch.ui === 'object') {
    const ui = patch.ui;
    if ('autoDimSeconds' in ui) {
      const v = Number(ui.autoDimSeconds);
      if (![0, 30, 60, 120, 300].includes(v)) throw new Error('Auto-dim must be Off, 30, 60, 120 or 300 seconds.');
      next.ui.autoDimSeconds = v;
    }
    if ('dimLevel' in ui) {
      const v = Number(ui.dimLevel);
      if (![60, 75, 85].includes(v)) throw new Error('Dim level must be 60, 75 or 85 percent.');
      next.ui.dimLevel = v;
    }
    for (const key of ['keepAwake', 'haptics', 'autoUpdate', 'autoReconnect']) {
      if (key in ui) next.ui[key] = Boolean(ui[key]);
    }
    if ('pointerSpeed' in ui) {
      const v = Number(ui.pointerSpeed);
      if (!Number.isFinite(v) || v < 0.4 || v > 2.5) throw new Error('Pointer speed must be between 0.4 and 2.5.');
      next.ui.pointerSpeed = Math.round(v * 20) / 20;
    }
  }

  if (patch.update && typeof patch.update === 'object' && 'feedUrl' in patch.update) {
    const url = String(patch.update.feedUrl || '').trim();
    if (url && !/^https:\/\//i.test(url)) throw new Error('Update feed must be an https:// URL or empty.');
    next.update.feedUrl = url.slice(0, 500);
  }

  return next;
}
