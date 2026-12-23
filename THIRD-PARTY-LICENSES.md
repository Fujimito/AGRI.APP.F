# 同梱しているソフトウェアのライセンス

このアプリは、CDNを使わず完全オフラインで動かすために、外部のライブラリを
リポジトリに直接同梱しています。同梱している以上、各ライブラリの著作権表示と
ライセンス全文を配布物に含める義務があります。その全文をこのファイルに収録します。

削除・改変しないでください。ファイルを追加・差し替えたときは、この一覧も更新してください。

| 同梱ファイル | ソフトウェア | バージョン | ライセンス |
|---|---|---|---|
| `react.production.min.js` | React | 18.2.0 | MIT |
| `react-dom.production.min.js` | React DOM | 18.2.0 | MIT |
| `react-dom.production.min.js` に同梱 | Modernizr (Custom Build) | 3.0.0pre | MIT |
| `astryx.bundle.js` | react | 19.3.1 | MIT |
| `astryx.bundle.js` | react-dom | 19.3.1 | MIT |
| `astryx.bundle.js` | scheduler | 0.28.0 | MIT |
| `astryx.bundle.js` / `astryx.css` | @astryxdesign/core | 0.7.33 | MIT |
| `astryx.bundle.js` / `astryx.css` | @astryxdesign/theme-neutral | 0.7.33 | MIT |
| `astryx.bundle.js` | @stylexjs/stylex | 0.19.2 | MIT |
| `astryx.bundle.js` | @formatjs/fast-memoize | 3.1.7 | MIT |
| `astryx.bundle.js` | @formatjs/icu-messageformat-parser | 3.5.18 | MIT |
| `astryx.bundle.js` | @formatjs/icu-skeleton-parser | 2.1.11 | MIT |
| `astryx.bundle.js` | intl-messageformat | 11.2.15 | BSD 3-Clause |
| `astryx.bundle.js` | lucide-react | 1.96.0 | ISC(一部 MIT) |
| `leaflet.js` / `leaflet.css` / `images/` 配下 | Leaflet | 1.9.4 | BSD 2-Clause |

---

## React / React DOM 18.2.0

対象ファイル: `react.production.min.js`, `react-dom.production.min.js`

配布元: https://react.dev/ (https://github.com/facebook/react)

著作権表示は同梱ファイル先頭の `@license` ヘッダに入っており、
`Copyright (c) Facebook, Inc. and its affiliates.` と記載されています
(現在の権利者名義は Meta Platforms, Inc. and affiliates)。

### MIT License

```
MIT License

Copyright (c) Facebook, Inc. and its affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Modernizr 3.0.0pre (Custom Build)

対象ファイル: `react-dom.production.min.js` の内部
(React DOM のビルドに取り込まれており、単体のファイルとしては存在しません)。
同ファイル中に `Modernizr 3.0.0pre (Custom Build) | MIT` というヘッダが残っています。

配布元: https://modernizr.com/ (https://github.com/Modernizr/Modernizr)

### MIT License

```
The MIT License (MIT)

Copyright (c) The Modernizr Team

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## React 19 と Astryx(astryx.bundle.js / astryx.css)

対象ファイル: `astryx.bundle.js`, `astryx.css`。`tools/astryx/build.mjs` で、上の表のパッケージを
1つにまとめて作っています。作るときに、実際に入ったパッケージの一覧が表示されます。
版や部品を変えたら、上の表と見比べて直してください。

### React / React DOM / scheduler / Astryx / StyleX — MIT License

配布元: https://github.com/facebook/react 、https://github.com/meta/astryx 、https://github.com/facebook/stylex

React の3つは、パッケージに入っている全文です。Astryx と StyleX のパッケージには全文のファイルがなく、
`package.json` の「MIT」と、ソース先頭の `Copyright (c) Meta Platforms, Inc. and affiliates.` を
確認しました。著作権表示が同じなので、下の全文を共通で載せています。

```
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### FormatJS(@formatjs の3つ) — MIT License

配布元: https://github.com/formatjs/formatjs

```
MIT License

Copyright (c) 2023 FormatJS

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### intl-messageformat — BSD 3-Clause License

配布元: https://github.com/formatjs/formatjs

```
Copyright (c) 2023, Oath Inc.

Licensed under the terms of the New BSD license. See below for terms.

Redistribution and use of this software in source and binary forms,
with or without modification, are permitted provided that the following
conditions are met:

- Redistributions of source code must retain the above
  copyright notice, this list of conditions and the
  following disclaimer.

- Redistributions in binary form must reproduce the above
  copyright notice, this list of conditions and the
  following disclaimer in the documentation and/or other
  materials provided with the distribution.

- Neither the name of Oath Inc. nor the names of its
  contributors may be used to endorse or promote products
  derived from this software without specific prior
  written permission of Oath Inc.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED
TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### Lucide(lucide-react) — ISC License、一部 Feather 由来(MIT License)

配布元: https://github.com/lucide-icons/lucide

```
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Leaflet 1.9.4

