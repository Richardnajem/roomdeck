import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import {
  applyConfigPatch, cleanHost, cleanMac, cleanPort, defaultConfig, loadConfig, publicConfig, resetPairing, saveConfig
} from '../src/config.js';
import { checkPairCode, isValidToken, issueToken, PairLimiter } from '../src/auth.js';
import {
  buildIscpPacket, EiscpStreamParser, parseIscpMessage, encodeVolume, decodeVolume, ONKYO_KEYS
} from '../src/onkyo.js';
import {
  buildMagicPacket, buildLegacyHandshake, buildLegacyKeyFrame, LegacyFrameParser, classifyLegacyResponse,
  buildTizenUrl, buildTizenKeyMessage, buildTizenTextMessages, buildTizenAppMessage, TV_KEYS
} from '../src/samsung.js';
import { classifyOpenPorts } from '../src/discovery.js';
import { RoomDeck } from '../src/roomdeck.js';
import { compareVersions, parseFeed, Updater } from '../src/updater.js';
import { buildStremioLink, firstContinueWatching, readStremioAuthKey } from '../src/stremio.js';
import { PcController } from '../src/pc.js';

const tmp = (t, prefix = 'roomdeck-') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/* ------------------------------------------------------------------ */
/* Config + auth                                                       */
/* ------------------------------------------------------------------ */

test('config: hosts, ports and MAC are validated', () => {
  assert.equal(cleanHost(' 192.168.1.50 '), '192.168.1.50');
  assert.equal(cleanHost('tv.local'), 'tv.local');
  assert.equal(cleanHost(''), '');
  assert.throws(() => cleanHost('http://192.168.1.50'), /without http/);
  assert.throws(() => cleanHost('192.168.1.50/path'), /without http/);
  assert.equal(cleanPort('', null), null);
  assert.equal(cleanPort('8443', null), 8443);
  assert.throws(() => cleanPort('70000', null), /1 to 65535/);
  assert.equal(cleanMac('aa-bb-cc-dd-ee-ff'), 'AA:BB:CC:DD:EE:FF');
  assert.throws(() => cleanMac('not-a-mac'), /MAC address/);
});

test('config: defaults hide secrets and settings patches are validated', (t) => {
  const dir = tmp(t);
  const cfg = loadConfig(dir);
  assert.match(cfg.pairCode, /^\d{6}$/);
  assert.equal(cfg.tokenHash, null);
  assert.equal(cfg.devices.onkyo.volumeMax, 80);
  assert.ok(fs.existsSync(path.join(dir, 'config.json')));

  const pub = publicConfig(cfg);
  assert.equal('pairCode' in pub, false);
  assert.equal('tokenHash' in pub, false);
  assert.equal(pub.devices.tv.protocol, 'auto');

  const next = applyConfigPatch(cfg, {
    tv: { host: '192.168.1.50', protocol: 'legacy', port: '55000', mac: 'aa-bb-cc-dd-ee-ff' },
    onkyo: { host: '192.168.1.60', port: '60128', volumeMax: 80 },
    ui: { autoDimSeconds: 30, dimLevel: 85, pointerSpeed: 1.75 }
  });
  assert.equal(next.devices.tv.host, '192.168.1.50');
  assert.equal(next.devices.tv.protocol, 'legacy');
  assert.equal(next.devices.tv.port, 55000);
  assert.equal(next.devices.tv.mac, 'AA:BB:CC:DD:EE:FF');
  assert.equal(next.devices.onkyo.host, '192.168.1.60');
  assert.equal(next.ui.autoDimSeconds, 30);
  assert.equal(next.ui.pointerSpeed, 1.75);

  assert.throws(() => applyConfigPatch(cfg, { tv: { protocol: 'weird' } }), /TV protocol/);
  assert.throws(() => applyConfigPatch(cfg, { onkyo: { volumeMax: 90 } }), /volume scale/);
  assert.throws(() => applyConfigPatch(cfg, { ui: { autoDimSeconds: 15 } }), /Auto-dim/);
  assert.throws(() => applyConfigPatch(cfg, { update: { feedUrl: 'http://insecure.example/feed' } }), /https/);
  assert.throws(() => applyConfigPatch(cfg, { ui: { pointerSpeed: 9 } }), /Pointer speed/);

  assert.equal(cfg.devices.autoFind, true);
  assert.equal(cfg.ui.autoReconnect, true);
  const toggles = applyConfigPatch(cfg, { autoFind: false, ui: { autoReconnect: false } });
  assert.equal(toggles.devices.autoFind, false);
  assert.equal(toggles.ui.autoReconnect, false);
  assert.equal(publicConfig(toggles).devices.autoFind, false);
});

