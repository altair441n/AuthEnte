(function (global) {
  'use strict';

  const AE = (global.AE = global.AE || {});

  const CATEGORY_ORDER = ['all', 'pinned'];

  function createVaultUI(ctx) {
    const viewEl = document.getElementById('view-vault');
    const categoryTabsEl = document.getElementById('category-tabs');
    const tagFilterEl = document.getElementById('tag-filter');
    const syncStatusEl = document.getElementById('sync-status-pill');
    const btnSync = document.getElementById('btn-sync');
    const btnSettings = document.getElementById('btn-settings');
    const btnLock = document.getElementById('btn-lock');
    const listEl = document.getElementById('vault-list');
    const emptyEl = document.getElementById('vault-empty');
    const detailPlaceholderEl = document.getElementById('detail-placeholder');
    const detailContentEl = document.getElementById('detail-content');
    const shortcutBarEl = document.getElementById('shortcut-bar');

    let state = {
      category: 'all',
      tag: '',
      query: '',
      items: [],
      tags: [],
      timeOffsetMs: 0,
      selectedId: null,
      selectedDetail: null,
      revealedSecret: null,
      prefs: ctx.services.getStatusSummary().prefs
    };

    let rafId = null;
    let lastRenderedSecond = -1;

    function isVisible() {
      return !viewEl.hidden;
    }

    function getShortcuts() {
      return (state.prefs && state.prefs.shortcuts) || ctx.services.DEFAULT_SHORTCUTS;
    }

    function getSelectedDetail() {
      return state.selectedDetail;
    }

    function renderShortcutBar() {
      const sc = getShortcuts();
      const fmt = AE.utils.formatShortcutLabel;
      const items = [
        ['↵', '复制验证码'],
        [fmt(sc.typePrimary), '直接输入'],
        [fmt(sc.copyNextCode), '复制下组'],
        [fmt(sc.copyAccount), '复制账号'],
        [fmt(sc.toggleReveal), '显隐密钥'],
        [fmt(sc.sync), '同步'],
        [fmt(sc.lock), '锁定']
      ];
      shortcutBarEl.innerHTML = items
        .map(([k, label]) => `<span class="shortcut-item"><kbd>${AE.utils.escapeHtml(k)}</kbd><span>${AE.utils.escapeHtml(label)}</span></span>`)
        .join('');
    }

    function updateCategoryCounts(counts) {
      if (!counts) return;
      categoryTabsEl.querySelectorAll('[data-count]').forEach((badge) => {
        const key = badge.getAttribute('data-count');
        badge.textContent = String(Number(counts[key]) || 0);
      });
    }

    function updateSyncStatus(summary) {
      if (!summary) return;
      state.prefs = summary.prefs || state.prefs;
      if (Number.isFinite(summary.timeOffsetMs)) {
        state.timeOffsetMs = summary.timeOffsetMs;
      }
      btnSync.classList.toggle('spinning', Boolean(summary.isSyncing));
      syncStatusEl.classList.toggle('error', Boolean(summary.syncError));
      if (summary.isSyncing) {
        syncStatusEl.textContent = '同步中...';
      } else if (summary.syncError) {
        syncStatusEl.textContent = '同步失败';
        syncStatusEl.setAttribute('data-tip', summary.syncError);
      } else {
        syncStatusEl.textContent = AE.utils.formatRelativeTime(summary.lastSyncAt);
        syncStatusEl.setAttribute('data-tip', summary.lastSyncAt
          ? `上次同步：${new Date(summary.lastSyncAt).toLocaleString()}`
          : '尚未同步');
      }
      renderShortcutBar();
    }

    function computeSmoothProgressPct(periodSec, adjustedMs) {
      const periodMs = periodSec * 1000;
      const elapsedMs = ((adjustedMs % periodMs) + periodMs) % periodMs;
      const remainingMs = periodMs - elapsedMs;
      return Math.max(0, Math.min(100, (remainingMs / periodMs) * 100));
    }

    function buildRowHtml(item, isActive) {
      const adjustedMs = Date.now() + state.timeOffsetMs;
      const pct = item.period > 0 ? computeSmoothProgressPct(item.period, adjustedMs) : 100;
      const expiring = item.period > 0 && item.remaining <= 5;
      const pinTag = item.pinned ? '<span class="row-tag row-tag-pin">置顶</span>' : '';
      const recentTag = !item.pinned && item.isRecent ? '<span class="row-tag row-tag-recent">常用</span>' : '';

      const avatarHtml = AE.brandIcons
        ? AE.brandIcons.renderAvatarHtml(item.issuer, 'row-avatar', { iconID: item.iconID, iconSrc: item.iconSrc })
        : `<div class="row-avatar">${AE.utils.escapeHtml(AE.utils.avatarInitial(item.issuer))}</div>`;

      return `
        <div class="vault-row${isActive ? ' active' : ''}" data-id="${AE.utils.escapeHtml(item.id)}" role="option" aria-selected="${isActive ? 'true' : 'false'}">
          ${avatarHtml}
          <div class="row-meta">
            <div class="row-title-line">
              <span class="row-issuer">${AE.utils.escapeHtml(item.issuer)}</span>
              ${pinTag}${recentTag}
            </div>
            <div class="row-account">${AE.utils.escapeHtml(item.account || item.type.toUpperCase())}</div>
          </div>
          <div class="row-otp-box">
            <span class="row-otp-code${expiring ? ' expiring' : ''}" data-row-code="${AE.utils.escapeHtml(item.id)}">${AE.utils.escapeHtml(item.formattedCode)}</span>
            ${item.period > 0 ? `<div class="row-progress"><div class="row-progress-fill${expiring ? ' expiring' : ''}" data-row-fill="${AE.utils.escapeHtml(item.id)}" style="width:${pct.toFixed(1)}%"></div></div>` : ''}
          </div>
        </div>
      `;
    }

    function renderTagFilter(tags) {
      if (!tagFilterEl) return;
      const list = Array.isArray(tags) ? tags : [];
      state.tags = list;
      if (!list.length) {
        tagFilterEl.hidden = true;
        if (state.tag) state.tag = '';
        AE.utils.syncCustomSelect(tagFilterEl);
        return;
      }
      if (state.tag && state.tag !== '__none__' && !list.includes(state.tag)) {
        state.tag = '';
      }
      tagFilterEl.hidden = false;
      const optionsHtml = ['<option value="">全部标签</option>']
        .concat(list.map((t) => `<option value="${AE.utils.escapeHtml(t)}">${AE.utils.escapeHtml(t)}</option>`))
        .concat(['<option value="__none__">无标签</option>'])
        .join('');
      if (tagFilterEl.innerHTML !== optionsHtml) {
        tagFilterEl.innerHTML = optionsHtml;
      }
      tagFilterEl.value = state.tag;
      AE.utils.syncCustomSelect(tagFilterEl);
    }

    function renderList() {
      const res = ctx.services.queryItems({
        category: state.category,
        tag: state.tag,
        query: state.query
      });
      state.items = res.items || [];
      updateCategoryCounts(res.counts);
      renderTagFilter(res.tags);

      if (!state.items.length) {
        listEl.innerHTML = '';
        const titleEl = emptyEl.querySelector('.empty-title');
        const subEl = emptyEl.querySelector('.empty-sub');
        if (state.category === 'pinned' && !state.query.trim()) {
          if (titleEl) titleEl.textContent = '暂无置顶条目';
          if (subEl) subEl.textContent = '在 Ente Auth 客户端置顶验证码并同步后，会固定显示在这里';
        } else {
          if (titleEl) titleEl.textContent = '没有匹配的验证码';
          if (subEl) subEl.textContent = '换个关键词，或点击右上角同步按钮拉取最新数据';
        }
        emptyEl.hidden = false;
        state.selectedId = null;
        state.selectedDetail = null;
        state.revealedSecret = null;
        renderDetail();
        return;
      }

      emptyEl.hidden = true;
      if (!state.selectedId || !state.items.some((it) => it.id === state.selectedId)) {
        state.selectedId = state.items[0].id;
        state.revealedSecret = null;
      }

      listEl.innerHTML = state.items
        .map((it) => buildRowHtml(it, it.id === state.selectedId))
        .join('');

      renderDetail();
    }

    function renderDetail() {
      if (!state.selectedId) {
        detailPlaceholderEl.hidden = false;
        detailContentEl.hidden = true;
        detailContentEl.innerHTML = '';
        state.selectedDetail = null;
        return;
      }

      const detail = ctx.services.getItemDetail(state.selectedId);
      state.selectedDetail = detail;
      if (!detail) {
        detailPlaceholderEl.hidden = false;
        detailContentEl.hidden = true;
        return;
      }

      detailPlaceholderEl.hidden = true;
      detailContentEl.hidden = false;

      const isTimed = detail.period > 0;
      const adjustedMs = Date.now() + state.timeOffsetMs;
      const pct = isTimed ? computeSmoothProgressPct(detail.period, adjustedMs) : 100;
      const expiring = isTimed && detail.remaining <= 5;
      const secretDisplay = state.revealedSecret
        ? state.revealedSecret
        : '••••••••••••••••••••••••';

      const timerLabel = isTimed ? `${detail.remaining}s` : `Counter #${detail.counter}`;

      const detailAvatarHtml = AE.brandIcons
        ? AE.brandIcons.renderAvatarHtml(detail.issuer, 'detail-avatar', { iconID: detail.iconID, iconSrc: detail.iconSrc })
        : `<div class="detail-avatar">${AE.utils.escapeHtml(AE.utils.avatarInitial(detail.issuer))}</div>`;

      const typeLabelMap = { totp: 'TOTP 动态验证码', hotp: 'HOTP 动态验证码', steam: 'Steam 动态验证码' };
      const heroLabel = typeLabelMap[detail.type] || '当前动态验证码';

      detailContentEl.innerHTML = `
        <div class="detail-header">
          ${detailAvatarHtml}
          <div class="detail-title-group">
            <div class="detail-title-row">
              <div class="detail-issuer">${AE.utils.escapeHtml(detail.issuer)}</div>
              ${detail.pinned ? '<span class="row-tag row-tag-pin">置顶</span>' : ''}
            </div>
            ${detail.account
              ? `<button type="button" class="detail-account detail-account-copy" data-copy-field="account" data-tip="点击复制账号">${AE.utils.escapeHtml(detail.account)}</button>`
              : '<div class="detail-account">无关联账号</div>'}
          </div>
        </div>

        <div class="otp-hero-card">
          <div class="otp-hero-top">
            <span class="otp-hero-label">${AE.utils.escapeHtml(heroLabel)}</span>
            <span class="otp-hero-timer${expiring ? ' expiring' : ''}" id="hero-timer">${AE.utils.escapeHtml(timerLabel)}</span>
          </div>
          <div class="otp-hero-code-row">
            <div class="otp-hero-code" id="hero-code" data-copy-field="primary" data-tip="点击复制验证码">${AE.utils.escapeHtml(detail.formattedCode)}</div>
          </div>
          ${isTimed ? `<div class="otp-hero-progress"><div class="otp-hero-progress-fill${expiring ? ' expiring' : ''}" id="hero-progress-fill" style="width:${pct.toFixed(1)}%"></div></div>` : ''}
          <div class="otp-hero-footer">
            <div>
              ${detail.formattedNextCode ? `<button type="button" class="otp-next-preview" data-copy-field="nextCode" data-tip="点击复制下一组验证码">下一组 <span class="otp-next-code" id="hero-next-code">${AE.utils.escapeHtml(detail.formattedNextCode)}</span></button>` : ''}
            </div>
            <div class="otp-hero-actions">
              <button type="button" class="hero-btn hero-btn-ghost" data-type-field="primary">直接输入</button>
              <button type="button" class="hero-btn hero-btn-primary" data-copy-field="primary">复制</button>
            </div>
          </div>
        </div>

        <div class="detail-card">
          ${detail.note ? `
            <div class="field-row">
              <div class="field-main">
                <div class="field-label">备注</div>
                <div class="field-value">${AE.utils.escapeHtml(detail.note)}</div>
              </div>
              <div class="field-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-copy-field="note">复制</button>
              </div>
            </div>
          ` : ''}
          <div class="field-row">
            <div class="field-main">
              <div class="field-label">OTP 密钥</div>
              <div class="field-value mono" id="detail-secret-val">${AE.utils.escapeHtml(secretDisplay)}</div>
            </div>
            <div class="field-actions">
              <button type="button" class="btn btn-secondary btn-icon-sm" data-action="toggle-secret" data-tip="${state.revealedSecret ? '隐藏密钥' : '显示密钥'}" aria-label="${state.revealedSecret ? '隐藏密钥' : '显示密钥'}" aria-pressed="${state.revealedSecret ? 'true' : 'false'}">${state.revealedSecret ? AE.utils.EYE_OFF_SVG : AE.utils.EYE_OPEN_SVG}</button>
              <button type="button" class="btn btn-secondary btn-sm" data-copy-field="secret">复制</button>
            </div>
          </div>
        </div>
      `;
    }

    // 每秒刷新一次验证码数字与剩余秒数文本（不重绘整个 DOM）
    function tickLiveCodes() {
      if (!isVisible() || !state.items.length) return;
      const res = ctx.services.queryItems({
        category: state.category,
        tag: state.tag,
        query: state.query,
        touch: false
      });
      state.items = res.items || [];

      for (const item of state.items) {
        const codeEl = listEl.querySelector(`[data-row-code="${CSS.escape(item.id)}"]`);
        const fillEl = listEl.querySelector(`[data-row-fill="${CSS.escape(item.id)}"]`);
        const expiring = item.period > 0 && item.remaining <= 5;
        if (codeEl) {
          codeEl.textContent = item.formattedCode;
          codeEl.classList.toggle('expiring', expiring);
        }
        if (fillEl && item.period > 0) {
          fillEl.classList.toggle('expiring', expiring);
        }
      }

      if (state.selectedId) {
        const detail = ctx.services.getItemDetail(state.selectedId, { touch: false });
        state.selectedDetail = detail;
        if (detail) {
          const heroCode = document.getElementById('hero-code');
          const heroNext = document.getElementById('hero-next-code');
          const heroTimer = document.getElementById('hero-timer');
          const heroFill = document.getElementById('hero-progress-fill');
          const isTimed = detail.period > 0;
          const expiring = isTimed && detail.remaining <= 5;

          if (heroCode) heroCode.textContent = detail.formattedCode;
          if (heroNext) heroNext.textContent = detail.formattedNextCode;
          if (heroTimer && isTimed) {
            heroTimer.textContent = `${detail.remaining}s`;
            heroTimer.classList.toggle('expiring', expiring);
          }
          if (heroFill && isTimed) {
            heroFill.classList.toggle('expiring', expiring);
          }
        }
      }
    }

    // 使用 requestAnimationFrame 驱动丝滑线性进度条（隐藏窗口自动暂停，零后台开销）
    function animateProgress() {
      if (!isVisible()) {
        rafId = null;
        return;
      }

      const adjustedMs = Date.now() + state.timeOffsetMs;
      const currentSecond = Math.floor(adjustedMs / 1000);
      if (currentSecond !== lastRenderedSecond) {
        lastRenderedSecond = currentSecond;
        tickLiveCodes();
      }

      for (const item of state.items) {
        if (item.period > 0) {
          const fillEl = listEl.querySelector(`[data-row-fill="${CSS.escape(item.id)}"]`);
          if (fillEl) {
            fillEl.style.width = `${computeSmoothProgressPct(item.period, adjustedMs).toFixed(2)}%`;
          }
        }
      }

      if (state.selectedDetail && state.selectedDetail.period > 0) {
        const heroFill = document.getElementById('hero-progress-fill');
        if (heroFill) {
          heroFill.style.width = `${computeSmoothProgressPct(state.selectedDetail.period, adjustedMs).toFixed(2)}%`;
        }
      }

      rafId = requestAnimationFrame(animateProgress);
    }

    function startTicker() {
      stopTicker();
      lastRenderedSecond = Math.floor((Date.now() + state.timeOffsetMs) / 1000);
      rafId = requestAnimationFrame(animateProgress);
    }

    function stopTicker() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    function selectById(id) {
      if (!id || id === state.selectedId) return;
      state.selectedId = id;
      state.revealedSecret = null;
      listEl.querySelectorAll('.vault-row').forEach((row) => {
        const active = row.getAttribute('data-id') === id;
        row.classList.toggle('active', active);
        row.setAttribute('aria-selected', active ? 'true' : 'false');
        if (active) row.scrollIntoView({ block: 'nearest' });
      });
      renderDetail();
    }

    function moveSelection(delta) {
      if (!state.items.length) return;
      const idx = state.items.findIndex((it) => it.id === state.selectedId);
      const nextIdx = idx === -1
        ? 0
        : (idx + delta + state.items.length) % state.items.length;
      selectById(state.items[nextIdx].id);
    }

    function setCategory(cat) {
      state.category = cat || 'all';
      categoryTabsEl.querySelectorAll('.cat-pill').forEach((pill) => {
        pill.classList.toggle('active', pill.getAttribute('data-category') === state.category);
      });
      renderList();
    }

    function cycleCategory(delta) {
      const visibleTabs = CATEGORY_ORDER.filter((cat) => {
        const pill = categoryTabsEl.querySelector(`[data-category="${cat}"]`);
        return pill && !pill.hidden;
      });
      if (!visibleTabs.length) return;
      const idx = visibleTabs.indexOf(state.category);
      const next = visibleTabs[(idx + delta + visibleTabs.length) % visibleTabs.length];
      setCategory(next);
    }

    function setQuery(query) {
      state.query = String(query || '');
      renderList();
    }

    function setFilters(filters = {}) {
      if (filters.category !== undefined) {
        state.category = filters.category || 'all';
        categoryTabsEl.querySelectorAll('.cat-pill').forEach((pill) => {
          pill.classList.toggle('active', pill.getAttribute('data-category') === state.category);
        });
      }
      if (filters.tag !== undefined) {
        state.tag = String(filters.tag || '');
        if (tagFilterEl) tagFilterEl.value = state.tag;
      }
      if (filters.query !== undefined) {
        state.query = String(filters.query || '');
      }
      renderList();
    }

    function copyField(field = 'primary') {
      if (!state.selectedId) return;
      try {
        const res = ctx.services.copyItemField(state.selectedId, field);
        renderList();
        const suffix = res.clearSeconds ? `（${res.clearSeconds}s 后清空）` : '';
        AE.utils.showToast(`已复制${res.label}${suffix}`);
      } catch (err) {
        AE.utils.showToast(err.message || '复制失败', { isError: true });
      }
    }

    function typeField(field = 'primary') {
      if (!state.selectedId) return;
      try {
        ctx.services.typeItemField(state.selectedId, field);
        renderList();
      } catch (err) {
        AE.utils.showToast(err.message || '直接输入失败', { isError: true });
      }
    }

    function toggleSecretReveal() {
      if (!state.selectedId) return;
      if (state.revealedSecret) {
        state.revealedSecret = null;
        renderDetail();
        return;
      }
      try {
        const res = ctx.services.revealItemSecret(state.selectedId);
        state.revealedSecret = res.secret;
        renderDetail();
      } catch (err) {
        AE.utils.showToast(err.message || '无法显示密钥', { isError: true });
      }
    }

    async function triggerSync(silent = false) {
      try {
        const res = await ctx.services.syncNow({ forceFull: false });
        updateSyncStatus(res.summary);
        renderList();
        if (!silent) {
          AE.utils.showToast(`已同步 ${res.summary.itemCount} 条验证码`);
        }
      } catch (err) {
        updateSyncStatus(ctx.services.getStatusSummary());
        if (!silent) {
          AE.utils.showToast(err.message || '同步失败', { isError: true, duration: 2600 });
        }
      }
    }

    // Event delegation
    categoryTabsEl.addEventListener('click', (event) => {
      const pill = event.target.closest('.cat-pill');
      if (!pill) return;
      setCategory(pill.getAttribute('data-category'));
    });

    if (tagFilterEl) {
      tagFilterEl.addEventListener('change', () => {
        state.tag = tagFilterEl.value || '';
        renderList();
      });
    }

    listEl.addEventListener('click', (event) => {
      const row = event.target.closest('.vault-row');
      if (!row) return;
      const id = row.getAttribute('data-id');
      if (event.target.closest('.row-otp-code')) {
        selectById(id);
        copyField('primary');
        return;
      }
      selectById(id);
    });

    listEl.addEventListener('dblclick', (event) => {
      const row = event.target.closest('.vault-row');
      if (!row) return;
      selectById(row.getAttribute('data-id'));
      copyField('primary');
    });

    detailContentEl.addEventListener('click', (event) => {
      const copyBtn = event.target.closest('[data-copy-field]');
      if (copyBtn) {
        copyField(copyBtn.getAttribute('data-copy-field'));
        return;
      }
      const typeBtn = event.target.closest('[data-type-field]');
      if (typeBtn) {
        typeField(typeBtn.getAttribute('data-type-field'));
        return;
      }
      const actionBtn = event.target.closest('[data-action="toggle-secret"]');
      if (actionBtn) {
        toggleSecretReveal();
      }
    });

    btnSync.addEventListener('click', () => triggerSync(false));
    btnSettings.addEventListener('click', () => ctx.openSettings());
    btnLock.addEventListener('click', () => ctx.lockNow());

    function show(summary) {
      viewEl.hidden = false;
      updateSyncStatus(summary);
      renderList();
      startTicker();
    }

    function hide() {
      stopTicker();
      viewEl.hidden = true;
      state.revealedSecret = null;
    }

    return {
      show,
      hide,
      isVisible,
      getQuery: () => state.query,
      setQuery,
      setFilters,
      refreshList: renderList,
      updateSyncStatus,
      moveSelection,
      cycleCategory,
      copyField,
      typeField,
      toggleSecretReveal,
      triggerSync,
      getSelectedDetail,
      getShortcuts
    };
  }

  AE.createVaultUI = createVaultUI;
})(window);
