'use strict';
// すべて架空の数字。実データは使わない。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createGas, ROOT } = require('./fixtures/fake_gas');
const examples = require('./fixtures/api_examples.json');

const FILES = ['api_mail.js', 'api_sales.js', 'api_consult.js'];
const plain = (v) => JSON.parse(JSON.stringify(v));
const keys = (o) => Object.keys(o).sort();

function makeGas() {
  const gas = createGas({ now: '2030-01-10T09:00:00+09:00', files: FILES });
  gas.run(`function api_error(code, message) { const e = new Error(message); e.apiCode = code; return e; }`);
  return gas;
}
const d = (gas, s) => gas.date(s + 'T00:00:00+09:00');
const apiCode = (code) => (e) => e.apiCode === code;

// ---------------- メルマガ ----------------

const MAIL_HEAD = ['ID', '送信日', '件名（要約）', '配信リスト', '形式', '送信数', '開封数', 'クリック数', '送客数', '転換数', '売上', '更新日',
  'クーポン負担（手入力）', 'テスト内容・メモ（手入力）', '送客率', '転換率', '売上/通', '配信料', '粗利', '利益'];

function mailGas(opts = {}) {
  const gas = makeGas();
  const rows = opts.rows || [
    ['M001', d(gas, '2030-01-05'), '母の日（例）', '無料枠', 'HTML', 100, 40, 3, 2, 1, 5000, d(gas, '2030-01-06'), '', '', 0.02, 0.5, 50, 0, 2000, 2000],
    ['M002', d(gas, '2030-01-07'), '初売り（例）', '購入1回以上', 'HTML', 200, 90, 5, 4, 0, '', d(gas, '2030-01-08'), '', 'メモ', 0.02, 0, '', 400, '', -400],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 0, 0],
  ];
  const total = opts.total || [2, 300, 5000, 1600];
  const summary = [[''], [''], ['粗利率', 0.5], ['単価', 2]];
  while (summary.length < 10) summary.push(['']);
  summary.push(['合計', total[0], total[1], 6, 1, total[2], '', '', '', 400, total[3]]);
  const book = gas.addSpreadsheet(gas.run('mail_SHEET_ID'), {
    'メルマガ実績': [MAIL_HEAD, ...rows],
    '集計・設定': summary,
    '月別粗利率': [['年月', '粗利率', 'メモ'], ['2030-01', 0.45, ''], [d(gas, '2030-02-01'), '', '空欄'], ['', '', '']],
  });
  return { gas, book };
}

test('mail_get: 値の形と、IDと日付が空の行の除外', () => {
  const { gas, book } = mailGas();
  const data = plain(gas.ctx.mail_get({}, {}));
  assert.deepStrictEqual(keys(data), keys(examples.mail));
  assert.deepStrictEqual(keys(data.rows[0]), keys(examples.mail.rows[0]));
  assert.strictEqual(data.rows.length, 2);
  assert.strictEqual(data.rows[0].date, '2030-01-05');
  assert.strictEqual(data.rows[0].coupon, null);
  assert.strictEqual(data.rows[1].sales, null);
  assert.strictEqual(data.rows[1].gross, null);
  assert.strictEqual(data.rows[1].profit, -400);
  assert.deepStrictEqual(data.settings, { marginRate: 0.5, unitCost: 2 });
  assert.deepStrictEqual(data.monthlyMargins, [
    { month: '2030-01', rate: 0.45, memo: '' },
    { month: '2030-02', rate: null, memo: '空欄' },
  ]);
  assert.strictEqual(data.settingsUrl, book.getUrl() + '#gid=' + book.getSheetByName('月別粗利率').getSheetId());
  assert.strictEqual(data.updatedAt, '2030-01-08');
});

test('mail_healthCheck: 一致', () => {
  const { gas } = mailGas();
  assert.deepStrictEqual(plain(gas.ctx.mail_healthCheck()), { totalsMatch: true, noErrors: true });
});

test('mail_healthCheck: 利益は±5円まで、通数・送信数・売上の違いは不合格', () => {
  const check = (total) => mailGas({ total }).gas.ctx.mail_healthCheck().totalsMatch;
  assert.strictEqual(check([2, 300, 5000, 1605]), true);
  assert.strictEqual(check([2, 300, 5000, 1606]), false);
  assert.strictEqual(check([3, 300, 5000, 1600]), false);
  assert.strictEqual(check([2, 301, 5000, 1600]), false);
  assert.strictEqual(check([2, 300, 5001, 1600]), false);
  assert.strictEqual(check([2, 300, '#REF!', 1600]), false);
});

