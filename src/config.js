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

export const DESIGNS = ['classic', 'art', 'neon', 'big', 'glass', 'ember', 'ocean', 'mono', 'forest', 'rose', 'violet', 'amber'];
export const WIDGET_IDS = ['status', 'routines', 'media', 'onkyo'];
export const TAB_IDS = ['pc', 'tv', 'onkyo'];
/** Every widget can be shown and moved on every tab. */
export const WIDGET_TABS = {
  status: ['pc', 'tv', 'onkyo'],
  routines: ['pc', 'tv', 'onkyo'],
  media: ['pc', 'tv', 'onkyo'],
  onkyo: ['pc', 'tv', 'onkyo']
};

export const MEDIA_SIZES = ['small', 'medium', 'large'];
/** Per-widget size in percent. 100 is the normal size. */
export const WIDGET_SIZE_MIN = 60;
export const WIDGET_SIZE_MAX = 150;
export const DEFAULT_WIDGET_SIZES = { status: 100, routines: 100, media: 100, onkyo: 100 };
/** Media button grid overrides. null means use the chosen media size preset. */
export const BUTTON_LAYOUT_LIMITS = { columns: [2, 6], height: [36, 84], gap: [4, 16] };
export const DEFAULT_BUTTON_LAYOUT = { columns: null, height: null, gap: null };

export function cleanWidgetSizes(value, base = DEFAULT_WIDGET_SIZES, strict = false) {
  const src = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const id of WIDGET_IDS) {
    const baseVal = Number(base?.[id]);
    const fallback = Number.isFinite(baseVal) && baseVal >= WIDGET_SIZE_MIN && baseVal <= WIDGET_SIZE_MAX ? Math.round(baseVal) : 100;
    if (!(id in src)) { out[id] = fallback; continue; }
    const n = Number(src[id]);
    if (!Number.isFinite(n) || n < WIDGET_SIZE_MIN || n > WIDGET_SIZE_MAX) {
      if (strict) throw new Error(`Widget size must be between ${WIDGET_SIZE_MIN} and ${WIDGET_SIZE_MAX} percent.`);
      out[id] = fallback;
      continue;
    }
    out[id] = Math.round(n);
  }
  return out;
}

export function cleanButtonLayout(value, base = DEFAULT_BUTTON_LAYOUT, strict = false) {
  const src = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const key of ['columns', 'height', 'gap']) {
    const baseVal = base?.[key] == null || base?.[key] === '' ? null : Number(base[key]);
    const fallback = Number.isFinite(baseVal) ? baseVal : null;
    if (!(key in src)) { out[key] = fallback; continue; }
    const raw = src[key];
    if (raw === null || raw === '') { out[key] = null; continue; }
    const n = Number(raw);
    const [lo, hi] = BUTTON_LAYOUT_LIMITS[key];
    if (!Number.isFinite(n) || n < lo || n > hi) {
      if (strict) throw new Error(`Button ${key} must be between ${lo} and ${hi}.`);
      out[key] = fallback;
      continue;
    }
    out[key] = Math.round(n);
  }
  return out;
}

export const DEFAULT_MEDIA_BUTTONS = [
  { id: 'prev', label: '⏮', action: 'pc.media', payload: { media: 'previous' } },
  { id: 'playpause', label: '⏯', action: 'pc.media', payload: { media: 'playpause' } },
  { id: 'next', label: '⏭', action: 'pc.media', payload: { media: 'next' } },
  { id: 'back10', label: '−10s', action: 'pc.key', payload: { keys: 'left' } },
  { id: 'fwd10', label: '+10s', action: 'pc.key', payload: { keys: 'right' } },
  { id: 'subtitle', label: 'CC', action: 'pc.key', payload: { keys: 'c' } },
  { id: 'voldown', label: 'Vol −', action: 'pc.volume', payload: { direction: 'down' } },
  { id: 'mute', label: 'Mute', action: 'pc.volume', payload: { direction: 'mute' } },
  { id: 'volup', label: 'Vol +', action: 'pc.volume', payload: { direction: 'up' } },
  { id: 'stop', label: '⏹', action: 'pc.media', payload: { media: 'stop' } }
];

