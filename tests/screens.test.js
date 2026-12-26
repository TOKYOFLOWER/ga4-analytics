'use strict';
// 画面（core.js と各タブ）を、偽DOMと偽の本番環境で実際に描く。データはすべて架空。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT } = require('./fixtures/fake_gas');
const { backend } = require('./fixtures/fake_backend');

const NOW = Date.parse('2030-01-10T09:00:00+09:00');
const EVIL = '<img src=x onerror=alert(1)>';
const OWNER = 'owner@example.com';

// ---------- 最小の偽DOM。innerHTML を書いたら失敗する ----------
class Node {
  constructor() { this.childNodes = []; this.parentNode = null; }
  appendChild(child) { child.parentNode = this; this.childNodes.push(child); return child; }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
  get isConnected() { for (let n = this; n; n = n.parentNode) if (n.isRoot) return true; return false; }
}
class Text extends Node {
  constructor(text) { super(); this.text = String(text); }
  get textContent() { return this.text; }
}
class Element extends Node {
  constructor(tag) {
    super();
    Object.assign(this, { tag, nodeType: 1, attrs: {}, listeners: {}, className: '', style: {}, value: '', hidden: false, disabled: false });
    this.classList = { add: (c) => { this.className += ' ' + c; } };
  }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) {
    this.childNodes.forEach((c) => { c.parentNode = null; });
    this.childNodes = [];
    if (String(v) !== '') this.appendChild(new Text(v));
  }
  set innerHTML(v) { throw new Error('innerHTML は使わない'); }
  set outerHTML(v) { throw new Error('outerHTML は使わない'); }
  insertAdjacentHTML() { throw new Error('insertAdjacentHTML は使わない'); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  querySelector() { return null; }
  focus() {}
  scrollIntoView() {}
}

const all = (node, pred, out = []) => {
  if (node instanceof Element && pred(node)) out.push(node);
  node.childNodes.forEach((c) => all(c, pred, out));
  return out;
};
const byClass = (node, name) => all(node, (n) => n.className.split(' ').includes(name));

// ---------- 偽のブラウザ ----------
function browser(b, token, { fail } = {}) {
  const body = new Element('body');
  body.isRoot = true;
  const ids = {};
  const byId = (id) => {
    if (!ids[id]) {
      ids[id] = new Element('div');
      body.appendChild(ids[id]);
    }
    return ids[id];
  };
  // core が id で参照する部品（作ったタブは木の中から探す）
  const find = (id) => all(body, (n) => n.attrs.id === id)[0] || byId(id);
  const listeners = {};
  const calls = [];
  const charts = [];
  const warnings = [];
  const store = new Map([['gtf_token', token]]);
  class Chart {
    constructor(canvas, config) { this.config = config; charts.push(this); }
    destroy() { this.destroyed = true; }
  }
  Chart.defaults = {};
  class FixedDate extends Date {
    constructor(...a) { super(...(a.length ? a : [NOW])); }
    static now() { return NOW; }
  }
  const window = { addEventListener() {}, Chart };
  const context = vm.createContext({
    window, Chart, Node, Date: FixedDate, AbortController, setTimeout, clearTimeout,
    console: { warn: (...a) => warnings.push(a), error: (...a) => warnings.push(a), log() {} },
    document: {
      body,
      getElementById: find,
      createElement: (tag) => new Element(tag),
      createTextNode: (t) => new Text(t),
      addEventListener: (type, fn) => { listeners[type] = fn; },
      querySelectorAll: () => [],
    },
    location: { hash: '', hostname: 'localhost', protocol: 'http:', reload() {} },
    history: { replaceState() {} },
    navigator: {},
    sessionStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
    fetch: async (url, options) => {
      const request = JSON.parse(options.body);
      calls.push(request.action);
      const reply = fail === request.action ? { ok: false, error: 'server_error', message: '例の失敗' } : b.post(request);
      return { json: async () => reply };
    },
  });
  // ブラウザと同じく window.App を App として参照できるようにする
  Object.defineProperty(context, 'App', { get: () => window.App });
  const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs', 'js', file), 'utf8'), context, { filename: file });
  ['core.js', 'tab-ga4.js', 'tab-mail.js', 'tab-sales.js', 'tab-consult.js', 'tab-projects.js'].forEach(run);
  listeners.DOMContentLoaded();

  const idle = async () => {
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  };
  const panel = (id) => find('panel-' + id);
  const open = async (id) => {
    find('tab-' + id).listeners.click();
    await idle();
    return panel(id);
  };
  return { find, panel, open, idle, calls, charts, warnings, app: window.App };
}

