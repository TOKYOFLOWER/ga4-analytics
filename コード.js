/**
 * ====================================================
 * 銀座東京フラワー GA4 自動レポート
 * ====================================================
 * 
 * 【設定手順】
 * 1. レポート用のスプレッドシートを作成
 * 2. 拡張機能 → Apps Script を開く
 * 3. このコードを貼り付け
 * 4. 左メニュー「サービス」→「+」→「Google Analytics Data API」を追加
 * 5. 一度 exportAllReports() を手動実行して認証を許可
 * 6. トリガー設定（後述）
 * 
 * 【トリガー設定】
 * 左メニュー「トリガー」→「トリガーを追加」
 * - 実行する関数: exportAllReports
 * - イベントのソース: 時間主導型
 * - 時間ベースのトリガーのタイプ: 日付ベースのタイマー
 * - 時刻: 午前6時〜7時（推奨）
 */

// ============================================
// 設定
// ============================================
const CONFIG = {
  GA4_PROPERTY_ID: '399498376',  // 銀座東京フラワー GA4
  DATE_RANGE_DAYS: 30,           // 取得する日数（過去30日）
  
  // シート名
  SHEETS: {
    DAILY_SUMMARY: 'GA4_日別サマリ',
    PAGE_REPORT: 'GA4_ページ別',
    CHANNEL_REPORT: 'GA4_集客チャネル別',
    CONVERSION_REPORT: 'GA4_コンバージョン別',
    AI_ANALYSIS: 'GA4_AI分析',
    AI_ANALYSIS_LOG: 'GA4_AI分析_ログ'
  },

  // コンバージョンイベント名（GA4で設定済みのもの）
  CONVERSION_EVENTS: [
    'makeshop_analytics_purchase',
    'purchase',
    'お問合せ完了',
    '電話リンク'
  ],

  // AI分析（A/Bテスト用に2モデルを並列生成）
  GEMINI_MODEL: 'gemini-2.5-flash-lite',
  CLAUDE_MODEL: 'claude-sonnet-5'
};


// ============================================
// メイン実行関数（トリガーで呼び出す）
// ============================================
/**
 * 全レポートを一括実行
 * トリガーにはこの関数を設定してください
 */
function exportAllReports() {
  console.log('=== GA4レポート取得開始 ===');
  
  try {
    exportDailySummary();
    console.log('✓ 日別サマリ完了');
    
    exportPageReport();
    console.log('✓ ページ別完了');
    
    exportChannelReport();
    console.log('✓ 集客チャネル別完了');
    
    exportConversionReport();
    console.log('✓ コンバージョン別完了');
    
    console.log('=== 全レポート取得完了 ===');
    
  } catch (error) {
    console.error('エラー発生:', error);
    // エラー通知メールを送る場合はここに追加
  }
}


// ============================================
// 1. 日別サマリレポート
// ============================================
/**
 * 日別の基本指標を取得
 * - 日付、ユーザー数、セッション数、PV、エンゲージメント率
 */
function exportDailySummary() {
  const sheetName = CONFIG.SHEETS.DAILY_SUMMARY;
  const sheet = getOrCreateSheet(sheetName);
  
  const header = [
    '取得日時',
    '日付',
    'ユーザー数',
    '新規ユーザー数',
    'セッション数',
    'ページビュー数',
    'エンゲージメント率(%)',
    '平均セッション時間(秒)',
    'コンバージョン数'
  ];
  
  const property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  
  const request = {
    dateRanges: [
      { startDate: CONFIG.DATE_RANGE_DAYS + 'daysAgo', endDate: 'yesterday' }
    ],
    dimensions: [
      { name: 'date' }
    ],
    metrics: [
      { name: 'totalUsers' },
      { name: 'newUsers' },
      { name: 'sessions' },
      { name: 'screenPageViews' },
      { name: 'engagementRate' },
      { name: 'averageSessionDuration' },
      { name: 'conversions' }
    ],
    orderBys: [
      { dimension: { dimensionName: 'date' }, desc: false }
    ]
  };
  
  const response = AnalyticsData.Properties.runReport(request, property);
  
  if (!response.rows || response.rows.length === 0) {
    console.log('日別サマリ: データなし');
    return;
  }
  
  const now = new Date();
  const values = response.rows.map(row => {
    const dim = row.dimensionValues;
    const met = row.metricValues;
    
    // 日付を YYYY-MM-DD 形式に変換
    const dateStr = dim[0].value;
    const formattedDate = dateStr.substring(0, 4) + '-' + 
                          dateStr.substring(4, 6) + '-' + 
                          dateStr.substring(6, 8);
    
    return [
      now,
      formattedDate,
      Number(met[0].value),
      Number(met[1].value),
      Number(met[2].value),
      Number(met[3].value),
      (Number(met[4].value) * 100).toFixed(1),
      Number(met[5].value).toFixed(1),
      Number(met[6].value)
    ];
  });
  
  // シートをクリアして書き込み
  sheet.clear();
  sheet.getRange(1, 1, 1, header.length).setValues([header]);
  sheet.getRange(2, 1, values.length, header.length).setValues(values);
  
  // ヘッダー行を固定・太字
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, header.length).setFontWeight('bold');
}


// ============================================
// 2. ページ別レポート
// ============================================
/**
 * ページ別のアクセス状況
 * どのページが見られているか把握
 */
