# RoomDeck

A local, installable remote for a Galaxy S24 Ultra. One PWA has three tabs:

1. **Remote Mouse** — Acer Predator Helios Neo 16S AI (Windows PC)
2. **TV Remote** — Samsung UA85S9AR + One Connect Box
3. **Onkyo Remote** — Onkyo TX-NR626 AV receiver

A small Node.js bridge runs on the PC. It serves the phone interface over HTTPS on your local network, keeps the pairing token, and talks to the three devices. The phone interface is pure black with muted colours, an auto-dim overlay and a drifting clock for OLED burn-in protection.

## Folder layout

```
RoomDeck/
  start.bat              one-click start (restarts the bridge after an auto-update)
  src/server.js          CLI: prints the pairing code, URLs and QR codes
  src/app.js             HTTPS PWA server + HTTP certificate setup page + WebSocket
  src/roomdeck.js        actions, state broadcasts, config apply
  src/config.js          config.json, validation, pairing code reset
  src/auth.js            pairing code + token hashing + attempt limiter
  src/certs.js           local CA and server certificate (node-forge)
  src/pc.js              PC helper controller + Remote Mouse detection
  src/pc-agent.ps1       Windows SendInput helper (mouse, keys, text, windows, media, power)
  src/samsung.js         legacy 2013 remote (port 55000) + Tizen remote (8001/8002) + WOL
  src/onkyo.js           Onkyo eISCP (TCP 60128), master + Zone 2, raw commands
  src/discovery.js       local /24 scan for TV and receiver ports
  src/updater.js         release feed check + git pull self-update
  src/store.js           token storage and activity log
  electron/main.mjs      desktop app: starts the bridge and opens the shell window
  electron/shell.html    desktop shell: phone GUI + desktop GUI side by side with a Phone / Desktop / Both switch
  public/                PWA (index.html, styles.css, app.js, sw.js, manifest, icons)
  tests/                 node:test unit + integration tests with mock devices
```

## Requirements

- Windows PC with Node.js 20 or newer (tested on Node 22).
- Phone and PC on the same Wi-Fi/LAN.
- Chrome on the phone (Samsung Internet can also install PWAs; the steps below use Chrome).
- No cloud account and no internet connection is needed for normal use.

## First-time setup

1. **Start the bridge on the PC.** Double-click `RoomDeck\start.bat`, or run:

   ```
   npm install
   npm start
   ```

   The bridge window shows the **pairing code**, the **setup address** (`http://<PC-IP>:8080/`), the **phone app address** (`https://<PC-IP>:8443/`) and two QR codes. Allow Node.js on **Private networks** if Windows Firewall asks.

2. **Install the local certificate on the phone (once).** Open the setup address on the S24 Ultra and follow the steps on the page, or use its "Download RoomDeck CA certificate" button. Then install it in Android:
   **Settings → Security and privacy → More security settings → Install a CA certificate → CA certificate → Install anyway**, and pick the downloaded file. If Chrome saved it with a `.bin` or `.crt` name, use **Files** to select it.
   This is a certificate made on your PC for this local bridge only. The phone needs it because Chrome installs PWAs only from HTTPS. The setup page itself is HTTP and only serves the certificate and instructions.

3. **Install RoomDeck as an app.** Open the phone app address in Chrome. Open the menu (⋮) and choose **Install app** / **Add to Home screen**. From the installed app or from Chrome, open **Settings → Install & updates** to confirm it is installed. RoomDeck then opens full screen from your home screen or app drawer.

4. **Pair once.** Type the 6-digit code from the bridge window. The pairing token stays on the phone. To pair a different phone, or reset a lost phone, stop the bridge and run `npm run new-code` (or `node src/server.js --new-code`), then start the bridge again. The old phone is disconnected.

