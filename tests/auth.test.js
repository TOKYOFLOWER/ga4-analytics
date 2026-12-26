'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./fixtures/fake_gas');

const OWNER = 'owner@example.com';
const STAFF = 'staff@example.com';
const NOBODY = 'nobody@example.com';
const PASS = 'test-only-passphrase-01';
const PASS2 = 'test-only-passphrase-02';
const BOOK = 'BOUND';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

function setup() {
  const gas = createGas({ now: '2030-01-10T09:00:00+09:00', files: ['auth.js'] });
  gas.run('function api_error(code,message){var e=new Error(message);e.apiCode=code;return e;}');
  gas.addSpreadsheet(BOOK, {});
  gas.ctx.auth_ensureSetup();
  return gas;
}

const call = (gas, action, params) => gas.ctx.auth_handle(action, params);
const rows = (gas) => gas.sheet(BOOK, '閲覧許可').data;
const addUser = (gas, email, tabs = '全部', status = '可') => rows(gas).push([email, 'テスト', status, tabs, '']);
const lastMail = (gas) => gas.mails[gas.mails.length - 1];
const lastCode = (gas) => /\b\d{6}\b/.exec(lastMail(gas).body)[0];
const wrong = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0');
const keys = (gas, prefix) => [...gas.props.keys()].filter((k) => k.startsWith(prefix));
const throwsCode = (fn, code) => assert.throws(fn, (e) => {
  assert.equal(e.apiCode, code, e.message);
  return true;
});

function setPassword(gas, email = OWNER, password = PASS) {
  const { challenge } = call(gas, 'reset_request', { email });
  return call(gas, 'reset_confirm', { challenge, code: lastCode(gas), password });
}
function login(gas, email = OWNER, password = PASS) {
  const { challenge } = call(gas, 'login', { email, password });
  return call(gas, 'verify', { challenge, code: lastCode(gas) });
}
function signedIn(tabs) {
  const gas = setup();
  if (tabs) rows(gas)[1][3] = tabs;
  setPassword(gas);
  return { gas, ...login(gas) };
}

/* ---------- 用意 ---------- */

test('閲覧許可シートを作り、何度呼んでも同じ', () => {
  const gas = setup();
  const secret = gas.props.get('auth_secret');
  gas.ctx.auth_ensureSetup();
  assert.deepEqual(rows(gas), [
    ['メールアドレス', '名前', '利用', '見せるタブ', '最終ログイン'],
    [OWNER, '田邨', '可', '全部', ''],
  ]);
  assert.ok(secret.length >= 40);
  assert.equal(gas.props.get('auth_secret'), secret);
});

test('用意をしていなくても、最初の操作でシートと鍵ができる', () => {
  const gas = createGas({ files: ['auth.js'] });
  gas.run('function api_error(code,message){var e=new Error(message);e.apiCode=code;return e;}');
  gas.addSpreadsheet(BOOK, {});
  call(gas, 'reset_request', { email: OWNER });
  assert.equal(gas.mails.length, 1);
});

/** 初期設定が途中で止まった状態を作る（data は残っているシートの中身） */
function leftover(data) {
  const gas = createGas({ files: ['auth.js'] });
  gas.run('function api_error(code,message){var e=new Error(message);e.apiCode=code;return e;}');
  gas.addSpreadsheet(BOOK, data ? { '閲覧許可': data } : {});
  return gas;
}
const HEADER = ['メールアドレス', '名前', '利用', '見せるタブ', '最終ログイン'];
const FIRST = [OWNER, '田邨', '可', '全部', ''];