function exportPageReport() {
  const sheetName = CONFIG.SHEETS.PAGE_REPORT;
  const sheet = getOrCreateSheet(sheetName);
  
  const header = [
    '取得日時',
    'ページパス',
    'ページタイトル',
    'ページビュー数',
    'ユーザー数',
    'セッション数',
    '平均滞在時間(秒)',
    '直帰率(%)'
  ];
  
  const property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  
  const request = {
    dateRanges: [
      { startDate: CONFIG.DATE_RANGE_DAYS + 'daysAgo', endDate: 'yesterday' }
    ],
    dimensions: [
      { name: 'pagePath' },
      { name: 'pageTitle' }
    ],
    metrics: [
      { name: 'screenPageViews' },
      { name: 'totalUsers' },
      { name: 'sessions' },
      { name: 'averageSessionDuration' },
      { name: 'bounceRate' }
    ],
    orderBys: [
      { metric: { metricName: 'screenPageViews' }, desc: true }
    ],
    limit: 100  // 上位100ページ
  };
  
  const response = AnalyticsData.Properties.runReport(request, property);
  
  if (!response.rows || response.rows.length === 0) {
    console.log('ページ別: データなし');
    return;
  }
  
  const now = new Date();
  const values = response.rows.map(row => {
    const dim = row.dimensionValues;
    const met = row.metricValues;
    
    return [
      now,
      api_safeCell(dim[0].value),
      api_safeCell(dim[1].value),
      Number(met[0].value),
      Number(met[1].value),
      Number(met[2].value),
      Number(met[3].value).toFixed(1),
      (Number(met[4].value) * 100).toFixed(1)
    ];
  });
  
  sheet.clear();
  sheet.getRange(1, 1, 1, header.length).setValues([header]);
  sheet.getRange(2, 1, values.length, header.length).setValues(values);
  
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, header.length).setFontWeight('bold');
}


// ============================================
// 3. 集客チャネル別レポート
// ============================================
/**
 * どこからお客様が来ているか
 * - 検索、SNS、直接、参照元など
 */
function exportChannelReport() {
  const sheetName = CONFIG.SHEETS.CHANNEL_REPORT;
  const sheet = getOrCreateSheet(sheetName);
  
  const header = [
    '取得日時',
    'チャネルグループ',
    '参照元',
    'メディア',
    'セッション数',
    'ユーザー数',
    '新規ユーザー数',
    'コンバージョン数',
    'エンゲージメント率(%)'
  ];
  
  const property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  
  const request = {
    dateRanges: [
      { startDate: CONFIG.DATE_RANGE_DAYS + 'daysAgo', endDate: 'yesterday' }
    ],
    dimensions: [
      { name: 'sessionDefaultChannelGroup' },
      { name: 'sessionSource' },
      { name: 'sessionMedium' }
    ],
    metrics: [
      { name: 'sessions' },
      { name: 'totalUsers' },
      { name: 'newUsers' },
      { name: 'conversions' },
      { name: 'engagementRate' }
    ],
    orderBys: [
      { metric: { metricName: 'sessions' }, desc: true }
    ],
    limit: 50
  };
  
  const response = AnalyticsData.Properties.runReport(request, property);
  
  if (!response.rows || response.rows.length === 0) {
    console.log('集客チャネル別: データなし');
    return;
  }
  
  const now = new Date();
  const values = response.rows.map(row => {
    const dim = row.dimensionValues;
    const met = row.metricValues;
    
    return [
      now,
      api_safeCell(dim[0].value),
      api_safeCell(dim[1].value),
      api_safeCell(dim[2].value),
      Number(met[0].value),
      Number(met[1].value),
      Number(met[2].value),
      Number(met[3].value),
      (Number(met[4].value) * 100).toFixed(1)
    ];
  });
  
  sheet.clear();
  sheet.getRange(1, 1, 1, header.length).setValues([header]);
  sheet.getRange(2, 1, values.length, header.length).setValues(values);
  
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, header.length).setFontWeight('bold');
}


// ============================================
// 4. コンバージョン別レポート
// ============================================
/**
 * コンバージョンイベントごとの発生状況
 * - 購入、お問合せ、電話リンクなど
 */
function exportConversionReport() {
  const sheetName = CONFIG.SHEETS.CONVERSION_REPORT;
  const sheet = getOrCreateSheet(sheetName);
  
  const header = [
    '取得日時',
    '日付',
    'イベント名',
    'イベント数',
    'ユーザー数'
  ];
  
  const property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  
  // イベント名でフィルタリング
  const eventFilter = {
    filter: {
      fieldName: 'eventName',
      inListFilter: {
        values: CONFIG.CONVERSION_EVENTS
      }
    }
  };
  
  const request = {
    dateRanges: [
      { startDate: CONFIG.DATE_RANGE_DAYS + 'daysAgo', endDate: 'yesterday' }
    ],
    dimensions: [
      { name: 'date' },
      { name: 'eventName' }
    ],
    metrics: [
      { name: 'eventCount' },
      { name: 'totalUsers' }
    ],
    dimensionFilter: eventFilter,
    orderBys: [
      { dimension: { dimensionName: 'date' }, desc: false }
    ]
  };
  
  const response = AnalyticsData.Properties.runReport(request, property);
  
  if (!response.rows || response.rows.length === 0) {
    console.log('コンバージョン別: データなし');
    return;
  }
  
  const now = new Date();
  const values = response.rows.map(row => {
    const dim = row.dimensionValues;
    const met = row.metricValues;
    
    const dateStr = dim[0].value;
    const formattedDate = dateStr.substring(0, 4) + '-' + 
                          dateStr.substring(4, 6) + '-' + 
                          dateStr.substring(6, 8);
    
    return [
      now,
      formattedDate,
      api_safeCell(dim[1].value),
      Number(met[0].value),
      Number(met[1].value)
    ];
  });
  
  sheet.clear();
  sheet.getRange(1, 1, 1, header.length).setValues([header]);
  sheet.getRange(2, 1, values.length, header.length).setValues(values);
  
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, header.length).setFontWeight('bold');
}


