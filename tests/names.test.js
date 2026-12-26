'use strict';
// GASは全ファイルが同じ名前空間になるので、重複と接頭辞を調べる
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const files = fs.readdirSync(ROOT).filter((f) => f.endsWith('.js'));
const declared = (f) => [...fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/^(?:async\s+)?(?:function\s+|const\s+|let\s+|var\s+|class\s+)([A-Za-z0-9_$]+)/gm)].map((m) => m[1]);
const PREFIX = { 'auth.js': /^auth_/i, 'api_mail.js': /^mail_/i, 'api_sales.js': /^sales_/i, 'api_consult.js': /^consult_/i, 'api_projects.js': /^projects?_/i, 'reminder.js': /^reminder_/i, 'health.js': /^health_/i };

test('トップレベルの名前が重複しない', () => {
  const seen = new Map();
  for (const f of files) for (const n of declared(f)) {
    assert.ok(!seen.has(n), `${n} が ${seen.get(n)} と ${f} で重複`);
    seen.set(n, f);
  }
});

test('ファイルごとの接頭辞', () => {
  for (const f of files) if (PREFIX[f]) for (const n of declared(f)) assert.match(n, PREFIX[f], `${f}: ${n}`);
});

test('全ファイルを同じ名前空間で読み込める', () => {
  const ctx = vm.createContext({});
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
});
