/* StreamerConnect 前端脚本：只做浏览器端密码派生和少量交互。 */
(function () {
  'use strict';

  const encoder = new TextEncoder();

  function bytesToHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  function randomHex(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
  }

  async function deriveVerifier(password, salt, iterations) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations },
      key,
      256
    );
    return bytesToHex(new Uint8Array(bits));
  }

  /**
   * 全局结果层：服务端 flash 和浏览器端校验都走这里。
   * 每条至少停留 1 秒，成功/失败用颜色和图标区分。
   */
  function showResult(message, type = 'info') {
    if (!message) return;
    let layer = document.getElementById('resultOverlay');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'resultOverlay';
      layer.className = 'result-overlay';
      layer.setAttribute('aria-live', 'polite');
      document.body.appendChild(layer);
    }
    const card = document.createElement('div');
    card.className = `result-card result-${type === 'error' ? 'error' : type === 'ok' ? 'ok' : 'info'}`;
    card.setAttribute('role', 'status');

    const icon = document.createElement('span');
    icon.className = 'result-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = type === 'error' ? '!' : type === 'ok' ? '✓' : 'i';

    const text = document.createElement('p');
    text.className = 'result-text';
    text.textContent = message;

    const bar = document.createElement('span');
    bar.className = 'result-bar';
    bar.setAttribute('aria-hidden', 'true');

    card.append(icon, text, bar);
    layer.appendChild(card);
    requestAnimationFrame(() => card.classList.add('is-visible'));

    // 至少显示 1 秒；这里留到 1.2 秒，保证肉眼能看清。
    setTimeout(() => {
      card.classList.remove('is-visible');
      setTimeout(() => card.remove(), 260);
    }, 1200);
  }

  function setError(form, text) {
    let box = form.querySelector('[data-auth-error]');
    if (!box) {
      box = document.createElement('p');
      box.className = 'form-error';
      box.setAttribute('data-auth-error', '');
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.parentNode.insertBefore(box, submit);
      else form.appendChild(box);
    }
    box.textContent = text;
    box.hidden = !text;
    if (text) showResult(text, 'error');
  }

  function setBusy(form, busy, label) {
    const button = form.querySelector('button[type="submit"]');
    if (!button) return;
    if (busy) {
      button.dataset.label = button.textContent;
      button.disabled = true;
      if (label) button.textContent = label;
    } else {
      button.disabled = false;
      if (button.dataset.label) button.textContent = button.dataset.label;
    }
  }

  function parseMessages(form) {
    try {
      return JSON.parse(form.getAttribute('data-auth-messages') || '{}');
    } catch {
      return {};
    }
  }

  async function handleAuthForm(event) {
    const form = event.target;
    if (!form.matches || !form.matches('[data-auth-form]')) return;
    // 已经派生完密码材料：放行这次原生提交，不再拦截。
    if (form.dataset.authReady === '1') {
      form.dataset.authReady = '0';
      return;
    }
    event.preventDefault();
    if (form.dataset.busy === '1') return;

    const mode = form.getAttribute('data-mode') || 'login';
    const messages = parseMessages(form);
    const iterations = Number(form.getAttribute('data-iterations') || 100000);
    const password = form.querySelector('input[name="password"]')?.value || '';
    const password2 = form.querySelector('input[name="password2"]')?.value || '';

    if (!window.crypto || !window.crypto.subtle) {
      setError(form, messages.support);
      return;
    }
    if (password.length < 6) {
      setError(form, messages.passwordShort);
      return;
    }
    if (password.length > 72) {
      setError(form, messages.passwordLong);
      return;
    }

    let salt = '';
    let identifier = '';
    if (mode === 'login' || mode === 'reset') {
      if (mode === 'reset') {
        const answer = (form.querySelector('input[name="answer"]')?.value || '').trim();
        if (!answer) {
          setError(form, messages.answerRequired);
          return;
        }
        if (password !== password2) {
          setError(form, messages.passwordMismatch);
          return;
        }
        identifier = form.getAttribute('data-identifier') || '';
      } else {
        identifier = (form.querySelector('input[name="identifier"]')?.value || '').trim();
        if (!identifier) {
          setError(form, messages.identifierRequired);
          return;
        }
      }
      const url = new URL(form.getAttribute('data-salt-url') || '/api/auth/salt', window.location.origin);
      url.searchParams.set('identifier', identifier);
      try {
        const response = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        if (!response.ok) throw new Error('salt');
        const data = await response.json();
        salt = data.salt;
      } catch {
        setError(form, messages.saltFailed);
        return;
      }
    } else {
      if (password !== password2) {
        setError(form, messages.passwordMismatch);
        return;
      }
      const username = (form.querySelector('input[name="username"]')?.value || '').trim();
      const displayName = (form.querySelector('input[name="displayName"]')?.value || '').trim();
      if (!username) {
        setError(form, messages.usernameRequired);
        return;
      }
      if (!displayName) {
        setError(form, messages.displayNameRequired);
        return;
      }
      const isStreamer = (form.querySelector('input[name="role"]')?.value || 'user') === 'streamer';
      if (isStreamer) {
        const roomId = (form.querySelector('input[name="roomId"]')?.value || '').trim();
        const roomName = (form.querySelector('input[name="roomName"]')?.value || '').trim();
        if (!roomId) {
          setError(form, messages.roomRequired);
          return;
        }
        if (!roomName) {
          setError(form, messages.roomNameRequired);
          return;
        }
      }
      salt = randomHex(16);
    }

    form.dataset.busy = '1';
    setError(form, '');
    setBusy(form, true, messages.deriving);

    try {
      const verifier = await deriveVerifier(password, salt, iterations);
      let verifierInput = form.querySelector('input[name="verifier"]');
      if (!verifierInput) {
        verifierInput = document.createElement('input');
        verifierInput.type = 'hidden';
        verifierInput.name = 'verifier';
        form.appendChild(verifierInput);
      }
      verifierInput.value = verifier;

      let saltInput = form.querySelector('input[name="salt"]');
      if (!saltInput) {
        saltInput = document.createElement('input');
        saltInput.type = 'hidden';
        saltInput.name = 'salt';
        form.appendChild(saltInput);
      }
      saltInput.value = salt;

      // 密码原文不再提交：禁用密码输入（禁用控件既不参与校验，也不会被序列化）。
      form.querySelectorAll('input[name="password"], input[name="password2"]').forEach((input) => {
        input.value = '';
        input.disabled = true;
      });

      form.dataset.busy = '0';
      setBusy(form, false);
      form.dataset.authReady = '1';
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.submit();
    } catch (err) {
      form.dataset.busy = '0';
      setBusy(form, false);
      setError(form, messages.submitFailed);
    }
  }

  function initNav() {
    const toggle = document.querySelector('[data-nav-toggle]');
    const nav = document.querySelector('#siteNav') || document.querySelector('[data-nav]');
    if (!toggle || !nav) return;
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  function initToasts() {
    document.querySelectorAll('[data-toast]').forEach((toast) => {
      const close = toast.querySelector('[data-toast-close]');
      const hide = () => toast.remove();
      if (close) close.addEventListener('click', hide);
      setTimeout(hide, 9000);
    });
  }

  function initResults() {
    const box = document.getElementById('toasts');
    if (!box) return;
    const toasts = Array.from(box.querySelectorAll('[data-toast]'));
    box.remove();
    toasts.forEach((toast, index) => {
      const text = toast.querySelector('.toast-text')?.textContent?.trim() || '';
      const type =
        toast.classList.contains('toast-error') || toast.classList.contains('toast-bad')
          ? 'error'
          : toast.classList.contains('toast-ok')
            ? 'ok'
            : 'info';
      setTimeout(() => showResult(text, type), index * 120);
    });
  }

  function initConfirm() {
    document.addEventListener('submit', (event) => {
      const form = event.target;
      if (!form || !form.matches || !form.matches('form')) return;
      if (form.dataset.confirmed === '1') {
        delete form.dataset.confirmed;
        return;
      }
      const submitter = event.submitter;
      const message = (submitter && submitter.getAttribute('data-confirm')) || form.getAttribute('data-confirm');
      if (!message) return;
      if (!window.confirm(message)) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      form.dataset.confirmed = '1';
      // 用 requestSubmit(submitter) 再走一次原生提交：
      // 既保留确认框，也保留按钮自己的 formaction（驳回按钮依赖它）。
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit(submitter || undefined);
      } else {
        // 极老浏览器没有 requestSubmit：至少把按钮的 formaction 抄到 form 上。
        if (submitter && submitter.formAction) form.action = submitter.formAction;
        form.submit();
      }
    });
  }

  function initCopy() {
    document.querySelectorAll('[data-copy]').forEach((button) => {
      button.addEventListener('click', async () => {
        const value = button.getAttribute('data-copy');
        if (!value) return;
        try {
          if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(value);
          } else {
            const input = document.createElement('textarea');
            input.value = value;
            input.style.position = 'fixed';
            input.style.opacity = '0';
            document.body.appendChild(input);
            input.select();
            document.execCommand('copy');
            input.remove();
          }
          const old = button.textContent;
          const copied = button.getAttribute('data-copied-label') || old;
          button.textContent = copied;
          showResult(copied, 'ok');
          setTimeout(() => {
            button.textContent = old;
          }, 1600);
        } catch {
          window.prompt(button.getAttribute('data-copy-failed') || '复制失败，请手动复制：', value);
        }
      });
    });
  }

  function initCountdowns() {
    const nodes = Array.from(document.querySelectorAll('[data-countdown-until]'));
    if (!nodes.length) return;
    let reloading = false;
    const tick = () => {
      const now = Date.now();
      let shouldReload = false;
      nodes.forEach((node) => {
        const until = Date.parse(node.getAttribute('data-countdown-until') || '');
        if (Number.isNaN(until)) return;
        const template = node.getAttribute('data-countdown-template') || '{n}';
        const left = Math.max(0, Math.ceil((until - now) / 1000));
        node.textContent = template.replaceAll('{n}', String(left));
        if (left === 0) {
          node.classList.add('is-due');
          if (node.getAttribute('data-countdown-reload') === '1') shouldReload = true;
        }
      });
      if (shouldReload && !reloading) {
        reloading = true;
        setTimeout(() => window.location.reload(), 900);
      }
    };
    tick();
    setInterval(tick, 500);
  }

  function initDemoFill() {
    document.querySelectorAll('[data-fill-identifier]').forEach((button) => {
      button.addEventListener('click', () => {
        const identifier = button.getAttribute('data-fill-identifier') || '';
        const password = button.getAttribute('data-fill-password') || '';
        const form = document.querySelector('[data-auth-form][data-mode="login"]');
        if (!form) return;
        const idInput = form.querySelector('input[name="identifier"]');
        const pwInput = form.querySelector('input[name="password"]');
        if (idInput) idInput.value = identifier;
        if (pwInput) pwInput.value = password;
        setError(form, '');
        if (pwInput) pwInput.focus();
      });
    });
  }

  function initNoticeModal() {
    const modal = document.querySelector('[data-notice-modal]');
    if (!modal) return;
    const close = () => modal.remove();
    modal.querySelectorAll('[data-dismiss-notice]').forEach((button) => {
      button.addEventListener('click', close);
    });
    modal.addEventListener('click', (event) => {
      if (event.target === modal) close();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
    });
  }

  document.addEventListener('submit', handleAuthForm);
  document.addEventListener('DOMContentLoaded', () => {
    initNav();
    initToasts();
    initResults();
    initConfirm();
    initCopy();
    initDemoFill();
    initCountdowns();
    initNoticeModal();
  });
})();
