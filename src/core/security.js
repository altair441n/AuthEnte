'use strict';

const MAX_RESPONSE_BYTES = 25 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20000;
const MAX_URL_LENGTH = 2048;

const SERVER_PRESETS = Object.freeze({
  official: Object.freeze({
    type: 'official',
    label: 'Ente 官方服务器 (api.ente.com)',
    webAuth: 'https://auth.ente.com',
    apiBase: 'https://api.ente.com'
  })
});

function isLocalOrPrivateHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (host.endsWith('.local') || host.endsWith('.lan') || host.endsWith('.internal')) return true;

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const parts = ipv4.slice(1).map(Number);
  if (parts.some((n) => n < 0 || n > 255)) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 127) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  return false;
}

function validateHttpUrl(rawUrl, options = {}) {
  const allowHttp = Boolean(options.allowHttp);
  if (typeof rawUrl !== 'string') {
    return { ok: false, message: '地址格式无效' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\r\n\0]/.test(trimmed)) {
    return { ok: false, message: '地址格式无效' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    return { ok: false, message: '无法解析服务器地址，请输入完整 URL' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, message: '仅支持 https:// 或受控内网 http:// 协议' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: 'URL 不允许包含内嵌账号或密码' };
  }
  if (parsed.protocol === 'http:') {
    if (!allowHttp) {
      return { ok: false, message: '出于安全原因，必须使用 HTTPS 连接' };
    }
    if (!isLocalOrPrivateHost(parsed.hostname)) {
      return { ok: false, message: '公网地址仅允许使用 HTTPS，HTTP 仅限本机或局域网自建服务' };
    }
  }

  return { ok: true, parsed, url: parsed.href };
}

function validateServerConfig(input = {}) {
  const serverType = String(input.serverType || 'official').trim().toLowerCase();
  if (serverType === 'official') {
    const preset = SERVER_PRESETS.official;
    return {
      ok: true,
      config: {
        serverType: 'official',
        serverUrl: preset.apiBase,
        allowInsecureLocalHttp: false,
        webAuth: preset.webAuth,
        apiBase: preset.apiBase,
        label: preset.label
      }
    };
  }

  if (serverType !== 'self') {
    return { ok: false, message: '不支持的服务器节点类型' };
  }

  const allowInsecureLocalHttp = Boolean(input.allowInsecureLocalHttp);
  const rawUrl = String(input.serverUrl || '').trim();
  const checked = validateHttpUrl(rawUrl, { allowHttp: allowInsecureLocalHttp });
  if (!checked.ok) {
    return checked;
  }

  const parsed = checked.parsed;
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const base = `${parsed.origin}${cleanPath}`;

  return {
    ok: true,
    config: {
      serverType: 'self',
      serverUrl: base,
      allowInsecureLocalHttp: parsed.protocol === 'http:',
      webAuth: base,
      apiBase: base,
      label: `自建 Ente (${parsed.host})`
    }
  };
}

function validateEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || normalized.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return { ok: false, message: '请输入有效的邮箱地址' };
  }
  return { ok: true, email: normalized };
}

function validateOpenableUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { ok: false, message: '网址无效' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\r\n\0]/.test(trimmed)) {
    return { ok: false, message: '网址无效' };
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}([/:?#].*)?$/.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return { ok: false, message: '不支持的网址格式' };
    }
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch (_) {
    return { ok: false, message: '无法解析该网址' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, message: `已拦截非 HTTP(S) 协议: ${parsed.protocol}` };
  }

  return { ok: true, url: parsed.href };
}

module.exports = {
  MAX_RESPONSE_BYTES,
  REQUEST_TIMEOUT_MS,
  MAX_URL_LENGTH,
  SERVER_PRESETS,
  isLocalOrPrivateHost,
  validateHttpUrl,
  validateServerConfig,
  validateEmail,
  validateOpenableUrl
};