// ============================================
// ユーティリティ関数
// ============================================
/**
 * シートを取得、なければ作成
 */
function getOrCreateSheet(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    console.log('シート作成: ' + sheetName);
  }
  
  return sheet;
}


// ============================================
// 追加機能：履歴蓄積版（上書きではなく追記）
// ============================================
/**
 * 日別サマリを追記モードで蓄積
 * 長期のトレンド分析用
 */
function appendDailySummary() {
  const sheetName = 'GA4_日別サマリ_履歴';
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);
  
  const header = [
    '取得日時',
    '日付',
    'ユーザー数',
    '新規ユーザー数',
    'セッション数',
    'ページビュー数',
    'コンバージョン数'
  ];
  
  // シートがなければ作成してヘッダーを入れる
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, header.length).setValues([header]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, header.length).setFontWeight('bold');
  }
  
  const property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  
  // 昨日のデータのみ取得
  const request = {
    dateRanges: [
      { startDate: 'yesterday', endDate: 'yesterday' }
    ],
    dimensions: [
      { name: 'date' }
    ],
    metrics: [
      { name: 'totalUsers' },
      { name: 'newUsers' },
      { name: 'sessions' },
      { name: 'screenPageViews' },
      { name: 'conversions' }
    ]
  };
  
  const response = AnalyticsData.Properties.runReport(request, property);
  
  if (!response.rows || response.rows.length === 0) {
    console.log('履歴追記: データなし');
    return;
  }
  
  const now = new Date();
  const row = response.rows[0];
  const dim = row.dimensionValues;
  const met = row.metricValues;
  
  const dateStr = dim[0].value;
  const formattedDate = dateStr.substring(0, 4) + '-' + 
                        dateStr.substring(4, 6) + '-' + 
                        dateStr.substring(6, 8);
  
  const newRow = [
    now,
    formattedDate,
    Number(met[0].value),
    Number(met[1].value),
    Number(met[2].value),
    Number(met[3].value),
    Number(met[4].value)
  ];
  
  // 最終行に追記
  const lastRow = sheet.getLastRow();
  sheet.getRange(lastRow + 1, 1, 1, newRow.length).setValues([newRow]);
  
  console.log('履歴追記完了: ' + formattedDate);
}


// ============================================
// AI分析（Gemini + Claude Sonnet 5 並列 / A/Bテスト）
// ============================================
/**
 * 本日のAI分析（A=Gemini, B=Claude）を取得。
 * キャッシュがあればそれを返し、無ければ両モデルを並列生成して保存。
 * 片方が失敗しても、もう片方の結果は返す（エラーは variants.X.error に格納）。
 * 呼び出しごとに実行ログシート (GA4_AI分析_ログ) に1行追記する。
 */
function getOrGenerateAIAnalysis() {
  var startedAt = new Date();
  var today = Utilities.formatDate(startedAt, 'Asia/Tokyo', 'yyyy-MM-dd');
  var sheet = getOrCreateSheet(CONFIG.SHEETS.AI_ANALYSIS);

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 5).setValues([['日付', '生成時刻', '分析内容_A', '分析内容_B', 'エラー内容(JSON)']]);
    sheet.getRange(1, 1, 1, 5).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }

  // 今日のキャッシュがあるか確認
  var cachedRow = null;
  if (sheet.getLastRow() >= 2) {
    var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
    for (var i = 0; i < data.length; i++) {
      var cellDate = data[i][0];
      var dateStr = (cellDate instanceof Date)
        ? Utilities.formatDate(cellDate, 'Asia/Tokyo', 'yyyy-MM-dd')
        : String(cellDate);
      if (dateStr === today) {
        cachedRow = data[i];
        break;
      }
    }
  }

  try {
    if (cachedRow) {
      var cachedErrors = cachedRow[4] ? JSON.parse(cachedRow[4]) : {};
      var cachedResult = {
        cached: true,
        date: today,
        generatedAt: cachedRow[1],
        variants: {
          A: { text: cachedRow[2] || null, error: cachedErrors.A || null },
          B: { text: cachedRow[3] || null, error: cachedErrors.B || null }
        }
      };
      appendAIAnalysisLog({
        timestamp: new Date(),
        kind: 'キャッシュ返却',
        targetDate: today,
        elapsedMs: new Date().getTime() - startedAt.getTime(),
        summary: truncateForLog((cachedRow[2] || '') + ' / ' + (cachedRow[3] || ''))
      });
      return cachedResult;
    }

    // 新規生成（Gemini・Claudeを並列実行）
    var summaryData = collectSummaryDataForAI();
    var prompt = buildAIPrompt(summaryData);
    var variants = generateBothAnalyses(prompt);

    var now = new Date();
    var errors = {};
    if (variants.A.error) errors.A = variants.A.error;
    if (variants.B.error) errors.B = variants.B.error;

    // 両側とも失敗した場合はキャッシュに書き込まない（当日中エラー固定化を防ぎ、次回呼び出しで再試行させる）
    var bothFailed = !variants.A.text && !variants.B.text;
    if (!bothFailed) {
      sheet.appendRow([
        today,
        now,
        api_safeCell(variants.A.text || ''),
        api_safeCell(variants.B.text || ''),
        Object.keys(errors).length ? JSON.stringify(errors) : ''
      ]);
    }

    appendAIAnalysisLog({
      timestamp: now,
      kind: bothFailed ? '新規生成失敗（キャッシュなし）' : '新規生成',
      targetDate: today,
      elapsedMs: now.getTime() - startedAt.getTime(),
      summary: truncateForLog('A:' + (variants.A.text || variants.A.error) + ' / B:' + (variants.B.text || variants.B.error))
    });

    return {
      cached: false,
      date: today,
      generatedAt: now,
      variants: variants
    };

  } catch (e) {
    try {
      appendAIAnalysisLog({
        timestamp: new Date(),
        kind: 'エラー',
        targetDate: today,
        elapsedMs: new Date().getTime() - startedAt.getTime(),
        summary: String(e && e.message ? e.message : e).substring(0, 120)
      });
    } catch (logErr) {
      // ログ書き込み失敗は握りつぶす（本エラーを優先）
    }
    throw e;
  }
}