test('config: every widget can be switched and ordered on every tab', (t) => {
  const dir = tmp(t);
  const cfg = loadConfig(dir);
  assert.equal(cfg.ui.widgetsByTab.pc.onkyo, true);
  assert.equal(cfg.ui.widgetsByTab.pc.media, true);
  assert.equal(cfg.ui.widgetsByTab.tv.media, true);
  assert.equal(cfg.ui.widgetsByTab.onkyo.onkyo, true);
  assert.deepEqual(cfg.ui.widgetOrderByTab.onkyo, ['status', 'routines', 'media', 'onkyo']);
  assert.equal(cfg.ui.mediaSize, 'medium');
  assert.deepEqual(cfg.ui.widgetSizes, { status: 100, routines: 100, media: 100, onkyo: 100 });
  assert.deepEqual(cfg.ui.buttonLayout, { columns: null, height: null, gap: null });
  assert.equal(cfg.ui.pixelShift, true);
  assert.ok(Array.isArray(cfg.ui.mediaButtons) && cfg.ui.mediaButtons.length > 0);

  const next = applyConfigPatch(cfg, {
    ui: {
      widgetsByTab: { pc: { status: false, onkyo: false }, tv: { routines: false } },
      widgetOrderByTab: { onkyo: ['onkyo', 'status'], pc: ['bogus', 'media', 'status'] },
      mediaSize: 'large',
      mediaButtons: [{ label: 'CC', action: 'pc.key', payload: { keys: 'c' } }]
    }
  });
  assert.equal(next.ui.widgetsByTab.pc.status, false);
  assert.equal(next.ui.widgetsByTab.pc.onkyo, false);
  assert.equal(next.ui.widgetsByTab.tv.routines, false);
  assert.deepEqual(next.ui.widgetOrderByTab.onkyo, ['onkyo', 'status', 'routines', 'media']);
  assert.deepEqual(next.ui.widgetOrderByTab.pc, ['media', 'status', 'routines', 'onkyo']);
  assert.equal(next.ui.mediaSize, 'large');
  assert.equal(next.ui.mediaButtons[0].action, 'pc.key');
  const laidOut = applyConfigPatch(cfg, {
    ui: {
      widgetSizes: { media: 125, onkyo: 85 },
      buttonLayout: { columns: 5, height: 60, gap: 6 }
    }
  });
  assert.deepEqual(laidOut.ui.widgetSizes, { status: 100, routines: 100, media: 125, onkyo: 85 });
  assert.deepEqual(laidOut.ui.buttonLayout, { columns: 5, height: 60, gap: 6 });
  assert.throws(() => applyConfigPatch(cfg, { ui: { widgetSizes: { media: 200 } } }), /60 and 150/);
  assert.throws(() => applyConfigPatch(cfg, { ui: { buttonLayout: { columns: 1 } } }), /between 2 and 6/);
  assert.throws(() => applyConfigPatch(cfg, { ui: { mediaButtons: [{ label: 'x', action: 'bad.action' }] } }), /not allowed/);
  const pub = publicConfig(next);
  assert.equal(pub.ui.widgetsByTab.tv.routines, false);
  assert.deepEqual(pub.ui.widgetOrderByTab.onkyo, ['onkyo', 'status', 'routines', 'media']);
});

