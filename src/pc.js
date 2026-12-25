import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import readline from 'node:readline';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { ROOT_DIR } from './config.js';

const BUTTONS = new Set(['left', 'right', 'middle']);
const BUTTON_ACTIONS = new Set(['click', 'down', 'up', 'double']);
const MEDIA_KEYS = {
  playpause: 'mediaplaypause',
  next: 'medianext',
  previous: 'mediaprev',
  prev: 'mediaprev',
  stop: 'mediastop'
};
const VOLUME_KEYS = { up: 'volumeup', down: 'volumedown', mute: 'volumemute' };
const SAFE_KEY_RE = /^[A-Za-z0-9+\- ]{1,60}$/;

export const PC_LAUNCHERS = {
  browser: { label: 'Browser', kind: 'url', target: 'https://www.google.com' },
  explorer: { label: 'File Explorer', kind: 'exe', target: 'explorer.exe' },
  notepad: { label: 'Notepad', kind: 'exe', target: 'notepad.exe' },
  terminal: { label: 'Terminal', kind: 'terminal' },
  calculator: { label: 'Calculator', kind: 'exe', target: 'calc.exe' },
  taskmgr: { label: 'Task Manager', kind: 'exe', target: 'taskmgr.exe' },
  settings: { label: 'Windows Settings', kind: 'exe', target: 'explorer.exe', args: ['ms-settings:'] },
  stremio: {
    label: 'Stremio', kind: 'exe', target: 'stremio.exe',
    candidates: ['%LOCALAPPDATA%\\Programs\\Stremio\\stremio-shell-ng.exe', '%LOCALAPPDATA%\\Programs\\Stremio\\stremio.exe']
  },
  arbbot: {
    label: 'ArbBot', kind: 'exe', target: 'ArbBot.exe',
    candidates: ['%USERPROFILE%\\OneDrive\\Desktop\\AI\\ArbBot\\dist\\ArbBot.exe', '%USERPROFILE%\\Desktop\\ArbBot.exe']
  },
  harbor: {
    label: 'Harbor', kind: 'exe', target: 'explorer.exe', args: ['shell:AppsFolder\\app.harbor']
  }
};

/** Expand %VAR% and use the first existing candidate file, else the plain command name. */
export function resolveAppTarget(target, candidates = []) {
  const expand = (value) => String(value || '').replace(/%([A-Za-z0-9_]+)%/g, (m, name) => process.env[name] || m);
  for (const candidate of candidates) {
    const full = expand(candidate);
    try { if (fs.existsSync(full)) return full; } catch { /* try the next one */ }
  }
  return expand(target);
}

function clampInt(value, min, max, label) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) throw new Error(`${label} must be a number.`);
  return Math.max(min, Math.min(max, n));
}

export function pcBaseState(platform = process.platform) {
  return {
    available: platform === 'win32',
    ready: false,
    backend: 'builtin',
    host: os.hostname(),
    platform,
    remoteMouse: { running: false, version: null, authRequired: null },
    lastError: platform === 'win32' ? null : 'The built-in PC helper needs Windows. The TV and receiver tabs still work from any bridge.'
  };
}

/** Talk to an installed Remote Mouse server only to report whether it is running. */
export function probeRemoteMouse(host = '127.0.0.1', port = 1978, timeoutMs = 700) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      socket.removeAllListeners();
      socket.on('error', () => {});
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish({ running: false, version: null, authRequired: null }));
    socket.once('error', () => finish({ running: false, version: null, authRequired: null }));
    socket.once('data', (chunk) => {
      const banner = chunk.toString('utf8').trim();
      const match = /^SIN\s+\S+\s+(\S+)\s+(\S+)\s+(\d+)/.exec(banner);
      if (!match) {
        finish({ running: false, version: null, authRequired: null });
        return;
      }
      const raw = Number(match[3]);
      const version = raw >= 100 ? `${Math.floor(raw / 100)}.${String(raw % 100).padStart(2, '0')}` : String(raw);
      finish({ running: true, version, authRequired: match[1] === 'pwd' });
    });
  });
}

