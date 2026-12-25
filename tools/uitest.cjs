// ブラウザでアプリを実際に操作して確かめる通し試験。
//
//   node tools/uitest.cjs            … 全部
//   node tools/uitest.cjs flow tabs  … 名前を指定
//
// 見本データだけを使い、localhost 以外への通信はすべて止める(宛先は記録する)。
// 圃場名・薬剤名は架空のもの。倍率や投下量も実際の散布には使えない。
// Playwright は環境に入っているものを使う(このリポジトリには入れない)。
"use strict";
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { execSync } = require("child_process");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };

let pass = 0;
const fails = [];
const check = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++;
  else fails.push(name + "\n    期待 " + w + "\n    実際 " + g);
};

// 見本データ
const FIELDS = [["見本1号田", 54.29], ["見本2号田", 64.17], ["見本3号田", 74.04]].map(([name, areaA], i) => {
  const lat = 32.7, lng = 130.7 + i * 0.00105;
  return {
    id: "ui-f" + (i + 1), name, crop: "水稲", area: "見本地区", areaA,
    polygon: [[lat, lng], [lat, lng + 0.00095], [lat + 0.0006, lng + 0.00095], [lat + 0.0006, lng]],
    center: [lat + 0.0003, lng + 0.000475]
  };
});
const CHEMS = [{ name: "見本剤A", use: "fungicide", form: "sc" }, { name: "見本剤B", use: "insecticide", form: "ec" }];
const SAMPLE = {
  "tankmix:fields": JSON.stringify(FIELDS),
  "tankmix:chemmaster": JSON.stringify(CHEMS),
  "tankmix:lastmix": JSON.stringify([{ ...CHEMS[0], ratio: "8" }, { ...CHEMS[1], ratio: "16" }]),
  "tankmix:syncmigrated": "1",
  "tankmix:areamigrated": "1"
};

// 圃場が入った日の見本。先頭から reported 件は実績入力済み、残りは予定(投下量 0.8 L/10a)
const TODAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
const dayStorage = (fields, { reported }) => ({
  ...SAMPLE,
  "tankmix:works": JSON.stringify(fields.map((f, i) => ({
    id: "ui-d" + i, workDate: TODAY, fieldId: f.id, snapshot: { name: f.name, crop: f.crop, areaA: f.areaA },
    plannedL: Math.round(f.areaA * 8) / 100, chems: i < reported ? [{ ...CHEMS[0], ratio: "8", ml: 542 }] : [],
    done: i < reported, reported: i < reported, sprayedL: i < reported ? 4.3 : "", reportDate: i < reported ? TODAY : "", synced: false
  }))),
  "tankmix:dayrate": JSON.stringify({ date: TODAY, rate: "0.8" }),
  "tankmix:daymix": JSON.stringify({ date: TODAY, chems: [{ id: "ui-c1", ...CHEMS[0], ratio: "8" }] })
});

// リポジトリ(または dir)を配る一時サーバー。dir を差し替えると更新の公開を真似できる
async function serve(dir) {
  // blocked: 取得に失敗する / hang: 応答が返らない(とても遅い電波) / stale: 別フォルダの古い中身を返す(配信側の控え)
  const state = { dir, down: false, blocked: [], hang: [], stale: {} };
  const srv = http.createServer((q, r) => {
    const u = decodeURIComponent(q.url.split("?")[0]);
    if (state.down || state.blocked.some(b => u.endsWith(b))) return q.socket.destroy();
    if (state.hang.some(b => u.endsWith(b))) return;
    const name = u === "/" ? "/index.html" : u;
    const base = state.stale[name.slice(1)] || state.dir;
    const f = path.join(base, name);
    if (!f.startsWith(base) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" });
    r.end(fs.readFileSync(f));
  });
  await new Promise(ok => srv.listen(0, "127.0.0.1", ok));
  state.url = "http://localhost:" + srv.address().port + "/";
  state.close = () => { srv.closeAllConnections(); srv.close(); };
  return state;
}

let browser;
// Google マップの代わり。地図は描かず、置かれた図形と受け取った操作だけを覚える
const GMAP = `(() => {
  const G = window.__gm = { shapes: new Set(), maps: 0 };
  class Obj { constructor(o) { this.o = { ...o }; this.h = {}; this.setMap(this.o.map); }
    addListener(k, f) { (this.h[k] = this.h[k] || []).push(f); return { remove() {} }; }
    fire(k, e) { (this.h[k] || []).forEach(f => f(e)); }
    setMap(m) { m ? G.shapes.add(this) : G.shapes.delete(this); } setPath() {} setPaths() {} getPosition() { const p = this.o.position; return new LatLng(p.lat, p.lng); } }
  class LatLng { constructor(a, b) { this.a = a; this.b = b; } lat() { return this.a; } lng() { return this.b; } }
  class Map2 { constructor(el, o) { this.o = o; this.h = {}; this.el = el; G.map = this; G.maps++; }
    addListener(k, f) { this.h[k] = f; } click(lat, lng) { this.h.click({ latLng: new LatLng(lat, lng) }); }
    getZoom() { return this.o.zoom; } setZoom(z) { this.o.zoom = z; } setCenter(c) { this.o.center = c; } setMapTypeId(t) { this.o.mapTypeId = t; } setOptions(o) { Object.assign(this.o, o); } getProjection() { return null; } }
  class Marker extends Obj {} class Polygon extends Obj {} class Polyline extends Obj {}
  window.google = { maps: { Map: Map2, Marker, Polygon, Polyline, LatLng, event: { trigger() {}, clearInstanceListeners() {} }, SymbolPath: { CIRCLE: 0 }, ControlPosition: { LEFT_TOP: 5, RIGHT_BOTTOM: 9 } } };
  const cb = new URL(document.currentScript.src).searchParams.get("callback");
  if (cb && window[cb]) setTimeout(window[cb], 0);
})()`;
async function openApp({ width = 390, height = 844, storage = SAMPLE, dir = ROOT, sw = false, touch = false, gmap = false } = {}) {
  const server = await serve(dir);
  const ctx = await browser.newContext({
    viewport: { width, height }, geolocation: { latitude: 32.7003, longitude: 130.7005 }, permissions: ["geolocation"], locale: "ja-JP", timezoneId: "Asia/Tokyo",
    serviceWorkers: sw ? "allow" : "block", hasTouch: touch, isMobile: touch
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], outside = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => d.accept());
  await ctx.route(u => u.hostname !== "localhost", r => { const h = new URL(r.request().url()).hostname; outside.push(h);
    return gmap && gmap.on && h === "maps.googleapis.com" ? r.fulfill({ contentType: "text/javascript", body: GMAP }) : r.abort(); });
  await page.goto(server.url);
  await page.evaluate(s => { localStorage.clear(); Object.keys(s).forEach(k => localStorage.setItem(k, s[k])); }, storage);
  await page.reload();
  const read = key => page.evaluate(k => JSON.parse(localStorage.getItem(k) || "null"), key);
  const tab = name => page.locator(".app-tabbar button").nth(["薬剤登録", "作業予定", "圃場登録", "防除記録", "設定"].indexOf(name)).click(); // 新旧で表示名が違うので、並びで選ぶ
  const btn = name => page.getByRole("button", { name }).first();
  const seg = name => page.getByText(name, { exact: true }).first().click(); // 切り替え(部品では button ではない)
  const close = async () => { await ctx.close(); server.close(); };
  return { page, server, errors, outside, read, tab, btn, seg, close };
}
// 更新の試験用に、アプリ一式を一時フォルダへ置く。rev を渡すと、その時点の版を取り出す
const APP_FILES = "*.html *.js *.css *.json *.png images";
const temps = [];
function appCopy(rev) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "agri-uitest-"));
  temps.push(d);
  execSync(rev ? `git archive ${rev} | tar -x -C "${d}"` : `cp -r ${APP_FILES} "${d}"`, { cwd: ROOT, shell: "/bin/bash" });
  return d;
}
const versionOf = dir => fs.readFileSync(path.join(dir, "app.js"), "utf8").match(/APP_VERSION = "(v[\d.]+)"/)[1];
const supabaseOf = outside => outside.filter(h => h.includes("supabase"));