test('mail_healthCheck: 数式エラーとIDの重複', () => {
  const { gas } = mailGas();
  const sheet = gas.sheet(gas.run('mail_SHEET_ID'), 'メルマガ実績');
  sheet.getRange(2, 17).setValue('#DIV/0!');
  assert.strictEqual(gas.ctx.mail_healthCheck().noErrors, false);
  assert.strictEqual(gas.ctx.mail_get({}, {}).rows[0].salesPerSend, null);
  sheet.getRange(2, 17).setValue(50);
  sheet.getRange(3, 1).setValue('M001');
  assert.strictEqual(gas.ctx.mail_healthCheck().noErrors, false);
});

test('mail: シートがないとき', () => {
  const gas = makeGas();
  gas.addSpreadsheet(gas.run('mail_SHEET_ID'), {});
  assert.throws(() => gas.ctx.mail_get({}, {}), apiCode('not_found'));
  assert.deepStrictEqual(plain(gas.ctx.mail_healthCheck()), { totalsMatch: false, noErrors: false });
});

// ---------------- 楽天売上 ----------------

/** 架空の月タブ。lower[i] = 下の表の総売上（未指定の日は空欄） */
function monthTab(gas, ym, { lower = [], lastYear, total, days } = {}) {
  const year = 2000 + Number(ym.slice(0, 2));
  const month = Number(ym.slice(2));
  const count = days || new Date(year, month, 0).getDate();
  const date = (i) => d(gas, `${year}-${ym.slice(2)}-${String(i + 1).padStart(2, '0')}`);
  const ly = lastYear || Array.from({ length: count }, () => 100);
  const upper = Array.from({ length: count }, (_, i) =>
    [date(i), '', '', i === 1 ? '大型（例）' : '', i === 0 ? '初売り' : '', ly[i] === undefined ? '' : ly[i], '', 0, '', '']);
  const sum = lower.reduce((a, v) => a + (typeof v === 'number' ? v : 0), 0);
  const rows = Array.from({ length: count }, (_, i) => {
    const v = lower[i] === undefined ? '' : lower[i];
    const has = typeof v === 'number';
    return [date(i), '', v, has ? 50 : '', has ? 2.5 : '#DIV/0!', has ? 1000 : '#N/A', has ? 10 : ''];
  });
  return [
    ['日付', '', 'イベント', '', '', '', '', 'RMS実績', '', ''],
    ['', '', '定例イベント', '大型イベント\n（楽天）', '自社イベント', '昨年実績', '目標', 'DAILY', '', '目標差分'],
    ...upper,
    ['', '', '', '', '', 999999, '', total === undefined ? sum : total, '', ''],
    ['', '', ''],
    ['日付', '', '総売上(P/M/S)', 'アクセス人数', '転換率', '客単価', 'RPP広告費'],
    ...rows,
    ['平均', '', 12345, 1, 1, 1, 1],
    ['合計', '', 99999, 1, 1, 1, 1],
    ['目標値', '', 88888, 1, 1, 1, 1],
  ];
}

function salesGas(tabs) {
  const gas = makeGas();
  const book = gas.addSpreadsheet(gas.run('sales_SHEET_ID'), {});
  Object.entries(tabs(gas)).forEach(([name, data]) => {
    const sheet = book.insertSheet(name);
    sheet.data = data;
  });
  return { gas, book };
}

test('sales_get(month): 空欄は0円にならない、#N/A は null、合計行を日にしない', () => {
  const { gas } = salesGas((g) => ({ '3001': monthTab(g, '3001', { lower: [1000, 0, '#N/A'], lastYear: [900, 800, '#N/A', ''] }) }));
  const data = plain(gas.ctx.sales_get({ month: '3001' }, {}));
  assert.deepStrictEqual(keys(data), keys(examples['sales(month)']));
  assert.deepStrictEqual(keys(data.days[0]), keys(examples['sales(month)'].days[0]));
  assert.strictEqual(data.days.length, 31);
  assert.deepStrictEqual(data.days[0], {
    date: '2030-01-01', lastYear: 900, sales: 1000, visitors: 50, cvr: 2.5, aov: 1000, rpp: 10,
    events: { regular: '', major: '', own: '初売り' },
  });
  assert.strictEqual(data.days[1].sales, 0);
  assert.strictEqual(data.days[1].events.major, '大型（例）');
  assert.strictEqual(data.days[2].sales, null);
  assert.strictEqual(data.days[2].lastYear, null);
  assert.strictEqual(data.days[3].lastYear, null);
  assert.strictEqual(data.days[3].sales, null);
  assert.strictEqual(data.days[3].cvr, null);
  assert.strictEqual(data.days[3].aov, null);
  assert.strictEqual(data.enteredThrough, '2030-01-02');
  assert.deepStrictEqual(data.skippedTabs, []);
  assert.match(data.updatedAt, /^2030-01-10T09:00:\d\d\+09:00$/);
});

