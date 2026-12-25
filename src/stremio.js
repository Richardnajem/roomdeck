/**
 * Stremio "Continue Watching" helper.
 *
 * Stremio 5 for Windows stores the account sign-in key in the WebView2
 * localStorage (leveldb). The library is on the Stremio account, so we read it
 * with api.strem.io (datastoreGet, collection "libraryItem") and pick the item
 * with watch progress and the newest lastWatched time. The item is opened with
 * the Stremio deep link for its details page; PcController.resumeStremio() then
 * presses that page's own Resume button, which continues the existing stream.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const STREMIO_LIBRARY_URL = 'https://api.strem.io/api/datastoreGet';

/** Folders that can hold the Stremio WebView2 localStorage. */
export function stremioStorageDirs() {
  const dirs = [];
  if (process.env.STREMIO_STORAGE_DIR) dirs.push(process.env.STREMIO_STORAGE_DIR);
  const local = process.env.LOCALAPPDATA || (process.platform === 'win32' ? path.join(os.homedir(), 'AppData', 'Local') : '');
  if (local) {
    const programs = path.join(local, 'Programs');
    for (const name of ['stremio-shell-ng.exe', 'stremio.exe', 'Stremio']) {
      dirs.push(path.join(programs, 'Stremio', `${name}.WebView2`, 'EBWebView', 'Default', 'Local Storage', 'leveldb'));
    }
  }
  if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'Stremio', 'Local Storage', 'leveldb'));
  return dirs;
}

/** Read the Stremio account auth key from the WebView2 localStorage files. */
export function readStremioAuthKey(dirs = stremioStorageDirs()) {
  for (const dir of dirs) {
    let files = [];
    try {
      files = fs.readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.(ldb|log)$/i.test(entry.name))
        .map((entry) => {
          const file = path.join(dir, entry.name);
          let mtime = 0;
          try { mtime = fs.statSync(file).mtimeMs; } catch { /* ignore */ }
          return { file, mtime };
        })
        .sort((a, b) => b.mtime - a.mtime);
    } catch {
      continue;
    }
    for (const { file } of files) {
      let text = '';
      try { text = fs.readFileSync(file).toString('latin1'); } catch { continue; }
      if (!text.includes('profile') || !text.includes('auth')) continue;
      const match = /key\\?":\\?"([A-Za-z0-9_\-+/]{30,}={0,2})/.exec(text);
      if (match) return match[1];
    }
  }
  return '';
}

/** Stremio deep link that opens the details page of a library item. */
export function buildStremioLink(item) {
  const type = String(item?.type || 'movie');
  const id = String(item?.id || '');
  const videoId = item?.videoId && item.videoId !== id ? `/${item.videoId}` : '';
  return `stremio:///detail/${type}/${id}${videoId}`;
}

function isContinueWatching(item) {
  if (!item || typeof item !== 'object') return false;
  if (!item._id || !item.type || item.type === 'other') return false;
  if (item.removed && !item.temp) return false;
  return Number(item.state?.timeOffset) > 0;
}

function lastWatchedMs(item) {
  const stamp = Date.parse(item?.state?.lastWatched || item?._mtime || '');
  return Number.isFinite(stamp) ? stamp : 0;
}

function describeItem(item) {
  const videoId = String(item?.state?.video_id || '');
  return {
    id: String(item._id),
    name: String(item.name || item._id),
    type: String(item.type),
    videoId,
    timeOffset: Number(item.state?.timeOffset || 0),
    duration: Number(item.state?.duration || 0),
    lastWatched: item.state?.lastWatched || item._mtime || null,
    link: buildStremioLink({ type: item.type, id: item._id, videoId })
  };
}

/** Fetch the library and return the newest item with watch progress. */
export async function findContinueWatching(authKey, { fetchImpl = fetch, url = STREMIO_LIBRARY_URL } = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authKey, collection: 'libraryItem', all: true }),
      signal: AbortSignal.timeout(15_000)
    });
  } catch {
    throw new Error('Could not reach Stremio. Check the PC internet connection.');
  }
  if (!response.ok) throw new Error(`Stremio answered HTTP ${response.status}.`);
  const data = await response.json().catch(() => null);
  if (!data) throw new Error('Stremio sent an invalid reply.');
  if (data.error) {
    const message = typeof data.error === 'string' ? data.error : data.error?.message;
    throw new Error(`Stremio: ${message || 'could not read the library'}.`);
  }
  const items = Array.isArray(data.result) ? data.result : [];
  const watching = items.filter(isContinueWatching).sort((a, b) => lastWatchedMs(b) - lastWatchedMs(a));
  if (!watching.length) throw new Error('Nothing is in Continue Watching in Stremio.');
  return describeItem(watching[0]);
}

/** Read the saved Stremio sign-in key (or use authKey) and return the next Continue Watching item. */
export async function firstContinueWatching({ authKey = '', storageDirs, fetchImpl } = {}) {
  const key = authKey || readStremioAuthKey(storageDirs);
  if (!key) throw new Error('Stremio is not signed in on this PC. Open Stremio and sign in first.');
  return findContinueWatching(key, { fetchImpl });
}