test('空のシートや見出しだけのシートが残っていても、次の操作や health で最初の1行が入る', () => {
  const triggers = {
    login: (gas) => throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS }), 'invalid_credentials'),
    verify: (gas) => throwsCode(() => call(gas, 'verify', { challenge: 'x', code: '123456' }), 'invalid_code'),
    reset_request: (gas) => call(gas, 'reset_request', { email: OWNER }),
    reset_confirm: (gas) => throwsCode(() => call(gas, 'reset_confirm', { challenge: 'x', code: '123456', password: PASS }), 'invalid_code'),
    health: (gas) => gas.ctx.auth_ensureSetup(),
  };
  for (const [label, data] of [['空', []], ['見出しだけ', [HEADER]]]) {
    for (const [name, trigger] of Object.entries(triggers)) {
      const gas = leftover(data);
      gas.props.set('auth_secret', 'test-only-dummy-secret-0123456789abcdefgh'); // 鍵は前回できている
      trigger(gas);
      assert.deepEqual(rows(gas), [HEADER, FIRST], `${label} / ${name}`);
      assert.equal(gas.ctx.auth_healthAllowlist(), true, `${label} / ${name}`);
    }
  }
});

test('利用者の行があるシートは上書きしない', () => {
  const cases = [
    [HEADER, [STAFF, 'テスト', '可', 'ga4', '']],
    [HEADER, [STAFF, 'テスト', '停止', '全部', '']],
    [HEADER, ['', '', '', '', ''], [STAFF, 'テスト', '可', 'ga4', '']],
    [[STAFF, 'テスト', '可', 'ga4', '']], // 見出しを消してしまった場合
  ];
  for (const data of cases) {
    const gas = leftover(data);
    call(gas, 'reset_request', { email: NOBODY });
    gas.ctx.auth_ensureSetup();
    assert.deepEqual(rows(gas), data);
    gas.state.email = '';
    gas.ctx.auth_ensureSetup(); // 利用者がいれば、実行者のメールが取れなくても失敗しない
    assert.deepEqual(rows(gas), data);
  }
});

test('実行者のメールが取れないときはシートを作らず、次に取れたときに正しく直る', () => {
  for (const data of [null, [], [HEADER]]) {
    const gas = leftover(data);
    gas.state.email = '';
    assert.throws(() => gas.ctx.auth_ensureSetup(), /メールアドレスを取得できません/);
    assert.throws(() => call(gas, 'reset_request', { email: OWNER }), /メールアドレスを取得できません/);
    const sheet = gas.sheet(BOOK, '閲覧許可');
    if (data === null) assert.equal(sheet, null);
    else assert.deepEqual(sheet.data, data);
    assert.equal(gas.mails.length, 0);

    gas.state.email = OWNER;
    call(gas, 'reset_request', { email: OWNER });
    assert.deepEqual(rows(gas), [HEADER, FIRST]);
    assert.equal(gas.mails.length, 1);
  }
});

/* ---------- 正しい流れ ---------- */

test('初回の設定 → ログイン → me → logout', () => {
  const gas = setup();
  assert.deepEqual({ ...setPassword(gas) }, { done: true });
  assert.equal(gas.mails.length, 2);
  assert.match(lastMail(gas).subject, /変更/);

  const session = login(gas);
  assert.ok(session.token.length >= 40);
  assert.equal(session.user.name, '田邨');
  assert.deepEqual([...session.user.tabs], ['ga4', 'mail', 'sales', 'consult', 'projects']);
  const left = Date.parse(session.expiresAt) - gas.ctx.Date.now();
  assert.ok(left > 12 * HOUR - MIN && left <= 12 * HOUR);
  assert.match(rows(gas)[1][4], /^2030-01-10 09:/);

  const user = gas.ctx.auth_requireSession(session.token, 'mail');
  assert.equal(user.email, OWNER);
  assert.equal(call(gas, 'me', { token: session.token }).name, '田邨');

  assert.equal(call(gas, 'logout', { token: session.token }).done, true);
  assert.equal(keys(gas, 'auth_sess_').length, 0);
  throwsCode(() => gas.ctx.auth_requireSession(session.token, ''), 'login_required');
});

test('パスワード・コード・トークンは平文で保存もログ出力もしない', () => {
  const gas = setup();
  setPassword(gas);
  const { challenge } = call(gas, 'login', { email: OWNER, password: PASS });
  const code = lastCode(gas);
  const stored = JSON.stringify([...gas.props]);
  assert.ok(!stored.includes(PASS));
  assert.ok(!stored.includes(`"${code}"`));
  assert.ok(!stored.includes(challenge));
  const { token } = call(gas, 'verify', { challenge, code });
  assert.ok(!JSON.stringify([...gas.props]).includes(token));
  assert.ok(!gas.logs.join('\n').includes(PASS));
  assert.ok(!gas.logs.join('\n').includes(code));
});

