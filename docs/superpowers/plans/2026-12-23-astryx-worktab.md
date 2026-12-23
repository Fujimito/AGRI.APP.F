# 作業タブの Astryx 化 開発計画

> **作業する Claude へ:** 必須の下位スキル: superpowers:subagent-driven-development または superpowers:executing-plans で、課題ごとに進める。手順は `- [ ]` で進み具合を記録する。

**目的:** 作業予定・進捗確認タブを Astryx の部品で作り直し、圏外での起動・記録・計算結果は今のまま保つ。

**構成:** React 19 と Astryx の部品を `astryx.bundle.js` にまとめて同梱する。作業タブの計算と操作を `useWorkTab` に切り出し、新旧2つの画面から使う。v9.63(土台)と v9.64(画面)に分けて公開する。

**使うもの:** React 19.3.1、@astryxdesign/core・theme-neutral・cli 0.7.33、@stylexjs/stylex 0.19.2、esbuild 0.28.2、Playwright(環境に入っているもの)

**設計書:** `docs/superpowers/specs/2026-12-23-astryx-worktab-design.md`

**参考:** `docs/superpowers/plans/2026-12-23-astryx-worktab-prototype/`(試作の画面。計算は含まない。課題8で削除する)

## 全体の決まり

- 返事、コメント、コミットメッセージ、PR は日本語。時刻は日本時間
- `app.js` の `APP_VERSION`、`sw.js` の `CACHE_VERSION`、`index.html` の `app-version` は同じ番号
- 送る前に `node tools/selftest.cjs` と `node tools/gastest.cjs` をすべて成功させる
- `chemdb.json` と `node_modules` はコミットしない
- `app.js` は `React.createElement` で書く。ビルドしない。読み込み時に `window.Astryx` を参照しない
- `astryx.bundle.js` と `astryx.css` の合計は、gzip 後 400KB(400,000バイト)以下
- 押せる部分は48px以上、主なボタン56px。例外は切り替えの内側と、記録者ごとの実績の CSV(44px)。入力欄の文字16px以上、補足13px以上
- 緑は `#24693F`。明るい配色に固定。幅320pxではみ出さない
- 試験は見本データで行い、Supabase・地図・住所検索へ通信しない
- 地図、薬量の計算、同期、データの形、`supabase/`、`Code.gs` は変えない
- 既存の試験を消したり飛ばしたりしない

## 特に確かめること

設計書に細かく書いていないが、現場で困りやすいもの。括弧内の課題で試験にする。

1. 更新の途中で圏外になる → 以前の画面で起動し、記録が残る(課題3)
2. 投下量に「1.5.2」や「０．８」と入れる → `1.52`、`0.8` になる(課題5)
3. 圃場が170枚ある日 → 1枚追加しても固まらない。待ちは1秒未満(課題6)
4. 入力の途中で新旧の画面を切り替える → 薬剤と投下量が残る(課題7)
5. 新しい画面でエラーが続く → 以前の画面で使え、設定は書き換わらない(課題7)

## ファイル

| ファイル | 役目 | 課題 |
|---|---|---|
| `tools/uitest.cjs` | ブラウザでの通し試験(新規) | 1 |
| `tools/astryx/` | 同梱2ファイルを作る(新規) | 2 |
| `astryx.bundle.js` / `astryx.css` | 部品と見た目(新規、生成物) | 2 |
| `index.html` / `sw.js` | 読み込みと圏外用の控え | 3, 6 |
| `app.js` | `useWorkTab`、新しい画面、切り替え | 5〜8 |
| `worktab.css` | 新しい画面の配置。`.ax` の中だけに効かせる(新規) | 6 |
| `tools/selftest.cjs` | 自己テスト | 2, 3, 5〜8 |

---

# 第1段階: v9.63 土台の入れ替え

### Task 1: ブラウザの通し試験を作り、今の動きを記録する

**対象:** 新規 `tools/uitest.cjs`

**渡すもの:** `node tools/uitest.cjs [試験名]`。失敗があれば終了コード1。中で使う関数は `openApp({ width, storage, dir })`(見本データを入れて開く)と `check(name, got, want)`

- [x] **手順1:** `openApp` を作る。リポジトリを一時サーバーで配り、`localhost` 以外の通信をすべて止めて宛先を記録する。`localStorage` の `tankmix:` に圃場3枚(54.29a、64.17a、74.04a)、薬剤2つ、`tankmix:lastmix`(8倍と16倍)を入れる。圃場名と薬剤名は「見本1号田」「見本剤A」のような架空のものにする
- [x] **手順2:** 試験 `flow` を書く。圃場3枚を追加 → 前回の薬液 → 投下量 0.8 → 一括計算。保存された値を確かめる