test('config: resetPairing makes a new code and drops the old token', (t) => {
  const dir = tmp(t);
  const cfg = loadConfig(dir);
  const token = issueToken(cfg);
  saveConfig(cfg, dir);
  assert.equal(isValidToken(token, cfg), true);
  const next = resetPairing(dir);
  assert.match(next.pairCode, /^\d{6}$/);
  assert.equal(next.tokenHash, null);
  assert.equal(isValidToken(token, next), false);
});

test('auth: pairing code, token and rate limit work', () => {
  const cfg = { pairCode: '123456', tokenHash: null };
  assert.equal(checkPairCode('123456', cfg), true);
  assert.equal(checkPairCode(' 123456 ', cfg), true);
  assert.equal(checkPairCode('123457', cfg), false);
  assert.equal(checkPairCode('12345', cfg), false);
  const token = issueToken(cfg);
  assert.match(token, /^[a-f0-9]{48}$/);
  assert.equal(isValidToken(token, cfg), true);
  assert.equal(isValidToken('0'.repeat(48), cfg), false);
  assert.equal(isValidToken('', cfg), false);

  const limiter = new PairLimiter({ maxAttempts: 2, windowMs: 1000, blockMs: 5000 });
  const t0 = 10_000;
  assert.equal(limiter.check('a', t0).allowed, true);
  limiter.fail('a', t0);
  assert.equal(limiter.check('a', t0).allowed, true);
  limiter.fail('a', t0 + 10);
  const blocked = limiter.check('a', t0 + 20);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfter, 5);
  assert.equal(limiter.check('b', t0 + 20).allowed, true);
  assert.equal(limiter.check('a', t0 + 6000).allowed, true);
  limiter.fail('c', t0);
  limiter.succeed('c');
  assert.equal(limiter.check('c', t0).allowed, true);
});

/* ------------------------------------------------------------------ */
/* Onkyo eISCP                                                         */
/* ------------------------------------------------------------------ */

test('Onkyo: packet header, command bytes and discovery packet', () => {
  const packet = buildIscpPacket('PWR01');
  assert.equal(packet.length, 16 + 8);
  assert.equal(packet.subarray(0, 4).toString('ascii'), 'ISCP');
  assert.equal(packet.readUInt32BE(4), 16);
  assert.equal(packet.readUInt32BE(8), 8);
  assert.equal(packet[12], 1);
  assert.equal(packet.subarray(16).toString('ascii'), '!1PWR01\r');
  assert.throws(() => buildIscpPacket('BAD COMMAND'), /Invalid/);
  assert.throws(() => buildIscpPacket('TOOLONGCOMMANDVALUE'), /Invalid/);
  const disc = buildIscpPacket('ECNQSTN', 'x');
  assert.equal(disc.subarray(16).toString('ascii'), '!xECNQSTN\r');
});

test('Onkyo: stream parser handles split packets, several packets and noise', () => {
  const parser = new EiscpStreamParser();
  const one = buildIscpPacket('PWR01');
  const two = buildIscpPacket('MVL28');
  assert.deepEqual(parser.push(one.subarray(0, 7)), []);
  assert.deepEqual(parser.push(Buffer.concat([one.subarray(7), two])), ['PWR01', 'MVL28']);
  assert.deepEqual(parser.push(Buffer.concat([Buffer.from('junk'), buildIscpPacket('AMT00')])), ['AMT00']);
  assert.equal(parseIscpMessage(Buffer.from('!1PWR01\x1a\r\n')), 'PWR01');
  assert.equal(parseIscpMessage(Buffer.from('!xECNQSTN\r')), 'ECNQSTN');
});