test('sales_get(month): 行の位置がずれても読める', () => {
  const { gas } = salesGas((g) => ({ '3001': [['タイトル'], [''], ...monthTab(g, '3001', { lower: [500] })] }));
  const data = gas.ctx.sales_get({ month: '3001' }, {});
  assert.strictEqual(data.days.length, 31);
  assert.strictEqual(data.days[0].sales, 500);
  assert.strictEqual(gas.ctx.sales_healthCheck('3001'), true);
});

test('sales_get(month): 形式の検証と、無いタブ', () => {
  const { gas } = salesGas((g) => ({ '2506': monthTab(g, '2506', { lower: [1] }) }));
  for (const month of [undefined, 3001, '', '30-1', '2613', '2600', '24/6', 'abcd']) {
    assert.throws(() => gas.ctx.sales_get({ month }, {}), apiCode('bad_request'), String(month));
  }
  assert.throws(() => gas.ctx.sales_get({ month: '3001' }, {}), apiCode('not_found'));
  assert.throws(() => gas.ctx.sales_get({ month: '2506' }, {}), apiCode('not_found'));
});

test('sales: 見出しが違うタブは飛ばして skippedTabs に入れる', () => {
  const { gas } = salesGas((g) => {
    const noLower = monthTab(g, '3002', { lower: [1] }).map((r) => r.map((c) => (c === '総売上(P/M/S)' ? '売上' : c)));
    const noUpper = monthTab(g, '3003', { lower: [1] }).map((r) => r.map((c) => (c === '昨年実績' ? '昨年' : c)));
    const swapped = monthTab(g, '3004', { lower: [1] }).map((r) => r.map((c) => (c === 'アクセス人数' ? '件数' : c)));
    return {
      '3004': swapped,
      '3001': monthTab(g, '3001', { lower: [1000] }),
      '3002': noLower,
      '3003': noUpper,
      '3005': monthTab(g, '3001', { lower: [1] }), // タブ名と日付の月が違う
      '2506': monthTab(g, '2506', { lower: [1] }),
      '24/6': [['古い']],
      'メモ': [['x']],
    };
  });
  const summary = plain(gas.ctx.sales_get({ summary: true }, {}));
  assert.deepStrictEqual(summary.months.map((m) => m.month), ['3001']);
  assert.deepStrictEqual(summary.skippedTabs, ['3002', '3003', '3004', '3005']);
  const one = plain(gas.ctx.sales_get({ month: '3002' }, {}));
  assert.deepStrictEqual(one.days, []);
  assert.deepStrictEqual(one.skippedTabs, ['3002']);
  assert.strictEqual(one.enteredThrough, null);
  assert.strictEqual(gas.ctx.sales_healthCheck('3002'), false);
});

test('sales_get(summary): 同じ日数の比較と、未入力の月', () => {
  const { gas } = salesGas((g) => ({
    '3002': monthTab(g, '3002'),
    '3001': monthTab(g, '3001', { lower: [1000, 2000, '', 3000] }),
  }));
  const data = plain(gas.ctx.sales_get({ summary: true }, {}));
  assert.deepStrictEqual(keys(data), keys(examples['sales(summary)']));
  assert.deepStrictEqual(keys(data.months[0]), keys(examples['sales(summary)'].months[0]));
  assert.deepStrictEqual(data.months, [
    { month: '3001', sales: 6000, lastYear: 3100, lastYearSameDays: 300, enteredDays: 3, daysInMonth: 31, enteredThrough: '2030-01-04' },
    { month: '3002', sales: null, lastYear: 2800, lastYearSameDays: null, enteredDays: 0, daysInMonth: 28, enteredThrough: null },
  ]);
});

test('sales_healthCheck: 合計行のH列と±1円', () => {
  const check = (total) => salesGas((g) => ({ '3001': monthTab(g, '3001', { lower: [1000, 2000, '#N/A'], total }) })).gas.ctx.sales_healthCheck('3001');
  assert.strictEqual(check(3000), true);
  assert.strictEqual(check(3001), true);
  assert.strictEqual(check(3002), false);
  assert.strictEqual(check(''), false);
  assert.strictEqual(check('#REF!'), false);
  assert.strictEqual(salesGas(() => ({})).gas.ctx.sales_healthCheck('3001'), false);
});

