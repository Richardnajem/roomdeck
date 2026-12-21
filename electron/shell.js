/* RoomDeck desktop shell: shows the phone GUI and the desktop GUI side by side. */
const params = new URLSearchParams(location.search);
const bridgeUrl = params.get('url') || 'https://127.0.0.1:8443';

const PHONE_W = 412;
const PHONE_H = 915;
const DESKTOP_W = 1320;
const DESKTOP_H = 860;
const MODE_KEY = 'roomdeck.shell.mode';

const stage = document.getElementById('stage');
const phoneWrap = document.getElementById('phoneWrap');
const desktopWrap = document.getElementById('desktopWrap');
const phoneScreen = phoneWrap.querySelector('.phone-screen');
const desktopScreen = desktopWrap.querySelector('.desktop-screen');
const phoneFrame = document.getElementById('phoneFrame');
const desktopFrame = document.getElementById('desktopFrame');
const address = document.getElementById('bridgeAddress');

address.textContent = bridgeUrl.replace(/^https:\/\//, '');
phoneFrame.src = `${bridgeUrl}/?desktop=1`;
desktopFrame.src = `${bridgeUrl}/?desktop=1`;

let mode = ['phone', 'desktop', 'both'].includes(localStorage.getItem(MODE_KEY)) ? localStorage.getItem(MODE_KEY) : 'both';

function place(wrap, screen, frame, logicalW, logicalH, scale, x, y) {
  wrap.style.left = `${x}px`;
  wrap.style.top = `${y}px`;
  const w = Math.round(logicalW * scale);
  const h = Math.round(logicalH * scale);
  screen.style.width = `${w}px`;
  screen.style.height = `${h}px`;
  frame.style.width = `${logicalW}px`;
  frame.style.height = `${logicalH}px`;
  frame.style.transform = `scale(${scale})`;
  frame.style.transformOrigin = 'top left';
}

function layout() {
  stage.dataset.mode = mode;
  const stageW = stage.clientWidth;
  const stageH = stage.clientHeight;
  const pad = 16;
  const labelH = 22;

  if (mode === 'phone') {
    const availH = stageH - pad * 2 - labelH - 12;
    const availW = stageW - pad * 2;
    const scale = Math.min(1, availH / PHONE_H, availW / PHONE_W);
    const w = PHONE_W * scale;
    place(phoneWrap, phoneScreen, phoneFrame, PHONE_W, PHONE_H, scale,
      Math.round((stageW - w) / 2), Math.round((stageH - labelH - PHONE_H * scale) / 2));
    return;
  }

  if (mode === 'desktop') {
    const availW = stageW - pad * 2;
    const availH = stageH - pad * 2 - labelH - 12;
    place(desktopWrap, desktopScreen, desktopFrame, availW, availH, 1, pad, pad + labelH);
    // The iframe is sized to the real visible area, so its responsive CSS runs at that width.
    desktopFrame.style.width = `${availW}px`;
    desktopFrame.style.height = `${availH}px`;
    desktopFrame.style.transform = 'none';
    return;
  }

  // Both: phone on the left, desktop scaled on the right.
  const gap = 26;
  const availH = stageH - pad * 2 - labelH - 12;
  const phoneScale = Math.min(1, availH / PHONE_H, 0.78);
  const phoneW = PHONE_W * phoneScale;
  const phoneX = pad + 14;
  const phoneY = Math.round((stageH - labelH - PHONE_H * phoneScale) / 2);
  place(phoneWrap, phoneScreen, phoneFrame, PHONE_W, PHONE_H, phoneScale, phoneX, phoneY);

  const deskX = phoneX + phoneW + gap;
  const deskAvailW = Math.max(320, stageW - deskX - pad);
  const deskScale = Math.min(1, deskAvailW / DESKTOP_W, availH / DESKTOP_H);
  const deskY = Math.round((stageH - labelH - DESKTOP_H * deskScale) / 2);
  place(desktopWrap, desktopScreen, desktopFrame, DESKTOP_W, DESKTOP_H, deskScale, deskX, deskY);
}

function setMode(next) {
  mode = next;
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* ignore */ }
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  layout();
}

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
});

/* ------------------------------ phone setup dialog ------------------------------ */

const pairModal = document.getElementById('pairModal');
const pairStatus = document.getElementById('pairStatus');
let lastInfo = null;

