(function (global) {
  'use strict';

  const AE = (global.AE = global.AE || {});

  function runAfterModifiersReleased(fn) {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener('keyup', onKeyUp, true);
      clearTimeout(fallbackTimer);
      setTimeout(fn, 60);
    };
    const onKeyUp = (e) => {
      if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        finish();
      }
    };
    window.addEventListener('keyup', onKeyUp, true);
    const fallbackTimer = setTimeout(finish, 450);
  }

  function bindShortcuts(ctx) {
    window.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229 || !AE.utils.isEscapeKey(event)) return;
      const openModalId = AE.utils.getOpenModalId();
      if (openModalId) {
        AE.utils.consumeEscapeEvent(event);
        AE.utils.closeModal(openModalId);
        return;
      }
      if (ctx.vaultUI.isVisible() && ctx.hasSearchQuery && ctx.hasSearchQuery()) {
        AE.utils.consumeEscapeEvent(event);
        ctx.clearSearch();
      }
    }, true);

    document.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (AE.utils.getOpenModalId()) return;
      if (!ctx.vaultUI.isVisible()) return;

      const isMac = ctx.services.isMacOS();
      const mod = isMac ? event.metaKey : event.ctrlKey;
      const targetTag = (event.target && event.target.tagName || '').toLowerCase();
      const inInput = targetTag === 'input' || targetTag === 'textarea' || targetTag === 'select';

      if (event.key === 'Tab') {
        event.preventDefault();
        if (document.activeElement && typeof document.activeElement.blur === 'function') {
          document.activeElement.blur();
        }
        ctx.vaultUI.cycleCategory(event.shiftKey ? -1 : 1);
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        ctx.vaultUI.moveSelection(1);
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        ctx.vaultUI.moveSelection(-1);
        return;
      }

      if (event.key === 'Enter' && !mod && (!inInput || event.target.id === 'fallback-search-input')) {
        event.preventDefault();
        ctx.vaultUI.copyField('primary');
        return;
      }

      if (!mod) return;

      const key = String(event.key || '').toLowerCase();

      if (key === 'f' && !event.shiftKey) {
        event.preventDefault();
        ctx.focusSearch();
        return;
      }

      if (key === ',' && !event.shiftKey) {
        event.preventDefault();
        ctx.openSettings();
        return;
      }

      const pressedCombo = /^[a-z]$/.test(key)
        ? (event.shiftKey ? `Mod+Shift+${key.toUpperCase()}` : `Mod+${key.toUpperCase()}`)
        : '';

      const shortcuts = ctx.vaultUI.getShortcuts ? ctx.vaultUI.getShortcuts() : {};

      if (pressedCombo && pressedCombo === shortcuts.lock) {
        event.preventDefault();
        ctx.lockNow();
        return;
      }

      if (pressedCombo && pressedCombo === shortcuts.sync) {
        event.preventDefault();
        ctx.vaultUI.triggerSync(false);
        return;
      }

      const detail = ctx.vaultUI.getSelectedDetail();
      if (!detail) return;

      if (pressedCombo && pressedCombo === shortcuts.copyNextCode) {
        event.preventDefault();
        ctx.vaultUI.copyField('nextCode');
        return;
      }

      if (pressedCombo && pressedCombo === shortcuts.copyAccount) {
        event.preventDefault();
        ctx.vaultUI.copyField('account');
        return;
      }

      if (pressedCombo && pressedCombo === shortcuts.toggleReveal) {
        event.preventDefault();
        ctx.vaultUI.toggleSecretReveal();
        return;
      }

      if (pressedCombo && pressedCombo === shortcuts.typePrimary) {
        event.preventDefault();
        runAfterModifiersReleased(() => ctx.vaultUI.typeField('primary'));
      }
    });
  }

  AE.bindShortcuts = bindShortcuts;
})(window);