/**
 * AI分析の実行ログを GA4_AI分析_ログ シートに1行追記
 */
function appendAIAnalysisLog(logRow) {
  var sheet = getOrCreateSheet(CONFIG.SHEETS.AI_ANALYSIS_LOG);

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 5).setValues([[
      'タイムスタンプ',
      '実行種別',
      '対象日付',
      '処理時間(ms)',
      '分析内容サマリ(冒頭120文字)'
    ]]);
    sheet.getRange(1, 1, 1, 5).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 160);
    sheet.setColumnWidth(2, 90);
    sheet.setColumnWidth(3, 100);
    sheet.setColumnWidth(4, 100);
    sheet.setColumnWidth(5, 600);
  }

  sheet.appendRow([
    logRow.timestamp,
    logRow.kind,
    logRow.targetDate,
    logRow.elapsedMs,
    logRow.summary
  ]);
}

/**
 * ログ用に文字列を整形（空白圧縮 + 120文字で切り詰め）
 */
function truncateForLog(text) {
  if (!text) return '';
  var s = String(text).replace(/\s+/g, ' ').trim();
  return s.length > 120 ? s.substring(0, 120) + '...' : s;
}

/**
 * スプレッドシートの4シートから要約データを読み取り
 * コンバージョンはイベント別合計内訳も併せて集計する
 * （実店舗＋ECの花屋のため、EC購入だけでなく問合せ・電話もCVとして扱う）
 */
function collectSummaryDataForAI() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var result = { daily: [], pages: [], channels: [], conversions: [], conversionsByEvent: [] };

  var dailySheet = ss.getSheetByName(CONFIG.SHEETS.DAILY_SUMMARY);
  if (dailySheet && dailySheet.getLastRow() > 1) {
    result.daily = dailySheet.getRange(2, 1, Math.min(30, dailySheet.getLastRow() - 1), dailySheet.getLastColumn()).getValues();
  }

  var pagesSheet = ss.getSheetByName(CONFIG.SHEETS.PAGE_REPORT);
  if (pagesSheet && pagesSheet.getLastRow() > 1) {
    result.pages = pagesSheet.getRange(2, 1, Math.min(20, pagesSheet.getLastRow() - 1), pagesSheet.getLastColumn()).getValues();
  }

  var chSheet = ss.getSheetByName(CONFIG.SHEETS.CHANNEL_REPORT);
  if (chSheet && chSheet.getLastRow() > 1) {
    result.channels = chSheet.getRange(2, 1, chSheet.getLastRow() - 1, chSheet.getLastColumn()).getValues();
  }

  var cvSheet = ss.getSheetByName(CONFIG.SHEETS.CONVERSION_REPORT);
  if (cvSheet && cvSheet.getLastRow() > 1) {
    result.conversions = cvSheet.getRange(2, 1, cvSheet.getLastRow() - 1, cvSheet.getLastColumn()).getValues();

    var byEvent = {};
    result.conversions.forEach(function(row) {
      var eventName = row[2];
      var count = Number(row[3]) || 0;
      byEvent[eventName] = (byEvent[eventName] || 0) + count;
    });
    result.conversionsByEvent = Object.keys(byEvent)
      .map(function(name) { return [name, byEvent[name]]; })
      .sort(function(a, b) { return b[1] - a[1]; });
  }

  return result;
}

/**
 * AI分析用プロンプトを構築（Gemini・Claude共通）
 */
