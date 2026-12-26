/**
 * 2段階ログイン（メールアドレスとパスワード → メールの6桁コード）。
 * GASは全ファイルが同じ名前空間なので、関数・定数はすべて auth_ で始める。
 * パスワード・コード・トークンは、平文で保存せず、ログにも出さない。
 */

const auth_SHEET_NAME = '閲覧許可';
const auth_HEADER = ['メールアドレス', '名前', '利用', '見せるタブ', '最終ログイン'];
const auth_TABS = ['ga4', 'mail', 'sales', 'consult', 'projects'];

// 1回のハッシュで computeHmacSha256Signature をこの回数呼ぶ。数秒以内に収まる値にする。
// 利用者ごとの記録に回数を残すので、あとで変えても古いパスワードは使える。
const auth_ITERATIONS = 1000;
const auth_PASSWORD_MIN = 12;
const auth_PASSWORD_MAX = 200;
// 使ってはいけない以前のパスワード（公開リポジトリの検索に掛からないように分けて書く）
const auth_BANNED_WORD = 'ginza' + '2024';

const auth_CODE_TTL_MS = 10 * 60 * 1000;
const auth_CODE_MAX_TRIES = 5;
const auth_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const auth_FAIL_WINDOW_MS = 15 * 60 * 1000;
const auth_FAIL_LIMIT = 5;
const auth_SEND_WINDOW_MS = 60 * 60 * 1000;
const auth_SEND_LIMIT = 5;
const auth_DAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const auth_DAY_LIMIT = 40;
// 再設定はメールアドレスだけで呼べるので、使える分を絞ってログイン用の枠を残す
const auth_RESET_SEND_LIMIT = 3;
const auth_RESET_DAY_LIMIT = 20;
// 登録の有無が時間の差で分からないように、返事までの最短時間をそろえる
const auth_MIN_RESPONSE_MS = 3000;

const auth_KEY_SECRET = 'auth_secret';
const auth_KEY_PASSWORD = 'auth_pw_';
const auth_KEY_SESSION = 'auth_sess_';
const auth_KEY_CODE = 'auth_code_';
const auth_KEY_RATE = 'auth_rate_';

/* ---------- 公開する関数 ---------- */

function auth_handle(action, params) {
  const p = params && typeof params === 'object' ? params : {};
  switch (action) {
    case 'login':
      auth_prepare_();
      return auth_login_(p);
    case 'verify':
      auth_prepare_();
      return auth_verify_(p);
    case 'reset_request':
      auth_prepare_();
      return auth_resetRequest_(p);
    case 'reset_confirm':
      auth_prepare_();
      return auth_resetConfirm_(p);
    case 'logout':
      return auth_logout_(p);
    case 'me': {
      const user = auth_requireSession(p.token, '');
      return { name: user.name, tabs: user.tabs };
    }
    default:
      throw api_error('bad_request', '操作の指定が正しくありません。');
  }
}

function auth_requireSession(token, tabId) {
  const expired = () => api_error('login_required', 'ログインしてください。');
  if (typeof token !== 'string' || !token || token.length > 100) throw expired();

  const props = PropertiesService.getScriptProperties();
  const key = auth_KEY_SESSION + auth_mac_('session:' + token);
  const session = auth_parse_(props.getProperty(key));
  if (!session) throw expired();
  if (!(session.x > Date.now())) {
    props.deleteProperty(key);
    throw expired();
  }

  // 毎回「閲覧許可」を読み、停止・削除された人のセッションはすべて消す
  const user = auth_findUser_(session.e);
  if (!user || !user.active) {
    auth_withLock_(() => auth_deleteByEmail_(auth_KEY_SESSION, session.e));
    throw expired();
  }
  const record = auth_passwordRecord_(session.e);
  if (!record || record.salt !== session.p) {
    props.deleteProperty(key);
    throw expired();
  }

  if (tabId && user.tabs.indexOf(tabId) === -1) {
    throw api_error('forbidden', 'このタブを見る権限がありません。');
  }
  return { email: user.email, name: user.name, tabs: user.tabs };
}

