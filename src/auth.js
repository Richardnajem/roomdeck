import crypto from 'node:crypto';

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/** Check the six-digit code printed in the bridge window. */
export function checkPairCode(input, cfg) {
  const code = String(input ?? '').trim();
  if (!/^\d{6}$/.test(code) || !/^\d{6}$/.test(cfg.pairCode || '')) return false;
  return safeEqual(code, cfg.pairCode);
}

export function isValidToken(token, cfg) {
  if (typeof token !== 'string' || !/^[a-f0-9]{48}$/.test(token)) return false;
  if (typeof cfg.tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(cfg.tokenHash)) return false;
  const actual = digest(token).toString('hex');
  return safeEqual(actual, cfg.tokenHash);
}

/** Replace the stored token with a new one and return the plain token once. */
export function issueToken(cfg) {
  const token = crypto.randomBytes(24).toString('hex');
  cfg.tokenHash = digest(token).toString('hex');
  return token;
}

/** Optional in-memory brake for guessing the six-digit code. maxAttempts 0 = no limit. */
export class PairLimiter {
  constructor({ maxAttempts = 0, windowMs = 60_000, blockMs = 120_000 } = {}) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.blockMs = blockMs;
    this.byIp = new Map();
  }

  check(ip, now = Date.now()) {
    const entry = this.byIp.get(ip);
    if (!entry) return { allowed: true };
    if (entry.blockedUntil > now) {
      return { allowed: false, retryAfter: Math.ceil((entry.blockedUntil - now) / 1000) };
    }
    if (now - entry.firstAt > this.windowMs) {
      this.byIp.delete(ip);
    }
    return { allowed: true };
  }

  fail(ip, now = Date.now()) {
    const entry = this.byIp.get(ip) || { count: 0, firstAt: now, blockedUntil: 0 };
    if (now - entry.firstAt > this.windowMs) {
      entry.count = 0;
      entry.firstAt = now;
    }
    if (!this.maxAttempts || this.maxAttempts <= 0) return; // unlimited attempts
    entry.count += 1;
    if (entry.count >= this.maxAttempts) {
      entry.blockedUntil = now + this.blockMs;
      entry.count = 0;
      entry.firstAt = now;
    }
    this.byIp.set(ip, entry);
  }

  succeed(ip) {
    this.byIp.delete(ip);
  }
}
