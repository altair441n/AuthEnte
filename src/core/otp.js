'use strict';

const crypto = require('crypto');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEAM_ALPHABET = '23456789BCDFGHJKMNPQRTVWXY';

function decodeBase32(input) {
  const cleaned = String(input || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  if (!cleaned) {
    throw new Error('OTP 密钥为空');
  }

  let bits = 0;
  let value = 0;
  const output = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error('OTP Base32 密钥包含非法字符');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((value >>> bits) & 0xff);
    }
  }

  return Buffer.from(output);
}

function parsePathname(url) {
  const host = String(url.host || '').toLowerCase();
  if (host === 'totp' || host === 'hotp' || host === 'steam') {
    return [host, url.pathname || ''];
  }
  const p = String(url.pathname || '').toLowerCase();
  if (p.startsWith('//totp')) return ['totp', url.pathname.slice(6)];
  if (p.startsWith('//hotp')) return ['hotp', url.pathname.slice(6)];
  if (p.startsWith('//steam')) return ['steam', url.pathname.slice(7)];
  throw new Error(`不支持的 otpauth 路径: ${url.pathname}`);
}

function safeDecodeURIComponent(str) {
  try {
    return decodeURIComponent(str);
  } catch (_) {
    return str;
  }
}

function parseAccount(rawPath) {
  let p = safeDecodeURIComponent(rawPath || '');
  if (p.startsWith('/')) p = p.slice(1);
  if (p.includes(':')) {
    p = p.split(':').slice(1).join(':');
  }
  return p.trim();
}

function parseIssuer(url, rawPath) {
  let issuer = url.searchParams.get('issuer');
  if (issuer) {
    // 兼容旧版 Ente Auth 客户端可能把 period 参数误拼到 issuer 末尾的历史数据
    const periodSuffixIndex = issuer.search(/&?period=\d+$/);
    if (periodSuffixIndex > 0 && !/\s/.test(issuer.charAt(periodSuffixIndex - 1))) {
      issuer = issuer.substring(0, periodSuffixIndex);
    }
    if (issuer.endsWith('period')) {
      issuer = issuer.substring(0, issuer.length - 6);
    }
    return issuer.trim();
  }

  let p = safeDecodeURIComponent(rawPath || '');
  if (p.startsWith('/')) p = p.slice(1);
  if (p.includes(':')) return p.split(':')[0].trim();
  if (p.includes('-')) return p.split('-')[0].trim();
  return p.trim();
}

function parseAlgorithm(raw) {
  const value = String(raw || '').toLowerCase();
  if (value === 'sha256' || value === 'algorithm.sha256') return 'sha256';
  if (value === 'sha512' || value === 'algorithm.sha512') return 'sha512';
  return 'sha1';
}

function parseCodeDisplay(url) {
  const raw = url.searchParams.get('codeDisplay');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const rawTags = Array.isArray(parsed.tags)
      ? parsed.tags.map((t) => String(t || '').trim()).filter(Boolean)
      : [];
    return {
      trashed: Boolean(parsed.trashed),
      pinned: Boolean(parsed.pinned),
      note: typeof parsed.note === 'string' ? parsed.note : '',
      tags: [...new Set(rawTags)],
      iconSrc: typeof parsed.iconSrc === 'string' ? parsed.iconSrc.trim() : '',
      iconID: typeof parsed.iconID === 'string' ? parsed.iconID.trim() : ''
    };
  } catch (_) {
    return {};
  }
}