function auth_ensureSetup() {
  auth_secret_();
  auth_withLock_(() => {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = book.getSheetByName(auth_SHEET_NAME);
    if (sheet && !auth_needsFirstRow_(sheet)) return;
    // シートを作る前に取る（取れないときは何も変えず、次の操作でやり直す）
    const owner = Session.getEffectiveUser().getEmail();
    if (!owner) throw new Error('実行アカウントのメールアドレスを取得できません');
    if (!sheet) sheet = book.insertSheet(auth_SHEET_NAME);
    sheet.getRange(1, 1, 2, auth_HEADER.length).setValues([auth_HEADER, [owner, '田邨', '可', '全部', '']]);
    sheet.setFrozenRows(1);
    SpreadsheetApp.flush();
  });
}

function auth_listUsersWithTab(tabId) {
  return auth_users_()
    .filter((u) => u.active && u.tabs.indexOf(tabId) !== -1)
    .map((u) => ({ email: u.email, name: u.name }));
}

function auth_healthAllowlist() {
  return auth_users_().some((u) => u.active);
}

/** 「閲覧許可」を編集したときに、停止・削除された人のセッションをすぐ消す */
function auth_onSheetEdit(e) {
  const sheet = e && e.range && e.range.getSheet();
  if (!sheet || sheet.getName() !== auth_SHEET_NAME) return;
  auth_withLock_(() => auth_sweep_(auth_users_()));
}

/* ---------- 各操作 ---------- */

function auth_login_(p) {
  const started = Date.now();
  const email = auth_email_(p.email);
  const password = p.password;
  if (typeof password !== 'string' || !password || password.length > auth_PASSWORD_MAX) {
    throw api_error('bad_request', 'メールアドレスとパスワードを入力してください。');
  }

  const users = auth_users_();
  const user = auth_pickUser_(users, email);
  const failKey = auth_KEY_RATE + 'fail_' + auth_mac_('email:' + email);
  // 登録のないアドレスの記録はキャッシュに置く（保存領域を外から埋められないように）
  const durable = !!user;

  // 照合の前に1回分を数えておき、同時に何度試しても上限を超えないようにする
  auth_withLock_(() => {
    auth_sweep_(users);
    const fails = auth_rateRead_(failKey, auth_FAIL_WINDOW_MS, durable);
    if (fails.length >= auth_FAIL_LIMIT) {
      throw api_error('rate_limited', '失敗が続いたため、しばらくログインできません。15分ほど待ってからやり直してください。');
    }
    fails.push(started);
    auth_rateWrite_(failKey, fails, auth_FAIL_WINDOW_MS, durable);
  });

  const record = user && user.active ? auth_passwordRecord_(email) : null;
  const hash = auth_hashPassword_(password,
    record ? record.salt : 'no-such-user',
    record ? record.iter : auth_ITERATIONS);
  if (!record || !auth_equals_(hash, record.hash)) {
    auth_pad_(started);
    throw api_error('invalid_credentials', 'メールアドレスかパスワードが違います。');
  }

  const challenge = auth_randomToken_();
  const code = auth_randomCode_();
  const codeKey = auth_codeKey_(challenge);
  auth_withLock_(() => {
    const fails = auth_rateRead_(failKey, auth_FAIL_WINDOW_MS, durable);
    const i = fails.indexOf(started);
    if (i !== -1) fails.splice(i, 1);
    auth_rateWrite_(failKey, fails, auth_FAIL_WINDOW_MS, durable);
    if (!auth_reserveSend_(email)) {
      throw api_error('rate_limited', 'コードの送信回数が上限に達しました。時間をおいてやり直してください。');
    }
    auth_saveCode_(codeKey, 'login', email, challenge, code, record.salt);
  });

  if (!auth_sendCode_(email, code, 'ログイン')) {
    PropertiesService.getScriptProperties().deleteProperty(codeKey);
    throw api_error('server_error', 'コードのメールを送れませんでした。時間をおいてやり直してください。');
  }
  auth_pad_(started);
  return { challenge: challenge };
}