export function cleanMediaButtons(value) {
  if (value == null) return structuredClone(DEFAULT_MEDIA_BUTTONS);
  if (!Array.isArray(value)) throw new Error('Media buttons must be a list.');
  if (value.length > 20) throw new Error('Keep up to 20 media buttons.');
  const allowed = new Set([...ROUTINE_ACTIONS, 'pc.click', 'pc.openUrl']);
  const seen = new Set();
  const out = value.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new Error('Media button is not valid.');
    let id = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `b${Date.now().toString(36)}${i}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    const label = String(raw.label || '').trim().slice(0, 16) || 'Button';
    const action = String(raw.action || '');
    if (!allowed.has(action)) throw new Error(`Media button action "${action}" is not allowed.`);
    const payload = raw.payload && typeof raw.payload === 'object' && !Array.isArray(raw.payload) ? { ...raw.payload } : {};
    if (action === 'pc.power' && !['lock', 'sleep', 'monitoroff'].includes(String(payload.power))) {
      throw new Error('Media buttons can only Lock, Sleep or turn the monitor off.');
    }
    return { id, label, action, payload };
  });
  return out;
}

export function widgetAllowedOnTab(id, tab) {
  return Array.isArray(WIDGET_TABS[id]) && WIDGET_TABS[id].includes(tab);
}

export function cleanWidgetOrder(value) {
  const list = Array.isArray(value) ? value.map(String) : [];
  const out = [];
  for (const id of list) if (WIDGET_IDS.includes(id) && !out.includes(id)) out.push(id);
  for (const id of WIDGET_IDS) if (!out.includes(id)) out.push(id);
  return out;
}

/** Clean the widget order for every tab (only the widgets that tab can show). */
export function cleanWidgetOrderByTab(value) {
  const input = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const tab of TAB_IDS) {
    const allowed = WIDGET_IDS.filter((id) => widgetAllowedOnTab(id, tab));
    const list = Array.isArray(input[tab]) ? input[tab].map(String) : [];
    const clean = [];
    for (const id of list) if (allowed.includes(id) && !clean.includes(id)) clean.push(id);
    for (const id of allowed) if (!clean.includes(id)) clean.push(id);
    out[tab] = clean;
  }
  return out;
}

/** Clean the per-tab widget switches. Missing values fall back to the older global widgets map. */
export function cleanWidgetsByTab(value, fallback = {}) {
  const input = value && typeof value === 'object' ? value : {};
  const base = fallback && typeof fallback === 'object' ? fallback : {};
  const out = {};
  for (const tab of TAB_IDS) {
    out[tab] = {};
    const tabInput = input[tab] && typeof input[tab] === 'object' ? input[tab] : {};
    for (const id of WIDGET_IDS) {
      if (!widgetAllowedOnTab(id, tab)) { out[tab][id] = false; continue; }
      if (id in tabInput) out[tab][id] = Boolean(tabInput[id]);
      else out[tab][id] = base[id] !== false;
    }
  }
  return out;
}

function defaultWidgetsByTab(widgets) {
  return cleanWidgetsByTab({}, widgets);
}

function defaultWidgetOrderByTab(order) {
  const byTab = {};
  for (const tab of TAB_IDS) byTab[tab] = order.filter((id) => widgetAllowedOnTab(id, tab));
  return cleanWidgetOrderByTab(byTab);
}

function cleanApps(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error('Apps must be a list.');
  if (value.length > 20) throw new Error('Keep up to 20 custom apps.');
  const seen = new Set();
  return value.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new Error('App entry is not valid.');
    const name = String(raw.name || '').trim().slice(0, 40);
    const target = String(raw.target || '').trim().slice(0, 500);
    const args = String(raw.args || '').trim().slice(0, 300);
    if (!name) throw new Error('Give the app a name.');
    if (!target || /[\r\n]/.test(target)) throw new Error('Enter a program path or a web link for the app.');
    let id = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `app${Date.now().toString(36)}${i}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    return { id, name, target, args };
  });
}

