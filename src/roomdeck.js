import { EventEmitter } from 'node:events';
import {
  applyConfigPatch, backupToPatch, cleanMac, cleanRoutines, publicConfig, saveConfig, readVersion
} from './config.js';
import { OnkyoClient, INPUTS, ZONE2_INPUTS, LISTENING_MODES } from './onkyo.js';
import { SamsungController, TV_KEYS, TIZEN_APPS, sendWakeOnLan } from './samsung.js';
import { PC_LAUNCHERS, PcController } from './pc.js';
import { TokenStore } from './store.js';
import { discoverDevices } from './discovery.js';
import { firstContinueWatching, buildStremioLink } from './stremio.js';
import { DEFAULT_FEED_URL } from './updater.js';

export const maxMessageBytes = 48 * 1024;

const UPDATE_PLACEHOLDER = {
  current: '0.0.0', latest: '0.0.0', available: false, url: '', notes: '', publishedAt: null,
  checkedAt: null, error: null, configured: false, source: '', canApply: false, applying: false,
  appliedVersion: null, note: ''
};

/** Static lists sent with every state snapshot; built once, never per message. */
const CATALOGS = {
  inputs: INPUTS,
  zone2Inputs: ZONE2_INPUTS,
  listeningModes: LISTENING_MODES,
  apps: TIZEN_APPS,
  launchers: Object.fromEntries(Object.entries(PC_LAUNCHERS).map(([key, value]) => [key, value.label])),
  tvKeyNames: Object.keys(TV_KEYS)
};

export class RoomDeck extends EventEmitter {
  constructor({
    cfg, dataDir, logger, version = readVersion(), components = {}, updater = null,
    discoveryFn = discoverDevices, restart = null, autoApplyIdleMs = 4000, now = () => Date.now()
  }) {
    super();
    this.cfg = cfg;
    this.dataDir = dataDir;
    this.logger = logger;
    this.version = version;
    this.updater = updater;
    this.discoveryFn = discoveryFn;
    this.restartCallback = restart;
    this.autoApplyIdleMs = autoApplyIdleMs;
    this.now = now;

    const tokenStore = components.tokenStore || new TokenStore({ logger });
    this.tokenStore = tokenStore;
    this.pc = components.pc || new PcController({ logger });
    this.tv = components.tv || new SamsungController({
      host: cfg.devices.tv.host,
      protocol: cfg.devices.tv.protocol,
      port: cfg.devices.tv.port,
      mac: cfg.devices.tv.mac,
      tokenStore,
      logger
    });
    this.onkyo = components.onkyo || new OnkyoClient({
      host: cfg.devices.onkyo.host,
      port: cfg.devices.onkyo.port,
      volumeMax: cfg.devices.onkyo.volumeMax,
      logger
    });

    this.clients = new Map();
    this.clientSeq = 0;
    this.discovery = { running: false, results: [], error: null, scannedAt: null };
    this.broadcastTimer = null;
    this.autoApplyTimer = null;
    this.restartTimer = null;
    this.restarting = false;
    this.autoApplyTried = false;
    this.started = false;
    this.subscriptions = [];
    this.autoConfiguring = false;
    this.autoFindTimer = null;
    this.scheduleTimer = null;
    this.scheduleRuns = new Set();
    this.pcTextFocus = false;
    this.focusTimer = null;
    this.focusBusy = false;
    // Injected mock devices (tests) skip the automatic LAN search.
    this.autoDiscoverDevices = !(components.tv || components.onkyo);
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.pc?.start?.();
    this.tv.start?.();
    this.onkyo.start?.();
    const forward = (component) => {
      if (!component || typeof component.on !== 'function') return;
      const onState = () => this.scheduleBroadcast();
      component.on('state', onState);
      this.subscriptions.push(() => component.off?.('state', onState));
    };
    forward(this.pc);
    forward(this.tv);
    forward(this.onkyo);
    if (this.updater) {
      const onUpdate = () => {
        this.scheduleBroadcast();
        this._maybeAutoApply();
      };
      this.updater.on('state', onUpdate);
      this.subscriptions.push(() => this.updater.off?.('state', onUpdate));
      this.updater.start();
    }
    if (this.logger) {
      const onEntry = (entry) => this._sendAll({ type: 'log', entry });
      this.logger.on('entry', onEntry);
      this.subscriptions.push(() => this.logger.off?.('entry', onEntry));
    }
    this.logger?.log('info', 'bridge', `RoomDeck ${this.version} bridge started.`);
    this._startScheduler();
    if (this.pc && typeof this.pc.textFocus === 'function') {
      this.focusTimer = setInterval(() => { this._pollTextFocus(); }, 600);
      this.focusTimer.unref?.();
    }
    if (this.autoDiscoverDevices && this.cfg.devices.autoFind !== false) {
      const missing = !this.cfg.devices.tv.host || !this.cfg.devices.onkyo.host;
      if (missing) this.autoConfigureDevices().then(() => this._scheduleAutoFind()).catch(() => {});
      else this._scheduleAutoFind();
    }
  }