function auth_verify_(p) {
  const challenge = auth_challenge_(p.challenge);
  const code = auth_code_(p.code);
  const codeKey = auth_codeKey_(challenge);
  const props = PropertiesService.getScriptProperties();
  const peek = auth_parse_(props.getProperty(codeKey));
  const users = auth_users_();
  const user = peek ? auth_pickUser_(users, peek.e) : null;
  const token = auth_randomToken_();
  const sessionKey = auth_KEY_SESSION + auth_mac_('session:' + token);
  let expires = 0;

  auth_withLock_(() => {
    auth_sweep_(users);
    const saved = auth_consumeCode_(codeKey, 'login', challenge, code);
    const record = auth_passwordRecord_(saved.e);
    if (!user || !user.active || !record || record.salt !== saved.p) throw auth_badCode_();
    expires = Date.now() + auth_SESSION_TTL_MS;
    props.setProperty(sessionKey, JSON.stringify({ e: saved.e, x: expires, p: record.salt }));
  });

  auth_recordLogin_(user.email);
  return {
    token: token,
    expiresAt: new Date(expires).toISOString(),
    user: { name: user.name, tabs: user.tabs },
  };
}

/**
 * 返事は登録の有無にも送信の上限にも左右されない（上限のときは黙って送らない）。
 * 返事が変わると、登録されているアドレスが外から分かってしまうため。
 */
function auth_resetRequest_(p) {
  const started = Date.now();
  const email = auth_email_(p.email);
  const users = auth_users_();
  const user = auth_pickUser_(users, email);
  const challenge = auth_randomToken_();
  const code = auth_randomCode_();
  const codeKey = auth_codeKey_(challenge);
  let send = false;

  auth_withLock_(() => {
    auth_sweep_(users);
    if (user && user.active && auth_reserveSend_(email, 'reset')) {
      auth_saveCode_(codeKey, 'reset', email, challenge, code, '');
      send = true;
    }
  });

  if (send && !auth_sendCode_(email, code, 'パスワードの設定')) {
    PropertiesService.getScriptProperties().deleteProperty(codeKey);
  }
  auth_pad_(started);
  return { challenge: challenge };
}

function auth_resetConfirm_(p) {
  const started = Date.now();
  const challenge = auth_challenge_(p.challenge);
  const code = auth_code_(p.code);
  // コードを使う前に確かめる（弱いパスワードなら同じコードでやり直せる）
  const password = auth_newPassword_(p.password);
  const codeKey = auth_codeKey_(challenge);
  let email = '';

  try {
    auth_withLock_(() => { email = auth_consumeCode_(codeKey, 'reset', challenge, code).e; });
    const user = auth_findUser_(email);
    if (!user || !user.active) throw auth_badCode_();
  } catch (e) {
    auth_pad_(started);
    throw e;
  }

  const salt = auth_randomToken_();
  const record = { salt: salt, iter: auth_ITERATIONS, hash: auth_hashPassword_(password, salt, auth_ITERATIONS) };
  const emailMac = auth_mac_('email:' + email);
  auth_withLock_(() => {
    PropertiesService.getScriptProperties().setProperty(auth_KEY_PASSWORD + emailMac, JSON.stringify(record));
    auth_deleteByEmail_(auth_KEY_SESSION, email);
    auth_deleteByEmail_(auth_KEY_CODE, email);
    auth_rateWrite_(auth_KEY_RATE + 'fail_' + emailMac, [], auth_FAIL_WINDOW_MS, true);
  });

  try {
    MailApp.sendEmail({
      to: email,
      subject: '【東京フラワー ダッシュボード】パスワードを変更しました',
      body: 'ダッシュボードのパスワードが設定されました。\n'
        + 'すべての端末でログアウトされています。\n\n'
        + 'このメールに心当たりがない場合は、すぐに管理者へ連絡してください。',
    });
  } catch (e) {
    console.error('auth: 変更のお知らせメールを送れませんでした');
  }
  return { done: true };
}

