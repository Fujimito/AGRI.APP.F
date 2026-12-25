// マニュアルPDFに載せる画面を、見本データで撮る。配布物ではない。
//
//   node tools/manual_shots.cjs      → tools/_manualshots/*.png
//
// 公開ページや本番のデータベースにはつながない(手元のファイルだけで開き、外への通信は止める)。
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), http = require("http");
const ROOT = path.dirname(__dirname), OUT = path.join(__dirname, "_manualshots");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };

const TODAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
// 圃場の形は app.js と同じ [緯度, 経度] の並び
const FIELDS = [["見本1号田", 54.29], ["見本2号田", 64.17], ["見本3号田", 74.04]].map(([name, areaA], i) => {
  const lat = 32.7, lng = 130.7 + i * 0.00105;
  return {
    id: "manual-" + (i + 1), name, crop: "水稲", area: "見本地区", areaA,
    polygon: [[lat, lng], [lat, lng + 0.00095], [lat + 0.0006, lng + 0.00095], [lat + 0.0006, lng]],
    center: [lat + 0.0003, lng + 0.000475]
  };
});

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = http.createServer((q, r) => {
    const f = path.join(ROOT, q.url === "/" ? "index.html" : decodeURIComponent(q.url.split("?")[0]));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.writeHead(404).end();
    r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }).end(fs.readFileSync(f));
  });
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  const browser = await chromium.launch({ args: ["--lang=ja"], env: { ...process.env, LANGUAGE: "ja" } });
  try {
    // 縦に長い画面にして、どの手順も途中で切れないようにする
    const ctx = await browser.newContext({ viewport: { width: 390, height: 2000 }, deviceScaleFactor: 2, locale: "ja-JP", timezoneId: "Asia/Tokyo", serviceWorkers: "block" });
    await ctx.route(u => u.hostname !== "127.0.0.1", r => r.abort());
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    const errors = [];
    p.on("pageerror", e => errors.push(e.message));
    await p.goto("http://127.0.0.1:" + server.address().port + "/");
    await p.evaluate(f => { localStorage.clear(); localStorage.setItem("tankmix:fields", JSON.stringify(f)); localStorage.setItem("tankmix:recorder", "見本"); }, FIELDS);
    await p.reload();
    const btn = name => p.getByRole("button", { name }).first();
    const wait = () => p.waitForTimeout(700); // 開閉の動きが終わるまで
    const shot = async (loc, name) => { await wait(); await loc.screenshot({ path: path.join(OUT, name + ".png") }); };
    const step = k => p.locator(".ax-step", { has: p.locator("#prep-" + k) });
    const tab = async i => { await p.locator(".app-tabbar button").nth(i).click(); await wait(); };
    const PHONE = { width: 390, height: 844 };
    // 圃場の登録(全画面で囲む → 名前を入れる → 一覧)
    await p.setViewportSize(PHONE);
    await tab(2);
    await btn("地図を全画面で見る").click();
    await btn("圃場を囲む").click();
    await wait();
    const map = await p.locator("[data-map-box]:visible").boundingBox();
    for (const [x, y] of [[0.14, 0.2], [0.6, 0.18], [0.64, 0.4], [0.18, 0.42]]) {
      await p.mouse.click(map.x + map.width * x, map.y + map.height * y);
      await p.waitForTimeout(450);
    }
    await wait();
    await p.screenshot({ path: path.join(OUT, "f1-draw.png") });
    await btn("名前を入れて登録へ").click();
    await p.getByLabel("圃場名(必須)").fill("見本4号田");
    await p.getByLabel("地区(任意)").fill("見本地区");
    await p.getByRole("heading", { name: "圃場を登録" }).click();
    await wait();
    await p.screenshot({ path: path.join(OUT, "f2-name.png") });
    await btn("地図に戻る").click();
    await wait();
    await p.getByRole("button", { name: "やめる", exact: true }).first().click();
    await wait();
    await btn("囲むのをやめる").click();
    await wait();
    await btn("全画面をやめる").click();
    await p.getByText("圃場一覧", { exact: true }).first().click();
    await btn(/^見本地区/).click();
    await wait();
    await p.screenshot({ path: path.join(OUT, "f3-list.png") });
    await p.setViewportSize({ width: 390, height: 2000 });
    await tab(1);
    await wait();
    if (!await p.locator("#prep-fields").count()) await btn(/^本日の作業圃場登録/).click();
    if (await p.locator("#prep-fields").getAttribute("aria-expanded") !== "true") await p.locator("#prep-fields").click();
    await btn("見本1号田を追加").click();
    await p.waitForTimeout(700);
    await btn("見本2号田を追加").click();
    await shot(step("fields"), "1-fields");
    await p.waitForTimeout(700);
    await btn("見本3号田を追加").click();
    await btn("圃場を決定して次へ").click();
    await btn("手入力で追加").click();
    await p.getByLabel("薬剤名").fill("見本剤A");
    await p.getByLabel("希釈倍率(倍)").fill("8");
    await shot(step("chems"), "2-chems");
    await btn("薬剤を決定して次へ").click();
    await p.getByLabel("投下量(L/10a)").fill("0.8");
    await shot(step("rate"), "3-rate");
    await btn("面積から計算して次へ").click();
    await shot(step("share"), "4-share");
    await p.setViewportSize({ width: 390, height: 844 }); // 地図は画面いっぱいに開くので、実際の縦横比にする
    await p.getByText("作業圃場(地図)", { exact: true }).click();
    await wait();
    const label = await p.locator(".field-label .fl-inner:visible", { hasText: "見本1号田" }).boundingBox();
    await p.mouse.click(label.x + label.width / 2, label.y + label.height / 2);
    await btn(/実績入力/).click();
    await p.getByLabel("1回目の散布量(L)").fill("4.3");
    await p.getByRole("heading", { name: "散布実績の入力" }).click();
    await wait();
    const sheet = await p.locator(".ax-sheet:visible").first().boundingBox();
    await p.screenshot({ path: path.join(OUT, "5-report.png"), clip: { x: 0, y: sheet.y - 14, width: 390, height: sheet.height + 28 } });
    await btn("実績を保存").click();
    await wait();
    await btn(/本日の予定に戻る/).click();
    await p.waitForTimeout(6000); // 「保存しました」の知らせが消えるまで待つ
    await shot(p.locator(".ax-prog").locator("xpath=../.."), "6-summary");
    // 希釈計算(作業で決めた薬剤を読み込む)
    await p.setViewportSize({ width: 390, height: 2000 });
    await tab(0);
    await btn(/の薬剤を使う/).click();
    await wait();
    const top = await p.getByText("調合結果", { exact: true }).boundingBox();
    const end = await p.locator(".app-tabbar").boundingBox();
    const cards = await p.locator("main .astryx-card:visible, .ax .astryx-card:visible").evaluateAll(l => Math.max(...l.map(e => e.getBoundingClientRect().bottom)));
    await p.screenshot({ path: path.join(OUT, "c1-calc.png"), clip: { x: 0, y: top.y - 24, width: 390, height: Math.min(cards, end.y) - top.y + 36 } });
    // 防除記録(3圃場とも散布済にして見せる)
    await p.evaluate(() => {
      const w = JSON.parse(localStorage.getItem("tankmix:works"));
      const chems = w.find(x => x.reported).chems;
      w.forEach(x => { if (!x.reported) Object.assign(x, { done: true, reported: true, reportDate: x.workDate, sprayedL: Math.round(x.snapshot.areaA * 0.8) / 10, chems, recorder: "見本" }); });
      localStorage.setItem("tankmix:works", JSON.stringify(w));
    });
    await p.reload();
    await p.setViewportSize(PHONE);
    await tab(3);
    await p.screenshot({ path: path.join(OUT, "r1-records.png") });
    const bar = await p.locator(".app-tabbar").boundingBox();
    await p.screenshot({ path: path.join(OUT, "t1-tabs.png"), clip: bar });
    await tab(4);
    await btn(/^共有とチーム/).click();
    await wait();
    await p.screenshot({ path: path.join(OUT, "s1-settings.png") });
    if (errors.length) throw new Error("画面でエラー: " + errors.join(" / "));
    console.log(fs.readdirSync(OUT).join("\n"));
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
})().catch(e => { console.error(e.message); process.exit(1); });