function setStatus(text, isError = false) {
  pairStatus.textContent = text || '';
  pairStatus.classList.toggle('error', Boolean(isError));
}

function renderInfo(info) {
  lastInfo = info;
  document.getElementById('setupUrl').textContent = info.setupUrl;
  document.getElementById('appUrl').textContent = info.appUrl;
  document.getElementById('connectUrl').textContent = info.connectUrl || info.appUrl;
  document.getElementById('apkUrl').textContent = info.apkUrl || '';
  document.getElementById('pairCodeValue').textContent = info.pairCode || '••••••';
  document.getElementById('otherUrls').textContent = info.otherApps?.length
    ? info.otherApps.join(', ')
    : 'none';
  const setImage = (id, src) => {
    const node = document.getElementById(id);
    if (src) node.src = src; else node.removeAttribute('src');
  };
  setImage('qrSetup', info.qrSetup);
  setImage('qrApp', info.qrApp);
  setImage('qrConnect', info.qrConnect);
  setImage('qrApk', info.qrApk);
}

async function refreshFirewall() {
  const status = document.getElementById('firewallStatus');
  const btn = document.getElementById('fixFirewall');
  if (!status || !window.roomdeckInfo?.firewall) return;
  try {
    const fw = await window.roomdeckInfo.firewall();
    if (fw?.supported === false) {
      status.textContent = 'not needed on this system';
      btn?.classList.add('hidden');
      return;
    }
    status.textContent = fw?.allowed ? 'Allowed through the firewall.' : 'Not allowed yet: Windows Firewall may block the phone.';
    btn?.classList.toggle('hidden', Boolean(fw?.allowed));
  } catch {
    status.textContent = 'Could not read firewall status.';
  }
}

async function refreshInfo() {
  if (!window.roomdeckInfo) { setStatus('Phone setup is only available in the desktop app.', true); return; }
  try {
    renderInfo(await window.roomdeckInfo.get());
    await refreshFirewall();
  } catch (err) {
    setStatus(err?.message || 'Could not read the bridge details.', true);
  }
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(`${label} copied.`);
  } catch {
    setStatus(`Could not copy. Select the address and copy it by hand.`, true);
  }
}

document.getElementById('pairBtn').addEventListener('click', async () => {
  setStatus('');
  pairModal.classList.remove('hidden');
  await refreshInfo();
});
document.getElementById('pairClose').addEventListener('click', () => pairModal.classList.add('hidden'));
pairModal.addEventListener('click', (event) => {
  if (event.target === pairModal) pairModal.classList.add('hidden');
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') pairModal.classList.add('hidden');
});
document.getElementById('copySetup').addEventListener('click', () => {
  if (lastInfo) copyText(lastInfo.setupUrl, 'Setup address');
});
document.getElementById('copyApp').addEventListener('click', () => {
  if (lastInfo) copyText(lastInfo.appUrl, 'App address');
});
document.getElementById('copyConnect').addEventListener('click', () => {
  if (lastInfo) copyText(lastInfo.connectUrl || lastInfo.appUrl, 'Connect link');
});
document.getElementById('copyApk').addEventListener('click', () => {
  if (lastInfo) copyText(lastInfo.apkUrl || '', 'APK link');
});
document.getElementById('fixFirewall')?.addEventListener('click', async () => {
  if (!window.roomdeckInfo?.fixFirewall) return;
  setStatus('Approve the Windows administrator prompt to allow RoomDeck…');
  try {
    const fw = await window.roomdeckInfo.fixFirewall();
    await refreshFirewall();
    setStatus(fw?.allowed ? 'Firewall rule added. Try the phone again.' : 'Firewall rule was not added. Approve the Windows prompt, or add it by hand.', !fw?.allowed);
  } catch (err) {
    setStatus(err?.message || 'Could not change the firewall.', true);
  }
});
document.getElementById('newCode').addEventListener('click', async () => {
  if (!window.roomdeckInfo) return;
  const ok = window.confirm('Create a new pairing code? A phone paired before will be disconnected.');
  if (!ok) return;
  setStatus('Creating a new code…');
  try {
    renderInfo(await window.roomdeckInfo.newCode());
    setStatus('New pairing code ready. Pair the phone again with this code.');
  } catch (err) {
    setStatus(err?.message || 'Could not create a new code.', true);
  }
});

window.addEventListener('resize', layout);
document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
layout();
