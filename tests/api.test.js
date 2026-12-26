'use strict';
// 全ファイルを1つの名前空間に読み込み、doPost / doGet を通して確かめる（すべて架空の値）
const test = require('node:test');
const assert = require('node:assert');
const { backend } = require('./fixtures/fake_backend');

const TABS = { ga4_daily: 'ga4', ga4_pages: 'ga4', ga4_channels: 'ga4', ga4_conversions: 'ga4', ga4_ai: 'ga4', mail: 'mail', sales: 'sales', consult: 'consult', projects: 'projects', project_update: 'projects', project_import: 'projects' };

test('GET はどの type でもデータを返さない', () => {
  const b = backend();
  for (const type of ['daily', 'pages', 'channels', 'conversions', 'ai', 'health', '']) {
    const res = JSON.parse(b.gas.ctx.doGet({ parameter: { type } }).text);
    assert.deepStrictEqual([res.ok, res.error, res.data], [false, 'login_required', undefined]);
  }
});

test('認証が必要な操作は、トークンなし・でたらめなトークンを拒否する', () => {
  const b = backend();
  for (const action of [...Object.keys(TABS), 'logout', 'me']) {
    for (const token of [undefined, '', 'x'.repeat(44), 123, { a: 1 }]) {
      const res = b.post({ action, token, month: '2612', summary: true });
      assert.deepStrictEqual([res.ok, res.error], [false, 'login_required'], action);
    }
  }
});

test('ログインして全タブのデータが取れる／権限のないタブは forbidden', () => {
  const b = backend();
  const token = b.login('owner@example.com');
  for (const action of Object.keys(TABS).filter((a) => !a.startsWith('project_'))) {
    const res = b.post({ action, token, month: '2612' });
    assert.strictEqual(res.ok, true, action + ' ' + res.error);
  }
  const limited = b.addUser('limited@example.com', 'mail');
  for (const [action, tab] of Object.entries(TABS)) {
    const res = b.post({ action, token: limited, month: '2612', summary: true });
    assert.strictEqual(res.ok ? 'ok' : res.error, tab === 'mail' ? 'ok' : 'forbidden', action);
  }
});

test('不明な操作・壊れた本文・内部エラーの中身は返さない', () => {
  const b = backend({ runReport: () => { throw new Error('secret internal detail'); } });
  assert.strictEqual(b.post({ action: 'constructor' }).error, 'bad_request');
  assert.strictEqual(b.post({ action: '__proto__' }).error, 'bad_request');
  assert.strictEqual(JSON.parse(b.gas.ctx.doPost({ postData: { contents: 'null' } }).text).ok, false);
  assert.strictEqual(JSON.parse(b.gas.ctx.doPost({ postData: { contents: '{' } }).text).error, 'bad_request');
  const res = b.post({ action: 'ga4_daily', token: b.login('owner@example.com') });
  assert.strictEqual(res.error, 'server_error');
  assert.doesNotMatch(JSON.stringify(res), /secret|stack/);
});

test('AI分析の内部エラー文は返さない', () => {
  const b = backend({ fetchAll: () => { throw new Error('https://example.invalid/?key=SECRETKEY'); } });
  b.gas.props.set('GEMINI_API_KEY', 'dummy');
  b.gas.props.set('ANTHROPIC_API_KEY', 'dummy');
  const res = b.post({ action: 'ga4_ai', token: b.login('owner@example.com') });
  assert.strictEqual(res.ok, true);
  assert.doesNotMatch(JSON.stringify(res), /SECRETKEY/);
});

test('health は合否だけを返し、全部そろえば全て true。トリガーは1つ', () => {
  const b = backend();
  const res = b.post({ action: 'health' });
  assert.deepStrictEqual(res.data, { authScopes: true, allowlist: true, mailTotals: true, mailNoErrors: true, salesTotals: true, projects: true, ga4: true, reminder: true });
  b.gas.advance(61e3);
  b.post({ action: 'health' });
  assert.strictEqual(b.gas.triggers.length, 1);
});

test('health は60秒キャッシュする', () => {
  let calls = 0;
  const b = backend({ runReport: () => { calls++; return b.report(); } });
  b.post({ action: 'health' });
  const after = calls;
  b.post({ action: 'health' });
  assert.strictEqual(calls, after);
});

test('停止して「可」に戻しても、古いセッションは戻らない', () => {
  const b = backend();
  const token = b.addUser('limited@example.com', 'mail');
  const sheet = b.gas.sheet(b.A, '閲覧許可');
  const row = sheet.getLastRow();
  const edit = () => b.gas.ctx.onEdit({ range: { getSheet: () => sheet } });
  sheet.getRange(row, 3).setValue('停止');
  edit();
  sheet.getRange(row, 3).setValue('可');
  edit();
  assert.strictEqual(b.post({ action: 'me', token }).error, 'login_required');
});

test('再設定を繰り返されても、ログイン用のコードは送れる', () => {
  const b = backend();
  b.login('owner@example.com');
  b.gas.advance(3601e3);
  for (let i = 0; i < 10; i++) b.post({ action: 'reset_request', email: 'owner@example.com' });
  assert.strictEqual(b.post({ action: 'login', email: 'owner@example.com', password: b.password }).ok, true);
});

test('案件の更新と取り込みが doPost を通して保存できる', () => {
  const b = backend();
  const token = b.login('owner@example.com');
  const p = b.post({ action: 'projects', token }).data.projects[0];
  const updated = b.post({ action: 'project_update', token, id: p.id, rev: p.rev, changes: { memo: '=1+1' } });
  assert.strictEqual(updated.data.project.memo, '=1+1');
  assert.strictEqual(b.gas.sheet(b.A, '開発案件').data[1][11], "'=1+1");
  const imported = b.post({ action: 'project_import', token, items: [{ name: '新規の例', source: 'Claude' }] });
  assert.strictEqual(imported.data.added, 1);
});

test('health は不合格も返し、数字は含まない', () => {
  const b = backend({ runReport: () => ({ rows: [] }) });
  b.gas.sheet(b.B, '2612').data = [];
  const res = b.post({ action: 'health' });
  assert.deepStrictEqual([res.data.ga4, res.data.salesTotals], [false, false]);
  assert.ok(Object.values(res.data).every((v) => typeof v === 'boolean'));
});

test('GA4由来の文字は数式として書かない', () => {
  const value = (v) => ({ value: v });
  const b = backend({ runReport: () => ({ rows: [{ dimensionValues: ['=A1', '+B1', '@c'].map(value), metricValues: ['1', '1', '1', '1', '1'].map(value) }] }) });
  b.gas.ctx.exportPageReport();
  assert.deepStrictEqual(b.gas.sheet(b.A, 'GA4_ページ別').data[1].slice(1, 3), ["'=A1", "'+B1"]);
});

test('後ろにある他モールを含む表の値で、楽天の売上を上書きしない', () => {
  const b = backend();
  const days = b.post({ action: 'sales', token: b.login('owner@example.com'), month: '2612' }).data.days;
  assert.deepStrictEqual([days[0].sales, days[18].sales, days[19].sales, days.length], [1000, 19000, null, 31]);
});