test('同じパスワードでも人ごとに違うハッシュになり、日本語も区別する', () => {
  const gas = setup();
  addUser(gas, STAFF);
  setPassword(gas, OWNER);
  setPassword(gas, STAFF);
  const hashes = keys(gas, 'auth_pw_').map((k) => JSON.parse(gas.props.get(k)).hash);
  assert.equal(new Set(hashes).size, 2);
  setPassword(gas, OWNER, 'あいうえおかきくけこさし');
  throwsCode(() => call(gas, 'login', { email: OWNER, password: 'たちつてとなにぬねのはひ' }), 'invalid_credentials');
  assert.ok(login(gas, OWNER, 'あいうえおかきくけこさし').token);
});

test('メールアドレスの大文字と空白、全角のコードを受け付ける', () => {
  const gas = setup();
  setPassword(gas);
  const { challenge } = call(gas, 'login', { email: '  Owner@Example.com ', password: PASS });
  const wide = lastCode(gas).replace(/\d/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));
  assert.ok(call(gas, 'verify', { challenge, code: ` ${wide} ` }).token);
});

/* ---------- パスワードとコードのまちがい ---------- */

test('パスワードまちがいはコードを送らない', () => {
  const gas = setup();
  setPassword(gas);
  const sent = gas.mails.length;
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS2 }), 'invalid_credentials');
  assert.equal(gas.mails.length, sent);
});

test('パスワード未設定の人はログインできない', () => {
  const gas = setup();
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS }), 'invalid_credentials');
});

test('弱いパスワードは断り、同じコードでやり直せる', () => {
  const gas = setup();
  const { challenge } = call(gas, 'reset_request', { email: OWNER });
  const code = lastCode(gas);
  const banned = 'ginza' + '2024';
  for (const password of ['short-11-ch', banned, `xx-${banned.toUpperCase()}-xx`, ' '.repeat(20), 'a'.repeat(201), undefined, 123456789012, ['a'.repeat(20)]]) {
    throwsCode(() => call(gas, 'reset_confirm', { challenge, code, password }), 'weak_password');
  }
  assert.equal(call(gas, 'reset_confirm', { challenge, code, password: 'exactly12chr' }).done, true);
});

test('コードを4回まちがえても使えるが、5回で無効', () => {
  const gas = setup();
  setPassword(gas);
  let { challenge } = call(gas, 'login', { email: OWNER, password: PASS });
  let code = lastCode(gas);
  for (let i = 0; i < 4; i++) throwsCode(() => call(gas, 'verify', { challenge, code: wrong(code) }), 'invalid_code');
  assert.ok(call(gas, 'verify', { challenge, code }).token);

  ({ challenge } = call(gas, 'login', { email: OWNER, password: PASS }));
  code = lastCode(gas);
  for (let i = 0; i < 5; i++) throwsCode(() => call(gas, 'verify', { challenge, code: wrong(code) }), 'invalid_code');
  throwsCode(() => call(gas, 'verify', { challenge, code }), 'invalid_code');
});

test('パスワード設定のコードも5回で無効', () => {
  const gas = setup();
  const { challenge } = call(gas, 'reset_request', { email: OWNER });
  const code = lastCode(gas);
  for (let i = 0; i < 5; i++) {
    throwsCode(() => call(gas, 'reset_confirm', { challenge, code: wrong(code), password: PASS }), 'invalid_code');
  }
  throwsCode(() => call(gas, 'reset_confirm', { challenge, code, password: PASS }), 'invalid_code');
});

