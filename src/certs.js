import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import forge from 'node-forge';

function randomSerial() {
  const bytes = crypto.randomBytes(16);
  bytes[0] &= 0x7f;
  if (bytes[0] === 0) bytes[0] = 1;
  return bytes.toString('hex');
}

function extAltNames({ ips, dnsNames }) {
  return [
    ...dnsNames.map((value) => ({ type: 2, value })),
    ...ips.map((ip) => ({ type: 7, ip }))
  ];
}

function createCa(keys) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomSerial();
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 24 * 3600 * 1000);
  const attrs = [
    { name: 'commonName', value: 'RoomDeck Local CA' },
    { name: 'organizationName', value: 'RoomDeck' }
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' }
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return cert;
}

function createServerCert({ keys, caCert, caKey, ips, dnsNames }) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomSerial();
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + 397 * 24 * 3600 * 1000);
  cert.setSubject([
    { name: 'commonName', value: 'RoomDeck Bridge' },
    { name: 'organizationName', value: 'RoomDeck' }
  ]);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: extAltNames({ ips, dnsNames }) },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: true }
  ]);
  cert.sign(caKey, forge.md.sha256.create());
  return cert;
}

function certCovers(certPem, ips, dnsNames, minDaysLeft = 30) {
  try {
    const cert = forge.pki.certificateFromPem(certPem);
    const left = cert.validity.notAfter.getTime() - Date.now();
    if (left < minDaysLeft * 24 * 3600 * 1000) return false;
    const ext = cert.getExtension('subjectAltName');
    const names = ext?.altNames || [];
    const haveIps = new Set(names.filter((n) => n.type === 7).map((n) => n.ip));
    const haveDns = new Set(names.filter((n) => n.type === 2).map((n) => n.value));
    return ips.every((ip) => haveIps.has(ip)) && dnsNames.every((d) => haveDns.has(d));
  } catch {
    return false;
  }
}

let addressCache = { at: 0, list: null };

export function localAddresses() {
  // Cache for a few seconds: UDP discovery and the setup page ask often.
  const cachedAt = Date.now();
  if (addressCache.list && cachedAt - addressCache.at < 5000) return addressCache.list.slice();
  const found = new Map();
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal && !found.has(entry.address)) {
        found.set(entry.address, name || '');
      }
    }
  }
  // Put the normal Wi-Fi/Ethernet LAN address first so the printed URL and QR work on the phone.
  const score = (ip, name) => {
    let s = 0;
    if (/^192\.168\./.test(ip)) s += 30;
    else if (/^10\./.test(ip)) s += 25;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) s += 20;
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) s -= 40; // CGNAT / Tailscale
    if (/^169\.254\./.test(ip)) s -= 60; // link-local
    if (/wi-?fi|wlan|wireless/i.test(name)) s += 20;
    else if (/^en\d|^eth|ethernet/i.test(name)) s += 10;
    if (/vethernet|virtual|vmware|virtualbox|hyper-v|wsl|tailscale|zerotier|docker|loopback|bluetooth|hamachi|radmin/i.test(name)) s -= 25;
    return s;
  };
  const ranked = [...found.entries()]
    .sort((a, b) => score(b[0], b[1]) - score(a[0], a[1]))
    .map(([ip]) => ip);
  const list = ['127.0.0.1', ...ranked];
  addressCache = { at: cachedAt, list };
  return list.slice();
}

/**
 * Create (or reuse) a local CA and a server certificate that covers every current LAN IP.
 * The phone installs ca.crt once. New server certificates stay valid without re-installing the CA.
 */
export function ensureCertificates({ certDir, ips = localAddresses(), dnsNames = ['localhost', os.hostname(), 'roomdeck.local'] }) {
  fs.mkdirSync(certDir, { recursive: true });
  const caKeyPath = path.join(certDir, 'ca.key');
  const caCertPath = path.join(certDir, 'ca.crt');
  const serverKeyPath = path.join(certDir, 'server.key');
  const serverCertPath = path.join(certDir, 'server.crt');

  let caKey;
  let caCert;
  if (fs.existsSync(caKeyPath) && fs.existsSync(caCertPath)) {
    caKey = forge.pki.privateKeyFromPem(fs.readFileSync(caKeyPath, 'utf8'));
    caCert = forge.pki.certificateFromPem(fs.readFileSync(caCertPath, 'utf8'));
  } else {
    const caKeys = forge.pki.rsa.generateKeyPair(2048);
    caKey = caKeys.privateKey;
    caCert = createCa(caKeys);
    fs.writeFileSync(caKeyPath, forge.pki.privateKeyToPem(caKey), { mode: 0o600 });
    fs.writeFileSync(caCertPath, forge.pki.certificateToPem(caCert));
  }

  const allDns = [...new Set(dnsNames.filter(Boolean))];
  const allIps = [...new Set(ips.filter(Boolean))];
  let serverCertPem = fs.existsSync(serverCertPath) ? fs.readFileSync(serverCertPath, 'utf8') : '';
  if (!fs.existsSync(serverKeyPath) || !certCovers(serverCertPem, allIps, allDns)) {
    const serverKeys = forge.pki.rsa.generateKeyPair(2048);
    const serverCert = createServerCert({ keys: serverKeys, caCert, caKey, ips: allIps, dnsNames: allDns });
    serverCertPem = forge.pki.certificateToPem(serverCert);
    fs.writeFileSync(serverKeyPath, forge.pki.privateKeyToPem(serverKeys.privateKey), { mode: 0o600 });
    fs.writeFileSync(serverCertPath, serverCertPem);
  }

  const caCertPem = forge.pki.certificateToPem(caCert);
  return {
    caCertPath,
    caCertPem,
    serverCertPath,
    serverKeyPath,
    serverCertPem,
    serverKeyPem: fs.readFileSync(serverKeyPath, 'utf8'),
    caFingerprint: new crypto.X509Certificate(caCertPem).fingerprint256
  };
}
