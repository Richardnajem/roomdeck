/* RoomDeck PWA — dependency-free phone controller. */
const TOKEN_KEY = 'roomdeck.token.v1';
const TAB_KEY = 'roomdeck.tab.v1';
const BRIDGE_KEY = 'roomdeck.bridge.v1';
const STATE_KEY = 'roomdeck.state.v1';
const PENDING_KEY = 'roomdeck.pendingConfig.v1';
const NATIVE_APP = location.protocol === 'capacitor:' || location.origin === 'https://localhost';
const DESKTOP_APP = new URLSearchParams(location.search).get('desktop') === '1';
const URL_CODE = (() => {
  try {
    const search = new URLSearchParams(location.search);
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const code = String(search.get('code') || hash.get('code') || '').replace(/\D/g, '');
    return code.length === 6 ? code : '';
  } catch { return ''; }
})();

const FALLBACK_CATALOGS = {
  inputs: [
    { code: '10', label: 'BD/DVD' }, { code: '01', label: 'CBL/SAT' }, { code: '02', label: 'GAME' }, { code: '05', label: 'PC' },
    { code: '03', label: 'AUX' }, { code: '23', label: 'TV/CD' }, { code: '22', label: 'PHONO' }, { code: '27', label: 'NET' },
    { code: '29', label: 'USB' }, { code: '2E', label: 'BLUETOOTH' }, { code: '24', label: 'FM' }, { code: '25', label: 'AM' }
  ],
  zone2Inputs: [
    { code: '23', label: 'TV/CD' }, { code: '22', label: 'PHONO' }, { code: '27', label: 'NET' },
    { code: '29', label: 'USB' }, { code: '24', label: 'FM' }, { code: '25', label: 'AM' }
  ],
  listeningModes: [
    { code: '00', label: 'Stereo' }, { code: '01', label: 'Direct' }, { code: '0C', label: 'All Ch Stereo' },
    { code: '11', label: 'Pure Audio' }, { code: '0D', label: 'Theater-Dim' }, { code: '0F', label: 'Mono' },
    { code: '13', label: 'Full Mono' }, { code: '40', label: 'Straight Decode' }
  ],
  apps: [
    { id: '3201907018807', label: 'Netflix' }, { id: '111299001912', label: 'YouTube' },
    { id: '3201910019365', label: 'Prime Video' }, { id: '3201901017640', label: 'Disney+' },
    { id: '3201512006963', label: 'Plex' }, { id: '3201606009684', label: 'Spotify' }, { id: '3201807016597', label: 'Apple TV' }
  ],
  launchers: {
    browser: 'Browser', explorer: 'File Explorer', notepad: 'Notepad', terminal: 'Terminal',
    calculator: 'Calculator', taskmgr: 'Task Manager', settings: 'Windows Settings', stremio: 'Stremio', arbbot: 'ArbBot'
  }
};

function blankState() {
  return {
    version: '', now: new Date().toISOString(),
    config: {
      devices: {
        autoFind: true,
        tv: { name: 'Samsung UA85S9AR', subtitle: 'One Connect Box', host: '', protocol: 'auto', port: null, mac: '' },
        onkyo: { name: 'Onkyo TX-NR626', host: '', port: 60128, volumeMax: 80, volumeLimit: 100 },
        pc: { name: 'Acer Predator Helios Neo 16S AI', mac: '', apps: [] }
      },
      ui: {
        autoDimSeconds: 60, dimLevel: 75, keepAwake: true, haptics: true, pointerSpeed: 1, autoUpdate: true, autoReconnect: true, startOnBoot: true, design: 'classic',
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
        longPress: 'drag', pixelShift: true, mediaSize: 'medium',
        widgetSizes: { status: 100, routines: 100, media: 100, onkyo: 100 },
        buttonLayout: { columns: null, height: null, gap: null },
        mediaButtons: null, checklistDone: false
      },
      update: { feedUrl: '' },
      routines: [],
      pairedAt: null
    },
    pc: { available: true, ready: false, backend: 'builtin', host: '', remoteMouse: { running: false, version: null }, lastError: null },
    tv: { configured: false, protocol: 'auto', activeProtocol: null, host: '', port: null, connected: false, pairing: false, power: null, lastError: null },
    onkyo: {
      configured: false, connected: false, model: null, power: null, volume: null, volumeMax: 80, muted: null, input: null, mode: null,
      zone2: { power: null, volume: null, muted: null, input: null }, lastError: null
    },
    update: { current: '', latest: '', available: false, url: '', notes: '', publishedAt: null, checkedAt: null, error: null, configured: false, source: '', canApply: false, applying: false, appliedVersion: null, note: '' },
    discovery: { running: false, results: [], error: null, scannedAt: null },
    catalogs: FALLBACK_CATALOGS
  };
}

const $ = (id) => document.getElementById(id);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function safeUrl(value) { return /^https?:\/\//i.test(String(value || '')) ? String(value) : ''; }
function apiUrl(path) { return bridgeBase ? `${bridgeBase}${path}` : path; }
function normalizeBridgeUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) throw new Error('Enter the bridge address shown in the RoomDeck window on the PC.');
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error('Use an address like https://192.168.1.20:8443'); }
  if (parsed.protocol !== 'https:') throw new Error('The bridge address must start with https://');
  if (parsed.pathname && parsed.pathname !== '/') throw new Error('Use only the bridge address, without a path.');
  const port = parsed.port || '8443';
  const host = parsed.hostname;
  if (NATIVE_APP && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error('That is this phone itself. Tap "Search for my PC" to find your PC on Wi-Fi.');
  }
  return `https://${host.includes(':') ? `[${host}]` : host}:${port}`;
}

function bridgePlugin() {
  return NATIVE_APP && window.Capacitor?.Plugins?.BridgeDiscovery ? window.Capacitor.Plugins.BridgeDiscovery : null;
}

function wakePlugin() {
  return NATIVE_APP && window.Capacitor?.Plugins?.WakeOnLan ? window.Capacitor.Plugins.WakeOnLan : null;
}

async function probeBridge(base, timeoutMs = 2500, attempts = 2) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}/api/session`, { cache: 'no-store', signal: ctrl.signal });
      if (res.status === 200 || res.status === 401) return true;
    } catch { /* try once more */ } finally { clearTimeout(timer); }
  }
  return false;
}

let discovering = false;

/** Ask the APK's native helper to find the PC bridge on the local network. */
async function discoverBridge() {
  const plugin = bridgePlugin();
  if (!plugin || discovering) return '';
  discovering = true;
  try {
    const result = await plugin.discover();
    const raw = [];
    if (Array.isArray(result?.urls)) for (const u of result.urls) raw.push(u);
    if (result?.url) raw.push(result.url);
    const tried = new Set();
    for (const url of raw) {
      const text = String(url || '').trim();
      if (!text || tried.has(text)) continue;
      tried.add(text);
      let base;
      try { base = normalizeBridgeUrl(text); } catch { continue; }
      if (await probeBridge(base, 1800, 1)) return base;
    }
    return '';
  } catch { return ''; }
  finally { discovering = false; }
}

function mergeUiConfig(baseUi, rawUi) {
  const ui = rawUi && typeof rawUi === 'object' ? rawUi : {};
  const allowed = { pc: ['status', 'routines', 'media', 'onkyo'], tv: ['status', 'routines', 'media', 'onkyo'], onkyo: ['status', 'routines', 'media', 'onkyo'] };
  const merged = { ...baseUi, ...ui };
  merged.widgets = { ...baseUi.widgets, ...(ui.widgets && typeof ui.widgets === 'object' ? ui.widgets : {}) };
  merged.widgetSizes = { ...baseUi.widgetSizes, ...(ui.widgetSizes && typeof ui.widgetSizes === 'object' ? ui.widgetSizes : {}) };
  merged.buttonLayout = { ...baseUi.buttonLayout, ...(ui.buttonLayout && typeof ui.buttonLayout === 'object' ? ui.buttonLayout : {}) };
  const hasByTab = Boolean(ui.widgetsByTab && typeof ui.widgetsByTab === 'object');
  merged.widgetsByTab = {};
  merged.widgetOrderByTab = {};
  for (const tab of ['pc', 'tv', 'onkyo']) {
    const idList = ['status', 'routines', 'media', 'onkyo'];
    const savedTab = hasByTab && ui.widgetsByTab[tab] && typeof ui.widgetsByTab[tab] === 'object' ? ui.widgetsByTab[tab] : {};
    const tabMap = {};
    for (const id of idList) {
      if (!allowed[tab].includes(id)) tabMap[id] = false;
      else if (id in savedTab) tabMap[id] = savedTab[id] !== false;
      else if (!hasByTab && id in merged.widgets) tabMap[id] = merged.widgets[id] !== false;
      else tabMap[id] = baseUi.widgetsByTab[tab][id] !== false;
    }
    merged.widgetsByTab[tab] = tabMap;
    const order = ui.widgetOrderByTab?.[tab] ?? baseUi.widgetOrderByTab[tab];
    const clean = [];
    for (const id of Array.isArray(order) ? order : []) if (allowed[tab].includes(id) && !clean.includes(id)) clean.push(id);
    for (const id of allowed[tab]) if (!clean.includes(id)) clean.push(id);
    merged.widgetOrderByTab[tab] = clean;
  }
  return merged;
}

function loadCachedState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
    if (!raw || typeof raw !== 'object' || !raw.config) return null;
    const base = blankState();
    return {
      ...base, ...raw,
      config: {
        ...base.config, ...raw.config,
        devices: {
          ...base.config.devices, ...(raw.config.devices || {}),
          tv: { ...base.config.devices.tv, ...(raw.config.devices?.tv || {}) },
          onkyo: { ...base.config.devices.onkyo, ...(raw.config.devices?.onkyo || {}) },
          pc: { ...base.config.devices.pc, ...(raw.config.devices?.pc || {}) }
        },
        ui: mergeUiConfig(base.config.ui, raw.config.ui)
      },
      routines: Array.isArray(raw.config.routines) ? raw.config.routines : []
    };
  } catch { return null; }
}
let state = loadCachedState() || blankState();
/** Signature of the last bridge state drawn, so an unchanged message skips the page work. */
let lastStateSig = '';
let offlineSearchTimer = null;
let stateSaveTimer = null;
function persistStateNow() {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
}
function saveStateSoon() {
  if (stateSaveTimer) return;
  stateSaveTimer = setTimeout(() => {
    stateSaveTimer = null;
    persistStateNow();
  }, 900);
}

/** Deep merge plain objects (used for local settings patches). */
function deepMerge(base, patch) {
  const out = base && typeof base === 'object' && !Array.isArray(base) ? { ...base } : {};
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return out;
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** Apply a settings patch on the phone at once, so settings and IP addresses are saved even with no bridge. */
function applyLocalConfigPatch(patch) {
  if (!patch || typeof patch !== 'object') return;
  const c = state.config || (state.config = blankState().config);
  c.devices = c.devices || {};
  if (patch.autoFind !== undefined) c.devices.autoFind = Boolean(patch.autoFind);
  for (const key of ['tv', 'onkyo', 'pc']) {
    if (patch[key] && typeof patch[key] === 'object') c.devices[key] = { ...(c.devices[key] || {}), ...patch[key] };
  }
  if (patch.ui && typeof patch.ui === 'object') {
    const merged = { ...(c.ui || {}), ...patch.ui };
    if (patch.ui.widgets || patch.ui.widgetsByTab || patch.ui.widgetOrderByTab) {
      const base = blankState().config.ui;
      merged.widgets = { ...(c.ui?.widgets || base.widgets), ...(patch.ui.widgets || {}) };
      merged.widgetsByTab = deepMerge(c.ui?.widgetsByTab || base.widgetsByTab, patch.ui.widgetsByTab || {});
      merged.widgetOrderByTab = patch.ui.widgetOrderByTab
        ? { ...(c.ui?.widgetOrderByTab || base.widgetOrderByTab), ...patch.ui.widgetOrderByTab }
        : (c.ui?.widgetOrderByTab || base.widgetOrderByTab);
    }
    c.ui = mergeUiConfig(blankState().config.ui, merged);
  }
  if (patch.pc && patch.pc.apps) c.devices.pc = { ...(c.devices.pc || {}), apps: patch.pc.apps };
  if (patch.routines !== undefined) c.routines = Array.isArray(patch.routines) ? patch.routines : (patch.routines?.routines || []);
  if (patch.update && typeof patch.update === 'object') c.update = { ...(c.update || {}), ...patch.update };
  persistStateNow();
}

function pendingPatches() {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((p) => p && typeof p === 'object') : [];
  } catch { return []; }
}
function queuePendingPatch(patch) {
  const list = pendingPatches();
  list.push(patch);
  try { localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-20))); } catch { /* ignore */ }
}
let flushingPending = false;
async function flushPendingPatches() {
  if (flushingPending || DESKTOP_APP) return;
  const list = pendingPatches();
  if (!list.length || !ws || ws.readyState !== WebSocket.OPEN) return;
  flushingPending = true;
  try {
    const merged = list.reduce((acc, patch) => deepMerge(acc, patch), {});
    await sendAction('config.save', { patch: merged }, { quiet: true });
    try { localStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
    toast('Saved phone settings sent to the bridge.');
  } catch { /* keep them for the next reconnect */ }
  finally { flushingPending = false; }
}
let ws = null;
let token = localStorage.getItem(TOKEN_KEY) || '';
let bridgeBase = NATIVE_APP ? (localStorage.getItem(BRIDGE_KEY) || '') : '';
let seq = 0;
let retries = 0;
let reconnectTimer = null;
let staleDrag = false;
let dragLock = false;
let openSheetName = null;
let widgetsSheetTab = 'pc';
let apkUpdate = null;
let lastApkCheck = 0;
let apkInstalling = false;
let apkInstallStage = '';
const APK_AUTO_KEY = 'roomdeck.apk.auto.v1';
let modalOpen = false;
let logEntries = [];
let unreadLogs = 0;
let discoveryWasRunning = false;
const URL_TAB = (() => {
  try { const t = new URLSearchParams(location.search).get('tab'); return ['pc', 'tv', 'onkyo'].includes(t) ? t : ''; } catch { return ''; }
})();
let currentTab = URL_TAB || (['pc', 'tv', 'onkyo'].includes(localStorage.getItem(TAB_KEY)) ? localStorage.getItem(TAB_KEY) : 'pc');
let routineDraft = null;
let offlineQueue = [];
const DESIGNS = [
  ['classic', 'Classic', 'The original black OLED look.'],
  ['art', 'Warm art', 'Soft rounded cards with warm colour glows.'],
  ['neon', 'Neon', 'Thin glowing outlines and sharper corners.'],
  ['big', 'Big buttons', 'Larger controls for easy use in the dark.'],
  ['glass', 'Glass', 'Frosted see-through cards with soft edges.'],
  ['ember', 'Ember', 'Warm orange ember glow on deep black.'],
  ['ocean', 'Ocean', 'Calm blue and teal tones with rounded controls.'],
  ['mono', 'Mono', 'Plain, flat, high-contrast and simple.'],
  ['forest', 'Forest', 'Deep green and moss tones on black.'],
  ['rose', 'Rose', 'Soft rose and berry glows on black.'],
  ['violet', 'Violet', 'Rich violet and indigo tones.'],
  ['amber', 'Amber', 'Golden amber light with warm dark cards.']
];
const DEFAULT_MEDIA_BUTTONS = [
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
const MEDIA_ACTION_PRESETS = [
  ['media:playpause', 'Play / Pause'], ['media:next', 'Next track'], ['media:previous', 'Previous track'], ['media:stop', 'Stop'],
  ['key:left', 'Back 10 seconds'], ['key:right', 'Forward 10 seconds'], ['key:c', 'Subtitle toggle (Stremio)'], ['key:s', 'Subtitle menu (Stremio)'],
  ['key:f11', 'Fullscreen'], ['key:escape', 'Escape / Back'], ['key:alt+left', 'Browser back'], ['key:alt+right', 'Browser forward'],
  ['volume:up', 'PC volume up'], ['volume:down', 'PC volume down'], ['volume:mute', 'PC mute'],
  ['launch:stremio', 'Open Stremio'], ['launch:harbor', 'Open Harbor'], ['launch:browser', 'Open Browser'],
  ['launch:notepad', 'Open Notepad'], ['keycustom', 'Custom key…']
];
const SUGGESTED_ROUTINES = [
  { name: 'Movie night', steps: [
    { action: 'onkyo.power', payload: { on: true }, delayMs: 700 },
    { action: 'onkyo.input', payload: { code: '10' }, delayMs: 500 },
    { action: 'onkyo.volume', payload: { level: 35 }, delayMs: 300 },
    { action: 'tv.key', payload: { key: 'home' }, delayMs: 400 }
  ] },
  { name: 'Stremio night', steps: [
    { action: 'onkyo.power', payload: { on: true }, delayMs: 700 },
    { action: 'onkyo.input', payload: { code: '10' }, delayMs: 500 },
    { action: 'onkyo.volumeStep', payload: { delta: 1 }, delayMs: 300 },
    { action: 'pc.stremioContinue', payload: {}, delayMs: 400 }
  ] },
  { name: 'Gaming', steps: [
    { action: 'onkyo.power', payload: { on: true }, delayMs: 600 },
    { action: 'onkyo.input', payload: { code: '05' }, delayMs: 400 },
    { action: 'onkyo.volume', payload: { level: 45 }, delayMs: 300 }
  ] },
  { name: 'Music', steps: [
    { action: 'onkyo.power', payload: { on: true }, delayMs: 600 },
    { action: 'onkyo.input', payload: { code: '27' }, delayMs: 400 },
    { action: 'onkyo.volume', payload: { level: 40 }, delayMs: 300 }
  ] },
  { name: 'Bedtime', steps: [
    { action: 'pc.power', payload: { power: 'lock' }, delayMs: 300 },
    { action: 'pc.power', payload: { power: 'monitoroff' }, delayMs: 400 },
    { action: 'tv.key', payload: { key: 'power' }, delayMs: 500 },
    { action: 'onkyo.power', payload: { on: false }, delayMs: 400 }
  ] },
  { name: 'Morning news', steps: [
    { action: 'onkyo.power', payload: { on: true }, delayMs: 600 },
    { action: 'onkyo.input', payload: { code: '01' }, delayMs: 400 },
    { action: 'onkyo.volume', payload: { level: 25 }, delayMs: 300 },
    { action: 'tv.key', payload: { key: 'power' }, delayMs: 400 }
  ] }
];
const WIDGET_TABS = {
  status: ['pc', 'tv', 'onkyo'],
  routines: ['pc', 'tv', 'onkyo'],
  media: ['pc', 'tv', 'onkyo'],
  onkyo: ['pc', 'tv', 'onkyo']
};
const TAB_NAMES = { pc: 'Remote Mouse', tv: 'TV Remote', onkyo: 'Onkyo Remote' };
const WIDGET_IDS = Object.keys(WIDGET_TABS);
function widgetAllowedOnTab(id, tab) { return (WIDGET_TABS[id] || []).includes(tab); }
function widgetsForTab(tab) {
  const ui = state.config?.ui || {};
  const legacy = ui.widgets || {};
  const byTab = ui.widgetsByTab?.[tab];
  const out = {};
  for (const id of WIDGET_IDS) {
    if (!widgetAllowedOnTab(id, tab)) { out[id] = false; continue; }
    if (byTab && typeof byTab === 'object' && id in byTab) out[id] = byTab[id] !== false;
    else out[id] = legacy[id] !== false;
  }
  return out;
}
function widgetOrder(tab = currentTab) {
  const allowed = WIDGET_IDS.filter((id) => widgetAllowedOnTab(id, tab));
  const byTab = state.config?.ui?.widgetOrderByTab?.[tab];
  const list = Array.isArray(byTab)
    ? byTab
    : (Array.isArray(state.config?.ui?.widgetOrder) ? state.config.ui.widgetOrder : []);
  const out = [];
  for (const id of list) if (allowed.includes(id) && !out.includes(id)) out.push(id);
  for (const id of allowed) if (!out.includes(id)) out.push(id);
  return out;
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ROUTINE_STEPS = [
  ['PC Play / Pause', 'pc.media', { media: 'playpause' }],
  ['PC Next track', 'pc.media', { media: 'next' }],
  ['PC Previous track', 'pc.media', { media: 'previous' }],
  ['PC Seek back 10s', 'pc.key', { keys: 'left' }],
  ['PC Seek forward 10s', 'pc.key', { keys: 'right' }],
  ['PC Volume up', 'pc.volume', { direction: 'up' }],
  ['PC Volume down', 'pc.volume', { direction: 'down' }],
  ['PC Mute', 'pc.volume', { direction: 'mute' }],
  ['PC Lock', 'pc.power', { power: 'lock' }],
  ['PC Monitor off', 'pc.power', { power: 'monitoroff' }],
  ['PC Sleep', 'pc.power', { power: 'sleep' }],
  ['PC Browser', 'pc.launch', { preset: 'browser' }],
  ['PC Stremio: play Continue Watching', 'pc.stremioContinue', {}],
  ['TV Power', 'tv.key', { key: 'power' }],
  ['TV Home', 'tv.key', { key: 'home' }],
  ['TV Back', 'tv.key', { key: 'back' }],
  ['TV Volume up', 'tv.key', { key: 'volup' }],
  ['TV Volume down', 'tv.key', { key: 'voldown' }],
  ['Onkyo On', 'onkyo.power', { on: true }],
  ['Onkyo Standby', 'onkyo.power', { on: false }],
  ['Onkyo Mute', 'onkyo.mute', {}],
  ['Onkyo Volume +1', 'onkyo.volumeStep', { delta: 1 }],
  ['Onkyo Volume +2', 'onkyo.volumeStep', { delta: 2 }],
  ['Onkyo Volume -2', 'onkyo.volumeStep', { delta: -2 }],
  ['Onkyo Input: TV/CD', 'onkyo.input', { code: '23' }],
  ['Onkyo Input: PC', 'onkyo.input', { code: '05' }],
  ['Onkyo Input: BD/DVD', 'onkyo.input', { code: '10' }],
  ['Onkyo Input: NET', 'onkyo.input', { code: '27' }]
];
const QUEUEABLE = new Set([
  'pc.click', 'pc.key', 'pc.media', 'pc.volume', 'pc.launch', 'pc.power',
  'tv.key', 'tv.wake', 'tv.app',
  'onkyo.power', 'onkyo.volume', 'onkyo.volumeStep', 'onkyo.mute', 'onkyo.input', 'onkyo.mode', 'onkyo.modeStep', 'onkyo.key',
  'onkyo.zone2.power', 'onkyo.zone2.volume', 'onkyo.zone2.mute', 'onkyo.zone2.input'
]);
let stickyMods = new Set();
let appUpdateReady = false;
let swHadController = false;
let deferredInstallPrompt = null;
let installStatus = '';
const pending = new Map();
let onkyoDragging = false;
let zone2Dragging = false;
let lastActivity = performance.now();
let dimmed = false;
let lastDimShift = 0;
let keepAwakeLock = null;
let lastWakeTry = 0;

/* ------------------------------------------------------------------ */
/* Small UI helpers                                                    */
/* ------------------------------------------------------------------ */

let toastTimer = null;
function toast(message, isError = false) {
  const el = $('toast');
  el.textContent = String(message ?? '');
  el.className = `toast show${isError ? ' error' : ''}`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, isError ? 4200 : 2400);
}

function haptic(ms = 8) {
  if (!state.config?.ui?.haptics) return;
  try { navigator.vibrate?.(ms); } catch { /* ignore */ }
}
function supportsHaptics() { return typeof navigator.vibrate === 'function'; }

function setChip(id, cls, text) {
  const chip = $(id);
  if (!chip) return;
  chip.className = `chip ${cls}`;
  const span = chip.querySelector('span');
  if (span) span.textContent = text;
}

function setNotice(id, html, isError = false) {
  const node = $(id);
  if (!node) return;
  if (!html) {
    node.className = 'notice hidden';
    node.innerHTML = '';
    return;
  }
  node.className = `notice${isError ? ' error' : ''}`;
  node.innerHTML = html;
}

const SETTINGS_BTN = '<button class="notice-btn" type="button" data-action="open-sheet" data-sheet="settings">Open Settings</button>';

let connStatus = 'connecting';

function setConn(status) {
  connStatus = status;
  const pill = $('connBtn');
  const label = $('connLabel');
  if (!pill || !label) return;
  pill.classList.remove('online', 'offline', 'connecting');
  pill.classList.add(status);
  label.textContent = status === 'online' ? 'Online' : status === 'offline' ? 'Offline' : 'Connecting';
  $('offlineBanner')?.classList.toggle('hidden', status === 'online');
  updateBannersWrap();
  if (openSheetName === 'settings') syncSettingsLive();
}

function clearUrlCode() {
  try {
    const url = new URL(location.href);
    url.searchParams.delete('code');
    url.hash = '';
    history.replaceState(null, '', `${url.pathname}${url.search}`);
  } catch { /* ignore */ }
}

async function pairWithCode(code) {
  const res = await fetch(apiUrl('/api/pair'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code })
  });
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok || !data.token) throw new Error(data.error || 'Could not pair. Type the code shown in the PC Phone setup panel.');
  storeToken(data.token);
  clearUrlCode();
  return true;
}

/** Pair with the bridge without a code (local network only). */
async function autoPairBridge(base = bridgeBase) {
  try {
    const res = await fetch(`${base || ''}/api/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    let data = {};
    try { data = await res.json(); } catch { /* ignore */ }
    if (res.ok && data.token) {
      storeToken(data.token);
      clearUrlCode();
      return true;
    }
  } catch { /* bridge not reachable yet */ }
  return false;
}