function buildAIPrompt(data) {
  var lines = [];

  lines.push('あなたは花き小売・EC・実店舗運営に10年以上の経験を持つデータアナリストです。');
  lines.push('GA4データから具体的かつ実践的な売上改善提案を行うプロフェッショナルとして、経営判断に直結する分析レポートを作成してください。');
  lines.push('');

  lines.push('## 対象サイトの基本情報');
  lines.push('- ブランド名: 銀座東京フラワー');
  lines.push('- 業態: 生花店（実店舗＋MakeShopによるECサイトの併用）');
  lines.push('- 特徴: 銀座という立地を活かした対面接客と、ECによる全国配送を両立。贈答用（誕生日・記念日・お祝い花・供花等）の需要が中心');
  lines.push('- 想定顧客: 個人の贈答用購入者に加え、電話・問合せ経由での相談も多い');
  lines.push('- コンバージョンの種類: ECでの購入（makeshop_analytics_purchase / purchase）に加え、お問合せ完了・電話リンクのクリックも実店舗誘導としてコンバージョンに含めている');
  lines.push('');

  lines.push('## 分析対象データ（過去30日）');
  lines.push('');
  lines.push('### 日別サマリ (日付 / ユーザー / 新規ユーザー / セッション / PV / エンゲージメント率 / 平均滞在秒 / CV)');
  data.daily.forEach(function(row) { lines.push(row.join('\t')); });
  lines.push('');
  lines.push('### ページ別TOP20 (取得日時 / パス / タイトル / PV / ユーザー / セッション / 滞在秒 / 直帰率)');
  data.pages.forEach(function(row) { lines.push(row.join('\t')); });
  lines.push('');
  lines.push('### 集客チャネル別');
  data.channels.forEach(function(row) { lines.push(row.join('\t')); });
  lines.push('');
  lines.push('### コンバージョンイベント（日別内訳）');
  data.conversions.forEach(function(row) { lines.push(row.join('\t')); });
  lines.push('');
  lines.push('### コンバージョンのイベント別合計内訳（EC購入・お問合せ・電話をそれぞれ分けて集計）');
  lines.push('イベント名\t件数');
  data.conversionsByEvent.forEach(function(row) { lines.push(row.join('\t')); });
  lines.push('');

  lines.push('## 出力指示');
  lines.push('');
  lines.push('以下の7セクションで構成された分析レポートを、Markdown形式・日本語で作成してください。');
  lines.push('全体で2500-3500文字程度を目安に、具体的な数値と根拠を伴う実践的な内容にしてください。');
  lines.push('');
  lines.push('### 📈 今週のトレンド');
  lines.push('- 過去30日の数値の推移、急増急減したポイント、曜日傾向を指摘');
  lines.push('- 直近7日と前週を比較して、改善/悪化している指標を明示');
  lines.push('- 具体的な日付と数値を引用');
  lines.push('');
  lines.push('### 🎯 注目すべきコンテンツ');
  lines.push('- PV/ユーザー/滞在時間/直帰率のバランスから、真に好調なページを特定');
  lines.push('- なぜそのページが読まれているのか、コンテンツの特性から仮説を立てる');
  lines.push('- 他ページへの横展開アイデア');
  lines.push('');
  lines.push('### ⚠️ 改善が必要なページ');
  lines.push('- 直帰率が高い/滞在時間が短い/ユーザー数の割にPVが少ないページを指摘');
  lines.push('- 各ページに対して具体的な改善案を1つ以上（見出し改善、画像追加、CTA配置、関連商品リンク、等）');
  lines.push('- 優先度を 高/中/低 で明示');
  lines.push('');
  lines.push('### 🚪 集客チャネル分析');
  lines.push('- 流入チャネル別のセッション数・割合');
  lines.push('- 各チャネルの強み・弱み（自然流入依存か広告依存か、持続性はどうか）');
  lines.push('- 投資すべきチャネル、縮小してよいチャネル');
  lines.push('');
  lines.push('### 📊 コンバージョン（EC購入・お問合せ・電話）の詳細分析');
  lines.push('- EC購入・お問合せ完了・電話リンクをそれぞれ分けて件数と傾向を分析');
  lines.push('- 全体CVR（(全CV種別合計 ÷ ユーザー数) × 100）を算出して%で表示（計算した数値には "(独自算出)" と付記）');
  lines.push('- 実店舗誘導（電話・問合せ）とEC完結（購入）のバランスから見える顧客導線の課題');
  lines.push('- CVRを上げるために、今のサイトで最も効果が見込める改善点を2-3個');
  lines.push('');
  lines.push('### 💡 優先度付き改善アクション');
  lines.push('以下の3つの時間軸で、実行可能な具体アクションを提示:');
  lines.push('- **今週中に着手**: 即効性◎、工数小（例: タイトル改善、電話番号・問合せ導線の見直し）');
  lines.push('- **今月中に実施**: 効果○、工数中（例: 人気商品ページの強化、FAQ追加）');
  lines.push('- **3ヶ月スパン**: 効果◎、工数大（例: リピート施策、季節・記念日別キャンペーン設計）');
  lines.push('各アクションに「なぜこれが効くのか」の根拠を付けること');
  lines.push('');
  lines.push('### 🔍 次回チェックすべき定点観測指標');
  lines.push('- 今回特定した課題に対して、翌週/翌月に見るべき指標を3-5個');
  lines.push('- 「この数字がこう変化したら施策成功」の基準値');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('【厳守ルール】');
  lines.push('- 数値は必ず元データから正確に引用する（計算した数値には "(独自算出)" と付記）');
  lines.push('- 推測や仮説には「〜と思われる」「〜の可能性がある」を付けて事実と区別する');
  lines.push('- 具体例・具体策のない抽象的な助言は避ける');
  lines.push('- 「頑張りましょう」「期待しています」のような情緒表現は一切使わない');
  lines.push('- 経営判断に資する客観的・定量的なレポートにする');

  return lines.join('\n');
}

/**
 * Gemini・Claudeを UrlFetchApp.fetchAll で並列呼び出し。
 * 片方が失敗しても他方の結果は返す（エラーは戻り値の error に格納）。
 */
