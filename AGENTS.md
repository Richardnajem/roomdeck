# RoomDeck — AI guide

Installable OLED-safe PWA remote for a Galaxy S24 Ultra. The bridge runs on the Windows PC (Node.js, ESM, no build step) and serves the phone interface over local HTTPS. Three tabs: **Remote Mouse** (Acer Predator PC), **TV Remote** (Samsung UA85S9AR, 2013 legacy protocol), **Onkyo Remote** (Onkyo TX-NR626, eISCP).

Read this before editing. Verify with `npm test` (19 tests: unit + bridge integration against mock TV/Onkyo/PC over real WebSocket, plus UDP discovery and auto device discovery).

## Run

```
start.bat              installs deps if missing, runs the bridge, restarts it on exit code 75
npm start              node src/server.js
npm run new-code       new pairing code, clears the paired phone
npm test               node --test tests/*.test.js
```

Default ports: HTTPS PWA `8443`, HTTP certificate setup page `8080`. If either default is busy and the matching `ROOMDECK_*_PORT` env var is not set, `createRoomDeckServer` (`autoPorts: true`) uses the next free port and logs it; the bridge window and setup page print the actual ports. Config, certificates and token hash are in `data/config.json` (git-ignored, created on first run). Read the bridge window for the pairing code and LAN URLs. Do not commit `data/`, `tmp/` or `node_modules/`.

## Where to edit

| Change | File |
|---|---|
| Defaults, validation, saved settings, pairing code, update feed | `src/config.js` |
| Pairing logic, token hashing, wrong-code rate limit | `src/auth.js` |
| Local CA + server certificate, SAN update on IP change | `src/certs.js` |
| HTTPS server, HTTP setup page, `/api/session`, `/api/pair`, static files, CSP, WS upgrade | `src/app.js` |
| Action list (`pc.*`, `tv.*`, `onkyo.*`, `config.save`, `config.backup`, `config.restore`, `routine.run`, `routine.save`, `routine.delete`, `discover.start`, `update.*`), PC helper (PcController is created by default when no component is injected), routine scheduler, state broadcast, auto-apply | `src/roomdeck.js` |
| Windows input helper (mouse, keys, text, media, volume, launchers, windows, power) | `src/pc.js` + `src/pc-agent.ps1` |
| Samsung legacy 2013 protocol and Tizen remote, key maps, WOL | `src/samsung.js` |
| Onkyo eISCP framing, commands, volume scale, discovery | `src/onkyo.js` |
| LAN port scan (TV 55000/8001/8002, Onkyo 60128) | `src/discovery.js` |
| Release feed + git self-update + restart handoff | `src/updater.js` |
| Bridge window output, QR codes, exit code 75 restart | `src/server.js` + `start.bat` |
| Desktop app window (starts the bridge, shows phone + desktop GUI in iframes with a Phone / Desktop / Both switch, Phone setup panel with QR codes, pairing code and New code) | `electron/main.mjs` + `electron/preload.cjs` + `electron/shell.html` + `electron/shell.css` + `electron/shell.js` |
| Phone UI markup | `public/index.html` |
| Phone UI styling (pure black OLED theme) | `public/styles.css` |
| Phone UI logic (websocket, touchpad, sheets, sliders, settings, dim, SW) | `public/app.js` |
| Offline shell + app update flow | `public/sw.js` + `public/manifest.webmanifest` |
| Icons | regenerate with `python scripts/make-icons.py` |
| Tests | `tests/unit.test.js`, `tests/integration.test.js` |

## Protocol facts to keep

- **PC**: `RoomDeck` creates `new PcController({ logger })` itself when `components.pc` is not supplied; do not pass `pc: null` in server code or the helper never starts and every PC action says "PC helper is not ready yet". `pc.click` payload is `{ button, click }`, **not** `{ action }` — top-level `action` names the command and a second `action` key overwrites it; the same applies to `id` (use `routineId` for routines). `pc.media` uses `{ media }`; `pc.power` uses `{ power }`. Mouse move/scroll are fire-and-forget (`sendFire`). The PowerShell helper reads `seq<TAB>command` lines and answers `seq<TAB>OK` or `seq<TAB>ERR`.
- **Samsung legacy (UA85S9AR, 2013)**: TCP 55000. `TV_KEYS.search` (`KEY_SEARCH`, both protocols) is wired to the Search button in the TV Apps sheet.

## Wake-on-LAN (PC)