function auth_logout_(p) {
  auth_requireSession(p.token, '');
  PropertiesService.getScriptProperties().deleteProperty(auth_KEY_SESSION + auth_mac_('session:' + p.token));
  return { done: true };
}

/* ---------- 入力の確認 ---------- */

function auth_email_(value) {
  const email = typeof value === 'string' && value.length <= 254 ? value.trim().toLowerCase() : '';
  if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email)) {
    throw api_error('bad_request', 'メールアドレスを正しく入力してください。');
  }
  return email;
}

function auth_challenge_(value) {
  if (typeof value !== 'string' || !value || value.length > 100) throw auth_badCode_();
  return value;
}

/** 全角の数字と前後の空白は受け付ける */
function auth_code_(value) {
  if (typeof value !== 'string' || value.length > 20) throw auth_badCode_();
  const code = value.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).trim();
  if (!/^\d{6}$/.test(code)) throw auth_badCode_();
  return code;
}

function auth_newPassword_(value) {
  if (typeof value !== 'string'
    || value.length > auth_PASSWORD_MAX
    || Array.from(value).length < auth_PASSWORD_MIN
    || !value.trim()
    || value.toLowerCase().indexOf(auth_BANNED_WORD) !== -1) {
    throw api_error('weak_password', 'パスワードは12文字以上' + auth_PASSWORD_MAX + '文字以内にしてください。以前のパスワードを含むものは使えません。');
  }
  return value;
}

function auth_badCode_() {
  return api_error('invalid_code', 'コードが違うか、期限が切れています。やり直してください。');
}

/* ---------- 閲覧許可シート ---------- */

function auth_prepare_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(auth_SHEET_NAME);
  if (!PropertiesService.getScriptProperties().getProperty(auth_KEY_SECRET)
    || !sheet || auth_needsFirstRow_(sheet)) {
    auth_ensureSetup();
  }
}

/** 空か見出しだけなら true。見出しを消して1行目に書いた利用者も消さない */
function auth_needsFirstRow_(sheet) {
  const last = sheet.getLastRow();
  if (last >= 2) return false;
  return last === 0 || String(sheet.getRange(1, 1).getValue()).indexOf('@') === -1;
}

/** 同じアドレスの行が複数あるときは、1行でも「可」でなければ使えない */
function auth_users_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(auth_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  const users = [];
  const byEmail = {};
  rows.forEach((row) => {
    const email = String(row[0]).trim().toLowerCase();
    if (!email) return;
    const active = String(row[2]).trim() === '可';
    if (Object.prototype.hasOwnProperty.call(byEmail, email)) {
      if (!active) byEmail[email].active = false;
      return;
    }
    const names = String(row[3]).split(/[,、，]/).map((s) => s.trim().toLowerCase());
    const user = {
      email: email,
      name: String(row[1]).trim(),
      active: active,
      tabs: names.indexOf('全部') !== -1 ? auth_TABS.slice() : auth_TABS.filter((t) => names.indexOf(t) !== -1),
    };
    byEmail[email] = user;
    users.push(user);
  });
  return users;
}

function auth_pickUser_(users, email) {
  return users.filter((u) => u.email === email)[0] || null;
}

function auth_findUser_(email) {
  return auth_pickUser_(auth_users_(), email);
}

/** 記録に失敗してもログインは止めない */
function auth_recordLogin_(email) {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(auth_SHEET_NAME);
    const emails = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
    for (let i = 0; i < emails.length; i++) {
      if (String(emails[i][0]).trim().toLowerCase() === email) {
        sheet.getRange(i + 2, 5).setValue(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'));
        return;
      }
    }
  } catch (e) {
    console.error('auth: 最終ログインを記録できませんでした');
  }
}

/* ---------- コードの保存と送信 ---------- */

