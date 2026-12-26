/**
 * 開発案件の一覧・更新・取り込み。書き込むのは「開発案件」シートだけ。
 * 期限と最終確認は文字として扱う（yyyy-mm-dd か yyyy-mm）。
 */
const projects_SHEET_ID = '1hV4N4iMF64YEUDmV8DEFABg1WUAcHc2027J4UwrbPZo';
const projects_TAB = '開発案件';
const projects_STATUSES = ['進行中', '一部稼働', '開発中', '要確認', '保留', '完了', '中止'];
const projects_ACTIVE = ['進行中', '一部稼働', '開発中']; // 「止まっている」の対象
const projects_STALE_DAYS = 14;
const projects_UPDATABLE = ['status', 'next', 'due', 'last', 'memo'];
const projects_IMPORTABLE = ['name', 'category', 'status', 'ai', 'place', 'summary', 'next', 'due', 'last'];
const projects_MAX_ITEMS = 300;
const projects_LIMITS = { name: 100, category: 50, status: 10, ai: 50, place: 500, summary: 500, next: 500, due: 10, last: 10, source: 50, memo: 2000 };

// [返すキー, 見出し（前方一致）]
const projects_COLUMNS = [
  ['id', '案件ID'], ['name', '案件名'], ['category', '分類'], ['status', '状態'],
  ['ai', '担当AI'], ['place', '置き場所'], ['summary', '内容'], ['next', '次の一手'],
  ['due', '期限'], ['last', '最終確認'], ['source', '情報源'], ['memo', '田邨さんメモ'],
];

// ---------- 値の変換 ----------

/** シートの値を文字にする。書き込み時に付けた ' は取り除く */
function projects_text(value, display) {
  if (value === null || value === undefined) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') {
    // 「yyyy-mm」が日付に変換されていた場合は、表示どおりの月として扱う
    const m = /^(\d{4})[-\/](\d{1,2})$/.exec(String(display || '').trim());
    if (m) return m[1] + '-' + ('0' + m[2]).slice(-2);
    return Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd');
  }
  const s = String(value).replace(/\r\n?/g, '\n').trim();
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
}