  /** Check routine schedules once a minute. Runs each scheduled routine at most once per minute. */
  _startScheduler() {
    if (this.scheduleTimer) return;
    this.scheduleTimer = setInterval(() => {
      try { this._tickSchedules(); } catch { /* keep the bridge alive */ }
    }, 20000);
    this.scheduleTimer.unref?.();
  }

  _tickSchedules() {
    if (!this.started) return;
    const now = new Date(this.now());
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const day = now.getDay();
    const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    for (const routine of this.cfg.routines || []) {
      const s = routine.schedule;
      if (!s?.enabled || s.time !== hhmm) continue;
      if (Array.isArray(s.days) && s.days.length && !s.days.includes(day)) continue;
      const key = `${routine.id}:${dateKey}:${hhmm}`;
      if (this.scheduleRuns.has(key)) continue;
      this.scheduleRuns.add(key);
      if (this.scheduleRuns.size > 200) this.scheduleRuns = new Set([...this.scheduleRuns].slice(-100));
      this._runRoutine(routine, 'schedule').catch(() => {});
    }
  }

  async _runRoutine(routine, source = 'manual') {
    if (!routine) throw new Error('Routine not found.');
    const steps = Array.isArray(routine.steps) ? routine.steps : [];
    if (!steps.length) throw new Error('This routine has no steps yet.');
    let ran = 0;
    const errors = [];
    for (const step of steps) {
      if (step.delayMs > 0) {
        await new Promise((resolve) => {
          const t = setTimeout(resolve, Math.min(step.delayMs, 5000));
          t.unref?.();
        });
      }
      try {
        await this.handleAction(step.action, step.payload || {});
        ran += 1;
      } catch (err) {
        errors.push(`${step.action}: ${err?.message || err}`);
      }
    }
    this.logger?.log(errors.length ? 'warn' : 'info', 'routine',
      `Routine "${routine.name}" (${source}) ran ${ran}/${steps.length} step(s).${errors.length ? ` ${errors[0]}` : ''}`);
    return { ran, total: steps.length, errors };
  }

  /**
   * Keep a watch on the TV and receiver. Every 90 s, if one is missing or stopped
   * answering, search the local network again. If it moved to a new IP (DHCP),
   * save the new address and reconnect without asking the user.
   */
  _scheduleAutoFind() {
    if (!this.started || !this.autoDiscoverDevices || this.cfg.devices.autoFind === false) return;
    if (this.autoFindTimer) return;
    this.autoFindTimer = setTimeout(async () => {
      this.autoFindTimer = null;
      if (!this.started || this.cfg.devices.autoFind === false) return;
      const tvMissing = !this.cfg.devices.tv.host;
      const onkyoMissing = !this.cfg.devices.onkyo.host;
      const tvDown = !tvMissing && this.tv.snapshot?.()?.connected !== true;
      const onkyoDown = !onkyoMissing && this.onkyo.snapshot?.()?.connected !== true;
      if (tvMissing || onkyoMissing || tvDown || onkyoDown) {
        await this.autoConfigureDevices({ heal: true }).catch(() => {});
      }
      this._scheduleAutoFind();
    }, 90000);
    this.autoFindTimer.unref?.();
  }

