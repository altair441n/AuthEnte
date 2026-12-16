(function (global) {
  'use strict';

  const AE = (global.AE = global.AE || {});

  document.addEventListener('DOMContentLoaded', () => {
    const services = global.services;
    if (!services) return;

    AE.utils.initDarkMode();
    if (AE.tip && typeof AE.tip.bindAppTips === 'function') AE.tip.bindAppTips();
    AE.utils.bindModalDismissers();
    AE.utils.initPasswordToggles();
    AE.utils.initCustomSelects();

    const fallbackBar = document.getElementById('fallback-search-bar');
    const fallbackInput = document.getElementById('fallback-search-input');
    const hasNativeSubInput = typeof global.utools !== 'undefined' && typeof global.utools.setSubInput === 'function';

    let pendingEnter = null;

    const ctx = {
      services,
      authUI: null,
      vaultUI: null,
      settingsUI: null,
      renderByStatus,
      enterReconfigMode,
      onUnlocked,
      openSettings,
      lockNow,
      focusSearch,
      hasSearchQuery,
      clearSearch
    };

    ctx.authUI = AE.createAuthUI(ctx);
    ctx.vaultUI = AE.createVaultUI(ctx);
    ctx.settingsUI = AE.createSettingsUI(ctx);
    AE.bindShortcuts(ctx);

    AE.utils.setModalCloseHandler(() => {
      if (ctx.vaultUI.isVisible() && !AE.utils.getOpenModalId()) {
        focusSearch({ select: false });
      }
    });

    if (!hasNativeSubInput && fallbackBar && fallbackInput) {
      fallbackBar.hidden = false;
      fallbackInput.addEventListener('input', () => {
        ctx.vaultUI.setQuery(fallbackInput.value);
      });
    }

    function enableSubInput() {
      if (hasNativeSubInput) {
        services.setSubInput(
          ({ text }) => {
            ctx.vaultUI.setQuery(text || '');
          },
          '搜索服务名、账号、备注或拼音首字母...',
          true
        );
      } else if (fallbackInput) {
        fallbackInput.focus();
      }
    }

    function disableSubInput() {
      if (hasNativeSubInput) {
        services.removeSubInput();
      }
    }

    function focusSearch({ select = true } = {}) {
      if (hasNativeSubInput) {
        services.subInputFocus(select);
      } else if (fallbackInput) {
        fallbackInput.focus();
        if (select) {
          fallbackInput.select();
        }
      }
    }

    function setSearchInputValue(text) {
      const value = String(text || '');
      if (hasNativeSubInput) {
        services.setSubInputValue(value);
      } else if (fallbackInput) {
        fallbackInput.value = value;
      }
    }

    function hasSearchQuery() {
      if (ctx.vaultUI && typeof ctx.vaultUI.getQuery === 'function' && ctx.vaultUI.getQuery()) {
        return true;
      }
      return Boolean(!hasNativeSubInput && fallbackInput && fallbackInput.value);
    }

    function clearSearch() {
      setSearchInputValue('');
      if (ctx.vaultUI) {
        ctx.vaultUI.setQuery('');
      }
      focusSearch({ select: false });
    }

    function applyPendingFeature() {
      if (!pendingEnter) return;
      const enter = pendingEnter;
      pendingEnter = null;

      if (enter.code === 'auth_ente') {
        AE.utils.closeAllModals();
        ctx.vaultUI.setFilters({ category: 'all', tag: '', query: '' });
        setSearchInputValue('');
      } else if (enter.code === 'auth_ente_search') {
        AE.utils.closeAllModals();
        const keyword = typeof enter.payload === 'string' ? enter.payload.trim() : '';
        ctx.vaultUI.setFilters({ category: 'all', tag: '', query: keyword });
        setSearchInputValue(keyword);
      } else {
        ctx.vaultUI.refreshList();
      }
    }

    const AUTO_SYNC_STALE_MS = 60 * 1000;

    function renderByStatus(summary) {
      AE.utils.applyDarkMode();
      if (!summary || summary.status === 'unconfigured') {
        AE.utils.closeAllModals();
        disableSubInput();
        ctx.vaultUI.hide();
        ctx.authUI.showSetup(summary, { allowCancel: false, prefill: false });
        return;
      }
      if (summary.status === 'locked') {
        AE.utils.closeAllModals();
        disableSubInput();
        ctx.vaultUI.hide();
        ctx.authUI.showLock(summary);
        return;
      }
      ctx.authUI.hideAll();
      enableSubInput();
      ctx.vaultUI.show(summary);
      applyPendingFeature();
    }

    function enterReconfigMode() {
      const summary = services.getStatusSummary();
      AE.utils.closeAllModals();
      disableSubInput();
      ctx.vaultUI.hide();
      ctx.authUI.showSetup(summary, { allowCancel: true, prefill: true });
    }

    function onUnlocked(summary, options = {}) {
      renderByStatus(summary);
      if (!options.alreadySynced) {
        const stale = !summary.lastSyncAt || (Date.now() - summary.lastSyncAt > AUTO_SYNC_STALE_MS);
        if (stale) {
          ctx.vaultUI.triggerSync(true);
        }
      }
    }

    function openSettings() {
      ctx.settingsUI.open(services.getStatusSummary());
    }

    function lockNow() {
      const res = services.lock('manual');
      renderByStatus(res.summary);
    }

    services.onStatusChange((summary) => {
      if (summary.status === 'unlocked' && ctx.vaultUI.isVisible()) {
        ctx.vaultUI.updateSyncStatus(summary);
      } else if (summary.status === 'locked' && ctx.vaultUI.isVisible()) {
        renderByStatus(summary);
      }
    });

    services.onPluginEnter((enter) => {
      AE.utils.applyDarkMode();
      pendingEnter = enter;
      const summary = services.getStatusSummary();
      if (summary.status === 'unlocked') {
        if (!ctx.vaultUI.isVisible()) {
          renderByStatus(summary);
        } else {
          applyPendingFeature();
        }
        const stale = !summary.lastSyncAt || (Date.now() - summary.lastSyncAt > AUTO_SYNC_STALE_MS);
        if (stale && !summary.isSyncing) {
          ctx.vaultUI.triggerSync(true);
        }
      } else {
        renderByStatus(summary);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (!ctx.vaultUI.isVisible() || AE.utils.getOpenModalId()) return;
      focusSearch({ select: false });
    });

    renderByStatus(services.getStatusSummary());
  });
})(window);
