'use strict';
// 架空のシート一式を持つ、偽の本番環境。数字はすべて作り物。
const fs = require('node:fs');
const { createGas, ROOT } = require('./fake_gas');

const A = '1hV4N4iMF64YEUDmV8DEFABg1WUAcHc2027J4UwrbPZo';
const B = '1u4nBHbC53D6EcyCfRT_t3imuLjXgthGWjHHLXj9H2iQ';

function report() {
  const value = (v) => ({ value: v });
  return { rows: [{ dimensionValues: [value('20300101'), value('purchase'), value('x')], metricValues: ['10', '8', '12', '30', '0.5', '60', '1'].map(value) }] };
}

function mailBook() {
  const head = ['ID', '送信日', '件名（要約）', '配信リスト', '形式', '送信数', '開封数', 'クリック数', '送客数', '転換数', '売上', '更新日', 'クーポン負担（手入力）', 'テスト内容・メモ（手入力）', '送客率', '転換率', '売上/通', '配信料', '粗利', '利益'];
  const rows = [
    ['M1', '2030-01-05', '母の日の例', '無料枠', 'HTML', 100, 40, 3, 2, 1, 5000, '2030-01-06', '', '', 0.02, 0.5, 50, 0, 2000, 2000],
    ['M2', '2030-02-05', 'スーパーSALEの例', '購入1回以上', 'HTML', 300, 90, 5, 3, 0, 1000, '2030-02-06', '', '', 0.01, 0, 3.3, 600, 400, -200],
  ];
  const summary = [['見出し'], ['設定'], ['粗利率', 0.4], ['単価', 1], [], ['配信リスト別'],
    ['配信リスト', '配信回数', '送信数', '送客数', '転換数', '売上', '平均', '送客率', '売上/通', '配信料', '利益'], [], [], [],
    ['合計（全リスト）', 2, 400, 5, 1, 6000, 3000, 0.0125, 15, 600, 1800]];
  return {
    'メルマガ実績': [head, ...rows],
    '集計・設定': summary,
    '月別粗利率': [['年月', '粗利率', 'メモ'], ['2030-01', 0.45, '']],
    'AI相談記録': [['日付', '種別', '発言', '宛先', '内容', '期限', '状態', '田邨さんの返事（手入力）'], ['2030-01-01', '相談', 'テストAI', '田邨さん', '例の相談です', '2030-01-20', '返事待ち', '']],
    '開発案件': [['案件ID', '案件名', '分類', '状態', '担当AI', '置き場所', '内容・補足', '次の一手', '期限', '最終確認', '情報源', '田邨さんメモ（手入力）'],
      ['P001', '例の案件', '社内', '進行中', 'Claude', 'https://example.com', '例', '次の例', '2030-01-12', '2029-12', '例', ''],
      ['P002', '<script>alert(1)</script>', '社内', '要確認', '', 'javascript:alert(1)', '', '', '', '2030-01-09', '例', '']],
  };
}

function salesTab(date) {
  const d = (n) => date(`2026-12-${String(n).padStart(2, '0')}T00:00:00+09:00`);
  const upper = [['', '', 'イベント情報', '', '', '目安', '', 'RMS実績'],
    ['', '', '定例イベント', '大型イベント\n楽天負担イベント', '自社イベント', '昨年実績', '週間売上', 'DAILY']];
  const lower = [['', '', '総売上(P/M/S)', 'アクセス人数', '転換率', '客単価', 'RPP広告費']];
  let total = 0;
  const days = [];
  for (let n = 1; n <= 31; n++) {
    const sales = n <= 19 ? 1000 * n : '';
    total += sales || 0;
    upper.push([d(n), '', n % 5 === 0 ? '5のつく日' : '', n === 4 ? 'セール' : '', '', 900 * n, '', sales || 0]);
    days.push([d(n), '', sales, sales ? 50 : '', sales ? 2 : '', sales ? 1000 : '', sales ? 100 : '']);
  }
  return [...upper, ['', '', '', '', '', 0, '', total], [], [], ...lower, ...days, ['平均'], ['合計'], ['目標値'], [], ['売上(他モール含む)'], [], ...days.map((r) => [r[0], '', 999999, 9, 9, 9, 9])];
}

function backend(opts = {}) {
  const files = fs.readdirSync(ROOT).filter((f) => f.endsWith('.js'));
  const gas = createGas({
    now: '2030-01-10T09:00:00+09:00', files,
    runReport: opts.runReport || report,
    fetchAll: opts.fetchAll,
    fetch: () => ({ getResponseCode: () => 200, getContentText: () => '' }),
  });
  gas.addSpreadsheet(A, mailBook());
  const book = gas.addSpreadsheet(B, {});
  book.insertSheet('2612').data = salesTab(gas.date);

  const post = (body) => JSON.parse(gas.ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  const code = () => gas.mails[gas.mails.length - 1].body.match(/\b\d{6}\b/)[0];
  const password = 'test-password-123';

  function login(email) {
    const r = post({ action: 'reset_request', email });
    post({ action: 'reset_confirm', challenge: r.data.challenge, code: code(), password });
    const l = post({ action: 'login', email, password });
    return post({ action: 'verify', challenge: l.data.challenge, code: code() }).data.token;
  }
  function addUser(email, tabs) {
    gas.ctx.auth_ensureSetup();
    gas.sheet(A, '閲覧許可').appendRow([email, '限定', '可', tabs, '']);
    return login(email);
  }
  return { gas, post, login, addUser, code, password, report, A, B };
}

module.exports = { backend };