function generateBothAnalyses(prompt) {
  var geminiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  var anthropicKey = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');

  var result = {
    A: { text: null, error: geminiKey ? null : 'GEMINI_API_KEY が Script Properties に設定されていません' },
    B: { text: null, error: anthropicKey ? null : 'ANTHROPIC_API_KEY が Script Properties に設定されていません' }
  };

  var requests = [];
  var requestSides = [];
  if (geminiKey) {
    requests.push(buildGeminiRequest(prompt, geminiKey));
    requestSides.push('A');
  }
  if (anthropicKey) {
    requests.push(buildClaudeRequest(prompt, anthropicKey));
    requestSides.push('B');
  }

  if (requests.length === 0) return result;

  var responses;
  try {
    responses = UrlFetchApp.fetchAll(requests);
  } catch (e) {
    // fetchAll自体が失敗した場合は両側ともエラー扱いにして継続
    requestSides.forEach(function(side) {
      result[side].error = 'リクエスト失敗: ' + (e && e.message ? e.message : e);
    });
    return result;
  }

  responses.forEach(function(response, i) {
    var side = requestSides[i];
    try {
      result[side].text = (side === 'A')
        ? parseGeminiResponse(response)
        : parseClaudeResponse(response);
    } catch (e) {
      result[side].error = e.message;
    }
  });

  return result;
}

/**
 * Gemini API (generateContent) 用のリクエストオブジェクトを構築
 */
function buildGeminiRequest(prompt, apiKey) {
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + CONFIG.GEMINI_MODEL + ':generateContent?key=' + apiKey;

  var payload = {
    contents: [{
      parts: [{ text: prompt }]
    }],
    generationConfig: {
      temperature: 0.8,
      maxOutputTokens: 8192,
      topP: 0.95,
      topK: 40,
      thinkingConfig: { thinkingBudget: 0 }
    }
  };

  return {
    url: url,
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };
}

/**
 * Gemini APIレスポンスからテキストを抽出
 */
function parseGeminiResponse(response) {
  var code = response.getResponseCode();
  var body = response.getContentText();

  if (code !== 200) {
    throw new Error('Gemini API エラー: HTTP ' + code + ' ' + body);
  }

  var json = JSON.parse(body);
  if (!json.candidates || !json.candidates[0] || !json.candidates[0].content || !json.candidates[0].content.parts) {
    throw new Error('Gemini API 応答形式エラー: ' + body);
  }

  var candidate = json.candidates[0];
  if (candidate.finishReason && candidate.finishReason !== 'STOP') {
    console.log('Gemini finishReason:', candidate.finishReason);
  }

  return candidate.content.parts[0].text;
}

/**
 * Claude API (Messages API) 用のリクエストオブジェクトを構築
 */
function buildClaudeRequest(prompt, apiKey) {
  var url = 'https://api.anthropic.com/v1/messages';

  var payload = {
    model: CONFIG.CLAUDE_MODEL,
    max_tokens: 8192,
    // Claude Sonnet 5はthinking未指定だとadaptive thinkingが既定でON。
    // Geminiのthinking budget:0と揃え、max_tokensを本文に全振りするため明示的に無効化する。
    thinking: { type: 'disabled' },
    messages: [
      { role: 'user', content: prompt }
    ]
  };

  return {
    url: url,
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };
}

/**
 * Claude APIレスポンスからテキストを抽出
 */
function parseClaudeResponse(response) {
  var code = response.getResponseCode();
  var body = response.getContentText();

  if (code !== 200) {
    throw new Error('Claude API エラー: HTTP ' + code + ' ' + body);
  }

  var json = JSON.parse(body);
  if (!json.content || !json.content.length) {
    throw new Error('Claude API 応答形式エラー: ' + body);
  }

  // content配列にはthinking等の他ブロックが混在しうるため、text型のブロックを明示的に探す
  var textBlock = null;
  for (var i = 0; i < json.content.length; i++) {
    if (json.content[i].type === 'text') {
      textBlock = json.content[i];
      break;
    }
  }
  if (!textBlock || !textBlock.text) {
    throw new Error('Claude API 応答形式エラー（textブロックなし）: ' + body);
  }

  return textBlock.text;
}


// ============================================
// Web API（doPost に統一）
// ============================================
/**
 * 本文は JSON（Content-Type: text/plain）。{action, token, ...}
 * 成功 {ok:true,data} / 失敗 {ok:false,error,message}
 * 認証とタブの権限は、ここで必ず確認してから各関数を呼ぶ。
 */
const API_MAX_BODY = 200000;

// 認証なしで呼べるもの（logout / me は auth_handle の中でトークンを確認する）
const API_AUTH_ACTIONS = ['login', 'verify', 'reset_request', 'reset_confirm', 'logout', 'me'];

// action → [必要なタブ権限, 処理]
const API_ROUTES = {
  ga4_daily:       ['ga4', function() { return getDataDailySummary(); }],
  ga4_pages:       ['ga4', function() { return getDataPageReport(); }],
  ga4_channels:    ['ga4', function() { return getDataChannelReport(); }],
  ga4_conversions: ['ga4', function() { return getDataConversionReport(); }],
  ga4_ai:          ['ga4', function() { return api_publicAIResult(getOrGenerateAIAnalysis()); }],
  mail:            ['mail', function(p, u) { return mail_get(p, u); }],
  sales:           ['sales', function(p, u) { return sales_get(p, u); }],
  consult:         ['consult', function(p, u) { return consult_get(p, u); }],
  projects:        ['projects', function(p, u) { return projects_get(p, u); }],
  project_update:  ['projects', function(p, u) { return projects_update(p, u); }],
  project_import:  ['projects', function(p, u) { return projects_import(p, u); }]
};

