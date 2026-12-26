/**
 * 楽天売上（R売上目標DAILY）のデータ取得。読むだけで、シートには書かない。
 * 月タブ（yymm）の上の表からイベントと昨年実績、下の表から今年の実績を読む。
 * 値の変換は api_mail.js の mail_ 関数を使う。
 */
const sales_SHEET_ID = '1u4nBHbC53D6EcyCfRT_t3imuLjXgthGWjHHLXj9H2iQ';
const sales_FIRST_TAB = '2507';
const sales_CACHE_SEC = 600;
const sales_CACHE_PREFIX = 'sales_v1_';
// 1文字は最大3バイトなので、1キー100KBを超えない文字数で分ける
const sales_CHUNK_CHARS = 30000;

function sales_isTargetTab(name) {
  return /^\d{2}(0[1-9]|1[0-2])$/.test(name) && name >= sales_FIRST_TAB;
}

/**
 * 1タブ分を読む。見出しが合わない、その月の日付がない場合は null。
 * 戻り値：{ days, upperTotal }（upperTotal は合計行のH列。null あり）
 */
function sales_parseTab(sheet) {
  const name = sheet.getName();
  const prefix = '20' + name.slice(0, 2) + '-' + name.slice(2) + '-';
  const values = sheet.getDataRange().getValues();
  const norm = values.map(function (line) { return line.map(mail_norm); });
  const startsWith = function (line, word) {
    return line.findIndex(function (c) { return c.indexOf(word) === 0; });
  };

  // 上の表の見出し（2行ある見出しの下の行）
  let upperHead = -1;
  let col = null;
  for (let i = 0; i < norm.length && upperHead < 0; i++) {
    const c = {
      regular: startsWith(norm[i], '定例イベント'),
      major: startsWith(norm[i], '大型イベント'),
      own: startsWith(norm[i], '自社イベント'),
      lastYear: startsWith(norm[i], '昨年実績'),
      daily: startsWith(norm[i], 'DAILY'),
    };
    if (Object.keys(c).every(function (k) { return c[k] >= 0; })) {
      upperHead = i;
      col = c;
    }
  }
  if (upperHead < 0) return null;

  // 下の表の見出し（C列が総売上。D〜Gも確かめる）
  const lowerWords = ['総売上(P/M/S)', 'アクセス人数', '転換率', '客単価', 'RPP広告費'];
  let lowerHead = -1;
  for (let i = upperHead + 1; i < norm.length; i++) {
    if (lowerWords.every(function (w, j) { return (norm[i][2 + j] || '').indexOf(w) === 0; })) {
      lowerHead = i;
      break;
    }
  }
  if (lowerHead < 0) return null;

  const byDate = {};
  const day = function (date) {
    if (!byDate[date]) {
      byDate[date] = {
        date: date, lastYear: null, sales: null, visitors: null, cvr: null, aov: null, rpp: null,
        events: { regular: '', major: '', own: '' },
      };
    }
    return byDate[date];
  };
  const dateOf = function (v) {
    if (!mail_isDate(v)) return null;
    const d = mail_date(v);
    return d.indexOf(prefix) === 0 ? d : null;
  };

  // 上の表：日付が続く間が日別。終わった直後の行が合計行
  let i = upperHead + 1;
  while (i < lowerHead && !mail_isDate(values[i][0])) i++;
  let upperDays = 0;
  for (; i < lowerHead && mail_isDate(values[i][0]); i++) {
    const date = dateOf(values[i][0]);
    if (!date) continue;
    upperDays++;
    const d = day(date);
    d.lastYear = mail_number(values[i][col.lastYear]);
    d.events = {
      regular: mail_text(values[i][col.regular]),
      major: mail_text(values[i][col.major]),
      own: mail_text(values[i][col.own]),
    };
  }
  const upperTotal = upperDays && i < lowerHead ? mail_number(values[i][col.daily]) : null;

  // 下の表：見出しの後、日付が続く間だけ。
  // 後ろに同じ日付を持つ別の表（他モールを含む売上など）があるので、最後まで読まない
  let lowerDays = 0;
  let r = lowerHead + 1;
  while (r < values.length && !mail_isDate(values[r][0])) r++;
  for (; r < values.length && mail_isDate(values[r][0]); r++) {
    const date = dateOf(values[r][0]);
    if (!date) continue;
    lowerDays++;
    const d = day(date);
    d.sales = mail_number(values[r][2]);
    d.visitors = mail_number(values[r][3]);
    d.cvr = mail_number(values[r][4]);
    d.aov = mail_number(values[r][5]);
    d.rpp = mail_number(values[r][6]);
  }
  if (!upperDays || !lowerDays) return null;

  return {
    days: Object.keys(byDate).sort().map(function (k) { return byDate[k]; }),
    upperTotal: upperTotal,
  };
}