function auth_codeKey_(challenge) {
  return auth_KEY_CODE + auth_mac_('challenge:' + challenge);
}

/** ロックを持った状態で呼ぶ */
function auth_saveCode_(key, kind, email, challenge, code, passwordSalt) {
  PropertiesService.getScriptProperties().setProperty(key, JSON.stringify({
    k: kind,
    e: email,
    c: auth_mac_('code:' + challenge + ':' + code),
    x: Date.now() + auth_CODE_TTL_MS,
    n: 0,
    p: passwordSalt,
  }));
}

/** ロックを持った状態で呼ぶ。合っていれば記録を消して返す（1回だけ有効） */
function auth_consumeCode_(key, kind, challenge, code) {
  const props = PropertiesService.getScriptProperties();
  const saved = auth_parse_(props.getProperty(key));
  if (!saved || saved.k !== kind) throw auth_badCode_();
  if (!(saved.x > Date.now())) {
    props.deleteProperty(key);
    throw auth_badCode_();
  }
  if (!auth_equals_(saved.c, auth_mac_('code:' + challenge + ':' + code))) {
    saved.n += 1;
    if (saved.n >= auth_CODE_MAX_TRIES) props.deleteProperty(key);
    else props.setProperty(key, JSON.stringify(saved));
    throw auth_badCode_();
  }
  props.deleteProperty(key);
  return saved;
}

/** ロックを持った状態で呼ぶ。送ってよければ1回分を数えて true */
function auth_reserveSend_(email, kind) {
  const allKey = auth_KEY_RATE + 'send_all';
  const oneKey = auth_KEY_RATE + 'send_' + auth_mac_('email:' + email);
  const all = auth_rateRead_(allKey, auth_DAY_WINDOW_MS, true);
  const one = auth_rateRead_(oneKey, auth_SEND_WINDOW_MS, true);
  if (all.length >= auth_DAY_LIMIT || one.length >= auth_SEND_LIMIT) return false;
  const now = Date.now();
  if (kind === 'reset') {
    const resetAllKey = auth_KEY_RATE + 'reset_all';
    const resetOneKey = auth_KEY_RATE + 'reset_' + auth_mac_('email:' + email);
    const resetAll = auth_rateRead_(resetAllKey, auth_DAY_WINDOW_MS, true);
    const resetOne = auth_rateRead_(resetOneKey, auth_SEND_WINDOW_MS, true);
    if (resetAll.length >= auth_RESET_DAY_LIMIT || resetOne.length >= auth_RESET_SEND_LIMIT) return false;
    resetAll.push(now);
    resetOne.push(now);
    auth_rateWrite_(resetAllKey, resetAll, auth_DAY_WINDOW_MS, true);
    auth_rateWrite_(resetOneKey, resetOne, auth_SEND_WINDOW_MS, true);
  }
  all.push(now);
  one.push(now);
  auth_rateWrite_(allKey, all, auth_DAY_WINDOW_MS, true);
  auth_rateWrite_(oneKey, one, auth_SEND_WINDOW_MS, true);
  return true;
}

function auth_sendCode_(email, code, purpose) {
  try {
    MailApp.sendEmail({
      to: email,
      subject: '【東京フラワー ダッシュボード】確認コード',
      body: purpose + 'の確認コードです。\n\n' + code + '\n\n'
        + '10分以内に入力してください。\n心当たりがない場合は、このメールを無視してください。',
    });
    return true;
  } catch (e) {
    console.error('auth: コードのメールを送れませんでした');
    return false;
  }
}

/* ---------- 回数の記録と掃除（ロックを持った状態で呼ぶ） ---------- */

function auth_rateRead_(key, windowMs, durable) {
  const raw = durable
    ? PropertiesService.getScriptProperties().getProperty(key)
    : CacheService.getScriptCache().get(key);
  const saved = auth_parse_(raw);
  const limit = Date.now() - windowMs;
  return saved ? saved.t.filter((t) => t > limit) : [];
}

