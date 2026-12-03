(function (global) {
  'use strict';

  // Full-screen sign-in / create-account form shown before the app starts.
  const App = (global.LedgerApp = global.LedgerApp || {});

  function el(tag, attrs, html) {
    const node = document.createElement(tag);
    Object.keys(attrs || {}).forEach((k) => node.setAttribute(k, attrs[k]));
    if (html !== undefined) node.innerHTML = html;
    return node;
  }

  function ensureSignedIn() {
    return App.storage.me().then((me) => {
      if (me.authenticated) return me;
      return new Promise((resolve) => show(me, resolve));
    });
  }

  function show(me, done) {
    const canRegister = me.registrationOpen !== false;
    let mode = 'login';

    const screen = el('div', { class: 'auth-screen', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'auth-title' });
    screen.innerHTML = `
      <div class="auth-card">
        <div class="auth-brand">Hishob</div>
        <h1 class="auth-title" id="auth-title">Sign in</h1>
        <p class="auth-sub" id="auth-sub">Your ledger is private to your account.</p>
        <div class="auth-tabs" role="tablist" ${canRegister ? '' : 'hidden'}>
          <button type="button" class="auth-tab active" id="auth-tab-login" role="tab">Sign in</button>
          <button type="button" class="auth-tab" id="auth-tab-register" role="tab">Create account</button>
        </div>
        <form id="auth-form" class="stack-sm" novalidate>
          <div class="field">
            <label class="field-label" for="auth-username">Username</label>
            <input class="input" id="auth-username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" required>
          </div>
          <div class="field">
            <label class="field-label" for="auth-password">Password</label>
            <input class="input" id="auth-password" type="password" autocomplete="current-password" maxlength="128" required>
          </div>
          <div class="field hidden" id="auth-confirm-wrap">
            <label class="field-label" for="auth-confirm">Confirm password</label>
            <input class="input" id="auth-confirm" type="password" autocomplete="new-password" maxlength="128">
          </div>
          <div class="auth-hint xs muted hidden" id="auth-hint">Username: 3-32 letters, numbers, dot, dash or underscore. Password: at least 8 characters.</div>
          <div class="auth-error small" id="auth-error" role="alert"></div>
          <button type="submit" class="btn btn-primary auth-submit" id="auth-submit">Sign in</button>
        </form>
      </div>`;
    document.body.appendChild(screen);
    document.documentElement.classList.remove('pin-prelock');

    const $ = (id) => screen.querySelector('#' + id);
    const errEl = $('auth-error');

    function setMode(next) {
      mode = next;
      const reg = mode === 'register';
      $('auth-tab-login').classList.toggle('active', !reg);
      $('auth-tab-register').classList.toggle('active', reg);
      $('auth-title').textContent = reg ? 'Create your account' : 'Sign in';
      $('auth-submit').textContent = reg ? 'Create account' : 'Sign in';
      $('auth-confirm-wrap').classList.toggle('hidden', !reg);
      $('auth-hint').classList.toggle('hidden', !reg);
      $('auth-password').setAttribute('autocomplete', reg ? 'new-password' : 'current-password');
      errEl.textContent = '';
    }

    $('auth-tab-login').addEventListener('click', () => setMode('login'));
    $('auth-tab-register').addEventListener('click', () => setMode('register'));

    $('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = $('auth-username').value.trim();
      const password = $('auth-password').value;
      errEl.textContent = '';
      if (!username || !password) {
        errEl.textContent = 'Enter your username and password.';
        return;
      }
      if (mode === 'register' && password !== $('auth-confirm').value) {
        errEl.textContent = 'Passwords do not match.';
        return;
      }
      const btn = $('auth-submit');
      btn.disabled = true;
      try {
        const res = mode === 'register'
          ? await App.storage.register(username, password)
          : await App.storage.accountLogin(username, password);
        if (!res.ok) {
          errEl.textContent = res.message;
          return;
        }
        screen.remove();
        done({ authenticated: true, username: (res.data && res.data.username) || username });
      } catch (_) {
        errEl.textContent = 'Cannot reach the server. Is it running?';
      } finally {
        btn.disabled = false;
      }
    });

    $('auth-username').focus();
  }

  App.authUI = { ensureSignedIn };
})(window);
