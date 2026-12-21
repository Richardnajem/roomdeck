import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import { ROOT_DIR, readVersion } from './config.js';

const execFileAsync = promisify(execFile);
export const DEFAULT_FEED_URL = 'https://api.github.com/repos/Richardnajem/roomdeck/releases/latest';

/** Compare two versions. Returns 1 if a is newer, -1 if b is newer, 0 if equal. */
export function compareVersions(a, b) {
  const left = String(a || '0').replace(/^v/i, '').split(/[.-]/);
  const right = String(b || '0').replace(/^v/i, '').split(/[.-]/);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const l = left[i] ?? '0';
    const r = right[i] ?? '0';
    const ln = /^\d+$/.test(l) ? Number(l) : l;
    const rn = /^\d+$/.test(r) ? Number(r) : r;
    if (ln === rn) continue;
    if (typeof ln === 'number' && typeof rn === 'number') return ln > rn ? 1 : -1;
    if (typeof ln === 'number') return 1; // 1.0.0 is newer than 1.0.0-beta
    if (typeof rn === 'number') return -1;
    return String(ln) > String(rn) ? 1 : -1;
  }
  return 0;
}

/** Accept either a GitHub "latest release" payload or a small {version,url,notes} file. */
export function parseFeed(data) {
  if (!data || typeof data !== 'object') throw new Error('Update feed is not valid JSON.');
  const rawVersion = data.version || data.tag_name || data.latest || '';
  const version = String(rawVersion).replace(/^v/i, '').trim();
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Update feed has no valid version.');
  return {
    version,
    url: String(data.url || data.html_url || data.release_url || '').slice(0, 500),
    notes: String(data.notes || data.body || '').slice(0, 4000),
    publishedAt: data.publishedAt || data.published_at || data.published || null
  };
}

function git(args, cwd) {
  return execFileAsync('git', args, { cwd, windowsHide: true, timeout: 30_000 }).then((r) => r.stdout || '');
}

export class Updater extends EventEmitter {
  constructor({
    currentVersion = readVersion(),
    feedUrl = '',
    rootDir = ROOT_DIR,
    logger = null,
    autoApply = true,
    checkIntervalMs = 6 * 60 * 60 * 1000,
    fetchImpl = fetch,
    gitRunner = git
  } = {}) {
    super();
    this.currentVersion = currentVersion;
    this.feedUrl = feedUrl || process.env.ROOMDECK_UPDATE_URL || DEFAULT_FEED_URL;
    this.rootDir = rootDir;
    this.logger = logger;
    this.autoApply = autoApply;
    this.checkIntervalMs = checkIntervalMs;
    this.fetchImpl = fetchImpl;
    this.gitRunner = gitRunner;
    this.timer = null;
    this.checking = null;
    this.state = {
      current: currentVersion,
      latest: currentVersion,
      available: false,
      url: '',
      notes: '',
      publishedAt: null,
      checkedAt: null,
      error: null,
      configured: true,
      source: 'github',
      canApply: false,
      applying: false,
      appliedVersion: null,
      note: ''
    };
  }

  snapshot() {
    return structuredClone(this.state);
  }

  _set(patch) {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.snapshot());
  }

  _log(level, message) {
    this.logger?.log(level, 'update', message);
  }

  start() {
    if (process.env.ROOMDECK_DISABLE_UPDATE_CHECK === '1') {
      this._set({ configured: false, note: 'Update checks are turned off by ROOMDECK_DISABLE_UPDATE_CHECK.' });
      return;
    }
    this.check();
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.check(), this.checkIntervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  hasGitCheckout() {
    return fs.existsSync(path.join(this.rootDir, '.git'));
  }

  check() {
    if (this.checking) return this.checking;
    this.checking = this._check().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  async _check() {
    this._set({ checkedAt: new Date().toISOString(), error: null, note: '' });
    try {
      const response = await this.fetchImpl(this.feedUrl, {
        headers: {
          'User-Agent': `RoomDeck/${this.currentVersion}`,
          Accept: 'application/vnd.github+json, application/json'
        },
        signal: AbortSignal.timeout(9000)
      });
      if (response.status === 404) {
        this._set({ configured: false, available: false, source: '', note: 'No release feed is published yet. Banners will work after the first GitHub release.' });
        return this.snapshot();
      }
      if (!response.ok) throw new Error(`Update feed answered HTTP ${response.status}.`);
      const feed = parseFeed(await response.json());
      const available = compareVersions(feed.version, this.currentVersion) > 0;
      let canApply = false;
      if (available) canApply = this.hasGitCheckout();
      this._set({
        configured: true,
        source: /github\.com/i.test(this.feedUrl) ? 'github' : 'custom',
        latest: feed.version,
        available,
        url: feed.url,
        notes: feed.notes,
        publishedAt: feed.publishedAt,
        canApply,
        appliedVersion: null,
        note: available ? '' : 'RoomDeck is up to date.'
      });
      if (available) this._log('info', `Update ${feed.version} is available. This bridge is ${this.currentVersion}.`);
      return this.snapshot();
    } catch (err) {
      const message = err?.name === 'TimeoutError'
        ? 'Update check timed out. Check the internet connection.'
        : err?.message || 'Update check failed.';
      this._set({ available: false, error: message, note: '' });
      this._log('warn', `Update check failed: ${message}`);
      return this.snapshot();
    }
  }

  /** Pull the newest code from the git remote. The caller must restart the bridge afterwards. */
  async apply() {
    if (!this.state.available) throw new Error('There is no newer bridge version to install.');
    if (this.state.applying) throw new Error('An update is already being installed.');
    if (!this.hasGitCheckout()) throw new Error('This bridge folder is not a git checkout, so it cannot update itself. Download the new version instead.');
    this._set({ applying: true, error: null });
    try {
      const status = await this.gitRunner(['status', '--porcelain'], this.rootDir);
      if (String(status).trim()) {
        throw new Error('The bridge folder has local changes. Commit or remove them before auto-updating.');
      }
      await this.gitRunner(['pull', '--ff-only'], this.rootDir);
      this._set({ applying: false, appliedVersion: this.state.latest, available: false, note: `Bridge code updated to ${this.state.latest}. Restart to use it.` });
      this._log('info', `Bridge code updated to ${this.state.latest}. Restart needed.`);
      return { ok: true, requiresRestart: true, version: this.state.latest };
    } catch (err) {
      const message = err?.stderr?.toString().trim() || err?.message || 'Update failed.';
      this._set({ applying: false, error: message });
      this._log('error', `Bridge update failed: ${message}`);
      throw new Error(message);
    }
  }
}
