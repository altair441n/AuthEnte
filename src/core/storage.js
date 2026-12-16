'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DOC_ACCOUNT = 'ae_account_v1';
const DOC_PREFS = 'ae_prefs_v1';

const DEFAULT_SHORTCUTS = Object.freeze({
  copyNextCode: 'Mod+Shift+C',
  copyAccount: 'Mod+U',
  toggleReveal: 'Mod+E',
  typePrimary: 'Mod+Shift+V',
  sync: 'Mod+R',
  lock: 'Mod+L'
});

const DEFAULT_PREFS = Object.freeze({
  lockTimeoutMinutes: 15,
  clipboardClearSeconds: 30,
  hideAfterCopy: true,
  lockOnHide: false,
  showRecents: true,
  showNextCode: true,
  shortcuts: DEFAULT_SHORTCUTS
});

function normalizeShortcutCombo(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const parts = raw.trim().split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return fallback;

  let hasMod = false;
  let hasShift = false;
  let key = '';
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'mod' || lower === 'cmd' || lower === 'ctrl' || lower === 'meta') {
      hasMod = true;
    } else if (lower === 'shift') {
      hasShift = true;
    } else if (/^[a-z]$/i.test(part)) {
      key = part.toUpperCase();
    } else {
      return fallback;
    }
  }
  if (!hasMod || !key) return fallback;
  if (!hasShift && ['C', 'V', 'X', 'A', 'Z', 'Q', 'W', 'F', 'H', 'M', 'P'].includes(key)) {
    return fallback;
  }
  return hasShift ? `Mod+Shift+${key}` : `Mod+${key}`;
}

function sanitizeShortcuts(input) {
  const src = input && typeof input === 'object' ? input : {};
  const result = {};
  const used = new Set();
  for (const [action, defCombo] of Object.entries(DEFAULT_SHORTCUTS)) {
    const candidate = normalizeShortcutCombo(src[action], defCombo);
    if (!used.has(candidate)) {
      result[action] = candidate;
      used.add(candidate);
    } else {
      result[action] = defCombo;
      used.add(defCombo);
    }
  }
  return result;
}

function sanitizePrefs(input = {}) {
  const lockMinutes = Number(input.lockTimeoutMinutes);
  const clipSeconds = Number(input.clipboardClearSeconds);
  return {
    lockTimeoutMinutes:
      Number.isFinite(lockMinutes) && lockMinutes >= 0 && lockMinutes <= 1440
        ? Math.round(lockMinutes)
        : DEFAULT_PREFS.lockTimeoutMinutes,
    clipboardClearSeconds:
      Number.isFinite(clipSeconds) && clipSeconds >= 0 && clipSeconds <= 300
        ? Math.round(clipSeconds)
        : DEFAULT_PREFS.clipboardClearSeconds,
    hideAfterCopy:
      typeof input.hideAfterCopy === 'boolean' ? input.hideAfterCopy : DEFAULT_PREFS.hideAfterCopy,
    lockOnHide:
      typeof input.lockOnHide === 'boolean' ? input.lockOnHide : DEFAULT_PREFS.lockOnHide,
    showRecents:
      typeof input.showRecents === 'boolean' ? input.showRecents : DEFAULT_PREFS.showRecents,
    showNextCode:
      typeof input.showNextCode === 'boolean' ? input.showNextCode : DEFAULT_PREFS.showNextCode,
    shortcuts: sanitizeShortcuts(input.shortcuts)
  };
}

function getUtoolsDb(overrideDb) {
  if (overrideDb) return overrideDb;
  if (typeof utools !== 'undefined' && utools.db && typeof utools.db.get === 'function') {
    return utools.db;
  }
  return null;
}

function defaultLocalDataDir() {
  try {
    if (typeof utools !== 'undefined' && typeof utools.getPluginLocalDataPath === 'function') {
      const dir = String(utools.getPluginLocalDataPath() || '').trim();
      if (dir) return dir;
    }
  } catch (_) {}
  return path.join(os.homedir(), '.authente');
}

