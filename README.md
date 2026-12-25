# 薬液調合ノート(オフライン対応PWA)

農薬タンクミックスの薬量・水量計算と防除記録のアプリ。
一度開けば圏外の圃場でも使えます。記録は端末に保存し、同じチームコードの端末どうしで共有します。

公開先: https://fujimito.github.io/AGRI.APP.F/

## 画面構成

| タブ | 中身 |
|---|---|
| 🧮 薬剤登録・希釈計算 | タンク1杯分の水量と薬量の計算、薬剤の登録 |
| 🚁 作業予定・進捗確認 | 圃場・薬剤・投下量を決め、進捗地図で実績を入れて送る |
| 🗺 圃場登録・圃場一覧 | 地図で圃場を囲んで登録、圃場の管理 |
| 📖 防除記録 | 散布済の記録の絞り込み、CSV出力、印刷 |
| ⚙ 設定 | 記録者名・チームコード、単位、作物、農薬データ、地図 |

## 仕組み

```mermaid
flowchart TD
    A["端末のアプリ(圏外でも記録)"] <-->|"送る・受け取る"| B["Supabase(共有データベース)"]
    C["同じチームの端末"] <--> B
    B -->|"1時間ごと(Code.gs)"| D["Googleスプレッドシート(控え)"]
    classDef n fill:#ffffff,stroke:#2F6B45,color:#111111
    class A,B,C,D n
```

- 圃場・薬剤の変更は自動で送ります。作業予定と実績は、作業タブのボタンで送ります
- 圏外やチームコード未設定で登録した圃場・薬剤は自動では送り直されません。設定タブの「詳しい設定を表示」→「同期と送り直し」→「今すぐ同期する」で送ります
- 同期の決まりは `supabase/README.md` にまとめています
- 印刷用の図は `docs/仕組み図_A3横.svg`、利用者向けの手順は `docs/マニュアル_使い方と初期設定.pdf`

## ファイル構成

| ファイル | 役目 |
|---|---|
| `index.html` / `app.js` | アプリ本体(`app.js` はコンパイル済み) |
| `sw.js` / `manifest.json` | オフライン動作、ホーム画面への追加 |
| `astryx.bundle.js` / `leaflet.js` / `leaflet.css` / `images/` | 同梱ライブラリ(React と Astryx は `astryx.bundle.js` に入っている) |
| `astryx.css` / `worktab.css` | 新しい画面の見た目(部品 / 配置。`worktab.css` は直接書き換えてよい) |
| `tools/astryx/` | `astryx.bundle.js` と `astryx.css` を作る手順。部品や版を変えるときだけ使う |
| `icon-*.png` / `apple-touch-icon.png` | アイコン |
| `Code.gs` | Supabase の記録をスプレッドシートに写すスクリプト |
| `supabase/` | データベースの定義とテスト |
| `tools/selftest.cjs` | アプリの自己テスト |
| `tools/uitest.cjs` | ブラウザでの通し試験(Playwright が必要) |
| `tools/gastest.cjs` / `tools/gasharness.cjs` | `Code.gs` の自己テスト |
| `tools/update_chemdb.py` | 農薬データ `chemdb.json` の生成 |
| `tools/make_manual_pdf.py` / `tools/manual_shots.cjs` | マニュアルPDFの生成 / 載せる画面の撮影 |
| `LICENSE` / `THIRD-PARTY-LICENSES.md` | 利用条件、同梱物のライセンス(配布時は必須) |

## 更新のしかた

1. 変更する
2. アプリを変えたときは、`app.js` の `APP_VERSION`、`sw.js` の `CACHE_VERSION`、`index.html` の `app-version` を同じ番号に上げる(上げないと利用者の端末に届かない。番号が違うと自己テストが失敗する)
3. テストを流し、すべて成功することを確かめる

```bash
node tools/selftest.cjs
```

```bash
node tools/gastest.cjs
```

4. `main` に取り込むと GitHub Pages に反映されます。各端末はオンラインで開き直すと新版になります

## 最初の設定

### Supabase

管理画面で匿名ログインを有効にし、定義(`supabase/migrations/`)を適用します。詳しくは `supabase/README.md`。
別の Supabase プロジェクトを使う場合は、`app.js` の `SB_URL` と公開鍵、`index.html` の CSP、
`Code.gs` の接続先も合わせて変える必要があります。

### Googleスプレッドシート

1. スプレッドシートを作り、拡張機能 → Apps Script に `Code.gs` を貼り付けて保存
2. シートがまだ空なら、スクリプト プロパティ `SB_SYNC_TEAMS` にチームコードを入れる(複数はカンマ区切り)。
   指定があるとそのチームだけを写すので、チームが増えたら追記する
3. `installSheetSync` を1回実行(権限を許可)。以後は1時間ごとに写ります
4. `installSupabaseKeepAlive` を1回実行(無料プランの休止を防ぐ)

### 各端末

アプリを開いてホーム画面に追加し、設定タブ →「共有とチーム」で記録者名とチームコードを入れます。

**チームコードを知っている端末は、そのチームの記録を読み書きできます。** 推測されにくい文字列にしてください。

## 農薬データ

FAMIC の利用規約が無断の改変・転載を認めていないため、`chemdb.json` はこのリポジトリに含めません。

1. `python tools/update_chemdb.py` で生成する(コミットしない)
2. Supabase の Storage「chemdb」(非公開)にアップロードする
3. 各端末の 設定タブ →「農薬データ」→「農薬データを取り込む」

## 対応しないこと

地図の回転(無料地図側)は対応しません。必要なプラグインが GPL-3.0 で、`LICENSE` と両立しないためです
(`THIRD-PARTY-LICENSES.md` の「検討して見送ったもの」参照)。

## 注意と免責

- このアプリは計算と記録を補助する道具で、農薬の使用基準を保証するものではありません。
  実際の使用可否・使用方法・混用は、必ず各農薬のラベルと登録情報を確認してください
- 農薬データは取り込んだ時点のものです。最新の登録状況は
  [FAMIC農薬登録情報提供システム](https://www.acis.famic.go.jp/ddata/index2.htm)で確認してください
- ブラウザのサイトデータを消すと、未送信の記録は失われます
- 計算結果・記録データの誤りや、それに起因する損害について、作者は責任を負いません
