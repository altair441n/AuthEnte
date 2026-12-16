(function (global) {
  'use strict';

  const AE = (global.AE = global.AE || {});

  function createSettingsUI(ctx) {
    const tabsEl = document.getElementById('settings-tabs');
    const panes = document.querySelectorAll('[data-settings-pane]');

    const emailEl = document.getElementById('settings-email');
    const serverEl = document.getElementById('settings-server');
    const cloudSyncEl = document.getElementById('settings-cloud-sync');

    const prefShowRecentsEl = document.getElementById('pref-show-recents');
    const prefHideAfterCopyEl = document.getElementById('pref-hide-after-copy');
    const prefLockTimeoutEl = document.getElementById('pref-lock-timeout');
    const prefClipboardClearEl = document.getElementById('pref-clipboard-clear');
    const prefLockOnHideEl = document.getElementById('pref-lock-on-hide');

    const clearRecentsBtn = document.getElementById('settings-clear-recents-btn');
    const clearCacheBtn = document.getElementById('settings-clear-cache-btn');
    const openWebBtn = document.getElementById('settings-open-web-btn');
    const resetBtn = document.getElementById('settings-reset-btn');
    const confirmResetBtn = document.getElementById('confirm-reset-submit');

    const pinStatusEl = document.getElementById('settings-pin-status');
    const pinMasterEl = document.getElementById('settings-pin-master');
    const pinInputEl = document.getElementById('settings-pin-input');
    const pinConfirmEl = document.getElementById('settings-pin-confirm');
    const pinPersistEl = document.getElementById('settings-pin-persist');
    const pinSaveBtn = document.getElementById('settings-pin-save-btn');
    const pinDisableBtn = document.getElementById('settings-pin-disable-btn');

    const shortcutsGridEl = document.getElementById('settings-shortcuts-grid');
    const shortcutsResetBtn = document.getElementById('settings-shortcuts-reset-btn');
    const fixedShortcutsHintEl = document.getElementById('settings-fixed-shortcuts-hint');

    let currentPrefs = null;
    let recordingBtn = null;

    function switchTab(tabName) {
      AE.utils.closeActiveCustomSelect();
      tabsEl.querySelectorAll('.seg-tab').forEach((btn) => {
        const active = btn.getAttribute('data-settings-tab') === tabName;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      panes.forEach((pane) => {
        pane.hidden = pane.getAttribute('data-settings-pane') !== tabName;
      });
      stopRecording();
    }

    tabsEl.addEventListener('click', (event) => {
      const btn = event.target.closest('.seg-tab');
      if (!btn) return;
      switchTab(btn.getAttribute('data-settings-tab'));
    });

    function saveCurrentPrefs() {
      if (!currentPrefs) return;
      const next = {
        ...currentPrefs,
        showRecents: prefShowRecentsEl.checked,
        hideAfterCopy: prefHideAfterCopyEl.checked,
        lockTimeoutMinutes: Number(prefLockTimeoutEl.value),
        clipboardClearSeconds: Number(prefClipboardClearEl.value),
        lockOnHide: prefLockOnHideEl.checked
      };
      const res = ctx.services.savePrefs(next);
      currentPrefs = res.prefs;
      ctx.vaultUI.updateSyncStatus(res.summary);
      ctx.vaultUI.refreshList();
    }

    [
      prefShowRecentsEl,
      prefHideAfterCopyEl,
      prefLockTimeoutEl,
      prefClipboardClearEl,
      prefLockOnHideEl
    ].forEach((el) => {
      el.addEventListener('change', saveCurrentPrefs);
    });

    clearRecentsBtn.addEventListener('click', async () => {
      await ctx.services.clearRecentsOnly();
      ctx.vaultUI.refreshList();
      AE.utils.showToast('已清除常用记录');
    });

    clearCacheBtn.addEventListener('click', async () => {
      await ctx.services.clearCacheOnly();
      ctx.vaultUI.refreshList();
      AE.utils.showToast('已清除本机密文缓存');
    });

    openWebBtn.addEventListener('click', () => {
      try {
        ctx.services.openWebAuth();
      } catch (err) {
        AE.utils.showToast(err.message || '无法打开网页端', { isError: true });
      }
    });

    resetBtn.addEventListener('click', () => {
      AE.utils.closeModal('settings-modal');
      AE.utils.openModal('confirm-reset-modal');
    });

    confirmResetBtn.addEventListener('click', async () => {
      AE.utils.closeAllModals();
      const res = await ctx.services.resetAccount();
      ctx.renderByStatus(res.summary);
      AE.utils.showToast('已退出当前账号');
    });

    pinSaveBtn.addEventListener('click', async () => {
      const masterPassword = pinMasterEl.value;
      const pin = pinInputEl.value;
      const confirmPin = pinConfirmEl.value;
      if (!masterPassword) {
        AE.utils.showToast('请先输入主密码验证身份', { isError: true });
        pinMasterEl.focus();
        return;
      }
      if (!pin || pin.length < 4 || pin.length > 32) {
        AE.utils.showToast('PIN 码长度需在 4~32 位之间', { isError: true });
        pinInputEl.focus();
        return;
      }
      if (pin !== confirmPin) {
        AE.utils.showToast('两次输入的 PIN 码不一致', { isError: true });
        pinConfirmEl.focus();
        return;
      }

      pinSaveBtn.disabled = true;
      try {
        const res = await ctx.services.enablePin({
          masterPassword,
          pin,
          persist: pinPersistEl.checked
        });
        pinMasterEl.value = '';
        pinInputEl.value = '';
        pinConfirmEl.value = '';
        renderPinStatus(res.summary);
        AE.utils.showToast('本机 PIN 解锁已启用');
      } catch (err) {
        AE.utils.showToast(err.message || '启用 PIN 失败', { isError: true });
      } finally {
        pinSaveBtn.disabled = false;
      }
    });

    pinDisableBtn.addEventListener('click', async () => {
      const res = await ctx.services.disablePin();
      renderPinStatus(res.summary);
      AE.utils.showToast('已停用本机 PIN 解锁');
    });

    function renderPinStatus(summary) {
      const enabled = Boolean(summary && summary.pinEnabled);
      pinStatusEl.textContent = enabled ? '已启用' : '未启用';
      pinStatusEl.classList.toggle('enabled', enabled);
      pinSaveBtn.textContent = enabled ? '更新 PIN' : '启用 PIN';
      pinDisableBtn.hidden = !enabled;
    }

    function renderShortcutButtons() {
      const sc = (currentPrefs && currentPrefs.shortcuts) || ctx.services.DEFAULT_SHORTCUTS;
      shortcutsGridEl.querySelectorAll('[data-shortcut-action]').forEach((btn) => {
        const action = btn.getAttribute('data-shortcut-action');
        btn.textContent = AE.utils.formatShortcutLabel(sc[action] || '');
        btn.classList.remove('recording');
      });
      const mod = ctx.services.isMacOS() ? '⌘' : 'Ctrl+';
      fixedShortcutsHintEl.textContent = `固定快捷键：↵ 复制当前验证码 · ↑/↓ 切换条目 · Tab 切换分类 · ${mod}F 聚焦搜索 · ${mod}, 打开设置`;
    }

    function stopRecording() {
      if (recordingBtn) {
        recordingBtn.classList.remove('recording');
        recordingBtn = null;
        renderShortcutButtons();
      }
    }

    shortcutsGridEl.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-shortcut-action]');
      if (!btn) return;
      if (recordingBtn === btn) {
        stopRecording();
        return;
      }
      stopRecording();
      recordingBtn = btn;
      btn.classList.add('recording');
      btn.textContent = '请按键...';
    });

    window.addEventListener('keydown', (event) => {
      if (!recordingBtn) return;
      if (AE.utils.isEscapeKey(event)) {
        AE.utils.consumeEscapeEvent(event);
        stopRecording();
        return;
      }
      const isMac = ctx.services.isMacOS();
      const mod = isMac ? event.metaKey : event.ctrlKey;
      const key = String(event.key || '');
      if (!mod || !/^[a-z]$/i.test(key)) return;

      event.preventDefault();
      event.stopPropagation();

      const upper = key.toUpperCase();
      if (!event.shiftKey && ['C', 'V', 'X', 'A', 'Z', 'Q', 'W', 'F', 'H', 'M', 'P'].includes(upper)) {
        AE.utils.showToast('该组合键为系统保留快捷键，请加按 Shift 或换其他字母', { isError: true });
        return;
      }

      const combo = event.shiftKey ? `Mod+Shift+${upper}` : `Mod+${upper}`;
      const action = recordingBtn.getAttribute('data-shortcut-action');
      const nextShortcuts = {
        ...(currentPrefs && currentPrefs.shortcuts ? currentPrefs.shortcuts : ctx.services.DEFAULT_SHORTCUTS),
        [action]: combo
      };
      const res = ctx.services.savePrefs({ ...currentPrefs, shortcuts: nextShortcuts });
      currentPrefs = res.prefs;
      ctx.vaultUI.updateSyncStatus(res.summary);
      recordingBtn = null;
      renderShortcutButtons();
      AE.utils.showToast('快捷键已更新');
    }, true);

    shortcutsResetBtn.addEventListener('click', () => {
      stopRecording();
      const res = ctx.services.savePrefs({
        ...currentPrefs,
        shortcuts: { ...ctx.services.DEFAULT_SHORTCUTS }
      });
      currentPrefs = res.prefs;
      ctx.vaultUI.updateSyncStatus(res.summary);
      renderShortcutButtons();
      AE.utils.showToast('已恢复默认快捷键');
    });

    function open(summary) {
      const s = summary || ctx.services.getStatusSummary();
      currentPrefs = s.prefs;
      emailEl.textContent = s.email || '-';
      serverEl.textContent = s.serverLabel || '-';
      cloudSyncEl.textContent = s.hasCloudSyncDb ? '已启用 uTools 云同步' : '本机内存模式（非 uTools 环境）';

      prefShowRecentsEl.checked = currentPrefs.showRecents !== false;
      prefHideAfterCopyEl.checked = currentPrefs.hideAfterCopy !== false;
      prefLockTimeoutEl.value = String(currentPrefs.lockTimeoutMinutes);
      prefClipboardClearEl.value = String(currentPrefs.clipboardClearSeconds);
      AE.utils.syncCustomSelect(prefLockTimeoutEl);
      AE.utils.syncCustomSelect(prefClipboardClearEl);
      AE.utils.syncCustomSelect(prefLockTimeoutEl);
      AE.utils.syncCustomSelect(prefClipboardClearEl);
      prefLockOnHideEl.checked = Boolean(currentPrefs.lockOnHide);

      renderPinStatus(s);
      renderShortcutButtons();
      switchTab('general');
      AE.utils.openModal('settings-modal');
    }

    return {
      open,
      stopRecording
    };
  }

  AE.createSettingsUI = createSettingsUI;
})(window);
