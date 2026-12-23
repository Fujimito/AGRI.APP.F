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
async function openApp({ width = 390, storage = SAMPLE, dir = ROOT, sw = false } = {}) {
  const server = await serve(dir);
  const ctx = await browser.newContext({
    viewport: { width, height: 844 }, locale: "ja-JP", timezoneId: "Asia/Tokyo",
    serviceWorkers: sw ? "allow" : "block"
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], outside = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => d.accept());
  await ctx.route(u => u.hostname !== "localhost", r => { outside.push(new URL(r.request().url()).hostname); return r.abort(); });
  await page.goto(server.url);
  await page.evaluate(s => { localStorage.clear(); Object.keys(s).forEach(k => localStorage.setItem(k, s[k])); }, storage);
  await page.reload();
  const read = key => page.evaluate(k => JSON.parse(localStorage.getItem(k) || "null"), key);
  const tab = name => page.locator(".app-tabbar button", { hasText: name }).click();
  const btn = name => page.getByRole("button", { name }).first();
  const close = async () => { await ctx.close(); server.close(); };
  return { page, server, errors, outside, read, tab, btn, close };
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

const TESTS = {
  // 作業タブ: 圃場 → 薬剤 → 投下量 → 地図で実績
  async flow() {
    const a = await openApp();
    await a.tab("作業予定");
    for (const f of FIELDS) await a.page.getByText(f.name + "(水稲)", { exact: true }).locator("xpath=../..").getByRole("button", { name: "＋この日へ" }).click();
    check("追加した圃場", (await a.read("tankmix:works")).map(w => w.snapshot.name), FIELDS.map(f => f.name));
    await a.btn("圃場の追加を終えて次へ").click();
    await a.btn("↩ 前回と同じ(").click();
    await a.page.getByPlaceholder("10a", { exact: true }).fill("0.8");
    await a.btn("面積から一括計算").click();
    check("予定薬液量", (await a.read("tankmix:works")).map(w => w.plannedL), [4.34, 5.13, 5.92]);

    await a.btn(/^作業圃場$/).click();
    const label = a.page.locator(".field-label .fl-inner", { hasText: "見本1号田" });
    await label.waitFor();
    await a.page.waitForTimeout(500); // 地図の寄せが落ち着くまで
    const openField = async () => { const b = await label.boundingBox(); await a.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
    await openField();
    await a.btn("散布済にする").click();
    const report = a.btn(/実績(入力|を直す)/);
    if (!await report.isVisible()) await openField();
    await report.click();
    await a.page.getByPlaceholder("散布量").fill("4.3");
    await a.btn("実績を保存").click();
    const w = (await a.read("tankmix:works")).find(x => x.snapshot.name === "見本1号田");
    check("実績", [w.reported, w.sprayedL, w.chems.length], [true, 4.3, 2]);
    check("Supabase へ通信していない", supabaseOf(a.outside), []);
    check("flow 画面のエラー", a.errors, []);
    await a.close();
  },

  // 5つのタブで主な操作を1回ずつ
  async tabs() {
    const a = await openApp();
    await a.tab("薬剤登録");
    await a.page.getByLabel("総量(L)").fill("20");
    check("調合電卓の総量", await a.page.getByLabel("総量(L)").inputValue(), "20");
    await a.btn("登録薬剤").click();
    check("登録薬剤が並ぶ", await a.page.getByText("見本剤A").first().isVisible(), true);
    await a.tab("圃場登録");
    await a.page.locator(".leaflet-container").first().waitFor();
    await a.btn("圃場一覧").click();
    await a.page.getByText("見本地区", { exact: false }).locator("visible=true").first().click();
    await a.page.locator(":text(\"見本1号田\"):visible").first().waitFor();
    await a.tab("防除記録");
    await a.btn("全期間").click();
    check("防除記録が開く", await a.page.getByText("絞り込み").first().isVisible(), true);
    await a.tab("設定");
    await a.btn("表示単位").click();
    await a.page.getByLabel("面積の単位").selectOption("tan");
    check("面積の単位を覚える", await a.page.evaluate(() => localStorage.getItem("tankmix:areaunit")), "tan");
    await a.tab("作業予定");
    check("単位が作業タブに反映", await a.page.getByText("5.43 反").first().isVisible(), true);
    check("tabs 画面のエラー", a.errors, []);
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
        check(label + ": 版", (await a.page.locator("body").innerText()).match(/v9\.\d+/)?.[0], want);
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
    const old = appCopy(OLD), cur = appCopy(), next = appCopy();
    for (const f of ["app.js", "sw.js", "index.html"]) {
      const p = path.join(next, f);
      fs.writeFileSync(p, fs.readFileSync(p, "utf8").replaceAll(now, "v9.999"));
    }
    const [, , , mixed] = await Promise.all([
      run("v9.62 から、更新が完了", old, cur, {}, now),
      run("v9.62 から、部品だけ届かない", old, cur, { blocked: ["astryx.bundle.js"] }, now),
      run("v9.62 から、部品の応答が返らない", old, cur, { hang: ["astryx.bundle.js"] }, now, async () => {}),
      run("次の版へ、途中で切れた", cur, next, { blocked: ["leaflet.js"] }, now),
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
