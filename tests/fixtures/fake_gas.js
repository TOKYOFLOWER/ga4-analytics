'use strict';
/**
 * Node テスト用の偽GAS。実データは使わない。
 *
 *   const { createGas } = require('./fixtures/fake_gas');
 *   const gas = createGas({ now: '2030-01-10T09:00:00+09:00', files: ['コード.js', 'auth.js'] });
 *   gas.addSpreadsheet('SHEET_ID', { 'タブ名': [[行], [行]] });   // 最初に作ったものは active にできる
 *   gas.setActive('SHEET_ID');
 *   gas.run('auth_ensureSetup()');           // 読み込んだコードの中で式を評価
 *   gas.ctx.auth_handle('login', {...});     // function 宣言はそのまま呼べる（const は run で参照）
 *   gas.advance(ms); gas.mails; gas.triggers; gas.sheet('SHEET_ID','タブ名').data
 */
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const signed = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const toBuf = (v) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(Array.from(v, (b) => b & 255)));

function createGas(opts = {}) {
  const clock = { offset: opts.now ? new Date(opts.now).getTime() - Date.now() : 0 };
  const books = new Map();
  let activeId = null;
  const mails = [];
  const triggers = [];
  const logs = [];
  const state = { email: opts.email || 'owner@example.com', mailQuota: 100, lockBusy: false };

  class Sheet {
    constructor(name, data, id) { this.name = name; this.data = data.map((r) => r.slice()); this.id = id; this.formats = []; }
    getName() { return this.name; }
    getSheetId() { return this.id; }
    getLastRow() {
      for (let i = this.data.length - 1; i >= 0; i--) if (this.data[i].some((v) => v !== '' && v != null)) return i + 1;
      return 0;
    }
    getLastColumn() {
      return this.data.reduce((m, r) => { let n = r.length; while (n && (r[n - 1] === '' || r[n - 1] == null)) n--; return Math.max(m, n); }, 0);
    }
    getMaxRows() { return Math.max(1000, this.data.length); }
    getMaxColumns() { return Math.max(26, this.getLastColumn()); }
    getRange(row, col, numRows = 1, numCols = 1) {
      if (typeof row === 'string') {
        const m = /^([A-Z])(\d+)(?::([A-Z])(\d+))?$/.exec(row);
        const c1 = m[1].charCodeAt(0) - 64, r1 = Number(m[2]);
        return this.getRange(r1, c1, m[4] ? Number(m[4]) - r1 + 1 : 1, m[3] ? m[3].charCodeAt(0) - 64 - c1 + 1 : 1);
      }
      if (row < 1 || col < 1 || numRows < 1 || numCols < 1) throw new Error('bad range');
      const sheet = this;
      const get = () => Array.from({ length: numRows }, (_, i) => Array.from({ length: numCols }, (_, j) => {
        const v = (sheet.data[row - 1 + i] || [])[col - 1 + j];
        return v == null ? '' : v;
      }));
      const range = {
        getValues: get,
        getValue: () => get()[0][0],
        getDisplayValues: () => get().map((r) => r.map((v) => (v instanceof ctx.Date ? fmt(v, 'Asia/Tokyo', 'yyyy-MM-dd') : String(v)))),
        getDisplayValue: () => range.getDisplayValues()[0][0],
        setValues(values) {
          if (values.length !== numRows || values.some((r) => r.length !== numCols)) throw new Error('size mismatch');
          values.forEach((r, i) => {
            while (sheet.data.length < row + i) sheet.data.push([]);
            r.forEach((v, j) => {
              const target = sheet.data[row - 1 + i];
              while (target.length < col - 1 + j) target.push('');
              target[col - 1 + j] = v;
            });
          });
          return range;
        },
        setValue(v) { return range.setValues(Array.from({ length: numRows }, () => Array(numCols).fill(v))); },
        setNumberFormat(f) { sheet.formats.push({ row, col, numRows, numCols, format: f }); return range; },
        setFontWeight: () => range, setBackground: () => range, setWrap: () => range,
      };
      return range;
    }
    getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
    appendRow(r) { const n = this.getLastRow(); this.getRange(n + 1, 1, 1, r.length).setValues([r]); return this; }
    deleteRow(n) { this.data.splice(n - 1, 1); }
    setFrozenRows() {} setColumnWidth() {}
    clear() { this.data = []; }
  }

  class Book {
    constructor(id, tabs) { this.id = id; this.sheets = []; Object.entries(tabs).forEach(([n, d]) => this.sheets.push(new Sheet(n, d, this.sheets.length + 100))); }
    getId() { return this.id; }
    getName() { return this.id; }
    getUrl() { return `https://docs.google.com/spreadsheets/d/${this.id}/edit`; }
    getSheets() { return this.sheets.slice(); }
    getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
    insertSheet(n) { if (this.getSheetByName(n)) throw new Error('exists'); const s = new Sheet(n, [], this.sheets.length + 100); this.sheets.push(s); return s; }
    getSpreadsheetTimeZone() { return 'Asia/Tokyo'; }
  }

  function fmt(date, tz, pattern) {
    const offset = tz === 'Asia/Tokyo' || tz === 'JST' ? 9 : 0;
    const d = new Date(date.getTime() + offset * 3600e3);
    const p = (n, l = 2) => String(n).padStart(l, '0');
    const map = { yyyy: d.getUTCFullYear(), yy: p(d.getUTCFullYear() % 100), MM: p(d.getUTCMonth() + 1), M: d.getUTCMonth() + 1, dd: p(d.getUTCDate()), d: d.getUTCDate(), HH: p(d.getUTCHours()), H: d.getUTCHours(), mm: p(d.getUTCMinutes()), ss: p(d.getUTCSeconds()), XXX: '+09:00', u: d.getUTCDay() || 7 };
    return pattern.replace(/'([^']*)'|yyyy|yy|XXX|MM|M|dd|d|HH|H|mm|ss|u/g, (t, lit) => (lit !== undefined ? lit : String(map[t])));
  }

  const scriptProps = new Map();
  const props = {
    getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
    setProperty(k, v) { if (String(v).length > 9 * 1024) throw new Error('property too large'); scriptProps.set(k, String(v)); return props; },
    setProperties(o) { Object.entries(o).forEach(([k, v]) => props.setProperty(k, v)); return props; },
    deleteProperty(k) { scriptProps.delete(k); return props; },
    getProperties: () => Object.fromEntries(scriptProps),
    getKeys: () => [...scriptProps.keys()],
  };

  const cacheStore = new Map();
  const cache = {
    get(k) { const e = cacheStore.get(k); if (!e) return null; if (e.exp < ctx.Date.now()) { cacheStore.delete(k); return null; } return e.v; },
    put(k, v, ttl = 600) { if (Buffer.byteLength(String(v)) > 100 * 1024) throw new Error('cache value too large'); if (k.length > 250) throw new Error('key too long'); cacheStore.set(k, { v: String(v), exp: ctx.Date.now() + ttl * 1000 }); },
    remove(k) { cacheStore.delete(k); },
    getAll(keys) { const o = {}; keys.forEach((k) => { const v = cache.get(k); if (v != null) o[k] = v; }); return o; },
    putAll(o, ttl) { Object.entries(o).forEach(([k, v]) => cache.put(k, v, ttl)); },
    removeAll(keys) { keys.forEach((k) => cacheStore.delete(k)); },
  };

  let lockHeld = false;
  const lock = {
    waitLock() { if (state.lockBusy || lockHeld) throw new Error('lock timeout'); lockHeld = true; },
    tryLock() { if (state.lockBusy || lockHeld) return false; lockHeld = true; return true; },
    releaseLock() { lockHeld = false; },
    hasLock: () => lockHeld,
  };

  const sandbox = {
    console: { log: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), info: (...a) => logs.push(a.join(' ')) },
    Logger: { log: (...a) => logs.push(a.join(' ')) },
    SpreadsheetApp: {
      openById(id) { if (!books.has(id)) throw new Error('no such spreadsheet'); return books.get(id); },
      getActiveSpreadsheet: () => books.get(activeId) || null,
      flush() {},
    },
    PropertiesService: { getScriptProperties: () => props },
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => lock },
    MailApp: {
      sendEmail(a, b, c) {
        if (state.mailQuota <= 0) throw new Error('quota');
        state.mailQuota--;
        mails.push(typeof a === 'object' ? a : { to: a, subject: b, body: c });
      },
      getRemainingDailyQuota: () => state.mailQuota,
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => state.email }) },
    ScriptApp: {
      WeekDay: { MONDAY: 'MONDAY', TUESDAY: 'TUESDAY', WEDNESDAY: 'WEDNESDAY', THURSDAY: 'THURSDAY', FRIDAY: 'FRIDAY', SATURDAY: 'SATURDAY', SUNDAY: 'SUNDAY' },
      getProjectTriggers: () => triggers.slice(),
      newTrigger(fn) {
        const spec = { fn };
        const b = {
          timeBased: () => b, onWeekDay: (d) => { spec.weekDay = d; return b; }, atHour: (h) => { spec.hour = h; return b; },
          everyWeeks: (n) => { spec.weeks = n; return b; }, everyDays: (n) => { spec.days = n; return b; }, inTimezone: (z) => { spec.tz = z; return b; },
          create() { const t = { ...spec, getHandlerFunction: () => fn }; triggers.push(t); return t; },
        };
        return b;
      },
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/EXAMPLE/exec' }),
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      sleep: () => {},
      Charset: { UTF_8: 'UTF-8' },
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, v) => signed(crypto.createHash('sha256').update(toBuf(v)).digest()),
      computeHmacSha256Signature: (value, key) => signed(crypto.createHmac('sha256', toBuf(key)).update(toBuf(value)).digest()),
      base64Encode: (v) => toBuf(v).toString('base64'),
      base64EncodeWebSafe: (v) => toBuf(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      formatDate: (d, tz, p) => fmt(d, tz, p),
      newBlob: (s) => ({ getBytes: () => signed(Buffer.from(String(s), 'utf8')) }),
    },
    ContentService: {
      MimeType: { JSON: 'JSON', TEXT: 'TEXT' },
      createTextOutput(text) { const o = { text, setMimeType(m) { o.mime = m; return o; }, getContent: () => text }; return o; },
    },
    AnalyticsData: { Properties: { runReport: opts.runReport || (() => ({ rows: [] })) } },
    UrlFetchApp: { fetch: opts.fetch || (() => { throw new Error('network disabled'); }), fetchAll: opts.fetchAll || (() => { throw new Error('network disabled'); }) },
    __clock: clock,
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(`(function(){ const R = Date; globalThis.Date = class Date extends R {
    constructor(...a){ if (a.length) super(...a); else super(R.now() + __clock.offset); }
    static now(){ return R.now() + __clock.offset; } }; })();`, ctx);
  ctx.Date = vm.runInContext('Date', ctx);

  (opts.files || []).forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });

  return {
    ctx, mails, triggers, logs, state, props: scriptProps, cache: cacheStore,
    run: (code) => vm.runInContext(code, ctx),
    date: (s) => new ctx.Date(s),
    addSpreadsheet(id, tabs = {}) { const b = new Book(id, tabs); books.set(id, b); if (!activeId) activeId = id; return b; },
    setActive(id) { activeId = id; },
    sheet: (id, name) => books.get(id).getSheetByName(name),
    advance(ms) { clock.offset += ms; },
  };
}

module.exports = { createGas, ROOT };