test('コードは10分で期限切れ', () => {
  const gas = setup();
  setPassword(gas);
  const first = call(gas, 'login', { email: OWNER, password: PASS });
  const firstCode = lastCode(gas);
  gas.advance(10 * MIN - 5000);
  assert.ok(call(gas, 'verify', { challenge: first.challenge, code: firstCode }).token);

  const second = call(gas, 'login', { email: OWNER, password: PASS });
  const secondCode = lastCode(gas);
  gas.advance(10 * MIN + 1000);
  throwsCode(() => call(gas, 'verify', { challenge: second.challenge, code: secondCode }), 'invalid_code');

  const reset = call(gas, 'reset_request', { email: OWNER });
  const resetCode = lastCode(gas);
  gas.advance(10 * MIN + 1000);
  throwsCode(() => call(gas, 'reset_confirm', { challenge: reset.challenge, code: resetCode, password: PASS2 }), 'invalid_code');
});

test('コードは使い回せず、別の用途にも使えない', () => {
  const gas = setup();
  const reset = call(gas, 'reset_request', { email: OWNER });
  const resetCode = lastCode(gas);
  throwsCode(() => call(gas, 'verify', { challenge: reset.challenge, code: resetCode }), 'invalid_code');
  call(gas, 'reset_confirm', { challenge: reset.challenge, code: resetCode, password: PASS });
  throwsCode(() => call(gas, 'reset_confirm', { challenge: reset.challenge, code: resetCode, password: PASS2 }), 'invalid_code');

  const { challenge } = call(gas, 'login', { email: OWNER, password: PASS });
  const code = lastCode(gas);
  throwsCode(() => call(gas, 'reset_confirm', { challenge, code, password: PASS2 }), 'invalid_code');
  call(gas, 'verify', { challenge, code });
  throwsCode(() => call(gas, 'verify', { challenge, code }), 'invalid_code');
});

/* ---------- 登録のないアドレスと利用停止 ---------- */

test('登録のないアドレスには同じ形で返し、メールを送らない', () => {
  const gas = setup();
  setPassword(gas);
  const sent = gas.mails.length;
  const sleeps = [];
  gas.ctx.Utilities.sleep = (ms) => sleeps.push(ms);

  const known = call(gas, 'reset_request', { email: OWNER });
  const unknown = call(gas, 'reset_request', { email: NOBODY });
  assert.deepEqual(Object.keys(unknown), Object.keys(known));
  assert.equal(unknown.challenge.length, known.challenge.length);
  assert.equal(gas.mails.length, sent + 1);

  const message = (fn) => { try { fn(); } catch (e) { return [e.apiCode, e.message]; } return null; };
  assert.deepEqual(
    message(() => call(gas, 'login', { email: NOBODY, password: PASS })),
    message(() => call(gas, 'login', { email: OWNER, password: PASS2 })));
  assert.deepEqual(
    message(() => call(gas, 'reset_confirm', { challenge: unknown.challenge, code: '123456', password: PASS })),
    message(() => call(gas, 'reset_confirm', { challenge: known.challenge, code: wrong(lastCode(gas)), password: PASS })));
  // どの返事も最短時間まで待つ
  assert.equal(sleeps.length, 6);
  assert.ok(sleeps.every((ms) => ms > 2000 && ms <= 3000));
});

test('登録のないアドレスでも5回で同じように制限し、保存領域を使わない', () => {
  const gas = setup();
  const before = gas.props.size;
  for (let i = 0; i < 5; i++) throwsCode(() => call(gas, 'login', { email: NOBODY, password: PASS }), 'invalid_credentials');
  throwsCode(() => call(gas, 'login', { email: NOBODY, password: PASS }), 'rate_limited');
  for (let i = 0; i < 30; i++) {
    throwsCode(() => call(gas, 'login', { email: `x${i}@example.com`, password: PASS }), 'invalid_credentials');
    call(gas, 'reset_request', { email: `y${i}@example.com` });
  }
  assert.equal(gas.props.size, before);
  assert.equal(gas.mails.length, 0);
});

test('利用停止の人はログインもパスワード設定もできない', () => {
  const gas = setup();
  setPassword(gas);
  const { challenge } = call(gas, 'login', { email: OWNER, password: PASS });
  const code = lastCode(gas);
  rows(gas)[1][2] = '停止';
  const sent = gas.mails.length;
  throwsCode(() => call(gas, 'verify', { challenge, code }), 'invalid_code');
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS }), 'invalid_credentials');
  call(gas, 'reset_request', { email: OWNER });
  assert.equal(gas.mails.length, sent);
  assert.equal(keys(gas, 'auth_sess_').length, 0);
});