test('Onkyo: normal remote keys map to OSD eISCP commands', () => {
  assert.equal(ONKYO_KEYS.up, 'OSDUP');
  assert.equal(ONKYO_KEYS.down, 'OSDDOWN');
  assert.equal(ONKYO_KEYS.left, 'OSDLEFT');
  assert.equal(ONKYO_KEYS.right, 'OSDRIGHT');
  assert.equal(ONKYO_KEYS.enter, 'OSDENTER');
  assert.equal(ONKYO_KEYS.home, 'OSDHOME');
  assert.equal(ONKYO_KEYS.menu, 'OSDMENU');
  assert.equal(ONKYO_KEYS.exit, 'OSDEXIT');
});

test('Onkyo: volume conversion follows the 0-80 and 0-100 scales', () => {
  assert.equal(decodeVolume('28', 80), 50);
  assert.equal(decodeVolume('50', 80), 100);
  assert.equal(decodeVolume('64', 80), 100);
  assert.equal(decodeVolume('32', 100), 50);
  assert.equal(encodeVolume(50, 80), '28');
  assert.equal(encodeVolume(100, 80), '50');
  assert.equal(encodeVolume(0, 100), '00');
  assert.equal(encodeVolume(50, 100), '32');
  assert.equal(encodeVolume(-5, 80), '00');
  assert.throws(() => encodeVolume('loud', 80), /Volume must be a number/);
});

/* ------------------------------------------------------------------ */
/* Samsung legacy + Tizen                                              */
/* ------------------------------------------------------------------ */

const tvFrame = (payload, tvName = 'MockTV') => {
  const name = Buffer.from(tvName, 'utf8');
  const head = Buffer.alloc(3 + name.length + 2);
  head[0] = 0x02;
  head.writeUInt16LE(name.length, 1);
  name.copy(head, 3);
  head.writeUInt16LE(payload.length, 3 + name.length);
  return Buffer.concat([head, payload]);
};

test('Samsung legacy: handshake and key frames match the 2013 protocol', () => {
  const hs = buildLegacyHandshake({ ip: '192.168.1.20', remoteId: 'roomdeck', name: 'RoomDeck' });
  assert.equal(hs[0], 0x00);
  assert.equal(hs.readUInt16LE(1), 0);
  assert.equal(hs.readUInt16LE(3), hs.length - 5);
  assert.equal(hs[5], 0x64);
  assert.equal(hs[6], 0x00);
  const key = buildLegacyKeyFrame('KEY_HOME');
  assert.deepEqual([...key.subarray(0, 5)], [0x00, 0x00, 0x00, 5 + 12, 0x00]);
  assert.equal(key.readUInt16LE(8), 12);
  assert.equal(key.subarray(10).toString('ascii'), Buffer.from('KEY_HOME').toString('base64'));

  const parser = new LegacyFrameParser();
  const granted = tvFrame(Buffer.from([0x64, 0x00, 0x01, 0x00]));
  const accepted = tvFrame(Buffer.from([0x00, 0x00, 0x00, 0x00]));
  const cut = parser.push(granted.subarray(0, 5));
  assert.deepEqual(cut, []);
  const frames = parser.push(Buffer.concat([granted.subarray(5), accepted]));
  assert.equal(frames.length, 2);
  assert.equal(frames[0].tvName, 'MockTV');
  assert.equal(classifyLegacyResponse(frames[0].payload), 'granted');
  assert.equal(classifyLegacyResponse(frames[1].payload), 'accepted');
  assert.equal(classifyLegacyResponse(Buffer.from([0x64, 0x00, 0x00, 0x00])), 'denied');
  assert.equal(classifyLegacyResponse(Buffer.from([0x0a, 0x00, 0x02, 0x00, 0x00, 0x00])), 'waiting');
  assert.equal(classifyLegacyResponse(Buffer.from([0x65, 0x00])), 'cancelled');
});

test('Samsung key maps: UA85S9AR uses KEY_CONTENTS and KEY_POWEROFF', () => {
  assert.equal(TV_KEYS.home.legacy, 'KEY_CONTENTS');
  assert.equal(TV_KEYS.home.tizen, 'KEY_HOME');
  assert.equal(TV_KEYS.power.legacy, 'KEY_POWEROFF');
  assert.equal(TV_KEYS.power.tizen, 'KEY_POWER');
  assert.equal(TV_KEYS.enter.legacy, 'KEY_ENTER');
  assert.equal(TV_KEYS.digit7.tizen, 'KEY_7');
  assert.equal(TV_KEYS.volup.legacy, 'KEY_VOLUP');
});

