// 薬液調合ノート — Service Worker(完全オフライン対応)
// 更新を配布するときは CACHE_VERSION の数字を上げてください
const CACHE_VERSION = "tankmix-v9.65";
const VERSION = CACHE_VERSION.replace("tankmix-", "");

// これが1つでも欠けるとアプリが起動しないので、揃わなければ更新を見送る。
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./app.js",
  "./astryx.bundle.js",
  "./astryx.css",
  "./worktab.css",
  "./leaflet.js",
  "./leaflet.css",
  // chemdb.json はもう同梱していない(FAMICの利用規約により再配布しない)。
  // 各利用者が自分のGoogleドライブに置き、設定タブから取り込んで
  // IndexedDBに保存する。よってService Workerのキャッシュ対象ではない。
];

// 無くてもアプリは動くもの(アイコン・マニフェスト)。
// 圏外に近い場所でこれが1つ落ちただけで更新全体が失敗すると、
// 何度開き直しても古い版のままになるため、失敗しても先へ進める。
const OPTIONAL_ASSETS = [
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png",
];

// cache:"reload" でブラウザのHTTPキャッシュを迂回する。GitHub Pagesは
// Cache-Control: max-age=600 を返すため、これが無いとデプロイ直後の更新で
// 古いファイルをそのままキャッシュに取り込んでしまう。
// さらに ?v= を付けて、配信側に残る古い控えも避ける(保存は元の名前で行う)。
function fetchAndPut(cache, url) {
  const fresh = new URL(url, self.location.href);
  fresh.searchParams.set("v", VERSION);
  return fetch(new Request(fresh, { cache: "reload" })).then((res) => {
    if (!res || !res.ok) throw new Error("取得失敗: " + url);
    return checkVersion(url, res).then(() => cache.put(url, res));
  });
}

// 公開直後は、配信側が古いファイルを返すことがある。新旧が混ざると起動しなくなり、
// 控えは次の版まで変わらないので、版の印が違えば取り込まずに古い版を使い続ける。
// (次に画面を開いたときに、もう一度取り込みを試す)
const VERSION_MARKS = {
  "./": '<meta name="app-version" content="' + VERSION + '"',
  "./index.html": '<meta name="app-version" content="' + VERSION + '"',
  "./app.js": 'const APP_VERSION = "' + VERSION + '"',
  "./worktab.css": VERSION + " */",
};
function checkVersion(url, res) {
  const mark = VERSION_MARKS[url];
  if (!mark) return Promise.resolve();
  return res.clone().text().then((text) => {
    if (!text.includes(mark)) throw new Error("版が違う: " + url);
  });
}

// 圃場は電波が弱く、1回のfetchが落ちることが珍しくない。
// 1度きりの失敗で更新を諦めないよう、本体ファイルだけ1回だけ取り直す。
function fetchAndPutWithRetry(cache, url) {
  return fetchAndPut(cache, url).catch(() => fetchAndPut(cache, url));
}

// インストール時に全ファイルをキャッシュ。
self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE_VERSION).then((cache) =>
      // 本体が揃わないまま skipWaiting すると、起動できないキャッシュに
      // 切り替わってしまう。ここで失敗させて古い版を残すほうが安全。
      Promise.all(CORE_ASSETS.map((url) => fetchAndPutWithRetry(cache, url)))
        .then(() => Promise.all(
          OPTIONAL_ASSETS.map((url) => fetchAndPut(cache, url).catch(() => {}))
        ))
    ).then(() => self.skipWaiting())
  );
});

// 古いバージョンのキャッシュを削除
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// キャッシュ優先(圏外でも動作)。控えにあるファイルを裏で取り直さない。
// v9.62 までは1つずつ上書きしていたため、途中で圏外になると新旧のファイルが混ざり、
// 起動しなくなることがあった。新しい版は install で全部そろえてから切り替える。
// よって CACHE_VERSION を上げない限り、利用者には届かない。
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  // 他サイトへの通信はキャッシュせず素通しする。
  // ここを通すと、国土地理院の住所検索(msearch.gsi.go.jp)や
  // GASの接続テスト(script.google.com)の応答まで保存され、
  // 以後ずっと同じ古い結果が返り続ける(検索し直しても変わらない)。
  // 地図タイルはブラウザのHTTPキャッシュに任せれば十分。
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  // 以前の React(v9.62 まで)はもう無い。index.html が先に試すので、電波を待たずに空を返す
  if (/\/react(-dom)?\.production\.min\.js$/.test(url.pathname)) {
    e.respondWith(new Response("", { headers: { "content-type": "text/javascript" } }));
    return;
  }
  e.respondWith(
    caches.open(CACHE_VERSION).then((cache) =>
      cache.match(e.request).then((cached) => cached || fetch(e.request).then((res) => {
        // 一覧に無いもの(leaflet.css が使う images/ など)は、使ったときに控える
        if (res.ok) {
          const copy = res.clone();
          e.waitUntil(cache.put(e.request, copy).catch(() => {}));
        }
        return res;
      }))
    )
  );
});