test('sales_get: 10分キャッシュ、force は読み直す', () => {
  const { gas, book } = salesGas((g) => ({ '3001': monthTab(g, '3001', { lower: [1000] }) }));
  const first = () => gas.ctx.sales_get({ month: '3001' }, {}).days[0].sales;
  const sheet = book.getSheetByName('3001');
  const lowerRow = sheet.data.findIndex((r) => r[2] === 1000) + 1;
  assert.strictEqual(first(), 1000);
  sheet.getRange(lowerRow, 3).setValue(2000);
  assert.strictEqual(first(), 1000);
  assert.strictEqual(gas.ctx.sales_get({ month: '3001', force: true }, {}).days[0].sales, 2000);
  assert.strictEqual(first(), 2000);
  sheet.getRange(lowerRow, 3).setValue(3000);
  gas.advance(601 * 1000);
  assert.strictEqual(first(), 3000);
});

test('sales_get: 100KBを超える結果は分割してキャッシュする', () => {
  const long = 'イベント'.repeat(2000);
  const { gas, book } = salesGas((g) => {
    const tab = monthTab(g, '3001', { lower: [1000] });
    tab.forEach((r, i) => { if (i >= 2 && i < 33) r[2] = long; });
    return { '3001': tab };
  });
  const data = plain(gas.ctx.sales_get({ month: '3001' }, {}));
  assert.ok(Buffer.byteLength(JSON.stringify(data)) > 100 * 1024);
  assert.ok(gas.cache.size > 2);
  book.sheets = [];
  assert.deepStrictEqual(plain(gas.ctx.sales_get({ month: '3001' }, {})), data);
  // 一部が消えたら読み直す
  const part = [...gas.cache.keys()].find((k) => k.endsWith('_1'));
  gas.cache.delete(part);
  assert.throws(() => gas.ctx.sales_get({ month: '3001' }, {}), apiCode('not_found'));
});

// ---------------- AI相談記録 ----------------

const CONSULT_HEAD = ['日付', '種別', '発言', '宛先', '内容', '期限', '状態', '田邨さんの返事（手入力）'];

test('consult_get: 値の形と waiting の判定', () => {
  const gas = makeGas();
  const cases = [
    // [種別, 宛先, 状態, 返事, 期待]
    ['報告', 'AI', '返事待ち', 'あり', true],
    ['相談', 'AI', '', '', true],
    ['連絡', '田邨さん', '対応中', '', true],
    ['相談', '田邨さん', '対応中', '了解', false],
    ['相談', '田邨さん', '完了', '', false],
    ['相談', '田邨さん', '反映した', '', false],
    ['相談', '田邨さん', '承認', '', false],
    ['相談', '田邨さん', '対応済', '', false],
    ['相談', '田邨さん', '中止', '', false],
    ['相談', '田邨さん', '却下', '', false],
    ['報告', 'AI', '', '', false],
  ];
  const book = gas.addSpreadsheet(gas.run('consult_SHEET_ID'), {
    'AI相談記録': [
      CONSULT_HEAD,
      ...cases.map(([type, to, status, reply]) => [d(gas, '2030-01-01'), type, 'テストAI', to, '<script>例</script>', '', status, reply]),
      ['', '', '', '', '', '', '', ''],
      ['2030/1/2', '報告', 'テストAI', 'AI', '例', d(gas, '2030-01-10'), '', ''],
    ],
  });
  const data = plain(gas.ctx.consult_get({}, {}));
  assert.deepStrictEqual(keys(data), keys(examples.consult));
  assert.deepStrictEqual(keys(data.records[0]), keys(examples.consult.records[0]));
  assert.strictEqual(data.records.length, cases.length + 1);
  assert.deepStrictEqual(data.records.slice(0, cases.length).map((r) => r.waiting), cases.map((c) => c[4]));
  assert.strictEqual(data.records[0].due, null);
  assert.strictEqual(data.records[0].content, '<script>例</script>');
  assert.strictEqual(data.records.at(-1).date, '2030-01-02');
  assert.strictEqual(data.records.at(-1).due, '2030-01-10');
  assert.strictEqual(data.sheetUrl, book.getUrl() + '#gid=' + book.getSheetByName('AI相談記録').getSheetId());
});

// ---------------- 名前の接頭辞 ----------------

test('トップレベルの関数・定数は接頭辞付きで重複しない', () => {
  const seen = new Set();
  for (const file of FILES) {
    const prefix = file.replace(/^api_|\.js$/g, '') + '_';
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const [, name] of source.matchAll(/^(?:function|const|let|var)\s+([A-Za-z0-9_]+)/gm)) {
      assert.ok(name.startsWith(prefix), `${file}: ${name}`);
      assert.ok(!seen.has(name), `重複: ${name}`);
      seen.add(name);
    }
  }
});