// ---------- 架空のデータ ----------
function setup() {
  const value = (v) => ({ value: String(v) });
  const row = (dims, metrics) => ({ dimensionValues: dims.map(value), metricValues: metrics.map(value) });
  const runReport = (request) => {
    const dims = request.dimensions.map((d) => d.name).join(',');
    if (dims === 'date') return { rows: [row(['20300101'], [10, 8, 12, 30, 0.5, 60, 1])] };
    if (dims === 'pagePath,pageTitle') return { rows: [row(['/' + EVIL, EVIL], [20, 8, 9, 30, 0.4])] };
    if (dims === 'date,eventName') return { rows: [row(['20300101', EVIL], [1, 1])] };
    return { rows: [row([EVIL, 'src', 'med'], [12, 10, 8, 1, 0.5])] };
  };
  const text = '### ' + EVIL + '\n- **' + EVIL + '**\n\n| a | b |\n|---|---|\n| ' + EVIL + ' | [x](javascript:alert(1)) |';
  const response = (json) => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(json) });
  const fetchAll = (requests) => requests.map((r) => (r.url.includes('generativelanguage')
    ? response({ candidates: [{ content: { parts: [{ text }] } }] })
    : response({ content: [{ type: 'text', text }] })));

  const b = backend({ runReport, fetchAll });
  b.gas.props.set('GEMINI_API_KEY', 'fake');
  b.gas.props.set('ANTHROPIC_API_KEY', 'fake');
  b.gas.sheet(b.A, 'メルマガ実績').appendRow(['M3', '2030-01-08', EVIL, EVIL, 'HTML', 100, 10, 1, 1, 0, '', '2030-01-09', '', '', 0.01, 0, '', 0, '', '']);
  b.gas.sheet(b.A, 'AI相談記録').appendRow(['2030-01-02', EVIL, EVIL, '田邨さん', EVIL, EVIL, '返事待ち', EVIL]);
  b.gas.sheet(b.B, '2612').data[2][4] = EVIL; // 1日の自社イベント
  return b;
}

