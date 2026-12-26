// AI相談記録。読むだけで、返事はシートに直接書く。
(function () {
  'use strict';

  var el = App.el;

  // 画面の絞り込み（読み直しても保つ）
  var view = { type: '', from: '' };

  // ---------- 並べ方（画面を使わない部分） ----------
  function todayJst() {
    return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  }

  // 期限は「今週中」のような文字のこともある
  function isDate(s) {
    return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  }

  function isOverdue(record, today) {
    return isDate(record.due) && record.due < today;
  }

  // 期限順：日付（早い順）→ 文字の期限 → 期限なし
  function waitingList(records) {
    var rank = function (r) { return isDate(r.due) ? 0 : (r.due ? 1 : 2); };
    return records.filter(function (r) { return r.waiting; }).sort(function (a, b) {
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      if (rank(a) !== 0 || a.due === b.due) return 0;
      return a.due < b.due ? -1 : 1;
    });
  }

  // 新しい順。同じ日はシートで後の行を先にする。日付なしは最後
  function newestFirst(records) {
    return records.slice().reverse().sort(function (a, b) {
      var x = a.date || '';
      var y = b.date || '';
      if (x === y) return 0;
      return x < y ? 1 : -1;
    });
  }

  // ---------- 画面 ----------
  function card(title) {
    return el('div', { class: 'card' }, el('h2', { class: 'card-title', text: title }));
  }

  function dueText(due) {
    if (!due) return '—';
    return isDate(due) ? App.fmt.date(due) : due;
  }

  function sheetLink(url) {
    var link = App.safeLink(url, 'シートを開いて返事を書く');
    if (link.nodeType === 1) link.className = 'btn';
    return el('div', { class: 'btn-row' }, link);
  }

  function renderWaiting(root, records, today) {
    var list = waitingList(records);
    var node = card('田邨さんの返事待ち（' + list.length + '件）');
    root.appendChild(node);
    if (!list.length) {
      node.appendChild(App.empty('返事待ちはありません'));
      return;
    }
    list.forEach(function (r) {
      var late = isOverdue(r, today);
      node.appendChild(el('div', { class: late ? 'alert' : 'waiting-item' },
        el('div', {},
          late ? el('span', { class: 'badge badge-warn', text: '期限切れ' }) : null,
          late ? ' ' : null,
          el('strong', { text: '期限：' + dueText(r.due) })),
        el('div', { class: 'muted', text: [App.fmt.date(r.date), r.type, (r.from || '—') + ' → ' + (r.to || '—'), r.status].filter(Boolean).join('　') }),
        el('p', { text: r.content })));
    });
  }

  function renderAll(root, records, today) {
    var node = card('すべての記録');
    root.appendChild(node);
    if (!records.length) {
      node.appendChild(App.empty('記録はまだありません'));
      return;
    }
    var result = el('div', { 'aria-live': 'polite' });

    function filter(key, label) {
      var values = Array.from(new Set(records.map(function (r) { return r[key]; }).filter(Boolean))).sort();
      if (view[key] && values.indexOf(view[key]) === -1) view[key] = '';
      var id = 'consult-' + key;
      return [
        el('label', { for: id }, label + ' '),
        el('select', {
          id: id,
          onchange: function (event) { view[key] = event.target.value; draw(); }
        }, el('option', { value: '' }, 'すべて'),
        values.map(function (v) { return el('option', { value: v, selected: v === view[key] }, v); }))
      ];
    }

    function draw() {
      result.textContent = '';
      var shown = newestFirst(records).filter(function (r) {
        return (!view.type || r.type === view.type) && (!view.from || r.from === view.from);
      });
      if (!shown.length) {
        result.appendChild(App.empty('当てはまる記録はありません'));
        return;
      }
      // data-label は、スマホの縦積み表示で各項目の見出しになる
      var heads = ['日付', '種別', '発言', '宛先', '内容', '期限', '状態', '田邨さんの返事'];
      var cell = function (i, attrs) {
        attrs = attrs || {};
        attrs['data-label'] = heads[i];
        return el.apply(null, ['td', attrs].concat(Array.prototype.slice.call(arguments, 2)));
      };
      result.appendChild(el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'AI相談記録の表' },
        el('table', { class: 'stack-table' },
          el('thead', {}, el('tr', {},
            heads.map(function (h) { return el('th', { scope: 'col', text: h }); }))),
          el('tbody', {}, shown.map(function (r) {
            return el('tr', { class: r.waiting && isOverdue(r, today) ? 'row-alert' : null },
              cell(0, {}, App.fmt.date(r.date)),
              cell(1, {}, r.type),
              cell(2, {}, r.from),
              cell(3, {}, r.to),
              cell(4, { class: 'page-title' }, r.content),
              cell(5, {}, dueText(r.due)),
              cell(6, {}, r.status,
                r.waiting ? [' ', el('span', { class: 'badge badge-warn', text: '返事待ち' })] : null),
              cell(7, { class: 'page-title' }, r.reply || '—'));
          })))));
    }

    node.appendChild(el('div', { class: 'filters' }, filter('type', '種別'), filter('from', '発言者')));
    node.appendChild(result);
    draw();
  }

  function render(root, data, ctx) {
    var records = (data && data.records) || [];
    var today = todayJst();
    var dates = records.map(function (r) { return r.date; }).filter(Boolean).sort();
    var last = dates.length ? App.fmt.date(dates[dates.length - 1]) : '—';
    ctx.setMeta({
      period: dates.length ? App.fmt.date(dates[0]) + '〜' + last : '—',
      updated: last
    });
    root.appendChild(sheetLink(data && data.sheetUrl));
    renderWaiting(root, records, today);
    renderAll(root, records, today);
  }

  App.registerTab({
    id: 'consult',
    label: 'AI相談記録',
    store: '',
    load: function (ctx) { return App.api('consult', ctx.force ? { force: true } : {}); },
    render: render,
    logic: { waitingList: waitingList, newestFirst: newestFirst, isOverdue: isOverdue }
  });
})();