function setBridgeBase(base) {
  bridgeBase = base;
  try { localStorage.setItem(BRIDGE_KEY, base); } catch { /* ignore */ }
}

function updateBannersWrap() {
  const wrap = document.querySelector('.banners');
  if (!wrap) return;
  const any = [...wrap.children].some((child) => !child.classList.contains('hidden'));
  wrap.classList.toggle('no-banners', !any);
}

/* ------------------------------------------------------------------ */
/* WebSocket + actions                                                 */
/* ------------------------------------------------------------------ */

function rejectPending(message) {
  for (const { reject, timer } of pending.values()) {
    clearTimeout(timer);
    reject(new Error(message));
  }
  pending.clear();
}

function connectWS() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (!token && !DESKTOP_APP) {
    if (NATIVE_APP && !bridgeBase) { showBridge(); return; }
    // No code needed: pair with the bridge automatically, then connect.
    autoPairBridge().then((ok) => {
      if (ok) { connectWS(); return; }
      if (NATIVE_APP && !bridgeBase) showBridge();
      else showPair('Could not pair with the PC automatically. Make sure RoomDeck is open on the PC and both devices are on the same Wi-Fi.');
    });
    return;
  }
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
  setConn('connecting');
  let socket;
  try {
    const socketBase = bridgeBase ? bridgeBase.replace(/^http/i, 'ws') : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    socket = new WebSocket(`${socketBase}/ws${query}`);
  } catch (err) {
    setConn('offline');
    toast(`Could not open the bridge connection: ${err.message}`, true);
    return;
  }
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    retries = 0;
    originForeign = false;
    if (offlineSearchTimer) { clearInterval(offlineSearchTimer); offlineSearchTimer = null; }
    setConn('online');
    if (offlineQueue.length) {
      const queued = offlineQueue;
      offlineQueue = [];
      for (const item of queued) {
        try { socket.send(JSON.stringify({ action: item.action, ...item.payload })); } catch { /* ignore */ }
      }
      toast(`${queued.length} queued command${queued.length > 1 ? 's' : ''} sent.`);
    }
    flushPendingPatches().catch(() => {});
    if (apkUpdatePlugin() && Date.now() - lastApkCheck > 5 * 60 * 1000) checkAndroidUpdate().catch(() => {});
    if (staleDrag) {
      staleDrag = false;
      try { socket.send(JSON.stringify({ action: 'pc.click', button: 'left', click: 'up' })); } catch { /* ignore */ }
    }
  };

  socket.onmessage = (event) => {
    if (ws !== socket) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    handleMessage(msg);
  };

  socket.onerror = () => { /* onclose follows */ };

  socket.onclose = async (event) => {
    if (ws !== socket) return;
    ws = null;
    rejectPending('Bridge connection closed.');
    if (dragLock) { dragLock = false; staleDrag = true; renderPadState(); }
    setConn('offline');
    if (event.code === 4001) {
      clearToken();
      showPair('This phone was replaced by a newer pairing. Enter the pairing code again.');
      return;
    }
    if (!DESKTOP_APP) {
      if (!token) return;
      const status = await sessionStatus();
      if (status === 'invalid') {
        clearToken();
        showPair('The pairing is no longer valid. Enter the code shown in the bridge window on the PC.');
        return;
      }
      if (!token) return;
      if (originForeign) {
        const offText = document.querySelector('#offlineBanner span');
        if (offText) offText.textContent = 'Another app is using this address, not RoomDeck. Open RoomDeck on the PC and use the new address from Phone setup.';
      }
    }
    if (NATIVE_APP) {
      // The PC may have moved to a new port (for example another app took 8443).
      // Look for the bridge on Wi-Fi at once, and keep looking while offline.
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      const found = await discoverBridge();
      if (found && found !== bridgeBase) {
        bridgeBase = found;
        try { localStorage.setItem(BRIDGE_KEY, found); } catch { /* ignore */ }
        retries = 0;
        connectWS();
        return;
      }
      startOfflineSearch();
    }
    if (state.config?.ui?.autoReconnect === false && !DESKTOP_APP) return;
    retries += 1;
    const wait = Math.min(8000, Math.round(900 * 1.7 ** Math.min(retries, 6)));
    reconnectTimer = setTimeout(connectWS, wait);
  };
}

function handleMessage(msg) {
  if (msg.type === 'state') {
    const sig = `${msg.version || ''}|${JSON.stringify(msg.config || {})}|${JSON.stringify(msg.pc || null)}|${JSON.stringify(msg.tv || null)}|${JSON.stringify(msg.onkyo || null)}|${JSON.stringify(msg.update || null)}|${JSON.stringify(msg.discovery || null)}`;
    if (sig === lastStateSig) return;
    lastStateSig = sig;
    const next = msg;
    const base = blankState();
    state = {
      ...base, ...next,
      config: {
        ...base.config, ...(next.config || {}),
        devices: { ...base.config.devices, ...(next.config?.devices || {}) },
        ui: mergeUiConfig(base.config.ui, next.config?.ui)
      }
    };
    saveStateSoon();
    render();
    return;
  }
  if (msg.type === 'result') {
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    clearTimeout(waiter.timer);
    if (msg.ok) waiter.resolve(msg.data ?? null);
    else waiter.reject(new Error(msg.error || 'Command failed.'));
    return;
  }
  if (msg.type === 'log' && msg.entry) {
    logEntries.unshift(msg.entry);
    if (logEntries.length > 180) logEntries.length = 180;
    if (msg.entry.level === 'error' && openSheetName !== 'logs') {
      unreadLogs += 1;
      renderLogBadge();
    }
    if (openSheetName === 'logs') renderLogsBody();
    return;
  }
  if (msg.type === 'notice') {
    if (msg.restarting) {
      setConn('connecting');
      toast(msg.message || 'Bridge is restarting…');
    }
  }
}

function sendAction(action, payload = {}, { quiet = false, timeout = 9000 } = {}) {
  return new Promise((resolve, reject) => {
    // Settings are saved on the phone at once. If the bridge is offline they are queued and sent on reconnect.
    if (action === 'config.save' && payload.patch && typeof payload.patch === 'object' && !DESKTOP_APP) {
      applyLocalConfigPatch(payload.patch);
      try { render(); } catch { /* ignore */ }
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        if (!flushingPending) queuePendingPatch(payload.patch);
        if (!quiet) toast('Saved on this phone. It will sync when the bridge connects.');
        resolve(null);
        return;
      }
    }
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      if (QUEUEABLE.has(action) && !DESKTOP_APP && token && offlineQueue.length < 12) {
        offlineQueue.push({ action, payload });
        if (!quiet) toast('Bridge offline. Command queued and sent on reconnect.');
        resolve(null);
        return;
      }
      const err = new Error('Bridge is offline. Check Wi-Fi and try again.');
      if (!quiet) toast(err.message, true);
      reject(err);
      return;
    }
    const id = `c${++seq}`;
    const timer = setTimeout(() => {
      pending.delete(id);
      const err = new Error('The bridge did not answer in time.');
      if (!quiet) toast(err.message, true);
      reject(err);
    }, timeout);
    pending.set(id, {
      resolve: (data) => {
        clearTimeout(timer);
        if (action === 'config.save' && data?.config && typeof data.config === 'object') {
          const base = blankState();
          state.config = {
            ...base.config, ...data.config,
            devices: { ...base.config.devices, ...(data.config.devices || {}) },
            ui: mergeUiConfig(base.config.ui, data.config.ui),
            routines: structuredClone(data.config.routines || state.config?.routines || [])
          };
          persistStateNow();
          try { render(); if (openSheetName === 'settings') syncSettingsLive(); } catch { /* ignore */ }
        }
        resolve(data);
      },
      reject: (err) => { clearTimeout(timer); if (!quiet) toast(err.message, true); reject(err); }
    });
    try {
      ws.send(JSON.stringify({ id, action, ...payload }));
    } catch (err) {
      clearTimeout(timer);
      pending.delete(id);
      const wrapped = new Error(`Could not send the command: ${err.message}`);
      if (!quiet) toast(wrapped.message, true);
      reject(wrapped);
    }
  });
}

/** Fire-and-forget for touchpad movement. Returns false when offline. */
function sendFire(action, payload = {}) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify({ action, ...payload }));
    return true;
  } catch {
    return false;
  }
}

function clearToken() {
  token = '';
  localStorage.removeItem(TOKEN_KEY);
}
function storeToken(value) {
  token = value;
  localStorage.setItem(TOKEN_KEY, value);
}

let originForeign = false;

