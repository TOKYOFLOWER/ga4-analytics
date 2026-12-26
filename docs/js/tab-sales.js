// 楽天売上（楽天店の日次売上）。空欄（null）は0円にしない。
(function () {
  'use strict';

  var el = App.el;

  var STALE_DAYS = 2; // 昨日までの実績がこの日数以上空いたら知らせる

  // ---------- 集計（画面を使わない部分） ----------
  function todayJst() {
    return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  }

  function has(v) {
    return typeof v === 'number' && isFinite(v);
  }

  // 値があるものだけの合計。1つもなければ null
  function sum(items, valueOf) {
    return items.reduce(function (total, item) {
      var v = valueOf(item);
      return has(v) ? (total || 0) + v : total;
    }, null);
  }

  function pick(key) {
    return function (d) { return d[key]; };
  }

  function monthStats(days) {
    var entered = days.filter(function (d) { return has(d.sales); });
    var through = entered.length ? entered[entered.length - 1].date : null;
    // 昨年比は、今年の実績と昨年実績の両方がある日だけ
    var both = entered.filter(function (d) { return has(d.lastYear); });
    var thisSame = sum(both, pick('sales'));
    var lastSame = sum(both, pick('lastYear'));
    var total = sum(entered, pick('sales'));
    var lastMonth = sum(days, pick('lastYear'));

    var withCvr = days.filter(function (d) { return has(d.visitors) && has(d.cvr); });
    var cvrBase = sum(withCvr, pick('visitors'));
    // 注文数は 売上÷客単価。客単価は合計÷合計
    var withAov = days.filter(function (d) { return has(d.sales) && has(d.aov) && d.aov > 0; });
    var orders = sum(withAov, function (d) { return d.sales / d.aov; });

    return {
      total: total,
      through: through,
      enteredDays: entered.length,
      holes: through ? days.filter(function (d) { return d.date < through && !has(d.sales); }).length : 0,
      thisSame: thisSame,
      lastSame: lastSame,
      sameDays: both.length,
      yoy: lastSame ? thisSame / lastSame : null,
      lastMonth: lastMonth,
      progress: lastMonth && has(total) ? total / lastMonth : null,
      visitors: sum(days, pick('visitors')),
      // cvr は％の数値。人数で重みづけして、割合（0〜1）で返す
      cvr: cvrBase ? sum(withCvr, function (d) { return d.cvr * d.visitors; }) / cvrBase / 100 : null,
      aov: orders ? sum(withAov, pick('sales')) / orders : null
    };
  }

  // 実績が昨日まで2日以上空いていれば、知らせる文を返す
  function staleMessage(through, today) {
    if (!through) return '実績がまだ1日も入っていません。取り込みを確認してください';
    var yesterday = Date.parse(today) - 86400000;
    if (Math.round((yesterday - Date.parse(through)) / 86400000) < STALE_DAYS) return null;
    var label = Number(through.slice(5, 7)) + '/' + Number(through.slice(8, 10));
    if (through.slice(0, 4) !== today.slice(0, 4)) label = through.slice(0, 4) + '/' + label;
    return label + 'で止まっています。取り込みを確認してください';
  }

  function yymm(today) {
    return today.slice(2, 4) + today.slice(5, 7);
  }

  // 未来でない最新の月タブ（読めなかったタブも含める）
  function currentMonth(summary, today) {
    var all = summary.months.map(function (m) { return m.month; })
      .concat(summary.skippedTabs || [])
      .filter(function (m) { return m <= yymm(today); })
      .sort();
    return all.length ? all[all.length - 1] : null;
  }

  function lastEntered(summary) {
    var list = summary.months.filter(function (m) { return m.enteredThrough; })
      .sort(function (a, b) { return a.month < b.month ? -1 : 1; });
    return list.length ? list[list.length - 1] : null;
  }

  function monthLabel(month) {
    return '20' + month.slice(0, 2) + '年' + Number(month.slice(2)) + '月';
  }

  function eventText(events) {
    if (!events) return '';
    return [events.regular, events.major, events.own].filter(Boolean).join('／');
  }

  // ---------- 読み込み ----------
  function fetchSales(params, force) {
    if (force) params.force = true;
    return App.api('sales', params);
  }

  async function load(ctx) {
    var force = !!(ctx && ctx.force);
    // メルマガが取れなくても売上は出す
    var mail = App.can('mail')
      ? App.api('mail').then(
        function (data) { return { rows: (data && data.rows) || [] }; },
        function () { return { error: true }; })
      : Promise.resolve(null);
    var summary = await fetchSales({ summary: true }, force);
    var current = currentMonth(summary, todayJst());
    var month = current ? await fetchSales({ month: current }, force) : null;
    return { summary: summary, current: current, month: month, mail: await mail, force: force };
  }

  // ---------- 画面 ----------
  function card(title) {
    return el('div', { class: 'card' }, el('h2', { class: 'card-title', text: title }));
  }

  function kpi(value, label, sub, subClass) {
    return el('div', { class: 'kpi-box' },
      el('div', { class: 'kpi-value', text: value }),
      el('div', { class: 'kpi-label', text: label }),
      sub ? el('div', { class: 'kpi-sub' + (subClass ? ' ' + subClass : ''), text: sub }) : null);
  }

  function warn(text) {
    return el('div', { class: 'alert alert-warn', role: 'alert', text: text });
  }

  function chartBox(node, label) {
    var canvas = el('canvas', { role: 'img', 'aria-label': label });
    node.appendChild(el('div', { class: 'chart-box' }, canvas));
    return canvas;
  }

  function tableWrap(label, heads, numFrom, rows) {
    return el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': label },
      el('table', {},
        el('thead', {}, el('tr', {}, heads.map(function (h, i) {
          return el('th', { scope: 'col', class: i >= numFrom[0] && i <= numFrom[1] ? 'num' : null, text: h });
        }))),
        el('tbody', {}, rows)));
  }

  function renderSummaryNumbers(node, s) {
    var diff = s.yoy === null ? null : s.thisSame - s.lastSame;
    node.appendChild(el('div', { class: 'kpi-row' },
      kpi(App.fmt.yen(s.total), '売上の累計',
        s.through ? App.fmt.date(s.through) + 'まで入力済み' : '実績はまだありません'),
      kpi(App.fmt.pct(s.yoy), '昨年の同じ日数との比較',
        diff === null ? null
          : (diff >= 0 ? '+' : '−') + App.fmt.yen(Math.abs(diff)) + '（昨年 ' + App.fmt.yen(s.lastSame) + '）',
        diff === null ? null : (diff >= 0 ? 'is-up' : 'is-down')),
      kpi(App.fmt.pct(s.progress), '昨年の月合計に対する進み具合', '昨年の月合計 ' + App.fmt.yen(s.lastMonth))));
    var notes = ['昨年比は、実績が入っていて昨年実績もある' + s.sameDays + '日分で比べています。'];
    if (s.holes) notes.push('途中に未入力の日が' + s.holes + '日あります。');
    node.appendChild(el('p', { class: 'muted', text: notes.join('') }));
  }

  function renderDailyChart(node, days, mailDates) {
    var labels = days.map(function (d) { return Number(d.date.slice(8)) + '日'; });
    // 印は、表示しない補助軸の上の方に置く
    var mark = function (label, test, height, style, color) {
      return {
        type: 'line', label: label, yAxisID: 'mark', showLine: false,
        data: days.map(function (d) { return test(d) ? height : null; }),
        pointStyle: style, pointRadius: 6, pointHoverRadius: 8,
        borderColor: color, backgroundColor: color
      };
    };
    var datasets = [
      { type: 'bar', label: '今年（円）', data: days.map(pick('sales')), backgroundColor: App.colors.pink, order: 2 },
      {
        type: 'line', label: '昨年（円）', data: days.map(pick('lastYear')),
        borderColor: App.colors.greenDark, backgroundColor: App.colors.greenDark, pointRadius: 2, order: 1
      },
      mark('イベントの日', function (d) { return eventText(d.events) !== ''; }, 0.97, 'triangle', '#b26a00')
    ];
    if (mailDates) {
      datasets.push(mark('メルマガ配信日', function (d) { return mailDates.has(d.date); }, 0.9, 'rectRot', App.colors.pinkDark));
    }
    App.chart(chartBox(node, '日別の売上の今年と昨年の比較グラフ'), {
      type: 'bar',
      data: { labels: labels, datasets: datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'top', labels: { usePointStyle: true } },
          tooltip: {
            callbacks: {
              label: function (item) {
                if (item.dataset.yAxisID !== 'mark') return item.dataset.label + '：' + App.fmt.num(item.raw);
                if (item.dataset.label !== 'イベントの日') return item.dataset.label;
                return 'イベント：' + eventText(days[item.dataIndex].events);
              }
            }
          }
        },
        scales: {
          y: { beginAtZero: true, grace: '20%' },
          mark: { display: false, min: 0, max: 1 }
        }
      }
    });
  }

  function renderDaily(root, days, mail) {
    var node = card('日別の売上（今年と昨年）');
    root.appendChild(node);
    var mailDates = mail && mail.rows
      ? new Set(mail.rows.map(function (r) { return r.date; }).filter(Boolean))
      : null;
    if (mailDates) {
      node.appendChild(el('div', { class: 'hint', text: 'メルマガ配信日の印は日付を重ねただけです。売上の増減が配信の効果とは限りません。' }));
    } else if (mail && mail.error) {
      node.appendChild(warn('メルマガの配信日は取得できませんでした。売上だけを表示しています。'));
    }
    renderDailyChart(node, days, mailDates);

    var heads = ['日付', '今年', '昨年', 'アクセス', '転換率', '客単価', 'イベント'];
    if (mailDates) heads.push('メルマガ');
    node.appendChild(el('details', {},
      el('summary', { text: '日別の表を開く' }),
      tableWrap('日別の売上の表', heads, [1, 5], days.map(function (d) {
        return el('tr', {},
          el('td', { text: App.fmt.date(d.date) }),
          el('td', { class: 'num', text: App.fmt.yen(d.sales) }),
          el('td', { class: 'num', text: App.fmt.yen(d.lastYear) }),
          el('td', { class: 'num', text: App.fmt.num(d.visitors) }),
          el('td', { class: 'num', text: has(d.cvr) ? App.fmt.pct(d.cvr / 100, 2) : '—' }),
          el('td', { class: 'num', text: App.fmt.yen(d.aov) }),
          el('td', { class: 'page-title', text: eventText(d.events) }),
          mailDates ? el('td', { text: mailDates.has(d.date) ? '配信' : '' }) : null);
      }))));
  }

  function renderMonth(area, month, data, ctx) {
    area.textContent = '';
    var days = (month && month.days) || [];
    var s = monthStats(days);
    ctx.setMeta({
      period: days.length
        ? App.fmt.date(days[0].date) + '〜' + App.fmt.date(s.through || days[days.length - 1].date) +
          (s.through ? '' : '（実績なし）')
        : '—',
      updated: month && month.updatedAt
        ? App.fmt.date(month.updatedAt) + ' ' + String(month.updatedAt).slice(11, 16) + ' 読み込み'
        : '—'
    });
    if (!days.length) {
      area.appendChild(App.empty(month && month.skippedTabs && month.skippedTabs.length
        ? 'この月のタブは見出しが合わないため、読めませんでした'
        : 'この月のデータはありません'));
      return;
    }

    var node = card(monthLabel(month.month) + 'の売上');
    area.appendChild(node);
    renderSummaryNumbers(node, s);

    renderDaily(area, days, data.mail);

    var metrics = card('アクセスと購入の指標');
    area.appendChild(metrics);
    metrics.appendChild(el('div', { class: 'kpi-row' },
      kpi(App.fmt.num(s.visitors), 'アクセス人数（合計）'),
      kpi(App.fmt.pct(s.cvr, 2), '転換率', 'アクセス人数で重みづけした平均'),
      kpi(App.fmt.yen(s.aov), '客単価', '売上の合計÷注文数（売上÷客単価）')));
  }

  function renderTrend(root, months, today) {
    var node = card('月別の売上の推移');
    root.appendChild(node);
    var list = months.filter(function (m) { return m.month <= yymm(today); });
    if (!list.length) {
      node.appendChild(App.empty('月別のデータがありません'));
      return;
    }
    App.chart(chartBox(node, '月別の売上の棒グラフ'), {
      type: 'bar',
      data: {
        labels: list.map(function (m) { return '20' + m.month.slice(0, 2) + '/' + m.month.slice(2); }),
        datasets: [
          { label: '売上（円）', data: list.map(pick('sales')), backgroundColor: App.colors.pink },
          { label: '昨年の月合計（円）', data: list.map(pick('lastYear')), backgroundColor: App.colors.green }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top' } },
        scales: { y: { beginAtZero: true } }
      }
    });
    node.appendChild(tableWrap('月別の売上の表', ['月', '売上', '入力日数', '昨年の同じ日数', '昨年の月合計'], [1, 4],
      list.slice().reverse().map(function (m) {
        return el('tr', {},
          el('td', { class: 'nowrap', text: monthLabel(m.month) }),
          el('td', { class: 'num', text: App.fmt.yen(m.sales) }),
          el('td', { class: 'num', text: m.enteredDays + '/' + m.daysInMonth }),
          el('td', { class: 'num', text: App.fmt.yen(m.lastYearSameDays) }),
          el('td', { class: 'num', text: App.fmt.yen(m.lastYear) }));
      })));
  }

  function render(root, data, ctx) {
    var summary = data.summary;
    var today = todayJst();
    var latest = lastEntered(summary);

    var through = latest ? latest.enteredThrough : null;
    if (data.month && data.month.enteredThrough && (!through || data.month.enteredThrough > through)) {
      through = data.month.enteredThrough;
    }
    var stale = staleMessage(through, today);
    if (stale) root.appendChild(warn(stale));

    var skipped = summary.skippedTabs || [];
    if (skipped.length) {
      root.appendChild(warn('見出しが合わないため読めなかったタブ：' + skipped.join('、')));
    }

    if (!data.current) {
      ctx.setMeta({ period: '—', updated: '—' });
      root.appendChild(App.empty('楽天売上のデータがありません'));
      return;
    }

    var cache = {};
    cache[data.current] = data.month;
    var area = el('div', { 'aria-live': 'polite' });
    var seq = 0;

    async function show(month) {
      var mine = ++seq;
      if (!cache[month]) {
        area.textContent = '';
        area.appendChild(App.empty('データを取得中…'));
        ctx.setMeta({ period: '—', updated: '—' });
        try {
          cache[month] = await fetchSales({ month: month }, data.force);
        } catch (error) {
          if (mine !== seq) return;
          area.textContent = '';
          area.appendChild(el('div', { class: 'alert', role: 'alert' },
            'エラー：' + ((error && error.code && error.message) || '表示できませんでした。'),
            el('button', { type: 'button', class: 'btn btn-small', onclick: function () { show(month); } }, '再試行')));
          return;
        }
        if (mine !== seq) return;
      }
      renderMonth(area, cache[month], data, ctx);
    }

    var choices = summary.months.map(function (m) { return m.month; })
      .filter(function (m) { return m <= yymm(today); });
    if (choices.indexOf(data.current) === -1) choices.push(data.current);
    choices.sort().reverse();

    var select = el('select', {
      id: 'sales-month',
      onchange: function (event) { show(event.target.value); }
    }, choices.map(function (m) {
      return el('option', { value: m, selected: m === data.current }, monthLabel(m));
    }));
    root.appendChild(el('div', { class: 'filters' }, el('label', { for: 'sales-month' }, '表示する月 '), select));

    var currentEntered = data.month && data.month.enteredThrough;
    if (!currentEntered && latest && latest.month !== data.current) {
      root.appendChild(el('div', { class: 'hint' },
        monthLabel(data.current) + 'の実績はまだありません。直近の実績は' + monthLabel(latest.month) + 'です。 ',
        el('button', {
          type: 'button', class: 'btn btn-sub btn-small',
          onclick: function () {
            select.value = latest.month;
            show(latest.month);
          }
        }, monthLabel(latest.month) + 'を表示')));
    }

    root.appendChild(area);
    renderMonth(area, data.month, data, ctx);
    renderTrend(root, summary.months, today);
  }

  App.registerTab({
    id: 'sales',
    label: '楽天売上',
    store: '楽天店',
    load: load,
    render: render,
    logic: { monthStats: monthStats, staleMessage: staleMessage, currentMonth: currentMonth }
  });
})();