function assertSafe(root) {
  assert.deepStrictEqual(all(root, (n) => ['img', 'script', 'iframe'].includes(n.tag)), []);
  assert.deepStrictEqual(all(root, (n) => n.tag === 'a' && !/^https?:\/\//.test(n.attrs.href)), []);
}

function assertShown(panel) {
  assert.strictEqual(byClass(panel, 'tab-loading').length, 0, '読み込みが終わっていない');
  assert.strictEqual(byClass(panel, 'alert').filter((n) => n.textContent.startsWith('エラー')).length, 0, panel.textContent);
}

test('core：ログイン済みなら5つのタブを作り、開いたタブだけ読む', async () => {
  const b = setup();
  const page = browser(b, b.login(OWNER));
  await page.idle();
  assert.strictEqual(page.find('app-shell').hidden, false);
  assert.deepStrictEqual(page.find('tablist').childNodes.map((n) => n.textContent), ['アクセス解析', 'メルマガ', '楽天売上', 'AI相談記録', '開発案件']);
  assert.ok(page.calls.includes('ga4_daily'));
  assert.ok(!page.calls.includes('mail') && !page.calls.includes('sales') && !page.calls.includes('consult'));
});

test('各タブが偽の backend の返り値で描け、外部の文字をHTMLにしない', async () => {
  const b = setup();
  const page = browser(b, b.login(OWNER));
  await page.idle();
  const expected = {
    ga4: ['対象の店：公式サイト', 'ページ別アクセスランキング', 'AI分析レポート'],
    mail: ['対象の店：楽天店', '赤字だった配信の割合', 'テーマ別の比較', '途中経過', '参考'],
    sales: ['対象の店：楽天店', '昨年の同じ日数との比較', '月別の売上の推移'],
    consult: ['田邨さんの返事待ち', 'すべての記録'],
  };
  for (const [id, words] of Object.entries(expected)) {
    const panel = await page.open(id);
    assertShown(panel);
    for (const word of words) assert.ok(panel.textContent.includes(word), id + '：' + word);
    assert.ok(panel.textContent.includes(EVIL), id + '：外部の文字が文字のまま出る');
    assertSafe(panel);
  }
  assert.ok(page.charts.length >= 6);
  assert.deepStrictEqual(page.warnings, []);
});

test('データがなくても各タブは例外なく描ける', async () => {
  const b = setup();
  const token = b.login(OWNER);
  for (const name of ['メルマガ実績', 'AI相談記録']) b.gas.sheet(b.A, name).data.length = 1;
  b.gas.sheet(b.B, '2612').data = [['違う見出し']];
  const page = browser(b, token);
  await page.idle();
  for (const id of ['mail', 'sales', 'consult']) {
    const panel = await page.open(id);
    assertShown(panel);
    assert.ok(byClass(panel, 'empty').length > 0, id);
  }
  assert.deepStrictEqual(page.warnings, []);
});

test('1つのタブが失敗しても、他のタブは使える', async () => {
  const b = setup();
  const page = browser(b, b.login(OWNER), { fail: 'mail' });
  await page.idle();
  assert.ok((await page.open('mail')).textContent.includes('エラー：例の失敗'));
  const sales = await page.open('sales');
  assertShown(sales);
  assert.ok(sales.textContent.includes('メルマガの配信日は取得できませんでした'));
});

test('メルマガの権限がない人には、配信日を取りにいかない', async () => {
  const b = setup();
  const page = browser(b, b.addUser('limited@example.com', 'sales'));
  await page.idle();
  assert.deepStrictEqual(page.find('tablist').childNodes.map((n) => n.textContent), ['楽天売上']);
  assertShown(page.panel('sales'));
  assert.ok(!page.calls.includes('mail'));
  assert.ok(!page.panel('sales').textContent.includes('メルマガ配信日'));
});

// ---------- メルマガ ----------
function mailLogic() {
  let tab;
  const App = { el() {}, registerTab: (t) => { tab = t; } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs', 'js', 'tab-mail.js'), 'utf8'), { App });
  return tab.logic;
}

test('メルマガ：件名のテーマ分け', () => {
  const { themeOf } = mailLogic();
  const cases = {
    '5の日です': '5や0のつく日・18の日',
    '本日は５の日': '5や0のつく日・18の日',
    '15日までの受付': 'その他',
    '15の日のお知らせ': 'その他',
    'ワンダフルデー開催': '楽天の定例イベント',
    '毎月のいちばの日': '楽天の定例イベント',
    'イーグルス勝利の翌日': '楽天の定例イベント',
    '500円OFF': '値引き・クーポン',
    '全品１０％ＯＦＦ': '値引き・クーポン',
    'クーポン配布中': '値引き・クーポン',
    '開店20周年': '値引き・クーポン',
    '決算セール': '値引き・クーポン',
    'Summer Sale': '値引き・クーポン',
    // 上にあるテーマが優先
    '母の日クーポン': '母の日',
    'スーパーSALE開催': 'スーパーSALE・マラソン・ブラックフライデー',
    '5の日はクーポン': '5や0のつく日・18の日',
    'ワンダフルデーのクーポン': '楽天の定例イベント',
  };
  for (const [subject, theme] of Object.entries(cases)) assert.strictEqual(themeOf(subject), theme, subject);
});

test('メルマガ：テーマ別の通数と売上の合計が、全体と一致する', async () => {
  const b = setup();
  const subjects = ['母の日', '5の日', 'いちばの日', '500円OFF', '15日のお知らせ', ''];
  subjects.forEach((subject, i) => b.gas.sheet(b.A, 'メルマガ実績').appendRow(
    ['T' + i, '2030-01-09', subject, '無料枠', 'HTML', 100, 10, 1, 1, 0, 1000 + i, '2030-01-09', '', '', 0.01, 0, 10, 0, 400, 400]));
  const rows = b.gas.sheet(b.A, 'メルマガ実績').data.slice(1);
  const page = browser(b, b.login(OWNER));
  await page.idle();
  const panel = await page.open('mail');

  const card = byClass(panel, 'card').find((c) => c.textContent.startsWith('テーマ別の比較'));
  const themes = all(all(card, (n) => n.tag === 'tbody')[0], (n) => n.tag === 'tr')
    .map((tr) => all(tr, (n) => n.tag === 'td').map((td) => td.textContent));
  const total = (i) => themes.reduce((sum, cells) => sum + Number(cells[i].replace(/[^0-9-]/g, '')), 0);
  assert.strictEqual(total(1), rows.length);
  assert.strictEqual(total(2), rows.reduce((sum, r) => sum + Number(r[10] || 0), 0));
});

test('メルマガ：グラフの吹き出しは、円は四捨五入、送客率は小数2桁', async () => {
  const b = setup();
  const page = browser(b, b.login(OWNER));
  await page.idle();
  await page.open('mail');
  const chart = (type) => page.charts.find((c) => c.config.type === type && c.config.options.plugins.tooltip);
  const text = (type, label, y) => chart(type).config.options.plugins.tooltip.callbacks.label({ dataset: { label }, parsed: { y } });
  assert.strictEqual(text('bar', '売上（円）', 10751.6), '売上：10,752円');
  assert.strictEqual(text('bar', '利益（円）', -1200.4), '利益：-1,200円');
  assert.strictEqual(text('line', '送客率（%）', 0.6329), '送客率：0.63%');
  assert.strictEqual(text('line', '目標1.5%', 1.5), '目標1.5%：1.50%');
  assert.strictEqual(text('line', '送客率（%）', null), '送客率：—');
});
