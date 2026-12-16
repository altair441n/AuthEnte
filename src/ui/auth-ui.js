(function (global) {
  'use strict';

  const AE = (global.AE = global.AE || {});

  function createAuthUI(ctx) {
    const setupView = document.getElementById('view-setup');
    const lockView = document.getElementById('view-lock');

    const setupForm = document.getElementById('setup-form');
    const serverTypeEl = document.getElementById('setup-server-type');
    const selfGroupEl = document.getElementById('setup-self-group');
    const serverUrlEl = document.getElementById('setup-server-url');
    const allowHttpEl = document.getElementById('setup-allow-http');
    const emailEl = document.getElementById('setup-email');
    const masterPwEl = document.getElementById('setup-master-password');
    const setupErrorEl = document.getElementById('setup-error');
    const setupSubmitBtn = document.getElementById('setup-submit-btn');
    const setupCancelBtn = document.getElementById('setup-cancel-btn');

    const verifyForm = document.getElementById('verify-form');
    const verifyTitleEl = document.getElementById('verify-title');
    const verifyDescEl = document.getElementById('verify-desc');
    const verifyCodeLabelEl = document.getElementById('verify-code-label');
    const verifyCodeInput = document.getElementById('verify-code-input');
    const verifyErrorEl = document.getElementById('verify-error');
    const verifyBackBtn = document.getElementById('verify-back-btn');
    const verifySubmitBtn = document.getElementById('verify-submit-btn');

    const lockForm = document.getElementById('lock-form');
    const lockAccountInfoEl = document.getElementById('lock-account-info');
    const unlockSecretLabelEl = document.getElementById('unlock-secret-label');
    const unlockInputEl = document.getElementById('unlock-master-password');
    const lockPinHintEl = document.getElementById('lock-pin-hint');
    const lockErrorEl = document.getElementById('lock-error');
    const unlockSubmitBtn = document.getElementById('unlock-submit-btn');
    const lockReconfigBtn = document.getElementById('lock-reconfig-btn');
    const lockResetBtn = document.getElementById('lock-reset-btn');

    function setAlert(el, msg) {
      if (!el) return;
      if (msg) {
        el.textContent = String(msg);
        el.hidden = false;
      } else {
        el.textContent = '';
        el.hidden = true;
      }
    }

    function updateServerFields() {
      const isSelf = serverTypeEl.value === 'self';
      selfGroupEl.hidden = !isSelf;
      serverUrlEl.required = isSelf;
    }

    serverTypeEl.addEventListener('change', updateServerFields);

    function showVerifyStep(step, message) {
      AE.utils.closeActiveCustomSelect();
      setupForm.hidden = true;
      verifyForm.hidden = false;
      setAlert(verifyErrorEl, '');
      verifyCodeInput.value = '';
      if (step === 'email_otp') {
        verifyTitleEl.textContent = '邮箱验证码校验';
        verifyCodeLabelEl.textContent = '6 位邮箱验证码';
      } else {
        verifyTitleEl.textContent = '两步验证 (2FA)';
        verifyCodeLabelEl.textContent = '6 位 TOTP 动态验证码';
      }
      verifyDescEl.textContent = message || '请输入 6 位验证码以继续登录';
      verifyCodeInput.focus();
    }

    function resetToCredentialsForm() {
      ctx.services.cancelActiveRequest();
      verifyForm.hidden = true;
      setupForm.hidden = false;
      setAlert(verifyErrorEl, '');
      setAlert(setupErrorEl, '');
    }

    verifyBackBtn.addEventListener('click', resetToCredentialsForm);

    setupCancelBtn.addEventListener('click', () => {
      resetToCredentialsForm();
      ctx.renderByStatus(ctx.services.getStatusSummary());
    });

    setupForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      setAlert(setupErrorEl, '');
      setupSubmitBtn.disabled = true;
      setupSubmitBtn.textContent = '正在认证与派生密钥...';

      try {
        const res = await ctx.services.beginLogin({
          serverType: serverTypeEl.value,
          serverUrl: serverUrlEl.value.trim(),
          allowInsecureLocalHttp: allowHttpEl.checked,
          email: emailEl.value.trim(),
          masterPassword: masterPwEl.value
        });

        if (res.step === 'email_otp' || res.step === 'totp_2fa') {
          showVerifyStep(res.step, res.message);
          return;
        }

        masterPwEl.value = '';
        ctx.onUnlocked(res.summary, { alreadySynced: true });
      } catch (err) {
        setAlert(setupErrorEl, err.message || '登录失败，请检查网络与账号信息');
      } finally {
        setupSubmitBtn.disabled = false;
        setupSubmitBtn.textContent = '连接并同步验证器';
      }
    });

    verifyForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      setAlert(verifyErrorEl, '');
      verifySubmitBtn.disabled = true;
      verifySubmitBtn.textContent = '正在验证并同步...';

      try {
        const res = await ctx.services.submitLoginStep({
          code: verifyCodeInput.value.trim()
        });

        if (res.step === 'totp_2fa') {
          showVerifyStep(res.step, res.message);
          return;
        }

        masterPwEl.value = '';
        verifyCodeInput.value = '';
        verifyForm.hidden = true;
        setupForm.hidden = false;
        ctx.onUnlocked(res.summary, { alreadySynced: true });
      } catch (err) {
        setAlert(verifyErrorEl, err.message || '验证码无效或已过期');
      } finally {
        verifySubmitBtn.disabled = false;
        verifySubmitBtn.textContent = '验证并完成登录';
      }
    });

    lockForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      setAlert(lockErrorEl, '');
      unlockSubmitBtn.disabled = true;
      unlockSubmitBtn.textContent = '正在解锁...';

      try {
        const res = await ctx.services.unlockAuto(unlockInputEl.value);
        unlockInputEl.value = '';
        ctx.onUnlocked(res.summary, { alreadySynced: false });
      } catch (err) {
        setAlert(lockErrorEl, err.message || '解锁失败');
        const refreshed = ctx.services.getStatusSummary();
        updateLockHints(refreshed);
        unlockInputEl.select();
      } finally {
        unlockSubmitBtn.disabled = false;
        unlockSubmitBtn.textContent = '解锁';
      }
    });

    lockReconfigBtn.addEventListener('click', () => {
      ctx.enterReconfigMode();
    });

    lockResetBtn.addEventListener('click', () => {
      AE.utils.openModal('confirm-reset-modal');
    });

    function updateLockHints(summary) {
      if (summary && summary.pinEnabled) {
        unlockSecretLabelEl.textContent = '本机 PIN 码或主密码';
        unlockInputEl.placeholder = '输入本机 PIN 码（或主密码）并按回车解锁';
        lockPinHintEl.textContent = `已启用本机 PIN 解锁（剩余可试 ${summary.pinAttemptsLeft} 次）`;
        lockPinHintEl.hidden = false;
      } else {
        unlockSecretLabelEl.textContent = '主密码';
        unlockInputEl.placeholder = '输入主密码并按回车解锁';
        lockPinHintEl.hidden = true;
      }
    }

    function showSetup(summary, options = {}) {
      lockView.hidden = true;
      setupView.hidden = false;
      verifyForm.hidden = true;
      setupForm.hidden = false;
      setAlert(setupErrorEl, '');
      setAlert(verifyErrorEl, '');
      setupCancelBtn.hidden = !options.allowCancel;

      if (options.prefill && summary) {
        serverTypeEl.value = summary.serverType || 'official';
        serverUrlEl.value = summary.serverType === 'self' ? (summary.serverUrl || '') : '';
        emailEl.value = summary.email || '';
      } else {
        serverTypeEl.value = 'official';
        serverUrlEl.value = '';
        allowHttpEl.checked = false;
        emailEl.value = '';
      }
      AE.utils.syncCustomSelect(serverTypeEl);
      masterPwEl.value = '';
      updateServerFields();

      setTimeout(() => {
        if (!emailEl.value) emailEl.focus();
        else masterPwEl.focus();
      }, 30);
    }

    function showLock(summary) {
      setupView.hidden = true;
      lockView.hidden = false;
      setAlert(lockErrorEl, '');
      unlockInputEl.value = '';
      lockAccountInfoEl.textContent = summary
        ? `${summary.email || ''} · ${summary.serverLabel || ''}`
        : '';
      updateLockHints(summary);
      setTimeout(() => unlockInputEl.focus(), 30);
    }

    function hideAll() {
      AE.utils.closeActiveCustomSelect();
      setupView.hidden = true;
      lockView.hidden = true;
    }

    return {
      showSetup,
      showLock,
      hideAll
    };
  }

  AE.createAuthUI = createAuthUI;
})(window);