function auth_rateWrite_(key, times, windowMs, durable) {
  const value = JSON.stringify({ w: windowMs, t: times });
  if (!durable) {
    CacheService.getScriptCache().put(key, value, Math.ceil(windowMs / 1000));
    return;
  }
  const props = PropertiesService.getScriptProperties();
  if (times.length) props.setProperty(key, value);
  else props.deleteProperty(key);
}

/** 期限切れの記録と、使えなくなった人のセッションを消す。auth_ 以外のキーには触れない */
function auth_sweep_(users) {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const now = Date.now();
  const active = users.filter((u) => u.active).map((u) => u.email);
  Object.keys(all).forEach((key) => {
    const isSession = key.indexOf(auth_KEY_SESSION) === 0;
    const isCode = key.indexOf(auth_KEY_CODE) === 0;
    const isRate = key.indexOf(auth_KEY_RATE) === 0;
    if (!isSession && !isCode && !isRate) return;
    const v = auth_parse_(all[key]);
    let dead = !v;
    if (v && isRate) dead = !v.t.some((t) => t > now - v.w);
    if (v && isCode) dead = !(v.x > now);
    if (v && isSession) dead = !(v.x > now) || active.indexOf(v.e) === -1;
    if (dead) props.deleteProperty(key);
  });
}

function auth_deleteByEmail_(prefix, email) {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  Object.keys(all).forEach((key) => {
    if (key.indexOf(prefix) !== 0) return;
    const v = auth_parse_(all[key]);
    if (v && v.e === email) props.deleteProperty(key);
  });
}

/* ---------- 共通 ---------- */

/** 中で auth_withLock_ を重ねて呼ばない */
function auth_withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function auth_parse_(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

/** 初回に作る鍵。ロックの外で呼ばれるまでに用意しておくこと（auth_prepare_） */
function auth_secret_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty(auth_KEY_SECRET);
  if (saved) return saved;
  return auth_withLock_(() => {
    let secret = props.getProperty(auth_KEY_SECRET);
    if (!secret) {
      secret = Utilities.base64EncodeWebSafe(
        Utilities.computeHmacSha256Signature(auth_uuids_(), auth_uuids_()));
      props.setProperty(auth_KEY_SECRET, secret);
    }
    return secret;
  });
}

function auth_uuids_() {
  return Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
}

function auth_mac_(text) {
  return Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(text, auth_secret_(), Utilities.Charset.UTF_8));
}

function auth_randomBytes_() {
  return Utilities.computeHmacSha256Signature(auth_uuids_(), auth_secret_());
}

function auth_randomToken_() {
  return Utilities.base64EncodeWebSafe(auth_randomBytes_());
}

function auth_randomCode_() {
  // 偏りが出ないように、100万で割り切れない上の範囲は引き直す
  for (;;) {
    const b = auth_randomBytes_();
    const n = (b[0] & 255) * 16777216 + (b[1] & 255) * 65536 + (b[2] & 255) * 256 + (b[3] & 255);
    if (n < 4294000000) return ('00000' + (n % 1000000)).slice(-6);
  }
}

/** ソルトと鍵を使い、HMAC-SHA256を繰り返す。バイト列で渡して日本語なども区別する */
function auth_hashPassword_(password, salt, iterations) {
  const key = Utilities.newBlob(auth_secret_()).getBytes();
  let value = Utilities.newBlob(salt + '\n' + password).getBytes();
  for (let i = 0; i < iterations; i++) {
    value = Utilities.computeHmacSha256Signature(value, key);
  }
  return Utilities.base64Encode(value);
}

function auth_passwordRecord_(email) {
  return auth_parse_(PropertiesService.getScriptProperties()
    .getProperty(auth_KEY_PASSWORD + auth_mac_('email:' + email)));
}

/** 文字列の比較（途中で打ち切らない） */
function auth_equals_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function auth_pad_(started) {
  const rest = auth_MIN_RESPONSE_MS - (Date.now() - started);
  if (rest > 0) Utilities.sleep(rest);
}