// 押せる部分48px以上、文字切れ・はみ出しなし、文字の大きさ。開いている画面があればその中を見る
const audit = (page, sel = ".ax") => page.evaluate(sel => {
  const out = [];
  if (document.documentElement.scrollWidth > innerWidth) out.push("横にはみ出す " + document.documentElement.scrollWidth);
  const root = document.querySelector("dialog[open]") || document.querySelector(sel);
  root.querySelectorAll("button, select, input").forEach(el => {
    if (el.closest('[role="radiogroup"]') || el.type === "checkbox" || !el.checkVisibility()) return; // 切り替えの内側は例外
    const box = el.tagName === "INPUT" && el.type !== "date" ? el.parentElement : el;
    const r = box.getBoundingClientRect();
    const name = (el.getAttribute("aria-label") || el.textContent || el.labels && el.labels[0] && el.labels[0].textContent || el.tagName).slice(0, 14);
    if (Math.min(r.height, r.width) < (name === "CSV" && el.closest(".between") ? 44 : 48)) out.push(name + " " + Math.round(r.width) + "x" + Math.round(r.height));
    if (r.right > innerWidth + 0.5 || r.left < -0.5) out.push(name + " が画面の外");
    if (el.tagName === "BUTTON" && [el, ...el.querySelectorAll("*")].some(x => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 1 && getComputedStyle(x).overflowX !== "visible")) out.push(name + " の文字が切れる");
    if (el.tagName !== "BUTTON" && parseFloat(getComputedStyle(el).fontSize) < 16) out.push(name + " の文字が小さい");
  });
  root.querySelectorAll("*").forEach(el => {
    if (!el.closest("[data-map-box]") && [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && el.checkVisibility() && el.getBoundingClientRect().width > 1 && parseFloat(getComputedStyle(el).fontSize) < 13) out.push("13px未満: " + el.textContent.slice(0, 12));
  });
  return [...new Set(out)];
}, sel);

const TESTS = {
  // 作業タブ: 圃場 → 薬剤 → 投下量 → 地図で実績。新旧の画面で同じ結果になること
  async flow() {
    await Promise.all(["new", "old"].map(async ui => {
      const isNew = ui === "new";
      const a = await openApp({ storage: { ...SAMPLE, "tankmix:workui": ui } });
      await a.tab("作業予定");
      check(ui + " の画面が出る", await a.page.locator(".ax").count(), isNew ? 1 : 0);
      for (const f of FIELDS) {
        if (isNew) await a.btn(f.name + "を追加").click();
        else await a.page.getByText(f.name + "(水稲)", { exact: true }).locator("xpath=../..").getByRole("button", { name: "＋この日へ" }).click();
      }
      check(ui + " 追加した圃場", (await a.read("tankmix:works")).map(w => w.snapshot.name), FIELDS.map(f => f.name));
      await a.btn(isNew ? "圃場を決定して次へ" : "圃場の追加を終えて次へ").click();
      await a.btn(isNew ? "前回と同じ薬液を使う" : "↩ 前回と同じ(").click();
      if (isNew) await a.btn("薬剤を決定して次へ").click();
      // 新しい画面は全角も受ける
      await (isNew ? a.page.getByLabel("投下量(L/10a)") : a.page.getByPlaceholder("10a", { exact: true })).fill(isNew ? "０．８" : "0.8");
      await a.btn(isNew ? "面積から計算して次へ" : "面積から一括計算").click();
      check(ui + " 予定薬液量", (await a.read("tankmix:works")).map(w => w.plannedL), [4.34, 5.13, 5.92]);

      await (isNew ? a.page.getByText("作業圃場(地図)", { exact: true }) : a.btn(/^作業圃場$/)).click();
      const label = a.page.locator(".field-label .fl-inner", { hasText: "見本1号田" });
      await label.waitFor();
      await a.page.waitForTimeout(500); // 地図の寄せが落ち着くまで
      const openField = async () => { const b = await label.boundingBox(); await a.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
      await openField();
      await a.btn("散布済にする").click();
      const report = a.btn(/実績(入力|を直す)/);
      if (!await report.isVisible()) await openField();
      await report.click();
      await a.page.waitForTimeout(400);
      check(ui + " 散布量の欄にすぐ打てる", await a.page.evaluate(() => document.activeElement.tagName), "INPUT");
      await (isNew ? a.page.getByLabel("1回目の散布量(L)") : a.page.getByPlaceholder("散布量")).fill("4.3");
      await a.btn("実績を保存").click();
      const w = (await a.read("tankmix:works")).find(x => x.snapshot.name === "見本1号田");
      check(ui + " 実績", [w.reported, w.sprayedL, w.chems.length], [true, 4.3, 2]);
      check(ui + " Supabase へ通信していない", supabaseOf(a.outside), []);
      check(ui + " flow 画面のエラー", a.errors, []);
      await a.close();
    }));
  },

  // 以前の画面にあって試作に無かった機能
  async parity() {
    const a = await openApp({ storage: dayStorage(FIELDS, { reported: 1 }) });
    await a.tab("作業予定");
    await a.page.locator(".ax-chemline").click();
    const name = a.page.getByLabel("薬剤名").first();
    check("薬剤の行を押すと登録欄が開く", await name.isVisible(), true);
    check("薬剤名の候補", await name.evaluate(el => [...el.list.options].map(o => o.value)), ["見本剤A", "見本剤B"]);
    const mix = async () => ((await a.read("tankmix:daymix")).chems || []).map(c => c.name + c.ratio);
    await a.btn("薬剤をすべて消す").click();
    await a.page.waitForTimeout(500);
    const dlg = await a.page.locator("dialog[open]").first().boundingBox();
    check("確認画面が中央に出る", [Math.abs(dlg.x * 2 + dlg.width - 390) < 4, Math.abs(dlg.y * 2 + dlg.height - 844) < 4], [true, true]);
    await a.btn("やめる").click();
    check("やめると残る", await mix(), ["見本剤A8"]);
    await a.btn("前回の薬液に置き換える").click();
    await a.btn("薬剤を決定して次へ").click();
    await a.page.waitForTimeout(900);
    const [hb, pb] = await Promise.all([a.page.locator("header").first().boundingBox(), a.page.locator("#prep-share").boundingBox()]);
    check("進んだ先の手順の見出しが、上の固定部分に隠れない", pb.y >= hb.y + hb.height - 1, true);
    await a.page.locator("#prep-chems").click();
    check("前回の薬液に置き換わる", await mix(), ["見本剤A8", "見本剤B16"]);
    await a.btn("薬剤をすべて消す").click();
    await a.btn("すべて消す").last().click();
    check("すべて消える", await mix(), []);
    await a.page.locator("#prep-fields").click();
    await a.btn("見本1号田をもう一度追加").click();
    check("もう一度入れる前に確かめる", (await a.read("tankmix:works")).length, 3);
    await a.btn("もう一度追加する").click();
    check("実績入力済みの圃場をもう一度入れられる", (await a.read("tankmix:works")).length, 4);
    await a.btn("この日の圃場をすべて外す").click();
    await a.btn("やめる").click();
    check("圃場も、やめると残る", (await a.read("tankmix:works")).length, 4);

    await a.page.emulateMedia({ media: "print" });
    check("印刷: 完了した記録が出る", await a.page.locator("#print-area").getByText("見本1号田").isVisible(), true);
    check("印刷: 記録者ごとの実績が出る", await a.page.locator("#print-area table").getByText("4.3 L").isVisible(), true);
    check("印刷: ボタンと入力欄が出ない", await a.page.locator("button:visible, input:visible, select:visible").count(), 0);
    check("parity 画面のエラー", a.errors, []);
    await a.close();
  },

  // 下から出る画面。指で操作する端末では部品が画面の下へ大きくはみ出させるので、
  // その余白が消えると画面の4割が空白になる(v9.64 の不具合。マウスでは気づけない)
  async sheet() {
    const a = await openApp({ touch: true, storage: dayStorage(FIELDS, { reported: 0 }) });
    const gap = async () => {
      await a.page.waitForTimeout(900);
      return a.page.evaluate(() => Math.round(innerHeight - document.querySelector("dialog[open] .ax-sheet").lastElementChild.getBoundingClientRect().bottom));
    };
    await a.tab("作業予定");
    if (await a.page.locator("#prep-chems").count() === 0) await a.btn(/^本日の作業圃場登録/).click();
    if (await a.page.locator("#prep-chems").getAttribute("aria-expanded") !== "true") await a.page.locator("#prep-chems").click();
    await a.btn("登録薬剤から").click();
    const g1 = await gap();
    check("登録薬剤の下に空白が出ない(" + g1 + "px)", g1 >= 0 && g1 <= 60, true);
    await a.page.locator("dialog[open] .ax-pick").first().click();
    await a.page.getByText("作業圃場(地図)", { exact: true }).click();
    const label = a.page.locator(".field-label .fl-inner", { hasText: "見本1号田" });
    await label.waitFor();
    await a.page.waitForTimeout(500);
    const b = await label.boundingBox();
    await a.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await a.btn("散布済にする").click();
    const report = a.btn(/実績(入力|を直す)/);
    if (!await report.isVisible()) await a.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await report.click();
    const g2 = await gap();
    check("実績入力の下に空白が出ない(" + g2 + "px)", g2 >= 0 && g2 <= 60, true);
    await a.close();
  },

  // 手袋での二度押し。押した圃場だけが入ること(行が詰まると、隣の圃場に当たる)
  async twice() {
    const fields = Array.from({ length: 24 }, (_, i) => ({ ...FIELDS[i % 3], id: "ui-t" + i, name: "田" + (i + 1) }));
    await Promise.all([[0, 0], [1, 1], [8, 0], [20, 3]].map(async ([n, reported]) => {
      const a = await openApp({ storage: { ...dayStorage(fields.slice(0, n), { reported }), "tankmix:fields": JSON.stringify(fields) } });
      await a.tab("作業予定");
      if (await a.page.locator("#prep-fields").count() === 0) await a.btn(/^本日の作業圃場登録/).click();
      const head = a.page.locator("#prep-fields");
      if (await head.getAttribute("aria-expanded") !== "true") await head.click();
      const names = async () => (await a.read("tankmix:works")).map(w => w.snapshot.name);
      for (const [i, gap] of [[n, 120], [n + 2, 300]]) {
        const before = n ? await names() : i === n ? [] : await names();
        const b = a.btn("田" + (i + 1) + "を追加");
        await b.scrollIntoViewIfNeeded();
        const box = await b.boundingBox();
        await a.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        const row = a.page.locator(".ax-list li", { has: a.page.getByText("田" + (i + 1), { exact: true }) });
        const moved = Math.abs((await row.boundingBox()).y - (box.y - (await row.evaluate(el => (el.offsetHeight - 48) / 2))));
        check(n + "件の日に押した行が動かない(" + gap + "ms)", moved < 6, true);
        await a.page.waitForTimeout(gap);
        await a.page.mouse.click(box.x + box.width / 2 + 3, box.y + box.height / 2 + 3);
        await a.page.waitForTimeout(150);
        check(n + "件の日に二度押し(" + gap + "ms)", (await names()).filter(x => !before.includes(x)).concat((await names()).length - before.length), ["田" + (i + 1), 1]);
      }
      // 続けて別の圃場を押したときは、どちらも入る
      const c = (await a.read("tankmix:works")).length;
      await a.btn("田" + (n + 2) + "を追加").click();
      await a.page.waitForTimeout(650); // 自動操作は画面を送って同じ場所を押すので、二度押しと区別する
      await a.btn("田" + (n + 4) + "を追加").click();
      check(n + "件の日に続けて2枚", (await a.read("tankmix:works")).length - c, 2);
      await a.close();
    }));
  },

  // 数字の欄。かなの句点を小数点として受け、欄を離れたら末尾の点などを整える
  async number() {
    const a = await openApp({ storage: dayStorage(FIELDS, { reported: 1 }) });
    await a.tab("作業予定");
    await a.btn(/^本日の作業圃場登録/).click();
    await a.page.locator("#prep-rate").click();
    const rate = a.page.getByLabel("投下量(L/10a)");
    await rate.fill("");
    await rate.pressSequentially("0。8");
    check("0。8 は 0.8", await rate.inputValue(), "0.8");
    check("計算も 0.8 で出る", await a.page.getByText("11.05 L").isVisible(), true);
    await rate.fill("");
    await rate.pressSequentially("08.");
    await rate.blur();
    check("欄を離れたら整える", await rate.inputValue(), "8");
    await a.close();
  },

  // 幅と、押せる部分の大きさ
  async layout() {
    await Promise.all([320, 390, 1024].map(async width => {
      const a = await openApp({ width, storage: { ...dayStorage(FIELDS, { reported: 1 }), "tankmix:recorder": "見本" } });
      await a.tab("作業予定");
      const seen = async where => check(width + "px " + where, await audit(a.page), []);
      await seen("閉じた状態");
      if (await a.page.locator("#prep-fields").count() === 0) await a.btn(/^本日の作業圃場登録/).click();
      for (const k of ["fields", "chems", "rate", "share"]) {
        const head = a.page.locator("#prep-" + k);
        if (await head.getAttribute("aria-expanded") !== "true") await head.click();
        await seen(k);
        // 見た目の確認用に画像を残す(指定したときだけ)
        if (process.env.UITEST_SHOTS) await a.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-" + k + ".png"), fullPage: true });
      }
      check("layout 画面のエラー", a.errors, []);
      await a.close();
    }));
  },

  // 圃場が170枚ある日。1枚足して一覧に出るまで
  async many() {
    const fields = Array.from({ length: 171 }, (_, i) => ({ ...FIELDS[i % 3], id: "ui-m" + i, name: "見本" + (i + 1) + "番" }));
    const a = await openApp({ storage: { ...dayStorage(fields.slice(0, 170), { reported: 60 }), "tankmix:fields": JSON.stringify(fields) } });
    await a.tab("作業予定");
    if (await a.page.locator("#prep-fields").count() === 0) await a.btn(/^本日の作業圃場登録/).click();
    const head = a.page.locator("#prep-fields");
    if (await head.getAttribute("aria-expanded") !== "true") await head.click();
    const ms = await a.page.evaluate(async () => {
      const t0 = performance.now();
      document.querySelector('[aria-label="見本171番を追加"]').click();
      while (!document.querySelector('[aria-label="見本171番をこの日から外す"]')) await new Promise(requestAnimationFrame);
      return performance.now() - t0;
    });
    check("170枚の日に1枚追加して1秒未満(" + Math.round(ms) + "ms)", ms < 1000, true);
    await a.close();
  },

  // 新旧の画面で数字が一致する
  async same() {
    const texts = await Promise.all(["new", "old"].map(async ui => {
      const a = await openApp({ storage: { ...dayStorage(FIELDS, { reported: 1 }), "tankmix:workui": ui } });
      await a.tab("作業予定");
      const t = (await a.page.locator("#root").innerText()).replace(/\s+/g, "");
      await a.close();
      return t;
    }));
    // 残り 64.17+74.04a、5.13+5.92L、合計 192.5a
    check("新しい画面の数字", ["あと2圃場", "138.21", "11.05", "192.5"].filter(n => !texts[0].includes(n)), []);
    check("以前の画面の数字", ["138.21", "11.05", "192.5"].filter(n => !texts[1].includes(n)), []);
  },

  // 新旧の画面の切り替えと、新しい画面が壊れたときの備え
  async switch() {
    const a = await openApp();
    await a.tab("作業予定");
    check("既定は新しい画面", await a.page.locator(".ax").count(), 1);
    await a.btn("見本1号田を追加").click();
    await a.page.locator("#prep-chems").click();
    await a.btn("手入力で追加").click();
    await a.page.getByLabel("薬剤名").fill("見本剤C");
    await a.page.locator("#prep-rate").click();
    await a.page.getByLabel("投下量(L/10a)").fill("1.6");
    const pick = async label => {
      await a.tab("設定");
      const sel = a.page.getByLabel("使う画面");
      if (!await sel.count()) await a.btn("画面の新旧").click();
      await a.page.locator("select", { has: a.page.locator('option[value="old"]') }).selectOption({ label });
      await a.tab("作業予定");
    };
    await pick("以前の画面");
    check("以前の画面になる", await a.page.locator(".ax, .axh, .axt").count(), 0);
    const all = await a.page.locator("#root").innerText();
    check("入力した薬剤が残る", all.includes("見本剤C"), true);
    await a.btn(/本日の作業圃場登録/).click();
    await a.page.locator("#prep-rate").click();
    check("入力した投下量が残る", await a.page.getByPlaceholder("10a", { exact: true }).inputValue(), "1.6");
    await pick("新しい画面");
    check("新しい画面に戻る", await a.page.locator(".ax").count(), 1);
    check("上部と下のタブも戻る", await a.page.locator(".axh, .axt").count(), 2);
    check("switch 画面のエラー", a.errors, []);
    // 設定を保存できない端末でも、開いている間は切り替わる
    await a.page.evaluate(() => { const f = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === "tankmix:workui") throw new Error("保存できない"); return f.call(this, k, v); }; });
    await pick("以前の画面");
    check("保存できなくても切り替わる", await a.page.locator(".ax").count(), 0);
    await pick("新しい画面");

    // 壊れた場合
    await a.page.evaluate(() => { localStorage.removeItem("tankmix:workui"); window.Astryx = { ...window.Astryx, Card: () => { throw new Error("試験用のエラー"); } }; });
    await a.tab("設定");
    await a.tab("作業予定");
    check("壊れたら以前の画面と知らせ", [await a.page.locator(".ax").count(), await a.page.getByText("新しい画面を表示できなかったため").count(), await a.btn(/本日の作業圃場登録/).isVisible()], [0, 1, true]);
    check("設定は書き換えない", await a.page.evaluate(() => localStorage.getItem("tankmix:workui")), null);
    await a.close();
  },

  // 画面上部と下のタブ
  async frame() {
    const team = { ...dayStorage(FIELDS, { reported: 2 }), "tankmix:teamcode": "見本チーム" };
    const a = await openApp({ touch: true, storage: SAMPLE });
    const st = () => a.page.locator(".axh-st").innerText();
    check("チームが無い", await st(), "チーム未設定");
    check("実績が無ければ送信ボタンは出ない", await a.page.locator(".axh-send").count(), 0);
    await a.page.locator(".axh-st").click();
    const sheet = a.page.locator("dialog[open]");
    check("版が見える", (await sheet.innerText()).includes(versionOf(ROOT)), true);
    await a.page.waitForTimeout(500);
    check("共有の状態の大きさ", await audit(a.page), []);
    await a.btn("共有をオフにする").click();
    check("オフが先に出る", await st(), "共有オフ");
    await a.page.context().setOffline(true);
    await a.page.waitForTimeout(100);
    check("圏外が最も先に出る", await st(), "圏外");
    await a.page.context().setOffline(false);
    await a.page.waitForTimeout(600);
    await a.page.locator(".axh-st").click();
    await a.btn("共有をオンにする").click();
    check("オンに戻る", await st(), "チーム未設定");
    await a.page.waitForTimeout(600);
    await a.page.locator(".axh-st").click();
    await a.btn("チームの設定を開く").click();
    await a.page.getByText("チームコード", { exact: false }).first().waitFor();
    check("設定タブへ移る", await a.page.locator(".axt [aria-current]").innerText(), "設定");
    await a.page.locator("main").evaluate(el => { el.scrollTop = 300; });
    await a.tab("薬剤登録");
    check("タブを替えたら先頭から", await a.page.locator("main").evaluate(el => el.scrollTop), 0);
    await a.tab("設定");
    check("次に設定を開いたときは畳んである", await a.page.getByPlaceholder(/チーム/).count(), 0);
    check("frame 画面のエラー", a.errors, []);
    await a.close();

    await Promise.all([320, 390, 1024].map(async width => {
      const b = await openApp({ width, storage: width === 390 ? { ...team, "tankmix:teamcode": "" } : team });
      check(width + "px 実績送信が出る", await b.page.locator(".axh-send").innerText(), "実績送信 2件");
      check(width + "px 上部", await audit(b.page, ".axh"), []);
      check(width + "px 下のタブ", await audit(b.page, ".axt"), []);
      check(width + "px 上部が1段", (await b.page.locator(".axh").boundingBox()).height < 60, true);
      if (process.env.UITEST_SHOTS) await b.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-frame.png") });
      await b.btn("前回と同じ薬液を読み込む").click();
      await b.page.locator(".app-toast").waitFor();
      check(width + "px 知らせが上部に重ならない", await b.page.evaluate(() => { const t = document.querySelector(".app-toast"); return !!t && t.getBoundingClientRect().top >= document.querySelector(".axh").getBoundingClientRect().bottom; }), true);
      await b.page.locator("main").evaluate(el => { el.scrollTop = 400; });
      await b.page.locator(".axh-send").click();
      check(width + "px 作業タブの先頭から", await b.page.locator("main").evaluate(el => el.scrollTop), 0);
      check(width + "px 押すと作業タブへ", await b.page.locator(".axt [aria-current]").innerText(), "作業");
      await b.close();
    }));

    // 上部だけ、下のタブだけが壊れても、以前のもので操作できる
    const c = await openApp({ storage: team });
    await c.page.evaluate(() => { window.AxTabs = AxTabs; window.Astryx = { ...window.Astryx, Theme: () => { throw new Error("試験用のエラー"); } }; });
    await c.page.locator(".axt button").nth(4).click();
    check("上部が壊れたら以前の上部", [await c.page.locator(".axh").count(), await c.page.getByText("👥 見本チーム").count()], [0, 1]);
    check("下のタブは新しいまま", await c.page.locator(".axt").count(), 1);
    await c.close();
  },

  // 調合電卓。新旧の画面で、水・薬量・混ぜる順番が同じになること
  async calc() {
    const nums = {};
    await Promise.all(["new", "old"].map(async ui => {
      const isNew = ui === "new";
      const a = await openApp({ storage: { ...SAMPLE, "tankmix:workui": ui } });
      await a.page.getByLabel("総量(L)").fill("10");
      await a.btn(isNew ? "前回と同じ薬液を読み込む" : "↩ 前回と同じ薬液").click();
      const text = async () => (await a.page.locator("main").innerText()).replace(/\s+/g, "");
      const t1 = await text();
      check(ui + " 総量10L・8倍と16倍", ["8.125L", "8,125mL", "1,250mL", "625mL"].filter(n => !t1.includes(n)), []);
      const order = (await a.page.locator("main ol li").allInnerTexts()).map(x => (x.match(/見本剤./) || ["水"])[0]);
      nums[ui] = order;
      await a.seg(isNew ? "面積から出す" : "面積から計算");
      if (isNew) {
        await a.page.getByLabel("散布面積(a)").fill("50");
        await a.page.getByLabel("10aあたり(L)").fill("0.8");
      } else {
        await a.page.getByLabel("散布面積").fill("50");
        await a.page.getByLabel("10aあたり散布量").fill("0.8");
      }
      const t2 = await text();
      check(ui + " 50a・0.8L/10a", ["4L", "3.25L", "500mL", "250mL"].filter(n => !t2.includes(n)), []);
      const ratio = isNew ? a.page.getByLabel("希釈倍率(倍)").first() : a.page.getByPlaceholder("倍率").first();
      const dose = isNew ? a.page.getByLabel("10aあたり(mL)").first() : a.page.getByPlaceholder("10aあたり").first();
      check(ui + " 10aあたりの薬量", await dose.inputValue(), "100");
      await dose.fill("50");
      check(ui + " 薬量から倍率を出し直す", await ratio.inputValue(), "16");
      await ratio.fill("8");
      check(ui + " 倍率から薬量を出し直す", await dose.inputValue(), "100");
      check(ui + " calc 画面のエラー", a.errors, []);
      await a.close();
    }));
    check("混ぜる順番が新旧で同じ", nums.new, nums.old);
    check("順番に薬剤が入っている", nums.new.length, 4);

    const a = await openApp({ touch: true, storage: dayStorage(FIELDS, { reported: 0 }) });
    const main = async () => (await a.page.locator("main").innerText()).replace(/\s+/g, "");
    await a.btn(/の薬剤を使う/).click();
    check("この日の薬剤が入る", [await a.page.getByLabel("薬剤名").inputValue(), await a.page.getByLabel("希釈倍率(倍)").inputValue()], ["見本剤A", "8"]);
    check("同じと分かる", (await main()).includes("の薬剤と同じです"), true);
    check("1つだけなら外せない", await a.btn("薬剤1を外す").count(), 0);
    check("薬剤名の候補", await a.page.getByLabel("薬剤名").evaluate(el => [...el.list.options].map(o => o.value)), ["見本剤A", "見本剤B"]);
    const total = a.page.getByLabel("総量(L)");
    await total.fill("");
    await total.pressSequentially("0。8");
    check("0。8 は 0.8", [await total.inputValue(), (await main()).includes("全量0.8L")], ["0.8", true]);
    await total.fill("１０");

    // 薬剤を4つにして、「外す」を素早く2回押す
    for (const pick of ["見本剤B", null, null]) {
      await a.btn("薬剤を追加").click();
      if (pick) await a.page.locator("dialog[open] .ax-pick", { hasText: pick }).click(); else await a.btn("手入力で追加").click();
      await a.page.waitForTimeout(500);
    }
    check("登録薬剤から足した薬剤", await a.page.getByLabel("薬剤名").nth(1).inputValue(), "見本剤B");
    const off = a.btn("薬剤2を外す");
    await off.scrollIntoViewIfNeeded();
    const box = await off.boundingBox();
    for (const wait of [300, 330, 100]) { await a.page.mouse.click(box.x + 20, box.y + 20); await a.page.waitForTimeout(wait); }
    check("続けて3回押しても1つだけ外れる", await a.page.getByLabel("薬剤名").count(), 3);
    await a.btn("薬剤3を外す").click();
    await a.page.waitForTimeout(700);
    await a.page.getByLabel("薬剤名").nth(1).fill("見本顆粒水和剤");
    await a.page.getByLabel("希釈倍率(倍)").nth(1).fill("16");
    check("名前から剤型を決め、g で出す", (await main()).includes("625g"), true);

    // 使用液量の範囲と警告
    for (const [i, lo, hi] of [[0, "0.8", "1.6"], [1, "2", "3"]]) {
      await a.btn("使用液量の範囲を入れる").click();
      await a.page.getByLabel("下限").nth(i).fill(lo);
      await a.page.getByLabel("上限").nth(i).fill(hi);
    }
    check("混用できないと出る", (await main()).includes("1回の散布では混用できません"), true);
    await a.page.getByLabel("下限").nth(1).fill("");
    await a.page.getByLabel("上限").nth(1).fill("");
    check("空にしても欄は閉じない", await a.page.getByLabel("下限").count(), 2);
    await a.page.getByLabel("下限").nth(1).fill("1");
    await a.page.getByLabel("上限").nth(1).fill("1.2");
    check("使える投下量", (await main()).includes("使える投下量1〜1.2L/10a"), true);
    await a.page.getByLabel("希釈倍率(倍)").nth(1).fill("1");
    check("濃すぎると出る", [(await main()).includes("濃すぎます"), (await main()).includes("水—L")], [true, true]);
    check("ラベル優先の注意が出る", (await main()).includes("必ず各薬剤のラベル・メーカーの指示を優先"), true);
    check("calc(指)画面のエラー", a.errors, []);
    await a.close();

    await Promise.all([320, 390, 1024].map(async width => {
      const b = await openApp({ width, storage: dayStorage(FIELDS, { reported: 0 }) });
      check(width + "px 電卓", await audit(b.page), []);
      await b.btn("前回と同じ薬液を読み込む").click();
      await b.seg("面積から出す");
      await b.page.getByLabel("散布面積(a)").fill("1234.5");
      await b.page.getByLabel("10aあたり(L)").fill("100");
      await b.btn("使用液量の範囲を入れる").click();
      await b.page.getByLabel("薬剤名").first().fill("とても長い名前の見本顆粒水和剤とても長い名前");
      check(width + "px 電卓(大きな量と長い名前)", await audit(b.page), []);
      if (process.env.UITEST_SHOTS) await b.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-calc.png") });
      await b.close();
    }));
  },

  // 登録薬剤と、登録番号での検索
  async chem() {
    const DB = [{ n: 90001, nm: "見本剤Ｃフロアブル", u: "fungicide", f: "wp", ig: "見本成分" }, { n: 90002, nm: "見本剤A", u: "fungicide", f: "sc", ig: "別の成分" },
      ...Array.from({ length: 230 }, (_, i) => ({ n: 91000 + i, nm: "多数剤" + i, u: "other", f: "sc", ig: "" }))];
    const list = async a => (await a.read("tankmix:chemmaster")).map(c => c.name);
    await Promise.all([320, 390].map(async width => {
      const a = await openApp({ width, touch: true });
      const shot = n => process.env.UITEST_SHOTS && a.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-" + n + ".png") });
      await a.seg("登録薬剤");
      check(width + "px 登録薬剤", await audit(a.page), []);
      await a.btn("登録番号・名称で探す").click();
      await a.page.getByText("農薬データが取り込まれていません").waitFor();
      check("未取り込みでも出典が出る", await a.page.getByText("出典: 独立行政法人").count(), 1);
      await a.btn("閉じる").click();
      await a.page.evaluate(db => chemDbPutRecord({ data: db, count: db.length, savedAt: "2026-12-01" }).then(resetChemDbCache), DB);
      await a.btn("登録番号・名称で探す").click();
      const q = a.page.getByLabel("登録番号・農薬名・成分名");
      await a.page.getByText("探したい言葉を入れてください").waitFor();
      check("検索の欄にすぐ打てる", await q.evaluate(el => el === document.activeElement), true);
      await q.fill("多数剤");
      check("多いときは200件まで", [await a.page.locator("dialog[open] .ax-list li").count(), await a.page.getByText("200件以上").count()], [200, 1]);
      await q.fill("90001");
      await a.page.waitForTimeout(400);
      check(width + "px 検索", await audit(a.page), []);
      await shot("search");
      await a.btn("見本剤Ｃフロアブルを登録").click();
      check("登録済みに変わる", await a.page.locator("dialog[open] .ax-added").count(), 1);
      await q.fill("見本成分");
      check("成分名は初めは探さない", await a.page.locator("dialog[open] .ax-list li").count(), 0);
      await a.page.getByLabel("成分名", { exact: true }).check();
      check("成分名でも探せる", await a.page.locator("dialog[open] .ax-list li").count(), 1);
      await a.btn("閉じる").click();
      const added = (await a.read("tankmix:chemmaster")).find(c => c.name === "見本剤Ｃフロアブル");
      check("名前に合わせた剤型で登録", added && added.form, "sc");

      await a.btn("手で入れて登録").click();
      await a.page.getByLabel("薬剤名", { exact: true }).fill("見本剤D");
      await a.page.getByLabel("種類").selectOption("insecticide");
      await a.page.getByLabel("総使用回数の上限(回)").fill("２");
      check(width + "px 手で入れる欄", await audit(a.page), []);
      await a.btn("登録する").click();
      const d = (await a.read("tankmix:chemmaster")).find(c => c.name === "見本剤D");
      check("手で登録", [d.use, Number(d.maxUse), await a.page.getByLabel("薬剤名", { exact: true }).inputValue()], ["insecticide", 2, ""]);

      const row = n => a.page.locator(".ax-line", { hasText: n });
      await row("見本剤D").click();
      await a.page.locator("dialog[open]").getByLabel("総使用回数の上限(回)").fill("4");
      await a.page.waitForTimeout(500);
      check(width + "px 編集", await audit(a.page), []);
      await shot("edit");
      await a.btn("保存").click();
      check("編集した上限", Number((await a.read("tankmix:chemmaster")).find(c => c.name === "見本剤D").maxUse), 4);
      await a.page.waitForTimeout(500);
      const before = await list(a);
      for (const answer of ["やめる", "削除する"]) {
        await row("見本剤D").click();
        await a.btn("この薬剤を削除").click();
        await a.btn(answer).click();
        await a.page.waitForTimeout(500);
        check("削除の確認で「" + answer + "」", await list(a), answer === "やめる" ? before : before.filter(n => n !== "見本剤D"));
      }
      check("chem 画面のエラー", a.errors, []);
      await a.close();
    }));

    // 数が多いときの絞り込み。選ぶ画面でも使える
    const many = Array.from({ length: 60 }, (_, i) => ({ name: "薬" + i + "号", use: i % 2 ? "insecticide" : "fungicide", form: "sc" }));
    const b = await openApp({ touch: true, storage: { ...SAMPLE, "tankmix:chemmaster": JSON.stringify(many), "tankmix:calcview": '"chem"' } });
    check("前に開いていた側を覚える", await b.page.getByText("60件").count(), 1);
    await b.page.getByLabel("薬剤名で絞り込む").fill("59");
    check("一覧の絞り込み", await b.page.locator(".ax-line").count(), 1);
    await b.seg("調合電卓");
    await b.btn("薬剤を追加").click();
    await b.page.getByLabel("薬剤名・種類で絞り込む").fill("薬58号");
    check("選ぶ画面の絞り込み", await b.page.locator("dialog[open] .ax-pick").count(), 1);
    await b.page.locator("dialog[open] .ax-pick").click();
    await b.page.waitForTimeout(500);
    await b.btn("薬剤を追加").click();
    check("次に開くと絞り込みは空", await b.page.locator("dialog[open] .ax-pick").count(), 60);
    await b.close();
  },

  // 防除記録。新旧で数字が同じになること、全件の書き出しと印刷、別のチーム
  async records() {
    // 3圃場 × 薬剤2つを、今年の3月1日から1日7件ずつ。見本1号田だけ見本剤A が上限(3回)に届く
    const year = TODAY.slice(0, 4);
    const day = i => new Date(Date.UTC(+year - (TODAY < year + "-03-01" ? 1 : 0), 2, 1 + i)).toISOString().slice(0, 10);
    const works = n => Array.from({ length: n }, (_, i) => {
      const f = FIELDS[i % 3];
      return { id: "ui-r" + i, workDate: day(Math.floor(i / 7)), reportDate: day(Math.floor(i / 7)), fieldId: f.id, snapshot: { name: f.name, crop: f.crop, areaA: f.areaA },
        chems: [{ ...CHEMS[i % 2], ratio: "8", ml: 542 }], sprayedL: 4.3, totalL: 4.3, waterMl: 3762, done: true, reported: true, reportMemo: i === 0 ? "見本の備考" : "", by: "見本", synced: true, reportSynced: true };
    });
    const store = (n, more) => ({ ...SAMPLE, "tankmix:works": JSON.stringify(works(n)), "tankmix:recorder": "見本", "tankmix:seasonstart": day(0), "tankmix:teamcode": "見本チーム", ...more });
    const open = async o => { const a = await openApp(o); await a.tab("防除記録"); return a; };
    // 印刷と書き出しは、実際には出さずに中身を受け取る
    const hook = a => a.page.evaluate(() => {
      window.print = () => { window.printed = [...document.querySelectorAll(".print-only")].filter(x => !x.parentElement.closest(".print-only")).map(x => x.innerText || x.textContent).join("\n"); window.printedRows = document.querySelectorAll(".print-only .rec-table tbody tr").length; };
      const make = URL.createObjectURL; URL.createObjectURL = b => { window.blob = b; return make(b); };
    });

    // 新旧で同じ数字(8件: 1号田3件、2号田3件、3号田2件)
    const got = {};
    await Promise.all(["new", "old"].map(async ui => {
      const a = await open({ storage: store(8, { "tankmix:workui": ui }) });
      const text = async () => (await a.page.locator("main").innerText()).replace(/\s+/g, "");
      if (ui === "new") await a.btn(/薬剤ごとの使用量/).click();
      const t1 = await text();
      check(ui + " 合計", ["503.46a", "34.4L", "2.15L"].filter(x => !t1.includes(x)), []);
      await hook(a);
      await a.btn("CSV").click();
      got[ui] = await a.page.evaluate(() => window.blob.text());
      check(ui + " records 画面のエラー", a.errors, []);
      await a.close();
    }));
    check("CSV は新旧で同じ", got.new, got.old);
    check("CSV は8件", got.new.trim().split("\n").length, 9);

    // 1,000件。もっと見る、圃場の履歴、印刷
    const a = await open({ touch: true, storage: store(1000) });
    const main = async () => (await a.page.locator("main").innerText()).replace(/\s+/g, "");
    await hook(a);
    check("はじめは100件", await a.page.locator(".ax-rec").count(), 100);
    // 1日7件で、最後の日(6件)から数えて100件目は日付の途中になる
    check("途中で切れた日も、その日の件数を出す", (await a.page.locator(".ax-day h3").last().innerText()).includes("7件"), true);
    await a.btn(/もっと見る/).click();
    check("もっと見る", await a.page.locator(".ax-rec").count(), 200);
    check("ふだんは印刷用の表を描かない", await a.page.locator(".print-only .rec-table").count(), 0);
    await a.btn("印刷").click();
    check("印刷は全件と合計", await a.page.evaluate(() => [window.printedRows, window.printed.includes("防除記録"), window.printed.includes("散布回数")]), [1000, true, true]);
    await a.page.emulateMedia({ media: "print" });
    check("紙には新しい画面のボタンが出ない", [await a.page.locator(".ax:visible, .axh:visible, .axt:visible").count(), await a.page.locator(".print-only .rec-table").isVisible()], [0, true]);
    await a.page.emulateMedia({ media: "screen" });
    await a.btn(/^絞り込み/).click();
    const t0 = Date.now();
    await a.page.getByLabel("薬剤名で探す").fill("見本剤B");
    await a.btn("500件を見る").click();
    const ms = Date.now() - t0;
    check("1,000件の絞り込みが2秒未満(" + ms + "ms)", ms < 2000, true);
    check("閉じていても条件が見える", (await a.btn(/^絞り込み/).innerText()).includes("見本剤B"), true);
    check("絞り込むと印刷用の表を片付ける", await a.page.locator(".print-only .rec-table").count(), 0);
    await a.page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    check("ブラウザのメニューから印刷しても全件", await a.page.locator(".print-only .rec-table tbody tr").count(), 500);
    await a.btn(/^絞り込み/).click();
    await a.btn("条件を戻す").click();
    await a.btn("1000件を見る").click();
    check("records(1000件)画面のエラー", a.errors, []);
    await a.close();

    // 圃場の履歴と上限
    const b = await open({ touch: true, storage: store(18) });
    const texts = async () => (await b.page.locator("main").innerText()).replace(/\s+/g, "");
    const name = b.btn("見本1号田の履歴を見る");
    await name.scrollIntoViewIfNeeded();
    const box = await name.boundingBox();
    for (const wait of [200, 200]) { await b.page.mouse.click(box.x + 20, box.y + 20); await b.page.waitForTimeout(wait); }
    check("素早く2回押しても履歴のまま", (await texts()).includes("見本1号田の散布履歴"), true);
    check("先頭から出る", await b.page.locator("main").evaluate(el => el.scrollTop), 0);
    check("上限に達した薬剤が赤", await b.page.locator(".ax-table tr.over td:first-child").allInnerTexts(), ["見本剤A", "見本剤B"]);
    check("上限を並べる", (await texts()).includes("3回/上限3回"), true);
    await b.page.waitForTimeout(700);
    await b.btn("全圃場に戻す").click();
    check("全圃場に戻る", await b.page.locator(".ax-rec").count(), 18);
    await b.btn(/^絞り込み/).click();
    await b.page.getByLabel("期間").selectOption("custom");
    await b.page.getByLabel("開始日").fill(day(1));
    await b.page.getByLabel("終了日").fill(day(1));
    check("期間を指定", await b.page.locator(".ax-rec").count(), 7);
    await b.btn("条件を戻す").click();

    // 別のチーム。通信はせず、読み込みの結果だけを差し替える
    await b.page.evaluate(w => {
      window.reply = { error: "通信できませんでした" };
      const real = window.RecordsTab;
      window.RecordsTab = p => real({ ...p, loadTeamRecords: () => new Promise(ok => { window.finish = () => ok(window.reply); }) });
      window.other = w;
    }, works(2).map(w => ({ ...w, snapshot: { name: "よその田", crop: "麦", areaA: 10 } })));
    await b.tab("作業予定");
    await b.tab("防除記録");
    await b.btn(/^絞り込み/).click();
    await b.page.getByLabel(/^チーム/).selectOption("__new");
    await b.page.getByRole("textbox", { name: "チームコード" }).fill("よそのチーム");
    await b.page.getByRole("textbox", { name: "チームコード" }).press("Enter");
    await b.btn(/^絞り込み/).click();
    check("閉じていても読み込み中と分かる", (await texts()).includes("「よそのチーム」の記録を読み込み中です"), true);
    await b.page.evaluate(() => window.finish());
    await b.page.getByText("記録を読み込めませんでした").waitFor();
    check("失敗の理由が出る", (await texts()).includes("通信できませんでした"), true);
    await b.btn("再読み込み").click();
    await b.page.evaluate(() => { window.reply = { works: window.other }; window.finish(); });
    await b.page.getByText(/「よそのチーム」の記録 2件\(\d\d:\d\d 読み込み\)/).waitFor();
    check("送ったときの圃場名で出す", (await texts()).includes("よその田"), true);
    check("端末の記録は増えない", (await b.read("tankmix:works")).length, 18);
    check("読んだチームを覚える", await b.read("tankmix:recordteams"), ["よそのチーム"]);
    check("records 画面のエラー", b.errors, []);
    check("records Supabase へ通信していない(記録)", (await b.read("tankmix:works")).every(w => w.synced), true);
    await b.close();

    // 紙。画面の高さで切れて1ページ目しか出ない不具合があった(v9.65 まで)。作業タブと、新旧の両方で確かめる
    await Promise.all([["new", "防除記録"], ["old", "防除記録"], ["new", "作業予定"], ["old", "作業予定"]].map(async ([ui, tab]) => {
      const d = await openApp({ storage: { ...store(60, { "tankmix:workui": ui }), "tankmix:works": JSON.stringify(works(60).map(w => ({ ...w, workDate: TODAY, reportDate: TODAY }))) } });
      await d.tab(tab);
      await d.page.evaluate(() => { window.print = () => {}; });
      if (tab === "防除記録") await d.btn("印刷").click();
      await d.page.waitForTimeout(300);
      await d.page.emulateMedia({ media: "print" });
      await d.page.setViewportSize({ width: 718, height: 1000 }); // A4縦から余白10mmずつを引いた幅
      const got = await d.page.evaluate(() => {
        const rows = [...document.querySelectorAll(".rec-table tbody tr, #print-area .print-only > div")].filter(x => x.checkVisibility() && x.innerText.includes("号田"));
        const clip = [...document.querySelectorAll("html, body, .app-shell, main")].filter(x => getComputedStyle(x).overflowY !== "visible" || x.getBoundingClientRect().bottom + 1 < rows[rows.length - 1].getBoundingClientRect().bottom).length;
        return [rows.length, clip, rows.filter(x => x.getBoundingClientRect().right > innerWidth + 1).length];
      });
      check(ui + " " + tab + "の紙に60件すべて載り、切れず、右にはみ出さない", got, [60, 0, 0]);
      const pdf = await d.page.pdf({ format: "A4", margin: { top: "10mm", bottom: "10mm", left: "10mm", right: "10mm" } });
      check(ui + " " + tab + "の紙が2ページ以上", (pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length > 1, true);
      await d.close();
    }));

    // 点検で見つかったこと。新旧どちらの画面でも同じに動くことを確かめる
    await Promise.all(["new", "old"].map(async ui => {
      const g = await open({ storage: store(6, { "tankmix:workui": ui, "tankmix:recordteams": JSON.stringify(["甲", "乙"]) }) });
      const text = async () => (await g.page.locator("main").innerText()).replace(/\s+/g, "");
      await hook(g);
      const rows = () => g.page.evaluate(() => [...document.querySelectorAll(".rec-table tbody tr")].length);
      if (ui === "new") {
        await g.btn("印刷").click();
        await g.page.evaluate(() => window.dispatchEvent(new Event("offline")));
        await g.page.waitForTimeout(300);
        check("描き直しがあっても印刷用の表が残る(紙が白紙にならない)", await rows(), 6);
      }
      await g.page.evaluate(w => {
        window.done = {};
        const real = window.RecordsTab;
        window.RecordsTab = p => real({ ...p, loadTeamRecords: t => new Promise(ok => { window.done[t] = err => ok(err ? { error: "通信できませんでした" } : { works: w.map(x => ({ ...x, snapshot: { ...x.snapshot, name: t + "の田" } })) }); }) });
      }, works(3));
      await g.tab("作業予定");
      await g.tab("防除記録");
      if (ui === "new") await g.btn(/^絞り込み/).click();
      const team = g.page.locator("main select").first();
      await team.selectOption("甲");
      await team.selectOption("乙");
      await g.page.evaluate(() => window.done["甲"]());
      await g.page.waitForTimeout(150);
      check(ui + " 先に返った別チームの記録を出さない", (await text()).includes("甲の田"), false);
      await g.page.evaluate(() => window.done["乙"]());
      await g.page.getByText("乙の田").last().waitFor({ state: "attached" });
      // 圃場を選んでからチームを替えると、圃場の条件は外れる
      const field = ui === "new" ? g.page.getByLabel("圃場") : g.page.locator("main select").nth(1);
      await field.selectOption({ index: 1 });
      await team.selectOption("甲");
      await g.page.waitForTimeout(100);
      check(ui + " チームを替えると圃場の条件が外れる", (await text()).includes("の散布履歴"), false);
      await g.page.evaluate(() => window.done["甲"](true));
      await g.page.getByText("通信できませんでした").first().waitFor();
      await team.selectOption("");
      await g.page.waitForTimeout(100);
      check(ui + " この端末の記録に戻る", (await text()).includes("見本1号田"), true);
      await team.selectOption("__new");
      await g.btn("CSV").click();
      if (ui === "new") await g.btn("印刷").click();
      check(ui + " 紙に内部の名前(__new)を出さない", await g.page.evaluate(() => document.querySelector("main").textContent.includes("チーム: __new")), false);
      check(ui + " 点検分 画面のエラー", g.errors, []);
      await g.close();
    }));

    // 広い画面でも、圃場名を押したら先頭から。長い薬剤名でも回数と量は折れない
    const h = await open({ width: 1024, storage: store(200) });
    await h.page.locator(".rec-table tbody tr button").nth(60).click();
    check("広い画面でも先頭から", await h.page.locator("main").evaluate(el => el.scrollTop), 0);
    await h.close();
    const k = await open({ width: 320, touch: true, storage: { ...store(0), "tankmix:works": JSON.stringify(works(66).map(w => ({ ...w, chems: [{ ...w.chems[0], name: "とても長い名前の見本フロアブル顆粒水和剤" }] }))) } });
    await k.btn(/薬剤ごとの使用量/).click();
    check("回数と使用量が途中で折れない", await k.page.locator(".ax-table td:not(:first-child)").evaluateAll(x => x.filter(c => c.getBoundingClientRect().height > 60 && getComputedStyle(c).whiteSpace !== "nowrap").length), 0);
    check("長い薬剤名ではみ出さない", await audit(k.page), []);
    await k.btn(/^絞り込み/).click();
    await k.page.getByLabel("薬剤名で探す").fill("無い薬剤");
    await k.page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    check("0件の紙には、記録が無いことを書く", await k.page.evaluate(() => [...document.querySelectorAll(".print-only")].some(x => x.textContent.includes("この条件に合う記録はありません"))), true);
    await k.btn("条件を戻す").click();
    await k.btn("66件を見る").press("Enter");
    check("絞り込みを閉じても、キーボードの位置が残る", await k.page.evaluate(() => document.activeElement.textContent.startsWith("絞り込み")), true);
    await k.close();

    // 幅と、押せる部分の大きさ
    await Promise.all([320, 390, 768, 1024].map(async width => {
      const c = await open({ width, touch: width < 800, storage: store(200) });
      const shot = n => process.env.UITEST_SHOTS && c.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-" + n + ".png") });
      check(width + "px 広い画面だけ表", [await c.page.locator(".ax .rec-table").count(), await c.page.locator(".ax-rec").count()], width < 800 ? [0, 100] : [1, 0]);
      check(width + "px 防除記録", await audit(c.page), []);
      await shot("rec");
      await c.btn(/^絞り込み/).click();
      await c.page.getByLabel("期間").selectOption("custom");
      await c.page.getByLabel("圃場").selectOption({ label: "見本2号田" });
      check(width + "px 絞り込みと履歴", await audit(c.page), []);
      await shot("rec-filter");
      await c.close();
    }));

    const e = await open({ storage: SAMPLE });
    check("記録が無いとき", [(await e.page.locator("main").innerText()).includes("散布済の記録はまだありません"), await e.btn("CSV").isDisabled(), await e.btn("印刷").isDisabled()], [true, true, true]);
    await e.close();
  },

  // 設定。新旧で、説明文・項目・保存される内容が同じこと。消す操作は確かめてから
  async settings() {
    const store = ui => ({ ...SAMPLE, "tankmix:workui": ui, "tankmix:settingsadv": "on", "tankmix:teamcode": "見本チーム-abc123", "tankmix:recorder": "見本", "tankmix:seasonstart": "2026-04-01",
      "tankmix:gmapkey": "UITEST-KEY-1", "tankmix:crops": JSON.stringify(["水稲", "麦"]), "tankmix:excluded": JSON.stringify(["ui-f1", "ui-none"]), "tankmix:progressdiff": JSON.stringify({ ver: "v9", runs: 3, diffs: 0 }) });
    const TITLES = [/^共有とチーム/, /^同期と送り直し/, /^表示単位/, /^作物マスタ/, /^散布タンク/, /^農薬の使用回数/, /^農薬データ/, /^この端末で外した圃場/, /^地図タブの設定/, /^アプリの更新/, /^データ管理/, /^使い方ガイド/, /^バージョン履歴/, /^画面の新旧/];
    const openAll = async a => { for (const t of TITLES) await a.btn(t).click(); };
    const flat = t => t.replace(/[\s🔁📋🚦💾🔄🗑⬇✓☁🚫\uFE0F]/gu, "");
    const got = {};
    await Promise.all(["new", "old"].map(async ui => {
      const a = await openApp({ touch: true, storage: store(ui) });
      const native = [];
      a.page.on("dialog", d => { native.push(d.message()); d.dismiss().catch(() => {}); });
      await a.tab("設定");
      check(ui + " 閉じているときAPIキーが画面に無い", (await a.page.locator("main").innerHTML()).includes("UITEST-KEY-1"), false);
      const heads = await a.page.locator("main button").evaluateAll(x => x.map(b => b.textContent));
      check(ui + " 見出しがそろっている", TITLES.filter(t => !heads.some(h => t.test(h))).length, 0);
      await openAll(a);
      check(ui + " APIキーは伏せてある", await a.page.locator('input[type="password"]').inputValue(), "UITEST-KEY-1");
      // 以前の画面の文章を1つずつ集め、新しい画面にもあるか見る
      got[ui] = { text: flat(await a.page.locator("main").evaluate(m => m.textContent)), notes: await a.page.locator("main").evaluate(m => [...m.querySelectorAll("p, li, summary, div:not(:has(*))")].map(x => x.textContent)) };

      // 同じ操作をして、保存される内容を比べる
      await a.page.getByLabel("記録者名").fill("見本 花子");
      await a.page.getByLabel(/^チームコード/).fill("べつのチーム-xyz789");
      got[ui].warn = flat(await a.page.locator("main").evaluate(m => m.textContent)).includes("「見本チーム-abc123」から変えています");
      await a.page.getByLabel(/^自動取得の間隔/).selectOption("60");
      await a.page.getByLabel("面積の単位").selectOption("tan");
      await a.page.getByLabel("薬量・液量の単位").selectOption({ index: 1 });
      await a.page.getByPlaceholder(/作物名を追加|キャベツ/).fill("大豆");
      await a.btn("追加").click();
      await a.page.getByLabel("タンク容量(L)").fill("300");
      await a.page.getByLabel("作期の開始日").fill("2026-05-01");
      await a.page.locator('input[type="password"]').fill(" UITEST-KEY-2 ");
      await a.btn(/キーを保存/).click();
      await a.page.getByPlaceholder("例: 8f3a1b2c4d5e6f70").fill("map-1");
      await a.btn(/マップIDを保存/).click();
      await a.page.getByText(ui === "new" ? "Google" : "Google マップ", { exact: true }).last().click();
      await a.page.locator("main").getByRole("button", { name: ui === "new" ? "見本1号田を戻す" : "戻す", exact: true }).first().click();
      await a.btn("詳しい設定を隠す").click();
      check(ui + " 詳しい設定が隠れる", await a.btn(/^散布タンク/).count(), 0);
      got[ui].saved = await a.page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => /crops|unit|recorder|teamcode|pullsec|tankcap|season|gmap|mapid|mapengine|excluded|settingsadv/i.test(k)).sort().map(k => [k, localStorage.getItem(k)])));
      check(ui + " settings 画面のエラー", a.errors, []);
      if (ui === "new") check("ブラウザ標準の確認を出さない", native, []);
      await a.close();
    }));
    check("以前の画面の説明文がすべてある", got.old.notes.map(flat).filter(t => t && !got.new.text.includes(t)), []);
    check("説明文を集められている", got.old.notes.length > 25, true);
    check("チームを変えたときの注意", [got.new.warn, got.old.warn], [true, true]);
    check("保存される内容が新旧で同じ", got.new.saved, got.old.saved);
    check("保存した値", [got.new.saved["tankmix:gmapkey"], got.new.saved["tankmix:tankcap"], got.new.saved["tankmix:excluded"], got.new.saved["tankmix:crops"]], ["UITEST-KEY-2", "300", '["ui-none"]', '["水稲","麦","大豆"]']);

    // 確認の画面。「やめる」で何も変わらず、進めると実行する
    const b = await openApp({ touch: true, storage: store("new") });
    const native = [];
    b.page.on("dialog", d => { native.push(d.message()); d.dismiss().catch(() => {}); });
    await b.tab("設定");
    const dump = () => b.page.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    const ask = b.page.locator('dialog[role="alertdialog"][open]');
    for (const [head, button, words, go] of [
      [/^作物マスタ/, "水稲を削除", "登録済みの圃場", "削除する"],
      [/^この端末で外した圃場/, "すべて一覧に戻す", "2件", "一覧に戻す"],
      [/^アプリの更新/, "最新版に更新する", "消えません", "更新する"]
    ]) {
      await b.btn(head).click();
      const before = await dump();
      await b.btn(button).click();
      await ask.waitFor();
      check(button + " 確認の文", (await ask.innerText()).includes(words), true);
      await b.page.waitForTimeout(350);
      check(button + " 確認の大きさ", await audit(b.page), []);
      await ask.getByRole("button", { name: "やめる" }).click();
      await ask.waitFor({ state: "detached" }).catch(() => {});
      await b.page.waitForTimeout(300);
      check(button + " やめると変わらない", await dump(), before);
      await b.page.waitForTimeout(400);
      await b.btn(button).click();
      await ask.waitFor();
      await b.page.waitForTimeout(650); // 開いた直後は受けない
      if (go === "更新する") await Promise.all([b.page.waitForNavigation(), ask.getByRole("button", { name: go }).click()]);
      else { await ask.getByRole("button", { name: go }).click(); await b.page.waitForTimeout(700); }
    }
    check("作物の削除・圃場を戻す", [await b.read("tankmix:crops"), await b.read("tankmix:excluded")], [["麦"], []]);
    check("更新しても記録と設定が残る", [(await b.read("tankmix:fields")).length, await b.page.evaluate(() => localStorage.getItem("tankmix:gmapkey"))], [3, "UITEST-KEY-1"]);

    // 全消去。「消去」と入れるまで押せない
    await b.tab("設定");
    await b.btn(/^データ管理/).click();
    const before = await dump();
    const sheet = b.page.locator("dialog[open]");
    const erase = sheet.getByRole("button", { name: "すべて消去する" });
    await b.btn("この端末のデータをすべて消去").click();
    await sheet.waitFor();
    const eraseText = await sheet.innerText();
    check("全消去の注意の文", ["APIキー", "Supabase", "取り消せません"].filter(w => !eraseText.includes(w)), []);
    check("はじめは押せない", await erase.isDisabled(), true);
    await sheet.getByRole("textbox").fill("削除");
    check("違う言葉では押せない", await erase.isDisabled(), true);
    await b.page.waitForTimeout(400);
    check("全消去の画面の大きさ", await audit(b.page), []);
    await sheet.getByRole("button", { name: "やめる" }).click();
    await b.page.waitForTimeout(400);
    check("やめると何も消えない", await dump(), before);
    await b.btn("この端末のデータをすべて消去").click();
    check("前に入れた言葉は残らない", await sheet.getByRole("textbox").inputValue(), "");
    await sheet.getByRole("textbox").fill(" 消去 ");
    await Promise.all([b.page.waitForNavigation(), erase.click()]);
    check("すべて消える", await b.page.evaluate(() => [localStorage.getItem("tankmix:fields"), localStorage.getItem("tankmix:gmapkey"), localStorage.getItem("tankmix:crops")].filter(x => x && x !== "[]")), []);
    check("消去・更新でブラウザ標準の確認を出さない", native, []);
    check("settings(確認)画面のエラー", b.errors, []);
    await b.close();

    // 素早い2回押し。読む前に実行されないこと、閉じたあとの2回目が後ろのボタンに当たらないこと
    const g = await openApp({ storage: { ...store("new"), "tankmix:teamcode": "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJ" }, width: 320 });
    await g.tab("設定");
    check("長いチームコードでも見出しの矢印が見える", await g.page.locator(".ax-chev").evaluateAll(x => x.every(c => c.getBoundingClientRect().right <= innerWidth)), true);
    check("共有の入切の説明", await (async () => { await g.btn(/^共有とチーム/).click(); return (await g.page.locator("main").innerText()).includes("画面右上の表示からも切り替えられます"); })(), true);
    await g.btn(/^作物マスタ/).click();
    await g.page.getByLabel("作物名を追加").fill("大豆");
    await g.btn(/^画面の新旧/).click();
    await g.page.getByLabel("使う画面").selectOption("old");
    check("入力途中の作物名が残る", await g.page.getByPlaceholder(/キャベツ/).inputValue(), "大豆");
    await g.page.locator("select", { has: g.page.locator('option[value="old"]') }).selectOption("new");
    await g.btn(/^この端末で外した圃場/).click();
    const dlg = g.page.locator('dialog[role="alertdialog"][open]');
    await g.btn("すべて一覧に戻す").click();
    await dlg.waitFor();
    await dlg.getByRole("button", { name: "一覧に戻す" }).evaluate(b => b.click());
    check("開いた直後の押下では実行しない", [await g.read("tankmix:excluded"), await dlg.count()], [["ui-f1", "ui-none"], 1]);
    await g.page.waitForTimeout(700);
    const no = await dlg.getByRole("button", { name: "やめる" }).boundingBox();
    // 「やめる」の真下に、後ろの「戻す」が来るように置く
    await g.page.evaluate(([x, y]) => { const b = document.querySelector('[aria-label="見本1号田を戻す"]'); Object.assign(b.style, { position: "fixed", left: x - 30 + "px", top: y - 24 + "px", zIndex: 9 }); }, [no.x + no.width / 2, no.y + no.height / 2]);
    for (const wait of [250, 100]) { await g.page.mouse.click(no.x + no.width / 2, no.y + no.height / 2); await g.page.waitForTimeout(wait); }
    check("「やめる」の2回目が後ろのボタンに当たらない", [await g.read("tankmix:excluded"), await dlg.count()], [["ui-f1", "ui-none"], 0]);
    await g.page.waitForTimeout(600);
    await g.page.mouse.click(no.x + no.width / 2, no.y + no.height / 2);
    check("時間がたてば押せる", await g.read("tankmix:excluded"), ["ui-none"]);
    check("settings(2回押し)画面のエラー", g.errors, []);
    await g.close();

    // 農薬データ。取り込み中の進み具合と、削除の確認
    const c = await openApp({ storage: store("new") });
    await c.page.evaluate(() => {
      window.calls = [];
      const real = window.SettingsTab;
      window.SettingsTab = p => real({ ...p, chemDbInfo: { count: 6275, savedAt: "2026-08-23" }, chemDbBusy: !!window.busy, chemDbProgress: "3/5 パート", deleteChemDb: o => window.calls.push(o && o.asked), importChemDb: () => window.calls.push("import") });
    });
    await c.tab("設定");
    check("閉じていても取り込みの状態が見える", (await c.btn(/^農薬データ/).innerText()).includes("6,275件・2026-08-23 取り込み"), true);
    await c.btn(/^農薬データ/).click();
    await c.btn("農薬データを取り込む").click();
    await c.btn("取り込んだデータを削除").click();
    await c.page.waitForTimeout(700);
    await c.page.locator('dialog[role="alertdialog"][open]').getByRole("button", { name: "削除する" }).click();
    check("取り込みと削除を呼ぶ", await c.page.evaluate(() => window.calls), ["import", true]);
    await c.page.evaluate(() => { window.busy = true; });
    await c.btn(/^表示単位/).click();
    check("取り込み中の進み具合", [await c.btn(/^取り込み中… 3\/5 パート/).isDisabled(), await c.btn("取り込んだデータを削除").isDisabled()], [true, true]);
    await c.close();

    // 幅と、押せる部分の大きさ
    await Promise.all([320, 390, 1024].map(async width => {
      const d = await openApp({ width, touch: width < 800, storage: store("new") });
      await d.tab("設定");
      const shot = n => process.env.UITEST_SHOTS && d.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-" + n + ".png") });
      check(width + "px 設定 画面のエラー", d.errors, []);
      check(width + "px 設定", await audit(d.page), []);
      await shot("set");
      await openAll(d);
      check(width + "px 設定をすべて開く", await audit(d.page), []);
      await d.page.setViewportSize({ width, height: 5200 });
      await shot("set-all");
      await d.close();
    }));
  },

  // 5つのタブで主な操作を1回ずつ
  async tabs() {
    const a = await openApp();
    await a.tab("薬剤登録");
    await a.page.getByLabel("総量(L)").fill("20");
    check("調合電卓の総量", await a.page.getByLabel("総量(L)").inputValue(), "20");
    await a.seg("登録薬剤");
    check("登録薬剤が並ぶ", await a.page.getByText("見本剤A").first().isVisible(), true);
    await a.tab("圃場登録");
    await a.page.locator(".leaflet-container").first().waitFor();
    await a.seg("圃場一覧");
    await a.page.getByText("見本地区", { exact: false }).locator("visible=true").first().click();
    await a.page.locator(":text(\"見本1号田\"):visible").first().waitFor();
    await a.tab("防除記録");
    await a.btn(/^絞り込み/).click();
    await a.page.getByLabel("期間").selectOption("all");
    check("防除記録が開く", await a.page.getByText("全期間").first().isVisible(), true);
    await a.tab("設定");
    await a.btn("表示単位").click();
    await a.page.getByLabel("面積の単位").selectOption("tan");
    check("面積の単位を覚える", await a.page.evaluate(() => localStorage.getItem("tankmix:areaunit")), "tan");
    await a.tab("作業予定");
    check("単位が作業タブに反映", await a.page.getByText("5.43 反").first().isVisible(), true);
    check("tabs 画面のエラー", a.errors, []);
    await a.close();
  },

  // 圃場登録(地図)。新旧で同じ操作をして、同じ圃場が登録されること
  async map() {
    const results = {};
    // 保存するときと同じ桁に丸めた形。形を変えずに保存したかどうかは、座標の一致で決まる
    const rounded = FIELDS.map(f => ({ ...f, polygon: f.polygon.map(q => q.map(n => +n.toFixed(6))) }));
    const mapBox = a => a.page.locator("[data-map-box]:visible").boundingBox();
    const tap = async (a, x, y) => { const b = await mapBox(a); await a.page.mouse.click(b.x + b.width * x, b.y + b.height * y); await a.page.waitForTimeout(450); };
    const strip = f => { const { id, updatedAt, ...r } = f; return r; };
    await Promise.all([["new", false], ["old", false], ["new", true]].map(async ([ui, touch]) => {
      const isNew = ui === "new", L = ui + (touch ? "(指)" : "");
      const a = await openApp({ touch, storage: { ...SAMPLE, "tankmix:fields": JSON.stringify(rounded), "tankmix:workui": ui } });
      await a.tab("圃場登録");
      await a.page.locator(".leaflet-container").waitFor();
      await a.page.waitForTimeout(500);
      const field = (n, t) => isNew ? a.page.getByLabel(n + (n === "圃場名" ? "(必須)" : "(任意)")).fill(t) : a.page.getByPlaceholder(n === "圃場名" ? "圃場名 ※必須" : n === "作物" ? "作物名(任意)" : "地区(任意)").fill(t);
      const corners = () => a.page.locator(".vtx").count();
      // 登録済みの圃場を開いて、形を変えずに名前だけ変える。登録した面積は残る
      await a.page.waitForTimeout(500);
      const open1 = async () => { const b = await a.page.locator(".field-label", { hasText: "見本1号田" }).boundingBox(); await a.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await a.page.waitForTimeout(300); };
      await open1();
      check(L + " 名前が入っている", await (isNew ? a.page.getByLabel("圃場名(必須)") : a.page.getByPlaceholder("圃場名 ※必須")).inputValue(), "見本1号田");
      if (isNew) {
        await a.btn("やめる").click();
        check(L + " 触っていなければ尋ねずにやめる", [await a.page.locator("dialog[open]").count(), await corners()], [0, 0]);
        await a.page.waitForTimeout(700);
        await open1();
      }
      await field("圃場名", "見本1号田 東");
      await a.btn(/^この圃場を保存/).click();
      const f1 = (await a.read("tankmix:fields")).find(f => f.id === "ui-f1");
      check(L + " 形を変えなければ面積が残る", [f1.name, f1.areaA], ["見本1号田 東", 54.29]);
      await a.page.waitForTimeout(700);
      await a.btn(/圃場を囲む/).click();
      await a.page.waitForTimeout(400);
      for (const [x, y] of [[.3, .35], [.6, .35], [.6, .7], [.3, .7], [.2, .5]]) await tap(a, x, y);
      check(L + " 角が5つ", await corners(), 5);
      await a.btn(/1つ戻す/).click();
      check(L + " 1つ戻す", await corners(), 4);
      if (isNew) await a.seg("動かす"); else await a.btn(/頂点を追加:ON/).click();
      await tap(a, .45, .85);
      check(L + " 動かすの間は増えない", await corners(), 4);
      // 角を動かしている途中も面積が変わる
      const area = () => a.page.evaluate(() => { const el = [...document.querySelectorAll("main *")].find(e => /^(B|STRONG)$/.test(e.tagName) && /面積/.test(e.parentElement.textContent) && e.checkVisibility()); return parseFloat(el.textContent.replace(/,/g, "")); });
      if (!touch) {
        await a.page.locator(".vtx").nth(0).scrollIntoViewIfNeeded();
        const c = await a.page.locator(".vtx").nth(2).boundingBox(), before = await area();
        await a.page.mouse.move(c.x + 8, c.y + 8); await a.page.mouse.down(); await a.page.mouse.move(c.x + 28, c.y + 18, { steps: 4 }); await a.page.waitForTimeout(80);
        check(L + " 動かしている途中も面積が増える", await area() > before, true);
        await a.page.mouse.up();
        await a.page.waitForTimeout(100);
      }
      if (isNew) await a.seg("消す"); else await a.btn(/頂点を消す:OFF/).click();
      await a.page.locator(".vtx").nth(3).click();
      check(L + " 消す", await corners(), 3);
      await a.btn(/1つ戻す/).click();
      await field("圃場名", " 見本新田 "); await field("作物", "大豆"); await field("地区", "見本地区");
      await a.btn(/^この圃場を登録/).click();
      const made = (await a.read("tankmix:fields")).find(f => f.name === "見本新田");
      check(L + " 登録した形", [made && made.polygon.length, made && made.areaA > 0, (await a.read("tankmix:crops") || []).includes("大豆")], [4, true, true]);
      results[L] = strip(made);

      await a.btn(/現在地/).click();
      await a.page.locator(".leaflet-tooltip", { hasText: "現在地" }).waitFor();
      await a.btn(isNew ? "地図表示に替える" : /地図表示/).click();
      check(L + " 地図表示", await a.page.locator('img[src*="/std/"]').count() > 0, true);
      check(L + " Supabase へ通信していない", supabaseOf(a.outside), []);
      check(L + " map 画面のエラー", a.errors, []);
      await a.close();
    }));
    // 画面の配置が違うので座標は比べない。登録される項目と値をそろえて比べる
    const shape = r => Object.keys(r).sort().map(k => k + ":" + (["polygon", "center", "areaA"].includes(k) ? typeof r[k] : r[k]));
    check("新旧で登録される項目が同じ", shape(results["new"]), shape(results["old"]));
  },

  // 全画面と、やめる・打ち直すの確認、画面の新旧の切り替え、エラー
  async mapfull() {
    const tap = async (a, x, y) => { const b = await a.page.locator("[data-map-box]:visible").boundingBox(); await a.page.mouse.click(b.x + b.width * x, b.y + b.height * y); await a.page.waitForTimeout(420); };
    const start = async o => { const a = await openApp(o); await a.tab("圃場登録"); await a.page.locator(".leaflet-container").waitFor(); await a.page.waitForTimeout(400); return a; };
    const corners = a => a.page.locator(".vtx").count();
    const tri = async a => { for (const [x, y] of [[.3, .3], [.6, .3], [.6, .6]]) await tap(a, x, y); };
    const dlg = a => a.page.locator('dialog[role="alertdialog"][open]');
    const answer = async (a, name) => { await dlg(a).waitFor(); await a.page.waitForTimeout(650); await dlg(a).getByRole("button", { name }).click(); await a.page.waitForTimeout(700); };
    await Promise.all([async () => {
      const a = await start({ touch: true });
      await a.btn("地図を全画面で見る").click();
      check("全画面では下のタブを隠す", await a.page.locator(".app-tabbar").isVisible(), false);
      await a.btn("圃場を囲む").click();
      await a.page.waitForTimeout(500);
      await tri(a);
      const label = "名前を入れて登録へ";
      const inView = await a.page.getByRole("button", { name: label }).evaluate(b => { const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest("button") === b; });
      check("全画面で下のボタンが見えて押せる", inView, true);
      check("全画面の大きさ", await audit(a.page, ".axm-draw"), []);
      if (process.env.UITEST_SHOTS) await a.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, "map-full.png") });
      await a.btn("打ち直す").click(); await answer(a, "やめる");
      check("打ち直すを「やめる」と残る", await corners(a), 3);
      await a.btn("打ち直す").click(); await answer(a, "すべて消す");
      check("打ち直す", await corners(a), 0);
      await tri(a);
      await a.page.getByRole("button", { name: "やめる", exact: true }).first().click(); await answer(a, "続ける");
      check("囲むのを続ける", await corners(a), 3);
      await a.btn(label).click();
      await a.page.getByLabel("圃場名(必須)").fill("見本甲");
      if (process.env.UITEST_SHOTS) { await a.page.waitForTimeout(500); await a.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, "map-name.png") }); }
      await a.btn(/^この圃場を登録/).click();
      await a.page.waitForTimeout(900);
      check("続けて次を囲める", [(await a.read("tankmix:fields")).length, await corners(a), await a.page.locator(".axm-draw").count(), await a.page.locator("dialog[open]").count()], [4, 0, 1, 0]);
      await tap(a, .5, .4);
      await a.page.getByRole("button", { name: "やめる", exact: true }).first().click(); await answer(a, "囲むのをやめる");
      check("囲むのをやめる", [await corners(a), await a.btn("圃場を囲む").isVisible(), (await a.read("tankmix:fields")).length], [0, true, 4]);
      await a.btn("全画面をやめる").click();
      check("全画面から戻る", await a.page.locator(".app-tabbar").isVisible(), true);
      check("mapfull 画面のエラー", a.errors, []);
      await a.close();
    }, async () => {
      const a = await start({});
      await a.btn("圃場を囲む").click();
      await a.page.waitForTimeout(500);
      for (const [x, y] of [[.3, .3], [.6, .6], [.6, .3], [.3, .6]]) await tap(a, x, y); // ねじれた形
      check("交差の知らせ", [await a.page.getByText("線が交差しています").isVisible(), await a.btn("線の交差を直してください").isDisabled()], [true, true]);
      await a.btn("角の並び順を直す").click();
      check("並び順を直す", await a.page.getByText("線が交差しています").isVisible(), false);
      await a.page.getByLabel("圃場名(必須)").fill("途中の名前");
      await a.seg("圃場一覧");
      check("一覧では作図の欄を出さない", await a.page.getByLabel("圃場名(必須)").count(), 0);
      await a.seg("地図");
      check("一覧から戻っても残る", await corners(a), 4);
      const ui = async v => { await a.tab("設定"); if (!await a.page.locator('option[value="old"]').count()) await a.btn("画面の新旧").click(); await a.page.locator("select", { has: a.page.locator('option[value="old"]') }).selectOption(v); await a.tab("圃場登録"); await a.page.waitForTimeout(500); };
      await ui("old");
      check("囲む途中で以前の画面へ", [await corners(a), await a.page.getByPlaceholder("圃場名 ※必須").inputValue(), await a.page.locator("main .ax:visible").count()], [4, "途中の名前", 0]);
      await ui("new");
      check("新しい画面へ戻しても残る", [await corners(a), await a.page.getByLabel("圃場名(必須)").inputValue()], [4, "途中の名前"]);
      await a.page.evaluate(() => { window.Astryx = { ...window.Astryx, Card: () => { throw new Error("試験用のエラー"); } }; });
      await a.btn("1つ戻す").click();
      check("途中で壊れても、打った角が残り以前の画面で続けられる", [await corners(a), await a.page.getByText("新しい画面を表示できなかったため").count(), await a.page.getByPlaceholder("圃場名 ※必須").inputValue()], [4, 1, "途中の名前"]);
      await a.close();
    }, ...[[320, 640], [390, 844], [1024, 768], [844, 390]].map(([width, height]) => async () => {
      const a = await start({ width, height, touch: width < 1000 });
      const shot = n => process.env.UITEST_SHOTS && a.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-map-" + n + ".png") });
      const over = () => a.page.evaluate(() => { // 地図に重ねたボタンどうしが重ならないこと、地図の枠から出ないこと
        const m = document.querySelector(".axm").getBoundingClientRect(), r = [...document.querySelectorAll(".axm-side button, .axm-main button, .axm-draw .ax, .leaflet-control-zoom")].map(e => e.getBoundingClientRect());
        return r.some(q => q.bottom > m.bottom + 1 || q.top < m.top - 1 || q.right > innerWidth) || r.some((p, i) => r.some((q, k) => k > i && p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1));
      });
      const L = width + "x" + height + " ";
      check(L + "地図", [await audit(a.page, "main"), await over()], [[], false]); await shot("top");
      await a.btn("圃場を囲む").click(); await a.page.waitForTimeout(500);
      await tap(a, .3, .4);
      check(L + "囲む", [await audit(a.page, "main"), await over()], [[], false]); await shot("draw");
      await a.btn("地図を全画面で見る").click(); await a.page.waitForTimeout(500);
      check(L + "全画面", [await audit(a.page, ".axm"), await over()], [[], false]); await shot("full");
      check(L + "全画面の地図の高さが残る", (await a.page.locator("[data-map-box]:visible").boundingBox()).height > 240, true);
      check(L + "画面のエラー", a.errors, []);
      await a.close();
    })].map(f => f()));
  },

  // 点検で見つかった押し間違い(v9.68)。素早い2回押し、打ち直したあと、横向き、確認の間の変更
  async slips() {
    const twice = async (a, loc, wait = 200) => { const b = await loc.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; await a.page.mouse.click(x, y); await a.page.waitForTimeout(wait); await a.page.mouse.click(x, y); await a.page.waitForTimeout(700); };
    const open = async o => { const a = await openApp({ touch: true, ...o }); await a.tab("圃場登録"); await a.page.locator(".leaflet-container").waitFor(); await a.page.waitForTimeout(400); return a; };
    const tap = async (a, x, y) => { const b = await a.page.locator("[data-map-box]:visible").boundingBox(); await a.page.mouse.click(b.x + b.width * x, b.y + b.height * y); await a.page.waitForTimeout(420); };
    const corners = a => a.page.locator(".vtx").count();
    await Promise.all([async () => {
      const a = await open({});
      await a.btn("地図を全画面で見る").click(); await a.page.waitForTimeout(300);
      const b = await a.page.locator(".field-label", { hasText: "見本1号田" }).boundingBox();
      await a.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await a.page.waitForTimeout(700);
      const before = await a.read("tankmix:fields");
      await twice(a, a.btn("名前を確かめて保存へ"), 150);
      check("確かめる前に保存されない", [await a.read("tankmix:fields"), await a.page.getByLabel("圃場名(必須)").isVisible()], [before, true]);
      await a.btn("地図に戻る").click(); await a.page.waitForTimeout(700);
      await a.seg("消す");
      await a.btn("打ち直す").click(); await a.page.waitForTimeout(650);
      await a.btn("すべて消す").click(); await a.page.waitForTimeout(700);
      await tap(a, .3, .3); await tap(a, .5, .3);
      check("打ち直したあとは、すぐ打てる", await corners(a), 2);
      check("slips1 画面のエラー", a.errors, []);
      await a.close();
    }, async () => {
      const a = await open({});
      await a.btn("圃場を囲む").click(); await a.page.waitForTimeout(700);
      check("囲む間も住所を探せる", await a.page.getByLabel("住所・地名で地図を動かす").isVisible(), true);
      for (const [x, y] of [[.3, .3], [.6, .3], [.6, .7]]) await tap(a, x, y);
      await a.page.getByLabel("圃場名(必須)").fill("見本乙");
      const save = a.btn(/^この圃場を登録/); await save.scrollIntoViewIfNeeded();
      await twice(a, save);
      check("登録の2回押しで、次の作図が始まらない", [(await a.read("tankmix:fields")).length, await a.btn("圃場を囲む").isVisible()], [4, true]);
      await a.seg("圃場一覧"); await a.btn(/^見本地区/).click(); await a.page.waitForTimeout(700);
      for (const name of [/見本1号田/, /見本2号田/, /見本3号田/, "この地区をまとめて操作"]) for (const wait of [150, 300]) {
        const el = typeof name === "string" ? a.btn(name) : a.page.locator(".ax-line", { hasText: name });
        await el.scrollIntoViewIfNeeded(); await twice(a, el, wait);
        check("2回押しても、下から出た画面で止まる " + name + wait, [await a.page.locator("dialog[open]").count(), await a.page.getByText("地図で非表示").count()], [1, 0]);
        await a.page.keyboard.press("Escape"); await a.page.waitForTimeout(700);
      }
      await a.page.locator(".ax-line").first().click(); await a.btn("名前・作物・面積・地区を編集").click();
      await a.page.getByLabel("圃場名(必須)").fill("途中"); await a.page.keyboard.press("Escape"); await a.page.waitForTimeout(700);
      check("編集中の Esc は1つ前に戻る", await a.btn("圃場を削除").isVisible(), true);
      check("slips2 画面のエラー", a.errors, []);
      await a.close();
    }, ...[[844, 390], [568, 320]].map(([width, height]) => async () => {
      const a = await open({ width, height });
      const seen = await a.page.evaluate(() => [...document.querySelectorAll(".axm-side button, .axm-main button")].map(b => { const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.bottom - 3); return !!e && b.contains(e); }));
      check(width + " 横向きでも、送らずに押せる", seen, [true, true, true, true]);
      if (process.env.UITEST_SHOTS) await a.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-side.png") });
      await twice(a, a.btn("圃場を囲む"), 150);
      check(width + " 囲むの2回押しで角が増えない", [await corners(a), await a.page.locator(".axm.drawing").count()], [0, 1]);
      check("slips3 画面のエラー", a.errors, []);
      await a.close();
    }), async () => {
      const a = await openApp({ storage: dayStorage(FIELDS, { reported: 1 }) });
      await a.tab("作業予定");
      check("作業タブの薬剤の矢印は右向き", await a.page.locator(".ax-chemline .ax-go").evaluate(e => getComputedStyle(e).transform), "none");
      await a.seg("作業圃場(地図)");
      const label = a.page.locator(".field-label .fl-inner", { hasText: "見本1号田" }); await label.waitFor(); await a.page.waitForTimeout(600);
      const b = await label.boundingBox(); await a.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      await a.btn(/散布済を取り消す/).click(); await a.page.waitForTimeout(650);
      // 確認を出している間に、同じ端末の別の画面で取り消された
      await a.page.evaluate(() => {
        const oldValue = localStorage.getItem("tankmix:works"), w = JSON.parse(oldValue);
        Object.assign(w[0], { done: false, reported: false, sprayedL: "" });
        localStorage.setItem("tankmix:works", JSON.stringify(w));
        window.dispatchEvent(new StorageEvent("storage", { key: "tankmix:works", oldValue, newValue: JSON.stringify(w) }));
      });
      await a.page.waitForTimeout(300);
      await a.page.locator('dialog[role="alertdialog"][open]').getByRole("button", { name: "取り消す", exact: true }).click(); await a.page.waitForTimeout(400);
      check("先に取り消されていたら、散布済に戻さない", (await a.read("tankmix:works"))[0].reported, false);
      await a.close();
    }].map(f => f()));
  },

  // Google マップ(代わりの部品で確かめる。実際の地図は実機で見る)
  async gmap() {
    const base = { ...SAMPLE, "tankmix:mapengine": "google" };
    await Promise.all([async () => {
      const a = await openApp({ storage: base });
      await a.tab("圃場登録");
      check("APIキーが無いとき", await a.page.getByText("APIキーの設定が必要です").isVisible(), true);
      await a.btn("設定を開く").click();
      check("設定へ移る", await a.page.locator(".axt [aria-current]").innerText(), "設定");
      await a.close();
    }, ...["new", "old"].map(ui => async () => {
      const gmap = { on: false };
      const a = await openApp({ gmap, storage: { ...base, "tankmix:gmapkey": "ui-key", "tankmix:gmapid": "ui-map", "tankmix:workui": ui } });
      const isNew = ui === "new";
      await a.tab("圃場登録");
      await a.page.getByText("Google マップを読み込めませんでした").waitFor();
      check(ui + " 失敗したとき", await a.page.getByText("無料地図をご利用ください").isVisible(), true);
      gmap.on = true;
      await a.btn(/再読み込み/).click();
      await a.page.waitForFunction(() => window.__gm && window.__gm.map);
      await a.page.waitForTimeout(300);
      check(ui + " 読み込めたら案内が消える", await a.page.getByText("読み込めませんでした").count(), 0);
      if (isNew) check("拡大・縮小のボタンを左上へ", await a.page.evaluate(() => window.__gm.map.o.zoomControlOptions.position), 5);
      const was = await a.page.evaluate(() => [window.__gm.maps, !!window.__gm.map.o.mapId]);
      await a.btn(/回転優先|地名優先/).click();
      await a.page.waitForFunction(n => window.__gm.maps > n, was[0]);
      check(ui + " 回転優先と地名優先が替わる", await a.page.evaluate(() => !!window.__gm.map.o.mapId), !was[1]);
      await a.page.waitForTimeout(300);
      await a.btn(/圃場を囲む/).click();
      await a.page.waitForTimeout(500);
      await a.page.evaluate(async () => { for (const [y, x] of [[32.702, 130.702], [32.702, 130.703], [32.703, 130.703]]) { window.__gm.map.click(y, x); await new Promise(r => setTimeout(r, 50)); } });
      if (isNew) { check("囲む間は回転の切り替えを出さない", await a.page.locator(".axm-side button").count(), 3); }
      await (isNew ? a.page.getByLabel("圃場名(必須)") : a.page.getByPlaceholder("圃場名 ※必須")).fill("見本G田");
      await a.btn(/^この圃場を登録/).click();
      const f = (await a.read("tankmix:fields")).find(x => x.name === "見本G田");
      check(ui + " Google で登録", [f && f.polygon, f && f.areaA], [[[32.702, 130.702], [32.702, 130.703], [32.703, 130.703]], f && f.areaA > 40 ? f.areaA : "面積がおかしい"]);
      await a.page.evaluate(() => [...window.__gm.shapes].find(s => s.o.map === window.__gm.map && s.o.clickable && s.h.click).fire("click"));
      check(ui + " 圃場をタップして直す", await (isNew ? a.page.getByLabel("圃場名(必須)") : a.page.getByPlaceholder("圃場名 ※必須")).inputValue(), "見本1号田");
      check(ui + " gmap 画面のエラー", a.errors, []);
      await a.close();
    })].map(f => f()));
  },

  // 圃場一覧。新旧で同じ操作をして、保存される内容が同じになること
  async fields() {
    const many = FIELDS.concat([["①", "甲地区", 10], ["甲3", "甲地区", 11], ["甲2", "甲地区", 12], ["見本1号田", "乙地区", 54.3]].map(([name, area, areaA], i) => ({ id: "ui-m" + i, name, area, areaA, crop: "" })));
    const st = { ...SAMPLE, "tankmix:fields": JSON.stringify(many) };
    const out = {};
    await Promise.all([...["new", "old"].map(ui => async () => {
      const isNew = ui === "new";
      const a = await openApp({ storage: { ...st, "tankmix:workui": ui } });
      await a.tab("圃場登録");
      await (isNew ? a.seg("圃場一覧") : a.btn("圃場一覧").click());
      const log = [];
      const keep = async n => log.push([n, (await a.read("tankmix:fields")).map(({ updatedAt, ...f }) => f), await a.read("tankmix:excluded")]);
      const ask = a.page.locator('dialog[role="alertdialog"][open]');
      const yes = async (name, no) => { if (!isNew) return; await ask.waitFor(); if (no) { await a.page.waitForTimeout(400); await ask.getByRole("button", { name: "やめる" }).click(); await a.page.waitForTimeout(700); return no(); } await a.page.waitForTimeout(650); await ask.getByRole("button", { name, exact: true }).click(); await a.page.waitForTimeout(700); };
      const main = a.page.locator("main");
      const zone = z => isNew ? main.getByRole("button", { name: new RegExp("^" + z) }).click() : main.getByText(new RegExp("^[▸▾] " + z)).click();
      const row = n => main.getByText(n, { exact: true }).locator("xpath=../..");
      await zone("甲地区");
      // 編集
      if (isNew) {
        await main.getByRole("button", { name: /^甲3/ }).click(); await a.page.waitForTimeout(650);
        await a.btn("名前・作物・面積・地区を編集").click();
        await a.page.getByLabel("面積(a)").fill("１５。５"); await a.page.getByLabel("作物(任意)").fill("麦");
        await a.btn("保存").click();
      } else {
        await row("甲3").getByRole("button", { name: "編集" }).click();
        await a.page.locator("[data-modal] input").nth(2).fill("15.5"); await a.page.locator("[data-modal] input").nth(1).fill("麦");
        await a.page.locator("[data-modal]").getByRole("button", { name: /保存/ }).click();
      }
      await a.page.waitForTimeout(700);
      await keep("編集");
      // 連番
      if (isNew) {
        await a.btn("この地区をまとめて操作").click(); await a.page.waitForTimeout(650);
        await a.btn("圃場名を連番で付け直す").click();
        check("連番の見本", await a.page.locator(".ax-list.low li").allInnerTexts().then(x => x.map(t => t.replace(/\s+/g, ""))), ["①→甲1", "甲2→甲2", "甲3→甲3"]);
        await a.page.getByLabel("名前の頭").fill("甲");
        await a.btn("この内容で付け直す").click();
        await yes("", async () => check("連番を「やめる」と変わらない", (await a.read("tankmix:fields")).map(f => f.name).includes("甲1"), false));
        await a.btn("この内容で付け直す").click();
      } else {
        await main.getByText(/^▾ 甲地区/).getByRole("button", { name: "🔢 連番" }).click();
        await a.page.getByPlaceholder("例:嘉島").fill("甲");
        await a.btn("この内容で付け直す").click();
      }
      await yes("付け直す");
      await keep("連番");
      // 1件外す、選んで外す
      if (isNew) {
        await main.getByRole("button", { name: /^甲1/ }).click(); await a.page.waitForTimeout(650);
        await a.btn("この端末の一覧から外す").click();
        await yes("", async () => check("外すを「やめる」と変わらない", await a.read("tankmix:excluded"), null));
        await a.btn("この端末の一覧から外す").click(); await yes("外す");
        await a.btn("まとめて選ぶ").click();
        await main.getByRole("checkbox").first().check();
        await a.btn("選んだ1圃場をこの端末から外す").click(); await yes("外す");
      } else {
        for (let i = 0; i < 2; i++) { await main.getByRole("checkbox").first().check(); await a.btn("この端末の一覧から外す").click(); }
      }
      await keep("外す");
      // 削除
      if (isNew) {
        await main.getByRole("button", { name: /^甲/ }).nth(1).click(); await a.page.waitForTimeout(650); // 0番目は地区の見出し
        await a.btn("圃場を削除").click();
        await yes("", async () => check("削除を「やめる」と変わらない", (await a.read("tankmix:fields")).length, 7));
        await a.btn("圃場を削除").click(); await yes("削除する");
      } else await row("甲3(麦)").getByRole("button", { name: "削除" }).click();
      await keep("削除");
      // 地区ごと外す。隠すのは保存しない
      await zone("見本地区");
      if (isNew) {
        await a.btn("この地区をまとめて操作").click(); await a.page.waitForTimeout(650); await a.btn("地区をまとめて地図から隠す").click(); await a.page.waitForTimeout(700);
        check("隠した印", await main.getByText("地図で非表示").count(), 3);
        await a.btn("この地区をまとめて操作").click(); await a.page.waitForTimeout(650); await a.btn("地区をこの端末から外す").click(); await yes("外す");
      } else await main.getByText(/^▾ 見本地区/).getByRole("button", { name: "🚫" }).click();
      await keep("地区を外す");
      out[ui] = log;
      check(ui + " fields 画面のエラー", a.errors, []);
      await a.close();
    }), async () => {
      // 確認を待つ間に、別の端末の圃場が届いても消えない
      const a = await openApp({ storage: st });
      await a.tab("圃場登録"); await a.seg("圃場一覧");
      await a.btn(/^二重に登録されている疑い/).click();
      check("二重登録の材料", [await a.page.getByText("名前が同じ(2件)").isVisible(), await a.page.getByText(/作業 0件/).count() >= 2], [true, true]);
      await a.page.getByLabel("圃場名・作物・地区で探す").fill("甲2");
      check("探すと開いて出る", await a.page.locator(".ax-line").count(), 1);
      await a.page.getByLabel("圃場名・作物・地区で探す").fill("");
      await a.btn(/^見本地区/).click();
      await a.page.locator(".ax-line", { hasText: "見本2号田" }).click();
      await a.page.waitForTimeout(650);
      await a.btn("地図で見る").click();
      await a.page.locator(".leaflet-container:visible").waitFor();
      await a.page.waitForTimeout(700);
      const box = await a.page.locator("[data-map-box]:visible").boundingBox();
      await a.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      check("地図で見ると、その圃場が真ん中に来る", await a.page.getByLabel("圃場名(必須)").inputValue(), "見本2号田");
      check("fields2 画面のエラー", a.errors, []);
      await a.close();
    }, ...[320, 390, 1024].map(width => async () => {
      const a = await openApp({ storage: st, width, touch: width < 1000 });
      const shot = n => process.env.UITEST_SHOTS && a.page.screenshot({ path: path.join(process.env.UITEST_SHOTS, width + "-list-" + n + ".png") });
      await a.tab("圃場登録"); await a.seg("圃場一覧");
      await a.btn(/^甲地区/).click(); await a.btn(/^二重に/).click();
      check(width + " 一覧", await audit(a.page, "main"), []); await shot("top");
      await a.page.locator(".ax-line").first().click(); await a.page.waitForTimeout(500);
      check(width + " 圃場の操作", await audit(a.page), []); await shot("row");
      await a.btn("名前・作物・面積・地区を編集").click(); await a.page.waitForTimeout(300);
      check(width + " 編集", await audit(a.page), []); await shot("edit");
      await a.btn("やめる").click(); await a.page.waitForTimeout(700); await a.page.keyboard.press("Escape"); await a.page.waitForTimeout(700);
      await a.btn("この地区をまとめて操作").click(); await a.page.waitForTimeout(650); await a.page.waitForTimeout(500);
      check(width + " 地区", await audit(a.page), []);
      await a.btn("圃場名を連番で付け直す").click(); await a.page.waitForTimeout(700);
      check(width + " 連番", await a.page.evaluate(() => { const d = [...document.querySelectorAll("dialog[open]")].pop(); return d.querySelectorAll("button").length > 0 && d.scrollWidth <= d.clientWidth + 1; }), true); await shot("num");
      await a.close();
    })].map(f => f()));
    for (const [i, x] of (out.new || []).entries()) check("新旧で保存内容が同じ: " + x[0], x, out.old[i]);
  },

  // 引き継ぎと、進捗地図からの取り消し・外す
  async carry() {
    const y = new Date(Date.now() - 864e5), day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(y);
    const base = dayStorage(FIELDS, { reported: 1 });
    const works = JSON.parse(base["tankmix:works"]);
    const prev = { ...works[1], id: "ui-p1", workDate: day };
    const a = await openApp({ storage: { ...base, "tankmix:works": JSON.stringify([works[0], prev]) } });
    const ask = a.page.locator('dialog[role="alertdialog"][open]');
    const answer = async name => { await ask.waitFor(); await a.page.waitForTimeout(650); await ask.getByRole("button", { name, exact: true }).click(); await a.page.waitForTimeout(700); };
    await a.tab("作業予定");
    await a.btn(/^本日の作業圃場登録/).click();
    const open = async () => { const b = a.btn(/やり残し 1圃場を引き継ぐ/); if (!await b.isVisible().catch(() => false)) await a.page.locator("#prep-fields").click(); await b.click(); };
    await open();
    check("引き継ぐ前に圃場名と注意が出る", await ask.innerText().then(t => [t.includes("見本2号田"), t.includes("薬剤は入りません")]), [true, true]);
    await answer("やめる");
    check("引き継ぎを「やめる」と変わらない", (await a.read("tankmix:works")).length, 2);
    await open(); await answer("引き継ぐ");
    check("引き継ぐ", (await a.read("tankmix:works")).map(w => [w.workDate === TODAY, w.fieldId, w.chems.length]), [[true, "ui-f1", 1], [false, "ui-f2", 0], [true, "ui-f2", 0]]);
    await a.seg("作業圃場(地図)");
    const label = a.page.locator(".field-label .fl-inner", { hasText: "見本1号田" });
    const tapField = async () => { await label.waitFor(); await a.page.waitForTimeout(600); const b = await label.boundingBox(); await a.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
    await tapField();
    await a.btn(/散布済を取り消す/).click();
    check("取り消す前に散布量を出す", (await ask.innerText()).includes("4.3 L"), true);
    await answer("やめる");
    check("取り消しを「やめる」と残る", (await a.read("tankmix:works"))[0].sprayedL, 4.3);
    await a.btn(/散布済を取り消す/).click(); await answer("取り消す");
    check("散布済を取り消す", (await a.read("tankmix:works"))[0].reported, false);
    await tapField();
    await a.btn(/本日の作業から外す/).click(); await answer("外す");
    check("この日の作業から外す", (await a.read("tankmix:works")).map(w => w.id).includes("ui-d0"), false);
    check("carry 画面のエラー", a.errors, []);
    await a.close();
  },

  // 公開中の版からの更新。途中で圏外になっても開けて、記録が残ること
  async update() {
    const OLD = "cd68f78"; // v9.62
    const now = versionOf(ROOT);
    const work = { id: "ui-w1", date: "2026-08-01", fieldId: "ui-f1", snapshot: { name: "見本1号田", crop: "水稲", areaA: 54.29 },
      chems: [], plannedL: 4.34, sprayedL: 4.3, done: true, reported: true };
    const storage = { ...SAMPLE, "tankmix:works": JSON.stringify([work]) };
    const run = async (label, from, to, trouble, want, after) => {
      const a = await openApp({ dir: from, storage, sw: true });
      const reload = async () => { await a.page.reload({ timeout: 6000 }).catch(() => {}); };
      await a.page.evaluate(() => navigator.serviceWorker.ready);
      await reload();
      await a.page.locator(".app-tabbar").waitFor();
      Object.assign(a.server, trouble);
      a.server.dir = to;
      await reload();
      // 裏での取り直しと、更新後の自動の再読み込みが終わるまで待つ
      await a.page.waitForTimeout(3000);
      if (after) await after(a, reload); else a.server.down = true;
      a.errors.length = 0;
      await reload();
      const opened = await a.page.locator(".app-tabbar").waitFor({ timeout: 5000 }).then(() => true, () => false);
      check(label + ": 開く", opened, true);
      if (opened) {
        check(label + ": 版", await a.page.evaluate("APP_VERSION"), want);
        check(label + ": 記録が残る", (await a.read("tankmix:works")).map(w => [w.id, w.sprayedL]), [["ui-w1", 4.3]]);
      }
      const mixed = await a.page.evaluate(async () => {
        const out = [];
        for (const k of await caches.keys()) {
          const r = await (await caches.open(k)).match("./app.js");
          if (r) out.push([k.replace("tankmix-", ""), (await r.text()).match(/APP_VERSION = "(v[\d.]+)"/)[1]]);
        }
        return out;
      });
      await a.close();
      return mixed;
    };
    const v963 = appCopy("700261e"); // v9.63
    const v964 = appCopy("937cd16"); // v9.64
    const v965 = appCopy("540c527"); // v9.65
    const v966 = appCopy("ee54fb3"); // v9.66
    const v967 = appCopy("a6bc0f7"); // v9.67
    const old = appCopy(OLD), cur = appCopy(), next = appCopy();
    for (const f of ["app.js", "sw.js", "index.html", "worktab.css"]) {
      const p = path.join(next, f);
      fs.writeFileSync(p, fs.readFileSync(p, "utf8").replaceAll(now, "v9.999"));
    }
    const [, , , mixed] = await Promise.all([
      run("v9.62 から、更新が完了", old, cur, {}, now),
      run("v9.62 から、部品だけ届かない", old, cur, { blocked: ["astryx.bundle.js"] }, now),
      run("v9.62 から、部品の応答が返らない", old, cur, { hang: ["astryx.bundle.js"] }, now, async () => {}),
      run("次の版へ、途中で切れた", cur, next, { blocked: ["leaflet.js"] }, now),
      run("v9.63 から、更新が完了", v963, cur, {}, now),
      run("v9.63 から、途中で切れた", v963, cur, { blocked: ["astryx.css"] }, "v9.63"),
      run("v9.66 から、更新が完了", v966, cur, {}, now),
      run("v9.67 から、更新が完了", v967, cur, {}, now),
      run("v9.66 から、途中で切れた", v966, cur, { blocked: ["app.js"] }, "v9.66"),
      run("v9.67 から、途中で切れた", v967, cur, { blocked: ["app.js"] }, "v9.67"),
      run("v9.65 から、更新が完了", v965, cur, {}, now),
      run("v9.65 から、途中で切れた", v965, cur, { blocked: ["app.js"] }, "v9.65"),
      run("v9.64 から、更新が完了", v964, cur, {}, now),
      run("v9.64 から、途中で切れた", v964, cur, { blocked: ["worktab.css"] }, "v9.64"),
      run("古い worktab.css が混ざった直後", v964, cur, { stale: { "worktab.css": v964 } }, "v9.64"),
      run("古い worktab.css のあと、配信が直った", v964, cur, { stale: { "worktab.css": v964 } }, now, async (a, reload) => {
        a.server.stale = {};
        await reload();
        await a.page.waitForTimeout(3000);
      }),
      run("次の版へ、更新が完了", cur, next, {}, "v9.999"),
      // 公開直後に古いファイルが混ざって届いた場合。取り込まずに待ち、そろったら更新する
      ...["index.html", "app.js"].flatMap(f => [
        run("古い " + f + " が混ざった直後", old, cur, { stale: { [f]: old } },
          // v9.62 の sw.js は控えを1つずつ上書きするので、app.js だけ先に新しくなる。以前の React でも動く
          f === "app.js" ? "v9.62" : now),
        run("古い " + f + " が混ざったあと、配信が直った", old, cur, { stale: { [f]: old } }, now, async (a, reload) => {
          a.server.stale = {};
          await reload();
          await a.page.waitForTimeout(3000);
        })
      ])
    ]);
    // 今の版の控えに、次の版のファイルが混ざらない
    check("控えの版が混ざらない", mixed.filter(([k]) => k === now), [[now, now]]);
  }
};

(async () => {
  const names = process.argv.slice(2);
  const unknown = names.filter(n => !TESTS[n]);
  if (unknown.length) { console.error("無い試験: " + unknown.join(", ")); process.exit(2); }
  browser = await chromium.launch();
  await Promise.all((names.length ? names : Object.keys(TESTS)).map(async n => {
    try { await TESTS[n](); } catch (e) { fails.push(n + " が途中で止まった\n    " + e.message); }
  }));
  await browser.close();
  temps.forEach(d => fs.rmSync(d, { recursive: true, force: true })); // 上で自分が作った一時フォルダだけ
  fails.forEach(f => console.log("  ✗ " + f));
  console.log(fails.length ? `  ${fails.length} 件失敗 / ${pass} 件成功` : `  ✓ ${pass} 件すべて成功`);
  process.exit(fails.length ? 1 : 0);
})();