test('コードを送ったあとに停止したら、パスワードを変えられない', () => {
  const gas = setup();
  const { challenge } = call(gas, 'reset_request', { email: OWNER });
  rows(gas)[1][2] = '停止';
  throwsCode(() => call(gas, 'reset_confirm', { challenge, code: lastCode(gas), password: PASS }), 'invalid_code');
  assert.equal(keys(gas, 'auth_pw_').length, 0);
});

test('停止すると全セッションが消え、「可」に戻しても使えない', () => {
  const gas = setup();
  setPassword(gas);
  const a = login(gas);
  const b = login(gas);
  rows(gas)[1][2] = '停止';
  throwsCode(() => gas.ctx.auth_requireSession(a.token, ''), 'login_required');
  assert.equal(keys(gas, 'auth_sess_').length, 0);
  rows(gas)[1][2] = '可';
  throwsCode(() => gas.ctx.auth_requireSession(b.token, ''), 'login_required');
});

test('停止中に誰かがログイン操作をしても、停止した人のセッションは消える', () => {
  const gas = setup();
  addUser(gas, STAFF);
  setPassword(gas, STAFF);
  const staff = login(gas, STAFF);
  rows(gas)[2][2] = '停止';
  call(gas, 'reset_request', { email: NOBODY });
  rows(gas)[2][2] = '可';
  throwsCode(() => gas.ctx.auth_requireSession(staff.token, ''), 'login_required');
});

test('シートから削除した人は使えない', () => {
  const { gas, token } = signedIn();
  rows(gas).splice(1, 1);
  throwsCode(() => gas.ctx.auth_requireSession(token, ''), 'login_required');
});

/* ---------- セッション ---------- */

test('セッションは12時間で切れ、期限切れの記録は掃除する', () => {
  const { gas, token } = signedIn();
  gas.advance(12 * HOUR - MIN);
  assert.ok(gas.ctx.auth_requireSession(token, 'ga4'));
  gas.advance(2 * MIN);
  throwsCode(() => gas.ctx.auth_requireSession(token, 'ga4'), 'login_required');
  assert.equal(keys(gas, 'auth_sess_').length, 0);
});

test('掃除は期限切れだけを消し、ほかのキーに触れない', () => {
  const { gas } = signedIn();
  gas.props.set('OTHER_API_KEY', 'dummy-value');
  call(gas, 'login', { email: OWNER, password: PASS });
  assert.equal(keys(gas, 'auth_code_').length, 1);
  gas.advance(25 * HOUR);
  call(gas, 'reset_request', { email: NOBODY });
  assert.deepEqual([...gas.props.keys()].filter((k) => !k.startsWith('auth_pw_')).sort(), ['OTHER_API_KEY', 'auth_secret']);
});

test('パスワードを変えると全セッションと未使用のコードが無効になる', () => {
  const { gas, token } = signedIn();
  const pending = call(gas, 'login', { email: OWNER, password: PASS });
  const pendingCode = lastCode(gas);
  setPassword(gas, OWNER, PASS2);
  throwsCode(() => gas.ctx.auth_requireSession(token, ''), 'login_required');
  throwsCode(() => call(gas, 'verify', { challenge: pending.challenge, code: pendingCode }), 'invalid_code');
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS }), 'invalid_credentials');
  assert.ok(login(gas, OWNER, PASS2).token);
});

test('トークンなし・でたらめ・型の違うトークンは拒否する', () => {
  const { gas, token } = signedIn();
  const bad = [undefined, null, '', 'abc', token + 'x', token.slice(1), 'a'.repeat(100000), 123, true, {}, [token]];
  for (const value of bad) {
    throwsCode(() => gas.ctx.auth_requireSession(value, 'ga4'), 'login_required');
    throwsCode(() => call(gas, 'me', { token: value }), 'login_required');
    throwsCode(() => call(gas, 'logout', { token: value }), 'login_required');
  }
  assert.ok(gas.ctx.auth_requireSession(token, 'ga4'));
});