test('Samsung Tizen: URL, token, keys, text and app messages', () => {
  const url = buildTizenUrl({ host: '192.168.1.50', port: 8002, token: 'abc', name: 'RoomDeck' });
  assert.match(url, /^wss:\/\/192\.168\.1\.50:8002\/api\/v2\/channels\/samsung\.remote\.control\?name=/);
  assert.match(url, /&token=abc$/);
  const parsedUrl = new URL(url);
  assert.equal(Buffer.from(parsedUrl.searchParams.get('name'), 'base64').toString('utf8'), 'RoomDeck');
  assert.equal(parsedUrl.searchParams.get('token'), 'abc');
  const plain = buildTizenUrl({ host: '192.168.1.50', port: 8001, name: 'RoomDeck' });
  assert.match(plain, /^ws:\/\//);
  assert.equal(plain.includes('token='), false);

  const key = JSON.parse(buildTizenKeyMessage('KEY_HOME'));
  assert.equal(key.method, 'ms.remote.control');
  assert.equal(key.params.Cmd, 'Click');
  assert.equal(key.params.DataOfCmd, 'KEY_HOME');
  assert.equal(key.params.TypeOfRemote, 'SendRemoteKey');

  const [start, text, end] = buildTizenTextMessages('Hi TV').map((m) => JSON.parse(m));
  assert.equal(start.params.event, 'custom.remote.textReceived');
  assert.equal(text.params.DataOfCmd, 'base64');
  assert.equal(Buffer.from(text.params.Cmd, 'base64').toString('utf8'), 'Hi TV');
  assert.equal(end.params.TypeOfRemote, 'SendInputEnd');

  const app = JSON.parse(buildTizenAppMessage('111299001912'));
  assert.equal(app.params.event, 'ed.apps.launch');
  assert.equal(app.params.data.appId, '111299001912');
});

test('Wake-on-LAN: magic packet is 6 FF bytes plus 16 copies of the MAC', () => {
  const packet = buildMagicPacket('AA:BB:CC:DD:EE:FF');
  assert.equal(packet.length, 102);
  assert.deepEqual([...packet.subarray(0, 6)], [255, 255, 255, 255, 255, 255]);
  assert.deepEqual([...packet.subarray(6, 12)], [0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF]);
  assert.deepEqual([...packet.subarray(96, 102)], [0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF]);
  assert.throws(() => buildMagicPacket(''), /valid TV MAC/);
});

/* ------------------------------------------------------------------ */
/* Discovery + updater                                                 */
/* ------------------------------------------------------------------ */

test('discovery: open ports become selectable devices', () => {
  assert.equal(classifyOpenPorts('10.0.0.5', [55000])[0].protocol, 'legacy');
  const tizen = classifyOpenPorts('10.0.0.6', [8001, 8002]);
  assert.equal(tizen.length, 1);
  assert.equal(tizen[0].port, 8002);
  assert.equal(classifyOpenPorts('10.0.0.7', [8001])[0].port, 8001);
  assert.deepEqual(classifyOpenPorts('10.0.0.8', [80, 443]), []);
});

test('updater: version compare, feed parsing and update check', async (t) => {
  assert.equal(compareVersions('0.2.0', '0.1.0'), 1);
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0);
  assert.equal(compareVersions('0.1.0', '0.10.0'), -1);
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('1.0.0', '1.0.0-beta'), 1);
  assert.deepEqual(parseFeed({ tag_name: 'v0.2.0', html_url: 'https://example.test/r', body: 'Notes', published_at: '2026-12-19T00:00:00Z' }), {
    version: '0.2.0', url: 'https://example.test/r', notes: 'Notes', publishedAt: '2026-12-19T00:00:00Z'
  });
  assert.equal(parseFeed({ version: '1.2.3' }).version, '1.2.3');
  assert.throws(() => parseFeed({ version: 'latest' }), /valid version/);

  const dir = tmp(t);
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { status: 200, ok: true, json: async () => ({ tag_name: 'v0.2.0', html_url: 'https://example.test/release', body: 'Faster touchpad.' }) };
  };
  const logger = { entries: [], log(level, source, message) { this.entries.push({ level, source, message }); } };
  const updater = new Updater({ currentVersion: '0.1.0', feedUrl: 'https://example.test/feed', rootDir: dir, logger, fetchImpl, autoApply: false });
  const state = await updater.check();
  assert.equal(state.available, true);
  assert.equal(state.latest, '0.2.0');
  assert.equal(state.canApply, false);
  assert.equal(calls[0], 'https://example.test/feed');
  assert.equal(state.error, null);
  assert.ok(state.checkedAt);
});