対象ファイル(すべて Leaflet 由来。このライセンスが適用されます):

- `leaflet.js`
- `leaflet.css`
- `images/marker-icon.png`
- `images/marker-icon-2x.png`
- `images/marker-shadow.png`
- `images/layers.png`
- `images/layers-2x.png`

配布元: https://leafletjs.com/ (https://github.com/Leaflet/Leaflet)

著作権表示: `(c) 2010-2023 Vladimir Agafonkin, (c) 2010-2011 CloudMade`
(`leaflet.js` と `leaflet.css` の先頭 `@preserve` ヘッダに入れてあります)

### BSD 2-Clause License

```
BSD 2-Clause License

Copyright (c) 2010-2023, Volodymyr Agafonkin
Copyright (c) 2010-2011, CloudMade
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

---

## 地図タイル・地図データについて(ライセンスではなく利用条件)

地図の画像そのものはこのリポジトリに含まれておらず、表示のたびに配信元から
取得しています。ソフトウェアのライセンスとは別に、各配信元の利用規約に従い、
画面上に出典を表示する必要があります。

- 国土地理院タイル(https://cyberjapandata.gsi.go.jp/) — 出典の明示が必要
- Google Maps(利用者が自分のAPIキーを入れた場合のみ) — Google のサービス利用規約に従う

## 検討して見送ったもの

同じ調査を次に触る人が繰り返さずに済むよう、取り込みを検討して見送ったものを残します。

### leaflet-rotate(地図の回転) — 判定: 不可(2026-08-26)

地図タブに回転・向きの変更を入れられないか検討したもの。Leaflet 本体に回転機能が
ないため、対応するにはこのプラグインの同梱が必要になる。

| 確認項目 | 内容 |
|---|---|
| 権利者・出所 | Raruto ／ https://github.com/Raruto/leaflet-rotate |
| 許諾 | **GPL-3.0**。改変・再配布は可だが、**同じ GPL-3.0 で配布すること**が条件 |
| 表示義務 | ライセンス全文の同梱、著作権表示、対応するソースコードの提供 |

**判定: 不可。** 根拠は GPL-3.0 の copyleft 条項。同梱して配布すると、このアプリ全体を
GPL-3.0 で配布する義務が生じる。リポジトリの `LICENSE` は `All rights reserved` であり、
GitHub Pages から全世界へ配布しているため、両立しない。

同梱済みの React(MIT)・Leaflet(BSD-2-Clause)は許諾条件が表示義務にとどまるため
問題にならないが、GPL は組み込んだ側にも伝播する点が異なる。

**2026-08-26、本人の判断により回転機能そのものを見送ることとした**(アプリ全体を
GPL-3.0 にする選択は取らない)。方針を変える場合は、ライセンス変更の影響を
確認してから取り込むこと。

## 農薬登録情報(chemdb.json)について

`chemdb.json` は農林水産消費安全技術センター(FAMIC)が公開する農薬登録情報を
加工して作成したものです。出典表記と再配布条件は、FAMIC の公開ページの記載に
従ってください(本ファイルはソフトウェアライセンスのみを扱います)。

## Noto Sans JP(マニュアルPDFに埋め込んでいるフォント)

対象: `docs/マニュアル_使い方と初期設定.pdf` に埋め込まれているフォント。
アプリ本体(app.js / index.html)では使っていません。

| 項目 | 内容 |
|---|---|
| 権利者 | Google / Adobe(名称 "Source" は Adobe の商標) |
| 出所 | Windows 11 同梱の `C:\Windows\Fonts\NotoSansJP-VF.ttf`。現在のPDFは npm の `@expo-google-fonts/noto-sans-jp`(400 / 700 の TTF)で作成 |
| ライセンス | SIL Open Font License 1.1(フォントの name テーブル ID 13/14 で確認。ID 14 = `http://scripts.sil.org/OFL`) |
| 判定 | **可**(PDFへの埋め込みと、そのPDFの配布) |

根拠: OFL 1.1 の前文に
"The requirement for fonts to remain under this license does not apply to any
document created using the Font Software." とあり、フォントで作成した文書
(このPDF)には OFL の条件が及びません。埋め込みを禁じる条項もありません。

**フォントファイル自体はリポジトリに置いていません。** `tools/make_manual_pdf.py`
が実行時に Windows 同梱のフォントから太さ固定版を書き出して使い、その中間
ファイルは `.gitignore` で除外しています(フォントそのものの再配布は行わない
方針のため)。

Windows 以外で作り直すときは、環境変数 `MANUAL_FONT_REGULAR` / `MANUAL_FONT_BOLD` に
OFL などで埋め込みが認められたフォントを指定してください。
