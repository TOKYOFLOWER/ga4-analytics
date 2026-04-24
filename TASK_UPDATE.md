# TASK: GA4ダッシュボード アップデート

## 対象プロジェクト
`X:\projects\ga4-analytics`

## 変更内容

### 1. GAS WebアプリURLをハードコード
`docs/index.html` の設定部分を変更：
- URLを直接埋め込み、入力欄は非表示に
- URL: `https://script.google.com/macros/s/AKfycbzGDyQmUQ98C-TIP7iazqYn0-f0tzkV5drz0Dgn3C5zw-3Phui5iP9CmZiPA9LfAD...`
  （完全なURLは既存のlocalStorageまたはコードから取得）
- ページ読み込み時に自動でデータ取得

### 2. シンプルなパスワード認証を追加
ページ表示前にパスワード入力を求める：
- パスワード: `ginza2024`（または任意のパスワード）
- 正しいパスワードを入力するとダッシュボードが表示
- sessionStorageで認証状態を保持（タブを閉じるまで有効）
- 認証画面もピンク・グリーン系のデザインで統一

### 3. 集客チャネル名を日本語化
以下のマッピングを適用：

```javascript
const CHANNEL_NAME_MAP = {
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
```

チャート表示時とテーブル表示時にこのマッピングを適用する。

## 実装の注意点

1. 既存のコードを壊さないよう、段階的に変更
2. 認証画面は`#auth-overlay`としてページ全体を覆う形で実装
3. URLのハードコードは変数として上部にまとめる
4. 日本語マッピングは関数化して再利用可能に

## 完成イメージ

```
[ページアクセス]
    ↓
[パスワード入力画面表示]
    ↓ 正しいパスワード
[自動でデータ取得開始]
    ↓
[ダッシュボード表示（チャネル名は日本語）]
```

## テスト確認項目

- [ ] パスワードなしではダッシュボードが見えない
- [ ] 正しいパスワードで認証後、データが自動取得される
- [ ] タブを閉じて再度開くとパスワード再入力が必要
- [ ] 集客チャネルが日本語で表示される
- [ ] 円グラフの凡例も日本語になっている

## 補足：パスワードを変更したい場合

コード上部の定数を変更：
```javascript
const AUTH_PASSWORD = 'ginza2024';  // ← ここを変更
```