- `config.devices.pc.mac` holds the PC MAC (validated by `cleanMac`).
- Phone path: the Android plugin `WakeOnLanPlugin` (`@CapacitorPlugin(name = "WakeOnLan")`, method `wake({ mac })`) sends the 102-byte magic packet on UDP 9 and 7 to each non-VPN IPv4 interface broadcast (bound to that interface) with 255.255.255.255 as fallback. `app.js` `wakePc()` calls `window.Capacitor.Plugins.WakeOnLan.wake({ mac })`; this works while the PC is asleep and the bridge is offline. The PC tab notice (`#pcNotice`), the PC power sheet and Settings all expose it.
- Bridge path: action `pc.wake` calls `sendWakeOnLan(mac)` from `src/samsung.js`. It only works while the bridge is running (for example from a browser).
- When `connStatus !== 'online'`, the PC chip shows Offline and the PC notice shows the Wake PC button, even with a stale cached `pc.ready`.
- Windows setup the user must do: enable Wake-on-LAN on the network adapter (Power Management → Allow this device to wake the computer) and in BIOS/UEFI. Ethernet is the reliable path. Handshake payload: `0x64,0x00 + lenLE(b64(desc)) + lenLE(b64(id)) + lenLE(b64(name))`; key payload `00 00 00 + lenLE(b64(KEY_*))`. Granted `64 00 01 00`; denied `64 00 00 00`; accepted `00 00 00 00`; waiting starts `0x0a`; cancelled `0x65`. Legacy key names: home `KEY_CONTENTS`, power `KEY_POWEROFF`. No typed text and no direct app launch.
- **Samsung Tizen (optional)**: WSS 8002 (or WS 8001) `/api/v2/channels/samsung.remote.control?name=<b64>&token=...`. Key message `ms.remote.control` → `SendRemoteKey`; text uses `custom.remote.textReceived` + `SendInputString` (base64) + `SendInputEnd`; apps use `ed.apps.launch`. Token saved through `TokenStore`.
- **Onkyo eISCP**: TCP 60128. Packet = 16-byte header (`ISCP`, BE32 16, BE32 data length, version 1, 3 zero bytes) + `!1<CMD>\r`. Parser strips `!1` and trailing `\x1a\r\n`. Volume 0–100% ↔ raw hex 0–80 by default (`MVL28` = 50%), configurable 0–100. Inputs: BD/DVD `10`, CBL/SAT `01`, GAME `02`, PC `05`, AUX `03`, TV/CD `23`, PHONO `22`, NET `27`, USB `29`, BLUETOOTH `2E`, FM `24`, AM `25`. Power `PWR00/01`, input `SLIxx`, mode `LMDxx`/`LMDUP`/`LMDDOWN`, Zone 2 `ZPW/ZVL/ZMT/ZSL`, queries end in `QSTN`, discovery `ECNQSTN`.
- **LAN discovery (phone → PC)**: the bridge listens on UDP `45678` (`ROOMDECK_UDP_PORT`). A phone sends the text `ROOMDECK_DISCOVER` to the broadcast address; the bridge replies with JSON `{ type: 'roomdeck', httpsPort, httpPort, version, urls }`, where `urls` lists `https://<ip>:<httpsPort>` for every LAN address in `localAddresses()` order (Wi-Fi first). It sends the reply from the listening socket and again from a socket bound to each LAN IP, so a VPN or virtual adapter on the PC cannot send the reply with the wrong source address. `BridgeDiscoveryPlugin.java` (Capacitor plugin `BridgeDiscovery`, method `discover()` returning `{ url, urls }`) sends the request from one socket bound to each network interface, skips VPN-only interfaces, and returns every URL from the reply plus the reply source address. `public/app.js` `discoverBridge()` tries each URL with a short `probeBridge(base, 1800, 1)` and uses the first that answers. Never accept `127.0.0.1`/`localhost` as a bridge address on the phone.
- **Auto device discovery (PC → TV/Onkyo)**: `RoomDeck.start()` calls `autoConfigureDevices()` when `cfg.devices.tv.host` or `cfg.devices.onkyo.host` is empty and `cfg.devices.autoFind` is not `false`. It runs `discoveryFn`, saves the first TV (host/protocol/port) and first Onkyo host, calls `_applyConfig`, and logs `Found TV … and Onkyo …`; `_scheduleAutoFind()` retries every 60 s while an address is missing. Action `discover.auto` runs the search at once (`{ force: true }` bypasses the `autoFind` toggle). Injected mock components skip the start-up search in tests.
- **Connect link / QR auto-pair**: the desktop Phone setup panel builds `https://<LAN-IP>:<port>/?code=<pairCode>` and a QR for it, plus a QR for the APK release page. `public/app.js` reads `?code=` (or `#code=`), posts `/api/pair` automatically, stores the token and removes the code from the URL. In the APK, `QrScanPlugin.java` (Capacitor plugin `QrScan`, `scan()` → `{ text }`) uses Google's `play-services-code-scanner` (no camera permission); `scanQrConnect()` + `parseConnectText()` in `public/app.js` require a `?code=NNNNNN` or a bare 6-digit code, then connect and pair. The scan buttons (`#bridgeQr`, `#pairQr`) show only when `Capacitor.Plugins.QrScan` exists. In-app update: `AppUpdatePlugin.java` (`info()`, `latest()` native GitHub check, `install({ url })` download + FileProvider installer; needs `REQUEST_INSTALL_PACKAGES`), wired to `#bridgeUpdate`/`#pairUpdate` (`updateAndroidApp()` in `public/app.js`); shows only when `Capacitor.Plugins.AppUpdate` exists. `MainActivity.java` replaces the WebViewClient with a `BridgeWebViewClient` that calls `handler.proceed()` on SSL errors only for private LAN hosts (10/8, 172.16/12, 192.168/16, 127/8, localhost, *.local). Settings has a Connection card (Reconnect now, Find my PC again, Change address, `ui.autoReconnect` toggle) and the device card has `devices.autoFind` + **Auto-find TV & Onkyo** (`discover.auto`). `ui.autoReconnect: false` stops the WebSocket retry loop; `online` and `visibilitychange` trigger an immediate reconnect.
- **Routines, schedules, widgets, designs**: `config.routines` holds `{ id, name, steps: [{ action, payload, delayMs }], schedule: { enabled, time, days } }`. `routine.save` validates steps with `cleanRoutines` (whitelist of actions; `pc.power` only lock/sleep/monitoroff). The bridge checks schedules every 20 s with `_tickSchedules()` and runs a routine at most once per minute. `routine.run` and `routine.delete` take `{ routineId }` — never `{ id }` because the WS request `id` overwrites it. `config.ui.design` is one of `classic | art | neon | big | glass | ember | ocean | mono` (CSS `body[data-design]`); `config.ui.widgetsByTab` switches the `status`, `routines`, `media` (big media remote, PC tab only) and `onkyo` (receiver remote, Onkyo tab only) widgets per tab; `config.ui.widgetOrderByTab` sets each tab's order (drag the ⋮⋮ handle or the widget header, or use the arrows in the Widgets sheet). Each tab has a widget button in its header that opens the sheet on that tab. `config.ui.widgets`/`widgetOrder` remain as the legacy fallback. The Onkyo remote widget has a D-pad (OK/Back/Home/Menu/Quick) wired to `onkyo.key` (`ONKYO_KEYS`: OSDUP/OSDDOWN/OSDLEFT/OSDRIGHT/OSDENTER/OSDEXIT/OSDHOME/OSDMENU/OSDQUICK); the media remote has −10s / +10s buttons that send the Left/Right arrow keys through `pc.key`; `config.ui.longPress` is `drag` or `right` for the touchpad long press; `config.ui.checklistDone` hides the first-run checklist. `config.devices.pc.apps` holds custom apps `{ id, name, target, args }`; `pc.launch` with a matching app id calls `PcController.launchCustom`, otherwise a built-in preset (`PC_LAUNCHERS`, including `stremio`, `arbbot` and `harbor` — Harbor launches the Windows Start app `shell:AppsFolder\app.harbor`). `pc.move`/`pc.scroll` are coalesced in `PcController` and sent as one `move`/`scroll` line every 6 ms so fast swipes do not lag; the phone sends coalesced pointer samples every 3 ms and the PowerShell helper does not print a reply line for move/scroll. The PC tab shows the touchpad above its widgets. The APK opens the app even when no bridge is found yet: it shows cached state, keeps searching every 7 s in the background, and the offline banner Retry also runs discovery. `config.devices.onkyo.volumeLimit` caps the volume in `onkyo.volume` / `onkyo.volumeStep`. `config.backup` returns a backup object; `config.restore` takes `{ backup }` and re-applies it through `applyConfigPatch`. The phone queues device commands in `offlineQueue` while offline and sends them on reconnect.
- **State shape**: the phone expects the fields produced by `RoomDeck.snapshot()` — `config`, `pc`, `tv`, `onkyo`, `update`, `discovery`, `catalogs`. If you add or rename a field, update `blankState()`, `render()` and any sheet that reads it in `public/app.js`, and update the integration test.