5. **Add the TV and receiver.** Open **Settings** in the app:
   - **TV IP address** and **Onkyo receiver IP address**: you can leave them empty. When the bridge starts, it searches the local network and fills the first TV and receiver it finds, saves them, and connects. The phone then shows them without any typing. This is the **Find TV and Onkyo automatically** setting (on by default); if an address is still empty the bridge retries every minute. **Auto-find TV & Onkyo** runs the search at once.
   - You can still set them by hand, tap **Find devices** to scan and **Use** a result, or use **Save & reconnect**. Volume scale: **0–80** is the TX-NR626 default.

## Device notes

### Tab 1 — Remote Mouse (Acer Predator PC)

- Touchpad gestures: swipe with one finger to move, tap to click, two fingers to scroll. Coalesced pointer samples and a 3 ms send interval keep fast swipes responsive; the touchpad sits above the widgets on this tab. On-screen **Left / Right / Middle** buttons send clicks. **Hold** holds the left button down for dragging (tap it again, or lift the finger, to release).
- Sheets for **Keyboard** (typing, sticky Ctrl/Alt/Shift/Win, keys and shortcuts), **Media** (play/pause, −10s / +10s which send the Left/Right arrow keys, PC volume, browser and slide shortcuts), **Apps** (open URLs, launch built-in apps including Stremio, ArbBot and Harbor, list and switch open windows) and **Power** (lock, sleep, monitor off, restart, shut down, cancel shutdown). Restart and shut down ask for confirmation first.
- **Widgets**: the top-bar widget button, or the widget button in each tab's header, opens the Widgets sheet on that tab. Each tab has its own switches and order for the status strip, routines strip, media remote (Remote Mouse only) and Onkyo remote (Onkyo tab only). Drag the ⋮⋮ handle or a widget header to move it, or use the ↑/↓ arrows in the sheet.
- PC control uses the built-in PowerShell helper (`src/pc-agent.ps1`, Windows SendInput). The PC must be unlocked and RoomDeck running on its desktop for input to land.
- If the **Remote Mouse** app is running, RoomDeck detects it and shows its version. It is not driven through Remote Mouse.
- On non-Windows bridges the PC tab reports the helper as unavailable; the TV and Onkyo tabs still work.

### Tab 2 — TV Remote (Samsung UA85S9AR + One Connect Box)

- The UA85S9AR is a 2013 model. It uses Samsung's legacy remote protocol on TCP **55000**. The first time, the TV asks you to choose **Allow** for "RoomDeck" — accept with the TV's own remote. If you choose Deny, restart the connection from **Reconnect** after allowing it on the TV.
- Keys are mapped for this model: Home uses `KEY_CONTENTS` (Smart Hub) and Power-off uses `KEY_POWEROFF`.
- The remote cannot type text or open apps directly on a 2013 TV. The **Apps** sheet explains this and its Tizen-only buttons stay disabled. Use the D-pad and **Home** to open apps from Smart Hub.
- **Wake TV / Turn off**: when connected, the power button sends the TV power key. When disconnected and a MAC is set, it sends Wake-on-LAN. The TV must be on Ethernet and must support Wake-on-LAN; if not, turn it on with its own remote.
- Newer Samsung Tizen TVs (2016+, WebSocket 8001/8002, token approval) are supported if you select **Tizen** or use auto-detect. App launch and text sending work only on Tizen.

### Tab 3 — Onkyo Remote (Onkyo TX-NR626)

- Talks eISCP over TCP **60128**. Turn on **Network Standby** in the receiver setup so it can wake from the app. Close the official Onkyo Remote app if it refuses to share the connection (wait a minute, then reconnect).
- Master volume, mute, power, 12 selectable inputs, listening modes (list + previous/next), **Zone 2** (power, volume, mute, inputs) and **Advanced · raw eISCP command** for any command such as `DIM01`, `MVL32` or `SLI10`.
- State comes from the receiver's replies. The volume slider is shown as a 0–100% scale; the default maps to the TX-NR626's 0–80 raw scale. If your model uses 0–100 raw steps, change the volume scale in Settings.
- The Onkyo remote widget on this tab also has a normal remote pad: Up/Down/Left/Right, OK, Back, Home, Menu and Quick (eISCP `OSD*` keys).

