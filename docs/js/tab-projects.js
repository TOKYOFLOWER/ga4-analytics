/* 開発案件タブ。外部の文字はすべて App.el（テキスト）で表示する。 */
(function () {
  'use strict';

  var STATUSES = ['進行中', '一部稼働', '開発中', '要確認', '保留', '完了', '中止'];
  var ACTIVE = ['進行中', '一部稼働', '開発中'];
  var STALE_DAYS = 14;
  var AIS = ['Claude', 'ChatGPT', 'Muse', 'Grok', 'Gemini'];
  var MAX_ITEMS = 300;
  var LIMITS = { name: 100, summary: 500, place: 500, next: 500, memo: 2000 };
  var IMPORT_KEYS = ['status', 'summary', 'place', 'next', 'due', 'last'];
  var LABELS = { status: '状態', summary: '内容', place: '置き場所', next: '次の一手', due: '期限', last: '最終確認' };
  var PROMPT = [
    'これまでの私との会話で進めている開発案件を整理してください。進行中のもの、途中で止まっているもの、完了したか不明なものが対象です。',
    'パスワード、APIキー、顧客情報、売上などの数字は書かないでください。会話に根拠がないことは推測せず、空欄にしてください。',
    '次の形のJSONだけを返してください。',
    '[{"name":"案件名","status":"進行中|一部稼働|開発中|要確認|保留|完了|中止","summary":"内容（80字以内）","place":"置き場所やURL","next":"次の一手","due":"yyyy-mm-dd または空欄","last":"最後に話した日 yyyy-mm-dd または空欄"}]',
  ].join('\n');

  var filters = { status: '', ai: '', category: '' };

  // ---------- 判定（GASの api_projects.js と同じ） ----------

  function dayNumber(text) {
    var m = /^(\d{4})[-\/](\d{1,2})(?:[-\/](\d{1,2}))?$/.exec(String(text || '').trim());
    if (!m) return null;
    var y = Number(m[1]);
    var mo = Number(m[2]);
    if (mo < 1 || mo > 12) return null;
    var lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    var d = m[3] === undefined ? lastDay : Number(m[3]);
    if (d < 1 || d > lastDay) return null;
    return Math.round(Date.UTC(y, mo - 1, d) / 86400000);
  }

  /** 日本時間の今日（yyyy-mm-dd） */
  function todayText() {
    return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  }

  function isStale(p, today) {
    var last = dayNumber(p.last);
    return ACTIVE.indexOf(p.status) >= 0 && last !== null && today - last >= STALE_DAYS;
  }

  function isOverdue(p, today) {
    var due = dayNumber(p.due);
    return p.status !== '完了' && p.status !== '中止' && due !== null && due < today;
  }

  // ---------- 取り込み ----------

  function normName(s) {
    return String(s).normalize('NFKC').toLowerCase().replace(/[\s\-_・（）()「」【】\[\].,、。\/]/g, '');
  }

  function bigrams(s) {
    var set = new Set();
    for (var i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
    return set;
  }

  function isSimilar(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    var short = a.length <= b.length ? a : b;
    var long = short === a ? b : a;
    if (short.length >= 3 && long.indexOf(short) >= 0) return true;
    var x = bigrams(a);
    var y = bigrams(b);
    if (!x.size || !y.size) return false;
    var common = 0;
    x.forEach(function (g) { if (y.has(g)) common++; });
    return (2 * common) / (x.size + y.size) >= 0.6;
  }

  /** 貼られた文字はデータとしてだけ読む */
  function parseImport(text) {
    var s = String(text || '').trim();
    var fence = /```[A-Za-z]*\s*\n?([\s\S]*?)```/.exec(s);
    if (fence) s = fence[1].trim();
    var data;
    try {
      data = JSON.parse(s);
    } catch (e) {
      var from = s.indexOf('[');
      var to = s.lastIndexOf(']');
      if (from < 0 || to <= from) throw new Error('JSONとして読めませんでした');
      try { data = JSON.parse(s.slice(from, to + 1)); } catch (e2) { throw new Error('JSONとして読めませんでした'); }
    }
    if (!Array.isArray(data)) throw new Error('JSONの配列（[ … ]）を貼ってください');
    if (data.length > MAX_ITEMS) throw new Error('一度に取り込めるのは' + MAX_ITEMS + '件までです');

    var items = [];
    data.forEach(function (raw) {
      if (!raw || typeof raw !== 'object') return;
      var item = { notes: [] };
      ['name'].concat(IMPORT_KEYS).forEach(function (k) {
        var v = typeof raw[k] === 'string' ? raw[k].trim().replace(/^['\s]+/, '') : '';
        if (LIMITS[k] && v.length > LIMITS[k]) {
          v = v.slice(0, LIMITS[k]);
          item.notes.push((LABELS[k] || '案件名') + 'が長いため途中までにしました');
        }
        item[k] = v;
      });
      if (!item.name) return;
      if (item.status && STATUSES.indexOf(item.status) < 0) {
        item.status = '';
        item.notes.push('状態が決まった値でないため使いません');
      }
      ['due', 'last'].forEach(function (k) {
        if (!item[k]) return;
        if (!/^\d{4}-\d{2}(-\d{2})?$/.test(item[k]) || dayNumber(item[k]) === null) {
          item[k] = '';
          item.notes.push(LABELS[k] + 'が日付の形でないため使いません');
        }
      });
      items.push(item);
    });
    if (!items.length) throw new Error('案件名のある項目がありません');
    return items;
  }

  /** 空欄の項目は変更しない */
  function diffs(item, project) {
    return IMPORT_KEYS.filter(function (k) { return item[k] && item[k] !== project[k]; });
  }

  /** kind: add（追加） / update（更新の候補） / same（変更なし） */
  function classify(items, projects) {
    return items.map(function (item) {
      var name = normName(item.name);
      var matches = projects.filter(function (p) { return p.id && isSimilar(name, normName(p.name)); });
      matches.sort(function (a, b) { return (normName(b.name) === name) - (normName(a.name) === name); });
      var exact = matches.filter(function (p) { return normName(p.name) === name; });
      var kind = 'add';
      if (matches.length) {
        kind = exact.length === 1 && matches.length === 1 && !diffs(item, exact[0]).length ? 'same' : 'update';
      }
      return { item: item, kind: kind, matches: matches };
    });
  }

  /** choice: 'add' か、更新する案件。送る1件を作る。変更がなければ null */
  function buildItem(item, choice, source) {
    var out = { source: source };
    if (choice === 'add') {
      out.name = item.name;
      IMPORT_KEYS.forEach(function (k) { out[k] = item[k]; });
      return out;
    }
    var changed = diffs(item, choice);
    if (!changed.length) return null;
    out.id = choice.id;
    out.rev = choice.rev;
    out.name = choice.name;
    changed.forEach(function (k) { out[k] = item[k]; });
    return out;
  }

  // ---------- 画面の部品 ----------

  function el() { return window.App.el.apply(window.App, arguments); }

  function clear(node) { node.textContent = ''; }

  function button(text, onclick, cls) {
    return el('button', { type: 'button', class: cls || 'btn btn-small', onclick: onclick }, text);
  }

  function select(options, value, onchange, attrs) {
    var node = el('select', attrs || {}, options.map(function (o) {
      return el('option', { value: o[0] }, o[1]);
    }));
    node.value = value;
    if (onchange) node.addEventListener('change', function () { onchange(node.value); });
    return node;
  }

  var fieldCount = 0;
  function field(label, control) {
    var id = 'projects-field-' + (++fieldCount);
    control.setAttribute('id', id);
    return el('div', { class: 'field' }, el('label', { for: id }, label), control);
  }

  function table(headers, rows) {
    // スマホの縦積み表示で、各項目の見出しを出す（先頭の列は内容で分かる）
    rows.forEach(function (tr) {
      Array.prototype.forEach.call(tr.children || [], function (td, i) {
        if (i > 0) td.setAttribute('data-label', headers[i]);
      });
    });
    return el('div', { class: 'table-wrap' }, el('table', { class: 'stack-table' },
      el('thead', {}, el('tr', {}, headers.map(function (h) { return el('th', {}, h); }))),
      el('tbody', {}, rows)));
  }

  function card(title, body) {
    return el('div', { class: 'card' }, el('h3', { class: 'card-title' }, title), body);
  }

  function statusBadge(status) {
    var cls = status === '要確認' ? 'badge badge-warn' : status === '完了' ? 'badge badge-ok' : 'badge';
    return el('span', { class: cls }, status || '—');
  }

  function save(btn, action, params, message) {
    btn.disabled = true;
    return window.App.api(action, params).then(function (result) {
      window.App.toast(typeof message === 'function' ? message(result) : message);
      window.App.reload();
    }, function (err) {
      btn.disabled = false;
      window.App.toast(err.message || '保存できませんでした', true);
      if (err.code === 'conflict') window.App.reload();
    });
  }

  // ---------- 更新フォーム ----------

  function openEditor(area, p) {
    clear(area);
    area.style.display = '';
    var status = select(STATUSES.map(function (s) { return [s, s]; }), p.status);
    var next = el('textarea', { rows: '2', maxlength: String(LIMITS.next) });
    next.value = p.next;
    var due = el('input', { type: 'text', maxlength: '10', placeholder: 'yyyy-mm-dd または yyyy-mm' });
    due.value = p.due;
    var memo = el('textarea', { rows: '3', maxlength: String(LIMITS.memo) });
    memo.value = p.memo;
    var submit = button('保存', function () {
      var changes = {};
      [['status', status], ['next', next], ['due', due], ['memo', memo]].forEach(function (pair) {
        var value = pair[1].value.trim();
        if (value !== pair[1].initial) changes[pair[0]] = value;
      });
      if (!Object.keys(changes).length) {
        window.App.toast('変更がありません');
        return;
      }
      save(submit, 'project_update', { id: p.id, rev: p.rev, changes: changes }, '保存しました');
    }, 'btn');
    [status, next, due, memo].forEach(function (c) { c.initial = c.value.trim(); });

    area.appendChild(card('更新：' + p.id + ' ' + p.name, el('div', {},
      p.summary ? el('p', { class: 'muted' }, p.summary) : null,
      el('div', { class: 'form-grid' },
        field('状態', status), field('期限', due), field('次の一手', next), field('田邨さんメモ', memo)),
      el('div', { class: 'btn-row' }, submit,
        button('閉じる', function () { clear(area); area.style.display = 'none'; }, 'btn btn-sub')))));
    if (status.focus) status.focus();
    if (area.scrollIntoView) area.scrollIntoView({ block: 'nearest' });
  }

  // ---------- 一覧 ----------

  function actionCell(p, editor) {
    if (!p.id) return el('td', { class: 'muted' }, '案件IDなし');
    var done = button('今日確認した', function () {
      save(done, 'project_update', { id: p.id, rev: p.rev, changes: { last: todayText() } }, '最終確認を今日にしました');
    }, 'btn btn-small btn-sub');
    return el('td', {}, el('div', { class: 'btn-row' }, button('更新', function () { openEditor(editor, p); }), done));
  }

  function projectTable(list, editor, today) {
    var rows = list.map(function (p) {
      var overdue = isOverdue(p, today);
      return el('tr', overdue ? { class: 'row-alert' } : {},
        el('td', {}, el('strong', {}, p.name), el('div', { class: 'muted' }, [p.id, p.category].filter(Boolean).join(' / ')),
          p.summary ? el('div', { class: 'muted' }, p.summary) : null,
          p.place ? el('div', {}, window.App.safeLink(p.place, p.place)) : null),
        el('td', {}, statusBadge(p.status), isStale(p, today) ? el('span', { class: 'badge badge-warn' }, '停止') : null),
        el('td', {}, p.ai || '—'),
        el('td', {}, p.next || '—', p.memo ? el('div', { class: 'muted' }, 'メモ：' + p.memo) : null),
        el('td', { class: 'nowrap' }, p.due || '—', overdue ? el('div', {}, el('span', { class: 'badge badge-warn' }, '期限切れ')) : null),
        el('td', { class: 'nowrap' }, p.last || '—'),
        actionCell(p, editor));
    });
    return table(['案件', '状態', '担当AI', '次の一手', '期限', '最終確認', '操作'], rows);
  }

  function listCard(projects, editor, today) {
    var body = el('div', {});
    function values(key) {
      return Array.from(new Set(projects.map(function (p) { return p[key]; }).filter(Boolean))).sort();
    }
    function draw() {
      clear(body);
      var list = projects.filter(function (p) {
        return Object.keys(filters).every(function (k) { return !filters[k] || p[k] === filters[k]; });
      });
      body.appendChild(el('p', { class: 'hint' }, list.length + '件を表示'));
      body.appendChild(list.length ? projectTable(list, editor, today) : window.App.empty('該当する案件はありません'));
    }
    function filter(label, key, options) {
      if (filters[key] && options.indexOf(filters[key]) < 0) filters[key] = '';
      var all = [['', 'すべて']].concat(options.map(function (o) { return [o, o]; }));
      return field(label, select(all, filters[key], function (v) { filters[key] = v; draw(); }));
    }
    var bar = el('div', { class: 'filters' },
      filter('状態', 'status', STATUSES), filter('担当AI', 'ai', values('ai')), filter('分類', 'category', values('category')));
    draw();
    return card('一覧', el('div', {}, bar, body));
  }

  // ---------- 取り込みの画面 ----------

  function describe(item, project) {
    return diffs(item, project).map(function (k) {
      return el('div', {}, LABELS[k] + '：' + (project[k] || '（空欄）') + ' → ' + item[k]);
    });
  }

  function resultRow(entry) {
    var item = entry.item;
    var detail = el('div', {});
    var pick;
    var control;
    if (entry.kind === 'add') {
      control = el('input', { type: 'checkbox', 'aria-label': item.name + ' を追加する' });
      control.checked = true;
      IMPORT_KEYS.forEach(function (k) {
        if (item[k]) detail.appendChild(el('div', {}, LABELS[k] + '：' + item[k]));
      });
      pick = function () { return control.checked ? 'add' : null; };
    } else if (entry.kind === 'same') {
      control = el('span', { class: 'muted' }, '保存しません');
      pick = function () { return null; };
    } else {
      // 同じ名前・似た名前は自動で上書きしない
      var options = [['', '保存しない']].concat(entry.matches.map(function (p) {
        return [p.id, p.id + ' 「' + p.name + '」を更新'];
      }), [['add', '新しい案件として追加']]);
      var find = function (id) { return entry.matches.filter(function (p) { return p.id === id; })[0]; };
      var show = function (id) {
        clear(detail);
        var project = find(id) || entry.matches[0];
        detail.appendChild(el('div', { class: 'muted' }, '比較先：' + project.id + ' ' + project.name));
        var lines = describe(item, project);
        if (lines.length) lines.forEach(function (line) { detail.appendChild(line); });
        else detail.appendChild(el('div', { class: 'muted' }, '違いはありません'));
      };
      control = select(options, '', show, { 'aria-label': item.name + ' の保存方法' });
      show('');
      pick = function () {
        if (!control.value) return null;
        return control.value === 'add' ? 'add' : find(control.value);
      };
    }
    var label = { add: '追加', update: '更新（選択）', same: '変更なし' }[entry.kind];
    return {
      pick: pick,
      item: item,
      tr: el('tr', {},
        el('td', {}, el('span', { class: 'badge' }, label)),
        el('td', {}, el('strong', {}, item.name), detail,
          item.notes.map(function (n) { return el('div', { class: 'muted' }, n); })),
        el('td', {}, control)),
    };
  }

  function importPanel(projects) {
    var source = '';
    var sourceText = el('p', { class: 'hint' }, 'まず、聞くAIを選んでください。');
    var prompt = el('textarea', { rows: '5', readonly: 'readonly', 'aria-label': 'AIへの質問文' });
    prompt.value = PROMPT;
    var input = el('textarea', { rows: '6', 'aria-label': 'AIから返ってきたJSON' });
    var result = el('div', {});

    var aiButtons = el('div', { class: 'btn-row' }, AIS.map(function (name) {
      return button(name, function () {
        source = name;
        clear(result);
        sourceText.textContent = '取り込み元：' + name + '（質問文を ' + name + ' に貼り、返ってきたJSONを下に貼ります）';
        window.App.copy(PROMPT).then(function () {
          window.App.toast('質問文をコピーしました');
        }, function () {
          window.App.toast('コピーできませんでした。枠の文を選んでコピーしてください', true);
        });
      }, 'btn btn-small btn-sub');
    }));

    var check = button('内容を確認', function () {
      clear(result);
      if (!source) return window.App.toast('先にAIのボタンを押してください', true);
      var entries;
      try {
        entries = classify(parseImport(input.value), projects);
      } catch (e) {
        return window.App.toast(e.message, true);
      }
      var from = source;
      var rows = entries.map(resultRow);
      var submit = button('選んだものを保存', function () {
        var items = [];
        var used = new Set();
        var twice = false;
        rows.forEach(function (row) {
          var choice = row.pick();
          if (!choice) return;
          var out = buildItem(row.item, choice, from);
          if (!out) return;
          if (out.id) {
            if (used.has(out.id)) twice = true;
            used.add(out.id);
          }
          items.push(out);
        });
        if (twice) return window.App.toast('同じ案件を2回更新しようとしています', true);
        if (!items.length) return window.App.toast('保存するものがありません', true);
        save(submit, 'project_import', { items: items }, function (r) {
          return '追加' + r.added + '件、更新' + r.updated + '件を保存しました' +
            (r.conflicts.length ? '。内容が変わっていたため保存しなかった案件：' + r.conflicts.join(', ') : '');
        });
      }, 'btn');
      result.appendChild(table(['区分', '案件と変更内容', '保存'], rows.map(function (r) { return r.tr; })));
      result.appendChild(el('div', { class: 'btn-row' }, submit));
    }, 'btn');

    return card('AIから取り込む', el('div', {},
      aiButtons, sourceText, field('質問文', prompt), field('返ってきたJSON', input),
      el('div', { class: 'btn-row' }, check), result));
  }

  // ---------- タブ ----------

  function render(root, data, ctx) {
    var projects = (data && data.projects) || [];
    var today = dayNumber(todayText());
    if (ctx && ctx.setMeta) {
      ctx.setMeta({ period: '現在の状況', updated: String((data && data.updatedAt) || '').slice(0, 16).replace('T', ' ') });
    }

    var stale = projects.filter(function (p) { return isStale(p, today); })
      .sort(function (a, b) { return dayNumber(a.last) - dayNumber(b.last); });
    var unknown = projects.filter(function (p) { return p.status === '要確認'; });
    var kpis = [
      ['進行中', projects.filter(function (p) { return p.status === '進行中'; }).length],
      ['止まっている', stale.length],
      ['期限切れ', projects.filter(function (p) { return isOverdue(p, today); }).length],
      ['要確認', unknown.length],
    ];
    root.appendChild(el('div', { class: 'kpi-row' }, kpis.map(function (k) {
      return el('div', { class: 'kpi-box' },
        el('div', { class: 'kpi-value' }, window.App.fmt.num(k[1])), el('div', { class: 'kpi-label' }, k[0]));
    })));

    var importArea = el('div', { class: 'modal-area' });
    importArea.style.display = 'none';
    var opened = false;
    root.appendChild(el('div', { class: 'btn-row' },
      button('AIから取り込む', function () {
        if (!opened) { importArea.appendChild(importPanel(projects)); opened = true; }
        importArea.style.display = importArea.style.display === 'none' ? '' : 'none';
      }, 'btn'),
      data && data.sheetUrl ? window.App.safeLink(data.sheetUrl, 'シートを開く') : null));
    root.appendChild(importArea);

    var editor = el('div', { class: 'modal-area' });
    editor.style.display = 'none';
    root.appendChild(editor);

    if (!projects.length) {
      root.appendChild(window.App.empty('案件がまだありません'));
      return;
    }
    root.appendChild(card('止まっている案件（最終確認から' + STALE_DAYS + '日以上）',
      stale.length ? projectTable(stale, editor, today) : window.App.empty('止まっている案件はありません')));
    root.appendChild(card('要確認', unknown.length ? projectTable(unknown, editor, today) : window.App.empty('要確認の案件はありません')));
    root.appendChild(listCard(projects, editor, today));
  }

  window.App.registerTab({
    id: 'projects',
    label: '開発案件',
    store: '',
    load: function () { return window.App.api('projects'); },
    render: render,
    // テスト用
    logic: { dayNumber: dayNumber, isStale: isStale, isOverdue: isOverdue, parseImport: parseImport, classify: classify, buildItem: buildItem },
  });
})();
