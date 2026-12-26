# 作業役どうしの約束（途中で変えない。変えたい場合はメインに報告する）

このリポジトリは公開。実データ、実際のメールアドレス、本物のパスワードやキーを一切書かない。テストは架空の数字と `@example.com` を使う。
例データは `tests/fixtures/api_examples.json`。偽のGASは `tests/fixtures/fake_gas.js`（使い方は同ファイル冒頭）。テストは `node --test tests/`。

## 1. 通信
POST、`Content-Type: text/plain`、本文は `{action, token?, ...params}`（paramsは最上位に置く）。
返事は `{ok:true,data}` か `{ok:false,error,message}`。
エラーコード：`login_required` `forbidden` `invalid_credentials` `invalid_code` `weak_password` `rate_limited` `bad_request` `conflict` `not_found` `server_error`
タブID：`ga4` `mail` `sales` `consult` `projects`

## 2. GAS側（全ファイル同じ名前空間。関数・定数は必ず `auth_` などの接頭辞）
`コード.js`（メイン担当）が提供：
- `api_error(code, message)` … Errorを返す（`throw api_error('bad_request','…')`）。これ以外の例外は `server_error` になり中身は返らない。
- `CONFIG`、GA4の各関数。
振り分け（メイン担当）は、認証とタブの権限を確認してから次を呼ぶ。戻り値がそのまま `data`。

| 関数 | 担当ファイル |
|---|---|
| `auth_handle(action, params)`：login / verify / reset_request / reset_confirm / logout / me | auth.js |
| `auth_requireSession(token, tabId)` → `{email,name,tabs:[…]}`。tabIdが空なら権限は見ない。失敗は login_required / forbidden | auth.js |
| `auth_ensureSetup()`：閲覧許可シートと鍵を用意（何度呼んでも同じ） | auth.js |
| `auth_listUsersWithTab(tabId)` → `[{email,name}]`（利用=可のみ） | auth.js |
| `auth_healthAllowlist()` → boolean（可の人が1人以上） | auth.js |
| `mail_get(params, user)` / `mail_healthCheck()` → `{totalsMatch,noErrors}` | api_mail.js |
| `sales_get(params, user)` / `sales_healthCheck(monthStr)` → boolean | api_sales.js |
| `consult_get(params, user)` | api_consult.js |
| `projects_get(params,user)` `projects_update(params,user)` `projects_import(params,user)` `projects_healthCheck()` → boolean | api_projects.js |
| `reminder_ensureTrigger()` `reminder_send()`（トリガー本体） `reminder_triggerCount()` → number | reminder.js |

### 認証の返り値
- `login {email,password}` → `{challenge}`（違う/未登録/停止は `invalid_credentials`）
- `verify {challenge,code}` → `{token, expiresAt, user:{name,tabs}}`
- `reset_request {email}` → `{challenge}`（未登録でも同じ形。メールは送らない）
- `reset_confirm {challenge,code,password}` → `{done:true}`
- `logout` → `{done:true}`、`me` → `{name,tabs}`
- `user.tabs` は常に配列（`全部` は5つに展開）。
- セッションは毎回「閲覧許可」シートを確認し、停止・削除なら全セッションを消して login_required。

## 3. データのシート
- A「rmail分析トレンド」ID `1hV4N4iMF64YEUDmV8DEFABg1WUAcHc2027J4UwrbPZo`
  - `メルマガ実績`：1行目見出し `ID, 送信日, 件名（要約）, 配信リスト, 形式, 送信数, 開封数, クリック数, 送客数, 転換数, 売上, 更新日, クーポン負担（手入力）, テスト内容・メモ（手入力）, 送客率, 転換率, 売上/通, 配信料, 粗利, 利益`。A〜Tの順。
  - `集計・設定`：B3 粗利率、B4 単価。7行目見出し `配信リスト, 配信回数, 送信数, 送客数, 転換数, 売上, 1配信の平均売上, 送客率, 売上/通, 配信料, 利益`。8〜10行がリスト別、11行が合計。
  - `月別粗利率`：A `yyyy-mm` 文字、B 率、C メモ。
  - `AI相談記録`：`日付, 種別, 発言, 宛先, 内容, 期限, 状態, 田邨さんの返事（手入力）`
  - `開発案件`：`案件ID(P001形式), 案件名, 分類, 状態, 担当AI, 置き場所, 内容・補足, 次の一手, 期限, 最終確認, 情報源, 田邨さんメモ（手入力）`
  - 列は見出し名で探すのが望ましい。
