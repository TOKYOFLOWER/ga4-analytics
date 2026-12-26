// 通信、セッション、タブ、共通の部品。window.App を提供する。
// 画面の中身は、GASがトークンを確認して返したデータだけで作る（ブラウザの判定だけで開かない）。
(function () {
  'use strict';

  var GAS_URL = 'https://script.google.com/macros/s/AKfycbzGDyQmUQ98C-TIP7iazqYnO-fOtzkV5drz0Dgn3C5zw-3Phui5iP9CmZiPA9LfADIuVQ/exec';
  var TOKEN_KEY = 'gtf_token';
  var NOTICE_KEY = 'gtf_notice';
  var AUTH_ACTIONS = ['login', 'verify', 'reset_request', 'reset_confirm'];
  // GASの実行上限（6分）より少し長く待つ
  var TIMEOUT_MS = 370000;

  var user = null;
  var registry = [];       // 登録されたタブ
  var panels = {};         // id -> パネルの状態
  var currentId = null;
  var charts = [];         // {chart, canvas, box, attached}
  var toastTimer = null;

  // ---------- 保存 ----------
  var memoryStore = {};
  function storeGet(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return memoryStore[key] || null; }
  }
  function storeSet(key, value) {
    try { sessionStorage.setItem(key, value); } catch (e) { memoryStore[key] = value; }
  }
  function storeRemove(key) {
    delete memoryStore[key];
    try { sessionStorage.removeItem(key); } catch (e) { /* 保存が使えない環境 */ }
  }

  // ---------- 通信 ----------
  function makeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  async function api(action, params) {
    var body = Object.assign({}, params || {}, { action: action });
    var token = null;
    if (AUTH_ACTIONS.indexOf(action) === -1) {
      token = storeGet(TOKEN_KEY);
      if (token) body.token = token;
    }
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
    var json;
    try {
      var res = await fetch(GAS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(body),
        credentials: 'omit',
        redirect: 'follow',
        signal: controller.signal
      });
      json = await res.json();
    } catch (e) {
      throw makeError('server_error', '通信に失敗しました。時間をおいて、もう一度お試しください。');
    } finally {
      clearTimeout(timer);
    }
    if (json && json.ok === true) return json.data;
    var code = (json && json.error) || 'server_error';
    var message = (json && json.message) || (code === 'login_required'
      ? 'ログインしてください。'
      : 'サーバーでエラーが起きました。');
    // 使っていたトークンが今も同じときだけログイン画面に戻す
    if (code === 'login_required' && token && storeGet(TOKEN_KEY) === token && action !== 'me' && action !== 'logout') {
      endSession('ログインの有効期限が切れました。もう一度ログインしてください。');
    }
    throw makeError(code, message);
  }

  // セッションを終える。再読み込みして、画面とメモリに残ったデータを消す
  function endSession(notice) {
    storeRemove(TOKEN_KEY);
    if (notice) storeSet(NOTICE_KEY, notice);
    user = null;
    byId('app-shell').hidden = true;
    location.reload();
  }

  // ---------- 共通の部品 ----------
  function byId(id) { return document.getElementById(id); }

  function appendChildren(node, children) {
    children.forEach(function (child) {
      if (child === null || child === undefined || child === false || child === true) return;
      if (Array.isArray(child)) appendChildren(node, child);
      else if (child instanceof Node) node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    });
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (value === null || value === undefined || value === false) return;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.indexOf('on') === 0) {
        if (typeof value === 'function') node.addEventListener(key.slice(2), value);
      } else node.setAttribute(key, value === true ? '' : value);
    });
    appendChildren(node, Array.prototype.slice.call(arguments, 2));
    return node;
  }

  function safeLink(url, text) {
    var label = String(text === null || text === undefined || text === '' ? (url || '') : text);
    if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) {
      return el('a', { href: url.trim(), target: '_blank', rel: 'noopener' }, label);
    }
    return document.createTextNode(label);
  }

  function copy(text) {
    function fallback() {
      return new Promise(function (resolve, reject) {
        var area = el('textarea', { class: 'visually-hidden', readonly: true });
        area.value = text;
        document.body.appendChild(area);
        area.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        area.remove();
        if (ok) resolve(); else reject(new Error('コピーできませんでした。'));
      });
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(fallback);
    }
    return fallback();
  }

  function isBlank(v) {
    return v === null || v === undefined || v === '' || (typeof v === 'number' && !isFinite(v));
  }
  var fmt = {
    num: function (v) { return isBlank(v) ? '—' : Number(v).toLocaleString('ja-JP'); },
    yen: function (v) { return isBlank(v) ? '—' : Math.round(Number(v)).toLocaleString('ja-JP') + '円'; },
    pct: function (ratio, digits) {
      return isBlank(ratio) ? '—' : (Number(ratio) * 100).toFixed(digits === undefined ? 1 : digits) + '%';
    },
    date: function (s) {
      if (isBlank(s)) return '—';
      return String(s).replace(/^(\d{4})-(\d{2})-(\d{2}).*$/, '$1/$2/$3');
    }
  };

  var colors = {
    pink: '#f48fb1',
    pinkDark: '#e91e63',
    green: '#81c784',
    greenDark: '#388e3c',
    series: ['#e91e63', '#81c784', '#f48fb1', '#66bb6a', '#f06292', '#a5d6a7', '#ec407a',
      '#c8e6c9', '#ad1457', '#2e7d32', '#f8bbd0', '#4caf50', '#880e4f', '#388e3c']
  };

  // ---------- グラフ ----------
  function sweepCharts(shouldDestroy) {
    charts = charts.filter(function (entry) {
      if (entry.canvas.isConnected) entry.attached = true;
      // 画面から外れたcanvasのグラフは捨てる
      if (shouldDestroy(entry) || (entry.attached && !entry.canvas.isConnected)) {
        entry.chart.destroy();
        return false;
      }
      return true;
    });
  }

  function chart(canvas, config) {
    if (typeof window.Chart !== 'function') {
      toast('グラフの部品を読み込めませんでした。再読み込みしてください。', true);
      return null;
    }
    var box = canvas.parentNode;
    sweepCharts(function (entry) { return entry.canvas === canvas || (!!box && entry.box === box); });
    Chart.defaults.color = '#4a3728';
    var instance = new Chart(canvas, config);
    var entry = { chart: instance, canvas: canvas, box: box, attached: canvas.isConnected };
    charts.push(entry);
    setTimeout(function () { if (canvas.isConnected) entry.attached = true; }, 0);
    return instance;
  }

  // ---------- 表示の部品 ----------
  function empty(message) {
    return el('div', { class: 'empty', text: message || 'データがありません' });
  }

  function toast(message, isError) {
    var box = byId('toast');
    box.textContent = message;
    box.className = isError ? 'toast is-error' : 'toast';
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { box.hidden = true; }, isError ? 7000 : 3500);
  }

  // 閲覧計測。失敗しても本体は止めない。引数はイベント名だけ（数字やメールを送らない）
  function track(eventName) {
    try {
      var host = location.hostname;
      if (host === 'localhost' || host === '127.0.0.1' || location.protocol === 'file:') return;
      if (typeof window.gtag !== 'function') return;
      window.gtag('event', eventName, { site: 'ginza' });
    } catch (e) {
      // 計測失敗は握りつぶす
    }
  }

  // ---------- タブ ----------
  function registerTab(tab) {
    if (!tab || !tab.id || typeof tab.load !== 'function' || typeof tab.render !== 'function') return;
    if (registry.some(function (t) { return t.id === tab.id; })) return;
    registry.push(tab);
  }

  function can(tabId) {
    return !!(user && Array.isArray(user.tabs) && user.tabs.indexOf(tabId) !== -1);
  }

  function visibleTabs() {
    return registry.filter(function (t) { return can(t.id); });
  }

  function hashTabId() {
    var id = location.hash.replace(/^#/, '');
    return visibleTabs().some(function (t) { return t.id === id; }) ? id : null;
  }

  function buildTabs() {
    var list = byId('tablist');
    var main = byId('panels');
    list.textContent = '';
    main.textContent = '';
    panels = {};
    currentId = null;
    var tabs = visibleTabs();
    if (!tabs.length) {
      main.appendChild(empty('表示できるタブがありません。管理者に確認してください。'));
      byId('btn-reload').hidden = true;
      return;
    }
    tabs.forEach(function (tab) {
      var button = el('button', {
        type: 'button', class: 'tab', role: 'tab', id: 'tab-' + tab.id,
        'aria-controls': 'panel-' + tab.id, 'aria-selected': 'false', tabindex: '-1',
        onclick: function () { selectTab(tab.id, true); }
      }, tab.label);
      list.appendChild(button);

      var period = el('span', { text: 'データの期間：—' });
      var updated = el('span', { text: '最後の更新：—' });
      var meta = el('div', { class: 'tab-meta' },
        el('span', { text: '対象の店：' + (tab.store || '—') }), period, updated);
      var status = el('div', { class: 'tab-status', 'aria-live': 'polite' });
      var body = el('div', { class: 'tab-body' });
      var panel = el('section', {
        id: 'panel-' + tab.id, role: 'tabpanel', 'aria-labelledby': 'tab-' + tab.id,
        tabindex: '0', hidden: true
      }, meta, status, body);
      main.appendChild(panel);

      panels[tab.id] = {
        tab: tab, button: button, panel: panel, status: status, body: body,
        period: period, updated: updated, loading: false, loaded: false, seq: 0
      };
    });
  }

  function selectTab(id, updateHash) {
    var state = panels[id];
    if (!state) return;
    currentId = id;
    Object.keys(panels).forEach(function (key) {
      var p = panels[key];
      var selected = key === id;
      p.panel.hidden = !selected;
      p.button.setAttribute('aria-selected', selected ? 'true' : 'false');
      p.button.tabIndex = selected ? 0 : -1;
    });
    if (state.button.scrollIntoView) state.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (updateHash && location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
    updateReloadButton();
    if (!state.loaded && !state.loading) loadTab(state, false);
  }

  function updateReloadButton() {
    var state = panels[currentId];
    byId('btn-reload').disabled = !state || state.loading;
  }

  function showTabError(state, error) {
    state.status.textContent = '';
    state.status.appendChild(el('div', { class: 'alert', role: 'alert' },
      'エラー：' + ((error && error.code && error.message) || '表示できませんでした。'),
      el('button', {
        type: 'button', class: 'btn btn-small',
        onclick: function () { loadTab(state, true); }
      }, '再試行')));
  }

  async function loadTab(state, force) {
    var seq = ++state.seq;
    var owner = user;
    state.loading = true;
    state.status.textContent = '';
    state.status.appendChild(el('div', { class: 'tab-loading', text: 'データを取得中…' }));
    updateReloadButton();

    var ctx = { force: !!force, user: owner };
    try {
      var data = await state.tab.load(ctx);
      if (seq !== state.seq || owner !== user) return;
      sweepCharts(function (entry) { return state.body.contains(entry.canvas); });
      state.body.textContent = '';
      state.status.textContent = '';
      await state.tab.render(state.body, data, {
        force: !!force,
        user: owner,
        setMeta: function (meta) {
          if (seq !== state.seq || !meta) return;
          if (meta.period !== undefined) state.period.textContent = 'データの期間：' + (meta.period || '—');
          if (meta.updated !== undefined) state.updated.textContent = '最後の更新：' + (meta.updated || '—');
        }
      });
      if (seq !== state.seq) return;
      state.loaded = true;
    } catch (error) {
      if (seq !== state.seq || owner !== user) return;
      if (!error || !error.code) console.warn(error);
      showTabError(state, error);
    } finally {
      if (seq === state.seq) {
        state.loading = false;
        updateReloadButton();
      }
    }
  }

  function reload() {
    var state = panels[currentId];
    if (state) loadTab(state, true);
  }

  function onTabKey(event) {
    var ids = visibleTabs().map(function (t) { return t.id; });
    var index = ids.indexOf(currentId);
    if (index === -1) return;
    var next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % ids.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + ids.length) % ids.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ids.length - 1;
    if (next === null) return;
    event.preventDefault();
    selectTab(ids[next], true);
    panels[ids[next]].button.focus();
  }

  // ---------- 画面の切り替え ----------
  function showScreen(name) {
    byId('boot-screen').hidden = name !== 'boot';
    byId('auth-screen').hidden = name !== 'auth';
    byId('app-shell').hidden = name !== 'app';
  }

  function showApp(info) {
    user = { name: (info && info.name) || '', tabs: (info && Array.isArray(info.tabs)) ? info.tabs.slice() : [] };
    byId('user-name').textContent = user.name ? user.name + ' さん' : '';
    showScreen('app');
    buildTabs();
    var tabs = visibleTabs();
    if (tabs.length) selectTab(hashTabId() || tabs[0].id, false);
  }

  // ---------- ログイン ----------
  var auth = { challenge: null, busy: false };

  function setAuthStep(formId, title) {
    ['form-login', 'form-verify', 'form-reset-request', 'form-reset-confirm'].forEach(function (id) {
      byId(id).hidden = id !== formId;
    });
    byId('auth-title').textContent = title;
    byId('auth-error').textContent = '';
    var first = byId(formId).querySelector('input:not([readonly])');
    if (first && !byId('auth-screen').hidden) first.focus();
  }

  function setNotice(message) {
    var box = byId('auth-notice');
    box.textContent = message || '';
    box.hidden = !message;
  }

  function backToLogin() {
    auth.challenge = null;
    ['login-password', 'verify-code', 'reset-code', 'reset-password', 'reset-password2'].forEach(function (id) {
      byId(id).value = '';
    });
    setNotice('');
    setAuthStep('form-login', '🌸 ログイン');
  }

  function showLogin(notice) {
    showScreen('auth');
    backToLogin();
    setNotice(notice);
  }

  function setBusy(busy) {
    auth.busy = busy;
    Array.prototype.forEach.call(document.querySelectorAll('#auth-screen button'), function (button) {
      button.disabled = busy;
    });
  }

  // 二重送信を防いで実行し、エラーは日本語の message を出す
  function onSubmit(formId, handler) {
    byId(formId).addEventListener('submit', async function (event) {
      event.preventDefault();
      if (auth.busy) return;
      var errorBox = byId('auth-error');
      errorBox.textContent = '';
      setBusy(true);
      try {
        await handler();
      } catch (error) {
        errorBox.textContent = (error && error.code && error.message) || '処理に失敗しました。';
      } finally {
        setBusy(false);
      }
    });
  }

  function requireValue(id, message) {
    var value = byId(id).value.trim();
    if (!value) throw makeError('bad_request', message);
    return value;
  }

  function requireCode(id) {
    // 全角数字で入力されても受け付ける
    var code = byId(id).value.normalize('NFKC').replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) throw makeError('bad_request', '6桁の数字を入力してください。');
    return code;
  }

  function setupAuthForms() {
    onSubmit('form-login', async function () {
      var email = requireValue('login-email', 'メールアドレスを入力してください。');
      var password = byId('login-password').value;
      if (!password) throw makeError('bad_request', 'パスワードを入力してください。');
      var data = await api('login', { email: email, password: password });
      auth.challenge = data.challenge;
      byId('verify-code').value = '';
      setNotice('');
      setBusy(false);
      setAuthStep('form-verify', '🌸 確認コード');
    });

    onSubmit('form-verify', async function () {
      var code = requireCode('verify-code');
      var data = await api('verify', { challenge: auth.challenge, code: code });
      storeSet(TOKEN_KEY, data.token);
      auth.challenge = null;
      byId('login-password').value = '';
      byId('verify-code').value = '';
      track('login_success');
      showApp(data.user);
    });

    onSubmit('form-reset-request', async function () {
      var email = requireValue('reset-email', 'メールアドレスを入力してください。');
      var data = await api('reset_request', { email: email });
      auth.challenge = data.challenge;
      byId('reset-username').value = email;
      byId('reset-code').value = '';
      setNotice('');
      setBusy(false);
      setAuthStep('form-reset-confirm', '🌸 パスワードの設定');
    });

    onSubmit('form-reset-confirm', async function () {
      var code = requireCode('reset-code');
      var password = byId('reset-password').value;
      if (password.length < 12) throw makeError('weak_password', 'パスワードは12文字以上にしてください。');
      if (password !== byId('reset-password2').value) {
        throw makeError('bad_request', '確認用のパスワードが一致しません。');
      }
      await api('reset_confirm', { challenge: auth.challenge, code: code, password: password });
      var email = byId('reset-username').value;
      setBusy(false);
      backToLogin();
      byId('login-email').value = email;
      setNotice('パスワードを設定しました。新しいパスワードでログインしてください。');
      byId('login-password').focus();
    });

    byId('to-reset').addEventListener('click', function () {
      byId('reset-email').value = byId('login-email').value;
      setNotice('');
      setAuthStep('form-reset-request', '🌸 パスワードの設定');
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-back]'), function (button) {
      button.addEventListener('click', backToLogin);
    });
  }

  // ---------- 起動 ----------
  async function checkSession() {
    showScreen('boot');
    byId('boot-actions').hidden = true;
    byId('boot-message').textContent = 'ログイン状態を確認しています…';
    try {
      showApp(await api('me'));
    } catch (error) {
      if (error.code === 'login_required') {
        storeRemove(TOKEN_KEY);
        showLogin('ログインの有効期限が切れました。もう一度ログインしてください。');
      } else {
        byId('boot-message').textContent = error.message || '確認できませんでした。';
        byId('boot-actions').hidden = false;
      }
    }
  }

  function start() {
    setupAuthForms();
    byId('boot-retry').addEventListener('click', checkSession);
    byId('boot-login').addEventListener('click', function () {
      storeRemove(TOKEN_KEY);
      showLogin('');
    });
    byId('btn-reload').addEventListener('click', function () {
      track('data_refresh');
      reload();
    });
    byId('btn-logout').addEventListener('click', async function (event) {
      event.currentTarget.disabled = true;
      var notice = 'ログアウトしました。';
      try {
        await api('logout');
      } catch (e) {
        // 通信できなくても、この端末のログインは消す
        if (e.code !== 'login_required') {
          notice = 'この端末ではログアウトしましたが、サーバー側の終了を確認できませんでした（最長12時間で切れます）。';
        }
      }
      endSession(notice);
    });
    byId('tablist').addEventListener('keydown', onTabKey);
    window.addEventListener('hashchange', function () {
      var id = user && hashTabId();
      if (id && id !== currentId) selectTab(id, false);
    });

    storeRemove('gtf_authed'); // 以前の認証方式の残り
    var notice = storeGet(NOTICE_KEY);
    storeRemove(NOTICE_KEY);
    if (storeGet(TOKEN_KEY)) checkSession();
    else showLogin(notice || '');
  }

  window.App = {
    registerTab: registerTab,
    api: api,
    can: can,
    el: el,
    safeLink: safeLink,
    copy: copy,
    fmt: fmt,
    chart: chart,
    empty: empty,
    toast: toast,
    reload: reload,
    track: track,
    colors: colors
  };

  // 後ろの各タブのスクリプトが登録を終えてから始める
  document.addEventListener('DOMContentLoaded', start);
})();