function parseEnteCodeUri(id, uriString) {
  const raw = String(uriString || '').trim();
  if (!raw) {
    throw new Error('空的 otpauth URI');
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    if (raw.includes('#')) {
      parsed = new URL(raw.replace(/#/g, '%23'));
    } else {
      throw new Error('无法解析 otpauth URI');
    }
  }

  let [type, pathname] = parsePathname(parsed);
  const encoder = String(parsed.searchParams.get('encoder') || '').toLowerCase();
  if (encoder === 'steam') {
    type = 'steam';
  }

  const secret = String(parsed.searchParams.get('secret') || '')
    .replace(/\s+/g, '')
    .toUpperCase();
  if (!secret) {
    throw new Error('otpauth URI 缺少 secret 参数');
  }

  const digitsRaw = Number(parsed.searchParams.get('digits') || (type === 'steam' ? 5 : 6));
  const digits = type === 'steam'
    ? 5
    : (Number.isInteger(digitsRaw) && digitsRaw >= 4 && digitsRaw <= 10 ? digitsRaw : 6);

  const periodRaw = Number(parsed.searchParams.get('period') || 30);
  const period = Number.isInteger(periodRaw) && periodRaw > 0 && periodRaw <= 300 ? periodRaw : 30;

  const counterRaw = parsed.searchParams.get('counter');
  const counter = counterRaw !== null && counterRaw !== '' && Number.isFinite(Number(counterRaw))
    ? Math.max(0, Math.floor(Number(counterRaw)))
    : 0;

  const algorithm = parseAlgorithm(parsed.searchParams.get('algorithm'));
  const issuer = parseIssuer(parsed, pathname);
  const account = parseAccount(pathname);
  const codeDisplay = parseCodeDisplay(parsed);

  return {
    id: String(id || ''),
    type,
    issuer: issuer || account || '未命名验证码',
    account,
    secret,
    digits,
    period,
    algorithm,
    counter,
    pinned: Boolean(codeDisplay.pinned),
    trashed: Boolean(codeDisplay.trashed),
    note: codeDisplay.note || '',
    tags: Array.isArray(codeDisplay.tags) ? codeDisplay.tags : [],
    iconSrc: codeDisplay.iconSrc || '',
    iconID: codeDisplay.iconID || '',
    uriString: raw
  };
}

function computeOtpForCounter(secret, counter, { algorithm = 'sha1', digits = 6, isSteam = false } = {}) {
  const key = decodeBase32(secret);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac(algorithm, key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  let binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  if (isSteam) {
    let chars = '';
    for (let i = 0; i < 5; i += 1) {
      chars += STEAM_ALPHABET[binary % STEAM_ALPHABET.length];
      binary = Math.floor(binary / STEAM_ALPHABET.length);
    }
    return chars;
  }

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

function generateOtp(entry, nowMs = Date.now(), timeOffsetMs = 0) {
  if (!entry || !entry.secret) return null;

  const type = entry.type || 'totp';
  const isSteam = type === 'steam';
  const algorithm = entry.algorithm || 'sha1';
  const digits = isSteam ? 5 : (entry.digits || 6);
  const period = entry.period || 30;

  if (type === 'hotp') {
    const counter = Number.isFinite(entry.counter) ? entry.counter : 0;
    const code = computeOtpForCounter(entry.secret, counter, { algorithm, digits, isSteam: false });
    const nextCode = computeOtpForCounter(entry.secret, counter + 1, { algorithm, digits, isSteam: false });
    return {
      type: 'hotp',
      code,
      nextCode,
      counter,
      digits,
      period: 0,
      remaining: 0,
      isSteam: false
    };
  }

  const adjustedMs = nowMs + (Number.isFinite(timeOffsetMs) ? timeOffsetMs : 0);
  const epochSeconds = Math.floor(adjustedMs / 1000);
  const counter = Math.floor(epochSeconds / period);
  const remaining = period - (((epochSeconds % period) + period) % period);

  const code = computeOtpForCounter(entry.secret, counter, { algorithm, digits, isSteam });
  const nextCode = computeOtpForCounter(entry.secret, counter + 1, { algorithm, digits, isSteam });

  return {
    type,
    code,
    nextCode,
    period,
    remaining,
    digits,
    isSteam
  };
}

function formatOtpDisplay(code) {
  const str = String(code || '');
  if (str.length === 6) return `${str.slice(0, 3)} ${str.slice(3)}`;
  if (str.length === 8) return `${str.slice(0, 4)} ${str.slice(4)}`;
  return str;
}

module.exports = {
  decodeBase32,
  parseEnteCodeUri,
  computeOtpForCounter,
  generateOtp,
  formatOtpDisplay
};