export function newPairCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function defaultConfig() {
  return {
    pairCode: null,
    tokenHash: null,
    routines: [],
    pairedAt: null,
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
        volumeMax: 80,
        volumeLimit: 100
      },
      pc: {
        name: 'Acer Predator Helios Neo 16S AI',
        mac: '',
        apps: []
      }
    },
    ui: {
      autoDimSeconds: 60,
      dimLevel: 75,
      keepAwake: true,
      haptics: true,
      pointerSpeed: 1,
      autoUpdate: true,
      autoReconnect: true,
      startOnBoot: true,
      design: 'classic',
      widgets: { status: true, routines: true, media: true, onkyo: true },
      widgetsByTab: {
        pc: { status: true, routines: true, media: true, onkyo: true },
        tv: { status: true, routines: true, media: true, onkyo: true },
        onkyo: { status: true, routines: true, media: true, onkyo: true }
      },
      widgetOrder: ['status', 'routines', 'media', 'onkyo'],
      widgetOrderByTab: {
        pc: ['status', 'routines', 'media', 'onkyo'],
        tv: ['status', 'routines', 'media', 'onkyo'],
        onkyo: ['status', 'routines', 'media', 'onkyo']
      },
      longPress: 'drag',
      pixelShift: true,
      mediaSize: 'medium',
      widgetSizes: structuredClone(DEFAULT_WIDGET_SIZES),
      buttonLayout: structuredClone(DEFAULT_BUTTON_LAYOUT),
      mediaButtons: structuredClone(DEFAULT_MEDIA_BUTTONS),
      checklistDone: false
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
  const uiMerged = { ...base.ui, ...ui };
  uiMerged.widgets = { ...base.ui.widgets, ...(ui.widgets && typeof ui.widgets === 'object' ? ui.widgets : {}) };
  uiMerged.widgetsByTab = cleanWidgetsByTab(ui.widgetsByTab, uiMerged.widgets);
  if (!DESIGNS.includes(uiMerged.design)) uiMerged.design = 'classic';
  if (!['drag', 'right'].includes(uiMerged.longPress)) uiMerged.longPress = 'drag';
  if (!MEDIA_SIZES.includes(uiMerged.mediaSize)) uiMerged.mediaSize = 'medium';
  uiMerged.widgetSizes = cleanWidgetSizes(uiMerged.widgetSizes, base.ui.widgetSizes);
  uiMerged.buttonLayout = cleanButtonLayout(uiMerged.buttonLayout, base.ui.buttonLayout);
  if (uiMerged.pixelShift === undefined) uiMerged.pixelShift = true;
  try { uiMerged.mediaButtons = cleanMediaButtons(uiMerged.mediaButtons); } catch { uiMerged.mediaButtons = structuredClone(DEFAULT_MEDIA_BUTTONS); }
  uiMerged.widgetOrder = cleanWidgetOrder(uiMerged.widgetOrder);
  uiMerged.widgetOrderByTab = ui.widgetOrderByTab
    ? cleanWidgetOrderByTab(ui.widgetOrderByTab)
    : defaultWidgetOrderByTab(uiMerged.widgetOrder);
  let routines = [];
  try { routines = cleanRoutines(Array.isArray(input.routines) ? input.routines : []); } catch { routines = []; }
  return {
    ...base,
    pairCode: typeof input.pairCode === 'string' ? input.pairCode : null,
    tokenHash: typeof input.tokenHash === 'string' ? input.tokenHash : null,
    pairedAt: typeof input.pairedAt === 'string' ? input.pairedAt : null,
    routines,
    devices: {
      autoFind: typeof devices.autoFind === 'boolean' ? devices.autoFind : base.devices.autoFind,
      tv: { ...base.devices.tv, ...(devices.tv || {}) },
      onkyo: { ...base.devices.onkyo, ...(devices.onkyo || {}) },
      pc: { ...base.devices.pc, ...(devices.pc || {}) }
    },
    ui: uiMerged,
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
    ui: {
      ...cfg.ui,
      widgets: { ...cfg.ui.widgets },
      widgetsByTab: structuredClone(cfg.ui.widgetsByTab || defaultWidgetsByTab(cfg.ui.widgets)),
      widgetOrderByTab: structuredClone(cfg.ui.widgetOrderByTab || defaultWidgetOrderByTab(cfg.ui.widgetOrder))
    },
    update: { feedUrl: cfg.update?.feedUrl || '' },
    routines: structuredClone(cfg.routines || []),
    pairedAt: cfg.pairedAt || null
  };
}

const ROUTINE_ACTIONS = new Set([
  'pc.media', 'pc.volume', 'pc.key', 'pc.launch', 'pc.stremioContinue', 'pc.power',
  'tv.key', 'tv.wake', 'tv.app',
  'onkyo.power', 'onkyo.volume', 'onkyo.volumeStep', 'onkyo.mute', 'onkyo.input', 'onkyo.mode', 'onkyo.modeStep', 'onkyo.key',
  'onkyo.zone2.power', 'onkyo.zone2.volume', 'onkyo.zone2.mute', 'onkyo.zone2.input'
]);

