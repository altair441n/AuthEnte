'use strict';

// 纯 Node / 密码学 / 网络与宿主能力桥接，绝不操作 DOM
const { createStorage, DEFAULT_SHORTCUTS } = require('./core/storage');
const { createSessionManager } = require('./core/session');
const { validateOpenableUrl, SERVER_PRESETS } = require('./core/security');

let pluginEnterHandler = null;
let pendingPluginEnter = null;
let pluginOutHandler = null;

function readSystemClipboard() {
  try {
    const electron = require('electron');
    if (electron && electron.clipboard && typeof electron.clipboard.readText === 'function') {
      return electron.clipboard.readText();
    }
  } catch (_) {}
  return null;
}

const hostBridge = {
  copyText(text) {
    if (typeof utools !== 'undefined' && typeof utools.copyText === 'function') {
      utools.copyText(String(text ?? ''));
      return;
    }
    try {
      const electron = require('electron');
      if (electron && electron.clipboard) {
        electron.clipboard.writeText(String(text ?? ''));
      }
    } catch (_) {}
  },
  readClipboard: readSystemClipboard,
  hideMainWindow() {
    if (typeof utools !== 'undefined' && typeof utools.hideMainWindow === 'function') {
      utools.hideMainWindow();
    }
  },
  hideMainWindowTypeString(text) {
    if (typeof utools !== 'undefined' && typeof utools.hideMainWindowTypeString === 'function') {
      utools.hideMainWindowTypeString(String(text ?? ''));
      return;
    }
    throw new Error('当前环境不支持直接输入');
  },
  openExternal(url) {
    const checked = validateOpenableUrl(url);
    if (!checked.ok) {
      throw new Error(checked.message);
    }
    if (typeof utools !== 'undefined' && typeof utools.shellOpenExternal === 'function') {
      utools.shellOpenExternal(checked.url);
    }
  }
};

const storage = createStorage();
const session = createSessionManager({ storage, host: hostBridge });

if (typeof utools !== 'undefined') {
  utools.onPluginEnter((enter) => {
    if (pluginEnterHandler) {
      pluginEnterHandler(enter);
    } else {
      pendingPluginEnter = enter;
    }
  });

  utools.onPluginOut((isKill) => {
    session.handlePluginHide(Boolean(isKill));
    if (pluginOutHandler) {
      pluginOutHandler(Boolean(isKill));
    }
  });
}

function onPluginEnter(callback) {
  pluginEnterHandler = typeof callback === 'function' ? callback : null;
  if (pluginEnterHandler && pendingPluginEnter) {
    const enter = pendingPluginEnter;
    pendingPluginEnter = null;
    pluginEnterHandler(enter);
  }
}

function onPluginOut(callback) {
  pluginOutHandler = typeof callback === 'function' ? callback : null;
}

function setSubInput(onChange, placeholder, isFocus = true) {
  if (typeof utools !== 'undefined' && typeof utools.setSubInput === 'function') {
    utools.setSubInput(onChange, placeholder, isFocus);
  }
}

function setSubInputValue(text) {
  if (typeof utools !== 'undefined' && typeof utools.setSubInputValue === 'function') {
    utools.setSubInputValue(String(text ?? ''));
  }
}

function removeSubInput() {
  if (typeof utools !== 'undefined' && typeof utools.removeSubInput === 'function') {
    utools.removeSubInput();
  }
}

function subInputFocus(select = true) {
  if (typeof utools !== 'undefined') {
    if (select && typeof utools.subInputSelect === 'function') {
      utools.subInputSelect();
      return true;
    }
    if (typeof utools.subInputFocus === 'function') {
      utools.subInputFocus();
      return true;
    }
  }
  return false;
}

function subInputBlur() {
  if (typeof utools !== 'undefined' && typeof utools.subInputBlur === 'function') {
    utools.subInputBlur();
    return true;
  }
  return false;
}

function isDarkColors() {
  if (typeof utools !== 'undefined' && typeof utools.isDarkColors === 'function') {
    return Boolean(utools.isDarkColors());
  }
  return false;
}

function isMacOS() {
  if (typeof utools !== 'undefined' && typeof utools.isMacOS === 'function') {
    return Boolean(utools.isMacOS());
  }
  return process.platform === 'darwin';
}

function openExternalUrl(rawUrl) {
  hostBridge.openExternal(rawUrl);
  return { ok: true };
}

window.services = Object.freeze({
  SERVER_PRESETS,
  DEFAULT_SHORTCUTS,
  getStatusSummary: session.getStatusSummary,
  beginLogin: session.beginLogin,
  submitLoginStep: session.submitLoginStep,
  unlock: session.unlock,
  unlockAuto: session.unlockAuto,
  unlockWithPin: session.unlockWithPin,
  enablePin: session.enablePin,
  disablePin: session.disablePin,
  syncNow: session.syncNow,
  lock: session.lock,
  queryItems: session.queryItems,
  getItemDetail: session.getItemDetail,
  revealItemSecret: session.revealItemSecret,
  copyItemField: session.copyItemField,
  typeItemField: session.typeItemField,
  openWebAuth: session.openWebAuth,
  openExternalUrl,
  savePrefs: session.savePrefs,
  clearCacheOnly: session.clearCacheOnly,
  clearRecentsOnly: session.clearRecentsOnly,
  resetAccount: session.resetAccount,
  cancelActiveRequest: session.cancelActiveRequest,
  onStatusChange: session.onStatusChange,
  onPluginEnter,
  onPluginOut,
  setSubInput,
  setSubInputValue,
  removeSubInput,
  subInputFocus,
  subInputBlur,
  isDarkColors,
  isMacOS
});
