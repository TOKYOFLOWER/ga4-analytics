// アクセス解析（公式サイトのGA4と、AI分析A/B）
(function () {
  'use strict';

  var el = App.el;

  // AI分析A/Bテスト表示設定
  // 'blind' = ラベルを「レポートA/B」のみ表示（モデル名は非公開）。A=Gemini/B=Claudeで固定。
  var REPORT_LABEL_MODE = 'named';
  var REPORT_LABEL_FIXED_MAP = { A: 'Gemini(gemini-2.5-flash-lite)', B: 'Claude(claude-sonnet-5)' };

  var CHANNEL_NAME_MAP = {
    'Direct': '直接アクセス',
    'Organic Search': '検索エンジン（自然検索）',
    'Organic Social': 'SNS（自然流入）',
    'Referral': '他サイトからのリンク',
    'Paid Search': '検索広告',
    'Paid Social': 'SNS広告',
    'Email': 'メール',
    'Affiliates': 'アフィリエイト',
    'Display': 'ディスプレイ広告',
    'Cross-network': 'クロスネットワーク広告',
    'Unassigned': '未分類',
    'Organic Shopping': 'ショッピング（自然）',
    'Paid Shopping': 'ショッピング広告',
    'Video': '動画',
    'Audio': '音声',
    'SMS': 'SMS',
    'Mobile Push Notifications': 'プッシュ通知',
    'Paid Other': 'その他の広告',
    '(not set)': '（未設定）'
  };

  function translateChannel(name) {
    if (name == null) return '';
    return CHANNEL_NAME_MAP[name] || name;
  }

  var PARTS = [
    { key: 'daily', action: 'ga4_daily', label: '日別サマリ' },
    { key: 'pages', action: 'ga4_pages', label: 'ページ別' },
    { key: 'channels', action: 'ga4_channels', label: '集客チャネル' },
    { key: 'conversions', action: 'ga4_conversions', label: 'コンバージョン' }
  ];

  function settle(promise) {
    return promise.then(
      function (data) {
        // 各レポートは {error} を返すことがある
        if (data && data.error) return { error: { code: 'server_error', message: String(data.error) } };
        return { data: data };
      },
      function (error) { return { error: error }; }
    );
  }

  async function load() {
    // AI分析は時間がかかるので待たない
    var ai = settle(App.api('ga4_ai'));
    var results = await Promise.all(PARTS.map(function (part) { return settle(App.api(part.action)); }));
    if (results.every(function (r) { return r.error; })) throw results[0].error;
    var out = { ai: ai, errors: [] };
    PARTS.forEach(function (part, i) {
      if (results[i].error) out.errors.push(part.label + '：' + results[i].error.message);
      else out[part.key] = results[i].data || [];
    });
    return out;
  }

  function card(icon, title, hint) {
    return el('div', { class: 'card' },
      el('h2', { class: 'card-title' }, el('span', { 'aria-hidden': 'true' }, icon + ' '), title),
      el('div', { class: 'hint' }, el('strong', { text: hint[0] }), hint[1]));
  }

  // 取得に失敗した部分は null、0件は空の配列
  function hasRows(node, rows) {
    if (rows && rows.length) return true;
    node.appendChild(App.empty(rows ? 'この期間のデータはありません' : '読み込めませんでした'));
    return false;
  }

  function chartBox(node, label) {
    var canvas = el('canvas', { role: 'img', 'aria-label': label });
    node.appendChild(el('div', { class: 'chart-box' }, canvas));
    return canvas;
  }

  function renderKPI(root, daily) {
    if (!daily || !daily.length) return;
    var sum = function (key) {
      return daily.reduce(function (total, d) { return total + (Number(d[key]) || 0); }, 0);
    };
    root.appendChild(el('div', { class: 'kpi-row' }, [
      ['ユーザー数（合計）', 'users'],
      ['セッション数', 'sessions'],
      ['ページビュー', 'pageviews'],
      ['コンバージョン', 'conversions']
    ].map(function (item) {
      return el('div', { class: 'kpi-box' },
        el('div', { class: 'kpi-value', text: App.fmt.num(sum(item[1])) }),
        el('div', { class: 'kpi-label', text: item[0] }));
    })));
  }

  function renderDaily(root, data) {
    var node = card('📈', '日別アクセス推移', ['このグラフの見方：',
      '横軸が日付、縦軸がそれぞれの数値です。折れ線が右肩上がりならアクセスが増加傾向です。週末や祝日にどう変化するかもチェックしてみましょう。']);
    root.appendChild(node);
    if (!hasRows(node, data)) return;
    var line = function (label, key, color, fill) {
      return {
        label: label,
        data: data.map(function (d) { return d[key]; }),
        borderColor: color,
        backgroundColor: fill,
        fill: true,
        tension: 0.3,
        pointRadius: 2
      };
    };
    App.chart(chartBox(node, '日別のユーザー数、セッション数、PVの折れ線グラフ'), {
      type: 'line',
      data: {
        labels: data.map(function (d) { return String(d.date).substring(5); }),
        datasets: [
          line('ユーザー数', 'users', '#e91e63', 'rgba(233,30,99,0.08)'),
          line('セッション数', 'sessions', '#81c784', 'rgba(129,199,132,0.08)'),
          line('PV', 'pageviews', '#f48fb1', 'rgba(244,143,177,0.08)')
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top' } },
        scales: {
          x: { ticks: { maxRotation: 45, font: { size: 11 } } },
          y: { beginAtZero: true }
        }
      }
    });
  }

  function renderChannels(root, data) {
    var node = card('🥧', '集客チャネル別セッション', ['このグラフの見方：',
      'お客様がどこからサイトに来ているかを示します。「Organic Search」は検索エンジン、「Direct」はURL直接入力やブックマーク、「Social」はSNSからの流入です。大きい割合のチャネルが主な集客源です。']);
    root.appendChild(node);
    if (!hasRows(node, data)) return;

    // チャネルグループ単位で集計（日本語化）
    var map = {};
    data.forEach(function (d) {
      var key = translateChannel(d.channel);
      map[key] = (map[key] || 0) + d.sessions;
    });
    var entries = Object.keys(map).map(function (k) { return [k, map[k]]; })
      .sort(function (a, b) { return b[1] - a[1]; });
    var labels = entries.map(function (e) { return e[0]; });

    var canvas = el('canvas', { role: 'img', 'aria-label': '集客チャネル別セッションの円グラフ' });
    node.appendChild(el('div', { class: 'channel-chart' }, canvas));
    App.chart(canvas, {
      type: 'doughnut',
      data: {
        labels: labels,
        datasets: [{
          data: entries.map(function (e) { return e[1]; }),
          backgroundColor: labels.map(function (_, i) { return App.colors.series[i % App.colors.series.length]; }),
          borderWidth: 2,
          borderColor: '#fff'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        plugins: {
          legend: { position: 'bottom', labels: { font: { size: 12 } } },
          tooltip: {
            callbacks: {
              label: function (item) {
                var total = item.dataset.data.reduce(function (a, b) { return a + b; }, 0);
                var pct = (item.raw / total * 100).toFixed(1);
                return item.label + ': ' + item.raw.toLocaleString() + ' (' + pct + '%)';
              }
            }
          }
        }
      }
    });
  }

  function renderPages(root, data) {
    var node = card('📄', 'ページ別アクセスランキング（上位20件）', ['この表の見方：',
      'どのページがよく見られているかのランキングです。PV（ページビュー）が多いページは人気コンテンツです。直帰率が高い場合、そのページだけ見て離脱するお客様が多いことを意味します。']);
    root.appendChild(node);
    if (!hasRows(node, data)) return;
    var num = function (v, suffix) { return el('td', { class: 'num' }, App.fmt.num(v), suffix); };
    node.appendChild(el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'ページ別アクセスの表' },
      el('table', {},
        el('thead', {}, el('tr', {},
          ['#', 'ページタイトル', 'パス'].map(function (h) { return el('th', { scope: 'col', text: h }); }),
          ['PV', 'ユーザー', '滞在秒', '直帰率'].map(function (h) { return el('th', { scope: 'col', class: 'num', text: h }); }))),
        el('tbody', {}, data.slice(0, 20).map(function (d, i) {
          return el('tr', {},
            el('td', { text: i + 1 }),
            el('td', { class: 'page-title', text: d.pageTitle }),
            el('td', { class: 'page-path', text: d.pagePath }),
            num(d.pageviews),
            num(d.users),
            num(d.avgDuration),
            num(d.bounceRate, '%'));
        })))));
  }

  function renderConversions(root, data) {
    var node = card('🎯', 'コンバージョン日次推移', ['このグラフの見方：',
      '購入・お問合せ・電話タップなどの成果（コンバージョン）が日ごとにどれくらい発生しているかを示します。棒が高い日ほど成果が多い日です。急に増えた日は施策の効果が出ている可能性があります。']);
    root.appendChild(node);
    if (!hasRows(node, data)) return;

    var byEvent = new Map();
    var dateSet = new Set();
    data.forEach(function (d) {
      if (!byEvent.has(d.eventName)) byEvent.set(d.eventName, new Map());
      byEvent.get(d.eventName).set(d.date, d.eventCount);
      dateSet.add(d.date);
    });
    var dates = Array.from(dateSet).sort();
    var datasets = Array.from(byEvent.keys()).map(function (name, i) {
      return {
        label: name,
        data: dates.map(function (date) { return byEvent.get(name).get(date) || 0; }),
        backgroundColor: App.colors.series[i % 6],
        borderRadius: 3
      };
    });
    App.chart(chartBox(node, 'コンバージョンの日別棒グラフ'), {
      type: 'bar',
      data: { labels: dates.map(function (d) { return String(d).substring(5); }), datasets: datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top' } },
        scales: {
          x: { stacked: true, ticks: { maxRotation: 45, font: { size: 11 } } },
          y: { stacked: true, beginAtZero: true }
        }
      }
    });
  }

  // ---------- AI分析（A/B比較） ----------
  // 簡易Markdown表示（見出し・太字**・箇条書き-・区切り線---・表）。HTML文字列は作らず、要素を組み立てる
  function inlineMd(text) {
    return text.split(/\*\*(.+?)\*\*/g).map(function (part, i) {
      if (i % 2 === 1) return el('strong', { text: part });
      return part;
    });
  }

  function isTableRow(line) {
    return /^\s*\|.*\|\s*$/.test(line);
  }
  function isTableSeparator(line) {
    return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
  }
  function splitTableRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
      .map(function (cell) { return cell.trim(); });
  }

  function renderMarkdownLite(target, text) {
    var lines = String(text).split(/\r?\n/);
    var list = null;
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      var heading = line.match(/^#{1,6}\s+(.*)$/);
      var bullet = line.match(/^-\s+(.*)$/);

      if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        list = null;
        var head = el('tr', {}, splitTableRow(line).map(function (c) { return el('th', {}, inlineMd(c)); }));
        var tbody = el('tbody', {});
        i += 2;
        while (i < lines.length && isTableRow(lines[i])) {
          tbody.appendChild(el('tr', {}, splitTableRow(lines[i]).map(function (c) { return el('td', {}, inlineMd(c)); })));
          i++;
        }
        target.appendChild(el('div', { class: 'table-scroll' }, el('table', {}, el('thead', {}, head), tbody)));
        continue;
      }

      if (bullet && !heading) {
        if (!list) { list = el('ul', {}); target.appendChild(list); }
        list.appendChild(el('li', {}, inlineMd(bullet[1])));
      } else {
        list = null;
        if (heading) target.appendChild(el('h4', {}, inlineMd(heading[1])));
        else if (line.trim() === '---') target.appendChild(el('hr', {}));
        else if (line.trim() !== '') target.appendChild(el('p', {}, inlineMd(line)));
      }
      i++;
    }
  }

  var viewTracked = false;
  function trackReportView(node) {
    if (viewTracked || typeof IntersectionObserver === 'undefined') return;
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting && !viewTracked) {
          viewTracked = true;
          App.track('ai_report_view');
          observer.disconnect();
        }
      });
    }, { threshold: 0.3 });
    observer.observe(node);
  }

  function renderAI(root, pending) {
    var body = el('div', { 'aria-live': 'polite' });
    var node = card('🤖', 'AI分析レポート（A/B比較）', ['このセクションの見方：',
      '同じデータを2つのAIが分析したレポートです。読み比べて、自社に合う分析スタイルを見つけてください。']);
    node.appendChild(body);
    root.appendChild(el('div', { class: 'ai-section-wrap' }, node));

    function show(promise) {
      body.textContent = '';
      body.appendChild(App.empty('AIレポートを取得しています…（数分かかることがあります）'));
      promise.then(function (result) {
        body.textContent = '';
        var ai = result.data;
        if (result.error || !ai) {
          body.appendChild(el('div', { class: 'alert' },
            'AIレポートを表示できません：' + ((result.error && result.error.message) || 'データがありません'),
            el('button', {
              type: 'button', class: 'btn btn-small',
              onclick: function () { show(settle(App.api('ga4_ai'))); }
            }, '再試行')));
          return;
        }
        body.appendChild(el('div', { class: 'ai-report-grid' }, ['A', 'B'].map(function (side) {
          var variant = ai.variants && ai.variants[side];
          var content = el('div', { class: 'ai-report-body' });
          if (!variant) content.appendChild(el('p', { class: 'ai-error', text: 'データがありません' }));
          else if (!variant.text) content.appendChild(el('p', { class: 'ai-error', text: '生成エラー: ' + (variant.error || '不明なエラー') }));
          else renderMarkdownLite(content, variant.text);
          var label = REPORT_LABEL_MODE === 'blind' ? 'レポート ' + side : REPORT_LABEL_FIXED_MAP[side];
          return el('div', { class: 'ai-report-col', tabindex: '0' }, el('h3', { text: label }), content);
        })));
        var kind = ai.cached ? 'キャッシュ（本日分・生成済み）' : '新規生成';
        var generatedAt = ai.generatedAt ? new Date(ai.generatedAt).toLocaleString('ja-JP') : '';
        body.appendChild(el('div', {
          class: 'ai-report-meta',
          text: kind + ' / 対象日: ' + (ai.date || '—') + (generatedAt ? ' / 生成時刻: ' + generatedAt : '')
        }));
        trackReportView(node);
      });
    }
    show(pending);
  }

  function render(root, data, ctx) {
    root.classList.add('is-wide');
    var narrow = el('div', { class: 'narrow' });
    root.appendChild(narrow);

    if (data.errors.length) {
      narrow.appendChild(el('div', { class: 'alert', role: 'alert' },
        data.errors.map(function (message) { return el('div', { text: 'エラー：' + message }); })));
    }

    var dates = (data.daily || []).map(function (d) { return d.date; }).sort();
    ctx.setMeta({
      period: dates.length
        ? App.fmt.date(dates[0]) + '〜' + App.fmt.date(dates[dates.length - 1])
        : '過去30日間',
      updated: new Date().toLocaleString('ja-JP')
    });

    renderKPI(narrow, data.daily);
    renderDaily(narrow, data.daily || null);
    renderChannels(narrow, data.channels || null);
    renderPages(narrow, data.pages || null);
    renderConversions(narrow, data.conversions || null);
    renderAI(root, data.ai);
  }

  App.registerTab({ id: 'ga4', label: 'アクセス解析', store: '公式サイト', load: load, render: render });
})();