/** 値があるものだけの合計。1つもなければ null */
function sales_sum(days, key) {
  return days.reduce(function (total, d) {
    return d[key] === null ? total : (total || 0) + d[key];
  }, null);
}

function sales_enteredThrough(days) {
  const entered = days.filter(function (d) { return d.sales !== null; });
  return entered.length ? entered[entered.length - 1].date : null;
}

function sales_now() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function sales_readMonth(month) {
  const sheet = SpreadsheetApp.openById(sales_SHEET_ID).getSheetByName(month);
  if (!sheet) throw api_error('not_found', 'その月のデータはありません。');
  const parsed = sales_parseTab(sheet);
  const days = parsed ? parsed.days : [];
  return {
    month: month,
    days: days,
    enteredThrough: sales_enteredThrough(days),
    skippedTabs: parsed ? [] : [month],
    updatedAt: sales_now(),
  };
}

function sales_readSummary() {
  const sheets = SpreadsheetApp.openById(sales_SHEET_ID).getSheets()
    .filter(function (s) { return sales_isTargetTab(s.getName()); })
    .sort(function (a, b) { return a.getName() < b.getName() ? -1 : 1; });
  const months = [];
  const skippedTabs = [];
  sheets.forEach(function (sheet) {
    const month = sheet.getName();
    const parsed = sales_parseTab(sheet);
    if (!parsed) {
      skippedTabs.push(month);
      return;
    }
    const entered = parsed.days.filter(function (d) { return d.sales !== null; });
    months.push({
      month: month,
      sales: sales_sum(entered, 'sales'),
      lastYear: sales_sum(parsed.days, 'lastYear'),
      lastYearSameDays: sales_sum(entered, 'lastYear'),
      enteredDays: entered.length,
      daysInMonth: new Date(2000 + Number(month.slice(0, 2)), Number(month.slice(2)), 0).getDate(),
      enteredThrough: sales_enteredThrough(parsed.days),
    });
  });
  return { months: months, skippedTabs: skippedTabs, updatedAt: sales_now() };
}

// ---- キャッシュ（大きい値は分割） ----

function sales_cacheGet(key) {
  const cache = CacheService.getScriptCache();
  const head = cache.get(key);
  if (!head) return null;
  const meta = JSON.parse(head);
  const keys = [];
  for (let i = 0; i < meta.parts; i++) keys.push(key + '_' + meta.id + '_' + i);
  const found = cache.getAll(keys);
  if (keys.some(function (k) { return !found[k]; })) return null;
  return JSON.parse(keys.map(function (k) { return found[k]; }).join(''));
}

function sales_cachePut(key, data) {
  try {
    const text = JSON.stringify(data);
    const id = Utilities.getUuid();
    const parts = {};
    let count = 0;
    for (let i = 0; i < text.length; i += sales_CHUNK_CHARS) {
      parts[key + '_' + id + '_' + count++] = text.slice(i, i + sales_CHUNK_CHARS);
    }
    const cache = CacheService.getScriptCache();
    cache.putAll(parts, sales_CACHE_SEC);
    cache.put(key, JSON.stringify({ id: id, parts: count }), sales_CACHE_SEC);
  } catch (e) {
    // キャッシュに失敗しても結果は返す
    console.warn('sales_cachePut: ' + e.message);
  }
}

// ---- API ----

/** params：{month:'yymm'} か {summary:true}。force:true はキャッシュを読まない */
function sales_get(params, user) {
  const p = params || {};
  const summary = p.summary === true;
  let month = null;
  if (!summary) {
    month = p.month;
    if (typeof month !== 'string' || !/^\d{2}(0[1-9]|1[0-2])$/.test(month)) {
      throw api_error('bad_request', '月の指定が正しくありません。');
    }
    if (!sales_isTargetTab(month)) throw api_error('not_found', 'その月のデータはありません。');
  }
  const key = sales_CACHE_PREFIX + (summary ? 'summary' : month);
  if (p.force !== true) {
    const cached = sales_cacheGet(key);
    if (cached) return cached;
  }
  const data = summary ? sales_readSummary() : sales_readMonth(month);
  sales_cachePut(key, data);
  return data;
}

/** 下の表の日別の合計が、上の表の合計行（H列）と±1円で一致するか */
function sales_healthCheck(monthStr) {
  try {
    const sheet = SpreadsheetApp.openById(sales_SHEET_ID).getSheetByName(String(monthStr));
    if (!sheet || !sales_isTargetTab(sheet.getName())) return false;
    const parsed = sales_parseTab(sheet);
    if (!parsed || parsed.upperTotal === null) return false;
    const total = sales_sum(parsed.days, 'sales');
    // 実績が1日もない月は、確かめられないので不合格
    return total !== null && Math.abs(total - parsed.upperTotal) <= 1;
  } catch (e) {
    console.error('sales_healthCheck: ' + e.message);
    return false;
  }
}
