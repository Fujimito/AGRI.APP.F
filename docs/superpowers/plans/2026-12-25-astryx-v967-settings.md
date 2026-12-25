# v9.67 設定タブの実装計画

**Spec:** docs/superpowers/specs/2026-12-25-astryx-all-tabs-design.md の 4.4、4.6、4.7

- 説明文・使い方ガイド・履歴は、新旧の画面で同じ定数(`SETTINGS_NOTE`、`APP_GUIDE`、`APP_HISTORY`)を使う
- 開いている欄と「詳しい設定」の状態は `SettingsTab` が持ち、新旧を切り替えても残す
- 確認は `SETTINGS_ASK` の文を使う。新しい画面で確かめたあとは `{ asked: true }` を渡し、二度聞かない
- 全消去は「消去」と入力するまで押せない
- 作物の削除に、確認を新しく足す(新しい画面だけ)
- 試験は `tools/uitest.cjs` の `settings`。説明文の一致、保存内容の一致、「やめる」で変わらないこと、進み具合の表示、幅