## Conventions and gotchas

- Pure black OLED-safe interface: background `#000`, muted accents, no bright large white blocks. Keep the auto-dim overlay (`#dim`) and drifting clock.
- Phone errors must be visible: bridge logs go to the Activity log sheet (pulse icon + unread badge for errors) and errors on the phone show a toast. Use `logger.log(level, source, message)` on the bridge.
- WebSocket actions: `{ id, action, ...payload }`. With an `id`, the bridge replies `{ type: 'result', id, ok, data | error }`; without an `id` errors are logged only. Do not put a payload key named `action` beside the command name.
- Pairing code and token hash are never sent to the phone (`publicConfig()` removes them). Tokens are SHA-256 hashes stored in `data/config.json` through `TokenStore`.
- CSP is strict: static `/app.js` is a module; no inline scripts. SVG icons live in the sprite in `index.html`.
- Service worker is network-first for page/static, never caches `/api/*`; a new worker claims clients and the app shows "App update ready" and idle-reloads.
- Desktop shell: the main process removes `X-Frame-Options` and `frame-ancestors` only for the loopback bridge URL so `electron/shell.html` can frame `https://127.0.0.1:<port>/?desktop=1`. The phone iframe is 412 px wide (phone layout); the desktop iframe is wide (sidebar layout). `DESKTOP_APP` skips pairing and connects over the loopback WebSocket (`desktopLocal: true`).
- Desktop shell pairing panel: `preload.cjs` exposes `window.roomdeckInfo.get()` and `.newCode()` through IPC (`bridge:info`, `bridge:new-code` in `electron/main.mjs`). `bridge:new-code` writes a new pairing code with `saveConfig`, clears `tokenHash`, closes the current WebSocket clients, and returns fresh URLs + QR data URLs (`qrcode` package, `img-src data:` in the shell CSP). The selected view mode is stored in `localStorage` under `roomdeck.shell.mode`.
- Auto-update is deliberately conservative: only `git status --porcelain` clean + `git pull --ff-only`; it waits for idle with no phone connected (4 s), then exits with code **75** so `start.bat` restarts the bridge. A default GitHub feed 404 means "not configured yet" and is quiet, not an error.
- The Windows helper only runs on `win32`. PC actions throw friendly errors when the helper is unavailable; TV/Onkyo still work.
- Certificates are generated with `node-forge` (RSA 2048). Reuse the existing CA; regenerate the server cert when the LAN IP changes. Fingerprint uses Node's `crypto.X509Certificate` (forge's fingerprint helper does not accept sha256 in this version).
- Tests must not touch real devices: use mock TCP/WS servers and a temp data dir. `tests/integration.test.js` has reusable mock legacy TV, mock eISCP Onkyo, mock PC, and a Tizen ws mock. A visual check script is kept in `tmp/` (git-ignored) and needs `npm install --no-save playwright-core`; it mocks all components and uses Chrome at 412×915.