```js
check("予定薬液量", works.map(w => w.plannedL), [4.34, 5.13, 5.92]);
check("外へ通信していない", supabaseRequests, []);
```

- [x] **手順3:** 続けて、地図で見本1号田を散布済にし、実績 4.3 L を保存する。`reported === true`、`sprayedL === 4.3`、`chems.length === 2` を確かめる
- [x] **手順4:** 試験 `tabs` を書く。5つのタブを開き、調合電卓で総量を20に変える、設定で面積の単位を反にする、圃場一覧を開く、防除記録の期間を全期間にする。画面のエラー(`pageerror`)が0件であること
- [x] **手順5:** 今のアプリ(React 18)で流す。`node tools/uitest.cjs` → すべて成功
- [x] **手順6:** コミット「ブラウザの通し試験を追加した」

### Task 2: 同梱する2ファイルを作る

**対象:** 新規 `tools/astryx/{package.json,package-lock.json,entry.js,agriTheme.js,build.mjs}`、`astryx.bundle.js`、`astryx.css`。変更 `.gitignore`(`tools/astryx/node_modules/`、`tools/astryx/out/`)、`tools/selftest.cjs`、`THIRD-PARTY-LICENSES.md`

**渡すもの:** `window.React`、`window.ReactDOM = { createRoot, flushSync }`、`window.Astryx = { Theme, agriTheme, InternationalizationProvider, ja, Button, IconButton, Icon, Card, SegmentedControl, SegmentedControlItem, TextInput, Banner, ProgressBar, Badge, Token, AlertDialog, BottomSheet }`

- [x] **手順1:** `tools/selftest.cjs` に失敗する試験を書く

```js
eq("同梱2ファイルは gzip 後 400KB 以下", gz("astryx.bundle.js") + gz("astryx.css") <= 400000, true);
eq("明暗を切り替える色が残っていない", css.includes("light-dark("), false);
eq("主な緑", /#24693f/i.test(css), true);
```

- [x] **手順2:** `package.json` に「使うもの」の版を、`^` を付けずに書く
- [x] **手順3:** `agriTheme.js` を書く。`neutralTheme` を継ぎ、試作の値を使う(高さ 44/48/56px、文字の基準16px、緑 `#24693F`、枠 `#7D8C80`、本文 `#1C2B21`、補足 `#4A5A50`)。`colorModes = ['light']`
- [x] **手順4:** `build.mjs` を書く。順に、`astryx theme build`、esbuild(`iife`、圧縮、`NODE_ENV="production"`)、CSS の結合。CSS はコメントを消し、`light-dark(A, B)` を括弧の対応を見て `A` に置き換える。`reset.css` は入れない。日本語の文言は、使う部品の分だけにする
- [x] **手順5:** 作って試験を流す。`cd tools/astryx && npm ci && node build.mjs`、続けて `node tools/selftest.cjs` → 成功。もう一度作り、`git diff --stat` に差が出ないこと
- [x] **手順6:** `THIRD-PARTY-LICENSES.md` に全文を加える。React・React DOM 19.3.1、scheduler、@astryxdesign/core・theme-neutral、@stylexjs/stylex、@formatjs の3つ(以上 MIT)、intl-messageformat(BSD-3-Clause)、lucide-react(ISC)。全文は各パッケージの同梱ファイルから写す
- [x] **手順7:** コミット「React 19 と Astryx の同梱ファイルを追加した」

### Task 3: 土台を入れ替え、更新の途中でも開けるようにする

**対象:** 変更 `index.html`、`sw.js`、`app.js`(版番号だけ)、`README.md`、`THIRD-PARTY-LICENSES.md`、`tools/selftest.cjs`、`tools/uitest.cjs`。削除 `react.production.min.js`、`react-dom.production.min.js`

**受け取るもの:** 課題2の `astryx.bundle.js`

- [x] **手順1:** `tools/selftest.cjs` に失敗する試験を書く

```js
eq("index.html が読むファイルは全部控える", scriptAndCssFiles(html).filter(f => !coreAssets.includes(f)), []);
eq("以前の React を控えの一覧に入れない", coreAssets.some(f => f.includes("react")), false);
```