export class PcController extends EventEmitter {
  constructor({ logger = null, agentPath = process.env.ROOMDECK_PC_AGENT || path.join(ROOT_DIR, 'src', 'pc-agent.ps1'), platform = process.platform, spawnFn = spawn, remoteMouseHost = '127.0.0.1', remoteMousePort = 1978 } = {}) {
    super();
    this.logger = logger;
    this.agentPath = agentPath;
    this.platform = platform;
    this.spawnFn = spawnFn;
    this.remoteMouseHost = remoteMouseHost;
    this.remoteMousePort = remoteMousePort;
    this.state = pcBaseState(platform);
    this.child = null;
    this.rl = null;
    this.pending = new Map();
    this.seq = 0;
    this.stopped = true;
    this.restartTimer = null;
    this.probeTimer = null;
    this.stderr = '';
    this.moveAcc = { x: 0, y: 0 };
    this.scrollAcc = { x: 0, y: 0 };
    this.flushTimer = null;
    this.idleTimer = null;
  }

  snapshot() {
    return structuredClone(this.state);
  }

  _log(level, message) {
    this.logger?.log(level, 'pc', message);
  }

  _emit() {
    this.emit('state', this.snapshot());
  }

  start() {
    this.stopped = false;
    if (this.platform !== 'win32') {
      this._emit();
      return;
    }
    // The PowerShell helper costs ~80 MB, so start it only when a client or PC action needs it.
    this._probe();
    if (this.probeTimer) clearInterval(this.probeTimer);
    this.probeTimer = setInterval(() => this._probe(), 30_000);
    this.probeTimer.unref?.();
  }

  stop() {
    this.stopped = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.probeTimer) clearInterval(this.probeTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.restartTimer = null;
    this.probeTimer = null;
    this.flushTimer = null;
    this.moveAcc = { x: 0, y: 0 };
    this.scrollAcc = { x: 0, y: 0 };
    this._stopAgent();
    this.state.ready = false;
  }

  _stopAgent() {
    this.cancelIdleStop();
    const wasReady = this.state.ready;
    this._rejectPending('PC helper stopped.');
    if (this.rl) this.rl.close();
    this.rl = null;
    if (this.child) {
      this.child.removeAllListeners();
      this.child.on('error', () => {});
      try { this.child.kill(); } catch { /* ignore */ }
      this.child = null;
    }
    this.state.ready = false;
    if (wasReady) this._emit();
  }

