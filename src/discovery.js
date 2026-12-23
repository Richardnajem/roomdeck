import net from 'node:net';
import os from 'node:os';
import { discoverOnkyo } from './onkyo.js';

export function probePort(host, port, timeoutMs = 350) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.removeAllListeners();
      socket.on('error', () => {});
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/** Turn open TV-related ports on one host into friendly, selectable devices. */
export function classifyOpenPorts(host, openPorts) {
  const open = new Set(openPorts.map(Number));
  const found = [];
  if (open.has(55000)) {
    found.push({
      type: 'tv', protocol: 'legacy', host, port: 55000,
      label: 'Samsung / 2013-style TV',
      detail: 'Legacy remote on port 55000'
    });
  }
  if (open.has(8002)) {
    found.push({
      type: 'tv', protocol: 'tizen', host, port: 8002,
      label: 'Samsung Tizen TV',
      detail: 'Secure remote on port 8002'
    });
  } else if (open.has(8001)) {
    found.push({
      type: 'tv', protocol: 'tizen', host, port: 8001,
      label: 'Samsung Tizen TV',
      detail: 'Remote on port 8001 (2016–2017 models)'
    });
  }
  return found;
}

/** Candidate /24 addresses from every non-internal IPv4 interface (with a sane cap). */
export function scanAddresses() {
  const out = new Set();
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      const a = entry.address.split('.').map(Number);
      const m = entry.netmask.split('.').map(Number);
      const prefix = m.reduce((sum, part) => sum + part.toString(2).split('1').length - 1, 0);
      if (prefix < 24 || prefix > 30) continue;
      const base = a.map((part, i) => part & m[i]);
      const size = 2 ** (32 - prefix) - 2;
      for (let i = 1; i <= size; i += 1) out.add(`${base[0]}.${base[1]}.${base[2]}.${base[3] + i}`);
      if (out.size > 1024) break;
    }
  }
  return [...out];
}

async function mapLimit(items, limit, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      await worker(items[current]);
    }
  });
  await Promise.all(runners);
}

/**
 * Find TVs by their remote ports and Onkyo receivers by their eISCP discovery reply.
 * Everything stays on the local network. No cloud service is used.
 */
export async function discoverDevices({
  onkyoTimeoutMs = 1300,
  portTimeoutMs = 280,
  enablePortScan = true,
  types = ['tv', 'onkyo'],
  onkyoDiscovery = discoverOnkyo,
  probe = probePort,
  addresses = scanAddresses(),
  concurrency = 96
} = {}) {
  const wantTv = types.includes('tv');
  const wantOnkyo = types.includes('onkyo');
  const results = new Map();
  const push = (item) => {
    const key = `${item.type}:${item.host}:${item.protocol || ''}:${item.port || ''}`;
    if (!results.has(key)) results.set(key, item);
  };

  // Ask Onkyo receivers first: one UDP broadcast is faster than a port scan.
  if (wantOnkyo) {
    await onkyoDiscovery({ timeoutMs: onkyoTimeoutMs })
      .then((items) => items.forEach(push))
      .catch(() => {});
  }

  if (enablePortScan) {
    const ports = [];
    if (wantTv) ports.push(55000, 8002, 8001);
    // Only port-scan for an Onkyo when the UDP reply did not arrive.
    if (wantOnkyo && ![...results.values()].some((r) => r.type === 'onkyo')) ports.push(60128);
    if (ports.length) {
      await mapLimit(addresses, concurrency, async (host) => {
        const probeResults = await Promise.all(ports.map((port) => probe(host, port, portTimeoutMs)));
        const open = ports.filter((_, i) => probeResults[i]);
        for (const item of classifyOpenPorts(host, open)) push(item);
        if (open.includes(60128)) {
          // An open receiver port without a UDP answer is still worth offering; the model fills in after saving.
          push({ type: 'onkyo', host, port: 60128, label: 'Onkyo receiver', detail: 'eISCP on port 60128' });
        }
      });
    }
  }

  return [...results.values()];
}