test('updater: 404 is a quiet not-configured state and errors are shown', async (t) => {
  const dir = tmp(t);
  const notFound = new Updater({ currentVersion: '0.1.0', feedUrl: 'https://example.test/none', rootDir: dir, fetchImpl: async () => ({ status: 404, ok: false }) });
  const s1 = await notFound.check();
  assert.equal(s1.configured, false);
  assert.equal(s1.error, null);
  assert.match(s1.note, /No release feed/);

  const broken = new Updater({ currentVersion: '0.1.0', feedUrl: 'https://example.test/x', rootDir: dir, fetchImpl: async () => { throw new Error('offline'); } });
  const s2 = await broken.check();
  assert.equal(s2.available, false);
  assert.match(s2.error, /offline/);
});

test('updater: apply pulls only a clean git checkout', async (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, '.git'));
  const gitCalls = [];
  let dirty = false;
  const fetchImpl = async () => ({ status: 200, ok: true, json: async () => ({ version: '0.2.0' }) });
  const gitRunner = async (args) => {
    gitCalls.push(args.join(' '));
    if (args[0] === 'status') return dirty ? ' M src/server.js\n' : '';
    if (args[0] === 'pull') return 'Already up to date.\n';
    return '';
  };
  const updater = new Updater({ currentVersion: '0.1.0', feedUrl: 'https://example.test/feed', rootDir: dir, fetchImpl, gitRunner, autoApply: false });
  const state = await updater.check();
  assert.equal(state.canApply, true);
  const result = await updater.apply();
  assert.deepEqual(result, { ok: true, requiresRestart: true, version: '0.2.0' });
  assert.deepEqual(gitCalls, ['status --porcelain', 'pull --ff-only']);
  assert.equal(updater.snapshot().appliedVersion, '0.2.0');

  dirty = true;
  const second = new Updater({ currentVersion: '0.1.0', feedUrl: 'https://example.test/feed', rootDir: dir, fetchImpl, gitRunner, autoApply: false });
  await second.check();
  await assert.rejects(() => second.apply(), /local changes/);
  const noGit = new Updater({ currentVersion: '0.1.0', feedUrl: 'https://example.test/feed', rootDir: tmp(t), fetchImpl, gitRunner });
  await noGit.check();
  await assert.rejects(() => noGit.apply(), /not a git checkout/);
});