/** スプレッドシートの編集時（単純トリガー）。利用停止をすぐ反映する */
function onEdit(e) {
  auth_onSheetEdit(e);
}

/** 外部由来の文字が数式として扱われないようにする */
function api_safeCell(value) {
  var s = String(value);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/** クライアントに理由を返してよいエラー */
function api_error(code, message) {
  var e = new Error(message);
  e.apiCode = code;
  return e;
}

/** AI分析の内部エラー文（APIの応答本文など）は返さない */
function api_publicAIResult(result) {
  ['A', 'B'].forEach(function(side) {
    var v = result && result.variants && result.variants[side];
    if (v && v.error) v.error = '生成に失敗しました';
  });
  return result;
}

function api_dispatch(body) {
  var action = body && typeof body.action === 'string' ? body.action : '';
  if (action === 'health') return health_run();
  if (API_AUTH_ACTIONS.indexOf(action) !== -1) return auth_handle(action, body);
  if (!Object.prototype.hasOwnProperty.call(API_ROUTES, action)) {
    throw api_error('bad_request', '不明な操作です');
  }
  var route = API_ROUTES[action];
  var user = auth_requireSession(body.token, route[0]);
  return route[1](body, user);
}

function api_json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** GET ではデータを返さない */
function doGet() {
  return api_json({ ok: false, error: 'login_required', message: 'ログインが必要です' });
}

function doPost(e) {
  try {
    var text = e && e.postData && e.postData.contents;
    if (!text || text.length > API_MAX_BODY) throw api_error('bad_request', 'リクエストが正しくありません');
    var body;
    try {
      body = JSON.parse(text);
    } catch (parseError) {
      throw api_error('bad_request', 'リクエストが正しくありません');
    }
    return api_json({ ok: true, data: api_dispatch(body) });
  } catch (err) {
    if (err && err.apiCode) {
      return api_json({ ok: false, error: err.apiCode, message: err.message });
    }
    console.error(err && err.stack ? err.stack : err);
    return api_json({ ok: false, error: 'server_error', message: 'サーバーで問題が起きました。時間をおいてお試しください' });
  }
}

/**
 * 日別サマリデータを取得してJSON用オブジェクトで返す
 */
function getDataDailySummary() {
  var property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  var request = {
    dateRanges: [{ startDate: CONFIG.DATE_RANGE_DAYS + 'daysAgo', endDate: 'yesterday' }],
    dimensions: [{ name: 'date' }],
    metrics: [
      { name: 'totalUsers' },
      { name: 'newUsers' },
      { name: 'sessions' },
      { name: 'screenPageViews' },
      { name: 'engagementRate' },
      { name: 'averageSessionDuration' },
      { name: 'conversions' }
    ],
    orderBys: [{ dimension: { dimensionName: 'date' }, desc: false }]
  };

  var response = AnalyticsData.Properties.runReport(request, property);
  if (!response.rows || response.rows.length === 0) return [];

  return response.rows.map(function(row) {
    var d = row.dimensionValues[0].value;
    var m = row.metricValues;
    return {
      date: d.substring(0, 4) + '-' + d.substring(4, 6) + '-' + d.substring(6, 8),
      users: Number(m[0].value),
      newUsers: Number(m[1].value),
      sessions: Number(m[2].value),
      pageviews: Number(m[3].value),
      engagementRate: Number((Number(m[4].value) * 100).toFixed(1)),
      avgSessionDuration: Number(Number(m[5].value).toFixed(1)),
      conversions: Number(m[6].value)
    };
  });
}

/**
 * ページ別データを取得
 */
function getDataPageReport() {
  var property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  var request = {
    dateRanges: [{ startDate: CONFIG.DATE_RANGE_DAYS + 'daysAgo', endDate: 'yesterday' }],
    dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
    metrics: [
      { name: 'screenPageViews' },
      { name: 'totalUsers' },
      { name: 'sessions' },
      { name: 'averageSessionDuration' },
      { name: 'bounceRate' }
    ],
    orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
    limit: 100
  };

  var response = AnalyticsData.Properties.runReport(request, property);
  if (!response.rows || response.rows.length === 0) return [];

  return response.rows.map(function(row) {
    var d = row.dimensionValues;
    var m = row.metricValues;
    return {
      pagePath: d[0].value,
      pageTitle: d[1].value,
      pageviews: Number(m[0].value),
      users: Number(m[1].value),
      sessions: Number(m[2].value),
      avgDuration: Number(Number(m[3].value).toFixed(1)),
      bounceRate: Number((Number(m[4].value) * 100).toFixed(1))
    };
  });
}

/**
 * 集客チャネル別データを取得
 */
function getDataChannelReport() {
  var property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  var request = {
    dateRanges: [{ startDate: CONFIG.DATE_RANGE_DAYS + 'daysAgo', endDate: 'yesterday' }],
    dimensions: [
      { name: 'sessionDefaultChannelGroup' },
      { name: 'sessionSource' },
      { name: 'sessionMedium' }
    ],
    metrics: [
      { name: 'sessions' },
      { name: 'totalUsers' },
      { name: 'newUsers' },
      { name: 'conversions' },
      { name: 'engagementRate' }
    ],
    orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    limit: 50
  };

  var response = AnalyticsData.Properties.runReport(request, property);
  if (!response.rows || response.rows.length === 0) return [];

  return response.rows.map(function(row) {
    var d = row.dimensionValues;
    var m = row.metricValues;
    return {
      channel: d[0].value,
      source: d[1].value,
      medium: d[2].value,
      sessions: Number(m[0].value),
      users: Number(m[1].value),
      newUsers: Number(m[2].value),
      conversions: Number(m[3].value),
      engagementRate: Number((Number(m[4].value) * 100).toFixed(1))
    };
  });
}

/**
 * コンバージョン別データを取得
 */
function getDataConversionReport() {
  var property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  var request = {
    dateRanges: [{ startDate: CONFIG.DATE_RANGE_DAYS + 'daysAgo', endDate: 'yesterday' }],
    dimensions: [{ name: 'date' }, { name: 'eventName' }],
    metrics: [
      { name: 'eventCount' },
      { name: 'totalUsers' }
    ],
    dimensionFilter: {
      filter: {
        fieldName: 'eventName',
        inListFilter: { values: CONFIG.CONVERSION_EVENTS }
      }
    },
    orderBys: [{ dimension: { dimensionName: 'date' }, desc: false }]
  };

  var response = AnalyticsData.Properties.runReport(request, property);
  if (!response.rows || response.rows.length === 0) return [];

  return response.rows.map(function(row) {
    var d = row.dimensionValues;
    var m = row.metricValues;
    var dateStr = d[0].value;
    return {
      date: dateStr.substring(0, 4) + '-' + dateStr.substring(4, 6) + '-' + dateStr.substring(6, 8),
      eventName: d[1].value,
      eventCount: Number(m[0].value),
      users: Number(m[1].value)
    };
  });
}


// ============================================
// テスト用関数
// ============================================
/**
 * 外部リクエスト(script.external_request)スコープの認可を得るための手動実行専用関数。
 * AI分析機能（UrlFetchApp.fetchAllでGemini/Claudeを呼ぶ）を追加した直後は、
 * デプロイ済みWebアプリがこのスコープの認可をまだ持っていないため type=ai が失敗する。
 * Apps Scriptエディタの関数選択で本関数を選び、一度だけ手動実行して権限ダイアログを承認すること。
 */
function authorizeExternalRequestScope() {
  var res = UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
  console.log('外部リクエストの認可が完了しました。HTTPステータス: ' + res.getResponseCode());
}

/**
 * GA4_AI分析シートから「今日の日付」の行を削除する運用用関数。
 * 権限エラー等で両側失敗のままキャッシュされてしまった行を手動で消したい場合に使う
 * （通常運用では両側失敗時は自動的にキャッシュされないため、基本的には不要）。
 */
function clearAIAnalysisCacheForToday() {
  var today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  var sheet = getOrCreateSheet(CONFIG.SHEETS.AI_ANALYSIS);
  if (sheet.getLastRow() < 2) {
    console.log('削除対象なし');
    return;
  }
  var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
  for (var i = data.length - 1; i >= 0; i--) {
    var cellDate = data[i][0];
    var dateStr = (cellDate instanceof Date)
      ? Utilities.formatDate(cellDate, 'Asia/Tokyo', 'yyyy-MM-dd')
      : String(cellDate);
    if (dateStr === today) {
      sheet.deleteRow(i + 2);
      console.log('削除: 行 ' + (i + 2));
    }
  }
}

/**
 * 接続テスト
 * まずこれを実行して認証とAPI接続を確認
 */
function testConnection() {
  const property = 'properties/' + CONFIG.GA4_PROPERTY_ID;
  
  const request = {
    dateRanges: [
      { startDate: '7daysAgo', endDate: 'yesterday' }
    ],
    metrics: [
      { name: 'totalUsers' }
    ]
  };
  
  try {
    const response = AnalyticsData.Properties.runReport(request, property);
    console.log('接続成功！');
    console.log('過去7日間のユーザー数: ' + response.rows[0].metricValues[0].value);
  } catch (error) {
    console.error('接続エラー:', error);
    console.log('【確認事項】');
    console.log('1. Google Analytics Data API が有効になっているか');
    console.log('2. Apps Script のサービスに AnalyticsData が追加されているか');
    console.log('3. GA4プロパティへのアクセス権限があるか');
  }
}


// ============================================
// ダッシュボードの許可（手動で1回だけ実行）
// ============================================
/**
 * appsscript.json の全ての許可を使う軽い確認。
 * エディタの関数一覧から選んで「実行」→「許可」を押すためのもの。
 * メールは残り通数を見るだけで、送信しない。値はログに出さない。
 */
function authorizeDashboard() {
  SpreadsheetApp.openById('1hV4N4iMF64YEUDmV8DEFABg1WUAcHc2027J4UwrbPZo').getName();
  SpreadsheetApp.openById('1u4nBHbC53D6EcyCfRT_t3imuLjXgthGWjHHLXj9H2iQ').getName();
  SpreadsheetApp.getActiveSpreadsheet().getName();
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
  MailApp.getRemainingDailyQuota();
  ScriptApp.getProjectTriggers();
  Session.getEffectiveUser().getEmail();
  AnalyticsData.Properties.runReport({
    dateRanges: [{ startDate: 'yesterday', endDate: 'yesterday' }],
    metrics: [{ name: 'totalUsers' }]
  }, 'properties/' + CONFIG.GA4_PROPERTY_ID);
  console.log('許可の確認が完了しました');
}