## OLED guard, logging and updates

- **OLED guard**: the interface stays pure black (`#000`) by default. **Settings → OLED guard & touch** sets auto-dim (Never, 30 s, 1 min, 2 min, 5 min), dim strength (60/75/85% black), touchpad speed, keep-awake (screen wake lock) and haptics. The dim overlay shows a dim clock that shifts a few pixels each minute. Tap anywhere to wake.
- **Activity log**: the pulse icon in the header opens the log. Errors show an unread badge and a toast on the phone. The bridge window also prints its log.
- **Phone app updates**: the service worker loads the app shell network-first, so a new version arrives on the next reload. When a new worker takes control, a banner appears: **App update ready → Reload**. Reload happens automatically after 8 seconds idle if no sheet is open.
- **Bridge updates**: the bridge checks the release feed at startup, every 30 minutes, when a phone connects after 5 minutes, and on **Settings → Check for updates**. If the feed has a newer version and RoomDeck is a clean git checkout, **Install** pulls with `git pull --ff-only` and restarts; it also applies automatically after a short idle period when no phone is connected. `start.bat` restarts the bridge when it exits with code 75. The Android app also checks GitHub for a newer APK when it opens, every 6 hours and when it returns to the screen, and shows an **Android update** banner with an Install button.
  The default feed is `https://api.github.com/repos/Richardnajem/roomdeck/releases/latest`. The public repository exists; publish releases tagged `vX.Y.Z` with `release.bat` or `gh release create`, or set a release feed URL in **Settings → Advanced** or `ROOMDECK_UPDATE_URL`. Bump `package.json` for each release. Without a git checkout, the bridge can still tell you that a release exists and open its page, but cannot install it.

## Security and network

- The bridge binds all interfaces on your LAN. The phone app is HTTPS with a certificate from the local RoomDeck CA. The HTTP port (8080 by default) serves only the CA certificate and setup steps. If 8443 or 8080 is already used by another app (for example Tomcat), the bridge picks the next free ports and prints them in the bridge window and Activity log.
- The WebSocket requires the paired token. Wrong pairing codes are rate-limited; pairing attempts lock the phone IP for a few seconds after repeated failures. Use **Settings → Forget this phone** (or `npm run new-code` on the PC) to revoke access.
- Anyone on your LAN with the pairing code can control the PC, TV and receiver. Keep the code private and use RoomDeck only on a trusted home network. Do not port-forward the bridge to the internet.
- Config and certificates live in `RoomDeck/data/` and are git-ignored. The CA private key stays on the PC.

## Environment variables

| Variable | Default | Use |
|---|---|---|
| `ROOMDECK_HTTPS_PORT` | `8443` | PWA port (takes the next free port if 8443 is busy, unless set here) |
| `ROOMDECK_HTTP_PORT` | `8080` | certificate setup page port (takes the next free port if 8080 is busy, unless set here) |
| `ROOMDECK_HOST` | `0.0.0.0` | bind address |
| `ROOMDECK_DATA_DIR` | `RoomDeck/data` | config, token, certificates |
| `ROOMDECK_UPDATE_URL` | GitHub feed above | override release feed |
| `ROOMDECK_DISABLE_UPDATE_CHECK` | — | set `1` to disable feed checks |

## Install the Android APK

1. Download `RoomDeck-<version>.apk` from the latest GitHub release of `Richardnajem/roomdeck` (or use the copy in the `RoomDeck` folder).
2. Copy it to the phone (or open the release page on the phone) and tap the file. If an older debug-signed RoomDeck is installed, uninstall it once first: Android will not replace it with a different signing key.
3. Allow "Install unknown apps" for your file manager or browser if Android asks, then tap **Install**. If Google Play Protect says "unknown developer", that is normal for an app not from the Play Store: tap **More details → Install anyway**. Google adds that warning to every app installed outside the Play Store; only a Play Store listing removes it completely.
4. The APK is the phone app. It needs the bridge running on the PC (`start.bat` or the desktop app). The APK finds the PC bridge by itself on the local Wi-Fi and reconnects to it on every launch. On first use, install the RoomDeck CA certificate from the setup address in the PC's **Phone setup** panel, then type the 6-digit pairing code once. After that the app opens straight into the remote.