  /**
   * Fill a missing TV / Onkyo address, or (heal / force) update an address that
   * stopped answering because the device got a new IP from the router.
   * Saves the result and reconnects the device.
   */
  async autoConfigureDevices({ force = false, heal = false } = {}) {
    if (this.autoConfiguring) return;
    if (!force && this.cfg.devices.autoFind === false) return;
    const search = force || heal;
    const tvMissing = !this.cfg.devices.tv.host;
    const onkyoMissing = !this.cfg.devices.onkyo.host;
    const tvConnected = this.tv.snapshot?.()?.connected === true;
    const onkyoConnected = this.onkyo.snapshot?.()?.connected === true;
    const wantTv = tvMissing || (search && !tvConnected);
    const wantOnkyo = onkyoMissing || (search && !onkyoConnected);
    if (!wantTv && !wantOnkyo) return;
    this.autoConfiguring = true;
    try {
      const types = [];
      if (wantTv) types.push('tv');
      if (wantOnkyo) types.push('onkyo');
      const results = await this.discoveryFn({ types });
      const oldCfg = this.cfg;
      const next = structuredClone(this.cfg);
      // Prefer a device at the saved address so another TV in the house is never picked by mistake.
      const pick = (type, host) => {
        const list = results.filter((r) => r.type === type);
        return list.find((r) => r.host === host) || list[0] || null;
      };
      const foundTv = wantTv ? pick('tv', next.devices.tv.host) : null;
      const foundOnkyo = wantOnkyo ? pick('onkyo', next.devices.onkyo.host) : null;
      let tvChanged = false;
      let onkyoChanged = false;
      if (foundTv) {
        const protocol = foundTv.protocol || 'auto';
        const port = foundTv.port || null;
        const cur = next.devices.tv;
        if (cur.host !== foundTv.host || (cur.host === foundTv.host && (cur.protocol !== protocol || cur.port !== port))) {
          cur.host = foundTv.host;
          cur.protocol = protocol;
          cur.port = port;
          tvChanged = true;
        }
      }
      if (foundOnkyo) {
        const cur = next.devices.onkyo;
        const port = foundOnkyo.port || cur.port || 60128;
        if (cur.host !== foundOnkyo.host || (cur.host === foundOnkyo.host && cur.port !== port)) {
          cur.host = foundOnkyo.host;
          cur.port = port;
          onkyoChanged = true;
        }
      }
      if (tvChanged || onkyoChanged) {
        this.cfg = next;
        saveConfig(next, this.dataDir);
        await this._applyConfig(oldCfg, next);
        const parts = [];
        if (tvChanged) parts.push(`TV ${next.devices.tv.host}`);
        if (onkyoChanged) parts.push(`Onkyo ${next.devices.onkyo.host}`);
        const message = tvMissing || onkyoMissing
          ? `Found ${parts.join(' and ')} on the local network. Saved and connecting.`
          : `New address found: ${parts.join(' and ')}. Saved the new address and reconnecting.`;
        this.logger?.log('info', 'discovery', message);
        this.broadcastState();
      } else if (tvMissing || onkyoMissing) {
        this.logger?.log('info', 'discovery', 'No TV or Onkyo found on the local network yet.');
      }
    } catch (err) {
      this.logger?.log('warn', 'discovery', `Automatic device search failed: ${err?.message || err}`);
    } finally {
      this.autoConfiguring = false;
    }
  }

