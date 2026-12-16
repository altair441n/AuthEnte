(function (global) {
  'use strict';

  const AE = (global.AE = global.AE || {});

  const EYE_OPEN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isDarkMode() {
    if (global.services && typeof global.services.isDarkColors === 'function') {
      if (global.services.isDarkColors()) return true;
    }
    return Boolean(global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function applyDarkMode() {
    document.body.classList.toggle('dark-mode', isDarkMode());
  }

  let darkMediaQuery = null;

  function initDarkMode() {
    applyDarkMode();
    if (!global.matchMedia) return;
    if (darkMediaQuery) {
      darkMediaQuery.removeEventListener('change', applyDarkMode);
    }
    darkMediaQuery = global.matchMedia('(prefers-color-scheme: dark)');
    darkMediaQuery.addEventListener('change', applyDarkMode);
  }

  function formatShortcutLabel(combo) {
    const isMac = global.services && typeof global.services.isMacOS === 'function'
      ? global.services.isMacOS()
      : /Mac|iPhone|iPad/i.test(navigator.platform || '');
    const parts = String(combo || '').split('+').filter(Boolean);
    if (!parts.length) return '';
    return parts
      .map((p) => {
        const lower = p.toLowerCase();
        if (lower === 'mod') return isMac ? '⌘' : 'Ctrl+';
        if (lower === 'shift') return isMac ? '⇧' : 'Shift+';
        return p.toUpperCase();
      })
      .join('');
  }

  let toastEl = null;
  let toastTimer = null;

  function showToast(message, options = {}) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'app-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    clearTimeout(toastTimer);
    toastEl.textContent = String(message || '');
    toastEl.classList.toggle('error', Boolean(options.isError));
    toastEl.classList.add('show');
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, options.duration || 1800);
  }

  function openModal(modalId) {
    closeActiveCustomSelect();
    const el = document.getElementById(modalId);
    if (!el) return;
    el.hidden = false;
    if (global.services && typeof global.services.subInputBlur === 'function') {
      global.services.subInputBlur();
    }
    const dialog = el.querySelector('.app-modal-dialog');
    if (dialog) {
      if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
      dialog.focus({ preventScroll: true });
    }
  }

  let modalCloseHandler = null;

  function setModalCloseHandler(handler) {
    modalCloseHandler = typeof handler === 'function' ? handler : null;
  }

  function closeModal(modalId) {
    closeActiveCustomSelect();
    const el = document.getElementById(modalId);
    if (!el || el.hidden) return;
    el.hidden = true;
    if (modalCloseHandler) {
      queueMicrotask(() => {
        if (!getOpenModalId()) {
          modalCloseHandler(modalId);
        }
      });
    }
  }

  function closeAllModals() {
    closeActiveCustomSelect();
    document.querySelectorAll('.app-modal').forEach((el) => {
      el.hidden = true;
    });
  }

  function getOpenModalId() {
    const open = document.querySelector('.app-modal:not([hidden])');
    return open ? open.id : null;
  }

  let escConsumed = false;

  function isEscapeKey(event) {
    return Boolean(event && (event.key === 'Escape' || event.keyCode === 27));
  }

  function stopKeyEvent(event) {
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') {
      event.stopImmediatePropagation();
    }
  }

  function consumeEscapeEvent(event) {
    escConsumed = true;
    stopKeyEvent(event);
  }

  const SELECT_CHEVRON_SVG =
    '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<polyline points="6 9 12 15 18 9"/>' +
    '</svg>';

  const SELECT_CHECK_SVG =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<polyline points="20 6 9 17 4 12"/>' +
    '</svg>';

  const customSelectMap = new WeakMap();
  let activeCustomSelect = null;
  let customSelectGlobalBound = false;

  function closeActiveCustomSelect(options = {}) {
    if (activeCustomSelect) {
      activeCustomSelect.close(options);
    }
  }

  function ensureCustomSelectGlobalListeners() {
    if (customSelectGlobalBound) return;
    customSelectGlobalBound = true;

    window.addEventListener('keydown', (event) => {
      if (!activeCustomSelect) return;
      if (isEscapeKey(event)) {
        consumeEscapeEvent(event);
        activeCustomSelect.close({ restoreFocus: true });
        return;
      }
      if (event.key === 'ArrowDown') {
        stopKeyEvent(event);
        activeCustomSelect.moveHighlight(1);
        return;
      }
      if (event.key === 'ArrowUp') {
        stopKeyEvent(event);
        activeCustomSelect.moveHighlight(-1);
        return;
      }
      if (event.key === 'Home') {
        stopKeyEvent(event);
        activeCustomSelect.setHighlight(0);
        return;
      }
      if (event.key === 'End') {
        stopKeyEvent(event);
        activeCustomSelect.setHighlight(-1);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        stopKeyEvent(event);
        activeCustomSelect.selectHighlighted();
        return;
      }
      if (event.key === 'Tab') {
        activeCustomSelect.close({ restoreFocus: false });
      }
    }, true);

    document.addEventListener('mousedown', (event) => {
      if (!activeCustomSelect) return;
      if (activeCustomSelect.wrapper.contains(event.target) || activeCustomSelect.menu.contains(event.target)) {
        return;
      }
      activeCustomSelect.close({ restoreFocus: false });
    });

    window.addEventListener('resize', () => {
      closeActiveCustomSelect({ restoreFocus: false });
    });

    window.addEventListener('blur', () => {
      closeActiveCustomSelect({ restoreFocus: false });
    });

    document.addEventListener('scroll', (event) => {
      if (!activeCustomSelect) return;
      if (activeCustomSelect.menu.contains(event.target)) return;
      closeActiveCustomSelect({ restoreFocus: false });
    }, true);
  }

  function enhanceSelect(selectEl) {
    if (!selectEl || selectEl.tagName !== 'SELECT') return null;
    if (customSelectMap.has(selectEl)) {
      const existing = customSelectMap.get(selectEl);
      existing.sync();
      return existing;
    }

    ensureCustomSelectGlobalListeners();

    const isFolder = selectEl.classList.contains('folder-select');
    const isSmall = selectEl.classList.contains('form-control-sm');
    const isControl = selectEl.classList.contains('form-control');

    const wrapper = document.createElement('div');
    wrapper.className = 'custom-select';
    if (isFolder) wrapper.classList.add('custom-select-folder');
    if (isControl) wrapper.classList.add('custom-select-control');
    if (isSmall) wrapper.classList.add('custom-select-sm');

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'custom-select-trigger';
    if (isFolder) trigger.classList.add('folder-select');
    if (isControl) trigger.classList.add('form-control');
    if (isSmall) trigger.classList.add('form-control-sm');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (selectEl.getAttribute('aria-label')) {
      trigger.setAttribute('aria-label', selectEl.getAttribute('aria-label'));
    }

    const valueSpan = document.createElement('span');
    valueSpan.className = 'custom-select-value';

    const chevronSpan = document.createElement('span');
    chevronSpan.className = 'custom-select-chevron';
    chevronSpan.setAttribute('aria-hidden', 'true');
    chevronSpan.innerHTML = SELECT_CHEVRON_SVG;

    trigger.appendChild(valueSpan);
    trigger.appendChild(chevronSpan);

    const menu = document.createElement('div');
    menu.className = 'custom-select-menu';
    if (isFolder) menu.classList.add('custom-select-menu-compact');
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;

    selectEl.parentNode.insertBefore(wrapper, selectEl);
    wrapper.appendChild(selectEl);
    wrapper.appendChild(trigger);

    selectEl.classList.add('custom-select-native');
    selectEl.tabIndex = -1;
    selectEl.setAttribute('aria-hidden', 'true');

    let isOpen = false;
    let highlightIndex = -1;

    function getEnabledIndices() {
      const indices = [];
      for (let i = 0; i < selectEl.options.length; i += 1) {
        if (!selectEl.options[i].disabled) indices.push(i);
      }
      return indices;
    }

    function sync() {
      const opt = selectEl.options[selectEl.selectedIndex] || selectEl.options[0];
      valueSpan.textContent = opt ? opt.textContent : '';
      trigger.disabled = Boolean(selectEl.disabled);
      wrapper.hidden = Boolean(selectEl.hidden);
      if (selectEl.hidden && isOpen) {
        close({ restoreFocus: false });
      }
      const tipText = selectEl.getAttribute('data-tip') || selectEl.title;
      if (tipText) {
        trigger.setAttribute('data-tip', tipText);
      } else {
        trigger.removeAttribute('data-tip');
      }
      if (isOpen) {
        renderMenu();
        positionMenu();
      }
    }

    function renderMenu() {
      const options = Array.from(selectEl.options);
      const selectedIdx = selectEl.selectedIndex;
      menu.innerHTML = options.map((opt, idx) => {
        const selected = idx === selectedIdx;
        const highlighted = idx === highlightIndex;
        const cls = [
          'custom-select-option',
          selected ? 'is-selected' : '',
          highlighted ? 'is-highlighted' : '',
          opt.disabled ? 'is-disabled' : ''
        ].filter(Boolean).join(' ');
        const text = escapeHtml(opt.textContent || '');
        return `<button type="button" class="${cls}" role="option" data-option-index="${idx}" aria-selected="${selected}"${opt.disabled ? ' disabled' : ''}>` +
          `<span class="custom-select-option-label">${text}</span>` +
          `<span class="custom-select-option-check" aria-hidden="true">${selected ? SELECT_CHECK_SVG : ''}</span>` +
          '</button>';
      }).join('');
    }

    function updateHighlightClass() {
      const buttons = menu.querySelectorAll('.custom-select-option');
      buttons.forEach((btn, idx) => {
        const active = idx === highlightIndex;
        btn.classList.toggle('is-highlighted', active);
        if (active) {
          btn.scrollIntoView({ block: 'nearest' });
        }
      });
    }

    function positionMenu() {
      const rect = trigger.getBoundingClientRect();
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;
      const margin = 8;

      if (isSmall) {
        menu.style.width = 'auto';
        menu.style.minWidth = `${Math.ceil(rect.width)}px`;
        menu.style.maxWidth = `${Math.min(280, viewportW - margin * 2)}px`;
      } else {
        menu.style.width = `${Math.ceil(rect.width)}px`;
        menu.style.minWidth = `${Math.ceil(rect.width)}px`;
        menu.style.maxWidth = `${viewportW - margin * 2}px`;
      }

      menu.style.maxHeight = '260px';
      menu.style.visibility = 'hidden';
      menu.hidden = false;

      const menuW = menu.offsetWidth;
      const menuH = menu.offsetHeight;

      let left = rect.left;
      if (left + menuW > viewportW - margin) {
        left = rect.right - menuW;
      }
      left = Math.max(margin, Math.min(left, viewportW - menuW - margin));

      const spaceBelow = viewportH - rect.bottom - margin - 4;
      const spaceAbove = rect.top - margin - 4;
      const openAbove = spaceBelow < Math.min(menuH, 180) && spaceAbove > spaceBelow;

      let top;
      let maxH;
      if (openAbove) {
        maxH = Math.max(96, Math.min(260, spaceAbove));
        const usedH = Math.min(menuH, maxH);
        top = Math.max(margin, rect.top - usedH - 4);
        menu.classList.add('is-above');
      } else {
        maxH = Math.max(96, Math.min(260, spaceBelow));
        top = rect.bottom + 4;
        menu.classList.remove('is-above');
      }

      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
      menu.style.maxHeight = `${Math.floor(maxH)}px`;
      menu.style.visibility = '';
    }

    function open() {
      if (isOpen || selectEl.disabled) return;
      if (activeCustomSelect && activeCustomSelect !== instance) {
        activeCustomSelect.close({ restoreFocus: false });
      }
      if (!menu.parentNode) {
        document.body.appendChild(menu);
      }
      isOpen = true;
      activeCustomSelect = instance;
      highlightIndex = selectEl.selectedIndex >= 0 ? selectEl.selectedIndex : 0;
      renderMenu();
      positionMenu();
      wrapper.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      const selectedBtn = menu.querySelector('.custom-select-option.is-selected');
      if (selectedBtn) {
        selectedBtn.scrollIntoView({ block: 'nearest' });
      }
    }

    function close({ restoreFocus = false } = {}) {
      if (!isOpen) return;
      isOpen = false;
      if (activeCustomSelect === instance) {
        activeCustomSelect = null;
      }
      menu.hidden = true;
      wrapper.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) {
        trigger.focus({ preventScroll: true });
      }
    }

    function selectIndex(idx) {
      const opt = selectEl.options[idx];
      if (!opt || opt.disabled) return;
      const changed = selectEl.selectedIndex !== idx;
      selectEl.selectedIndex = idx;
      sync();
      close({ restoreFocus: true });
      if (changed) {
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    function moveHighlight(delta) {
      const enabled = getEnabledIndices();
      if (!enabled.length) return;
      const pos = enabled.indexOf(highlightIndex);
      const nextPos = pos === -1
        ? (delta > 0 ? 0 : enabled.length - 1)
        : (pos + delta + enabled.length) % enabled.length;
      highlightIndex = enabled[nextPos];
      updateHighlightClass();
    }

    function setHighlight(target) {
      const enabled = getEnabledIndices();
      if (!enabled.length) return;
      highlightIndex = target < 0 ? enabled[enabled.length - 1] : enabled[Math.min(target, enabled.length - 1)];
      updateHighlightClass();
    }

    function selectHighlighted() {
      if (highlightIndex >= 0 && highlightIndex < selectEl.options.length) {
        selectIndex(highlightIndex);
      } else {
        close({ restoreFocus: true });
      }
    }

    trigger.addEventListener('click', () => {
      if (isOpen) close({ restoreFocus: false });
      else open();
    });

    trigger.addEventListener('keydown', (event) => {
      if (isOpen) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        stopKeyEvent(event);
        open();
      }
    });

    menu.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });

    menu.addEventListener('click', (event) => {
      const btn = event.target.closest('.custom-select-option');
      if (!btn) return;
      const idx = Number(btn.getAttribute('data-option-index'));
      if (!Number.isNaN(idx)) {
        selectIndex(idx);
      }
    });

    menu.addEventListener('mousemove', (event) => {
      const btn = event.target.closest('.custom-select-option');
      if (!btn) return;
      const idx = Number(btn.getAttribute('data-option-index'));
      if (!Number.isNaN(idx) && idx !== highlightIndex) {
        highlightIndex = idx;
        menu.querySelectorAll('.custom-select-option').forEach((el, i) => {
          el.classList.toggle('is-highlighted', i === highlightIndex);
        });
      }
    });

    selectEl.addEventListener('change', sync);
    selectEl.addEventListener('focus', () => {
      trigger.focus();
    });

    const instance = {
      wrapper,
      trigger,
      menu,
      sync,
      open,
      close,
      moveHighlight,
      setHighlight,
      selectHighlighted
    };

    customSelectMap.set(selectEl, instance);
    sync();
    return instance;
  }

  function syncCustomSelect(selectEl) {
    if (!selectEl) return;
    const instance = customSelectMap.get(selectEl);
    if (instance) {
      instance.sync();
    }
  }

  function initCustomSelects(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('select').forEach((el) => enhanceSelect(el));
  }

  function bindModalDismissers() {
    ensureCustomSelectGlobalListeners();
    initCustomSelects(document);

    window.addEventListener('keydown', (event) => {
      if (!escConsumed || !isEscapeKey(event)) return;
      if (event.repeat) {
        stopKeyEvent(event);
        return;
      }
      escConsumed = false;
    }, true);

    window.addEventListener('keyup', (event) => {
      if (!escConsumed || !isEscapeKey(event)) return;
      escConsumed = false;
      stopKeyEvent(event);
    }, true);

    window.addEventListener('blur', () => {
      escConsumed = false;
    });

    document.querySelectorAll('[data-modal-dismiss]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeModal(btn.getAttribute('data-modal-dismiss'));
      });
    });
  }

  function initPasswordToggles() {
    document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
      const targetId = btn.getAttribute('data-toggle-password');
      btn.innerHTML = EYE_OPEN_SVG;
      btn.addEventListener('click', () => {
        const input = document.getElementById(targetId);
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.innerHTML = showing ? EYE_OPEN_SVG : EYE_OFF_SVG;
        btn.setAttribute('aria-pressed', showing ? 'false' : 'true');
        const label = showing ? '显示' : '隐藏';
        btn.setAttribute('aria-label', label);
        btn.setAttribute('data-tip', label);
        if (AE.tip && typeof AE.tip.refreshTip === 'function') AE.tip.refreshTip();
      });
    });
  }

  function formatRelativeTime(timestamp) {
    if (!timestamp) return '尚未同步';
    const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (diffSec < 15) return '刚刚同步';
    if (diffSec < 60) return `${diffSec} 秒前`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins} 分钟前`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} 小时前`;
    return `${Math.floor(hours / 24)} 天前`;
  }

  function avatarInitial(text) {
    const cleaned = String(text || '').trim();
    if (!cleaned) return 'E';
    return cleaned[0].toUpperCase();
  }

  AE.utils = {
    EYE_OPEN_SVG,
    EYE_OFF_SVG,
    escapeHtml,
    isDarkMode,
    applyDarkMode,
    initDarkMode,
    formatShortcutLabel,
    showToast,
    openModal,
    closeModal,
    closeAllModals,
    setModalCloseHandler,
    getOpenModalId,
    isEscapeKey,
    consumeEscapeEvent,
    bindModalDismissers,
    enhanceSelect,
    initCustomSelects,
    syncCustomSelect,
    closeActiveCustomSelect,
    initPasswordToggles,
    formatRelativeTime,
    avatarInitial
  };
})(window);