test('bridge: missing TV and Onkyo addresses are found on the LAN and saved', async (t) => {
  const dir = tmp(t);
  const cfg = loadConfig(dir);
  const entries = [];
  const logger = { log(level, source, message) { entries.push({ level, source, message }); } };
  const configured = { tv: null, onkyo: null };
  const tv = { on: () => {}, off: () => {}, configure: (v) => { configured.tv = v; }, start() {}, stop() {} };
  const onkyo = { on: () => {}, off: () => {}, configure: (v) => { configured.onkyo = v; }, start() {}, stop() {} };
  const deck = new RoomDeck({
    cfg, dataDir: dir, logger,
    components: { tv, onkyo, tokenStore: { get: () => '', set: () => {} } },
    discoveryFn: async () => ([
      { type: 'tv', host: '192.168.1.50', port: 55000, protocol: 'legacy' },
      { type: 'onkyo', host: '192.168.1.60', port: 60128 }
    ])
  });
  assert.equal(deck.autoDiscoverDevices, false, 'injected mock devices skip automatic search');
  deck.cfg.devices.autoFind = false;
  await deck.autoConfigureDevices();
  assert.equal(deck.cfg.devices.tv.host, '', 'auto-find off skips the search');
  await deck.autoConfigureDevices({ force: true });
  deck.cfg.devices.autoFind = true;
  assert.equal(deck.cfg.devices.tv.host, '192.168.1.50');
  assert.equal(deck.cfg.devices.tv.protocol, 'legacy');
  assert.equal(deck.cfg.devices.onkyo.host, '192.168.1.60');
  assert.equal(configured.tv.host, '192.168.1.50');
  assert.equal(configured.onkyo.host, '192.168.1.60');
  const saved = loadConfig(dir);
  assert.equal(saved.devices.tv.host, '192.168.1.50');
  assert.equal(saved.devices.onkyo.host, '192.168.1.60');
  assert.ok(entries.some((e) => /Found TV 192\.168\.1\.50 and Onkyo 192\.168\.1\.60/.test(e.message)));
});

test('routines: Stremio continue step and Onkyo Volume +1 are allowed', (t) => {
  const dir = tmp(t);
  const cfg = loadConfig(dir);
  const next = applyConfigPatch(cfg, {
    routines: [{
      name: 'Stremio night',
      steps: [
        { action: 'onkyo.power', payload: { on: true }, delayMs: 700 },
        { action: 'onkyo.input', payload: { code: '10' }, delayMs: 500 },
        { action: 'onkyo.volumeStep', payload: { delta: 1 }, delayMs: 300 },
        { action: 'pc.stremioContinue', payload: {}, delayMs: 400 }
      ]
    }]
  });
  assert.equal(next.routines.length, 1);
  assert.deepEqual(next.routines[0].steps.map((s) => s.action), ['onkyo.power', 'onkyo.input', 'onkyo.volumeStep', 'pc.stremioContinue']);
  assert.equal(next.routines[0].steps[1].payload.code, '10');
  assert.equal(next.routines[0].steps[2].payload.delta, 1);
  assert.throws(() => applyConfigPatch(cfg, { routines: [{ steps: [{ action: 'pc.stremioBogus' }] }] }), /not allowed/);
});

test('Stremio: reads the sign-in key from WebView2 storage and picks the newest Continue Watching item', async (t) => {
  const dir = tmp(t, 'stremio-');
  const key = 'abcDEF1234567890_-+abcdefghijklmnopqrstu=';
  fs.writeFileSync(path.join(dir, '000005.ldb'), `profile \u0000 "auth":{"key":"${key}"`, 'latin1');
  assert.equal(readStremioAuthKey([dir]), key);
  assert.equal(readStremioAuthKey([path.join(dir, 'missing')]), '');

  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, json: async () => ({ result: [
      { _id: 'tt1', name: 'Older', type: 'movie', state: { timeOffset: 100, lastWatched: '2026-12-01T10:00:00Z', video_id: 'tt1' } },
      { _id: 'tt2', name: 'Landman', type: 'series', state: { timeOffset: 500, lastWatched: '2026-12-25T02:38:02Z', video_id: 'tt2:2:9' } },
      { _id: 'tt3', name: 'Done', type: 'movie', state: { timeOffset: 0, lastWatched: '2026-12-26T00:00:00Z', video_id: 'tt3' } },
      { _id: 'tt4', name: 'Removed', type: 'series', removed: true, state: { timeOffset: 300, lastWatched: '2026-12-26T00:00:00Z', video_id: 'tt4:1:1' } },
      { _id: 'tt5', name: 'Other', type: 'other', state: { timeOffset: 300, lastWatched: '2026-12-26T00:00:00Z', video_id: 'tt5' } }
    ] }) };
  };
  const item = await firstContinueWatching({ authKey: 'test-key', fetchImpl });
  assert.equal(item.id, 'tt2');
  assert.equal(item.name, 'Landman');
  assert.equal(item.link, 'stremio:///detail/series/tt2/tt2:2:9');
  assert.equal(buildStremioLink({ type: 'movie', id: 'tt3', videoId: 'tt3' }), 'stremio:///detail/movie/tt3');
  assert.equal(calls[0].url, 'https://api.strem.io/api/datastoreGet');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.collection, 'libraryItem');
  assert.equal(body.all, true);
  assert.equal(body.authKey, 'test-key');

  await assert.rejects(
    () => firstContinueWatching({ authKey: 'k', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ result: [] }) }) }),
    /Continue Watching/
  );
  await assert.rejects(() => firstContinueWatching({ authKey: 'k', fetchImpl: async () => ({ ok: false, status: 500 }) }), /HTTP 500/);
  await assert.rejects(() => firstContinueWatching({ authKey: 'k', fetchImpl: async () => { throw new Error('offline'); } }), /Could not reach Stremio/);
  await assert.rejects(() => firstContinueWatching({ storageDirs: [path.join(dir, 'none')], fetchImpl }), /not signed in/);
});