test('権限のないタブは forbidden（シートの変更はすぐ効く）', () => {
  const { gas, token, user } = signedIn('ga4, sales、unknown');
  assert.deepEqual([...user.tabs], ['ga4', 'sales']);
  assert.ok(gas.ctx.auth_requireSession(token, 'sales'));
  for (const tab of ['mail', 'consult', 'projects', 'unknown']) {
    throwsCode(() => gas.ctx.auth_requireSession(token, tab), 'forbidden');
  }
  rows(gas)[1][3] = '';
  throwsCode(() => gas.ctx.auth_requireSession(token, 'ga4'), 'forbidden');
  assert.deepEqual([...gas.ctx.auth_requireSession(token, '').tabs], []);
});

/* ---------- 回数制限 ---------- */

test('ログインの失敗は15分で5回まで。正しいパスワードでも止める', () => {
  const gas = setup();
  setPassword(gas);
  for (let i = 0; i < 5; i++) throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS2 }), 'invalid_credentials');
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS }), 'rate_limited');
  gas.advance(15 * MIN + 1000);
  assert.ok(login(gas).token);
});

test('成功は失敗の回数に数えない', () => {
  const gas = setup();
  setPassword(gas);
  for (let i = 0; i < 4; i++) throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS2 }), 'invalid_credentials');
  call(gas, 'login', { email: OWNER, password: PASS });
  call(gas, 'login', { email: OWNER, password: PASS });
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS2 }), 'invalid_credentials');
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS }), 'rate_limited');
});

test('パスワードを設定し直すと、失敗の回数は消える', () => {
  const gas = setup();
  setPassword(gas);
  for (let i = 0; i < 5; i++) throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS2 }), 'invalid_credentials');
  setPassword(gas, OWNER, PASS2);
  assert.ok(login(gas, OWNER, PASS2).token);
});

test('コードの送信は1時間に5回まで', () => {
  const gas = setup();
  setPassword(gas); // 1回目
  for (let i = 0; i < 4; i++) call(gas, 'login', { email: OWNER, password: PASS });
  const sent = gas.mails.length;
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS }), 'rate_limited');
  assert.ok(call(gas, 'reset_request', { email: OWNER }).challenge);
  assert.equal(gas.mails.length, sent);
  gas.advance(HOUR + 1000);
  assert.ok(login(gas).token);
});

test('コードの送信は全体で1日40回まで', () => {
  const gas = setup();
  const user = (i) => `u${i}@example.com`;
  for (let i = 0; i < 10; i++) { addUser(gas, user(i)); setPassword(gas, user(i)); } // 10回
  for (let i = 0; i < 30; i++) call(gas, 'login', { email: user(Math.floor(i / 4)), password: PASS }); // 40回
  assert.equal(gas.mails.filter((m) => m.subject.includes('確認コード')).length, 40);
  throwsCode(() => call(gas, 'login', { email: user(9), password: PASS }), 'rate_limited');
  gas.advance(24 * HOUR + 1000);
  assert.ok(login(gas, user(9)).token);
});

test('再設定のコードは1時間に3回・全体で1日20回まで（残りはログイン用）', () => {
  const gas = setup();
  for (let i = 0; i < 10; i++) addUser(gas, `u${i}@example.com`);
  for (let i = 0; i < 5; i++) assert.ok(call(gas, 'reset_request', { email: 'u0@example.com' }).challenge);
  assert.equal(gas.mails.length, 3);
  for (let i = 1; i < 10; i++) {
    for (let j = 0; j < 3; j++) call(gas, 'reset_request', { email: `u${i}@example.com` });
  }
  assert.equal(gas.mails.length, 20);
});

test('メールを送れないとき：login は server_error、reset_request は同じ返事', () => {
  const gas = setup();
  setPassword(gas);
  gas.state.mailQuota = 0;
  throwsCode(() => call(gas, 'login', { email: OWNER, password: PASS }), 'server_error');
  assert.ok(call(gas, 'reset_request', { email: OWNER }).challenge);
  assert.equal(keys(gas, 'auth_code_').length, 0);
});