  stop() {
    this.started = false;
    for (const off of this.subscriptions) {
      try { off(); } catch { /* ignore */ }
    }
    this.subscriptions = [];
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    if (this.autoApplyTimer) clearTimeout(this.autoApplyTimer);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.autoFindTimer) clearTimeout(this.autoFindTimer);
    this.autoFindTimer = null;
    if (this.scheduleTimer) clearInterval(this.scheduleTimer);
    this.scheduleTimer = null;
    if (this.focusTimer) clearInterval(this.focusTimer);
    this.focusTimer = null;
    this.pcTextFocus = false;
    this.focusBusy = false;
    this.broadcastTimer = null;
    this.autoApplyTimer = null;
    this.restartTimer = null;
    this.updater?.stop?.();
    this.pc?.stop?.();
    this.tv.stop?.();
    this.onkyo.stop?.();
    for (const client of this.clients.values()) {
      try { client.ws.close(1001, 'Bridge stopping'); } catch { /* ignore */ }
    }
    this.clients.clear();
  }

  async _wakePc() {
    if (!this.pc || typeof this.pc.wake !== 'function') return;
    this.pc.cancelIdleStop?.();
    await Promise.resolve(this.pc.wake()).catch(() => false);
    // A scheduled routine has no connected client: stop the helper again after a minute idle.
    if (this.clients.size === 0) this.pc.scheduleIdleStop?.(60_000);
  }

  _pcIdle() {
    if (this.clients.size === 0) this.pc?.scheduleIdleStop?.(60_000);
  }

  async _pollTextFocus() {
    if (this.focusBusy || this.clients.size === 0) return;
    if (!this.pc || typeof this.pc.textFocus !== 'function') return;
    this.focusBusy = true;
    try {
      const next = Boolean(await this.pc.textFocus());
      if (next !== this.pcTextFocus) {
        this.pcTextFocus = next;
        this.scheduleBroadcast();
      }
    } finally {
      this.focusBusy = false;
    }
  }

  snapshot() {
    // The phone config only changes when a new config object replaces this.cfg, so cache it.
    if (!this._pubCfg || this._pubCfg.cfg !== this.cfg) {
      this._pubCfg = { cfg: this.cfg, value: publicConfig(this.cfg) };
    }
    return {
      type: 'state',
      version: this.version,
      now: new Date(this.now()).toISOString(),
      config: this._pubCfg.value,
      pc: this.pc?.snapshot?.() ? { ...this.pc.snapshot(), textFocus: this.pcTextFocus } : null,
      tv: this.tv.snapshot?.() ?? null,
      onkyo: this.onkyo.snapshot?.() ?? null,
      update: this.updater?.snapshot?.() ?? { ...UPDATE_PLACEHOLDER, current: this.version },
      discovery: { ...this.discovery },
      catalogs: CATALOGS
    };
  }

  scheduleBroadcast() {
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      if (this.clients.size > 0) this.broadcastState();
    }, 35);
    this.broadcastTimer.unref?.();
  }

  broadcastState() {
    this._sendAll(this.snapshot());
  }

  _sendAll(payload) {
    if (this.clients.size === 0) return;
    let text;
    try { text = JSON.stringify(payload); } catch { return; }
    for (const [ws] of this.clients) {
      if (ws.readyState === 1) {
        try { ws.send(text); } catch { /* ignore */ }
      }
    }
  }

  addClient(ws, meta = {}) {
    const id = ++this.clientSeq;
    this.clients.set(ws, { id, ...meta, windowStart: this.now(), count: 0 });
    this._wakePc();
    ws.send(JSON.stringify(this.snapshot()));
    // The app just opened: check for a newer release at once (at most once a minute).
    if (this.updater && this.cfg.ui?.autoUpdate !== false) {
      const checked = Date.parse(this.updater.snapshot().checkedAt || '');
      if (!Number.isFinite(checked) || Date.now() - checked > 60 * 1000) {
        this.updater.check();
      }
    }
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8');
      if (Buffer.byteLength(text) > maxMessageBytes) {
        this._sendResult(ws, null, false, null, 'Message is too large.');
        return;
      }
      this._onClientMessage(ws, text);
    });
    ws.on('close', () => {
      this.clients.delete(ws);
      this._pcIdle();
      this._maybeAutoApply();
    });
    ws.on('error', () => {
      this.clients.delete(ws);
      this._pcIdle();
    });
  }

  _allow(ws) {
    const meta = this.clients.get(ws);
    if (!meta) return false;
    const now = this.now();
    if (now - meta.windowStart >= 1000) {
      meta.windowStart = now;
      meta.count = 0;
    }
    meta.count += 1;
    return meta.count <= 1200;
  }

  _sendResult(ws, id, ok, data = null, error = null) {
    if (id === undefined || id === null) return;
    if (ws.readyState !== 1) return;
    try {
      ws.send(JSON.stringify(ok ? { type: 'result', id, ok: true, data } : { type: 'result', id, ok: false, error }));
    } catch { /* ignore */ }
  }

  async _onClientMessage(ws, text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      this._sendResult(ws, null, false, null, 'Message is not valid JSON.');
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const { id, action, ...payload } = msg;
    // High-rate touchpad movement is coalesced later; do not count it against the command limit.
    const stream = action === 'pc.move' || action === 'pc.scroll';
    if (!stream && !this._allow(ws)) {
      this._sendResult(ws, id, false, null, 'Too many commands. Slow down.');
      return;
    }
    try {
      const data = await this.handleAction(action, payload, ws);
      this._sendResult(ws, id, true, data === undefined ? null : data);
    } catch (err) {
      const message = err?.message || 'Command failed.';
      if (id !== undefined) this._sendResult(ws, id, false, null, message);
      else this.logger?.log('error', 'bridge', `${String(action)}: ${message}`);
    }
  }

  async handleAction(action, p = {}, ws = null) {
    if (typeof action !== 'string') throw new Error('Missing action.');
    if (action.startsWith('pc.') && action !== 'pc.wake') await this._wakePc();
    const require = (obj, name) => {
      if (!obj || typeof obj !== 'object') throw new Error('The PC helper is not ready.');
      if (typeof obj[name] !== 'function') throw new Error('This control is not available.');
      return obj;
    };

    switch (action) {
      case 'ping':
        return { pong: true, now: new Date(this.now()).toISOString() };

      case 'state.get':
        return null; // The snapshot is sent by the caller through the state broadcast below.

      case 'pc.move':
        require(this.pc, 'move').move(p.dx, p.dy);
        return {};

      case 'pc.scroll':
        require(this.pc, 'scroll').scroll(p.dy, p.dx);
        return {};

      case 'pc.click':
        await require(this.pc, 'click').click(p.button || 'left', p.click || 'click');
        return {};

      case 'pc.key':
        await require(this.pc, 'key').key(p.keys);
        return {};

      case 'pc.text':
        await require(this.pc, 'text').text(p.text);
        return {};

      case 'pc.media':
        await require(this.pc, 'media').media(p.media);
        return {};

      case 'pc.volume':
        await require(this.pc, 'volume').volume(p.direction);
        return {};

      case 'pc.launch': {
        const custom = (this.cfg.devices.pc.apps || []).find((a) => a.id === String(p.preset || ''));
        if (custom) {
          await require(this.pc, 'launchCustom').launchCustom(custom);
          return {};
        }
        await require(this.pc, 'launch').launch(p.preset);
        return {};
      }

      case 'pc.stremioContinue': {
        const item = await firstContinueWatching();
        // Open the details page (or hand the link to the running Stremio), then press its own Resume button:
        // no stream picker, same stream as before. The helper polls for the page, so there is no fixed wait here.
        await require(this.pc, 'launch').launch('stremio', [buildStremioLink(item)]);
        await require(this.pc, 'resumeStremio').resumeStremio(item.name);
        this.logger?.log('info', 'pc', `Stremio: playing "${item.name}" from Continue Watching.`);
        return { id: item.id, title: item.name, type: item.type, link: item.link };
      }

      case 'pc.openUrl':
        await require(this.pc, 'openUrl').openUrl(p.url);
        return {};

      case 'pc.windows':
        return { windows: await require(this.pc, 'windows').windows() };

      case 'pc.window':
        await require(this.pc, 'switchWindow').switchWindow(p.title);
        return {};

      case 'pc.power':
        await require(this.pc, 'power').power(p.power);
        return {};

      case 'pc.wake': {
        const mac = cleanMac(this.cfg.devices?.pc?.mac || '');
        if (!mac) throw new Error('Add the PC MAC address in Settings first.');
        await sendWakeOnLan(mac);
        return { sent: true };
      }

      /* ---------------- Samsung TV ---------------- */

      case 'tv.key': {
        const key = String(p.key || '');
        if (!TV_KEYS[key] && !/^KEY_[A-Z0-9_]+$/.test(key)) throw new Error('Unknown TV key.');
        await this.tv.key(key);
        return {};
      }

      case 'tv.text':
        await this.tv.text(String(p.text ?? ''));
        return {};

      case 'tv.app': {
        const appId = String(p.appId || '');
        if (!TIZEN_APPS.some((app) => app.id === appId)) throw new Error('Unknown TV app.');
        await this.tv.app(appId);
        return {};
      }

      case 'tv.wake':
        await this.tv.wake();
        return {};

      case 'tv.refresh':
        await this.tv.refresh();
        this.scheduleBroadcast();
        return {};

      case 'tv.reconnect':
        this.tv.reconnect?.();
        this.autoConfigureDevices({ heal: true }).then(() => this.broadcastState()).catch(() => {});
        return {};

      /* ---------------- Onkyo receiver ---------------- */

      case 'onkyo.power':
        this.onkyo.power(Boolean(p.on));
        return {};

      case 'onkyo.volume': {
        const limit = Number(this.cfg.devices.onkyo.volumeLimit ?? 100);
        const level = Math.min(Number(p.level), limit);
        if (!Number.isFinite(level)) throw new Error('Volume must be a number.');
        this.onkyo.setVolume(Math.max(0, level));
        return {};
      }

      case 'onkyo.volumeStep': {
        const limit = Number(this.cfg.devices.onkyo.volumeLimit ?? 100);
        const delta = Number(p.delta) || 0;
        this.onkyo.stepVolume(delta, limit);
        return {};
      }

      case 'onkyo.mute':
        this.onkyo.mute(typeof p.on === 'boolean' ? p.on : undefined);
        return {};

      case 'onkyo.input':
        this.onkyo.setInput(String(p.code || ''));
        return {};

      case 'onkyo.mode':
        this.onkyo.setMode(String(p.code || ''));
        return {};

      case 'onkyo.modeStep':
        this.onkyo.stepMode(p.direction === 'down' ? 'down' : 'up');
        return {};

      case 'onkyo.key':
        if (typeof this.onkyo.key !== 'function') throw new Error('Receiver navigation is not available.');
        this.onkyo.key(String(p.key || ''));
        return {};

      case 'onkyo.zone2.power':
        this.onkyo.zone2Power(Boolean(p.on));
        return {};

      case 'onkyo.zone2.volume':
        this.onkyo.zone2Volume(Number(p.level));
        return {};

      case 'onkyo.zone2.mute':
        this.onkyo.zone2Mute(typeof p.on === 'boolean' ? p.on : undefined);
        return {};

      case 'onkyo.zone2.input':
        this.onkyo.zone2Input(String(p.code || ''));
        return {};

      case 'onkyo.raw':
        this.onkyo.raw(p.command);
        return {};

      case 'onkyo.refresh':
        this.onkyo.refresh();
        return {};

      case 'onkyo.reconnect':
        if (typeof this.onkyo.reconnect === 'function') this.onkyo.reconnect();
        else this.onkyo.refresh?.();
        this.autoConfigureDevices({ heal: true }).then(() => this.broadcastState()).catch(() => {});
        return {};

      /* ---------------- Settings, discovery, logs, updates ---------------- */

      case 'config.save': {
        const next = applyConfigPatch(this.cfg, p.patch || {});
        const old = this.cfg;
        this.cfg = next;
        saveConfig(next, this.dataDir);
        await this._applyConfig(old, next);
        this.logger?.log('info', 'settings', 'Settings saved from the phone.');
        if (next.devices.autoFind !== false && (!next.devices.tv.host || !next.devices.onkyo.host)) {
          this.autoConfigureDevices().then(() => this._scheduleAutoFind()).catch(() => {});
        }
        this.broadcastState();
        return { config: publicConfig(this.cfg) };
      }

      case 'discover.auto': {
        await this.autoConfigureDevices({ force: true, heal: true });
        this.broadcastState();
        return {
          config: publicConfig(this.cfg),
          discovery: { ...this.discovery }
        };
      }

      /* ---------------- Routines, schedules, widgets, backup ---------------- */

      case 'routine.run': {
        const routine = (this.cfg.routines || []).find((r) => r.id === String(p.routineId || p.id || ''));
        if (!routine) throw new Error('Routine not found.');
        return this._runRoutine(routine, 'manual');
      }

      case 'routine.save': {
        const input = p.routine && typeof p.routine === 'object' ? p.routine : null;
        if (!input) throw new Error('Routine is missing.');
        const current = structuredClone(this.cfg.routines || []);
        const id = String(input.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `r${Date.now().toString(36)}`;
        const item = { ...input, id };
        const index = current.findIndex((r) => r.id === id);
        if (index >= 0) current[index] = item;
        else current.push(item);
        const routines = cleanRoutines(current);
        const old = this.cfg;
        this.cfg = { ...this.cfg, routines };
        saveConfig(this.cfg, this.dataDir);
        await this._applyConfig(old, this.cfg);
        const saved = routines.find((r) => r.id === id);
        this.logger?.log('info', 'routine', `Routine "${saved.name}" saved${saved.schedule.enabled ? ` for ${saved.schedule.time}` : ''}.`);
        this.broadcastState();
        return { routine: saved, routines };
      }

      case 'routine.delete': {
        const id = String(p.routineId || p.id || '');
        const routines = (this.cfg.routines || []).filter((r) => r.id !== id);
        if (routines.length === (this.cfg.routines || []).length) throw new Error('Routine not found.');
        this.cfg = { ...this.cfg, routines };
        saveConfig(this.cfg, this.dataDir);
        this.broadcastState();
        return { routines };
      }

      case 'config.backup':
        return {
          backup: {
            app: 'RoomDeck',
            version: this.version,
            savedAt: new Date(this.now()).toISOString(),
            config: publicConfig(this.cfg)
          }
        };

      case 'config.restore': {
        const backup = p.backup && typeof p.backup === 'object' ? p.backup : null;
        const inner = backup?.config && typeof backup.config === 'object' ? backup.config : backup;
        if (!inner) throw new Error('Paste a RoomDeck backup first.');
        const old = this.cfg;
        const next = applyConfigPatch(this.cfg, backupToPatch(inner));
        this.cfg = next;
        saveConfig(next, this.dataDir);
        await this._applyConfig(old, next);
        this.logger?.log('info', 'settings', 'Settings restored from backup.');
        this.broadcastState();
        return { config: publicConfig(this.cfg) };
      }

      case 'discover.start': {
        if (this.discovery.running) return { started: false };
        this.discovery = { running: true, results: [], error: null, scannedAt: null };
        this.broadcastState();
        this._runDiscovery();
        return { started: true };
      }

      case 'discovery.get':
        return { discovery: { ...this.discovery } };

      case 'logs.get':
        return { entries: this.logger?.list?.() ?? [] };

      case 'update.check': {
        if (!this.updater) throw new Error('Update checker is not available.');
        const state = await this.updater.check();
        this.scheduleBroadcast();
        return { update: state };
      }

      case 'update.apply': {
        if (!this.updater) throw new Error('Update checker is not available.');
        const result = await this.updater.apply();
        this.broadcastState();
        this._requestRestart(1400);
        return result;
      }

      default:
        throw new Error(`Unknown action: ${action}`);
    }
  }

  async _applyConfig(oldCfg, next) {
    const nextTv = next.devices.tv;
    if (['host', 'protocol', 'port', 'mac'].some((key) => oldCfg.devices.tv[key] !== nextTv[key])) {
      this.tv.configure({ host: nextTv.host, protocol: nextTv.protocol, port: nextTv.port, mac: nextTv.mac });
    }
    const nextOnkyo = next.devices.onkyo;
    if (['host', 'port', 'volumeMax'].some((key) => oldCfg.devices.onkyo[key] !== nextOnkyo[key])) {
      this.onkyo.configure({ host: nextOnkyo.host, port: nextOnkyo.port, volumeMax: nextOnkyo.volumeMax });
    }
    const feedChanged = oldCfg.update.feedUrl !== next.update.feedUrl;
    if (this.updater && (feedChanged || (!oldCfg.ui.autoUpdate && next.ui.autoUpdate))) {
      if (feedChanged) this.updater.feedUrl = next.update.feedUrl || process.env.ROOMDECK_UPDATE_URL || DEFAULT_FEED_URL;
      this.updater.check();
    }
    if (this.updater) this.updater.autoApply = Boolean(next.ui.autoUpdate);
    this.emit('config', next);
    this._maybeAutoApply();
  }

  async _runDiscovery() {
    try {
      const results = await this.discoveryFn({});
      this.discovery = {
        running: false,
        results: Array.isArray(results) ? results.slice(0, 40) : [],
        error: null,
        scannedAt: new Date(this.now()).toISOString()
      };
      this.logger?.log('info', 'discovery', `Network search finished: ${this.discovery.results.length} device(s) found.`);
    } catch (err) {
      this.discovery = {
        running: false,
        results: [],
        error: err?.message || 'Network search failed.',
        scannedAt: new Date(this.now()).toISOString()
      };
      this.logger?.log('error', 'discovery', `Network search failed: ${this.discovery.error}`);
    }
    this.broadcastState();
  }

  /** Clients that are a phone or a browser, not the desktop app's own shell. */
  _phoneClientCount() {
    let count = 0;
    for (const meta of this.clients.values()) {
      if (!meta?.desktopLocal) count += 1;
    }
    return count;
  }

  _maybeAutoApply() {
    if (!this.updater || this.restarting || this.autoApplyTried) return;
    const u = this.updater.snapshot();
    // The desktop app keeps its own window connected all the time; only a phone blocks the update.
    if (!u.available || !u.canApply || !this.cfg.ui.autoUpdate || this._phoneClientCount() > 0) return;
    if (this.autoApplyTimer) return;
    this.autoApplyTimer = setTimeout(async () => {
      this.autoApplyTimer = null;
      const current = this.updater.snapshot();
      if (this.restarting || this.autoApplyTried || this._phoneClientCount() > 0 || !current.available || !current.canApply || !this.cfg.ui.autoUpdate) return;
      this.autoApplyTried = true;
      try {
        await this.updater.apply();
        this._requestRestart(800);
      } catch {
        // The updater already logged the reason, and the phone keeps the manual button.
      }
    }, this.autoApplyIdleMs);
    this.autoApplyTimer.unref?.();
  }

  _requestRestart(delayMs = 900) {
    if (this.restarting) return;
    this.restarting = true;
    this._sendAll({ type: 'notice', message: 'Bridge updated. Restarting now…', restarting: true });
    this.restartTimer = setTimeout(() => {
      if (typeof this.restartCallback === 'function') this.restartCallback();
    }, delayMs);
    this.restartTimer.unref?.();
  }
}