- [x] **手順2:** `tools/uitest.cjs` に試験 `update` を書く。v9.62(`git show cd68f78:<ファイル>`)を入れて記録を1件作り、今の版に差し替える。次の2通りで、サーバーを止めて開き直す
  - 更新が完了 → 今の版で起動し、記録が1件残る
  - `astryx.bundle.js` の取得だけ失敗 → 起動し、記録が1件残る
- [x] **手順3:** 流して失敗を確かめる。`node tools/uitest.cjs update`
- [x] **手順4:** `index.html` を変える。React の2行を `astryx.bundle.js` に替え、直後に次を置く

```html
<script>if(!window.ReactDOM)document.write('<script src="./react.production.min.js"><\/script><script src="./react-dom.production.min.js"><\/script>')</script>
```

- [x] **手順5:** `sw.js` を変える。一覧を差し替え、`fetch` の処理は「控えにあればそれを返し、裏で取り直さない。無ければ取得して返し、控えに入れる(`images/` は一覧に無く、今もこの形で圏外に備えているため)」とする。新しい版は `install` だけで取り込む
- [x] **手順6:** 版を v9.63 にし、`README.md` のファイル構成とライセンスの表を直す(古い React と Modernizr の項を消す)
- [x] **手順7:** `selftest`、`gastest`、`uitest` をすべて流す → 成功。課題1の数字が変わらないこと
- [x] **手順8:** 5つのタブを幅390pxと1024pxで撮り、v9.62 と見比べて見た目が同じことを確かめる
- [x] **手順9:** コミット「v9.63: 土台を React 19 に入れ替えた」

### Task 4: v9.63 の公開判断

- [x] **手順1:** PR を出し、見比べた画像と試験の結果を利用者に見せる
- [ ] **手順2:** 利用者の承認で `main` に取り込む。公開後、実機で「開く → 更新 → 機内モードで開き直す」を利用者に確かめてもらう。現場で一番古い端末を必ず入れる
- [ ] **手順3:** 問題なしの返事をもらうまで、第2段階を公開しない

---

# 第2段階: v9.64 新しい画面

### Task 5: 計算と操作を `useWorkTab` に切り出す

**対象:** 変更 `app.js`、`tools/selftest.cjs`

**渡すもの:**
- `useWorkTab(p)` → 今の `WorkTab` が `return` より前で作っている値と関数を1つにまとめたもの。名前は試作の `work.jsx` が `v.` で使う名前に合わせ、`p` も入れる
- `WorkTabOld(p)` → 今の画面。`useWorkTab` を使う
- `WorkTab(p)` → この時点では `WorkTabOld` を返すだけ
- `normalizeNumText(v: any): string`

- [ ] **手順1:** 失敗する試験を書く(`EXPORTS` に `normalizeNumText` を加える)

```js
eq("数字の整え方", ["０．８", "1.5.2", "8 L", "", null, "-3"].map(t.normalizeNumText), ["0.8", "1.52", "8", "", "", "3"]);
```

- [ ] **手順2:** `normalizeNumText` を書く。NFKC にそろえ、数字と小数点以外を除き、2つ目以降の小数点を除く
- [ ] **手順3:** `useWorkTab` に切り出し、`WorkTabOld` をつなぐ。計算式と文言は変えない。`function WorkTab(p)` は、既存の試験が調合電卓の終わりの目印に使うので、今の位置に残す
- [ ] **手順4:** `selftest` と `uitest` を流す → 既存の試験を変えずに成功
- [ ] **手順5:** コミット「作業タブの計算と操作を useWorkTab にまとめた」

### Task 6: 新しい画面を作る

**対象:** 変更 `app.js`、`index.html`、`sw.js`、`tools/uitest.cjs`。新規 `worktab.css`

**受け取るもの:** `useWorkTab(p)`、`normalizeNumText`、`window.Astryx`
**渡すもの:** `WorkTabNew(p)`。端末の設定 `tankmix:workui` が `"new"` のとき表示する(切り替えの画面は課題7)

- [ ] **手順1:** `uitest` の `flow` を新旧どちらでも流せるようにし、新しい画面で失敗することを確かめる
- [ ] **手順2:** 試作の `work.jsx` を `React.createElement` に直して `app.js` に入れる。試作から次を変える
  - 見出しは「本日の作業圃場登録」
  - 地区・種類・剤型は標準の `<select>`、作業日は標準の `<input type="date">`。見た目は `worktab.css` で入力欄にそろえ、日付の横に曜日を出す
  - 数字の欄は `normalizeNumText` を通す。変換中(`isComposing`)は整えない