- B「R売上目標DAILY」ID `1u4nBHbC53D6EcyCfRT_t3imuLjXgthGWjHHLXj9H2iQ`（読むだけ）。月タブ名 `yymm`、4桁の数字で2507以降。
  - 上の表：1行目に `RMS実績`、2行目に `定例イベント`(C) `大型イベント…`(D、改行入り) `自社イベント`(E) `昨年実績`(F) `…` `DAILY`(H)。3行目から1日1行（Aは日付型）。日付が終わった直後の行が合計行（Aは空欄、F,Hなどに合計）。
  - 下の表：C列が `総売上(P/M/S)` の行が見出し（`…, 総売上(P/M/S), アクセス人数, 転換率, 客単価, RPP広告費` がC〜G）。以降、Aが日付型の行だけがデータ。`平均` `合計` `目標値` の行が続く。
  - **上の表のH列は未入力日も0になる参照式なので使わない。** 売上実績は下の表のC、昨年実績は上の表のF。
  - 転換率は％の数値（2.57 = 2.57%）。

## 4. 値の形
日付は `yyyy-mm-dd`（Asia/Tokyo）、空欄と `#N/A` などのエラーは `null`、率（mail）は0〜1の小数。

## 5. 画面（`docs/js/core.js` が提供する `window.App`）
```js
App.registerTab({ id, label, store,            // store: '公式サイト' | '楽天店' | ''
  load: async (ctx) => data,                    // ctx = {force, user:{name,tabs}}
  render: (el, data, ctx) => {} });             // el は空にされたタブの領域。ctx = {force,user,setMeta}
App.api(action, params)        // Promise<data>。失敗は Error{code,message}。login_requiredはcoreがログイン画面に戻す
App.can(tabId)                 // boolean
App.el(tag, attrs, ...children)// attrs: class,text,onclick(関数),他は属性。childrenはNode/文字列/配列/null。文字列はテキストになる
App.safeLink(url, text)        // http(s)なら<a target=_blank rel=noopener>、それ以外はテキストノード
App.copy(text)                 // Promise。クリップボードへ
App.fmt.num(v) .yen(v) .pct(ratio, digits=1) .date('yyyy-mm-dd')  // null/undefinedは '—'
App.chart(canvas, config)      // new Chart。同じ領域の描き直し・タブ再描画時の破棄はcoreが管理
App.empty(message)             // 空表示の要素
App.toast(message, isError)
App.reload()                   // 今のタブを force:true で読み直す
App.track(eventName)           // 閲覧計測（引数に数字やメールを入れない）
App.colors                     // {pink,pinkDark,green,greenDark,series:[…]}
```
- `render` 内で `ctx.setMeta({period:'2026-01-01〜…', updated:'…'})` を呼ぶと、タブ上部の「対象の店／期間／最終更新」に出る。
- 読み込み中とエラー（再試行ボタン付き）はcoreが出す。データなしは各タブが `App.empty` で出す。
- 絞り込みや並べ替えは、取得済みデータでタブ内を描き直す。
- `innerHTML` に外部の文字を入れない（`App.el` と `textContent` を使う）。
- 使えるCSSクラス（app.cssは画面担当Cだけが書く）：`card` `card-title` `hint` `alert` `alert-warn` `kpi-row` `kpi-box` `kpi-value` `kpi-label` `kpi-sub` `chart-box`（高さ固定の枠。canvasを入れる） `table-wrap`（中のtableは自動で装飾） `num` `badge` `badge-warn` `badge-ref` `badge-ok` `btn` `btn-sub` `btn-small` `filters` `form-grid` `field`（label+入力） `empty` `muted` `row-alert`（tr） `btn-row` `modal-area`（タブ内の開閉パネル） `is-up` `is-down`
- スクリプトの読み込み順（index.html）：Chart.js → core.js → tab-ga4.js → tab-mail.js → tab-sales.js → tab-consult.js → tab-projects.js。全部 `<script src="js/…">` の普通のスクリプト。各タブはIIFEで包む。
