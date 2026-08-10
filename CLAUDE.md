# ga4-analytics（銀座東京フラワー GA4ダッシュボード）作業ルール

## 報告・確認・質問のルール（厳守）

このプロジェクトでの報告・確認・質問はすべて日本語で行うこと。

## clasp 運用ルール（厳守）

このマシンの `~/.clasprc.json` には複数のGoogleアカウントの認証情報が保存されている。
本プロジェクトのGASプロジェクト（scriptId:
`1_zvuUxc6FLKf881YTnCr5AiMx514OtHSqEZyvethevVitYW70oVb4m4Y`）は
`tokyoflowerco.ltd@gmail.com` アカウントで認証する必要がある。

- **このプロジェクトで clasp コマンドを実行する際は、例外なく `-u tokyoflower` を付けること。**
- `-u` を付けない clasp コマンドの実行は禁止（誤って別アカウント・別GASプロジェクトを操作するリスクがあるため）。
- Bashツールから `clasp` を呼ぶ場合も、必ず `clasp -u tokyoflower ...` の形で実行すること。

## GASプロジェクトについて

- GA4プロパティID: `399498376`（CONFIG.GA4_PROPERTY_ID）
- `コード.js` / `appsscript.json` はリポジトリ直下にある。
- `docs/index.html` は GitHub Pages（`main`ブランチ / `/docs`）で直接配信されており、
  実際に本番で使われるフロントエンドはこのファイル。
  GASプロジェクト内に格納されている `index.html`（clasp管理下）は未使用の取り残しファイルで、
  `.claspignore` で `docs/**` を除外し、以降 push/pull の対象外としている。
- push前は必ず本番のGASコードとローカルの `コード.js` に差分がないか確認してから実行すること
  （本番側にリポジトリへ反映されていない手動修正が入っている可能性があるため）。