- [ ] **手順3:** 試作に無い機能を加え、1つずつ試験 `parity` に書く

| 機能 | 試験で確かめること |
|---|---|
| 薬剤名の候補 | 入力欄の `list` が、登録済みの薬剤名を含む `datalist` を指す |
| すべて消す | 確認画面で実行すると `dayChems` が0件。やめると変わらない |
| 前回の薬液の読み込み | 薬剤を入れたあとも押せて、前回の内容に置き換わる |
| 薬剤の行 | 押すと登録欄が開く |
| 印刷 | `print` の表示で `#print-area` に完了した記録が出て、ボタンと入力欄は出ない |

- [ ] **手順4:** 試験 `layout` を書く。幅 320・390・1024px で横のはみ出しが0件。押せる部分の高さが全体の決まりどおり
- [ ] **手順5:** 試験 `many` を書く。圃場170枚を入れた日に1枚追加し、一覧に出るまで1000ミリ秒未満
- [ ] **手順6:** 試験 `same` を書く。同じデータで、新旧の画面の残り圃場・残り面積・残り薬液・合計面積が一致する
- [ ] **手順7:** `index.html` に `astryx.css` と `worktab.css` を加え、`sw.js` の一覧にも入れる。ほかの4つのタブの見た目が変わらないことを、画像で確かめる
- [ ] **手順8:** すべての試験を流す → 成功。コミット「作業タブの新しい画面を追加した」

### Task 7: 以前の画面との切り替え

**対象:** 変更 `app.js`、`tools/selftest.cjs`、`tools/uitest.cjs`

**渡すもの:** `workUiOf(saved: string | null, hasAstryx: boolean): "new" | "old"`、`WorkUiBoundary`(エラーを受け止める `React.Component`)

- [ ] **手順1:** 失敗する試験を書く

```js
eq("既定は新しい画面", t.workUiOf(null, true), "new");
eq("以前の画面を選んだ", t.workUiOf("old", true), "old");
eq("部品が無いときは以前の画面", t.workUiOf("new", false), "old");
```

- [ ] **手順2:** テーマが使う CSS の `@scope`(Safari 17.4、Chrome 118 以降)が無い端末では、`workUiOf` の `hasAstryx` を `false` にする。`WorkTab(p)` を、`workUiOf` で新旧を選び、新しい画面を `WorkUiBoundary` で包む形にする。`window.Astryx` は表示のときに見る
- [ ] **手順3:** エラーのときは以前の画面を出し、「新しい画面を表示できなかったため、以前の画面で表示しています。記録は残っています」と知らせる。`tankmix:workui` は書き換えない
- [ ] **手順4:** 設定タブの「記録・表示」に「作業タブの画面」を加える。選択肢は「新しい画面」「以前の画面」
- [ ] **手順5:** 試験 `switch` を書く。薬剤名と投下量を入れてから以前の画面に替えると、両方残る。`Astryx.Card` を例外を投げる関数に差し替えると、以前の画面と知らせが出て、設定は `null` のまま
- [ ] **手順6:** すべての試験を流す → 成功。コミット「作業タブを以前の画面に戻せるようにした」

### Task 8: v9.64 の公開判断

**対象:** 変更 `app.js`(版、使い方ガイド)、`sw.js`、`README.md`。削除 `docs/superpowers/plans/2026-12-23-astryx-worktab-prototype/`

- [ ] **手順1:** 使い方ガイドの作業タブの説明を新しい画面に合わせ、以前の画面への戻し方を加える
- [ ] **手順2:** マニュアルPDFの作業タブの説明と画面を見比べ、違いを一覧にする。PDF の作り直しには Windows の書体が要るため、利用者と時期を決める
- [ ] **手順3:** 版を v9.64 にし、`uitest` の `update` に「v9.63 から更新」を加える
- [ ] **手順4:** すべての試験を流す → 成功。コミット「v9.64: 作業タブを新しい画面にした」
- [ ] **手順5:** PR を出し、画像と試験の結果を利用者に見せる。承認で `main` に取り込む
- [ ] **手順6:** 実機で、屋外での見やすさ、手袋での押しやすさ、印刷を利用者に確かめてもらう

## この計画に入れないもの

以前の画面の削除は、現場での使用結果を見てから別の計画にする。そのとき、以前の画面を見ている既存の試験を、新しい画面で同じ決まりを確かめる試験に置き換える。
