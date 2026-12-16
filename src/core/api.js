'use strict';

const http = require('http');
const https = require('https');
const { REQUEST_TIMEOUT_MS, MAX_RESPONSE_BYTES, validateHttpUrl } = require('./security');

const CLIENT_PACKAGE = 'io.ente.auth';
const USER_AGENT = 'AuthEnte/1.0.0';
const ENTITY_DIFF_BATCH_SIZE = 2500;

class EnteApiError extends Error {
  constructor(message, { status = 0, code = '', details = null } = {}) {
    super(message);
    this.name = 'EnteApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function shouldBypassProxy(hostname, noProxyValue) {
  const raw = String(noProxyValue || '').trim();
  if (!raw) return false;
  if (raw === '*') return true;
  const host = String(hostname || '').toLowerCase();
  const entries = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const entry of entries) {
    const rule = entry.split(':')[0];
    if (!rule) continue;
    if (rule === host) return true;
    if (rule.startsWith('.') && host.endsWith(rule)) return true;
    if (!rule.startsWith('.') && host.endsWith(`.${rule}`)) return true;
  }
  return false;
}

function getEnvProxyForUrl(parsedUrl, env = process.env) {
  const noProxy = env.NO_PROXY || env.no_proxy || '';
  if (shouldBypassProxy(parsedUrl.hostname, noProxy)) return null;
  const rawProxy = parsedUrl.protocol === 'https:'
    ? (env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy || '')
    : (env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy || '');
  const trimmed = String(rawProxy || '').trim();
  if (!trimmed) return null;
  try {
    const proxyUrl = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`);
    if (proxyUrl.protocol !== 'http:' && proxyUrl.protocol !== 'https:') return null;
    return proxyUrl;
  } catch (_) {
    return null;
  }
}

function proxyAuthHeader(proxyUrl) {
  if (!proxyUrl || (!proxyUrl.username && !proxyUrl.password)) return null;
  const user = decodeURIComponent(proxyUrl.username || '');
  const pass = decodeURIComponent(proxyUrl.password || '');
  return `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`;
}

function buildErrorMessage(status, parsed) {
  const serverMsg = parsed && typeof parsed.message === 'string' ? parsed.message : '';
  if (status === 401) return '认证已过期或无效，请锁定后重新登录 Ente 账号';
  if (status === 403) return serverMsg || '无权访问该资源或验证码无效';
  if (status === 404) return serverMsg || '账号不存在或尚未初始化验证器数据';
  if (status === 429) return '请求过于频繁，请稍后再试';
  if (status >= 500) return `Ente 服务器暂时不可用 (HTTP ${status})`;
  return serverMsg || `请求失败 (HTTP ${status})`;
}

async function readResponseWithLimit(res, maxBytes = MAX_RESPONSE_BYTES) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new EnteApiError('响应体积超出安全限制', { status: res.status });
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new EnteApiError('响应体积超出安全限制', { status: res.status });
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function requestJsonViaNode(url, reqOptions = {}) {
  const maxBytes = reqOptions.maxBytes || MAX_RESPONSE_BYTES;
  const timeoutMs = reqOptions.timeoutMs || REQUEST_TIMEOUT_MS;
  const signal = reqOptions.signal || null;

  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new EnteApiError('请求已取消', { code: 'ABORTED' }));
      return;
    }

    const checked = validateHttpUrl(url, { allowHttp: true });
    if (!checked.ok) {
      reject(new EnteApiError(checked.message, { code: 'INVALID_URL' }));
      return;
    }

    const parsed = checked.parsed;
    const method = reqOptions.method || 'GET';
    const bodyBuf = reqOptions.body !== undefined ? Buffer.from(JSON.stringify(reqOptions.body), 'utf8') : null;
    const headers = {
      'User-Agent': USER_AGENT,
      ...(reqOptions.headers || {}),
      ...(bodyBuf ? { 'Content-Length': String(bodyBuf.length) } : {})
    };

    let settled = false;
    let activeReq = null;
    let proxyReq = null;
    let tunnelSocket = null;
    let timer = null;

    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const destroyAll = () => {
      if (activeReq) activeReq.destroy();
      if (proxyReq) proxyReq.destroy();
      if (tunnelSocket) tunnelSocket.destroy();
    };
    const doneOk = (val) => { if (!settled) { settled = true; cleanup(); resolve(val); } };
    const doneErr = (err) => { if (!settled) { settled = true; cleanup(); reject(err); } };
    const onAbort = () => { destroyAll(); doneErr(new EnteApiError('请求已取消', { code: 'ABORTED' })); };

    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      destroyAll();
      doneErr(new EnteApiError('连接 Ente 服务器超时，请检查网络或系统代理设置', { code: 'TIMEOUT' }));
    }, timeoutMs);

    const handleRes = (res) => {
      const status = res.statusCode || 0;
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          res.destroy();
          destroyAll();
          doneErr(new EnteApiError('响应体积超出安全限制', { status }));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const rawText = Buffer.concat(chunks, total).toString('utf8');
        let parsedBody = null;
        if (rawText) {
          try { parsedBody = JSON.parse(rawText); } catch (_) {}
        }
        if (status < 200 || status >= 300) {
          doneErr(new EnteApiError(buildErrorMessage(status, parsedBody), {
            status,
            code: parsedBody && typeof parsedBody.code === 'string' ? parsedBody.code : '',
            details: parsedBody
          }));
          return;
        }
        doneOk(parsedBody);
      });
      res.on('error', (err) => doneErr(new EnteApiError(`读取响应失败: ${err.message}`, { code: 'NETWORK' })));
    };

    const proxy = getEnvProxyForUrl(parsed);
    if (proxy && parsed.protocol === 'https:') {
      const targetPort = Number(parsed.port) || 443;
      const authority = `${parsed.hostname}:${targetPort}`;
      const connectHeaders = { Host: authority, 'Proxy-Connection': 'Keep-Alive' };
      const auth = proxyAuthHeader(proxy);
      if (auth) connectHeaders['Proxy-Authorization'] = auth;

      const proxyClient = proxy.protocol === 'https:' ? https : http;
      proxyReq = proxyClient.request({
        host: proxy.hostname,
        port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
        method: 'CONNECT',
        path: authority,
        headers: connectHeaders
      });
      proxyReq.on('connect', (proxyRes, socket) => {
        tunnelSocket = socket;
        if (proxyRes.statusCode !== 200) {
          destroyAll();
          doneErr(new EnteApiError(`代理隧道建立失败 (HTTP ${proxyRes.statusCode})`, { code: 'PROXY' }));
          return;
        }
        activeReq = https.request({
          hostname: parsed.hostname,
          port: targetPort,
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers,
          socket,
          agent: false,
          servername: parsed.hostname
        }, handleRes);
        activeReq.on('error', (err) => doneErr(new EnteApiError(`无法连接 Ente 服务器: ${err.message}`, { code: 'NETWORK' })));
        if (bodyBuf) activeReq.write(bodyBuf);
        activeReq.end();
      });
      proxyReq.on('error', (err) => doneErr(new EnteApiError(`代理连接失败: ${err.message}`, { code: 'PROXY' })));
      proxyReq.end();
      return;
    }

    if (proxy && parsed.protocol === 'http:') {
      const auth = proxyAuthHeader(proxy);
      if (auth) headers['Proxy-Authorization'] = auth;
      const proxyClient = proxy.protocol === 'https:' ? https : http;
      activeReq = proxyClient.request({
        host: proxy.hostname,
        port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
        method,
        path: parsed.href,
        headers
      }, handleRes);
      activeReq.on('error', (err) => doneErr(new EnteApiError(`代理连接失败: ${err.message}`, { code: 'PROXY' })));
      if (bodyBuf) activeReq.write(bodyBuf);
      activeReq.end();
      return;
    }

    const client = parsed.protocol === 'https:' ? https : http;
    activeReq = client.request({
      hostname: parsed.hostname,
      port: Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers
    }, handleRes);
    activeReq.on('error', (err) => doneErr(new EnteApiError(`无法连接 Ente 服务器: ${err.message}`, { code: 'NETWORK' })));
    if (bodyBuf) activeReq.write(bodyBuf);
    activeReq.end();
  });
}

function createEnteApiClient(options = {}) {
  const customFetch = typeof options.fetch === 'function' ? options.fetch : null;
  const fetchImpl = customFetch || (typeof window !== 'undefined' && typeof window.fetch === 'function'
    ? window.fetch.bind(window)
    : global.fetch);

  async function requestJson(apiBase, endpoint, reqOptions = {}) {
    const url = `${String(apiBase || '').replace(/\/+$/, '')}${endpoint}`;
    const timeoutMs = reqOptions.timeoutMs || REQUEST_TIMEOUT_MS;
    const externalSignal = reqOptions.signal;

    const headers = {
      Accept: 'application/json',
      'X-Client-Package': CLIENT_PACKAGE,
      ...(reqOptions.token ? { 'X-Auth-Token': reqOptions.token } : {}),
      ...(reqOptions.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(reqOptions.headers || {})
    };

    if (fetchImpl) {
      const controller = new AbortController();
      let timedOut = false;
      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          throw new EnteApiError('请求已取消', { code: 'ABORTED' });
        }
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);

      try {
        const res = await fetchImpl(url, {
          method: reqOptions.method || 'GET',
          headers,
          body: reqOptions.body !== undefined ? JSON.stringify(reqOptions.body) : undefined,
          credentials: 'omit',
          signal: controller.signal
        });

        const rawText = await readResponseWithLimit(res);
        let parsed = null;
        if (rawText) {
          try { parsed = JSON.parse(rawText); } catch (_) {}
        }
        if (!res.ok) {
          throw new EnteApiError(buildErrorMessage(res.status, parsed), {
            status: res.status,
            code: parsed && typeof parsed.code === 'string' ? parsed.code : '',
            details: parsed
          });
        }
        return parsed;
      } catch (err) {
        if (err instanceof EnteApiError) throw err;
        if (err && err.name === 'AbortError') {
          if (externalSignal && externalSignal.aborted) {
            throw new EnteApiError('请求已取消', { code: 'ABORTED' });
          }
          if (timedOut) {
            throw new EnteApiError('连接 Ente 服务器超时，请检查网络或代理设置', { code: 'TIMEOUT' });
          }
        }
        // 非自定义 fetch 且遇到 CORS / 网络层拦截时，回退至 Node http/https（支持环境变量代理）
        if (!customFetch) {
          return requestJsonViaNode(url, {
            method: reqOptions.method,
            headers,
            body: reqOptions.body,
            timeoutMs,
            signal: externalSignal
          });
        }
        throw new EnteApiError(`无法连接 Ente 服务器: ${err.message || '网络异常'}`, { code: 'NETWORK' });
      } finally {
        clearTimeout(timer);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    return requestJsonViaNode(url, {
      method: reqOptions.method,
      headers,
      body: reqOptions.body,
      timeoutMs,
      signal: externalSignal
    });
  }

  return {
    async getSrpAttributes(apiBase, email, signal) {
      const qs = new URLSearchParams({ email }).toString();
      const data = await requestJson(apiBase, `/users/srp/attributes?${qs}`, { signal });
      return data && data.attributes ? data.attributes : null;
    },

    async createSrpSession(apiBase, srpUserID, srpAB64, signal) {
      return requestJson(apiBase, '/users/srp/create-session', {
        method: 'POST',
        body: { srpUserID, srpA: srpAB64 },
        signal
      });
    },

    async verifySrpSession(apiBase, srpUserID, sessionID, srpM1B64, signal) {
      return requestJson(apiBase, '/users/srp/verify-session', {
        method: 'POST',
        body: { srpUserID, sessionID, srpM1: srpM1B64 },
        signal
      });
    },

    async sendLoginOtt(apiBase, email, signal) {
      return requestJson(apiBase, '/users/ott', {
        method: 'POST',
        body: { email, purpose: 'login' },
        signal
      });
    },

    async verifyEmailOtt(apiBase, email, ott, signal) {
      return requestJson(apiBase, '/users/verify-email', {
        method: 'POST',
        body: { email, ott: String(ott || '').trim() },
        signal
      });
    },

    async verifyTwoFactorTotp(apiBase, sessionID, code, signal) {
      return requestJson(apiBase, '/users/two-factor/verify', {
        method: 'POST',
        body: { sessionID, code: String(code || '').trim() },
        signal
      });
    },

    async getAuthenticatorKey(apiBase, token, signal) {
      try {
        return await requestJson(apiBase, '/authenticator/key', { token, signal });
      } catch (err) {
        if (err instanceof EnteApiError && err.status === 404) {
          return null;
        }
        throw err;
      }
    },

    async getAuthenticatorDiff(apiBase, token, sinceTime = 0, limit = ENTITY_DIFF_BATCH_SIZE, signal) {
      const qs = new URLSearchParams({
        sinceTime: String(sinceTime || 0),
        limit: String(limit || ENTITY_DIFF_BATCH_SIZE)
      }).toString();
      const data = await requestJson(apiBase, `/authenticator/entity/diff?${qs}`, { token, signal });
      return {
        diff: Array.isArray(data && data.diff) ? data.diff : [],
        timestamp: typeof (data && data.timestamp) === 'number' ? data.timestamp : null
      };
    }
  };
}

module.exports = {
  CLIENT_PACKAGE,
  ENTITY_DIFF_BATCH_SIZE,
  EnteApiError,
  shouldBypassProxy,
  getEnvProxyForUrl,
  createEnteApiClient
};