function createStorage(options = {}) {
  const db = getUtoolsDb(options.db);
  const localDir = options.localDir || defaultLocalDataDir();
  const memoryDb = new Map();

  function readDoc(id) {
    if (db) {
      try {
        const doc = db.get(id);
        return doc && doc.data !== undefined ? doc.data : null;
      } catch (_) {
        return null;
      }
    }
    return memoryDb.has(id) ? JSON.parse(JSON.stringify(memoryDb.get(id))) : null;
  }

  function writeDoc(id, data) {
    if (db) {
      const existing = db.get(id);
      const doc = existing && existing._rev
        ? { _id: id, _rev: existing._rev, data }
        : { _id: id, data };
      const res = db.put(doc);
      if (res && res.error) {
        throw new Error(`写入同步数据库失败: ${res.message || res.name || '未知错误'}`);
      }
      return data;
    }
    memoryDb.set(id, JSON.parse(JSON.stringify(data)));
    return data;
  }

  function removeDoc(id) {
    if (db) {
      try {
        const existing = db.get(id);
        if (existing) db.remove(existing);
      } catch (_) {}
      return;
    }
    memoryDb.delete(id);
  }

  async function writeFileAtomic(filePath, content) {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    await fsp.rename(tmpPath, filePath);
  }

  async function readJsonFile(filePath) {
    try {
      const text = await fsp.readFile(filePath, 'utf8');
      return JSON.parse(text);
    } catch (_) {
      return null;
    }
  }

  function readJsonFileSync(filePath) {
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(text);
    } catch (_) {
      return null;
    }
  }

  function cacheFilePath() {
    return path.join(localDir, 'auth-cache.json');
  }

  function pinFilePath() {
    return path.join(localDir, 'pin-session.json');
  }

  function recentsFilePath() {
    return path.join(localDir, 'recents.json');
  }

  return {
    getAccountConfig() {
      return readDoc(DOC_ACCOUNT);
    },

    saveAccountConfig(accountConfig) {
      return writeDoc(DOC_ACCOUNT, accountConfig);
    },

    clearAccountConfig() {
      removeDoc(DOC_ACCOUNT);
    },

    getPrefs() {
      const stored = readDoc(DOC_PREFS);
      return sanitizePrefs(stored || {});
    },

    savePrefs(prefs) {
      const clean = sanitizePrefs(prefs);
      return writeDoc(DOC_PREFS, clean);
    },

    async readVaultCache() {
      return readJsonFile(cacheFilePath());
    },

    async writeVaultCache(cachePayload) {
      await writeFileAtomic(cacheFilePath(), JSON.stringify(cachePayload));
    },

    async clearVaultCache() {
      await fsp.unlink(cacheFilePath()).catch(() => {});
    },

    readPinRecordSync() {
      return readJsonFileSync(pinFilePath());
    },

    async readPinRecord() {
      return readJsonFile(pinFilePath());
    },

    async writePinRecord(record) {
      await writeFileAtomic(pinFilePath(), JSON.stringify(record));
    },

    async clearPinRecord() {
      await fsp.unlink(pinFilePath()).catch(() => {});
    },

    readRecentsSync() {
      const data = readJsonFileSync(recentsFilePath());
      return data && typeof data === 'object' ? data : {};
    },

    async writeRecents(recentsObj) {
      await writeFileAtomic(recentsFilePath(), JSON.stringify(recentsObj || {}));
    },

    async clearRecents() {
      await fsp.unlink(recentsFilePath()).catch(() => {});
    },

    hasCloudSyncDb() {
      return Boolean(db);
    }
  };
}

module.exports = {
  DOC_ACCOUNT,
  DOC_PREFS,
  DEFAULT_SHORTCUTS,
  DEFAULT_PREFS,
  normalizeShortcutCombo,
  sanitizeShortcuts,
  sanitizePrefs,
  createStorage
};
