# v9.66 防除記録タブ 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 防除記録タブを新しい画面にする。絞り込み・集計・CSV・印刷の中身は変えない。

**Architecture:** 絞り込み・集計・別チームの読み込みを `useRecordsTab(p)` に切り離し、新旧の画面で共用する。合計の枠 `recordTotalsCard(v)` と表 `recordTable(v, rows)` も1つにし、以前の画面・新しい画面の幅760px以上・印刷の3か所で使う。

**Tech Stack:** v9.65 と同じ

**Spec:** docs/superpowers/specs/2026-12-25-astryx-all-tabs-design.md(4.3、4.6、4.8、5〜6章)

## Global Constraints

- v9.65 の計画と同じ(48px以上、文字の大きさ、幅320px、部品を足さない、データの形を変えない)
- 版は `app.js` / `sw.js` / `index.html` / `worktab.css` の4か所と `docs/仕組み図_A3横.svg` を v9.66 に

## Review Focus

- 「もっと見る」の途中で印刷・CSV → 全件出る
- ブラウザのメニューから印刷 → ボタンと同じものが出る
- 日付の途中で「もっと見る」に切れる → その日の件数は全体の数を出す
- 別のチームを読み込み中・失敗 → 絞り込みを閉じていても分かる
- 圃場名の素早い2回押し → 先頭へ戻った画面の別のボタンを押さない

### Task 1: 処理を切り離し、新しい画面を作る

- [ ] 試験 `records`(uitest): 新旧で件数・合計・薬剤ごとの量が同じ/1,000件で絞り込みと「もっと見る」/圃場の履歴と上限の赤/期間指定/CSV の全件/印刷の全件と合計(ボタン、`beforeprint` の両方)/別チームの読み込み・失敗・再読込・時刻/幅320・390・1024px の点検/760px以上は表
- [ ] 失敗を確かめ、実装し、成功させてコミット

### Task 2: 版と説明、仕上げ

- [ ] 使い方ガイドの防除記録の節と、設定の「画面の新旧」の説明を直す
- [ ] v9.65 からの更新の試験を足し、全部の試験を成功させる
- [ ] 別の担当による点検を1回行い、重要な指摘を直す