test('お知らせメールが送れなくてもパスワードの変更は完了する', () => {
  const gas = setup();
  const { challenge } = call(gas, 'reset_request', { email: OWNER });
  const code = lastCode(gas);
  gas.state.mailQuota = 0;
  assert.equal(call(gas, 'reset_confirm', { challenge, code, password: PASS }).done, true);
});

test('ロックが取れないときは何も送らない', () => {
  const gas = setup();
  gas.state.lockBusy = true;
  assert.throws(() => call(gas, 'reset_request', { email: OWNER }), /lock/);
  assert.equal(gas.mails.length, 0);
});

test('ロックを持ったままメール送信や重いハッシュ計算をしない', () => {
  const gas = setup();
  const lock = gas.ctx.LockService.getScriptLock();
  const { sendEmail } = gas.ctx.MailApp;
  const hmac = gas.ctx.Utilities.computeHmacSha256Signature;
  let held = 0;
  gas.ctx.MailApp.sendEmail = (...a) => { assert.equal(lock.hasLock(), false); return sendEmail(...a); };
  gas.ctx.Utilities.computeHmacSha256Signature = (...a) => { if (lock.hasLock()) held++; return hmac(...a); };
  setPassword(gas);
  login(gas);
  assert.ok(held < 30, `ロック中の呼び出し ${held}`);
  assert.equal(lock.hasLock(), false);
});

/* ---------- 不正な入力 ---------- */

test('型や長さがおかしい入力を断る', () => {
  const gas = setup();
  const badEmails = [undefined, null, 5, {}, [OWNER], '', 'no-at', 'a@b', 'a b@example.com', 'a@example.com,b@example.com', 'a'.repeat(300) + '@example.com'];
  for (const email of badEmails) {
    throwsCode(() => call(gas, 'login', { email, password: PASS }), 'bad_request');
    throwsCode(() => call(gas, 'reset_request', { email }), 'bad_request');
  }
  for (const password of [undefined, null, 5, {}, '', 'a'.repeat(100000)]) {
    throwsCode(() => call(gas, 'login', { email: OWNER, password }), 'bad_request');
  }
  for (const value of [undefined, null, 5, {}, [], '', 'a'.repeat(100000)]) {
    throwsCode(() => call(gas, 'verify', { challenge: value, code: '123456' }), 'invalid_code');
    throwsCode(() => call(gas, 'verify', { challenge: 'x', code: value }), 'invalid_code');
  }
  for (const params of [undefined, null, 'x', 5]) throwsCode(() => call(gas, 'login', params), 'bad_request');
  for (const action of ['', 'nothing', undefined, '__proto__']) throwsCode(() => call(gas, action, {}), 'bad_request');
  assert.equal(gas.mails.length, 0);
});

/* ---------- ほかのファイルが使う関数 ---------- */

test('auth_listUsersWithTab と auth_healthAllowlist', () => {
  const gas = setup();
  addUser(gas, 'a@example.com', 'projects');
  addUser(gas, 'b@example.com', 'ga4');
  addUser(gas, 'c@example.com', '全部', '停止');
  addUser(gas, '', '全部');
  assert.deepEqual([...gas.ctx.auth_listUsersWithTab('projects')].map((u) => u.email), [OWNER, 'a@example.com']);
  assert.equal(gas.ctx.auth_healthAllowlist(), true);
  addUser(gas, OWNER, '全部', '停止'); // 同じアドレスに停止の行があれば使えない
  rows(gas)[2][2] = '停止';
  rows(gas)[3][2] = '停止';
  assert.equal(gas.ctx.auth_healthAllowlist(), false);
  assert.equal(gas.ctx.auth_listUsersWithTab('projects').length, 0);
});

test('乱数に Math.random を使わず、関数名は auth_ で始まる', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'auth.js'), 'utf8');
  assert.ok(!/Math\.random\(/.test(source));
  for (const [, name] of source.matchAll(/^(?:function|const|let|var)\s+(\w+)/gm)) {
    assert.match(name, /^auth_/);
  }
});