  cancelIdleStop() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Stop the PowerShell helper after a period with no client so idle RAM stays low. */
  scheduleIdleStop(delayMs = 60_000) {
    this.cancelIdleStop();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.child && !this.stopped) this._stopAgent();
    }, delayMs);
    this.idleTimer.unref?.();
  }

  /** Start the PowerShell helper if needed. Resolves true when it is ready. */
  wake(timeoutMs = 8000) {
    this.cancelIdleStop();
    if (this.platform !== 'win32' || this.stopped) return Promise.resolve(false);
    if (this.child && this.state.ready) return Promise.resolve(true);
    if (!this.child) this._spawnAgent();
    if (this.state.ready) return Promise.resolve(true);
    if (!this.child) return Promise.resolve(false);
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        this.off('state', onState);
        clearTimeout(timer);
        resolve(ok);
      };
      const onState = () => {
        if (this.state.ready) finish(true);
        else if (!this.child) finish(false);
      };
      const timer = setTimeout(() => finish(this.state.ready), timeoutMs);
      timer.unref?.();
      this.on('state', onState);
    });
  }

  _rejectPending(message) {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error(message));
    }
    this.pending.clear();
  }

  _spawnAgent() {
    if (this.stopped || this.child) return;
    if (!fs.existsSync(this.agentPath)) {
      this.state.lastError = `PC helper file not found: ${this.agentPath}`;
      this._emit();
      return;
    }
    const child = this.spawnFn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.agentPath], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    this.child = child;
    this.stderr = '';
    let ready = false;

    child.on('error', (err) => {
      this._agentFailed(child, `Could not start the PC helper: ${err.message}`);
    });
    child.stderr?.on('data', (chunk) => {
      this.stderr = `${this.stderr}${chunk.toString('utf8')}`.slice(-2000);
    });
    child.stdin?.on('error', () => {});

    this.rl = readline.createInterface({ input: child.stdout });
    this.rl.on('line', (line) => {
      if (line.trim() === 'READY') {
        ready = true;
        this.state.ready = true;
        this.state.lastError = null;
        this._log('info', 'PC helper ready.');
        this._emit();
        return;
      }
      const [id, status, data] = line.split('\t');
      const waiter = this.pending.get(id);
      if (!waiter) return;
      this.pending.delete(id);
      clearTimeout(waiter.timer);
      if (status === 'OK') waiter.resolve(data || '');
      else waiter.reject(new Error(data || 'PC helper refused the command.'));
    });

    child.on('exit', (code) => {
      this._agentFailed(child, ready ? `PC helper stopped (exit ${code}).` : `PC helper failed to start. ${this.stderr.trim().split(/\r?\n/).pop() || ''}`.trim());
    });
  }

  _agentFailed(child, message) {
    if (this.child !== child) return;
    this.child = null;
    if (this.rl) this.rl.close();
    this.rl = null;
    const wasReady = this.state.ready;
    this.state.ready = false;
    this.state.lastError = message;
    this._rejectPending(message);
    if (wasReady || this.state.lastError) this._log('error', message);
    this._emit();
    if (!this.stopped) {
      if (this.restartTimer) clearTimeout(this.restartTimer);
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        this._spawnAgent();
      }, 3000);
      this.restartTimer.unref?.();
    }
  }

  async _probe() {
    const next = await probeRemoteMouse(this.remoteMouseHost, this.remoteMousePort);
    const cur = this.state.remoteMouse || {};
    if (cur.running !== next.running || cur.version !== next.version || cur.authRequired !== next.authRequired) {
      this.state.remoteMouse = next;
      this._emit();
    }
  }

  _nextId() {
    this.seq += 1;
    return String(this.seq);
  }

  _fire(command) {
    if (!this.child || !this.state.ready) return false;
    try {
      this.child.stdin.write(`${this._nextId()}\t${command}\n`);
      return true;
    } catch {
      return false;
    }
  }

  _call(command, timeoutMs = 5000) {
    if (!this.child || !this.state.ready) {
      return Promise.reject(new Error(this.state.lastError || 'PC helper is not ready yet.'));
    }
    return new Promise((resolve, reject) => {
      const id = this._nextId();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('PC helper did not answer in time.'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(`${id}\t${command}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error(`Could not reach the PC helper: ${err.message}`));
      }
    });
  }

  _requireReady() {
    if (this.platform !== 'win32') throw new Error('The PC helper needs Windows.');
    if (!this.state.ready) throw new Error(this.state.lastError || 'PC helper is not ready yet.');
  }

  /** Queue mouse movement and send it at once (no timer wait), so the cursor does not lag. */
  _queueFlush() {
    const mx = Math.max(-800, Math.min(800, Math.round(this.moveAcc.x)));
    const my = Math.max(-800, Math.min(800, Math.round(this.moveAcc.y)));
    const sx = Math.max(-2400, Math.min(2400, Math.round(this.scrollAcc.x)));
    const sy = Math.max(-2400, Math.min(2400, Math.round(this.scrollAcc.y)));
    this.moveAcc.x -= mx;
    this.moveAcc.y -= my;
    this.scrollAcc.x -= sx;
    this.scrollAcc.y -= sy;
    if ((mx || my) && this.child && this.state.ready) this._fire(`move ${mx} ${my}`);
    if ((sx || sy) && this.child && this.state.ready) this._fire(`scroll ${sx} ${sy}`);
  }

  move(dx, dy) {
    this._requireReady();
    const x = clampInt(dx, -400, 400, 'dx');
    const y = clampInt(dy, -400, 400, 'dy');
    if (x === 0 && y === 0) return;
    this.moveAcc.x += x;
    this.moveAcc.y += y;
    this._queueFlush();
  }

  scroll(dy, dx = 0) {
    this._requireReady();
    const x = clampInt(dx, -1200, 1200, 'dx');
    const y = clampInt(dy, -1200, 1200, 'dy');
    if (x === 0 && y === 0) return;
    this.scrollAcc.x += x;
    this.scrollAcc.y += y;
    this._queueFlush();
  }

  click(button = 'left', action = 'click') {
    this._requireReady();
    if (!BUTTONS.has(button)) throw new Error('Unknown mouse button.');
    if (!BUTTON_ACTIONS.has(action)) throw new Error('Unknown mouse action.');
    return this._call(`button ${button} ${action}`);
  }

  key(combo) {
    this._requireReady();
    const value = String(combo ?? '').trim();
    if (!SAFE_KEY_RE.test(value)) throw new Error('Unknown key combination.');
    return this._call(`key ${value}`);
  }

  text(value) {
    this._requireReady();
    const text = String(value ?? '');
    if (!text) return Promise.resolve();
    if (text.length > 2000) throw new Error('Text is too long. Keep it under 2000 characters.');
    return this._call(`text ${Buffer.from(text, 'utf8').toString('base64')}`, 12_000);
  }

  media(action) {
    const key = MEDIA_KEYS[String(action || '').toLowerCase()];
    if (!key) throw new Error('Unknown media action.');
    return this.key(key);
  }

  volume(direction) {
    const key = VOLUME_KEYS[String(direction || '').toLowerCase()];
    if (!key) throw new Error('Unknown volume action.');
    return this.key(key);
  }

  openUrl(url) {
    this._requireReady();
    const value = String(url ?? '').trim();
    if (!/^https?:\/\/[^\s<>"']{3,500}$/i.test(value)) throw new Error('Enter a full http:// or https:// link.');
    const child = this.spawnFn('rundll32.exe', ['url.dll,FileProtocolHandler', value], { detached: true, stdio: 'ignore', windowsHide: false });
    child.on?.('error', (err) => this._log('error', `Could not open the link: ${err.message}`));
    child.unref?.();
    return Promise.resolve();
  }

  launch(preset, extraArgs = []) {
    this._requireReady();
    const name = String(preset || '').toLowerCase();
    const app = PC_LAUNCHERS[name];
    if (!app) throw new Error('Unknown app preset.');
    if (app.kind === 'url') return this.openUrl(app.target);
    let exe = resolveAppTarget(app.target, app.candidates || []);
    const extra = (Array.isArray(extraArgs) ? extraArgs : [])
      .map((value) => String(value ?? ''))
      .filter((value) => value && !/[\r\n]/.test(value));
    let args = [...(app.args || []), ...extra];
    if (app.kind === 'terminal') {
      exe = 'powershell.exe';
    }
    const child = this.spawnFn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.on?.('error', (err) => this._log('error', `Could not open ${app.label}: ${err.message}`));
    child.unref?.();
    return Promise.resolve();
  }

  /** Press the Resume button on the open Stremio details page for this title (keeps the existing stream). */
  resumeStremio(title = '') {
    this._requireReady();
    const name = String(title ?? '').trim();
    const arg = name ? ` ${Buffer.from(name, 'utf8').toString('base64')}` : '';
    return this._call(`stremio-resume${arg}`, 26_000);
  }

  /** Open a user-added app: a web link or a program path with optional arguments. */
  launchCustom(app) {
    this._requireReady();
    const label = String(app?.name || 'app').slice(0, 40);
    const target = String(app?.target || '').trim();
    if (!target) throw new Error('The app has no program or link.');
    if (/^https?:\/\/[^\s<>"']{3,500}$/i.test(target)) return this.openUrl(target);
    const exe = resolveAppTarget(target);
    const args = String(app?.args || '').trim().split(/\s+/).filter(Boolean);
    const child = this.spawnFn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.on?.('error', (err) => this._log('error', `Could not open ${label}: ${err.message}`));
    child.unref?.();
    return Promise.resolve();
  }

  /** True when the active Windows control has a text caret (a text box is focused). */
  async textFocus() {
    if (!this.child || !this.state.ready) return false;
    try {
      const answer = await this._call('focus', 1500);
      return String(answer).trim() === 'text';
    } catch {
      return false;
    }
  }

  async windows() {
    this._requireReady();
    const raw = await this._call('windows');
    try {
      const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
      return Array.isArray(parsed) ? parsed : parsed ? [String(parsed)] : [];
    } catch {
      return [];
    }
  }

  async switchWindow(title) {
    this._requireReady();
    const value = String(title ?? '').trim();
    if (!value || value.length > 200) throw new Error('Window title is not valid.');
    await this._call(`window ${Buffer.from(value, 'utf8').toString('base64')}`);
  }

  async power(action) {
    this._requireReady();
    const value = String(action || '').toLowerCase();
    if (value === 'lock') return this._call('lock');
    if (value === 'sleep') return this._call('sleep', 8000);
    if (value === 'monitoroff') return this._call('monitoroff');
    if (value === 'cancel') {
      await this._spawnDetached('shutdown.exe', ['/a']);
      return;
    }
    if (value === 'shutdown' || value === 'restart') {
      await this._spawnDetached('shutdown.exe', [value === 'shutdown' ? '/s' : '/r', '/t', '6', '/c', 'RoomDeck remote ' + value]);
      return;
    }
    throw new Error('Unknown power action.');
  }

  _spawnDetached(exe, args) {
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = this.spawnFn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true });
      } catch (err) {
        reject(new Error(`Could not run ${exe}: ${err.message}`));
        return;
      }
      let settled = false;
      child.once('error', (err) => {
        if (settled) return;
        settled = true;
        reject(new Error(`Could not run ${exe}: ${err.message}`));
      });
      child.once('spawn', () => {
        if (settled) return;
        settled = true;
        child.unref?.();
        resolve();
      });
    });
  }
}