test('Stremio: resumeStremio sends the item title to the PC helper', async () => {
  const pc = new PcController({ platform: 'win32' });
  const writes = [];
  pc.child = {
    stdin: {
      write(line) {
        writes.push(line);
        const [id] = line.split('\t');
        setTimeout(() => {
          const waiter = pc.pending.get(id);
          if (!waiter) return;
          clearTimeout(waiter.timer);
          pc.pending.delete(id);
          waiter.resolve('OK');
        }, 0);
      }
    }
  };
  pc.state.ready = true;
  assert.equal(await pc.resumeStremio('Landman'), 'OK');
  assert.equal(writes[0].split('\t')[1].trim(), `stremio-resume ${Buffer.from('Landman', 'utf8').toString('base64')}`);
  assert.equal(await pc.resumeStremio(), 'OK');
  assert.equal(writes[1].split('\t')[1].trim(), 'stremio-resume');
});

test('auto-update: the desktop shell window does not block a bridge update', async (t) => {
  const dir = tmp(t);
  const cfg = loadConfig(dir);
  cfg.ui.autoUpdate = true;
  const updater = new EventEmitter();
  updater.state = { available: true, canApply: true, applying: false, latest: '9.9.9' };
  updater.snapshot = () => updater.state;
  updater.start = () => {};
  updater.stop = () => {};
  let applied = 0;
  updater.apply = async () => { applied += 1; updater.state = { ...updater.state, available: false, appliedVersion: '9.9.9' }; return { ok: true, requiresRestart: true, version: '9.9.9' }; };
  const dev = () => ({ on() {}, off() {}, start() {}, stop() {}, configure() {}, snapshot: () => ({}) });
  let restarted = 0;
  const deck = new RoomDeck({
    cfg, dataDir: dir, logger: null, updater, restart: () => { restarted += 1; }, autoApplyIdleMs: 5,
    components: { pc: dev(), tv: dev(), onkyo: dev(), tokenStore: { get: () => '', set: () => {} } }
  });
  t.after(() => deck.stop());

  const phoneWs = { readyState: 0, send() {}, close() {} };
  const desktopWs = { readyState: 0, send() {}, close() {} };
  deck.clients.set(phoneWs, { desktopLocal: false });
  deck.clients.set(desktopWs, { desktopLocal: true });
  deck._maybeAutoApply();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(applied, 0, 'a connected phone blocks the automatic update');

  deck.clients.delete(phoneWs);
  deck._maybeAutoApply();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(applied, 1, 'only the desktop window is connected: the bridge updates');
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(restarted, 1, 'the desktop app gets the restart callback after an automatic update');
});