/** 受け取った値を整える。先頭の ' はシートが消すので、最初から除く */
function projects_clean(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') throw api_error('bad_request', '値は文字で送ってください');
  return value.replace(/\r\n?/g, '\n').trim().replace(/^['\s]+/, '');
}

/** 数式として解釈される文字は、先頭に ' を付ける */
function projects_cell(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/** yyyy-mm-dd / yyyy-mm を日数にする。yyyy-mm は月の末日。読めなければ null */
function projects_dayNumber(text) {
  const m = /^(\d{4})[-\/](\d{1,2})(?:[-\/](\d{1,2}))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const d = m[3] === undefined ? lastDay : Number(m[3]);
  if (d < 1 || d > lastDay) return null;
  return Math.round(Date.UTC(y, mo - 1, d) / 86400000);
}

function projects_today() {
  return projects_dayNumber(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'));
}

function projects_isStale(p, today) {
  const last = projects_dayNumber(p.last);
  return projects_ACTIVE.indexOf(p.status) >= 0 && last !== null && today - last >= projects_STALE_DAYS;
}

function projects_validate(key, value) {
  if (value.length > projects_LIMITS[key]) {
    throw api_error('bad_request', '「' + key + '」が長すぎます（' + projects_LIMITS[key] + '文字まで）');
  }
  if (key === 'status' && projects_STATUSES.indexOf(value) < 0) {
    throw api_error('bad_request', '状態の値が正しくありません');
  }
  if ((key === 'due' || key === 'last') && value !== '' &&
      !(/^\d{4}-\d{2}(-\d{2})?$/.test(value) && projects_dayNumber(value) !== null)) {
    throw api_error('bad_request', '日付は yyyy-mm-dd か yyyy-mm で入力してください');
  }
  if (key === 'name' && value === '') throw api_error('bad_request', '案件名がありません');
}

// ---------- 読み込み ----------

function projects_rev(p) {
  const source = JSON.stringify(projects_COLUMNS.map(function (c) { return p[c[0]]; }));
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, source, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes).slice(0, 16);
}

function projects_load() {
  const ss = SpreadsheetApp.openById(projects_SHEET_ID);
  const sheet = ss.getSheetByName(projects_TAB);
  if (!sheet) throw api_error('not_found', 'シート「' + projects_TAB + '」が見つかりません');
  const range = sheet.getDataRange();
  const values = range.getValues();
  const display = range.getDisplayValues();
  const headers = values[0].map(function (h) { return String(h).trim(); });
  const col = {};
  projects_COLUMNS.forEach(function (c) {
    const i = headers.findIndex(function (h) { return h.indexOf(c[1]) === 0; });
    if (i < 0) throw new Error('projects: header not found: ' + c[1]);
    col[c[0]] = i;
  });
  const records = [];
  for (let r = 1; r < values.length; r++) {
    const p = {};
    projects_COLUMNS.forEach(function (c) {
      p[c[0]] = projects_text(values[r][col[c[0]]], display[r][col[c[0]]]);
    });
    if (p.id === '' && p.name === '') continue;
    p.rev = projects_rev(p);
    records.push({ row: r + 1, data: p });
  }
  return { ss: ss, sheet: sheet, col: col, width: headers.length, records: records };
}

function projects_get(params, user) {
  const book = projects_load();
  return {
    projects: book.records.map(function (r) { return r.data; }),
    sheetUrl: book.ss.getUrl() + '#gid=' + book.sheet.getSheetId(),
    updatedAt: Utilities.formatDate(new Date(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX"),
  };
}

// ---------- 書き込み ----------

function projects_withLock(fn) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (e) {
    throw api_error('conflict', '別の保存が進行中です。少し待ってからやり直してください');
  }
  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

/** 指定した項目のセルだけを書く。書式を文字にして、日付への自動変換を防ぐ */
function projects_writeFields(book, record, changes) {
  Object.keys(changes).forEach(function (key) {
    const range = book.sheet.getRange(record.row, book.col[key] + 1);
    range.setNumberFormat('@');
    range.setValue(projects_cell(changes[key]));
    record.data[key] = changes[key];
  });
  record.data.rev = projects_rev(record.data);
}

function projects_update(params, user) {
  const p = params || {};
  const changes = p.changes;
  if (typeof p.id !== 'string' || p.id === '' || typeof p.rev !== 'string' ||
      !changes || typeof changes !== 'object') {
    throw api_error('bad_request', '更新の指定が正しくありません');
  }
  const keys = projects_UPDATABLE.filter(function (k) { return Object.prototype.hasOwnProperty.call(changes, k); });
  if (keys.length === 0) throw api_error('bad_request', '更新する項目がありません');

  return projects_withLock(function () {
    const book = projects_load();
    const found = book.records.filter(function (r) { return r.data.id === p.id; });
    if (found.length === 0) throw api_error('not_found', '案件が見つかりません');
    if (found.length > 1) throw api_error('conflict', '案件IDが重複しています。シートを確認してください');
    const record = found[0];
    if (record.data.rev !== p.rev) {
      throw api_error('conflict', 'ほかの場所で内容が変わっています。読み直してからやり直してください');
    }
    const next = {};
    keys.forEach(function (k) {
      const value = projects_clean(changes[k]);
      if (value === record.data[k]) return;
      projects_validate(k, value);
      next[k] = value;
    });
    projects_writeFields(book, record, next);
    return { project: record.data };
  });
}

/** 書き始める前に、全部の項目を整えて調べる */
function projects_parseItem(item) {
  if (!item || typeof item !== 'object') throw api_error('bad_request', '取り込む内容が正しくありません');
  const id = projects_clean(item.id);
  const rev = projects_clean(item.rev);
  if (id !== '' && rev === '') throw api_error('bad_request', '更新には rev が必要です');
  const fields = {};
  projects_IMPORTABLE.concat(['source']).forEach(function (k) {
    const value = projects_clean(item[k]);
    if (value !== '') fields[k] = value; // 空欄で既存の値を消さない
  });
  if (id === '' && !fields.name) throw api_error('bad_request', '案件名がありません');
  return { id: id, rev: rev, fields: fields };
}

function projects_import(params, user) {
  const items = params && params.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > projects_MAX_ITEMS) {
    throw api_error('bad_request', '取り込む件数は1〜' + projects_MAX_ITEMS + '件にしてください');
  }
  const parsed = items.map(projects_parseItem);

  return projects_withLock(function () {
    const book = projects_load();
    const conflicts = [];
    const updates = [];
    const adds = [];

    // 先に全部を調べ、問題があれば1件も書かない
    parsed.forEach(function (item) {
      if (item.id === '') {
        const fields = Object.assign({ status: '要確認' }, item.fields);
        Object.keys(fields).forEach(function (k) { projects_validate(k, fields[k]); });
        adds.push(fields);
        return;
      }
      const found = book.records.filter(function (r) { return r.data.id === item.id; });
      const taken = updates.some(function (u) { return u.record.data.id === item.id; });
      if (found.length !== 1 || found[0].data.rev !== item.rev || taken) {
        conflicts.push(item.id);
        return;
      }
      const changes = {};
      Object.keys(item.fields).forEach(function (k) {
        if (item.fields[k] === found[0].data[k]) return;
        projects_validate(k, item.fields[k]);
        changes[k] = item.fields[k];
      });
      if (Object.keys(changes).some(function (k) { return k !== 'source'; })) {
        updates.push({ record: found[0], changes: changes });
      }
    });

    updates.forEach(function (u) { projects_writeFields(book, u.record, u.changes); });
    if (adds.length) projects_appendRows(book, adds);
    return { added: adds.length, updated: updates.length, conflicts: conflicts };
  });
}

function projects_appendRows(book, adds) {
  let max = book.records.reduce(function (m, r) {
    const match = /^P(\d+)$/.exec(r.data.id);
    return match ? Math.max(m, Number(match[1])) : m;
  }, 0);
  const rows = adds.map(function (fields) {
    max += 1;
    const line = [];
    for (let i = 0; i < book.width; i++) line.push('');
    projects_COLUMNS.forEach(function (c) {
      const value = c[0] === 'id' ? 'P' + String(max).padStart(3, '0') : fields[c[0]] || '';
      line[book.col[c[0]]] = projects_cell(value);
    });
    return line;
  });
  const start = book.sheet.getLastRow() + 1;
  const over = start + rows.length - 1 - book.sheet.getMaxRows();
  if (over > 0) book.sheet.insertRowsAfter(book.sheet.getMaxRows(), over);
  const range = book.sheet.getRange(start, 1, rows.length, book.width);
  range.setNumberFormat('@');
  range.setValues(rows);
}

/** 案件IDの重複がなく、状態がすべて決まった値なら true */
function projects_healthCheck() {
  try {
    const seen = new Set();
    return projects_load().records.every(function (r) {
      const id = r.data.id;
      if (id !== '' && seen.has(id)) return false;
      seen.add(id);
      return projects_STATUSES.indexOf(r.data.status) >= 0;
    });
  } catch (e) {
    console.error(e && e.message);
    return false;
  }
}