async function sessionStatus() {
  originForeign = false;
  try {
    const res = await fetch(apiUrl('/api/session'), { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    if (res.status === 401) return 'invalid';
    if (res.ok) return 'valid';
    // A 404 or a non-JSON answer means another web app holds this address, not RoomDeck.
    const type = res.headers.get('content-type') || '';
    if (res.status === 404 || res.status === 502 || res.status === 503 || !type.includes('json')) originForeign = true;
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/* ------------------------------------------------------------------ */
/* Pairing / app visibility                                            */
/* ------------------------------------------------------------------ */

function showBoot() {
  $('boot')?.classList.remove('hidden');
  $('pairScreen')?.classList.add('hidden');
  $('bridgeScreen')?.classList.add('hidden');
  $('app')?.classList.add('hidden');
}

function showBridge(message = '') {
  $('boot')?.classList.add('hidden');
  $('pairScreen')?.classList.add('hidden');
  $('app')?.classList.add('hidden');
  $('bridgeScreen')?.classList.remove('hidden');
  const err = $('bridgeError');
  if (err) {
    err.textContent = message;
    err.classList.toggle('hidden', !message);
  }
  if ($('bridgeUrl')) {
    const usable = bridgeBase && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(bridgeBase);
    $('bridgeUrl').value = usable ? bridgeBase : '';
  }
}

function parseConnectText(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (/^\d{6}$/.test(raw)) return bridgeBase ? { url: bridgeBase, code: raw } : null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return null;
    const hash = new URLSearchParams(u.hash.replace(/^#/, ''));
    const codeRaw = String(u.searchParams.get('code') || hash.get('code') || '');
    const code = (codeRaw.match(/\d{6}/) || [''])[0];
    if (!code) return null;
    const base = normalizeBridgeUrl(`${u.protocol}//${u.host}`);
    return { url: base, code };
  } catch { return null; }
}

async function scanQrConnect() {
  const plugin = window.Capacitor?.Plugins?.QrScan || null;
  const onBridge = !$('bridgeScreen')?.classList.contains('hidden');
  const err = onBridge ? $('bridgeError') : $('pairError');
  const showError = (msg) => { if (err) { err.textContent = msg; err.classList.remove('hidden'); } };
  if (!plugin) { showError('QR scanning needs the latest RoomDeck APK.'); return; }
  let text = '';
  try {
    const res = await plugin.scan();
    text = String(res?.text || '').trim();
  } catch (e) {
    const msg = String(e?.message || e || 'unknown error');
    if (/cancel/i.test(msg)) return;
    showError(`Could not open the QR scanner: ${msg}`);
    return;
  }
  const parsed = parseConnectText(text);
  if (!parsed) {
    showError('That QR is not a RoomDeck connect code. Use the connect QR in the PC Phone setup panel.');
    return;
  }
  if (parsed.url !== bridgeBase) {
    bridgeBase = parsed.url;
    try { localStorage.setItem(BRIDGE_KEY, bridgeBase); } catch { /* ignore */ }
    clearToken();
  }
  if (!(await probeBridge(bridgeBase))) {
    showError(`The PC at ${bridgeBase} does not answer. Check that the RoomDeck desktop app is open, the phone is on the same Wi-Fi, and Windows Firewall allows RoomDeck (Phone setup → Allow phone through firewall).`);
    return;
  }
  if (parsed.code) {
    try {
      await pairWithCode(parsed.code);
    } catch (e) {
      showError(e?.message || 'Could not pair with that code. Get a new code on the PC and scan again.');
      return;
    }
  }
  if (err) err.classList.add('hidden');
  $('bridgeScreen')?.classList.add('hidden');
  if (token) { showApp(); connectWS(); }
  else showPair('Scan the connect QR again, or type the pairing code from the PC Phone setup panel.');
}

function versionParts(value) {
  return String(value || '').replace(/^v/i, '').split(/[^0-9]+/).filter(Boolean).map(Number);
}
function versionIsNewer(latest, current) {
  const a = versionParts(latest);
  const b = versionParts(current);
  for (let i = 0; i < Math.max(a.length, b.length, 3); i += 1) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

function apkUpdatePlugin() {
  return window.Capacitor?.Plugins?.AppUpdate || null;
}

function shouldAutoInstallApk(version) {
  try {
    const last = JSON.parse(localStorage.getItem(APK_AUTO_KEY) || 'null');
    if (last && last.version === version && Date.now() - Number(last.at || 0) < 12 * 60 * 60 * 1000) return false;
  } catch { /* treat as never tried */ }
  return true;
}

/** Auto-detect a newer APK on GitHub and show a small "Update this app" banner. */
async function checkAndroidUpdate({ silent = true, autoInstall = true } = {}) {
  const plugin = apkUpdatePlugin();
  if (!plugin) return;
  lastApkCheck = Date.now();
  try {
    const [info, release] = await Promise.all([plugin.info(), plugin.latest()]);
    const current = String(info?.versionName || '0.0.0');
    const latest = String(release?.tag || '').replace(/^v/i, '');
    const apkUrl = String(release?.apkUrl || '');
    if (latest && /^https:\/\//.test(apkUrl) && versionIsNewer(latest, current)) {
      apkUpdate = { version: latest, url: apkUrl, current };
      renderBanners();
      if (!silent) toast(`RoomDeck ${latest} is available.`);
      // Opening the app is enough: download and open the Android installer by itself.
      if (autoInstall && !apkInstalling && apkInstallStage !== 'installer' && shouldAutoInstallApk(latest)) {
        installAndroidUpdate({ auto: true }).catch(() => {});
      }
    } else {
      if (apkUpdate) { apkUpdate = null; apkInstallStage = ''; renderBanners(); }
      if (!silent) toast(`RoomDeck ${current} is the latest version.`);
    }
  } catch (e) {
    if (!silent) toast(e?.message || 'Could not check for updates. Check the phone internet.', true);
  }
}

async function installAndroidUpdate({ auto = false } = {}) {
  const plugin = apkUpdatePlugin();
  if (!plugin) { toast('Updating needs the RoomDeck Android app.', true); return; }
  if (apkInstalling) return;
  apkInstalling = true;
  try {
    if (!auto) haptic(6);
    let url = apkUpdate?.url || '';
    if (!url) {
      const release = await plugin.latest();
      url = String(release?.apkUrl || '');
    }
    if (!/^https:\/\//.test(url)) throw new Error('No RoomDeck APK found in the latest release.');
    const info = await plugin.info();
    if (info && info.canInstall === false) {
      apkInstallStage = 'permission';
      renderBanners();
      // The plugin opens the Android "install unknown apps" page for RoomDeck.
      await plugin.install({ url }).catch(() => {});
      toast('Allow RoomDeck to install apps, then come back. The update starts by itself.', true);
      return;
    }
    apkInstallStage = 'downloading';
    renderBanners();
    toast(`Downloading RoomDeck ${apkUpdate?.version || ''}…`.replace('  ', ' '));
    await plugin.install({ url });
    apkInstallStage = 'installer';
    try { localStorage.setItem(APK_AUTO_KEY, JSON.stringify({ version: apkUpdate?.version || '', at: Date.now() })); } catch { /* ignore */ }
    renderBanners();
    toast('Android installer opened. Tap Install.');
  } catch (e) {
    apkInstallStage = '';
    renderBanners();
    toast(e?.message || 'Update failed. Try again.', true);
  } finally {
    apkInstalling = false;
    renderBanners();
  }
}

async function updateAndroidApp() {
  const plugin = window.Capacitor?.Plugins?.AppUpdate || null;
  const onBridge = !$('bridgeScreen')?.classList.contains('hidden');
  const btn = onBridge ? $('bridgeUpdate') : $('pairUpdate');
  const err = onBridge ? $('bridgeError') : $('pairError');
  const showError = (msg) => { if (err) { err.textContent = msg; err.classList.remove('hidden'); } };
  const label = (text) => { if (btn) btn.textContent = text; };
  if (!plugin) { showError('Updating needs the latest RoomDeck APK.'); return; }
  if (btn) btn.disabled = true;
  try {
    label('Checking for update…');
    const info = await plugin.info();
    const current = String(info?.versionName || '0.0.0');
    let release;
    try {
      release = await plugin.latest();
    } catch (e) {
      throw new Error(e?.message || 'Could not check GitHub for updates. Check the phone internet connection.');
    }
    const latest = String(release?.tag || '').replace(/^v/i, '');
    const apkUrl = String(release?.apkUrl || '');
    if (!latest || !/^https:\/\//.test(apkUrl)) throw new Error('No RoomDeck APK found in the latest release.');
    if (!versionIsNewer(latest, current)) {
      if (err) err.classList.add('hidden');
      toast(`RoomDeck ${current} is the latest version.`);
      return;
    }
    label(`Downloading ${latest}…`);
    await plugin.install({ url: apkUrl });
    if (err) err.classList.add('hidden');
    label('Finish installing…');
    toast('Android installer opened. Tap Install.');
  } catch (e) {
    showError(e?.message || 'Update failed. Try again.');
  } finally {
    if (btn && btn.textContent !== 'Finish installing…') btn.textContent = 'Update app';
    if (btn) btn.disabled = false;
  }
}

async function searchBridgeAgain() {
  const button = $('bridgeSearch');
  const err = $('bridgeError');
  if (!bridgePlugin()) {
    if (err) { err.textContent = 'This APK does not have automatic search. Type the address shown in the Phone setup panel on the PC.'; err.classList.remove('hidden'); }
    return;
  }
  if (button) { button.disabled = true; button.textContent = 'Searching…'; }
  if (err) { err.textContent = 'Looking for your PC on this Wi-Fi…'; err.classList.remove('hidden'); }
  const found = await discoverBridge();
  if (button) { button.disabled = false; button.textContent = 'Search for my PC'; }
  if (found) {
    bridgeBase = found;
    try { localStorage.setItem(BRIDGE_KEY, found); } catch { /* ignore */ }
    $('bridgeScreen')?.classList.add('hidden');
    await bootAfterBridge();
  } else if (err) {
    err.textContent = 'No PC found on this Wi-Fi yet. Start RoomDeck on the PC and make sure both are on the same Wi-Fi, then tap Search for my PC.';
  }
}

async function submitBridge(event) {
  event.preventDefault();
  const input = $('bridgeUrl');
  const button = $('bridgeSubmit');
  const err = $('bridgeError');
  let base;
  try {
    base = normalizeBridgeUrl(input?.value);
  } catch (e) {
    err.textContent = e.message;
    err.classList.remove('hidden');
    return;
  }
  if (button) { button.disabled = true; button.textContent = 'Connecting…'; }
  err.classList.add('hidden');
  try {
    let res;
    try {
      res = await fetch(`${base}/api/session`, { cache: 'no-store' });
    } catch {
      throw new Error('Could not reach the bridge. Check Wi-Fi, the PC bridge window, and install the RoomDeck certificate from the setup address shown in the bridge window in Chrome first.');
    }
    if (res.status !== 200 && res.status !== 401) throw new Error(`The bridge answered with HTTP ${res.status}. Check the address.`);
    const changed = base !== bridgeBase;
    bridgeBase = base;
    try { localStorage.setItem(BRIDGE_KEY, base); } catch { /* ignore */ }
    if (changed) clearToken();
    input.value = '';
    $('bridgeScreen')?.classList.add('hidden');
    await bootAfterBridge();
  } catch (e) {
    err.textContent = e.message || 'Could not reach the bridge.';
    err.classList.remove('hidden');
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Connect'; }
  }
}

async function wakePc() {
  const mac = state.config?.devices?.pc?.mac || '';
  if (!mac) {
    openSheet('pc-power');
    toast('Add the PC MAC address to use Wake PC.', true);
    return;
  }
  const plugin = wakePlugin();
  try {
    if (plugin) {
      const result = await plugin.wake({ mac });
      if (!result?.sent) throw new Error('The phone could not send the wake signal. Check that Wi-Fi is on.');
      haptic(8);
      toast('Wake signal sent from the phone. The PC needs 10–30 seconds to start.');
      startOfflineSearch();
      return;
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      await sendAction('pc.wake');
      haptic(8);
      toast('Wake signal sent. The PC needs 10–30 seconds to start.');
      return;
    }
    toast('To wake the PC while it is asleep, use the RoomDeck app on the phone. This browser cannot send the wake signal.', true);
  } catch (e) {
    toast(e?.message || 'Could not send the wake signal.', true);
  }
}

function startOfflineSearch() {
  if (!NATIVE_APP || offlineSearchTimer) return;
  offlineSearchTimer = setInterval(async () => {
    if (document.hidden) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    const found = await discoverBridge();
    if (found) {
      const changed = found !== bridgeBase;
      bridgeBase = found;
      try { localStorage.setItem(BRIDGE_KEY, found); } catch { /* ignore */ }
      if (offlineSearchTimer) { clearInterval(offlineSearchTimer); offlineSearchTimer = null; }
      if (changed) retries = 0;
      if (token) connectWS();
      else await bootAfterBridge();
    }
  }, 7000);
}

async function bootAfterBridge() {
  if (DESKTOP_APP) { showApp(); connectWS(); return; }
  if (NATIVE_APP) {
    // Open the app at once from the saved state, then connect in the background. No wait on the network.
    showApp();
    setConn('connecting');
    const connectSaved = async () => {
      if (bridgeBase && await probeBridge(bridgeBase, 1800, 1)) {
        if (token || await autoPairBridge(bridgeBase)) { connectWS(); return true; }
      }
      return false;
    };
    if (bridgeBase && token) {
      // Probe first: if the PC moved (for example a new port), find it at once instead of
      // showing Offline until the retry loop runs.
      if (await probeBridge(bridgeBase, 1800, 1)) { connectWS(); return; }
      const found = await discoverBridge();
      if (found && found !== bridgeBase) {
        setBridgeBase(found);
        connectWS();
        return;
      }
      connectWS();
      startOfflineSearch();
      return;
    }
    if (await connectSaved()) return;
    discoverBridge().then(async (found) => {
      if (found) {
        setBridgeBase(found);
        if (await autoPairBridge(found)) { connectWS(); return; }
      }
      setConn('offline');
      startOfflineSearch();
      toast('PC not found yet. The app keeps searching on Wi-Fi.');
    }).catch(() => { setConn('offline'); startOfflineSearch(); });
    return;
  }
  if (!token && URL_CODE) {
    try {
      await pairWithCode(URL_CODE);
    } catch (e) {
      showPair(e?.message || 'Could not pair. Type the code shown in the PC Phone setup panel.');
      return;
    }
  }
  if (!token) {
    // No code needed: pair with the bridge automatically.
    if (!(await autoPairBridge())) { showPair('Could not pair with the bridge. Make sure RoomDeck is open on the PC.'); return; }
  }
  const status = await sessionStatus();
  if (status === 'invalid') {
    clearToken();
    if (URL_CODE) {
      try { await pairWithCode(URL_CODE); showApp(); connectWS(); return; } catch { /* show the pair screen below */ }
    }
    if (await autoPairBridge()) { showApp(); connectWS(); return; }
    showPair('The pairing is no longer valid. Enter the code shown in the bridge window on the PC.');
    return;
  }
  showApp();
  connectWS();
}

function showPair(message = '') {
  $('boot')?.classList.add('hidden');
  $('pairScreen')?.classList.remove('hidden');
  $('bridgeScreen')?.classList.add('hidden');
  $('app')?.classList.add('hidden');
  const err = $('pairError');
  if (message) {
    err.textContent = message;
    err.classList.remove('hidden');
  } else {
    err.textContent = '';
    err.classList.add('hidden');
  }
}

function showApp() {
  $('boot')?.classList.add('hidden');
  $('pairScreen')?.classList.add('hidden');
  $('bridgeScreen')?.classList.add('hidden');
  $('app')?.classList.remove('hidden');
  setTab(currentTab, false);
  render();
  syncWakeLock();
}

async function submitPair(event) {
  event.preventDefault();
  const input = $('pairCode');
  const button = $('pairSubmit');
  const err = $('pairError');
  const code = input.value.replace(/\D/g, '');
  if (code.length !== 6) {
    err.textContent = 'Enter all 6 digits.';
    err.classList.remove('hidden');
    return;
  }
  button.disabled = true;
  button.textContent = 'Pairing…';
  err.classList.add('hidden');
  try {
    const res = await fetch(apiUrl('/api/pair'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    });
    let data = {};
    try { data = await res.json(); } catch { /* ignore */ }
    if (!res.ok || !data.token) throw new Error(data.error || `Pairing failed (HTTP ${res.status}).`);
    storeToken(data.token);
    input.value = '';
    showApp();
    connectWS();
    toast('Phone paired.');
  } catch (e) {
    err.textContent = e.message || 'Could not reach the bridge.';
    err.classList.remove('hidden');
  } finally {
    button.disabled = false;
    button.textContent = 'Pair';
  }
}

function forgetPhone() {
  confirmModal('Forget this phone?', 'You will need the 6-digit pairing code from the PC again.', 'Forget').then((yes) => {
    if (!yes) return;
    try { ws?.close(); } catch { /* ignore */ }
    ws = null;
    clearToken();
    closeSheet();
    showPair('This phone was forgotten. Enter the pairing code to pair again.');
  });
}

/* ------------------------------------------------------------------ */
/* Tabs / sheets / modal                                               */
/* ------------------------------------------------------------------ */

function setTab(tab, remember = true) {
  if (!['pc', 'tv', 'onkyo'].includes(tab)) return;
  currentTab = tab;
  if (remember) { try { localStorage.setItem(TAB_KEY, tab); } catch { /* ignore */ } }
  for (const panel of document.querySelectorAll('.panel')) panel.classList.toggle('active', panel.id === `panel-${tab}`);
  for (const btn of document.querySelectorAll('.tab')) {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  $('main')?.scrollTo({ top: 0 });
  haptic(5);
}

function openSheet(name, options = {}) {
  if (!name) return;
  openSheetName = name;
  const backdrop = $('sheetBackdrop');
  const title = $('sheetTitle');
  const body = $('sheetBody');
  const pc = state.pc || {};
  const tv = state.tv || {};
  const on = state.onkyo || {};
  let heading = '';
  let html = '';

  if (name === 'keyboard') {
    heading = 'PC keyboard';
    html = `
      <div class="field-row">
        <input id="kbText" class="text-input" placeholder="Type text for the PC…" autocomplete="off" autocapitalize="sentences" enterkeyhint="enter">
        <button class="btn primary" type="button" data-action="kb-send">Enter</button>
      </div>
      <p class="sheet-note">Text goes to whichever window is active on the PC. The phone keyboard stays open while you use the buttons below.</p>
      <div class="section-label">Modifiers · tap one, then tap a key</div>
      <div class="key-grid" id="modGrid">
        ${['ctrl', 'alt', 'shift', 'win'].map((m) => `<button class="key-btn${stickyMods.has(m) ? ' is-active' : ''}" type="button" data-action="kb-mod" data-mod="${m}">${m === 'win' ? 'Win' : m[0].toUpperCase() + m.slice(1)}</button>`).join('')}
      </div>
      <div class="section-label">Keys</div>
      <div class="key-grid">
        <button class="key-btn" type="button" data-action="kb-key" data-key="escape">Esc</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="tab">Tab</button>
        <button class="key-btn accent" type="button" data-action="kb-key" data-key="enter">Enter</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="backspace">Backspace</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="delete">Delete</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="up">↑</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="down">↓</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="left">←</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="right">→</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="home">Home</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="end">End</button>
        <button class="key-btn" type="button" data-action="kb-key" data-key="space">Space</button>
      </div>
      <div class="section-label">Shortcuts</div>
      <div class="key-grid">
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+c">Copy</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+v">Paste</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+x">Cut</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+z">Undo</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+a">Select all</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="alt+tab">Alt+Tab</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="win+d">Show desktop</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="win+e">Explorer</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+t">New tab</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+w">Close tab</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+f">Find</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="alt+f4">Close app</button>
      </div>
      <p class="sheet-note">The PC helper must be ready. Keys go to the active desktop window.</p>`;
  } else if (name === 'media') {
    heading = 'Media & volume';
    html = `
      <div class="section-label">Playback</div>
      <div class="key-grid">
        <button class="key-btn" type="button" data-action="pc-media" data-media="previous">⏮ Prev</button>
        <button class="key-btn accent" type="button" data-action="pc-media" data-media="playpause">⏯ Play / Pause</button>
        <button class="key-btn" type="button" data-action="pc-media" data-media="next">Next ⏭</button>
        <button class="key-btn" type="button" data-action="pc-media" data-media="stop">⏹ Stop</button>
      </div>
      <div class="key-grid two">
        <button class="key-btn" type="button" data-action="pc-key" data-key="left">−10 seconds</button>
        <button class="key-btn" type="button" data-action="pc-key" data-key="right">+10 seconds</button>
        <button class="key-btn" type="button" data-action="pc-key" data-key="c">CC · Subtitles</button>
        <button class="key-btn" type="button" data-action="pc-key" data-key="s">Subtitle menu</button>
      </div>
      <p class="sheet-note">The −10 / +10 buttons send the Left and Right arrow keys. CC sends the C key (Stremio toggles subtitles), S opens the subtitle menu. Change keys and buttons in <button class="link-btn" type="button" data-action="open-sheet" data-sheet="media-config">Media remote buttons</button>.</p>
      <div class="section-label">PC system volume</div>
      <div class="key-grid three">
        <button class="key-btn" type="button" data-action="pc-volume" data-direction="down">Vol −</button>
        <button class="key-btn accent" type="button" data-action="pc-volume" data-direction="mute">Mute</button>
        <button class="key-btn" type="button" data-action="pc-volume" data-direction="up">Vol +</button>
      </div>
      <div class="section-label">Browser & presentations</div>
      <div class="key-grid">
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="alt+left">Back</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="alt+right">Forward</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="ctrl+r">Refresh</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="f11">Fullscreen</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="f5">Slides from start</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="shift+f5">From this slide</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="pagedown">Next slide / page</button>
        <button class="key-btn" type="button" data-action="kb-combo" data-combo="pageup">Previous slide / page</button>
      </div>
      <p class="sheet-note">Media and volume keys go to the active PC app. Browser and slide shortcuts use the focused window.</p>`;
  } else if (name === 'windows') {
    heading = 'Windows & apps';
    const launchers = state.catalogs?.launchers || FALLBACK_CATALOGS.launchers;
    html = `
      <div class="field-row">
        <input id="urlInput" class="text-input" type="url" inputmode="url" placeholder="https://example.com" autocomplete="off" enterkeyhint="go">
        <button class="btn primary" type="button" data-action="open-url">Open</button>
      </div>
      <p class="sheet-note">Opens the link in the PC's default browser.</p>
      <div class="section-label">Open on the PC</div>
      <div class="key-grid two">
        ${Object.entries(launchers).map(([key, label]) => `<button class="key-btn" type="button" data-action="pc-launch" data-preset="${esc(key)}">${esc(label)}</button>`).join('')}
      </div>
      <div class="section-label">My apps (PC)</div>
      <div id="customApps">
        ${(state.config?.devices?.pc?.apps || []).length ? (state.config.devices.pc.apps || []).map((a) => `
          <div class="result-row app-row">
            <button class="app-open" type="button" data-action="pc-launch" data-preset="${esc(a.id)}"><strong>${esc(a.name)}</strong><small>${esc(a.target)}</small></button>
            <button class="btn small ghost" type="button" data-action="app-remove" data-id="${esc(a.id)}">Remove</button>
          </div>`).join('') : '<p class="sheet-note">No custom apps yet. Add Stremio, a game or any program below.</p>'}
      </div>
      <div class="app-add">
        <input id="appName" class="text-input" maxlength="40" placeholder="Name (for example Stremio)" autocomplete="off">
        <input id="appTarget" class="text-input" maxlength="500" placeholder="Program path (stremio.exe) or https:// link" autocomplete="off" spellcheck="false">
        <input id="appArgs" class="text-input" maxlength="300" placeholder="Arguments (optional)" autocomplete="off" spellcheck="false">
        <button class="btn primary" type="button" data-action="app-add">Add app</button>
      </div>
      <p class="sheet-note">Type a program name (stremio.exe), a full path (C:\\Program Files\\App\\app.exe) or a web link. Names with spaces work; put arguments separately.</p>
      <div class="section-label">Open windows</div>
      <button class="btn wide" type="button" data-action="pc-windows"><svg class="icon tiny-icon"><use href="#i-refresh"/></svg>Show open windows</button>
      <div id="windowList" class="window-list"></div>
      <p class="sheet-note">Tap a window to bring it to the front. The PC helper must be ready.</p>`;
  } else   if (name === 'pc-power') {
    heading = 'PC power';
    const wakeMac = state.config?.devices?.pc?.mac || '';
    const wakeReady = NATIVE_APP ? Boolean(wakePlugin()) : false;
    html = `
      <div class="section-label">Wake the PC (Wake-on-LAN)</div>
      <button class="btn primary wide" type="button" data-action="pc-wake"><svg class="icon tiny-icon"><use href="#i-power"/></svg>Wake PC</button>
      <div class="field-row wake-mac-row">
        <input id="pcWakeMac" class="text-input" placeholder="PC MAC · AA:BB:CC:DD:EE:FF" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(wakeMac)}">
        <button class="btn" type="button" data-action="pc-wake-mac">Save MAC</button>
      </div>
      <p class="sheet-note">${wakeReady
        ? 'The phone sends the wake signal on Wi-Fi. Use a wired Ethernet cable on the PC for best results. Turn on Wake-on-LAN in Windows and in the PC BIOS/UEFI.'
        : 'The wake signal must come from the RoomDeck app on your phone. In this browser it only works while the PC answers.'}</p>
      <div class="section-label">Power actions</div>
      <p class="sheet-note">These actions run on the PC. Lock, Sleep, Monitor off and Cancel need no confirmation. Restart and Shut down ask first and give you 6 seconds to cancel.</p>
      <div class="key-grid two">
        <button class="key-btn" type="button" data-action="pc-power" data-power="lock">Lock PC</button>
        <button class="key-btn" type="button" data-action="pc-power" data-power="sleep">Sleep</button>
        <button class="key-btn" type="button" data-action="pc-power" data-power="monitoroff">Monitor off</button>
        <button class="key-btn" type="button" data-action="pc-power" data-power="cancel">Cancel shutdown</button>
        <button class="key-btn danger" type="button" data-action="pc-power" data-power="restart">Restart…</button>
        <button class="key-btn danger" type="button" data-action="pc-power" data-power="shutdown">Shut down…</button>
      </div>`;
  } else if (name === 'tv-extra') {
    heading = 'TV colors & media';
    const dis = tv.connected ? '' : ' disabled';
    html = `
      <div class="section-label">Color buttons</div>
      <div class="key-grid">
        <button class="key-btn" type="button" data-action="tv-key" data-key="red"${dis}>Red</button>
        <button class="key-btn" type="button" data-action="tv-key" data-key="green"${dis}>Green</button>
        <button class="key-btn" type="button" data-action="tv-key" data-key="yellow"${dis}>Yellow</button>
        <button class="key-btn" type="button" data-action="tv-key" data-key="blue"${dis}>Blue</button>
      </div>
      <div class="section-label">Playback</div>
      <div class="key-grid">
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="rewind"${dis}>⏪ Rewind</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="play"${dis}>▶ Play</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="pause"${dis}>⏸ Pause</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="ff"${dis}>⏩ Forward</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="stop"${dis}>⏹ Stop</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="record"${dis}>⏺ Record</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="media"${dis}>Media</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="hdmi"${dis}>HDMI</button>
      </div>
      <div class="section-label">More</div>
      <div class="key-grid three">
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="tv"${dis}>TV</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="chlist"${dis}>Channel list</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="sleep"${dis}>Sleep</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="subtitle"${dis}>Subtitle</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="pip"${dis}>PIP</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="exit"${dis}>Exit</button>
      </div>
      <p class="sheet-note">Some buttons depend on what is on screen. The 2013 TV may ignore keys it does not know.</p>`;
  } else if (name === 'tv-keypad') {
    heading = 'TV keypad';
    const dis = tv.connected ? '' : ' disabled';
    html = `
      <div class="key-grid three" style="gap:8px">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="key-btn" style="height:54px;font-size:17px" type="button" data-action="tv-key" data-key="digit${n}"${dis}>${n}</button>`).join('')}
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="chlist"${dis}>CH list</button>
        <button class="key-btn" style="height:54px;font-size:17px" type="button" data-action="tv-key" data-key="digit0"${dis}>0</button>
        <button class="key-btn" type="button" data-action="tv-key" data-key="enter"${dis}>OK</button>
      </div>
      <div class="section-label">Channel & return</div>
      <div class="key-grid three">
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="chup"${dis}>CH +</button>
        <button class="key-btn tv" type="button" data-action="tv-key" data-key="chdown"${dis}>CH −</button>
        <button class="key-btn" type="button" data-action="tv-key" data-key="back"${dis}>Back</button>
      </div>
      <p class="sheet-note">On a channel screen, type the channel number with the number pad, then press OK.</p>`;
  } else if (name === 'tv-apps') {
    heading = 'TV apps & typing';
    const modern = tv.connected && tv.activeProtocol === 'tizen';
    html = `
      <button class="btn wide" type="button" data-action="tv-search"><svg class="icon tiny-icon"><use href="#i-grid"/></svg>Open TV search / keyboard</button>
      <p class="sheet-note">Sends the Search key. On a Tizen TV you can then type below.</p>
      <div class="section-label">Send text to the TV</div>
      <div class="field-row">
        <input id="tvText" class="text-input" placeholder="Text for the TV search box…" autocomplete="off" enterkeyhint="send"${modern ? '' : ' disabled'}>
        <button class="btn primary" type="button" data-action="tv-text"${modern ? '' : ' disabled'}>Send</button>
      </div>
      <p class="sheet-note">${modern
        ? 'Open a search or keyboard field on the TV first, then send text.'
        : 'This 2013 Samsung TV does not accept typed text over the remote connection. Use the TV on-screen keyboard with the arrow keys and OK.'}</p>
      <div class="section-label">Apps</div>
      <div class="key-grid two">
        ${(state.catalogs?.apps || FALLBACK_TV_APPS).map((app) => `<button class="key-btn" type="button" data-action="tv-app" data-app-id="${esc(app.id)}"${modern ? '' : ' disabled'}>${esc(app.label)}</button>`).join('')}
      </div>
      <p class="sheet-note">${modern
        ? 'Opens the app directly on a Tizen TV (2016 and newer).'
        : 'Direct app launch needs a Tizen TV. On this 2013 TV, press Home and open the app from Smart Hub with the arrow keys.'}</p>`;
  } else if (name === 'onkyo-more') {
    heading = 'Onkyo advanced';
    html = `
      <p class="sheet-note">Send any eISCP command: three command letters plus an optional value, for example <code>MVL32</code>, <code>DIM01</code> or <code>SLI10</code>. Commands are sent exactly as typed in upper case.</p>
      <div class="field-row">
        <input id="rawCommand" class="text-input" placeholder="e.g. DIM01" maxlength="16" autocapitalize="characters" autocomplete="off" spellcheck="false">
        <button class="btn primary" type="button" data-action="onkyo-raw-send">Send</button>
      </div>
      <div class="section-label">Common codes</div>
      <div class="key-grid three">
        <button class="key-btn onkyo" type="button" data-action="onkyo-raw-fill" data-cmd="MVLQSTN">Query volume</button>
        <button class="key-btn onkyo" type="button" data-action="onkyo-raw-fill" data-cmd="PWRQSTN">Query power</button>
        <button class="key-btn onkyo" type="button" data-action="onkyo-raw-fill" data-cmd="SLIQSTN">Query input</button>
        <button class="key-btn onkyo" type="button" data-action="onkyo-raw-fill" data-cmd="LMDQSTN">Query mode</button>
        <button class="key-btn onkyo" type="button" data-action="onkyo-raw-fill" data-cmd="AMTQSTN">Query mute</button>
        <button class="key-btn onkyo" type="button" data-action="onkyo-raw-fill" data-cmd="ZPWQSTN">Query Zone 2</button>
      </div>
      <p class="sheet-note">A wrong or unsupported command is ignored by the receiver. State comes back from the receiver's reply.</p>`;
  } else if (name === 'media-config') {
    heading = 'Media remote buttons';
    html = mediaConfigTemplate();
  } else if (name === 'widgets') {
    heading = 'Widgets & design';
    const sheetTab = ['pc', 'tv', 'onkyo'].includes(options.tab) ? options.tab : widgetsSheetTab;
    widgetsSheetTab = sheetTab;
    const design = state.config?.ui?.design || 'classic';
    const w = widgetsForTab(sheetTab);
    const order = widgetOrder(sheetTab);
    const names = { status: 'Status strip', routines: 'Routines strip', media: 'Big media remote', onkyo: 'Onkyo remote' };
    const notes = {
      status: 'Shows if the PC, TV and receiver are ready. Tap to switch tab.',
      routines: 'One-tap buttons for your routines.',
      media: 'Playback, −10s / +10s, PC volume and seeks on the Remote Mouse tab.',
      onkyo: 'Receiver power, volume, mute, input, mode and a D-pad (OK, Back, Home, Menu) on the Onkyo tab.'
    };
    html = `
      <div class="section-label">Design for all remotes</div>
      <div class="design-grid">
        ${DESIGNS.map(([id, label, desc]) => `
          <button class="design-card${design === id ? ' is-active' : ''}" type="button" data-action="set-design" data-design="${id}">
            <span class="design-swatch sw-${id}"></span>
            <strong>${label}</strong><small>${desc}</small>
          </button>`).join('')}
      </div>
      <p class="sheet-note">The design changes the Remote Mouse, TV Remote and Onkyo Remote tabs together.</p>
      <div class="section-label">Widget size <span class="section-hint">60–150% · each widget on every tab</span></div>
      ${widgetSizeControlsHtml()}
      ${layoutControlsHtml()}
      <div class="section-label">Widgets on each tab</div>
      <div class="tab-pick-row">
        ${['pc', 'tv', 'onkyo'].map((t) => `<button class="tab-pick${t === sheetTab ? ' is-active' : ''}" type="button" data-action="widgets-tab" data-tab="${t}">${TAB_NAMES[t]}</button>`).join('')}
      </div>
      <p class="sheet-note">${TAB_NAMES[sheetTab]} widgets. Each tab has its own switches and order.</p>
      ${order.map((id, i) => `
        <div class="widget-order-row">
          <label class="inline-toggle"><span>${names[id]}<small>${notes[id]}</small></span><input class="switch" type="checkbox" data-widget="${id}"${w[id] ? ' checked' : ''}></label>
          <span class="order-btns">
            <button class="icon-btn tiny" type="button" data-action="widget-move" data-id="${id}" data-dir="up" aria-label="Move up"${i === 0 ? ' disabled' : ''}>↑</button>
            <button class="icon-btn tiny" type="button" data-action="widget-move" data-id="${id}" data-dir="down" aria-label="Move down"${i === order.length - 1 ? ' disabled' : ''}>↓</button>
          </span>
        </div>`).join('')}
      <p class="sheet-note">Hold the ⋮⋮ handle or the widget header and drag it up or down with your finger. Each tab remembers its own order. Every widget can be shown on every tab.</p>
      <div class="btn-row">
        <button class="btn" type="button" data-action="open-sheet" data-sheet="routines"><svg class="icon tiny-icon"><use href="#i-star"/></svg>Routines & schedules</button>
      </div>
      <p class="sheet-note">Each switch and arrow saves at once.</p>`;
  } else if (name === 'routines') {
    heading = 'Routines & schedules';
    html = routinesTemplate();
  } else if (name === 'settings') {
    heading = 'Settings';
    html = settingsTemplate();
  } else if (name === 'logs') {
    heading = 'Activity log';
    unreadLogs = 0;
    renderLogBadge();
    html = `
      <div class="btn-row" style="margin-top:0;margin-bottom:10px">
        <button class="btn small" type="button" data-action="logs-refresh"><svg class="icon tiny-icon"><use href="#i-refresh"/></svg>Refresh</button>
        <button class="btn small ghost" type="button" data-action="logs-clear">Mark all read</button>
      </div>
      <div id="logList"></div>`;
  } else {
    return;
  }

  title.textContent = heading;
  body.innerHTML = html;
  backdrop.classList.remove('hidden');
  backdrop.setAttribute('aria-hidden', 'false');
  try { if (!history.state?.roomdeckSheet) history.pushState({ roomdeckSheet: name }, ''); } catch { /* ignore */ }
  if (name === 'logs') {
    renderLogsBody();
    sendAction('logs.get', {}, { quiet: true }).then((data) => {
      if (Array.isArray(data?.entries)) {
        logEntries = data.entries.slice().reverse();
        if (openSheetName === 'logs') renderLogsBody();
      }
    }).catch(() => {});
  }
  if (name === 'settings') {
    syncSettingsLive();
    renderDiscovery();
    bindSettingsControls();
    syncInstallArea();
  }
  if (name === 'widgets') {
    body.querySelectorAll('input[data-widget]').forEach((box) => {
      box.addEventListener('change', () => updateWidgets(widgetsSheetTab, { [box.dataset.widget]: box.checked }));
    });
  }
  if (name === 'widgets' || name === 'media-config') bindLayoutControls(body);
  haptic(4);
  void options;
}

function closeSheet() {
  openSheetName = null;
  routineDraft = null;
  const backdrop = $('sheetBackdrop');
  backdrop.classList.add('hidden');
  backdrop.setAttribute('aria-hidden', 'true');
  $('sheetBody').innerHTML = '';
  $('sheetTitle').textContent = '';
  try { if (history.state?.roomdeckSheet) history.replaceState(null, ''); } catch { /* ignore */ }
}

/** Android hardware back button: close a dialog or sheet first, never the whole app. */
window.roomdeckBack = () => {
  if (!$('modalBackdrop')?.classList.contains('hidden')) {
    $('modalCancel')?.click();
    return true;
  }
  if (openSheetName) {
    closeSheet();
    return true;
  }
  if (dimmed) {
    wakeFromDim();
    return true;
  }
  return false;
};

function confirmModal(title, text, confirmLabel = 'Confirm') {
  return new Promise((resolve) => {
    modalOpen = true;
    $('modalTitle').textContent = title;
    $('modalText').textContent = text;
    $('modalConfirm').textContent = confirmLabel;
    const backdrop = $('modalBackdrop');
    backdrop.classList.remove('hidden');
    backdrop.setAttribute('aria-hidden', 'false');
    const finish = (value) => {
      modalOpen = false;
      backdrop.classList.add('hidden');
      backdrop.setAttribute('aria-hidden', 'true');
      $('modalConfirm').onclick = null;
      $('modalCancel').onclick = null;
      backdrop.onclick = null;
      resolve(value);
    };
    $('modalConfirm').onclick = () => finish(true);
    $('modalCancel').onclick = () => finish(false);
    backdrop.onclick = (event) => { if (event.target === backdrop) finish(false); };
  });
}

/* ------------------------------------------------------------------ */
/* Settings templates                                                  */
/* ------------------------------------------------------------------ */

function routinesTemplate() {
  const routines = state.config?.routines || [];
  const draft = routineDraft;
  const sched = draft?.schedule || { enabled: false, time: '07:00', days: [0, 1, 2, 3, 4, 5, 6] };
  const editor = draft ? `
    <div class="setting-card routine-editor">
      <h3>${draft.id ? 'Edit routine' : 'New routine'}</h3>
      <div class="field full" style="margin-top:9px"><label for="routineName">Name</label><input id="routineName" class="input" maxlength="50" placeholder="Movie night" value="${esc(draft.name || '')}"></div>
      <div class="section-label">Steps</div>
      <div id="routineSteps">
        ${(draft.steps || []).length ? draft.steps.map((step, i) => `<div class="routine-step"><span>${esc(stepLabel(step))}</span><button class="icon-btn tiny" type="button" data-action="routine-step-remove" data-index="${i}" aria-label="Remove step"><svg class="icon tiny-icon"><use href="#i-x"/></svg></button></div>`).join('') : '<p class="sheet-note">No steps yet. Add one below.</p>'}
      </div>
      <div class="field-row" style="margin-top:8px">
        <select id="routineStepSelect" class="input">${ROUTINE_STEPS.map((s, i) => `<option value="${i}">${esc(s[0])}</option>`).join('')}</select>
        <button class="btn" type="button" data-action="routine-step-add">Add</button>
      </div>
      <div class="section-label">Schedule (optional)</div>
      <label class="inline-toggle"><span>Run automatically<small>Runs on the chosen days at this time. The PC bridge must be on.</small></span><input id="routineSchedOn" class="switch" type="checkbox"${sched.enabled ? ' checked' : ''}></label>
      <div class="field-row" style="margin-top:6px">
        <input id="routineTime" class="input" type="time" value="${esc(sched.time || '07:00')}">
      </div>
      <div class="day-row">
        ${WEEKDAYS.map((label, d) => `<button class="day-chip${(sched.days || []).includes(d) ? ' is-active' : ''}" type="button" data-action="routine-day" data-day="${d}">${label}</button>`).join('')}
      </div>
      <div class="btn-row">
        <button class="btn primary" type="button" data-action="routine-save">Save routine</button>
        <button class="btn ghost" type="button" data-action="routine-cancel">Cancel</button>
        ${draft.id ? `<button class="btn danger" type="button" data-action="routine-delete" data-id="${esc(draft.id)}">Delete</button>` : ''}
      </div>
    </div>` : '';
  return `
    <p class="sheet-note">A routine runs several commands with one tap. Add a time to run it every day by itself.</p>
    <button class="btn primary wide" type="button" data-action="routine-new"><svg class="icon tiny-icon"><use href="#i-star"/></svg>New routine</button>
    ${editor}
    <div class="section-label">Suggested routines <span class="section-hint">tap + to add</span></div>
    <div class="suggest-list">
      ${SUGGESTED_ROUTINES.map((r, i) => `
        <div class="result-row suggest-row">
          <div><strong>${esc(r.name)}</strong><small>${r.steps.length} steps · ${esc(r.steps.map((s) => stepLabel(s)).slice(0, 3).join(', '))}${r.steps.length > 3 ? '…' : ''}</small></div>
          <button class="btn small primary" type="button" data-action="routine-suggest" data-index="${i}">Add</button>
        </div>`).join('')}
    </div>
    <div class="section-label">Saved routines</div>
    ${routines.length ? routines.map((r) => `
      <div class="result-row routine-row">
        <div><strong>${esc(r.name)}</strong><small>${r.steps?.length || 0} step${(r.steps?.length || 0) === 1 ? '' : 's'} · ${r.schedule?.enabled ? `every ${scheduleDays(r.schedule)} at ${esc(r.schedule.time)}` : 'no schedule'}</small></div>
        <span class="routine-actions">
          <button class="btn small primary" type="button" data-action="routine-run" data-id="${esc(r.id)}">Run</button>
          <button class="btn small" type="button" data-action="routine-edit" data-id="${esc(r.id)}">Edit</button>
        </span>
      </div>`).join('') : '<div class="empty-state">No routines yet. Tap New routine to add one.</div>'}`;
}

function scheduleDays(sched) {
  const days = Array.isArray(sched?.days) ? [...sched.days].sort() : [];
  if (days.length >= 7) return 'day';
  if (days.join(',') === '1,2,3,4,5') return 'weekday';
  if (days.join(',') === '0,6') return 'weekend';
  return days.map((d) => WEEKDAYS[d]).join(', ') || 'day';
}

function stepLabel(step) {
  const preset = ROUTINE_STEPS.find((s) => s[1] === step.action && JSON.stringify(s[2]) === JSON.stringify(step.payload || {}));
  if (preset) return preset[0];
  return `${step.action} ${JSON.stringify(step.payload || {})}`;
}

function rerenderRoutinesSheet() {
  if (openSheetName !== 'routines') return;
  $('sheetBody').innerHTML = routinesTemplate();
}

function readRoutineForm() {
  if (!routineDraft) return null;
  const name = $('routineName')?.value.trim() || routineDraft.name || 'Routine';
  const enabled = Boolean($('routineSchedOn')?.checked);
  const time = $('routineTime')?.value || routineDraft.schedule?.time || '07:00';
  return { ...routineDraft, name, schedule: { enabled, time, days: routineDraft.schedule?.days || [0, 1, 2, 3, 4, 5, 6] } };
}

async function updateWidgets(tab, patch) {
  try {
    await sendAction('config.save', { patch: { ui: { widgetsByTab: { [tab]: patch } } } }, { quiet: true });
    haptic(5);
  } catch { /* toast handled */ }
}

function options(list, current) {
  return list.map(([value, label]) => `<option value="${esc(value)}"${String(value) === String(current) ? ' selected' : ''}>${esc(label)}</option>`).join('');
}

function statusChipMini(cls) { return `<i class="dot" style="background:${cls === 'online' ? 'var(--ok)' : cls === 'pending' ? 'var(--warn)' : cls === 'offline' ? '#b9534b' : '#55555e'}"></i>`; }

function settingsTemplate() {
  const c = state.config;
  const u = state.update || {};
  const tv = c.devices.tv;
  const onkyo = c.devices.onkyo;
  const ui = c.ui;
  const bridgeOnline = ws && ws.readyState === WebSocket.OPEN;
  return `
    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-activity"/></svg>Connection</h3>
      <div class="status-line"><span>Bridge</span><span id="setBridgeStatus">${bridgeOnline ? `${statusChipMini('online')} Connected` : `${statusChipMini('offline')} Retrying…`}</span></div>
      <div class="status-line"><span>Address</span><span id="setBridgeAddress">${esc(bridgeBase || location.origin)}</span></div>
      <div class="btn-row">
        <button class="btn small" type="button" data-action="reconnect">Reconnect now</button>
        ${NATIVE_APP ? '<button class="btn small" type="button" data-action="find-bridge">Find my PC again</button>' : ''}
        <button class="btn small ghost" type="button" data-action="change-bridge">Change address</button>
      </div>
      <label class="inline-toggle"><span>Reconnect automatically<small>Keeps trying, and reconnects at once when the PC is back or the phone wakes.</small></span><input id="chkAutoReconnect" class="switch" type="checkbox"${ui.autoReconnect !== false ? ' checked' : ''}></label>
    </div>

    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-mouse"/></svg>PC · ${esc(c.devices.pc.name)}</h3>
      <div class="status-line"><span>Helper</span><span id="setPcStatus">—</span></div>
      <div class="status-line"><span>Remote Mouse app</span><span id="setRemoteMouse">—</span></div>
      <div class="form-grid">
        <div class="field full"><label for="setPcName">PC name on Tab 1</label><input id="setPcName" class="input" maxlength="80" value="${esc(c.devices.pc.name)}"></div>
        <div class="field full"><label for="setPcMac">PC MAC address for Wake-on-LAN</label><input id="setPcMac" class="input" placeholder="AA:BB:CC:DD:EE:FF" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(c.devices.pc.mac || '')}"><span class="hint">On the PC, open Command Prompt and run <strong>ipconfig /all</strong>. Copy the "Physical Address" of your Ethernet adapter (or Wi-Fi adapter).</span></div>
      </div>
      <p class="card-sub">Tab 1 uses the built-in Windows helper for mouse, keyboard, media, apps and power. If Remote Mouse is running, RoomDeck only detects it and shows its status.</p>
      <p class="card-sub">Wake-on-LAN lets the phone wake the PC when it is asleep. Turn it on in Windows (Device Manager → your network adapter → Power Management → Allow this device to wake the computer) and in the PC BIOS/UEFI.</p>
    </div>

    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-tv"/></svg>TV · ${esc(tv.name)}</h3>
      <div class="status-line"><span>Connection</span><span id="setTvStatus">—</span></div>
      <div class="form-grid">
        <div class="field full"><label for="setTvHost">TV IP address (One Connect Box)</label><input id="setTvHost" class="input" inputmode="decimal" placeholder="192.168.1.50" value="${esc(tv.host)}"></div>
        <div class="field"><label for="setTvProtocol">Remote type</label><select id="setTvProtocol" class="input">${options([['auto', 'Auto-detect'], ['legacy', 'Legacy (2013 and older)'], ['tizen', 'Tizen (2016 and newer)']], tv.protocol)}</select></div>
        <div class="field"><label for="setTvPort">Port (optional)</label><input id="setTvPort" class="input" inputmode="numeric" placeholder="auto" value="${tv.port ?? ''}"></div>
        <div class="field full"><label for="setTvMac">TV MAC address for Wake-on-LAN (optional)</label><input id="setTvMac" class="input" placeholder="AA:BB:CC:DD:EE:FF" autocapitalize="characters" value="${esc(tv.mac)}"><span class="hint">The UA85S9AR needs Ethernet and a TV that supports Wake-on-LAN. Without a MAC, turn the TV on with its own remote.</span></div>
      </div>
    </div>

    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-audio"/></svg>Onkyo receiver</h3>
      <div class="status-line"><span>Connection</span><span id="setOnkyoStatus">—</span></div>
      <div class="form-grid">
        <div class="field full"><label for="setOnkyoHost">Receiver IP address</label><input id="setOnkyoHost" class="input" inputmode="decimal" placeholder="192.168.1.60" value="${esc(onkyo.host)}"></div>
        <div class="field"><label for="setOnkyoPort">eISCP port</label><input id="setOnkyoPort" class="input" inputmode="numeric" value="${esc(onkyo.port)}"></div>
        <div class="field"><label for="setOnkyoVolMax">Volume scale</label><select id="setOnkyoVolMax" class="input">${options([['80', '0–80 (TX-NR626 default)'], ['100', '0–100']], onkyo.volumeMax)}</select></div>
        <div class="field"><label for="setOnkyoVolLimit">Volume limit</label><select id="setOnkyoVolLimit" class="input">${options([['100', '100% (no limit)'], ['80', '80% max'], ['70', '70% max'], ['60', '60% max'], ['50', '50% max'], ['40', '40% max']], onkyo.volumeLimit ?? 100)}</select></div>
      </div>
      <p class="card-sub">The volume slider and the buttons stop at this limit.</p>
      <p class="card-sub">The receiver must be on Wi-Fi/Ethernet. Turn on <strong>Network Standby</strong> in its setup so it can wake from the app. If the Onkyo Remote app is connected, close it and wait a minute before RoomDeck connects.</p>
      <div class="btn-row"><button class="btn small" type="button" data-action="onkyo-reconnect"><svg class="icon tiny-icon"><use href="#i-refresh"/></svg>Reconnect receiver</button></div>
    </div>

    <label class="inline-toggle"><span>Find TV and Onkyo automatically<small>Searches the local network when an address is empty or a device stops answering. Saves a new address by itself when the IP changes.</small></span><input id="chkAutoFind" class="switch" type="checkbox"${c.devices.autoFind !== false ? ' checked' : ''}></label>
    <p class="card-sub">Why the IP changes: your router gives each device a temporary address (DHCP). After a router restart or a long time off, the TV or receiver can get a new one. With this on, RoomDeck finds the new address and saves it. For a fixed address, reserve one for the TV and receiver in your router's DHCP settings.</p>
    <div class="btn-row">
      <button class="btn" type="button" data-action="auto-find-devices"><svg class="icon tiny-icon"><use href="#i-refresh"/></svg>Auto-find TV & Onkyo</button>
      <button class="btn" type="button" data-action="discover-start"><svg class="icon tiny-icon"><use href="#i-refresh"/></svg>List devices</button>
      <button class="btn primary" type="button" data-action="settings-save" id="settingsSaveBtn"><svg class="icon tiny-icon"><use href="#i-check"/></svg>Save & reconnect</button>
    </div>
    <div id="discoveryResults"></div>

    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-moon"/></svg>OLED guard & touch</h3>
      <div class="form-grid">
        <div class="field"><label for="setAutoDim">Auto-dim</label><select id="setAutoDim" class="input">${options([['0', 'Never'], ['30', 'After 30 seconds'], ['60', 'After 1 minute'], ['120', 'After 2 minutes'], ['300', 'After 5 minutes']], ui.autoDimSeconds)}</select></div>
        <div class="field"><label for="setDimLevel">Dim strength</label><select id="setDimLevel" class="input">${options([['60', '60% black'], ['75', '75% black'], ['85', '85% black']], ui.dimLevel)}</select></div>
        <div class="field full"><label for="setPointerSpeed">Touchpad speed · <span id="setPointerSpeedVal">${Number(ui.pointerSpeed).toFixed(2)}×</span></label><input id="setPointerSpeed" type="range" min="0.4" max="2.5" step="0.05" value="${esc(ui.pointerSpeed)}"></div>
        <div class="field full"><label for="setLongPress">Touchpad long press</label><select id="setLongPress" class="input">${options([['drag', 'Hold to drag'], ['right', 'Right click']], ui.longPress || 'drag')}</select></div>
      </div>
      <label class="inline-toggle"><span>Keep screen awake<small>Uses the browser screen lock while RoomDeck is open.</small></span><input id="chkKeepAwake" class="switch" type="checkbox"${ui.keepAwake ? ' checked' : ''}></label>
      <label class="inline-toggle"><span>Haptic feedback<small>Short taps only, when the phone supports it.</small></span><input id="chkHaptics" class="switch" type="checkbox"${ui.haptics ? ' checked' : ''}></label>
      <label class="inline-toggle"><span>OLED pixel shift<small>Moves every screen by 1 pixel each minute. Very subtle, helps prevent burn-in.</small></span><input id="chkPixelShift" class="switch" type="checkbox"${ui.pixelShift !== false ? ' checked' : ''}></label>
      <p class="card-sub">The interface is pure black with muted controls. Pixel shift moves the whole app 1 pixel every minute, and the dim clock drifts each minute, so they do not burn into the OLED panel.</p>
      <div class="btn-row"><button class="btn small" type="button" data-action="dim-now"><svg class="icon tiny-icon"><use href="#i-moon"/></svg>Dim now</button></div>
    </div>

    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-download"/></svg>${NATIVE_APP ? 'Android app & updates' : DESKTOP_APP ? 'Desktop app & updates' : 'Install & updates'}</h3>
      <div id="installArea" class="card-sub"></div>
      <div class="status-line" style="margin-top:8px"><span>${NATIVE_APP ? 'Android app' : DESKTOP_APP ? 'Desktop app' : 'Phone app'}</span><span id="setAppVersion">RoomDeck ${esc(state.version || '—')} · auto-update on</span></div>
      <div class="status-line"><span>Bridge</span><span id="setUpdateStatus">—</span></div>
      <div class="btn-row">
        <button class="btn small" type="button" data-action="update-check"><svg class="icon tiny-icon"><use href="#i-refresh"/></svg>Check for updates</button>
        <span id="settingsUpdateAction"></span>
      </div>
      <label class="inline-toggle" style="margin-top:4px"><span>Automatically update bridge when idle<small>Checks the release feed at startup and every 6 hours. A git checkout pulls and restarts when no phone is connected.</small></span><input id="chkAutoUpdate" class="switch" type="checkbox"${ui.autoUpdate ? ' checked' : ''}></label>
      ${DESKTOP_APP ? `<label class="inline-toggle"><span>Start RoomDeck when Windows starts<small>Starts the desktop app and its bridge hidden in the tray when you sign in to Windows.</small></span><input id="chkStartOnBoot" class="switch" type="checkbox"${ui.startOnBoot !== false ? ' checked' : ''}></label>` : ''}
      <details style="margin-top:6px"><summary class="card-sub" style="cursor:pointer">Advanced · release feed URL</summary>
        <div class="field" style="margin-top:7px"><label for="setFeedUrl">Update feed (https). Empty = default GitHub feed.</label><input id="setFeedUrl" class="input" type="url" inputmode="url" placeholder="https://api.github.com/repos/…/releases/latest" value="${esc(c.update?.feedUrl || '')}"></div>
      </details>
      <p class="card-sub">${NATIVE_APP
        ? 'Install a newer APK to update this Android app. The bridge checks for a newer release and shows a banner.'
        : DESKTOP_APP
          ? 'This desktop app runs the bridge in its window. For a newer bridge, install a newer EXE, or use the update button when RoomDeck is a git checkout.'
          : 'The phone app updates itself through its service worker. The bridge checks for a newer release and shows a banner. Installing the bridge update needs a clean git checkout of RoomDeck.'}</p>
    </div>

    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-widget"/></svg>Design & widgets</h3>
      <div class="form-grid">
        <div class="field full"><label for="setDesign">Design for all remotes</label><select id="setDesign" class="input">${options(DESIGNS.map(([id, label]) => [id, label]), ui.design || 'classic')}</select></div>
      </div>
      <div class="btn-row">
        <button class="btn small" type="button" data-action="open-sheet" data-sheet="widgets"><svg class="icon tiny-icon"><use href="#i-widget"/></svg>Widgets</button>
        <button class="btn small" type="button" data-action="open-sheet" data-sheet="media-config"><svg class="icon tiny-icon"><use href="#i-play"/></svg>Media remote buttons</button>
        <button class="btn small" type="button" data-action="open-sheet" data-sheet="routines"><svg class="icon tiny-icon"><use href="#i-star"/></svg>Routines & schedules</button>
      </div>
      <p class="card-sub">Pick a design for the Remote Mouse, TV and Onkyo tabs. Add or remove widgets such as the status strip and the media remote.</p>
    </div>

    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-download"/></svg>Backup & restore</h3>
      <p class="card-sub">Copy your settings, routines and widgets as text. Paste a backup here to restore it on this bridge.</p>
      <div class="btn-row">
        <button class="btn small" type="button" data-action="backup-copy">Copy backup</button>
        <button class="btn small" type="button" data-action="backup-restore">Restore from text</button>
      </div>
      <textarea id="backupBox" class="input backup-box" rows="3" placeholder="Paste a RoomDeck backup here…"></textarea>
    </div>

    <div class="setting-card">
      <h3><svg class="icon"><use href="#i-activity"/></svg>This phone</h3>
      <div class="status-line"><span>Paired</span><span>${state.config?.pairedAt ? esc(new Date(state.config.pairedAt).toLocaleString()) : 'This phone'}</span></div>
      <p class="card-sub">Only this phone (or the newest pairing) can send commands. The pairing code stays on the PC and is never sent to the phone.</p>
      <div class="btn-row">
        <button class="btn small" type="button" data-action="checklist-show">Show setup checklist</button>
        <button class="btn small danger" type="button" data-action="forget-phone">Forget this phone</button>
      </div>
    </div>
    <div style="height:6px"></div>`;
}

function syncSettingsLive() {
  if (openSheetName !== 'settings') return;
  const pc = state.pc || {};
  const tv = state.tv || {};
  const on = state.onkyo || {};
  const u = state.update || {};
  const setHtml = (id, html) => { const node = $(id); if (node) node.innerHTML = html; };
  setHtml('setPcStatus', pc.ready ? `${statusChipMini('online')} Ready · ${esc(pc.host || 'this PC')}` : pc.available === false ? `${statusChipMini('offline')} Needs Windows` : `${statusChipMini(pc.lastError ? 'offline' : 'pending')} ${esc(pc.lastError || 'Starting…')}`);
  setHtml('setRemoteMouse', pc.remoteMouse?.running ? `${statusChipMini('online')} Running${pc.remoteMouse.version ? ` · server ${esc(pc.remoteMouse.version)}` : ''}${pc.remoteMouse.authRequired ? ' · password on' : ''}` : 'Not running');
  setHtml('setTvStatus', tv.connected ? `${statusChipMini('online')} Connected · ${tv.activeProtocol === 'legacy' ? '2013 remote' : 'Tizen remote'}` : tv.pairing ? `${statusChipMini('pending')} ${tv.activeProtocol === 'legacy' ? 'Choose Allow on the TV' : 'Approve RoomDeck on the TV'}` : tv.configured ? `${statusChipMini('pending')} ${esc(tv.lastError || 'Connecting…')}` : 'Not set');
  setHtml('setOnkyoStatus', on.connected ? `${statusChipMini('online')} Connected${on.model ? ` · ${esc(on.model)}` : ''}` : on.configured ? `${statusChipMini(on.lastError ? 'offline' : 'pending')} ${esc(on.lastError || 'Connecting…')}` : 'Not set');
  setHtml('setUpdateStatus', u.applying ? 'Installing…' : u.appliedVersion ? `Installed ${esc(u.appliedVersion)} · restarting` : u.available ? `Update ${esc(u.latest)} available` : u.error ? `Check failed: ${esc(u.error)}` : u.checkedAt ? `Up to date · v${esc(u.current || state.version)}` : 'Not checked yet');
  const action = $('settingsUpdateAction');
  if (action) {
    if (u.available && u.canApply && !u.applying) action.innerHTML = '<button class="btn small primary" type="button" data-action="update-apply">Install bridge update</button>';
    else if (u.available && safeUrl(u.url)) action.innerHTML = '<button class="btn small" type="button" data-action="open-release">Open release page</button>';
    else action.innerHTML = '';
  }
  if ($('setAppVersion')) $('setAppVersion').textContent = `RoomDeck ${state.version || '—'} · ${NATIVE_APP ? 'APK update' : DESKTOP_APP ? 'desktop build' : 'auto-update on'}`;
  const connectedNow = ws && ws.readyState === WebSocket.OPEN;
  setHtml('setBridgeStatus', connectedNow ? `${statusChipMini('online')} Connected` : `${statusChipMini('offline')} Retrying…`);
  if ($('setBridgeAddress')) $('setBridgeAddress').textContent = bridgeBase || location.origin;
}

function syncInstallArea() {
  const area = $('installArea');
  if (!area) return;
  if (DESKTOP_APP) {
    area.innerHTML = 'RoomDeck Desktop is running the bridge inside this window. Phones on the same Wi-Fi can still connect to this PC.';
    return;
  }
  if (NATIVE_APP) {
    area.innerHTML = `Bridge: <code>${esc(bridgeBase)}</code><div class="btn-row" style="margin-top:8px"><button class="btn small" type="button" data-action="change-bridge">Change bridge address</button></div>`;
    return;
  }
  if (window.matchMedia('(display-mode: standalone)').matches) {
    area.innerHTML = 'RoomDeck is installed on this phone.';
    return;
  }
  if (deferredInstallPrompt) {
    area.innerHTML = 'Install RoomDeck as an app for a full-screen, offline-ready remote. <div class="btn-row" style="margin-top:8px"><button class="btn small primary" type="button" data-action="install-app"><svg class="icon tiny-icon"><use href="#i-download"/></svg>Install RoomDeck</button></div>';
    return;
  }
  area.innerHTML = `${installStatus ? `${esc(installStatus)}<br>` : ''}In Chrome, tap <strong>⋮</strong> and choose <strong>Install app</strong> (or <strong>Add to Home screen</strong>). The app needs HTTPS, so open it after installing the certificate.`;
}

function bindSettingsControls() {
  const speed = $('setPointerSpeed');
  const out = $('setPointerSpeedVal');
  if (speed && out) {
    speed.addEventListener('input', () => { out.textContent = `${Number(speed.value).toFixed(2)}×`; });
  }
}

function renderDiscovery() {
  const box = $('discoveryResults');
  if (!box) return;
  const d = state.discovery || {};
  if (d.running) {
    box.innerHTML = '<div class="result-row"><div><strong>Searching the local network…</strong><small>Looking for Samsung TVs and Onkyo receivers. This can take up to 8 seconds.</small></div></div>';
    return;
  }
  if (d.error) {
    box.innerHTML = `<div class="result-row"><div><strong>Search failed</strong><small>${esc(d.error)}</small></div></div>`;
    return;
  }
  if (!d.scannedAt) { box.innerHTML = ''; return; }
  if (!d.results?.length) {
    box.innerHTML = '<div class="result-row"><div><strong>No TV or Onkyo found</strong><small>Check that the devices are on and on the same Wi-Fi. You can still type their IP addresses above.</small></div></div>';
    return;
  }
  box.innerHTML = d.results.map((r) => `
    <div class="result-row">
      <div><strong>${esc(r.label)}</strong><small>${esc(r.detail || '')}${r.detail ? ' · ' : ''}${esc(r.host)}</small></div>
      <button class="btn small" type="button" data-action="discovery-use" data-type="${esc(r.type)}" data-host="${esc(r.host)}" data-port="${esc(r.port || '')}" data-protocol="${esc(r.protocol || '')}">Use</button>
    </div>`).join('');
}

function readSettingsForm() {
  const val = (id) => ($(id) ? $(id).value.trim() : '');
  const checked = (id) => Boolean($(id)?.checked);
  return {
    tv: { host: val('setTvHost'), protocol: val('setTvProtocol'), port: val('setTvPort') === '' ? '' : Number(val('setTvPort')), mac: val('setTvMac') },
    onkyo: { host: val('setOnkyoHost'), port: Number(val('setOnkyoPort') || 0), volumeMax: Number(val('setOnkyoVolMax')), volumeLimit: Number(val('setOnkyoVolLimit') || 100) },
    pc: { name: val('setPcName'), mac: val('setPcMac') },
    autoFind: checked('chkAutoFind'),
    ui: {
      design: val('setDesign') || 'classic',
      autoDimSeconds: Number(val('setAutoDim')),
      dimLevel: Number(val('setDimLevel')),
      pointerSpeed: Number(val('setPointerSpeed')),
      longPress: val('setLongPress') || 'drag',
      pixelShift: checked('chkPixelShift'),
      keepAwake: checked('chkKeepAwake'),
      haptics: checked('chkHaptics'),
      autoUpdate: checked('chkAutoUpdate'),
      autoReconnect: checked('chkAutoReconnect'),
      ...(DESKTOP_APP ? { startOnBoot: checked('chkStartOnBoot') } : {})
    },
    update: { feedUrl: val('setFeedUrl') }
  };
}

async function saveSettings() {
  const btn = $('settingsSaveBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    const patch = readSettingsForm();
    const online = ws && ws.readyState === WebSocket.OPEN;
    await sendAction('config.save', { patch });
    toast(online ? 'Saved. Reconnecting devices…' : 'Saved on this phone. It will sync when the bridge connects.');
    haptic(8);
  } catch { /* toast handled */ }
  finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<svg class="icon tiny-icon"><use href="#i-check"/></svg>Save & reconnect'; }
  }
}

function useDiscoveryResult(btn) {
  const { type, host, port, protocol } = btn.dataset;
  if (type === 'tv') {
    if ($('setTvHost')) $('setTvHost').value = host;
    if ($('setTvProtocol')) $('setTvProtocol').value = protocol;
    if ($('setTvPort')) $('setTvPort').value = port;
    toast('TV details filled. Tap Save & reconnect.');
  } else if (type === 'onkyo') {
    if ($('setOnkyoHost')) $('setOnkyoHost').value = host;
    if ($('setOnkyoPort')) $('setOnkyoPort').value = port || '60128';
    toast('Receiver details filled. Tap Save & reconnect.');
  }
  $('settingsSaveBtn')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function setInputGrid(containerId, items, action, active, dataKey = 'code') {
  const box = $(containerId);
  if (!box) return;
  const sig = items.map((i) => `${i.code}:${i.label}`).join('|');
  if (box.dataset.sig !== sig) {
    box.innerHTML = items.map((item) => `<button class="chip-btn" type="button" data-action="${action}" data-${dataKey}="${esc(item.code)}">${esc(item.label)}</button>`).join('');
    box.dataset.sig = sig;
  }
  for (const btn of box.querySelectorAll('button')) btn.classList.toggle('is-active', btn.dataset[dataKey] === active);
}

function setButtonGrid(containerId, items, action, active) {
  const box = $(containerId);
  if (!box) return;
  const sig = items.map((i) => `${i.code}:${i.label}`).join('|');
  if (box.dataset.sig !== sig) {
    box.innerHTML = items.map((item) => `<button class="input-btn" type="button" data-action="${action}" data-code="${esc(item.code)}">${esc(item.label)}</button>`).join('');
    box.dataset.sig = sig;
  }
  for (const btn of box.querySelectorAll('button')) btn.classList.toggle('is-active', btn.dataset.code === active);
}

function renderPadState() {
  const btn = $('dragBtn');
  const label = $('padModeLabel');
  const pad = $('touchpad');
  if (btn) {
    btn.classList.toggle('is-active', dragLock);
    btn.setAttribute('aria-pressed', dragLock ? 'true' : 'false');
  }
  if (label) label.textContent = dragLock ? 'Holding left button · drag anywhere' : 'Touchpad';
  if (pad && !dragLock) pad.classList.remove('dragging');
}

function renderLogBadge() {
  const badge = $('logBadge');
  if (!badge) return;
  badge.textContent = unreadLogs > 99 ? '99+' : String(unreadLogs);
  badge.classList.toggle('hidden', unreadLogs <= 0);
}

function renderLogsBody() {
  const box = $('logList');
  if (!box) return;
  if (!logEntries.length) {
    box.innerHTML = '<div class="empty-state">No activity yet. Errors and device messages will appear here.</div>';
    return;
  }
  box.innerHTML = logEntries.map((entry) => `
    <div class="log-row ${esc(entry.level)}">
      <span class="log-time">${esc(new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }))}</span>
      <div class="log-main"><div class="log-source">${esc(entry.source)}${entry.level === 'error' ? ' · error' : entry.level === 'warn' ? ' · warning' : ''}</div><div class="log-msg">${esc(entry.message)}</div></div>
    </div>`).join('');
}

function renderBanners() {
  const appBanner = $('appUpdateBanner');
  if (appBanner) appBanner.classList.toggle('hidden', !appUpdateReady);
  const bridgeBanner = $('bridgeUpdateBanner');
  const u = state.update || {};
  if (bridgeBanner) {
    let show = false;
    let text = '';
    let actions = '';
    if (u.applying) {
      show = true; text = `Installing bridge update ${u.latest}…`;
    } else if (u.appliedVersion) {
      show = true; text = `Bridge updated to ${u.appliedVersion}. Restarting…`;
    } else if (u.available) {
      show = true; text = `Bridge update ${u.latest} is available`;
      if (u.canApply) actions = '<button class="banner-btn" type="button" data-action="update-apply">Install</button>';
      else if (safeUrl(u.url)) actions = '<button class="banner-btn" type="button" data-action="open-release">Details</button>';
    }
    bridgeBanner.classList.toggle('hidden', !show);
    if (show) {
      $('bridgeUpdateText').textContent = text;
      $('bridgeUpdateActions').innerHTML = actions;
    }
  }
  const apkBanner = $('apkUpdateBanner');
  if (apkBanner) {
    const showApk = Boolean(apkUpdate?.version);
    apkBanner.classList.toggle('hidden', !showApk);
    if (showApk) {
      const text = apkInstallStage === 'downloading' ? `Downloading update ${apkUpdate.version}…`
        : apkInstallStage === 'installer' ? `Update ${apkUpdate.version} ready. Tap Install on the Android screen.`
          : apkInstallStage === 'permission' ? `Allow app installs to update to ${apkUpdate.version}.`
            : `Update this app to ${apkUpdate.version}`;
      if ($('apkUpdateText')) $('apkUpdateText').textContent = text;
      const btn = apkBanner.querySelector('[data-action="apk-update"]');
      if (btn) {
        btn.textContent = apkInstallStage === 'downloading' ? 'Downloading…' : apkInstallStage === 'installer' ? 'Install again' : 'Update';
        btn.disabled = apkInstalling || apkInstallStage === 'downloading';
      }
    }
  }
  updateBannersWrap();
  syncSettingsLive();
}

function render() {
  const c = state.config;
  const pc = state.pc || {};
  const tv = state.tv || {};
  const on = state.onkyo || {};
  const u = state.update || {};
  const tvCfg = c.devices.tv;
  const tvHost = tvCfg.host;

  // PC
  const pcTitle = c.devices.pc.name || 'Windows PC';
  if ($('pcTitle')) $('pcTitle').textContent = pcTitle;
  if (connStatus !== 'online') setChip('pcChip', 'offline', 'Offline');
  else if (pc.ready) setChip('pcChip', 'online', 'Ready');
  else if (pc.available === false) setChip('pcChip', 'offline', 'Unavailable');
  else if (pc.lastError) setChip('pcChip', 'offline', 'Helper error');
  else setChip('pcChip', pc.lastError === null ? 'pending' : 'offline', 'Starting…');
  if ($('pcMeta')) $('pcMeta').textContent = connStatus !== 'online'
    ? 'Waiting for the PC. You can still wake it if it is asleep.'
    : (pc.ready ? `Built-in helper ready${pc.host ? ` · ${pc.host}` : ''}` : (pc.lastError || 'Starting PC helper…'));
  const rm = $('pcRemoteMouse');
  if (rm) {
    rm.classList.toggle('hidden', !pc.remoteMouse?.running);
    if (pc.remoteMouse?.running) rm.textContent = `Remote Mouse ${pc.remoteMouse.version || ''} detected`;
  }
  if (connStatus !== 'online' || !pc.ready) {
    const macSet = Boolean(c.devices?.pc?.mac);
    const wakeBtn = `<button class="notice-btn" type="button" data-action="pc-wake">${macSet ? 'Wake PC' : 'Set up Wake PC'}</button>`;
    const reason = connStatus !== 'online' ? 'PC is asleep or not reachable.' : 'PC helper is not running.';
    setNotice('pcNotice', `${reason} ${wakeBtn} ${SETTINGS_BTN}`);
  } else {
    setNotice('pcNotice', '');
  }
  renderPadState();

  // TV
  if ($('tvTitle')) $('tvTitle').innerHTML = `${esc(tvCfg.name)}${tvCfg.subtitle ? `<span>+ ${esc(tvCfg.subtitle)}</span>` : ''}`;
  if (!tv.configured) setChip('tvChip', 'offline', 'Not set');
  else if (tv.connected) setChip('tvChip', 'online', 'On');
  else if (tv.pairing) setChip('tvChip', 'pending', tv.activeProtocol === 'legacy' ? 'Allow on TV' : 'Approve on TV');
  else if (tv.lastError && /Checking how to reach/i.test(tv.lastError)) setChip('tvChip', 'pending', 'Detecting…');
  else setChip('tvChip', 'offline', 'Off / unreachable');

  if ($('tvMeta')) {
    $('tvMeta').textContent = !tv.configured ? 'Remote not set up'
      : tv.activeProtocol === 'legacy' ? `2013 Samsung remote · port ${tv.port}`
      : tv.activeProtocol === 'tizen' ? `Tizen remote · port ${tv.port}`
      : `Checking ${tvHost}…`;
  }
  if (!tv.configured) {
    setNotice('tvNotice', `No TV is set yet. Enter the IP address of the One Connect Box in Settings. ${SETTINGS_BTN}`);
  } else if (tv.pairing) {
    setNotice('tvNotice', tv.activeProtocol === 'legacy'
      ? 'Look at the TV. A connection request from <strong>RoomDeck</strong> is waiting. Choose <strong>Allow</strong> with the TV remote.'
      : 'Look at the TV and choose <strong>Allow</strong> for RoomDeck. This is only needed once.');
  } else if (!tv.connected && tv.lastError && !/Checking how to reach/i.test(tv.lastError)) {
    setNotice('tvNotice', `${esc(tv.lastError)} ${tv.activeProtocol === 'legacy' || !tv.activeProtocol ? '' : 'If the TV is in standby, use Wake TV. '}<button class="notice-btn" type="button" data-action="tv-reconnect">Reconnect</button> ${SETTINGS_BTN}`, true);
  } else {
    setNotice('tvNotice', '');
  }
  const powerBtn = $('tvPowerBtn');
  if (powerBtn) {
    powerBtn.classList.toggle('wake', !tv.connected && Boolean(tv.configured));
    $('tvPowerLabel').textContent = !tv.configured ? 'Power' : tv.connected ? 'Turn off' : 'Wake TV';
  }

  // Onkyo
  if ($('onkyoTitle')) $('onkyoTitle').textContent = on.model ? `Onkyo ${on.model}` : (c.devices.onkyo.name || 'Onkyo receiver');
  if (!on.configured) setChip('onkyoChip', 'offline', 'Not set');
  else if (on.connected) {
    if (on.power === true) setChip('onkyoChip', 'online', 'On');
    else if (on.power === false) setChip('onkyoChip', 'idle', 'Standby');
    else setChip('onkyoChip', 'online', 'Connected');
  } else if (on.lastError) setChip('onkyoChip', 'offline', 'Offline');
  else setChip('onkyoChip', 'pending', 'Connecting…');

  if (!on.configured) {
    setNotice('onkyoNotice', `No receiver is set yet. Enter the Onkyo IP address in Settings, and turn on Network Standby on the receiver. ${SETTINGS_BTN}`);
  } else if (!on.connected && on.lastError) {
    setNotice('onkyoNotice', `${esc(on.lastError)} <button class="notice-btn" type="button" data-action="onkyo-reconnect">Reconnect</button> ${SETTINGS_BTN}`, true);
  } else {
    setNotice('onkyoNotice', '');
  }

  const volume = on.volume;
  if (!onkyoDragging) {
    const slider = $('onkyoSlider');
    if (slider) {
      const v = Number.isFinite(volume) ? Math.round(volume) : 40;
      slider.value = String(v);
      slider.disabled = !on.connected || on.power === false;
    }
    if ($('onkyoVol')) $('onkyoVol').textContent = Number.isFinite(volume) ? String(Math.round(volume)) : '--';
  }
  $('onkyoMutedTag')?.classList.toggle('hidden', on.muted !== true);
  $('onkyoMuteBtn')?.classList.toggle('is-active', on.muted === true);
  $('onkyoPowerBtn')?.classList.toggle('is-on', on.power === true);

  const inputs = state.catalogs?.inputs || FALLBACK_CATALOGS.inputs;
  const modes = state.catalogs?.listeningModes || FALLBACK_CATALOGS.listeningModes;
  const zInputs = state.catalogs?.zone2Inputs || FALLBACK_CATALOGS.zone2Inputs;
  setButtonGrid('onkyoInputs', inputs, 'onkyo-input', on.input);
  setInputGrid('onkyoModes', modes, 'onkyo-mode', on.mode);
  setInputGrid('zone2Inputs', zInputs, 'onkyo-zone2-input', on.zone2?.input);
  if ($('onkyoInputName')) $('onkyoInputName').textContent = on.input ? (inputs.find((i) => i.code === on.input)?.label || `Input ${on.input}`) : '—';
  if ($('onkyoModeName')) $('onkyoModeName').textContent = on.mode ? (modes.find((m) => m.code === on.mode)?.label || `Mode ${on.mode}`) : '—';

  const z = on.zone2 || {};
  if ($('zone2State')) $('zone2State').textContent = z.power === true ? `On · ${Number.isFinite(z.volume) ? `${Math.round(z.volume)}%` : 'volume —'}${z.muted ? ' · muted' : ''}` : z.power === false ? 'Standby' : 'Not checked';
  if ($('zone2PowerBtn')) $('zone2PowerBtn').textContent = z.power === true ? 'Standby' : 'On';
  if ($('zone2MuteBtn')) $('zone2MuteBtn').classList.toggle('is-active', z.muted === true);
  if (!zone2Dragging) {
    const zs = $('zone2Slider');
    if (zs) {
      zs.value = String(Number.isFinite(z.volume) ? Math.round(z.volume) : 40);
      zs.disabled = !on.connected || z.power !== true;
    }
  }

  document.body.dataset.design = c.ui?.design || 'classic';
  applyPixelShift(new Date(), dimmed);
  if ($('onkyoSlider')) $('onkyoSlider').max = String(c.devices.onkyo.volumeLimit ?? 100);
  if ($('zone2Slider')) $('zone2Slider').max = String(c.devices.onkyo.volumeLimit ?? 100);
  renderWidgets();
  renderChecklist();
  const offText = document.querySelector('#offlineBanner span');
  if (offText) {
    offText.textContent = originForeign
      ? 'Another app is using this address, not RoomDeck. Open RoomDeck on the PC and use the new address from Phone setup.'
      : NATIVE_APP && !bridgeBase ? 'PC not found yet. Searching on Wi-Fi…' : 'Bridge offline. Reconnecting…';
  }
  renderBanners();
  renderDiscovery();
  if (openSheetName === 'onkyo-more') { /* leave the input alone */ }
  void u;
}

/* ------------------------------------------------------------------ */
/* Widgets (status strip, routines strip, media remote) + checklist    */
/* ------------------------------------------------------------------ */

const GRIP = '<span class="widget-grip" aria-label="Drag to move">⋮⋮</span>';

const MEDIA_SIZE_LAYOUT = {
  small: { columns: 5, height: 38, gap: 6 },
  medium: { columns: 4, height: 54, gap: 8 },
  large: { columns: 3, height: 72, gap: 10 }
};
const WIDGET_LABELS = { status: 'Status strip', routines: 'Routines strip', media: 'Media remote', onkyo: 'Onkyo remote' };
const WIDGET_SCALE_MIN = 60;
const WIDGET_SCALE_MAX = 150;
const BUTTON_LAYOUT_LIMITS = { columns: [2, 6], height: [36, 84], gap: [4, 16] };

function widgetSize(id) {
  const raw = Number(state.config?.ui?.widgetSizes?.[id]);
  if (!Number.isFinite(raw)) return 100;
  return Math.min(WIDGET_SCALE_MAX, Math.max(WIDGET_SCALE_MIN, Math.round(raw)));
}

function mediaLayout() {
  const ui = state.config?.ui || {};
  const preset = MEDIA_SIZE_LAYOUT[ui.mediaSize] || MEDIA_SIZE_LAYOUT.medium;
  const custom = ui.buttonLayout || {};
  const pick = (key) => {
    const n = Number(custom[key]);
    if (custom[key] == null || custom[key] === '' || !Number.isFinite(n)) return preset[key];
    const [lo, hi] = BUTTON_LAYOUT_LIMITS[key];
    return Math.min(hi, Math.max(lo, Math.round(n)));
  };
  return { columns: pick('columns'), height: pick('height'), gap: pick('gap') };
}

function widgetStyleAttr(id, extra = '') {
  const scale = widgetSize(id) / 100;
  return ` style="--w-scale:${scale}${extra}"`;
}

function widgetStatusHtml() {
  return `
    <div class="widget status-widget" data-widget-id="status"${widgetStyleAttr('status')}>
      ${GRIP}
      <button class="status-item" type="button" data-action="tab" data-tab="pc"><i class="dot ${state.pc?.ready ? 'on' : state.pc?.available === false ? 'off' : state.pc?.lastError ? 'off' : 'wait'}"></i><span>PC</span></button>
      <button class="status-item" type="button" data-action="tab" data-tab="tv"><i class="dot ${state.tv?.connected ? 'on' : state.tv?.configured ? 'wait' : 'idle'}"></i><span>TV</span></button>
      <button class="status-item" type="button" data-action="tab" data-tab="onkyo"><i class="dot ${state.onkyo?.connected ? (state.onkyo?.power === false ? 'wait' : 'on') : state.onkyo?.configured ? 'wait' : 'idle'}"></i><span>Receiver</span></button>
    </div>`;
}

function widgetRoutinesHtml() {
  const routines = state.config?.routines || [];
  return `
    <div class="widget routines-widget" data-widget-id="routines"${widgetStyleAttr('routines')}>
      <div class="widget-head">
        ${GRIP}
        <span class="widget-title"><svg class="icon tiny-icon"><use href="#i-star"/></svg>Routines</span>
        <button class="widget-link" type="button" data-action="open-sheet" data-sheet="routines">Edit</button>
      </div>
      <div class="routine-strip">
        ${routines.length ? routines.map((r) => `<button class="routine-chip" type="button" data-action="routine-run" data-id="${esc(r.id)}">${r.schedule?.enabled ? '<svg class="icon tiny-icon"><use href="#i-clock"/></svg>' : ''}${esc(r.name)}</button>`).join('')
          : '<button class="routine-chip ghost" type="button" data-action="open-sheet" data-sheet="routines">+ Add a routine</button>'}
      </div>
    </div>`;
}

function mediaButtonsConfig() {
  const list = state.config?.ui?.mediaButtons;
  return Array.isArray(list) ? list : DEFAULT_MEDIA_BUTTONS;
}

function mediaButtonSummary(btn) {
  const p = btn.payload || {};
  if (btn.action === 'pc.media') return `Media: ${p.media || '—'}`;
  if (btn.action === 'pc.key') return `Key: ${p.keys || '—'}`;
  if (btn.action === 'pc.volume') return `Volume: ${p.direction || '—'}`;
  if (btn.action === 'pc.launch') return `Open: ${p.preset || '—'}`;
  if (btn.action === 'tv.key') return `TV: ${p.key || '—'}`;
  if (btn.action?.startsWith('onkyo.')) return `Onkyo: ${p.code || p.level || p.delta || btn.action}`;
  return `${btn.action} ${JSON.stringify(p)}`;
}

function widgetMediaHtml() {
  const ui = state.config?.ui || {};
  const size = ['small', 'medium', 'large'].includes(ui.mediaSize) ? ui.mediaSize : 'medium';
  const buttons = mediaButtonsConfig();
  const layout = mediaLayout();
  const mediaVars = `;--media-cols:${layout.columns};--media-btn-h:${layout.height}px;--media-gap:${layout.gap}px`;
  return `
    <div class="widget media-remote media-size-${size}" data-widget-id="media"${widgetStyleAttr('media', mediaVars)}>
      <div class="widget-head">
        ${GRIP}
        <span class="widget-title"><svg class="icon tiny-icon"><use href="#i-play"/></svg>Media remote</span>
        <span class="widget-head-links">
          <button class="widget-link" type="button" data-action="open-sheet" data-sheet="media-config">Buttons</button>
          <button class="widget-link" type="button" data-action="open-sheet" data-sheet="media">More</button>
        </span>
      </div>
      <div class="media-grid">
        ${buttons.length ? buttons.map((b) => `<button class="media-btn${b.id === 'playpause' ? ' play' : ''}${b.id === 'subtitle' ? ' sub' : ''}" type="button" data-action="media-send" data-id="${esc(b.id)}" aria-label="${esc(b.label)}">${esc(b.label)}</button>`).join('')
          : '<button class="media-mini" type="button" data-action="open-sheet" data-sheet="media-config">Add media buttons</button>'}
      </div>
      <div class="media-foot">
        <button class="media-mini" type="button" data-action="open-sheet" data-sheet="windows">Apps & windows</button>
        <button class="media-mini" type="button" data-action="open-sheet" data-sheet="keyboard">Keyboard</button>
        <button class="media-mini" type="button" data-action="open-sheet" data-sheet="media-config">Configure</button>
      </div>
    </div>`;
}

function layoutControlsHtml() {
  const layout = mediaLayout();
  const custom = state.config?.ui?.buttonLayout || {};
  const isCustom = ['columns', 'height', 'gap'].some((k) => custom[k] != null && custom[k] !== '');
  return `
    <div class="section-label">Button layout <span class="section-hint">${isCustom ? 'custom' : 'follows size preset'}</span></div>
    <div class="range-row">
      <label for="layoutColumns">Columns</label>
      <input id="layoutColumns" type="range" min="2" max="6" step="1" value="${layout.columns}" data-layout="columns">
      <output data-layout-out="columns">${layout.columns}</output>
    </div>
    <div class="range-row">
      <label for="layoutHeight">Button height</label>
      <input id="layoutHeight" type="range" min="36" max="84" step="2" value="${layout.height}" data-layout="height">
      <output data-layout-out="height">${layout.height}px</output>
    </div>
    <div class="range-row">
      <label for="layoutGap">Button gap</label>
      <input id="layoutGap" type="range" min="4" max="16" step="1" value="${layout.gap}" data-layout="gap">
      <output data-layout-out="gap">${layout.gap}px</output>
    </div>
    <div class="btn-row">
      <button class="btn ghost small" type="button" data-action="layout-reset">Use size preset</button>
    </div>`;
}

function widgetSizeControlsHtml() {
  return `
    ${WIDGET_IDS.map((id) => `
      <div class="range-row">
        <label for="wsize-${id}">${WIDGET_LABELS[id]}</label>
        <input id="wsize-${id}" type="range" min="${WIDGET_SCALE_MIN}" max="${WIDGET_SCALE_MAX}" step="5" value="${widgetSize(id)}" data-widget-size="${id}">
        <output data-size-out="${id}">${widgetSize(id)}%</output>
      </div>`).join('')}
    <div class="btn-row">
      <button class="btn ghost small" type="button" data-action="widget-sizes-reset">Reset sizes to 100%</button>
    </div>`;
}

function bindLayoutControls(body) {
  if (!body) return;
  for (const input of body.querySelectorAll('input[data-widget-size]')) {
    const id = input.dataset.widgetSize;
    const out = body.querySelector(`[data-size-out="${id}"]`);
    const apply = (save) => {
      const value = Math.min(WIDGET_SCALE_MAX, Math.max(WIDGET_SCALE_MIN, Math.round(Number(input.value) || 100)));
      if (out) out.textContent = `${value}%`;
      const widgetSizes = { ...(state.config?.ui?.widgetSizes || {}), [id]: value };
      const patch = { ui: { widgetSizes } };
      applyLocalConfigPatch(patch);
      renderWidgets();
      if (save) sendAction('config.save', { patch }, { quiet: true }).catch(() => {});
    };
    input.addEventListener('input', () => apply(false));
    input.addEventListener('change', () => apply(true));
  }
  for (const input of body.querySelectorAll('input[data-layout]')) {
    const field = input.dataset.layout;
    const out = body.querySelector(`[data-layout-out="${field}"]`);
    const apply = (save) => {
      const value = Math.round(Number(input.value));
      if (!Number.isFinite(value)) return;
      if (out) out.textContent = field === 'columns' ? String(value) : `${value}px`;
      const buttonLayout = { ...(state.config?.ui?.buttonLayout || {}), [field]: value };
      const patch = { ui: { buttonLayout } };
      applyLocalConfigPatch(patch);
      renderWidgets();
      if (save) sendAction('config.save', { patch }, { quiet: true }).catch(() => {});
    };
    input.addEventListener('input', () => apply(false));
    input.addEventListener('change', () => apply(true));
  }
}

function mediaConfigTemplate() {
  const ui = state.config?.ui || {};
  const size = ['small', 'medium', 'large'].includes(ui.mediaSize) ? ui.mediaSize : 'medium';
  const buttons = mediaButtonsConfig();
  return `
    <p class="sheet-note">Choose the size of the media remote widget and which buttons it shows. You can change any button, remove it, reorder it, or add your own.</p>
    <div class="section-label">Size</div>
    <div class="tab-pick-row">
      ${[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']].map(([id, label]) => `<button class="tab-pick${size === id ? ' is-active' : ''}" type="button" data-action="media-cfg-size" data-size="${id}">${label}</button>`).join('')}
    </div>
    ${layoutControlsHtml()}
    <div class="section-label">Buttons <span class="section-hint">tap a row to change it</span></div>
    <div id="mediaBtnList">
      ${buttons.length ? buttons.map((b, i) => `
        <div class="result-row media-btn-row">
          <div class="media-btn-info"><strong>${esc(b.label)}</strong><small>${esc(mediaButtonSummary(b))}</small></div>
          <span class="order-btns">
            <button class="icon-btn tiny" type="button" data-action="media-cfg-move" data-id="${esc(b.id)}" data-dir="up" aria-label="Move up"${i === 0 ? ' disabled' : ''}>↑</button>
            <button class="icon-btn tiny" type="button" data-action="media-cfg-move" data-id="${esc(b.id)}" data-dir="down" aria-label="Move down"${i === buttons.length - 1 ? ' disabled' : ''}>↓</button>
            <button class="icon-btn tiny" type="button" data-action="media-cfg-remove" data-id="${esc(b.id)}" aria-label="Remove button"><svg class="icon tiny-icon"><use href="#i-x"/></svg></button>
          </span>
        </div>`).join('') : '<div class="empty-state">No media buttons yet. Add one below.</div>'}
    </div>
    <div class="section-label">Add or replace a button</div>
    <div class="app-add">
      <input id="mediaBtnLabel" class="text-input" maxlength="16" placeholder="Button label (CC, Sub, Pause…)" autocomplete="off">
      <select id="mediaBtnPreset" class="input">
        ${MEDIA_ACTION_PRESETS.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('')}
      </select>
      <input id="mediaBtnKey" class="text-input" maxlength="40" placeholder="Custom key (only for Custom key…), e.g. c or alt+left" autocomplete="off" spellcheck="false">
      <button class="btn primary" type="button" data-action="media-cfg-add">Add button</button>
    </div>
    <p class="sheet-note">To replace a button, remove it above and add the new one. Stremio toggles subtitles with the C key. Harbor may use another key: pick Custom key… and type it.</p>
    <div class="btn-row">
      <button class="btn ghost" type="button" data-action="media-cfg-reset">Reset to default buttons</button>
    </div>`;
}

function parseMediaPreset(value, customKey) {
  const [kind, arg] = String(value || '').split(':');
  if (value === 'keycustom') {
    const keys = String(customKey || '').trim();
    if (!/^[A-Za-z0-9+\- ]{1,60}$/.test(keys)) throw new Error('Type a key like c or alt+left.');
    return { action: 'pc.key', payload: { keys } };
  }
  if (kind === 'media') return { action: 'pc.media', payload: { media: arg } };
  if (kind === 'key') return { action: 'pc.key', payload: { keys: arg } };
  if (kind === 'volume') return { action: 'pc.volume', payload: { direction: arg } };
  if (kind === 'launch') return { action: 'pc.launch', payload: { preset: arg } };
  throw new Error('Pick a button action.');
}

function saveMediaButtons(buttons, extra = {}) {
  const patch = { ui: { ...extra, mediaButtons: buttons } };
  sendAction('config.save', { patch }).then(() => { if (openSheetName === 'media-config') openSheet('media-config'); }).catch(() => {});
}

function widgetOnkyoHtml() {
  const on = state.onkyo || {};
  const inputs = state.catalogs?.inputs || FALLBACK_CATALOGS.inputs;
  const vol = Number.isFinite(on.volume) ? String(Math.round(on.volume)) : '--';
  const inputLabel = on.input ? (inputs.find((i) => i.code === on.input)?.label || 'Input') : 'No input';
  return `
    <div class="widget onkyo-widget" data-widget-id="onkyo"${widgetStyleAttr('onkyo')}>
      <div class="widget-head">
        ${GRIP}
        <span class="widget-title"><svg class="icon tiny-icon"><use href="#i-audio"/></svg>Onkyo remote</span>
        <button class="widget-link" type="button" data-action="tab" data-tab="onkyo">Open</button>
      </div>
      <div class="onkyo-remote-row">
        <button class="onkyo-remote-btn power${on.power === true ? ' is-active' : ''}" type="button" data-action="onkyo-power" aria-label="Receiver power"><svg class="icon"><use href="#i-power"/></svg></button>
        <button class="onkyo-remote-btn" type="button" data-action="onkyo-volume-step" data-delta="-2" aria-label="Volume down">−</button>
        <div class="onkyo-remote-read"><strong>${vol}</strong><small>${on.connected ? (on.muted ? 'Muted' : esc(inputLabel)) : 'Offline'}</small></div>
        <button class="onkyo-remote-btn" type="button" data-action="onkyo-volume-step" data-delta="2" aria-label="Volume up">+</button>
        <button class="onkyo-remote-btn${on.muted === true ? ' is-active' : ''}" type="button" data-action="onkyo-mute" aria-label="Mute">Mute</button>
      </div>
      <div class="onkyo-remote-row small">
        <button class="onkyo-remote-btn" type="button" data-action="onkyo-input-step" data-direction="down">‹ Input</button>
        <button class="onkyo-remote-btn" type="button" data-action="onkyo-input-step" data-direction="up">Input ›</button>
        <button class="onkyo-remote-btn" type="button" data-action="onkyo-mode-step" data-direction="down">‹ Mode</button>
        <button class="onkyo-remote-btn" type="button" data-action="onkyo-mode-step" data-direction="up">Mode ›</button>
      </div>
      <div class="onkyo-keypad">
        <div class="onkyo-dpad" aria-label="Receiver navigation">
          <button class="onkyo-dpad-btn up" type="button" data-action="onkyo-key" data-key="up" aria-label="Up"><svg class="icon"><use href="#i-up"/></svg></button>
          <button class="onkyo-dpad-btn left" type="button" data-action="onkyo-key" data-key="left" aria-label="Left"><svg class="icon"><use href="#i-left"/></svg></button>
          <button class="onkyo-dpad-btn ok" type="button" data-action="onkyo-key" data-key="enter" aria-label="OK">OK</button>
          <button class="onkyo-dpad-btn right" type="button" data-action="onkyo-key" data-key="right" aria-label="Right"><svg class="icon"><use href="#i-right"/></svg></button>
          <button class="onkyo-dpad-btn down" type="button" data-action="onkyo-key" data-key="down" aria-label="Down"><svg class="icon"><use href="#i-down"/></svg></button>
        </div>
        <div class="onkyo-key-stack">
          <button class="onkyo-remote-btn" type="button" data-action="onkyo-key" data-key="menu">Menu</button>
          <button class="onkyo-remote-btn" type="button" data-action="onkyo-key" data-key="home">Home</button>
          <button class="onkyo-remote-btn" type="button" data-action="onkyo-key" data-key="exit">Back</button>
          <button class="onkyo-remote-btn" type="button" data-action="onkyo-key" data-key="quick">Quick</button>
        </div>
      </div>
    </div>`;
}

let widgetsRenderPending = false;

function renderWidgets() {
  if (widgetDrag) return;
  // A held volume button sits inside a widget: do not rebuild the widget under the finger.
  if (holdRepeat.timer || holdRepeat.interval) { widgetsRenderPending = true; return; }
  for (const tab of ['pc', 'tv', 'onkyo']) {
    const box = $(`widgets-${tab}`);
    if (!box) continue;
    const w = widgetsForTab(tab);
    const order = widgetOrder(tab);
    const parts = [];
    for (const id of order) {
      if (!w[id]) continue;
      if (id === 'status') parts.push(widgetStatusHtml());
      else if (id === 'routines') parts.push(widgetRoutinesHtml());
      else if (id === 'media') parts.push(widgetMediaHtml());
      else if (id === 'onkyo') parts.push(widgetOnkyoHtml());
    }
    const html = parts.join('');
    if (box.dataset.sig !== html) {
      box.innerHTML = html;
      box.dataset.sig = html;
    }
  }
}

let widgetDrag = null;
function mergeWidgetOrder(current, visible, nextVisible) {
  const queue = nextVisible.slice();
  const result = current.map((id) => (visible.includes(id) ? (queue.shift() || id) : id));
  for (const id of queue) if (!result.includes(id)) result.push(id);
  return result.filter(Boolean);
}

function initWidgetDrag() {
  const main = $('main');
  if (!main) return;
  main.addEventListener('pointerdown', (event) => {
    const target = event.target;
    const grip = target.closest?.('.widget-grip');
    const head = target.closest?.('.widget-head');
    if (!grip && !head) return;
    if (!grip && target.closest?.('button, a, input, label, select')) return;
    const card = (grip || head).closest('.widget[data-widget-id]');
    if (!card) return;
    event.preventDefault();
    card.classList.add('dragging');
    try { card.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    widgetDrag = { pointerId: event.pointerId, card, startOrder: [...card.parentElement.querySelectorAll('.widget[data-widget-id]')].map((c) => c.dataset.widgetId) };
    haptic(6);
  });
  main.addEventListener('pointermove', (event) => {
    if (!widgetDrag || event.pointerId !== widgetDrag.pointerId) return;
    event.preventDefault();
    const { card } = widgetDrag;
    const y = event.clientY;
    const cards = [...card.parentElement.querySelectorAll('.widget[data-widget-id]')].filter((c) => c !== card);
    for (const other of cards) {
      const r = other.getBoundingClientRect();
      const before = Boolean(other.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_PRECEDING);
      if (before && y < r.top + r.height / 2) {
        other.parentElement.insertBefore(card, other);
        break;
      }
      if (!before && y > r.top + r.height / 2) {
        other.parentElement.insertBefore(card, other.nextSibling);
        break;
      }
    }
    // Auto-scroll the page when the finger is near the top or bottom edge.
    const bounds = main.getBoundingClientRect();
    if (y < bounds.top + 64) main.scrollTop -= 14;
    else if (y > bounds.bottom - 64) main.scrollTop += 14;
  });
  const end = (event) => {
    if (!widgetDrag || event.pointerId !== widgetDrag.pointerId) return;
    const { card, startOrder } = widgetDrag;
    widgetDrag = null;
    card.classList.remove('dragging');
    const next = [...card.parentElement.querySelectorAll('.widget[data-widget-id]')].map((c) => c.dataset.widgetId);
    if (next.join(',') === startOrder.join(',')) return;
    const tab = card.closest('.panel')?.id?.replace('panel-', '') || currentTab;
    const merged = mergeWidgetOrder(widgetOrder(tab), startOrder, next);
    const widgetOrderByTab = { ...(state.config?.ui?.widgetOrderByTab || {}), [tab]: merged };
    haptic(8);
    sendAction('config.save', { patch: { ui: { widgetOrderByTab } } }, { quiet: true }).catch(() => {});
  };
  main.addEventListener('pointerup', end);
  main.addEventListener('pointercancel', end);
}

function renderChecklist() {
  const box = $('checklist');
  if (!box) return;
  const ui = state.config?.ui || {};
  const items = [
    ['PC helper ready', Boolean(state.pc?.ready), state.pc?.ready ? 'Mouse, keyboard and media are ready.' : (state.pc?.lastError || 'Starting the PC helper on Windows…')],
    ['TV address set', Boolean(state.config?.devices?.tv?.host), state.config?.devices?.tv?.host ? (state.tv?.connected ? 'Connected.' : 'Saved. Turn the TV on to connect.') : 'Find the TV IP in Settings.'],
    ['Receiver address set', Boolean(state.config?.devices?.onkyo?.host), state.config?.devices?.onkyo?.host ? (state.onkyo?.connected ? 'Connected.' : 'Saved. Turn the receiver on to connect.') : 'Find the Onkyo IP in Settings.'],
    ['Design and widgets chosen', Boolean(ui.checklistDone) || document.body.dataset.design !== undefined, 'Tap Widgets in the top bar to pick a design.'],
    ['First phone setup done', true, 'Paired and connected. You can hide this list.']
  ];
  const allDone = items.every((i) => i[1]);
  if (ui.checklistDone || allDone) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="card checklist-card">
      <div class="checklist-head"><strong>First-run checklist</strong><button class="widget-link" type="button" data-action="checklist-hide">Hide</button></div>
      ${items.map(([label, ok, note]) => `<div class="check-row"><i class="dot ${ok ? 'on' : 'wait'}"></i><div><strong>${esc(label)}</strong><small>${esc(note)}</small></div></div>`).join('')}
    </div>`;
}

/* ------------------------------------------------------------------ */
/* PC touchpad                                                         */
/* ------------------------------------------------------------------ */

function initTouchpad() {
  const pad = $('touchpad');
  if (!pad) return;
  const pointers = new Map();
  let g = null;
  const moveAcc = { x: 0, y: 0 };
  const scrollAcc = { x: 0, y: 0 };
  let flushTimer = 0;
  let lastTapAt = 0;

  function flush() {
    flushTimer = 0;
    const mx = Math.trunc(moveAcc.x);
    const my = Math.trunc(moveAcc.y);
    if (mx || my) {
      moveAcc.x -= mx;
      moveAcc.y -= my;
      sendFire('pc.move', { dx: mx, dy: my });
    }
    if (Math.abs(scrollAcc.y) >= 4 || Math.abs(scrollAcc.x) >= 4) {
      const sx = Math.round(scrollAcc.x);
      const sy = Math.round(scrollAcc.y);
      scrollAcc.x -= sx;
      scrollAcc.y -= sy;
      sendFire('pc.scroll', { dy: sy, dx: sx });
    }
  }
  function scheduleFlush() {
    // Coalesce pointer samples every 4 ms for a responsive cursor (still light on the PC helper).
    if (!flushTimer) flushTimer = setTimeout(flush, 4);
  }
  function centroid() {
    let x = 0; let y = 0;
    for (const p of pointers.values()) { x += p.x; y += p.y; }
    const n = Math.max(1, pointers.size);
    return { x: x / n, y: y / n };
  }
  function clickFlash() {
    pad.classList.remove('tap-flash');
    void pad.offsetWidth;
    pad.classList.add('tap-flash');
  }
  function releaseTouchDrag() {
    pad.classList.remove('dragging');
    sendAction('pc.click', { button: 'left', click: 'up' }, { quiet: true }).catch(() => {});
  }

  pad.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (!state.pc?.ready) {
      toast(state.pc?.lastError || 'PC helper is not ready yet.', true);
      return;
    }
    try { pad.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      g = { start: performance.now(), max: 1, moved: 0, dragging: dragLock, longFired: false, scrollMode: false, timer: null };
      if (!dragLock) {
        g.timer = setTimeout(() => {
          if (!g || pointers.size !== 1 || g.moved > 10 || g.dragging) return;
          g.timer = null;
          if (state.config?.ui?.longPress === 'right') {
            g.longFired = true;
            clickFlash();
            sendAction('pc.click', { button: 'right', click: 'click' }, { quiet: true }).catch(() => {});
            haptic(12);
            return;
          }
          g.longFired = true;
          g.dragging = true;
          pad.classList.add('dragging');
          sendAction('pc.click', { button: 'left', click: 'down' }, { quiet: true }).catch(() => {});
          haptic(14);
        }, 560);
      }
    } else if (g) {
      g.max = Math.max(g.max, pointers.size);
      if (g.timer) { clearTimeout(g.timer); g.timer = null; }
    }
  });

  pad.addEventListener('pointermove', (event) => {
    const prev = pointers.get(event.pointerId);
    if (!prev) return;
    event.preventDefault();
    const coalesced = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    const samples = coalesced.length ? coalesced : [event];
    if (pointers.size === 1) {
      let px = prev.x;
      let py = prev.y;
      const speed = 1.45 * (state.config?.ui?.pointerSpeed ?? 1);
      for (const sample of samples) {
        const cx = sample.clientX;
        const cy = sample.clientY;
        const dx = cx - px;
        const dy = cy - py;
        px = cx;
        py = cy;
        if (!g) continue;
        g.moved += Math.hypot(dx, dy);
        moveAcc.x += dx * speed;
        moveAcc.y += dy * speed;
      }
      pointers.set(event.pointerId, { x: px, y: py });
      if (g) scheduleFlush();
      return;
    }
    const cur = { x: event.clientX, y: event.clientY };
    const before = centroid();
    pointers.set(event.pointerId, cur);
    const after = centroid();
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    if (g) {
      g.moved += Math.hypot(dx, dy) + 0.4;
      g.scrollMode = true;
    }
    const speed = 0.86 * (state.config?.ui?.pointerSpeed ?? 1);
    scrollAcc.x += dx * speed;
    scrollAcc.y += dy * speed;
    pad.classList.add('scrolling');
    scheduleFlush();
  });

  function endPointer(event, cancelled) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (pointers.size === 0 && flushTimer) { clearTimeout(flushTimer); flushTimer = 0; }
    if (pointers.size === 0) flush();
    if (pointers.size > 0) return;
    pad.classList.remove('scrolling');
    if (!g) return;
    if (g.timer) { clearTimeout(g.timer); g.timer = null; }
    const duration = performance.now() - g.start;
    if (g.dragging) {
      if (!dragLock) releaseTouchDrag();
    } else if (!cancelled && !dragLock && duration < 380 && g.moved < 12 && !g.scrollMode) {
      if (g.max === 1) {
        clickFlash();
        sendAction('pc.click', { button: 'left', click: 'click' }, { quiet: true }).catch(() => {});
        haptic(7);
        lastTapAt = performance.now();
      } else if (g.max === 2) {
        clickFlash();
        sendAction('pc.click', { button: 'right', click: 'click' }, { quiet: true }).catch(() => {});
        haptic(10);
      }
    }
    g = null;
    void lastTapAt;
  }
  pad.addEventListener('pointerup', (event) => endPointer(event, false));
  pad.addEventListener('pointercancel', (event) => endPointer(event, true));
  pad.addEventListener('contextmenu', (event) => event.preventDefault());
}

async function toggleDrag() {
  if (!state.pc?.ready) {
    toast(state.pc?.lastError || 'PC helper is not ready yet.', true);
    return;
  }
  try {
    if (!dragLock) {
      await sendAction('pc.click', { button: 'left', click: 'down' });
      dragLock = true;
      $('touchpad')?.classList.add('dragging');
    } else {
      await sendAction('pc.click', { button: 'left', click: 'up' });
      dragLock = false;
      $('touchpad')?.classList.remove('dragging');
    }
    haptic(9);
    renderPadState();
  } catch { /* toast handled */ }
}

function toggleMod(mod) {
  if (stickyMods.has(mod)) stickyMods.delete(mod);
  else stickyMods.add(mod);
  const btn = document.querySelector(`[data-action="kb-mod"][data-mod="${mod}"]`);
  btn?.classList.toggle('is-active', stickyMods.has(mod));
  haptic(5);
}

async function sendKbKey(key) {
  const combo = [...stickyMods, key].join('+');
  const hadMods = stickyMods.size > 0;
  stickyMods = new Set();
  document.querySelectorAll('#modGrid .key-btn').forEach((b) => b.classList.remove('is-active'));
  haptic(6);
  try {
    await sendAction('pc.key', { keys: combo });
  } catch {
    // The toast already explains the failure; keep the sheet open.
    void hadMods;
  }
}

async function sendKbText() {
  const input = $('kbText');
  if (!input) return;
  const text = input.value;
  if (!text) {
    // Empty box + Enter: press Enter on the PC.
    sendAction('pc.key', { keys: 'enter' }).catch(() => {});
    return;
  }
  try {
    await sendAction('pc.text', { text }, { timeout: 14000 });
    // Typing sends the text and then Enter, so there is no separate Send step.
    sendAction('pc.key', { keys: 'enter' }, { quiet: true }).catch(() => {});
    input.value = '';
    haptic(7);
  } catch { /* toast handled */ }
}

async function openUrlFromSheet() {
  const input = $('urlInput');
  if (!input) return;
  const url = input.value.trim();
  if (!/^https?:\/\/[^\s<>"']{3,500}$/i.test(url)) {
    toast('Enter a full link that starts with http:// or https://.', true);
    return;
  }
  try {
    await sendAction('pc.openUrl', { url });
    input.value = '';
    toast('Opening link on the PC…');
  } catch { /* toast handled */ }
}

async function loadWindows() {
  const box = $('windowList');
  if (!box) return;
  box.innerHTML = '<div class="empty-state">Reading open windows…</div>';
  try {
    const data = await sendAction('pc.windows');
    const windows = Array.isArray(data?.windows) ? data.windows : [];
    if (!windows.length) {
      box.innerHTML = '<div class="empty-state">No open windows with titles.</div>';
      return;
    }
    box.innerHTML = windows.map((title) => `<button class="result-row" type="button" style="width:100%;text-align:left" data-action="pc-window" data-title="${esc(title)}"><div><strong>${esc(title)}</strong><small>Tap to bring to front</small></div></button>`).join('');
  } catch {
    box.innerHTML = '<div class="empty-state">Could not read the open windows.</div>';
  }
}

/* ------------------------------------------------------------------ */
/* TV + Onkyo handlers                                                 */
/* ------------------------------------------------------------------ */

async function tvPower() {
  const tv = state.tv || {};
  if (!tv.configured) {
    openSheet('settings');
    toast('Set the TV IP address first.');
    return;
  }
  if (tv.connected) {
    try { await sendAction('tv.key', { key: 'power' }); haptic(8); } catch { /* toast handled */ }
    return;
  }
  if (!state.config.devices.tv.mac) {
    toast('Add the TV MAC address in Settings to use Wake TV.', true);
    openSheet('settings');
    return;
  }
  try {
    await sendAction('tv.wake');
    toast('Wake signal sent. The TV must support Wake-on-LAN.');
    haptic(8);
  } catch { /* toast handled */ }
}

async function sendTvText() {
  const input = $('tvText');
  if (!input || input.disabled) return;
  const text = input.value;
  if (!text) return;
  try {
    await sendAction('tv.text', { text });
    input.value = '';
    toast('Text sent to the TV.');
  } catch { /* toast handled */ }
}

async function sendRawCommand() {
  const input = $('rawCommand');
  if (!input) return;
  const cmd = input.value.trim().toUpperCase();
  if (!/^[A-Z0-9]{3}[A-Z0-9+\-]{0,12}$/.test(cmd)) {
    toast('Use a command like MVL32 or DIM01 (3 letters + value, max 16 characters).', true);
    return;
  }
  try {
    await sendAction('onkyo.raw', { command: cmd });
    input.value = '';
    toast(`Sent ${cmd}.`);
  } catch { /* toast handled */ }
}

/* ------------------------------------------------------------------ */
/* Volume sliders                                                      */
/* ------------------------------------------------------------------ */

function queueVolume(kind, level) {
  const isOnkyo = kind === 'onkyo';
  const send = async () => {
    try {
      await sendAction(isOnkyo ? 'onkyo.volume' : 'onkyo.zone2.volume', { level }, { quiet: true });
      setTimeout(() => {
        if (isOnkyo) onkyoDragging = false; else zone2Dragging = false;
      }, 260);
    } catch {
      if (isOnkyo) onkyoDragging = false; else zone2Dragging = false;
    }
  };
  const key = isOnkyo ? 'lastOnkyoVolSend' : 'lastZone2VolSend';
  const now = performance.now();
  if (now - (queueVolume[key] || 0) > 130) {
    queueVolume[key] = now;
    void send();
  } else {
    const timerKey = isOnkyo ? 'onkyoVolTimer' : 'zone2VolTimer';
    if (queueVolume[timerKey]) clearTimeout(queueVolume[timerKey]);
    queueVolume[timerKey] = setTimeout(() => {
      queueVolume[timerKey] = null;
      queueVolume[key] = performance.now();
      void send();
    }, 140);
  }
}

function initSliders() {
  const slider = $('onkyoSlider');
  slider?.addEventListener('input', () => {
    onkyoDragging = true;
    if ($('onkyoVol')) $('onkyoVol').textContent = slider.value;
    queueVolume('onkyo', Number(slider.value));
  });
  slider?.addEventListener('change', () => {
    onkyoDragging = true;
    queueVolume('onkyo', Number(slider.value));
    haptic(5);
  });

  const zs = $('zone2Slider');
  zs?.addEventListener('input', () => {
    zone2Dragging = true;
    queueVolume('zone2', Number(zs.value));
  });
  zs?.addEventListener('change', () => {
    zone2Dragging = true;
    queueVolume('zone2', Number(zs.value));
    haptic(5);
  });
}

/* ------------------------------------------------------------------ */
/* OLED guard, wake lock, clock                                        */
/* ------------------------------------------------------------------ */

function updateClock() {
  const now = new Date();
  const text = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  if ($('dimClock')) $('dimClock').textContent = text;
}

function activateDim() {
  if (dimmed) return;
  dimmed = true;
  lastDimShift = Date.now();
  const overlay = $('dim');
  overlay.style.setProperty('--dim-opacity', String((state.config?.ui?.dimLevel ?? 75) / 100));
  overlay.classList.add('show');
  overlay.setAttribute('aria-hidden', 'false');
  applyDimShift();
  updateClock();
}

function wakeFromDim() {
  if (!dimmed) return;
  dimmed = false;
  const overlay = $('dim');
  overlay.classList.remove('show');
  overlay.setAttribute('aria-hidden', 'true');
}

function applyDimShift() {
  const clock = $('dimClock');
  if (!clock) return;
  const shifts = [[0, 0], [18, -12], [-16, 14], [12, 18], [-18, -10], [4, 8]];
  const [x, y] = shifts[Math.floor(Date.now() / 60000) % shifts.length];
  clock.style.transform = `translate(${x}px, ${y}px)`;
}

// Very subtle OLED pixel shift: the whole app moves by 1 pixel each minute (2 pixels while dimmed).
let lastPixelShiftKey = '';
const PIXEL_SHIFTS = [[0, 0], [1, 1], [-1, 0], [0, -1], [-1, -1], [1, 0], [0, 1]];
function applyPixelShift(now = new Date(), strong = false) {
  const app = $('app');
  if (!app) return;
  if (state.config?.ui?.pixelShift === false) {
    if (app.style.transform) app.style.transform = '';
    lastPixelShiftKey = '';
    return;
  }
  const minute = Math.floor(now.getTime() / 60000);
  const key = `${minute}:${strong ? 1 : 0}`;
  if (key === lastPixelShiftKey) return;
  lastPixelShiftKey = key;
  const [x, y] = PIXEL_SHIFTS[((minute % PIXEL_SHIFTS.length) + PIXEL_SHIFTS.length) % PIXEL_SHIFTS.length];
  const scale = strong ? 2 : 1;
  app.style.transform = (x || y) ? `translate(${x * scale}px, ${y * scale}px)` : '';
}

function tickIdle() {
  const now = performance.now();
  applyPixelShift(new Date(), dimmed);
  const secs = state.config?.ui?.autoDimSeconds ?? 60;
  if (appUpdateReady && !openSheetName && !modalOpen && !dimmed && activePointerCount === 0 && now - lastActivity > 8000) {
    location.reload();
    return;
  }
  if (secs > 0 && !dimmed && !modalOpen && now - lastActivity > secs * 1000) activateDim();
  if (dimmed) {
    updateClock();
    applyDimShift();
  }
}

let activePointerCount = 0;
const FALLBACK_TV_APPS = FALLBACK_CATALOGS.apps;

function noteActivity() {
  lastActivity = performance.now();
  if (dimmed) wakeFromDim();
  const now = performance.now();
  if (state.config?.ui?.keepAwake && now - lastWakeTry > 1500) {
    lastWakeTry = now;
    syncWakeLock();
  }
}

async function syncWakeLock() {
  if (!('wakeLock' in navigator)) return;
  const want = Boolean(state.config?.ui?.keepAwake) && !document.hidden && !$('app')?.classList.contains('hidden');
  if (want && !keepAwakeLock) {
    try {
      keepAwakeLock = await navigator.wakeLock.request('screen');
      keepAwakeLock.addEventListener('release', () => { keepAwakeLock = null; });
    } catch { keepAwakeLock = null; }
  } else if (!want && keepAwakeLock) {
    try { await keepAwakeLock.release(); } catch { /* ignore */ }
    keepAwakeLock = null;
  }
}

/* Press and hold volume (TV, media remote, Onkyo) to keep raising or lowering. */
const holdRepeat = { timer: null, interval: null, el: null, repeated: false };

function holdRepeatRun(el) {
  const action = el?.dataset?.action;
  const key = el?.dataset?.key;
  if (action === 'tv-key' && ['volup', 'voldown', 'chup', 'chdown'].includes(key)) {
    return () => { if (state.tv?.connected) sendAction('tv.key', { key }, { quiet: true }).catch(() => {}); };
  }
  if (action === 'onkyo-volume-step') {
    return () => { if (state.onkyo?.connected) sendAction('onkyo.volumeStep', { delta: Number(el.dataset.delta) }, { quiet: true }).catch(() => {}); };
  }
  if (action === 'onkyo-zone2-step') {
    return () => {
      if (!state.onkyo?.connected) return;
      const level = (state.onkyo.zone2?.volume ?? 40) + Number(el.dataset.delta);
      sendAction('onkyo.zone2.volume', { level }, { quiet: true }).catch(() => {});
    };
  }
  if (action === 'pc-volume' && el.dataset.direction !== 'mute') {
    return () => { if (state.pc?.ready) sendAction('pc.volume', { direction: el.dataset.direction }, { quiet: true }).catch(() => {}); };
  }
  if (action === 'media-send') {
    const btn = mediaButtonsConfig().find((b) => b.id === el.dataset.id);
    if (!btn) return null;
    if (btn.action === 'pc.volume' && btn.payload?.direction !== 'mute') {
      return () => { if (state.pc?.ready) sendAction('pc.volume', btn.payload || {}, { quiet: true }).catch(() => {}); };
    }
    if (btn.action === 'tv.key' && ['volup', 'voldown'].includes(btn.payload?.key)) {
      return () => { if (state.tv?.connected) sendAction('tv.key', btn.payload || {}, { quiet: true }).catch(() => {}); };
    }
    if (btn.action === 'onkyo.volumeStep' || btn.action === 'onkyo.volume') {
      return () => { if (state.onkyo?.connected) sendAction(btn.action, btn.payload || {}, { quiet: true }).catch(() => {}); };
    }
  }
  return null;
}

function stopHoldRepeat({ keepClickGuard = false } = {}) {
  if (holdRepeat.timer) clearTimeout(holdRepeat.timer);
  if (holdRepeat.interval) clearInterval(holdRepeat.interval);
  holdRepeat.timer = null;
  holdRepeat.interval = null;
  if (!keepClickGuard) {
    holdRepeat.el = null;
    holdRepeat.repeated = false;
  }
}

/** Redraw widgets that changed while a volume button was held. */
function flushWidgetsRender() {
  if (!widgetsRenderPending) return;
  if (holdRepeat.timer || holdRepeat.interval) return;
  widgetsRenderPending = false;
  renderWidgets();
}

function initVolumeHold() {
  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const el = event.target?.closest?.('[data-action]');
    if (!el || el.disabled) return;
    const run = holdRepeatRun(el);
    if (!run) return;
    stopHoldRepeat();
    holdRepeat.el = el;
    holdRepeat.repeated = false;
    holdRepeat.timer = setTimeout(() => {
      holdRepeat.timer = null;
      holdRepeat.repeated = true;
      haptic(6);
      run();
      holdRepeat.interval = setInterval(run, 170);
    }, 420);
  }, { capture: true, passive: true });
  const end = () => { stopHoldRepeat({ keepClickGuard: true }); flushWidgetsRender(); };
  document.addEventListener('pointerup', end, { capture: true, passive: true });
  document.addEventListener('pointercancel', end, { capture: true, passive: true });
  document.addEventListener('lostpointercapture', end, { capture: true, passive: true });
  // A hold already sent its steps: drop the click that comes when the finger lifts.
  document.addEventListener('click', (event) => {
    if (!holdRepeat.repeated || !holdRepeat.el) return;
    if (event.target?.closest?.('[data-action]') !== holdRepeat.el) return;
    event.preventDefault();
    event.stopPropagation();
    holdRepeat.el = null;
    holdRepeat.repeated = false;
    flushWidgetsRender();
  }, true);
  // If the gesture ended without a click (scroll or cancel), clear the guard shortly after.
  document.addEventListener('pointerup', () => {
    const el = holdRepeat.el;
    if (!el || !holdRepeat.repeated) return;
    setTimeout(() => {
      if (holdRepeat.el === el && !holdRepeat.timer && !holdRepeat.interval) {
        holdRepeat.el = null;
        holdRepeat.repeated = false;
      }
      flushWidgetsRender();
    }, 350);
  }, { capture: true, passive: true });
}

function initIdle() {
  document.addEventListener('pointerdown', (event) => {
    noteActivity();
    if (event.pointerType !== 'mouse') activePointerCount += 1;
  }, { capture: true, passive: true });
  document.addEventListener('pointermove', () => { lastActivity = performance.now(); }, { capture: true, passive: true });
  const endPointer = () => { if (activePointerCount > 0) activePointerCount -= 1; };
  document.addEventListener('pointerup', endPointer, { capture: true, passive: true });
  document.addEventListener('pointercancel', endPointer, { capture: true, passive: true });
  document.addEventListener('keydown', noteActivity, { capture: true, passive: true });
  document.addEventListener('wheel', noteActivity, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { syncWakeLock(); registrationUpdate(); }
  });
  // One timer for idle, dim and the clock instead of two.
  setInterval(() => { tickIdle(); updateClock(); }, 1000);
  updateClock();
}

/* ------------------------------------------------------------------ */
/* Service worker + install prompt                                     */
/* ------------------------------------------------------------------ */

let swRegistration = null;
function registrationUpdate() {
  if (swRegistration) swRegistration.update().catch(() => {});
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  swHadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swHadController) {
      appUpdateReady = true;
      renderBanners();
    } else {
      swHadController = true;
    }
  });
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
    swRegistration = reg;
    reg.update().catch(() => {});
    setInterval(() => reg.update().catch(() => {}), 15 * 60 * 1000);
  }).catch(() => {});
}

function setupInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    syncInstallArea();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installStatus = 'Installed. Open RoomDeck from your home screen or app drawer.';
    syncInstallArea();
    toast('RoomDeck installed.');
  });
}

async function promptInstall() {
  if (!deferredInstallPrompt) {
    installStatus = 'Chrome did not offer the install prompt. Use the browser menu: ⋮ → Install app.';
    syncInstallArea();
    return;
  }
  const prompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  prompt.prompt();
  try {
    const choice = await prompt.userChoice;
    installStatus = choice?.outcome === 'accepted' ? 'Installing RoomDeck…' : 'Install was dismissed. You can install later from the Chrome menu.';
  } catch {
    installStatus = 'Install was dismissed.';
  }
  syncInstallArea();
}

/* ------------------------------------------------------------------ */
/* Click delegation                                                    */
/* ------------------------------------------------------------------ */

async function handleActionClick(target) {
  const action = target.dataset.action;
  if (!action) return;
  switch (action) {
    case 'tab': setTab(target.dataset.tab); break;
    case 'open-sheet': openSheet(target.dataset.sheet); break;
    case 'open-widgets': openSheet('widgets', { tab: target.dataset.tab || currentTab }); break;
    case 'widgets-tab':
      widgetsSheetTab = ['pc', 'tv', 'onkyo'].includes(target.dataset.tab) ? target.dataset.tab : 'pc';
      openSheet('widgets', { tab: widgetsSheetTab });
      break;
    case 'close-sheet': closeSheet(); break;
    case 'reload-app': location.reload(); break;
    case 'reconnect':
      retries = 0;
      if (NATIVE_APP && !bridgeBase) {
        toast('Looking for your PC on Wi-Fi…');
        discoverBridge().then((found) => {
          if (found) {
            bridgeBase = found;
            try { localStorage.setItem(BRIDGE_KEY, found); } catch { /* ignore */ }
            bootAfterBridge();
          } else toast('No PC found yet. Check Wi-Fi and that RoomDeck is open on the PC.', true);
        }).catch(() => {});
        break;
      }
      connectWS();
      break;

    case 'pc-click': {
      if (!state.pc?.ready) { toast(state.pc?.lastError || 'PC helper is not ready yet.', true); break; }
      haptic(7);
      sendAction('pc.click', { button: target.dataset.button || 'left', click: 'click' }).catch(() => {});
      break;
    }
    case 'pc-drag': await toggleDrag(); break;
    case 'kb-mod':
      toggleMod(target.dataset.mod);
      break;
    case 'kb-key':
      await sendKbKey(target.dataset.key);
      break;
    case 'kb-combo':
      haptic(6);
      sendAction('pc.key', { keys: target.dataset.combo }).catch(() => {});
      break;
    case 'kb-send': await sendKbText(); break;
    case 'media-send': {
      const btn = mediaButtonsConfig().find((b) => b.id === target.dataset.id);
      if (!btn) break;
      haptic(6);
      sendAction(btn.action, btn.payload || {}).catch(() => {});
      break;
    }
    case 'media-cfg-size':
      haptic(5);
      sendAction('config.save', { patch: { ui: { mediaSize: target.dataset.size || 'medium' } } }).then(() => {
        if (openSheetName === 'media-config') openSheet('media-config');
      }).catch(() => {});
      break;
    case 'layout-reset':
      haptic(5);
      sendAction('config.save', { patch: { ui: { buttonLayout: { columns: null, height: null, gap: null } } } }).then(() => {
        if (openSheetName === 'media-config') openSheet('media-config');
        else if (openSheetName === 'widgets') openSheet('widgets', { tab: widgetsSheetTab });
      }).catch(() => {});
      break;
    case 'widget-sizes-reset':
      haptic(5);
      sendAction('config.save', { patch: { ui: { widgetSizes: { status: 100, routines: 100, media: 100, onkyo: 100 } } } }).then(() => {
        if (openSheetName === 'widgets') openSheet('widgets', { tab: widgetsSheetTab });
      }).catch(() => {});
      break;
    case 'media-cfg-remove': {
      const buttons = mediaButtonsConfig().filter((b) => b.id !== target.dataset.id);
      haptic(5);
      saveMediaButtons(buttons);
      break;
    }
    case 'media-cfg-move': {
      const buttons = mediaButtonsConfig().slice();
      const i = buttons.findIndex((b) => b.id === target.dataset.id);
      const j = i + (target.dataset.dir === 'up' ? -1 : 1);
      if (i < 0 || j < 0 || j >= buttons.length) break;
      [buttons[i], buttons[j]] = [buttons[j], buttons[i]];
      haptic(5);
      saveMediaButtons(buttons);
      break;
    }
    case 'media-cfg-add': {
      const label = $('mediaBtnLabel')?.value.trim();
      if (!label) { toast('Type a label for the button.', true); break; }
      try {
        const preset = parseMediaPreset($('mediaBtnPreset')?.value, $('mediaBtnKey')?.value);
        const buttons = [...mediaButtonsConfig(), { id: `b${Date.now().toString(36)}`, label: label.slice(0, 16), ...preset }];
        haptic(7);
        saveMediaButtons(buttons);
        toast('Media button added.');
      } catch (e) { toast(e.message || 'Could not add the button.', true); }
      break;
    }
    case 'media-cfg-reset':
      haptic(5);
      saveMediaButtons(DEFAULT_MEDIA_BUTTONS.map((b) => ({ ...b, payload: { ...b.payload } })));
      toast('Media buttons reset.');
      break;
    case 'pc-media':
      haptic(6);
      sendAction('pc.media', { media: target.dataset.media }).catch(() => {});
      break;
    case 'pc-volume':
      haptic(6);
      sendAction('pc.volume', { direction: target.dataset.direction }).catch(() => {});
      break;
    case 'pc-key':
      haptic(6);
      sendAction('pc.key', { keys: target.dataset.key }).catch(() => {});
      break;
    case 'pc-launch':
      sendAction('pc.launch', { preset: target.dataset.preset }).then(() => { haptic(7); toast('Opening on the PC…'); }).catch(() => {});
      break;
    case 'app-add': {
      const name = $('appName')?.value.trim();
      const targetPath = $('appTarget')?.value.trim();
      const args = $('appArgs')?.value.trim() || '';
      if (!name || !targetPath) { toast('Enter a name and a program or link.', true); break; }
      const apps = [...(state.config?.devices?.pc?.apps || []), { id: `app${Date.now().toString(36)}`, name, target: targetPath, args }];
      sendAction('config.save', { patch: { pc: { apps } } }, { timeout: 12000 }).then(() => {
        toast(`${name} added.`);
        haptic(7);
        if (openSheetName === 'windows') openSheet('windows');
      }).catch(() => {});
      break;
    }
    case 'app-remove': {
      const apps = (state.config?.devices?.pc?.apps || []).filter((a) => a.id !== target.dataset.id);
      sendAction('config.save', { patch: { pc: { apps } } }).then(() => {
        toast('App removed.');
        if (openSheetName === 'windows') openSheet('windows');
      }).catch(() => {});
      break;
    }
    case 'onkyo-reconnect':
      sendAction('onkyo.reconnect').then(() => toast(state.onkyo?.configured ? 'Reconnecting to the receiver… looking for a new IP if it changed.' : 'Set the receiver IP address first.')).catch(() => {});
      break;
    case 'pc-wake': await wakePc(); break;
    case 'pc-wake-mac': {
      const mac = $('pcWakeMac')?.value.trim() || '';
      if (!mac) { toast('Type the PC MAC address first.', true); break; }
      try {
        await sendAction('config.save', { patch: { pc: { mac } } });
        toast('PC MAC address saved.');
        haptic(7);
        openSheet('pc-power');
      } catch (e) { toast(e?.message || 'Could not save the MAC address.', true); }
      break;
    }
    case 'open-url': await openUrlFromSheet(); break;
    case 'pc-windows': await loadWindows(); break;
    case 'pc-window':
      sendAction('pc.window', { title: target.dataset.title }).then(() => toast('Switched window.')).catch(() => {});
      break;
    case 'pc-power': {
      const power = target.dataset.power;
      if (power === 'shutdown' || power === 'restart') {
        const yes = await confirmModal(power === 'shutdown' ? 'Shut down the PC?' : 'Restart the PC?', 'The PC will close its apps and ' + (power === 'shutdown' ? 'turn off' : 'restart') + ' in 6 seconds. You can press Cancel shutdown in that time.', power === 'shutdown' ? 'Shut down' : 'Restart');
        if (!yes) break;
      }
      sendAction('pc.power', { power }).then(() => {
        if (power === 'shutdown' || power === 'restart') toast(`${power === 'shutdown' ? 'Shutdown' : 'Restart'} scheduled. Use Cancel shutdown to stop it.`);
        else if (power === 'sleep') toast('PC is going to sleep.');
        else if (power === 'lock') toast('PC locked.');
      }).catch(() => {});
      break;
    }

    case 'tv-key': {
      if (!state.tv?.connected) {
        toast(state.tv?.configured ? 'TV is not connected. Use Wake TV or check Settings.' : 'Set the TV IP address in Settings first.', true);
        break;
      }
      haptic(6);
      sendAction('tv.key', { key: target.dataset.key }).catch(() => {});
      break;
    }
    case 'tv-power': await tvPower(); break;
    case 'tv-reconnect':
      sendAction('tv.reconnect').then(() => toast(state.tv?.configured ? 'Reconnecting to the TV… looking for a new IP if it changed.' : 'Set the TV IP address first.')).catch(() => {});
      break;
    case 'tv-app':
      if (!state.tv?.connected || state.tv?.activeProtocol !== 'tizen') { toast('Direct app launch needs a connected Tizen TV.', true); break; }
      sendAction('tv.app', { appId: target.dataset.appId }).then(() => { haptic(7); toast(`Opening ${target.textContent.trim()}…`); }).catch(() => {});
      break;
    case 'tv-text': await sendTvText(); break;

    case 'onkyo-power':
      if (!state.onkyo?.connected) { toast('The receiver is not connected. Check its IP and Network Standby.', true); break; }
      sendAction('onkyo.power', { on: state.onkyo.power !== true }).then(() => haptic(8)).catch(() => {});
      break;
    case 'onkyo-volume-step':
      if (!state.onkyo?.connected) { toast('The receiver is not connected.', true); break; }
      sendAction('onkyo.volumeStep', { delta: Number(target.dataset.delta) }).catch(() => {});
      break;
    case 'onkyo-mute':
      if (!state.onkyo?.connected) { toast('The receiver is not connected.', true); break; }
      sendAction('onkyo.mute', {}).catch(() => {});
      break;
    case 'onkyo-refresh':
      sendAction('onkyo.refresh').then(() => toast('Receiver state refreshed.')).catch(() => {});
      break;
    case 'onkyo-input':
      sendAction('onkyo.input', { code: target.dataset.code }).catch(() => {});
      break;
    case 'onkyo-mode':
      sendAction('onkyo.mode', { code: target.dataset.code }).catch(() => {});
      break;
    case 'onkyo-mode-step':
      sendAction('onkyo.modeStep', { direction: target.dataset.direction }).catch(() => {});
      break;
    case 'onkyo-key':
      if (!state.onkyo?.connected) { toast('The receiver is not connected.', true); break; }
      haptic(6);
      sendAction('onkyo.key', { key: target.dataset.key }).catch(() => {});
      break;
    case 'onkyo-zone2-power':
      if (!state.onkyo?.connected) { toast('The receiver is not connected.', true); break; }
      sendAction('onkyo.zone2.power', { on: state.onkyo.zone2?.power !== true }).catch(() => {});
      break;
    case 'onkyo-zone2-step':
      if (!state.onkyo?.connected) { toast('The receiver is not connected.', true); break; }
      sendAction('onkyo.zone2.volume', { level: (state.onkyo.zone2?.volume ?? 40) + Number(target.dataset.delta) }).catch(() => {});
      break;
    case 'onkyo-zone2-mute':
      if (!state.onkyo?.connected) { toast('The receiver is not connected.', true); break; }
      sendAction('onkyo.zone2.mute', {}).catch(() => {});
      break;
    case 'onkyo-zone2-input':
      sendAction('onkyo.zone2.input', { code: target.dataset.code }).catch(() => {});
      break;
    case 'onkyo-raw-fill': {
      const input = $('rawCommand');
      if (input) input.value = target.dataset.cmd || '';
      break;
    }
    case 'onkyo-raw-send': await sendRawCommand(); break;

    case 'discover-start':
      sendAction('discover.start').then(() => toast('Searching the local network…')).catch(() => {});
      break;
    case 'auto-find-devices':
      sendAction('discover.auto', {}, { timeout: 20000 }).then((res) => {
        const dev = res?.config?.devices || {};
        const found = [dev.tv?.host ? `TV ${dev.tv.host}` : '', dev.onkyo?.host ? `Onkyo ${dev.onkyo.host}` : ''].filter(Boolean);
        toast(found.length ? `Found ${found.join(' and ')}. Connecting…` : 'No TV or Onkyo found yet. Check they are on the same Wi-Fi.');
      }).catch(() => {});
      break;
    case 'find-bridge':
      closeSheet();
      showBridge('Looking for your PC on this Wi-Fi…');
      searchBridgeAgain();
      break;
    case 'discovery-use': useDiscoveryResult(target); break;
    case 'settings-save': await saveSettings(); break;

    case 'set-design': {
      const design = target.dataset.design || 'classic';
      document.body.dataset.design = design;
      document.querySelectorAll('.design-card').forEach((c) => c.classList.toggle('is-active', c.dataset.design === design));
      sendAction('config.save', { patch: { ui: { design } } }).then(() => { toast('Design saved.'); haptic(6); }).catch(() => {});
      break;
    }
    case 'widget-move': {
      const id = target.dataset.id;
      const dir = target.dataset.dir === 'up' ? -1 : 1;
      const tab = widgetsSheetTab;
      const order = widgetOrder(tab);
      const i = order.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= order.length) break;
      [order[i], order[j]] = [order[j], order[i]];
      const widgetOrderByTab = { ...(state.config?.ui?.widgetOrderByTab || {}), [tab]: order };
      sendAction('config.save', { patch: { ui: { widgetOrderByTab } } }).then(() => {
        if (openSheetName === 'widgets') openSheet('widgets', { tab });
        haptic(6);
      }).catch(() => {});
      break;
    }
    case 'onkyo-input-step': {
      if (!state.onkyo?.connected) { toast('The receiver is not connected.', true); break; }
      const inputs = state.catalogs?.inputs || FALLBACK_CATALOGS.inputs;
      if (!inputs.length) break;
      const cur = inputs.findIndex((x) => x.code === state.onkyo.input);
      const step = target.dataset.direction === 'down' ? -1 : 1;
      const next = inputs[(cur < 0 ? 0 : cur + step + inputs.length * 4) % inputs.length];
      sendAction('onkyo.input', { code: next.code }).then(() => { haptic(5); toast(`Input: ${next.label}`); }).catch(() => {});
      break;
    }
    case 'tv-search': {
      if (!state.tv?.connected) { toast(state.tv?.configured ? 'TV is not connected. Use Wake TV or check Settings.' : 'Set the TV IP address in Settings first.', true); break; }
      haptic(6);
      sendAction('tv.key', { key: 'search' }).then(() => toast('Search key sent to the TV. Type with TV Apps & typing.'));
      break;
    }
    case 'checklist-hide':
      sendAction('config.save', { patch: { ui: { checklistDone: true } } }, { quiet: true }).catch(() => {});
      break;
    case 'checklist-show':
      sendAction('config.save', { patch: { ui: { checklistDone: false } } }, { quiet: true }).then(() => { closeSheet(); toast('Checklist is back on the Remote Mouse tab.'); }).catch(() => {});
      break;
    case 'routine-run': {
      haptic(8);
      sendAction('routine.run', { routineId: target.dataset.id }, { timeout: 60000 }).then((res) => {
        if (!res) return;
        const errs = Array.isArray(res.errors) ? res.errors : [];
        if (errs.length) toast(`Routine ran ${res.ran}/${res.total}. ${errs[0]}`, true);
        else toast(`Routine ran (${res.ran} step${res.ran === 1 ? '' : 's'}).`);
      }).catch(() => {});
      break;
    }
    case 'routine-new':
      routineDraft = { id: '', name: '', steps: [], schedule: { enabled: false, time: '07:00', days: [0, 1, 2, 3, 4, 5, 6] } };
      rerenderRoutinesSheet();
      break;
    case 'routine-suggest': {
      const preset = SUGGESTED_ROUTINES[Number(target.dataset.index)];
      if (!preset) break;
      const routine = { id: '', name: preset.name, steps: preset.steps.map((s) => ({ ...s, payload: { ...s.payload } })), schedule: { enabled: false, time: '07:00', days: [0, 1, 2, 3, 4, 5, 6] } };
      sendAction('routine.save', { routine }, { timeout: 12000 }).then(() => {
        haptic(8);
        toast(`${preset.name} routine added.`);
        rerenderRoutinesSheet();
      }).catch(() => {});
      break;
    }
    case 'routine-edit': {
      const r = (state.config?.routines || []).find((x) => x.id === target.dataset.id);
      if (!r) break;
      routineDraft = clone(r);
      rerenderRoutinesSheet();
      break;
    }
    case 'routine-cancel':
      routineDraft = null;
      rerenderRoutinesSheet();
      break;
    case 'routine-step-add': {
      const preset = ROUTINE_STEPS[Number($('routineStepSelect')?.value || 0)];
      if (!preset || !routineDraft) break;
      routineDraft = readRoutineForm();
      routineDraft.steps = [...(routineDraft.steps || []), { action: preset[1], payload: { ...preset[2] }, delayMs: 600 }];
      rerenderRoutinesSheet();
      haptic(5);
      break;
    }
    case 'routine-step-remove': {
      if (!routineDraft) break;
      routineDraft = readRoutineForm();
      routineDraft.steps = (routineDraft.steps || []).filter((_, i) => i !== Number(target.dataset.index));
      rerenderRoutinesSheet();
      break;
    }
    case 'routine-day': {
      if (!routineDraft) break;
      routineDraft = readRoutineForm();
      const d = Number(target.dataset.day);
      const days = new Set(routineDraft.schedule.days || []);
      if (days.has(d)) days.delete(d); else days.add(d);
      routineDraft.schedule.days = [...days].sort();
      rerenderRoutinesSheet();
      break;
    }
    case 'routine-save': {
      const draft = readRoutineForm();
      if (!draft) break;
      if (!draft.name) { toast('Give the routine a name.', true); break; }
      if (!draft.steps?.length) { toast('Add at least one step.', true); break; }
      sendAction('routine.save', { routine: draft }, { timeout: 12000 }).then(() => {
        routineDraft = null;
        haptic(8);
        toast('Routine saved.');
        rerenderRoutinesSheet();
      }).catch(() => {});
      break;
    }
    case 'routine-delete': {
      const id = target.dataset.id;
      if (!id) break;
      const yes = await confirmModal('Delete routine?', 'This removes the routine and its schedule.', 'Delete');
      if (!yes) break;
      sendAction('routine.delete', { routineId: id }).then(() => {
        routineDraft = null;
        toast('Routine deleted.');
        rerenderRoutinesSheet();
      }).catch(() => {});
      break;
    }
    case 'backup-copy':
      sendAction('config.backup').then(async (res) => {
        const text = JSON.stringify(res?.backup ?? {}, null, 2);
        const box = $('backupBox');
        if (box) box.value = text;
        try { await navigator.clipboard.writeText(text); toast('Backup copied. Keep it safe.'); }
        catch { toast('Backup is in the text box. Select and copy it.'); }
      }).catch(() => {});
      break;
    case 'backup-restore': {
      const raw = $('backupBox')?.value.trim();
      if (!raw) { toast('Paste a backup in the box first.', true); break; }
      let parsed;
      try { parsed = JSON.parse(raw); } catch { toast('That is not valid backup text.', true); break; }
      const yes = await confirmModal('Restore settings?', 'This replaces device addresses, design, widgets and routines with the backup.', 'Restore');
      if (!yes) break;
      sendAction('config.restore', { backup: parsed }, { timeout: 15000 }).then(() => { toast('Settings restored.'); closeSheet(); }).catch(() => {});
      break;
    }

    case 'install-app': await promptInstall(); break;
    case 'dim-now':
      closeSheet();
      lastActivity = performance.now() - 999999;
      activateDim();
      break;
    case 'forget-phone': forgetPhone(); break;
    case 'change-bridge':
      try { ws?.close(); } catch { /* ignore */ }
      ws = null;
      bridgeBase = '';
      try { localStorage.removeItem(BRIDGE_KEY); } catch { /* ignore */ }
      clearToken();
      closeSheet();
      showBridge();
      if (bridgePlugin()) searchBridgeAgain();
      break;

    case 'update-check':
      sendAction('update.check', {}, { timeout: 15000 }).then(() => toast('Update check finished.')).catch(() => {});
      if (apkUpdatePlugin()) checkAndroidUpdate({ silent: false, autoInstall: false });
      break;
    case 'apk-update': await installAndroidUpdate(); break;
    case 'update-apply': {
      const yes = await confirmModal('Install bridge update?', `RoomDeck will pull version ${state.update?.latest || ''} and restart the bridge. The phone reconnects automatically if the bridge is launched from start.bat.`, 'Install & restart');
      if (!yes) break;
      sendAction('update.apply', {}, { timeout: 45000 }).then(() => toast('Update installed. Restarting the bridge…')).catch(() => {});
      break;
    }
    case 'open-release': {
      const url = safeUrl(state.update?.url);
      if (url) window.open(url, '_blank', 'noopener');
      else toast('No release page link is available.', true);
      break;
    }

    case 'logs-refresh':
      sendAction('logs.get', {}, { quiet: true }).then((data) => {
        if (Array.isArray(data?.entries)) { logEntries = data.entries.slice().reverse(); renderLogsBody(); }
      }).catch(() => {});
      break;
    case 'logs-clear':
      unreadLogs = 0; renderLogBadge();
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

async function boot() {
  initTouchpad();
  initWidgetDrag();
  initSliders();
  initIdle();
  initVolumeHold();
  if (!NATIVE_APP && !DESKTOP_APP) registerServiceWorker();
  setupInstallPrompt();

  document.addEventListener('click', (event) => {
    const target = event.target.closest?.('[data-action]');
    if (!target) return;
    // Disabled buttons do not dispatch clicks; keep them from running actions when styled manually.
    if (target.disabled) return;
    handleActionClick(target).catch((err) => toast(err?.message || 'Action failed.', true));
  });
  $('sheetBody')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.id === 'kbText') {
      event.preventDefault();
      sendKbText();
    } else if (event.key === 'Enter' && event.target.id === 'urlInput') {
      event.preventDefault();
      openUrlFromSheet();
    } else if (event.key === 'Enter' && (event.target.id === 'tvText' || event.target.id === 'rawCommand')) {
      event.preventDefault();
      if (event.target.id === 'tvText') sendTvText(); else sendRawCommand();
    }
  });
  $('pairForm')?.addEventListener('submit', submitPair);
  $('bridgeForm')?.addEventListener('submit', submitBridge);
  $('bridgeSearch')?.addEventListener('click', () => { searchBridgeAgain(); });
  if (window.Capacitor?.Plugins?.QrScan) {
    $('bridgeQr')?.classList.remove('hidden');
    $('pairQr')?.classList.remove('hidden');
    $('bridgeQr')?.addEventListener('click', () => { scanQrConnect(); });
    $('pairQr')?.addEventListener('click', () => { scanQrConnect(); });
  }
  if (window.Capacitor?.Plugins?.AppUpdate) {
    $('bridgeUpdate')?.classList.remove('hidden');
    $('pairUpdate')?.classList.remove('hidden');
    $('bridgeUpdate')?.addEventListener('click', () => { updateAndroidApp(); });
    $('pairUpdate')?.addEventListener('click', () => { updateAndroidApp(); });
    lastApkCheck = 0;
    setTimeout(() => { checkAndroidUpdate({ autoInstall: true }).catch(() => {}); }, 900);
    setInterval(() => checkAndroidUpdate({ autoInstall: true }), 6 * 60 * 60 * 1000);
  }
  const wakeReconnect = () => {
    if (!DESKTOP_APP && !token) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    retries = 0;
    connectWS();
  };
  window.addEventListener('online', wakeReconnect);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    wakeReconnect();
    if (apkUpdatePlugin()) {
      if (apkUpdate && apkInstallStage === 'permission' && !apkInstalling) {
        // Back from the "allow app installs" screen: continue the update by itself.
        setTimeout(() => { if (apkUpdate && !apkInstalling) installAndroidUpdate({ auto: true }).catch(() => {}); }, 700);
      } else if (!apkInstalling && Date.now() - lastApkCheck > 30 * 60 * 1000) {
        checkAndroidUpdate({ autoInstall: true }).catch(() => {});
      }
    }
    for (const id of ['bridgeUpdate', 'pairUpdate']) {
      const btn = $(id);
      if (btn && btn.textContent === 'Finish installing…') btn.textContent = 'Update app';
    }
  });
  $('pairCode')?.addEventListener('input', () => {
    const input = $('pairCode');
    input.value = input.value.replace(/\D/g, '').slice(0, 6);
    $('pairError')?.classList.add('hidden');
  });
  $('sheetBackdrop')?.addEventListener('click', (event) => {
    if (event.target === $('sheetBackdrop')) closeSheet();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!$('modalBackdrop')?.classList.contains('hidden')) { $('modalCancel')?.click(); return; }
      if (openSheetName) closeSheet();
    }
  });
  window.addEventListener('popstate', () => {
    if (!$('modalBackdrop')?.classList.contains('hidden')) { $('modalCancel')?.click(); return; }
    if (openSheetName) closeSheet();
  });
  window.addEventListener('pagehide', () => {
    if (dragLock && ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ action: 'pc.click', button: 'left', click: 'up' })); } catch { /* ignore */ }
    }
  });
  window.addEventListener('beforeunload', () => {
    if (dragLock && ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ action: 'pc.click', button: 'left', click: 'up' })); } catch { /* ignore */ }
    }
  });

  await bootAfterBridge();
}

boot().catch((err) => {
  console.error(err);
  showBoot();
  const bootEl = $('boot');
  if (bootEl) bootEl.querySelector('span').textContent = `Could not start: ${err.message}`;
});
