'use strict';

const crypto = require('crypto');
const { validateServerConfig, validateEmail } = require('./security');
const { createSrpClient } = require('./srp');
const {
  deriveEnteKek,
  deriveEnteLoginKey,
  decryptSecretBox,
  decryptSecretStreamJson,
  decryptAccountSecrets,
  sealJsonWithPassword,
  openJsonWithPassword,
  toBase64,
  fromBase64
} = require('./crypto');
const { createEnteApiClient, EnteApiError } = require('./api');
const { generateOtp, formatOtpDisplay } = require('./otp');
const { buildVaultIndex, queryVault, getEntryDetail } = require('./vault');

const MAX_PIN_ATTEMPTS = 5;
const PIN_MIN_LEN = 4;
const PIN_MAX_LEN = 32;

function createSessionManager(options = {}) {
  const storage = options.storage;
  const host = options.host;
  const api = options.api || createEnteApiClient({ fetch: options.fetch });

  let status = storage.getAccountConfig() ? 'locked' : 'unconfigured';
  let unlockedSecrets = null; // { authToken, masterKey: Buffer, authKey: Buffer | null }
  let vaultIndex = null;
  let lastSyncAt = 0;
  let timeOffsetMs = 0;
  let isSyncing = false;
  let syncError = '';
  let activeAbortController = null;

  // 挂起的多步登录上下文（邮箱 OTP / 2FA TOTP）
  let pendingLogin = null;

  let lockTimer = null;
  let clipboardTimer = null;
  let lastCopiedSensitive = null;
  let recents = typeof storage.readRecentsSync === 'function' ? storage.readRecentsSync() : {};
  const statusListeners = new Set();

  function emitStatus() {
    const summary = getStatusSummary();
    for (const listener of statusListeners) {
      try {
        listener(summary);
      } catch (_) {}
    }
  }

  function clearLockTimer() {
    if (lockTimer) {
      clearTimeout(lockTimer);
      lockTimer = null;
    }
  }

  function touchActivity() {
    clearLockTimer();
    if (status !== 'unlocked') return;
    const prefs = storage.getPrefs();
    if (prefs.lockTimeoutMinutes > 0) {
      lockTimer = setTimeout(() => {
        lock('timeout');
      }, prefs.lockTimeoutMinutes * 60 * 1000);
    }
  }

  function clearClipboardTimer() {
    if (clipboardTimer) {
      clearTimeout(clipboardTimer);
      clipboardTimer = null;
    }
    lastCopiedSensitive = null;
  }

  function scheduleClipboardClear(copiedText) {
    clearClipboardTimer();
    const prefs = storage.getPrefs();
    if (!prefs.clipboardClearSeconds || prefs.clipboardClearSeconds <= 0) return;
    lastCopiedSensitive = String(copiedText || '');
    clipboardTimer = setTimeout(() => {
      try {
        const current = host && typeof host.readClipboard === 'function' ? host.readClipboard() : null;
        if (current === null || current === lastCopiedSensitive) {
          if (host && typeof host.copyText === 'function') {
            host.copyText('');
          }
        }
      } catch (_) {}
      lastCopiedSensitive = null;
      clipboardTimer = null;
    }, prefs.clipboardClearSeconds * 1000);
  }

  function zeroSecrets() {
    if (unlockedSecrets) {
      if (Buffer.isBuffer(unlockedSecrets.masterKey)) unlockedSecrets.masterKey.fill(0);
      if (Buffer.isBuffer(unlockedSecrets.authKey)) unlockedSecrets.authKey.fill(0);
      unlockedSecrets.authToken = '';
    }
    unlockedSecrets = null;
    vaultIndex = null;
  }

  function hasValidPin() {
    const pinRecord = storage.readPinRecordSync();
    return Boolean(pinRecord && pinRecord.envelope && (pinRecord.failedAttempts || 0) < MAX_PIN_ATTEMPTS);
  }

  function getStatusSummary() {
    const account = storage.getAccountConfig();
    const prefs = storage.getPrefs();
    const pinRecord = storage.readPinRecordSync();
    const pinEnabled = Boolean(pinRecord && pinRecord.envelope && (pinRecord.failedAttempts || 0) < MAX_PIN_ATTEMPTS);

    if (!account) {
      return {
        status: 'unconfigured',
        prefs,
        pinEnabled: false,
        hasCloudSyncDb: storage.hasCloudSyncDb(),
        pendingStep: pendingLogin ? pendingLogin.step : null
      };
    }

    return {
      status,
      email: account.email,
      serverType: account.serverType,
      serverUrl: account.serverUrl,
      serverLabel: account.serverLabel,
      webAuth: account.webAuth,
      lastSyncAt,
      timeOffsetMs,
      isSyncing,
      syncError,
      itemCount: vaultIndex ? vaultIndex.entries.length : 0,
      prefs,
      pinEnabled,
      pinAttemptsLeft: pinEnabled ? Math.max(0, MAX_PIN_ATTEMPTS - (pinRecord.failedAttempts || 0)) : 0,
      hasCloudSyncDb: storage.hasCloudSyncDb(),
      pendingStep: pendingLogin ? pendingLogin.step : null
    };
  }

  function createAbortSignal() {
    if (activeAbortController) {
      activeAbortController.abort();
    }
    activeAbortController = new AbortController();
    return activeAbortController.signal;
  }

  function cancelActiveRequest() {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
    pendingLogin = null;
    return { ok: true };
  }

  async function decryptCachedEntities(cache, masterKey) {
    if (!cache || !cache.authKeyBox || !cache.entities) {
      return { authKey: null, index: buildVaultIndex([]) };
    }
    const authKey = await decryptSecretBox(
      cache.authKeyBox.encryptedKey,
      cache.authKeyBox.header,
      masterKey
    );

    const decrypted = [];
    for (const [id, item] of Object.entries(cache.entities)) {
      if (!item || !item.encryptedData || !item.header) continue;
      try {
        const uriString = await decryptSecretStreamJson(item.encryptedData, item.header, authKey);
        if (typeof uriString === 'string') {
          decrypted.push({
            id,
            uriString,
            updatedAt: Number(item.updatedAt) || 0
          });
        }
      } catch (_) {}
    }

    return {
      authKey,
      index: buildVaultIndex(decrypted)
    };
  }

  async function finalizeLoginAndSave(authResp, keyEncKey, serverConfig, email, masterPassword) {
    let kek = keyEncKey;
    if (!kek) {
      if (!authResp || !authResp.keyAttributes) {
        throw new Error('服务端未返回密钥属性，无法完成本地解密');
      }
      kek = await deriveEnteKek(
        masterPassword,
        authResp.keyAttributes.kekSalt,
        authResp.keyAttributes.opsLimit,
        authResp.keyAttributes.memLimit
      );
    }

    const secrets = await decryptAccountSecrets(authResp, kek);
    const sealed = await sealJsonWithPassword(
      {
        authToken: secrets.authToken,
        masterKeyB64: toBase64(secrets.masterKey)
      },
      masterPassword
    );

    storage.saveAccountConfig({
      version: 1,
      email,
      userId: authResp.id || 0,
      serverType: serverConfig.serverType,
      serverUrl: serverConfig.serverUrl,
      apiBase: serverConfig.apiBase,
      webAuth: serverConfig.webAuth,
      serverLabel: serverConfig.label,
      allowInsecureLocalHttp: serverConfig.allowInsecureLocalHttp,
      sealedCredentials: sealed,
      configuredAt: Date.now()
    });

    await storage.clearPinRecord();
    await storage.clearVaultCache();

    unlockedSecrets = {
      authToken: secrets.authToken,
      masterKey: secrets.masterKey,
      authKey: null
    };
    vaultIndex = buildVaultIndex([]);
    status = 'unlocked';
    pendingLogin = null;
    lastSyncAt = 0;
    syncError = '';
    touchActivity();
    emitStatus();

    await syncNow({ forceFull: true });
    return { ok: true, step: 'done', summary: getStatusSummary() };
  }

  async function beginLogin(input = {}) {
    const serverCheck = validateServerConfig(input);
    if (!serverCheck.ok) {
      throw new Error(serverCheck.message);
    }
    const emailCheck = validateEmail(input.email);
    if (!emailCheck.ok) {
      throw new Error(emailCheck.message);
    }
    const masterPassword = String(input.masterPassword || '');
    if (!masterPassword) {
      throw new Error('请输入 Ente 主密码');
    }

    const serverConfig = serverCheck.config;
    const email = emailCheck.email;
    const signal = createAbortSignal();
    pendingLogin = null;

    let srpAttr = null;
    let useEmailOtt = false;
    try {
      srpAttr = await api.getSrpAttributes(serverConfig.apiBase, email, signal);
    } catch (err) {
      if (err instanceof EnteApiError && err.status === 404) {
        useEmailOtt = true;
      } else {
        throw err;
      }
    }

    if (useEmailOtt || !srpAttr || srpAttr.isEmailMFAEnabled) {
      await api.sendLoginOtt(serverConfig.apiBase, email, signal);
      pendingLogin = {
        step: 'email_otp',
        serverConfig,
        email,
        masterPassword,
        keyEncKey: null,
        twoFactorSessionID: ''
      };
      emitStatus();
      return {
        ok: true,
        step: 'email_otp',
        message: `已向 ${email} 发送 6 位邮箱验证码，请查收并输入`
      };
    }

    // SRP-6a (4096-bit) 登录流程
    const keyEncKey = await deriveEnteKek(
      masterPassword,
      srpAttr.kekSalt,
      srpAttr.opsLimit,
      srpAttr.memLimit
    );
    const loginKey = await deriveEnteLoginKey(keyEncKey);
    const srpClient = createSrpClient({
      salt: Buffer.from(srpAttr.srpSalt, 'base64'),
      identity: Buffer.from(String(srpAttr.srpUserID), 'utf8'),
      password: loginKey
    });

    const srpAB64 = toBase64(srpClient.computeA());
    const srpSession = await api.createSrpSession(
      serverConfig.apiBase,
      srpAttr.srpUserID,
      srpAB64,
      signal
    );

    srpClient.setB(Buffer.from(srpSession.srpB, 'base64'));
    const srpM1B64 = toBase64(srpClient.computeM1());

    let authResp;
    try {
      authResp = await api.verifySrpSession(
        serverConfig.apiBase,
        srpAttr.srpUserID,
        srpSession.sessionID,
        srpM1B64,
        signal
      );
    } catch (err) {
      if (err instanceof EnteApiError && (err.status === 401 || err.status === 403)) {
        throw new Error('邮箱或主密码不正确，请核对后重试');
      }
      throw err;
    }

    if (authResp && authResp.srpM2) {
      if (!srpClient.verifyM2(Buffer.from(authResp.srpM2, 'base64'))) {
        throw new Error('服务器 SRP 校验失败，已中止登录');
      }
    }

    return handleAuthResponse(authResp, {
      serverConfig,
      email,
      masterPassword,
      keyEncKey
    });
  }

  async function handleAuthResponse(authResp, context) {
    if (!authResp) {
      throw new Error('服务器返回了空的认证响应');
    }

    if (authResp.twoFactorSessionID) {
      pendingLogin = {
        step: 'totp_2fa',
        serverConfig: context.serverConfig,
        email: context.email,
        masterPassword: context.masterPassword,
        keyEncKey: context.keyEncKey || null,
        twoFactorSessionID: authResp.twoFactorSessionID
      };
      emitStatus();
      return {
        ok: true,
        step: 'totp_2fa',
        message: '账号已开启两步验证，请输入 6 位动态验证码'
      };
    }

    if (authResp.passkeySessionID) {
      pendingLogin = null;
      emitStatus();
      throw new Error('当前账号开启了 Passkey 两步验证，暂不支持在插件内完成硬件密钥校验；请在 Ente 中启用 TOTP 两步验证或邮箱验证后重试');
    }

    return finalizeLoginAndSave(
      authResp,
      context.keyEncKey || null,
      context.serverConfig,
      context.email,
      context.masterPassword
    );
  }

  async function submitLoginStep(input = {}) {
    if (!pendingLogin) {
      throw new Error('当前没有待完成的验证步骤，请重新发起登录');
    }
    const code = String(input.code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      throw new Error('请输入 6 位数字验证码');
    }

    const signal = createAbortSignal();
    const ctx = pendingLogin;

    if (ctx.step === 'email_otp') {
      const authResp = await api.verifyEmailOtt(ctx.serverConfig.apiBase, ctx.email, code, signal);
      return handleAuthResponse(authResp, ctx);
    }

    if (ctx.step === 'totp_2fa') {
      const authResp = await api.verifyTwoFactorTotp(
        ctx.serverConfig.apiBase,
        ctx.twoFactorSessionID,
        code,
        signal
      );
      return handleAuthResponse(authResp, ctx);
    }

    throw new Error('未知的验证步骤');
  }

  async function unlockWithCredentials(secretsPayload) {
    const masterKey = Buffer.from(fromBase64(secretsPayload.masterKeyB64));
    unlockedSecrets = {
      authToken: secretsPayload.authToken,
      masterKey,
      authKey: null
    };

    const cache = await storage.readVaultCache();
    if (cache && cache.authKeyBox) {
      try {
        const { authKey, index } = await decryptCachedEntities(cache, masterKey);
        unlockedSecrets.authKey = authKey;
        vaultIndex = index;
        lastSyncAt = Number(cache.syncedAt) || 0;
        timeOffsetMs = Number(cache.timeOffsetMs) || 0;
      } catch (_) {
        vaultIndex = buildVaultIndex([]);
        lastSyncAt = 0;
      }
    } else {
      vaultIndex = buildVaultIndex([]);
      lastSyncAt = 0;
    }

    status = 'unlocked';
    syncError = '';
    touchActivity();
    emitStatus();
    return { ok: true, summary: getStatusSummary(), hasCache: Boolean(cache && cache.authKeyBox) };
  }

  async function unlock(masterPassword) {
    const account = storage.getAccountConfig();
    if (!account || !account.sealedCredentials) {
      throw new Error('尚未配置 Ente 账号');
    }
    const pw = String(masterPassword || '');
    if (!pw) {
      throw new Error('请输入主密码');
    }

    const payload = await openJsonWithPassword(account.sealedCredentials, pw);
    return unlockWithCredentials(payload);
  }

  async function unlockWithPin(pin) {
    const pinStr = String(pin || '');
    const record = await storage.readPinRecord();
    if (!record || !record.envelope) {
      throw new Error('本机尚未启用 PIN 解锁');
    }
    if ((record.failedAttempts || 0) >= MAX_PIN_ATTEMPTS) {
      await storage.clearPinRecord();
      throw new Error('PIN 连续输错次数过多，已自动清除，请改用主密码解锁');
    }

    try {
      const payload = await openJsonWithPassword(record.envelope, pinStr);
      if (record.failedAttempts > 0) {
        await storage.writePinRecord({ ...record, failedAttempts: 0 });
      }
      return unlockWithCredentials(payload);
    } catch (_) {
      const nextAttempts = (record.failedAttempts || 0) + 1;
      if (nextAttempts >= MAX_PIN_ATTEMPTS) {
        await storage.clearPinRecord();
        emitStatus();
        throw new Error('PIN 连续输错 5 次，已自动清除，请使用主密码解锁');
      }
      await storage.writePinRecord({ ...record, failedAttempts: nextAttempts });
      emitStatus();
      throw new Error(`PIN 不正确，还可以尝试 ${MAX_PIN_ATTEMPTS - nextAttempts} 次`);
    }
  }

  async function unlockAuto(secret) {
    const account = storage.getAccountConfig();
    if (!account || !account.sealedCredentials) {
      throw new Error('尚未配置 Ente 账号');
    }
    const input = String(secret || '');
    if (!input) {
      throw new Error('请输入主密码或 PIN 码');
    }

    if (hasValidPin()) {
      const record = await storage.readPinRecord();
      // 1. 先尝试本机 PIN（不急于增加失败计数）
      try {
        const payload = await openJsonWithPassword(record.envelope, input);
        if (record.failedAttempts > 0) {
          await storage.writePinRecord({ ...record, failedAttempts: 0 });
        }
        return unlockWithCredentials(payload);
      } catch (_) {
        // 2. 再尝试主密码（用主密码解锁不应扣减 PIN 尝试次数）
        try {
          const payload = await openJsonWithPassword(account.sealedCredentials, input);
          if (record.failedAttempts > 0) {
            await storage.writePinRecord({ ...record, failedAttempts: 0 });
          }
          return unlockWithCredentials(payload);
        } catch (_) {
          // 3. 两者均失败，才计一次 PIN 输错
          const nextAttempts = (record.failedAttempts || 0) + 1;
          if (nextAttempts >= MAX_PIN_ATTEMPTS) {
            await storage.clearPinRecord();
            emitStatus();
            throw new Error('PIN 连续输错 5 次，已自动清除，请使用主密码解锁');
          }
          await storage.writePinRecord({ ...record, failedAttempts: nextAttempts });
          emitStatus();
          throw new Error(`PIN 或主密码不正确，PIN 还可以尝试 ${MAX_PIN_ATTEMPTS - nextAttempts} 次`);
        }
      }
    }
    return unlock(input);
  }

  async function enablePin({ masterPassword, pin, persist = true }) {
    const account = storage.getAccountConfig();
    if (!account || !account.sealedCredentials) {
      throw new Error('尚未配置 Ente 账号');
    }
    const pinStr = String(pin || '');
    if (pinStr.length < PIN_MIN_LEN || pinStr.length > PIN_MAX_LEN) {
      throw new Error(`PIN 码长度需在 ${PIN_MIN_LEN}~${PIN_MAX_LEN} 位之间`);
    }
    const payload = await openJsonWithPassword(account.sealedCredentials, String(masterPassword || ''));
    const envelope = await sealJsonWithPassword(payload, pinStr, 150000);
    await storage.writePinRecord({
      version: 1,
      persist: Boolean(persist),
      failedAttempts: 0,
      createdAt: Date.now(),
      envelope
    });
    emitStatus();
    return { ok: true, summary: getStatusSummary() };
  }

  async function disablePin() {
    await storage.clearPinRecord();
    emitStatus();
    return { ok: true, summary: getStatusSummary() };
  }

  async function syncNow(opts = {}) {
    if (status !== 'unlocked' || !unlockedSecrets) {
      throw new Error('请先解锁后再同步');
    }
    const account = storage.getAccountConfig();
    if (!account) {
      throw new Error('账号配置不存在');
    }
    if (isSyncing) {
      return { ok: true, skipped: true, summary: getStatusSummary() };
    }

    isSyncing = true;
    syncError = '';
    emitStatus();

    const signal = createAbortSignal();
    try {
      const existingCache = opts.forceFull ? null : await storage.readVaultCache();
      let authKeyBox = existingCache && existingCache.authKeyBox ? existingCache.authKeyBox : null;

      if (!authKeyBox || opts.forceFull) {
        authKeyBox = await api.getAuthenticatorKey(account.apiBase, unlockedSecrets.authToken, signal);
      }

      if (!authKeyBox) {
        vaultIndex = buildVaultIndex([]);
        lastSyncAt = Date.now();
        await storage.writeVaultCache({
          version: 1,
          authKeyBox: null,
          sinceTime: 0,
          timeOffsetMs: 0,
          syncedAt: lastSyncAt,
          entities: {}
        });
        isSyncing = false;
        emitStatus();
        return { ok: true, summary: getStatusSummary() };
      }

      const authKey = await decryptSecretBox(
        authKeyBox.encryptedKey,
        authKeyBox.header,
        unlockedSecrets.masterKey
      );
      unlockedSecrets.authKey = authKey;

      const entitiesMap = existingCache && existingCache.entities && !opts.forceFull
        ? { ...existingCache.entities }
        : {};
      let sinceTime = existingCache && !opts.forceFull ? (Number(existingCache.sinceTime) || 0) : 0;
      let latestTimeOffset = timeOffsetMs;

      while (true) {
        const { diff, timestamp } = await api.getAuthenticatorDiff(
          account.apiBase,
          unlockedSecrets.authToken,
          sinceTime,
          2500,
          signal
        );

        if (typeof timestamp === 'number' && timestamp > 0) {
          latestTimeOffset = Math.floor(timestamp / 1000) - Date.now();
        }

        if (!diff || diff.length === 0) break;

        let maxUpdatedAt = sinceTime;
        for (const change of diff) {
          if (!change || !change.id) continue;
          const updatedAt = Number(change.updatedAt) || 0;
          if (updatedAt > maxUpdatedAt) maxUpdatedAt = updatedAt;
          if (change.isDeleted) {
            delete entitiesMap[change.id];
          } else if (change.encryptedData && change.header) {
            entitiesMap[change.id] = {
              id: change.id,
              encryptedData: change.encryptedData,
              header: change.header,
              updatedAt
            };
          }
        }

        if (maxUpdatedAt <= sinceTime) break;
        sinceTime = maxUpdatedAt;
      }

      timeOffsetMs = latestTimeOffset;
      lastSyncAt = Date.now();

      const cachePayload = {
        version: 1,
        authKeyBox,
        sinceTime,
        timeOffsetMs,
        syncedAt: lastSyncAt,
        entities: entitiesMap
      };
      await storage.writeVaultCache(cachePayload);

      const { index } = await decryptCachedEntities(cachePayload, unlockedSecrets.masterKey);
      vaultIndex = index;
      isSyncing = false;
      syncError = '';
      touchActivity();
      emitStatus();
      return { ok: true, summary: getStatusSummary() };
    } catch (err) {
      isSyncing = false;
      syncError = err.message || '同步失败';
      emitStatus();
      throw err;
    }
  }

  function lock(reason = 'manual') {
    clearLockTimer();
    zeroSecrets();
    if (storage.getAccountConfig()) {
      status = 'locked';
    } else {
      status = 'unconfigured';
    }
    emitStatus();
    return { ok: true, reason, summary: getStatusSummary() };
  }

  function handlePluginHide(isKill) {
    const prefs = storage.getPrefs();
    if (isKill) {
      const pinRecord = storage.readPinRecordSync();
      if (pinRecord && pinRecord.persist === false) {
        storage.clearPinRecord().catch(() => {});
      }
      lock('kill');
      return;
    }
    if (prefs.lockOnHide && status === 'unlocked') {
      lock('hide');
    }
  }

  function recordRecent(id) {
    if (!id) return;
    if (storage.getPrefs().showRecents === false) return;
    recents[id] = Date.now();
    // 最多保留最近 3 条常用，避免整张列表都变成「常用」
    const sorted = Object.entries(recents).sort((a, b) => b[1] - a[1]).slice(0, 3);
    recents = Object.fromEntries(sorted);
    storage.writeRecents(recents).catch(() => {});
  }

  function queryItems(filters = {}) {
    if (status !== 'unlocked' || !vaultIndex) {
      return { items: [], tags: [], counts: { total: 0, pinned: 0, totp: 0, hotp: 0, steam: 0 }, total: 0 };
    }
    if (filters.touch !== false) {
      touchActivity();
    }
    const prefs = storage.getPrefs();
    return queryVault(vaultIndex, {
      category: filters.category || 'all',
      tag: filters.tag || '',
      query: filters.query || '',
      recents,
      showRecents: prefs.showRecents,
      timeOffsetMs
    });
  }

  function getItemDetail(id, opts = {}) {
    if (status !== 'unlocked' || !vaultIndex) return null;
    if (opts.touch !== false) {
      touchActivity();
    }
    return getEntryDetail(vaultIndex, id, { timeOffsetMs });
  }

  function revealItemSecret(id) {
    if (status !== 'unlocked' || !vaultIndex) {
      throw new Error('验证器已锁定');
    }
    touchActivity();
    const entry = vaultIndex.byId.get(id);
    if (!entry) throw new Error('未找到对应条目');
    return { secret: entry.secret, uriString: entry.uriString };
  }

  function resolveFieldValue(id, field) {
    if (status !== 'unlocked' || !vaultIndex) {
      throw new Error('验证器已锁定');
    }
    const entry = vaultIndex.byId.get(id);
    if (!entry) throw new Error('未找到对应条目');

    const otp = generateOtp(entry, Date.now(), timeOffsetMs);
    if (field === 'primary' || field === 'code') {
      return { value: otp ? otp.code : '', label: '验证码', sensitive: true, display: otp ? formatOtpDisplay(otp.code) : '' };
    }
    if (field === 'nextCode') {
      return { value: otp ? otp.nextCode : '', label: '下一组验证码', sensitive: true, display: otp ? formatOtpDisplay(otp.nextCode) : '' };
    }
    if (field === 'account') {
      return { value: entry.account || '', label: '账号', sensitive: false };
    }
    if (field === 'issuer') {
      return { value: entry.issuer || '', label: '服务名称', sensitive: false };
    }
    if (field === 'note') {
      return { value: entry.note || '', label: '备注', sensitive: false };
    }
    if (field === 'secret') {
      return { value: entry.secret || '', label: 'OTP 密钥', sensitive: true };
    }
    throw new Error(`不支持的字段: ${field}`);
  }

  function copyItemField(id, field = 'primary') {
    touchActivity();
    const resolved = resolveFieldValue(id, field);
    if (!resolved.value) {
      throw new Error(`${resolved.label}为空`);
    }
    if (host && typeof host.copyText === 'function') {
      host.copyText(resolved.value);
    }
    if (resolved.sensitive) {
      scheduleClipboardClear(resolved.value);
    }
    recordRecent(id);
    const prefs = storage.getPrefs();
    if (prefs.hideAfterCopy && host && typeof host.hideMainWindow === 'function') {
      host.hideMainWindow();
    }
    return {
      ok: true,
      label: resolved.label,
      value: resolved.sensitive ? undefined : resolved.value,
      clearSeconds: resolved.sensitive ? prefs.clipboardClearSeconds : 0
    };
  }

  function typeItemField(id, field = 'primary') {
    touchActivity();
    const resolved = resolveFieldValue(id, field);
    if (!resolved.value) {
      throw new Error(`${resolved.label}为空`);
    }
    recordRecent(id);
    if (host && typeof host.hideMainWindowTypeString === 'function') {
      host.hideMainWindowTypeString(resolved.value);
      return { ok: true, label: resolved.label };
    }
    throw new Error('当前环境不支持直接输入');
  }

  function openWebAuth() {
    const account = storage.getAccountConfig();
    const url = (account && account.webAuth) || 'https://auth.ente.com';
    if (host && typeof host.openExternal === 'function') {
      host.openExternal(url);
    }
    return { ok: true, url };
  }

  function savePrefs(nextPrefs) {
    const saved = storage.savePrefs(nextPrefs);
    touchActivity();
    emitStatus();
    return { ok: true, prefs: saved, summary: getStatusSummary() };
  }

  async function clearCacheOnly() {
    await storage.clearVaultCache();
    lastSyncAt = 0;
    if (status === 'unlocked') {
      vaultIndex = buildVaultIndex([]);
    }
    emitStatus();
    return { ok: true, summary: getStatusSummary() };
  }

  async function clearRecentsOnly() {
    recents = {};
    await storage.clearRecents();
    return { ok: true };
  }

  async function resetAccount() {
    cancelActiveRequest();
    clearLockTimer();
    clearClipboardTimer();
    zeroSecrets();
    recents = {};
    storage.clearAccountConfig();
    await storage.clearVaultCache();
    await storage.clearPinRecord();
    await storage.clearRecents();
    status = 'unconfigured';
    lastSyncAt = 0;
    timeOffsetMs = 0;
    syncError = '';
    emitStatus();
    return { ok: true, summary: getStatusSummary() };
  }

  function onStatusChange(listener) {
    if (typeof listener === 'function') {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    }
    return () => {};
  }

  return {
    getStatusSummary,
    beginLogin,
    submitLoginStep,
    unlock,
    unlockAuto,
    unlockWithPin,
    enablePin,
    disablePin,
    syncNow,
    lock,
    handlePluginHide,
    queryItems,
    getItemDetail,
    revealItemSecret,
    copyItemField,
    typeItemField,
    openWebAuth,
    savePrefs,
    clearCacheOnly,
    clearRecentsOnly,
    resetAccount,
    cancelActiveRequest,
    onStatusChange
  };
}

module.exports = {
  MAX_PIN_ATTEMPTS,
  createSessionManager
};
