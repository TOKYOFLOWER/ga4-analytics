# ga4-analytics（銀座東京フラワー GA4ダッシュボード）作業ルール

## 報告・確認・質問のルール（厳守）

このプロジェクトでの報告・確認・質問はすべて日本語で行うこと。

## clasp 運用ルール（厳守）

このマシンの `~/.clasprc.json` には複数のGoogleアカウントの認証情報が保存されている。
本プロジェクトのGASプロジェクト（scriptId:
`1_zvuUxc6FLKf881YTnCr5AiMx514OtHSqEZyvethevVitYW70oVb4m4Y`）は
店舗のGoogleアカウント（clasp のユーザー名 `tokyoflower`）で認証する必要がある。

- **このプロジェクトで clasp コマンドを実行する際は、例外なく `-u tokyoflower` を付けること。**
- `-u` を付けない clasp コマンドの実行は禁止（誤って別アカウント・別GASプロジェクトを操作するリスクがあるため）。
- Bashツールから `clasp` を呼ぶ場合も、必ず `clasp -u tokyoflower ...` の形で実行すること。

## 公開リポジトリの注意（厳守）

このリポジトリは公開されている。次のものをコミットしない：売上・メルマガの数字、メールアドレス、
パスワード、認証コード、APIキー、トークン、構築指示書、画面の写真、GASの控え（`.private/` は除外済み）。
R-Mailの数字は楽天の機密情報。実データをAPIや他のAIへ送らない。AI分析の入力にも加えない。
テストは架空の値と `@example.com` だけを使う。

## 構成

| 場所 | 内容 |
|---|---|
| `コード.js` | GA4の処理、`doPost` の振り分け（`doGet` はデータを返さない）、`authorizeDashboard` |
| `auth.js` | 2段階ログイン（メール＋パスワード → 6桁コード）。許可する人は紐づくシートの `閲覧許可` |
| `api_mail.js` `api_sales.js` `api_consult.js` `api_projects.js` | 各タブのデータ（書き込むのは「開発案件」だけ） |
| `reminder.js` | 毎週水曜9時台の案件リマインド |
| `health.js` | 公開前の確認（合否だけを返す。60秒キャッシュ） |
| `docs/` | 画面（GitHub Pages、`main` の `/docs`）。`js/core.js` が枠、`js/tab-*.js` が各タブ |
| `tests/` | `node --test`（引数なし）。約束は `tests/fixtures/CONTRACT.md` |

- GASは全ファイルが同じ名前空間。新しいファイルの関数・定数には接頭辞を付ける（`tests/names.test.js` が調べる）。
- APIはすべてPOST（`Content-Type: text/plain`）。トークンは本文で送り、URLに入れない。権限はタブごとにGAS側で確認する。
- 人を増やすときは `閲覧許可` に行を足すだけ（利用＝可／停止、見せるタブ＝`全部` か `ga4,mail,sales,consult,projects`）。

## 反映の手順

1. `node --test` が全部通ること。追加した差分に秘密や実データがないこと。
2. 本番のGASを取得して、リポジトリにない変更がないか確かめる（下記）。
3. `clasp -u tokyoflower push`。**毎朝のトリガーはHEADで動くので、pushした時点で影響する。**
4. 新しい版を作り、**検証用の新しいデプロイ**で `{"action":"health"}` をPOSTして、全項目が `true` であることを確かめる。
5. `docs/js/core.js` の `GAS_URL` のデプロイIDを新しい版に更新（URLは変わらない）し、`main` に反映する。
6. 失敗したら、デプロイを直前の版に戻し、`main` は `git revert` する。検証用デプロイは消す。

`appsscript.json` の `oauthScopes` を増やしたときは、GASエディタで `authorizeDashboard` を実行して許可し直す。

## GASプロジェクトについて

- GA4プロパティID: `399498376`（CONFIG.GA4_PROPERTY_ID）
- `コード.js` / `appsscript.json` はリポジトリ直下にある。
- `docs/` は GitHub Pages（`main`ブランチ / `/docs`）で直接配信されており、
  実際に本番で使われるフロントエンドはここ。
  GASプロジェクト内に格納されている `index.html`（clasp管理下）は未使用の取り残しファイルで、
  `.claspignore` で `docs/**` を除外し、以降 push/pull の対象外としている。
- push前は必ず本番のGASコードとローカルの `コード.js` に差分がないか確認してから実行すること
  （本番側にリポジトリへ反映されていない手動修正が入っている可能性があるため）。