## Known limits

- UA85S9AR is a 2013 TV: no text entry or direct app launch; Wake-on-LAN only if wired Ethernet and TV firmware supports it.
- Real hardware behaviour (TV Allow prompt, Onkyo Network Standby, phone CA trust, PWA install prompt) is not covered by automated tests — say so rather than claiming it works.
- No local secrets are committed; `data/` (pairing code, token hash, CA key), `release/`, `tmp/`, the release keystore and `android/keystore.properties` are git-ignored. The APK is release-signed with that key; Play Protect still shows the normal "unknown developer" warning for apps not installed from Google Play.
- Remote Mouse is detected only; it is not used to drive the PC.

## Release rule

Published at `github.com/Richardnajem/roomdeck` (public). Each release ships `RoomDeck-<version>.apk` (release build, signed with the local release key in `android/roomdeck-release.keystore` + `android/keystore.properties`, both git-ignored; never commit or delete them or the phone can no longer upgrade in place) plus `release/RoomDeck-<version>-x64.exe` (installer) and `release/RoomDeck-Portable-<version>.exe`. `android/app/build.gradle` takes `versionName`/`versionCode` from `package.json` (code = major*10000 + minor*100 + patch), and `scripts/build-android.cjs` runs `assembleRelease` and fails if the keystore is missing. Run `release.bat` from this folder: bump `package.json` → `npm test` → `npm run cap:android` → `npm run build:exe` → commit + push `main` → `gh release create v<version>` with the APK and both EXEs attached. Update the root `PROJECTS.json`, `AGENTS.md` and `REPORTS.md` when a release goes out. `data/`, `release/`, `tmp/` and `*.apk` stay git-ignored.
