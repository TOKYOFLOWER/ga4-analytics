/**
 * メルマガ（R-Mail効果測定）のデータ取得。読むだけで、シートには書かない。
 * mail_text などの小さな変換関数は api_sales.js / api_consult.js からも使う。
 */
const mail_SHEET_ID = '1hV4N4iMF64YEUDmV8DEFABg1WUAcHc2027J4UwrbPZo';
const mail_TAB_RESULTS = 'メルマガ実績';
const mail_TAB_SUMMARY = '集計・設定';
const mail_TAB_MARGINS = '月別粗利率';
const mail_TOTAL_ROW = 11;          // 「集計・設定」の合計行
const mail_PROFIT_TOLERANCE = 5;    // 利益の許容差（円）

// [返すキー, 見出し（前方一致）, 値の型]
const mail_COLUMNS = [
  ['id', 'ID', 'text'],
  ['date', '送信日', 'date'],
  ['subject', '件名', 'text'],
  ['list', '配信リスト', 'text'],
  ['format', '形式', 'text'],
  ['sent', '送信数', 'number'],
  ['opens', '開封数', 'number'],
  ['clicks', 'クリック数', 'number'],
  ['visits', '送客数', 'number'],
  ['orders', '転換数', 'number'],
  ['sales', '売上', 'number'],
  ['updated', '更新日', 'date'],
  ['coupon', 'クーポン負担', 'number'],
  ['memo', 'テスト内容', 'text'],
  ['visitRate', '送客率', 'number'],
  ['cvr', '転換率', 'number'],
  ['salesPerSend', '売上/通', 'number'],
  ['fee', '配信料', 'number'],
  ['gross', '粗利', 'number'],
  ['profit', '利益', 'number'],
];

// ---- 値の変換 ----

/** 数式エラー（#N/A、#DIV/0! など） */
function mail_isError(v) {
  return typeof v === 'string' && /^#(N\/A|DIV\/0!|REF!|VALUE!|NAME\?|NUM!|NULL!|ERROR!|SPILL!|CALC!)/.test(v.trim());
}

function mail_isDate(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime());
}

/** 空欄とエラーは空文字 */
function mail_text(v) {
  if (v === null || v === undefined || mail_isError(v)) return '';
  if (mail_isDate(v)) return mail_date(v);
  return String(v).trim();
}

/** 空欄、エラー、数字でないものは null（0にしない） */
function mail_number(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[,\s円¥￥%]/g, '');
  if (s === '') return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
}

/** yyyy-mm-dd（Asia/Tokyo）。日付として読めなければ null */
function mail_date(v) {
  if (mail_isDate(v)) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd');
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?!\d)/.exec(v);
  if (!m) return null;
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

/** 見出し比較用：空白と改行を除き、全角かっこを半角にする */
function mail_norm(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')');
}

function mail_sheetUrl(ss, sheet) {
  return ss.getUrl().replace(/\/edit.*$/, '/edit') + '#gid=' + sheet.getSheetId();
}

// ---- 読み込み ----

function mail_sheet(ss, name) {
  const sheet = ss.getSheetByName(name);
  if (!sheet) throw api_error('not_found', 'シート「' + name + '」が見つかりません。');
  return sheet;
}

/** 実績シートの全セル（values）と、IDか送信日がある行（rows） */
function mail_readResults(ss) {
  const values = mail_sheet(ss, mail_TAB_RESULTS).getDataRange().getValues();
  const headers = values[0].map(mail_norm);
  const index = mail_COLUMNS.map(function (c) {
    const name = mail_norm(c[1]);
    let i = headers.indexOf(name);
    if (i < 0) i = headers.findIndex(function (h) { return h.indexOf(name) === 0; });
    if (i < 0) throw new Error('mail: header not found: ' + c[1]);
    return i;
  });
  const convert = { text: mail_text, number: mail_number, date: mail_date };
  const rows = [];
  values.slice(1).forEach(function (line) {
    const row = {};
    mail_COLUMNS.forEach(function (c, i) { row[c[0]] = convert[c[2]](line[index[i]]); });
    if (row.id === '' && row.date === null) return;
    rows.push(row);
  });
  return { values: values, rows: rows };
}

function mail_month(v) {
  if (mail_isDate(v)) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM');
  const m = /^\s*(\d{4})[-\/](\d{1,2})(?!\d)/.exec(String(v));
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) : null;
}

function mail_get(params, user) {
  const ss = SpreadsheetApp.openById(mail_SHEET_ID);
  const rows = mail_readResults(ss).rows;
  const summary = mail_sheet(ss, mail_TAB_SUMMARY);
  const margins = mail_sheet(ss, mail_TAB_MARGINS);
  const monthlyMargins = [];
  margins.getDataRange().getValues().slice(1).forEach(function (line) {
    const month = mail_month(line[0]);
    if (!month) return;
    monthlyMargins.push({ month: month, rate: mail_number(line[1]), memo: mail_text(line[2]) });
  });
  const updated = rows.map(function (r) { return r.updated; }).filter(Boolean).sort();
  return {
    rows: rows,
    settings: {
      marginRate: mail_number(summary.getRange('B3').getValue()),
      unitCost: mail_number(summary.getRange('B4').getValue()),
    },
    monthlyMargins: monthlyMargins,
    settingsUrl: mail_sheetUrl(ss, margins),
    updatedAt: updated.length ? updated[updated.length - 1] : null,
  };
}

/** 合否だけを返す（数字は返さない） */
function mail_healthCheck() {
  const result = { totalsMatch: false, noErrors: false };
  try {
    const ss = SpreadsheetApp.openById(mail_SHEET_ID);
    const data = mail_readResults(ss);

    const seen = {};
    let noErrors = !data.values.slice(1).some(function (line) {
      return line.some(function (v) { return typeof v === 'string' && v.trim().charAt(0) === '#'; });
    });
    data.rows.forEach(function (r) {
      if (r.id === '') return;
      if (seen['id:' + r.id]) noErrors = false;
      seen['id:' + r.id] = true;
    });
    result.noErrors = noErrors;

    // A〜K の合計行：B 配信回数、C 送信数、F 売上、K 利益
    const total = mail_sheet(ss, mail_TAB_SUMMARY).getRange(mail_TOTAL_ROW, 1, 1, 11).getValues()[0];
    const sum = function (key) {
      return data.rows.reduce(function (a, r) { return a + (r[key] || 0); }, 0);
    };
    const near = function (cell, value, tolerance) {
      const n = mail_number(cell);
      return n !== null && Math.abs(n - value) <= tolerance;
    };
    result.totalsMatch = near(total[1], data.rows.length, 0) &&
      near(total[2], sum('sent'), 0) &&
      near(total[5], sum('sales'), 0.5) &&
      near(total[10], sum('profit'), mail_PROFIT_TOLERANCE);
  } catch (e) {
    console.error('mail_healthCheck: ' + e.message);
  }
  return result;
}
