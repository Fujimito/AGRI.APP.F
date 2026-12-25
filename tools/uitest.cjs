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
async function openApp({ width = 390, storage = SAMPLE, dir = ROOT, sw = false, touch = false } = {}) {
  const server = await serve(dir);
  const ctx = await browser.newContext({
    viewport: { width, height: 844 }, locale: "ja-JP", timezoneId: "Asia/Tokyo",
    serviceWorkers: sw ? "allow" : "block", hasTouch: touch, isMobile: touch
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
      const seen = async where => {
        const bad = await a.page.evaluate(() => {
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth) out.push("横にはみ出す " + document.documentElement.scrollWidth);
          const root = document.querySelector("dialog[open]") || document.querySelector(".ax");
          root.querySelectorAll("button, select, input").forEach(el => {
            if (el.closest('[role="radiogroup"]') || !el.checkVisibility()) return; // 切り替えの内側は例外
            const box = el.tagName === "INPUT" && el.type !== "date" ? el.parentElement : el;
            const r = box.getBoundingClientRect();
            const name = (el.getAttribute("aria-label") || el.textContent || el.labels && el.labels[0] && el.labels[0].textContent || el.tagName).slice(0, 14);
            if (Math.min(r.height, r.width) < (name === "CSV" && el.closest(".between") ? 44 : 48)) out.push(name + " " + Math.round(r.width) + "x" + Math.round(r.height));
            if (r.right > innerWidth + 0.5 || r.left < -0.5) out.push(name + " が画面の外");
            if (el.tagName === "BUTTON" && [el, ...el.querySelectorAll("*")].some(x => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 1 && getComputedStyle(x).overflowX !== "visible")) out.push(name + " の文字が切れる");
            if (el.tagName !== "BUTTON" && parseFloat(getComputedStyle(el).fontSize) < 16) out.push(name + " の文字が小さい");
          });
          root.querySelectorAll("*").forEach(el => {
            if ([...el.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && el.checkVisibility() && el.getBoundingClientRect().width > 1 && parseFloat(getComputedStyle(el).fontSize) < 13) out.push("13px未満: " + el.textContent.slice(0, 12));
          });
          return [...new Set(out)];
        });
        check(width + "px " + where, bad, []);
      };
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
      const sel = a.page.getByLabel("作業タブの画面");
      if (!await sel.count()) await a.btn("作業タブの画面").click();
      await a.page.locator("select", { has: a.page.locator('option[value="old"]') }).selectOption({ label });
      await a.tab("作業予定");
    };
    await pick("以前の画面");
    check("以前の画面になる", await a.page.locator(".ax").count(), 0);
    const all = await a.page.locator("#root").innerText();
    check("入力した薬剤が残る", all.includes("見本剤C"), true);
    await a.btn(/本日の作業圃場登録/).click();
    await a.page.locator("#prep-rate").click();
    check("入力した投下量が残る", await a.page.getByPlaceholder("10a", { exact: true }).inputValue(), "1.6");
    await pick("新しい画面");
    check("新しい画面に戻る", await a.page.locator(".ax").count(), 1);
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
    const v963 = appCopy("700261e"); // v9.63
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
      run("v9.63 から、更新が完了", v963, cur, {}, now),
      run("v9.63 から、途中で切れた", v963, cur, { blocked: ["astryx.css"] }, "v9.63"),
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
