// メルマガ（楽天店のR-Mail）。利益・粗利・配信料はシートの値をそのまま合計し、画面で計算し直さない。
(function () {
  'use strict';

  var el = App.el;

  var TARGET_VISIT_RATE = 0.015;
  var FEW_COUNT = 5;       // この通数未満は「参考」
  var RECENT_DAYS = 7;     // 配信からこの日数以内は「途中経過」
  var LIST_ORDER = ['無料枠', '3か月以内に反応', '購入1回以上'];
  var PERIODS = [['all', '全期間'], ['90', '直近90日'], ['year', '今年']];

  // テーマの対応表（ここだけ）。件名は全角英数を半角にそろえ、大文字にしてから、上から順に最初に当たったもの。
  var THEMES = [
    ['母の日', ['母の日']],
    ['父の日', ['父の日']],
    ['敬老の日', ['敬老']],
    ['バレンタイン', ['バレンタイン']],
    ['年末年始・成人の日', ['年末', '年始', '正月', '迎春', '初売り', '成人の日', '成人式']],
    ['スーパーSALE・マラソン・ブラックフライデー', ['スーパーSALE', 'スーパーセール', 'マラソン', 'ブラックフライデー', 'BLACK FRIDAY']],
    ['5や0のつく日・18の日', ['5や0', '5と0', '0と5', '0や5', '5・0', '0・5', '5のつく日', '0のつく日', /(^|[^0-9])5の日/, '18の日']],
    ['楽天の定例イベント', ['ワンダフルデー', 'いちばの日', 'イーグルス']],
    ['値引き・クーポン', ['円OFF', '%OFF', 'クーポン', '周年', 'セール', 'SALE']]
  ];
  var OTHER_THEME = 'その他';

  // 画面の選択（読み直しても保つ）
  var view = { period: 'all', list: '', sort: 'date', dir: -1 };

  // ---------- 集計（画面を使わない部分） ----------
  function todayJst() {
    return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  }

  function dayDiff(from, to) {
    return Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  }

  function themeOf(subject) {
    var text = String(subject || '').normalize('NFKC').toUpperCase();
    var hit = THEMES.find(function (theme) {
      return theme[1].some(function (word) {
        return typeof word === 'string' ? text.indexOf(word.toUpperCase()) !== -1 : word.test(text);
      });
    });
    return hit ? hit[0] : OTHER_THEME;
  }

  function inPeriod(row, period, today) {
    if (period === 'all') return true;
    if (!row.date) return false;
    if (period === 'year') return row.date.slice(0, 4) === today.slice(0, 4);
    var diff = dayDiff(row.date, today);
    return diff >= 0 && diff < 90;
  }

  // 値があるものだけの合計。1つもなければ null
  function sum(rows, key) {
    return rows.reduce(function (total, r) {
      return r[key] === null || r[key] === undefined ? total : (total || 0) + r[key];
    }, null);
  }

  // 合計÷合計。分子と分母の両方がある行だけを使う
  function ratio(rows, top, bottom) {
    var both = rows.filter(function (r) {
      return typeof r[top] === 'number' && typeof r[bottom] === 'number';
    });
    var total = sum(both, bottom);
    return total ? sum(both, top) / total : null;
  }

  function summarize(rows) {
    var judged = rows.filter(function (r) { return typeof r.profit === 'number'; });
    var red = judged.filter(function (r) { return r.profit < 0; });
    return {
      count: rows.length,
      sales: sum(rows, 'sales'),
      profit: sum(rows, 'profit'),
      visitRate: ratio(rows, 'visits', 'sent'),
      salesPerSend: ratio(rows, 'sales', 'sent'),
      redCount: red.length,
      redRate: judged.length ? red.length / judged.length : null
    };
  }

  // names の順で分ける。names にない値は後ろに足す
  function groupRows(rows, keyOf, names) {
    var map = new Map(names.map(function (n) { return [n, []]; }));
    rows.forEach(function (r) {
      var key = keyOf(r);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(r);
    });
    return Array.from(map.keys())
      .filter(function (k) { return map.get(k).length; })
      .map(function (k) { return { name: k, stats: summarize(map.get(k)) }; });
  }

  function monthly(rows) {
    var months = Array.from(new Set(rows.filter(function (r) { return r.date; })
      .map(function (r) { return r.date.slice(0, 7); }))).sort();
    return months.map(function (month) {
      var part = rows.filter(function (r) { return r.date && r.date.slice(0, 7) === month; });
      var stats = summarize(part);
      stats.month = month;
      return stats;
    });
  }

  function isRecent(row, today) {
    return !!row.date && dayDiff(row.date, today) <= RECENT_DAYS;
  }

  // 値がない行は、昇順でも降順でも最後
  function sortRows(rows, key, dir) {
    return rows.slice().sort(function (a, b) {
      var x = a[key];
      var y = b[key];
      var xNone = x === null || x === undefined;
      var yNone = y === null || y === undefined;
      if (xNone || yNone) return xNone === yNone ? 0 : (xNone ? 1 : -1);
      if (x === y) return 0;
      return (x < y ? -1 : 1) * dir;
    });
  }

  // ---------- 画面 ----------
  function card(title) {
    return el('div', { class: 'card' }, el('h2', { class: 'card-title', text: title }));
  }

  function kpi(value, label, sub) {
    return el('div', { class: 'kpi-box' },
      el('div', { class: 'kpi-value', text: value }),
      el('div', { class: 'kpi-label', text: label }),
      sub || null);
  }

  function renderKpi(root, stats) {
    var diff = null;
    if (stats.visitRate !== null) {
      var points = (stats.visitRate - TARGET_VISIT_RATE) * 100;
      diff = el('div', { class: 'kpi-sub ' + (points >= 0 ? 'is-up' : 'is-down') },
        '目標1.5%との差 ' + (points >= 0 ? '+' : '−') + Math.abs(points).toFixed(2) + 'ポイント');
    }
    root.appendChild(el('div', { class: 'kpi-row' },
      kpi(App.fmt.yen(stats.sales), '売上', el('div', { class: 'kpi-sub', text: App.fmt.num(stats.count) + '通' })),
      kpi(App.fmt.yen(stats.profit), '利益'),
      kpi(App.fmt.pct(stats.visitRate, 2), '送客率', diff),
      kpi(stats.salesPerSend === null ? '—' : stats.salesPerSend.toFixed(2) + '円', '売上/通'),
      kpi(App.fmt.pct(stats.redRate), '赤字だった配信の割合',
        el('div', { class: 'kpi-sub', text: '赤字 ' + stats.redCount + '通' }))));
  }

  function chartBox(node, label) {
    var canvas = el('canvas', { role: 'img', 'aria-label': label });
    node.appendChild(el('div', { class: 'chart-box' }, canvas));
    return canvas;
  }

  // 吹き出しの1行。単位は値に付けるので、凡例の（円）（%）は外す
  function tooltipLabel(format) {
    return function (item) {
      var name = item.dataset.label.replace(/（[^）]*）$/, '');
      return name + '：' + format(item.parsed.y);
    };
  }

  function percentText(value) {
    return value === null || value === undefined || isNaN(value) ? '—' : value.toFixed(2) + '%';
  }

  function chartOptions(format, extra) {
    return Object.assign({
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { position: 'top' }, tooltip: { callbacks: { label: tooltipLabel(format) } } }
    }, extra);
  }

  function renderTrend(root, rows) {
    var months = monthly(rows);
    var labels = months.map(function (m) { return m.month.replace('-', '/'); });

    var money = card('月別の売上と利益');
    root.appendChild(money);
    var rate = card('月別の送客率');
    root.appendChild(rate);
    if (!months.length) {
      money.appendChild(App.empty('この期間の配信はありません'));
      rate.appendChild(App.empty('この期間の配信はありません'));
      return;
    }
    App.chart(chartBox(money, '月別の売上と利益の棒グラフ'), {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [
          { label: '売上（円）', data: months.map(function (m) { return m.sales; }), backgroundColor: App.colors.pink },
          { label: '利益（円）', data: months.map(function (m) { return m.profit; }), backgroundColor: App.colors.greenDark }
        ]
      },
      options: chartOptions(App.fmt.yen)
    });
    App.chart(chartBox(rate, '月別の送客率の折れ線グラフ'), {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: '送客率（%）',
            data: months.map(function (m) { return m.visitRate === null ? null : m.visitRate * 100; }),
            borderColor: App.colors.pinkDark,
            backgroundColor: App.colors.pinkDark
          },
          {
            label: '目標1.5%',
            data: months.map(function () { return TARGET_VISIT_RATE * 100; }),
            borderColor: App.colors.greenDark,
            borderDash: [6, 4],
            pointRadius: 0
          }
        ]
      },
      options: chartOptions(percentText, { scales: { y: { beginAtZero: true } } })
    });
  }

  function tableWrap(label, table) {
    return el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': label }, table);
  }

  function renderCompare(root, title, heading, groups) {
    var node = card(title);
    root.appendChild(node);
    if (!groups.length) {
      node.appendChild(App.empty('この期間の配信はありません'));
      return;
    }
    node.appendChild(tableWrap(title + 'の表', el('table', {},
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col', text: heading }),
        ['通数', '売上', '利益', '送客率', '売上/通'].map(function (h) {
          return el('th', { scope: 'col', class: 'num', text: h });
        }))),
      el('tbody', {}, groups.map(function (g) {
        var s = g.stats;
        return el('tr', {},
          el('td', { class: 'page-title' }, g.name, ' ',
            s.count < FEW_COUNT ? el('span', { class: 'badge badge-ref', text: '参考' }) : null),
          el('td', { class: 'num', text: App.fmt.num(s.count) }),
          el('td', { class: 'num', text: App.fmt.yen(s.sales) }),
          el('td', { class: 'num' + (s.profit < 0 ? ' is-down' : ''), text: App.fmt.yen(s.profit) }),
          el('td', { class: 'num', text: App.fmt.pct(s.visitRate, 2) }),
          el('td', { class: 'num', text: s.salesPerSend === null ? '—' : s.salesPerSend.toFixed(2) + '円' }));
      })))));
  }

  function renderList(area, rows, today, focusKey) {
    area.textContent = '';
    var lists = Array.from(new Set(rows.map(function (r) { return r.list; }).filter(Boolean)));
    if (view.list && lists.indexOf(view.list) === -1) lists.push(view.list);

    var select = el('select', {
      id: 'mail-list-filter',
      onchange: function (event) {
        view.list = event.target.value;
        renderList(area, rows, today, 'filter');
      }
    }, el('option', { value: '' }, 'すべて'),
    lists.map(function (name) {
      return el('option', { value: name, selected: name === view.list }, name);
    }));
    area.appendChild(el('div', { class: 'filters' },
      el('label', { for: 'mail-list-filter' }, '配信リスト '), select));
    if (focusKey === 'filter') select.focus();

    var shown = rows.filter(function (r) { return !view.list || r.list === view.list; });
    if (!shown.length) {
      area.appendChild(App.empty('当てはまる配信はありません'));
      return;
    }

    var buttons = {};
    var head = function (label, key, cls) {
      if (!key) return el('th', { scope: 'col', class: cls, text: label });
      var active = view.sort === key;
      buttons[key] = el('button', {
        type: 'button', class: 'btn btn-sub btn-small',
        onclick: function () {
          if (view.sort === key) view.dir = -view.dir;
          else { view.sort = key; view.dir = -1; }
          renderList(area, rows, today, key);
        }
      }, label + (active ? (view.dir < 0 ? ' ▼' : ' ▲') : ''));
      return el('th', {
        scope: 'col', class: cls,
        'aria-sort': active ? (view.dir < 0 ? 'descending' : 'ascending') : null
      }, buttons[key]);
    };

    area.appendChild(tableWrap('配信一覧の表', el('table', {},
      el('thead', {}, el('tr', {},
        head('送信日', 'date'), head('件名'), head('配信リスト'),
        head('送信数', null, 'num'), head('クリック数', null, 'num'),
        head('送客率', 'visitRate', 'num'), head('売上', 'sales', 'num'), head('利益', 'profit', 'num'))),
      el('tbody', {}, sortRows(shown, view.sort, view.dir).map(function (r) {
        return el('tr', {},
          el('td', {}, App.fmt.date(r.date), ' ',
            isRecent(r, today) ? el('span', { class: 'badge badge-warn', text: '途中経過' }) : null),
          el('td', { class: 'page-title', text: r.subject || '—' }),
          el('td', { text: r.list || '—' }),
          el('td', { class: 'num', text: App.fmt.num(r.sent) }),
          el('td', { class: 'num', text: App.fmt.num(r.clicks) }),
          el('td', { class: 'num', text: App.fmt.pct(r.visitRate, 2) }),
          el('td', { class: 'num', text: App.fmt.yen(r.sales) }),
          el('td', { class: 'num' + (r.profit < 0 ? ' is-down' : ''), text: App.fmt.yen(r.profit) }));
      })))));
    if (buttons[focusKey]) buttons[focusKey].focus();
  }

  function renderSettings(root, data, today) {
    var settings = data.settings || {};
    var month = today.slice(0, 7);
    var current = (data.monthlyMargins || []).find(function (m) {
      return m.month === month && m.rate !== null;
    });
    var node = card('利益の設定');
    node.appendChild(el('p', { text: '標準の粗利率：' + App.fmt.pct(settings.marginRate) }));
    node.appendChild(el('p', {
      text: '今月（' + month.replace('-', '/') + '）の粗利率：' +
        (current ? App.fmt.pct(current.rate) : '指定なし（標準を使います）')
    }));
    node.appendChild(el('p', {
      text: '有料配信の単価：' + (typeof settings.unitCost === 'number' ? App.fmt.num(settings.unitCost) + '円/通' : '—')
    }));
    node.appendChild(el('p', { class: 'muted', text: '配信料・粗利・利益は、シートで計算した値をそのまま表示しています。' }));
    node.appendChild(el('p', {}, App.safeLink(data.settingsUrl, '「月別粗利率」のシートを開く')));
    root.appendChild(node);
  }

  function render(root, data, ctx) {
    var all = (data && data.rows) || [];
    var today = todayJst();
    var buttons = {};
    var body = el('div', {});

    function draw() {
      var rows = all.filter(function (r) { return inPeriod(r, view.period, today); });
      PERIODS.forEach(function (p) {
        var on = p[0] === view.period;
        buttons[p[0]].className = 'btn btn-small' + (on ? '' : ' btn-sub');
        buttons[p[0]].setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      var dates = rows.map(function (r) { return r.date; }).filter(Boolean).sort();
      ctx.setMeta({
        period: dates.length ? App.fmt.date(dates[0]) + '〜' + App.fmt.date(dates[dates.length - 1]) : '—',
        updated: App.fmt.date(data.updatedAt)
      });

      body.textContent = '';
      if (!rows.length) {
        body.appendChild(App.empty('この期間の配信はありません'));
        return;
      }
      renderKpi(body, summarize(rows));
      renderTrend(body, rows);
      renderCompare(body, '配信リスト別の比較', '配信リスト',
        groupRows(rows, function (r) { return r.list || '（未設定）'; }, LIST_ORDER));
      renderCompare(body, 'テーマ別の比較', 'テーマ',
        groupRows(rows, function (r) { return themeOf(r.subject); },
          THEMES.map(function (t) { return t[0]; }).concat(OTHER_THEME)));
      var listCard = card('配信一覧');
      listCard.appendChild(el('div', { class: 'hint' },
        'クリック数は2026-09-05から急に減っており、集計方法が変わった可能性があります。前後の比較には使わないでください。'));
      var area = el('div', {});
      listCard.appendChild(area);
      body.appendChild(listCard);
      renderList(area, rows, today, null);
    }

    if (!all.length) {
      ctx.setMeta({ period: '—', updated: App.fmt.date(data && data.updatedAt) });
      root.appendChild(App.empty('メルマガの実績はまだありません'));
      renderSettings(root, data || {}, today);
      return;
    }

    root.appendChild(el('div', { class: 'filters', role: 'group', 'aria-label': '期間' },
      PERIODS.map(function (p) {
        buttons[p[0]] = el('button', {
          type: 'button', class: 'btn btn-small',
          onclick: function () { view.period = p[0]; draw(); }
        }, p[1]);
        return buttons[p[0]];
      })));
    root.appendChild(body);
    renderSettings(root, data, today);
    draw();
  }

  App.registerTab({
    id: 'mail',
    label: 'メルマガ',
    store: '楽天店',
    load: function (ctx) { return App.api('mail', ctx.force ? { force: true } : {}); },
    render: render,
    logic: { themeOf: themeOf, summarize: summarize, groupRows: groupRows, inPeriod: inPeriod, sortRows: sortRows, isRecent: isRecent }
  });
})();
