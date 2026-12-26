/**
 * AI相談記録のデータ取得。読むだけで、返事はシートに直接書く。
 * 値の変換は api_mail.js の mail_ 関数を使う。
 */
const consult_SHEET_ID = '1hV4N4iMF64YEUDmV8DEFABg1WUAcHc2027J4UwrbPZo';
const consult_TAB = 'AI相談記録';
const consult_OWNER = '田邨';

// [返すキー, 見出し（前方一致）]
const consult_COLUMNS = [
  ['date', '日付'], ['type', '種別'], ['from', '発言'], ['to', '宛先'],
  ['content', '内容'], ['due', '期限'], ['status', '状態'], ['reply', '田邨さんの返事'],
];

function consult_isWaiting(r) {
  if (r.status.indexOf('待ち') >= 0) return true;
  if (r.reply !== '') return false;
  if (/完了|反映|承認|済|中止|却下/.test(r.status)) return false;
  return r.to.indexOf(consult_OWNER) >= 0 || r.type === '相談';
}

function consult_get(params, user) {
  const ss = SpreadsheetApp.openById(consult_SHEET_ID);
  const sheet = ss.getSheetByName(consult_TAB);
  if (!sheet) throw api_error('not_found', 'シート「' + consult_TAB + '」が見つかりません。');
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(mail_norm);
  const index = consult_COLUMNS.map(function (c) {
    const i = headers.findIndex(function (h) { return h.indexOf(c[1]) === 0; });
    if (i < 0) throw new Error('consult: header not found: ' + c[1]);
    return i;
  });

  const records = [];
  values.slice(1).forEach(function (line) {
    const r = {};
    consult_COLUMNS.forEach(function (c, i) {
      const v = line[index[i]];
      // 期限は「今週中」のような自由記述もそのまま残す
      if (c[0] === 'date') r[c[0]] = mail_date(v);
      else if (c[0] === 'due') r[c[0]] = mail_date(v) || mail_text(v) || null;
      else r[c[0]] = mail_text(v);
    });
    if (r.date === null && r.type === '' && r.from === '' && r.to === '' && r.content === '') return;
    r.waiting = consult_isWaiting(r);
    records.push(r);
  });
  return { records: records, sheetUrl: mail_sheetUrl(ss, sheet) };
}