/** Validate a list of routines (steps + optional schedule) from the phone. */
export function cleanRoutines(list) {
  if (!Array.isArray(list)) throw new Error('Routines must be a list.');
  if (list.length > 40) throw new Error('Keep up to 40 routines.');
  const seen = new Set();
  return list.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new Error('Routine is not valid.');
    let id = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `r${Date.now().toString(36)}${i}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    const name = String(raw.name || 'Routine').trim().slice(0, 50) || 'Routine';
    const steps = Array.isArray(raw.steps) ? raw.steps : [];
    if (steps.length > 20) throw new Error('Keep up to 20 steps per routine.');
    const cleanSteps = steps.map((step) => {
      const action = String(step?.action || '');
      if (!ROUTINE_ACTIONS.has(action)) throw new Error(`Routine step "${action}" is not allowed.`);
      const payload = step && typeof step.payload === 'object' && !Array.isArray(step.payload) ? { ...step.payload } : {};
      if (action === 'pc.power' && !['lock', 'sleep', 'monitoroff'].includes(String(payload.power))) {
        throw new Error('Routines can only Lock, Sleep or turn the monitor off.');
      }
      return { action, payload, delayMs: Math.max(0, Math.min(5000, Math.round(Number(step?.delayMs) || 0))) };
    });
    const sched = raw.schedule && typeof raw.schedule === 'object' ? raw.schedule : {};
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(sched.time || '')) ? String(sched.time) : '07:00';
    const days = Array.isArray(sched.days)
      ? [...new Set(sched.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
      : [0, 1, 2, 3, 4, 5, 6];
    return { id, name, steps: cleanSteps, schedule: { enabled: Boolean(sched.enabled), time, days: days.length ? days : [0, 1, 2, 3, 4, 5, 6] } };
  });
}

/** Turn a backup object back into a settings patch. */
export function backupToPatch(backupConfig) {
  if (!backupConfig || typeof backupConfig !== 'object') throw new Error('Backup is not valid.');
  const d = backupConfig.devices && typeof backupConfig.devices === 'object' ? backupConfig.devices : {};
  const patch = {};
  if (d.autoFind !== undefined) patch.autoFind = Boolean(d.autoFind);
  if (d.tv) patch.tv = { ...d.tv };
  if (d.onkyo) patch.onkyo = { ...d.onkyo };
  if (d.pc) patch.pc = { ...d.pc };
  if (backupConfig.ui) patch.ui = { ...backupConfig.ui };
  if (backupConfig.update) patch.update = { ...backupConfig.update };
  if (Array.isArray(backupConfig.routines)) patch.routines = backupConfig.routines;
  return patch;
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
    if ('volumeLimit' in onkyo) {
      const limit = Number(onkyo.volumeLimit);
      if (!Number.isFinite(limit) || limit < 20 || limit > 100) throw new Error('Volume limit must be between 20 and 100.');
      next.devices.onkyo.volumeLimit = Math.round(limit);
    }
  }

  if (patch.pc && typeof patch.pc === 'object') {
    if ('name' in patch.pc) next.devices.pc.name = String(patch.pc.name).trim().slice(0, 80) || 'Windows PC';
    if ('mac' in patch.pc) next.devices.pc.mac = cleanMac(patch.pc.mac);
    if ('apps' in patch.pc) next.devices.pc.apps = cleanApps(patch.pc.apps);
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
    for (const key of ['keepAwake', 'haptics', 'autoUpdate', 'autoReconnect', 'startOnBoot', 'checklistDone', 'pixelShift']) {
      if (key in ui) next.ui[key] = Boolean(ui[key]);
    }
    if ('design' in ui) next.ui.design = pickEnum(ui.design, DESIGNS, 'Design');
    if ('longPress' in ui) next.ui.longPress = pickEnum(ui.longPress, ['drag', 'right'], 'Long press action');
    if ('mediaSize' in ui) next.ui.mediaSize = pickEnum(ui.mediaSize, MEDIA_SIZES, 'Media remote size');
    if ('widgetSizes' in ui) next.ui.widgetSizes = cleanWidgetSizes(ui.widgetSizes, next.ui.widgetSizes, true);
    if ('buttonLayout' in ui) next.ui.buttonLayout = cleanButtonLayout(ui.buttonLayout, next.ui.buttonLayout, true);
    if ('mediaButtons' in ui) next.ui.mediaButtons = cleanMediaButtons(ui.mediaButtons);
    if ('widgetOrder' in ui) next.ui.widgetOrder = cleanWidgetOrder(ui.widgetOrder);
    if ('widgetOrderByTab' in ui) next.ui.widgetOrderByTab = cleanWidgetOrderByTab(ui.widgetOrderByTab);
    if (!next.ui.widgetsByTab) next.ui.widgetsByTab = defaultWidgetsByTab(next.ui.widgets);
    if (!next.ui.widgetOrderByTab) next.ui.widgetOrderByTab = defaultWidgetOrderByTab(next.ui.widgetOrder);
    if (ui.widgets && typeof ui.widgets === 'object') {
      for (const key of WIDGET_IDS) {
        if (!(key in ui.widgets)) continue;
        const value = Boolean(ui.widgets[key]);
        next.ui.widgets[key] = value;
        for (const tab of TAB_IDS) {
          if (widgetAllowedOnTab(key, tab)) next.ui.widgetsByTab[tab][key] = value;
        }
      }
    }
    if (ui.widgetsByTab && typeof ui.widgetsByTab === 'object') {
      for (const tab of TAB_IDS) {
        const src = ui.widgetsByTab[tab];
        if (!src || typeof src !== 'object') continue;
        for (const key of WIDGET_IDS) {
          if (key in src && widgetAllowedOnTab(key, tab)) next.ui.widgetsByTab[tab][key] = Boolean(src[key]);
        }
      }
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

  if ('routines' in patch) next.routines = cleanRoutines(patch.routines);

  return next;
}