The APK is a release build signed with the RoomDeck release key (`CN=Richard Najem, OU=RoomDeck`, RSA 2048). The key files stay on this PC only: `android/roomdeck-release.keystore` and `android/keystore.properties` are git-ignored. Keep a backup of them: every future APK must use the same key to upgrade in place, otherwise Android asks to uninstall the old app first.

## Tests and checks

```
npm test            # 19 node:test tests: protocol framing, config/auth, updater, UDP discovery,
                    # auto device discovery, and end-to-end mock TV + mock Onkyo + mock PC through the real bridge
npm run new-code    # new pairing code, disconnect paired phones
npm run cap:android # rebuild RoomDeck-<version>-debug.apk
release.bat         # bump -> verify -> APK + EXEs -> commit/push -> GitHub release
```

The tests use mock devices and temporary folders. They do not touch your real PC input, TV or receiver.

## What was checked, and what was not

Desktop app window:

- `npm run electron` (or the installed RoomDeck EXE) opens a window with three views of the same remote: **Phone** (412 × 915 layout), **Desktop** (full sidebar layout) and **Both** (side by side). Use the buttons at the top to switch; the window remembers the last view. Both views talk to the same local bridge.
- **Phone setup** (button in the top-right) opens a panel with the live pairing code and four QR codes: the certificate setup page, a **connect link** (`https://<PC-IP>:<port>/?code=<pairing code>`) that opens RoomDeck in Chrome and pairs by itself, the Android APK download release page, and the plain app address. Each has a copy button. **New code & disconnects old phone** creates a new pairing code and drops an old paired phone (same as `npm run new-code`).
- **Ways to connect the phone** (use whichever works): the APK finds the PC automatically over the local Wi-Fi (UDP 45678) and retries while offline; **Scan QR code from PC** inside the APK (uses Google's on-device code scanner, no camera permission) on the connect screen or pair screen, which reads the PC's connect QR and pairs by itself; **Update app** on the connect or pair screen checks GitHub, downloads the newest APK and opens Android's installer (it asks once for permission to install apps); the APK accepts the RoomDeck local certificate for private LAN addresses, so the certificate is optional for the app; scan the PC connect QR with the phone camera (Chrome PWA, pairs by itself); or type the address and code by hand. The app remembers the last bridge, reconnects when it comes back and when the phone wakes, and retries until it succeeds.

Checked during the build:

- `npm test` passes: 18/18 (unit tests plus a full bridge integration with mock Samsung legacy TV, mock Onkyo eISCP receiver and mock PC; a Tizen adapter test with a local WebSocket mock).
- The Windows helper (`src/pc-agent.ps1`) compiled and returned a window list on this PC. Live mouse/keyboard/media/power input was not sent to the real PC during the checks.
- The phone interface was checked in Chrome at a 412×915 touch viewport: pairing error and success, all three tabs, touchpad tap, clicks, sheets, TV keys, Onkyo controls, raw command, discovery, settings save, logs, dim overlay wake, service worker and manifest. The visual screens are in `tmp/screens/` (git-ignored). No console or page errors were seen.

Not checked on the real hardware (do this first):

- The real Samsung UA85S9AR Allow prompt and key behaviour (including `KEY_CONTENTS` / `KEY_POWEROFF`).
- The real Onkyo TX-NR626 connection, Network Standby and commands.
- Real touchpad gestures and PC input from the S24 Ultra over Wi-Fi.
- Installing the CA certificate on the S24 Ultra and installing the PWA from the home-screen prompt. The test browser ignored certificate errors instead of trusting the RoomDeck CA.

If a real device misbehaves, open the activity log in the app: the bridge records failed connections and device errors with their reason.
