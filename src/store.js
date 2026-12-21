import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { DEFAULT_DATA_DIR } from './config.js';

/** Small JSON file store used for saved TV tokens and similar secrets. */
export class TokenStore {
  constructor({ file = path.join(DEFAULT_DATA_DIR, 'tokens.json'), logger = null } = {}) {
    this.file = file;
    this.logger = logger;
    this.data = {};
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && typeof raw === 'object') this.data = raw;
    } catch {
      this.data = {};
    }
  }

  get(key) {
    const value = this.data[key];
    return typeof value === 'string' ? value : '';
  }

  set(key, value) {
    if (value) this.data[key] = String(value);
    else delete this.data[key];
    this._save();
  }

  _save() {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (err) {
      this.logger?.log('warn', 'store', `Could not save saved tokens: ${err.message}`);
    }
  }
}

/** In-memory activity log. Errors are pushed to the phone so they are not hidden in a console. */
export class ActivityLog extends EventEmitter {
  constructor({ limit = 160, echo = true } = {}) {
    super();
    this.limit = limit;
    this.echo = echo;
    this.entries = [];
    this.seq = 0;
  }

  log(level, source, message) {
    const entry = {
      id: ++this.seq,
      time: new Date().toISOString(),
      level: level === 'error' || level === 'warn' ? level : 'info',
      source: String(source || 'bridge'),
      message: String(message ?? '').slice(0, 600)
    };
    this.entries.push(entry);
    if (this.entries.length > this.limit) this.entries.splice(0, this.entries.length - this.limit);
    if (this.echo) {
      const time = entry.time.slice(11, 19);
      const tag = entry.level === 'info' ? 'INFO ' : entry.level.toUpperCase().padEnd(5, ' ');
      console.log(`[${time}] ${tag} ${entry.source}: ${entry.message}`);
    }
    this.emit('entry', entry);
    return entry;
  }

  list() {
    return this.entries.slice();
  }
}
