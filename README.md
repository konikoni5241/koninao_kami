# 垢抜け関西人のAI髪型診断

**お前に似合う髪型、知ってる？**
顔写真と10問の診断で、あなたにおすすめの髪型TOP3が分かる、中高生男子向けの無料サイトです。

- HTML / CSS / JavaScript だけで動きます（React などのフレームワーク・ビルド不要）
- 顔の分析は Google の **MediaPipe Face Landmarker** を使い、**ブラウザの中だけ**で行います（写真は外部に送信しません）
- 有料API・画像生成API・ログイン・データベースは使いません → **運営費 0 円**（GitHub Pages）

---

## 目次

1. [全体設計](#1-全体設計)
2. [GitHub Pages への公開方法](#2-github-pages-への公開方法)
3. [各ファイルの配置方法](#3-各ファイルの配置方法)
4. [髪型参考画像の追加方法](#4-髪型参考画像の追加方法)
5. [Instagram URL の変更方法](#5-instagram-url-の変更方法)
6. [美容室データの追加方法](#6-美容室データの追加方法)
7. [顔分析モデルの導入方法](#7-顔分析モデルの導入方法)
8. [動作確認の方法と確認結果](#8-動作確認の方法と確認結果)
9. [将来的な美容室掲載機能の拡張方法](#9-将来的な美容室掲載機能の拡張方法)
10. [髪型の追加・診断ロジックの調整](#10-髪型の追加診断ロジックの調整)
11. [プライバシーとセキュリティ](#11-プライバシーとセキュリティ)

---

## 1. 全体設計

### ユーザーの流れ

```
トップ ─┬─ 無料で髪型診断する
        │     ↓
        │   STEP1 顔写真（または「写真を使わずに診断」→ 顔型を自己申告 / 分からない）
        │     ↓
        │   STEP2 10問（進捗バー付き）
        │     ↓
        │   STEP3 結果：TOP3（1位は大きなカード・理由3つ・難易度・時間・長さ・挑戦できるか）
        │     ├ STEP4 髪型画像を保存（スマホは共有メニュー、PCはダウンロード、ダメなら長押し案内）
        │     ├ STEP5 ChatGPTで試す（年齢確認 → プロンプトをコピー → ChatGPTを開く）
        │     ├ STEP6 美容室検索（都道府県・市区町村・髪型・予算 → 掲載美容室 + Googleマップ）
        │     ├ STEP7 美容師さんへのオーダー文（コピー / 美容師さんに見せる画面）
        │     ├ STEP8 家でのセット方法（道具・時間・難易度・手順・失敗ポイント）
        │     └ Instagram への誘導
        │
        └─ 美容室だけ探す（診断なしで検索 → Instagram への誘導）
```

画面は1ページの中で切り替えています（URL は `#/start` `#/photo` `#/quiz` `#/result` `#/salon`）。
スマホの「戻る」ボタン、再読み込み、ChatGPT から戻ってきた場合も、診断結果が表示されます。

### ファイルの役割（デザイン・診断・データを分離）

| ファイル | 役割 |
|---|---|
| `index.html` | 画面の骨組み |
| `style.css` | デザイン |
| `config.js` | **管理者が変える設定**（Instagram URL・ChatGPT URL・モデルの場所・解析ON/OFF） |
| `hairstyles.js` | **髪型データ**（10種類。説明・相性・オーダー文・セット方法など） |
| `diagnosis.js` | 10問の質問と**診断（スコアリング）ロジック**。画面処理なし |
| `face-analyzer.js` | MediaPipe で顔の特徴点を取り、**独自ルールで顔型の傾向**を推定 |
| `salons.js` | 美容室検索（Googleマップのリンク作成・掲載店の並べ替え） |
| `salons.json` | **掲載美容室のデータ**（最初は空） |
| `salons.example.json` | 美容室データの書き方の見本（サイトでは読み込まれません） |
| `analytics.js` | アクセス解析の受け口（初期状態は何も計測しない） |
| `script.js` | 画面の動き（遷移・写真・質問・結果・保存・コピー） |
| `images/` | キャラ画像・髪型参考画像・美容室の施術事例画像 |
| `lib/mediapipe/` | MediaPipe のライブラリ（ローカル配置済み） |
| `models/` | 顔分析モデル `face_landmarker.task`（ローカル配置済み） |
| `tests/diagnosis.test.js` | 診断ロジックの自動テスト |

### 診断ロジック（スコアリング）

`diagnosis.js` の `WEIGHTS` に、評価項目ごとの最大点が書かれています。

| 評価項目 | 使う回答 | 最大点 |
|---|---|---|
| ① 希望する雰囲気 | Q5 | 20 |
| ② 前髪の好み | Q4 | 18 |
| ③ 髪質（クセ10＋量6） | Q2・Q3 | 16 |
| ④ 現在の長さ × 変えたい方向 | Q1・Q10 | 14 |
| ⑧ 校則 | Q8 | 12 |
| ⑥ セット時間 | Q6 | 10 |
| ⑦ セット技術 | Q7 | 8 |
| ⑨ 今の悩み | Q9 | 8 |
| ⑤ 顔の輪郭（参考） | 写真 or 自己申告 | 8 |

- 髪型ごとの相性（0〜1）は `hairstyles.js` の `attrs` に書いてあり、**相性 × 最大点** を合計します。
- 「分からない」「何でもいい」を選んだ項目は、全髪型に同じ点を与えるので順位に影響しません。
- 顔型は最大8点の**参考要素**です。写真の判定に自信がないほど点差を小さくし、「分からない」「判定が難しい」なら全髪型同点にします。
- **制約（減点 `PENALTIES`）**
  - 校則「かなり厳しい」× 校則リスクが高い髪型（ツーブロック・ウルフ・コンマヘア）… −30
  - 校則「一部制限」× 校則リスクが高い髪型 … −12
  - 今の長さでは足りない髪型 … 伸ばす気がなければ −18、伸ばしてもいいなら −6（「今すぐではなく、髪を伸ばしてから挑戦する髪型」と表示）
  - セット時間0分 × セットに10分以上かかる髪型 … −20
  - ヘアアイロン必須 × アイロン未経験 … −12
- 合計を最大点（114）で割って 0〜99 の「診断スコア」にします（100 は「完璧に似合う」と誤解されやすいので表示しません）。
- **同点時のルール**：①合計点（小数まで）→ ②今すぐ挑戦できる方 → ③セット難易度が低い方 → ④セット時間が短い方 → ⑤`hairstyles.js` の並び順。
- **結果の根拠**：各髪型について、点数への貢献が大きかった回答から理由を3つ作ります（例：「大人っぽい・色気がある」雰囲気になりたいあなたに…）。
- TOP3 がすべて「伸ばしてから」の髪型のときは、今すぐできる髪型を「伸ばしている間のおすすめ」として案内します。

### 顔の分析（独自ルール）

MediaPipe は顔の特徴点（478点）を返すだけで、顔型は判定しません。`face-analyzer.js` が次の比率を計算して「顔型の傾向」を推定します。

| 特徴量 | 計算方法 |
|---|---|
| 顔の縦横比 | おでこ上部〜あご先 ÷ 頬の最大幅 |
| おでこの幅 | おでこ左右 ÷ 頬の最大幅 |
| エラ（あご周辺）の幅 | あごの角の左右 ÷ 頬の最大幅 |
| あご先の細さ | あご下の幅 ÷ エラ幅 |
| 左右バランス | 鼻先から左右の頬までの距離の差 |

- 縦横比が大きい → 面長寄り／小さい → 丸顔寄り／エラ幅が広い → ベース型寄り／おでこが広くエラが細い → 逆三角形寄り／どれでもない → 卵型。しきい値は `face-analyzer.js` の `TH` で調整できます。
- 次の場合は **「判定が難しい」** と表示し、顔型を使わずに診断します：顔が左右・上下を向いている、大きく傾いている、顔が小さい、顔が写真からはみ出している。顔が見つからない場合はエラーと再選択を案内します。
- 実際に分析した証拠として、写真の上に特徴点と計測した線を重ねて表示します。

---

## 2. GitHub Pages への公開方法

### 1. リポジトリを作る
1. GitHub にログインし、右上の「＋」→「New repository」
2. Repository name に好きな名前を入力（例：`hair-shindan`）
3. **Public** を選ぶ（無料プランで Pages を使うには Public が必要です）
4. 「Create repository」をクリック

### 2. ファイルをアップロードする
1. 配布した ZIP を自分のパソコンで解凍する
2. リポジトリの画面で「uploading an existing file」（または「Add file」→「Upload files」）をクリック
3. 解凍してできた **フォルダの中身すべて**（`index.html` や `lib` フォルダなど）をドラッグ＆ドロップ
   - `index.html` がリポジトリの一番上（直下）に来るようにしてください
   - `lib` `models` `images` `tests` は **フォルダごと** ドラッグすれば中身も一緒にアップロードされます
4. 下の「Commit changes」をクリック

> ブラウザのアップロードは1ファイル25MBまでです。一番大きい `vision_wasm_internal.wasm` は約13MBなので問題ありません。

### 3. GitHub Pages をオンにする
1. リポジトリの「Settings」→ 左メニューの「Pages」
2. 「Build and deployment」の Source を **Deploy from a branch** にする
3. Branch を **main**、フォルダを **/(root)** にして「Save」
4. 1〜2分待ってページを再読み込みすると、上部に `https://＜ユーザー名＞.github.io/＜リポジトリ名＞/` が表示されます

すべて相対パスで読み込んでいるので、`/リポジトリ名/` のようなサブディレクトリでもそのまま動きます。
GitHub Pages は自動で HTTPS になるので、コピー機能・共有メニューもそのまま使えます。

### 将来ホスティング先を変える場合
フォルダの中身をそのまま置くだけで動きます（Netlify / Cloudflare Pages / Vercel / レンタルサーバーなど）。サーバー側の設定は不要です。
`.wasm` ファイルが `application/wasm` で配信されるサーバーを選んでください（主要サービスはすべて対応しています）。

---

## 3. 各ファイルの配置方法

```
（リポジトリの直下）
├── index.html
├── style.css
├── config.js
├── hairstyles.js
├── diagnosis.js
├── face-analyzer.js
├── salons.js
├── salons.json
├── salons.example.json
├── analytics.js
├── script.js
├── README.md
├── images/
│   ├── char.webp                 … 垢抜け関西人キャラ（全身）
│   ├── char-face.webp            … 垢抜け関西人キャラ（顔）
│   ├── hairstyles/               … 髪型の参考画像を入れる場所
│   └── salons/                   … 美容室の施術事例画像を入れる場所
├── lib/
│   └── mediapipe/
│       ├── vision_bundle.mjs
│       ├── LICENSE
│       └── wasm/
│           ├── vision_wasm_internal.js
│           └── vision_wasm_internal.wasm
├── models/
│   └── face_landmarker.task
└── tests/
    └── diagnosis.test.js
```

- キャラ画像が無い場合は自動で非表示になり、サイトはそのまま動きます。
- フォルダ名・ファイル名は変えないでください（変える場合は `config.js` のパスも変更）。

---

## 4. 髪型参考画像の追加方法

1. 画像を用意します。**自分で撮影した写真や、利用の許可をもらった写真だけ**を使ってください（ネットで拾った画像は使わない）。
2. 縦長（4:5、例 1080×1350px）・JPG がおすすめです。
3. 次のファイル名にして `images/hairstyles/` に入れます。

| 髪型 | ファイル名 |
|---|---|
| ナチュラルマッシュ | `natural-mash.jpg` |
| センターパート | `center-part.jpg` |
| シースルーマッシュ | `see-through-mash.jpg` |
| アップバングショート | `up-bang-short.jpg` |
| 韓国風コンマヘア | `korean-comma.jpg` |
| ツーブロックショート | `two-block-short.jpg` |
| ショートレイヤー | `short-layer.jpg` |
| ナチュラルウルフ | `natural-wolf.jpg` |
| 無造作マッシュ | `messy-mash.jpg` |
| ベリーショート | `very-short.jpg` |

4. GitHub にアップロードすれば、結果カード・拡大表示・保存ボタン・オーダー画面に自動で表示されます。

- PNG や WebP を使うときは、`hairstyles.js` のその髪型の `image:` の拡張子も変えてください。
- **画像が無い髪型**は「参考画像は準備中です」のプレースホルダーになり、保存ボタンでは「髪型名・特徴・オーダー文」を書いた**オーダーカード画像**（端末内で作成）が保存されます。ChatGPT用プロンプトも「説明文だけで生成する」内容に自動で切り替わります。インターネットから画像を勝手に取ってくることはありません。

---

## 5. Instagram URL の変更方法

`config.js` を開いて、次の行を書き換えます。

```js
instagramUrl: "https://www.instagram.com/koninao_52chan/",
instagramName: "垢抜け関西人",
```

- `https://www.instagram.com/アカウント名/` の形だけ有効になります（`?utm_source=...` などは付けなくてOK）。
- `instagramUrl: ""` にすると、ボタンは出ずに「Instagramは準備中です」と表示されます（存在しないURLへは誘導しません）。

---

## 6. 美容室データの追加方法

掲載美容室は `salons.json` の `"salons": [ ]` の中に1店舗ずつ追加します。書き方の見本は `salons.example.json` にあります。

```json
{
  "schemaVersion": 1,
  "updatedAt": "2027-01-10",
  "salons": [
    {
      "id": "kobe-0001",
      "active": true,
      "name": "店舗名",
      "address": "兵庫県神戸市中央区〇〇1-2-3",
      "prefecture": "兵庫県",
      "city": "神戸市",
      "station": "三宮駅 徒歩5分",
      "specialties": [
        { "styleId": "center-part", "evidence": "portfolio_verified", "evidenceNote": "施術事例を運営が確認（2027-01-10）" },
        { "styleId": "korean-comma", "evidence": "salon_provided", "evidenceNote": "店舗からの申告" }
      ],
      "mensCutPrice": 4500,
      "studentPrice": 3500,
      "stylists": [{ "name": "担当者名", "specialtyNote": "メンズカット歴8年" }],
      "description": "店舗の紹介文",
      "caseImages": [
        { "src": "images/salons/kobe-0001/case1.jpg", "styleId": "center-part", "caption": "センターパートの施術事例" }
      ],
      "websiteUrl": "https://...",
      "instagramUrl": "https://www.instagram.com/...",
      "reservationUrl": "https://...",
      "listing": { "type": "standard", "sponsorLabel": "PR", "startDate": "2027-01-10", "endDate": "", "contractId": "" },
      "verifiedAt": "2027-01-10"
    }
  ]
}
```

| 項目 | 説明 |
|---|---|
| `id` | 店舗ごとに重ならない英数字 |
| `active` | `false` にすると非表示（削除せずに掲載を止められる） |
| `prefecture` | 都道府県（「兵庫県」のように選択肢と同じ表記）**必須** |
| `city` | 市区町村。検索で入力された地域と一致すると上位に出ます |
| `specialties` | 得意な髪型。`styleId` は上の表の髪型ID（`center-part` など） |
| `evidence` | 得意の根拠：`portfolio_verified`（施術事例を確認）／`salon_provided`（店舗からの申告） |
| `mensCutPrice` / `studentPrice` | 料金（数字のみ、円） |
| `caseImages` | 施術事例画像（店舗から提供を受けたもの）。`images/salons/店舗id/` に置く |
| `websiteUrl` / `instagramUrl` / `reservationUrl` | `https://` で始まるURLだけ表示されます |
| `listing.type` | `standard`（通常掲載）／`sponsored`（スポンサー掲載） |
| `listing.startDate` / `endDate` | 掲載期間（`YYYY-MM-DD`）。期間外は自動で非表示 |

**ルール**
- **実在し、掲載の許可を得た店舗だけ**を追加してください。架空の店舗や、許可のない店舗は掲載しないでください。
- 「得意な髪型」は、店舗から提供された情報か、確認できた施術事例に基づいて書いてください。
- JSON は「,（カンマ）」の付け忘れ・付けすぎでエラーになります。エラーのときはサイトは「登録店舗なし」として動きます。編集後は [JSONLint](https://jsonlint.com/) などで確認すると安心です。

**表示順**（根拠のある情報だけで並べます）
① 希望する髪型を得意としている（施術事例確認 > 店舗申告）→ ② 地域の一致（市区町村まで一致 > 都道府県のみ）→ ③ 予算内 → ④ 施術事例画像がある → 同点は店名順。
スポンサー掲載はこの順位とは別の「PR（広告）」枠に、必ず「PR」表示付きで出します。

登録店舗が無い地域では「登録されている美容室はまだありません」と表示し、Googleマップ検索を案内します。
Googleマップのリンクは **Google Maps URLs**（`https://www.google.com/maps/search/?api=1&query=...`、APIキー不要・無料）で作っています。検索結果の店舗を「おすすめ」「得意」とは表示せず、施術事例を確認するよう案内しています。

---

## 7. 顔分析モデルの導入方法

**ZIP にはすでに必要なファイルが入っています。そのままアップロードすれば動きます。**
（制作時に動作確認したバージョン：`@mediapipe/tasks-vision` **1.5.0**（2026年12月18日公開）／モデル `face_landmarker.task`（float16 / 1））

自分で取り直す・更新する場合の手順：

1. ライブラリ（npm パッケージ `@mediapipe/tasks-vision`）
   - https://www.npmjs.com/package/@mediapipe/tasks-vision の「Code」タブ、または
     `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/` から次の3ファイルをダウンロード
     - `vision_bundle.mjs` → `lib/mediapipe/`
     - `wasm/vision_wasm_internal.js` → `lib/mediapipe/wasm/`
     - `wasm/vision_wasm_internal.wasm` → `lib/mediapipe/wasm/`
   - Node.js がある場合：`npm pack @mediapipe/tasks-vision@1.5.0` で取得して解凍してもOK
2. モデル
   - https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
     をダウンロードして `models/face_landmarker.task` に置く
3. バージョンを上げた場合は `config.js` の `mediapipe.version` と CDN のURLの数字も合わせて変更し、[8章](#8-動作確認の方法と確認結果)の方法で動作確認してください。

**フォールバック**：`config.js` の `useCdnFallback: true` のとき、ローカルのファイルが読めなかった場合だけ jsDelivr / Google の公式配布元からライブラリとモデルを読み込みます（写真は送信されません）。完全にローカルだけにしたい場合は `false` にしてください。
読み込みに失敗した場合（古い端末・通信エラーなど）は、エラーと「もう一度分析する」「写真を使わずに診断する」を表示します。

---

## 8. 動作確認の方法と確認結果

### 自分のパソコンで確認する
`index.html` をダブルクリックで開く（`file://`）と、顔分析と美容室データの読み込みはブラウザの制限で動きません。簡易サーバーを使ってください。

```bash
# このフォルダで（どちらか）
python3 -m http.server 8000
npx http-server -p 8000
```
→ ブラウザで http://localhost:8000/ を開く。
スマホで確認するときは、GitHub Pages に公開してからスマホで開くのが一番簡単です。

### 診断ロジックの自動テスト
```bash
node tests/diagnosis.test.js
```

### 制作時に確認した結果
制作時は、ヘッドレス Chrome（iPhone 13 の画面サイズ・タッチ操作を再現）で実際にサイトを操作して確認しました。**実機のスマートフォンではまだ確認していません。**

| # | ケース | 結果 | 確認内容 |
|---|---|---|---|
| 1 | 顔写真ありで診断 | ✅ 確認済み | パブリックドメインの人物写真で、特徴点を検出し「卵型の傾向」を表示 → 10問 → TOP3 |
| 2 | 顔写真なしで診断 | ✅ 確認済み | 自己申告（丸顔）と「分からない」の両方で結果が出る |
| 3 | 校則が厳しい | ✅ 確認済み | ツーブロック・ウルフ・コンマヘアがTOP3に入らない |
| 4 | セット時間0分 | ✅ 確認済み | 1位ベリーショート。TOP3はすべてセット10分未満 |
| 5 | 髪が短いのに長髪を希望 | ✅ 確認済み | 「今すぐではなく、髪を伸ばしてから挑戦する髪型」と表示、伸ばしている間のおすすめも表示 |
| 6 | 回答でTOP3が変わるか | ✅ 確認済み | 例：センターパート/コンマ/ウルフ ⇔ ナチュラルマッシュ/シースルー/無造作マッシュ ⇔ ベリーショート/アップバング/ナチュラルマッシュ |
| 7 | 髪型画像が未設定 | ✅ 確認済み | プレースホルダー表示、保存でオーダーカード画像を生成。画像ありの場合のPC保存も確認 |
| 8 | プロンプトのコピー | ✅ 確認済み | クリップボードに全文が入る。13〜18歳は保護者同意のチェックまでボタン無効 |
| 9 | 地域を入力して検索 | ✅ 確認済み | 「兵庫県 神戸市 メンズ美容室 センターパート」のGoogleマップURLを生成 |
| 10 | 登録店舗が無い地域 | ✅ 確認済み | 「登録されている美容室はまだありません」+ Googleマップ案内。テスト用の仮データで、PR枠の分離・期限切れ店舗の非表示・`javascript:` URL の無効化も確認（仮データはファイルに含めていません） |
| 11 | スマホでの表示 | ⚠️ 画面サイズの再現のみ | iPhone 13 サイズで表示崩れなし。**実機（iPhone Safari / Android Chrome）での確認をお願いします** |
| 12 | MediaPipe が使えない | ✅ 確認済み | ライブラリの読み込みを遮断 → エラー表示・再試行ボタン・写真なし診断に進める |
| 13 | ChatGPTから戻る | ✅ 確認済み | ChatGPT は新しいタブで開き、元のタブに結果が残る（制作環境では chatgpt.com 自体への接続はできないため、遷移先の表示は未確認） |
| 14 | 再読み込み | ✅ 確認済み | 結果画面で再読み込み → 同じTOP3。質問の途中で再読み込み → 続きから |

ほかに確認したこと：顔が写っていない画像 →「顔が見つかりませんでした」、傾いた写真 →「判定が難しい」、写真の削除、診断履歴の削除。

### 実機で確認してほしいこと（チェックリスト）
- [ ] iPhone（Safari）で写真を選ぶ →「顔の輪郭の傾向」が表示される（初回はモデルの読み込みに数秒〜数十秒）
- [ ] Android（Chrome）で同じ操作
- [ ] 「📥 この髪型の画像を保存」→ 共有メニューから「画像を保存」で写真アプリに入るか
- [ ] 「📋 プロンプトをコピー」→ ChatGPT アプリ / サイトに貼り付けられるか
- [ ] 「✨ ChatGPTで髪型を試す」→ ChatGPT が開き、戻ると結果が残っているか
- [ ] 「🗺 Googleマップで検索する」→ Googleマップ（アプリ）で検索結果が出るか
- [ ] Instagram ボタンで正しいアカウントが開くか

---

## 9. 将来的な美容室掲載機能の拡張方法

初期版では決済や申し込みフォームは作っていませんが、後から追加しやすいようにデータとイベントを整理してあります。

| 将来の機能 | 今ある土台 | 追加のしかた |
|---|---|---|
| 掲載申し込み | `salons.json` のデータ形式 | Googleフォーム等で受け付け → 審査後に `salons.json` に追加。規模が大きくなったら Supabase / Firebase などのDBに移し、`salons.js` の `loadSalons()` の読み込み先だけ変更 |
| 美容室専用の紹介ページ | 店舗ごとの `id` | `salon.html?id=kobe-0001` のようなページを作り、同じ `salons.json` を読み込んで表示 |
| スポンサー掲載 | `listing.type: "sponsored"`・掲載期間・契約ID | すでに「PR」表示付きの別枠で表示されます。`startDate`/`endDate` で期間管理 |
| 地域別おすすめ特集 | `prefecture` / `city` / `specialties` | 地域で絞り込んだ一覧ページを追加 |
| 施術事例の掲載 | `caseImages`（髪型IDつき） | 画像を `images/salons/店舗id/` に置いて追記 |
| 予約ページへの誘導 | `reservationUrl` + イベント `salon_reserve_click` | すでに実装済み |
| 店舗ごとの送客数確認 | `analytics.js` のイベント（店舗IDつき） | 解析サービスを接続すると、店舗ID別に「詳細閲覧」「予約ページへの遷移」を集計できます |
| 掲載料の決済 | ― | Stripe の Payment Links など、サイト外の決済を利用するのが手軽 |

### アクセス解析を入れるとき
`analytics.js` に、計測できるイベントの一覧（`EVENTS`）と送信先（`PROVIDERS`）があります。

| イベント名 | 指標 |
|---|---|
| `page_view` | サイト訪問数 |
| `diagnosis_start` / `diagnosis_complete` | 診断開始数 / 完了数 |
| `image_save` | 髪型画像保存ボタンの利用数 |
| `prompt_copy` / `chatgpt_open` | プロンプトのコピー数 / ChatGPTへの遷移数 |
| `salon_search` | 美容室検索の実行数 |
| `salon_detail_view` | 掲載美容室の詳細（施術事例）閲覧数 |
| `salon_reserve_click` | 予約ページへの遷移数 |
| `order_copy` / `instagram_click` | オーダー文コピー数 / Instagram遷移数 |

手順：① `analytics.js` の `PROVIDERS` に送信処理を追加（例はファイル内に記載）② 解析サービスのタグを読み込む場合は `index.html` の Content-Security-Policy に送信先のドメインを追加 ③ `config.js` の `analytics.enabled` を `true` に。
`sanitize()` が、許可したキー（髪型ID・店舗ID・都道府県など）以外を自動で削除するので、顔写真・顔型・年齢・市区町村の入力文字は送信されません。
**計測を始める前のデータは存在しません。** 営業資料には、計測を始めた日以降の実際の数字だけを使ってください。また、解析サービスを入れる場合はプライバシーポリシー（Cookie の利用など）の掲載が必要になります。

---

## 10. 髪型の追加・診断ロジックの調整

**髪型を追加する**：`hairstyles.js` の `HAIRSTYLES` 配列に、既存の1ブロック（`{ id: ... }`）をコピーして貼り付け、内容を書き換えるだけです。診断・結果カード・オーダー文・セット方法・美容室検索の選択肢にすべて自動で反映されます。

主な項目：`id`（英数字・重複不可）／`name`／`description`（プロンプトにも使用）／`lengthMin`・`lengthMax`（1〜4）／`difficulty`（1〜5）／`setMinutes`／`setLevel`（1〜4）／`schoolRisk`（`low`・`medium`・`high`）／`tools`／`attrs`（相性 0〜1）／`why`（理由の文章）／`order`（オーダー文）／`setSteps`／`mistakes`／`image`

**重みを変える**：`diagnosis.js` の `WEIGHTS`（各項目の最大点）と `PENALTIES`（減点）を変更します。変更後は `node tests/diagnosis.test.js` で校則・セット時間などのルールが崩れていないか確認してください。

**質問を変える**：`diagnosis.js` の `QUESTIONS`。選択肢の `key`（A〜D）と `MAP` の対応を崩さないように注意してください。

---

## 11. プライバシーとセキュリティ

- 顔写真は `URL.createObjectURL` でメモリ上に読み込み、ブラウザ内の MediaPipe（WebAssembly）で分析します。**サーバーへの送信・保存・localStorage への保存は一切しません。**
- 10問に進んだ時点、「写真を削除」、ページを閉じた時点で、写真と特徴点データをメモリから破棄します。
- 端末に保存するのは「回答」「顔型の区分（例：卵型／不明）」「選んだ髪型」だけです（localStorage）。「🗑 診断履歴を削除」でいつでも消せます。
- ChatGPT 機能の年齢確認はそのタブを閉じるまでの一時保存（sessionStorage）で、送信しません。12歳以下には ChatGPT の案内を表示しません。13〜18歳には保護者の同意を求めます。
- 位置情報・氏名・住所・メールアドレスは集めません。ログインもありません。
- `index.html` の Content-Security-Policy で、通信先を自分のサイトと MediaPipe の配布元だけに制限しています（写真が外に出ない保険）。
- 美容室データの文字はすべてエスケープして表示し、URL は `https://` のものだけリンクにします。
- この診断は顔の形の比率と回答から髪型を提案するもので、医学的な診断や外見の優劣を判定するものではありません。サイト上にも明記しています。

### ライセンス
- MediaPipe（`lib/mediapipe/`・`models/`）：Apache License 2.0（`lib/mediapipe/LICENSE`）
- キャラクター画像（`images/char*.webp`）：運営者「垢抜け関西人」の素材
