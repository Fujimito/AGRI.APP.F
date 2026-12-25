const {
  useState,
  useEffect,
  useRef
} = React;

// ═══════════════════════════════════════════════════════
//  薬液調合ノート v8
//  ・圃場マスタ(永続)+ 日付ごとの作業リスト
//  ・圃場の検索/編集/並べ替え/合計表示
//  ・まとめ散布(複数圃場を1件の実績として記録)
//  ・薬剤マスタ(自動登録・呼び出し)
//  ・チームコードによる端末間データ共有
// ═══════════════════════════════════════════════════════

// 表示用のアプリ版数。更新を配布するときは sw.js の CACHE_VERSION も同じ番号に上げる
// (キャッシュが切り替わらないと、画面の版数だけ新しくなって中身が古いままになる)
const APP_VERSION = "v9.68";
// 地図ラベル(LeafletのTooltipはHTML文字列として解釈されるため、
// 圃場名・作物名に記号が含まれてもタグとして実行されないようエスケープする)
function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[ch]);
}
// 薬剤マスタに上限が登録されていないときに使う、農薬使用回数の既定上限
const CHEM_LIMIT_DEFAULT = 3;
const SWATCHES = ["#C74E36", "#B78A1F", "#6A5ACD", "#2E7D4F", "#A34D7C", "#3B7EA1", "#7A6A4F", "#4F7A6A"];
const FORMS = [{
  key: "wp",
  label: "水和剤",
  order: 2
}, {
  key: "wg",
  label: "顆粒水和剤(DF)",
  order: 3
}, {
  key: "sc",
  label: "フロアブル(ゾル)",
  order: 4
}, {
  key: "sp",
  label: "水溶剤",
  order: 5
}, {
  key: "sg",
  label: "顆粒水溶剤",
  order: 6
}, {
  key: "ec",
  label: "乳剤",
  order: 7
}, {
  key: "ew",
  label: "EW(エマルション)",
  order: 8
}, {
  key: "me",
  label: "マイクロエマルション",
  order: 9
}, {
  key: "sl",
  label: "液剤",
  order: 10
}, {
  key: "oil",
  label: "油剤",
  order: 11
}, {
  key: "gr",
  label: "粒剤",
  order: 12
}, {
  key: "dl",
  label: "粉剤(DL)",
  order: 13
}, {
  key: "jumbo",
  label: "豆つぶ・ジャンボ剤",
  order: 14
}, {
  key: "paste",
  label: "ペースト剤",
  order: 15
}, {
  key: "sti",
  label: "展着剤",
  order: 16
}, {
  key: "etc",
  label: "その他",
  order: 17
}];
const formLabel = k => (FORMS.find(f => f.key === k) || {}).label || "その他";
const formOrder = k => (FORMS.find(f => f.key === k) || {}).order || 17;

// 用途(農薬の種類)
const USES = [{
  key: "fungicide",
  label: "殺菌剤"
}, {
  key: "insecticide",
  label: "殺虫剤"
}, {
  key: "fung_insect",
  label: "殺虫殺菌剤"
}, {
  key: "herbicide",
  label: "除草剤"
}, {
  key: "growth",
  label: "植物成長調整剤"
}, {
  key: "spreader",
  label: "展着剤"
}, {
  key: "fertilizer",
  label: "葉面散布肥料"
}, {
  key: "other",
  label: "その他"
}];
const useLabel = k => (USES.find(u => u.key === k) || {}).label || "";
const fmt = (n, d = 1) => !isFinite(n) ? "—" : n % 1 === 0 ? n.toLocaleString("ja-JP") : n.toLocaleString("ja-JP", {
  maximumFractionDigits: d
});
// mL を L にして表示する。共有データから来た作業には水量が入っていないことが
// あり、そのまま割ると画面に「水 NaN L」と出てしまうので fmt と同じ扱いにする。
const fmtL = ml => {
  const l = ml / 1000;
  return !isFinite(l) ? "—" : l.toLocaleString("ja-JP", {
    maximumFractionDigits: 3
  });
};

// ── 単位系 ──
// 内部データは常に a(面積)・L(液量)で保持し、表示時のみ変換する
const AREA_UNITS = [{
  key: "a",
  label: "a(アール)",
  perA: 1,
  digits: 2
}, {
  key: "ha",
  label: "ha(ヘクタール)",
  perA: 0.01,
  digits: 3
}, {
  key: "tan",
  label: "反",
  perA: 0.1,
  digits: 2
}, {
  key: "cho",
  label: "町",
  perA: 0.01,
  digits: 3
}];
const VOL_UNITS = [{
  key: "L",
  label: "L(リットル)",
  perL: 1,
  digits: 2
}, {
  key: "mL",
  label: "mL(ミリリットル)",
  perL: 1000,
  digits: 0
}, {
  key: "kg",
  label: "kg(キログラム)",
  perL: 1,
  digits: 2
}, {
  key: "g",
  label: "g(グラム)",
  perL: 1000,
  digits: 0
}];
const areaUnit = k => AREA_UNITS.find(u => u.key === k) || AREA_UNITS[0];
const volUnit = k => VOL_UNITS.find(u => u.key === k) || VOL_UNITS[0];
// a値 → 表示文字列(単位記号なし)
const dispArea = (aVal, unitKey) => {
  const u = areaUnit(unitKey);
  const v = (parseFloat(aVal) || 0) * u.perA;
  return fmt(v, u.digits);
};
const areaSuffix = unitKey => ({
  a: "a",
  ha: "ha",
  tan: "反",
  cho: "町"
})[unitKey] || "a";
// ── その緯度における地球の曲率半径(ガウス曲率半径) ──
// 赤道半径 6378137 を固定で使うと、緯度が低いほど面積が過大になる。
// 熊本(北緯33度)で +0.275%、300a の圃場で 0.826a ぶん多く出る(実測)。
// Google マップ自身は平均半径 6371009 を使っているが、それでも緯度33度で
// +0.05%、緯度24度で +0.23% 残る(実測)。緯度ごとに求めれば
// WGS84 楕円体の厳密面積と 0.001%未満で一致する(実測。tools/selftest.cjs参照)。
const WGS84_A = 6378137; // 長半径(m)
const WGS84_E2 = 0.00669437999014; // 第一離心率の2乗
const earthRadiusAt = latDeg => {
  const s = Math.sin(latDeg * Math.PI / 180);
  const w = 1 - WGS84_E2 * s * s;
  const N = WGS84_A / Math.sqrt(w); // 卯酉線曲率半径
  const M = WGS84_A * (1 - WGS84_E2) / Math.pow(w, 1.5); // 子午線曲率半径
  return Math.sqrt(M * N);
};
// ポリゴン(緯度経度[[lat,lng],...])の測地線面積を計算してa(アール)で返す
const polygonAreaA = latlngs => {
  if (!Array.isArray(latlngs) || latlngs.length < 3) return 0;
  const toRad = d => d * Math.PI / 180;
  // 半径はその圃場の緯度で決める。圃場1枚の南北の広がりでは
  // 平均緯度で十分(一辺1kmでも厳密解と0.001%未満で一致。実測)
  let latSum = 0;
  for (let i = 0; i < latlngs.length; i++) latSum += latlngs[i][0];
  const R = earthRadiusAt(latSum / latlngs.length);
  let sum = 0;
  for (let i = 0; i < latlngs.length; i++) {
    const p1 = latlngs[i];
    const p2 = latlngs[(i + 1) % latlngs.length];
    sum += toRad(p2[1] - p1[1]) * (2 + Math.sin(toRad(p1[0])) + Math.sin(toRad(p2[0])));
  }
  const areaM2 = Math.abs(sum * R * R / 2);
  return areaM2 / 100; // 1a = 100㎡
};
// 2つの線分が交わるか(端点で触れているだけは交差とみなさない)。
// 緯度経度をそのまま平面座標として扱う。1枚の圃場程度の範囲では歪みより
// 「交差しているか否か」の判定が変わることはない。
const segIntersects = (a1, a2, b1, b2) => {
  const cross = (o, p1, p2) => (p1[1] - o[1]) * (p2[0] - o[0]) - (p1[0] - o[0]) * (p2[1] - o[1]);
  const d1 = cross(b1, b2, a1),
    d2 = cross(b1, b2, a2),
    d3 = cross(a1, a2, b1),
    d4 = cross(a1, a2, b2);
  return (d1 > 0 && d2 < 0 || d1 < 0 && d2 > 0) && (d3 > 0 && d4 < 0 || d3 < 0 && d4 > 0);
};
// ポリゴンの辺どうしが交差しているか(蝶ネクタイ形などのねじれ)。
// polygonAreaA は符号付き面積の合計なので、ねじれた図形では正負が打ち消し合い、
// 実際よりはるかに小さい値(交点が中央なら 0)を返す。その面積は
// 予定薬液量(面積/10 x 散布量)や AgriNote 転記にそのまま流れるため、
// 登録前にここで検出して止める。
const polygonSelfIntersects = pts => {
  if (!Array.isArray(pts) || pts.length < 4) return false;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // 隣り合う辺は端点を共有するので除外する(最後の辺と最初の辺も隣同士)
      if (j === i + 1 || i === 0 && j === n - 1) continue;
      if (segIntersects(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
    }
  }
  return false;
};
// ポリゴンの重心(中心座標)
const polygonCenter = latlngs => {
  if (!Array.isArray(latlngs) || latlngs.length === 0) return null;
  let lat = 0,
    lng = 0;
  // 数値に直してから足す。文字列のまま + すると連結されてしまい、
  // 中心が実在しない場所になって「ナビ」が見当違いの所へ案内する。
  // polygonAreaA は引き算なので自動で数値化されており、そちらと挙動を揃える。
  latlngs.forEach(p => {
    lat += Number(p[0]);
    lng += Number(p[1]);
  });
  return [lat / latlngs.length, lng / latlngs.length];
};
// ねじれ(蝶ネクタイ形)を、頂点の並べ替えだけで直す。座標そのものは1つも動かさない。
//
// ねじれる原因は回り方(時計回り/反時計回り)ではなく、外周をたどる順に打っていない
// ことにある。実測で、同じ四角形を時計回り・反時計回りのどちらで打っても
// polygonSelfIntersects の判定は false で一致する。交差するのは、たとえば
// 左 → 右上 → 左下 → 右 のように、周を一周せず行き来する順で打ったとき。
//
// 重心から見た角度の順に並べ直すと、その並びは必ず一周する順になる。
//
// ただし万能ではない。大きくへこんだ(凹んだ)圃場では、角度順が本人の意図した
// 形と変わることがある。そのため自動では適用せず、ボタンを押したときだけ実行し、
// 履歴に積んで「↩ 1つ戻す」で戻せるようにしている。
// 直しきれなかった場合(並べ替えてもまだ交差する)は呼び出し側で断ること。
const untwistPts = pts => {
  if (!Array.isArray(pts) || pts.length < 4) return pts;
  const c = polygonCenter(pts);
  if (!c) return pts;
  // 経度は緯度が上がるほど実距離が縮む。cos で補正しないと、南北に細長い圃場で
  // 角度が歪んで並び順を間違える
  const k = Math.cos(c[0] * Math.PI / 180) || 1;
  return pts.map((pt, i) => ({
    pt,
    i,
    a: Math.atan2(pt[0] - c[0], (pt[1] - c[1]) * k)
  })).sort((x, y) => x.a - y.a || x.i - y.i) // 同じ角度なら元の順を保つ(並びが毎回変わらないように)
  .map(x => x.pt);
};


// 緯度経度を小数第9位に丸める。
// 地図から受け取る座標は倍精度のままなので 35.68123456789012 のような
// 17桁になり、1頂点で39文字前後を食う。圃場を数十枚登録すると、それだけで
// チーム共有データがスプレッドシート1セルの上限(5万文字)を超えてしまい、
// 「データが大きすぎます」で保存できなくなる。
//
// 桁数は面積のずれから決めている(現実的な圃場3,000枚で実測):
//   7桁 … 最大 0.0147a ずれ、26.3% の圃場で 0.01a 単位の表示が変わる
//   8桁 … 最大 0.0018a ずれ、 3.3%
//   9桁 … 最大 0.0002a ずれ、 0.3%
// 面積は散布量の計算とアグリノート転記に流れる数値なので、
// 丸めのせいで動いてよい値ではない。容量(削減率26%)より、ずれないことを優先する。
const GEO_DIGITS = 1e9;
const roundGeo = n => Math.round(Number(n) * GEO_DIGITS) / GEO_DIGITS;
const roundPts = pts => Array.isArray(pts) ? pts.map(p => [roundGeo(p[0]), roundGeo(p[1])]) : pts;
// 地図に出す面積の文字列。
// 「圃場に登録された面積」を使う。散布量の計算・作業タブ・アグリノート転記で
// 使われるのはこの値なので、地図だけポリゴンから計算し直した別の数字を出すと、
// 同じ圃場に2つの面積が見えることになる(データベースで面積を手直しすると必ずずれた)。
// 単位設定(a/ha/反/町)も他の画面と揃える。以前は "a" 固定で、
// 反や町に設定していても地図だけアール表示のままだった。
// 名前の末尾にある数字を読む。「嘉島①」も「嘉兒52」も同じやり方で扱えるよう、
// 先に NFKC を通す(丸数字①はNFKCで "1" になる)。数字がなければ null。
const nameNumber = name => {
  const m = String(name || "").normalize("NFKC").match(/(\d+)\D*$/);
  return m ? parseInt(m[1], 10) : null;
};
// 地区の名前から、連番の接頭辞の初期値を探す。
// 全件の共通部分を取ると、別の名前が1件混ざっているだけで空になる。
// 末尾の数字を落とした形で数えて、一番多いものを使う。
const commonNamePrefix = names => {
  const count = new Map();
  (names || []).forEach(n => {
    const base = String(n || "").normalize("NFKC").replace(/[\d\s\-_.]+\D*$/, "").trim();
    if (!base) return;
    count.set(base, (count.get(base) || 0) + 1);
  });
  let best = "",
    n = 0;
  count.forEach((v, k) => {
    if (v > n) {
      n = v;
      best = k;
    }
  });
  return best;
};

const fieldAreaText = (f, unitKey) => {
  const a = f && f.areaA;
  if (a === "" || a == null || !(parseFloat(a) > 0)) return "面積未設定";
  return dispArea(a, unitKey) + " " + areaSuffix(unitKey);
};
// 登録面積と、囲んだ形から計算した面積が食い違っているか。
// 地図が登録面積を出すようになったぶん、ずれが黙って隠れないよう一覧で知らせる。
// 食い違う理由は「データベースで面積だけ手で直した」場合がほとんど。
const measuredAreaIfOff = f => {
  const a = parseFloat(f && f.areaA);
  if (!(a > 0) || !Array.isArray(f.polygon) || f.polygon.length < 3) return null;
  const m = polygonAreaA(f.polygon);
  if (!(m > 0)) return null;
  return Math.abs(m - a) / a >= 0.01 ? m : null; // 1%以上のずれだけ出す
};
// 圃場1件ぶんの座標をまとめて丸める(ポリゴンと中心座標)
const compactField = f => {
  if (!f || !Array.isArray(f.polygon)) return f;
  return {
    ...f,
    polygon: roundPts(f.polygon),
    center: Array.isArray(f.center) ? [roundGeo(f.center[0]), roundGeo(f.center[1])] : f.center
  };
};
// ---- 作図中の頂点編集ヘルパ(地図ライブラリに依存しない純関数) ----
// Google版・Leaflet版の両方から同じロジックを使うため、ここに切り出してある
const DRAW_HISTORY_MAX = 50; // 作図中しか持たない履歴。際限なく溜めない
// i番目の頂点を動かした配列を返す
const ptsMove = (pts, i, lat, lng) => pts.map((q, qi) => qi === i ? [lat, lng] : q);
// i番目の頂点を消した配列を返す
const ptsRemove = (pts, i) => pts.filter((q, qi) => qi !== i);
// 辺edgeIndex(頂点edgeIndexと次の頂点の間)に頂点を差し込む。
// 末尾の辺は「最後→最初」なので splice(length,...) となり結果的に末尾追加になる
const ptsInsert = (pts, edgeIndex, lat, lng) => {
  const next = pts.slice();
  next.splice(edgeIndex + 1, 0, [lat, lng]);
  return next;
};
// 各辺の中点。2点のときは辺が1本だけ、3点以上は「最後→最初」の辺も含める。
// 0〜1点のときは辺が無いので空配列
const drawMidpoints = pts => {
  if (!Array.isArray(pts) || pts.length < 2) return [];
  const edges = pts.length === 2 ? 1 : pts.length;
  const out = [];
  for (let i = 0; i < edges; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const lat = (parseFloat(a[0]) + parseFloat(b[0])) / 2;
    const lng = (parseFloat(a[1]) + parseFloat(b[1])) / 2;
    if (!isFinite(lat) || !isFinite(lng)) continue; // 壊れた座標では中点を出さない
    out.push({
      edge: i,
      lat,
      lng
    });
  }
  return out;
};
// 履歴に1手積む。上限を超えたら古いものから捨てる
const pushDrawHistory = (stack, pts) => {
  const next = stack.concat([pts]);
  return next.length > DRAW_HISTORY_MAX ? next.slice(next.length - DRAW_HISTORY_MAX) : next;
};
// スマホの地図アプリでナビを開くURL(現在地→目的地)
const naviUrl = center => center ? "https://www.google.com/maps/dir/?api=1&destination=" + center[0] + "," + center[1] + "&travelmode=driving" : "#";
// 圃場から目的地の座標を得る。center が未設定でもポリゴンがあれば重心を使う
// (作業タブは resolveWork が圃場マスタの実体を返すため、そのまま渡せる)
const fieldCenter = f => f ? f.center || polygonCenter(f.polygon) : null;

// ── 圃場の重複を疑う(v9.29) ──────────────────────────
//
// 圃場IDは端末ごとの採番(uid())。同じ田んぼを2台がそれぞれ登録すると
// 別IDの別圃場になり、作業ID(日付＋圃場ID)も別になるので、防除記録にも
// 別の行として並ぶ。上書きで合流しないため、重複は消えずに増え続ける。
// 実データの台帳で「記録IDが重なっている行 0件」なのに同じ圃場名が
// 2行あったのは、この形だと説明が付く。
//
// ここでやるのは「疑い」を出すところまで。どれを残すかは人が決める。
// 自動で統合しない(共有データを書き換え、他の端末にも及ぶため)。

// 名前を突き合わせる形に揃える。全角半角・前後と中の空白・区切り記号の
// 違いを吸収する。丸数字は落とさない。地区の連番に使っていて、
// 「波野①」と「波野②」は別の圃場だから(ここを潰すと全部1組になる)
const normalizeFieldName = name => (name || "").normalize("NFKC")
  .replace(/[\s　]+/g, "")
  .replace(/[・･,、.。\-ー_\/／()（）]/g, "");

// 2点の距離(m)。どちらかが無ければ null。
// 半径はその緯度の曲率半径を使う(面積計算と同じ考え方・v9.21)
const centerDistanceM = (a, b) => {
  if (!a || !b || a[0] == null || b[0] == null) return null;
  const toRad = d => d * Math.PI / 180;
  const lat1 = Number(a[0]), lng1 = Number(a[1]);
  const lat2 = Number(b[0]), lng2 = Number(b[1]);
  if (!isFinite(lat1) || !isFinite(lng1) || !isFinite(lat2) || !isFinite(lng2)) return null;
  const R = earthRadiusAt((lat1 + lat2) / 2);
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
};

// 「近い」の目安は圃場の大きさに比例させる(v9.32)。
//
// v9.29 は 30m の固定値だった。実データで 4組 出たうち 3組が誤検出で、
// すべて「嘉島(北側)23 と 24」のような連番の隣り合う田んぼだった。
// 3.18a の圃場は一辺およそ 17.8m しかないので、隣の田んぼでも重心は
// 30m 以内に入る。固定値では小さい圃場ほど誤検出する。
//
// 同じ田んぼを二重に囲んだのなら重心はほぼ重なる。隣の田んぼなら、
// 重心の間隔はおおむね一辺ぶん(実データで 17.8〜47.3m)離れる。
// そこで「その圃場の相当半径 × DUP_NEAR_RATIO」を距離のしきい値にする。
// 相当半径 = √(面積 ÷ π)。実データでの値:
//   3.18a → 10.1m(しきい値 5.0m) / 12.39a → 19.9m(7.9m) / 22.4a → 26.7m(10.7m)
// 下限を置くのは、面積が未登録・極小の圃場で 0m になるのを防ぐため。
const DUP_NEAR_RATIO = 0.4;
const DUP_NEAR_MIN_M = 5;
// 広さの差。v9.29 の 20% では 3.18a と 3.91a(18.7%差)の別圃場を束ねていた。
// 実データの本当に近い組は 12.39a と 12.14a(2.0%差)なので 10% に締める
const DUP_AREA_RATIO = 0.1;
// 面積(a)から相当半径(m)を出す。1a = 100m2
const equivRadiusM = areaA => Math.sqrt((Number(areaA) || 0) * 100 / Math.PI);

// 重複の疑いを組にして返す。返すのは [{ why, fields:[...] }]。
// why は "name"(名前が一致) か "near"(近くて同じ広さ)。
// 1つの圃場が2つの組に入らないようにする。入ると統合の操作が壊れる
const duplicateFieldGroups = fields => {
  const list = (fields || []).filter(f => f && f.id !== undefined && f.id !== null);
  const groupOf = new Map();   // 圃場ID → 組の添字
  const groups = [];
  const join = (a, b, why) => {
    const ga = groupOf.get(a.id), gb = groupOf.get(b.id);
    if (ga !== undefined && gb !== undefined) {
      if (ga === gb) return;
      // 別々の組に入っていたら片方へ寄せる。寄せないと同じ圃場が
      // 2つの組に出たままになる
      groups[gb].fields.forEach(f => {
        groups[ga].fields.push(f);
        groupOf.set(f.id, ga);
      });
      groups[gb].fields = [];
      return;
    }
    if (ga !== undefined) {
      groups[ga].fields.push(b);
      groupOf.set(b.id, ga);
      return;
    }
    if (gb !== undefined) {
      groups[gb].fields.push(a);
      groupOf.set(a.id, gb);
      return;
    }
    groups.push({ why: why, fields: [a, b] });
    groupOf.set(a.id, groups.length - 1);
    groupOf.set(b.id, groups.length - 1);
  };
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      // 広さが近いことは、名前が同じ場合も含めて必ず要る(v9.34)。
      //
      // v9.32 までは「名前が一致すれば離れていても疑う」としていたが、
      // 実データの「まさのり畑」41.88a と 85.35a は同じ名前の別の田んぼだった。
      // 人の名前を冠した田んぼが複数あるのは普通で、名前だけでは決められない。
      // 同じ田んぼを二重に登録したのなら、囲み方の差はあっても広さが倍には
      // ならない。片方でも面積が未登録なら判断できないので疑わない。
      const aa = Number(a.areaA) || 0, ab = Number(b.areaA) || 0;
      if (aa <= 0 || ab <= 0) continue;
      if (Math.abs(aa - ab) / Math.max(aa, ab) > DUP_AREA_RATIO) continue;
      // 名前が一致するなら、離れていても疑う。同じ田んぼを別の位置で
      // 囲み直していることがあるので、そこは位置より名前を信じる
      const na = normalizeFieldName(a.name), nb = normalizeFieldName(b.name);
      if (na && na === nb) {
        join(a, b, "name");
        continue;
      }
      // 名前が違うときは、重心が近いものだけ疑う
      const d = centerDistanceM(fieldCenter(a), fieldCenter(b));
      if (d === null) continue;
      // しきい値は小さいほうの圃場に合わせる。大きいほうに合わせると、
      // 大きな圃場の隣にある小さな圃場を巻き込む
      const near = Math.max(DUP_NEAR_MIN_M,
        Math.min(equivRadiusM(aa), equivRadiusM(ab)) * DUP_NEAR_RATIO);
      if (d > near) continue;
      join(a, b, "near");
    }
  }
  return groups.filter(g => g.fields.length > 1);
};
// ナビボタン。座標が無い圃場でもボタン自体は出して登録方法を案内する。
// href="#" だと画面が飛んでしまうので、座標が無いときは a ではなく button にする
const naviLink = (center, style, label) => center ? /*#__PURE__*/React.createElement("a", {
  href: naviUrl(center),
  target: "_blank",
  rel: "noopener noreferrer",
  style: style
}, label) : /*#__PURE__*/React.createElement("button", {
  type: "button",
  onClick: () => alert("この圃場はまだ地図に登録されていません。地図タブの「✏ 圃場を囲む」で位置を登録するとナビが使えます。"),
  style: {
    ...style,
    border: "none",
    cursor: "pointer",
    opacity: .45
  }
}, label);
// L値 → 表示文字列(単位記号なし)
const dispVol = (lVal, unitKey) => {
  const u = volUnit(unitKey);
  const v = (parseFloat(lVal) || 0) * u.perL;
  return fmt(v, u.digits);
};
const volSuffix = unitKey => ({
  L: "L",
  mL: "mL",
  kg: "kg",
  g: "g"
})[unitKey] || "L";
const today = () => {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
};
// 受け取った日付を "yyyy-MM-dd" に揃える。
// スプレッドシートは "2026-08-26" をセルに入れた時点で日付として解釈するため、
// 版によっては "Wed Aug 26 2026 ..." や ISO 文字列で返ってくることがある。
// そのまま作業に入れると「その日の作業(workDate === 選んでいる日)」に
// 一致せず、本日の圃場が一覧から消える。ここで必ず通す。
const ymd = v => {
  const t = String(v == null ? "" : v).trim();
  if (!t) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const d = new Date(t);
  if (isNaN(d.getTime())) return "";
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
};
const shiftDate = (dateStr, days) => {
  const parts = dateStr.split("-").map(Number);
  const dt = new Date(parts[0], parts[1] - 1, parts[2] + days);
  return dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
};
const dateLabel = dateStr => {
  const parts = dateStr.split("-").map(Number);
  const w = ["日", "月", "火", "水", "木", "金", "土"][new Date(parts[0], parts[1] - 1, parts[2]).getDay()];
  return parts[1] + "月" + parts[2] + "日(" + w + ")";
};
let uid = 100;
const newChem = () => ({
  id: uid++,
  name: "",
  form: "sc",
  use: "fungicide",
  ratio: "",
  // 10aあたりの薬量(mL)。調合タブで倍率と相互に変換するためだけに持つ(v9.39)。
  // ラベルは「8倍・10aあたり0.8L」のように、倍率と散布量の組で書かれている。
  // 散布量を別の値に寄せると倍率も変わるので、その引き直しを手計算させない
  mlPer10a: "",
  // 使用液量(散布液量)の範囲(L/10a)。混用のとき、全剤の範囲の共通部分が
  // 「使える面積あたりの投下量(V)」になる(v9.44)。任意入力。
  vMin: "",
  vMax: ""
});
// 倍率 ⇄ 10aあたりの薬量。どちらも「10aあたり何mLの薬剤を撒くか」を
// 別の書き方で表しているだけ。散布量(L/10a)が決まって初めて相互に変換できる。
//   10aあたり薬量(mL) = 散布量(L/10a) × 1000 ÷ 倍率
//   倍率             = 散布量(L/10a) × 1000 ÷ 10aあたり薬量(mL)
// 例: 8倍・0.8L/10a の薬剤は 10aあたり100mL。1L/10a に寄せるなら 10倍になる
const doseFromRatio = (ratePer10a, ratio) => {
  const rate = parseFloat(ratePer10a) || 0;
  const r = parseFloat(ratio) || 0;
  if (!(rate > 0) || !(r > 0)) return "";
  return Math.round(rate * 1000 / r * 100) / 100;
};
const ratioFromDose = (ratePer10a, mlPer10a) => {
  const rate = parseFloat(ratePer10a) || 0;
  const ml = parseFloat(mlPer10a) || 0;
  if (!(rate > 0) || !(ml > 0)) return "";
  return Math.round(rate * 1000 / ml * 100) / 100;
};
const load = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};
// 保存に失敗したことを画面へ出すための受け口。
// save() はトップレベルなので flash を直接呼べない。App が起動時に差し込む。
// v8.83までは console.error だけで黙っていた。React の状態は更新済みなので
// 画面には入ったように見え、開き直して初めて消えているのに気づく(v8.84)。
let saveFailHook = null;
const save = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.error(e);
    // 例外の名前は端末で違う。code 22 / 1014 も同じ意味で使われる
    const full = !!e && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22 || e.code === 1014);
    if (saveFailHook) saveFailHook(full ? "端末の保存領域がいっぱいです。いま入れた内容は保存されていません。設定タブの「データ管理」で書き出してから、古い日の作業を減らしてください" : "保存に失敗しました。いま入れた内容は画面にしか残っていません");
    return false;
  }
};

// ── この端末の表示から外した圃場(v9.18) ──
// 「削除」ではなく表示フィルタ。tankmix:fields の中身は減らさない。
//
// なぜ消さないか:
//   保存データから消しても圃場は戻ってくる。pull は手元に無いIDを
//   新規として入れ直し、cloudLoad は全件を入れ直す(どちらも実測で確認)。
//   墓標を書けば消せるが、それは他の全端末とサーバーからも消すことになり、
//   「この端末だけ」という要求に合わない。
//
// IDは数値で入っている場所と文字列で入っている場所があるので、
// 鍵は必ず String に寄せてから比べる。
const EXCLUDED_KEY = "tankmix:excluded";
const normalizeExcluded = list => {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  list.forEach(v => {
    if (v === null || v === undefined || v === "") return;
    const k = String(v);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(k);
  });
  return out;
};
const applyExclusion = (fields, excluded) => {
  const set = new Set(normalizeExcluded(excluded));
  if (!set.size) return Array.isArray(fields) ? fields.slice() : [];
  return (fields || []).filter(f => !set.has(String(f.id)));
};
const toggleExcluded = (excluded, ids, on) => {
  const cur = normalizeExcluded(excluded);
  const keys = normalizeExcluded(ids);
  if (!on) {
    const drop = new Set(keys);
    return cur.filter(k => !drop.has(k));
  }
  return normalizeExcluded(cur.concat(keys));
};

// ── 端末ID ──
// 「どの端末が書いたか」を残すための識別子。記録者名は同じ名前を複数台に
// 入れられるうえ後から変えられるので、送信元の区別には使えない。
// 認証ではないので乱数の質は問わない(認証は合言葉が担う)。
const deviceId = (() => {
  let v = "";
  try {
    v = localStorage.getItem("tankmix:deviceid") || "";
    if (!v) {
      v = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      localStorage.setItem("tankmix:deviceid", v);
    }
  } catch (e) {
    // プライベートブラウズ等で localStorage が使えない端末。
    // その場で作った値を使う(起動のたびに変わるが、送信自体は通る)
    v = "d-tmp-" + Math.random().toString(36).slice(2, 8);
  }
  return v;
})();

// 同期の時刻はすべて ISO8601 の文字列で持つ。文字列にしておくと辞書順の比較が
// そのまま時刻の比較になり、サーバー側(GAS)と同じ判定が書ける。
const nowIso = () => new Date().toISOString();

// ── 変わったレコードにだけ updatedAt を打つ ──
// 保存のたびに配列全体へ現在時刻を入れると、触っていないレコードまで
// 「自分のほうが新しい」と主張してしまい、他の端末の変更を踏み潰す。
// 前の配列と中身を比べ、実際に変わったものだけに時刻を入れる。
// updatedAt / pushedAt は比較から除く(これ自体が変わったことを変更と数えると
// 保存のたびに時刻が進み続けて止まらない)。
const SYNC_META = ["updatedAt", "pushedAt"];
const syncFingerprint = o => {
  const c = {};
  Object.keys(o).sort().forEach(k => {
    if (SYNC_META.indexOf(k) < 0) c[k] = o[k];
  });
  return JSON.stringify(c);
};
const stampUpdated = (next, prev) => {
  const before = new Map((prev || []).map(x => [x.id, x]));
  const at = nowIso();
  return next.map(x => {
    const old = before.get(x.id);
    if (old && syncFingerprint(old) === syncFingerprint(x)) {
      // 中身が同じなら時刻は動かさない。ただし「動かさない」は
      // 「渡された値をそのまま使う」ではない。古い配列を元に保存されると
      // updatedAt が過去へ戻り、pushedAt のほうが新しいという状態ができる。
      // そうなると一度送信した時点で updatedAt === pushedAt になってしまい、
      // 中身が違うのに送信済みと判定されて、サーバーとの食い違いが永久に固まる。
      // 保存されている側の時刻を正とする。
      return {
        ...x,
        updatedAt: old.updatedAt || x.updatedAt || at,
        pushedAt: old.pushedAt
      };
    }
    return {
      ...x,
      updatedAt: at
    };
  });
};

// ── 未送信の判定(v9.15でトップレベルに出した) ──
//
// 「未送信」には意味が2つある。
//   pendingOf   … 中身の更新が pushedAt に追いついていないもの
//                 (updatedAt !== pushedAt。圃場・薬剤・作業すべてに使う汎用の判定)
//   isPending   … 台帳(防除記録)の印(synced/reportSynced/unreportPending)が
//                 まだ立っていないもの(作業だけの判定。画面の「未送信◯件」
//                 バッジと送信ボタンの件数表示に使う)
// v9.14までは、台帳への送信(旧 syncPending)がこの2つ目の印だけを見て動いていた
// ので一致していたが、v9.15で送信経路を pushProgress(pendingOf)一本にしたところ、
// 次の手順で食い違いが起きることが分かった(実機未確認・コード読解で発見)。
//
//   1. 端末Aが圏外で作業Wを追加 → synced:false / pushedAt 未設定。
//      自動送信は失敗して印は立たない
//   2. 同チームの端末Bが同じWを編集して送信 → サーバーの updatedAt が進む
//   3. 端末Aが復帰し、pull で受信 → itemToWork() が pushedAt を
//      サーバーの updatedAt に合わせる一方、synced は「この端末の事情」として
//      old.synced(=false)のまま残す(itemToWorkのコメント参照)
//   4. 結果、pendingOf からは外れる(updatedAt===pushedAt)のに
//      isPending には残り続ける(synced が false のまま)
//
// pushProgress が pendingOf だけを見ていると③以降ずっと送られず、
// 画面の「未送信」表示だけが残り続けて自己修復しない。
// progressTargets はこの2つを合わせて「送るべきもの」を決める
// (App側からはトップレベルの pendingOf/isPending/progressTargets を直接使う)。
const pendingOf = list => (list || []).filter(x => x && x.updatedAt && x.updatedAt !== x.pushedAt);
const isPending = w => !w.synced || w.reported && !w.reportSynced || !!w.unreportPending;
const progressTargets = works => {
  const byId = new Map();
  pendingOf(works).forEach(w => byId.set(w.id, w));
  (works || []).filter(w => w && isPending(w)).forEach(w => byId.set(w.id, w));
  return Array.from(byId.values());
};

// ── 削除の墓標(トゥームストーン) ──
// 端末Aで消しただけでは、端末Bは「自分が持っている＝まだある」としか判断できず、
// 次の同期で消したはずのものが復活する。消したという事実そのものを送るために、
// IDと時刻だけを残す。実データは消えるので容量は増えない。
// 薬剤のIDは「名前を正規化した文字列」。薬剤はもともと名前が主キーで、
// 別の端末で同じ薬剤を登録しても同じIDになる必要がある。
// 連番や乱数を使うと、同じ薬剤が2件に分裂して戻らなくなる。
const chemIdOf = c => normalizeChemName(c.name || "");
// 旧バージョンで登録した薬剤にIDと時刻を付ける(起動時に1度だけ)。
// 付けないと pendingOf に拾われず、一度も共有されないままになる。
const migrateChems = list => (Array.isArray(list) ? list : []).map(c => c.id && c.updatedAt ? c : {
  ...c,
  id: c.id || chemIdOf(c),
  updatedAt: c.updatedAt || nowIso()
});

// 自動取得の間隔として選べる値(秒)。0は「自動で取らない」。
const PULL_SEC_CHOICES = [0, 10, 15, 30, 60, 180];
const PULL_SEC_LABELS = {
  0: "自動で取らない(手動だけ)",
  10: "10秒ごと",
  15: "15秒ごと",
  30: "30秒ごと",
  60: "1分ごと",
  180: "3分ごと"
};

const TOMB_KEY = "tankmix:tombs";
const TOMB_MAX = 500; // 古い墓標から捨てる。復活は「同期していない端末が残っていた」時だけ起きる
const loadTombs = () => {
  const t = load(TOMB_KEY, {
    fields: [],
    works: [],
    chems: []
  });
  return {
    fields: Array.isArray(t.fields) ? t.fields : [],
    works: Array.isArray(t.works) ? t.works : [],
    chems: Array.isArray(t.chems) ? t.chems : []
  };
};
const addTomb = (kind, ids) => {
  const t = loadTombs();
  const at = nowIso();
  const seen = new Set(t[kind].map(x => String(x.id)));
  (Array.isArray(ids) ? ids : [ids]).forEach(id => {
    if (seen.has(String(id))) return;
    seen.add(String(id));
    t[kind].push({
      id,
      updatedAt: at,
      deleted: true
    });
  });
  if (t[kind].length > TOMB_MAX) t[kind] = t[kind].slice(t[kind].length - TOMB_MAX);
  save(TOMB_KEY, t);
};

// 一意なID発行。Date.now()+乱数だと、地区からの一括投入のように同じミリ秒で
// 複数まとめて作るときIDが衝突し、別の圃場を書き換えてしまう事故が起きるため、
// 必ず前回より大きい値を返すカウンタ方式にしている。
let __lastId = 0;
// 作業のIDを「日付＋圃場ID」から決める。
// 端末ごとに Date.now() で採番していた頃は、AとBが同じ日に同じ圃場を
// 登録すると別のIDになり、同期すると両方が残って2行に増えていた
// (実測: 圃場１枚をA・Bで登録して同期 → 両端末とも「作業リスト(2件)」)。
// 内容から決めれば、どの端末で作っても同じ１行になる。
//
// ★数値で作ること。Code.gs の workObj_ が id を Number(r[0]) で読むので、
//   文字列のIDにすると受け取った側で NaN になる。
// FNV-1a を時を変えて2本回し、53bit に収める。数千件規模で衝突する見込みはない。
// 受け取った1件を、手元の1件で押しとどめるか。true なら適用しない。
//
// GAS は pull の基準時刻を少し手前にずらして返す(Code.gs の PULL_LAG_MS)。
// 押し込み中の行を取りこぼさないための措置だが、代わりに直近の行が毎回
// 配り直される。編集日時が進んでいないものまで適用すると、中身は同じなのに
// 保存と再描画が毎回走り、受信件数の表示も嘘になる。
//
// 編集日時が両方入っていれば「同じかそれより古い」で止める。同じ編集日時は
// 同じ編集なので、適用しても結果は変わらない。
// 片方が空のときは従来どおり「手元のほうが新しければ残す」だけにする。
// 空を「最も古い」と見なすため、空 vs 空は止めない(初期データを取りこぼさない)。
const keepLocalEdit = (oldAt, incAt) => {
  const a = String(oldAt || ""),
    b = String(incAt || "");
  if (a && b) return a >= b;
  return a > b;
};

// ══════════ Supabase へのつなぎ(v9.49・移行の段階2) ══════════
//
// GAS と同じ形の依頼(pushWorks / pull / progress …)を受け取り、
// Supabase の関数(tm_push / tm_pull)に読み替えて、GAS と同じ形で返す。
// 呼び出し側(pushItems・pullSharedSync など)は送り先がどちらでも変わらない。
//
// GAS との一番の違いは「どちらの編集を採るか」の決め方。
// GAS は端末の時計(updatedAt)で比べるので、時計がずれた端末の編集が黙って負ける。
// Supabase はサーバーが振る番号 rev で決める。端末は最後に見た rev を baseRev として
// 添えて送り、その後に他の端末が書いていれば採られずに conflicts で返ってくる。
//
// ただし受信側の取り込み(pullSharedSync)は今も updatedAt で比べている。
// そこを書き換えずに済むよう、ここで受け取った行の updatedAt を整えてから渡す:
//   ・この端末がまだ送っていない編集を持つ行 … 渡さない(送ったときに衝突として扱う)
//   ・それ以外で、サーバーで新しくなった行 … 手元より新しい updatedAt にして渡す
// これで「時計が遅れている端末の編集が、取り込みで無視され続ける」ことが無くなる。
const SB_URL = "https://iyssfgchyczietfbnuqy.supabase.co";
// 公開用のキー(publishable key)。ブラウザに置く前提のもので、秘密ではない。
// 読み書きできる範囲は、データベース側の権限(RLS と関数の中の確認)で決まる
const SB_KEY = "sb_publishable_f9CLojC9XaAzoke8Z2KpKg_nG_CY42w";
const SB_KINDS = {
  pushFields: "fields",
  pushWorks: "works",
  pushChems: "chems"
};
// 作業のうち「実績の欄」。tm_push の k_report と同じ並び。ここ以外が「予定の欄」
const SB_REPORT_KEYS = ["status", "sprayedL", "reportAreaA", "reportedAt", "reportMemo", "by"];
// 中身の比較から外す欄。送るたびに変わるだけで、編集ではない
const SB_VOLATILE = ["updatedAt", "deviceId", "baseRev", "touch", "deleted"];
// キーの順番によらず同じ文字列になる JSON
const sbStable = v => {
  if (Array.isArray(v)) return "[" + v.map(sbStable).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ":" + sbStable(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
};
const sbHash = v => {
  const s = sbStable(v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
// 1件の中身を「予定の欄」(p)と「実績の欄」(q)の指紋にする。
// 圃場・薬剤は欄を分けないので p だけ。by(送った人)も編集ではないので外す。
// 作業の status は planned と mixed を区別しない。薬剤を足すと mixed になるが、
// それは予定の編集で、実績(散布済かどうか)には触れていないため
const sbGroups = (kind, item) => {
  const plan = {},
    rep = {};
  Object.keys(item || {}).forEach(k => {
    if (SB_VOLATILE.indexOf(k) >= 0) return;
    if (kind !== "works") {
      if (k !== "by") plan[k] = item[k];
      return;
    }
    if (SB_REPORT_KEYS.indexOf(k) < 0) plan[k] = item[k];else rep[k] = k === "status" ? item[k] === "done" ? "done" : "" : item[k];
  });
  return kind === "works" ? {
    p: sbHash(plan),
    q: sbHash(rep)
  } : {
    p: sbHash(plan)
  };
};
// 前回サーバーと揃えた指紋(prev)と比べて、触った欄を返す。
// null は「分からないので両方」、[] は「何も変えていない」
const sbTouch = (kind, item, prev) => {
  if (!prev || !prev.p) return null;
  const g = sbGroups(kind, item);
  const out = [];
  if (g.p !== prev.p) out.push("plan");
  if (kind === "works" && g.q !== prev.q) out.push("report");
  return out;
};
// 受け取った1行を、取り込み側(updatedAt で比べる)に渡せる形にする。
// local は手元の同じ ID の1件(無ければ null)。null を返したら渡さない
const sbAdoptRow = (row, local) => {
  const data = {
    ...(row.data || {}),
    id: row.id,
    deleted: !!row.deleted
  };
  if (local && local.updatedAt && local.updatedAt !== local.pushedAt) return null;
  const mine = String(local && local.updatedAt || "");
  if (local && String(data.updatedAt || "") <= mine) data.updatedAt = mine + "~";
  return data;
};
// 端末ごとの状態。チームを変えたら捨てる(rev はチームの中でしか意味がない)
const SB_STATE_KEY = "tankmix:sbstate";
// 並行運用で「必ず上書きする」ときの baseRev。サーバーの rev はこれを超えない
const SB_FORCE_REV = "999999999999999999";
const SB_SESSION_KEY = "tankmix:sbsession";
const sbEmptyState = team => ({
  team,
  cursor: 0,
  rows: {
    fields: {},
    works: {},
    chems: {}
  },
  force: {
    fields: [],
    works: [],
    chems: []
  }
});
const makeSbBackend = opt => {
  const url = opt.url,
    key = opt.key,
    fetchFn = opt.fetchFn,
    store = opt.store;
  const now = opt.now || (() => Date.now());
  const readJson = (k, fb) => {
    try {
      const v = store.getItem(k);
      return v ? JSON.parse(v) : fb;
    } catch (e) {
      return fb;
    }
  };
  const writeJson = (k, v) => {
    try {
      store.setItem(k, JSON.stringify(v));
    } catch (e) {/* 容量不足。次回は送り直しになるだけ */}
  };
  const loadState = team => {
    const s = readJson(SB_STATE_KEY, null);
    return s && s.team === team && s.rows ? s : sbEmptyState(team);
  };
  // 通信できなかったときだけ null。応答があれば {status, body}
  const req = async (path, init) => {
    try {
      const res = await fetchFn(url + path, init);
      const text = await res.text();
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch (e) {
        body = text;
      }
      return {
        status: res.status,
        body
      };
    } catch (e) {
      return null;
    }
  };
  const authHeaders = tok => ({
    apikey: key,
    Authorization: "Bearer " + (tok || key),
    "Content-Type": "application/json"
  });
  const keepSession = b => {
    const s = {
      at: b.access_token,
      rt: b.refresh_token,
      exp: b.expires_at ? b.expires_at * 1000 : now() + (b.expires_in || 3600) * 1000,
      uid: b.user && b.user.id || ""
    };
    writeJson(SB_SESSION_KEY, s);
    return s;
  };
  class SbError extends Error {}
  // 同時に何本も呼ばれても、ログインは1回にまとめる(匿名ユーザーが増えないように)
  let sessionP = null;
  const signIn = async force => {
    let s = readJson(SB_SESSION_KEY, null);
    if (s && s.at && !force && s.exp - 60000 > now()) return s;
    if (s && s.rt) {
      const r = await req("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          refresh_token: s.rt
        })
      });
      if (!r) return null;
      if (r.status === 200 && r.body && r.body.access_token) return keepSession(r.body);
      // 更新用の鍵が使えなくなっていたら、新しく匿名で入り直す。
      // チームへの参加もやり直しになるが、データはチームに付いているので失わない
    }
    const r = await req("/auth/v1/signup", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        data: {}
      })
    });
    if (!r) return null;
    if (r.status === 200 && r.body && r.body.access_token) return keepSession(r.body);
    const code = r.body && (r.body.error_code || r.body.code || r.body.msg) || r.status;
    throw new SbError(code === "anonymous_provider_disabled" ? "Supabaseで匿名ログインが無効です。管理画面のAuthentication→Sign In / Providersで「Allow anonymous sign-ins」をオンにしてください" : "ログインに失敗しました(" + code + ")");
  };
  const session = force => {
    if (!sessionP) sessionP = signIn(force).finally(() => {
      sessionP = null;
    });
    return sessionP;
  };
  // RPC を呼ぶ。期限切れなら鍵を更新して1回だけやり直す。
  // 戻り値は応答の中身。通信できなければ null
  const rpc = async (name, args) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const s = await session(attempt > 0);
      if (!s) return null;
      const r = await req("/rest/v1/rpc/" + name, {
        method: "POST",
        headers: authHeaders(s.at),
        body: JSON.stringify(args)
      });
      if (!r) return null;
      if (r.status === 200) return r.body;
      if (r.status === 401 && attempt === 0) continue;
      const b = r.body || {};
      throw new SbError(b.code === "42501" ? "not a member" : b.message || "HTTP " + r.status);
    }
    return null;
  };
  // チームへの参加。端末(ログインのユーザー)ごとに1回でよいので覚えておく
  const join = async (team, by, device) => {
    const s = await session(false);
    if (!s) return null;
    const mark = s.uid + "|" + team;
    if (store.getItem("tankmix:sbjoined") === mark) return true;
    const r = await rpc("tm_join", {
      p_team: team,
      p_recorder: by || "",
      p_device: device || ""
    });
    if (!r) return null;
    try {
      store.setItem("tankmix:sbjoined", mark);
    } catch (e) {/* 次回もう一度参加するだけ */}
    return true;
  };
  // 参加済みの印が古い(別の端末で入り直した等)と not a member になる。参加し直して1回だけやり直す
  const asMember = async (team, body, fn) => {
    if (!(await join(team, body.by, body.deviceId))) return null;
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof SbError) || e.message !== "not a member") throw e;
      store.removeItem("tankmix:sbjoined");
      if (!(await join(team, body.by, body.deviceId))) return null;
      return await fn();
    }
  };
  const push = async (kind, body) => {
    const team = String(body.team || "").trim();
    const st = loadState(team);
    const rows = st.rows[kind];
    const items = Array.isArray(body.items) ? body.items : [];
    const out = [],
      sentItems = {};
    let same = 0;
    items.forEach(it => {
      const id = String(it.id);
      const e = rows[id];
      if (it.deleted) {
        out.push({
          ...it,
          baseRev: e ? e.r : 0
        });
        sentItems[id] = it;
        return;
      }
      const touch = sbTouch(kind, it, e);
      // 中身が前回揃えたときと同じなら送らない。送ると rev だけ進み、
      // 他の端末の編集と重なったように見えてしまう
      if (touch && touch.length === 0) {
        same++;
        return;
      }
      const o = {
        ...it,
        baseRev: e ? e.r : 0
      };
      if (touch && kind === "works") o.touch = touch;
      out.push(o);
      sentItems[id] = o;
    });
    let res = {
      applied: [],
      conflicts: []
    };
    if (out.length) {
      res = await asMember(team, body, () => rpc("tm_push", {
        p_kind: kind,
        p_team: team,
        p_items: out
      }));
      if (!res) return null;
    }
    // 他の端末の分を読み込み直してから書く(送っている間に受信が走っていることがある)
    const st2 = loadState(team);
    const rows2 = st2.rows[kind];
    (res.applied || []).forEach(a => {
      const id = String(a.id);
      const it = sentItems[id];
      const e = rows2[id] || {
        r: 0,
        s: 0
      };
      const partial = kind === "works" && it && Array.isArray(it.touch) && it.touch.length < 2;
      // 一部の欄だけ送ったときは、サーバー側で他の端末の欄と合わさっている。
      // s(見た番号)を進めず、次の受信でその合わさった中身を取り込ませる
      rows2[id] = {
        ...e,
        r: Math.max(e.r || 0, a.rev),
        s: partial ? e.s || 0 : Math.max(e.s || 0, a.rev),
        ...(it ? sbGroups(kind, it) : {})
      };
    });
    (res.conflicts || []).forEach(c => {
      const id = String(c.id);
      rows2[id] = {
        r: c.rev,
        s: c.rev,
        ...sbGroups(kind, c.data || {})
      };
      st2.force[kind] = (st2.force[kind] || []).filter(x => String(x.id) !== id).concat([{
        id,
        rev: c.rev,
        deleted: !!c.deleted,
        data: c.data || {}
      }]);
    });
    writeJson(SB_STATE_KEY, st2);
    return {
      ok: true,
      sent: items.length,
      same,
      conflicts: (res.conflicts || []).length,
      // GAS の台帳の有無を見ている呼び出し側向け。Supabase では台帳は作業から作る(tm_ledger)
      ledgerAdded: 0,
      ledgerUpdated: 0
    };
  };
  const pull = async body => {
    const team = String(body.team || "").trim();
    const got = {
      fields: [],
      works: [],
      chems: []
    };
    let cursor = loadState(team).cursor || 0;
    for (let i = 0; i < 20; i++) {
      const r = await asMember(team, body, () => rpc("tm_pull", {
        p_team: team,
        p_since: cursor
      }));
      if (!r) return null;
      ["fields", "works", "chems"].forEach(k => {
        (r[k] || []).forEach(x => got[k].push(x));
      });
      // 直近60秒の行は cursor が進まず次回も返る。more のときだけ続けて取りに行く
      const next = Number(r.cursor) || cursor;
      if (!r.more || next <= cursor) {
        cursor = next;
        break;
      }
      cursor = next;
    }
    const st = loadState(team);
    const out = {
      ok: true,
      plan: true,
      fields: [],
      works: [],
      chems: []
    };
    ["fields", "works", "chems"].forEach(k => {
      const rows = st.rows[k];
      const localById = opt.readLocal ? opt.readLocal(k) : new Map();
      // 同じ行が何度も来たら、番号の大きいほうだけを見る
      const byId = new Map();
      got[k].forEach(x => {
        const id = String(x.id);
        const prev = byId.get(id);
        if (!prev || prev.rev < x.rev) byId.set(id, x);
      });
      const forced = new Set();
      (st.force[k] || []).forEach(f => {
        const id = String(f.id);
        const prev = byId.get(id);
        if (!prev || prev.rev <= f.rev) byId.set(id, f);
        forced.add(id);
      });
      st.force[k] = [];
      byId.forEach((x, id) => {
        const e = rows[id] || {
          r: 0,
          s: 0
        };
        const local = localById.get(id) || null;
        const fresh = forced.has(id) || x.rev > (e.s || 0);
        if (!fresh) {
          // もう取り込んだ行(自分が送った行の戻りなど)。中身は手元と同じなので、
          // updatedAt を触らずに渡す(取り込み側が「同じ」と見て何もしない)
          out[k].push({
            ...(x.data || {}),
            id: x.id,
            deleted: !!x.deleted
          });
          return;
        }
        const adopted = sbAdoptRow(x, local);
        // まだ送っていない手元の編集がある。番号を進めずに置いておけば、
        // 送ったときにサーバーが重なりを見つけて conflicts で返す
        if (!adopted) return;
        rows[id] = {
          r: Math.max(e.r || 0, x.rev),
          s: x.rev,
          ...sbGroups(k, x.data || {})
        };
        out[k].push(adopted);
      });
    });
    st.cursor = cursor;
    writeJson(SB_STATE_KEY, st);
    return out;
  };
  const progress = async body => {
    const team = String(body.team || "").trim();
    const from = String(body.from || body.date || ""),
      to = String(body.to || body.date || "");
    let q = "/rest/v1/tm_works?select=id,data&deleted=is.false&team=eq." + encodeURIComponent(team);
    if (from) q += "&work_date=gte." + encodeURIComponent(from);
    if (to) q += "&work_date=lte." + encodeURIComponent(to);
    const list = await asMember(team, body, async () => {
      const s = await session(false);
      if (!s) return null;
      const r = await req(q, {
        headers: authHeaders(s.at)
      });
      if (!r) return null;
      if (r.status !== 200) throw new SbError(r.body && r.body.message || "HTTP " + r.status);
      return r.body;
    });
    if (!list) return null;
    return {
      ok: true,
      items: list.map(x => {
        const d = x.data || {};
        return {
          id: x.id,
          fieldId: Number(d.fieldId),
          workDate: ymd(d.workDate),
          status: String(d.status || "planned"),
          sprayedL: Number(d.sprayedL) || 0,
          areaA: d.reportAreaA === "" || d.reportAreaA === undefined ? "" : Number(d.reportAreaA),
          by: String(d.by || ""),
          at: ymd(d.reportedAt) || ymd(d.updatedAt) || "",
          atTime: String(d.reportedAt || "")
        };
      })
    };
  };
  // 別のチームの散布済の作業を読む(v9.51・防除記録タブのチーム切り替え)。
  // 受信(pull)と違い、端末の同期の状態(cursor・rev)には一切触れない。読むだけ。
  // 1回に返る行数には上限があるので、1000件ずつ続けて取る
  const readAll = async (team, body, base) => {
    const out = [];
    for (let page = 0; page < 50; page++) {
      const q = base + "&limit=1000&offset=" + page * 1000;
      const list = await asMember(team, body, async () => {
        const s = await session(false);
        if (!s) return null;
        const r = await req(q, {
          headers: authHeaders(s.at)
        });
        if (!r) return null;
        if (r.status !== 200) throw new SbError(r.body && r.body.message || "HTTP " + r.status);
        return r.body;
      });
      if (!list) return null;
      list.forEach(x => out.push(x));
      if (list.length < 1000) break;
    }
    return out;
  };
  const teamWorks = async body => {
    const team = String(body.team || "").trim();
    if (!team) throw new SbError("チームコードを入れてください");
    const list = await readAll(team, body, "/rest/v1/tm_works?select=data&deleted=is.false&status=eq.done&team=eq." + encodeURIComponent(team) + "&order=work_date.desc,id.asc");
    if (!list) return null;
    return {
      ok: true,
      works: list.map(x => x.data || {})
    };
  };
  // ── 並行運用(v9.52・移行の段階4) ──
  // チームの3種類を、削除の印も含めて全部読む(GAS との突き合わせ用)。読むだけ
  const dump = async body => {
    const team = String(body.team || "").trim();
    if (!team) throw new SbError("チームコードを設定してください");
    const rows = {};
    for (const kind of ["fields", "works", "chems"]) {
      const list = await readAll(team, body, "/rest/v1/tm_" + kind + "?select=id,rev,deleted,data&team=eq." + encodeURIComponent(team) + "&order=id.asc");
      if (!list) return null;
      rows[kind] = list;
    }
    return {
      ok: true,
      rows
    };
  };
  // ── 切り替え(v9.53・移行の段階5) ──
  // Supabase の今の中身を「この端末が知っている状態」として覚える。
  // 切り替えの直前にスプレッドシート→Supabase を全部揃えてあるので、手元とサーバーは同じ。
  // 覚えておけば、手元のまだ送っていない編集を送ったときに重なり扱い(conflicts)にならない
  const baseline = async body => {
    const team = String(body.team || "").trim();
    const d = await dump(body);
    if (!d) return null;
    const st = sbEmptyState(team);
    let max = 0;
    ["fields", "works", "chems"].forEach(kind => {
      (d.rows[kind] || []).forEach(row => {
        const rev = Number(row.rev) || 0;
        if (rev > max) max = rev;
        st.rows[kind][String(row.id)] = {
          r: rev,
          s: rev,
          ...sbGroups(kind, row.data || {})
        };
      });
    });
    st.cursor = max;
    writeJson(SB_STATE_KEY, st);
    return {
      ok: true,
      cursor: max,
      rows: d.rows
    };
  };
  // since より後に Supabase で変わった行(スプレッドシートへ写す用)。
  // 端末の同期の状態(sbstate)には触れない。読むだけ
  const changes = async body => {
    const team = String(body.team || "").trim();
    let cursor = Number(body.since) || 0;
    const rows = {
      fields: [],
      works: [],
      chems: []
    };
    for (let i = 0; i < 20; i++) {
      const r = await asMember(team, body, () => rpc("tm_pull", {
        p_team: team,
        p_since: cursor
      }));
      if (!r) return null;
      ["fields", "works", "chems"].forEach(k => (r[k] || []).forEach(x => rows[k].push(x)));
      const next = Number(r.cursor) || cursor;
      const more = r.more && next > cursor;
      cursor = next;
      if (!more) break;
    }
    return {
      ok: true,
      rows,
      cursor
    };
  };
  // スプレッドシートの中身で上書きする送信。並行運用中はスプレッドシートが正本なので、
  // 他の端末と重なったかどうか(baseRev)は見ずに必ず書く。
  // 端末の同期の状態(sbstate)には触れない
  const forcePush = async body => {
    const team = String(body.team || "").trim();
    const kind = body.kind;
    if (!team) throw new SbError("チームコードを設定してください");
    if (["fields", "works", "chems"].indexOf(kind) < 0) throw new SbError("bad kind");
    const items = (Array.isArray(body.items) ? body.items : []).map(it => ({
      ...it,
      baseRev: SB_FORCE_REV
    }));
    if (!items.length) return {
      ok: true,
      applied: []
    };
    const res = await asMember(team, body, () => rpc("tm_push", {
      p_kind: kind,
      p_team: team,
      p_items: items
    }));
    if (!res) return null;
    return {
      ok: true,
      applied: (res.applied || []).map(a => String(a.id)),
      conflicts: (res.conflicts || []).length
    };
  };
  // 農薬データは Storage の非公開バケットに置く。チームに参加している端末だけが読める
  const chemdb = async body => {
    const team = String(body.team || "").trim();
    if (!team) throw new SbError("チームコードを設定してください");
    const text = await asMember(team, body, async () => {
      const s = await session(false);
      if (!s) return null;
      const r = await req("/storage/v1/object/authenticated/chemdb/chemdb.json", {
        headers: {
          apikey: key,
          Authorization: "Bearer " + s.at
        }
      });
      if (!r) return null;
      if (r.status === 400 || r.status === 404) throw new SbError("chemdb not found");
      if (r.status !== 200) throw new SbError("HTTP " + r.status);
      return typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    });
    if (text === null) return null;
    return {
      ok: true,
      total: 1,
      chunk: text
    };
  };
  const call = async body => {
    const type = body && body.type;
    try {
      if (SB_KINDS[type]) return await push(SB_KINDS[type], body);
      if (type === "pull") return await pull(body);
      if (type === "progress") return await progress(body);
      if (type === "chemdbLoad") return await chemdb(body);
      if (type === "teamWorks") return await teamWorks(body);
      if (type === "dump") return await dump(body);
      if (type === "forcePush") return await forcePush(body);
      if (type === "baseline") return await baseline(body);
      if (type === "changes") return await changes(body);
      if (type === "ping") {
        const team = String(body.team || "").trim();
        const ok = team ? await join(team, body.by, body.deviceId) : await session(false);
        return ok ? {
          ok: true
        } : null;
      }
      // スプレッドシートの台帳・丸ごと保存は GAS だけのもの
      return {
        ok: false,
        error: "Supabaseでは使えません(GASを選んだときだけの機能です)"
      };
    } catch (e) {
      return {
        ok: false,
        error: e && e.message ? e.message : String(e)
      };
    }
  };
  return {
    call
  };
};
// 2件目以降にだけ端末IDを混ぜる理由。
//
// nth は「この端末が持っている作業」だけを見て空き番号を探す(makeWork)。
// 別々の端末が同じ日・同じ圃場の2件目を同時に作ると、どちらも nth=2 に
// たどり着き、同じIDになる。台帳は「チーム＋ID」で上書きするので、
// 後から送ったほうが相手の2件目を書き換える。独立に作った別の作業なのに、
// 片方が黙って消える。
//
// 1件目(nth=1)は端末IDを混ぜない。ここが端末をまたいで一致するのは
// 設計意図で、同じ圃場の同じ日の作業を1件に合流させている。
// 混ぜると合流しなくなり、進捗地図に同じ圃場が二重に出る。
//
// 2件目以降は「午前と午後で分けた」のような、その端末の都合で増やしたもの。
// 別の端末が独立に作った2件目と同じものだと見なす根拠がないので、
// 分けておくほうが正しい。
//
// 既存データは作り直さない。IDは作業に保存されていて、ここで作り直すのは
// 新しく作る作業だけ。過去の作業も台帳の行もそのまま結び付く。
// ── 現在地の監視 ──
// nav を引数で受けるのは、テストで navigator を差し替えるため。
// 返り値は「止める関数」。呼ばないと watch が残り、地図を閉じても
// 測位が続いて電池を食う。必ず後片付けで呼ぶこと。
//
// 権限を断られた(code 1)ときは、その場で止めて一度だけ知らせる。
// 断った人に何度も同じ知らせを出しても、できることが増えない。
// 測位できない・時間切れ(code 2/3)は黙って続ける。屋内から屋外へ出る、
// 木の下から出る、といった理由で普通に起きて、放っておけば復帰する。
// ここで止めると、一度失敗した端末は二度と現在地が出なくなる。
const GEO_DENIED = 1;
// iPad Safari は、実際には許可されていても、自動起動した watchPosition に対して
// code 1(PERMISSION_DENIED)を散発的に返す癖がある(特に起動直後やGPSが弱い屋外=現場)。
// これを本当の拒否と誤判定して即停止・エラー表示すると、
// 「取れる時と取れない時がある」「権限がないと出るが設定を変えても直らない」が起きる。
// そこで自動監視の code 1 は即断せず、少し待って数回張り直す。連続してこの回数
// 失敗して初めて拒否とみなす。1点でも取れたらカウントはリセットする。
// 本当の拒否の判定は、ユーザーが📍を押したときの getCurrentPosition(ジェスチャ有り)側で行う。
const GEO_WATCH_MAX_DENIALS = 3;
const GEO_WATCH_RETRY_MS = 3000;
const geoWatch = (nav, onPos, onDenied) => {
  const geo = nav && nav.geolocation;
  if (!geo || typeof geo.watchPosition !== "function") {
    onDenied && onDenied("この端末は位置情報に対応していません");
    return () => {};
  }
  let stopped = false,
    id = null,
    denials = 0,
    timer = null;
  const clearId = () => {
    if (id !== null && typeof geo.clearWatch === "function") geo.clearWatch(id);
    id = null;
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    clearId();
  };
  const arm = () => {
    if (stopped) return;
    id = geo.watchPosition(pos => {
      if (stopped) return;
      denials = 0; // 一度でも取れたら拒否カウントを戻す(散発的な code1 で止めないため)
      onPos(pos);
    }, err => {
      if (stopped) return;
      if (err && err.code === GEO_DENIED) {
        denials++;
        clearId();
        if (denials >= GEO_WATCH_MAX_DENIALS) {
          stop();
          onDenied && onDenied("位置情報が許可されていないため、現在地を出せません(端末の設定で許可してください)");
        } else {
          // 少し待って張り直す。iOS はここで復帰することがある
          timer = setTimeout(arm, GEO_WATCH_RETRY_MS);
        }
      }
      // code 2/3(測位不可・時間切れ)は続ける。次の測位で戻ることがある
    }, {
      enableHighAccuracy: true,
      timeout: 15000,
      // 少し古い値でも即座に出す。真っさらだと最初の1点まで印が出ない
      maximumAge: 5000
    });
  };
  arm();
  return stop;
};
// 位置情報の状態から、画面に出す案内を決める。
//
// 出さない場合(null)は「現在地が出ている」ときだけ。出ているのに案内を
// 出しても邪魔なだけで、出ていないときに何も出ないのが今までの問題だった。
// 拒否のあとはブラウザが二度と確認を出さないので、押しても許可は出せない。
// そこは端末の設定へ案内する(guide: true)。
//
// state はブラウザの Permissions API の値。iOS Safari は 16 から返すが、
// 返さない環境もあるので "unknown" を許す。分からないときは案内を出す側に
// 倒す。押せば確認が出るなら出したいし、出ないなら状況が分かる。
const geoHintFor = (state, hasFix) => {
  if (hasFix) return null;
  if (state === "unsupported") return {
    text: "この端末は位置情報に対応していません",
    guide: true
  };
  if (state === "denied") return {
    text: "⚠ 位置情報が拒否されています",
    guide: true
  };
  return {
    text: "📍 位置情報を使う",
    guide: false
  };
};
// その作業を実施した人の名前を返す。
//
// 他の端末がやった作業は fromTeam で受け取り、そのときの記録者名を
// w.by に持っている。ここを見ずにこの端末の記録者名を入れると、
// 人がやった作業まで自分の名前で出る(v8.97 で直した)。
// 地図の状態は手元の作業をサーバーの内容の上に重ねるので、
// ここを間違えるとサーバーから届いた正しい名前が潰される。
//
// 自分で作った作業には by を持たせていない(送るときに付けている)ので、
// そのときだけこの端末の記録者名を使う。
// サーバーへ送るときの記録者名。
//
// 既に名前が付いていればそのまま運ぶ。この端末の名前で上書きしない。
// 上書きすると by が「作業した人」ではなく「最後に送った端末」になり、
// 他の端末の作業を少し触っただけで名前が入れ替わる。
// 手元の控えとサーバーの控えがずれ、端末ごとに違う名前が出る(v8.99)。
const outgoingBy = (w, recorder) => String((w && w.by) || recorder || "");
const workBy = (w, recorder) => {
  if (!w) return "";
  if (w.fromTeam) return String(w.by || "");
  return String(w.by || recorder || "");
};
// その日の実績を記録者ごとにまとめる。
//
// 2チームで回ったあと、どちらがどこをやったのかを見るためのもの。
// チームコードは端末に1つしか無く、一緒に回る端末は同じコードを使う。
// よって班を分ける鍵はチームコードではなく記録者名になる。
// 記録者名は端末ごとの自由入力なので、表記がぶれると別の行になる。
// そこはアプリでは直せないので、合わせるなら名前のほうを揃えてもらう。
//
// 数えるのは実績のある作業(reported)だけ。未実施を混ぜると
// 「作業した圃場の集計」という見出しと合わない。
// 面積は実績面積(reportAreaA)を優先し、無ければ圃場の登録面積を使う。
//
// areaOf は圃場の登録面積を返す関数。ここで圃場一覧を直に探すと、
// 検査のたびに圃場一覧を作らなければならなくなるので外から渡す。
const summarizeByRecorder = (works, day, recorder, areaOf) => {
  const m = new Map();
  (works || []).forEach(w => {
    if (String(w.workDate || "") !== String(day)) return;
    if (!w.reported) return;
    const name = workBy(w, recorder) || "(名前なし)";
    let cur = m.get(name);
    if (!cur) {
      cur = { by: name, fieldCount: 0, areaA: 0, sprayedL: 0 };
      m.set(name, cur);
    }
    cur.fieldCount++;
    const a = parseFloat(w.reportAreaA);
    const fa = areaOf ? parseFloat(areaOf(w)) : NaN;
    cur.areaA += isFinite(a) && a > 0 ? a : (isFinite(fa) ? fa : 0);
    const l = parseFloat(w.sprayedL);
    cur.sprayedL += isFinite(l) ? l : 0;
  });
  // 圃場数の多い順。同数なら名前順で、見るたびに入れ替わらないようにする
  return Array.from(m.values()).sort((a, b) =>
    b.fieldCount - a.fieldCount || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0));
};
// 札に出す記録者名を決める。出さないときは空文字列。
//
// 実施済み(緑)と前日までに済(青)のときだけ出す。
// 未実施には記録者名が入っていない(散布済を押したときに付く)ので、
// 常に出すと赤い圃場の札だけ空行になる。また札は圃場の数だけ作るので、
// 出す行を増やすほど描画が重くなる(200圃場・札ありで 1回 173.7ms の実測あり)。
const labelByText = (key, by) => {
  if (key !== "done" && key !== "donePrev") return "";
  return String(by == null ? "" : by).trim();
};
// ── 圃場ごとの色を決める ──
//
// 170圃場を1日で回りきれないとき、翌日は「まだ済んでいない圃場だけ」を
// 見て回りたい。ところが今日の作業に入れていない圃場は、前の日に散布し
// 終えていても対象外(黄)になり、赤(今日やる)との区別しか付かない。
// 済んだ場所へまた向かうことになる。
//
// そこで選んでいる日だけでなく、さかのぼって数日ぶんの実績を見る。
//
//   今日の作業にあり、全部済     → done      (緑)
//   今日の作業にあり、1件でも未  → planned   (赤)   ※v8.83 の規則
//   今日の作業に無く、前の日に済 → donePrev  (青)
//   どれでもない                 → 出さない  (呼び側で黄)
//
// 「今日の作業に無く、前の日も済んでいない」は出さない(黄のまま)。
// それは予定に入れていない圃場で、引き継ぎボタンを押していないだけ。
// ここで赤にすると、今日回る予定でない圃場まで赤くなって数が合わなくなる。
//
// entries は作業1件ぶん。同じ作業がサーバーと手元の両方から来るので、
// 呼び側が作業IDで重ねてから渡す(重複を数えると件数が倍になる)。
const foldProgress = (entries, day) => {
  const m = new Map();
  (entries || []).forEach(e => {
    const key = String(e.fieldKey);
    let cur = m.get(key);
    if (!cur) {
      cur = {
        status: "none",
        by: "",
        at: "",
        sprayedL: 0,
        // 予定薬液量。実績が入る前の圃場でも「どれだけ積んで行くか」が
        // 吹き出しで分かるように持つ(v9.26)。実績(sprayedL)とは別の値で、
        // 撒いたあとも予定との差を見たいので上書きせず並べて持つ
        plannedL: 0,
        areaA: "",
        pending: false,
        total: 0,        // その日の作業の件数
        doneCount: 0,    // そのうち済んだ件数
        prevDate: "",    // 前の日に済ませた日付(吹き出しに出す)
        prevBy: "",      // その日に済ませた人
        _rank: -1,
        _at: ""          // 採用した作業の実績入力時刻(先後の比較用)
      };
      m.set(key, cur);
    }
    const today = String(e.workDate || "") === String(day);
    if (today) {
      cur.total++;
      if (e.status === "done") cur.doneCount++;
      if (e.pending) cur.pending = true;
      // 吹き出しと札に出す中身を選ぶ。
      //
      // まず実績のあるほう(done)を優先する。
      // 同じ done が2件並んだときは、**最後に済ませたほう**を採る(v8.98)。
      // 2チームで回っていて同じ圃場を二重に済ませたとき、札に出る名前が
      // 受信の順(シートの行順)で入れ替わると、見るたびに名前が変わる。
      // v8.97 は「先に済ませた人」を採っていたが、実際に知りたいのは
      // 「最後に実施済みを押したのは誰か」なので逆にした。
      // atTime は刻まで入った ISO。古いデータには無いので、無いものは
      // 「最後」とは見なさず、先に来たものを残す(今までの振る舞い)。
      const r = PROGRESS_RANK[e.status] || 0;
      const eAt = String(e.atTime || "");
      const better = r > cur._rank ||
        (r === cur._rank && eAt && (!cur._at || eAt > cur._at));
      if (better) {
        cur._rank = r;
        cur._at = eAt;
        cur.by = e.by || "";
        cur.at = e.at || "";
        cur.sprayedL = e.sprayedL || 0;
        cur.plannedL = e.plannedL || 0;
        cur.areaA = e.areaA || "";
      }
      return;
    }
    // 前の日ぶん。済んだものだけ拾う。前の日の未実施は、今日の予定に
    // 入っていない以上その日の話であって、今日の地図で赤くするものではない
    if (e.status !== "done") return;
    const d = String(e.workDate || "");
    if (d > cur.prevDate) {
      cur.prevDate = d;
      // 済ませた人の名前も拾う(v8.97)。これが無いと、青の圃場だけ
      // 札に名前が出ない。一番新しい日のものを採る
      cur.prevBy = e.by || "";
    }
  });
  m.forEach((v, key) => {
    if (v.total > 0) {
      // 1件でも未実施が残っていれば未実施。ここが v8.83 の本体
      v.status = v.doneCount === v.total ? "done" : "planned";
    } else if (v.prevDate) {
      v.status = "donePrev";
      // 前の日に済んだものは、その日を入力日として見せる。
      // 今日の実績は無いので数量は出さないが、済ませた人の名前は出す。
      // 青の圃場で「誰がやったのか」が分からないと、札の意味が半分になる(v8.97)
      v.at = v.prevDate;
      v.by = v.prevBy || "";
    } else {
      // 今日の予定にも無く、前の日にも済んでいない。地図には出さない
      m.delete(key);
      return;
    }
    delete v._rank;
    delete v._at;
  });
  return m;
};

// 日付を n 日ぶんさかのぼった "yyyy-MM-dd" を返す。
// 進捗の取得範囲の始まりに使う。
const daysBefore = (ymd, n) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ""));
  if (!m) return String(ymd || "");
  // 月をまたぐ・年をまたぐ・うるう年を自分で数えない。Date に任せる。
  // 時刻は正午にする。深夜0時だと夏時間や端末の時計のずれで前日に転ぶ
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  d.setDate(d.getDate() - n);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
};

// ── 引き継ぐ圃場を選ぶ ──
//
// 直近の日にやり残した圃場を、今日のリストへ入れるための一覧。
//
// 選ぶ条件は3つとも満たすもの。
//   (1) 期間内(選んだ日より前)に、まだ済んでいない作業がある
//   (2) 期間内に、済んだ作業が1件も無い
//   (3) 今日のリストにまだ入っていない
//
// (2) が要る。引き継いだあとも前日の作業は残す方針なので、前日の未実施は
// ずっと未実施のまま残る。(2) が無いと、今日済ませた圃場が翌日もまた
// 引き継ぎ候補に出続ける。
//
// 割り切り: 同じ日に同じ圃場を2件入れて(午前と午後で分けた等)片方だけ
// 済んだ場合、(2) に当たるので引き継がない。地図はその日を未実施(赤)で
// 出すので食い違うが、「一度は撒いた圃場」を毎日蒸し返すほうが困る。
// 残りは手で足せる。
const carryOverFieldIds = (works, day, days) => {
  const from = daysBefore(day, (days || PROGRESS_CARRY_DAYS) - 1);
  const todays = new Set();
  const done = new Set();
  const left = [];
  const seen = new Set();
  (works || []).forEach(w => {
    const d = String(w.workDate || "");
    const k = String(w.fieldId);
    if (d === String(day)) {
      todays.add(k);
      return;
    }
    if (!d || d < from || d > String(day)) return;
    if (w.reported) done.add(k);
  });
  (works || []).forEach(w => {
    const d = String(w.workDate || "");
    const k = String(w.fieldId);
    if (!d || d >= String(day) || d < from) return;
    if (w.reported || todays.has(k) || done.has(k) || seen.has(k)) return;
    seen.add(k);
    left.push(w.fieldId);
  });
  return left;
};

// 進捗地図の吹き出しが対象にする作業を1件選ぶ。
//
// 必ず「選んでいる作業日」のものだけを見る。ここを取得範囲(3日)で
// 絞ってしまい、吹き出しの「✓ 散布済にする」が2日前の作業を掴んだ。
// 引き継いで今日入れた圃場では2日前の作業が無いのでボタン自体が出ず、
// 押せた圃場でも2日前の実績が変わるだけで今日の色は動かない。
// 現場で使えなくなった(v8.96)。
//
// まだ済んでいないものを先に取る。同じ日に2件あるとき(午前と午後で
// 分けた等)、先頭固定だと済んだほうを掴んで2件目に手が届かない。
// 全部済んでいるなら最後の1件を返す(取り消しの対象になる)。
const pickWorkOfDay = (works, fieldId, day) => {
  const list = (works || []).filter(w => String(w.fieldId) === String(fieldId) && String(w.workDate || "") === String(day));
  return list.find(w => !w.reported) || list[list.length - 1];
};

const workIdFor = (workDate, fieldId, nth, device) => {
  const s = String(workDate) + ":" + String(fieldId) +
    (nth > 1 ? "#" + nth + (device ? "@" + String(device) : "") : "");
  let h1 = 0x811c9dc5,
    h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  // 0 は返さない(未設定と見分けがつかなくなる)
  return (h1 % 0x200000) * 0x100000000 + h2 + 1;
};

const newId = () => {
  const t = Date.now();
  __lastId = t > __lastId ? t : __lastId + 1;
  return __lastId;
};

// v7以前のデータ移行(records → fields + works)
const migrate = () => {
  if (localStorage.getItem("tankmix:works") || !localStorage.getItem("tankmix:records")) return;
  try {
    const old = JSON.parse(localStorage.getItem("tankmix:records")) || [];
    const fields = [];
    const works = [];
    old.forEach(r => {
      let f = fields.find(x => x.name === r.field);
      if (!f) {
        f = {
          id: newId(),
          name: r.field || "(未入力)",
          crop: r.crop || "",
          areaA: r.areaA || ""
        };
        fields.push(f);
      }
      works.push({
        id: r.id,
        workDate: r.date || today(),
        fieldId: f.id,
        snapshot: {
          name: f.name,
          crop: f.crop,
          areaA: f.areaA
        },
        plannedL: 0,
        chems: r.chems || [],
        totalL: r.totalL || 0,
        waterMl: r.waterMl || 0,
        memo: r.memo || "",
        reported: !!r.reported,
        sprayedL: r.sprayedL || 0,
        reportAreaA: r.reportAreaA || "",
        reportMemo: r.reportMemo || "",
        reportDate: r.reportDate || "",
        synced: !!r.synced,
        reportSynced: !!r.reportSynced
      });
    });
    save("tankmix:fields", fields);
    save("tankmix:works", works);
  } catch (e) {
    console.error("migrate failed", e);
  }
};
migrate();

// v8.51 への移行:同期のために updatedAt を持たせる。
// 持っていないレコードは「この端末で、いまこの形になった」とみなす。
// これをやらないと、既にある圃場・作業が「変わっていない」と判定されて
// 一度も送られず、進捗マップにも出ない。
const migrateSync = () => {
  if (localStorage.getItem("tankmix:syncmigrated")) return;
  localStorage.setItem("tankmix:syncmigrated", "1");
  const at = nowIso();
  ["tankmix:fields", "tankmix:works"].forEach(k => {
    const list = load(k, []);
    if (!Array.isArray(list) || list.length === 0) return;
    save(k, list.map(x => x && x.updatedAt ? x : {
      ...x,
      updatedAt: at
    }));
  });
};
migrateSync();

// ═══════════════════ メイン ═══════════════════
function App() {
  const [tab, setTab] = useState("calc");
  const [, redraw] = useState(0); // 画面の新旧を変えたとき、上部と下のタブも描き直す
  const [teamJump, setTeamJump] = useState(false); // 上部から設定を開いたとき、チームの欄を開いておく
  // タブを替えたら、いちばん上から表示する(前のタブで送った位置が残るため)
  const goTab = t => {
    setTab(t);
    const main = document.querySelector("main");
    if (main) main.scrollTop = 0;
  };
  // navigator.onLine が無い環境(古いWebView)ではオンライン扱いにする。
  // 分からないときに「オフライン」と出すと、実際には送れているのに
  // 送れていないと思わせることになる。
  // 自動取得の間隔(秒)。短いほど手元に早く出るが、GASの実行回数は増える。
  // 公式の上限(2026-08確認)は 1回の実行=最長6分 / 同時実行=1ユーザー30。
  // 「90分/日・6時間/日」はトリガーの合計実行時間であって、ウェブアプリの
  // 呼び出しには当たらない。ウェブアプリの1日の呼び出し回数の上限は公式の表には
  // 載っていないが、無制限という根拠もないので既定は30秒にしてある。
  const [pullSec, setPullSecState] = useState(() => {
    const v = parseInt(localStorage.getItem("tankmix:pullsec") || "", 10);
    return PULL_SEC_CHOICES.indexOf(v) >= 0 ? v : 30;
  });
  const setPullSec = v => {
    const n = PULL_SEC_CHOICES.indexOf(Number(v)) >= 0 ? Number(v) : 30;
    setPullSecState(n);
    localStorage.setItem("tankmix:pullsec", String(n));
  };
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  // 地図タブは一度開いたら、他のタブへ移っても display:none で残しておく。
  // Googleマップは地図を作り直すたびに課金対象(Map load)になるため、タブを
  // 行き来するだけで回数が増えないようにする。無料地図でも再読み込みが減る。
  // 一度も開いていないうちは作らない(開かない人に地図を読み込ませないため)。
  const [mapMounted, setMapMounted] = useState(false);
  useEffect(() => {
    if (tab === "map") setMapMounted(true);
  }, [tab]);
  // 進捗マップは作業タブの中(一覧/地図の切替)に入れた。タブを分けていたときは
  // 「今日の作業」を見るのに2つのタブを行き来することになり、現場で見づらかった。
  // 作業タブから離れると地図は作り直されるが、タイルはブラウザのキャッシュから
  // 出るのと、取得内容は localStorage に残しているので、取り直しは起きない。
  const [toast, setToast] = useState("");
  const [mode, setMode] = useState("direct");
  const [totalL, setTotalL] = useState("10");
  const [areaA, setAreaA] = useState("30");
  const [ratePer10a, setRatePer10a] = useState("10");
  const [chems, setChems] = useState([{
    id: 1,
    name: "",
    form: "sc",
    use: "fungicide",
    ratio: ""
  }]);
  const [fields, setFields] = useState(() => load("tankmix:fields", []));
  // この端末の表示から外した圃場ID。同期しない(S5)。
  // fields の中身は減らさないので、共有へ送るものは影響を受けない(S2)。
  const [excluded, setExcludedState] = useState(() => normalizeExcluded(load(EXCLUDED_KEY, [])));
  const setExcluded = next => {
    const v = normalizeExcluded(next);
    setExcludedState(v);
    save(EXCLUDED_KEY, v);
  };
  // 画面へ渡すのはこちら。fields(生)は共有へ送る側が使う。
  const fieldsShown = React.useMemo(() => applyExclusion(fields, excluded), [fields, excluded]);
  const [works, setWorks] = useState(() => {
    // 既に日付が化けた状態で保存されている端末を直す。
    // ここを通さないと、直した版を入れても「本日の作業が消えたまま」になる。
    const cur = load("tankmix:works", []);
    let fixed = 0;
    const next = (Array.isArray(cur) ? cur : []).map(w => {
      const d = ymd(w.workDate);
      const r = ymd(w.reportDate);
      if (d === (w.workDate || "") && r === (w.reportDate || "")) return w;
      fixed++;
      return {
        ...w,
        workDate: d,
        reportDate: r
      };
    });
    if (fixed) save("tankmix:works", next);
    return next;
  });
  const [chemMaster, setChemMaster] = useState(() => {
    const cur = load("tankmix:chemmaster", []);
    const next = migrateChems(cur);
    // 端末に保存されている側にも書き戻す。送信の判定(pendingOf)は
    // 保存済みの内容を見るので、画面の中だけIDを付けても共有に乗らない。
    if (next.some((c, i) => c !== cur[i])) save("tankmix:chemmaster", next);
    return next;
  });
  const [lastMix, setLastMix] = useState(() => load("tankmix:lastmix", null));
  // v9.59: 調合プリセットは画面から外した(「前回と同じ」で足りていた)。
  // 端末に残っている tankmix:presets は消さずにそのまま置いておく
  const [crops, setCrops] = useState(() => load("tankmix:crops", []));
  const [workDate, setWorkDate] = useState(today());
  // 作業タブで入力する「この日に使用した薬剤」。{date, chems:[{id,name,form,use,ratio}]}
  // タブを切り替えても消えないようApp側で持ち、localStorageにも保存する。
  const [dayMix, setDayMix] = useState(() => load("tankmix:daymix", null));
  // その日の「本日の散布投下量(L/10a)」。{date, rate} で持つ(v9.36)。
  // 覚えていないと、圃場を外して入れ直したとき予定薬液量が 0 に戻り、
  // 地図の吹き出しから「予定散布量」が消える。あとから足した圃場も同じ。
  // 予定薬液量は「面積 ÷ 10 × 投下量」で出せるので、投下量さえ残っていれば
  // 作業を作る時点で計算できる。
  const [dayRateRaw, setDayRateRaw] = useState(() => load("tankmix:dayrate", null));
  // 送り先は Supabase だけ(v9.57)。v9.49〜v9.56 にあった「GAS へ直接送る」は、全端末の切り替えが
  // 済んだので消した。スプレッドシートへは GAS が1時間ごとに Supabase から取りに行く(Code.gs の syncFromSupabase)。
  // 移行のときだけ使っていた端末の覚え書きも、起動のたびに片付ける
  useState(() => {
    try {
      localStorage.setItem("tankmix:backend", "supabase");
      ["tankmix:gasurl", "tankmix:authkey", "tankmix:mirror", "tankmix:mirrorlog", "tankmix:sbmirror", "tankmix:sheetmirror", "tankmix:sheetlog", "tankmix:sbsheet", "tankmix:ledgercheck", "tankmix:ledgerplan"].forEach(k => localStorage.removeItem(k));
    } catch (e) {/* 読み書きできない端末。送り先は下で固定しているので困らない */}
    return true;
  });
  const [recorder, setRecorderState] = useState(() => localStorage.getItem("tankmix:recorder") || "");
  const [teamCode, setTeamCodeState] = useState(() => localStorage.getItem("tankmix:teamcode") || "");
  // この起動時のチームコード。変更を検知するためだけに使う。
  // 入力欄は1文字ごとに onChange が飛ぶので、直前の値とは比べられない(v8.78)
  const teamCodeAtLoad = React.useRef(localStorage.getItem("tankmix:teamcode") || "").current;
  // 共有のオン・オフ。オフにすると、この端末は送りも受け取りもしない。
  // 常時つないでいる接続は無く、送るときだけHTTPSで1回ずつ叩いているので、
  // アプリを閉じても「切断」は起きない。だから明示的な切替が要る。
  // 記録は今までどおり端末に残り、オンに戻したときに未送信ぶんが送られる。
  // 既定はオン(これまでの動きを変えないため)。
  const [shareOn, setShareOnState] = useState(() => localStorage.getItem("tankmix:shareon") !== "0");
  const setShareOn = v => {
    setShareOnState(v);
    localStorage.setItem("tankmix:shareon", v ? "1" : "0");
  };
  const [syncing, setSyncing] = useState(false);
  // pushProgress の二重起動を防ぐ。syncing(state)は反映が非同期なので、
  // 連打やあちこちからの自動呼び出し(toggleDone・deleteWork・電波復帰など)を
  // 確実に弾くには state 更新を待たない ref が要る(v9.15 の修正でsyncingRef
  // を消してしまっていたが、pushProgress が頻繁に呼ばれる経路になった今は
  // 再入防止が要る。旧 syncPending にあったのと同じ理由)
  const pushingRef = useRef(false);
  // 農薬データ(IndexedDB)の状態。null = 未取り込み、{count, savedAt} = 取り込み済み
  const [chemDbInfo, setChemDbInfo] = useState(null);
  const [chemDbBusy, setChemDbBusy] = useState(false); // 取り込み中(ボタンの二重押し防止)
  const [chemDbProgress, setChemDbProgress] = useState(""); // 例: "3/5 パート"
  const [areaUnitKey, setAreaUnitKeyState] = useState(() => localStorage.getItem("tankmix:areaunit") || "a");
  const [volUnitKey, setVolUnitKeyState] = useState(() => localStorage.getItem("tankmix:volunit") || "L");
  // 散布車の水タンク容量(L)。空欄にできるよう入力値は文字列のまま持ち、使う側で parseFloat する
  const [tankCapacityL, setTankCapacityLState] = useState(() => {
    const v = localStorage.getItem("tankmix:tankcap");
    return v === null ? "200" : v;
  });
  // 作期の開始日。この日以降の実績だけを農薬使用回数としてカウントする
  const [seasonStart, setSeasonStartState] = useState(() => localStorage.getItem("tankmix:seasonstart") || new Date().getFullYear() + "-01-01");
  const [mapEngine, setMapEngineState] = useState(() => localStorage.getItem("tankmix:mapengine") || "leaflet");
 // 送信先URLの形の警告を、入力が止まってから出すためのタイマー
  const [gmapKey, setGmapKeyState] = useState(() => localStorage.getItem("tankmix:gmapkey") || "");
  const [gmapKeyInput, setGmapKeyInput] = useState(() => localStorage.getItem("tankmix:gmapkey") || "");
  // ベクター地図のマップID。入っているときだけ、地図を指で回せるようになる。
  // 空なら今までどおりのラスター地図(回転なし)。
  const [gmapId, setGmapIdState] = useState(() => localStorage.getItem("tankmix:gmapid") || "");
  const [gmapIdInput, setGmapIdInput] = useState(() => localStorage.getItem("tankmix:gmapid") || "");
  // 地名(ラスター)⇔回転(ベクター)の切替(v9.44)。進捗地図・圃場登録の両方で共有する。
  // false=地名優先(マップIDを使わずラスターのハイブリッド。Googleの地名が必ず出る/回転不可)。
  // true=回転優先(マップIDを使うベクター。指で回せる/地名はCloud Console設定次第)。
  const [mapVector, setMapVectorState] = useState(() => localStorage.getItem("tankmix:mapvector") === "1");
  const setMapVector = v => {
    setMapVectorState(v);
    try {
      localStorage.setItem("tankmix:mapvector", v ? "1" : "0");
    } catch (e) {
      // 保存できなくても切り替わる。次に開いたとき既定(地名優先)に戻るだけ
    }
  };
  const saveGmapId = v => {
    const trimmed = (v || "").trim();
    setGmapIdState(trimmed);
    setGmapIdInput(trimmed);
    localStorage.setItem("tankmix:gmapid", trimmed);
    flash(trimmed ? "マップIDを保存しました。地図を開き直すと指で回せるようになります" : "マップIDを削除しました。回転なしの地図に戻ります");
  };
  const setMapEngine = v => {
    setMapEngineState(v);
    localStorage.setItem("tankmix:mapengine", v);
  };
  const saveGmapKey = v => {
    const trimmed = (v || "").trim();
    setGmapKeyState(trimmed);
    setGmapKeyInput(trimmed);
    localStorage.setItem("tankmix:gmapkey", trimmed);
    flash(trimmed ? "APIキーを保存しました" : "APIキーを削除しました");
  };
  // アプリを最新版に強制更新する。キャッシュとService Workerを破棄して読み直すため、
  // 「更新したのにスマホだけ古い画面のまま」という状態を確実に解消できる。
  // localStorage(圃場・作業記録・設定)には一切触らないのでデータは残る。
  const forceUpdate = async o => {
    if (!(o && o.asked === true) && !confirm(SETTINGS_ASK.update)) return;
    flash("最新版を確認しています…");
    try {
      if (typeof caches !== "undefined") {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.unregister()));
      }
    } catch (e) {
      console.error(e);
    }
    if (typeof location !== "undefined" && location.reload) location.reload();
  };
  // 端末のtankmix:データをすべて消去(端末譲渡・売却前などに使用)。
  // 誤タップで即実行されないよう、確認ダイアログに加えて「消去」と入力させる二段階の確認にしている
  const eraseAsk = () => {
    if (!confirm(SETTINGS_ASK.erase)) return false;
    const input = prompt("最終確認です。よろしければ下の欄に「消去」と入力してください。");
    if (input === null) return false;
    if (input.trim() !== "消去") {
      flash("入力が一致しなかったため、消去を中止しました");
      return false;
    }
    return true;
  };
  const eraseAllData = o => {
    if (!(o && o.asked === true) && !eraseAsk()) return;
    Object.keys(localStorage).filter(k => k.startsWith("tankmix:")).forEach(k => localStorage.removeItem(k));
    if (typeof location !== "undefined" && location.reload) location.reload();
  };
  const setAreaUnitKey = v => {
    setAreaUnitKeyState(v);
    localStorage.setItem("tankmix:areaunit", v);
  };
  const setSeasonStart = v => {
    setSeasonStartState(v);
    localStorage.setItem("tankmix:seasonstart", v);
  };
  const setVolUnitKey = v => {
    setVolUnitKeyState(v);
    localStorage.setItem("tankmix:volunit", v);
  };
  const setTankCapacityL = v => {
    const s = String(v == null ? "" : v);
    setTankCapacityLState(s);
    localStorage.setItem("tankmix:tankcap", s);
  };
  const setRecorder = v => {
    setRecorderState(v);
    localStorage.setItem("tankmix:recorder", v.trim());
  };
  // チームを変えたら「どこまで受け取ったか」を捨てる。
  // pullat はチームに紐付いていないので、残すと新しいチームに
  // 前からあるデータが since で弾かれて一生届かない(v8.78)
  const setTeamCode = v => {
    const prev = localStorage.getItem("tankmix:teamcode") || "";
    setTeamCodeState(v);
    localStorage.setItem("tankmix:teamcode", v.trim());
    if (prev !== v.trim()) localStorage.removeItem("tankmix:pullat");
  };
  const flash = msg => {
    setToast(msg);
    setTimeout(() => setToast(""), 2400);
  };
  // 保存に失敗したときの帯。トーストだけだと見逃すので、
  // 消すまで出したままにする。失うのはその日の作業だから(v8.84)
  const [saveFail, setSaveFail] = React.useState("");
  React.useEffect(() => {
    saveFailHook = msg => setSaveFail(msg);
    return () => {
      saveFailHook = null;
    };
  }, []);
  // ── Raw と Save の使い分け ──
  // Save … 人がこの端末で編集したとき。変わったレコードに updatedAt を打つ
  // Raw  … 同期で受け取った内容を入れるとき、および送信済みフラグの書き戻し。
  //        ここで時刻を打つと、他の端末が入れた変更を自分の編集として
  //        主張し直すことになり、往復のたびに勝ち負けが入れ替わる
  const setFieldsRaw = next => {
    setFields(next);
    save("tankmix:fields", next);
  };
  const setWorksRaw = next => {
    setWorks(next);
    save("tankmix:works", next);
  };
  const setFieldsSave = next => setFieldsRaw(stampUpdated(next, fields));
  // ── 圃場を変えたら、その場で共有へ送る ──
  // v8.54までは設定タブの「🔁 圃場を同期」を押したときだけ送っていた。
  // 作図した本人は登録できたつもりでいるのに、押し忘れると他の端末には
  // 何も出ない。現場で気づけないので、進捗(散布済チェック)と同じく
  // 変えた時点で送る。圏外・未設定のときは黙って諦める。未送信のまま
  // 残るので、電波が戻ってから「🔁 圃場を同期」で送り直せる。
  //
  // 少し待ってから送るのは、全画面の連続作図で何枚も続けて登録されるため。
  // 1枚ごとにPOSTするとGASの実行回数が枚数ぶん増える。pushFieldsSync は
  // 未送信ぶんを全部まとめて送るので、待っている間の追加も同じ1回に乗る。
  const autoPushRef = useRef(null);
  const autoPushFields = () => {
    if (!syncReady()) return;
    if (autoPushRef.current) clearTimeout(autoPushRef.current);
    autoPushRef.current = setTimeout(async () => {
      autoPushRef.current = null;
      const ok = await pushFieldsSync({
        quiet: true
      });
      // 送った直後に取り直す。登録した端末でも、他の端末が
      // 入れた分がその場で揃う(次の拍子を待たない)。
      if (ok) {
        autoPullAtRef.current = 0;
        autoPullShared();
      }
    }, 1500);
  };
  // ── 受け取り側の自動取得 ──
  // 送る側が自動で送っても、受け取る側が取りに行かなければ画面には出ない。
  // 起動時に1回と、地図タブを開いたときに取りに行く。前回から60秒たって
  // いなければ省く(連打・タブの行き来でGASの実行回数を増やさない)。
  // 常時取りに行かないのは同じ理由。手で確かめたいときは設定タブの
  // 「🔁 圃場を同期」がこれまでどおり使える。
  const autoPushChemRef = useRef(null);
  const autoPushChems = () => {
    if (!syncReady()) return;
    if (autoPushChemRef.current) clearTimeout(autoPushChemRef.current);
    autoPushChemRef.current = setTimeout(() => {
      autoPushChemRef.current = null;
      pushChemsSync({
        quiet: true
      });
    }, 1500);
  };
  const autoPullAtRef = useRef(0);
  const autoPullShared = opt => {
    if (!syncReady()) return;
    // 間隔を0にしても、タブを開いたときの1回は取りに行く。
    // 開いても古いままだと、手動で押す場所を探すことになる。
    const wait = (opt && opt.tick ? pullSec : Math.min(pullSec || 30, 30)) * 1000;
    const now = Date.now();
    if (now - autoPullAtRef.current < wait) return;
    autoPullAtRef.current = now;
    pullSharedSync({
      quiet: true
    });
  };
  useEffect(() => {
    autoPullShared();
  }, []);
  useEffect(() => {
    // 作業タブでも取りに行く。他の端末が組んだその日の予定は、
    // 開いたときに入っていないと意味がない
    // 防除記録タブも、他の端末の実績を見るために取りに行く(v9.48)
    if (tab === "map" || tab === "work" || tab === "records") autoPullShared();
  }, [tab]);
  // 作業日を切り替えたときも取り直す(明日の予定を見に行く場合)
  useEffect(() => {
    autoPullShared();
  }, [workDate]);
  // 開いている間は繰り返し取りに行く。v8.58までは「タブを開いた瞬間に1回」
  // だけだったので、作業タブを開きっぱなしにしていると、他の端末が
  // 入れた予定はタブを往復するまで出なかった。
  // 裏に回っている間は取りに行かない(ポケットの中で回し続けないため)。
  useEffect(() => {
    if (!pullSec) return;
    if (tab !== "work" && tab !== "map") return;
    // 入力の途中に割り込まない。投下量や薬剤を入れている間に
    // 受信が走ると、一覧の並びや中身が目の前で入れ替わる。
    // 見送っても次の拍子で取りに行くので、取りこぼしにはならない。
    const busy = () => {
      const el = document.activeElement;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
      // ポップアップ(実績入力・圃場の編集など)を開いている間も待つ
      return !!document.querySelector("[data-modal]");
    };
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (busy()) return;
      autoPullShared({
        tick: true
      });
    };
    const id = setInterval(tick, pullSec * 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [tab, pullSec, workDate]);
  // 作業が変わったら自動で送る。v8.57までは「散布済」の入れ外しと
  // 実績の保存のときだけ送っていたため、作業リストへ圃場を入れても
  // 他の端末には何も出なかった。入れても・薬剤を当てても・外しても送る。
  // v9.38: 作業が変わるたびの自動送信をやめた。
  // 進捗を送るのは送信ボタンを押したときだけにする。
  // (v9.41: 送信は「☁ 作業予定を共有」と「☁ 実績を送信」の2つに分けた)
  // 途中の状態(圃場を入れただけ・薬剤を入れただけ)が相手の画面に
  // 流れ込むのを止めたい、という運用側の判断。
  // 圃場マスタと薬剤マスタの同期(autoPushFields / autoPushChems)は
  // そのまま残す。ここで止めるのは「本日の作業」の送信だけ。
  // 共有をオンに戻したら、オフの間にたまったぶんを追いかけて送り、
  // ついでに取り直す。オンにした直後にsyncReady()を呼んでも、
  // setStateはすぐには反映されないので、効果として shareOn の変化を見る。
  //
  // auto* を並べて呼んではいけない。autoPushFields / autoPushChems /
  // autoPushWorks は1.5秒の debounce 付きで、autoPullShared だけ即座に走る。
  // 並べた順に関係なく受け取りが先に走り、オフの間にたまった未送信の変更が
  // 受け取った内容に埋もれたまま送られない。syncShared と同じく
  // 「送ってから受け取る」を await で守る(v8.87)。
  const shareOnFirstRef = useRef(true);
  useEffect(() => {
    if (shareOnFirstRef.current) {
      shareOnFirstRef.current = false;
      return; // 起動時は他の効果が取りに行くので二重に走らせない
    }
    if (!shareOn) return;
    let alive = true;
    (async () => {
      if (!syncReady()) return;
      await pushFieldsSync({
        quiet: true
      });
      if (!alive) return;
      await pushChemsSync({
        quiet: true
      });
      if (!alive) return;
      // v9.38: ここで進捗(本日の作業)は送らない。送るのは
      // 送信ボタン(予定共有/実績送信)を押したときだけ。圃場マスタと薬剤マスタは
      // 名前帳なので、オンに戻した時点で追いかけて送る(従来どおり)
      // 直前まで取りに行っていても、ここでは必ず取り直す
      autoPullAtRef.current = 0;
      await pullSharedSync({
        quiet: true
      });
    })();
    // 途中で共有をオフに戻された・画面を離れたときは、そこで打ち切る。
    // 残りを走らせると、オフにしたあとに送信が飛ぶ
    return () => {
      alive = false;
    };
  }, [shareOn]);
  // その日の中で何番目かを作業自体に持たせる。
  // 送信のときに並びを数えるだけだと、入れ替えても作業の中身は
  // 変わらないので stampUpdated が時刻を進めず、未送信として拾われない。
  // stampUpdated より先に呼ぶこと。あとから書き込むと、時刻が進まないまま
  // 並びだけが変わって、この端末にしか反映されない。
  const withSeq = list => {
    const n = {};
    return list.map(w => {
      const d = w.workDate || "";
      const i = n[d] || 0;
      n[d] = i + 1;
      return w.seq === i ? w : {
        ...w,
        seq: i
      };
    });
  };
  const setWorksSave = next => setWorksRaw(stampUpdated(withSeq(next), works));
  // 描画時に閉じ込めた works は、再描画を待たずに続けて操作されると古くなる。
  // 古い配列を元に保存すると直前の変更が巻き戻る。チェックを続けて2つ入れると
  // 1つしか残らない、外したはずの実績が戻る、といった形で表に出る。
  // 進捗のように連打されうる操作は、必ず保存済みの内容から読み直す。
  const updateWorks = fn => {
    const cur = load("tankmix:works", []);
    setWorksRaw(stampUpdated(withSeq(fn(cur)), cur));
  };
  const setChemMasterSave = next => {
    // 圃場・作業と同じ仕組みに乗せる。変わったものだけ送るために
    // 編集時刻が要る(中身が同じなら stampUpdated が時刻を進めない)。
    const stamped = stampUpdated(next.map(c => ({
      ...c,
      id: c.id || chemIdOf(c)
    })), load("tankmix:chemmaster", []));
    setChemMaster(stamped);
    save("tankmix:chemmaster", stamped);
  };
  const setCropsSave = next => {
    setCrops(next);
    save("tankmix:crops", next);
  };
  const addCrop = name => {
    const n = (name || "").trim();
    if (!n || crops.includes(n)) return;
    setCropsSave([...crops, n]);
  };
  const deleteCrop = name => setCropsSave(crops.filter(c => c !== name));
  // 作業行の表示用の圃場情報。マスタが残っていればマスタを優先し(名前・面積の変更が
  // 作業タブへ即反映される)、マスタが消えている場合だけ登録時のスナップショットを使う。
  const resolveWork = w => {
    const f = fields.find(x => x.id === w.fieldId);
    return f || w.snapshot || {
      name: "(不明)",
      crop: "",
      areaA: ""
    };
  };
  const upsertField = (data, id) => {
    if (id) {
      setFieldsSave(fields.map(f => f.id === id ? {
        ...f,
        ...data
      } : f));
      // スナップショットも全作業(実績入力済みを含む)を追従させる。
      // マスタを消したときに古い名前へ戻ってしまうのを防ぐため。
      setWorksSave(works.map(w => w.fieldId === id ? {
        ...w,
        snapshot: {
          ...w.snapshot,
          ...data
        }
      } : w));
      flash("圃場情報を更新しました");
      autoPushFields();
      return id;
    }
    const f = {
      id: newId(),
      name: data.name,
      crop: data.crop || "",
      area: (data.area || "").trim(),
      areaA: data.areaA
    };
    setFieldsSave([...fields, f]);
    autoPushFields();
    return f.id;
  };
  const deleteField = id => {
    addTomb("fields", id); // 消したことを他の端末へ伝えるための墓標
    setFieldsSave(fields.filter(f => f.id !== id));
    flash("圃場をマスタから削除しました(過去の記録は残ります)");
    autoPushFields();
  };
  // 地区ごとの連番振り直し。1件ずつ upsertField を呼ぶと、古い fields を元に
  // 上書きし合って最後の1件しか残らないので、必ずまとめて処理する。
  const renameFields = pairs => {
    const list = (pairs || []).filter(x => x && x.id != null && x.name);
    if (!list.length) return 0;
    const byId = new Map(list.map(x => [x.id, x.name]));
    // 名前を振り直したら、一覧の並びもその番号順にする。
    // 名前だけ変えて並びを放置すると、番号が飛び飛びに並んで見づらい。
    // 対象外の圃場は位置を動かさない(対象のあった位置に、新しい順で入れ直す)。
    const slots = [];
    fields.forEach((f, i) => {
      if (byId.has(f.id)) slots.push(i);
    });
    const seq = list.map(x => fields.find(f => f.id === x.id)).filter(Boolean);
    const next = fields.slice();
    slots.forEach((slot, k) => {
      const f = seq[k];
      if (f) next[slot] = {
        ...f,
        name: byId.get(f.id)
      };
    });
    setFieldsSave(next);
    // 作業側の控え(snapshot)も追従させる。ここを放置すると、
    // 過去の作業だけ古い名前のままになる。
    setWorksSave(works.map(w => byId.has(w.fieldId) ? {
      ...w,
      snapshot: {
        ...w.snapshot,
        name: byId.get(w.fieldId)
      }
    } : w));
    flash(list.length + "圃場の名前を付け直しました");
    autoPushFields();
    return list.length;
  };
  // 地図で囲んだ圃場(ポリゴン・中心座標つき)を登録
  const addFieldWithPolygon = data => {
    setFieldsSave([...fields, {
      id: newId(),
      name: data.name,
      crop: data.crop || "",
      area: (data.area || "").trim(),
      areaA: data.areaA,
      polygon: data.polygon,
      center: data.center
    }]);
    flash("圃場「" + data.name + "」を地図に登録しました(" + fmt(data.areaA, 2) + "a)");
    autoPushFields();
  };
  const makeWork = f => ({
    // 同じ日に同じ圃場をもう一度入れるとき(午前と午後で分けた等)は連番を足す。
    // 使っているIDは works 全体から見る(他の日とはそもそも衝突しない)。
    id: (() => {
      const used = new Set(works.map(w => String(w.id)));
      let nth = 1,
        id = workIdFor(workDate, f.id, 1, deviceId);
      while (used.has(String(id)) && nth < 50) {
        nth++;
        id = workIdFor(workDate, f.id, nth, deviceId);
      }
      return id;
    })(),
    workDate,
    fieldId: f.id,
    snapshot: {
      name: f.name,
      crop: f.crop || "",
      areaA: f.areaA
    },
    // 予定薬液量はマスタに持たせず、その日の投下量から計算する
    // (日をまたいで古い値を引きずらない)。
    // v9.36 まではここが必ず 0 で、「面積から一括計算」を押すまで入らなかった。
    // そのため、圃場を外して入れ直す・あとから足すと予定が 0 に戻り、
    // 地図の吹き出しから「予定散布量」が消えていた。
    plannedL: (() => {
      const rate = parseFloat(dayRate) || 0;
      const area = parseFloat(f.areaA) || 0;
      return rate > 0 && area > 0 ? plannedLFromArea(area, rate) : 0;
    })(),
    chems: [],
    totalL: 0,
    waterMl: 0,
    memo: "",
    reported: false,
    sprayedL: 0,
    reportAreaA: "",
    reportMemo: "",
    reportDate: "",
    synced: false,
    reportSynced: false
  });
  // 地区の一覧は圃場から作る。別マスタにすると圃場と食い違って
  // 陳腐化するため持たない(廃止したコースがそうだった)
  const areas = React.useMemo(() => {
    const set = new Set();
    fields.forEach(f => {
      const a = (f.area || "").trim();
      if (a) set.add(a);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "ja"));
  }, [fields]);
  // v8.31: コース(routes)を廃止し、そのまとまりを圃場の「地区」へ一度だけ引き継ぐ。
  // routes のデータ自体は消さず localStorage に残す(戻せるように)。
  // 既に地区が入っている圃場は上書きしない。
  React.useEffect(() => {
    if (localStorage.getItem("tankmix:areamigrated")) return;
    localStorage.setItem("tankmix:areamigrated", "1");
    const rs = load("tankmix:routes", []);
    if (!Array.isArray(rs) || rs.length === 0) return;
    const byField = new Map();
    rs.forEach(r => (r.fieldIds || []).forEach(fid => {
      // 複数のコースに入っていた圃場は、先に出たコース名を採る
      if (r.name && !byField.has(fid)) byField.set(fid, r.name);
    }));
    let n = 0;
    const next = fields.map(f => {
      if ((f.area || "").trim() || !byField.has(f.id)) return f;
      n++;
      return {
        ...f,
        area: byField.get(f.id)
      };
    });
    if (n > 0) {
      setFieldsSave(next);
      flash("コースを地区として引き継ぎました(" + n + "圃場)");
    }
  }, []);
  const addWork = fieldId => {
    const f = fields.find(x => x.id === fieldId);
    if (!f) return;
    if (works.some(w => w.workDate === workDate && w.fieldId === fieldId && !w.reported)) {
      flash("この圃場は既にこの日のリストにあります");
      return;
    }
    setWorksSave([...works, makeWork(f)]);
    flash("「" + f.name + "」を" + dateLabel(workDate) + "のリストに追加しました");
  };
  // 地区などから複数の圃場をまとめてこの日のリストへ入れる。
  // 1件ずつ addWork を呼ぶと古い works を元に上書きし合って1件しか入らないため、必ずまとめて処理する。
  const addWorks = fieldIds => {
    const exists = new Set(works.filter(w => w.workDate === workDate && !w.reported).map(w => w.fieldId));
    const add = [];
    (fieldIds || []).forEach(id => {
      if (exists.has(id)) return;
      const f = fields.find(x => x.id === id);
      if (!f) return;
      exists.add(id);
      add.push(makeWork(f));
    });
    if (add.length === 0) {
      flash("追加できる圃場がありません(すべてこの日のリストにあります)");
      return;
    }
    setWorksSave([...works, ...add]);
    flash(add.length + "圃場を" + dateLabel(workDate) + "のリストに追加しました");
  };
  // ── 前の日のやり残しを今日へ引き継ぐ ──
  // 170圃場を1日で回りきれないとき、翌日に「まだ済んでいない圃場だけ」を
  // 手で選び直すのは現実的でない。押す前に件数と圃場名を出す。
  // 圃場だけを入れ、薬剤は空で始める。希釈倍率はその日の投下量で
  // 決まる設計なので、前日の値をそのまま持ってくると用量を外す。
  // 予定薬液量は、その日の投下量を既に入れてあればそれで計算される(v9.36)。
  const carryOverIds = () => carryOverFieldIds(works, workDate, PROGRESS_CARRY_DAYS);
  // o.ask があれば、ブラウザ標準の確認の代わりにそれで尋ねる(新しい画面)
  const carryOverWorks = o => {
    const ids = carryOverIds();
    if (ids.length === 0) {
      flash("引き継ぐ圃場はありません(直近" + PROGRESS_CARRY_DAYS + "日のやり残しはすべて済んでいます)");
      return;
    }
    const names = ids.map(id => {
      const f = fields.find(x => x.id === id);
      return f ? f.name : "(名前なし)";
    });
    const head = names.slice(0, 12).join("、");
    const rest = names.length > 12 ? "\nほか" + (names.length - 12) + "圃場" : "";
    const text = "直近" + PROGRESS_CARRY_DAYS + "日でまだ済んでいない " + ids.length + "圃場を、" + dateLabel(workDate) + "のリストに追加します。\n\n" + head + rest + "\n\n薬剤は入りません(その日の薬剤を入れ直してください)。予定薬液量は、その日の投下量を入れてあれば面積から計算されます。前の日の記録はそのまま残ります。";
    if (o && o.ask) return o.ask(ids, text);
    if (!confirm(text)) return;
    addWorks(ids);
  };
  const removeWork = id => {
    addTomb("works", id);
    setWorksSave(works.filter(w => w.id !== id));
    // 墓標を積むだけでは、他の端末の進捗マップはその圃場を実績済のまま出し続ける。
    // 送るところまでやって初めて色が戻る
  };
  // 複数の作業をまとめて外す(選択削除・一括削除用)。
  // 1件ずつremoveWorkを呼ぶと古いworksを元に上書きし合って1件しか消えないため、必ずまとめて処理する。
  // この端末には無いのにシートに残っている行を消す。
  // 削除がサーバーに届かなかったとき(v8.78で修正した墓標の全消し)、
  // 端末からは作業が消えているので removeWorks が使えず、
  // 進捗地図に赤いまま残り続ける行ができていた。
  // 既存の残骸を片付ける道がどこにもなかったので足す(v8.80)。
  const removeServerWorks = ids => {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(x => x !== null && x !== undefined && x !== "");
    if (list.length === 0) return;
    addTomb("works", list);
    flash(list.length + "件を外しました。「☁ 作業予定を共有」を押すとサーバーからも消えます");
  };
  const removeWorks = ids => {
    const set = new Set(ids);
    if (set.size === 0) return;
    // 墓標を積んで送るところまでやる。v8.71 まではここだけ抜けていて、
    // まとめて外した圃場がシートに残り、進捗地図で未実施(赤)のままになっていた。
    // 1件ずつ外す removeWork には入っていたので、「外す」だと消えて
    // 「🗑 選択して削除」だと消えない、という差になっていた。
    addTomb("works", [...set]);
    setWorksSave(works.filter(w => !set.has(w.id)));
    flash(set.size + "件をこの日のリストから外しました。「☁ 作業予定を共有」を押すと他の端末にも反映されます");
  };

  // 1圃場ぶんの薬量 = 予定薬液量 ÷ 希釈倍率
  const scaleChem = (c, perMl) => {
    const r = parseFloat(c.ratio) || 0;
    return {
      name: c.name || "(無名)",
      form: c.form,
      use: c.use || "other",
      ratio: c.ratio,
      ml: r > 0 ? perMl / r : 0
    };
  };
  // 表示中の作業日の投下量。日付が変われば空から始める
  const dayRate = dayRateRaw && dayRateRaw.date === workDate ? dayRateRaw.rate : "";
  const setDayRate = v => {
    const next = {
      date: workDate,
      rate: v
    };
    setDayRateRaw(next);
    save("tankmix:dayrate", next);
  };
  // 表示中の作業日の薬剤。日付が変われば空から始める
  const dayChems = dayMix && dayMix.date === workDate ? dayMix.chems : [];
  const setDayChems = list => {
    const next = {
      date: workDate,
      chems: list
    };
    setDayMix(next);
    save("tankmix:daymix", next);
  };
  const addDayChem = (c) => setDayChems([...dayChems, {
    id: newId(),
    name: (c && c.name) || "",
    form: (c && c.form) || "sc",
    use: (c && c.use) || "fungicide",
    ratio: c && c.ratio != null ? String(c.ratio) : ""
  }]);
  const updateDayChem = (id, k, v) => setDayChems(dayChems.map(c => c.id === id ? {
    ...c,
    [k]: v
  } : c));
  // 薬剤名を登録済みマスタから選んだときは種類・剤型も引き継ぐ
  const setDayChemName = (id, name) => {
    // 名前の照合は正規化してから。半角カナで打った名前が全角カナで登録された
    // マスタに当たらず、剤型・種類が引き継がれない取りこぼしを防ぐ
    const m = chemMaster.find(x => normalizeChemName(x.name) === normalizeChemName(name));
    setDayChems(dayChems.map(c => c.id === id ? m ? {
      ...c,
      name,
      form: m.form,
      use: m.use || c.use
    } : {
      ...c,
      name
    } : c));
  };
  const removeDayChem = id => setDayChems(dayChems.filter(c => c.id !== id));
  const clearDayChems = () => setDayChems([]);
  // プリセットや前回薬液から、この日の薬剤欄をまとめて埋める
  const fillDayChems = list => {
    if (!list || list.length === 0) return;
    setDayChems(list.map(c => ({
      id: newId(),
      name: c.name || "",
      form: c.form || "sc",
      use: c.use || "other",
      ratio: c.ratio != null ? String(c.ratio) : ""
    })));
    flash("この日の薬剤に読み込みました");
  };
  // 倍率が入っている薬剤だけを適用対象にする
  const validDayChems = dayChems.filter(c => c.name.trim() && parseFloat(c.ratio) > 0);
  // 圃場に薬剤を適用したら、その内容を「前回薬液」として自動で控える。
  // (以前は調合タブの「この薬液を控える」を押す必要があったが、押し忘れが起きるため自動化した)
  const rememberMix = chemList => {
    const snap = chemList.map(c => ({
      name: c.name || "",
      form: c.form,
      use: c.use || "other",
      ratio: c.ratio
    }));
    setLastMix(snap);
    save("tankmix:lastmix", snap);
  };
  // 本日の散布投下量(10aあたりL)から、その日の全圃場の予定薬液量を面積に応じて一括計算
  const applyRatePerDay = ratePer10a => {
    const rate = parseFloat(ratePer10a);
    if (!(rate > 0)) {
      flash("10aあたりの量を入力してください");
      return;
    }
    // ここで覚える。あとから足した圃場にも同じ投下量で予定が入る(v9.36)
    setDayRate(ratePer10a);
    const dayWorks = works.filter(w => w.workDate === workDate && !w.reported);
    if (dayWorks.length === 0) {
      flash("この日の作業リストが空です");
      return;
    }
    let updated = 0;
    let noArea = 0;
    // 予定薬液量はマスタには書き込まず、その日の作業(works)にだけ反映する(翌日以降に古い値を残さない)
    setWorksSave(works.map(w => {
      if (w.workDate !== workDate || w.reported) return w;
      const f = resolveWork(w);
      const area = parseFloat(f.areaA) || 0;
      if (area <= 0) {
        noArea++;
        return w;
      }
      const planned = plannedLFromArea(area, rate);
      updated++;
      return {
        ...w,
        plannedL: planned
      };
    }));
    flash(updated + "圃場の予定薬液量を計算しました" + (noArea > 0 ? "(面積未入力 " + noArea + "件は対象外)" : ""));
  };
  // ── 散布済チェックの切り替え ──
  // 進捗マップの色は work.reported を見ている。ここを入り口にすることで、
  // 「散布量を入力する」と「終わったことにする」を分けられる。
  // 散布中は片手でチェックだけ入れ、量は後から「投下量から実績を一括入力」で埋める。
  //
  // 外したときは実績の値も消す。reported だけ false に戻すと、散布量が残ったまま
  // 未実施の圃場ができ、集計と地図が食い違う。
  const toggleDone = id => {
    const w = load("tankmix:works", []).find(x => x.id === id);
    if (!w) return;
    const f = resolveWork(w);
    updateWorks(cur => cur.map(x => {
      if (x.id !== id) return x;
      if (x.reported) {
        return {
          ...x,
          reported: false,
          sprayedL: 0,
          // 薬液は実績を入れたときに焼き付けている(v9.33)ので、
          // 取り消すならそれも戻す。残すと「撒いていないのに薬剤がある」
          // 記録になり、台帳の行も調合済のまま薬剤だけ残る
          chems: [],
          totalL: 0,
          waterMl: 0,
          flights: [],
          reportAreaA: "",
          reportMemo: "",
          reportDate: "",
          reportAt: "",
          // 実施していないことにしたのだから、済ませた人も消す。
          // 残すと、押し直したときに前の人の名前が残る(v8.99)
          by: "",
          reportSynced: false,
          // 既にシートへ「散布済」で送ってあるなら、取り消しも送らないと
          // アプリは未実施・シートは散布済という食い違いが黙って残る
          unreportPending: x.reportSynced ? true : x.unreportPending
        };
      }
      // 散布済にしたら、予定量をそのまま実績の初手として入れる(v9.35)。
      // 予定どおりに撒くことが多く、その場合は実績入力を開かずに済む。
      // 違ったら吹き出しの「実績を直す」で上書きできる。
      // 手で入れた値がある(0より大きい)ときは触らない。
      // 予定が未計算(0)なら 0 のまま。「終わった」ことは色で伝わる。
      const already = parseFloat(x.sprayedL) || 0;
      const planned = parseFloat(x.plannedL) || 0;
      const sprayed = already > 0 ? already : planned;
      return {
        ...x,
        // 実績が入るので、その日の薬液もここで焼き付ける(v9.33 と同じ扱い)。
        // 通さないと、散布済で入れた圃場だけ薬剤の無い記録になる
        ...stampDayChems(x, sprayed),
        reported: true,
        reportSynced: false,
        unreportPending: false,
        sprayedL: sprayed,
        reportAreaA: parseFloat(f.areaA) || "",
        reportDate: today(),
        // 実施した刻(ISO)。同じ日に2人が同じ圃場を済ませたとき、
        // どちらが後かを決めるのに使う。reportDate は日付しか無く決められない(v8.97)
        reportAt: nowIso(),
        // 実施済みを押した人。ここで一度だけ付け、あとは運ぶ(v8.99)
        by: recorder
      };
    }));
    // 進捗マップの色をその場で他の端末へ届ける。圏外なら未送信のまま残る
  };

  // ── 投下量から実績をまとめて入れる ──
  // 対象は「散布済にしたが、まだ実散布量が入っていない圃場」だけ。
  // 既に量を入れた圃場を上書きしない(手で入れた実測値を計算値で潰さないため)。
  // チェックしていない圃場は対象にしない。撒いていない圃場に実績が入ってしまう。
  const bulkReportFromRate = ratePer10a => {
    const rate = parseFloat(ratePer10a);
    if (!(rate > 0)) {
      flash("10aあたりの量を入力してください");
      return;
    }
    let updated = 0;
    let noArea = 0;
    const cur = load("tankmix:works", []);
    const next = cur.map(w => {
      if (w.workDate !== workDate || !w.reported) return w;
      if (parseFloat(w.sprayedL) > 0) return w; // 入力済みは触らない
      const area = parseFloat(resolveWork(w).areaA) || 0;
      if (area <= 0) {
        noArea++;
        return w;
      }
      updated++;
      const sprayed = plannedLFromArea(area, rate);
      return {
        ...w,
        // 実績が入った時点でその日の薬液を焼き付ける(v9.33)。
        // 個別入力(submitReport)と同じ扱いにしないと、一括で入れた圃場だけ
        // 薬剤の無い記録になる
        ...stampDayChems(w, sprayed),
        sprayedL: sprayed,
        reportAreaA: area,
        reportDate: w.reportDate || today(),
        reportSynced: false
      };
    });
    if (updated === 0) {
      flash(noArea > 0 ? "面積が入っていないため計算できませんでした(" + noArea + "圃場)" : "対象がありません(散布済にした圃場のうち、実散布量が空のものが対象です)");
      return;
    }
    setWorksRaw(stampUpdated(withSeq(next), cur));
    flash(updated + "圃場に実績を入れました" + (noArea > 0 ? "(面積未入力 " + noArea + "件は対象外)" : "") + "。送信は下の「☁ 実績を送信」から");
  };

  // 面積から計算するときは作業タブの一括計算と同じ端数処理を通す(0.01L単位)
  const effTotalL = mode === "direct" ? parseFloat(totalL) || 0 : plannedLFromArea(areaA, ratePer10a);
  const totalMl = effTotalL * 1000;
  const calc = chems.map((c, i) => {
    const ratio = parseFloat(c.ratio);
    const valid = ratio > 0;
    return {
      ...c,
      valid,
      ml: valid ? totalMl / ratio : 0,
      color: SWATCHES[i % SWATCHES.length]
    };
  });
  const chemMl = calc.reduce((s, c) => s + c.ml, 0);
  const waterMl = totalMl - chemMl;
  const over = totalMl > 0 && waterMl < 0;
  const ready = totalMl > 0 && calc.some(c => c.valid) && !over;
  const mixOrder = calc.filter(c => c.valid).slice().sort((a, b) => formOrder(a.form) - formOrder(b.form));
  // 倍率と10aあたり薬量は同じことの別の書き方なので、片方を直せば
  // もう片方も出し直す(v9.39)。散布量(L/10a)が決まっているときだけ。
  // 「面積から計算」でない(＝散布量が無い)ときは倍率だけを扱う
  const update = (id, k, v) => setChems(chems.map(c => {
    if (c.id !== id) return c;
    const next = { ...c, [k]: v };
    if (mode !== "area") return next;
    if (k === "ratio") next.mlPer10a = doseFromRatio(ratePer10a, v);
    if (k === "mlPer10a") next.ratio = ratioFromDose(ratePer10a, v);
    return next;
  }));
  // 散布量を変えたら、10aあたり薬量の表示も出し直す。
  // 倍率のほうを正とする(アプリの計算は倍率を使っているため)
  useEffect(() => {
    if (mode !== "area") return;
    setChems(cur => cur.map(c => {
      const ml = doseFromRatio(ratePer10a, c.ratio);
      return String(c.mlPer10a) === String(ml) ? c : { ...c, mlPer10a: ml };
    }));
  }, [ratePer10a, mode]);
  const updateChemName = (id, name) => {
    // 名前の照合は正規化してから。半角カナで打った名前が全角カナで登録された
    // マスタに当たらず、剤型・種類が引き継がれない取りこぼしを防ぐ
    const m = chemMaster.find(x => normalizeChemName(x.name) === normalizeChemName(name));
    // 登録薬剤に無い名前は、名前から剤型を決める(v9.61。電卓に剤型の欄が無いため)。
    // 決まらなければ液体(フロアブル)として扱う
    setChems(chems.map(c => c.id === id ? m ? {
      ...c,
      name,
      form: refineFormByName(m.name, m.form),
      use: m.use || c.use
    } : {
      ...c,
      name,
      form: guessFormByName(name) || "sc"
    } : c));
  };
  const addChem = () => setChems([...chems, newChem()]);
  const removeChem = id => setChems(chems.filter(c => c.id !== id));

  // 薬剤マスタは「薬剤名・種類・剤型・総使用回数の上限」だけを持つ単純な名前帳。
  // 希釈倍率はその日の散布水量で変わるため、マスタには持たせず作業タブで当日入力する。
  const upsertChemMaster = list => {
    let next = [...chemMaster];
    list.forEach(c => {
      if (!c.name || c.name === "(無名)") return;
      // 同上。半角カナ違いで同じ薬剤が二重登録されるのを防ぐ
      const i = next.findIndex(x => normalizeChemName(x.name) === normalizeChemName(c.name));
      const item = {
        name: c.name,
        form: c.form,
        use: c.use || "other"
      };
      // 上限は指定がなければ既存の登録値を引き継ぐ(自動登録で消えないように)
      const prevMax = i >= 0 ? next[i].maxUse : undefined;
      const mu = c.maxUse !== undefined && c.maxUse !== "" ? parseFloat(c.maxUse) || 0 : prevMax;
      if (mu) item.maxUse = mu;
      if (i >= 0) next[i] = item;else next.push(item);
    });
    setChemMasterSave(next);
    autoPushChems();
  };
  const addChemMaster = data => {
    const name = (data.name || "").trim();
    if (!name) return false;
    const exists = chemMaster.some(c => normalizeChemName(c.name) === normalizeChemName(name));
    upsertChemMaster([{
      name,
      form: data.form,
      use: data.use,
      maxUse: data.maxUse
    }]);
    flash(exists ? "「" + name + "」の登録内容を更新しました" : "薬剤「" + name + "」を登録しました");
    return true;
  };
  // 登録済み薬剤を調合タブの薬剤欄に呼び出す(倍率は登録値が入り、その場で変更できる)
  // 既に「水和剤」で登録してある薬剤も、名前がフロアブルなら液体として
  // 行へ入れる(v9.40)。マスタの値は書き換えない(人が直せる場所なので、
  // 黙って変えると次に開いたときに違う値が入っていて驚く)
  const applyChemMaster = (id, m) => setChems(chems.map(c => c.id === id ? {
    ...c,
    name: m.name,
    form: refineFormByName(m.name, m.form),
    use: m.use || c.use
  } : c));
  // 登録済み薬剤を新しい行として追加する
  const addChemFromMaster = m => setChems([...chems, {
    ...newChem(),
    name: m.name,
    form: refineFormByName(m.name, m.form),
    use: m.use || "other"
  }]);
  // 実績を入れた時点で、その日の薬液をその作業へ焼き付ける(v9.33)。
  //
  // v9.32 までは「②どこに撒くか」で圃場を選んで薬剤を当てていた。撒く前に
  // 薬剤が決まるので、その時点で調合済の行が共有され、あとで薬剤を変えたり
  // その日をやめたりすると食い違いが残っていた。その日は全圃場で同じ薬液を
  // 使う運用なので、薬剤は日に1セット入力するだけにして、圃場ごとの適用を
  // やめた。薬量は実際に撒いた量から出すので、予定を基準にするより実態に合う。
  const stampDayChems = (w, sprayedL) => {
    const list = validDayChems;
    if (!list.length) return {};
    const per = parseFloat(sprayedL) || 0;
    if (!(per > 0)) return {};
    const perMl = per * 1000;
    const scaled = list.map(c => scaleChem(c, perMl));
    const chemMlSum = scaled.reduce((sum, c) => sum + c.ml, 0);
    return {
      chems: scaled,
      totalL: per,
      waterMl: perMl - chemMlSum
    };
  };
  const submitReport = (id, rep) => {
    const flights = Array.isArray(rep.flights) ? rep.flights.filter(f => f > 0) : [];
    const next = works.map(w => w.id === id ? {
      ...w,
      ...stampDayChems(w, rep.sprayedL),
      reported: true,
      reportSynced: false,
      sprayedL: parseFloat(rep.sprayedL) || 0,
      flights: flights,
      // 散布面積は圃場マスタの面積をそのまま記録する(実績入力では面積を入力させない)
      reportAreaA: parseFloat(resolveWork(w).areaA) || "",
      reportMemo: rep.memo || "",
      reportDate: today(),
      // 後から数量を直しても、済ませた刻と人は動かさない。
      // 数字の訂正は「実施した」ことと別の話(v8.97 / v8.99)
      reportAt: w.reportAt || nowIso(),
      by: w.by || recorder
    } : w);
    setWorksSave(next);
    // 使った薬剤は薬剤マスタと「↩前回と同じ薬液」に残す。
    // v9.32 までは圃場への適用のときにやっていた
    if (validDayChems.length) {
      upsertChemMaster(validDayChems.map(c => ({
        name: c.name || "(無名)",
        form: c.form,
        use: c.use || "other"
      })));
      rememberMix(validDayChems);
    }
    flash(validDayChems.length
      ? "実績を保存しました(この日の薬剤を記録しました)。作業終了後に「☁ 実績を送信」を押してください"
      : "実績を保存しました。作業終了後に「☁ 実績を送信」を押してください");
    // 進捗マップ用の送信だけは、その場で自動で試みる。圏外なら失敗するが
    // 未送信のまま残るので、電波が戻ってから手動または次の保存時に送られる
  };

  const deleteWork = id => {
    addTomb("works", id);
    setWorksSave(works.filter(w => w.id !== id));
  };
  const post = (body, retries = 2) => postSb(body, retries);
  // Supabase へ送る(v9.49)。依頼と応答の形は GAS と同じにしてある(makeSbBackend)。
  // 通信できなかったときは GAS と同じく少し待って送り直す
  const sbRef = useRef(null);
  const getSb = () => {
    if (!sbRef.current) sbRef.current = makeSbBackend({
      url: SB_URL,
      key: SB_KEY,
      fetchFn: (u, init) => fetch(u, init),
      store: localStorage,
      // 受信した行を手元と突き合わせるための、手元の一覧。
      // 消してまだ送っていないもの(墓標)も「送っていない編集」として混ぜる。
      // 混ぜないと、消したばかりの行が受信で生き返る
      readLocal: kind => {
        const key = kind === "fields" ? "tankmix:fields" : kind === "works" ? "tankmix:works" : "tankmix:chemmaster";
        const m = new Map();
        load(key, []).forEach(x => {
          if (x) m.set(String(kind === "chems" ? x.id || chemIdOf(x) : x.id), x);
        });
        (loadTombs()[kind] || []).forEach(t => {
          const id = String(t.id);
          if (!m.has(id)) m.set(id, {
            id,
            updatedAt: t.updatedAt || "tomb",
            pushedAt: null
          });
        });
        return m;
      }
    });
    return sbRef.current;
  };
  const postSb = async (body, retries) => {
    getSb();
    const withWho = {
      ...body,
      by: body.by || recorder,
      deviceId
    };
    for (let attempt = 0; attempt <= retries; attempt++) {
      const j = await sbRef.current.call(withWho);
      if (j) {
        if (j.conflicts) flash("他の端末の変更と重なった " + j.conflicts + " 件は、サーバーの内容に合わせます(次の受信で反映)");
        return j;
      }
      if (attempt < retries) await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
    }
    return null;
  };


  const testConnection = async () => {
    if (!teamCode.trim()) {
      flash("チームコードを設定してください");
      return;
    }
    flash("接続を確認中…");
    const j = await post({
      type: "ping",
      team: teamCode.trim()
    }, 0);
    flash(!j ? "❌ Supabaseに接続できません。電波を確認してください" : j.ok ? "✅ 接続OK(Supabase・チーム「" + teamCode.trim() + "」に参加済み)" : "❌ " + j.error);
  };
  // ══════════ 進捗共有(レコード単位) ══════════
  // 従来の cloudSave / cloudLoad は「1チーム=1セルを丸ごと置き換える」方式で、
  // 誰かの保存が他の人の実績を消していた。ここから下は、変わったレコードだけを
  // 送る/受け取る経路。旧方式も残してあり、しばらくは両方使える。
  //
  // 役割を分けている:
  //   進捗(works)  … 送るだけ。他の端末の作業内容は取り込まない。
  //                   サーバーには進捗マップに要る要約(状態・実績量・記録者)しか
  //                   置いておらず、薬剤の明細まで戻せないため
  //   圃場(fields) … 双方向。ポリゴンを含む完全な内容をサーバーに置ける
  const SYNC_CHUNK = 200; // GAS側の PUSH_MAX(300)より小さくしておく

  const syncReady = () => {
    if (!shareOn) return false; // 共有オフ。送りも受け取りもしない
    return !!teamCode.trim();
  };
  // 共有できない理由は2つあり、直し方が違う。まとめて同じ文言を出すと
  // 「URLもチームも入っているのに送れない」の原因が分からなくなる。
  const notReadyMsg = () => shareOn ? "チームコードを設定してください" : "共有がオフです。画面右上の「共有オフ」を押して、共有をオンにしてください";
  const fieldToItem = f => {
    const c = compactField(f);
    return {
      id: c.id,
      name: c.name || "",
      crop: c.crop || "",
      area: c.area || "",
      areaA: c.areaA,
      center: c.center || null,
      polygon: c.polygon || [],
      updatedAt: c.updatedAt || "",
      by: recorder,
      deviceId
    };
  };
  const itemToField = it => ({
    id: it.id,
    name: it.name || "",
    crop: it.crop || "",
    area: it.area || "",
    areaA: it.areaA,
    center: it.center || null,
    polygon: it.polygon || [],
    updatedAt: it.updatedAt || "",
    // 受け取った時点で「送信済み」にしておく。そうしないと次の送信で
    // 受け取ったばかりの内容をそのまま送り返し、往復が終わらない
    pushedAt: it.updatedAt || ""
  });
  const workStatus = w => w.reported ? "done" : (w.chems || []).length > 0 ? "mixed" : "planned";
  const workToItem = (w, seq) => {
    const f = resolveWork(w);
    return {
      id: w.id,
      workDate: w.workDate || "",
      fieldId: w.fieldId,
      fieldName: f.name || "",
      status: workStatus(w),
      plannedL: parseFloat(w.plannedL) || 0,
      sprayedL: w.reported ? parseFloat(w.sprayedL) || 0 : 0,
      reportAreaA: w.reportAreaA || "",
      chemCount: (w.chems || []).length,
      chemText: (w.chems || []).map(c => (c.name || "(無名)") + "(" + (c.ratio || "?") + "倍)").join(" / "),
      // ここを recorder にすると、by が「作業した人」ではなく
      // 「最後に送った端末」になる。他の端末がやった作業を
      // この端末が少しでも触ると、サーバーの名前がこちらに入れ替わる。
      // その結果、端末ごとに違う名前が出る(v8.99 で直した)。
      // 名前を付けるのは「実施済みを押したとき」だけで、あとは運ぶ。
      by: outgoingBy(w, recorder),
      deviceId,
      // 刻まで入った ISO を優先する。古いデータには日付しか無い(v8.97)
      reportedAt: w.reported ? w.reportAt || w.reportDate || "" : "",
      updatedAt: w.updatedAt || "",
      // ここからは v8.58。受け取った端末が予定を組み直せるだけの中身。
      // 要約(薬剤数・薬剤内容の文字列)だけだと、希釈倍率も量も戻せない。
      crop: f.crop || "",
      areaA: f.areaA === "" || f.areaA === undefined ? "" : Number(f.areaA) || "",
      chems: w.chems || [],
      totalL: parseFloat(w.totalL) || 0,
      waterMl: parseFloat(w.waterMl) || 0,
      memo: w.memo || "",
      // v9.04 で送るようにした。台帳(防除記録)の備考は、散布済のときは
      // これを使う。作業シートに無いと台帳を作業シートから作り直せない(提案D)
      reportMemo: w.reportMemo || "",
      seq: seq === undefined || seq === null ? "" : seq
    };
  };
  // 受け取った1件 → この端末の作業
  const itemToWork = it => ({
    id: it.id,
    workDate: ymd(it.workDate),
    fieldId: it.fieldId,
    snapshot: {
      name: it.fieldName || "",
      crop: it.crop || "",
      areaA: it.areaA === "" || it.areaA === undefined ? "" : it.areaA
    },
    plannedL: it.plannedL || 0,
    chems: Array.isArray(it.chems) ? it.chems : [],
    totalL: it.totalL || 0,
    waterMl: it.waterMl || 0,
    memo: it.memo || "",
    reported: it.status === "done",
    sprayedL: it.sprayedL || 0,
    reportAreaA: it.reportAreaA || "",
    // v9.04 までは作業シートに列が無く、必ず空だった。古いGASからは
    // 今も undefined で来るので、受け側の合流で手元の値を残している
    reportMemo: it.reportMemo || "",
    reportDate: ymd(it.reportedAt),
    reportAt: String(it.atTime || it.reportedAt || ""),
    seq: it.seq === "" || it.seq === undefined ? "" : Number(it.seq),
    // 台帳(「防除記録」シート)へ送るのは、その作業をした端末の役目とする。
    // 受け取っただけの端末でも未送信扱いにすると、全員の画面に
    // 「未送信 38件」が出て、誰が送るべきか分からなくなる。
    // この端末で「散布済」を押し直せば reportSynced は false に戻り、
    // その時点でこの端末からも台帳へ送られる。
    synced: true,
    reportSynced: true,
    // 他の端末から受け取った印と、その記録者名。
    // これがないと、自分で送ったものと見分けがつかず
    // 「✓送信済」と出て、送った覚えのない行に見える。
    fromTeam: true,
    by: it.by || "",
    updatedAt: it.updatedAt || "",
    pushedAt: it.updatedAt || ""
  });

  // 件数で分割して送る。1回で送りきれる件数はGAS側の上限で決まる
  const pushItems = async (type, items) => {
    let sent = 0;
    // GASの生の応答(res)も戻す。呼び出し側(pushProgress)が
    // ledgerAdded/ledgerUpdatedの有無を見て、古いGASかどうかを
    // 判定するのに使う(v9.17)。件数を数えるだけの用途では今まで
    // 通り ok/sent/error だけ見ればよい
    let res = null;
    for (let i = 0; i < items.length; i += SYNC_CHUNK) {
      const part = items.slice(i, i + SYNC_CHUNK);
      const j = await post({
        type,
        team: teamCode.trim(),
        items: part
      }, 2);
      if (!j || !j.ok) return {
        ok: false,
        sent,
        error: j && j.error
      };
      sent += part.length;
      res = j;
    }
    return {
      ok: true,
      sent,
      res
    };
  };

  // ── 進捗を送る ──
  // quiet:true のときは画面に何も出さない(実績保存の直後に自動で呼ぶため)。
  // ── 作業の送信の本体(v9.41で予定共有/実績送信に分けた共通部) ──
  // 送る対象(pend)と削除の墓標(tombs)を呼び出し側で決め、ここは
  // 「渡されたものを送って印を立て直す」だけを担う。
  // 圏外や未設定なら黙って諦める。未送信のまま残るので、あとから手で送れる。
  //
  // syncing の共有について: 送信ボタン・見出しのバッジ・設定タブの送り直しなど、
  // この送信はあちこちから呼ばれる。同時に走ると tankmix:works の読み直し→
  // 書き戻しが競合し、片方の印が後勝ちで消える恐れがあるため、他の送信系
  // (cloudSave/cloudLoad/syncShared)と同じ syncing 状態を共有して連打・重複起動を
  // UI側でも止める。分けなかった理由: これらは全部 localStorage の同じコレクション
  // (tankmix:works・tankmix:fields 等)を丸ごと読み書きするので、状態を分けても
  // 「こちらは止まっているが syncShared は動いている」間に works を書き換えられると
  // 結局衝突する。1つの状態で足並みを揃えるほうが単純で安全と判断した。加えて
  // この送信は呼ばれる頻度が桁違いに高いので、state の反映(非同期)を待たずに
  // 弾ける ref(pushingRef)も別に持たせている(cloudSave 等は手動操作でしか
  // 呼ばれないため無くても実害が薄く、そこまでは揃えていない)。
  const pushWorks_ = async (pend, tombs, opt) => {
    const quiet = opt && opt.quiet;
    const doneMsg = (opt && opt.doneMsg) || "送信しました";
    const failMsg = (opt && opt.failMsg) || "送信に失敗しました";
    const emptyMsg = (opt && opt.emptyMsg) || "送っていないものはありません";
    if (!syncReady()) {
      if (!quiet) flash(notReadyMsg());
      return false;
    }
    if (pushingRef.current) return false;
    pushingRef.current = true;
    setSyncing(true);
    try {
      if (pend.length === 0 && tombs.length === 0) {
        if (!quiet) flash(emptyMsg);
        return true;
      }
      const items = pend.map(w => workToItem(w, w.seq)).concat(tombs.map(t => ({
        id: t.id,
        fieldId: 0,
        workDate: "",
        status: "planned",
        deleted: true,
        updatedAt: t.updatedAt,
        by: recorder,
        deviceId
      })));
      const r = await pushItems("pushWorks", items);
      if (!r.ok) {
        if (!quiet && r.error !== "auth") flash(failMsg + (r.error ? "(" + r.error + ")" : ""));
        return false;
      }
      // 送れたものだけ pushedAt を進める。送信中に編集された行は updatedAt が
      // 先へ進んでいるので、次回もう一度送られる
      //
      // v9.15: 台帳(防除記録)は pushWorks を受けた側(GAS)が直接書くようになった
      // (Task1)。record / report / unreport を別送りしていた専用の送信経路は
      // 無くなったので、台帳へ届いた印(synced / reportSynced / unreportPending)は
      // ここ(pushWorks の成功)だけを唯一のきっかけとして立てる。印の意味そのものは
      // 変えていない(未確認: GAS側が実際に台帳へ書けたかはこの応答からは分からず、
      // ok が返れば台帳も書けている前提で進めている)。
      const done = new Map(pend.map(w => [w.id, w.updatedAt]));
      setWorksRaw(load("tankmix:works", []).map(w => done.has(w.id) ? {
        ...w,
        pushedAt: done.get(w.id),
        synced: true,
        reportSynced: w.reported ? true : w.reportSynced,
        unreportPending: false
      } : w));
      // 送った墓標だけを差し引く。全消しにすると、送信中に外したものの
      // 削除が一緒に捨てられ、他端末に残り続ける(v8.78)
      const sentIds = new Set(tombs.map(x => String(x.id)));
      const t = loadTombs();
      t.works = t.works.filter(x => !sentIds.has(String(x.id)));
      save(TOMB_KEY, t);
      if (!quiet) flash(doneMsg + "(" + items.length + "件)");
      return true;
    } finally {
      pushingRef.current = false;
      setSyncing(false);
    }
  };
  // 送る対象は2つの合わせ技(v9.15の修正)。
  //   ① pendingOf(cur) … 中身の更新が pushedAt に追いついていないもの
  //   ② cur.filter(isPending) … 台帳の印がまだ立っていないもの
  // ①だけでは足りない。他端末の更新を pull で取り込むと、pushedAt は updatedAt に
  // 追いつく(itemToWork)一方、synced 等は「この端末の事情」として残るため、①からは
  // 外れるのに②には残り続ける。progressTargets がこの合流を担う。
  //
  // v9.41: 送信を「予定共有」と「実績送信」の2つに分けた。同じ pushWorks 経路だが、
  // 未実施(!reported=予定・調合済)と実施済(reported)で送るボタンを分ける。
  // GAS側はID単位のupsertなので、片方だけ送っても他方の行は消えない。
  //
  // 予定共有: 未実施の作業＋削除の墓標を送る。台帳(防除記録)には載らない
  // (GASが status!=="done" の行を台帳へ書かないため)。
  const pushPlan = async opt => {
    const cur = load("tankmix:works", []);
    const pend = progressTargets(cur).filter(w => !w.reported);
    const tombs = loadTombs().works;
    return pushWorks_(pend, tombs, {
      quiet: opt && opt.quiet,
      doneMsg: "作業予定を共有しました",
      failMsg: "作業予定の共有に失敗しました",
      emptyMsg: "共有していない予定はありません"
    });
  };
  // 実績送信: 実施済(reported)の作業を送る。墓標は予定側で送るのでここでは送らない。
  // これを受けたGASが「作業」シートと「防除記録」(台帳)の両方に書く。
  const pushResults = async opt => {
    const cur = load("tankmix:works", []);
    const pend = progressTargets(cur).filter(w => w.reported);
    return pushWorks_(pend, [], {
      quiet: opt && opt.quiet,
      doneMsg: "実績を送信しました",
      failMsg: "実績の送信に失敗しました",
      emptyMsg: "送っていない実績はありません"
    });
  };

  // ── 圃場マスタを送る ──
  const pushFieldsSync = async opt => {
    const quiet = opt && opt.quiet;
    if (!syncReady()) {
      if (!quiet) flash(notReadyMsg());
      return false;
    }
    const cur = load("tankmix:fields", []);
    const pend = pendingOf(cur);
    const tombs = loadTombs().fields;
    if (pend.length === 0 && tombs.length === 0) {
      if (!quiet) flash("送っていない圃場はありません");
      return true;
    }
    const items = pend.map(fieldToItem).concat(tombs.map(t => ({
      id: t.id,
      deleted: true,
      updatedAt: t.updatedAt,
      by: recorder,
      deviceId
    })));
    const r = await pushItems("pushFields", items);
    if (!r.ok) {
      if (!quiet && r.error !== "auth") flash("圃場の送信に失敗しました" + (r.error ? "(" + r.error + ")" : ""));
      return false;
    }
    const done = new Map(pend.map(f => [f.id, f.updatedAt]));
    setFieldsRaw(load("tankmix:fields", []).map(f => done.has(f.id) ? {
      ...f,
      pushedAt: done.get(f.id)
    } : f));
    // 送った墓標だけを差し引く。全消しにすると、送信中に外したものの
    // 削除が一緒に捨てられ、他端末に残り続ける(v8.78)
    const sentIds = new Set(tombs.map(x => String(x.id)));
    const t = loadTombs();
    t.fields = t.fields.filter(x => !sentIds.has(String(x.id)));
    save(TOMB_KEY, t);
    if (!quiet) flash("圃場を送信しました(" + items.length + "件)");
    return true;
  };

  // ── 薬剤マスタを送る ──
  const chemToItem = c => ({
    id: c.id || chemIdOf(c),
    name: c.name || "",
    use: c.use || "",
    form: c.form || "",
    maxUse: c.maxUse || "",
    updatedAt: c.updatedAt || "",
    by: recorder,
    deviceId
  });
  const itemToChem = it => {
    const o = {
      id: it.id,
      name: it.name || "",
      use: it.use || "other",
      form: it.form || "",
      updatedAt: it.updatedAt || "",
      // 受け取った時点で「送信済み」にしておく(圃場と同じ理由)
      pushedAt: it.updatedAt || ""
    };
    if (it.maxUse) o.maxUse = Number(it.maxUse);
    return o;
  };
  const pushChemsSync = async opt => {
    const quiet = opt && opt.quiet;
    if (!syncReady()) {
      if (!quiet) flash(notReadyMsg());
      return false;
    }
    const cur = load("tankmix:chemmaster", []);
    const pend = pendingOf(cur);
    const tombs = loadTombs().chems;
    if (pend.length === 0 && tombs.length === 0) return true;
    const items = pend.map(chemToItem).concat(tombs.map(t => ({
      id: t.id,
      name: "",
      deleted: true,
      updatedAt: t.updatedAt,
      by: recorder,
      deviceId
    })));
    const r = await pushItems("pushChems", items);
    if (!r.ok) {
      if (!quiet && r.error !== "auth") flash("薬剤の送信に失敗しました" + (r.error ? "(" + r.error + ")" : ""));
      return false;
    }
    // 送れたものだけ pushedAt を進める。送信中に編集された行は次回もう一度送られる
    const done = new Map(pend.map(c => [c.id, c.updatedAt]));
    const nextC = load("tankmix:chemmaster", []).map(c => done.has(c.id) ? {
      ...c,
      pushedAt: done.get(c.id)
    } : c);
    setChemMaster(nextC);
    save("tankmix:chemmaster", nextC);
    // 送った墓標だけを差し引く。全消しにすると、送信中に外したものの
    // 削除が一緒に捨てられ、他端末に残り続ける(v8.78)
    const sentIds = new Set(tombs.map(x => String(x.id)));
    const t = loadTombs();
    t.chems = t.chems.filter(x => !sentIds.has(String(x.id)));
    save(TOMB_KEY, t);
    if (!quiet) flash("薬剤を送信しました(" + items.length + "件)");
    return true;
  };

  // ── 圃場マスタを受け取る(差分) ──
  const pullSharedSync = async opt => {
    const quiet = opt && opt.quiet;
    if (!syncReady()) {
      if (!quiet) flash(notReadyMsg());
      return false;
    }
    const since = localStorage.getItem("tankmix:pullat") || "";
    const j = await post({
      type: "pull",
      team: teamCode.trim(),
      since
    }, 1);
    if (!j || !j.ok) {
      if (!quiet && !(j && j.error === "auth")) flash("受信に失敗しました" + (j && j.error ? "(" + j.error + ")" : ""));
      return false;
    }
    const cur = load("tankmix:fields", []);
    const byId = new Map(cur.map(f => [String(f.id), f]));
    let added = 0,
      updated = 0,
      removed = 0;
    (j.fields || []).forEach(inc => {
      const key = String(inc.id);
      const old = byId.get(key);
      if (inc.deleted) {
        // 手元のほうが新しければ削除を適用しない。作業IDと薬剤IDは
        // 内容から決まるので、入れ直したものを古い墓標が消してしまう(v8.78)
        if (old && String(old.updatedAt || "") > String(inc.updatedAt || "")) return;
        if (old) {
          byId.delete(key);
          removed++;
        }
        return;
      }
      if (!old) {
        byId.set(key, itemToField(inc));
        added++;
        return;
      }
      // この端末に、まだ送っていない新しい編集があるなら残す。
      // 受け取った側で上書きすると、目の前で直したばかりの形が戻る
      if (keepLocalEdit(old.updatedAt, inc.updatedAt)) return;
      byId.set(key, {
        ...old,
        ...itemToField(inc)
      });
      updated++;
    });
    if (added || updated || removed) setFieldsRaw(Array.from(byId.values()));
    // 作業(その日の予定)。v8.57までは送るだけで、受け取っていなかった。
    // サーバーに進捗マップ用の要約しか置いていなかったためで、
    // v8.58 で薬剤の中身・作物・面積・並び順を足して配れるようにした。
    // 古いGASはこれらの列を持たないので、空の予定が入ってくる。
    // workPlan の印がないGASからは取り込まない。
    if (j.plan === true && Array.isArray(j.works) && j.works.length) {
      const curW = load("tankmix:works", []);
      const byW = new Map(curW.map(w => [String(w.id), w]));
      let wChanged = 0;
      j.works.forEach(inc => {
        const key = String(inc.id);
        const old = byW.get(key);
        if (inc.deleted) {
          // 手元のほうが新しければ削除を適用しない。作業IDと薬剤IDは
          // 内容から決まるので、入れ直したものを古い墓標が消してしまう(v8.78)
          if (old && String(old.updatedAt || "") > String(inc.updatedAt || "")) return;
          if (old) {
            byW.delete(key);
            wChanged++;
          }
          return;
        }
        if (!inc.workDate) return; // 壊れた行は入れない
        if (old && keepLocalEdit(old.updatedAt, inc.updatedAt)) return;
        byW.set(key, old ? {
          ...old,
          ...itemToWork(inc),
          // 台帳への送信状態はこの端末の事情。受信で上書きしない
          synced: old.synced,
          reportSynced: old.reportSynced,
          unreportPending: old.unreportPending,
          // 実績メモは v9.04 まで作業シートに列が無く、必ず空で戻ってきた。
          // 自分が送った行が戻ってきたときに消えていた(v8.78)。
          // 列を足したあとも、古いGASにつないでいる間は空で来るので、
          // 「来たほうを優先し、無ければ手元を残す」は変えない
          reportMemo: inc.reportMemo || old.reportMemo || ""
        } : itemToWork(inc));
        wChanged++;
      });
      if (wChanged) {
        // 新しく入った作業が末尾に積まれると順番がめちゃくちゃになる。
        // 日ごとにまとめ、送ってきた並び順で並べ直す。
        const nextW = Array.from(byW.values());
        const order = new Map();
        nextW.forEach((w, i) => order.set(w.id, i));
        nextW.sort((a, b) => {
          const da = String(a.workDate || ""),
            db = String(b.workDate || "");
          if (da !== db) return da < db ? -1 : 1;
          const sa = a.seq === "" || a.seq === undefined ? order.get(a.id) : a.seq;
          const sb = b.seq === "" || b.seq === undefined ? order.get(b.id) : b.seq;
          if (sa !== sb) return sa - sb;
          return order.get(a.id) - order.get(b.id);
        });
        setWorksRaw(nextW);
      }
    }
    // 薬剤も同じ応答で配られる。古いGASは chems を返さないので、
    // 無いときは何もしない(ここで空配列として扱うと全件消えることになる)
    if (Array.isArray(j.chems) && j.chems.length) {
      const curC = load("tankmix:chemmaster", []);
      const byC = new Map(curC.map(c => [String(c.id || chemIdOf(c)), c]));
      let cChanged = 0;
      j.chems.forEach(inc => {
        const key = String(inc.id);
        const old = byC.get(key);
        if (inc.deleted) {
          // 手元のほうが新しければ削除を適用しない。作業IDと薬剤IDは
          // 内容から決まるので、入れ直したものを古い墓標が消してしまう(v8.78)
          if (old && String(old.updatedAt || "") > String(inc.updatedAt || "")) return;
          if (old) {
            byC.delete(key);
            cChanged++;
          }
          return;
        }
        if (old && keepLocalEdit(old.updatedAt, inc.updatedAt)) return;
        byC.set(key, old ? {
          ...old,
          ...itemToChem(inc)
        } : itemToChem(inc));
        cChanged++;
      });
      if (cChanged) {
        const nextC = Array.from(byC.values());
        setChemMaster(nextC);
        save("tankmix:chemmaster", nextC);
      }
    }
    // serverTime は応答が含む範囲の終わり。次回はここから先だけを受け取る
    if (j.serverTime) localStorage.setItem("tankmix:pullat", j.serverTime);
    if (!quiet) flash("受信しました(追加" + added + "・更新" + updated + "・削除" + removed + ")");
    return true;
  };

  // 送ってから受け取る。順番が逆だと、自分の未送信の変更が
  // 受け取った内容で埋もれたまま送られない
  const syncShared = async () => {
    if (!syncReady()) {
      flash(notReadyMsg());
      return;
    }
    setSyncing(true);
    const okPush = await pushFieldsSync({
      quiet: true
    });
    const okChem = await pushChemsSync({
      quiet: true
    });
    const okPull = await pullSharedSync({
      quiet: true
    });
    setSyncing(false);
    if (okPush && okChem && okPull) flash("☁ 圃場と薬剤を同期しました");else flash("同期に失敗しました。電波を確認してください");
  };

  // ── 別のチームの防除記録を読む(v9.51) ──
  // 端末に保存はしない(防除記録タブで見るだけ)。手元の作業・同期の状態は変えない。
  // GAS は pull を since 空で呼ぶと全件が返る(受信の印 pullat は進めない)。
  const loadTeamRecords = async team => {
    const t = String(team || "").trim();
    if (!t) return {
      error: "チームコードを入れてください"
    };
    if (!shareOn) return {
      error: "共有がオフです。画面右上の「共有オフ」を押して、共有をオンにしてください"
    };
    const j = await post({
      type: "teamWorks",
      team: t
    }, 1);
    if (!j) return {
      error: "通信できませんでした。電波を確認してください"
    };
    if (!j.ok) return {
      error: j.error === "auth" ? "共有パスワードが違います" : j.error || "読み込めませんでした"
    };
    const list = (j.works || []).filter(it => it && !it.deleted && it.workDate).map(itemToWork).filter(w => w.reported);
    return {
      works: list
    };
  };
  // ── 進捗マップ用の読み取り ──
  // 失敗の理由を区別して返す。「設定していない」「電波がない」「GASが古い」で
  // 案内すべきことが違うのに、まとめて「取得できません」と出すと直しようがない
  const fetchProgress = async (from, to) => {
    // 共有オフと未設定は直し方が違う。まとめて「設定」で返すと、
    // URLもチームも入っているのに設定タブへ案内されてしまう
    if (!shareOn) return {
      error: "共有オフ"
    };
    if (!syncReady()) return {
      error: "設定"
    };
    const j = await post({
      type: "progress",
      team: teamCode.trim(),
      from,
      to
    }, 1);
    if (!j) return {
      error: "通信"
    };
    if (!j.ok) return {
      error: j.error === "unknown type" ? "GAS" : j.error || "不明"
    };
    return j;
  };

  // ── 農薬データの取り込み(GAS経由・分割受信) ──
  // 起動時に、取り込み済みかどうかだけ確認して設定タブの表示に使う
  useEffect(() => {
    let alive = true;
    chemDbMeta().then(m => {
      if (alive) setChemDbInfo(m);
    });
    return () => {
      alive = false;
    };
  }, []);
  const importChemDb = async () => {
    if (!teamCode.trim()) {
      flash("先に「共有とチーム」でチームコードを設定してください");
      return;
    }
    if (chemDbBusy) return; // 二重押し防止(ボタン側でも disabled にしている)
    setChemDbBusy(true);
    setChemDbProgress("接続中…");
    try {
      // part 0 から順に受け取って連結する。総パート数は最初の応答で分かる。
      let text = "";
      let part = 0;
      let total = 1;
      while (part < total) {
        const j = await post({
          type: "chemdbLoad",
          team: teamCode.trim(),
          part,
          size: 250000
        }, 2);
        if (!j) throw new Error("送信先につながりません");
        if (j.error === "auth") return; // 案内は post() が出している
        if (!j.ok) throw new Error(j.error === "chemdb not found" ? "Supabaseの Storage「chemdb」に chemdb.json がありません。管理画面から上げてください" : j.error || "取得に失敗しました");
        total = Math.max(1, Number(j.total) || 1);
        text += String(j.chunk || "");
        part++;
        setChemDbProgress(part + "/" + total + " パート");
        // 万一 total が壊れた値で返っても、無限に取りに行かないようにする
        if (part > 100) throw new Error("パート数が多すぎます。chemdb.json を確認してください");
      }
      // 全部そろってから解釈する。途中まで保存すると、次回「取り込み済み」の顔をして
      // 中身が欠けたデータで検索することになる
      const data = JSON.parse(text);
      if (!Array.isArray(data) || data.length === 0) throw new Error("データの形式が違います");
      const rec = {
        data,
        savedAt: new Date().toISOString(),
        count: data.length
      };
      await chemDbPutRecord(rec);
      resetChemDbCache();
      setChemDbInfo({
        count: rec.count,
        savedAt: rec.savedAt
      });
      flash("農薬データを取り込みました(" + rec.count.toLocaleString() + "件)");
    } catch (e) {
      flash("取り込みに失敗しました:" + (e && e.message ? e.message : e));
    } finally {
      setChemDbBusy(false);
      setChemDbProgress("");
    }
  };
  const deleteChemDb = async o => {
    if (!(o && o.asked === true) && !confirm(SETTINGS_ASK.chemdb)) return;
    try {
      await chemDbDeleteRecord();
      resetChemDbCache();
      setChemDbInfo(null);
      flash("農薬データを削除しました");
    } catch (e) {
      flash("削除に失敗しました");
    }
  };
  const loadLastMix = () => {
    if (!lastMix || lastMix.length === 0) {
      flash("前回の調合がありません");
      return;
    }
    setChems(lastMix.map(c => ({
      ...c,
      id: uid++
    })));
    flash("前回と同じ薬液を読み込みました");
  };
  // 作業タブで決めたこの日の薬剤を、そのまま調合電卓の薬剤欄へ入れる(v9.59)。
  // 以前は同じ薬剤を作業タブと調合タブの2か所で入れていた
  const loadDayChems = () => {
    if (validDayChems.length === 0) {
      flash("この日の薬剤がまだ入っていません");
      return;
    }
    setChems(validDayChems.map(c => ({
      ...newChem(),
      name: c.name,
      form: c.form || "sc",
      use: c.use || "other",
      ratio: c.ratio
    })));
    flash("本日の薬剤を読み込みました");
  };
  const deleteChemMaster = name => {
    // 消したこと自体を送らないと、他の端末から次の同期で復活する
    const gone = chemMaster.filter(c => c.name === name);
    if (gone.length) addTomb("chems", gone.map(c => c.id || chemIdOf(c)));
    setChemMasterSave(chemMaster.filter(c => c.name !== name));
    autoPushChems();
  };
  const editChemMaster = (name, data) => {
    setChemMasterSave(chemMaster.map(c => c.name === name ? {
      ...c,
      ...data
    } : c));
    autoPushChems();
  };
  const exportCSV = () => {
    // 中身は防除記録タブの書き出しと共通(worksToCSV)
    downloadText(worksToCSV(works, resolveWork), "散布記録_" + today() + ".csv");
    flash("CSVを出力しました");
  };

  // 農薬使用回数警告(同圃場×同農薬の使用回数をカウント、デフォルト上限3回)
  const chemWarnings = React.useMemo(() => {
    const counts = new Map();
    // 作期開始日より前の記録は数えない(作期ごとに使用回数がリセットされるため)。
    // 判定は散布した日(workDate)で行う。reportDate は「実績を入力した日」なので、
    // 後日まとめて入力すると作期の内外を取り違える
    works.filter(w => w.reported).filter(w => {
      if (!seasonStart) return true;
      const d = w.workDate || w.reportDate || "";
      return d >= seasonStart;
    }).forEach(w => {
      const f = resolveWork(w);
      // 圃場は id で数える(圃場名を変えてもカウントが分裂しないように)
      const fieldKey = w.fieldId != null ? "id:" + w.fieldId : "name:" + f.name;
      (w.chems || []).forEach(c => {
        // 薬剤名は他の集計と同じ NFKC 正規化を通す。半角カナで入力した薬剤が
        // 別物として数えられ、上限の警告が出ないのを防ぐ
        const chemName = normalizeChemName(c.name);
        if (!chemName) return; // 名前のない薬剤は上限を照合できないので数えない
        const key = fieldKey + "||" + chemName;
        const hit = counts.get(key);
        if (hit) hit.count += 1;else counts.set(key, {
          fieldName: f.name,
          chemName,
          count: 1
        });
      });
    });
    const warnings = [];
    counts.forEach(entry => {
      // 薬剤マスタに登録された総使用回数の上限を使う(未設定なら既定値)。
      // マスタ側の名前も正規化して突き合わせる
      const m = chemMaster.find(x => normalizeChemName(x.name) === entry.chemName);
      const limit = m && parseFloat(m.maxUse) > 0 ? parseFloat(m.maxUse) : CHEM_LIMIT_DEFAULT;
      if (entry.count >= limit - 1) {
        warnings.push({
          fieldName: entry.fieldName,
          chemName: entry.chemName,
          count: entry.count,
          limit
        });
      }
    });
    return warnings.sort((a, b) => b.count - a.count);
  }, [works, fields, chemMaster, seasonStart]);
  // 未送信の件数は「選んでいる作業日」ぶんだけを数える(見出しのバッジに出す表示用)
  const pendingCount = works.filter(w => w.workDate === workDate && isPending(w)).length;
  // v9.41: 見出しの送信バッジは「実績が未送信のときだけ」出す(本人の指定)。
  // 予定の共有は「本日の作業圃場登録」の中のボタンで行うので、ここには出さない。
  const resultPendingCount = works.filter(w => w.workDate === workDate && w.reported && isPending(w)).length;

  // v9.38: 電波が戻ったときの自動送信もやめた。進捗を送るのは
  // 送信ボタン(予定共有/実績送信)を押したときだけ。未送信は件数で見えているので、
  // いつ送るかは人が決める。

  // 見た目の表示用。上の効果は「戻ったときに送る」ためのもので、
  // 役割が違うので別に持つ。
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  // 画面上部(新旧で同じものを渡す)
  const headProps = {
    online,
    shareOn,
    setShareOn,
    teamCode,
    setTab: goTab,
    flash,
    resultPendingCount,
    pushResults,
    syncing,
    openTeam: () => {
      setTeamJump(true);
      goTab("settings");
    }
  };
  return /*#__PURE__*/React.createElement("div", {
    style: S.page,
    className: "app-shell" + (tab === "records" ? " tab-records" : "")
  }, pickUi(React.createElement(AxHeader, headProps), React.createElement(AppHeaderOld, headProps), {
    quiet: true
  }), saveFail && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.warnBand,
      background: "#FDE2E2",
      borderColor: "#E58B8B"
    },
    className: "no-print"
  }, /*#__PURE__*/React.createElement("span", {
    style: S.warnIcon
  }, "⚠"), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 0,
      fontSize: 13,
      fontWeight: 700
    }
  }, saveFail), /*#__PURE__*/React.createElement("button", {
    onClick: () => setSaveFail(""),
    style: {
      ...S.smallSecondary,
      flex: "none",
      padding: "4px 10px"
    }
  }, "閉じる")), chemWarnings.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: S.warnBand,
    className: "no-print"
  }, /*#__PURE__*/React.createElement("span", {
    style: S.warnIcon
  }, "⚠"), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 0
    }
  }, chemWarnings.slice(0, 2).map((w, i) => /*#__PURE__*/React.createElement("span", {
    key: i,
    style: {
      marginRight: 12,
      fontSize: 13,
      fontWeight: 700
    }
  }, w.fieldName, " × ", w.chemName, "：", w.count, "回", w.count >= w.limit ? " 🚫超過" : " (上限" + w.limit + "回)")), chemWarnings.length > 2 && /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: "#8a2f1c"
    }
  }, "他", chemWarnings.length - 2, "件"))), toast && /*#__PURE__*/React.createElement("div", {
    style: S.toast,
    className: "app-toast"
  }, toast), /*#__PURE__*/React.createElement("main", {
    style: tab === "map" ? S.mainFull : S.main
  }, tab === "calc" && /*#__PURE__*/React.createElement(CalcTab, {
    mode,
    setMode,
    totalL,
    setTotalL,
    areaA,
    setAreaA,
    ratePer10a,
    setRatePer10a,
    calc,
    chems,
    update,
    updateChemName,
    addChem,
    removeChem,
    applyChemMaster,
    addChemFromMaster,
    effTotalL,
    totalMl,
    waterMl,
    over,
    ready,
    mixOrder,
    chemMaster,
    lastMix,
    loadLastMix,
    // 作業タブで決めたこの日の薬剤(v9.59)
    dayChems: validDayChems,
    workDate,
    loadDayChems,
    // 調合タブの「🧪 薬剤」側で使う(旧データベースタブの中身)
    addChemMaster,
    deleteChemMaster,
    editChemMaster
  }), tab === "work" && /*#__PURE__*/React.createElement(WorkTab, {
    works,
    fields: fieldsShown,
    workDate,
    setWorkDate,
    resolveWork,
    addWork,
    removeWork,
    removeWorks,
    upsertField,
    areas,
    addWorks,
    carryOverWorks,
    carryOverCount: carryOverIds().length,
    applyRatePerDay,
    toggleDone,
    removeServerWorks,
    bulkReportFromRate,
    submitReport,
    deleteWork,
    pushPlan,
    pushResults,
    syncing,
    exportCSV,
    gasUrl: SB_URL,
    lastMix,
    chemMaster,
    dayRate,
    setDayRate,
    dayChems,
    validDayChems,
    addDayChem,
    updateDayChem,
    setDayChemName,
    removeDayChem,
    clearDayChems,
    fillDayChems,
    crops,
    addCrop,
    areaUnitKey,
    volUnitKey,
    tankCapacityL,
    flash,
    // 進捗地図(作業タブの「🚦 進捗地図」表示)に渡す
    recorder,
    fetchProgress,
    mapEngine,
    gmapKey,
    gmapId,
    // 地名(ラスター)⇔回転(ベクター)の共有切替(v9.44)
    mapVector,
    setMapVector,
    pullSec
  }), mapMounted && /*#__PURE__*/React.createElement("div", {
    style: tab === "map" ? undefined : {
      display: "none"
    }
  }, /*#__PURE__*/React.createElement(MapTabRouter, {
    // マップIDを入れ替えたら地図を作り直す。ラスターかベクターかは作るときに決まる。
    // 地名優先(mapVector=false)のときはマップIDを使わない=ラスターになるので、
    // key も実効ID("raster")にして切替のたびに作り直させる(v9.44)。
    key: mapVector && gmapId ? gmapId : "raster",
    fields: fieldsShown,
    // 表示は除外後(fieldsShown)、書き込みは生(fields)。地図タブの中には
    // 「編集対象を生の一覧から引き直してから書き込む」処理があるため、
    // 除外中の圃場も含む生の一覧をここで渡しておく(Finding1, v9.23)。
    fieldsAll: fields,
    works,
    addFieldWithPolygon,
    upsertField,
    // 「📋 一覧」を圃場マスタにしたため、削除と連番振り直しもここで行う
    deleteField,
    renameFields,
    areaUnitKey,
    areas,
    crops,
    addCrop,
    flash,
    mapEngine,
    gmapKey,
    gmapId,
    // 地名(ラスター)⇔回転(ベクター)の共有切替(v9.44)
    mapVector,
    setMapVector,
    setTab,
    // 端末ごとの圃場除外(v9.19)。FieldMasterPanel の一覧に渡す
    excluded,
    setExcluded,
    // 表示中かどうか。隠れている間は大きさを測れないので採寸を止め、
    // 戻ってきたときに測り直させる
    active: tab === "map"
  })), tab === "records" && /*#__PURE__*/React.createElement(RecordsTab, {
    works,
    teamCode: teamCode.trim(),
    loadTeamRecords,
    fields,
    resolveWork,
    seasonStart,
    chemMaster,
    recorder,
    areaUnitKey,
    volUnitKey,
    flash
  }), tab === "settings" &&/*#__PURE__*/React.createElement(SettingsTab, {
    redraw,
    teamJump,
    setTeamJump,
    areaUnitKey,
    setAreaUnitKey,
    volUnitKey,
    setVolUnitKey,
    tankCapacityL,
    setTankCapacityL,
    recorder,
    setRecorder,
    teamCode,
    setTeamCode,
    teamCodeAtLoad,
    shareOn,
    setShareOn,
    pullSec,
    setPullSec,
    testConnection,
    syncShared,
    pushPlan,
    pushResults,
    syncing,
    chemDbInfo,
    chemDbBusy,
    chemDbProgress,
    importChemDb,
    deleteChemDb,
    crops,
    addCrop,
    deleteCrop,
    mapEngine,
    setMapEngine,
    gmapKey,
    gmapKeyInput,
    setGmapKeyInput,
    saveGmapKey,
    gmapId,
    gmapIdInput,
    setGmapIdInput,
    saveGmapId,
    seasonStart,
    setSeasonStart,
    eraseAllData,
    forceUpdate,
    // 元に戻すUI(v9.20)。外した圃場の名前は除外後の一覧(fieldsShown)には
    // 無いので、名前を引けるよう生の fields をそのまま渡す
    fieldsAll: fields,
    excluded,
    setExcluded
  })), pickUi(React.createElement(AxTabs, {
    tab,
    setTab: goTab
  }), React.createElement(AppTabsOld, {
    tab,
    setTab
  }), {
    quiet: true
  }));
}

// ═══════════════════ 画面上部と下のタブ(以前の画面) ═══════════════════
function AppHeaderOld({
  online,
  shareOn,
  setShareOn,
  teamCode,
  setTab,
  flash,
  resultPendingCount,
  pushResults,
  syncing
}) {
  return /*#__PURE__*/React.createElement("header", {
    style: S.header,
    className: "no-print"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 10
    }
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h1", {
    style: S.title
  }, "農薬散布防除記録")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      alignItems: "flex-end",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.versionTag
  }, APP_VERSION))), /*#__PURE__*/React.createElement("div", {
    // 接続状態とチームは見出しの下に1行で置く。バージョンの隣に積むと
    // 右の列が広がって、タイトルが3行に折れる(実測 見出し128px)
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "flex-end",
      columnGap: 6,
      rowGap: 4,
      flexWrap: "wrap",
      marginTop: 8
    }
  }, /*#__PURE__*/React.createElement("span", {
    // 電波の有無。圏外でもアプリは動くが、共有は止まる。
    // 「送ったつもりで届いていない」を先に気づけるように常に出す。
    // navigator.onLine は「網に繋がっているか」であって、
    // 送信先に届くかどうかまでは分からない。
    style: {
      ...S.hdrChip,
      background: online ? "#E6F2EA" : "#F6E4E0",
      color: online ? "#1F6B43" : "#9A3B26",
      borderColor: online ? "#BFDDCB" : "#E7C3BA"
    },
    title: online ? "電波あり。共有できます" : "圏外です。記録は端末に残ります。電波が戻ったら送信ボタンで送ってください"
  }, online ? "● オンライン" : "○ オフライン"), /*#__PURE__*/React.createElement("button", {
    // 共有の入切。設定タブの奥にあると、散布中に切りたくなったときに
    // たどり着けない。オフのときだけ赤く目立たせる(送っていない状態が
    // 見た目で分かるように)。
    onClick: () => {
      const next = !shareOn;
      setShareOn(next);
      flash(next ? "☁ 共有をオンにしました。圃場と薬剤を送ります。作業予定と実績は作業タブのボタンで送ってください" : "🚫 共有をオフにしました。記録はこの端末だけに残ります");
    },
    style: {
      ...S.hdrChip,
      background: shareOn ? "#F1F5F2" : "#F6E4E0",
      color: shareOn ? "#3E5147" : "#9A3B26",
      borderColor: shareOn ? "#D8E0D2" : "#E7C3BA",
      cursor: "pointer"
    },
    title: shareOn ? "共有オン。押すとオフになり、この端末は送りも受け取りもしなくなります" : "共有オフ。押すとオンになり、圃場と薬剤の未送信ぶんが送られます(作業予定と実績はボタンで送ります)"
  }, shareOn ? "☁ 共有オン" : "🚫 共有オフ"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setTab("settings"),
    style: {
      ...S.hdrChip,
      background: teamCode.trim() ? "#EAF1F6" : "#F4F1E2",
      color: teamCode.trim() ? "#2A5F80" : "#7A6414",
      borderColor: teamCode.trim() ? "#C6DAE7" : "#E2D8A9",
      cursor: "pointer",
      maxWidth: 140,
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap"
    },
    title: teamCode.trim() ? "この端末はチーム「" + teamCode.trim() + "」と共有しています" : "チームコードが未設定です。押すと設定を開きます"
  }, teamCode.trim() ? "👥 " + teamCode.trim() : "👥 チーム未設定"), resultPendingCount > 0 && /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      setTab("work");
      pushResults();
    },
    style: S.headerBadge
  }, syncing ? "送信中…" : "☁ 実績を送信(未送信 " + resultPendingCount + "件)")));
}
function AppTabsOld({
  tab,
  setTab
}) {
  return /*#__PURE__*/React.createElement("nav", {
    style: S.tabbar,
    // app-tabbar: 全画面地図のとき CSS(body.map-full)で隠すための目印(v9.44)
    className: "no-print app-tabbar"
  }, [["calc", "🧮", "薬剤登録・希釈計算"], ["work", "🚁", "作業予定・進捗確認"], ["map", "🗺", "圃場登録・圃場一覧"], ["records", "📖", "防除記録"], ["settings", "⚙", "設定"]].map(t =>/*#__PURE__*/React.createElement("button", {
    key: t[0],
    onClick: () => setTab(t[0]),
    style: {
      ...S.tabBtn,
      ...(tab === t[0] ? S.tabBtnActive : {})
    }
  }, /*#__PURE__*/React.createElement(TabIcon, {
    name: t[0]
  }), /*#__PURE__*/React.createElement("span", {
    // 1行で出す。スマホ幅だと1タブ 90px 前後しかないので、
    // 8文字が入るように字を小さくしてある。
    style: {
      // 1タブの幅は画面幅÷4。375pxの端末で 95px、320px なら 80px しかない。
      // 8文字を入れるには字を画面幅に合わせて縮める必要がある。
      // 上限は 13px。1タブの幅は180pxで止めてあるので、
      // タブレットやノートPCではこの大きさがちょうど収まる。
      // v9.48: タブが5つになったので 2.55vw → 2.05vw。375pxで1タブ75px・8文字=62px
      fontSize: "clamp(8px, 2.05vw, 13px)",
      fontWeight: 700,
      lineHeight: 1.3,
      whiteSpace: "nowrap",
      textAlign: "center",
      letterSpacing: "-0.02em",
      maxWidth: "100%",
      overflow: "hidden"
    },
    className: "tab-label"
  }, t[2]))));
}

// ═══════════════════ 調合計算タブ ═══════════════════
// 計算と操作は useCalcTab、画面は新(AxCalcTab)と旧(CalcTabOld)のどちらか(v9.65)
function CalcTab(p) {
  return pickUi(React.createElement(AxCalcTab, p), React.createElement(CalcTabOld, p));
}
function useCalcTab(p) {
  // 登録薬剤の呼び出し先。薬剤行のID、または新しい行として追加する場合は "new"
  const [pickFor, setPickFor] = useState(null);
  // v8.57 でデータベースタブを畳んだ。薬剤マスタはここの「🧪 薬剤」側。
  // 選んだ側を覚えておく。登録作業を続けている途中で他のタブへ
  // 行って戻ると、毎回電卓に戻されるのを防ぐため。
  const [calcView, setCalcView] = useState(() => load("tankmix:calcview", "calc") === "chem" ? "chem" : "calc");
  // 混用の投下量(V)計算は通常電卓の中に統合したので、各剤の使用液量範囲から
  // 「この混用で使える投下量」を出す。別タブは重複していたため v9.44 で廃止。
  const mix = computeMixDose(p.calc);
  const chooseView = v => {
    setCalcView(v);
    save("tankmix:calcview", v);
  };
  const onPick = m => {
    if (pickFor === "new") p.addChemFromMaster(m);else p.applyChemMaster(pickFor, m);
    setPickFor(null);
  };
  // 作業タブで決めたこの日の薬剤(v9.59)。電卓の欄と同じなら「同じです」とだけ出し、
  // 違えば1回で読み込めるボタンを出す。電卓で直した内容は作業タブへは戻さない
  // (記録に残るのは作業タブの薬剤なので、電卓での試し計算で書き換わらないように)
  const dayList = p.dayChems || [];
  const chemSig = list => (list || []).filter(c => (c.name || "").trim() && parseFloat(c.ratio) > 0).map(c => c.name.trim() + "@" + parseFloat(c.ratio)).join("|");
  const daySame = dayList.length > 0 && chemSig(dayList) === chemSig(p.chems);
  const dayNames = dayList.map(c => c.name + " " + c.ratio + "倍").join("・");
  return {
    calcView,
    chooseView,
    pickFor,
    setPickFor,
    onPick,
    mix,
    dayList,
    daySame,
    dayNames
  };
}
function CalcTabOld(p) {
  const {
    calcView,
    chooseView,
    pickFor,
    setPickFor,
    onPick,
    mix,
    dayList,
    daySame,
    dayNames
  } = useCalcTab(p);
  const dayChemBox = () => dayList.length === 0 ? null : daySame ? React.createElement("div", {
    style: S.dayChemSame,
    className: "num"
  }, "✓ ", dateLabel(p.workDate), "の薬剤と同じです(", dayNames, ")") : React.createElement("button", {
    onClick: p.loadDayChems,
    style: S.dayChemUse
  }, React.createElement("span", {
    style: {
      display: "block",
      fontSize: 15,
      fontWeight: 800
    }
  }, "🚁 ", dateLabel(p.workDate), "の薬剤を使う"), React.createElement("span", {
    style: {
      display: "block",
      fontSize: 12.5,
      fontWeight: 600,
      marginTop: 2
    },
    className: "num"
  }, dayNames));
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: S.segWrap,
    className: "no-print"
  }, [["calc", "調合電卓"], ["chem", "登録薬剤"]].map(v => /*#__PURE__*/React.createElement("button", {
    key: v[0],
    onClick: () => chooseView(v[0]),
    style: {
      ...S.seg,
      ...(calcView === v[0] ? S.segOn : {})
    }
  }, v[1]))), calcView === "chem" ? /*#__PURE__*/React.createElement(ChemMasterPanel, {
    chemMaster: p.chemMaster,
    addChemMaster: p.addChemMaster,
    deleteChemMaster: p.deleteChemMaster,
    editChemMaster: p.editChemMaster,
    volUnitKey: p.volUnitKey
  }) : /*#__PURE__*/React.createElement(React.Fragment, null, pickFor !== null && /*#__PURE__*/React.createElement(ChemPickModal, {
    chemMaster: p.chemMaster,
    onPick: onPick,
    // 新しい行を足すときだけ「手入力で追加」を出す。
    // 既存の行を差し替えるときは、その行に直接打てば済む
    onBlank: pickFor === "new" ? () => {
      p.addChem();
      setPickFor(null);
    } : null,
    onCancel: () => setPickFor(null)
  }), /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "薬液の調合計算"), /*#__PURE__*/React.createElement("div", {
    style: S.segWrap
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setMode("direct"),
    style: {
      ...S.seg,
      ...(p.mode === "direct" ? S.segOn : {})
    }
  }, "総量を直接入力"), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setMode("area"),
    style: {
      ...S.seg,
      ...(p.mode === "area" ? S.segOn : {})
    }
  }, "面積から計算")), p.mode === "direct" ? /*#__PURE__*/React.createElement("div", {
    style: S.totalRow
  }, /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    step: "0.5",
    value: p.totalL,
    onChange: e => p.setTotalL(e.target.value),
    style: S.totalInput,
    className: "num",
    "aria-label": "総量(L)"
  }), /*#__PURE__*/React.createElement("span", {
    style: S.totalUnit
  }, "L")) : /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: S.areaGrid
  }, /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "散布面積"), /*#__PURE__*/React.createElement("div", {
    style: S.inline
  }, /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    value: p.areaA,
    onChange: e => p.setAreaA(e.target.value),
    style: S.midInput,
    className: "num"
  }), /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "a"))), /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "10aあたり散布量"), /*#__PURE__*/React.createElement("div", {
    style: S.inline
  }, /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    value: p.ratePer10a,
    onChange: e => p.setRatePer10a(e.target.value),
    style: S.midInput,
    className: "num"
  }), /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "L")))), /*#__PURE__*/React.createElement("div", {
    style: S.derived
  }, "必要総量 ", /*#__PURE__*/React.createElement("strong", {
    style: {
      fontSize: 28
    },
    className: "num"
  }, fmt(p.effTotalL, 2)), " L"))), /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      marginBottom: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.cardLabel,
      marginBottom: 0
    }
  }, "薬剤(名前・希釈倍率)"), p.lastMix && p.lastMix.length > 0 && /*#__PURE__*/React.createElement("button", {
    onClick: p.loadLastMix,
    style: S.recallBtn
  }, "↩ 前回と同じ薬液")), dayChemBox(), /*#__PURE__*/React.createElement("datalist", {
    id: "chemlist"
  }, p.chemMaster.map(m => /*#__PURE__*/React.createElement("option", {
    key: m.name,
    value: m.name
  }))), p.calc.map(c => /*#__PURE__*/React.createElement("div", {
    key: c.id,
    style: S.chemBlock
  }, /*#__PURE__*/React.createElement("div", {
    style: S.chemTop
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      ...S.dot,
      background: c.color
    }
  }), /*#__PURE__*/React.createElement("input", {
    value: c.name,
    placeholder: "薬剤名(登録済みは候補表示)",
    list: "chemlist",
    onChange: e => p.updateChemName(c.id, e.target.value),
    style: S.nameInput
  }), /*#__PURE__*/React.createElement("button", {
    onClick: () => setPickFor(c.id),
    style: S.chemPickBtn,
    title: "登録済みの薬剤から選ぶ",
    "aria-label": "登録薬剤から選ぶ"
  }, "📋"), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.removeChem(c.id),
    style: S.removeBtn,
    disabled: p.chems.length <= 1,
    "aria-label": "削除"
  }, "✕")), /*#__PURE__*/React.createElement("div", {
    // v9.60 で種類、v9.61 で剤型の選択欄を外した。剤型は登録薬剤の値か、
    // 薬剤名の「フロアブル」「顆粒水和剤」などから自動で決める(guessFormByName)。
    // 決まった剤型は下の「→ 625 g」の単位と、調合結果の説明に出る
    style: S.chemBottom
  }, /*#__PURE__*/React.createElement("div", {
    style: S.inline
  }, /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "1",
    placeholder: "倍率",
    value: c.ratio,
    onChange: e => p.update(c.id, "ratio", e.target.value),
    style: S.ratioInput,
    className: "num"
  }), /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "倍"),
  // 10aあたりの薬量(v9.39)。ラベルは「8倍・10aあたり0.8L」のように
  // 倍率と散布量の組で書かれている。散布量を別の値に寄せると倍率も
  // 変わるので、その引き直しをここで見えるようにする。
  // 「面積から計算」で散布量が決まっているときだけ扱える
  p.mode === "area" && /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    step: "any",
    placeholder: "10aあたり",
    value: c.mlPer10a,
    onChange: e => p.update(c.id, "mlPer10a", e.target.value),
    disabled: !(parseFloat(p.ratePer10a) > 0),
    title: parseFloat(p.ratePer10a) > 0
      ? "この薬剤を10aあたり何mL撒くか。倍率と相互に出し直します"
      : "10aあたりの散布量を入れると使えます",
    style: {
      ...S.ratioInput,
      marginLeft: 8,
      opacity: parseFloat(p.ratePer10a) > 0 ? 1 : 0.5
    },
    className: "num"
  }), p.mode === "area" && /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "mL/10a")),
  // 使用液量(散布液量)の範囲(L/10a)。混用のとき全剤の共通部分が「使える投下量」になる(v9.44)。
  // 単剤で使うぶんには空のままでよい。空欄は判定に含めない。
  /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 6,
      marginTop: 6,
      flexWrap: "wrap"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      ...S.midUnit,
      marginRight: 2
    }
  }, "使用液量"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    step: "0.1",
    placeholder: "下限",
    value: c.vMin || "",
    onChange: e => p.update(c.id, "vMin", e.target.value),
    style: {
      ...S.ratioInput,
      width: 64
    },
    className: "num",
    "aria-label": "使用液量下限(L/10a)"
  }), /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "〜"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    step: "0.1",
    placeholder: "上限",
    value: c.vMax || "",
    onChange: e => p.update(c.id, "vMax", e.target.value),
    style: {
      ...S.ratioInput,
      width: 64
    },
    className: "num",
    "aria-label": "使用液量上限(L/10a)"
  }), /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "L/10a")), /*#__PURE__*/React.createElement("div", {
    style: S.chemResult,
    className: "num"
  }, c.valid && p.totalMl > 0 ? /*#__PURE__*/React.createElement("span", null, "→ ", /*#__PURE__*/React.createElement("strong", null, fmt(c.ml)), (agriAmountUnit(c.form) === "kg" ? " g" : " mL"), /*#__PURE__*/React.createElement("small", {
    // 剤型は自動で決めるので(v9.61)、何として数えたかをここで見せる
    style: {
      marginLeft: 6,
      color: "#6B7A66",
      fontWeight: 600
    }
  }, "(", formLabel(c.form), ")")) : /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#aab5ac"
    }
  }, "—"))))), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.btnRow,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    // 追加の口は1つだけ。押すと登録済みの一覧が出て、
    // その中に「手入力で追加」もある。
    // 2つ並べていた頃は、どちらを押せばよいのか分からなかった。
    onClick: () => setPickFor("new"),
    style: {
      ...S.addBtn,
      marginTop: 0,
      gridColumn: "1 / -1"
    }
  }, "＋ 薬剤を追加"))), /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "調合結果"),
  // 混用で使える面積あたりの投下量(V)。各剤の使用液量範囲の共通部分。
  // 範囲を入れたときだけ出す(単剤・未入力のときは邪魔しない)。
  mix.hasRange && !mix.noCommonV && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#EDF5EE",
      border: "1px solid #BFD8C4",
      borderRadius: 8,
      padding: "9px 11px",
      fontSize: 13.5,
      fontWeight: 700,
      color: "#2E5E43",
      marginBottom: 10
    },
    className: "num"
  }, "💧 この混用で使える面積あたりの投下量: ", Math.round(mix.vLo * 100) / 100, " 〜 ", Math.round(mix.vHi * 100) / 100, " L/10a", /*#__PURE__*/React.createElement("span", {
    style: {
      display: "block",
      fontSize: 12,
      fontWeight: 600,
      color: "#4a5a50",
      marginTop: 3
    }
  }, "「面積から計算」の10aあたり散布量に、この範囲内の値を入れてください。")),
  mix.noCommonV && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#FDECEA",
      border: "1px solid #C74E36",
      borderRadius: 8,
      padding: "9px 11px",
      fontSize: 13,
      fontWeight: 700,
      color: "#7A0B0B",
      marginBottom: 10
    },
    className: "num"
  }, "✕ 使用液量の共通範囲がありません(下限の最大 ", Math.round(mix.vLo * 100) / 100, " > 上限の最小 ", Math.round(mix.vHi * 100) / 100, ")。この組み合わせは1回散布での混用不可です。"),
  mix.tooConc && /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#FDECEA",
      border: "1px solid #C74E36",
      borderRadius: 8,
      padding: "9px 11px",
      fontSize: 13,
      fontWeight: 700,
      color: "#7A0B0B",
      marginBottom: 10
    },
    className: "num"
  }, "✕ 濃すぎます(水が入りません)。Σ(1÷倍数)=", Math.round(mix.concSum * 100) / 100, " ≧ 1。倍数の大きい剤に見直すか、剤数を減らしてください。"), p.over && /*#__PURE__*/React.createElement("div", {
    style: S.alert
  }, "⚠ 薬剤の合計がタンク総量を超えています。倍率か総量を見直してください。"), /*#__PURE__*/React.createElement("div", {
    style: S.waterBox
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      fontWeight: 700,
      color: "#2b5a7a"
    }
  }, "水の量"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 38,
      fontWeight: 800,
      lineHeight: 1.1
    },
    className: "num"
  }, p.over || p.totalMl <= 0 ? "—" : fmtL(p.waterMl), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 17
    }
  }, " L")), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 14,
      color: "#4a6a80"
    },
    className: "num"
  }, p.over || p.totalMl <= 0 ? "" : "（" + fmt(p.waterMl) + " mL）")), /*#__PURE__*/React.createElement(TankViz, {
    calc: p.calc,
    waterMl: p.waterMl,
    totalMl: p.totalMl,
    over: p.over
  })), /*#__PURE__*/React.createElement("table", {
    style: S.table
  }, /*#__PURE__*/React.createElement("tbody", null, p.calc.filter(c => c.valid).map(c => /*#__PURE__*/React.createElement("tr", {
    key: c.id,
    style: S.tr
  }, /*#__PURE__*/React.createElement("td", {
    style: S.tdName
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      ...S.dot,
      background: c.color
    }
  }), c.name || "(無名)", /*#__PURE__*/React.createElement("span", {
    style: S.tdSub
  }, formLabel(c.form), "・", fmt(parseFloat(c.ratio)), "倍")), /*#__PURE__*/React.createElement("td", {
    style: S.tdMl,
    className: "num"
  }, fmt(c.ml), /*#__PURE__*/React.createElement("small", {
    style: S.unit
  }, agriAmountUnit(c.form) === "kg" ? " g" : " mL")))))), p.mixOrder.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: S.orderBox
  }, /*#__PURE__*/React.createElement("div", {
    style: S.orderTitle
  }, "推奨の混和順序"), /*#__PURE__*/React.createElement("ol", {
    style: S.orderList
  }, /*#__PURE__*/React.createElement("li", {
    style: S.orderItem
  }, /*#__PURE__*/React.createElement("span", {
    style: S.orderStep
  }, "1"), "タンクに水を半量ほど入れる"), p.mixOrder.map((c, i) => /*#__PURE__*/React.createElement("li", {
    key: c.id,
    style: S.orderItem
  }, /*#__PURE__*/React.createElement("span", {
    style: S.orderStep
  }, i + 2), /*#__PURE__*/React.createElement("span", {
    style: {
      ...S.dot,
      background: c.color
    }
  }), /*#__PURE__*/React.createElement("strong", null, c.name || "(無名)"), /*#__PURE__*/React.createElement("span", {
    style: S.tdSub
  }, formLabel(c.form), "・", fmt(c.ml), (agriAmountUnit(c.form) === "kg" ? " g" : " mL")), /*#__PURE__*/React.createElement("span", {
    style: {
      marginLeft: "auto",
      fontSize: 13,
      color: "#66756a"
    }
  }, "よく撹拌"))), /*#__PURE__*/React.createElement("li", {
    style: S.orderItem
  }, /*#__PURE__*/React.createElement("span", {
    style: S.orderStep
  }, p.mixOrder.length + 2), "残りの水を加えて全量にする")), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "※ 一般的な剤型順の目安です。", /*#__PURE__*/React.createElement("strong", null, "混用可否と順序は必ず各薬剤のラベル・メーカー指示を優先"), "してください。")), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "タンク1杯分を計算する電卓です。記録に残る薬剤は「🚁作業予定・進捗確認」の「②薬剤」で決めます。"))));
}
// ═══════════════════ 混用投下量の計算(v9.43) ═══════════════════
// 複数の農薬を1タンクに混用してドローン散布するときの、投下量(散布液量 V, L/10a)・
// 各剤の投入量・水量・散布可能面積を出す。
// 守る不変量は各剤の「原液量/10a = 使用液量 ÷ 希釈倍数」。これは
// 「各剤のタンク内割合 = 1 ÷ 希釈倍数」と数学的に等価。したがって:
//   各剤投入量 = タンク容量T ÷ 希釈倍数、 水 = T ×(1 - Σ(1/希釈倍数))、 散布可能面積 = 10×T ÷ V。
// V は全剤の使用液量範囲の共通部分に入れる(共通が無ければ1回散布での混用不可)。
// ※「合計原液量 ÷ タンク濃度」で V を出すのは誤り。2剤の比率がタンク内で固定される
//   事実を無視した式で、投下量が過小・散布可能面積が過大になる(HANDOFF の落とし穴)。
function computeMixDose(rows) {
  const valid = rows.filter(r => parseFloat(r.ratio) > 0);
  const concSum = valid.reduce((s, r) => s + 1 / parseFloat(r.ratio), 0);
  const mins = valid.map(r => parseFloat(r.vMin)).filter(x => isFinite(x) && x > 0);
  const maxs = valid.map(r => parseFloat(r.vMax)).filter(x => isFinite(x) && x > 0);
  const vLo = mins.length ? Math.max(...mins) : null;
  const vHi = maxs.length ? Math.min(...maxs) : null;
  const hasRange = vLo != null && vHi != null;
  // 共通範囲なし = 各剤の下限の最大 が 各剤の上限の最小 を上回る
  const noCommonV = hasRange && vLo - vHi > 1e-9;
  return {
    valid,
    concSum,
    tooConc: concSum >= 1,
    vLo,
    vHi,
    hasRange,
    noCommonV
  };
}
function TankViz({
  calc,
  waterMl,
  totalMl,
  over
}) {
  return /*#__PURE__*/React.createElement("div", {
    style: S.tank,
    role: "img",
    "aria-label": "タンク内訳"
  }, !over && totalMl > 0 && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      height: waterMl / totalMl * 100 + "%",
      background: "#4A90C4"
    }
  }), calc.filter(c => c.valid).map(c => /*#__PURE__*/React.createElement("div", {
    key: c.id,
    style: {
      height: c.ml / totalMl * 100 + "%",
      background: c.color,
      minHeight: c.ml > 0 ? 3 : 0
    }
  }))), (over || totalMl <= 0) && /*#__PURE__*/React.createElement("div", {
    style: {
      height: "100%",
      background: over ? "#C74E36" : "#dfe6dc",
      opacity: 0.25
    }
  }));
}

// ═══════════════════ 作業・記録タブ ═══════════════════
// 作業タブの入口(v9.64)。計算と操作は useWorkTab、画面は新(WorkTabNew)と旧(WorkTabOld)のどちらか。
// 新旧で同じ計算を使うので、切り替えても数字と入力は変わらない
function WorkTab(p) {
  return pickUi(React.createElement(WorkTabNew, p), React.createElement(WorkTabOld, p), {
    note: "入力の途中だった実績は、もう一度入れてください。"
  });
}

// 新しい画面と以前の画面のどちらかを返す。新しい画面は1つずつ見張り、壊れたところだけ以前の画面に替える
function pickUi(fresh, old, {
  note,
  quiet
} = {}) {
  if (workUiOf(readWorkUi(), canUseAstryx()) === "old") return old;
  return React.createElement(WorkUiBoundary, {
    fallback: old,
    note,
    quiet
  }, fresh);
}

// どちらの画面を使うか。端末ごとに "tankmix:workui" へ覚える。既定は新しい画面
function workUiOf(saved, hasAstryx) {
  return saved === "old" || !hasAstryx ? "old" : "new";
}
let workUiUnsaved = null; // 保存できない端末で選んだ画面。アプリを開いている間だけ覚える
function readWorkUi() {
  if (workUiUnsaved) return workUiUnsaved;
  try {
    return localStorage.getItem("tankmix:workui");
  } catch (e) {
    return null;
  }
}
function saveWorkUi(ui) {
  try {
    localStorage.setItem("tankmix:workui", ui);
    workUiUnsaved = null;
  } catch (e) {
    workUiUnsaved = ui;
  }
}
// 部品が無い(更新の途中で以前の React で開いた)か、部品の見た目に要る CSS の @scope が無い端末では使えない
const canUseAstryx = () => !!window.Astryx && "CSSScopeRule" in window;

// 新しい画面が描けなかったら、以前の画面を出して知らせる。
// 設定は書き換えない(次の版で直ったら、また新しい画面が出る)
class WorkUiBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      failed: false
    };
  }
  static getDerivedStateFromError() {
    return {
      failed: true
    };
  }
  componentDidCatch(e) {
    console.error("新しい画面を表示できなかった", e);
    if (this.props.onFail) this.props.onFail();
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return React.createElement(React.Fragment, null, !this.props.quiet && React.createElement("p", {
      style: S.workUiNotice,
      role: "alert",
      className: "no-print"
    }, "新しい画面を表示できなかったため、以前の画面で表示しています。記録は残っています。", this.props.note), this.props.fallback);
  }
}

// 数字の入力をそろえる。全角も受け、数字と小数点以外を除き、2つ目以降の小数点も除く。
// かな入力の小数点は「。」になるので小数点として扱う(除くと 0。8 が 08 になり、量が10倍になる)
function normalizeNumText(v) {
  const raw = String(v == null ? "" : v).normalize("NFKC").replace(/。/g, ".");
  // 「500〜1000」「1e3」「1/1000」などを貼り付けたとき、数字だけつなぐと別の量になる。空にして入れ直してもらう
  if (/[0-9.][^0-9.,\s]+[0-9.]/.test(raw)) return "";
  const t = raw.replace(/[^0-9.]/g, "");
  const i = t.indexOf(".");
  return i < 0 ? t : t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, "");
}

// 欄を離れたときに整える(「1000.」→「1000」、「08」→「8」)。打っている途中には使わない
function tidyNumText(v) {
  const n = parseFloat(normalizeNumText(v));
  return isFinite(n) ? String(n) : "";
}

// 作業タブの計算・保存・手順の判定。画面を持たない(v9.64)。
// 画面を直すときに計算まで変わらないよう、描画から分けてある
function useWorkTab(p) {
  const [query, setQuery] = useState("");
  // 地図の下の「作業リスト」を開いているか。
  // 既定は閉じておく。現場では地図だけ見ればよい。
  const [listOpen, setListOpen] = useState(false);
  const [reportingId, setReportingId] = useState(null);
  const [agriOpen, setAgriOpen] = useState(false); // アグリノート転記ビュー
  const [repFlights, setRepFlights] = useState([""]);
  const [repMemo, setRepMemo] = useState("");
  const [editingFieldId, setEditingFieldId] = useState(null);
  const [ef, setEf] = useState({
    name: "",
    crop: "",
    area: "",
    areaA: ""
  });
  // 投下量の入力欄は App 側で日付ごとに持つ(v9.36)。ここに state を置くと
  // タブを移るたびに消え、覚えている値と画面が食い違う
  const ratePerDay = p.dayRate;
  const setRatePerDay = p.setDayRate;
  const [zoneFilter, setZoneFilter] = useState(""); // 圃場を追加するときの地区の絞り込み
  const [dayChemsOpen, setDayChemsOpen] = useState(false);
  // 実績入力済みの行は1行に畳む。開いている行のIDを1つだけ保持する
  const [openRowId, setOpenRowId] = useState(null);
  // 「未実施のみ表示」フィルタ
  // 作業タブの中の画面切替。"plan"=本日の予定(集計・準備・送信) / "field"=作業圃場(地図を最初から全画面)。
  // 「作業圃場」を押すと ProgressMapTab を全画面でマウントし、地図わきの ✕ で "plan" に戻る。
  // タブを離れると WorkTab ごと外れるので、戻ってきたときは既定の "plan" から始まる。
  const [workScreen, setWorkScreen] = useState("plan");
  // 「今日の準備」は既定で畳む。まだ圃場が入っていない日は開いた状態で始める
  const [prepOpen, setPrepOpen] = useState(() => p.works.filter(w => w.workDate === p.workDate).length === 0);
  const [pickForDay, setPickForDay] = useState(false);
  // 実績入力済みでも当日リストからは消さず、そのまま表示・編集できるようにする
  const dayList = p.works.filter(w => w.workDate === p.workDate);
  // 薬剤の一括適用・投下量計算など「未実施の圃場」だけを対象にすべき操作用
  const pendingDayList = dayList.filter(w => !w.reported);
  // 同じ圃場がこの日に2件以上入っていないか。
  // v8.73 でIDを「日付＋圃場ID」から決めたので新しくは増えないが、
  // それ以前に別の端末と重なった分は残っている。黙って消すのは危ないので、
  // 気づけるように出して、外すかどうかは人が決める。
  const dupNames = React.useMemo(() => {
    const byField = new Map();
    dayList.filter(w => !w.reported).forEach(w => {
      const k = String(w.fieldId);
      byField.set(k, (byField.get(k) || 0) + 1);
    });
    const names = [];
    byField.forEach((n, k) => {
      if (n < 2) return;
      const w = dayList.find(x => String(x.fieldId) === k);
      names.push((w && p.resolveWork ? p.resolveWork(w).name : w && w.snapshot && w.snapshot.name) || "(名前不明)");
    });
    return names;
  }, [dayList]);
  // 本日の投下量(L/10a)がまだ計算されていない圃場がある場合は警告バナーを出す
  const needsRateWarning = pendingDayList.some(w => !(parseFloat(w.plannedL) > 0));
  const history = p.works.filter(w => w.reported).sort((a, b) => b.id - a.id);
  // 未送信の件数表示は「選んでいる作業日」ぶんだけ数える。
  // ただし送信ボタン(pushPlan/pushResults)自体は日をまたいでたまっている分をまとめて送る
  const pendingWorks = dayList.filter(w => !w.synced || w.reported && !w.reportSynced);
  const pending = pendingWorks.length;
  // v9.41: 送信を「予定共有」と「実績送信」に分けた。未実施(!reported=予定・調合済)は
  // 予定共有ボタンの、実施済(reported)は実績送信ボタンの件数として別々に数える。
  const planPending = pendingWorks.filter(w => !w.reported).length;
  const resultPending = pendingWorks.filter(w => w.reported).length;

  // 集計バーは「圃場数・合計面積・合計薬液量」なので、実績入力済みも含めた
  // その日のリスト全体で集計する(見出しの「合計」と中身を一致させる)
  const sumArea = dayList.reduce((s, w) => s + (parseFloat(p.resolveWork(w).areaA) || 0), 0);
  // その日の実績を記録者ごとにまとめる(v8.97)。
  // 2チームで回ったとき、どちらがどこをやったのかを見る
  const recSummary = summarizeByRecorder(p.works, p.workDate, p.recorder, w => p.resolveWork(w).areaA);
  const exportSummaryCSV = () => {
    // 圃場名・記録者名は自由入力なので、CSV の囲みと
    // 数式インジェクション対策を exportCSV と同じやり方でかける
    const cell = v => {
      let t = String(v == null ? "" : v);
      if (/^[=+\-@]/.test(t)) t = "'" + t;
      return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
    };
    const head = ["作業日", "記録者", "圃場数", "合計面積(a)", "合計散布量(L)"];
    const lines = [head.join(",")].concat(recSummary.map(r =>
      [p.workDate, r.by, r.fieldCount, Math.round(r.areaA * 100) / 100, Math.round(r.sprayedL * 100) / 100].map(cell).join(",")));
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "実績集計_" + p.workDate + ".csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  // AgriNote 転記やタンク補給の計算と同じ sprayVolumeL を使う。
  // 以前は実績入力後も予定量を足していたため、転記画面の数字と合わなかった
  const sumLiters = dayList.reduce((s, w) => s + sprayVolumeL(w), 0);
  // 実績を入力済みの圃場は実散布量で数えている。予定量との違いを黙って混ぜると
  // 調合タブの「必要総量」と合わずに混乱するので、件数を添えて分かるようにする
  const reportedCount = dayList.filter(w => w.reported).length;
  // 進捗バーの「残り」。まだ実施済みにしていない圃場だけを足すので、
  // 実施済みを押すたびにその圃場の面積と予定薬液量が引かれていく(v9.47)
  const restArea = pendingDayList.reduce((s, w) => s + (parseFloat(p.resolveWork(w).areaA) || 0), 0);
  const restLiters = pendingDayList.reduce((s, w) => s + sprayVolumeL(w), 0);
  // 一括計算の予告。実際に書き換わる圃場だけを、書き換わる値そのもので合計する。
  // 以前は実績入力済みも含む全圃場の面積で概算していたため、押した結果と食い違っていた
  const rateNum = parseFloat(ratePerDay);
  const rateTargets = pendingDayList.filter(w => parseFloat(p.resolveWork(w).areaA) > 0);
  // 対象外の理由は「実績入力済み」と「面積未入力」で対処が違うので分けて数える。
  // まとめて実績扱いにすると、面積を直せば解決することに気づけない
  const rateSkipReported = dayList.length - pendingDayList.length;
  const rateSkipNoArea = pendingDayList.length - rateTargets.length;
  const rateArea = rateTargets.reduce((s, w) => s + (parseFloat(p.resolveWork(w).areaA) || 0), 0);
  const rateTotal = rateTargets.reduce((s, w) => s + plannedLFromArea(p.resolveWork(w).areaA, rateNum), 0);
  // 実績の一括入力の対象:散布済にしたが実散布量がまだ空で、面積が入っている圃場
  const bulkTargets = dayList.filter(w => w.reported && !(parseFloat(w.sprayedL) > 0) && parseFloat(p.resolveWork(w).areaA) > 0);
  // ── 準備の手順(v9.58) ──
  // 現場で圃場を登録したあと、次にどこを入れるのかが分かりにくかった。
  // 登録欄を ①圃場 → ②薬剤 → ③投下量 → ④予定を共有 の順に並べ、
  // 1つ済ませたら次の手順を開く(B)。上には、まだ済んでいない手順を1つだけ出す(D)。
  // 次の手順を開くのは、ボタンで済ませたときだけ。入力の途中や、あとから直したときに
  // 勝手に次へ飛ばない(倍率を「1000」と打つ途中の「1」で投下量へ移ったりしない)
  const PREP_STEPS = ["fields", "chems", "rate", "share"];
  // null = 自動(まだ済んでいない最初の手順を開く) / "none" = 全部畳む / それ以外 = その手順
  const [openStep, setOpenStep] = useState(null);
  useEffect(() => {
    setOpenStep(null);
  }, [p.workDate]);
  // 「この日は投下量を使わない」。日付を覚える(次の日には効かない)
  const [rateSkip, setRateSkipState] = useState(() => {
    try {
      return localStorage.getItem("tankmix:rateskip") || "";
    } catch (e) {
      return "";
    }
  });
  const setRateSkip = d => {
    setRateSkipState(d);
    try {
      if (d) localStorage.setItem("tankmix:rateskip", d);else localStorage.removeItem("tankmix:rateskip");
    } catch (e) {/* 覚えられなくても、この画面の間は効く */}
  };
  const chemsReady = (p.validDayChems || []).length > 0;
  const prepOk = {
    fields: dayList.length > 0,
    chems: chemsReady,
    rate: dayList.length > 0 && (!needsRateWarning || rateSkip === p.workDate),
    share: dayList.length > 0 && planPending === 0
  };
  const nextPrep = PREP_STEPS.find(k => !prepOk[k]) || null;
  const curStep = openStep === null ? nextPrep || "none" : openStep;
  // 開いた手順はその場で固定する。固定しないと、1枚目の圃場を足した途端に
  // ①が「済み」になって②へ移ってしまい、2枚目以降を足せない
  useEffect(() => {
    if (openStep === null) setOpenStep(nextPrep || "none");
  }, [openStep, nextPrep]);
  const scrollToStep = k => setTimeout(() => {
    const el = document.getElementById("prep-" + k);
    if (el && el.scrollIntoView) el.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }, 60);
  // 手順 from を済ませたあと、その先でまだ済んでいない手順を開く。無ければ畳む。
  // 済んだかどうかはこの描画の時点の値で見るので、いま済ませた手順(from)より後ろだけを探す
  const goNext = from => {
    const k = PREP_STEPS.slice(PREP_STEPS.indexOf(from) + 1).find(x => !prepOk[x]);
    setOpenStep(k || "none");
    if (k) scrollToStep(k);
  };
  const openStepAt = k => {
    setPrepOpen(true);
    setOpenStep(k);
    scrollToStep(k);
  };
  const sharePlan = async () => {
    const ok = await p.pushPlan();
    if (ok) {
      setOpenStep("none");
      setPrepOpen(false);
    }
  };
  // 上に出す「次はここ」。済んでいない手順を1つだけ出す(D)。
  // 登録欄を開いている間の ①〜④ は、欄の中の「次はここ」と同じなので出さない
  const sprayLeft = pendingDayList.length;
  const guide = (() => {
    const nf = n => n + "圃場";
    // 散布まで済んだ日(過去の日など)は、準備の手順を問わない
    if (dayList.length > 0 && sprayLeft === 0) {
      if (resultPending > 0) return {
        no: "⑥",
        text: "実績が未送信です(" + resultPending + "件)",
        acts: [["☁ 送信する", () => p.pushResults(), true]]
      };
      return {
        no: "✓",
        done: true,
        text: "この日の作業はすべて送信済みです"
      };
    }
    if (!prepOk.fields) return {
      prep: true,
      no: "①",
      text: "この日に回る圃場を登録しましょう",
      acts: [["圃場を選ぶ", () => openStepAt("fields"), true]]
    };
    if (!prepOk.chems) return {
      prep: true,
      no: "②",
      text: "薬剤が未入力です",
      acts: [["入力する", () => openStepAt("chems"), true]].concat(p.lastMix && p.lastMix.length > 0 ? [["↩ 前回と同じ", () => p.fillDayChems(p.lastMix)]] : [])
    };
    if (!prepOk.rate) return {
      prep: true,
      no: "③",
      text: "投下量(L/10a)が未入力です(" + nf(pendingDayList.filter(w => !(parseFloat(w.plannedL) > 0)).length) + ")",
      acts: [["入力する", () => openStepAt("rate"), true], ["使わない", () => setRateSkip(p.workDate)]]
    };
    if (!prepOk.share) return {
      prep: true,
      no: "④",
      text: "予定をチームに共有しましょう(未共有 " + planPending + "件)",
      acts: [["☁ 共有する", sharePlan, true]]
    };
    return {
      no: "⑤",
      text: "準備OK。作業圃場で散布済をつけます(あと" + nf(sprayLeft) + ")" + (resultPending > 0 ? "／実績の未送信 " + resultPending + "件" : ""),
      acts: [["作業圃場を開く", () => setWorkScreen("field"), true]].concat(resultPending > 0 ? [["☁ 実績を送信", () => p.pushResults()]] : [])
    };
  })();
  const openReport = w => {
    const f = p.resolveWork(w);
    setReportingId(w.id);
    if (w.reported) {
      // 修正:すでに保存されている実績値を復元してその場で編集する
      const flights = Array.isArray(w.flights) && w.flights.length > 0 ? w.flights.map(v => String(v)) : [String(w.sprayedL || "")];
      setRepFlights(flights);
      setRepMemo(w.reportMemo || "");
    } else {
      // 初回入力は自動入力せず空欄から始める(誤入力・誤タップ防止)
      setRepFlights([""]);
      setRepMemo("");
    }
  };
  const flightSum = repFlights.reduce((s, v) => s + (parseFloat(v) || 0), 0);
  const setFlight = (i, v) => setRepFlights(repFlights.map((x, idx) => idx === i ? v : x));
  const addFlight = () => setRepFlights([...repFlights, ""]);
  const removeFlight = i => setRepFlights(repFlights.length > 1 ? repFlights.filter((_, idx) => idx !== i) : repFlights);
  const sendReport = () => {
    const flightsNum = repFlights.map(v => parseFloat(v) || 0);
    p.submitReport(reportingId, {
      sprayedL: flightSum,
      flights: flightsNum,
      memo: repMemo
    });
    setReportingId(null);
    setRepFlights([""]);
  };
  const startEditField = w => {
    const f = p.resolveWork(w);
    const master = p.fields.find(x => x.id === w.fieldId);
    if (!master) return;
    setEditingFieldId(master.id);
    setEf({
      name: f.name,
      crop: f.crop || "",
      area: master.area || "",
      areaA: String(f.areaA || "")
    });
  };
  const saveEditField = () => {
    if (!ef.name.trim()) return;
    const cropName = ef.crop.trim();
    if (cropName && p.addCrop) p.addCrop(cropName); // 入力された作物をマスタに自動登録
    p.upsertField({
      name: ef.name.trim(),
      crop: cropName,
      area: (ef.area || "").trim(),
      areaA: parseFloat(ef.areaA) || ""
    }, editingFieldId);
    setEditingFieldId(null);
  };
  // 「圃場を選んで」追加するときの候補。検索が空なら登録済みの全圃場を出す
  // (打たなくてもタップだけで追加できるように)
  // 検索と地区の絞り込みは重ねがけできる(「大津地区の中から探す」ができるように)
  // 絞り込んでいた地区が(圃場の編集で)なくなったら、絞り込みを解除した扱いにする。
  // そうしないと候補が0件のまま、解除するボタンも消えて戻せなくなる
  const activeZone = zoneFilter && (p.areas || []).indexOf(zoneFilter) >= 0 ? zoneFilter : "";
  const results = (query.trim() ? p.fields.filter(f => f.name.includes(query.trim()) || (f.crop || "").includes(query.trim())) : p.fields).filter(f => !activeZone || (f.area || "").trim() === activeZone);
  const orderInToday = fieldId => {
    const idx = dayList.findIndex(w => w.fieldId === fieldId);
    return idx >= 0 ? idx + 1 : 0;
  };
  // ポップアップ用:編集中の圃場・実績入力中の作業(元データが消えていたら閉じた扱い)
  const editingField = editingFieldId != null ? p.fields.find(f => f.id === editingFieldId) : null;
  const reportingWork = reportingId != null ? p.works.find(w => w.id === reportingId) : null;
  return {
    p,
    query, setQuery, listOpen, setListOpen, reportingId, setReportingId, agriOpen, setAgriOpen, repFlights,
    setRepFlights, repMemo, setRepMemo, editingFieldId, setEditingFieldId, ef, setEf, ratePerDay, setRatePerDay,
    zoneFilter, setZoneFilter, dayChemsOpen, setDayChemsOpen, openRowId, setOpenRowId, workScreen,
    setWorkScreen, prepOpen, setPrepOpen, pickForDay, setPickForDay, dayList, pendingDayList, dupNames,
    needsRateWarning, history, pendingWorks, pending, planPending, resultPending, sumArea, recSummary,
    exportSummaryCSV, sumLiters, reportedCount, restArea, restLiters, rateNum, rateTargets, rateSkipReported,
    rateSkipNoArea, rateArea, rateTotal, bulkTargets, PREP_STEPS, openStep, setOpenStep, rateSkip,
    setRateSkipState, setRateSkip, chemsReady, prepOk, nextPrep, curStep, scrollToStep, goNext, openStepAt,
    sharePlan, sprayLeft, guide, openReport, flightSum, setFlight, addFlight, removeFlight, sendReport,
    startEditField, saveEditField, activeZone, results, orderInToday, editingField, reportingWork
  };
}

// 進捗地図。新旧の画面で共用する。「作業圃場」を押したら最初から全画面で開く
function workMap(v, ask) {
  const p = v.p;
  return /*#__PURE__*/React.createElement(ProgressMapTab, {
    ask,
    fields: p.fields,
    works: p.works,
    workDate: p.workDate,
    recorder: p.recorder,
    areaUnitKey: p.areaUnitKey,
    fetchProgress: p.fetchProgress,
    // v8.67: 散布済のチェックはこの地図が入り口になった
    toggleDone: p.toggleDone,
    // v8.73: 圃場の出し入れも地図からできるようにした
    addWork: p.addWork,
    removeWork: p.removeWork,
    // v8.80: シートにだけ残っている行を片付ける
    removeServerWorks: p.removeServerWorks,
    // v8.74: 実績入力も地図から開く。ポップアップ自体は
    // この上(WorkTab)で出すので、ここでは「開け」と頒むだけ。
    onReport: w => v.openReport(w),
    // 地図タブと同じエンジン設定を使う(無料地図 / Googleマップ)
    mapEngine: p.mapEngine,
    gmapKey: p.gmapKey,
    gmapId: p.gmapId,
    // 地名(ラスター)⇔回転(ベクター)の切替。渡し忘れると切替が無反応になる(v9.44修正)
    mapVector: p.mapVector,
    setMapVector: p.setMapVector,
    pullSec: p.pullSec,
    active: true,
    // 「作業圃場」を押したら最初から全画面。地図わきの ✕ で本日の予定へ戻る
    forceFull: true,
    onBack: () => v.setWorkScreen("plan")
  });
}

// 印刷用の散布記録一覧。画面には出ず、印刷したときだけ出る(#print-area の中に置く)
function workPrintList(v) {
  const p = v.p;
  const history = v.history;
  return React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.cardLabel,
      display: "none"
    },
    className: "print-only"
  }, "散布記録一覧"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "none"
    },
    className: "print-only"
  }, history.length === 0 && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "完了した記録はまだありません。"), history.map(w => {
    const f = p.resolveWork(w);
    return /*#__PURE__*/React.createElement("div", {
      key: w.id,
      style: S.record
    }, /*#__PURE__*/React.createElement("div", {
      style: S.recordHead
    }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("span", {
      style: S.recordDate,
      className: "num"
    }, w.reportDate || w.workDate), /*#__PURE__*/React.createElement("span", {
      style: {
        ...S.recordField,
        marginLeft: 8
      }
    }, w.flightGroupId ? "🔗" : "", f.name, f.crop ? "(" + f.crop + ")" : ""), /*#__PURE__*/React.createElement("span", {
      style: w.synced && w.reportSynced ? S.badgeOk : S.badgePending,
      className: "no-print"
    }, w.synced && w.reportSynced ? "✓送信済" : "未送信")), /*#__PURE__*/React.createElement("button", {
      onClick: () => {
        if (confirm("この記録を削除しますか？")) p.deleteWork(w.id);
      },
      style: {
        ...S.smallDanger,
        padding: "6px 12px"
      },
      className: "no-print"
    }, "削除")), /*#__PURE__*/React.createElement("div", {
      style: S.recordBody
    }, /*#__PURE__*/React.createElement("div", {
      style: S.recordTotal,
      className: "num"
    }, "実散布 ", /*#__PURE__*/React.createElement("strong", null, dispVol(w.sprayedL, p.volUnitKey), " ", volSuffix(p.volUnitKey)), "(調合 ", fmt(w.totalL, 2), " L ／ 水 ", fmtL(w.waterMl), " L)", w.reportAreaA || f.areaA ? " ／ " + dispArea(w.reportAreaA || f.areaA, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : ""), w.flights && w.flights.length > 1 && /*#__PURE__*/React.createElement("div", {
      style: S.memoLine,
      className: "num"
    }, "🔋 ", w.flights.length, "フライト:", w.flights.map(fl => fmt(fl, 1) + "L").join(" + ")), w.chems.map((c, i) => /*#__PURE__*/React.createElement("div", {
      key: i,
      style: S.recordChem,
      className: "num"
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        ...S.dot,
        background: SWATCHES[i % SWATCHES.length]
      }
    }), c.name, /*#__PURE__*/React.createElement("span", {
      style: S.tdSub
    }, formLabel(c.form), "・", c.ratio, "倍"), /*#__PURE__*/React.createElement("span", {
      style: {
        marginLeft: "auto",
        fontWeight: 700
      }
    }, fmt(c.ml), (agriAmountUnit(c.form) === "kg" ? " g" : " mL")))), (w.reportMemo || w.memo) && /*#__PURE__*/React.createElement("div", {
      style: S.memoLine
    }, "備考:", w.reportMemo || w.memo)));
  })));
}

// 以前の画面(v9.63 まで)
function WorkTabOld(p) {
  const v = useWorkTab(p);
  const {
    query, setQuery, setReportingId, agriOpen, setAgriOpen, repFlights, repMemo, setRepMemo, setEditingFieldId,
    ef, setEf, ratePerDay, setRatePerDay, setZoneFilter, dayChemsOpen, setDayChemsOpen, workScreen,
    setWorkScreen, prepOpen, setPrepOpen, pickForDay, setPickForDay, dayList, pendingDayList, dupNames,
    needsRateWarning, history, planPending, resultPending, sumArea, recSummary, exportSummaryCSV, sumLiters,
    reportedCount, restArea, restLiters, rateTargets, rateSkipReported, rateSkipNoArea, rateArea, rateTotal,
    bulkTargets, setOpenStep, rateSkip, setRateSkip, chemsReady, prepOk, nextPrep, curStep, goNext, sharePlan,
    guide, openReport, setFlight, addFlight, removeFlight, sendReport, saveEditField, activeZone, results,
    orderInToday, editingField, reportingWork
  } = v;
  // 作業タブの表示切替。"list"=作業一覧 / "map"=進捗地図。
  // 作業日と集計は両方で共通に出し、その下だけを差し替える。
  // 選んだ表示は端末に残す(見たい側が人によって違うため)
  // v8.73: 既定を進捗地図にした。現場で見たいのは「あと何枚か」で、
  // それは地図の方が速い。一度切り替えればその端末に残る。
  // v8.74: 作業一覧を別の表示としてはやめ、地図を常に主にした。
  // 大きな集計タイルは一覧のときだけ出していたもの。
  // 戻したくなったときのために形は残してある。
  const workView = "map";
  // 一括削除:この日のリストを丸ごと空にする
  const deleteAllToday = () => {
    if (dayList.length === 0) return;
    if (!confirm(dateLabel(p.workDate) + "の作業リスト" + dayList.length + "件をすべて外します。\n\n(圃場マスタには残ります。実績を入力済みの記録も消えます)\nこの操作は取り消せません。よろしいですか？")) return;
    p.removeWorks(dayList.map(w => w.id));
  };
  const stepCircle = (no, state) => React.createElement("span", {
    style: {
      ...S.stepNo,
      background: state === "ok" ? "#2E7D4F" : state === "next" ? "#B7791F" : "#B9C4B4"
    },
    "aria-hidden": "true"
  }, state === "ok" ? "✓" : no);
  const stepHead = (k, no, title, summary) => {
    const open = curStep === k;
    const state = prepOk[k] ? "ok" : k === nextPrep ? "next" : "";
    return React.createElement("button", {
      type: "button",
      id: "prep-" + k,
      onClick: () => setOpenStep(open ? "none" : k),
      "aria-expanded": open,
      style: S.stepHead
    }, stepCircle(no, state), React.createElement("span", {
      style: {
        flex: 1,
        minWidth: 0
      }
    }, React.createElement("span", {
      style: S.stepTitle
    }, title), React.createElement("span", {
      style: S.stepSummary
    }, summary)), state === "next" && React.createElement("span", {
      style: S.stepNextBadge
    }, "次はここ"), React.createElement("span", {
      style: {
        color: "#8A9A86",
        fontSize: 12
      },
      "aria-hidden": "true"
    }, open ? "▴" : "▾"));
  };
  // ① の中で、この日に入れた圃場を上にまとめて見せる(全圃場の一覧の中から探さなくてよい)
  const dayRoster = () => dayList.length === 0 ? null : React.createElement("div", {
    style: S.rosterBox
  }, React.createElement("div", {
    style: S.smallLabel
  }, "この日の圃場(", dayList.length, ")"), React.createElement("div", {
    style: S.rosterList
  }, dayList.map((w, i) => {
    const f = p.resolveWork(w);
    return React.createElement("span", {
      key: w.id,
      style: S.rosterChip,
      className: "num"
    }, i + 1, ". ", f.name || "(名前不明)", w.reported ? " ✓" : "", !w.reported && React.createElement("button", {
      onClick: () => p.removeWork(w.id),
      style: S.rosterX,
      "aria-label": (f.name || "") + "をこの日から外す"
    }, "✕"));
  })), React.createElement("button", {
    // v8.76: 全部やり直したいときの入口。v9.58 で検索欄の上から、この一覧の下へ移した
    // (検索しようとして押しやすい場所にあった)
    onClick: deleteAllToday,
    style: {
      ...S.linkBtn,
      color: "#A33A26",
      marginTop: 8
    }
  }, "🗑 この日をすべて外す(" + dayList.length + "件)"));
  // ② を開かずに済ませる近道。前回と同じ薬液、または「この薬剤で次へ」
  const chemQuick = () => {
    if (dayChemsOpen) return null;
    if (chemsReady) return React.createElement("button", {
      onClick: () => goNext("chems"),
      style: {
        ...S.secondaryBtn,
        width: "100%",
        marginTop: 8
      }
    }, "この薬剤で次へ →");
    if (p.lastMix && p.lastMix.length > 0) return React.createElement("button", {
      onClick: () => {
        p.fillDayChems(p.lastMix);
        goNext("chems");
      },
      style: {
        ...S.applyChemBtn,
        marginTop: 8
      }
    }, "↩ 前回と同じ(", p.lastMix.map(c => (c.name || "無名") + " " + c.ratio + "倍").join("・"), ")");
    return null;
  };
  const guideBanner = () => {
    if (guide.prep && prepOpen) return null;
    return React.createElement("div", {
      style: {
        ...S.guideBox,
        ...(guide.done ? S.guideDone : {})
      },
      role: "status"
    }, React.createElement("span", {
      style: {
        ...S.stepNo,
        background: guide.done ? "#2E7D4F" : "#B7791F"
      },
      "aria-hidden": "true"
    }, guide.no), React.createElement("span", {
      style: S.guideText
    }, guide.text), (guide.acts || []).length > 0 && React.createElement("span", {
      style: S.guideActs
    }, guide.acts.map(a => React.createElement("button", {
      key: a[0],
      onClick: a[1],
      disabled: p.syncing,
      style: a[2] ? {
        ...S.smallPrimary,
        padding: "9px 14px"
      } : {
        ...S.smallSecondary,
        padding: "9px 12px"
      }
    }, a[0]))));
  };
  return /*#__PURE__*/React.createElement(React.Fragment, null, pickForDay && /*#__PURE__*/React.createElement(ChemPickModal, {
    chemMaster: p.chemMaster,
    onPick: m => {
      p.addDayChem(m);
      setPickForDay(false);
    },
    onCancel: () => setPickForDay(false)
  }), editingField && /*#__PURE__*/React.createElement(FieldEditModal, {
    mf: ef,
    setMf: setEf,
    crops: p.crops,
    areas: p.areas,
    onCancel: () => setEditingFieldId(null),
    onSave: saveEditField
  }), reportingWork && /*#__PURE__*/React.createElement(ReportModal, {
    fieldName: p.resolveWork(reportingWork).name,
    isFix: !!reportingWork.reported,
    flights: repFlights,
    setFlight: setFlight,
    addFlight: addFlight,
    removeFlight: removeFlight,
    areaLabel: (() => {
      const a = p.resolveWork(reportingWork).areaA;
      return a !== "" && a != null ? dispArea(a, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : "未設定";
    })(),
    memo: repMemo,
    setMemo: setRepMemo,
    onCancel: () => setReportingId(null),
    onSave: sendReport
  }), agriOpen && /*#__PURE__*/React.createElement(AgriNoteModal, {
    works: p.works,
    resolveWork: p.resolveWork,
    flash: p.flash,
    onCancel: () => setAgriOpen(false)
  }),
  // 作業タブの中の切替。「本日の予定」＝集計・準備・送信、「作業圃場」＝地図を全画面。
  // 作業圃場を押すと地図が最初から全画面で開き、地図わきの ✕ でここに戻る。
  /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      marginBottom: 12
    },
    className: "no-print"
  }, ["plan", "field"].map(k => /*#__PURE__*/React.createElement("button", {
    key: k,
    onClick: () => setWorkScreen(k),
    style: {
      flex: 1,
      padding: "11px 8px",
      borderRadius: 10,
      border: "1.5px solid " + (workScreen === k ? "#2E7D4F" : "#D8E0D2"),
      background: workScreen === k ? "#2E7D4F" : "#fff",
      color: workScreen === k ? "#fff" : "#66756a",
      fontWeight: 800,
      fontSize: 15,
      cursor: "pointer"
    }
  }, k === "plan" ? "本日の予定" : "作業圃場"))),
  // v8.56: 画面下に固定していた「▶ 次の圃場／🚁 実績入力」の帯を外した。
  // 同じ内容が上の「順送りナビ」と各行の実績入力ボタンにあり、常に画面を
  // 塞ぐぶんだけ地図と一覧が狭くなっていた。
  /*#__PURE__*/React.createElement("section", {
    style: S.card,
    className: "no-print"
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "作業日"), /*#__PURE__*/React.createElement("div", {
    style: S.dateRow
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setWorkDate(shiftDate(p.workDate, -1)),
    style: S.orderBtn
  }, "◀"), /*#__PURE__*/React.createElement("input", {
    type: "date",
    value: p.workDate,
    onChange: e => e.target.value && p.setWorkDate(e.target.value),
    style: S.dateInput,
    className: "num"
  }), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setWorkDate(shiftDate(p.workDate, 1)),
    style: S.orderBtn
  }, "▶"), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setWorkDate(today()),
    style: {
      ...S.smallSecondary,
      whiteSpace: "nowrap"
    }
  }, "今日")), workView === "list" ? /*#__PURE__*/React.createElement("div", {
    style: S.totalsBar,
    className: "num"
  },/*#__PURE__*/React.createElement("div", {
    style: S.totalsItem
  }, /*#__PURE__*/React.createElement("div", {
    style: S.totalsNum
  }, dayList.length), /*#__PURE__*/React.createElement("div", {
    style: S.totalsLabel
  }, "圃場数")), /*#__PURE__*/React.createElement("div", {
    style: S.totalsItem
  }, /*#__PURE__*/React.createElement("div", {
    style: S.totalsNum
  }, dispArea(sumArea, p.areaUnitKey), /*#__PURE__*/React.createElement("small", {
    style: S.totalsUnit
  }, " ", areaSuffix(p.areaUnitKey))), /*#__PURE__*/React.createElement("div", {
    style: S.totalsLabel
  }, "合計面積")), /*#__PURE__*/React.createElement("div", {
    style: S.totalsItem
  }, /*#__PURE__*/React.createElement("div", {
    style: S.totalsNum
  }, dispVol(sumLiters, p.volUnitKey), /*#__PURE__*/React.createElement("small", {
    style: S.totalsUnit
  }, " ", volSuffix(p.volUnitKey))), /*#__PURE__*/React.createElement("div", {
    style: S.totalsLabel
  }, "合計薬液量", reportedCount > 0 && /*#__PURE__*/React.createElement("span", {
    style: S.totalsNote
  }, "実績 ", reportedCount, "件ぶんを含む")))) : /*#__PURE__*/React.createElement("div", {
    // 進捗地図のときは集計を大きなタイル3枚ではなく1行に畳む。
    // タイルのままだとこのカードだけで340pxを使い、地図が画面の
    // 下半分からしか始まらない。数字の中身は一覧のときと同じ。
    // 数字だけは読みやすいよう大きく(24px)し、単位は totalsUnit で小さく保つ。
    style: {
      display: "flex",
      gap: 16,
      flexWrap: "wrap",
      alignItems: "baseline",
      marginTop: 10,
      fontSize: 24,
      fontWeight: 800,
      lineHeight: 1.1,
      color: "#1C2B21"
    },
    className: "num"
  }, /*#__PURE__*/React.createElement("span", null, dayList.length, /*#__PURE__*/React.createElement("small", {
    style: S.totalsUnit
  }, " 圃場")), /*#__PURE__*/React.createElement("span", null, dispArea(sumArea, p.areaUnitKey), /*#__PURE__*/React.createElement("small", {
    style: S.totalsUnit
  }, " ", areaSuffix(p.areaUnitKey))), /*#__PURE__*/React.createElement("span", null, dispVol(sumLiters, p.volUnitKey), /*#__PURE__*/React.createElement("small", {
    style: S.totalsUnit
  }, " ", volSuffix(p.volUnitKey)))),
  // 作業一覧向けの部品は、進捗地図のときは出さない。地図を見たいときに
  // 地図が画面の下半分へ押し出されていた。投下量の警告も、直す先の
  // 「今日の準備」が一覧側にしかないので揃える。
  guideBanner(), 
/*#__PURE__*/React.createElement(WorkProgress, {
    total: dayList.length,
    done: dayList.length - pendingDayList.length,
    // v9.47: 残りの面積・薬液量も並べる。実施済みにした圃場の分がここから引かれる
    restArea: dispArea(restArea, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey),
    restVol: dispVol(restLiters, p.volUnitKey) + " " + volSuffix(p.volUnitKey)
  }), p.dayChems.length > 0 && /*#__PURE__*/React.createElement("button", {
    onClick: () => setPrepOpen(true),
    style: S.dayChemStrip,
    className: "no-print"
  }, "🧪 ", p.dayChems.map(c => (c.name || "(無名)") + (c.ratio ? " " + c.ratio + "倍" : "")).join(" ／ "))), /*#__PURE__*/React.createElement("section", {
    style: S.card,
    className: "no-print"
  },
  // v8.73: 一覧でも地図でも同じものを出す。投下量と薬剤はその日に
  // 1度決めるだけなので、畳んでおけば地図を狭めない。
  // 以前は一覧側にだけあり、投下量を入れるためだけに地図を閉じていた。
  collapsibleHead("本日の作業圃場登録", prepOpen, () => setPrepOpen(!prepOpen)), prepOpen && /*#__PURE__*/React.createElement(React.Fragment, null,
  stepHead("fields", "①", "圃場", dayList.length > 0 ? dayList.length + "圃場 ・ " + dispArea(sumArea, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : "未登録"),
  curStep === "fields" && React.createElement("div", {
    style: S.stepBody
  }, dayRoster(), React.createElement("div", {
    style: {
      ...S.prepBlock,
      marginTop: dayList.length > 0 ? 14 : 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, dayList.length > 0 ? "圃場を追加" : "この日に回る圃場を選ぶ"), /*#__PURE__*/React.createElement(React.Fragment, null, (p.areas || []).length > 0 && /*#__PURE__*/React.createElement("select", {
    // v9.43: 地区の絞り込みをチップからプルダウンに変更。地区が増えると
    // チップが何行にも折り返して見づらいので、1行に畳めるプルダウンにした。
    value: activeZone,
    onChange: e => setZoneFilter(e.target.value),
    style: {
      ...S.formSelect,
      width: "100%",
      maxWidth: "none",
      marginBottom: 8,
      fontWeight: 700
    }
  }, /*#__PURE__*/React.createElement("option", {
    value: ""
  }, "すべての地区"), p.areas.map(a => /*#__PURE__*/React.createElement("option", {
    key: a,
    value: a
  }, a))), p.carryOverCount > 0 && /*#__PURE__*/React.createElement("button", {
    // 170圃場を1日で回りきれないときの入口。前の日にやり残した圃場だけを
    // 今日のリストへ入れる。地図では前の日に済ませた圃場が青で出るので、
    // 赤(今日やる)と見分けが付く
    onClick: p.carryOverWorks,
    style: {
      ...S.smallPrimary,
      width: "100%",
      marginBottom: 8,
      background: "#2F6FA8"
    }
  }, "↩ 直近", PROGRESS_CARRY_DAYS, "日のやり残し ", p.carryOverCount, "圃場を引き継ぐ"), activeZone && results.length > 0 && /*#__PURE__*/React.createElement("button", {
    onClick: () => p.addWorks(results.map(f => f.id)),
    style: {
      ...S.smallPrimary,
      width: "100%",
      marginBottom: 8
    }
  }, "＋ 「", activeZone, "」の", results.length, "圃場をまとめて追加"), p.fields.length === 0 ? /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "まだ圃場が登録されていません。", /*#__PURE__*/React.createElement("br", null), "「🗺圃場登録・圃場一覧」タブの地図で囲んで登録してください。") : /*#__PURE__*/React.createElement(React.Fragment, null, p.fields.length > 4 && /*#__PURE__*/React.createElement("input", {
    value: query,
    placeholder: "🔍 圃場名・作物名で検索",
    onChange: e => setQuery(e.target.value),
    style: S.fieldInput
  }), query.trim() && results.length === 0 && /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.memoLine,
      marginTop: 10
    }
  }, "該当する圃場がありません。"), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8,
      maxHeight: 320,
      overflowY: "auto"
    }
  }, results.map(f => {
    const ord = orderInToday(f.id);
    return /*#__PURE__*/React.createElement("div", {
      key: f.id,
      style: S.listItem
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        minWidth: 0
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: S.listTitle
    }, f.name, f.crop ? "(" + f.crop + ")" : ""), /*#__PURE__*/React.createElement("div", {
      style: S.listSub,
      className: "num"
    }, f.areaA ? dispArea(f.areaA, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : "面積未定")), ord > 0 ? /*#__PURE__*/React.createElement("span", {
      style: S.orderBadge,
      className: "num"
    }, "この日の ", ord, "番目") : /*#__PURE__*/React.createElement("button", {
      onClick: () => p.addWork(f.id),
      style: S.smallPrimary
    }, "＋この日へ"));
  })), /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.note,
      marginTop: 8
    }
  }, "タップした順に追加されます。地区を選ぶとまとめて追加できます。")))), dayList.length > 0 && React.createElement("button", {
    onClick: () => goNext("fields"),
    style: {
      ...S.smallPrimary,
      width: "100%",
      padding: "13px 0",
      marginTop: 12
    }
  }, "圃場の追加を終えて次へ →")),
  stepHead("chems", "②", "薬剤", chemsReady ? p.validDayChems.map(c => c.name + " " + c.ratio + "倍").join(" ／ ") : "未入力"),
  curStep === "chems" && React.createElement("div", {
    style: S.stepBody
  }, React.createElement("div", {
    style: S.prepBlock
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "薬剤名と希釈倍率"), dayChemsOpen && p.dayChems.length > 0 && /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      if (confirm("この日の薬剤欄をすべて消しますか？\n(実績を入れて記録済みの薬剤は消えません)")) p.clearDayChems();
    },
    style: S.linkBtn
  }, "すべて消す")), !dayChemsOpen && /*#__PURE__*/React.createElement(React.Fragment, null, p.dayChems.length === 0 ? /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.note,
      marginTop: 4
    }
  }, "実績を入れた圃場に、この薬液がそのまま記録されます。") : /*#__PURE__*/React.createElement("div", {
    style: S.dayChemSummary,
    className: "num"
  }, p.dayChems.map(c => (c.name || "(無名)") + (c.ratio ? " " + c.ratio + "倍" : "")).join(" ／ ")), /*#__PURE__*/React.createElement("button", {
    onClick: () => setDayChemsOpen(true),
    style: {
      ...S.smallPrimary,
      width: "100%",
      marginTop: 10,
      padding: "13px 0"
    }
  }, p.dayChems.length === 0 ? "＋ この日の薬剤を入力" : "✎ この日の薬剤を編集"), chemQuick()), dayChemsOpen && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 6
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.zoneChem
  }, /*#__PURE__*/React.createElement("div", {
    style: S.zoneChemHead
  }, "この日に使う薬剤"), p.dayChems.length === 0 && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "「＋ 薬剤を追加」で、この日に使う薬剤を入れてください。"), p.dayChems.map(c => /*#__PURE__*/React.createElement("div", {
    key: c.id,
    style: S.dayChemRow
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      alignItems: "center"
    }
  }, /*#__PURE__*/React.createElement("input", {
    value: c.name,
    placeholder: "薬剤名(登録済みは候補表示)",
    list: "daychemlist",
    onChange: e => p.setDayChemName(c.id, e.target.value),
    style: {
      ...S.fieldInput,
      flex: 1
    }
  }), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.removeDayChem(c.id),
    style: S.removeBtn,
    "aria-label": "この薬剤を外す"
  }, "✕")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      alignItems: "center",
      marginTop: 8
    }
  }, /*#__PURE__*/React.createElement("select", {
    value: c.use || "other",
    onChange: e => p.updateDayChem(c.id, "use", e.target.value),
    style: {
      ...S.formSelect,
      flex: 1
    }
  }, USES.map(u => /*#__PURE__*/React.createElement("option", {
    key: u.key,
    value: u.key
  }, u.label))), /*#__PURE__*/React.createElement("select", {
    value: c.form,
    onChange: e => p.updateDayChem(c.id, "form", e.target.value),
    style: {
      ...S.formSelect,
      flex: 1
    }
  }, FORMS.map(f => /*#__PURE__*/React.createElement("option", {
    key: f.key,
    value: f.key
  }, f.label)))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      alignItems: "center",
      marginTop: 8
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "希釈倍率"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "1",
    placeholder: "例:1000",
    value: c.ratio,
    onChange: e => p.updateDayChem(c.id, "ratio", e.target.value),
    style: {
      ...S.midInput,
      flex: 1
    },
    className: "num"
  }), /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "倍")))), /*#__PURE__*/React.createElement("datalist", {
    id: "daychemlist"
  }, p.chemMaster.map(m => /*#__PURE__*/React.createElement("option", {
    key: m.name,
    value: m.name
  }))), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.btnRow,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => p.addDayChem(),
    style: {
      ...S.addBtnBlue,
      marginTop: 0
    }
  }, "＋ 薬剤を追加"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setPickForDay(true),
    style: {
      ...S.addBtnBlue,
      marginTop: 0
    }
  }, "📋 登録薬剤から追加")), p.lastMix && p.lastMix.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, "前回の薬液から読み込む"), /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      p.fillDayChems(p.lastMix);
      setDayChemsOpen(false);
      goNext("chems");
    },
    style: {
      ...S.applyChemBtn,
      marginTop: 6
    }
  }, "↩ 前回と同じ薬液（", p.lastMix.map(c => (c.name || "無名") + " " + c.ratio + "倍").join("・"), "）"))), /*#__PURE__*/React.createElement("button", {
    // 「閉じる」は ② の節と一緒に置いていたので、節ごと消したときに
    // 巻き添えで無くなっていた(v9.33)。v9.33 で戻したときに
    // dayChemsOpen の外へ出てしまい、常に出るのに押しても何も起きない
    // ボタンになっていた(v9.37)。開いているときだけ出す
    onClick: () => {
      setDayChemsOpen(false);
      if (chemsReady) goNext("chems");
    },
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 12
    }
  }, chemsReady ? "決定して次へ →" : "閉じる")))),
  stepHead("rate", "③", "投下量", parseFloat(ratePerDay) > 0 ? ratePerDay + " L/10a" + (needsRateWarning ? "(未計算の圃場あり)" : "") : rateSkip === p.workDate ? "使わない" : "未入力"),
  curStep === "rate" && React.createElement("div", {
    style: S.stepBody
  }, dayList.length === 0 ? React.createElement("p", {
    style: S.note
  }, "先に①で圃場を選んでください。") : React.createElement("div", {
    style: S.rateBox
  }, /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, "10aあたりの散布量を入れて、面積から予定薬液量を計算します"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 8,
      marginTop: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.inline
  }, /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    placeholder: "10a",
    value: ratePerDay,
    onChange: e => setRatePerDay(e.target.value),
    style: {
      ...S.midInput,
      width: 110
    },
    className: "num"
  }), /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "L/10a")), /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      p.applyRatePerDay(ratePerDay);
      if (rateSkip === p.workDate) setRateSkip("");
      goNext("rate");
    },
    disabled: !(parseFloat(ratePerDay) > 0),
    style: {
      ...S.smallPrimary,
      padding: "13px 16px",
      opacity: parseFloat(ratePerDay) > 0 ? 1 : 0.4
    }
  }, "面積から一括計算")), parseFloat(ratePerDay) > 0 && /*#__PURE__*/React.createElement("div", {
    style: S.rateHint,
    className: "num"
  }, "対象 ", rateTargets.length, "圃場 ／ 合計 ", fmt(rateArea, 2), "a → ", fmt(rateTotal, 2), "L", rateSkipReported > 0 || rateSkipNoArea > 0 ? "(" + [rateSkipReported > 0 ? "実績入力済み " + rateSkipReported + "圃場は上書きしません" : "", rateSkipNoArea > 0 ? "面積未入力 " + rateSkipNoArea + "圃場は対象外です" : ""].filter(Boolean).join(" ／ ") + ")" : ""), React.createElement("button", {
    onClick: () => {
      setRateSkip(p.workDate);
      goNext("rate");
    },
    style: {
      ...S.linkBtn,
      display: "block",
      marginTop: 10
    }
  }, "この日は投下量を使わない(飛ばす)"))),
  stepHead("share", "④", "予定を共有", dayList.length === 0 ? "圃場を選ぶと共有できます" : planPending === 0 ? "共有済み" : "未共有 " + planPending + "件"),
  curStep === "share" && React.createElement("div", {
    style: S.stepBody
  }, dayList.length === 0 ? React.createElement("p", {
    style: S.note
  }, "先に①で圃場を選んでください。") : React.createElement("div", {
    style: {
      marginBottom: 10
    },
    className: "no-print"
  }, /*#__PURE__*/React.createElement("button", {
    onClick: sharePlan,
    disabled: p.syncing || planPending === 0 || !p.gasUrl,
    style: {
      ...S.smallPrimary,
      width: "100%",
      padding: "13px 0",
      background: "#2F6FA8",
      borderColor: "#24567F",
      opacity: p.syncing || planPending === 0 || !p.gasUrl ? 0.4 : 1
    }
  }, p.syncing ? "送信中…" : !p.gasUrl ? "☁ 送信先が未設定です" : planPending === 0 ? "☁ 共有していない予定はありません" : "☁ 作業予定を共有(未共有 " + planPending + "件)"), /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.note,
      marginTop: 4
    }
  }, "登録した圃場と薬剤を、同じチームの端末へ配ります。"))))), workScreen === "field" && workMap(v), recSummary.length > 0 && /*#__PURE__*/React.createElement("section", {
    style: {
      ...S.card,
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 12,
      fontWeight: 700,
      color: "#3B4A38"
    }
  }, dateLabel(p.workDate), " の実績(記録者ごと)"), /*#__PURE__*/React.createElement("button", {
    onClick: exportSummaryCSV,
    style: S.smallSecondary,
    className: "no-print"
  }, "CSV")), /*#__PURE__*/React.createElement("table", {
    style: {
      width: "100%",
      borderCollapse: "collapse",
      fontSize: 12
    }
  }, /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", null, ["記録者", "圃場", "面積", "散布量"].map((h, i) => /*#__PURE__*/React.createElement("th", {
    key: h,
    style: {
      textAlign: i === 0 ? "left" : "right",
      padding: "3px 4px",
      borderBottom: "1px solid #CBD6C4",
      color: "#5B6B57",
      fontWeight: 700
    }
  }, h)))), /*#__PURE__*/React.createElement("tbody", null, recSummary.map(r => /*#__PURE__*/React.createElement("tr", {
    key: r.by
  }, /*#__PURE__*/React.createElement("td", {
    style: {
      padding: "3px 4px",
      borderBottom: "1px solid #E6ECE2",
      fontWeight: 700
    }
  }, r.by), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: "3px 4px",
      borderBottom: "1px solid #E6ECE2",
      textAlign: "right"
    },
    className: "num"
  }, r.fieldCount), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: "3px 4px",
      borderBottom: "1px solid #E6ECE2",
      textAlign: "right"
    },
    className: "num"
  }, dispArea(r.areaA, p.areaUnitKey), " ", areaSuffix(p.areaUnitKey)), /*#__PURE__*/React.createElement("td", {
    style: {
      padding: "3px 4px",
      borderBottom: "1px solid #E6ECE2",
      textAlign: "right"
    },
    className: "num"
  }, fmt(r.sprayedL, 2), " L"))))), /*#__PURE__*/React.createElement("p", {
    style: {
      margin: "6px 0 0",
      fontSize: 11,
      color: "#6B7A66"
    }
  }, "実績を入れた作業だけを数えています。名前は各端末の「記録者名」で、表記が違うと別の行になります")), dupNames.length > 0 && /*#__PURE__*/React.createElement("div", {
    // 同じ日に同じ圃場が2件入っているときの知らせ。黙って片方を消さない。
    // v9.30 で作業リストの一覧表示をやめたので、警告だけをここへ残した
    // (圃場マスタ側の「二重登録の疑い」(v9.29)とは別物。あちらは同じ田んぼが
    //  別の圃場として登録されている話で、こちらは同じ圃場の作業が2件ある話)
    style: {
      width: "100%",
      background: "#FBF0EE",
      border: "1.5px solid #E8C4BB",
      borderRadius: 10,
      padding: "8px 10px",
      marginTop: 12,
      fontSize: 13,
      fontWeight: 700,
      color: "#8a2f1c"
    },
    className: "no-print"
  }, "⚠ 同じ圃場が2件入っています：", dupNames.slice(0, 5).join("、"), dupNames.length > 5 ? "他" + (dupNames.length - 5) + "件" : "", "。別の端末と重なった可能性があります。地図で圃場をタップして「本日の作業から外す」で片方を外してください"), 
/*#__PURE__*/React.createElement("section", {
    style: S.card,
    className: "no-print"
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "作業終了後に実績を送信(未送信 ", resultPending, "件)"), !p.gasUrl && /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.memoLine,
      marginBottom: 10
    }
  }, "送信先URLが未設定です。「⚙設定」タブで設定してください。"), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.pushResults(),
    disabled: p.syncing || resultPending === 0 || !p.gasUrl,
    style: {
      ...S.bigSendBtn,
      opacity: p.syncing || resultPending === 0 || !p.gasUrl ? 0.45 : 1
    }
  }, p.syncing ? "送信中…" : !p.gasUrl ? "☁ 送信先が未設定です" : resultPending === 0 ? "☁ 送信する実績はありません" : "☁ 実績を送信(未送信 " + resultPending + "件)"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "散布し終えた圃場の実績を送ります。電波のある場所で押してください(二重には登録されません)。"), parseFloat(ratePerDay) > 0 && bulkTargets.length > 0 && React.createElement("div", {
    style: {
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      p.bulkReportFromRate(ratePerDay);
    },
    disabled: !(parseFloat(ratePerDay) > 0) || bulkTargets.length === 0,
    style: {
      ...S.smallPrimary,
      width: "100%",
      padding: "13px 16px",
      marginTop: 0,
      background: "#B7791F",
      borderColor: "#8A5108",
      opacity: parseFloat(ratePerDay) > 0 && bulkTargets.length > 0 ? 1 : 0.4
    }
  }, "✓ 投下量から実績を一括入力(", bulkTargets.length, "圃場)"), /*#__PURE__*/React.createElement("div", {
    style: S.rateHint
  }, "実績は「散布済」にチェックを入れた圃場のうち、実散布量がまだ空のものだけに入ります(手で入れた値は上書きしません)。"), React.createElement("div", {
    style: S.rateHint
  }, "散布済にした圃場のうち、実散布量が空のものに投下量(" + ratePerDay + " L/10a)から実績を入れます。手で入れた値は上書きしません。"))), /*#__PURE__*/React.createElement("section", {
    style: S.card,
    id: "print-area"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      // 幅が足りなければボタンを下の行へ送る。
      // 390px幅の端末で「印刷」が10px切れていた。
      flexWrap: "wrap",
      gap: 8
    },
    className: "no-print"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.cardLabel,
      marginBottom: 0
    }
  }, "記録(完了 ", history.length, "件)"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      flexWrap: "wrap"
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => setAgriOpen(true),
    disabled: p.works.length === 0,
    style: {
      ...S.smallSecondary,
      opacity: p.works.length ? 1 : 0.4
    }
  }, "📋 アグリノート"), /*#__PURE__*/React.createElement("button", {
    onClick: p.exportCSV,
    disabled: p.works.length === 0,
    style: {
      ...S.smallPrimary,
      opacity: p.works.length ? 1 : 0.4
    }
  }, "CSV"), /*#__PURE__*/React.createElement("button", {
    onClick: () => window.print(),
    disabled: history.length === 0,
    style: {
      ...S.smallSecondary,
      opacity: history.length ? 1 : 0.4
    }
  }, "印刷"))), workPrintList(v))); // 帯を外したので、その高さぶんの下余白(76px)も不要になった
  // v9.30: 作業リストの一覧表示をやめたので、それを畳んでいた Fragment も消した
}

// ═══════════════════ 新しい画面(v9.64〜、Astryx) ═══════════════════
// 計算と操作は use… の処理を以前の画面と共用し、ここでは画面だけを描く。
// window.Astryx は描くときに見る(読み込み時に見ると、部品が無い端末で全体が止まる)。
// 配置は worktab.css。部品を足すときは tools/astryx/entry.js に加えて作り直す。
const AxIcon = ({ n }) => React.createElement(window.Astryx.Icon, { icon: n });
// 部品を使うための外枠(日本語と配色)。className を渡さないと、並べ方だけの枠も付かない
function AxShell({ className, children }) {
  const AX = window.Astryx;
  return React.createElement(AX.InternationalizationProvider, { locale: "ja-JP", messages: { "ja-JP": AX.ja } }, React.createElement(AX.Theme, { theme: AX.agriTheme, mode: "light" }, className ? React.createElement("div", { className }, children) : children));
}

// 同じ場所の素早い二度押しなら true。押すと行が詰まる所で、2回目が隣の行に当たるのを防ぐ
function useDoubleTap() {
  const last = useRef({ t: -1e9, x: 0, y: 0 });
  return (e) => {
    const { t, x, y } = last.current;
    last.current = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    return e.detail > 0 && e.timeStamp - t < 600 && Math.hypot(e.clientX - x, e.clientY - y) < 30;
  };
}

// 画面を開いたり閉じたりした押下のすぐあと、同じ場所への押下を受けない。素早く2回押すと、入れ替わったボタンに当たるため
function swallowSecondTap() {
  const e = window.event;
  if (!e || e.type !== "click" || !e.detail) return;
  // キーボードで閉じたときは関係ない
  const { clientX: x, clientY: y } = e;
  const stop = (k) => {
    if (k !== e && k.detail > 0 && Math.hypot(k.clientX - x, k.clientY - y) < 30) {
      k.stopPropagation();
      k.preventDefault();
    }
  };
  document.addEventListener("click", stop, true);
  setTimeout(() => document.removeEventListener("click", stop, true), 600);
}

// 消す前の確認。戻り値は [画面に置く要素, 尋ねる関数]
function useAxAsk() {
  const [q, setQ] = useState(null);
  const [open, setOpen] = useState(false);
  const AX = window.Astryx;
  const since = useRef(0);
  const ask = (title, text, label, run, no) => {
    since.current = performance.now();
    setQ({ title, text, label, run, no });
    setOpen(true);
  };
  return [React.createElement(AX.AlertDialog, { isOpen: open, onOpenChange: (o) => {
    if (!o) {
      swallowSecondTap();
      setOpen(false);
    }
  }, title: q ? q.title : "", description: q ? q.text : "", actionLabel: q ? q.label : "", cancelLabel: q && q.no || "やめる", onAction: () => {
    if (performance.now() - since.current < 600) return;
    // 開くボタンの2回押しで、読む前に実行しない
    swallowSecondTap();
    setOpen(false);
    q.run();
  } }), ask];
}

// 見出しを押すと開く欄
const AxFold = ({ open, onToggle, title, sub, children }) => React.createElement("div", { className: "ax-step" }, React.createElement("button", { type: "button", className: "ax-head", "aria-expanded": open, onClick: onToggle }, React.createElement("span", null, React.createElement("b", null, title), sub && React.createElement("span", { className: "ax-sub num" }, sub)), React.createElement("span", { className: "ax-chev" }, React.createElement(AxIcon, { n: "chevronDown" }))), open && React.createElement("div", { className: "ax-step-body" }, children));
// 登録薬剤から選ぶ。数が増えたら名前と種類で絞り込める
function AxPickSheet({ isOpen, onClose, title, list, onPick, children }) {
  const AX = window.Astryx;
  const [q, setQ] = useState("");
  const nq = normalizeChemName(q);
  const hit = nq ? list.filter((m) => normalizeChemName(m.name).includes(nq) || useLabel(m.use).includes(nq)) : list;
  const close = () => {
    setQ("");
    onClose();
  };
  return React.createElement(AX.BottomSheet, { isOpen, onOpenChange: (o) => {
    if (!o) close();
  }, label: title, height: "hug" }, React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, title), list.length > 4 && React.createElement(AX.TextInput, { label: "薬剤名・種類で絞り込む", type: "search", width: "100%", value: q, onChange: (t) => setQ(t) }), list.length === 0 ? React.createElement("p", { className: "ax-sub" }, "登録された薬剤がありません。") : hit.length === 0 && React.createElement("p", { className: "ax-sub" }, "合う薬剤がありません。"), React.createElement("div", null, hit.map((m) => React.createElement("button", { key: m.name, type: "button", className: "ax-pick", onClick: () => {
    onPick(m);
    close();
  } }, React.createElement("b", null, m.name), React.createElement("span", { className: "ax-sub" }, useLabel(m.use), " ・ ", formLabel(m.form))))), children));
}

// 画面上部。電波・共有・チームは、気をつけることを1つだけ出し、押すと詳しく見られる
function AxHeader({ online, shareOn, setShareOn, teamCode, setTab, flash, resultPendingCount, pushResults, syncing, openTeam }) {
  const AX = window.Astryx;
  const [open, setOpen] = useState(false);
  const team = teamCode.trim();
  const text = !online ? "圏外" : !shareOn ? "共有オフ" : !team ? "チーム未設定" : "共有中";
  return React.createElement("header", { className: "axh no-print" }, React.createElement("h1", null, React.createElement("span", null, "農薬散布"), "防除記録"), resultPendingCount > 0 && React.createElement("button", { type: "button", className: "axh-send num", disabled: syncing, onClick: () => {
    setTab("work");
    pushResults();
  } }, syncing ? "送信中" : "実績送信 " + resultPendingCount + "件"), React.createElement("button", { type: "button", className: "axh-st" + (text === "共有中" ? "" : " bad"), "aria-haspopup": "dialog", onClick: () => setOpen(true) }, React.createElement("i", { "aria-hidden": "true" }), text), React.createElement(AxShell, null, React.createElement(AX.BottomSheet, { isOpen: open, onOpenChange: setOpen, label: "共有の状態", height: "hug" }, React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, "共有の状態"), React.createElement("dl", { className: "ax-kv" }, React.createElement("dt", null, "電波"), React.createElement("dd", null, online ? "オンライン" : "圏外。記録は端末に残ります。電波が戻ったら送信ボタンで送ってください"), React.createElement("dt", null, "共有"), React.createElement("dd", null, shareOn ? "オン" : "オフ。この端末は送りも受け取りもしません"), React.createElement("dt", null, "チーム"), React.createElement("dd", null, team || "未設定"), React.createElement("dt", null, "アプリの版"), React.createElement("dd", { className: "num" }, APP_VERSION)), React.createElement(AX.Button, { width: "100%", label: shareOn ? "共有をオフにする" : "共有をオンにする", onClick: () => {
    setShareOn(!shareOn);
    setOpen(false);
    flash(shareOn ? "共有をオフにしました。記録はこの端末だけに残ります" : "共有をオンにしました。圃場と薬剤を送ります。作業予定と実績は作業タブのボタンで送ってください");
  } }), React.createElement(AX.Button, { width: "100%", label: "チームの設定を開く", onClick: () => {
    setOpen(false);
    openTeam();
  } })))));
}

// 下のタブ。app-tabbar は、全画面の地図のときに隠すための目印(index.html)
const AX_TABS = [["calc", "希釈計算"], ["work", "作業"], ["map", "圃場"], ["records", "防除記録"], ["settings", "設定"]];
const AxTabs = ({ tab, setTab }) => React.createElement("nav", { className: "axt no-print app-tabbar", "aria-label": "画面の切り替え" }, AX_TABS.map((t) => React.createElement("button", { key: t[0], type: "button", "aria-current": tab === t[0] ? "page" : void 0, onClick: () => setTab(t[0]) }, React.createElement(TabIcon, { name: t[0] }), React.createElement("span", null, t[1]))));
// 数字の欄。日本語入力の変換中は整えない(途中で書き換えると文字が重なるため)
function AxNumber({ label, value, placeholder, onChange, autoFocus }) {
  const [draft, setDraft] = useState(null);
  return React.createElement(window.Astryx.TextInput, { label, inputMode: "decimal", hasAutoFocus: !!autoFocus, width: "100%", placeholder, value: draft === null ? String(value == null ? "" : value) : draft, onChange: (t, e) => {
    if (e.nativeEvent.isComposing) return setDraft(t);
    setDraft(null);
    onChange(normalizeNumText(t));
  }, onCompositionEnd: (e) => {
    setDraft(null);
    onChange(normalizeNumText(e.currentTarget.value));
  }, onBlur: (e) => {
    const t = tidyNumText(e.currentTarget.value);
    if (t !== e.currentTarget.value) onChange(t);
  } });
}

// 選択欄はブラウザ標準。電波や端末に左右されず、手袋でも選びやすい
function AxSelect({ label, value, onChange, options }) {
  return React.createElement("label", { className: "ax-field" }, React.createElement("span", null, label), React.createElement("select", { value, onChange: (e) => onChange(e.target.value) }, options.map((o) => React.createElement("option", { key: o[0], value: o[0] }, o[1]))));
}

// 準備の手順1つ分。見出しを押すと開き、もう一度押すと畳む
function AxStep({ v, k, no, title, summary, children }) {
  const open = v.curStep === k;
  const state = v.prepOk[k] ? "ok" : k === v.nextPrep ? "next" : "";
  return React.createElement("div", { className: "ax-step" }, React.createElement("button", { type: "button", id: "prep-" + k, "aria-expanded": open, className: "ax-step-head", onClick: () => v.setOpenStep(open ? "none" : k) }, React.createElement("span", { className: "ax-no " + state, "aria-hidden": "true" }, state === "ok" ? React.createElement(AxIcon, { n: "check" }) : no), React.createElement("span", { className: "ax-step-txt" }, React.createElement("b", null, title), React.createElement("span", { className: "num" }, summary)), state === "next" && React.createElement(window.Astryx.Badge, { variant: "warning", label: "次はここ" }), React.createElement("span", { className: "ax-chev" }, React.createElement(AxIcon, { n: "chevronDown" }))), open && React.createElement("div", { className: "ax-step-body" }, children));
}

// ① 圃場
function AxFieldsStep({ v, onClear, onAgain, onCarry }) {
  const AX = window.Astryx;
  const { p, dayList } = v;
  const au = areaSuffix(p.areaUnitKey);
  // 追加した圃場も一覧に残す。消すと行が詰まり、二度押しの2回目が隣の圃場に当たる
  const order = new Map(dayList.map((w, i) => [w.fieldId, i + 1]));
  const waiting = new Set(v.pendingDayList.map((w) => w.fieldId));
  const fresh = v.results.filter((f) => !order.has(f.id));
  // 追加すると上の表示が増える。その分だけ画面を送り、押した行が指の下から動かないようにする
  const listRef = useRef(null);
  const keep = useRef(null);
  React.useLayoutEffect(() => {
    if (keep.current === null || !listRef.current) return;
    const box = listRef.current.closest("main");
    if (box) box.scrollTop += listRef.current.getBoundingClientRect().top - keep.current;
    keep.current = null;
  }, [dayList.length]);
  // それでもずれることはあるので、同じ場所の素早い二度押しは2回目を受けない
  const isDoubleTap = useDoubleTap();
  const press = (e, f) => {
    if (isDoubleTap(e)) return;
    if (order.has(f.id)) return onAgain(f);
    keep.current = listRef.current.getBoundingClientRect().top;
    p.addWork(f.id);
  };
  return React.createElement(AxStep, { v, k: "fields", no: "1", title: "圃場", summary: dayList.length ? dayList.length + "圃場 ・ " + dispArea(v.sumArea, p.areaUnitKey) + " " + au : "回る圃場を選ぶ" }, dayList.length > 0 && React.createElement("ul", { className: "ax-chips num", "aria-label": "この日の圃場" }, dayList.map((w, i) => {
    const n = p.resolveWork(w).name || "(名前不明)";
    return React.createElement("li", { key: w.id, className: w.reported ? "done" : "" }, React.createElement("span", null, i + 1, ". ", n, w.reported ? "(済)" : ""), !w.reported && React.createElement("button", { type: "button", "aria-label": n + "をこの日から外す", onClick: () => p.removeWork(w.id) }, React.createElement(AxIcon, { n: "close" })));
  })), p.carryOverCount > 0 && React.createElement(AX.Button, { width: "100%", label: "直近" + PROGRESS_CARRY_DAYS + "日のやり残し " + p.carryOverCount + "圃場を引き継ぐ", onClick: () => p.carryOverWorks({ ask: onCarry }) }), p.fields.length === 0 ? React.createElement("p", { className: "ax-sub" }, "まだ圃場が登録されていません。「圃場登録・圃場一覧」タブの地図で囲んで登録してください。") : React.createElement(React.Fragment, null, React.createElement("div", { className: (p.areas || []).length > 0 ? "ax-two" : "" }, (p.areas || []).length > 0 && React.createElement(AxSelect, { label: "地区", value: v.activeZone, onChange: v.setZoneFilter, options: [["", "すべての地区"]].concat(p.areas.map((a) => [a, a])) }), React.createElement(AX.TextInput, { label: "圃場を探す", type: "search", value: v.query, placeholder: "名前・作物", width: "100%", onChange: (t) => v.setQuery(t) })), v.activeZone && fresh.length > 0 && React.createElement(AX.Button, { width: "100%", label: "「" + v.activeZone + "」の" + fresh.length + "圃場をまとめて追加", onClick: () => p.addWorks(fresh.map((f) => f.id)) }), v.results.length === 0 ? React.createElement("p", { className: "ax-sub" }, "該当する圃場がありません。") : React.createElement("ul", { className: "ax-list", ref: listRef }, v.results.map((f) => React.createElement("li", { key: f.id }, React.createElement("span", null, React.createElement("b", null, f.name), React.createElement("span", { className: "ax-sub num" }, [f.crop, f.areaA ? dispArea(f.areaA, p.areaUnitKey) + " " + au : "面積未定", order.has(f.id) && !waiting.has(f.id) ? "この日は実績入力済み" : ""].filter(Boolean).join(" ・ "))), waiting.has(f.id) ? React.createElement("span", { className: "ax-added num" }, "この日の", order.get(f.id), "番目") : React.createElement("button", { type: "button", className: order.has(f.id) ? "ax-add again" : "ax-add", "aria-label": f.name + (order.has(f.id) ? "をもう一度追加" : "を追加"), onClick: (e) => press(e, f) }, order.has(f.id) ? "もう一度" : "追加"))))), dayList.length > 0 && React.createElement(React.Fragment, null, React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "圃場を決定して次へ", onClick: () => v.goNext("fields") }), React.createElement(AX.Button, { variant: "ghost", width: "100%", label: "この日の圃場をすべて外す", onClick: onClear })));
}

// ② 薬剤
function AxChemsStep({ v, onClear }) {
  const AX = window.Astryx;
  const { p } = v;
  const hasLast = !!(p.lastMix && p.lastMix.length > 0);
  const lastText = hasLast ? p.lastMix.map((c) => (c.name || "無名") + " " + c.ratio + "倍").join(" ／ ") : "";
  return React.createElement(AxStep, { v, k: "chems", no: "2", title: "薬剤", summary: v.chemsReady ? p.validDayChems.map((c) => c.name + " " + c.ratio + "倍").join(" ／ ") : "名前と希釈倍率を入れる" }, p.dayChems.length === 0 && React.createElement("p", { className: "ax-sub" }, "実績を入れた圃場に、この薬液がそのまま記録されます。"), p.dayChems.map((c) => React.createElement("div", { key: c.id, className: "ax-chem" }, React.createElement("div", { className: "ax-row end" }, React.createElement(AX.TextInput, { label: "薬剤名", value: c.name, placeholder: "登録済みは候補を表示", width: "100%", list: "ax-chemlist", onChange: (t) => p.setDayChemName(c.id, t) }), React.createElement(AX.IconButton, { label: "この薬剤を外す", icon: React.createElement(AxIcon, { n: "close" }), variant: "ghost", onClick: () => p.removeDayChem(c.id) })), React.createElement("div", { className: "ax-two" }, React.createElement(AxSelect, { label: "種類", value: c.use || "other", onChange: (x) => p.updateDayChem(c.id, "use", x), options: USES.map((u) => [u.key, u.label]) }), React.createElement(AxSelect, { label: "剤型", value: c.form, onChange: (x) => p.updateDayChem(c.id, "form", x), options: FORMS.map((f) => [f.key, f.label]) })), React.createElement(AxNumber, { label: "希釈倍率(倍)", value: c.ratio, placeholder: "例: 1000", onChange: (t) => p.updateDayChem(c.id, "ratio", t) }))), React.createElement("datalist", { id: "ax-chemlist" }, p.chemMaster.map((m) => React.createElement("option", { key: m.name, value: m.name }))), React.createElement("div", { className: "ax-two" }, React.createElement(AX.Button, { width: "100%", label: "登録薬剤から", onClick: () => v.setPickForDay(true) }), React.createElement(AX.Button, { width: "100%", label: "手入力で追加", onClick: () => p.addDayChem() })), hasLast && React.createElement(React.Fragment, null, React.createElement(AX.Button, { width: "100%", label: p.dayChems.length === 0 ? "前回と同じ薬液を使う" : "前回の薬液に置き換える", onClick: () => p.fillDayChems(p.lastMix) }), React.createElement("p", { className: "ax-sub num" }, "前回: ", lastText)), v.chemsReady && React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "薬剤を決定して次へ", onClick: () => v.goNext("chems") }), p.dayChems.length > 0 && React.createElement(AX.Button, { variant: "ghost", width: "100%", label: "薬剤をすべて消す", onClick: onClear }));
}

// ③ 投下量
function AxRateStep({ v }) {
  const AX = window.Astryx;
  const { p } = v;
  const rateOk = parseFloat(v.ratePerDay) > 0;
  const skipped = v.rateSkip === p.workDate;
  return React.createElement(AxStep, { v, k: "rate", no: "3", title: "投下量", summary: rateOk ? v.ratePerDay + " L/10a" + (v.needsRateWarning ? "(未計算の圃場あり)" : "") : skipped ? "使わない" : "10aあたりの量を入れる" }, v.dayList.length === 0 ? React.createElement("p", { className: "ax-sub" }, "先に圃場を選んでください。") : React.createElement(React.Fragment, null, React.createElement(AxNumber, { label: "投下量(L/10a)", value: v.ratePerDay, placeholder: "例: 0.8", onChange: v.setRatePerDay }), rateOk && React.createElement("p", { className: "ax-calc num" }, v.rateTargets.length, "圃場 ", fmt(v.rateArea, 2), " a → 薬液 ", React.createElement("b", null, fmt(v.rateTotal, 2), " L"), v.rateSkipReported > 0 && React.createElement("span", null, "実績入力済みの", v.rateSkipReported, "圃場は変わりません"), v.rateSkipNoArea > 0 && React.createElement("span", null, "面積未入力の", v.rateSkipNoArea, "圃場は対象外です")), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", isDisabled: !rateOk, label: "面積から計算して次へ", onClick: () => {
    p.applyRatePerDay(v.ratePerDay);
    if (skipped) v.setRateSkip("");
    v.goNext("rate");
  } }), React.createElement(AX.Button, { variant: "ghost", width: "100%", label: "この日は投下量を使わない", onClick: () => {
    v.setRateSkip(p.workDate);
    v.goNext("rate");
  } })));
}

// 散布実績の入力。画面の下から出す
function AxReport({ v }) {
  const AX = window.Astryx;
  const { p, reportingWork: w } = v;
  const f = w ? p.resolveWork(w) : {};
  return React.createElement(AX.BottomSheet, { isOpen: !!w, onOpenChange: (o) => {
    if (!o) v.setReportingId(null);
  }, purpose: "form", height: "hug", label: "散布実績の入力" }, w && React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, w.reported ? "散布実績の修正" : "散布実績の入力"), React.createElement("p", { className: "ax-sub num" }, f.name, " ・ ", f.areaA ? dispArea(f.areaA, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : "面積未設定", parseFloat(w.plannedL) > 0 ? " ・ 予定 " + fmt(w.plannedL, 2) + " L" : ""), v.repFlights.map((x, i) => React.createElement("div", { key: i, className: "ax-row end" }, React.createElement(AxNumber, { autoFocus: i === 0, label: i + 1 + "回目の散布量(L)", value: x, placeholder: "例: 8", onChange: (t) => v.setFlight(i, t) }), v.repFlights.length > 1 && React.createElement(AX.IconButton, { label: i + 1 + "回目を削除", icon: React.createElement(AxIcon, { n: "close" }), variant: "ghost", onClick: () => v.removeFlight(i) }))), React.createElement(AX.Button, { label: "フライトを追加", onClick: v.addFlight, width: "100%" }), React.createElement("div", { className: "ax-total num" }, "合計 ", React.createElement("b", null, fmt(v.flightSum, 2)), " L"), React.createElement(AX.TextInput, { label: "備考(任意)", value: v.repMemo, placeholder: "残液、中断の理由など", width: "100%", onChange: (t) => v.setRepMemo(t) }), React.createElement("div", { className: "ax-two" }, React.createElement(AX.Button, { label: "キャンセル", size: "lg", width: "100%", onClick: () => v.setReportingId(null) }), React.createElement(AX.Button, { label: "実績を保存", size: "lg", width: "100%", variant: "primary", onClick: v.sendReport }))));
}

// 作業日と、あとどれだけ残っているか
function AxSummary({ v }) {
  const AX = window.Astryx;
  const { p, dayList } = v;
  const au = areaSuffix(p.areaUnitKey);
  const done = dayList.length - v.pendingDayList.length;
  const week = "日月火水木金土"[(new Date(p.workDate + "T00:00:00")).getDay()];
  const chemText = p.dayChems.map((c) => (c.name || "(無名)") + (c.ratio ? " " + c.ratio + "倍" : "")).join(" ／ ");
  return React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("div", { className: "ax-date" }, React.createElement(AX.IconButton, { label: "前の日", icon: React.createElement(AxIcon, { n: "chevronLeft" }), onClick: () => p.setWorkDate(shiftDate(p.workDate, -1)) }), React.createElement("label", { className: "ax-field" }, React.createElement("span", null, "作業日(", week, ")"), React.createElement("input", { type: "date", className: "num", value: p.workDate, onChange: (e) => {
    if (e.target.value) p.setWorkDate(e.target.value);
  } })), React.createElement(AX.IconButton, { label: "次の日", icon: React.createElement(AxIcon, { n: "chevronRight" }), onClick: () => p.setWorkDate(shiftDate(p.workDate, 1)) }), React.createElement(AX.Button, { label: "今日", isDisabled: p.workDate === today(), onClick: () => p.setWorkDate(today()) })), dayList.length > 0 && React.createElement(React.Fragment, null, React.createElement("div", { className: "ax-prog" }, React.createElement("div", { className: "ax-rest num" }, v.sprayLeft > 0 ? React.createElement(React.Fragment, null, "あと ", React.createElement("b", null, v.sprayLeft), " 圃場") : React.createElement("b", { className: "fin" }, "この日は完了")), React.createElement("div", { className: "ax-sub num" }, done, " / ", dayList.length, " 圃場 済み")), React.createElement(AX.ProgressBar, { label: "散布の進み具合", isLabelHidden: true, value: done, max: dayList.length }), React.createElement("dl", { className: "ax-nums num" }, React.createElement("div", null, React.createElement("dt", null, "残り面積"), React.createElement("dd", null, dispArea(v.restArea, p.areaUnitKey), React.createElement("small", null, au))), React.createElement("div", null, React.createElement("dt", null, "残り薬液"), React.createElement("dd", null, v.sprayLeft > 0 && !(v.restLiters > 0) ? React.createElement("small", null, "未計算") : React.createElement(React.Fragment, null, dispVol(v.restLiters, p.volUnitKey), React.createElement("small", null, volSuffix(p.volUnitKey))))), React.createElement("div", null, React.createElement("dt", null, "合計面積"), React.createElement("dd", null, dispArea(v.sumArea, p.areaUnitKey), React.createElement("small", null, au))))), chemText && React.createElement("button", { type: "button", className: "ax-chemline num", onClick: () => v.openStepAt("chems") }, React.createElement("span", { className: "ax-sub" }, "薬剤"), React.createElement("span", null, chemText), React.createElement("span", { className: "ax-go" }, React.createElement(AxIcon, { n: "chevronRight" })))));
}

// 記録者ごとの実績の表。画面と印刷で共用する
function AxRecorderTable({ v }) {
  const { p } = v;
  return React.createElement("table", { className: "ax-table num" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, "記録者"), React.createElement("th", null, "圃場"), React.createElement("th", null, "面積"), React.createElement("th", null, "散布量"))), React.createElement("tbody", null, v.recSummary.map((r) => React.createElement("tr", { key: r.by }, React.createElement("td", null, r.by), React.createElement("td", null, r.fieldCount), React.createElement("td", null, dispArea(r.areaA, p.areaUnitKey), " ", areaSuffix(p.areaUnitKey)), React.createElement("td", null, fmt(r.sprayedL, 2), " L")))));
}

function WorkTabNew(p) {
  const v = useWorkTab(p);
  const [askNode, askUser] = useAxAsk();
  const live = useRef(p);
  // 確認を待つ間に取り込みが走っても、その時点の作業に対して実行する
  live.current = p;
  const [ask, setAsk] = useState("");
  const [again, setAgain] = useState(null);
  const AX = window.Astryx;
  const { dayList, prepOk, guide: g } = v;
  const rateOk = parseFloat(v.ratePerDay) > 0;
  const asks = {
    fields: ["この日の" + dayList.length + "圃場をすべて外しますか?", "実績を入力済みの記録も消えます。圃場の登録は残ります。この操作は取り消せません。", "すべて外す", () => p.removeWorks(dayList.map((w) => w.id))],
    again: ["「" + (again ? again.name : "") + "」をもう一度追加しますか?", "この日の実績は入力済みです。午前と午後に分けて撒くときなど、同じ圃場をもう一度作業する場合だけ追加してください。", "もう一度追加する", () => again && p.addWork(again.id)],
    chems: ["この日の薬剤をすべて消しますか?", "実績を入れて記録済みの薬剤は消えません。", "すべて消す", () => p.clearDayChems()]
  };
  const asking = asks[ask] || ["", "", "", () => {
  }];
  return React.createElement(React.Fragment, null, React.createElement(AxShell, { className: "ax no-print" }, React.createElement(AxReport, { v }), askNode, React.createElement(AX.AlertDialog, { isOpen: !!ask, onOpenChange: (o) => {
    if (!o) setAsk("");
  }, title: asking[0], description: asking[1], actionLabel: asking[2], cancelLabel: "やめる", onAction: () => {
    asking[3]();
    setAsk("");
  } }), React.createElement(AxPickSheet, { isOpen: v.pickForDay, onClose: () => v.setPickForDay(false), title: "登録薬剤から追加", list: p.chemMaster, onPick: (m) => p.addDayChem(m) }), React.createElement(AX.SegmentedControl, { label: "表示の切り替え", layout: "fill", value: v.workScreen, onChange: v.setWorkScreen }, React.createElement(AX.SegmentedControlItem, { value: "plan", label: "本日の予定" }), React.createElement(AX.SegmentedControlItem, { value: "field", label: "作業圃場(地図)" })), React.createElement(AxSummary, { v }), React.createElement("div", { role: "status" }, !(g.prep && v.prepOpen) && React.createElement(AX.Banner, { status: g.done ? "success" : g.prep ? "warning" : "info", title: g.text, collapsible: false }, (g.acts || []).length > 0 && React.createElement("div", { className: "ax-acts" }, g.acts.map((a) => React.createElement(AX.Button, { key: a[0], label: a[0].replace(/^[☁↩]\s*/, ""), size: a[2] ? "lg" : "md", width: "100%", variant: a[2] ? "primary" : "secondary", isLoading: p.syncing, onClick: () => a[1]() }))))), v.dupNames.length > 0 && React.createElement(AX.Banner, { status: "warning", title: "同じ圃場が2件入っています: " + v.dupNames.slice(0, 5).join("、") + (v.dupNames.length > 5 ? " 他" + (v.dupNames.length - 5) + "件" : ""), description: "別の端末と重なった可能性があります。地図で圃場をタップし「本日の作業から外す」で片方を外してください。" }), React.createElement(AX.Card, { padding: 0 }, React.createElement("button", { type: "button", className: "ax-head", "aria-expanded": v.prepOpen, onClick: () => v.setPrepOpen(!v.prepOpen) }, React.createElement("span", null, React.createElement("b", null, "本日の作業圃場登録"), React.createElement("span", { className: "ax-sub num" }, "4項目のうち ", Object.values(prepOk).filter(Boolean).length, "項目 済み")), React.createElement("span", { className: "ax-chev" }, React.createElement(AxIcon, { n: "chevronDown" }))), v.prepOpen && React.createElement(React.Fragment, null, React.createElement(AxFieldsStep, { v, onCarry: (ids, text) => askUser("やり残しの" + ids.length + "圃場を引き継ぎますか?", text, "引き継ぐ", () => live.current.addWorks(ids)), onClear: () => setAsk("fields"), onAgain: (f) => {
    setAgain(f);
    setAsk("again");
  } }), React.createElement(AxChemsStep, { v, onClear: () => setAsk("chems") }), React.createElement(AxRateStep, { v }), React.createElement(AxStep, { v, k: "share", no: "4", title: "予定を共有", summary: dayList.length === 0 ? "圃場を選ぶと共有できます" : v.planPending === 0 ? "共有済み" : "未共有 " + v.planPending + "件" }, React.createElement("p", { className: "ax-sub" }, "登録した圃場と薬剤を、同じチームの端末へ送ります。"), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", isLoading: p.syncing, isDisabled: v.planPending === 0, label: v.planPending === 0 ? "未共有の予定はありません" : "作業予定を共有(" + v.planPending + "件)", onClick: () => v.sharePlan() })))), v.recSummary.length > 0 && React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("div", { className: "ax-row between" }, React.createElement("h2", null, "記録者ごとの実績"), React.createElement(AX.Button, { size: "sm", label: "CSV", onClick: v.exportSummaryCSV })), React.createElement(AxRecorderTable, { v }), React.createElement("p", { className: "ax-sub" }, "実績を入れた作業だけを数えています。名前は各端末の「記録者名」で、表記が違うと別の行になります。"))), React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("div", { className: "ax-row between" }, React.createElement("h2", null, "作業後の実績送信"), React.createElement(AX.Badge, { variant: v.resultPending ? "warning" : "neutral", label: "未送信 " + v.resultPending + "件" })), rateOk && v.bulkTargets.length > 0 && React.createElement(React.Fragment, null, React.createElement(AX.Button, { width: "100%", label: "投下量から実績を一括入力(" + v.bulkTargets.length + "圃場)", onClick: () => p.bulkReportFromRate(v.ratePerDay) }), React.createElement("p", { className: "ax-sub" }, "散布済で実散布量が空の圃場だけに入ります。手で入れた値は変わりません。")), React.createElement(AX.Button, { variant: v.resultPending ? "primary" : "secondary", size: "lg", width: "100%", isLoading: p.syncing, isDisabled: v.resultPending === 0, label: v.resultPending === 0 ? "送信する実績はありません" : "実績を送信(" + v.resultPending + "件)", onClick: () => {
    p.pushResults();
  } }), React.createElement("p", { className: "ax-sub" }, "電波のある場所で押してください。二重には登録されません。"))), React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("h2", null, "記録の書き出し"), React.createElement("div", { className: "ax-three" }, React.createElement(AX.Button, { width: "100%", label: "アグリノート", isDisabled: p.works.length === 0, onClick: () => v.setAgriOpen(true) }), React.createElement(AX.Button, { width: "100%", label: "CSV", isDisabled: p.works.length === 0, onClick: () => p.exportCSV() }), React.createElement(AX.Button, { width: "100%", label: "印刷", isDisabled: v.history.length === 0, onClick: () => window.print() }))))), v.agriOpen && React.createElement(AgriNoteModal, { works: p.works, resolveWork: p.resolveWork, flash: p.flash, onCancel: () => v.setAgriOpen(false) }), v.workScreen === "field" && workMap(v, askUser), React.createElement("section", { id: "print-area" }, v.recSummary.length > 0 && React.createElement("div", { className: "print-only", style: { display: "none" } }, React.createElement("div", { style: S.cardLabel }, dateLabel(p.workDate), " の実績(記録者ごと)"), React.createElement(AxRecorderTable, { v })), workPrintList(v)));
}

// ───── 薬剤登録・希釈計算(v9.65) ─────
function AxCalcTab(p) {
  const AX = window.Astryx;
  const v = useCalcTab(p);
  return React.createElement(AxShell, { className: "ax" }, React.createElement(AX.SegmentedControl, { label: "表示の切り替え", layout: "fill", value: v.calcView, onChange: v.chooseView }, React.createElement(AX.SegmentedControlItem, { value: "calc", label: "調合電卓" }), React.createElement(AX.SegmentedControlItem, { value: "chem", label: "登録薬剤" })), v.calcView === "chem" ? React.createElement(AxChemMaster, { p }) : React.createElement(AxCalc, { p, v }));
}

// 量る単位。粉・粒は g、液体は mL
const axAmountUnit = (c) => agriAmountUnit(c.form) === "kg" ? "g" : "mL";
function AxCalc({ p, v }) {
  const AX = window.Astryx;
  const [range, setRange] = useState({});
  const isDoubleTap = useDoubleTap();
  const { mix } = v;
  const r2 = (x) => Math.round(x * 100) / 100;
  const hasRate = p.mode === "area" && parseFloat(p.ratePer10a) > 0;
  const valid = p.calc.filter((c) => c.valid);
  const waterOk = !p.over && p.totalMl > 0;
  const setV = (c, k, t) => {
    setRange({ ...range, [c.id]: true });
    p.update(c.id, k, t);
  };
  return React.createElement(React.Fragment, null, React.createElement(AxPickSheet, { isOpen: v.pickFor !== null, onClose: () => v.setPickFor(null), title: "登録薬剤から選ぶ", list: p.chemMaster, onPick: v.onPick }, v.pickFor === "new" && React.createElement(AX.Button, { width: "100%", label: "手入力で追加", onClick: () => {
    p.addChem();
    v.setPickFor(null);
  } })), React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("h2", null, "作る薬液の量"), React.createElement(AX.SegmentedControl, { label: "量の決め方", layout: "fill", value: p.mode, onChange: p.setMode }, React.createElement(AX.SegmentedControlItem, { value: "direct", label: "総量を入れる" }), React.createElement(AX.SegmentedControlItem, { value: "area", label: "面積から出す" })), p.mode === "direct" ? React.createElement(AxNumber, { label: "総量(L)", value: p.totalL, onChange: p.setTotalL }) : React.createElement(React.Fragment, null, React.createElement("div", { className: "ax-two" }, React.createElement(AxNumber, { label: "散布面積(a)", value: p.areaA, onChange: p.setAreaA }), React.createElement(AxNumber, { label: "10aあたり(L)", value: p.ratePer10a, onChange: p.setRatePer10a })), React.createElement("p", { className: "ax-total num" }, "必要な総量 ", React.createElement("b", null, fmt(p.effTotalL, 2)), " L")))), React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("h2", null, "薬剤と希釈倍率"), v.dayList.length > 0 && (v.daySame ? React.createElement("p", { className: "ax-same num" }, dateLabel(p.workDate), "の薬剤と同じです(", v.dayNames, ")") : React.createElement("button", { type: "button", className: "ax-use", onClick: p.loadDayChems }, React.createElement("b", null, dateLabel(p.workDate), "の薬剤を使う"), React.createElement("span", { className: "num" }, v.dayNames))), p.lastMix && p.lastMix.length > 0 && React.createElement(AX.Button, { width: "100%", label: "前回と同じ薬液を読み込む", onClick: p.loadLastMix }), p.calc.map((c, i) => React.createElement("div", { key: c.id, className: "ax-chem", role: "group", "aria-label": "薬剤" + (i + 1) }, React.createElement("div", { className: "ax-row" }, React.createElement("b", { className: "ax-dot", style: { "--c": c.color } }, "薬剤", i + 1), c.valid && p.totalMl > 0 && React.createElement("span", { className: "ax-now num" }, fmt(c.ml), " ", React.createElement("small", null, axAmountUnit(c))), p.chems.length > 1 && React.createElement("button", { type: "button", className: "ax-text end", "aria-label": "薬剤" + (i + 1) + "を外す", onClick: (e) => {
    if (!isDoubleTap(e)) p.removeChem(c.id);
  } }, "外す")), React.createElement("div", { className: "ax-row end" }, React.createElement(AX.TextInput, { label: "薬剤名", value: c.name, placeholder: "登録済みは候補を表示", width: "100%", list: "ax-chemlist", onChange: (t) => p.updateChemName(c.id, t) }), React.createElement(AX.Button, { label: "選ぶ", onClick: () => v.setPickFor(c.id) })), React.createElement("div", { className: hasRate ? "ax-two" : "" }, React.createElement(AxNumber, { label: "希釈倍率(倍)", value: c.ratio, placeholder: "例: 1000", onChange: (t) => p.update(c.id, "ratio", t) }), hasRate && React.createElement(AxNumber, { label: "10aあたり(" + axAmountUnit(c) + ")", value: c.mlPer10a, onChange: (t) => p.update(c.id, "mlPer10a", t) })), range[c.id] || c.vMin || c.vMax ? React.createElement("div", null, React.createElement("p", { className: "ax-sub" }, "使用液量の範囲(L/10a)"), React.createElement("div", { className: "ax-two" }, React.createElement(AxNumber, { label: "下限", value: c.vMin, onChange: (t) => setV(c, "vMin", t) }), React.createElement(AxNumber, { label: "上限", value: c.vMax, onChange: (t) => setV(c, "vMax", t) }))) : React.createElement("button", { type: "button", className: "ax-text", onClick: () => setRange({ ...range, [c.id]: true }) }, "使用液量の範囲を入れる(混用の確認用)"))), React.createElement("datalist", { id: "ax-chemlist" }, p.chemMaster.map((m) => React.createElement("option", { key: m.name, value: m.name }))), React.createElement(AX.Button, { width: "100%", label: "薬剤を追加", onClick: () => v.setPickFor("new") }))), React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("h2", null, "調合結果"), mix.noCommonV && React.createElement(AX.Banner, { status: "error", title: "1回の散布では混用できません", description: "使用液量の共通範囲がありません(下限の最大 " + r2(mix.vLo) + " > 上限の最小 " + r2(mix.vHi) + " L/10a)。" }), mix.tooConc && React.createElement(AX.Banner, { status: "error", title: "濃すぎます(水が入りません)", description: "1÷倍率 の合計が " + r2(mix.concSum) + " で、1以上です。倍率の大きい剤に見直すか、剤数を減らしてください。" }), p.over && !mix.tooConc && React.createElement(AX.Banner, { status: "error", title: "薬剤の合計が総量を超えています", description: "倍率か総量を見直してください。" }), mix.hasRange && !mix.noCommonV && React.createElement(AX.Banner, { status: "info", title: "使える投下量 " + r2(mix.vLo) + " 〜 " + r2(mix.vHi) + " L/10a", description: "「面積から出す」の10aあたりを、この範囲に収めてください。" }), React.createElement("div", { className: "ax-res" }, React.createElement("div", { className: "ax-resrow water" }, React.createElement("span", null, "水"), React.createElement("span", { className: "num" }, React.createElement("b", null, waterOk ? fmtL(p.waterMl) : "—"), " L", waterOk && React.createElement("small", null, fmt(p.waterMl), " mL"))), valid.map((c) => React.createElement("div", { key: c.id, className: "ax-resrow" }, React.createElement("span", { className: "ax-dot", style: { "--c": c.color } }, c.name || "(無名)", React.createElement("small", { className: "num" }, formLabel(c.form), "・", fmt(parseFloat(c.ratio)), "倍")), React.createElement("span", { className: "num" }, React.createElement("b", null, p.totalMl > 0 ? fmt(c.ml) : "—"), " ", axAmountUnit(c)))), p.totalMl > 0 && React.createElement("p", { className: "ax-sub num ax-all" }, "全量 ", fmtL(p.totalMl), " L")), valid.length === 0 && React.createElement("p", { className: "ax-sub" }, "希釈倍率を入れると、ここに薬剤の量が出ます。"), p.mixOrder.length > 0 && React.createElement("div", null, React.createElement("h3", null, "混ぜる順番の目安"), React.createElement("ol", { className: "ax-ol" }, React.createElement("li", null, "タンクに水を半量ほど入れる"), p.mixOrder.map((c) => React.createElement("li", { key: c.id }, React.createElement("span", null, React.createElement("b", null, c.name || "(無名)"), " ", React.createElement("span", { className: "num" }, fmt(c.ml), " ", axAmountUnit(c)), " を入れてよく撹拌する"))), React.createElement("li", null, "残りの水を加えて全量にする"))), React.createElement("p", { className: "ax-note" }, "順番は一般的な剤型順の目安です。", React.createElement("b", null, "混用の可否と順番は、必ず各薬剤のラベル・メーカーの指示を優先してください。")), React.createElement("p", { className: "ax-sub" }, "タンク1杯分の計算です。記録に残る薬剤は「作業」タブの「薬剤」で決めます。"))));
}

// 種類・剤型・使用回数の上限。登録と編集で同じ欄を使う
const AxChemFields = ({ use, setUse, form, setForm, max, setMax }) => React.createElement(React.Fragment, null, React.createElement("div", { className: "ax-two" }, React.createElement(AxSelect, { label: "種類", value: use, onChange: setUse, options: USES.map((u) => [u.key, u.label]) }), React.createElement(AxSelect, { label: "剤型", value: form, onChange: setForm, options: FORMS.map((f) => [f.key, f.label]) })), React.createElement(AxNumber, { label: "総使用回数の上限(回)", value: max, placeholder: "空なら" + CHEM_LIMIT_DEFAULT + "回", onChange: setMax }));
function AxChemMaster({ p }) {
  const AX = window.Astryx;
  const m = useChemMaster(p);
  const { ec, setEc } = m;
  const [askNode, ask] = useAxAsk();
  const [hand, setHand] = useState(false);
  // 閉じる動きの間も、中身を出しておく
  const shown = useRef(null);
  if (m.editChem !== null) shown.current = m.editChem;
  const name = shown.current;
  return React.createElement(React.Fragment, null, askNode, m.chemSearchOpen && React.createElement(AxChemSearch, { existingNames: p.chemMaster.map((c) => c.name), onPick: (c) => p.addChemMaster({ name: c.name, use: c.use, form: refineFormByName(c.name, c.form) }), onCancel: () => m.setChemSearchOpen(false) }), React.createElement(AX.BottomSheet, { isOpen: m.editChem !== null, onOpenChange: (o) => {
    if (!o) m.setEditChem(null);
  }, label: "薬剤の編集", height: "hug" }, name !== null && React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, name), React.createElement(AxChemFields, { use: ec.use, setUse: (use) => setEc({ ...ec, use }), form: ec.form, setForm: (form) => setEc({ ...ec, form }), max: ec.maxUse, setMax: (maxUse) => setEc({ ...ec, maxUse }) }), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "保存", onClick: () => {
    p.editChemMaster(name, { form: ec.form, use: ec.use, maxUse: parseFloat(ec.maxUse) || 0 });
    m.setEditChem(null);
  } }), React.createElement(AX.Button, { variant: "ghost", width: "100%", label: "この薬剤を削除", onClick: () => {
    m.setEditChem(null);
    ask("「" + name + "」を削除しますか?", "登録薬剤の一覧から消えます。過去の防除記録は残ります。", "削除する", () => p.deleteChemMaster(name));
  } }))), React.createElement(AX.Card, { padding: 0 }, React.createElement("div", { className: "ax-pad ax-stack" }, React.createElement("h2", null, "薬剤を登録"), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "登録番号・名称で探す", onClick: () => m.setChemSearchOpen(true) })), React.createElement(AxFold, { open: hand, onToggle: () => setHand(!hand), title: "手で入れて登録" }, React.createElement(AX.TextInput, { label: "薬剤名", value: m.nName, width: "100%", onChange: (t) => m.setNName(t) }), React.createElement(AxChemFields, { use: m.nUse, setUse: m.setNUse, form: m.nForm, setForm: m.setNForm, max: m.nMax, setMax: m.setNMax }), React.createElement(AX.Button, { size: "lg", width: "100%", label: "登録する", isDisabled: !m.nName.trim(), onClick: m.submitChem }), React.createElement("p", { className: "ax-sub" }, "同じ名前で登録すると上書きされます。"))), React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("h2", null, "登録薬剤 ", React.createElement("span", { className: "ax-sub num" }, p.chemMaster.length, "件")), (p.chemMaster.length > 4 || m.cq) && React.createElement(AX.TextInput, { label: "薬剤名で絞り込む", type: "search", value: m.cq, width: "100%", onChange: (t) => m.setCq(t) }), p.chemMaster.length === 0 ? React.createElement("p", { className: "ax-sub" }, "登録された薬剤はまだありません。上で登録するか、「作業」タブで薬剤を使うと自動で入ります。") : m.chemList.length === 0 ? React.createElement("p", { className: "ax-sub" }, "合う薬剤がありません。") : React.createElement("div", null, m.chemList.map((c) => React.createElement("button", { key: c.name, type: "button", className: "ax-line", onClick: () => {
    m.setEditChem(c.name);
    setEc({ form: c.form, use: c.use || "other", maxUse: c.maxUse ? String(c.maxUse) : "" });
  } }, React.createElement("span", null, React.createElement("b", null, c.name), React.createElement("span", { className: "ax-sub num" }, useLabel(c.use), "・", formLabel(c.form), "・上限 ", c.maxUse ? c.maxUse + "回" : CHEM_LIMIT_DEFAULT + "回(既定)")), React.createElement(AxIcon, { n: "chevronRight" })))))));
}

// 登録番号・名称で探す。開いている間だけ描く(開くたびに農薬データを読み直すため)
function AxChemSearch(p) {
  const AX = window.Astryx;
  const s = useChemSearch(p);
  const by = (on, set, label) => React.createElement("label", { className: "ax-check" }, React.createElement("input", { type: "checkbox", checked: on, onChange: (e) => set(e.target.checked) }), label);
  return React.createElement(AX.BottomSheet, { isOpen: true, onOpenChange: (o) => {
    if (!o) p.onCancel();
  }, label: "登録番号・名称で探す", height: "tall" }, React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, "登録番号・名称で探す"), React.createElement(AX.TextInput, { label: "登録番号・農薬名・成分名", type: "search", hasAutoFocus: true, value: s.keyword, width: "100%", onChange: (t) => s.setKeyword(t) }), React.createElement("div", { className: "ax-checks", role: "group", "aria-label": "探す項目" }, by(s.byNo, s.setByNo, "登録番号"), by(s.byName, s.setByName, "農薬名"), by(s.byIngredient, s.setByIngredient, "成分名")), s.loadFailed ? React.createElement("p", { className: "ax-note" }, "農薬データが取り込まれていません。設定タブの「農薬データ」から取り込んでください。") : !s.chemDb ? React.createElement("p", { className: "ax-sub" }, "農薬データを読み込み中…") : React.createElement(React.Fragment, null, React.createElement("p", { className: "ax-sub num", role: "status" }, s.query ? "検索結果 " + s.results.length + "件" + (s.matched.length > CHEM_SEARCH_LIMIT ? "以上(絞り込んでください)" : "") : "探したい言葉を入れてください。"), s.results.length > 0 && React.createElement("ul", { className: "ax-list all" }, s.results.map((c) => React.createElement("li", { key: c.key }, React.createElement("span", null, React.createElement("b", null, c.nm), React.createElement("span", { className: "ax-sub num" }, "No.", c.n, "・", useLabel(c.u), "・", formLabel(c.f), c.ig ? "・" + c.ig : "")), s.isRegistered(c) ? React.createElement("span", { className: "ax-added" }, "登録済み") : React.createElement("button", { type: "button", className: "ax-add", "aria-label": c.nm + "を登録", onClick: () => s.register(c) }, "登録"))))), React.createElement("p", { className: "ax-sub" }, CHEM_SOURCE_NOTE), React.createElement(AX.Button, { width: "100%", label: "閉じる", onClick: p.onCancel })));
}

// ───── 防除記録(v9.66) ─────
// 幅が広い画面では表で出す。境目は、以前の画面が表になる幅(index.html の 800px)と同じ
function useWide() {
  const q = "(min-width: 800px)";
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

// 印刷の直前に、全件の表を描く。ふだんは描かない(件数が多いと、絞り込むたびに重くなるため)
function useRecordPrint(cond) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const ready = () => window.ReactDOM.flushSync(() => setOn(true));
    window.addEventListener("beforeprint", ready);
    return () => window.removeEventListener("beforeprint", ready);
  }, []);
  // 片付けるのは条件が変わったときだけ。一覧はアプリの描き直しのたびに作り直されるので、それに合わせると
  // 印刷の画面を開いている間に表が消え、紙が白紙になる
  useEffect(() => setOn(false), [cond]);
  return [on, () => {
    window.ReactDOM.flushSync(() => setOn(true));
    window.print();
  }];
}

// 日付ごとにまとめる。「もっと見る」の途中で日付が切れても、件数はその日の全部を出す
function groupRecordDays(v, rows) {
  const total = new Map();
  v.list.forEach((w) => {
    const d = recordRow(w, null, "").date;
    total.set(d, (total.get(d) || 0) + 1);
  });
  const days = [];
  rows.forEach((w) => {
    const f = v.resolve(w), r = recordRow(w, f, v.p.recorder);
    if (!days.length || days[days.length - 1].date !== r.date) days.push({ date: r.date, count: total.get(r.date), rows: [] });
    days[days.length - 1].rows.push({ id: w.id, key: recordFieldKey(w, f), r });
  });
  return days;
}

function AxRecordsTab(p) {
  const AX = window.Astryx;
  const v = useRecordsTab(p);
  const { list, sum, field, period, team, remote, isRemote } = v;
  const [open, setOpen] = useState(false);
  const [chemOpen, setChemOpen] = useState(false);
  const wide = useWide();
  const [printing, print] = useRecordPrint([period, v.from, v.to, field, v.chem, team].join("\n"));
  const isDoubleTap = useDoubleTap();
  // 押したボタンが消えるときに、キーボードと読み上げの位置を移す先
  const title = useRef(null), filter = useRef(null);
  const au = areaSuffix(p.areaUnitKey), vu = volSuffix(p.volUnitKey);
  const teams = (isRemote && v.teamList.indexOf(team) < 0 ? [team].concat(v.teamList) : v.teamList).filter((t) => t !== p.teamCode);
  const cond = [isRemote ? "チーム " + team : "この端末の記録", v.periodLabel, v.fieldName, v.chem.trim()].filter(Boolean).join(" ／ ");
  // 圃場の履歴に切り替えると中身が変わるので、先頭から見せる。2回目の押下は、入れ替わった別のボタンに当たるので受けない
  const pickField = (key, e) => {
    if (isDoubleTap(e)) return;
    v.setField(key);
    const main = document.querySelector("main");
    if (main) main.scrollTop = 0;
    if (title.current) title.current.focus({ preventScroll: true });
  };
  const chemTable = React.createElement("table", { className: "ax-table num" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, "薬剤"), React.createElement("th", null, "回数"), React.createElement("th", null, "使用量"))), React.createElement("tbody", null, sum.chems.map((c) => {
    // 使用回数の上限は1圃場あたりの決まりなので、圃場を選んだときだけ並べる
    const limit = field ? v.limitOf(c.name) : 0;
    return React.createElement("tr", { key: c.name + "@" + c.unit, className: field && c.count >= limit ? "over" : "" }, React.createElement("td", null, c.name), React.createElement("td", null, c.count, "回", field ? " / 上限" + limit + "回" : ""), React.createElement("td", null, fmtChemAmount(c.amount, c.unit)));
  })));
  return React.createElement(React.Fragment, null, React.createElement(AxShell, { className: "ax no-print" }, React.createElement(AX.Card, { padding: 0 }, React.createElement("div", { ref: filter }, React.createElement(AxFold, { open, onToggle: () => setOpen(!open), title: "絞り込み", sub: cond }, React.createElement(AxSelect, { label: "チーム", value: team, onChange: (x) => {
    if (x === "__new") {
      v.setTeam("__new");
      v.setTeamInput("");
    } else v.openTeam(x);
  }, options: [["", "この端末の記録" + (p.teamCode ? "(" + p.teamCode + ")" : "")]].concat(teams.map((t) => [t, t]), [["__new", "別のチームコードを入れる…"]]) }), team === "__new" && React.createElement("div", { className: "ax-row end" }, React.createElement(AX.TextInput, { label: "チームコード", value: v.teamInput, width: "100%", autoCapitalize: "off", onChange: (t) => v.setTeamInput(t), onKeyDown: (e) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing && v.teamInput.trim()) v.openTeam(v.teamInput);
  } }), React.createElement(AX.Button, { label: "読み込む", isDisabled: !v.teamInput.trim(), onClick: () => v.openTeam(v.teamInput) })), React.createElement(AxSelect, { label: "期間", value: period, onChange: v.setPeriod, options: [["season", "今シーズン"], ["month", "今月"], ["all", "全期間"], ["custom", "期間を指定"]] }), period === "custom" && React.createElement("div", { className: "ax-two dates" }, [["開始日", v.from, v.setFrom], ["終了日", v.to, v.setTo]].map((d) => React.createElement("label", { key: d[0], className: "ax-field" }, React.createElement("span", null, d[0]), React.createElement("input", { type: "date", className: "num", value: d[1], onChange: (e) => d[2](e.target.value) })))), React.createElement(AxSelect, { label: "圃場", value: field, onChange: v.setField, options: [["", "すべての圃場"]].concat(v.fieldOptions) }), React.createElement(AX.TextInput, { label: "薬剤名で探す", type: "search", value: v.chem, width: "100%", onChange: (t) => v.setChem(t) }), React.createElement("div", { className: "ax-two" }, React.createElement(AX.Button, { width: "100%", label: "条件を戻す", isDisabled: !(field || v.chem || period !== "season"), onClick: () => {
    v.setPeriod("season");
    v.setField("");
    v.setChem("");
  } }), React.createElement(AX.Button, { variant: "primary", width: "100%", label: list.length + "件を見る", onClick: () => {
    setOpen(false);
    filter.current.querySelector("button").focus();
  } }))))), isRemote && React.createElement(AX.Banner, { status: remote.error ? "error" : "info", collapsible: false, title: remote.loading ? "「" + team + "」の記録を読み込み中です" : remote.error ? "「" + team + "」の記録を読み込めませんでした" : "「" + team + "」の記録 " + remote.works.length + "件(" + remote.at + " 読み込み)", description: remote.error || "見るだけで、この端末には保存しません。" }, !remote.loading && React.createElement("div", { className: "ax-acts" }, React.createElement(AX.Button, { width: "100%", label: "再読み込み", onClick: () => v.openTeam(team) }))), React.createElement(AX.Card, { padding: 0 }, React.createElement("div", { className: "ax-pad ax-stack" }, React.createElement("div", { className: "ax-row between" }, React.createElement("h2", { ref: title, tabIndex: -1 }, field ? v.fieldName + " の散布履歴" : "合計"), field && React.createElement("button", { type: "button", className: "ax-text end", onClick: (e) => pickField("", e) }, "全圃場に戻す")), React.createElement("dl", { className: "ax-nums four num" }, [["散布回数", sum.count, "件"], ["圃場数", sum.fieldCount, "圃場"], ["合計面積", dispArea(sum.areaA, p.areaUnitKey), au], ["散布量", dispVol(sum.sprayL, p.volUnitKey), vu]].map((x) => React.createElement("div", { key: x[0] }, React.createElement("dt", null, x[0]), React.createElement("dd", null, x[1], React.createElement("small", null, x[2]))))), field && sum.chems.length > 0 && React.createElement("div", null, React.createElement("h3", null, "薬剤ごとの使用回数と使用量"), chemTable), field && sum.chems.length > 0 && period !== "season" && React.createElement("p", { className: "ax-sub" }, "使用回数の上限は作期ごとの決まりです。上限と比べるときは「今シーズン」で見てください。")), !field && sum.chems.length > 0 && React.createElement(AxFold, { open: chemOpen, onToggle: () => setChemOpen(!chemOpen), title: "薬剤ごとの使用量", sub: sum.chems.length + "剤" }, chemTable)), React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("div", { className: "ax-row between" }, React.createElement("h2", null, "記録 ", React.createElement("span", { className: "num" }, list.length, "件")), React.createElement("div", { className: "ax-row" }, React.createElement(AX.Button, { label: "CSV", isDisabled: !list.length, onClick: v.exportCSV }), React.createElement(AX.Button, { label: "印刷", isDisabled: !list.length, onClick: print }))), list.length === 0 ? React.createElement("p", { className: "ax-sub" }, isRemote && remote.loading ? "読み込み中…" : isRemote || p.works.some((w) => w.reported) ? "この条件に合う記録はありません。" : "散布済の記録はまだありません。「作業」タブで「散布済」にすると、ここに並びます。") : wide ? recordTable({ ...v, setField: pickField }, list.slice(0, v.shown)) : React.createElement("div", null, groupRecordDays(v, list.slice(0, v.shown)).map((d) => React.createElement("section", { key: d.date, className: "ax-day" }, React.createElement("h3", { className: "num" }, d.date ? d.date.slice(0, 4) + "年" + dateLabel(d.date) : "日付なし", " ", React.createElement("span", null, d.count, "件")), d.rows.map(({ id, key, r }) => React.createElement("div", { key: id, className: "ax-rec" }, React.createElement("div", { className: "ax-row between" }, React.createElement("button", { type: "button", className: "ax-text", "aria-label": r.field + "の履歴を見る", onClick: (e) => pickField(key, e) }, r.field), React.createElement("span", { className: "ax-qty num" }, React.createElement("span", { className: "ax-say" }, "面積 "), React.createElement("b", null, r.areaA !== "" ? dispArea(r.areaA, p.areaUnitKey) : "—"), " ", au, React.createElement("span", { className: "ax-say" }, "、散布量 "), React.createElement("b", { className: "ax-gap" }, dispVol(r.sprayL, p.volUnitKey)), " ", vu)), React.createElement("p", { className: "num" }, r.chems.length ? r.chems.map((c) => c.name + (c.ratio ? " " + c.ratio + "倍" : "")).join("、") : "薬剤の記録なし"), React.createElement("p", { className: "ax-sub" }, [r.crop, r.by, r.memo].filter(Boolean).join(" ・ "))))))), list.length > v.shown && React.createElement(AX.Button, { width: "100%", label: "もっと見る(残り " + (list.length - v.shown) + "件)", onClick: () => v.setShown(v.shown + RECORD_PAGE) })))), printing && React.createElement("div", { className: "print-only", style: { display: "none" } }, recordTotalsCard(v), React.createElement("section", { style: S.card }, list.length ? recordTable(v, list) : "この条件に合う記録はありません。")));
}

// ───── 設定(v9.67) ─────
// 全消去は、ほかの確認より重いので、「消去」と入れるまで押せない画面にする
function AxEraseSheet({ isOpen, onClose, onErase }) {
  const AX = window.Astryx;
  const [word, setWord] = useState("");
  const close = () => {
    swallowSecondTap();
    setWord("");
    onClose();
  };
  return React.createElement(AX.BottomSheet, { isOpen, onOpenChange: (o) => {
    if (!o) close();
  }, label: "データの全消去", height: "hug" }, React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, "この端末のデータをすべて消去しますか?"), React.createElement("p", { className: "ax-lines" }, SETTINGS_ASK.erase), React.createElement(AX.TextInput, { label: "確認のため「消去」と入力してください", width: "100%", value: word, onChange: (t) => setWord(t) }), React.createElement("div", { className: "ax-two" }, React.createElement(AX.Button, { width: "100%", label: "やめる", onClick: close }), React.createElement(AX.Button, { variant: "destructive", width: "100%", label: "すべて消去する", isDisabled: word.trim() !== "消去", onClick: onErase }))));
}

function AxSettingsTab(p) {
  const AX = window.Astryx;
  const { openSec, toggleSec, adv, setAdv, chemDbStatus, newCrop: crop, setNewCrop: setCrop } = p.view;
  const N = SETTINGS_NOTE;
  const [askNode, ask] = useAxAsk();
  const isDoubleTap = useDoubleTap();
  const [showKey, setShowKey] = useState(false);
  const [openVer, setOpenVer] = useState({});
  const [erasing, setErasing] = useState(false);
  const gone = p.excluded || [];
  const unit = (list, key) => (list.find((u) => u.key === key) || {}).label || "";
  const note = (text) => React.createElement("p", { className: "ax-sub" }, text);
  const fold = (key, title, sub, body) => React.createElement(AxFold, { key, open: !!openSec[key], onToggle: () => toggleSec(key), title, sub }, openSec[key] ? body() : null);
  const group = (title, items) => React.createElement("section", { className: "ax-group" }, React.createElement("h2", null, title), React.createElement(AX.Card, { padding: 0 }, items));
  const saved = (now, input) => now && now === String(input || "").trim() && React.createElement("span", { className: "ax-saved" }, "保存済み");
  const teamChanged = p.teamCodeAtLoad && p.teamCode.trim() && p.teamCodeAtLoad !== p.teamCode.trim();
  const addCrop = () => {
    if (!crop.trim()) return;
    p.addCrop(crop.trim());
    setCrop("");
  };
  return React.createElement(AxShell, { className: "ax" }, askNode, React.createElement(AxEraseSheet, { isOpen: erasing, onClose: () => setErasing(false), onErase: () => p.eraseAllData({ asked: true }) }), group("基本", fold("team", "共有とチーム", [p.recorder.trim() || "記録者 未設定", p.teamCode.trim() ? "チーム " + p.teamCode.trim() : "チーム未設定", !p.shareOn && "共有オフ"].filter(Boolean).join(" ・ "), () => React.createElement(React.Fragment, null, adv && React.createElement("div", { className: "ax-part" }, React.createElement("h3", null, "共有の入切"), React.createElement("p", null, "今は", React.createElement("b", null, p.shareOn ? "共有オン" : "共有オフ"), "です。"), React.createElement(AX.Button, { width: "100%", label: p.shareOn ? "共有をオフにする" : "共有をオンにする", onClick: () => p.setShareOn(!p.shareOn) }), note(N.shareWhere), note(N.share)), React.createElement("div", { className: "ax-part" }, React.createElement("h3", null, "記録者とチーム"), React.createElement(AX.TextInput, { label: "記録者名", width: "100%", placeholder: "例:藤本", value: p.recorder, onChange: (t) => p.setRecorder(t) }), React.createElement(AX.TextInput, { label: "チームコード(共有用)", width: "100%", autoCapitalize: "off", placeholder: "推測されにくい英数字(12文字以上を推奨)", value: p.teamCode, onChange: (t) => p.setTeamCode(t) }), teamChanged && React.createElement("div", { className: "ax-warn", role: "status" }, teamChangedText(p.teamCodeAtLoad)), note(N.team))))), adv && group("データのやりとり", fold("send", "同期と送り直し", "自動取得 " + PULL_SEC_LABELS[p.pullSec], () => React.createElement(React.Fragment, null, React.createElement(AX.Button, { width: "100%", label: "接続テスト", onClick: () => p.testConnection() }), React.createElement("div", { className: "ax-part" }, React.createElement("h3", null, "圃場・薬剤の同期"), React.createElement(AX.Button, { width: "100%", label: "今すぐ同期する", isDisabled: p.syncing, onClick: () => p.syncShared() }), React.createElement(AxSelect, { label: "自動取得の間隔(作業タブ・地図タブを開いている間)", value: String(p.pullSec), onChange: p.setPullSec, options: PULL_SEC_CHOICES.map((x) => [String(x), PULL_SEC_LABELS[x]]) }), note(N.pull), note(N.sync)), React.createElement("div", { className: "ax-part" }, React.createElement("h3", null, "作業データの送り直し"), React.createElement(AX.Button, { width: "100%", label: "作業予定を送り直す", isDisabled: p.syncing, onClick: () => p.pushPlan() }), React.createElement(AX.Button, { width: "100%", label: "実績を送り直す", isDisabled: p.syncing, onClick: () => p.pushResults() }), note(N.resend), note(N.privacy))))), group("記録・表示", React.createElement(React.Fragment, null, fold("unit", "表示単位", unit(AREA_UNITS, p.areaUnitKey) + " ・ " + unit(VOL_UNITS, p.volUnitKey), () => React.createElement(React.Fragment, null, React.createElement(AxSelect, { label: "面積の単位", value: p.areaUnitKey, onChange: p.setAreaUnitKey, options: AREA_UNITS.map((u) => [u.key, u.label]) }), React.createElement(AxSelect, { label: "薬量・液量の単位", value: p.volUnitKey, onChange: p.setVolUnitKey, options: VOL_UNITS.map((u) => [u.key, u.label]) }), note(N.unit))), fold("workui", "画面の新旧", "新しい画面", () => React.createElement(React.Fragment, null, React.createElement(AxSelect, { label: "使う画面", value: "new", onChange: (x) => {
    saveWorkUi(x);
    p.redraw((n) => n + 1);
  }, options: [["new", "新しい画面"], ["old", "以前の画面"]] }), note(N.workui))), fold("crop", "作物マスタ(圃場登録時に選べる作物)", p.crops.length ? p.crops.length + "件" : "未登録", () => React.createElement(React.Fragment, null, React.createElement("div", { className: "ax-row end" }, React.createElement(AX.TextInput, { label: "作物名を追加", width: "100%", placeholder: "例:キャベツ", value: crop, onChange: (t) => setCrop(t), onKeyDown: (e) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) addCrop();
  } }), React.createElement(AX.Button, { label: "追加", isDisabled: !crop.trim(), onClick: addCrop })), p.crops.length === 0 ? note("まだ作物がありません。よく使う作物を登録しておくと、圃場登録で選べます。") : React.createElement("ul", { className: "ax-chips" }, p.crops.map((c) => React.createElement("li", { key: c }, React.createElement("span", null, c), React.createElement("button", { type: "button", "aria-label": c + "を削除", onClick: () => ask("「" + c + "」を削除しますか?", "作物の候補から消えます。登録済みの圃場の作物名は変わりません。", "削除する", () => p.deleteCrop(c)) }, React.createElement(AxIcon, { n: "close" }))))))), adv && fold("tank", "散布タンク", p.tankCapacityL ? p.tankCapacityL + " L" : "未設定", () => React.createElement(React.Fragment, null, React.createElement(AxNumber, { label: "タンク容量(L)", placeholder: "200", value: p.tankCapacityL, onChange: p.setTankCapacityL }), note(N.tank))), adv && fold("season", "農薬の使用回数", "作期の開始日 " + p.seasonStart, () => React.createElement(React.Fragment, null, React.createElement("label", { className: "ax-field" }, React.createElement("span", null, "作期の開始日"), React.createElement("input", { type: "date", className: "num", value: p.seasonStart, onChange: (e) => {
    if (e.target.value) p.setSeasonStart(e.target.value);
  } })), note(N.season))), fold("chemdb", "農薬データ", p.chemDbBusy ? "取り込み中… " + (p.chemDbProgress || "") : chemDbStatus, () => React.createElement(React.Fragment, null, React.createElement("p", null, "この端末の状態: ", React.createElement("b", { className: "num" }, chemDbStatus)), React.createElement(AX.Button, { width: "100%", label: p.chemDbBusy ? "取り込み中… " + (p.chemDbProgress || "") : "農薬データを取り込む", isDisabled: p.chemDbBusy, onClick: () => p.importChemDb() }), React.createElement(AX.Button, { variant: "destructive", width: "100%", label: "取り込んだデータを削除", isDisabled: p.chemDbBusy || !p.chemDbInfo, onClick: () => ask("農薬データを削除しますか?", SETTINGS_ASK.chemdb, "削除する", () => p.deleteChemDb({ asked: true })) }), note(N.chemdb), note(N.source))), gone.length > 0 && fold("excluded", "この端末で外した圃場(" + gone.length + "件)", null, () => React.createElement(React.Fragment, null, note(N.excluded), React.createElement(AX.Button, { width: "100%", label: "すべて一覧に戻す", onClick: () => ask("外した圃場をすべて戻しますか?", "外した" + gone.length + "件を、すべてこの端末の一覧へ戻します。", "一覧に戻す", () => p.setExcluded([])) }), React.createElement("ul", { className: "ax-list" }, gone.map((id) => {
    // 外したあとで別の端末が圃場を消すと、名前が引けない。その場合もIDを出し、戻せるようにする
    const f = (p.fieldsAll || []).find((x) => String(x.id) === id);
    return React.createElement("li", { key: id }, React.createElement("span", null, React.createElement("b", null, f ? f.name : "(共有データにありません) ID:" + id)), React.createElement("button", { type: "button", className: "ax-add", "aria-label": (f ? f.name : id) + "を戻す", onClick: (e) => {
      if (!isDoubleTap(e)) p.setExcluded(toggleExcluded(p.excluded, [id], false));
    } }, "戻す"));
  })))))), group("地図", fold("map", "地図タブの設定", p.mapEngine === "google" ? "Google マップ" + (p.gmapKey ? "" : "(APIキー未設定)") : "無料地図(Leaflet)", () => React.createElement(React.Fragment, null, React.createElement("div", { className: "ax-field" }, React.createElement("span", null, "既定の地図エンジン"), React.createElement(AX.SegmentedControl, { label: "既定の地図エンジン", layout: "fill", value: p.mapEngine, onChange: p.setMapEngine }, React.createElement(AX.SegmentedControlItem, { value: "leaflet", label: "無料地図" }), React.createElement(AX.SegmentedControlItem, { value: "google", label: "Google" }))), React.createElement("div", { className: "ax-part" }, React.createElement("h3", null, "Google Maps APIキー ", saved(p.gmapKey, p.gmapKeyInput)), React.createElement("label", { className: "ax-field" }, React.createElement("span", null, "APIキー"), React.createElement("input", { type: showKey ? "text" : "password", className: "ax-key", placeholder: "AIzaSy...", autoCapitalize: "off", autoCorrect: "off", autoComplete: "off", spellCheck: false, value: p.gmapKeyInput, onChange: (e) => p.setGmapKeyInput(e.target.value) })), React.createElement("div", { className: "ax-two" }, React.createElement(AX.Button, { width: "100%", label: showKey ? "キーを隠す" : "キーを表示", onClick: () => setShowKey(!showKey) }), React.createElement(AX.Button, { width: "100%", label: "キーを保存", onClick: () => p.saveGmapKey(p.gmapKeyInput) })), note(N.map)), React.createElement("div", { className: "ax-part" }, React.createElement("h3", null, "マップID ", saved(p.gmapId, p.gmapIdInput)), React.createElement("label", { className: "ax-field" }, React.createElement("span", null, "マップID(任意・地図を指で回したいとき)"), React.createElement("input", { type: "text", className: "ax-key", placeholder: "例: 8f3a1b2c4d5e6f70", autoCapitalize: "off", autoCorrect: "off", autoComplete: "off", spellCheck: false, value: p.gmapIdInput, onChange: (e) => p.setGmapIdInput(e.target.value) })), React.createElement(AX.Button, { width: "100%", label: "マップIDを保存", onClick: () => p.saveGmapId(p.gmapIdInput) }), note(N.mapid))))), group("その他", React.createElement(React.Fragment, null, fold("update", "アプリの更新", "この端末のバージョン " + APP_VERSION, () => React.createElement(React.Fragment, null, React.createElement("p", null, "この端末のバージョン ", React.createElement("b", { className: "num" }, APP_VERSION)), React.createElement("div", { className: "ax-diff" }, progressDiffLine()), React.createElement(AX.Button, { width: "100%", label: "最新版に更新する", onClick: () => ask("最新版に更新しますか?", SETTINGS_ASK.update, "更新する", () => p.forceUpdate({ asked: true })) }), note(N.update))), adv && fold("data", "データ管理", "端末を手放す前に", () => React.createElement(React.Fragment, null, React.createElement(AX.Button, { variant: "destructive", width: "100%", label: "この端末のデータをすべて消去", onClick: () => setErasing(true) }), note(N.erase))), fold("guide", "使い方ガイド", null, () => APP_GUIDE.map((g) => React.createElement("div", { key: g.title, className: "ax-guide" }, React.createElement("h3", null, g.title), React.createElement("p", null, g.desc)))), fold("history", "バージョン履歴", APP_HISTORY.length + "件", () => React.createElement("div", null, APP_HISTORY.map((h) => {
    const isOpen = openVer[h.ver] != null ? openVer[h.ver] : !!h.isNew;
    return React.createElement("div", { key: h.ver }, React.createElement("button", { type: "button", className: "ax-line", "aria-expanded": isOpen, onClick: () => setOpenVer({ ...openVer, [h.ver]: !isOpen }) }, React.createElement("span", null, React.createElement("b", { className: "num" }, h.ver, h.isNew && " (New)"), React.createElement("span", { className: "ax-sub num" }, h.date)), React.createElement("span", { className: "ax-chev" }, React.createElement(AxIcon, { n: "chevronDown" }))), isOpen && React.createElement("ul", { className: "ax-ul" }, h.notes.map((x, i) => React.createElement("li", { key: i }, x))));
  }))))), React.createElement(AX.Button, { width: "100%", label: adv ? "詳しい設定を隠す" : "詳しい設定を表示", onClick: () => setAdv(!adv) }), React.createElement("p", { className: "ax-sub ax-center" }, adv ? "送り直し・接続テストなどの普段使わない設定も出しています" : "送り直し・タンク・使用回数・全消去などは、ここを押すと出ます"));
}

// ───── 圃場登録・圃場一覧(v9.68) ─────
const AxField = ({ label, list, options, value, onChange }) => React.createElement("label", { className: "ax-field" }, React.createElement("span", null, label), React.createElement("input", { list, value, onChange: (e) => onChange(e.target.value) }), React.createElement("datalist", { id: list }, (options || []).map((c) => React.createElement("option", { key: c, value: c }))));
const AX_MAP_ICONS = {
  loc: ["M12 2v4M12 18v4M2 12h4M18 12h4", "M12 6a6 6 0 1 0 0 12a6 6 0 1 0 0-12"],
  full: ["M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"],
  unfull: ["M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"],
  photo: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4"],
  map: ["M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z", "M9 4v14M15 6v14"],
  turn: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18", "M15.5 8.5l-2 5-5 2 2-5z"]
};
const AxMapButton = ({ icon, text, say, on, onClick }) => React.createElement("button", { type: "button", "aria-label": say, "aria-pressed": on, onClick }, React.createElement("svg", { width: "22", height: "22", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, AX_MAP_ICONS[icon].map((d) => React.createElement("path", { key: d, d }))), React.createElement("span", null, text));
function AxMapNoKey({ p }) {
  const AX = window.Astryx;
  return React.createElement(AxShell, { className: "ax" }, React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("h2", null, "圃場マップ"), React.createElement("p", null, "Google マップを使うにはAPIキーの設定が必要です。設定タブの「地図タブの設定」で「Google Maps APIキー」を入力してください。"), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "設定を開く", onClick: () => p.setTab("settings") }))));
}

// 地図の上側。切り替え、住所の検索、地図を読み込めないときの案内
function AxMapTop({ v }) {
  const AX = window.Astryx;
  const { p, listOnly, status } = v;
  const a = useAddressSearch({ flash: p.flash, onFound: v.onFound });
  return React.createElement(AxShell, { className: "ax ax-maptop" }, React.createElement(AX.SegmentedControl, { label: "表示の切り替え", layout: "fill", value: listOnly ? "list" : "map", onChange: (x) => v.setListOnly(x === "list") }, React.createElement(AX.SegmentedControlItem, { value: "map", label: "地図" }), React.createElement(AX.SegmentedControlItem, { value: "list", label: "圃場一覧" })), !listOnly && status === "ready" && React.createElement("form", { className: "ax-row end", onSubmit: (e) => {
    e.preventDefault();
    a.search();
  } }, React.createElement(AX.TextInput, { label: "住所・地名で地図を動かす", width: "100%", value: a.q, onChange: (t) => a.setQ(t) }), React.createElement(AX.Button, { type: "submit", label: a.busy ? "検索中" : "移動", isDisabled: a.busy || !a.q.trim() })), !listOnly && status === "loading" && React.createElement("p", { role: "status" }, "Google マップを読み込んでいます…"), !listOnly && status === "nolib" && React.createElement("p", { role: "alert", className: "ax-note" }, "地図ライブラリを読み込めませんでした。オンラインで開き直してください。"), !listOnly && status === "error" && React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack", role: "alert" }, React.createElement("h2", null, "Google マップを読み込めませんでした"), React.createElement("p", null, "Google の地図は開くたびに通信が必要で、電波の弱い場所では失敗します。電波のある場所で「再読み込み」を押すか、電波がないところでは無料地図をご利用ください。"), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "再読み込み", onClick: v.retryLoad }), React.createElement(AX.Button, { width: "100%", label: "設定を開く", onClick: () => p.setTab("settings") }))));
}

// 囲んでいるときの判定と操作。地図の下に出すときと、全画面のときで同じものを使う
function useAxDraw(v) {
  const [node, ask] = useAxAsk();
  const { p, drawPts, addMode, delMode } = v;
  const n = drawPts.length, isEdit = v.editingFieldId != null;
  const mode = delMode ? "del" : addMode ? "add" : "move";
  const setMode = (m) => {
    if (m === mode) return;
    if (m === "del") return v.changeDelMode(true);
    if (delMode) v.changeDelMode(false);
    v.changeAddMode(m === "add");
  };
  const f = isEdit && (p.fieldsAll || p.fields).find((x) => x.id === v.editingFieldId);
  const typed = f ? v.newName !== (f.name || "") || v.newCrop !== (f.crop || "") || v.newZone !== (f.area || "") : !!(v.newName || v.newCrop || v.newZone);
  const dirty = typed || (isEdit ? v.histLen > 0 : n > 0);
  const cancel = () => dirty ? ask(isEdit ? "編集をやめますか?" : "囲むのをやめますか?", isEdit ? "直した内容は保存されません。元の圃場の形と名前に戻ります。" : "打った" + n + "点と、入れた名前は消えます。登録済みの圃場は変わりません。", isEdit ? "編集をやめる" : "囲むのをやめる", v.cancelDraw, "続ける") : v.cancelDraw();
  const clear = () => ask("打った角をすべて消しますか?", "最初から囲み直します。「1つ戻す」でも戻せません。", "すべて消す", () => {
    v.resetDrawState();
    v.changeAddMode(true);
  });
  // 「動かす」「消す」のままだと、地図をタップしても打てない
  return { node, n, isEdit, mode, setMode, cancel, clear, title: isEdit ? "「" + (v.newName || "この圃場") + "」を編集" : "圃場を囲む" };
}

// 交差の知らせと面積は、角を動かしている間は React を通さず直接書き換える(useLiveAreaReadout)。
// そのため、出さないときも要素は置いておく
const AxDrawArea = ({ v, n }) => React.createElement("p", { className: "ax-total num" }, "面積 ", React.createElement("b", { ref: v.areaRef }, fmt(v.drawCrossed ? 0 : v.drawArea, 2)), " a ", React.createElement("span", { className: "ax-sub" }, "角 ", n, "点"));
const AxDrawWarn = ({ v, short }) => React.createElement("div", { ref: v.warnRef, role: "alert", className: "ax-cross", style: { display: v.drawCrossed ? "" : "none" } }, React.createElement("p", null, short ? "線が交差しています。このままでは登録できません。" : "線が交差しています。このままでは面積を正しく計算できないため登録できません。角を動かして直すか、下のボタンを押してください。"), React.createElement("button", { type: "button", className: "ax-use", onClick: v.fixTwist }, React.createElement("b", null, "角の並び順を直す")));
const AxDrawTools = ({ v, d }) => {
  const AX = window.Astryx;
  return React.createElement(React.Fragment, null, React.createElement(AX.SegmentedControl, { label: "地図の角を", layout: "fill", value: d.mode, onChange: d.setMode }, React.createElement(AX.SegmentedControlItem, { value: "add", label: "足す" }), React.createElement(AX.SegmentedControlItem, { value: "move", label: "動かす" }), React.createElement(AX.SegmentedControlItem, { value: "del", label: "消す" })), React.createElement("div", { className: "ax-two" }, React.createElement(AX.Button, { width: "100%", label: "1つ戻す", isDisabled: v.histLen === 0, onClick: v.undoPt }), React.createElement(AX.Button, { width: "100%", label: "打ち直す", isDisabled: d.n === 0, onClick: d.clear })));
};
function AxDrawForm({ v, d, onSave }) {
  const AX = window.Astryx;
  const p = v.p, named = !!v.newName.trim();
  return React.createElement(React.Fragment, null, React.createElement(AX.TextInput, { label: "圃場名(必須)", width: "100%", value: v.newName, onChange: (t) => v.setNewName(t) }), React.createElement(AxField, { label: "作物(任意)", list: "ax-map-crops", options: p.crops, value: v.newCrop, onChange: v.setNewCrop }), React.createElement(AxField, { label: "地区(任意)", list: "ax-map-areas", options: p.areas, value: v.newZone, onChange: v.setNewZone }), (d.n < 3 || !named) && React.createElement("p", { className: "ax-sub num" }, d.n < 3 ? "あと" + (3 - d.n) + "点打つと登録できます。" : "圃場名を入れると登録できます。"), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: v.drawCrossed ? "線の交差を直してください" : (d.isEdit ? "この圃場を保存" : "この圃場を登録") + "(" + fmt(v.drawArea, 2) + " a)", isDisabled: d.n < 3 || !named || v.drawCrossed, onClick: onSave }));
}

// 地図に重ねる操作。右上のボタンと、下端の「圃場を囲む」。全画面で囲むときは下に操作を出す
function AxMapOver({ v }) {
  const AX = window.Astryx;
  const { p, fullMap, drawing } = v;
  const d = useAxDraw(v);
  const [naming, setNaming] = useState(false);
  if (!v.ready) return null;
  return React.createElement(React.Fragment, null, React.createElement("div", { className: "axm-side" }, React.createElement(AxMapButton, { icon: "loc", text: "現在地", on: v.gpsOn, onClick: v.toggleGps }), React.createElement(AxMapButton, { icon: v.photo ? "map" : "photo", text: v.photo ? "地図" : "写真", say: v.photo ? "地図表示に替える" : "衛星写真に替える", onClick: v.toggleTile }), React.createElement(AxMapButton, { icon: fullMap ? "unfull" : "full", text: fullMap ? "戻す" : "全画面", say: fullMap ? "全画面をやめる" : "地図を全画面で見る", onClick: () => v.setFullMap(!fullMap) }), p.mapEngine === "google" && p.gmapId && !fullMap && !drawing && React.createElement(AxMapButton, { icon: "turn", text: p.mapVector ? "回転優先" : "地名優先", say: p.mapVector ? "いまは回転優先。地名優先に替える" : "いまは地名優先。回転優先に替える", onClick: () => {
    p.setMapVector(!p.mapVector);
    p.flash(p.mapVector ? "地名優先にしました。地名が必ず出ますが、地図は回せません" : "回転優先にしました。指で回せますが、地名はGoogle Cloudの設定次第です");
  } })), !drawing && React.createElement("div", { className: "axm-main" }, React.createElement(AxShell, { className: "ax" }, fullMap && React.createElement("p", { className: "axm-hint" }, "圃場をタップすると形を直せます"), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "圃場を囲む", onClick: () => {
    swallowSecondTap();
    v.startDraw();
  } }))), drawing && fullMap && React.createElement("div", { className: "axm-draw" }, React.createElement(AxShell, { className: "ax" }, d.node, React.createElement(AxDrawWarn, { v, short: true }), React.createElement("div", { className: "ax-row between" }, React.createElement(AxDrawArea, { v, n: d.n }), React.createElement("button", { type: "button", className: "ax-text end", onClick: d.cancel }, "やめる")), React.createElement(AxDrawTools, { v, d }), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: d.isEdit ? "名前を確かめて保存へ" : "名前を入れて登録へ", isDisabled: d.n < 3 || v.drawCrossed, onClick: () => {
    swallowSecondTap();
    setNaming(true);
  } }), React.createElement(AX.BottomSheet, { isOpen: naming, onOpenChange: setNaming, label: d.isEdit ? "圃場を保存" : "圃場を登録", height: "hug" }, React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, d.isEdit ? "圃場を保存" : "圃場を登録"), React.createElement("p", { className: "ax-sub num" }, "角 ", d.n, "点 ・ 面積 ", fmt(v.drawArea, 2), " a"), React.createElement(AxDrawForm, { v, d, onSave: () => {
    swallowSecondTap();
    setNaming(false);
    v.saveDraw();
  } }), React.createElement(AX.Button, { width: "100%", label: "地図に戻る", onClick: () => {
    swallowSecondTap();
    setNaming(false);
  } }))))));
}

// 地図の下に出す、囲んでいるときの欄(全画面でないとき)
function AxMapForm({ v }) {
  const AX = window.Astryx;
  const d = useAxDraw(v);
  if (!v.drawing || v.listOnly || v.fullMap) return null;
  return React.createElement(AxShell, { className: "ax axm-form" }, d.node, React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, React.createElement("div", { className: "ax-row between" }, React.createElement("h2", null, d.title), React.createElement("button", { type: "button", className: "ax-text end", onClick: d.cancel }, "やめる")), d.isEdit && React.createElement("p", { className: "ax-sub" }, "「この圃場を保存」を押すまで、元の圃場は変わりません。"), React.createElement(AxDrawArea, { v, n: d.n }), React.createElement(AxDrawWarn, { v }), React.createElement("p", { className: "ax-sub" }, d.mode === "add" ? "地図をタップして、圃場の角を順に打ちます(3点以上)。打った角はドラッグで動かせます。" : d.mode === "del" ? "消したい角をタップします。" : "角をドラッグして動かします。地図をタップしても角は増えません。", d.mode !== "del" && d.n > 1 && "角と角の間の小さな丸をドラッグすると、途中に角を足せます(触れただけでは増えません)。"), React.createElement(AxDrawTools, { v, d }), React.createElement(AxDrawForm, { v, d, onSave: () => {
    swallowSecondTap();
    v.saveDraw();
  } }))));
}

// 圃場一覧。行を押すと、その圃場の操作が下から出る
function AxFieldList({ v }) {
  const AX = window.Astryx;
  const { p, sel, setSel, mf, setMf, renumber, setRenumber } = v;
  const [askNode, ask] = useAxAsk();
  const [picking, setPicking] = useState(false);
  const [row, setRow] = useState(null);
  const [zone, setZone] = useState(null);
  const live = useRef(v);
  // 確認を待つ間に取り込みが走っても、その時点の圃場に対して実行する
  live.current = v;
  const shut = () => {
    swallowSecondTap();
    setRow(null);
    setZone(null);
    v.closeEdit();
  };
  const sizeOf = (a) => parseFloat(a) ? dispArea(a, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : "面積未定";
  const f = row != null && p.fields.find((x) => x.id === row);
  const z = zone && v.fieldGroups.find((g) => g.name === zone);
  const hiddenAll = (g) => g.items.every((x) => v.isHidden(x.id));
  const askOut = (what, ids) => ask(what + "をこの端末の一覧から外しますか?", "共有データと他の端末は変わりません。\n設定タブからいつでも戻せます。", "外す", () => {
    live.current.excludeIds(ids);
    setPicking(false);
    setRow(null);
    setZone(null);
  });
  return React.createElement(AxShell, { className: "ax" }, askNode, React.createElement(AX.BottomSheet, { isOpen: !!f, onOpenChange: (o) => {
    if (o) return;
    if (v.editField) {
      swallowSecondTap();
      v.closeEdit();
    } else shut();
  }, label: "圃場の操作", height: "hug" }, f && (v.editField ? React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, "圃場を編集"), React.createElement(AX.TextInput, { label: "圃場名(必須)", width: "100%", value: mf.name, onChange: (x) => setMf({ ...mf, name: x }) }), React.createElement(AxField, { label: "作物(任意)", list: "ax-list-crops", options: p.crops, value: mf.crop, onChange: (x) => setMf({ ...mf, crop: x }) }), React.createElement(AxNumber, { label: "面積(a)", value: mf.areaA, onChange: (x) => setMf({ ...mf, areaA: x }) }), React.createElement(AxField, { label: "地区(任意)", list: "ax-list-areas", options: p.areas, value: mf.area, onChange: (x) => setMf({ ...mf, area: x }) }), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "保存", isDisabled: !mf.name.trim(), onClick: () => {
    v.saveEdit();
    swallowSecondTap();
    setRow(null);
  } }), React.createElement(AX.Button, { width: "100%", label: "やめる", onClick: () => {
    swallowSecondTap();
    v.closeEdit();
  } })) : React.createElement("div", { className: "ax-sheet" }, React.createElement("div", null, React.createElement("h2", null, f.name), React.createElement("p", { className: "ax-sub num" }, [f.crop || "作物未設定", sizeOf(f.areaA), f.area || "未分類"].join(" ・ "))), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "地図で見る", isDisabled: !v.hasPoly(f), onClick: () => {
    shut();
    p.onFocus(f);
  } }), !v.hasPoly(f) && React.createElement("p", { className: "ax-note" }, "位置が未登録です。地図で囲むと、進捗地図にも出るようになります。"), React.createElement(AX.Button, { width: "100%", label: "名前・作物・面積・地区を編集", onClick: () => {
    swallowSecondTap();
    v.startEdit(f);
  } }), v.hasPoly(f) && React.createElement(AX.Button, { width: "100%", label: v.isHidden(f.id) ? "地図に出す" : "地図から隠す", onClick: () => {
    v.toggleHidden(f.id);
    shut();
  } }), React.createElement(AX.Button, { width: "100%", label: "この端末の一覧から外す", onClick: () => askOut("「" + f.name + "」", [f.id]) }), React.createElement(AX.Button, { variant: "destructive", width: "100%", label: "圃場を削除", onClick: () => ask("圃場「" + f.name + "」を削除しますか?", "同じチームの端末からも消えます。\n過去の記録は残ります。", "削除する", () => {
    live.current.p.deleteField(f.id);
    setRow(null);
  }) })))), React.createElement(AX.BottomSheet, { isOpen: !!z && !renumber, onOpenChange: (o) => {
    if (!o) shut();
  }, label: "地区の操作", height: "hug" }, z && React.createElement("div", { className: "ax-sheet" }, React.createElement("h2", null, z.name, React.createElement("span", { className: "ax-sub num" }, " ", z.items.length, "圃場")), React.createElement(AX.Button, { width: "100%", label: "圃場名を連番で付け直す", onClick: () => {
    swallowSecondTap();
    v.openRenumber(z);
  } }), React.createElement(AX.Button, { width: "100%", label: hiddenAll(z) ? "地区をまとめて地図に出す" : "地区をまとめて地図から隠す", onClick: () => {
    v.setZoneVisible(z.items, hiddenAll(z));
    shut();
  } }), React.createElement(AX.Button, { width: "100%", label: "地区をこの端末から外す", onClick: () => askOut("地区「" + z.name + "」の" + z.items.length + "圃場", z.items.map((x) => x.id)) }), React.createElement("p", { className: "ax-sub" }, "地図から隠すのは、アプリを開いている間だけです。"))), React.createElement(AX.BottomSheet, { isOpen: !!renumber, onOpenChange: (o) => {
    if (!o) {
      swallowSecondTap();
      setRenumber(null);
      setZone(null);
    }
  }, label: "連番で名前を付け直す", height: "hug" }, renumber && React.createElement("div", { className: "ax-sheet" }, React.createElement("div", null, React.createElement("h2", null, "連番で名前を付け直す"), React.createElement("p", { className: "ax-sub num" }, "地区「", renumber.zone, "」の ", renumber.items.length, "圃場")), React.createElement("div", { className: "ax-two" }, React.createElement(AX.TextInput, { label: "名前の頭", width: "100%", value: renumber.prefix, onChange: (x) => setRenumber({ ...renumber, prefix: x }) }), React.createElement(AxNumber, { label: "開始番号", value: renumber.start, onChange: (x) => setRenumber({ ...renumber, start: x }) })), React.createElement("label", { className: "ax-check" }, React.createElement("input", { type: "checkbox", checked: renumber.byNumber, onChange: (e) => setRenumber({ ...renumber, byNumber: e.target.checked }) }), React.createElement("span", null, "今の名前に入っている番号の順に並べてから振る")), React.createElement("p", { className: "ax-sub" }, "丸数字(①)も普通の数字として読みます。番号が入っていない名前は末尾に回ります。付け直すのは名前だけで、囲んだ形・面積・作物・作業の記録はそのままです。"), React.createElement("ul", { className: "ax-list low num" }, v.preview.slice(0, 60).map((x) => React.createElement("li", { key: x.id }, React.createElement("span", null, x.before), React.createElement("b", null, "→ ", x.name))), v.preview.length > 60 && React.createElement("li", null, "他 ", v.preview.length - 60, "件")), React.createElement(AX.Button, { variant: "primary", size: "lg", width: "100%", label: "この内容で付け直す", onClick: () => v.runRenumber({ ask: (pairs, changed) => ask("「" + renumber.zone + "」の" + pairs.length + "圃場の名前を付け直しますか?", changed.length + "件が変わります(例: " + changed[0].before + " → " + changed[0].name + ")。\n同じチームの端末にも反映されます。この操作は戻せません。", "付け直す", () => {
    live.current.p.renameFields(pairs.map((x) => ({ id: x.id, name: x.name })));
    setRenumber(null);
    setZone(null);
  }) }) }), React.createElement(AX.Button, { width: "100%", label: "やめる", onClick: () => {
    swallowSecondTap();
    setRenumber(null);
    setZone(null);
  } }))), React.createElement(AX.Card, { padding: 4 }, React.createElement("div", { className: "ax-stack" }, p.fields.length > 4 && React.createElement(AX.TextInput, { label: "圃場名・作物・地区で探す", type: "search", width: "100%", value: v.fq, onChange: (t) => v.setFq(t) }), React.createElement("div", { className: "ax-row between" }, React.createElement("h2", { className: "num" }, "登録済み圃場 ", v.fq.trim() ? v.fieldList.length + "件(全" + p.fields.length + "件)" : p.fields.length + "件"), p.fields.length > 0 && React.createElement("button", { type: "button", className: "ax-text end", onClick: () => {
    setPicking(!picking);
    setSel(new Set());
  } }, picking ? "選ぶのをやめる" : "まとめて選ぶ")), picking && (sel.size > 0 ? React.createElement(AX.Button, { width: "100%", label: "選んだ" + sel.size + "圃場をこの端末から外す", onClick: () => askOut("選んだ" + sel.size + "圃場", Array.from(sel)) }) : React.createElement("p", { className: "ax-sub" }, "この端末の一覧から外す圃場を選びます。")))), v.dupGroups.length > 0 && React.createElement(AX.Card, { padding: 0 }, React.createElement(AxFold, { open: v.dupOpen, onToggle: () => v.setDupOpen(!v.dupOpen), title: "二重に登録されている疑い " + v.dupGroups.length + "組", sub: "同じ圃場かどうか確かめてください" }, React.createElement("p", { className: "ax-sub" }, "同じ田んぼを別の端末がそれぞれ登録すると、別の圃場として扱われます。作業も防除記録も別の行になり、同じ圃場名が2行並びます。どちらを残すかは人が決めることなので、ここでは知らせるだけです。"), v.dupGroups.map((g, i) => React.createElement("div", { key: i }, React.createElement("h3", null, g.why === "name" ? "名前が同じ" : "近くにあって広さも同じ", "(", g.fields.length, "件)"), React.createElement("ul", { className: "ax-list all" }, g.fields.map((x) => React.createElement("li", { key: x.id }, React.createElement("span", null, React.createElement("b", null, x.name || "(名前なし)"), React.createElement("span", { className: "ax-sub num" }, x.areaA ? sizeOf(x.areaA) : "面積なし", " ・ ", v.hasPoly(x) ? "位置あり" : "位置なし", " ・ 作業 ", v.dupWorkCount(x.id), "件")), p.fields.some((y) => y.id === x.id) && React.createElement("button", { type: "button", className: "ax-add", "aria-label": x.name + "を開く", onClick: () => {
    swallowSecondTap();
    setRow(x.id);
  } }, "開く")))))))), v.fieldGroups.length === 0 ? React.createElement("p", { className: "ax-pad ax-sub" }, p.fields.length > 0 ? "合う圃場がありません。" : "まだ圃場が登録されていません。上の「地図」に切り替えて「圃場を囲む」から登録してください。") : React.createElement(AX.Card, { padding: 0 }, v.fieldGroups.map((g) => React.createElement(AxFold, { key: g.name, open: v.isOpen(g.name), onToggle: () => v.toggleZone(g.name), title: g.name, sub: g.items.length + "圃場 ・ " + sizeOf(g.items.reduce((t, x) => t + (parseFloat(x.areaA) || 0), 0)) }, React.createElement("div", null, g.items.map((x) => {
    const body = React.createElement("span", null, React.createElement("b", null, x.name), React.createElement("span", { className: "ax-sub num" }, [x.crop || "作物未設定", sizeOf(x.areaA), !v.hasPoly(x) ? "位置未登録" : v.isHidden(x.id) ? "地図で非表示" : ""].filter(Boolean).join(" ・ ")));
    return picking ? React.createElement("label", { key: x.id, className: "ax-line pick" }, body, React.createElement("input", { type: "checkbox", checked: v.selHas(x.id), onChange: () => v.selToggle(x.id) })) : React.createElement("button", { key: x.id, type: "button", className: "ax-line", onClick: () => {
      swallowSecondTap();
      setRow(x.id);
    } }, body, React.createElement("span", { className: "ax-go" }, React.createElement(AxIcon, { n: "chevronDown" })));
  })), React.createElement(AX.Button, { width: "100%", label: "この地区をまとめて操作", onClick: () => {
    swallowSecondTap();
    setZone(g.name);
  } })))));
}

// ═══════════════════ 防除記録タブ(v9.48) ═══════════════════
// 散布済の記録を、期間・圃場・薬剤で絞り込んで見る。
// 圃場を1つ選ぶと、その圃場の散布履歴と薬剤ごとの使用回数(上限つき)が見える。
// 絞り込んだ結果をそのまま CSV と印刷に出す。
// データは端末内の作業(共有で受け取った他端末の記録を含む)なので、圏外でも見られる。
const RECORD_PAGE = 100; // 一度に描く件数。シーズン全部を一気に描くと重い
// 防除記録タブ。絞り込み・集計は useRecordsTab、画面は新(AxRecordsTab)と旧(RecordsTabOld)のどちらか(v9.66)
function RecordsTab(p) {
  return pickUi(React.createElement(AxRecordsTab, p), React.createElement(RecordsTabOld, p));
}
function useRecordsTab(p) {
  const [period, setPeriod] = useState("season");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [field, setField] = useState("");
  const [chem, setChem] = useState("");
  const [shown, setShown] = useState(RECORD_PAGE);
  // 見るチーム(v9.51)。空ならこの端末の記録。別のチームは読み込んで表示するだけで、端末には保存しない
  const [team, setTeam] = useState("");
  const [teamInput, setTeamInput] = useState("");
  const [teamList, setTeamList] = useState(() => load(RECORD_TEAMS_KEY, []));
  const [remote, setRemote] = useState({
    team: "",
    works: [],
    loading: false,
    error: "",
    at: ""
  });
  // 続けて別のチームを選んだとき、先に頼んだ方の返事が後から届いても、
  // 今のチームの記録として出さない。最後に頼んだものだけを受ける(v9.66)
  const askNo = useRef(0);
  const openTeam = async code => {
    const no = ++askNo.current;
    const t = String(code || "").trim();
    // 圃場の絞り込みはチームごとに違うので外す
    setField("");
    if (!t || t === p.teamCode) {
      setTeam("");
      return;
    }
    setTeam(t);
    setRemote({
      team: t,
      works: [],
      loading: true,
      error: "",
      at: ""
    });
    const r = await p.loadTeamRecords(t);
    if (no !== askNo.current) return;
    if (r.error) {
      setRemote({
        team: t,
        works: [],
        loading: false,
        error: r.error,
        at: ""
      });
      return;
    }
    setRemote({
      team: t,
      works: r.works,
      loading: false,
      error: "",
      at: new Date().toTimeString().slice(0, 5)
    });
    const next = rememberRecordTeam(teamList, t);
    setTeamList(next);
    save(RECORD_TEAMS_KEY, next);
  };
  const isRemote = !!team && team !== "__new";
  // 「別のチームコードを入れる…」を選んだだけのときは、この端末の記録が出ている
  const teamName = isRemote ? team : "";
  useEffect(() => setField(""), [team]);
  const works = isRemote ? remote.works : p.works;
  // 別のチームの圃場はこの端末に無い。圃場IDが偶然手元の圃場と同じでも取り違えないよう、
  // 作業に付いている圃場名・作物・面積(送ったときの写し)だけを使う
  const resolve = React.useMemo(() => isRemote ? w => w.snapshot || {
    name: "(不明)",
    crop: "",
    areaA: ""
  } : p.resolveWork, [isRemote, p.resolveWork]);
  const range = period === "season" ? {
    from: p.seasonStart || "",
    to: ""
  } : period === "month" ? {
    from: today().slice(0, 8) + "01",
    to: ""
  } : period === "custom" ? {
    from,
    to
  } : {
    from: "",
    to: ""
  };
  // 圃場の選択肢は、散布済の記録がある圃場だけ
  const fieldOptions = React.useMemo(() => {
    const m = new Map();
    works.forEach(w => {
      if (!w.reported) return;
      const f = resolve(w);
      const k = recordFieldKey(w, f);
      if (!m.has(k)) m.set(k, f.name || "(名前なし)");
    });
    return Array.from(m.entries()).sort((a, b) => a[1].localeCompare(b[1], "ja"));
  }, [works, resolve, p.fields]);
  const list = React.useMemo(() => filterRecords(works, resolve, {
    from: range.from,
    to: range.to,
    field,
    chem
  }), [works, resolve, p.fields, range.from, range.to, field, chem]);
  const sum = React.useMemo(() => summarizeRecords(list, resolve), [list, resolve]);
  // 条件が変わったら先頭から描き直す
  useEffect(() => setShown(RECORD_PAGE), [range.from, range.to, field, chem, team]);
  const fieldName = field ? (fieldOptions.find(o => o[0] === field) || [])[1] || "" : "";
  const limitOf = name => {
    const m = (p.chemMaster || []).find(x => normalizeChemName(x.name) === name);
    return m && parseFloat(m.maxUse) > 0 ? parseFloat(m.maxUse) : CHEM_LIMIT_DEFAULT;
  };
  const periodLabel = period === "season" ? "今シーズン(" + (p.seasonStart || "—") + "〜)" : period === "month" ? "今月" : period === "custom" ? (from || "最初") + " 〜 " + (to || "今日") : "全期間";
  const condText = ["チーム: " + (teamName || p.teamCode || "この端末"), periodLabel, fieldName && "圃場: " + fieldName, chem.trim() && "薬剤: " + chem.trim()].filter(Boolean).join(" ／ ");
  const exportCSV = () => {
    if (!list.length) return;
    downloadText(worksToCSV(list.slice().reverse(), resolve), "防除記録_" + (teamName ? teamName + "_" : "") + today() + ".csv");
    p.flash && p.flash("CSVを出力しました(" + list.length + "件)");
  };
  return {
    p,
    period,
    setPeriod,
    from,
    setFrom,
    to,
    setTo,
    field,
    setField,
    chem,
    setChem,
    shown,
    setShown,
    team,
    setTeam,
    teamInput,
    setTeamInput,
    teamList,
    remote,
    openTeam,
    isRemote,
    resolve,
    fieldOptions,
    list,
    sum,
    fieldName,
    limitOf,
    periodLabel,
    condText,
    exportCSV
  };
}
// 合計と薬剤ごとの量。以前の画面と、新旧の印刷で使う
function recordTotalsCard(v) {
  const {
    p,
    field,
    fieldName,
    period,
    condText,
    sum,
    limitOf
  } = v;
  return /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, field ? fieldName + " の散布履歴" : "合計"), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.cardLabel,
      display: "none"
    },
    className: "print-only"
  }, "防除記録 ", condText), /*#__PURE__*/React.createElement("div", {
    style: S.totalsBar,
    className: "num rec-totals"
  }, [[sum.count, "件", "散布回数"], [sum.fieldCount, "圃場", "圃場数"], [dispArea(sum.areaA, p.areaUnitKey), areaSuffix(p.areaUnitKey), "合計面積"], [dispVol(sum.sprayL, p.volUnitKey), volSuffix(p.volUnitKey), "散布量"]].map((t, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: S.totalsItem
  }, /*#__PURE__*/React.createElement("div", {
    style: S.totalsNum
  }, t[0], /*#__PURE__*/React.createElement("small", {
    style: S.totalsUnit
  }, " ", t[1])), /*#__PURE__*/React.createElement("div", {
    style: S.totalsLabel
  }, t[2])))), sum.chems.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      fontWeight: 700,
      color: "#66756a",
      marginBottom: 4
    }
  }, field ? "薬剤ごとの使用回数と使用量" : "薬剤ごとの使用量"), sum.chems.map(c => {
    // 使用回数の上限は1圃場あたりの決まりなので、圃場を選んだときだけ並べる
    const limit = field ? limitOf(c.name) : 0;
    const over = field && c.count >= limit;
    return /*#__PURE__*/React.createElement("div", {
      key: c.name + "@" + c.unit,
      style: {
        display: "flex",
        alignItems: "baseline",
        gap: 8,
        padding: "7px 0",
        borderTop: "1px solid #EEF2EA",
        fontSize: 15
      },
      className: "num"
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        flex: 1,
        minWidth: 0,
        fontWeight: 700,
        color: "#1C2B21",
        overflowWrap: "anywhere"
      }
    }, c.name), /*#__PURE__*/React.createElement("span", {
      style: {
        color: over ? "#C74E36" : "#66756a",
        fontWeight: over ? 800 : 600,
        whiteSpace: "nowrap"
      }
    }, c.count, "回", field ? " / 上限" + limit + "回" : ""), /*#__PURE__*/React.createElement("span", {
      style: {
        fontWeight: 700,
        whiteSpace: "nowrap",
        minWidth: 76,
        textAlign: "right"
      }
    }, fmtChemAmount(c.amount, c.unit)));
  }), field && period !== "season" && /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.memoLine,
      marginTop: 8
    },
    className: "no-print"
  }, "※ 使用回数の上限は作期ごとの決まりです。上限と比べるときは「今シーズン」で見てください。")));
}
// 記録の表。以前の画面、新しい画面の広い画面、新旧の印刷で使う
function recordTable(v, rows) {
  const {
    p,
    field,
    setField,
    resolve
  } = v;
  return /*#__PURE__*/React.createElement("div", {
    style: S.recTableWrap,
    className: "rec-table-wrap"
  }, /*#__PURE__*/React.createElement("table", {
    style: S.recTable,
    className: "num rec-table"
  }, /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", null, ["散布日", "圃場", "作物", "実績面積(" + areaSuffix(p.areaUnitKey) + ")", "薬剤(倍率)", "散布量(" + volSuffix(p.volUnitKey) + ")", "記録者", "備考"].map((h, i) => /*#__PURE__*/React.createElement("th", {
    key: i,
    style: {
      ...S.recTh,
      ...(i === 0 ? S.recStickyTh : {}),
      ...(i === 3 || i === 5 ? {
        textAlign: "right"
      } : {})
    }
  }, h)))), /*#__PURE__*/React.createElement("tbody", null, rows.map((w, ri) => {
    const f = resolve(w);
    const r = recordRow(w, f, p.recorder);
    const bg = ri % 2 ? "#F6F8F3" : "#fff";
    return /*#__PURE__*/React.createElement("tr", {
      key: w.id
    }, /*#__PURE__*/React.createElement("td", {
      "data-label": "散布日",
      style: {
        ...S.recTd,
        ...S.recStickyTd,
        background: bg,
        whiteSpace: "nowrap"
      }
    }, r.date), /*#__PURE__*/React.createElement("td", {
      "data-label": "圃場",
      style: {
        ...S.recTd,
        background: bg,
        whiteSpace: "nowrap"
      }
    }, /*#__PURE__*/React.createElement("button", {
      // 圃場名を押すと、その圃場の履歴に絞り込む
      onClick: e => setField(recordFieldKey(w, f), e),
      style: {
        border: "none",
        background: "transparent",
        padding: 0,
        cursor: "pointer",
        color: "#1C2B21",
        fontWeight: 700,
        fontSize: "inherit",
        textAlign: "left",
        textDecoration: field ? "none" : "underline dotted",
        whiteSpace: "normal",
        overflowWrap: "anywhere"
      },
      title: "この圃場の履歴を見る"
    }, r.field)), /*#__PURE__*/React.createElement("td", {
      "data-label": "作物",
      style: {
        ...S.recTd,
        background: bg,
        whiteSpace: "nowrap"
      }
    }, r.crop || null), /*#__PURE__*/React.createElement("td", {
      "data-label": "実績面積(" + areaSuffix(p.areaUnitKey) + ")",
      style: {
        ...S.recTd,
        background: bg,
        textAlign: "right",
        whiteSpace: "nowrap"
      }
    }, r.areaA !== "" ? dispArea(r.areaA, p.areaUnitKey) : ""), /*#__PURE__*/React.createElement("td", {
      "data-label": "薬剤(倍率)",
      style: {
        ...S.recTd,
        background: bg,
        minWidth: 150
      }
    }, r.chems.length ? r.chems.map((c, i) => /*#__PURE__*/React.createElement("div", {
      key: i,
      style: {
        whiteSpace: "nowrap"
      }
    }, c.name, c.ratio && /*#__PURE__*/React.createElement("span", {
      style: {
        color: "#66756a"
      }
    }, " ", c.ratio, "倍"))) : "—"), /*#__PURE__*/React.createElement("td", {
      "data-label": "散布量(" + volSuffix(p.volUnitKey) + ")",
      style: {
        ...S.recTd,
        background: bg,
        textAlign: "right",
        whiteSpace: "nowrap",
        fontWeight: 700
      }
    }, dispVol(r.sprayL, p.volUnitKey)), /*#__PURE__*/React.createElement("td", {
      "data-label": "記録者",
      style: {
        ...S.recTd,
        background: bg,
        whiteSpace: "nowrap"
      }
    }, r.by), /*#__PURE__*/React.createElement("td", {
      "data-label": "備考",
      style: {
        ...S.recTd,
        background: bg,
        minWidth: 120
      }
    }, r.memo || null));
  }))));
}
function RecordsTabOld(p) {
  const v = useRecordsTab(p);
  const {
    period,
    setPeriod,
    from,
    setFrom,
    to,
    setTo,
    field,
    setField,
    chem,
    setChem,
    shown,
    setShown,
    team,
    setTeam,
    teamInput,
    setTeamInput,
    teamList,
    remote,
    openTeam,
    isRemote,
    fieldOptions,
    list,
    exportCSV
  } = v;
  const inputStyle = {
    width: "100%",
    padding: "10px 12px",
    border: "1.5px solid #D8E0D2",
    borderRadius: 9,
    background: "#FAFBF8",
    color: "#1C2B21",
    boxSizing: "border-box"
  };
  const label = t => /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      fontWeight: 700,
      color: "#66756a",
      margin: "12px 0 6px"
    }
  }, t);
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("section", {
    style: S.card,
    className: "no-print"
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "絞り込み"), label("チーム"), /*#__PURE__*/React.createElement("select", {
    value: team,
    onChange: e => {
      if (e.target.value === "__new") {
        setTeam("__new");
        setTeamInput("");
        return;
      }
      openTeam(e.target.value);
    },
    style: inputStyle,
    "aria-label": "見るチーム"
  }, /*#__PURE__*/React.createElement("option", {
    value: ""
  }, "この端末の記録" + (p.teamCode ? "(" + p.teamCode + ")" : "")), (isRemote && teamList.indexOf(team) < 0 ? [team].concat(teamList) : teamList).filter(t => t !== p.teamCode).map(t => /*#__PURE__*/React.createElement("option", {
    key: t,
    value: t
  }, t)), /*#__PURE__*/React.createElement("option", {
    value: "__new"
  }, "別のチームコードを入れる…")), team === "__new" && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      marginTop: 8
    }
  }, /*#__PURE__*/React.createElement("input", {
    value: teamInput,
    onChange: e => setTeamInput(e.target.value),
    onKeyDown: e => {
      if (e.key === "Enter" && teamInput.trim()) openTeam(teamInput);
    },
    placeholder: "チームコード",
    autoCapitalize: "off",
    style: {
      ...inputStyle,
      flex: 1
    }
  }), /*#__PURE__*/React.createElement("button", {
    onClick: () => openTeam(teamInput),
    disabled: !teamInput.trim(),
    style: {
      ...S.smallPrimary,
      opacity: teamInput.trim() ? 1 : 0.4
    }
  }, "読み込む")), isRemote && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 8,
      marginTop: 8,
      fontSize: 13,
      color: remote.error ? "#9A3B26" : "#5b6b60"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      flex: 1
    }
  }, remote.loading ? "「" + team + "」の記録を読み込み中…" : remote.error ? "読み込めませんでした:" + remote.error : "「" + team + "」の記録 " + remote.works.length + " 件(" + remote.at + " 読込・見るだけで端末には保存しません)"), !remote.loading && /*#__PURE__*/React.createElement("button", {
    onClick: () => openTeam(team),
    style: S.smallSecondary
  }, "再読込")), label("期間"), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.segWrap,
      marginBottom: 0
    }
  }, [["season", "今シーズン"], ["month", "今月"], ["all", "全期間"], ["custom", "期間指定"]].map(o => /*#__PURE__*/React.createElement("button", {
    key: o[0],
    onClick: () => setPeriod(o[0]),
    style: {
      ...S.seg,
      fontSize: 14,
      padding: "10px 0",
      ...(period === o[0] ? S.segOn : {})
    }
  }, o[1]))), period === "custom" && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 8,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("input", {
    type: "date",
    value: from,
    onChange: e => setFrom(e.target.value),
    style: {
      ...S.dateInput,
      fontSize: 16
    },
    className: "num",
    "aria-label": "開始日"
  }), /*#__PURE__*/React.createElement("span", null, "〜"), /*#__PURE__*/React.createElement("input", {
    type: "date",
    value: to,
    onChange: e => setTo(e.target.value),
    style: {
      ...S.dateInput,
      fontSize: 16
    },
    className: "num",
    "aria-label": "終了日"
  })), label("圃場"), /*#__PURE__*/React.createElement("select", {
    value: field,
    onChange: e => setField(e.target.value),
    style: inputStyle
  }, /*#__PURE__*/React.createElement("option", {
    value: ""
  }, "すべての圃場"), fieldOptions.map(o => /*#__PURE__*/React.createElement("option", {
    key: o[0],
    value: o[0]
  }, o[1]))), label("薬剤名で探す"), /*#__PURE__*/React.createElement("input", {
    type: "search",
    value: chem,
    onChange: e => setChem(e.target.value),
    placeholder: "例: スタークル",
    style: inputStyle
  }), (field || chem || period !== "season") && /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      setPeriod("season");
      setField("");
      setChem("");
    },
    style: {
      ...S.smallSecondary,
      marginTop: 12
    }
  }, "条件をもとに戻す")), recordTotalsCard(v), /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
      gap: 8
    },
    className: "no-print"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.cardLabel,
      marginBottom: 0
    }
  }, "記録 ", list.length, "件"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: exportCSV,
    disabled: !list.length,
    style: {
      ...S.smallPrimary,
      opacity: list.length ? 1 : 0.4
    }
  }, "CSV"), /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      // 印刷では全件を出す。画面の「もっと見る」で止まっている分も含める
      setShown(list.length);
      setTimeout(() => window.print(), 50);
    },
    disabled: !list.length,
    style: {
      ...S.smallSecondary,
      opacity: list.length ? 1 : 0.4
    }
  }, "印刷"))), list.length === 0 && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, isRemote ? remote.loading ? "読み込み中…" : "この条件に合う記録はありません。" : p.works.some(w => w.reported) ? "この条件に合う記録はありません。" : "散布済の記録はまだありません。作業タブで「散布済」にすると、ここに並びます。"), list.length > 0 && recordTable(v, list.slice(0, shown)), list.length > shown && /*#__PURE__*/React.createElement("button", {
    onClick: () => setShown(shown + RECORD_PAGE),
    style: {
      ...S.smallSecondary,
      width: "100%",
      marginTop: 10
    },
    className: "no-print"
  }, "もっと見る(残り ", list.length - shown, "件)")));
}

// ── 下のタブの印(v9.48) ──
// 絵文字は端末ごとに絵柄も色も違い、5つ並べると画面の中で一番うるさい部分になっていた。
// 線1本で描いた印にして、色は文字と同じ(選んでいるタブだけ緑)にする。
const TAB_ICON_PATHS = {
  calc: ["M9 3h6", "M10 3v6l-5.6 9.6A1.6 1.6 0 0 0 5.8 21h12.4a1.6 1.6 0 0 0 1.4-2.4L14 9V3", "M7.2 15h9.6"],
  work: ["M8 4H6.5A1.5 1.5 0 0 0 5 5.5v14A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-14A1.5 1.5 0 0 0 17.5 4H16", "M9 3h6v3H9z", "M9 13.5l2 2 4-4.5"],
  map: ["M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5z", "M9 4v13.5", "M15 6.5V20"],
  records: ["M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z", "M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3", "M9 7.5h6", "M9 11h4"],
  settings: ["M4 7h9", "M17 7h3", "M4 17h3", "M11 17h9", "M15 5v4", "M9 15v4"]
};
const TabIcon = ({
  name
}) => /*#__PURE__*/React.createElement("svg", {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true
}, (TAB_ICON_PATHS[name] || []).map((d, i) => /*#__PURE__*/React.createElement("path", {
  key: i,
  d: d
})));

// ═══════════════════ 作業の進捗バー ═══════════════════
// 現場で一番知りたい「あと何枚か」を常に見せる。残りの面積・薬液量も添える
function WorkProgress(p) {
  if (!p.total) return null;
  const rest = p.total - p.done;
  const pct = Math.round(p.done / p.total * 100);
  return /*#__PURE__*/React.createElement("div", {
    style: S.progWrap,
    className: "no-print"
  }, /*#__PURE__*/React.createElement("div", {
    style: S.progTop
  }, /*#__PURE__*/React.createElement("span", {
    className: "num"
  }, rest > 0 ? /*#__PURE__*/React.createElement(React.Fragment, null, "あと ", /*#__PURE__*/React.createElement("strong", {
    style: S.progRest
  }, rest), " 圃場") : /*#__PURE__*/React.createElement("strong", {
    style: {
      ...S.progRest,
      color: "#2E7D4F"
    }
  }, "✓ この日は完了")), /*#__PURE__*/React.createElement("span", {
    style: S.progSub,
    className: "num"
  }, p.done, " / ", p.total, " 済")), rest > 0 && p.restArea && /*#__PURE__*/React.createElement("div", {
    style: S.progRestSub,
    className: "num"
  }, "残り ", /*#__PURE__*/React.createElement("strong", null, p.restArea), "　薬液 ", /*#__PURE__*/React.createElement("strong", null, p.restVol)), /*#__PURE__*/React.createElement("div", {
    style: S.progBar
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.progFill,
      width: pct + "%"
    }
  })));
}



// ═══════════════════ 登録薬剤の呼び出しポップアップ ═══════════════════
// データベースタブで登録した薬剤(名前・種類・剤型・希釈倍率)を一覧から選んで
// 調合タブの薬剤欄にそのまま入れる。倍率は入った後でも書き換えられる。
function ChemPickModal(p) {
  const [q, setQ] = useState("");
  // 絞り込みも正規化して突き合わせる(半角カナで打っても全角カナの登録に当たる)
  const nq = normalizeChemName(q);
  const list = nq ? p.chemMaster.filter(c => normalizeChemName(c.name).includes(nq) || useLabel(c.use).includes(nq)) : p.chemMaster;
  return /*#__PURE__*/React.createElement("div", {
    style: S.modalOverlay,
    className: "no-print",
    onClick: p.onCancel
  }, /*#__PURE__*/React.createElement("div", {
    style: S.modalBox,
    "data-modal": "",
    onClick: e => e.stopPropagation()
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "薬剤を追加"), p.chemMaster.length === 0 ? /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "まだ薬剤が登録されていません。", /*#__PURE__*/React.createElement("br", null), "上の「登録薬剤」で登録するか、下の「手入力で追加」からどうぞ。") : /*#__PURE__*/React.createElement(React.Fragment, null, p.chemMaster.length > 4 && /*#__PURE__*/React.createElement("input", {
    value: q,
    placeholder: "🔍 薬剤名・種類で検索",
    onChange: e => setQ(e.target.value),
    style: {
      ...S.fieldInput,
      marginBottom: 10
    }
  }), list.length === 0 && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "該当する薬剤がありません。"), list.map(c => /*#__PURE__*/React.createElement("button", {
    key: c.name,
    onClick: () => p.onPick(c),
    style: S.chemPickRow
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 0,
      textAlign: "left"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.listTitle
  }, c.name), /*#__PURE__*/React.createElement("div", {
    style: S.listSub
  }, useLabel(c.use), "・", formLabel(c.form)))))), p.onBlank && /*#__PURE__*/React.createElement("button", {
    // 登録していない薬剤をその場で打ちたいときの道。
    // v8.63まではこれが別のボタン(「＋ 薬剤を追加」)として
    // 並んでいて、どちらを押せばよいのか分からなかった。
    onClick: p.onBlank,
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 14
    }
  }, "✎ 手入力で追加"), /*#__PURE__*/React.createElement("button", {
    onClick: p.onCancel,
    style: {
      ...S.smallSecondary,
      width: "100%",
      marginTop: 8
    }
  }, "閉じる")));
}

// ═══════════════════ 散布実績の入力ポップアップ ═══════════════════
// 一覧のその場で開くので、入力欄を探して画面を動かす必要がない。
function ReportModal(p) {
  const sum = p.flights.reduce((s, v) => s + (parseFloat(v) || 0), 0);
  return /*#__PURE__*/React.createElement("div", {
    style: S.modalOverlay,
    className: "no-print",
    onClick: p.onCancel
  }, /*#__PURE__*/React.createElement("div", {
    style: S.modalBox,
    "data-modal": "",
    onClick: e => e.stopPropagation()
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, p.isFix ? "散布実績の修正" : "散布実績の入力"), /*#__PURE__*/React.createElement("div", {
    style: S.recordField
  }, p.fieldName), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "フライトごとの散布量(L)"), p.flights.map((v, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      display: "flex",
      alignItems: "center",
      gap: 8,
      marginTop: 6
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.flightNum,
    className: "num"
  }, i + 1), /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    value: v,
    placeholder: "散布量",
    onChange: e => p.setFlight(i, e.target.value),
    style: {
      ...S.midInput,
      flex: 1
    },
    className: "num",
    autoFocus: i === 0
  }), /*#__PURE__*/React.createElement("span", {
    style: S.midUnit
  }, "L"), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.removeFlight(i),
    disabled: p.flights.length <= 1,
    style: {
      ...S.removeBtn,
      opacity: p.flights.length <= 1 ? 0.3 : 1
    },
    "aria-label": "このフライトを削除"
  }, "✕"))), /*#__PURE__*/React.createElement("button", {
    onClick: p.addFlight,
    style: {
      ...S.addBtn,
      marginTop: 8,
      padding: "11px 0"
    }
  }, "＋ フライトを追加(バッテリー交換など)"), /*#__PURE__*/React.createElement("div", {
    style: S.flightSumBox,
    className: "num"
  }, "実散布量 合計 ", /*#__PURE__*/React.createElement("strong", {
    style: {
      fontSize: 22
    }
  }, fmt(sum, 2)), " L", p.flights.length > 1 ? /*#__PURE__*/React.createElement("span", {
    style: S.tdSub
  }, "(", p.flights.length, "フライト)") : null)), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "散布面積は圃場に登録された面積(", p.areaLabel, ")がそのまま記録されます。面積を直すときは圃場一覧の「編集」から直してください。"), /*#__PURE__*/React.createElement("input", {
    value: p.memo,
    placeholder: "備考(残液・中断理由など任意)",
    onChange: e => p.setMemo(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 10
    }
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.btnRow,
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: p.onCancel,
    style: S.secondaryBtn
  }, "キャンセル"), /*#__PURE__*/React.createElement("button", {
    onClick: p.onSave,
    style: S.primaryBtn
  }, "実績を保存"))));
}

// ═══════════════════ アグリノート転記ビュー ═══════════════════
// 実績・調合を「同じ作業日 × 同じ調合」でまとめ、AgriNote の1レコード分
// (圃場一覧・合計面積・散布液量合計・各農薬の希釈倍数と使用量)を作って
// コピーしやすく並べる。使用量は AgriNote と同じ式(散布液量 ÷ 希釈倍数)で計算。

// 固形の剤型。使用量を kg で出すものを列挙し、それ以外(液状)は mL で出す。
// AgriNote 側の使用量の単位と合わせるための対応表。
const SOLID_FORM_KEYS = ["wp", "wg", "sp", "sg", "gr", "dl", "jumbo", "paste"];
const agriAmountUnit = formKey => SOLID_FORM_KEYS.indexOf(formKey) >= 0 ? "kg" : "mL";

// 農薬データの剤型を、商品名で見直す(v9.40)。
//
// 農薬登録の上では、フロアブル製剤の剤型は「水和剤」と書かれていることが多い。
// 取り込み側(tools/update_chemdb.py の form_key)は剤型欄の「水和」を先に見るので
// wp(水和剤=固体)になり、量が g で出る。だがフロアブルは液体なので mL で量る。
// 実データで数えると、名前に「フロアブル」「ゾル」を含むのに固体扱いの薬剤が
// 6,275件中 908件あった(例: パレード20フロアブル / プレバソンフロアブル5)。
//
// ドライフロアブル(DF)は名前にフロアブルと付くが本当に固体なので、外す。
// 実データでは 908件のうち 12件がこれにあたる。
const DRY_FLOWABLE_RE = /ドライフロアブル|ＤＦ|DF/;
const FLOWABLE_RE = /フロアブル|ゾル/;
// 薬剤名から剤型を決める(v9.61)。調合電卓では剤型を選ばせないので、
// 登録薬剤に無い名前はここで決める。判断できなければ null(呼び出し側で液体扱い)。
// 並びに意味がある:「ドライフロアブル」をフロアブルより先に、「顆粒水溶剤」を水溶剤より先に見る
const FORM_BY_NAME = [[/ドライフロアブル|DF|顆粒水和剤/, "wg"], [/顆粒水溶剤/, "sg"], [/水溶剤/, "sp"], [/フロアブル|ゾル/, "sc"], [/水和剤/, "wp"], [/マイクロエマルション|ME/, "me"], [/EW|エマルション/, "ew"], [/乳剤/, "ec"], [/液剤/, "sl"], [/油剤/, "oil"]];
const guessFormByName = name => {
  const n = String(name || "").normalize("NFKC");
  const hit = FORM_BY_NAME.find(r => r[0].test(n));
  return hit ? hit[1] : null;
};
const refineFormByName = (name, formKey) => {
  const n = String(name || "");
  if (formKey !== "wp" && formKey !== "sp") return formKey;
  if (DRY_FLOWABLE_RE.test(n)) return formKey;
  return FLOWABLE_RE.test(n) ? "sc" : formKey;
};

// 末尾の余分なゼロだけを落とす。小数点を含まない文字列には手を触れない
// ("100" から "00" を削って "1" になるような誤削除を防ぐ)。
const stripTrailingZeros = s => s.indexOf(".") < 0 || s.indexOf("e") >= 0 ? s : s.replace(/0+$/, "").replace(/\.$/, "");

// 転記用の数値表記。指定桁で丸めたうえで余分なゼロを落とす。
// 丸めると 0 になってしまう小さな値は、0 と誤解されないよう有効数字で見せる。
const agriNum = (value, digits) => {
  const n = Number(value);
  if (!isFinite(n)) return "";
  if (n === 0) return "0";
  const rounded = stripTrailingZeros(n.toFixed(digits == null ? 3 : digits));
  return Number(rounded) === 0 ? stripTrailingZeros(n.toPrecision(2)) : rounded;
};

// 薬剤名のゆれ(半角カナ・全角英数)を吸収する。chemdb.json 側も同じ正規化を
// かけてあるので、登録番号検索から登録した薬剤と手入力の薬剤が同じ名前に揃う。
const normalizeChemName = name => (name || "").normalize("NFKC").trim();

// 面積(a)と10aあたりの散布量(L)から薬液量(L)を出す。端数は小数第2位で丸める。
// 調合タブ・作業タブの一括計算・その予告表示は必ずこの関数を通すこと。
// 別々に式を書くと、同じ面積・同じ投下量でもタブごとに端数が違う値になる。
const plannedLFromArea = (areaA, ratePer10a) => {
  const a = parseFloat(areaA) || 0;
  const r = parseFloat(ratePer10a) || 0;
  if (!(a > 0) || !(r > 0)) return 0;
  return Math.round(a / 10 * r * 100) / 100;
};

// その圃場の散布液量(L)。実績があれば実散布量、まだなら調合上の予定量を使う。
const sprayVolumeL = work => work.reported && parseFloat(work.sprayedL) > 0 ? parseFloat(work.sprayedL) : parseFloat(work.totalL) > 0 ? parseFloat(work.totalL) : parseFloat(work.plannedL) || 0;

// ── 防除記録タブの絞り込みと集計(v9.48) ──
// 対象は「散布済」の作業だけ。日付は散布した日(workDate)で見る。
// reportDate は実績を入力した日なので、後日まとめて入れると期間を取り違える
// (chemWarnings の作期判定と同じ理由)。
// 他の端末の記録も、共有で受け取っていればここに入る。
const recordFieldKey = (w, f) => w.fieldId != null ? "id:" + w.fieldId : "name:" + (f && f.name || "");
// 防除記録の表の1行(v9.51)。列はスプレッドシートの「防除記録」シートと同じ並び:
// 散布日・圃場・作物・実績面積・薬剤(倍率)・散布量・記録者・備考
const recordRow = (w, f, recorder) => ({
  date: String(w.workDate || w.reportDate || ""),
  field: f && f.name || "(不明)",
  crop: f && f.crop || "",
  areaA: w.reportAreaA || f && f.areaA || "",
  chems: (w.chems || []).filter(c => c && c.name).map(c => ({
    name: String(c.name),
    ratio: c.ratio ? String(c.ratio) : ""
  })),
  sprayL: sprayVolumeL(w),
  by: workBy(w, recorder),
  memo: String(w.reportMemo || w.memo || "")
});
// 防除記録タブで見たことのあるチームコード。次に開いたとき選べるように覚える
const RECORD_TEAMS_KEY = "tankmix:recordteams";
const rememberRecordTeam = (list, team) => {
  const t = String(team || "").trim();
  if (!t) return list || [];
  return [t].concat((list || []).filter(x => x !== t)).slice(0, 10);
};
function filterRecords(works, resolveWork, opt) {
  const o = opt || {};
  const q = normalizeChemName(o.chem || "").toLowerCase();
  return (works || []).filter(w => {
    if (!w || !w.reported) return false;
    const d = String(w.workDate || w.reportDate || "");
    if (o.from && d < o.from) return false;
    if (o.to && d > o.to) return false;
    if (o.field && recordFieldKey(w, resolveWork(w)) !== o.field) return false;
    if (q && !(w.chems || []).some(c => normalizeChemName(c.name).toLowerCase().includes(q))) return false;
    return true;
  }).sort((a, b) => {
    const da = String(a.workDate || a.reportDate || ""),
      db = String(b.workDate || b.reportDate || "");
    return da < db ? 1 : da > db ? -1 : 0;
  });
}
// 絞り込んだ記録の合計。薬剤の使用量は AgriNote 転記(buildAgriGroups)と同じく
// 「散布液量 ÷ 希釈倍数」で出す。調合した量ではなく実際に撒いた量に対する薬量。
// 単位は剤型で分ける(固形剤は kg、液剤は mL)。同じ名前でも単位が違えば別の行にする。
function summarizeRecords(list, resolveWork) {
  const fieldSet = new Set();
  let areaA = 0,
    sprayL = 0;
  const chems = new Map();
  (list || []).forEach(w => {
    const f = resolveWork(w);
    fieldSet.add(recordFieldKey(w, f));
    areaA += parseFloat(w.reportAreaA || f.areaA) || 0;
    const L = sprayVolumeL(w);
    sprayL += L;
    (w.chems || []).forEach(c => {
      const name = normalizeChemName(c.name);
      if (!name) return;
      const unit = agriAmountUnit(c.form);
      const key = name + "@" + unit;
      const ratio = parseFloat(c.ratio);
      const amountL = ratio > 0 ? L / ratio : 0;
      const hit = chems.get(key) || {
        name,
        unit,
        count: 0,
        amount: 0
      };
      hit.count += 1;
      hit.amount += unit === "kg" ? amountL : amountL * 1000;
      chems.set(key, hit);
    });
  });
  return {
    count: (list || []).length,
    fieldCount: fieldSet.size,
    areaA,
    sprayL,
    chems: Array.from(chems.values()).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  };
}
// 薬量の表示。液剤は 1000mL 以上を L に、固形剤は kg のまま出す
const fmtChemAmount = (amount, unit) => unit === "kg" ? fmt(amount, 2) + " kg" : amount >= 1000 ? fmt(amount / 1000, 2) + " L" : fmt(Math.round(amount), 0) + " mL";

// 散布記録の CSV。作業タブの「CSV」と防除記録タブの書き出しで同じ形にする。
// 圃場名や備考にカンマ・改行・引用符が入っても列がずれないよう、CSV の
// 決まりどおり二重引用符で囲む。先頭が「=」「+」などだと Excel が数式として
// 計算してしまうので、アポストロフィを前置して文字列にする。
function worksToCSV(works, resolveWork) {
  const plain = (n, d = 2) => isFinite(n) && n !== "" ? stripTrailingZeros(Number(n).toFixed(d)) : "";
  const csvCell = v => {
    let t = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r\n]/.test(t)) t = "'" + t;
    return /["\r\n,]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  const head = "散布日,圃場,作物,面積(a),薬剤数,薬剤内容,総量(L),水量(L),実散布量(L),フライト数,フライト内訳,状態,報告日,備考\n";
  const body = (works || []).map(w => {
    const f = resolveWork(w);
    const chems = w.chems || []; // 移行データや共有データには薬剤欄が無いことがある
    // 固形剤は g(v8.84)。提出する記録なので画面と表記を揃える
    const chemsStr = chems.map(c => c.name + "(" + useLabel(c.use) + "・" + formLabel(c.form) + "・" + c.ratio + "倍・" + (isFinite(c.ml) ? Math.round(c.ml) : 0) + (agriAmountUnit(c.form) === "kg" ? "g" : "mL") + ")").join(" / ");
    const flights = w.flights || [];
    const flightStr = flights.length > 1 ? flights.map(fl => plain(fl, 1) + "L").join(" + ") : "";
    return [w.workDate, f.name, f.crop || "", plain(parseFloat(w.reportAreaA || f.areaA), 2), chems.length, chemsStr, plain(w.totalL), plain(w.waterMl / 1000, 3), w.reported ? plain(w.sprayedL) : "", w.reported ? flights.length || 1 : "", flightStr, w.reported ? "散布済" : "調合のみ", w.reportDate || "", w.reportMemo || w.memo || ""].map(csvCell).join(",");
  }).join("\n");
  return "\uFEFF" + head + body;
}
function downloadText(text, filename) {
  const blob = new Blob([text], {
    type: "text/csv;charset=utf-8"
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// 作業記録を「作業日 × 調合内容」でまとめ、AgriNote の1レコード分に整形する。
function buildAgriGroups(works, resolveWork) {
  const groups = new Map();
  (works || []).forEach(work => {
    // 日付のない記録は転記先(AgriNoteの1レコード)を決められないので除く。
    // 見出しの日付表示でも落ちるため、ここで確実に弾いておく。
    if (!work.workDate) return;
    // 倍率の入っていない薬剤は使用量を計算できないので対象外
    const validChems = (work.chems || []).filter(c => c.name && parseFloat(c.ratio) > 0);
    if (validChems.length === 0) return;
    // 名前と倍率は正規化してから鍵にする。"16" と "16.0"、半角カナと全角カナが
    // 別グループに割れて転記が二度手間になるのを防ぐため。
    const mix = validChems.map(c => ({
      name: normalizeChemName(c.name),
      form: c.form,
      ratio: parseFloat(c.ratio)
    }));
    // 剤型も鍵に含める。同名・同倍率でも水和剤(kg)と乳剤(mL)では
    // 転記する単位が違うので、まとめると先に出た方の単位に引きずられる
    const mixKey = mix.map(c => c.name + "@" + c.ratio + "@" + (c.form || "")).sort().join("|");
    const groupKey = work.workDate + "##" + mixKey;
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        key: groupKey,
        date: work.workDate,
        chems: mix,
        fieldMap: new Map(),
        sprayL: 0
      };
      groups.set(groupKey, group);
    }
    const field = resolveWork(work);
    // 同じ圃場に同日・同じ調合の記録が2件あっても、圃場と面積は1回だけ数える
    // (AgriNote では圃場を1回しか選べないため)。散布液量だけは合算する。
    const fieldKey = work.fieldId != null ? "id:" + work.fieldId : "name:" + field.name;
    const known = group.fieldMap.get(fieldKey);
    if (known) {
      if (work.reported) known.reported = true;
    } else {
      group.fieldMap.set(fieldKey, {
        name: field.name,
        areaA: parseFloat(work.reportAreaA || field.areaA) || 0,
        reported: !!work.reported
      });
    }
    group.sprayL += sprayVolumeL(work);
  });
  return Array.from(groups.values()).map(group => {
    const fields = Array.from(group.fieldMap.values());
    return {
      key: group.key,
      date: group.date,
      fields,
      areaA: fields.reduce((sum, f) => sum + f.areaA, 0),
      sprayL: group.sprayL,
      reportedCount: fields.filter(f => f.reported).length,
      chemRows: group.chems.map(chem => {
        const amountL = group.sprayL / chem.ratio; // 散布液量 ÷ 希釈倍数
        const unit = agriAmountUnit(chem.form);
        return {
          name: chem.name,
          ratio: chem.ratio,
          form: chem.form,
          unit,
          amount: unit === "kg" ? amountL : amountL * 1000
        };
      })
    };
  }).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
}

// クリップボードへコピーする。navigator.clipboard は https か localhost でしか
// 使えないため、失敗したときは textarea 経由の従来手段にフォールバックする。
function copyToClipboard(text, onDone) {
  const fallback = () => {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {}
    document.body.removeChild(ta);
    if (ok && onDone) onDone();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => onDone && onDone(), fallback);else fallback();
}
const agriRowStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  padding: "6px 0",
  borderTop: "1px solid #eef2f7"
};
const agriValueStyle = {
  fontWeight: 700,
  fontSize: 15
};
function AgriNoteModal(p) {
  const groups = React.useMemo(() => buildAgriGroups(p.works, p.resolveWork), [p.works, p.resolveWork]);
  const copyBtn = (text, label) => /*#__PURE__*/React.createElement("button", {
    onClick: () => copyToClipboard(text, () => p.flash && p.flash(label + "をコピーしました")),
    title: label + "をコピー",
    style: {
      marginLeft: 6,
      padding: "2px 8px",
      fontSize: 13,
      border: "1px solid #cbd5e1",
      borderRadius: 6,
      background: "#f8fafc",
      cursor: "pointer",
      flex: "0 0 auto"
    }
  }, "⧉");
  // 「圃場」行。AgriNote へは1行1圃場で貼れるよう、コピー時だけ改行区切りにする
  const fieldsRow = group => /*#__PURE__*/React.createElement("div", {
    style: agriRowStyle
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.tdSub
  }, "圃場"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      wordBreak: "break-all"
    }
  }, group.fields.map(f => f.name).join("、"))), copyBtn(group.fields.map(f => f.name).join("\n"), "圃場一覧"));
  const sprayRow = group => /*#__PURE__*/React.createElement("div", {
    style: agriRowStyle
  }, /*#__PURE__*/React.createElement("div", null, "散布液量 合計", group.areaA > 0 && /*#__PURE__*/React.createElement("span", {
    style: S.tdSub
  }, "  (", agriNum(group.sprayL / (group.areaA / 10), 4), " L/10a)")), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: agriValueStyle
  }, agriNum(group.sprayL, 3), " L"), copyBtn(agriNum(group.sprayL, 3), "散布液量")));
  const chemRow = (chem, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: agriRowStyle
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 14,
      fontWeight: 600
    }
  }, chem.name), /*#__PURE__*/React.createElement("div", {
    style: S.tdSub
  }, formLabel(chem.form))), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 4
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 13
    }
  }, chem.ratio, "倍"), copyBtn(String(chem.ratio), "希釈倍数"), /*#__PURE__*/React.createElement("span", {
    style: agriValueStyle
  }, agriNum(chem.amount, 3), " ", chem.unit), copyBtn(agriNum(chem.amount, 3), "使用量")));
  const groupCard = group => /*#__PURE__*/React.createElement("div", {
    key: group.key,
    style: {
      border: "1px solid #e2e8f0",
      borderRadius: 10,
      padding: 12,
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      fontSize: 15,
      marginBottom: 6
    }
  }, dateLabel(group.date), "  ", /*#__PURE__*/React.createElement("span", {
    style: S.tdSub
  }, group.fields.length, "圃場・", fmt(group.areaA, 2), " a", group.reportedCount < group.fields.length ? "(未実績あり)" : "")), fieldsRow(group), sprayRow(group), group.chemRows.map(chemRow));
  return /*#__PURE__*/React.createElement("div", {
    style: S.modalOverlay,
    className: "no-print",
    onClick: p.onCancel
  }, /*#__PURE__*/React.createElement("div", {
    onClick: e => e.stopPropagation(),
    style: {
      background: "#fff",
      borderRadius: 12,
      padding: 16,
      width: "min(560px, 94vw)",
      maxHeight: "88vh",
      overflowY: "auto",
      boxShadow: "0 10px 40px rgba(0,0,0,.3)"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "📋 アグリノート転記"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "「同じ日 × 同じ調合」でまとめた1グループが、AgriNote の1レコードに対応します。⧉ で数値をコピーして貼り付けてください。使用量 = 散布液量 ÷ 希釈倍数(AgriNote と同じ式)。単位は剤型からの推定です。"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "アグリノートはウォーターセル株式会社の商標です。本アプリは同社とは関係ありません。"), groups.length === 0 ? /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "薬剤が入力された記録がありません。") : groups.map(groupCard), /*#__PURE__*/React.createElement("button", {
    onClick: p.onCancel,
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 14
    }
  }, "閉じる")));
}

// ═══════════════════ 農薬登録番号での検索 → 薬剤マスタ登録 ═══════════════════
// FAMICの農薬登録情報(基本部)を使い、登録番号・農薬名・成分名で検索して、
// その場で薬剤マスタ(プリセット)に登録できるようにする。
//
// ⚠ データはアプリに同梱していない。FAMICの利用規約
//   (https://www.famic.go.jp/docs/rule/) が「無断で改変を行うことはできない」
//   「許可なく商業目的での利用を禁止」としており、列を抜き出してJSONに変換した
//   加工物を公開リポジトリで再配布する形は取れないと判断したため。
//   代わりに、各利用者が tools/update_chemdb.py で自分の chemdb.json を作り、
//   自分のGoogleドライブに置き、自分のApps Script(Code.gs の chemdbLoad)経由で
//   端末に取り込む。取り込んだデータはこの端末の IndexedDB に入る。
//
// 1件は {n:登録番号, nm:農薬名, u:用途キー, f:剤型キー, ig:有効成分, mk:登録者}。
// 容量を抑えるためキー名を短くしてある。生成は tools/update_chemdb.py。
// 出典。データを使う画面に常に出す
const CHEM_SOURCE_NOTE = "出典: 独立行政法人農林水産消費安全技術センター(FAMIC)「農薬登録情報ダウンロード」を加工して作成。農薬名は各社の商標または登録商標です。取り込んであるのは特定時点のデータで、登録情報は変わります。使用前に必ずラベルを確認してください。";
const CHEM_SEARCH_LIMIT = 200; // 一度に表示する検索結果の上限

// ── 農薬データの保存先(IndexedDB) ──
// 約940KBある。localStorage に入れると作業記録・圃場・プリセットと合わせて
// 5MB の上限に近づき、記録の保存が静かに失敗する事故につながる。
// 使うのはキー1つだけなので、汎用ライブラリは足さず最小のラッパで済ませる。
const CHEMDB_DB_NAME = "tankmix";
const CHEMDB_STORE = "chemdb";
const CHEMDB_KEY = "current"; // 保存する値は {data:[...], savedAt:ISO文字列, count:件数}
function chemDbOpen() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined" || !indexedDB) {
      reject(new Error("この端末ではIndexedDBが使えません"));
      return;
    }
    const req = indexedDB.open(CHEMDB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CHEMDB_STORE)) db.createObjectStore(CHEMDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDBを開けません"));
    // プライベートブラウジングなどで許可待ちのまま固まることがある。
    // 開けないまま画面が「読み込み中…」で止まらないよう、失敗として扱う。
    req.onblocked = () => reject(new Error("IndexedDBを開けません"));
  });
}
function chemDbTx(mode, run) {
  return chemDbOpen().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(CHEMDB_STORE, mode);
    const req = run(tx.objectStore(CHEMDB_STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDBの操作に失敗しました"));
    tx.oncomplete = () => db.close();
  }));
}
const chemDbGetRecord = () => chemDbTx("readonly", s => s.get(CHEMDB_KEY));
const chemDbPutRecord = rec => chemDbTx("readwrite", s => s.put(rec, CHEMDB_KEY));
const chemDbDeleteRecord = () => chemDbTx("readwrite", s => s.delete(CHEMDB_KEY));

let chemDbCache = null;
let chemDbLoading = null;
// 取り込み・削除のあとに呼ぶ。メモリ上の写しを捨てて、次の検索で読み直させる
function resetChemDbCache() {
  chemDbCache = null;
  chemDbLoading = null;
}
// 未取り込みであることを、通信エラー等と区別できるようにする印
const CHEMDB_NOT_IMPORTED = "chemdb-not-imported";
function loadChemDb() {
  if (chemDbCache) return Promise.resolve(chemDbCache);
  if (!chemDbLoading) chemDbLoading = chemDbGetRecord().then(rec => {
    if (!rec || !Array.isArray(rec.data) || rec.data.length === 0) {
      const e = new Error("農薬データが取り込まれていません");
      e.code = CHEMDB_NOT_IMPORTED;
      throw e;
    }
    chemDbCache = rec.data;
    return rec.data;
  }).catch(err => {
    // 失敗した Promise を残すと、取り込んだあとも二度と読めなくなる
    chemDbLoading = null;
    throw err;
  });
  return chemDbLoading;
}
// 設定タブの状態表示用。本体(data)を読まずに件数と日付だけ欲しいところだが、
// IndexedDB は値の一部だけを取り出せないので、結局まるごと読む。
// 開くのは設定タブを表示したときの1回だけなので、これで足りる。
function chemDbMeta() {
  return chemDbGetRecord().then(rec => {
    if (!rec || !Array.isArray(rec.data) || rec.data.length === 0) return null;
    return {
      count: rec.count || rec.data.length,
      savedAt: rec.savedAt || ""
    };
  }).catch(() => null);
}

// chemdb.json は「登録番号 × 有効成分」で行が分かれているため、同じ登録番号が
// 複数行ある(例: No.23646 ベジセイバーは ペンチオピラド と TPN の2行、6275行中
// 1617番号ぶんが重複)。行のまま並べると同じ薬剤が何度も出るうえ、React の key に
// 登録番号を使うと key が重複し、再描画で前回の検索結果の行が残ってしまう。
// そこで検索は「登録番号ごとに1件へ集約」して返し、有効成分は「・」で連結する。
// 並び順は 完全一致 → 前方一致 → 部分一致。打ち切りは呼び出し側で並べ替え後に
// 行う(先頭N件で走査を止めると、関連度の高い候補が落ちるため全件走査する)。
function searchChemDb(chemDb, query, byNo, byName, byIngredient) {
  // 半角カナ・全角英数のゆれを吸収(DB側は生成時にNFKC正規化済み)
  const normalized = query.normalize("NFKC");
  const lower = normalized.toLowerCase();
  // 一致の強さ。0=完全一致 1=前方一致 2=部分一致 -1=不一致
  const rankOf = (value, needle) => {
    if (value === needle) return 0;
    const at = value.indexOf(needle);
    if (at === 0) return 1;
    return at > 0 ? 2 : -1;
  };
  const stronger = (a, b) => b < 0 ? a : a < 0 ? b : Math.min(a, b);
  const byNumber = new Map(); // 登録番号 -> 集約した1件
  const order = []; // Map の列挙順に頼らず、DB の出現順を明示的に保つ
  for (let i = 0; i < chemDb.length; i++) {
    const chem = chemDb[i];
    let rank = -1;
    if (byNo) rank = stronger(rank, rankOf(String(chem.n), normalized));
    if (byName && chem.nm) rank = stronger(rank, rankOf(chem.nm.toLowerCase(), lower));
    if (byIngredient && chem.ig) rank = stronger(rank, rankOf(chem.ig.toLowerCase(), lower));
    if (rank < 0) continue;
    const key = String(chem.n);
    const hit = byNumber.get(key);
    if (!hit) {
      byNumber.set(key, {
        key: key,
        n: chem.n,
        nm: chem.nm,
        u: chem.u,
        f: chem.f,
        igs: [],
        rank: rank,
        seq: order.length
      });
      order.push(key);
    } else if (rank < hit.rank) {
      // 同じ登録番号の別の行で当たった場合は、より強い一致のほうを採用する
      hit.rank = rank;
    }
  }
  // 有効成分は「その登録番号の全行」から集める。成分名で検索したときに
  // 当たった成分だけが出ると、混合剤なのに片方しか見えず誤解を招くため。
  for (let i = 0; i < chemDb.length; i++) {
    const chem = chemDb[i];
    if (!chem.ig) continue;
    const hit = byNumber.get(String(chem.n));
    if (hit && hit.igs.indexOf(chem.ig) < 0) hit.igs.push(chem.ig);
  }
  const rows = order.map(key => byNumber.get(key));
  // 同順位は DB の並び順(seq)を保つ。sort の安定性に依存しない書き方にしておく
  rows.sort((a, b) => a.rank - b.rank || a.seq - b.seq);
  return rows.map(r => ({
    key: r.key,
    n: r.n,
    nm: r.nm,
    u: r.u,
    f: r.f,
    ig: r.igs.join("・")
  }));
}
// 登録番号・名称での検索。画面を持たない(v9.65)。新旧の画面で同じものを使う
function useChemSearch(p) {
  const [chemDb, setChemDb] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [byNo, setByNo] = useState(true);
  const [byName, setByName] = useState(true);
  const [byIngredient, setByIngredient] = useState(false);
  const [justAdded, setJustAdded] = useState({}); // 登録番号 -> true(この画面で登録した印)
  useEffect(() => {
    let alive = true;
    loadChemDb().then(data => {
      if (alive) setChemDb(data);
    }).catch(() => {
      if (alive) setLoadFailed(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  const query = keyword.trim();
  const matched = React.useMemo(() => {
    if (!chemDb || !query) return [];
    return searchChemDb(chemDb, query, byNo, byName, byIngredient);
  }, [chemDb, query, byNo, byName, byIngredient]);
  // 打ち切りは並べ替えの後。表示件数と実際に描画する行数を必ず一致させるため、
  // 件数表示にもこの results.length をそのまま使う。
  const results = matched.length > CHEM_SEARCH_LIMIT ? matched.slice(0, CHEM_SEARCH_LIMIT) : matched;
  // 登録済み判定も正規化して比べる。手入力した半角カナの薬剤と、ここから登録した
  // 全角の薬剤が別物と見なされて二重登録されるのを防ぐ。
  const registeredNames = React.useMemo(() => (p.existingNames || []).map(normalizeChemName), [p.existingNames]);
  // justAdded の印は集約キー(=登録番号の文字列)で持つ。集約後は1登録番号=1行なので、
  // 同じ番号の別行に印が波及することはない。
  const isRegistered = chem => !!justAdded[chem.key] || registeredNames.indexOf(normalizeChemName(chem.nm)) >= 0;
  const register = chem => {
    p.onPick({
      name: chem.nm,
      use: chem.u,
      form: refineFormByName(chem.nm, chem.f)
    });
    setJustAdded(prev => {
      const next = {
        ...prev
      };
      next[chem.key] = true;
      return next;
    });
  };
  return {
    chemDb,
    loadFailed,
    keyword,
    setKeyword,
    byNo,
    setByNo,
    byName,
    setByName,
    byIngredient,
    setByIngredient,
    query,
    matched,
    results,
    isRegistered,
    register
  };
}
function ChemSearchModal(p) {
  const {
    chemDb,
    loadFailed,
    keyword,
    setKeyword,
    byNo,
    setByNo,
    byName,
    setByName,
    byIngredient,
    setByIngredient,
    query,
    matched,
    results,
    isRegistered,
    register
  } = useChemSearch(p);
  const filterCheck = (checked, setChecked, label) => /*#__PURE__*/React.createElement("label", {
    style: {
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
      marginRight: 12,
      fontSize: 13
    }
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: checked,
    onChange: e => setChecked(e.target.checked)
  }), label);
  return /*#__PURE__*/React.createElement("div", {
    style: S.modalOverlay,
    className: "no-print",
    onClick: p.onCancel
  }, /*#__PURE__*/React.createElement("div", {
    onClick: e => e.stopPropagation(),
    style: {
      background: "#fff",
      borderRadius: 12,
      padding: 16,
      width: "min(560px,94vw)",
      maxHeight: "88vh",
      overflowY: "auto",
      boxShadow: "0 10px 40px rgba(0,0,0,.3)"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "🔢 農薬を登録番号・名称で検索"), /*#__PURE__*/React.createElement("input", {
    value: keyword,
    autoFocus: true,
    placeholder: "🔍 登録番号・農薬名・成分名",
    onChange: e => setKeyword(e.target.value),
    style: S.fieldInput
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      margin: "10px 0"
    }
  }, "絞り込み　", filterCheck(byNo, setByNo, "登録番号"), filterCheck(byName, setByName, "農薬名"), filterCheck(byIngredient, setByIngredient, "成分名")), loadFailed ? /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "農薬データが取り込まれていません。設定タブの「農薬データ」から取り込んでください。") : !chemDb ? /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "農薬データを読み込み中…") : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "検索結果：", query ? results.length + "件" + (matched.length > CHEM_SEARCH_LIMIT ? "以上(絞り込んでください)" : "") : "キーワードを入力してください"), results.map(chem => /*#__PURE__*/React.createElement("button", {
    key: chem.key,
    onClick: () => register(chem),
    disabled: isRegistered(chem),
    style: {
      ...S.chemPickRow,
      opacity: isRegistered(chem) ? 0.5 : 1
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 0,
      textAlign: "left"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.listTitle
  }, chem.nm), /*#__PURE__*/React.createElement("div", {
    style: S.listSub
  }, "No.", chem.n, "・", useLabel(chem.u), "・", formLabel(chem.f), chem.ig ? "・" + chem.ig : "")), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 13,
      fontWeight: 700,
      color: isRegistered(chem) ? "#16a34a" : "#2563eb"
    }
  }, isRegistered(chem) ? "✓登録済" : "＋登録")))), /*#__PURE__*/React.createElement("p", {
    // 出典はコード内のコメントだけでなく、データを使う画面に常時出しておく
    style: {
      ...S.note,
      marginTop: 14,
      borderTop: "1px solid #e2e8e4",
      paddingTop: 10
    }
  }, CHEM_SOURCE_NOTE), /*#__PURE__*/React.createElement("button", {
    onClick: p.onCancel,
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 14
    }
  }, "閉じる")));
}

// ═══════════════════ 圃場の編集ポップアップ ═══════════════════
// 一覧のその場で開くので、編集のたびに画面上部まで戻る必要がない。
// 保存すると圃場マスタが更新され、作業タブの表示にも同時に反映される。
function FieldEditModal(p) {
  const set = (k, v) => p.setMf({
    ...p.mf,
    [k]: v
  });
  const crops = p.crops || [];
  const areas = p.areas || [];
  const canSave = p.mf.name.trim().length > 0;
  return /*#__PURE__*/React.createElement("div", {
    style: S.modalOverlay,
    className: "no-print",
    onClick: p.onCancel
  }, /*#__PURE__*/React.createElement("div", {
    style: S.modalBox,
    "data-modal": "",
    onClick: e => e.stopPropagation()
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "圃場を編集"), /*#__PURE__*/React.createElement("datalist", {
    id: "croplist-edit"
  }, crops.map(c => /*#__PURE__*/React.createElement("option", {
    key: c,
    value: c
  }))), /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "圃場名 ※必須"), /*#__PURE__*/React.createElement("input", {
    value: p.mf.name,
    placeholder: "圃場名",
    onChange: e => set("name", e.target.value),
    style: S.fieldInput,
    autoFocus: true
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      ...S.areaField,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "作物名"), /*#__PURE__*/React.createElement("input", {
    value: p.mf.crop,
    placeholder: "作物名(入力or選択)",
    list: "croplist-edit",
    onChange: e => set("crop", e.target.value),
    style: S.fieldInput
  })), crops.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexWrap: "wrap",
      gap: 6,
      marginTop: 8
    }
  }, crops.map(c => /*#__PURE__*/React.createElement("button", {
    key: c,
    onClick: () => set("crop", c),
    style: {
      ...S.cropPickChip,
      ...(p.mf.crop === c ? S.cropPickChipOn : {})
    }
  }, c))), /*#__PURE__*/React.createElement("label", {
    style: {
      ...S.areaField,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "面積(a)"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    value: p.mf.areaA,
    onChange: e => set("areaA", e.target.value),
    style: S.midInput,
    className: "num"
  })), /*#__PURE__*/React.createElement("label", {
    style: {
      ...S.areaField,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "地区(任意)"), /*#__PURE__*/React.createElement("input", {
    value: p.mf.area || "",
    placeholder: "例:大津地区",
    list: "arealist-edit",
    onChange: e => set("area", e.target.value),
    style: S.fieldInput
  })), /*#__PURE__*/React.createElement("datalist", {
    id: "arealist-edit"
  }, areas.map(a => /*#__PURE__*/React.createElement("option", {
    key: a,
    value: a
  }))), areas.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexWrap: "wrap",
      gap: 6,
      marginTop: 8
    }
  }, areas.map(a => /*#__PURE__*/React.createElement("button", {
    key: a,
    onClick: () => set("area", a),
    style: {
      ...S.cropPickChip,
      ...((p.mf.area || "") === a ? S.cropPickChipOn : {})
    }
  }, a))), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "保存すると、作業タブに入っているこの圃場の名前・面積も同時に更新されます。"), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.btnRow,
      marginTop: 14
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: p.onCancel,
    style: S.secondaryBtn
  }, "キャンセル"), /*#__PURE__*/React.createElement("button", {
    onClick: p.onSave,
    disabled: !canSave,
    style: {
      ...S.primaryBtn,
      opacity: canSave ? 1 : 0.4
    }
  }, "保存"))));
}

// ═══════════════════ 薬剤タブ ═══════════════════
// ═══════════════════ データベースタブ(圃場・薬剤) ═══════════════════
// ═══════════════════ 圃場マスタ ═══════════════════
// v8.57 でデータベースタブを畳み、ここは地図タブの「📋 一覧」に入った。
// 地図から使うときだけ p.onFocus / p.hidden / p.setHidden が渡り、
// 「📍 地図で見る」と表示ON/OFFのボタンが増える。
// 囲んでいない圃場もここに出す(「位置未登録」の印付き)。
// 地図に出ている分だけを一覧にしていた頃は、位置のない圃場を
// 編集する場所がどこにもなくなる。
function FieldMasterPanel(p) {
  // v8.61 で手入力の登録フォームを外した。登録は地図で囲む1本にする。
  // 手入力だと位置のない圃場が増え、進捗地図にもナビにも使えない。
  // 編集(名前・作物・面積・地区)はこれまでどおり一覧の「編集」からできる。
  const [fq, setFq] = useState("");
  // 選択中の圃場ID(文字列)。一覧を離れたら消えてよいので保存しない
  const [sel, setSel] = useState(() => new Set());
  const selHas = id => sel.has(String(id));
  const selToggle = id => setSel(s => {
    const n = new Set(s);
    const k = String(id);
    if (n.has(k)) n.delete(k);else n.add(k);
    return n;
  });
  // 「外す」は削除ではない。共有データも他の端末も変わらない
  const excludeIds = ids => {
    const list = (ids || []).map(String);
    if (!list.length) return;
    p.setExcluded(toggleExcluded(p.excluded, list, true));
    setSel(new Set());
  };
  // 圃場編集ポップアップ(編集対象のID。nullなら閉じている)
  const [editId, setEditId] = useState(null);
  const [mf, setMf] = useState({
    name: "",
    crop: "",
    area: "",
    areaA: ""
  });
  // 閉じている地区名。null は「まだ一度も触っていない」で、既定は全部畳む(v9.37)。
  // 圃場が増えると一覧が縦に伸びて、探している地区までたどり着けない。
  // 空配列を初期値にすると「全部開いている」と区別が付かないので null を使う
  const [closed, setClosed] = useState(null);
  // 重複の疑い(v9.29)。既定は畳んでおく。圃場が多いと縦に伸びるため
  const [dupOpen, setDupOpen] = useState(false);
  // 判定は生の一覧で行う。除外中(この端末で外した)圃場を落とすと、
  // 「外したほうが重複相手だった」ときに片方しか見えず、疑いが消える
  const dupGroups = React.useMemo(
    () => duplicateFieldGroups(p.fieldsAll || p.fields),
    [p.fieldsAll, p.fields]);
  // どちらを残すか決める材料。作業の多いほうを残すのが普通なので件数を出す
  const dupWorkCount = id => (p.works || []).filter(w => String(w.fieldId) === String(id)).length;
  // 連番で付け直すときの入力(null なら閉じている)
  const [renumber, setRenumber] = useState(null);
  const hidden = p.hidden || [];
  const hasPoly = f => !!(f.polygon && f.polygon.length) || !!f.center;
  const isHidden = id => hidden.indexOf(id) >= 0;
  const toggleHidden = id => p.setHidden(isHidden(id) ? hidden.filter(x => x !== id) : [...hidden, id]);
  const setZoneVisible = (items, visible) => {
    const ids = items.map(f => f.id);
    p.setHidden(visible ? hidden.filter(id => ids.indexOf(id) < 0) : Array.from(new Set([...hidden, ...ids])));
  };
  // 検索中は畳まない(探しているものが隠れると意味がないため)。
  // まだ触っていない(null)ときは全部閉じている扱い
  const isOpen = name => !!fq.trim() || (closed !== null && closed.indexOf(name) < 0);
  const toggleZone = name => setClosed(prev => {
    // 最初の1回は「全部閉じている」状態から始める。押した地区だけを開ける
    if (prev === null) return fieldGroups.map(g => g.name).filter(z => z !== name);
    return prev.indexOf(name) < 0 ? [...prev, name] : prev.filter(x => x !== name);
  });
  const fieldList = fq.trim() ? p.fields.filter(f => f.name.includes(fq.trim()) || (f.crop || "").includes(fq.trim()) || (f.area || "").includes(fq.trim())) : p.fields;
  // 地区ごとにまとめて見出しを付ける。地区なしは末尾の「未分類」へ
  const fieldGroups = React.useMemo(() => {
    const map = new Map();
    fieldList.forEach(f => {
      const key = (f.area || "").trim() || "未分類";
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(f);
    });
    return Array.from(map.entries()).map(e => ({
      name: e[0],
      items: e[1]
    })).sort((a, b) => a.name === "未分類" ? 1 : b.name === "未分類" ? -1 : a.name.localeCompare(b.name, "ja"));
  }, [fieldList]);
  // 編集対象の圃場(マスタから消えていたらポップアップは閉じた扱いにする)
  const editField = editId != null ? p.fields.find(f => f.id === editId) : null;
  // 編集ポップアップを開く(一覧のその場で開くので、画面上部まで戻る必要がない)
  const startEdit = f => {
    setEditId(f.id);
    setMf({
      name: f.name,
      crop: f.crop || "",
      area: f.area || "",
      areaA: String(f.areaA || "")
    });
  };
  const closeEdit = () => setEditId(null);
  // 地区の中を連番で付け直す。並べ直してから振るので、
  // 丸数字と普通の数字が混ざっていても順番は崩れない。
  // ★Finding2(v9.23): 対象は g.items(表示中=除外後の一覧から組んだ地区)ではなく、
  // 生の一覧(p.fieldsAll)からこの地区に属する圃場を拾い直す。除外は表示だけの
  // 仕組みなので、除外中の圃場だけ振り直しから漏れると、共有データの上では
  // 同じ地区に同じ名前の圃場が2件できてしまう(この端末では見えないまま)。
  const zoneKeyOf = f => (f.area || "").trim() || "未分類";
  const openRenumber = g => {
    const items = (p.fieldsAll || p.fields).filter(f => zoneKeyOf(f) === g.name);
    setRenumber({
      zone: g.name,
      items,
      prefix: commonNamePrefix(items.map(f => f.name)),
      start: "1",
      byNumber: true
    });
  };
  const renumberList = () => {
    if (!renumber) return [];
    const items = [...renumber.items];
    if (renumber.byNumber) {
      // 数字のない名前は末尾へ回す(並び順を決められないため)。
      // 同じ数字が2件あったときは一覧の順を保つ。
      const idx = new Map(items.map((f, i) => [f.id, i]));
      items.sort((a, b) => {
        const na = nameNumber(a.name),
          nb = nameNumber(b.name);
        if (na === null && nb === null) return idx.get(a.id) - idx.get(b.id);
        if (na === null) return 1;
        if (nb === null) return -1;
        if (na !== nb) return na - nb;
        return idx.get(a.id) - idx.get(b.id);
      });
    }
    const start = parseInt(renumber.start, 10);
    const from = isFinite(start) ? start : 1;
    return items.map((f, i) => ({
      id: f.id,
      before: f.name,
      name: (renumber.prefix || "") + (from + i)
    }));
  };
  // o.ask があれば、ブラウザ標準の確認の代わりにそれで尋ねる(新しい画面)
  const runRenumber = o => {
    const pairs = renumberList();
    if (!pairs.length) return;
    const changed = pairs.filter(x => x.before !== x.name);
    if (changed.length === 0) {
      setRenumber(null);
      return;
    }
    if (o && o.ask) return o.ask(pairs, changed);
    if (!confirm("「" + renumber.zone + "」の" + pairs.length + "圃場の名前を付け直します。\n" + changed.length + "件が変わります(例: " + changed[0].before + " → " + changed[0].name + ")。\nこの操作は戻せません。よろしいですか？")) return;
    p.renameFields(pairs.map(x => ({
      id: x.id,
      name: x.name
    })));
    setRenumber(null);
  };
  // 保存すると圃場マスタが更新され、作業タブに入っている同じ圃場の
  // 名前・面積の表示も同時に切り替わる(resolveWorkがマスタを参照しているため)
  const saveEdit = () => {
    if (!mf.name.trim()) return;
    const cropName = mf.crop.trim();
    if (cropName) p.addCrop(cropName);
    p.upsertField({
      name: mf.name.trim(),
      crop: cropName,
      area: (mf.area || "").trim(),
      areaA: parseFloat(mf.areaA) || ""
    }, editId);
    setEditId(null);
  };
  const preview = renumberList();
  const v = {
    p, fq, setFq, sel, setSel, selHas, selToggle, excludeIds, editField, mf, setMf, startEdit, closeEdit, saveEdit,
    dupOpen, setDupOpen, dupGroups, dupWorkCount, renumber, setRenumber, openRenumber, runRenumber, preview,
    hasPoly, isHidden, toggleHidden, setZoneVisible, isOpen, toggleZone, fieldList, fieldGroups
  };
  return pickUi(React.createElement(AxFieldList, { v }), React.createElement(FieldMasterOld, { v }));
}

// 圃場一覧の以前の画面
function FieldMasterOld({ v }) {
  const {
    p, fq, setFq, sel, setSel, selHas, selToggle, excludeIds, editField, mf, setMf, startEdit, closeEdit, saveEdit,
    dupOpen, setDupOpen, dupGroups, dupWorkCount, renumber, setRenumber, openRenumber, runRenumber, preview,
    hasPoly, isHidden, toggleHidden, setZoneVisible, isOpen, toggleZone, fieldGroups
  } = v;
  return /*#__PURE__*/React.createElement(React.Fragment, null, renumber && /*#__PURE__*/React.createElement("div", {
    style: S.modalOverlay,
    onClick: () => setRenumber(null)
  }, /*#__PURE__*/React.createElement("div", {
    style: S.modalBox,
    "data-modal": "",
    onClick: e => e.stopPropagation()
  }, /*#__PURE__*/React.createElement("div", {
    style: S.listTitle
  }, "連番で名前を付け直す"), /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel,
    className: "num"
  }, "地区「", renumber.zone, "」の ", renumber.items.length, "圃場"), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.areaGrid,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "名前の頭"), /*#__PURE__*/React.createElement("input", {
    value: renumber.prefix,
    onChange: e => setRenumber({
      ...renumber,
      prefix: e.target.value
    }),
    placeholder: "例:嘉島",
    style: S.fieldInput
  })), /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "開始番号"), /*#__PURE__*/React.createElement("input", {
    value: renumber.start,
    onChange: e => setRenumber({
      ...renumber,
      start: e.target.value
    }),
    inputMode: "numeric",
    style: S.fieldInput
  }))), /*#__PURE__*/React.createElement("label", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 8,
      marginTop: 12,
      fontSize: 14,
      fontWeight: 700
    }
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: renumber.byNumber,
    onChange: e => setRenumber({
      ...renumber,
      byNumber: e.target.checked
    })
  }), "今の名前に入っている番号の順に並べてから振る"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "丸数字(①)も普通の数字として読みます。番号が入っていない名前は末尾に回ります。付け直すのは名前だけで、囲んだ形・面積・作物・作業の記録はそのままです。"), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.settingsBox,
      marginTop: 4,
      maxHeight: 180,
      overflowY: "auto"
    },
    className: "num"
  }, preview.slice(0, 60).map(x => /*#__PURE__*/React.createElement("div", {
    key: x.id,
    style: {
      fontSize: 13,
      lineHeight: 1.7,
      color: x.before === x.name ? "#8a978e" : "#1C2B21"
    }
  }, x.before, " → ", /*#__PURE__*/React.createElement("strong", null, x.name))), preview.length > 60 && /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, "他 ", preview.length - 60, "件")), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.btnRow,
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => setRenumber(null),
    style: S.smallSecondary
  }, "やめる"), /*#__PURE__*/React.createElement("button", {
    onClick: runRenumber,
    style: S.smallPrimary
  }, "この内容で付け直す")))), editField && /*#__PURE__*/React.createElement(FieldEditModal, {
    mf: mf,
    setMf: setMf,
    crops: p.crops,
    areas: p.areas,
    onCancel: closeEdit,
    onSave: saveEdit
  }), /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "登録済み圃場(", p.fields.length, "件)"), p.fields.length > 4 && /*#__PURE__*/React.createElement("input", {
    value: fq,
    placeholder: "🔍 圃場名・作物名・地区で検索",
    onChange: e => setFq(e.target.value),
    style: {
      ...S.fieldInput,
      marginBottom: 10
    }
  }), dupGroups.length > 0 && /*#__PURE__*/React.createElement("div", {
    // 重複の疑い(v9.29)。同じ田んぼが端末ごとに別の圃場として登録されると、
    // 作業も台帳も別行になり、防除記録に同じ圃場名が2行並ぶ。
    // ここでは気づけるようにするだけで、統合はしない
    style: {
      marginBottom: 10,
      padding: "10px 12px",
      borderRadius: 8,
      background: "#FFF4D6",
      border: "1px solid #E3B505",
      fontSize: 12,
      lineHeight: 1.6,
      color: "#6B4E00"
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => setDupOpen(!dupOpen),
    style: {
      ...S.smallSecondary,
      width: "100%",
      textAlign: "left"
    }
  }, "⚠ 同じ圃場が二重に登録されている疑い ", dupGroups.length, " 組 ", dupOpen ? "▲" : "▼"), dupOpen && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8
    }
  }, /*#__PURE__*/React.createElement("p", {
    style: {
      margin: "0 0 8px"
    }
  }, "同じ田んぼを別の端末がそれぞれ登録すると、別の圃場として扱われます。作業も防除記録も別の行になり、同じ圃場名が2行並びます。どちらを残すかは人が決めることなので、ここでは知らせるだけです。"), dupGroups.map((g, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      marginTop: 8,
      paddingTop: 8,
      borderTop: "1px solid #E3B505"
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700
    }
  }, g.why === "name" ? "名前が同じ" : "近くにあって広さも同じ", " (", g.fields.length, "件)"), g.fields.map(f => /*#__PURE__*/React.createElement("div", {
    key: f.id,
    className: "num",
    style: {
      paddingLeft: 8
    }
  }, "・", f.name || "(名前なし)", " ／ ", f.areaA ? dispArea(f.areaA, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : "面積なし", " ／ ", hasPoly(f) ? "位置あり" : "位置なし", " ／ 作業 ", dupWorkCount(f.id), " 件")))))), p.fields.length === 0 && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "まだ圃場が登録されていません。上の「🗺 地図」に切り替えて「✏ 圃場を囲む」から登録してください。"), p.setExcluded && sel.size > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      alignItems: "center",
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    className: "num"
  }, sel.size, "件を選択中"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setSel(new Set()),
    style: S.smallSecondary
  }, "選択を解除"), /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      if (confirm(sel.size + "件をこの端末の一覧から外しますか？\n\n共有データと他の端末は変わりません。\n設定タブからいつでも戻せます。")) excludeIds(Array.from(sel));
    },
    style: {
      ...S.smallDanger,
      marginLeft: "auto"
    }
  }, "この端末の一覧から外す")), fieldGroups.map(g => /*#__PURE__*/React.createElement(React.Fragment, {
    key: "zone:" + g.name
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.zoneHead,
      cursor: "pointer"
    },
    onClick: () => toggleZone(g.name)
  }, isOpen(g.name) ? "▾ " : "▸ ", g.name, /*#__PURE__*/React.createElement("span", {
    style: S.zoneCount,
    className: "num"
  }, g.items.length, "圃場"), p.renameFields && /*#__PURE__*/React.createElement("button", {
    onClick: e => {
      e.stopPropagation();
      openRenumber(g);
    },
    style: {
      ...S.smallSecondary,
      marginLeft: "auto",
      padding: "4px 8px"
    },
    title: "この地区の圃場名を連番で付け直す"
  }, "🔢 連番"), p.setHidden && /*#__PURE__*/React.createElement("button", {
    onClick: e => {
      e.stopPropagation();
      setZoneVisible(g.items, g.items.every(f => isHidden(f.id)));
    },
    style: {
      ...S.smallSecondary,
      padding: "4px 8px"
    },
    title: "この地区を地図に出す／隠す"
  }, g.items.every(f => isHidden(f.id)) ? "🙈" : "👁"), p.setExcluded && /*#__PURE__*/React.createElement("button", {
    onClick: e => {
      e.stopPropagation();
      if (confirm("地区「" + g.name + "」の" + g.items.length + "件を、この端末の一覧から外しますか？\n\n共有データと他の端末は変わりません。\n設定タブからいつでも戻せます。")) excludeIds(g.items.map(f => f.id));
    },
    style: {
      ...S.smallSecondary,
      padding: "4px 8px"
    },
    title: "この地区を端末から外す"
  }, "🚫")), isOpen(g.name) && g.items.map(f => /*#__PURE__*/React.createElement("div", {
    key: f.id,
    style: S.listItem
  }, p.setExcluded && /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: selHas(f.id),
    onChange: () => selToggle(f.id),
    style: {
      width: 20,
      height: 20,
      marginRight: 8,
      flexShrink: 0
    },
    title: "選んでまとめて外す"
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      minWidth: 0
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.listTitle
  }, f.name, f.crop ? "(" + f.crop + ")" : ""), /*#__PURE__*/React.createElement("div", {
    style: S.listSub,
    className: "num"
  }, f.areaA ? dispArea(f.areaA, p.areaUnitKey) + " " + areaSuffix(p.areaUnitKey) : "面積未定", !hasPoly(f) && /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#A15E08",
      marginLeft: 6
    },
    title: "地図で囲むと、進捗地図にも出るようになります"
  }, "・位置未登録"))), p.onFocus && hasPoly(f) && /*#__PURE__*/React.createElement("button", {
    onClick: () => p.onFocus(f),
    style: S.smallSecondary,
    title: "地図でこの圃場を見る"
  }, "📍"), p.setHidden && hasPoly(f) && /*#__PURE__*/React.createElement("button", {
    onClick: () => toggleHidden(f.id),
    style: S.smallSecondary,
    title: isHidden(f.id) ? "地図に出す" : "地図から隠す"
  }, isHidden(f.id) ? "🙈" : "👁"), /*#__PURE__*/React.createElement("button", {
    onClick: () => startEdit(f),
    style: S.smallSecondary
  }, "編集"), /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      if (confirm("圃場「" + f.name + "」を削除しますか？\n(過去の記録は残ります)")) p.deleteField(f.id);
    },
    style: S.smallDanger
  }, "削除")))))));
}

// ═══════════════════ 薬剤マスタ ═══════════════════
// v8.57 で調合タブの「🧪 薬剤」に入った。中身はデータベースタブのときと同じ。
// 登録薬剤の入力・絞り込み。画面を持たない(v9.65)。新旧の画面で同じものを使う
function useChemMaster(p) {
  // 薬剤編集
  const [editChem, setEditChem] = useState(null);
  const [ec, setEc] = useState({
    form: "sc",
    use: "fungicide",
    maxUse: ""
  });
  const [cq, setCq] = useState("");
  // 薬剤の新規登録フォーム
  const [nName, setNName] = useState("");
  const [nUse, setNUse] = useState("fungicide");
  const [nForm, setNForm] = useState("sc");
  const [nMax, setNMax] = useState("");
  const [chemSearchOpen, setChemSearchOpen] = useState(false); // 登録番号検索モーダル
  const submitChem = () => {
    if (!nName.trim()) return;
    const ok = p.addChemMaster({
      name: nName.trim(),
      use: nUse,
      form: nForm,
      maxUse: nMax
    });
    if (ok === false) return;
    setNName("");
    setNMax("");
  };
  const ncq = normalizeChemName(cq);
  const chemList = ncq ? p.chemMaster.filter(c => normalizeChemName(c.name).includes(ncq)) : p.chemMaster;
  return {
    editChem,
    setEditChem,
    ec,
    setEc,
    cq,
    setCq,
    nName,
    setNName,
    nUse,
    setNUse,
    nForm,
    setNForm,
    nMax,
    setNMax,
    chemSearchOpen,
    setChemSearchOpen,
    submitChem,
    chemList
  };
}
function ChemMasterPanel(p) {
  const {
    editChem,
    setEditChem,
    ec,
    setEc,
    cq,
    setCq,
    nName,
    setNName,
    nUse,
    setNUse,
    nForm,
    setNForm,
    nMax,
    setNMax,
    chemSearchOpen,
    setChemSearchOpen,
    submitChem,
    chemList
  } = useChemMaster(p);
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "薬剤を登録"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setChemSearchOpen(true),
    style: {
      ...S.smallSecondary,
      width: "100%",
      marginBottom: 10
    }
  }, "🔢 登録番号・名称で検索して登録"), chemSearchOpen && /*#__PURE__*/React.createElement(ChemSearchModal, {
    existingNames: p.chemMaster.map(c => c.name),
    onPick: c => p.addChemMaster({
      name: c.name,
      use: c.use,
      // 登録上の剤型が「水和剤」でも、名前がフロアブルなら液体として扱う(v9.40)
      form: refineFormByName(c.name, c.form)
    }),
    onCancel: () => setChemSearchOpen(false)
  }), /*#__PURE__*/React.createElement("input", {
    value: nName,
    placeholder: "薬剤名 ※必須(下のボタンで検索登録も可)",
    onChange: e => setNName(e.target.value),
    style: S.fieldInput
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.areaGrid,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "種類"), /*#__PURE__*/React.createElement("select", {
    value: nUse,
    onChange: e => setNUse(e.target.value),
    style: S.formSelect
  }, USES.map(u => /*#__PURE__*/React.createElement("option", {
    key: u.key,
    value: u.key
  }, u.label)))), /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "剤型"), /*#__PURE__*/React.createElement("select", {
    value: nForm,
    onChange: e => setNForm(e.target.value),
    style: S.formSelect
  }, FORMS.map(f => /*#__PURE__*/React.createElement("option", {
    key: f.key,
    value: f.key
  }, f.label))))), /*#__PURE__*/React.createElement("label", {
    style: {
      ...S.areaField,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "総使用回数の上限(回)"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "numeric",
    min: "1",
    placeholder: "未入力なら既定" + CHEM_LIMIT_DEFAULT + "回",
    value: nMax,
    onChange: e => setNMax(e.target.value),
    style: S.midInput,
    className: "num"
  })), /*#__PURE__*/React.createElement("button", {
    onClick: submitChem,
    disabled: !nName.trim(),
    style: {
      ...S.primaryBtn,
      width: "100%",
      marginTop: 12,
      opacity: nName.trim() ? 1 : 0.4
    }
  }, "＋ 薬剤を登録"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, "登録した薬剤は、調合電卓の「＋ 薬剤を追加」や各薬剤欄の📋から呼び出せます。同じ名前で登録すると上書きされます。")), /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, /*#__PURE__*/React.createElement("div", {
    style: S.cardLabel
  }, "登録済みの薬剤(", p.chemMaster.length, "件)"), p.chemMaster.length > 4 && /*#__PURE__*/React.createElement("input", {
    value: cq,
    placeholder: "🔍 薬剤名で検索",
    onChange: e => setCq(e.target.value),
    style: {
      ...S.fieldInput,
      marginBottom: 10
    }
  }), p.chemMaster.length === 0 && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "まだ薬剤が登録されていません。", /*#__PURE__*/React.createElement("br", null), "上のフォームから登録するか、作業タブで薬剤を使うと自動で貯まります。"), chemList.map(c => {
    return /*#__PURE__*/React.createElement("div", {
      key: c.name,
      style: S.listItem
    }, editChem === c.name ? /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        display: "flex",
        gap: 8,
        alignItems: "center",
        flexWrap: "wrap"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: S.listTitle
    }, c.name), /*#__PURE__*/React.createElement("select", {
      value: ec.use,
      onChange: e => setEc({
        ...ec,
        use: e.target.value
      }),
      style: S.formSelect
    }, USES.map(u => /*#__PURE__*/React.createElement("option", {
      key: u.key,
      value: u.key
    }, u.label))), /*#__PURE__*/React.createElement("select", {
      value: ec.form,
      onChange: e => setEc({
        ...ec,
        form: e.target.value
      }),
      style: S.formSelect
    }, FORMS.map(f => /*#__PURE__*/React.createElement("option", {
      key: f.key,
      value: f.key
    }, f.label))), /*#__PURE__*/React.createElement("input", {
      type: "number",
      inputMode: "numeric",
      min: "1",
      value: ec.maxUse,
      onChange: e => setEc({
        ...ec,
        maxUse: e.target.value
      }),
      style: S.ratioInput,
      className: "num",
      placeholder: "上限回数"
    }), /*#__PURE__*/React.createElement("button", {
      onClick: () => {
        p.editChemMaster(c.name, {
          form: ec.form,
          use: ec.use,
          maxUse: parseFloat(ec.maxUse) || 0
        });
        setEditChem(null);
      },
      style: S.smallPrimary
    }, "保存")) : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        minWidth: 0
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: S.listTitle
    }, c.name), /*#__PURE__*/React.createElement("div", {
      style: S.listSub,
      className: "num"
    }, useLabel(c.use), " ／ ", formLabel(c.form), " ／ 使用回数の上限 ", c.maxUse ? c.maxUse + "回" : CHEM_LIMIT_DEFAULT + "回(既定)")), /*#__PURE__*/React.createElement("button", {
      onClick: () => {
        setEditChem(c.name);
        setEc({
          form: c.form,
          use: c.use || "other",
          maxUse: c.maxUse ? String(c.maxUse) : ""
        });
      },
      style: S.smallSecondary
    }, "編集"), /*#__PURE__*/React.createElement("button", {
      onClick: () => {
        if (confirm("「" + c.name + "」を削除しますか？")) p.deleteChemMaster(c.name);
      },
      style: S.smallDanger
    }, "削除")));
  })));
}


// ═══════════════════ 設定タブ ═══════════════════
// ═══════════════════ MAPタブ(圃場を地図で管理) ═══════════════════
// Google Maps JavaScript APIを動的に読み込む(1回だけ)
let __gmapsLoadPromise = null;
function loadGoogleMaps(apiKey) {
  if (window.google && window.google.maps) return Promise.resolve();
  if (__gmapsLoadPromise) return __gmapsLoadPromise;
  __gmapsLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    // marker ライブラリを足すと g.marker.AdvancedMarkerElement が使える(v9.44)。
    // 圃場の札を1オーバーレイに集約するのに使う。mapId のあるベクター地図が要る
    script.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(apiKey) + "&libraries=geometry,marker&loading=async";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      __gmapsLoadPromise = null;
      reject(new Error("load failed"));
    };
    document.head.appendChild(script);
  });
  return __gmapsLoadPromise;
}

// ═══════════════════ 地図タブ ルーター(Leaflet/Google切替) ═══════════════════
// 地図に出す圃場の色。今は「登録済みかどうか」だけが分かればよいので1色。
// 衛星写真は緑・茶が大半なので、補色側の赤が最も輪郭を追いやすい
// (以前は蛍光イエローだったが、枯れた圃場や土の色と近く見分けにくかった)。
// 輪郭は濃く、塗りは薄く。中の作物の生育状況が透けて見える濃さにしてある。
const FIELD_COLOR = {
  stroke: "#D81111",
  fill: "#FF4D4D",
  opacity: 0.12
};

// 地図を画面の残り全部に広げる。上に何が積まれているか(見出し・ボタン列・
// 切替タブ)は状態で変わるので、固定値ではなく実際の位置から測って決める。
// これをやらないと画面をスクロールしないと地図の下半分が見えない。
// Google版・Leaflet版で手順が同じなので共通化してある。違うのは
// 「大きさが変わった」と地図に伝える呼び出しだけなので resize で受け取る。
function useMapHeightFit(mapWrapRef, hidden, drawing, ready, fullMap, resize) {
  // resize は描画のたびに作り直される関数なので、依存配列には入れずrefで最新を見る
  const resizeRef = React.useRef(resize);
  resizeRef.current = resize;
  React.useLayoutEffect(() => {
    const fit = () => {
      const el = mapWrapRef.current;
      // 隠れている間(一覧表示中・他のタブを見ている間)は大きさを測れない。
      // 測ると0になって高さが潰れるので、表示に戻るまで何もしない。
      if (!el || hidden) return;
      const nav = document.querySelector("nav");
      const navH = nav ? nav.getBoundingClientRect().height : 0;
      if (fullMap) {
        // position:fixed で画面全体を覆っているので高さは指定しない
        el.style.height = "";
        resizeRef.current();
        return;
      }
      // v8.64 で器(.app-shell)の中を main だけスクロールさせる形にした。
      // 地図に使える高さは「main の下端 − 地図の上端」。
      // window.innerHeight で測るとタブバーの分だけ長く出る。
      const mainEl = el.closest ? el.closest("main") : null;
      const bottom = mainEl ? mainEl.getBoundingClientRect().bottom : window.innerHeight - navH;
      // 新しい画面は、スマホを横にしたとき地図のボタンが画面の外に出ないよう、低くてもよいことにする
      const minH = el.classList.contains("axm") && window.innerHeight <= 520 ? 130 : 240;
      let h = bottom - el.getBoundingClientRect().top - 14;
      h = Math.min(h, (mainEl ? mainEl.clientHeight : window.innerHeight - navH) - 60);
      // 作図中は下の操作パネルに手が届くよう、画面の半分ほどに抑える
      if (drawing) h = Math.min(h, Math.round(window.innerHeight * 0.5));
      el.style.height = Math.max(minH, h) + "px";
      // カードの下余白などで1画面に収まらないぶんを実測して詰める。
      // ここまでやらないと数十pxだけ縦スクロールが残る
      if (!drawing) {
        const box = mainEl || document.documentElement;
        const over = box.scrollHeight - box.clientHeight;
        if (over > 0) el.style.height = Math.max(minH, h - over) + "px";
      }
      resizeRef.current();
    };
    fit();
    // 端末の回転・ブラウザのアドレスバーの出入りでも測り直す
    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", fit);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("orientationchange", fit);
    };
  }, [hidden, drawing, ready, fullMap]);
  // 全画面のときは下部タブバーを隠す(v9.44)。特にタブレット・スマホでは
  // タブバーが覆いより手前に描かれて地図に重なるため。body のクラスで CSS 側が消す。
  React.useEffect(() => {
    if (fullMap) document.body.classList.add("map-full");else document.body.classList.remove("map-full");
    return () => document.body.classList.remove("map-full");
  }, [fullMap]);
}

// 頂点をドラッグしている最中の「面積 X a」を、指を離す前から追従させる。
// ドラッグ中に setDrawPts を呼ぶと再描画effectが走って掴んでいるマーカーごと
// 作り直されてしまう(だから既存コードは draggingRef で再描画を抑えている)。
// そこで線・面と同じやり方で、Reactの状態は触らずDOMを直接書き換える。
// 指を離すと dragend → setDrawPts → 再描画 で React が同じ値を書き直すので、
// ここで書いた文字列と最終的な表示は一致する(fmt の呼び方を揃えてあるため)。
// Google版・Leaflet版で手順がまったく同じなので共通化してある。
function useLiveAreaReadout(drawPtsRef) {
  const areaRef = React.useRef(null); // 「面積 ○ a」の数字を出している <strong>
  const warnRef = React.useRef(null); // 「⚠ 線が交差しています」の行
  const rafRef = React.useRef(0); // 予約済みの requestAnimationFrame のID(0=なし)
  // drag はマウス/指の移動のたびに飛んでくるので、そのつど面積と交差判定を
  // 計算するとカクつく。1フレーム1回に間引き、多重予約はIDの有無で弾く。
  const refreshAreaReadout = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const pts = drawPtsRef.current;
      const crossed = polygonSelfIntersects(pts);
      // 交差しているときに 0 を出すのは React 側の描画と同じ規則。
      // ここだけ実面積を出すと、指を離した瞬間に 0 へ飛んで見える。
      if (areaRef.current) areaRef.current.textContent = fmt(crossed ? 0 : polygonAreaA(pts), 2);
      // 警告行は常に描画しておき、表示/非表示だけを切り替える。
      // ドラッグ中に React に生成させることはできないため。
      if (warnRef.current) warnRef.current.style.display = crossed ? "" : "none";
    });
  };
  // 作図をやめた・タブを離れたときに予約が残ると、消えたDOMを触りにいく
  React.useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);
  return {
    areaRef,
    warnRef,
    refreshAreaReadout
  };
}

// 住所・地名を入力すると国土地理院の住所検索API(APIキー不要・全国対応)で座標を調べ、
// 地図をその場所へ移動する。Google版・無料地図版のどちらでも同じ結果になるよう、
// 検索処理そのものは共通化し、地図を動かす部分だけを onFound で受け取る。
function useAddressSearch(p) {
  const [q, setQ] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const search = async () => {
    const query = q.trim();
    if (!query || busy) return;
    setBusy(true);
    try {
      const res = await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(query));
      if (!res.ok) throw new Error("http " + res.status);
      const list = await res.json();
      if (!Array.isArray(list) || list.length === 0) {
        p.flash && p.flash("「" + query + "」が見つかりませんでした");
        return;
      }
      // 住所検索はあいまい一致なので、打った文字と違う場所に飛ぶことがある。
      // どこに移動したのかを必ず知らせないと、利用者は地図の見た目だけでは
      // 目的地に来たのか判断できず、そのまま別の場所で圃場を囲んでしまう。
      const hit = list[0];
      const coords = hit && hit.geometry && hit.geometry.coordinates;
      if (!Array.isArray(coords) || !isFinite(coords[0]) || !isFinite(coords[1])) {
        p.flash && p.flash("「" + query + "」の位置を取得できませんでした");
        return;
      }
      const title = hit.properties && hit.properties.title;
      p.onFound(coords[1], coords[0]);
      p.flash && p.flash("📍 " + (title || query) + " へ移動しました" + (list.length > 1 ? "(候補 " + list.length + "件の先頭)" : ""));
    } catch (e) {
      p.flash && p.flash("住所検索に失敗しました(オンライン環境で試してください)");
    } finally {
      setBusy(false);
    }
  };
  return { q, setQ, busy, search };
}

function AddressSearchBox(p) {
  const { q, setQ, busy, search } = useAddressSearch(p);
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      marginBottom: 8
    }
  }, /*#__PURE__*/React.createElement("input", {
    value: q,
    placeholder: "🔍 住所・地名を入力して地図を移動",
    onChange: e => setQ(e.target.value),
    onKeyDown: e => {
      if (e.key === "Enter") search();
    },
    style: {
      ...S.fieldInput,
      flex: 1
    }
  }), /*#__PURE__*/React.createElement("button", {
    onClick: search,
    disabled: busy || !q.trim(),
    style: {
      ...S.smallSecondary,
      opacity: busy || !q.trim() ? 0.5 : 1,
      flexShrink: 0
    }
  }, busy ? "検索中…" : "🔍 移動"));
}

// 地図タブの圃場一覧。Google版・Leaflet版で中身が同じなので共通化してある。
// 地区で折りたたみ、検索で絞り込み、チェックで地図の表示/非表示を切り替える。
// 圃場が数百件になっても、開いている地区のぶんしか縦に伸びない。
// 地図タブの枠(v9.68)。地図の本体はここだけが持ち、画面の新旧を替えても作り直さない。
// 囲んでいる途中で新しい画面がエラーになっても、地図と打った角が残る
function MapTabView({ v, oldTop, oldOver, oldBottom, list }) {
  const [broken, setBroken] = useState(false);
  const isNew = !broken && workUiOf(readWorkUi(), canUseAstryx()) === "new";
  const { listOnly, fullMap } = v;
  // 上に積むものが変わったら、地図の高さを測り直す(useMapHeightFit が resize を聞いている)
  React.useEffect(() => {
    window.dispatchEvent(new Event("resize"));
    if (v.placeControls && v.ready) v.placeControls(isNew);
  }, [isNew, v.status, v.ready]);
  const part = (fresh, old) => isNew ? React.createElement(WorkUiBoundary, {
    fallback: old,
    quiet: true,
    onFail: () => setBroken(true)
  }, fresh) : old;
  return React.createElement(React.Fragment, null, React.createElement("section", {
    style: isNew ? undefined : {
      ...S.card,
      padding: "10px 10px 12px"
    },
    className: "no-print"
  }, broken && React.createElement("p", {
    style: S.workUiNotice,
    role: "alert"
  }, "新しい画面を表示できなかったため、以前の画面で表示しています。記録は残っています。"), part(React.createElement(AxMapTop, { v }), oldTop), React.createElement("div", {
    ref: v.mapWrapRef,
    className: isNew ? "axm" + (fullMap ? " full" : "") + (v.drawing ? " drawing" : "") : undefined,
    style: listOnly ? {
      ...S.mapWrap,
      display: "none"
    } : fullMap ? S.mapWrapFull : S.mapWrap
  }, React.createElement("div", {
    ref: v.containerRef,
    style: fullMap ? {
      ...S.mapBox,
      borderRadius: 0,
      border: "none"
    } : S.mapBox,
    "data-map-box": ""
  }), part(React.createElement(AxMapOver, { v }), oldOver)), part(React.createElement(AxMapForm, { v }), oldBottom)), list);
}

function MapTabRouter(p) {
  if (p.mapEngine === "google") {
    if (!p.gmapKey) {
      return pickUi(React.createElement(AxMapNoKey, { p }), /*#__PURE__*/React.createElement("section", {
        style: S.card,
        className: "no-print"
      }, /*#__PURE__*/React.createElement("div", {
        style: S.cardLabel
      }, "圃場マップ"), /*#__PURE__*/React.createElement("p", {
        style: S.empty
      }, "Google マップを使うにはAPIキーの設定が必要です。", /*#__PURE__*/React.createElement("br", null), "設定タブで「Google Maps APIキー」を入力してください。"), /*#__PURE__*/React.createElement("button", {
        onClick: () => p.setTab("settings"),
        style: {
          ...S.primaryBtn,
          width: "100%",
          marginTop: 10
        }
      }, "⚙ 設定タブへ")));
    }
    return /*#__PURE__*/React.createElement(GoogleMapTab, p);
  }
  return /*#__PURE__*/React.createElement(LeafletMapTab, p);
}

// ═══════════════════ Googleマップ版 圃場マップタブ ═══════════════════
function GoogleMapTab(p) {
  const mapRef = React.useRef(null);
  const containerRef = React.useRef(null);
  const fieldOverlaysRef = React.useRef([]); // 登録済み圃場のPolygon+Label
  const drawOverlaysRef = React.useRef([]); // 作図中の頂点マーカー・線
  const gpsMarkerRef = React.useRef(null);
  const [status, setStatus] = React.useState("loading"); // loading | ready | error
  // Googleマップの読み込みをやり直した回数。Googleの地図は毎回ネットから
  // 取り直す必要があり(オフラインでは動かない)、電波の弱い圃場では起動時の
  // 1回目が失敗しやすい。失敗したまま固定されないよう、やり直せるようにする。
  const [loadAttempt, setLoadAttempt] = React.useState(0);
  const retryLoad = () => {
    setStatus("loading");
    setLoadAttempt(n => n + 1);
  };
  const [ready, setReady] = React.useState(false);
  const [drawing, setDrawing] = React.useState(false);
  const [drawPts, setDrawPts] = React.useState([]);
  const [newName, setNewName] = React.useState("");
  const [newCrop, setNewCrop] = React.useState("");
  const [newZone, setNewZone] = React.useState(""); // 作図した圃場の地区
  const [editingFieldId, setEditingFieldId] = React.useState(null); // 既存圃場を編集中ならそのID。nullなら新規作図
  // 地図タップで頂点を足すかどうか。切れるようにしてあるのは、形を整えている最中に
  // 地図を触ってしまい、離れた場所に頂点ができて消す作業が発生していたため。
  // 地図のclickリスナーは初期化時に1回だけ張るので、値はrefでも持って参照する。
  const [addMode, setAddMode] = React.useState(true);
  const addModeRef = React.useRef(true);
  const changeAddMode = v => {
    addModeRef.current = v;
    setAddMode(v);
  };
  const [hidden, setHidden] = React.useState([]); // 地図に出さない圃場ID(この画面を開いている間だけ)
  const [listOnly, setListOnly] = React.useState(false); // 一覧だけを全画面で見るモード
  const [fullMap, setFullMap] = React.useState(false); // 地図だけを画面いっぱいに出す
  const mapWrapRef = React.useRef(null); // 地図+凡例の枠。高さを実測して決める
  // 全画面のまま作図できる。作図パネルは全画面のとき、地図の上に
  // 下からのシートとして重なる(S.drawPanelFull)。
  const [gpsOn, setGpsOn] = React.useState(false);
  const [mapType, setMapType] = React.useState("hybrid"); // hybrid=衛星+地名, roadmap=地図のみ
  const drawingRef = React.useRef(false);
  const drawPtsRef = React.useRef([]);
  const [zoom, setZoom] = React.useState(15);
  const drawArea = polygonAreaA(drawPts);
  const drawCrossed = polygonSelfIntersects(drawPts);
  // 頂点をタップしたら消すモード。既定はOFF。
  // v8.58までは1回目のタップで✕に変わり、2回目で削除していた。
  // 形を直しているだけでも✕になるので、作業中に邪魔になる。
  const [delMode, setDelMode] = React.useState(false);
  const delModeRef = React.useRef(false);
  const [histLen, setHistLen] = React.useState(0); // 「1つ戻す」の有効判定に使う

  const histRef = React.useRef([]); // 作図中だけ持つ操作履歴(変更前のdrawPtsを積む)
  const draggingRef = React.useRef(false); // ドラッグ中は再描画しない(掴んだマーカーが消えるため)
  const lastEditAtRef = React.useRef(0); // 直前の頂点操作の時刻。地図のclickに化けた分を弾く
  const dragBeforeRef = React.useRef(null); // ドラッグ開始時の頂点配列(履歴に積む「変更前」)
  const drawLineRef = React.useRef(null); // 作図中の線。ドラッグ中に直接書き換える
  const drawFillRef = React.useRef(null); // 作図中の面。同上
  // 面積表示もドラッグ中はDOMを直接書き換えて追従させる(線・面と同じ理由)
  const {
    areaRef,
    warnRef,
    refreshAreaReadout
  } = useLiveAreaReadout(drawPtsRef);
  // 頂点編集を1手として確定する。履歴には「変更前」を積む
  const commitPts = (next, opt) => {
    const o = opt || {};
    const prev = o.prev || drawPtsRef.current;
    histRef.current = pushDrawHistory(histRef.current, prev);
    setHistLen(histRef.current.length);
    drawPtsRef.current = next;
    setDrawPts(next);
  };
  // ねじれを、頂点の並べ替えだけで直す。座標は1つも動かさない。
  // 自動では走らせない。凹んだ圃場では意図した形と変わりうるので、
  // 押した本人が結果を見て「↩ 1つ戻す」で戻せる形にしている。
  const fixTwist = () => {
    const cur = drawPtsRef.current;
    const next = untwistPts(cur);
    if (polygonSelfIntersects(next)) {
      // 並べ替えでは解けない形(頂点が重なっている等)。できなかったと伝えて、
      // 黙って何もしないことはしない
      p.flash && p.flash("並び順では直せませんでした。角をドラッグして直してください");
      return;
    }
    commitPts(next);
    p.flash && p.flash("角の並び順を直しました(戻すには「1つ戻す」)");
  };
  const removePt = i => {
    if (i < 0 || i >= drawPtsRef.current.length) return;
    commitPts(ptsRemove(drawPtsRef.current, i));
  };
  // 頂点を消すモードの切替。足すモードと同時にはONにしない。
  // 両方ONだと、消すつもりで地図を触ったときに頂点が増える。
  // 消すモードをやめたら、入る前の「頂点を追加」の状態に戻す。
  // 戻さないと、消し終わったあと地図をタップしても何も起きず、
  // なぜ増えないのか分からない。編集中はOFFで始まるので、
  // 一律にONに戻すのではなく覚えておいた値を使う。
  const addBeforeDelRef = React.useRef(true);
  const changeDelMode = v => {
    delModeRef.current = v;
    setDelMode(v);
    if (v) {
      addBeforeDelRef.current = addModeRef.current;
      changeAddMode(false);
    } else {
      changeAddMode(addBeforeDelRef.current);
    }
  };
  // 全消し・作図開始・やめる で使う。履歴もモードも落とす
  const resetDrawState = () => {
    histRef.current = [];
    setHistLen(0);
    drawPtsRef.current = [];
    setDrawPts([]);
    delModeRef.current = false;
    setDelMode(false);
    draggingRef.current = false;
    dragBeforeRef.current = null;
  };
  // ドラッグの終了処理。dragend からも保険のリスナーからも呼ばれるが、
  // draggingRef で入口を塞いでいるので二重に走っても履歴は1手しか積まれない
  const endDragCommit = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    lastEditAtRef.current = Date.now();
    const prev = dragBeforeRef.current;
    dragBeforeRef.current = null;
    const next = drawPtsRef.current;
    if (prev && prev !== next) {
      commitPts(next, {
        prev
      });
    } else {
      // 実際には動いていない。履歴を汚さず、マーカーの位置だけ描き直す
      const same = next.slice();
      drawPtsRef.current = same;
      setDrawPts(same);
    }
  };
  // ドラッグ中に線・面・面積表示を追従させる(マーカーは作り直さない)
  const refreshDrawShapes = () => {
    const pts = drawPtsRef.current;
    const toLL = a => ({
      lat: a[0],
      lng: a[1]
    });
    if (drawLineRef.current) drawLineRef.current.setPath((pts.length >= 3 ? [...pts, pts[0]] : pts).map(toLL));
    if (drawFillRef.current) drawFillRef.current.setPaths(pts.map(toLL));
    // 頂点・中点ハンドルの drag は全部ここを通るので、面積表示の追従もここで済ませる
    refreshAreaReadout();
  };
  // dragend を取りこぼしてもドラッグ状態が残らないようにする保険。
  // スマホではブラウザがスクロールを引き取って pointercancel で終わることがあり、
  // その場合 dragend は来ない。フラグが立ちっぱなしになると再描画effectが
  // 冒頭で抜け続け、地図が二度と更新されなくなるため必ず拾う。
  // document ではなく window に張るのは、地図ライブラリが document で受ける
  // ドラッグ終了処理(=正規の dragend)を先に走らせてから保険を効かせるため。
  React.useEffect(() => {
    if (!drawing) return;
    const onEnd = () => endDragCommit();
    const types = ["pointerup", "pointercancel", "mouseup", "touchend", "touchcancel"];
    types.forEach(t => window.addEventListener(t, onEnd));
    return () => {
      types.forEach(t => window.removeEventListener(t, onEnd));
    };
  }, [drawing]);

  // Google Maps APIを読み込んで地図を初期化。
  // loadAttempt が増えると読み込みからやり直す(mapRef があれば作り直さない)
  React.useEffect(() => {
    let cancelled = false;
    loadGoogleMaps(p.gmapKey).then(() => {
      if (cancelled || !containerRef.current || mapRef.current) return;
      const g = window.google.maps;
      let center = {
        lat: 35.0,
        lng: 137.0
      };
      let z = 5;
      const withPoly = p.fields.filter(f => f.center);
      if (withPoly.length > 0) {
        center = {
          lat: withPoly[0].center[0],
          lng: withPoly[0].center[1]
        };
        z = 17;
      }
      const map = new g.Map(containerRef.current, {
        center,
        zoom: z,
        mapTypeId: "hybrid",
        // マップIDが入っていて、かつ回転優先(mapVector)のときだけベクター地図にする。
        // 地名優先(mapVector=false)のときはマップIDを渡さない=ラスターのハイブリッドになり、
        // Googleの地名が必ず出る(回転は不可)(v9.44)。切替時は App 側の key で作り直す。
        // ベクターにすると指二本での回転が使える。headingInteractionEnabled はベクター時のみ有効(公式)。
        ...(p.gmapId && p.mapVector ? {
          mapId: p.gmapId,
          headingInteractionEnabled: true
        } : {}),
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        zoomControl: true,
        // 既定だとスマホで指 1 本で動かそうとしたときに
        // 「地図を移動させるには指 2 本で操作します」と出て地図が動かない。
        // このアプリは地図が主役で、背後のページをスクロールさせたい場面がないので、
        // 1 本指でそのまま動かせる greedy にする。
        gestureHandling: "greedy",
        maxZoom: 21
      });
      mapRef.current = map;
      map.addListener("click", e => {
        if (!drawingRef.current || draggingRef.current) return;
        if (!addModeRef.current) return; // 「頂点を追加」がOFFのときは地図を触っても増やさない
        // マーカー操作の直後に地図のclickが続くと点が増えてしまうので短時間だけ弾く
        if (Date.now() - lastEditAtRef.current < 400) return;
        commitPts([...drawPtsRef.current, [e.latLng.lat(), e.latLng.lng()]]);
      });
      // ベクター地図(mapId)はピンチ中に zoom_changed が小数倍率で連打される。
      // そのまま state に入れると、札の描画 effect が1回のピンチで何十回も走る
      // (このタブの描画は毎回オーバーレイを全消し・全再生成するので特に重い)。
      // 札の出し分けは整数バンド(scale=2^floor(zoom)・しきい値も整数)でしか
      // 変わらないので、整数に丸めて保存する。同じ整数なら React が再描画を
      // 省くため、ピンチ1回あたり倍率の段が変わった回数だけしか走らない。
      // 見える札は丸め前と同一。ラベルOFFの軽さには影響しない(v9.44)
      map.addListener("zoom_changed", () => setZoom(Math.floor(map.getZoom())));
      setZoom(Math.floor(map.getZoom()));
      setStatus("ready");
      setReady(true);
    }).catch(() => {
      if (!cancelled) setStatus("error");
    });
    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  // 失敗したあとの自動やり直し。圃場に着いて電波が入ったとき、地図タブに
  // 戻ってきたときに、利用者が何もしなくても復帰できるようにする。
  React.useEffect(() => {
    if (status !== "error") return;
    if (p.active !== false) retryLoad();
  }, [p.active]);
  React.useEffect(() => {
    if (status !== "error") return;
    const onOnline = () => retryLoad();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [status]);

  // 地図タイプ切替
  React.useEffect(() => {
    if (mapRef.current) mapRef.current.setMapTypeId(mapType);
  }, [mapType]);

  // getProjection は地図の準備ができるまで null を返す。そのときは間引けない。
  // 用意できたことに気づかないと、間引かれないままの札が残り続けるので、
  // 描き直しの依存に入れる。ここで読むのは副作用の無い取得だけ(v9.09)
  const projReady = !!(ready && mapRef.current && mapRef.current.getProjection &&
    mapRef.current.getProjection());

  // 登録済み圃場ポリゴンを再描画
  React.useEffect(() => {
    if (!ready || !mapRef.current) return;
    const g = window.google.maps;
    fieldOverlaysRef.current.forEach(removeGmOverlay);
    fieldOverlaysRef.current = [];
    const showLabel = zoom >= FIELD_LABEL_MIN_ZOOM;
    // Leaflet 版と同じ間引き(v9.02)。getProjection は準備できるまで null で、
    // そのときは間引かない(札は従来どおり出る)。Google 版は未検証
    const proj = mapRef.current.getProjection ? mapRef.current.getProjection() : null;
    const scale = Math.pow(2, Math.floor(zoom));
    const shown = p.fields.filter(f => f.polygon && f.polygon.length >= 3 && hidden.indexOf(f.id) < 0);
    const cand = [];
    shown.forEach(f => {
      const lsz = labelSizeOf(f.areaA);
      if (!(showLabel && zoom >= FIELD_LABEL_MIN_ZOOM + lsz.step) || !proj) return;
      const box = fieldLabelBox(f.name + (f.crop ? " / " + f.crop : ""),
        fieldAreaText(f, p.areaUnitKey), "", lsz.size);
      const ctr = f.center || polygonCenter(f.polygon);
      const wp = proj.fromLatLngToPoint(new g.LatLng(ctr[0], ctr[1]));
      cand.push({
        id: String(f.id),
        x: wp.x * scale,
        y: wp.y * scale,
        w: box.w,
        h: box.h,
        pri: labelPriOf(f.areaA)
      });
    });
    const keep = proj ? thinLabels(cand) : null;
    shown.forEach(f => {
      const st = FIELD_COLOR;
      const path = f.polygon.map(pt => ({
        lat: pt[0],
        lng: pt[1]
      }));
      const poly = new g.Polygon({
        paths: path,
        strokeColor: st.stroke,
        strokeWeight: 3,
        fillColor: st.fill,
        fillOpacity: st.opacity,
        map: mapRef.current,
        clickable: true
      });
      poly.addListener("click", () => {
        startEditPoly(f);
      });
      fieldOverlaysRef.current.push(poly);
      // 小さい圃場の札はもう少し寄ってから出す(v9.00)。
      // さらに、重なる札は落とす(v9.02)
      const lsz = labelSizeOf(f.areaA);
      if (showLabel && zoom >= FIELD_LABEL_MIN_ZOOM + lsz.step && (!keep || keep.has(String(f.id)))) {
        const c = f.center || polygonCenter(f.polygon);
        const nameText = f.name + (f.crop ? " / " + f.crop : "");
        const areaText = fieldAreaText(f, p.areaUnitKey);
        // この地図は p.gmapId && p.mapVector のときだけ mapId を入れてベクターに
        // している。AdvancedMarkerElement はベクター地図でしか描けないので、
        // 同じ条件のときだけ1枚に集約する(v9.44)
        if (gmAdvSupported(g, p.gmapId && p.mapVector)) {
          fieldOverlaysRef.current.push(makeGmAdvLabel(g, mapRef.current, c,
            [{ cls: "fl-name", text: nameText }, { cls: "fl-area", text: areaText }],
            lsz.size));
        } else {
          // 旧経路: ラスター地図。透明アイコン+ラベルの g.Marker を縦積み
          fieldOverlaysRef.current.push(new g.Marker({
            position: { lat: c[0], lng: c[1] },
            map: mapRef.current,
            icon: { path: 0, scale: 0 },
            label: {
              text: nameText,
              color: "#fff",
              // 面積で大きさを変える(v9.00)。Leaflet 側の CSS と揃えてある
              fontSize: lsz.size === "lg" ? "13px" : lsz.size === "md" ? "12px" : "11px",
              fontWeight: "700",
              className: "gm-field-label"
            }
          }));
          // 面積は別の札にして CSS(gm-field-area)で名前の下へずらして二行に見せる
          fieldOverlaysRef.current.push(new g.Marker({
            position: { lat: c[0], lng: c[1] },
            map: mapRef.current,
            icon: { path: 0, scale: 0 },
            label: {
              text: areaText,
              color: "#BFE3CD",
              fontSize: "11px",
              fontWeight: "600",
              className: "gm-field-area"
            }
          }));
        }
      }
    });
    // 間引きの結果は倍率で変わるので、帯(v9.00)ではなく倍率そのものを見る。
    // 帯のままだと、倍率を上げても間引きが計算し直されず、
    // 十分に寄っても落とされたままの札が出てこない
    // projReady も入れる。用意できたことに気づかないと、
    // 間引かれないままの札が残り続ける(v9.09)
  }, [ready, p.fields, Math.floor(zoom), hidden, p.areaUnitKey, projReady]); // 単位を変えたら札も描き直す

  // 作図中の頂点・線を再描画
  React.useEffect(() => {
    if (!ready || !mapRef.current) return;
    // ドラッグ中に作り直すと掴んでいるマーカーごと消えて動かせなくなる
    if (draggingRef.current) return;
    const g = window.google.maps;
    drawOverlaysRef.current.forEach(o => {
      o.setMap && o.setMap(null);
    });
    drawOverlaysRef.current = [];
    drawLineRef.current = null;
    drawFillRef.current = null;
    if (drawPts.length > 0) {
      // 頂点(ドラッグで移動。削除モードのときだけタップで消える)
      drawPts.forEach((pt, i) => {
        const sel = delMode;
        const marker = new g.Marker({
          position: {
            lat: pt[0],
            lng: pt[1]
          },
          map: mapRef.current,
          draggable: true,
          zIndex: 1000,
          label: {
            text: sel ? "✕" : String(i + 1),
            color: "#fff",
            fontWeight: "800",
            fontSize: sel ? "11px" : "9px"
          },
          icon: {
            path: g.SymbolPath.CIRCLE,
            // Leaflet版の .vtx(16px)と見た目を揃える。scaleは半径なので8。
            // 大きいと隣の頂点と重なって細かい調整ができない
            scale: 8,
            fillColor: sel ? "#8a2f1c" : "#C74E36",
            fillOpacity: 1,
            strokeColor: sel ? "#FFD9CF" : "#fff",
            strokeWeight: 1.5
          }
        });
        let moved = false; // 動かしたときは選択・削除に化けさせない
        let before = drawPtsRef.current;
        marker.addListener("dragstart", () => {
          moved = true;
          draggingRef.current = true;
          before = drawPtsRef.current;
          dragBeforeRef.current = before;
        });
        marker.addListener("drag", () => {
          // ドラッグ中に作り直すと掴んでいるマーカーごと消えるので、
          // ref と線・面だけを直接更新し setDrawPts は dragend で1回だけ呼ぶ
          const ll = marker.getPosition();
          drawPtsRef.current = ptsMove(drawPtsRef.current, i, ll.lat(), ll.lng());
          refreshDrawShapes();
        });
        marker.addListener("dragend", () => {
          if (!draggingRef.current) return; // 保険のリスナーが先に確定済み
          const ll = marker.getPosition();
          drawPtsRef.current = ptsMove(before, i, ll.lat(), ll.lng());
          endDragCommit();
        });
        marker.addListener("click", () => {
          if (moved) return;
          lastEditAtRef.current = Date.now();
          if (delModeRef.current) removePt(i);
        });
        drawOverlaysRef.current.push(marker);
      });
      // 辺の中点ハンドル(頂点より小さく薄い。ドラッグしたときだけ頂点を挿入)
      drawMidpoints(drawPts).forEach(mp => {
        const handle = new g.Marker({
          position: {
            lat: mp.lat,
            lng: mp.lng
          },
          map: mapRef.current,
          draggable: true,
          zIndex: 500,
          icon: {
            path: g.SymbolPath.CIRCLE,
            // Leaflet版の .vtx-mid(9px)と揃える
            scale: 4.5,
            fillColor: "#C74E36",
            fillOpacity: 0.45,
            strokeColor: "#fff",
            strokeWeight: 1.5,
            strokeOpacity: 0.85
          }
        });
        let moved = false;
        let before = drawPtsRef.current;
        handle.addListener("dragstart", () => {
          moved = true;
          draggingRef.current = true;
          before = drawPtsRef.current;
          dragBeforeRef.current = before;
          // 掴んだ瞬間に挿入しておくと、そのまま新しい頂点として引っ張れる
          drawPtsRef.current = ptsInsert(before, mp.edge, mp.lat, mp.lng);
        });
        handle.addListener("drag", () => {
          const ll = handle.getPosition();
          drawPtsRef.current = ptsMove(drawPtsRef.current, mp.edge + 1, ll.lat(), ll.lng());
          refreshDrawShapes();
        });
        handle.addListener("dragend", () => {
          if (!draggingRef.current) return; // 保険のリスナーが先に確定済み
          const ll = handle.getPosition();
          drawPtsRef.current = ptsInsert(before, mp.edge, ll.lat(), ll.lng());
          endDragCommit();
        });
        // 中点ハンドルは「ドラッグしたときだけ」頂点を足す(理由はLeaflet版と同じ)。
        // clickを拾わないと地図のclickになって別の場所に頂点が増えるので、
        // 受けるだけ受けて何もしない。
        handle.addListener("click", () => {
          if (moved) return;
          lastEditAtRef.current = Date.now();
        });
        drawOverlaysRef.current.push(handle);
      });
      if (drawPts.length >= 2) {
        const path = drawPts.map(pt => ({
          lat: pt[0],
          lng: pt[1]
        }));
        if (drawPts.length >= 3) path.push({
          lat: drawPts[0][0],
          lng: drawPts[0][1]
        });
        const line = new g.Polyline({
          path,
          strokeColor: "#C74E36",
          strokeWeight: 2,
          strokeOpacity: 0.9,
          map: mapRef.current,
          icons: [{
            icon: {
              path: "M 0,-1 0,1",
              strokeOpacity: 1,
              scale: 3
            },
            offset: "0",
            repeat: "10px"
          }]
        });
        drawLineRef.current = line;
        drawOverlaysRef.current.push(line);
      }
      if (drawPts.length >= 3) {
        const fillPath = drawPts.map(pt => ({
          lat: pt[0],
          lng: pt[1]
        }));
        const fillPoly = new g.Polygon({
          paths: fillPath,
          strokeOpacity: 0,
          fillColor: "#C74E36",
          fillOpacity: 0.15,
          map: mapRef.current,
          clickable: false
        });
        drawFillRef.current = fillPoly;
        drawOverlaysRef.current.push(fillPoly);
      }
    }
  }, [ready, drawPts, delMode]);
  const startDraw = () => {
    setDrawing(true);
    drawingRef.current = true;
    // 「圃場を囲む」の素早い2回目が地図に当たって、角が打たれるのを防ぐ
    lastEditAtRef.current = Date.now();
    // 新規はまず点を打つところから始まるのでONで開く
    changeAddMode(true);
    resetDrawState();
  };
  // 既存の圃場ポリゴンをタップしたときの編集開始。頂点・圃場名などを
  // 作図パネルへ読み込み、地図上では二重表示にならないよう元のポリゴンを隠す
  const startEditPoly = f => {
    if (drawingRef.current) return; // 作図中に他の圃場へ乗り換えさせない
    setDrawing(true);
    drawingRef.current = true;
    // 圃場ポリゴンのclickは地図のclickにも伝播する。何もしないと、選択に使った
    // 同じタップが「作図中の地図タップ」として処理され、5点目の頂点が紛れ込む
    lastEditAtRef.current = Date.now();
    // 既存の圃場は「形を整えに来た」場面なので、追加はOFFで開く。
    // ONのままだと地図に触れるたびに離れた場所へ頂点ができ、消す作業が発生する
    changeAddMode(false);
    resetDrawState();
    const pts = (f.polygon || []).map(pt => [pt[0], pt[1]]);
    drawPtsRef.current = pts;
    setDrawPts(pts);
    setNewName(f.name || "");
    setNewCrop(f.crop || "");
    setNewZone(f.area || "");
    setEditingFieldId(f.id);
    setHidden(h => h.indexOf(f.id) >= 0 ? h : [...h, f.id]);
  };
  const cancelDraw = () => {
    setDrawing(false);
    drawingRef.current = false;
    resetDrawState();
    setNewName("");
    setNewCrop("");
    setNewZone("");
    if (editingFieldId != null) setHidden(h => h.filter(id => id !== editingFieldId));
    setEditingFieldId(null);
    changeAddMode(true); // 次に「✏ 圃場を囲む」で始めるときのために戻しておく
  };
  // 追加・移動・削除・挿入をまとめて1手ずつ戻す
  const undoPt = () => {
    if (histRef.current.length === 0) return;
    const prev = histRef.current[histRef.current.length - 1];
    histRef.current = histRef.current.slice(0, -1);
    setHistLen(histRef.current.length);
    drawPtsRef.current = prev;
    setDrawPts(prev);
  };
  const saveDraw = () => {
    if (drawPts.length < 3 || !newName.trim()) return;
    // ねじれたまま登録すると面積が実際より小さく出るので、ここで止める
    if (polygonSelfIntersects(drawPts)) {
      p.flash && p.flash("線が交差しています。角を動かしてねじれを直してください");
      return;
    }
    // 座標は保存時に丸める。倍精度のまま貯めると、あとからチーム共有が
    // セル上限に当たって保存できなくなる(roundPts のコメント参照)。
    //
    // ただし面積は「丸める前の座標」から出す。丸めた座標から計算し直すと、
    // 作図中にパネルで見えていた面積と、保存された面積がわずかにずれる。
    // 面積は散布量やアグリノート転記に流れるので、画面で確認した値が
    // そのまま残るようにする。
    const pts = roundPts(drawPts);
    const center = roundPts([polygonCenter(drawPts)])[0];
    let areaA = Math.round(polygonAreaA(drawPts) * 100) / 100;
    // 形をまったく動かさずに保存したときは、登録されている面積をそのまま残す。
    // 計算し直すと、データベースで手入力した面積(登記簿の値など)が
    // 囲んだ形から出した値で黙って上書きされてしまう。
    // ★Finding1(v9.23): ここは p.fields(除外後のfieldsShown)ではなく
    // p.fieldsAll(生の一覧)から探す。upsertField は生の一覧に対して書き込むため、
    // 除外中の圃場を編集したときに p.fields で探すと見つからず(undefined)、
    // このガードが黙って外れて登録面積が計算値で上書きされ、そのまま共有へ
    // 送られてしまう(除外中なので編集した本人の画面には変化が見えない)。
    const editTarget = editingFieldId != null ? p.fieldsAll.find(x => x.id === editingFieldId) : null;
    if (editTarget && JSON.stringify(editTarget.polygon) === JSON.stringify(pts) && parseFloat(editTarget.areaA) > 0) {
      areaA = editTarget.areaA;
    }
    const data = {
      name: newName.trim(),
      crop: newCrop.trim(),
      area: newZone.trim(),
      areaA,
      polygon: pts,
      center
    };
    if (editingFieldId != null) {
      p.upsertField(data, editingFieldId);
    } else {
      p.addFieldWithPolygon(data);
    }
    if (newCrop.trim()) p.addCrop(newCrop.trim());
    // 全画面で新しい圃場を囲んだときは、そのまま次の圃場を囲める状態に戻す。
    // 全画面を抜けずに何枚も続けて登録する使い方(現地で一気に囲む)を想定している。
    // 既存の圃場を編集していたときは続けない(編集は1枚ずつ終わる作業のため)。
    const drawAgain = editingFieldId == null && fullMap;
    cancelDraw();
    // ここで flash は出さない。登録できたことは addFieldWithPolygon 側が
    // 面積つきで知らせており(「登録しました(◯◯a)」)、上書きすると
    // その面積の確認が消える。続けて囲めることは、1行バーが「0点」で
    // 残っていることで分かる
    if (drawAgain) startDraw();
  };
  // 一覧表示中と、他のタブを見ている間はどちらも display:none で隠れている
  const mapHidden = listOnly || p.active === false;
  useMapHeightFit(mapWrapRef, mapHidden, drawing, ready, fullMap, () => {
    if (mapRef.current && window.google) window.google.maps.event.trigger(mapRef.current, "resize");
  });
  // display:none の間はサイズを取れないので、地図に戻したら測り直させる
  React.useEffect(() => {
    if (mapHidden || !mapRef.current || !window.google) return;
    const t = setTimeout(() => {
      if (mapRef.current) window.google.maps.event.trigger(mapRef.current, "resize");
    }, 60);
    return () => clearTimeout(t);
  }, [mapHidden]);
  const toggleGps = () => {
    if (!mapRef.current || !window.google) return;
    if (gpsOn) {
      if (gpsMarkerRef.current) gpsMarkerRef.current.setMap(null);
      setGpsOn(false);
      return;
    }
    if (!navigator.geolocation) {
      p.flash && p.flash("この端末は位置情報に対応していません");
      return;
    }
    navigator.geolocation.getCurrentPosition(pos => {
      const g = window.google.maps;
      const ll = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude
      };
      if (gpsMarkerRef.current) gpsMarkerRef.current.setMap(null);
      gpsMarkerRef.current = new g.Marker({
        position: ll,
        map: mapRef.current,
        label: {
          text: "現在地",
          color: "#fff",
          fontWeight: "700"
        },
        icon: {
          path: g.SymbolPath.CIRCLE,
          scale: 10,
          fillColor: "#3B7EA1",
          fillOpacity: 1,
          strokeColor: "#fff",
          strokeWeight: 3
        }
      });
      mapRef.current.setCenter(ll);
      mapRef.current.setZoom(16);
      setGpsOn(true);
    }, () => {
      p.flash && p.flash("位置情報を取得できませんでした(権限を確認してください)");
    }, {
      enableHighAccuracy: true,
      timeout: 10000
    });
  };
  // 以前の画面。地図の上側・地図に重ねる操作・下側の3つに分けて MapTabView へ渡す(v9.68)
  const oldTop = /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.mapSegWrap
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => setListOnly(false),
    style: {
      ...S.mapSeg,
      ...(listOnly ? {} : S.segOn)
    }
  }, "地図"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setListOnly(true),
    style: {
      ...S.mapSeg,
      ...(listOnly ? S.segOn : {})
    }
  }, "圃場一覧")), /*#__PURE__*/React.createElement("div", {
    // 幅の狭い端末では折り返す。375px だと
    // 「✏ 圃場を囲む」が画面の右外(実測 433px)へ出ていた。
    style: {
      display: "flex",
      gap: 8,
      flexWrap: "wrap",
      justifyContent: "flex-end",
      minWidth: 0
    }
  }, !listOnly && /*#__PURE__*/React.createElement("button", {
    onClick: () => setFullMap(true),
    style: S.smallSecondary,
    title: "地図を全画面で見る"
  }, "⛶"), /*#__PURE__*/React.createElement("button", {
    onClick: toggleGps,
    style: {
      ...S.smallSecondary,
      ...(gpsOn ? {
        background: "#EAF3FA",
        borderColor: "#3B7EA1",
        color: "#2b5a7a"
      } : {})
    }
  }, "📍 現在地"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setMapType(mapType === "hybrid" ? "roadmap" : "hybrid"),
    style: {
      ...S.smallSecondary,
      ...(mapType === "roadmap" ? {
        background: "#FBF7EC",
        borderColor: "#E4D6AC",
        color: "#8a621f"
      } : {})
    }
  }, mapType === "hybrid" ? "🗺 地図表示" : "📷 衛星写真"), p.gmapId && /*#__PURE__*/React.createElement("button", {
    // 地名(ラスター)⇔回転(ベクター)の切替。マップID設定時のみ出す(v9.44)。
    // 進捗地図と状態を共有する。
    onClick: () => p.setMapVector(!p.mapVector),
    style: {
      ...S.smallSecondary,
      ...(!p.mapVector ? {
        background: "#EAF3FA",
        borderColor: "#3B7EA1",
        color: "#2b5a7a"
      } : {})
    },
    title: p.mapVector ? "回転優先(ベクター)。指で回せますが地名はGoogle Cloud設定次第です。押すと地名優先へ" : "地名優先(ラスター)。地名が必ず出ますが地図は回せません。押すと回転優先へ"
  }, p.mapVector ? "🧭 回転優先" : "🗺 地名優先"), !drawing ? /*#__PURE__*/React.createElement("button", {
    onClick: startDraw,
    style: S.smallPrimary
  }, "✏ 圃場を囲む") : /*#__PURE__*/React.createElement("button", {
    onClick: cancelDraw,
    style: S.smallDanger
  }, "やめる"))), !listOnly && /*#__PURE__*/React.createElement(AddressSearchBox, {
    flash: p.flash,
    onFound: (lat, lng) => {
      if (!mapRef.current || !window.google) return;
      mapRef.current.setCenter({
        lat,
        lng
      });
      mapRef.current.setZoom(17);
    }
  }), status === "loading" && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "Google マップを読み込んでいます…"), status === "error" && /*#__PURE__*/React.createElement("div", {
    style: S.settingsBox
  }, /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.empty,
      marginBottom: 10
    }
  }, "Google マップを読み込めませんでした。", /*#__PURE__*/React.createElement("br", null), "Google の地図は開くたびに通信が必要で、電波の弱い場所では失敗します。電波のある場所で「再読み込み」を押すか、電波がないところでは無料地図をご利用ください。"), /*#__PURE__*/React.createElement("div", {
    style: S.btnRow
  }, /*#__PURE__*/React.createElement("button", {
    onClick: retryLoad,
    style: S.smallPrimary
  }, "🔄 再読み込み"), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setTab("settings"),
    style: S.smallSecondary
  }, "⚙ 設定タブへ"))));
  const oldOver = fullMap && drawing && /*#__PURE__*/React.createElement("button", {
    // 作図中は下の帯を作図パネルが使うので、抜けるボタンは右上に出す。
    // 作図していないときは下の帯(S.fullBar)にまとめてある。
    onClick: () => setFullMap(false),
    style: S.mapFullExit
  }, "✕ 全画面をやめる");
  const oldBottom = /*#__PURE__*/React.createElement(React.Fragment, null, fullMap && !drawing && /*#__PURE__*/React.createElement("div", {
    style: S.fullBar,
    className: "no-print"
  }, /*#__PURE__*/React.createElement("span", {
    style: S.fullBarHint
  }, "圃場をタップすると形を直せます"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setFullMap(false),
    style: S.drawBarBtn
  }, "✕ 全画面"), /*#__PURE__*/React.createElement("button", {
    onClick: startDraw,
    style: S.fullBarPrimary
  }, "✏ 圃場を囲む")), drawing && fullMap && /*#__PURE__*/React.createElement(DrawBarFull, {
    drawPts,
    drawArea,
    drawCrossed,
    addMode,
    changeAddMode,
    delMode,
    changeDelMode,
    areaRef,
    warnRef,
    undoPt,
    histLen,
    resetDrawState,
    fixTwist,
    onCancel: cancelDraw,
    editing: editingFieldId != null,
    newName,
    setNewName,
    newCrop,
    setNewCrop,
    newZone,
    setNewZone,
    saveDraw,
    crops: p.crops,
    areas: p.areas
  }), drawing && !listOnly && !fullMap && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.settingsBox,
      marginTop: 12
    }
  }, editingFieldId != null && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.smallLabel,
      color: "#C74E36",
      fontWeight: "700",
      marginBottom: 4
    }
  }, "✎「", newName || "この圃場", "」を編集中(「この圃場を保存」を押すまでは元の圃場データは変わりません。「やめる」で編集を取り消せます)"), /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, addMode ? "地図をタップして圃場の角を順に打ちます(3点以上)。" : "いまは地図をタップしても頂点は増えません。足したいときは下の「頂点を追加」をONにしてください。", "頂点は", /*#__PURE__*/React.createElement("strong", null, "ドラッグで移動"), "。消すときは", /*#__PURE__*/React.createElement("strong", null, "「🗑 頂点を消す」をON"), "にしてから頂点をタップ。辺の中点にある小さな丸を", /*#__PURE__*/React.createElement("strong", null, "ドラッグ"), "すると頂点を足せます(触れただけでは増えません)。"), /*#__PURE__*/React.createElement("div", {
    style: S.drawInfo,
    className: "num"
  }, "頂点 ", drawPts.length, "点 ／ 面積 ", /*#__PURE__*/React.createElement("strong", {
    ref: areaRef
  }, fmt(drawCrossed ? 0 : drawArea, 2)), " a"),
  // 警告行は drawCrossed で出し分けず常に置いておき、display だけを切り替える。
  // ドラッグ中は React を動かせないので、無い要素は出しようがないため。
  /*#__PURE__*/React.createElement("div", {
    ref: warnRef,
    style: {
      ...S.drawWarn,
      display: drawCrossed ? "" : "none"
    }
  }, "⚠ 線が交差しています。このままでは面積を正しく計算できないため登録できません。下の「並び順を直す」を押すか、頂点をドラッグして直してください。"),
  // 警告と同じく、常に置いて display だけを切り替える(ドラッグ中はReactを動かせない)
  /*#__PURE__*/React.createElement("button", {
    onClick: fixTwist,
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 8,
      display: drawCrossed ? "" : "none"
    }
  }, "🔀 並び順を直す"), /*#__PURE__*/React.createElement("button", {
    onClick: () => changeAddMode(!addMode),
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 8,
      ...(addMode ? {
        background: "#FDEBE7",
        borderColor: "#C74E36",
        color: "#8a2f1c",
        fontWeight: 800
      } : {})
    }
  }, addMode ? "✏ 頂点を追加:ON(地図をタップすると増えます)" : "🔒 頂点を追加:OFF(地図をタップしても増えません)"), /*#__PURE__*/React.createElement("button", {
    onClick: () => changeDelMode(!delMode),
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 8,
      ...(delMode ? {
        background: "#FBE9E4",
        borderColor: "#C74E36",
        color: "#8a2f1c"
      } : {})
    }
  }, delMode ? "🗑 頂点を消す:ON(頂点をタップすると消えます)" : "🗑 頂点を消す:OFF"), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.btnRow,
      marginTop: 8,
      gridTemplateColumns: "1fr 1fr"
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: undoPt,
    disabled: histLen === 0,
    style: {
      ...S.secondaryBtn,
      opacity: histLen ? 1 : 0.4
    }
  }, "↩ 1つ戻す"), /*#__PURE__*/React.createElement("button", {
    onClick: resetDrawState,
    disabled: drawPts.length === 0,
    style: {
      ...S.secondaryBtn,
      opacity: drawPts.length ? 1 : 0.4
    }
  }, "全消し")), /*#__PURE__*/React.createElement("input", {
    value: newName,
    placeholder: "圃場名 ※必須",
    onChange: e => setNewName(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 10
    }
  }), /*#__PURE__*/React.createElement("input", {
    value: newCrop,
    placeholder: "作物名(任意)",
    list: "croplist-gmap",
    onChange: e => setNewCrop(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 8
    }
  }), /*#__PURE__*/React.createElement("datalist", {
    id: "croplist-gmap"
  }, p.crops.map(c => /*#__PURE__*/React.createElement("option", {
    key: c,
    value: c
  }))), /*#__PURE__*/React.createElement("input", {
    value: newZone,
    placeholder: "地区(任意)",
    list: "arealist-map",
    onChange: e => setNewZone(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 8
    }
  }), /*#__PURE__*/React.createElement("datalist", {
    id: "arealist-map"
  }, (p.areas || []).map(a => /*#__PURE__*/React.createElement("option", {
    key: a,
    value: a
  }))), /*#__PURE__*/React.createElement("button", {
    onClick: saveDraw,
    disabled: drawPts.length < 3 || !newName.trim() || drawCrossed,
    style: {
      ...S.primaryBtn,
      width: "100%",
      marginTop: 10,
      opacity: drawPts.length >= 3 && newName.trim() && !drawCrossed ? 1 : 0.4
    }
  }, drawCrossed ? "⚠ 線の交差を直してください" : (editingFieldId != null ? "この圃場を保存(" : "この圃場を登録(") + fmt(drawArea, 2) + " a)")));
  const list = listOnly && /*#__PURE__*/React.createElement(FieldMasterPanel, {
    // 一覧は圃場マスタそのもの。囲んでいない圃場も含むので p.fields を渡す
    fields: p.fields,
    // ★Finding2(v9.23): 連番振り直し(🔢)は地区全体が対象。p.fields(除外後)
    // だけで組むと、除外中の圃場が古い番号のまま残って共有データに重複名が
    // できるため、生の一覧を別途渡し、除外の有無に関わらず地区全体を拾う。
    fieldsAll: p.fieldsAll,
    works: p.works,
    upsertField: p.upsertField,
    deleteField: p.deleteField,
    renameFields: p.renameFields,
    areas: p.areas,
    crops: p.crops,
    addCrop: p.addCrop,
    areaUnitKey: p.areaUnitKey,
    hidden: hidden,
    setHidden: setHidden,
    excluded: p.excluded,
    setExcluded: p.setExcluded,
    onFocus: f => {
      setListOnly(false);
      if (mapRef.current && f.center) {
        mapRef.current.setCenter({
          lat: f.center[0],
          lng: f.center[1]
        });
        mapRef.current.setZoom(17);
      }
    }
  });
  // 新しい画面へ渡す項目。Google 版と無料地図版で名前と意味をそろえてある
  const v = {
    p, ready, listOnly, setListOnly, fullMap, setFullMap, mapWrapRef, containerRef,
    drawing, drawPts, drawArea, drawCrossed, histLen, editingFieldId, areaRef, warnRef,
    addMode, changeAddMode, delMode, changeDelMode, fixTwist, undoPt, resetDrawState,
    startDraw, cancelDraw, saveDraw, newName, setNewName, newCrop, setNewCrop, newZone, setNewZone,
    gpsOn, toggleGps,
    status, retryLoad,
    photo: mapType === "hybrid",
    toggleTile: () => setMapType(mapType === "hybrid" ? "roadmap" : "hybrid"),
    onFound: (lat, lng) => {
      if (!mapRef.current || !window.google) return;
      mapRef.current.setCenter({ lat, lng });
      mapRef.current.setZoom(17);
    },
    // Google の拡大・縮小ボタンは右下に出て、新しい画面の「圃場を囲む」と重なる。左上へ寄せる
    placeControls: isNew => {
      const pos = window.google && window.google.maps.ControlPosition;
      if (!mapRef.current || !pos) return;
      const position = isNew ? pos.LEFT_TOP : pos.RIGHT_BOTTOM;
      mapRef.current.setOptions({
        zoomControlOptions: { position },
        cameraControlOptions: { position }
      });
    }
  };
  return React.createElement(MapTabView, { v, oldTop, oldOver, oldBottom, list });
}

function LeafletMapTab(p) {
  const mapRef = React.useRef(null);
  const containerRef = React.useRef(null);
  const layersRef = React.useRef({
    fields: null,
    draw: null,
    gps: null
  });
  const tileLayerRef = React.useRef(null); // 現在のタイルレイヤー
  const [ready, setReady] = React.useState(false);
  const [drawing, setDrawing] = React.useState(false);
  const [drawPts, setDrawPts] = React.useState([]);
  const [newName, setNewName] = React.useState("");
  const [newCrop, setNewCrop] = React.useState("");
  const [newZone, setNewZone] = React.useState(""); // 作図した圃場の地区
  const [editingFieldId, setEditingFieldId] = React.useState(null); // 既存圃場を編集中ならそのID。nullなら新規作図
  // 地図タップで頂点を足すかどうか。切れるようにしてあるのは、形を整えている最中に
  // 地図を触ってしまい、離れた場所に頂点ができて消す作業が発生していたため。
  // 地図のclickリスナーは初期化時に1回だけ張るので、値はrefでも持って参照する。
  const [addMode, setAddMode] = React.useState(true);
  const addModeRef = React.useRef(true);
  const changeAddMode = v => {
    addModeRef.current = v;
    setAddMode(v);
  };
  const [hidden, setHidden] = React.useState([]); // 地図に出さない圃場ID(この画面を開いている間だけ)
  const [listOnly, setListOnly] = React.useState(false); // 一覧だけを全画面で見るモード
  const [fullMap, setFullMap] = React.useState(false); // 地図だけを画面いっぱいに出す
  const mapWrapRef = React.useRef(null); // 地図+凡例の枠。高さを実測して決める
  // 全画面のまま作図できる。作図パネルは全画面のとき、地図の上に
  // 下からのシートとして重なる(S.drawPanelFull)。
  const [gpsOn, setGpsOn] = React.useState(false);
  const [zoom, setZoom] = React.useState(15);
  const [tileMode, setTileMode] = React.useState("photo"); // "photo" | "map"
  const drawingRef = React.useRef(false);
  const drawPtsRef = React.useRef([]);
  const drawArea = polygonAreaA(drawPts);
  const drawCrossed = polygonSelfIntersects(drawPts);
  // 頂点をタップしたら消すモード。既定はOFF。
  // v8.58までは1回目のタップで✕に変わり、2回目で削除していた。
  // 形を直しているだけでも✕になるので、作業中に邪魔になる。
  const [delMode, setDelMode] = React.useState(false);
  const delModeRef = React.useRef(false);
  const [histLen, setHistLen] = React.useState(0); // 「1つ戻す」の有効判定に使う

  const histRef = React.useRef([]); // 作図中だけ持つ操作履歴(変更前のdrawPtsを積む)
  const draggingRef = React.useRef(false); // ドラッグ中は再描画しない(掴んだマーカーが消えるため)
  const lastEditAtRef = React.useRef(0); // 直前の頂点操作の時刻。地図のclickに化けた分を弾く
  const dragBeforeRef = React.useRef(null); // ドラッグ開始時の頂点配列(履歴に積む「変更前」)
  const drawLineRef = React.useRef(null); // 作図中の線。ドラッグ中に直接書き換える
  const drawFillRef = React.useRef(null); // 作図中の面。同上
  // 面積表示もドラッグ中はDOMを直接書き換えて追従させる(線・面と同じ理由)
  const {
    areaRef,
    warnRef,
    refreshAreaReadout
  } = useLiveAreaReadout(drawPtsRef);
  // 頂点編集を1手として確定する。履歴には「変更前」を積む
  const commitPts = (next, opt) => {
    const o = opt || {};
    const prev = o.prev || drawPtsRef.current;
    histRef.current = pushDrawHistory(histRef.current, prev);
    setHistLen(histRef.current.length);
    drawPtsRef.current = next;
    setDrawPts(next);
  };
  // ねじれを、頂点の並べ替えだけで直す。座標は1つも動かさない。
  // 自動では走らせない。凹んだ圃場では意図した形と変わりうるので、
  // 押した本人が結果を見て「↩ 1つ戻す」で戻せる形にしている。
  const fixTwist = () => {
    const cur = drawPtsRef.current;
    const next = untwistPts(cur);
    if (polygonSelfIntersects(next)) {
      // 並べ替えでは解けない形(頂点が重なっている等)。できなかったと伝えて、
      // 黙って何もしないことはしない
      p.flash && p.flash("並び順では直せませんでした。角をドラッグして直してください");
      return;
    }
    commitPts(next);
    p.flash && p.flash("角の並び順を直しました(戻すには「1つ戻す」)");
  };
  const removePt = i => {
    if (i < 0 || i >= drawPtsRef.current.length) return;
    commitPts(ptsRemove(drawPtsRef.current, i));
  };
  // 頂点を消すモードの切替。足すモードと同時にはONにしない。
  // 両方ONだと、消すつもりで地図を触ったときに頂点が増える。
  // 消すモードをやめたら、入る前の「頂点を追加」の状態に戻す。
  // 戻さないと、消し終わったあと地図をタップしても何も起きず、
  // なぜ増えないのか分からない。編集中はOFFで始まるので、
  // 一律にONに戻すのではなく覚えておいた値を使う。
  const addBeforeDelRef = React.useRef(true);
  const changeDelMode = v => {
    delModeRef.current = v;
    setDelMode(v);
    if (v) {
      addBeforeDelRef.current = addModeRef.current;
      changeAddMode(false);
    } else {
      changeAddMode(addBeforeDelRef.current);
    }
  };
  // 全消し・作図開始・やめる で使う。履歴もモードも落とす
  const resetDrawState = () => {
    histRef.current = [];
    setHistLen(0);
    drawPtsRef.current = [];
    setDrawPts([]);
    delModeRef.current = false;
    setDelMode(false);
    draggingRef.current = false;
    dragBeforeRef.current = null;
  };
  // ドラッグの終了処理。dragend からも保険のリスナーからも呼ばれるが、
  // draggingRef で入口を塞いでいるので二重に走っても履歴は1手しか積まれない
  const endDragCommit = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    lastEditAtRef.current = Date.now();
    const prev = dragBeforeRef.current;
    dragBeforeRef.current = null;
    const next = drawPtsRef.current;
    if (prev && prev !== next) {
      commitPts(next, {
        prev
      });
    } else {
      // 実際には動いていない。履歴を汚さず、マーカーの位置だけ描き直す
      const same = next.slice();
      drawPtsRef.current = same;
      setDrawPts(same);
    }
  };
  // ドラッグ中に線・面・面積表示を追従させる(マーカーは作り直さない)
  const refreshDrawShapes = () => {
    const pts = drawPtsRef.current;
    if (drawLineRef.current) drawLineRef.current.setLatLngs(pts.length >= 3 ? [...pts, pts[0]] : pts);
    if (drawFillRef.current) drawFillRef.current.setLatLngs(pts);
    // 頂点・中点ハンドルの drag は全部ここを通るので、面積表示の追従もここで済ませる
    refreshAreaReadout();
  };
  // dragend を取りこぼしてもドラッグ状態が残らないようにする保険。
  // スマホではブラウザがスクロールを引き取って pointercancel で終わることがあり、
  // その場合 dragend は来ない。フラグが立ちっぱなしになると再描画effectが
  // 冒頭で抜け続け、地図が二度と更新されなくなるため必ず拾う。
  // document ではなく window に張るのは、地図ライブラリが document で受ける
  // ドラッグ終了処理(=正規の dragend)を先に走らせてから保険を効かせるため。
  React.useEffect(() => {
    if (!drawing) return;
    const onEnd = () => endDragCommit();
    const types = ["pointerup", "pointercancel", "mouseup", "touchend", "touchcancel"];
    types.forEach(t => window.addEventListener(t, onEnd));
    return () => {
      types.forEach(t => window.removeEventListener(t, onEnd));
    };
  }, [drawing]);

  // タイル定義
  const TILES = {
    photo: {
      url: "https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg",
      attr: "地理院タイル",
      maxNative: 18
    },
    // 道路・地名は国土地理院の標準地図を使う。以前は OpenStreetMap のタイルサーバーを
    // 直接読んでいたが、OSMF の Tile Usage Policy が一般配布アプリからの継続的な利用
    // (systematic/heavy use)を認めていないため差し替えた。航空写真と同じ配信元になる
    map: {
      url: "https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png",
      attr: "地理院タイル",
      maxNative: 18
    }
  };

  // タイルレイヤーの切り替え
  const toggleTileMode = () => {
    const next = tileMode === "photo" ? "map" : "photo";
    setTileMode(next);
    if (!mapRef.current || !window.L) return;
    const L = window.L;
    if (tileLayerRef.current) mapRef.current.removeLayer(tileLayerRef.current);
    const t = TILES[next];
    tileLayerRef.current = L.tileLayer(t.url, {
      attribution: t.attr,
      maxZoom: 21,
      maxNativeZoom: t.maxNative
    }).addTo(mapRef.current);
  };

  // 地図の初期化(1回だけ)
  React.useEffect(() => {
    if (!window.L || !containerRef.current || mapRef.current) return;
    const L = window.L;
    // 初期表示:登録済み圃場があればその中心、なければ日本の中心付近
    let center = [35.0, 137.0];
    let z = 5;
    const withPoly = p.fields.filter(f => f.center);
    if (withPoly.length > 0) {
      center = withPoly[0].center;
      z = 17;
    }
    const map = L.map(containerRef.current, {
      zoomControl: true,
      attributionControl: true,
      maxZoom: 21
    }).setView(center, z);
    // 国土地理院 航空写真タイル(初期)
    tileLayerRef.current = L.tileLayer(TILES.photo.url, {
      attribution: TILES.photo.attr,
      maxZoom: 21,
      maxNativeZoom: TILES.photo.maxNative
    }).addTo(map);
    mapRef.current = map;
    setZoom(map.getZoom());
    layersRef.current.fields = L.layerGroup().addTo(map);
    layersRef.current.draw = L.layerGroup().addTo(map);
    layersRef.current.gps = L.layerGroup().addTo(map);
    // タップで作図
    map.on("click", e => {
      if (!drawingRef.current || draggingRef.current) return;
      if (!addModeRef.current) return; // 「頂点を追加」がOFFのときは地図を触っても増やさない
      // マーカー操作の直後に地図のclickが続くと点が増えてしまうので短時間だけ弾く
      if (Date.now() - lastEditAtRef.current < 400) return;
      commitPts([...drawPtsRef.current, [e.latlng.lat, e.latlng.lng]]);
    });
    map.on("zoomend", () => setZoom(map.getZoom()));
    setReady(true);
    setTimeout(() => map.invalidateSize(), 200);
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // 登録済み圃場ポリゴンを再描画
  React.useEffect(() => {
    if (!ready || !window.L) return;
    const L = window.L;
    const grp = layersRef.current.fields;
    grp.clearLayers();
    const showLabel = zoom >= FIELD_LABEL_MIN_ZOOM;
    const shown = p.fields.filter(f => f.polygon && f.polygon.length >= 3 && hidden.indexOf(f.id) < 0);
    // 進捗地図と同じ間引き(v9.02)。先に候補を集めて、重なるものを落とす
    const cand = [];
    shown.forEach(f => {
      // 小さい圃場の札はもう少し寄ってから出す(v9.00)
      const lsz = labelSizeOf(f.areaA);
      if (!(showLabel && zoom >= FIELD_LABEL_MIN_ZOOM + lsz.step)) return;
      const box = fieldLabelBox(f.name + (f.crop ? " / " + f.crop : ""),
        fieldAreaText(f, p.areaUnitKey), "", lsz.size);
      const ctr = f.center || polygonCenter(f.polygon);
      const pt = mapRef.current.project([ctr[0], ctr[1]], Math.floor(zoom));
      cand.push({
        id: String(f.id),
        x: pt.x,
        y: pt.y,
        w: box.w,
        h: box.h,
        pri: labelPriOf(f.areaA)
      });
    });
    const keep = thinLabels(cand);
    shown.forEach(f => {
      const st = FIELD_COLOR;
      const poly = L.polygon(f.polygon, {
        color: st.stroke,
        weight: 3,
        fillColor: st.fill,
        fillOpacity: st.opacity
      }).addTo(grp);
      if (keep.has(String(f.id))) {
        // 圃場名と面積を別の行にする。同じ行に並べると、
        // 名前に数字が入る圃場(「嘉島60」など)で面積と続きの数字に見える。
        // 名前は受け取った文字列でもあるので、必ずエスケープしてからHTMLに入れる。
        const labelText = '<span class="fl-name">' + escapeHtml(f.name) + (f.crop ? '<span class="fl-crop"> / ' + escapeHtml(f.crop) + '</span>' : "") + '</span><span class="fl-area">' + escapeHtml(fieldAreaText(f, p.areaUnitKey)) + '</span>';
        // ツールチップではなく divIcon。理由は makeFieldLabel のところ(v9.01)
        makeFieldLabel(L, f.center || polygonCenter(f.polygon), labelText, labelSizeOf(f.areaA).size).addTo(grp);
      }
      poly.on("click", () => {
        startEditPoly(f);
      });
    });
    // 間引きの結果は倍率で変わるので、帯(v9.00)ではなく倍率そのものを見る。
    // 帯のままだと、倍率を上げても間引きが計算し直されず、
    // 十分に寄っても落とされたままの札が出てこない。
    // 整数の倍率が変わったときだけ描き直す。全部作り直しても
    // 170圃場で 17ms(v9.01の実測)なので、これで足りる
  }, [ready, p.fields, Math.floor(zoom), hidden, p.areaUnitKey]); // 単位を変えたら札も描き直す

  // 作図中ポリゴンの再描画
  React.useEffect(() => {
    if (!ready || !window.L) return;
    // ドラッグ中に作り直すと掴んでいるマーカーごと消えて動かせなくなる
    if (draggingRef.current) return;
    const L = window.L;
    const grp = layersRef.current.draw;
    grp.clearLayers();
    drawLineRef.current = null;
    drawFillRef.current = null;
    if (drawPts.length > 0) {
      // 頂点(ドラッグで移動。削除モードのときだけタップで消える)
      drawPts.forEach((pt, i) => {
        const sel = delMode; // 削除モード中は全部の頂点を✕にして、押せば消えることを見せる
        const icon = L.divIcon({
          className: "vtx-icon",
          html: '<div class="vtx' + (sel ? " vtx-sel" : "") + '">' + escapeHtml(sel ? "✕" : String(i + 1)) + '</div>',
          iconSize: [16, 16],
          iconAnchor: [8, 8]
        });
        const m = L.marker(pt, {
          icon,
          draggable: true,
          zIndexOffset: 1000
        }).addTo(grp);
        let moved = false; // 動かしたときは選択・削除に化けさせない
        let before = drawPtsRef.current;
        m.on("dragstart", () => {
          moved = true;
          draggingRef.current = true;
          before = drawPtsRef.current;
          dragBeforeRef.current = before;
        });
        m.on("drag", e => {
          // ドラッグ中は ref と線・面だけを直接更新する。
          // ここで setDrawPts を呼ぶと再描画で掴んでいるマーカーが破棄されてしまう
          const ll = e.target.getLatLng();
          drawPtsRef.current = ptsMove(drawPtsRef.current, i, ll.lat, ll.lng);
          refreshDrawShapes();
        });
        m.on("dragend", e => {
          if (!draggingRef.current) return; // 保険のリスナーが先に確定済み
          const ll = e.target.getLatLng();
          drawPtsRef.current = ptsMove(before, i, ll.lat, ll.lng);
          endDragCommit();
        });
        m.on("click", () => {
          if (moved) return;
          lastEditAtRef.current = Date.now();
          if (delModeRef.current) removePt(i);
        });
      });
      // 辺の中点ハンドル(頂点より小さく薄い。ドラッグしたときだけ頂点を挿入)
      drawMidpoints(drawPts).forEach(mp => {
        const icon = L.divIcon({
          className: "vtx-icon",
          html: '<div class="vtx-mid"></div>',
          iconSize: [9, 9],
          iconAnchor: [4.5, 4.5]
        });
        const h = L.marker([mp.lat, mp.lng], {
          icon,
          draggable: true,
          zIndexOffset: 500
        }).addTo(grp);
        let moved = false;
        let before = drawPtsRef.current;
        h.on("dragstart", () => {
          moved = true;
          draggingRef.current = true;
          before = drawPtsRef.current;
          dragBeforeRef.current = before;
          // 掴んだ瞬間に挿入しておくと、そのまま新しい頂点として引っ張れる
          drawPtsRef.current = ptsInsert(before, mp.edge, mp.lat, mp.lng);
        });
        h.on("drag", e => {
          const ll = e.target.getLatLng();
          drawPtsRef.current = ptsMove(drawPtsRef.current, mp.edge + 1, ll.lat, ll.lng);
          refreshDrawShapes();
        });
        h.on("dragend", e => {
          if (!draggingRef.current) return; // 保険のリスナーが先に確定済み
          const ll = e.target.getLatLng();
          drawPtsRef.current = ptsInsert(before, mp.edge, ll.lat, ll.lng);
          endDragCommit();
        });
        // 中点ハンドルは「ドラッグしたときだけ」頂点を足す。
        // 以前はタップでも挿入していたが、形を見ようとして触れただけ・
        // 地図を動かそうとして指が乗っただけで頂点が増えてしまい、
        // 消す操作が余計に発生していた。挿入は意図の要るドラッグに限る。
        // clickを拾わないと、このタップが地図のclickとして扱われて
        // 別の場所に頂点が増えるので、受けるだけ受けて何もしない。
        h.on("click", () => {
          if (moved) return;
          lastEditAtRef.current = Date.now();
        });
      });
      if (drawPts.length >= 2) drawLineRef.current = L.polyline([...drawPts, ...(drawPts.length >= 3 ? [drawPts[0]] : [])], {
        color: "#C74E36",
        weight: 2,
        dashArray: "6 4"
      }).addTo(grp);
      if (drawPts.length >= 3) drawFillRef.current = L.polygon(drawPts, {
        color: "#C74E36",
        weight: 1,
        fillColor: "#C74E36",
        fillOpacity: 0.15
      }).addTo(grp);
    }
  }, [ready, drawPts, delMode]);
  const startDraw = () => {
    setDrawing(true);
    drawingRef.current = true;
    // 「圃場を囲む」の素早い2回目が地図に当たって、角が打たれるのを防ぐ
    lastEditAtRef.current = Date.now();
    // 新規はまず点を打つところから始まるのでONで開く
    changeAddMode(true);
    resetDrawState();
  };
  // 既存の圃場ポリゴンをタップしたときの編集開始。頂点・圃場名などを
  // 作図パネルへ読み込み、地図上では二重表示にならないよう元のポリゴンを隠す
  const startEditPoly = f => {
    if (drawingRef.current) return; // 作図中に他の圃場へ乗り換えさせない
    setDrawing(true);
    drawingRef.current = true;
    // 圃場ポリゴンのclickは地図のclickにも伝播する。何もしないと、選択に使った
    // 同じタップが「作図中の地図タップ」として処理され、5点目の頂点が紛れ込む
    lastEditAtRef.current = Date.now();
    // 既存の圃場は「形を整えに来た」場面なので、追加はOFFで開く。
    // ONのままだと地図に触れるたびに離れた場所へ頂点ができ、消す作業が発生する
    changeAddMode(false);
    resetDrawState();
    const pts = (f.polygon || []).map(pt => [pt[0], pt[1]]);
    drawPtsRef.current = pts;
    setDrawPts(pts);
    setNewName(f.name || "");
    setNewCrop(f.crop || "");
    setNewZone(f.area || "");
    setEditingFieldId(f.id);
    setHidden(h => h.indexOf(f.id) >= 0 ? h : [...h, f.id]);
  };
  const cancelDraw = () => {
    setDrawing(false);
    drawingRef.current = false;
    resetDrawState();
    setNewName("");
    setNewCrop("");
    setNewZone("");
    if (editingFieldId != null) setHidden(h => h.filter(id => id !== editingFieldId));
    setEditingFieldId(null);
    changeAddMode(true); // 次に「✏ 圃場を囲む」で始めるときのために戻しておく
  };
  // 追加・移動・削除・挿入をまとめて1手ずつ戻す
  const undoPt = () => {
    if (histRef.current.length === 0) return;
    const prev = histRef.current[histRef.current.length - 1];
    histRef.current = histRef.current.slice(0, -1);
    setHistLen(histRef.current.length);
    drawPtsRef.current = prev;
    setDrawPts(prev);
  };
  const saveDraw = () => {
    if (drawPts.length < 3 || !newName.trim()) return;
    // ねじれたまま登録すると面積が実際より小さく出るので、ここで止める
    if (polygonSelfIntersects(drawPts)) {
      p.flash && p.flash("線が交差しています。角を動かしてねじれを直してください");
      return;
    }
    // 座標は保存時に丸める。倍精度のまま貯めると、あとからチーム共有が
    // セル上限に当たって保存できなくなる(roundPts のコメント参照)。
    //
    // ただし面積は「丸める前の座標」から出す。丸めた座標から計算し直すと、
    // 作図中にパネルで見えていた面積と、保存された面積がわずかにずれる。
    // 面積は散布量やアグリノート転記に流れるので、画面で確認した値が
    // そのまま残るようにする。
    const pts = roundPts(drawPts);
    const center = roundPts([polygonCenter(drawPts)])[0];
    let areaA = Math.round(polygonAreaA(drawPts) * 100) / 100;
    // 形をまったく動かさずに保存したときは、登録されている面積をそのまま残す。
    // 計算し直すと、データベースで手入力した面積(登記簿の値など)が
    // 囲んだ形から出した値で黙って上書きされてしまう。
    // ★Finding1(v9.23): ここは p.fields(除外後のfieldsShown)ではなく
    // p.fieldsAll(生の一覧)から探す。upsertField は生の一覧に対して書き込むため、
    // 除外中の圃場を編集したときに p.fields で探すと見つからず(undefined)、
    // このガードが黙って外れて登録面積が計算値で上書きされ、そのまま共有へ
    // 送られてしまう(除外中なので編集した本人の画面には変化が見えない)。
    const editTarget = editingFieldId != null ? p.fieldsAll.find(x => x.id === editingFieldId) : null;
    if (editTarget && JSON.stringify(editTarget.polygon) === JSON.stringify(pts) && parseFloat(editTarget.areaA) > 0) {
      areaA = editTarget.areaA;
    }
    const data = {
      name: newName.trim(),
      crop: newCrop.trim(),
      area: newZone.trim(),
      areaA,
      polygon: pts,
      center
    };
    if (editingFieldId != null) {
      p.upsertField(data, editingFieldId);
    } else {
      p.addFieldWithPolygon(data);
    }
    if (newCrop.trim()) p.addCrop(newCrop.trim());
    // 全画面で新しい圃場を囲んだときは、そのまま次の圃場を囲める状態に戻す。
    // 全画面を抜けずに何枚も続けて登録する使い方(現地で一気に囲む)を想定している。
    // 既存の圃場を編集していたときは続けない(編集は1枚ずつ終わる作業のため)。
    const drawAgain = editingFieldId == null && fullMap;
    cancelDraw();
    // ここで flash は出さない。登録できたことは addFieldWithPolygon 側が
    // 面積つきで知らせており(「登録しました(◯◯a)」)、上書きすると
    // その面積の確認が消える。続けて囲めることは、1行バーが「0点」で
    // 残っていることで分かる
    if (drawAgain) startDraw();
  };

  // 一覧表示中と、他のタブを見ている間はどちらも display:none で隠れている
  const mapHidden = listOnly || p.active === false;
  useMapHeightFit(mapWrapRef, mapHidden, drawing, ready, fullMap, () => {
    if (mapRef.current) mapRef.current.invalidateSize();
  });
  // display:none の間はサイズを取れないので、地図に戻したら測り直させる
  React.useEffect(() => {
    if (mapHidden || !mapRef.current) return;
    const t = setTimeout(() => mapRef.current && mapRef.current.invalidateSize(), 60);
    return () => clearTimeout(t);
  }, [mapHidden]);

  // 現在地表示
  const toggleGps = () => {
    if (!window.L || !mapRef.current) return;
    const grp = layersRef.current.gps;
    if (gpsOn) {
      grp.clearLayers();
      setGpsOn(false);
      return;
    }
    if (!navigator.geolocation) {
      p.flash && p.flash("この端末は位置情報に対応していません");
      return;
    }
    navigator.geolocation.getCurrentPosition(pos => {
      const L = window.L;
      const ll = [pos.coords.latitude, pos.coords.longitude];
      grp.clearLayers();
      L.circleMarker(ll, {
        radius: 9,
        color: "#fff",
        weight: 3,
        fillColor: "#3B7EA1",
        fillOpacity: 1
      }).addTo(grp).bindTooltip("現在地", {
        permanent: true,
        direction: "top"
      });
      mapRef.current.setView(ll, 16);
      setGpsOn(true);
    }, () => {
      p.flash && p.flash("位置情報を取得できませんでした(権限を確認してください)");
    }, {
      enableHighAccuracy: true,
      timeout: 10000
    });
  };
  // 以前の画面。地図の上側・地図に重ねる操作・下側の3つに分けて MapTabView へ渡す(v9.68)
  const oldTop = /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: S.mapSegWrap
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => setListOnly(false),
    style: {
      ...S.mapSeg,
      ...(listOnly ? {} : S.segOn)
    }
  }, "地図"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setListOnly(true),
    style: {
      ...S.mapSeg,
      ...(listOnly ? S.segOn : {})
    }
  }, "圃場一覧")), /*#__PURE__*/React.createElement("div", {
    // 幅の狭い端末では折り返す。375px だと
    // 「✏ 圃場を囲む」が画面の右外(実測 433px)へ出ていた。
    style: {
      display: "flex",
      gap: 8,
      flexWrap: "wrap",
      justifyContent: "flex-end",
      minWidth: 0
    }
  }, !listOnly && /*#__PURE__*/React.createElement("button", {
    onClick: () => setFullMap(true),
    style: S.smallSecondary,
    title: "地図を全画面で見る"
  }, "⛶"), /*#__PURE__*/React.createElement("button", {
    onClick: toggleGps,
    style: {
      ...S.smallSecondary,
      ...(gpsOn ? {
        background: "#EAF3FA",
        borderColor: "#3B7EA1",
        color: "#2b5a7a"
      } : {})
    }
  }, "📍 現在地"), /*#__PURE__*/React.createElement("button", {
    onClick: toggleTileMode,
    style: {
      ...S.smallSecondary,
      ...(tileMode === "map" ? {
        background: "#FBF7EC",
        borderColor: "#E4D6AC",
        color: "#8a621f"
      } : {})
    }
  }, tileMode === "photo" ? "🗺 地図表示" : "📷 衛星写真"), !drawing ? /*#__PURE__*/React.createElement("button", {
    onClick: startDraw,
    style: S.smallPrimary
  }, "✏ 圃場を囲む") : /*#__PURE__*/React.createElement("button", {
    onClick: cancelDraw,
    style: S.smallDanger
  }, "やめる"))), !listOnly && /*#__PURE__*/React.createElement(AddressSearchBox, {
    flash: p.flash,
    onFound: (lat, lng) => {
      if (!mapRef.current) return;
      mapRef.current.setView([lat, lng], 17);
    }
  }), !window.L && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "地図ライブラリを読み込めませんでした。オンラインで開き直してください。"));
  const oldOver = fullMap && drawing && /*#__PURE__*/React.createElement("button", {
    // 作図中は下の帯を作図パネルが使うので、抜けるボタンは右上に出す。
    // 作図していないときは下の帯(S.fullBar)にまとめてある。
    onClick: () => setFullMap(false),
    style: S.mapFullExit
  }, "✕ 全画面をやめる");
  const oldBottom = /*#__PURE__*/React.createElement(React.Fragment, null, fullMap && !drawing && /*#__PURE__*/React.createElement("div", {
    style: S.fullBar,
    className: "no-print"
  }, /*#__PURE__*/React.createElement("span", {
    style: S.fullBarHint
  }, "圃場をタップすると形を直せます"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setFullMap(false),
    style: S.drawBarBtn
  }, "✕ 全画面"), /*#__PURE__*/React.createElement("button", {
    onClick: startDraw,
    style: S.fullBarPrimary
  }, "✏ 圃場を囲む")), drawing && fullMap && /*#__PURE__*/React.createElement(DrawBarFull, {
    drawPts,
    drawArea,
    drawCrossed,
    addMode,
    changeAddMode,
    delMode,
    changeDelMode,
    areaRef,
    warnRef,
    undoPt,
    histLen,
    resetDrawState,
    fixTwist,
    onCancel: cancelDraw,
    editing: editingFieldId != null,
    newName,
    setNewName,
    newCrop,
    setNewCrop,
    newZone,
    setNewZone,
    saveDraw,
    crops: p.crops,
    areas: p.areas
  }), drawing && !listOnly && !fullMap && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.settingsBox,
      marginTop: 12
    }
  }, editingFieldId != null && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.smallLabel,
      color: "#C74E36",
      fontWeight: "700",
      marginBottom: 4
    }
  }, "✎「", newName || "この圃場", "」を編集中(「この圃場を保存」を押すまでは元の圃場データは変わりません。「やめる」で編集を取り消せます)"), /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, addMode ? "地図をタップして圃場の角を順に打ちます(3点以上)。" : "いまは地図をタップしても頂点は増えません。足したいときは下の「頂点を追加」をONにしてください。", "頂点は", /*#__PURE__*/React.createElement("strong", null, "ドラッグで移動"), "。消すときは", /*#__PURE__*/React.createElement("strong", null, "「🗑 頂点を消す」をON"), "にしてから頂点をタップ。辺の中点にある小さな丸を", /*#__PURE__*/React.createElement("strong", null, "ドラッグ"), "すると頂点を足せます(触れただけでは増えません)。"), /*#__PURE__*/React.createElement("div", {
    style: S.drawInfo,
    className: "num"
  }, "頂点 ", drawPts.length, "点 ／ 面積 ", /*#__PURE__*/React.createElement("strong", {
    ref: areaRef
  }, fmt(drawCrossed ? 0 : drawArea, 2)), " a"),
  // 警告行は drawCrossed で出し分けず常に置いておき、display だけを切り替える。
  // ドラッグ中は React を動かせないので、無い要素は出しようがないため。
  /*#__PURE__*/React.createElement("div", {
    ref: warnRef,
    style: {
      ...S.drawWarn,
      display: drawCrossed ? "" : "none"
    }
  }, "⚠ 線が交差しています。このままでは面積を正しく計算できないため登録できません。下の「並び順を直す」を押すか、頂点をドラッグして直してください。"),
  // 警告と同じく、常に置いて display だけを切り替える(ドラッグ中はReactを動かせない)
  /*#__PURE__*/React.createElement("button", {
    onClick: fixTwist,
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 8,
      display: drawCrossed ? "" : "none"
    }
  }, "🔀 並び順を直す"), /*#__PURE__*/React.createElement("button", {
    onClick: () => changeAddMode(!addMode),
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 8,
      ...(addMode ? {
        background: "#FDEBE7",
        borderColor: "#C74E36",
        color: "#8a2f1c",
        fontWeight: 800
      } : {})
    }
  }, addMode ? "✏ 頂点を追加:ON(地図をタップすると増えます)" : "🔒 頂点を追加:OFF(地図をタップしても増えません)"), /*#__PURE__*/React.createElement("button", {
    onClick: () => changeDelMode(!delMode),
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 8,
      ...(delMode ? {
        background: "#FBE9E4",
        borderColor: "#C74E36",
        color: "#8a2f1c"
      } : {})
    }
  }, delMode ? "🗑 頂点を消す:ON(頂点をタップすると消えます)" : "🗑 頂点を消す:OFF"), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.btnRow,
      marginTop: 8,
      gridTemplateColumns: "1fr 1fr"
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: undoPt,
    disabled: histLen === 0,
    style: {
      ...S.secondaryBtn,
      opacity: histLen ? 1 : 0.4
    }
  }, "↩ 1つ戻す"), /*#__PURE__*/React.createElement("button", {
    onClick: resetDrawState,
    disabled: drawPts.length === 0,
    style: {
      ...S.secondaryBtn,
      opacity: drawPts.length ? 1 : 0.4
    }
  }, "全消し")), /*#__PURE__*/React.createElement("input", {
    value: newName,
    placeholder: "圃場名 ※必須",
    onChange: e => setNewName(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 10
    }
  }), /*#__PURE__*/React.createElement("input", {
    value: newCrop,
    placeholder: "作物名(任意)",
    list: "croplist-map",
    onChange: e => setNewCrop(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 8
    }
  }), /*#__PURE__*/React.createElement("datalist", {
    id: "croplist-map"
  }, p.crops.map(c => /*#__PURE__*/React.createElement("option", {
    key: c,
    value: c
  }))), /*#__PURE__*/React.createElement("input", {
    value: newZone,
    placeholder: "地区(任意)",
    list: "arealist-map",
    onChange: e => setNewZone(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 8
    }
  }), /*#__PURE__*/React.createElement("datalist", {
    id: "arealist-map"
  }, (p.areas || []).map(a => /*#__PURE__*/React.createElement("option", {
    key: a,
    value: a
  }))), /*#__PURE__*/React.createElement("button", {
    onClick: saveDraw,
    disabled: drawPts.length < 3 || !newName.trim() || drawCrossed,
    style: {
      ...S.primaryBtn,
      width: "100%",
      marginTop: 10,
      opacity: drawPts.length >= 3 && newName.trim() && !drawCrossed ? 1 : 0.4
    }
  }, drawCrossed ? "⚠ 線の交差を直してください" : (editingFieldId != null ? "この圃場を保存(" : "この圃場を登録(") + fmt(drawArea, 2) + " a)")));
  const list = listOnly && /*#__PURE__*/React.createElement(FieldMasterPanel, {
    // 一覧は圃場マスタそのもの。囲んでいない圃場も含むので p.fields を渡す
    fields: p.fields,
    // ★Finding2(v9.23): 連番振り直し(🔢)は地区全体が対象。p.fields(除外後)
    // だけで組むと、除外中の圃場が古い番号のまま残って共有データに重複名が
    // できるため、生の一覧を別途渡し、除外の有無に関わらず地区全体を拾う。
    fieldsAll: p.fieldsAll,
    works: p.works,
    upsertField: p.upsertField,
    deleteField: p.deleteField,
    renameFields: p.renameFields,
    areas: p.areas,
    crops: p.crops,
    addCrop: p.addCrop,
    areaUnitKey: p.areaUnitKey,
    hidden: hidden,
    setHidden: setHidden,
    excluded: p.excluded,
    setExcluded: p.setExcluded,
    onFocus: f => {
      setListOnly(false);
      if (mapRef.current && f.center) mapRef.current.setView(f.center, 16);
    }
  });
  // 新しい画面へ渡す項目。Google 版と無料地図版で名前と意味をそろえてある
  const v = {
    p, ready, listOnly, setListOnly, fullMap, setFullMap, mapWrapRef, containerRef,
    drawing, drawPts, drawArea, drawCrossed, histLen, editingFieldId, areaRef, warnRef,
    addMode, changeAddMode, delMode, changeDelMode, fixTwist, undoPt, resetDrawState,
    startDraw, cancelDraw, saveDraw, newName, setNewName, newCrop, setNewCrop, newZone, setNewZone,
    gpsOn, toggleGps,
    status: window.L ? "ready" : "nolib",
    photo: tileMode === "photo",
    toggleTile: toggleTileMode,
    onFound: (lat, lng) => {
      if (mapRef.current) mapRef.current.setView([lat, lng], 17);
    }
  };
  return React.createElement(MapTabView, { v, oldTop, oldOver, oldBottom, list });
}

// 設定タブの各カードで使う、開閉できる見出し(タップで展開/折りたたみ)

function collapsibleHead(title, isOpen, onClick) {
  return /*#__PURE__*/React.createElement("button", {
    onClick: onClick,
    style: {
      width: "100%",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      background: "transparent",
      border: "none",
      padding: 0,
      marginBottom: isOpen ? 12 : 0,
      cursor: "pointer",
      textAlign: "left"
    }
  }, /*#__PURE__*/React.createElement("span", {
    // 閉じているときに cardLabel の下余白が残り、文字が上に寄っていた(v9.48)
    style: {
      ...S.cardLabel,
      marginBottom: 0
    }
  }, title), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 13,
      color: "#7A877E",
      flexShrink: 0,
      marginLeft: 8,
      transform: isOpen ? "rotate(180deg)" : "none"
    },
    "aria-hidden": true
  }, "▾"));
}


function progressDiffLine() {
  const d = load(PROGRESS_DIFF_KEY, null);
  if (!d || !d.runs) return null;
  const ok = !d.diffs;
  return /*#__PURE__*/React.createElement("p", {
    style: { ...S.note, marginTop: 8 }
  }, "進捗地図の照合(開発用・" + (d.ver || "?") + "以降): ", /*#__PURE__*/React.createElement("strong", null,
    "照合 " + d.runs + " 回 / 差分 " + (d.diffs || 0) + " 回"),
    ok ? " — サーバーの進捗を使わず、受信した作業だけで同じ地図が作れています。"
       : " — 違いが出ています: " + (d.sample || []).map(x =>
           "圃場" + x.field + "(" + x.why + (x.a === undefined ? "" :
             " 進捗=" + String(x.a) + " / 受信=" + String(x.b)) + ")").join("、"));
}

// 設定タブの文章。新しい画面と以前の画面で同じものを出す(v9.67)
const SETTINGS_ASK = {
  update: "アプリを最新版に更新します。\n保存されているデータ(圃場・作業記録・設定)は消えません。\n\n電波のある場所で実行してください。よろしいですか？",
  chemdb: "この端末に取り込んだ農薬データを削除します。\n農薬の検索ができなくなります(取り込み直せば戻ります)。よろしいですか？",
  erase: "この端末に保存されているデータ(圃場・作業記録・APIキーなど)をすべて消去します。\n送信済みの記録はSupabaseのデータベース(とスプレッドシートの写し)に残ります。\nこの操作は取り消せません。よろしいですか？"
};
const SETTINGS_NOTE = {
  shareWhere: "画面右上の表示からも切り替えられます。",
  share: "オフにすると、この端末は送りも受け取りもしません。記録は今までどおり端末に残り、オンに戻すと圃場と薬剤は自動で送られます(作業予定と実績は作業タブのボタンで送ってください)。アプリを閉じてもこの設定は残ります(常時つないでいる接続は無く、送るときだけ通信しているため、閉じても切断は起きません)。",
  team: "チームコードは、一緒に作業する端末で同じ文字列にします。大文字と小文字は区別されます。",
  pull: "短くするほど、他の端末の予定や進捗が早く手元に出ます。そのぶん通信の回数は増えます(変わりがなければ中身はほとんど流れません)。まずは30秒で使ってみて、遅ければ短くしてください。画面を裏に回している間と、調合・設定タブを開いている間は取りに行きません。",
  sync: "圃場と薬剤は、登録・編集・削除した時点で自動的に送られます。このボタンは、圏外だったときの送り直しと、他の端末が入れた分を今すぐ受け取るためのものです。変わったものだけをやりとりするので、他の端末が足した圃場や薬剤を消しません。",
  resend: "作業タブの送信ボタンを押す運用です(v9.38以降、自動では送りません)。ここは圏外だったときの送り直し用です。「作業予定」は登録した圃場(予定)を、「実績」は散布し終えた圃場を送ります。どちらも作業タブのボタンと中身は同じです。",
  privacy: "共有・送信される内容は、圃場名・作物・面積・圃場の位置情報(地図で囲んだ緯度経度)・地区・薬剤・作業記録・記録者名と、この端末を区別するための端末ID(初回起動時に作られる意味のない文字列で、機種や電話番号とは無関係です)です。作業者の現在地は送信しません。送信先は、このアプリ用のSupabaseのデータベースだけです(スプレッドシートへは、チームのGoogleスプレッドシートのスクリプトがそこから写します)。このアプリの作者を含む第三者には送信されません。",
  unit: "入力は面積=a、薬量=Lで行い、表示だけこの単位に変換されます。1反=10a、1町=100a、1ha=100a。",
  tank: "散布車の水タンクの容量を控えておく欄です。現在の版では、この値を使う表示はありません。",
  chemdb: "農薬の登録番号・名称・成分での検索に使うデータです。先に上の「共有とチーム」でチームコードを入れてから、電波のある場所で取り込んでください。一度取り込めば、以降は圏外でも検索できます。取り込めないときは、管理者にデータが置かれているか確認してください。",
  source: "出典: 独立行政法人農林水産消費安全技術センター(FAMIC)「農薬登録情報ダウンロード」を加工して作成。農薬名は各社の商標または登録商標です。取り込んであるのは特定時点のデータで、登録情報は変わります。使用前に必ずラベルを確認してください。",
  excluded: "共有データには残っています。この端末の一覧と地図に出さないだけです。",
  map: "Google マップに切り替えると、地図タブで衛星写真と道路・地名を同時に表示できます。APIキーはこの端末の中にだけ保存され、ソースコード(GitHub)には一切含まれません。ただし地図を読み込むたびにGoogleのサーバーへは送信されるため、Google Cloud Consoleでドメイン制限(HTTPリファラー制限)を必ず設定してください。",
  mapid: "地図を指二本で回したいときだけ入れてください。Google Cloud Console の「マップの管理」でマップIDを新しく作り、種類に「ベクター」を選んで「ローテーション」にチェックを入れたものを貼り付けます(「チルト」は入っていても入っていなくても構いません。このチェックのとおりに効きます)(APIキーと同じプロジェクトで作ってください)。空のままなら今までどおりの地図で、回転はできません。※ 衛星写真をベクター地図で出したときの見え方はこちらでは未検証です。合わなければこの欄を空にして保存すれば戻ります。無料地図(国土地理院)側は回転に対応していません。",
  update: "通常は自動で最新版に切り替わりますが、スマホでいつまでも画面が変わらないときはこのボタンを押してください。保存されているデータ(圃場・作業記録・設定・APIキー)は消えません。電波のある場所で実行してください。押すと画面が再読み込みされます。",
  erase: "圃場・作業記録・APIキーなど、この端末に保存されているすべてのデータを削除します。端末を手放す・譲渡する前に実行してください。送信済みの記録はSupabaseのデータベースに残ります。この操作は取り消せません。誤タップ防止のため、「消去」と入力するまで消えません。",
  season: "この日以降の散布実績だけを農薬の使用回数として数えます。作期が変わったらこの日付を更新すると、カウントが0からやり直しになります(過去の記録は消えません)。使用回数の上限は薬剤ごとに「🧮薬剤登録・希釈計算」タブの「登録薬剤」で登録できます。登録していない薬剤は既定の" + CHEM_LIMIT_DEFAULT + "回で警告します。",
  workui: "この端末だけの設定です。画面の上と下のタブと、すべてのタブに効きます。「作業圃場(地図)」の地図まわりは、どちらを選んでも同じです。切り替えても、記録と入力した内容は変わりません。",
  workuiOff: "この端末のブラウザは新しい画面に対応していないため、以前の画面を使います。"
};
const teamChangedText = from => "チームコードを「" + from + "」から変えています。前のチームで登録した圃場・作業・薬剤はこの端末に残ったままで、そのまま編集すると新しいチームへ送られます。持ち込みたくなければ、共有をオフにするか、対象の圃場を先に外してください。";
const APP_GUIDE = [{
  title: "📱 画面の上と下",
  desc: "下のタブは、左から「希釈計算」(薬剤登録・希釈計算)、「作業」(作業予定・進捗確認)、「圃場」(圃場登録・圃場一覧)、「防除記録」、「設定」です。画面右上には「共有中」「チーム未設定」「共有オフ」「圏外」のどれかが出ます。「共有中」以外は赤い字です。押すと、電波・共有・チーム・アプリの版を確かめられ、共有の入切もここで行います。選んでいる作業日に未送信の実績があると「実績送信」が出ます。以前の画面に戻すときは、設定タブの「画面の新旧」で「以前の画面」を選びます。"
}, {
  title: "🧮 薬剤登録・希釈計算タブ(起動画面。以下「調合タブ」)",
  desc: "アプリを開いたときの最初の画面です。「調合電卓」では、希釈倍率と総量(または面積×10aあたりの散布量)から、水と各薬剤の量を計算します。薬剤欄の「選ぶ」から登録薬剤を呼び出せます。前回と同じ組み合わせは「前回と同じ薬液を読み込む」で入ります。作業タブで決めた薬剤が電卓と違うときは「○月○日の薬剤を使う」が出て、1回で読み込めます。混用の確認をするときは「使用液量の範囲を入れる」を押し、ラベルの使用液量を薬剤ごとに入れます。このタブはタンク1杯分を計算する電卓で、記録に残る薬剤は作業タブの「薬剤」で決めます。「登録薬剤」では、「登録番号・名称で探す」か「手で入れて登録」で、薬剤名・種類・剤型・総使用回数の上限を登録します。一覧の薬剤を押すと、編集と削除ができます。"
}, {
  title: "🚁 作業予定・進捗確認タブ(以下「作業タブ」)",
  desc: "その日に回る圃場を決め、地図を見ながら実績を入力して送信します。「本日の作業圃場登録」の①圃場 ②薬剤 ③投下量 ④予定を共有 の順に進め、済んだら「圃場を決定して次へ」などのボタンで次の手順が開きます。圃場は「追加」を押した順に入り、地区を選ぶとまとめて追加できます。薬剤は「前回と同じ薬液を使う」「登録薬剤から」「手入力で追加」のどれかで入れ、希釈倍率を確かめます。投下量(L/10a)を入れて「面積から計算して次へ」を押すと、圃場ごとの予定薬液量(面積÷10×投下量)が出ます。④の「作業予定を共有」で、他の端末にも予定が届きます。現場の操作は「作業圃場(地図)」で行います。圃場をタップして「🚗 この圃場へナビ」「✓ 散布済にする」「🚁 実績入力」「− 本日の作業から外す」を選びます。実績入力では散布量を入れます。散布面積は圃場に登録された面積が記録されるので、直すときは圃場一覧の「編集」を使ってください。地図の色は、緑=実施済、赤=未実施、青=前日までに済、黄=対象外です。「✓ 散布済にする」は、予定の散布量をそのまま実散布量として記録します。実際の量が違うときは「🚁 実績を直す」で直してください。前日のやり残しは「直近2日のやり残し ◯圃場を引き継ぐ」で今日に入れられます(薬剤と投下量は入れ直してください)。作業後は「実績を送信」を押します。いちばん下の「記録の書き出し」から、アグリノート転記・CSV出力・印刷ができます。使いにくいときは、設定タブの「画面の新旧」で以前の画面に戻せます。切り替えても記録は変わりません(以前の画面では、ボタンの名前と並びが少し違います)。現在地は地図に出すためだけに使い、チームの端末・データベース・スプレッドシートには送りません(地図の表示では国土地理院やGoogleと通信します)。"
}, {
  title: "🗺 圃場登録・圃場一覧タブ(以下「地図タブ」)",
  desc: "衛星写真上で圃場を囲んで登録できます。地図エンジンは設定タブで「無料地図(Leaflet)」と「Google マップ」を切り替えられます(既定は無料地図)。どちらで登録した圃場も共通のデータとして扱われ、エンジンを切り替えても圃場は消えません。「圃場を囲む」を押してから地図をタップすると角が打たれ、打った角はドラッグで動かせます。「地図の角を」で「足す」「動かす」「消す」を選びます。「動かす」のときは、地図をタップしても角が増えません。形を整えている最中に地図を触って離れた場所に角ができるのを防げます(登録済みの圃場をタップして編集を始めたときは、最初から「動かす」です)。「消す」のときは、角をタップするとその場で消えます。角と角の間に出る小さな丸をドラッグすると、その辺の途中に角を足せるので、四角形以外の形も囲めます(触れただけでは増えません)。「1つ戻す」で、足す・動かす・消すを1手ずつ戻せます。3点以上打つと面積が自動計算されます。圃場名を入力して「この圃場を登録」で保存すると圃場マスタにも自動登録されます。無料地図では国土地理院の衛星写真と国土地理院の標準地図(道路・地名)を、Googleマップでは衛星写真と道路・地名を同時表示(hybrid)と地図表示を切り替えられます。地図の右上の「現在地」で、今いる場所を地図に出せます。「住所・地名で地図を動かす」に住所や地名を入れると、その場所へ地図がジャンプします(国土地理院の住所検索を使うためAPIキー不要で、無料地図・Googleマップの両方で使えます)。PC・タブレットでは地図がフルワイドで大きく表示されます。「🚗 ナビ」でGoogleマップアプリのナビが起動します。登録済みの圃場は赤い輪郭で表示されます。衛星写真は緑や茶が大半なので、赤が最も輪郭を追いやすいためです。中の作物の様子が見えるよう、塗りは薄く輪郭は濃くしてあります。拡大すると圃場名・作物名・面積の札が出ます。地図は画面の縦幅いっぱいに自動で広がるので、スクロールせずに全体を見られます。地図の右上の「全画面」を押すと、見出しや下のタブも隠して地図だけになり、「戻す」で元に戻ります。全画面のまま「圃場を囲む」で囲み、「名前を入れて登録へ」で登録すると、続けて次の圃場を囲めます。圃場をタップすれば、全画面のまま形を直せます。圃場の一覧は、上の「圃場一覧」に切り替えると出ます。地区ごとに開き、圃場を押すと、地図で見る・編集・地図から隠す・この端末の一覧から外す・削除が下から出ます。地区ごとの連番や、まとめて隠す・外す操作は「この地区をまとめて操作」にあります。地図から隠した圃場は、アプリを開き直すと元に戻ります。Googleマップを使うには設定タブでAPIキーの登録が必要です。"
}, {
  title: "📖 防除記録タブ",
  desc: "散布済の記録を一覧で見るタブです。「絞り込み」を押すと、チーム・期間(今シーズン/今月/全期間/期間を指定)・圃場・薬剤名で絞れます。閉じていても、今の条件が1行で出ます。その下に、散布回数・圃場数・合計面積・散布量と、薬剤ごとの使用量が出ます。圃場名を押すと、その圃場の履歴になり、薬剤ごとの使用回数を上限と並べて確かめられます。上限に達した薬剤は赤で出ます。スマホでは日付ごとに、パソコンなど幅の広い画面では表で出します。「CSV」で書き出し、「印刷」で紙やPDFにできます(どちらも、絞り込んだ記録を全件出します)。別のチームコードを入れると、そのチームの記録を読み込んで表示します(記録はこの端末に保存しませんが、入力したコードは選択肢に残ります)。0件のときはコードの打ち間違いを確かめてください。"
}, {
  title: "📋 圃場マスタ・薬剤マスタの置き場所",
  desc: "圃場の一覧は地図タブの「圃場一覧」、薬剤の一覧は調合タブの「登録薬剤」にあります。圃場は地図で「圃場を囲む」から登録し、圃場一覧で編集・削除します。圃場名・作物名・面積・地区を登録します。「地区」は圃場をまとめる任意の名前で、一覧の見出しや作業タブの一括追加に使います。薬剤は「登録薬剤」で登録するほか、作業タブで使うと自動で貯まります。「総使用回数の上限」を登録すると、上限に近づいたときに画面の上に警告が出ます(未登録のときの3回は仮の値です。必ず製品ラベルの総使用回数を登録してください)。"
}, {
  title: "⚙ 設定タブ",
  desc: "「共有とチーム」で記録者名とチームコードを入れます。同じチームコードの端末どうしで記録を共有します。チームコードを知っている人は記録を読み書きできるので、推測されにくい文字列にしてください。ほかに、表示単位(面積 a/ha/反/町、薬量 L/mL/kg/g)、作物マスタ、農薬データの取り込み、地図の設定、アプリの更新ができます。見出しの下に、今の設定が出ます(APIキーは出ません)。「詳しい設定を表示」を押すと、送り直し・接続テスト・農薬の使用回数の作期・データの全消去などが出ます。"
}, {
  title: "📡 送信とバックアップ",
  desc: "圃場と薬剤は、登録・編集・削除した時点で自動で送られます。ただし圏外やチームコードを入れる前に登録した分は、あとから自動では送り直されません。電波のある所で、設定タブの「詳しい設定を表示」→「同期と送り直し」→「🔁 今すぐ同期する」を押してください。作業予定と実績は自動では送られません。作業前は「☁ 作業予定を共有」、散布後は「☁ 実績を送信」を押してください。圏外でも記録は端末に残るので、電波が戻ってから押せば送れます。送った記録はSupabaseのデータベースに入り、Googleスプレッドシートの控えへは1時間ごとに写ります。作業予定と実績を送り直したいときは、設定タブの「詳しい設定を表示」→「同期と送り直し」を使います。"
}];
const APP_HISTORY = [{
  ver: "v9.01",
  date: "2026-08",
  isNew: true,
  notes: [
    "⚡ 札を出しているときの重さを直しました。札の作り方を変え、**170枚で 886ms → 17ms(52倍)** になりました(ブラウザで実測)",
    "🔍 原因: Leaflet の札(ツールチップ)は中央に寄せるために1枚ごとに自分の大きさをブラウザに測らせていました。枚数が増えると二乗的に遅くなります(30枚 65ms / 60枚 244ms / 128枚 995ms)。大きさを測らせない作り方に変えました(30枚 2.3ms / 60枚 6.3ms / 128枚 11.4ms)",
    "※ 見た目は変わっていません。進捗地図と圃場登録タブの両方に入っています",
    "📅 進捗地図がさかのぼる日数を 3日 → **2日(今日と前日)** にしました。青(前日までに済)に出るのも、「やり残しを引き継ぐ」の対象も、前日1日だけになります",
    "🧪 検査を 496 → 503 件に増やしました"
  ]
}, {
  ver: "v9.00",
  date: "2026-08",
  notes: [
    "🏷 札を出す倍率を、圃場の広さで分けました。大きい圃場(30a以上)は今までどおり、中くらい(10～30a)はもう一段、小さい圃場(10a未満)はもう二段寄ってから出ます",
    "🔍 引いた状態では、札のほうが圃場より大きくなっていました。倍率15では 5a の圃場は一辺 5.6px、5a の圃場に 60～90px の札が付くため、隣と重なってどれがどれか分からなくなっていました",
    "🔤 札の文字の大きさも広さで変えました(大 13px / 中 12px / 小 11px)。寄ったときに、どれが大きな圃場かが一目で分かります",
    "※ 面積を登録していない圃場は「大」扱いで、今までどおり出ます。寄っても名前が出ない圃場ができないようにしています",
    "※ 進捗地図と圃場登録タブの地図の両方に入れてあります。札が出始める倍率は地図ごとに違うので(進捗地図は15、圃場登録は16)、それぞれの基準から中は1段、小は2段寄ってからになります",
    "🧪 検査を 466 → 496 件に増やしました"
  ]
}, {
  ver: "v8.99",
  date: "2026-08",
  notes: [
    "🐞 端末ごとに違う作業者名が出ていた不具合を直しました。作業を送るときに、すでに付いている記録者名をその端末の名前で上書きしていたためです",
    "🔍 具体例: A が済ませた圃場を B が受け取り、B が数量を直すと、サーバーの名前が B に入れ替わりました。B の手元は A のままなので、A の画面には B、B の画面には A が出る状態になっていました",
    "👤 今後は「実施済みを押したとき」に一度だけ名前を付け、あとはそのまま運びます。数量を直しても変わりません。取り消したときは名前も消え、押し直した人の名前になります",
    "⚠ すでにサーバーに入っている間違った名前は自動では直りません。その圃場の「散布済」を一度取り消して押し直すと、押した人の名前になります",
    "🗑 設定タブの「☁↑ 端末→共有へ保存」を外しました。全データを1つのセル(上限 45,000文字)に入れる作りで、170圃場なら1日ぶんで 96,587文字(実測)になり、押しても必ず失敗していました。「☁↓ 共有→端末へ読込」は残してあります",
    "🧪 検査を 452 → 466 件に増やしました"
  ]
}, {
  ver: "v8.98",
  date: "2026-08",
  notes: [
    "⚡ 進捗の取得と差分取得が、毎回「作業」シートを全部読んでいたのをやめました。日付の列を先に見て、要る行だけを読みます。170圃場を100日使った想定で 408,000セル → 29,264セル(実測)。シーズン後半に進捗地図が重くなるのを防ぎます",
    "⚡ 台帳(防除記録)への送信をまとめ送りにしました。170圃場に実績を入れた日は、従来 340回の往復を順番に待っていましたが、7回になります。※スプレッドシート側の Code.gs を差し替えて再デプロイしてください(古いままでも自動で従来の1件ずつに戻ります)",
    "👤 札に出す名前を「最後に実施済みを押した人」に変えました(v8.97 は「先に済ませた人」でした)",
    "🧮 記録者ごとの実績表が「作業リストを開く」の中に入っていて見つからなかったのを、地図の下に常に出すようにしました",
    "🧪 検査を 436 → 452 件、シート側を 135 → 162 件に増やしました"
  ]
}, {
  ver: "v8.97",
  date: "2026-08",
  notes: [
    "👤 進捗地図の札に、散布を済ませた人の名前を出すようにしました。実施済(緑)と前日までに済(青)のときだけ出ます。未実施には名前が入っていないので出しません",
    "🐞 これまで吹き出しに出ていた記録者名が、他の端末がやった作業でも自分の名前になっていた不具合を直しました。受け取った名前をこの端末の記録者名で上書きしていました",
    "🕑 同じ日に2人が同じ圃場を済ませたときは、先に済ませたほうの名前を出します。これまでは実績の日付しか保存しておらず先後を決められなかったので、刻まで保存するようにしました。※スプレッドシート側の Code.gs を差し替えて再デプロイしてください",
    "🧮 作業タブの「記録」に、その日の実績を記録者ごとにまとめた表(圃場数・合計面積・合計散布量)を追加しました。「CSV」で書き出せます。分ける鍵は各端末の「記録者名」なので、表記が違うと別の行になります",
    "🐞 「作業」シートの実績入力日時の列だけ書式を固定していなかったのを直しました。入れた日付がシート側で日付型に変換されていました",
    "🧪 検査を 411 件 → 432 件、シート側を 127 件 → 135 件に増やしました"
  ]
}, {
  ver: "v8.96",
  date: "2026-08",
  notes: [
    "🐞 v8.95 の不具合を修正しました。進捗地図で圃場をタップしても「✓ 散布済にする」が出ない、押しても色が変わらない、という状態でした。現場でご迷惑をおかけしました",
    "🔍 原因: v8.95 で進捗の取得範囲を3日に広げたとき、吹き出しが対象の作業を探す条件まで3日前になっていました。引き継いで今日入れた圃場は3日前に作業が無いのでボタンが出ず、出た圃場でも3日前の作業の実績が変わるだけで今日の色は動きませんでした",
    "🧪 見逃した理由: 吹き出しがどの作業を選ぶかを、これまで一度も検査していませんでした。今回その選び方を切り出して検査を12件足しています。壊れた状態に戻すと8件落ちることを確認しました",
    "🔧 あわせて、この日の作業件数と「サーバーから外す」の確認文も3日前を指していたのを直しました"
  ]
}, {
  ver: "v8.95",
  date: "2026-08",
  notes: [
    "🔵 進捗地図に「前日までに済」(青)を足しました。今日の作業に入っていなくても、直近3日のうちに散布し終えた圃場は青で出ます。170圃場を数日かけて回るとき、済んだ場所へまた向かわずに済みます",
    "↩ 作業タブの「圃場を追加」に「↩ 直近3日のやり残し ◯圃場を引き継ぐ」を足しました。前の日に済んでいない圃場だけを、その日のリストに入れます。押す前に件数と圃場名を出します",
    "🧪 引き継ぐのは圃場だけです。薬剤と投下量は空で始まります。希釈倍率はその日の投下量で決まる作りなので、前日の値をそのまま使うと用量を外します。入れ直しは「↩ 前回と同じ薬液」で1押しです",
    "📗 前の日の記録はそのまま残ります。引き継いでも前日の地図は前日のままです",
    "⚠ 同じ日に同じ圃場を2件入れて片方だけ済ませた場合、その圃場は引き継ぎの対象になりません(一度は撒いた圃場と見なすため)。必要なら手で足してください",
    "※ スプレッドシート側(Code.gs)の差し替えは不要です。日付の範囲で取る仕組みは元から入っていました"
  ]
}, {
  ver: "v8.94",
  date: "2026-08",
  notes: [
    "📍 現在地が出ていないとき、進捗地図に「📍 位置情報を使う」が出るようになりました。押すと位置情報の確認が出ます。許可すればその場で現在地が出ます",
    "🐞 一度「許可しない」を選ぶと、端末の設定で許可し直してもアプリを開き直すまで現在地が出ませんでした。断られた時点で測位を止めたきり、始め直していなかったためです。許可された時点で始め直します",
    "⚠ すでに拒否している場合、ブラウザは二度と確認を出しません。その場合は「⚠ 位置情報が拒否されています」と出て、端末の設定から戻す案内をします",
    "📍 全画面の📍も、現在地が出ていないときは許可を求める側に回ります。押しても何も起きない状態をなくすためです",
    "※ 現在地が出ているときは何も出しません(青い丸が出ていることが答えなので)"
  ]
}, {
  ver: "v8.93",
  date: "2026-08",
  notes: [
    "📱 全画面のボタンを、地図の右わきに縦一列で置きました。絵文字だけの小さなボタン4つです(✕ 全画面をやめる ／ 📍 現在地 ／ ⊙ 今日の圃場 ／ 🏷 札の出し入れ)",
    "🔍 原因が分かりました。iPhoneでは見出しとタブバーが全画面の覆いより手前に描かれるため、画面の上下に置いたボタンはその裏に回ります。上端に置いたv8.89も、下端に置いたv8.90〜8.92も、これで見えなくなっていました",
    "📐 その状況を作って確かめました。上端・下端に置いたものはどれも押せず(手前にヘッダーやタブバーのボタンがいる)、右わきに置いたものは4つとも押せます。393x852(iPhone15相当)・360x780・852x393(横向き)・1280x720で確認しています",
    "※ ボタンが小さいので、長押しすると名前が出ます"
  ]
}, {
  ver: "v8.92",
  date: "2026-08",
  notes: [
    "📱 iPhone15の全画面でボタンが出ない件に手を入れました。画面に貼り付ける置き方(position:fixed)をやめ、地図の下に場所を取って並べる形にしました。場所を実際に占めるので、画面外や何かの裏へ押し出されようがありません",
    "⚠ この症状は手元で再現できていません。原因を突き止めたのではなく、原因になりうる仕組みそのものをやめた形です。直っているかは実機で確かめてください",
    "📐 393x852(iPhone15相当)・360x780・768x1024・852x393(横向き)で、4つとも画面内に出ることを確かめています"
  ]
}, {
  ver: "v8.91",
  date: "2026-08",
  notes: [
    "⚡ 進捗地図の45秒ごとの取り直しで、変わった圃場だけを描き直すようにしました。これまでは中身が1つも変わっていなくても全部作り直しており、そのたびに画面が止まっていました",
    "⚡ 実測で200圃場のとき、1回あたり 173.7ms → 0.40ms(何も変わっていないとき)になります。1枚だけ散布済になった場合でもその1枚しか触りません",
    "🏷 これで札を出したままでも引っかかりにくくなります。「🏷 札なし」はこれまでどおり使えます",
    "※ 色・吹き出しの中身(実散布量・記録者・入力日)・圃場の出入り・面積の単位・札の切替は、すべて変化として拾います。拾い漏らすと「届いているのに地図が変わらない」になるため、検査を21件足しました"
  ]
}, {
  ver: "v8.90",
  date: "2026-08",
  notes: [
    "📱 全画面のときの操作ボタンを、右上から下の帯に移しました。スマホで上の2つが見出しの裏に回って押せなくなっていました",
    "📐 360px幅(狭い部類のスマホ)・375px・タブレット(768px)・PC(1280px)・横向き(375x390)の5つで、4つとも画面内に収まることを確かめています",
    "👆 ボタンの高さは45pxあり、指で押す的として十分な大きさを確保しています",
    "※ 「⊙ 今日の圃場へ」は幅の都合で「⊙ 今日の圃場」になりました。働きは同じです"
  ]
}, {
  ver: "v8.89",
  date: "2026-08",
  notes: [
    "🏷 進捗地図に「🏷 札あり / 🏷 札なし」を付けました。圃場名と面積の札を消せます。全画面でも右上から切り替えられます",
    "🐢 札は見た目ほど安くありません。進捗地図は45秒ごとに全部描き直しますが、PCでの実測で200圃場のとき、札なし 3.5ms に対し札あり 173.7ms かかります(50圃場で 1.4ms→28.2ms、400圃場で 7.6ms→537.5ms)。圃場数に対して加速度的に増え、スマホはこれより数倍遅くなります",
    "※ 札を消しても、圃場をタップすれば名前・面積・実績はこれまでどおり吹き出しに出ます",
    "🔧 選んだ状態は端末に残ります(既定は札あり)"
  ]
}, {
  ver: "v8.88",
  date: "2026-08",
  notes: [
    "📍 進捗地図に現在地を出しっぱなしにしました。これまでは「📍 現在地」を押した瞬間だけ測っていましたが、散布中に見たいのは「自分がいま、どの圃場にいるか」で、それは歩いている間ずっと要ります",
    "📍 印のまわりの薄い円は測位の精度です。円が大きいときは位置がずれている可能性があります",
    "📍 追いかけて地図を動かすことはしません。少し先の圃場を見ようとするたびに引き戻されると使えないためです。寄せたいときは「📍 現在地」を押してください",
    "📍 全画面でも「📍 現在地」と「⊙ 今日の圃場へ」を押せるようにしました。全画面にすると上のツールバーごと隠れて、押したい場面なのに手が届きませんでした",
    "🔋 進捗地図を閉じると測位を止めます。開いている間だけ動きます",
    "📍 位置情報はこれまでどおり地図に出すためだけに使い、スプレッドシートにも他の端末にも送信しません"
  ]
}, {
  ver: "v8.87",
  date: "2026-08",
  notes: [
    "☁ 共有をオフからオンに戻したとき、送信より先に受信が走っていたのを直しました。押し込みは1.5秒待つ作りで、受け取りだけ即座に走っていたためです",
    "※ オフの間にためた変更が消えることはありませんが、送信のきっかけを失って次の編集まで残っていました"
  ]
}, {
  ver: "v8.86",
  date: "2026-08",
  notes: [
    "🆔 同じ日・同じ圃場の2件目(午前と午後で分けた等)を、2台が同時に作ると片方が消えていたのを直しました。連番をその端末の中だけで数えていたため、どちらも「2件目」になってIDが衝突していました",
    "※ 1件目はこれまでどおり端末をまたいで1件にまとまります。2件目以降だけ端末で分かれます",
    "※ 既にある作業のIDは変わりません。過去の記録も台帳もそのままです"
  ]
}, {
  ver: "v8.85",
  date: "2026-08",
  notes: [
    "👥 「防除記録」シートを記録IDだけで探していたため、別チームが同じ日に同じ圃場を入れると互いの行を書き換えていたのを直しました。チームコードの列が増えます",
    "※ スプレッドシート側の Code.gs を差し替えて再デプロイしてください",
    "※ これまでに書かれた行はチーム欄が空のまま出ます。散布済にする・取り消すたびに1行ずつ埋まります",
    "☁ 受信の取りこぼしを塞ぎました。他の端末が送っている最中にこちらが受け取ると、その1件が二度と配られないことがありました。受信の基準時刻を少し手前に取り、書き込み中だったものを次回もう一度配ります",
    "※ 送信が2分を超えて長引く場合は、それでも取りこぼす余地が残ります(完全ではありません)",
    "🧪 検査を 178件 → 199件、GAS側を 100件 → 127件 に増やしました"
  ]
}, {
  ver: "v8.84",
  date: "2026-08",
  notes: [
    "⚠ 端末の保存領域がいっぱいで保存できなかったときに、赤い帯を出すようにしました。これまでは黙って失敗しており、画面には入ったように見えて、アプリを開き直して初めて消えているのに気づく状態でした",
    "※ 帯は自分で閉じるまで消えません。失うのがその日の作業なので、一瞬の表示だと見逃します",
    "📄 CSVの書き出しで、固形剤の量が「mL」になっていたのを「g」に直しました。画面は v8.78 で切り替えたのに、CSVだけ残っていました",
    "※ 数値自体は変わりません(1mL = 1g で計算しています)。ただし渡された人が粉剤を計量カップで量ると量が狂います。粉は必ずはかりで量ってください",
    "🧪 端末側の検査を 171件 → 178件 に増やしました"
  ]
}, {
  ver: "v8.83",
  date: "2026-08",
  notes: [
    "🚦 進捗地図の色を、圃場単位ではなく作業単位で数えるようにしました。同じ圃場にその日の作業が2件あるとき、前は片方が済んだ時点で緑になっていました",
    "⚠ 実績を入れた圃場を「＋「〇〇」の○圃場をまとめて追加」でもう一度入れると起きていました。午前と午後で分けて撒く日に、残りが緑で隠れます。緑は「終わった」と読まれるので、赤が余分に出るのと違って危ない側でした",
    "📍 地図の吹き出しに「この日の作業 ○件（○件済）」を出しました(2件以上のときだけ)。地図は圃場単位で塗るため、色だけでは何件残っているかが見えません",
    "✓ 吹き出しの「散布済にする」「実績入力」が、まだ済んでいない作業を先に拾うようになりました。前は先頭の1件を決め打ちで取っていたため、2件目に手が届きませんでした",
    "※ 散布済のチェックを外したときに緑のまま戻らなかったのも、同じ理屈でした。こちらも直っています",
    "🧪 端末側の検査を 161件 → 171件 に増やしました"
  ]
}, {
  ver: "v8.82",
  date: "2026-08",
  notes: [
    "📖 使い方ガイドと画面の案内が、無くなったタブを指していたのを直しました。v8.61 で「データベースタブ」をなくしたあとも、ガイドにはその節が丸ごと残っていました",
    "⚠ 圃場が0件のときに出る案内が「データベースタブの🌾圃場で登録してください」のままでした。初めて使う人が最初に見る画面です",
    "📡 送信の説明を実際の動きに合わせました。台帳(防除記録)への送信はその日ぶんだけ・手動ですが、ガイドは「全データを送信」「電波が戻ると自動で再送」と書いていました",
    "※ 文言だけの変更です。計算・送受信・データは変わっていません"
  ]
}, {
  ver: "v8.81",
  date: "2026-08",
  notes: [
    "🧹 削除した作業・圃場・薬剤の行を、30日過ぎたらシートから捨てるようにしました。削除しても行自体は残る作りなので、放っておくと増え続けます",
    "※ 30日は「削除を他の端末に伝えるための猟予期間」です。1ヶ月以上アプリを開かない端末があると、その端末が古い作業を押し戻すことがあります",
    "🧪 GASの検査を 94件 → 100件 に増やしました"
  ]
}, {
  ver: "v8.80",
  date: "2026-08",
  isNew: true,
  notes: [
    "🐞 進捗地図が赤いまま戻らない原因を見つけました。シートの行数が上限(既定1000行)に達しており、送信が丸ごと例外で落ちていました",
    "⚠ 進捗の送信は「新しい作業＋削除の墓標」を1回で送るため、満杯になると削除まで一緒に失敗します。これが「何度直しても未実施が消えない」の正体でした",
    "🔧 送信の前にシートの行を伸ばすようにしました(Code.gs)",
    "🧹 この端末に無いのにサーバーに残っている作業を、進捗地図から外せるようにしました。これまでは端末から作業が消えた時点で、アプリから二度と触れませんでした",
    "※ スプレッドシートの Code.gs を差し替えて再デプロイしてください。アプリ側だけ更新しても直りません",
    "🧪 GASの検査を 88件 → 94件 に増やしました(行数上限を再現する形を追加)"
  ]
}, {
  ver: "v8.79",
  date: "2026-08",
  isNew: true,
  notes: [
    "🚗 進捗地図で圃場をタップしたときの吹き出しに「🚗 この圃場へナビ」を追加しました。現場は「向かう → 撒く → 記録」の順なので先頭に置いてあります",
    "※ 作業リストの「🚗 ナビ」と同じで、Googleマップのナビを現在地から目的地へ開きます。地図で囲んでいない圃場はボタンが薄くなり、登録方法を案内します"
  ]
}, {
  ver: "v8.78",
  date: "2026-08",
  isNew: true,
  notes: [
    "🐞 削除が他の端末に伝わらない不具合を直しました。送信中に外した圃場の削除が一緒に捨てられていました",
    "🐞 外した作業を入れ直すと、古い削除が追いかけてきて消す不具合を直しました。薬剤を同じ名前で登録し直したときも同じでした",
    "🐞 実績メモが、自分で送った行を受け取り直したときに空になる不具合を直しました",
    "⚖ 水和剤・顕粒水和剤・水溶剤・粒剤などの固形剤を「g」表示にしました。これまで画面は「mL」、アグリノート転記は「kg」で食い違っていました(数値自体は同じです)",
    "🐞 チームコードを変えたとき、新しいチームに前からあるデータが届かない不具合を直しました",
    "⚠ チームコードを変えても、前のチームで登録した圃場・作業・薬剤は端末に残ります。設定タブに警告を出すようにしました(勝手には消しません)",
    "🧪 検査を 137件 → 152件 に増やしました"
  ]
}, {
  ver: "v8.77",
  date: "2026-08",
  isNew: true,
  notes: [
    "🐞 スプレッドシートの行を探す鍵を「チーム＋ID」にしました。IDだけで探していたため、チームの違う行を上書きしてしまうことがありました",
    "⚠ 具体的には(1)端末のチームコードを変えたあとに作業を触ると、前のチームの行が新しいチームへ移ってしまう (2)別のチームが同じ日に同じ圃場を入れると互いの行を消し合う、の2つです。(2)は v8.73 で作業IDを「日付＋圃場ID」から決めたことで起きるようになったものです",
    "※ スプレッドシート側の Code.gs を差し替えて再デプロイしてください。アプリ側だけ更新しても直りません",
    "🧪 チームが違えば同じIDでも別の行になることを確かめるテストを追加しました(GASテスト 83件 → 88件)"
  ]
}, {
  ver: "v8.76",
  date: "2026-08",
  notes: ["🌾 「⚙ 今日の準備」を「本日の作業圃場登録」に名前を変えました", "🗑 「🗑 この日をすべて外す」を、作業リストの中から「本日の作業圃場登録」の中へ移しました。登録する場所とやり直す場所が同じになります。一覧を開く必要はありません"]
}, {
  ver: "v8.75",
  date: "2026-08",
  notes: ["🐞 進捗地図が、圃場タブを一度開くまで白いままになる不具合を直しました。地図を作る処理が1回限りで、最初の読み込みに失敗すると二度とやり直さなかったためです。圃場タブを開くとそちらのやり直しで地図の部品が揃い、戻ってきたときに初めて出ていました", "🗺 今は進捗地図自身がやり直します。読み込めなければ4秒後に、地図ができていなければ2.5秒後に、自分でもう一度作ります(無料地図・Googleマップの両方)"]
}, {
  ver: "v8.74",
  date: "2026-08",
  notes: [
    "🚦 作業タブを進捗地図に一本化しました。「📋 作業一覧 / 🚦 進捗地図」の切替をなくし、地図を常に出します",
    "🚁 実績入力も地図から開けます。圃場をタップして「🚁 実績入力」(入力済みなら「🚁 実績を直す」)。吹き出しから、追加・外す・散布済・実績入力の4つができます",
    "📋 順送りナビ・並べ替え・まとめ散布・タンク補給の区切り・実績の一括入力・アグリノート転記・CSV・印刷は消していません。地図の下の「📋 作業リストを開く」に畳んであります(既定は閉じています)",
    "⚠ 投下量未入力の警告と順送りナビは、地図のときも上に出るようにしました",
    "🐞 進捗地図の吹き出しに出る入力日を、必ず日付の形(2026-08-27)で出すようにしました。実績入力日が空のときに更新日時をそのまま出していたためです。※ スプレッドシート側の Code.gs を差し替えて再デプロイしてください"
  ]
}, {
  ver: "v8.73",
  date: "2026-08",
  notes: [
    "🐞 端末AとBが同じ日に同じ圃場を登録すると、共有後に同じ圃場が2行に増える不具合を直しました。作業のIDを端末ごとの時刻で採番していたためです。「日付＋圃場ID」から決めるようにしたので、どの端末で作っても同じ１行になります(共有をオフにしている間に両方で登録しても同じです)",
    "⚠ それ以前に増えてしまった分は残るので、同じ圃場が2件入っているときは作業一覧に知らせを出します。どちらを残すかは人が決めてください(こちらで自動で消すことはしません)",
    "🚦 進捗地図で圃場をタップすると、「＋ 本日の作業に追加」「− 本日の作業から外す」が出るようにしました。圃場の出し入れのためだけに作業一覧へ戻る必要がなくなります。押した直後に取り直すので、その場で色が変わります",
    "⚙ 「本日の作業圃場登録」(投下量・本日の薬剤・圃場の追加)を、進捗地図のときでも上に出すようにしました。畳んであるので地図は狭くなりません",
    "☁ 進捗地図の下にも送信ボタンを置きました。地図を見ながら作業を終えられます",
    "🚦 作業タブの既定の表示を「🚦 進捗地図」にしました。実績入力・並べ替え・アグリノート転記は「📋 作業一覧」側に残してあります。一度切り替えれば、その端末には選んだ方が残ります"
  ]
}, {
  ver: "v8.72",
  date: "2026-08",
  notes: ["🐞 「🗑 選択して削除」と「🗑 この日をすべて外す」で外した圃場が、進捗地図で未実施(赤)のままになる不具合を修正しました。スプレッドシート側の行を消す印(墓標)を積んでいなかったためです。1件ずつの「外す」には入っていたので、「外す」なら対象外(黄)に戻るのに「選択して削除」だと戻らない、という差になっていました", "🧪 同じ穴がまた開かないよう、作業を消す道が必ず墓標を積んで送ることを確かめるテストを追加しました(自己テスト 121件 → 130件)"]
}, {
  ver: "v8.71",
  date: "2026-08",
  notes: ["📍 進捗地図に「📍 現在地」を付けました。押すと今いる場所を測って、そこへ地図が飛びます(倍率17)。地図タブの現在地と違って出し入れはせず、押すたび測り直します。散布中に自分の場所を見失ったときに使います(無料地図・Googleマップの両方)", "📍 位置情報は地図を寄せるためだけに使い、これまでどおりスプレッドシートにも他の端末にも送信しません"]
}, {
  ver: "v8.70",
  date: "2026-08",
  notes: ["🗺 作業タブの進捗地図だけマップIDが効いていなかったのを直しました。地図タブと進捗地図は中身が別の地図で、v8.68 では進捗地図側へマップIDを渡し忘れていたため、こちらだけ回せませんでした", "🗺 マップIDを保存した時点で両方の地図を作り直すようにしました。地図は一度作るとラスターかベクターかを変えられないため、これまでは保存してもアプリを読み直すまで回せませんでした"]
}, {
  ver: "v8.69",
  date: "2026-08",
  notes: ["🚦 共有をオフにしているとき、進捗地図に「設定タブで『送信先URL』と『チームコード』を入れてください」と出ていたのを直しました。どちらも入っているのに設定タブへ案内される状態で、原因にたどり着けませんでした。今は「共有がオフです」と出ます", "⚙ 共有オフのときの案内文が2か所に別々に書かれていたのを1か所にまとめました(片方だけ直して文言がずれるのを防ぐため)"]
}, {
  ver: "v8.68",
  date: "2026-08",
  notes: ["☁ 画面右上に共有の入切ボタンを付けました。「☁ 共有オン / 🚫 共有オフ」を押すだけで切り替わります。設定タブの奥まで行かなくても、散布中にその場で止められます(設定タブの「送信・共有」にも同じボタンがあります)", "🚫 オフの間は、この端末は送りも受け取りもしません。圃場・薬剤・作業予定の自動共有、進捗の送信、台帳への「☁ 全データを送信」、古い方式の「☁↑ 端末→共有へ保存 / ☁↓ 共有→端末へ読込」がすべて止まります。記録は今までどおり端末に残ります", "☁ オンに戻すと、オフの間にたまった未送信ぶんを自動で送り、最新を取り直します", "⚙ この設定は端末に残ります。アプリを閉じても消えません。そもそも常時つないでいる接続は無く、送るときだけ通信しているので、アプリを閉じても共有が切れることはありません(閉じている間は自動の送受信が動かないだけです)"]
}, {
  ver: "v8.67",
  date: "2026-08",
  notes: [
    "🚦 散布済のチェックを「🚦 進捗地図」に移しました。地図で圃場をタップして「✓ 散布済にする」を押すとその場で緑に変わります。もう一度タップすれば「↩ 散布済を取り消す」。実散布量を入れてあるときだけ確認を出します",
    "📋 作業一覧の行頭にあった散布済チェックを外し、一覧側は実績入力だけに戻しました。その日の作業に入っていない圃場は地図からチェックできません(圃場の追加はこれまでどおり作業一覧側です)",
    "🗺 地図を指二本で回せるようにしました。⚙設定タブの地図の欄に「マップID」を追加しています。Google Cloud Console の「マップの管理」で種類「ベクター」のマップIDを作り、「ローテーション」にチェックを入れて貼り付けてください(APIキーだけでは回せません)。空のままなら今までどおりです。※ 衛星写真をベクター地図で出したときの見え方はこちらでは未検証です",
    "🧭 v8.65 の「🧭 進行方向」を外しました。地図の入れ物をCSSで回していただけで、Leaflet も Google も回転を知らないため、回した状態では地図を指で動かせませんでした(実測: 北が上なら右へ400pxで中央タイルが 5/27/12 → 5/26/12、90°回すと動かない)"
  ]
}, {
  ver: "v8.66",
  date: "2026-08",
  notes: [
    "📱 スマホ幅でカードの右端が切れていたのを直しました。360px幅の端末で本文が404pxの幅で置かれ、右の56pxが見えなくなっていました(v8.64 でタブバーを固定したときに入ったものです)。320・360・390・768・844・1024・1366px の7つの幅で、全タブはみ出し0件を実測しています",
    "💻 タブレット横とノートPCで、本文の幅を広げました(640px → 900px以上の画面で760px、1280px以上で880px)。スマホは今までどおりです",
    "📱 スマホを横にしたときなど、画面が低いときに見出しを小さくして本文を広く使うようにしました(844×390 で見出し 110px → 88px)",
    "📋 作業タブの「記録」の行で、幅が足りないときに「印刷」ボタンが切れていたのを、下の行へ回るようにしました",
    "💻 タブバーのボタンが幅の広い画面で間延びるのをやめ、中央に寄せて文字を読める大きさにしました",
    "📱 画面の切り欠き(ノッチ)が左右にある端末を横向きで使ったとき、中身が切り欠きの下に入らないようにしました(実機未検証)"
  ]
}, {
  ver: "v8.65",
  date: "2026-08",
  notes: ["🧭 地図タブに「🧭 北が上 ／ 🧭 進行方向」の切替を付けました。進行方向にすると、向いている向きが上になるよう地図ごと回ります(圃場名の札は文字が立ったままです)。iPhoneは初回に方位の利用許可を聞きます。方位を取れない端末では北が上のままになります", "🧭 進捗地図は北が上のままです(地図タブだけの機能です)"]
}, {
  ver: "v8.64",
  date: "2026-08",
  notes: ["📱 タブバーが画面に固定されず動く件を直しました。画面の高さぴったりの器を作り、中身だけをスクロールさせる形にしています。アドレスバーの出入りやキーボードでタブバーが上下に動かなくなります(特にタブレット)", "📱 地図タブの操作ボタンが幅の狭い端末で画面の右外へ出ていたのを、折り返すようにしました(375pxで「✏ 圃場を囲む」が 433px の位置にあったのを実測して修正)", "🗺 地図の拡大縮小が重い件に手を入れました。これまでは拡大縮小のたびに全部の圃場を描き直していました。札を出す・出さないの境目をまたいだときだけ描き直します(圃場が多いタブレットで効きます)", "🧪 調合電卓の薬剤の追加を「＋ 薬剤を追加」1つにまとめました。押すと登録済みの一覧が出て、その中に「✎ 手入力で追加」もあります"]
}, {
  ver: "v8.63",
  date: "2026-08",
  notes: ["🐞 更新のたびに本日の作業圃場が一覧から消える不具合を修正しました。スプレッドシートは「2026-08-26」のような文字列をセルに入れた時点で日付として解釈するため、受け取ると「Wed Aug 26 2026…」の形になり、「その日の作業」と一致しなくなっていました(v8.58で作業を受け取るようにしたときから)。進捗地図の日付の絞り込みも同じ理由で外れていました。※スプレッドシート側の Code.gs を差し替えて再デプロイしてください", "🔧 既に日付が化けた状態で端末に残っている作業も、起動時に1度だけ直します"]
}, {
  ver: "v8.62",
  date: "2026-08",
  notes: ["🔢 圃場一覧の地区の見出しに「🔢 連番」を追加しました。その地区の圃場名を「嘉島1」「嘉島2」…のように連番で付け直せます。丸数字(①)も普通の数字として読むので、①と 52 が混ざっていても番号順に並べ直してから振ります。名前の頭と開始番号を変えられ、実行前に「前 → 後」の一覧が出ます。付け直すのは名前だけで、囲んだ形・面積・作物・作業の記録はそのままです(戻せないので確認画面を出しています)", "📋 連番を振ったあとは、一覧の並びもその番号順になります", "🚦 進捗地図の「対象外」を黄色にしました。灰色だと衛星写真の上で地面と見分けにくいためです(実施済=緑 / 未実施=赤 / 対象外=黄)", "🗺 Googleマップで「地図を移動させるには指 2 本で操作します」が出ないようにしました。指 1 本でそのまま地図を動かせます(全画面でも同じ)", "🚦 進捗地図が、地図タブを一度開くまで白いままになることがある件に手を入れました。地図を作ったあとで入れ物の幅が決まると、0px のまま描かれません。大きさが変わるたびに測り直すようにしました(未再現のため、これで直るかは未確認)", "☁ 入力している間は自動取得を待たせるようにしました。投下量や薬剤を入れている途中に受信が割り込むと、一覧の並びや中身が目の前で入れ替わるためです。入力欄にカーソルがある間と、ポップアップを開いている間は見送り、次の拍子で取りに行きます", "☁ 圃場を登録・編集して送った直後に、その場で取り直すようにしました。次の拍子を待たずに揃います"]
}, {
  ver: "v8.61",
  date: "2026-08",
  notes: ["🗺 圃場の手入力登録をやめました。登録は地図で囲む1本になります。手入力だと位置のない圃場が増え、進捗地図にもナビにも使えないためです。登録済みの圃場の編集(名前・作物・面積・地区)と削除は、これまでどおり「圃場一覧」の各行からできます"]
}, {
  ver: "v8.60",
  date: "2026-08",
  notes: ["🚦 進捗地図の札にも面積を出しました。地図タブと同じく、圃場名の下に面積を別の行で出します", "⚙ 自動取得の間隔の説明を直しました。「Apps Script には1日あたりの実行時間の上限がある」と書いていましたが、これは不正確でした。公式の上限は「1回の実行は最長6分」「同時実行は1ユーザー30まで」で、「90分/日・6時間/日」はトリガーの合計実行時間のことで、このアプリが使うウェブアプリの呼び出しには当たりません(2026-08確認)"]
}, {
  ver: "v8.59",
  date: "2026-08",
  notes: ["🧮 タブの名前を1行に戻しました(「薬剤登録・希釈計算」の形)。2行に分けていたのをやめ、画面の幅に合わせて字の大きさを縮める形にしています(375pxの端末で 1タブ 95px に対して文字 72px。横スクロールなしを実測)"]
}, {
  ver: "v8.58",
  date: "2026-08",
  notes: ["🚁 その日の作業予定が他の端末でも見られるようになりました。作業リストに圃場を入れた・薬剤を当てた・外した時点で自動的に送られ、受け取る側は作業タブを開いたとき・作業日を切り替えたときに取りに行きます(60秒に1回まで)。v8.57までは送るだけで、サーバーにも進捗地図用の要約しか置いていなかったため、受け取っても予定を組み直せませんでした。※スプレッドシート側の Code.gs を差し替えて再デプロイしてください(「作業」シートに列が7つ増えます)", "👥 他の端末から受け取った作業には記録者名が付き、実施済のものは「✓実施済(他端末)」と出ます。「防除記録」への台帳の送信は、その作業をした端末の役目にしてあります(受け取っただけの端末でも未送信扱いにすると、全員の画面に同じ件数が出て誰が送るべきか分からなくなるため)。こちらで「散布済」を押し直せば、この端末からも台帳に残ります", "🧮 タブの名前を中身が分かる名前にしました。🧮薬剤登録/希釈計算、🚁作業予定/進捗確認、🗺圃場登録/圃場一覧、⚙設定", "📶 見出しの下に「● オンライン / ○ オフライン」と「👥 チーム名」を出しました。チームの表示を押すと設定タブへ飛びます。未設定なら「👥 チーム未設定」と出ます(オンラインの表示は「網に繋がっているか」であって、送信先に届くかまでは分かりません。そちらは設定タブの接続テストで確かめてください)", "🗑 頂点の削除を「🗑 頂点を消す」をONにしている間だけにしました。これまでは頂点をタップすると1回目で✕に変わり、2回目で削除されていたため、形を直しているだけでも✕になって邪魔でした。ONの間は全部の頂点が✕になり、押したものがその場で消えます。ONの間は「頂点を追加」は自動でOFFになり、OFFに戻すと前の状態に戻ります。「↩ 1つ戻す」はこれまでどおりです。全画面の帯では 🗑 がこのモードで、全消しは 🧹 になりました", "📐 全画面でも、頂点をドラッグしている間に面積が動くようになりました。これまでは指を離すまで変わらなかったため、どこまで引けば何aになるかが見えませんでした", "🗺 全画面のまま次の圃場を囲めるようになりました。作図をやめると下に「✏ 圃場を囲む」「✕ 全画面」の帯が出ます。これまでは一度全画面を抜けて「✏ 圃場を囲む」を押し直す必要がありました", "⚠ 並び順だけを入れ替えたときは、中身が変わらないため送信の対象になりません。相手側の並びは前回送った時点のままになります(未解決)"]
}, {
  ver: "v8.57",
  date: "2026-08",
  notes: ["📋 データベースタブをなくし、タブを5つから4つにしました。圃場の登録・編集は地図タブの「圃場一覧」へ、薬剤とプリセットは調合タブの「薬剤・プリセット」へ移しています。地図で見ている圃場を直すのに別のタブへ移る必要がありません", "🗺 地図タブの一覧に、地図で囲んでいない圃場も出るようになりました(「・位置未登録」と表示)。囲んだ圃場だけを一覧にしていた頃は、位置のない圃場を直す場所が地図側にありませんでした。行の 📍 で地図のその圃場へ、👁 で地図の表示を切り替えられます", "☁ 薬剤も圃場と同じやり方で共有されるようになりました。登録・編集・削除した時点で自動的に送られ、変わったものだけをやりとりします。これまでは「☁↑ 端末→共有へ保存」で丸ごと上書きするしかなく、他の端末が登録した薬剤が消えるおそれがありました。※スプレッドシート側の Code.gs を新しいものに差し替えて再デプロイしてください(「薬剤マスタ」シートが自動で作られます)", "⚙ 設定タブの「送信・共有」を4つの段に分けました。①つなぎ先 ②データ共有(圃場・薬剤) ③作業データの送信 ④古い方式。ボタンが6つ並んでどれを押せばよいか分からなかったのを改めています。丸ごと上書きする古いボタンは④の中に畳んであります", "⚙ 接続テストが古い版と判定する目安を pushChems に更新しました。進捗地図は動くのに薬剤だけ共有されない状態を見分けられます"]
}, {
  ver: "v8.56",
  date: "2026-08",
  notes: ["🚁 画面下に固定されていた「▶ 次の圃場／🚁 実績入力」の帯を外しました。同じことが上の「順送りナビ」と各行の「🚁 実績入力」でできるのに、常に画面の下を塞いで地図と一覧を狭めていました", "🚦 進捗地図の色を3つに絞りました。緑=実施済、赤=未実施、灰=その日の作業に入っていない圃場(対象外)。調合済(黄)と未送信(橙)は色をやめ、調合済は赤(未実施)に、未送信は緑(実施済)にまとめています。未送信の件数は地図の上に文字で出ます", "🐞 その日の作業に入れた圃場が対象外(灰)のままになることがある不具合を修正しました。圃場IDを数値と文字列のまま突き合わせていたため、過去の版で作られたデータが混ざると一致せず、作業に入っているのに灰色で描かれていました", "🐞 進捗地図が県全体まで引いて表示され、今日の圃場が点にしか見えないことがある問題を直しました。登録済みの全圃場が入るように寄せていたので、遠くに1枚でも圃場があると引いてしまっていました。今日の作業に入っている圃場だけが入るように寄せます。地図の高さが決まる前に寄せて倍率がでたらめになる状態も直しています", "🚦 「⊙ 今日の圃場へ」を追加しました。地図を動かして見失っても、その日の圃場が入る位置へ戻せます", "🚦 その日の作業に入っているのに地図で囲まれていない圃場があると「地図に出せない圃場 n件(位置未登録)」と出ます。地図に出ない理由が分からないままになるのを防ぐためです。地図タブで囲むと出るようになります", "🗺 進捗地図をGoogleマップでも出せるようにしました。設定タブの地図エンジンの選択が、地図タブだけでなく進捗地図にも効きます(※Googleマップは地図を作るたびに課金対象になり、進捗地図は地図タブとは別の地図なので、開くとそのぶん回数が増えます)", "🚦 作業タブの見た目を整理しました。同じ「実績 n/m」が3か所に出ていたのを進捗バー1か所にまとめ、進捗地図のときは一覧向けの部品(順送りナビ・本日の薬剤・投下量の警告)を出さないようにしました。集計も大きなタイル3枚から1行に畳みます。地図の操作は地図のすぐ上に1行、凡例と取得時刻は地図の下に移しました(地図の上端 実測 526px → 462px)"]
}, {
  ver: "v8.55",
  date: "2026-08",
  notes: ["🚦 進捗タブをなくし、作業タブに入れました。作業日の下の「📋 作業一覧／🚦 進捗地図」で切り替えます。作業日・圃場数・合計面積・合計薬液量はどちらでも共通で出ます。選んだ表示は端末に残ります", "🚦 地図の色を2色に整理しました。赤=未実施、緑=実施済、灰=その日の作業に入っていない圃場(対象外)です。これまでの黄(調合済)・橙(未送信)は、遠目に赤とも緑とも読めなかったため色をやめ、記号(・=調合済、△=未送信)だけで示すようにしています", "🚦 進捗地図を開いている間は45秒ごとに自動で取り直します。他の端末で「散布済」にチェックが入ると、押した端末からはその場で送られるので、こちらは待っていれば色が変わります。閉じている間・画面が裏に回っている間は取りに行きません", "⚙ 進捗が取れないときのエラーで「invalid payload」と出ていた場合に、スプレッドシート側のCode.gsが古いことが分かる案内を出すようにしました", "⚙ 設定タブの「接続テスト」で、動いているスクリプトが古い版かどうかを見分けるようにしました。Code.gsを貼り替えただけではウェブアプリは古い版を返し続けるため、「つながっているのに進捗が取れない」の原因がこれで分かります", "☁ 圃場が自動で共有されるようになりました。地図で囲んで登録したとき・圃場を直したとき・消したときに、その場で送ります(1.5秒ほどまとめてから送るので、続けて何枚登録しても送信は1回です)。受け取る側は、アプリを開いたときと地図タブを開いたときに自動で取りに行きます(60秒に1回まで)。v8.54までは設定タブの「🔁 圃場を同期」を両方の端末で押さないと渡らず、押し忘れると『作図したのに他の端末に出ない』が起きていました", "☁ 圏外のときは未送信のまま残ります。電波が戻ってから設定タブの「🔁 圃場を同期」を押せば送り直せます(このボタンはこれまでどおり使えます)", "🗺 全画面で圃場を登録したあと、そのまま次の圃場を囲める状態に戻るようにしました。全画面を抜けて「✏ 圃場を囲む」を押し直す必要はありません。1行バーが「0点」に戻ったら次を囲めます。やめるときは「✕」を押してください(登録済みの圃場を編集していたときは、これまでどおり1枚で終わります)"]
}, {
  ver: "v8.54",
  date: "2026-08",
  notes: ["🗺 全画面で圃場を囲むときの操作欄を、画面下の1行に畳みました。これまでは説明文・入力欄・登録ボタンで画面の半分近くを占めて地図が見えませんでした(実測 555px → 61px)", "🗺 圃場名・作物名・地区の入力は「✓ 登録」を押したときにポップアップで出るようになりました。地図を見ている間は出ません", "🗺 全画面の1行バーからも「🔀 並び順」(線の交差を直す)・「↩」(1つ戻す)・「🗑」(全消し)・「✕」(作図をやめる)が使えます"]
}, {
  ver: "v8.53",
  date: "2026-08",
  notes: ["🚁 作業タブの各圃場に「散布済」チェックを追加しました。チェックを入れると進捗マップの色が変わり、外すと元に戻ります。散布量を入れなくても「終わった」ことだけ先に記録できます", "🚁 チェックを外すと実績も取り消されます。スプレッドシートの「防除記録」も状態が『調合済』に戻り、実散布量と報告日が消えます(行は消しません。調合した事実は残ります)", "🚁 「今日の準備」に「✓ 投下量から実績を一括入力」を追加しました。散布済にした圃場のうち、実散布量がまだ空のものだけに『面積÷10×投下量』を入れます。手で入れた値は上書きしません", "🚦 進捗マップの期間切替(当日/7日間/シーズン)をやめ、作業タブで選んでいる日の作業だけを見る形にしました", "🐞 チェックを続けて操作したとき、片方しか反映されない・外したはずの実績がサーバー側に残り続ける不具合を修正しました。画面の再描画を待たずに操作すると古いデータを元に保存され、更新時刻が過去へ戻って『送信済みなのに中身が違う』状態で固まっていました"]
}, {
  ver: "v8.52",
  date: "2026-08",
  notes: ["🗺 線が交差したときに「🔀 並び順を直す」ボタンが出るようになりました。頂点の座標は1つも動かさず、外周をたどる順に並べ替えるだけです。押したあと「↩ 1つ戻す」で元に戻せます。※大きくへこんだ形の圃場では意図した形と変わることがあるので、結果を見てから登録してください", "🗺 全画面のまま圃場を囲めるようになりました。これまでは作図を始めると全画面が解除されていました。全画面のときは操作パネルが下から重なり、「この圃場を登録」は常に画面の下端に出ます", "🚦 進捗マップに「◉ 対象だけ／○ 全圃場」の切り替えを追加しました。その期間に作業がある圃場だけを出せます(既定は全圃場)", "🐞 作業をその日のリストから外したとき、他の端末の進捗マップでその圃場が実績済のまま残る不具合を修正しました。外した時点で送るようにしています"]
}, {
  ver: "v8.51",
  date: "2026-08",
  notes: ["🚦 進捗マップを追加しました。実績を入力した圃場が緑に変わり、チームの誰がどこまで終えたかを1枚の地図で見られます。位置を作図する地図タブとは別のタブなので、散布中に触っても圃場の形が変わることはありません。更新は「🔄 最新を取得」を押したときだけです", "🚦 実績を保存すると、進捗ぶんが自動でスプレッドシートへ送られます。圏外だったときは未送信のまま残り、設定タブの「🚦 進捗を送信」で送り直せます。地図では未送信の実績を橙で表示します", "☁ 設定タブに「🔁 圃場を同期」を追加しました。変わった圃場だけを送って受け取るので、他の人が足した圃場や実績を消しません。従来の「☁↑ 端末→共有へ保存」は全部を置き換える方式で、同時に作業していると消える事故と、圃場が増えると保存できなくなる上限がありました。今後はこちらをお使いください", "⚙ スプレッドシート側に「圃場マスタ」「作業」シートが自動で追加されます。既存の「防除記録」シートはそのまま残り、内容も変わりません。Code.gsを最新に差し替えて「新バージョン」でデプロイし直してください"]
}, {
  ver: "v8.50",
  date: "2026-08",
  notes: ["🐞 v8.49の容量削減で面積がわずかにずれてしまう問題を修正しました。位置情報を丸める桁数が粗く、実測で4枚に1枚以上の圃場で表示面積が0.01a単位で変わっていました。桁数を上げ(最大ずれ 0.0147a→0.0002a)、面積は丸める前の座標から計算するようにしたので、作図中に見えていた面積がそのまま保存されます", "🗺 地図の面積表示が、圃場に登録された面積を出すようになりました。これまでは地図だけ囲んだ形から計算し直した数字を出していたため、データベースで面積を手直しすると地図と食い違っていました。散布量の計算に使われるのは登録面積なので、そちらに揃えています", "🗺 地図の面積が表示単位(a/ha/反/町)に従うようになりました。これまで地図だけアール固定で、反や町に設定していても変わりませんでした", "🗺 登録面積と囲んだ形の面積が1%以上ずれている圃場は、一覧に「(囲んだ形は ◯◯)」と併記して、食い違いが隠れないようにしました", "🗺 地図で圃場をタップして形を変えずに保存したとき、手入力した面積が計算値で上書きされないようにしました"]
}, {
  ver: "v8.49",
  date: "2026-08",
  isNew: false,
  notes: ["🐞 チーム共有の「端末→共有へ保存」が「データが大きすぎます」で保存できなくなる不具合を修正しました。圃場の位置情報が必要以上に細かい桁数(小数17桁)で保存されており、圃場を増やすほど容量を食っていました", "小数第7位(約1.1cm)までに丸めるようにしました。GPSの誤差は数mあるため実用上の精度は変わりません。面積の表示(0.01a単位)も変わりません", "共有データの容量が約34%減り、保存できる圃場数の目安が約26圃場から約40圃場に増えます(1圃場40頂点の場合)", "「データが大きすぎます」と出たときの案内を直しました。これはGASの版とは関係がないのに「GASを最新版に更新してください」と表示しており、何度GASを貼り直しても直らない案内になっていました。今は実際の文字数と上限を表示します"]
}, {
  ver: "v8.48",
  date: "2026-08",
  isNew: false,
  notes: ["🗺 「頂点を追加」のON/OFFボタンを付けました。OFFにすると地図をタップしても頂点が増えないので、形を整えている最中に離れた場所へ点ができて消す、という手間がなくなります", "🗺 登録済みの圃場をタップして編集を始めたときは、最初からOFFで開きます(形を直しに来た場面なので)。新しく囲むときはONで始まります", "🗺 頂点の丸をさらに小さくしました(頂点20px→16px、辺の中点12px→9px)"]
}, {
  ver: "v8.47",
  date: "2026-08",
  isNew: false,
  notes: ["🔄 更新の取りこぼしを減らしました。アイコンなど「無くても動くファイル」の取得に失敗しただけで更新全体が止まり、何度開き直しても古いままになることがありました", "🔄 本体ファイルの取得に失敗したときは1回だけ取り直すようにしました。電波の弱い圃場での更新が通りやすくなります", "※GitHubへの反映には数分かかります。更新した直後に開くとまだ古い版が出ることがあるので、少し待ってから開き直してください。それでも変わらないときは設定タブの「アプリの更新」→「🔄 最新版に更新する」を押してください"]
}, {
  ver: "v8.46",
  date: "2026-08",
  isNew: false,
  notes: ["🗺 圃場を囲むときの頂点の丸を小さくしました。以前は隣同士が重なって細かい位置合わせがしづらい大きさでした", "🗺 辺の中点の丸は、ドラッグしたときだけ頂点が増えるようにしました。これまでは触れただけ・指が乗っただけで頂点が増えてしまい、そのたびに消す手間がかかっていました", "🗺 登録済みの圃場の色を蛍光イエローから赤に変えました。衛星写真は緑や茶が大半なので、赤のほうが輪郭を追いやすいためです", "🗺 圃場の塗りをさらに薄く、輪郭をより濃くしました。中の作物の様子を見ながら形を確かめられます"]
}, {
  ver: "v8.45",
  date: "2026-08",
  isNew: false,
  notes: ["🗺 地図タブで、既に囲んで登録済みの圃場をタップすると、その場で頂点を動かして編集し直せるようになりました。これまでは登録後に形や位置を直す手段がありませんでした。名前・作物・地区も一緒に読み込まれ、「この圃場を保存」で同じ圃場として上書き保存されます(新規の圃場として重複登録されることはありません)"]
}, {
  ver: "v8.44",
  date: "2026-08",
  isNew: false,
  notes: ["🧪 農薬データを、アプリに同梱する形から「設定タブから取り込む」方式に変更しました。設定タブの「農薬データ」→「⬇ 農薬データを取り込む」で、あなたのGoogleドライブに置いたデータをこの端末に取り込みます。一度取り込めば、これまでどおり圏外でも登録番号・農薬名・成分名で検索できます", "取り込んだデータは端末内(IndexedDB)に保存されます。記録や圃場の保存領域とは別なので、これまでの保存データを圧迫しません", "取り込みには送信先URLと共有パスワードの設定が必要です。まだ取り込んでいない状態で農薬検索を開くと、その旨の案内が出ます", "データの準備・設置手順は、同梱の README とCode.gsの冒頭コメントに書いてあります"]
}, {
  ver: "v8.43",
  date: "2026-08",
  isNew: false,
  notes: ["📐 圃場を囲むとき、頂点を動かしている間も面積の数字がその場で変わるようになりました。指を離すまで待たなくてよいので、実際の面積に合わせて形を調整しやすくなります", "辺の中点の丸を引っぱって頂点を足すときも同じように追従します。線が交差した瞬間の警告表示も、指を離す前に出るようになりました"]
}, {
  ver: "v8.42",
  date: "2026-08",
  isNew: false,
  notes: ["🔐 設定タブに「共有パスワード」を追加しました。GAS側に同じ文字列を設定しておくと、その文字列を入れた端末からしか記録を書き込めなくなります(未設定のままでも今までどおり使えます)", "接続テストで共有パスワードが未設定のときは「URLを知る人は誰でも書き込めます」と表示するようにしました", "送信先URLがApps ScriptのURLの形になっていないときに警告を出すようにしました。打ち間違いで別のサーバーへ記録を送ってしまうのを防ぎます(保存自体は止めません)", "🔐 設定タブの共有欄に、実際に送信される項目(圃場名・作物・面積・圃場の位置情報・地区・薬剤・作業記録・記録者名)と、送信先があなたのGoogleスプレッドシートだけであることを明記しました", "📄 CSV書き出しで、圃場名や備考が「=」などで始まっていてもExcelが計算式として扱わないようにしました", "🗺 無料地図の「道路・地名」を国土地理院の標準地図に変更しました。これまで使っていたOpenStreetMapの配信サーバーは、こうしたアプリからの継続利用が認められていないためです。見た目と使い方は変わりません", "📚 農薬検索の画面に、データの出典(FAMIC 農薬登録情報)と「登録情報は変わるので使用前にラベルを確認してください」の注意を常時表示するようにしました", "📋 アグリノート転記の画面に、アグリノートがウォーターセル株式会社の商標である旨を明記しました"]
}, {
  ver: "v8.41",
  date: "2026-08",
  isNew: false,
  notes: ["🔒 設定タブの Google Maps APIキーを伏せ字で表示するようにしました。肩越しに見られたり、画面を撮った写真からキーが漏れるのを防ぎます", "👁 目のボタンを押すと一時的に表示できます(打ち間違いの確認用)。設定タブを離れるとまた伏せ字に戻ります"]
}, {
  ver: "v8.40",
  date: "2026-08",
  isNew: false,
  notes: ["🐞 Googleマップの読み込みに1回失敗すると、アプリを開き直すか設定で地図を切り替え直すまで復帰できなかった不具合を修正しました", "🔄 読み込みに失敗したときに「再読み込み」ボタンを出すようにしました", "📶 電波が戻ったときと、地図タブに戻ってきたときに自動で読み込みをやり直します", "Googleの地図は開くたびに通信が必要なことを、エラー画面で説明するようにしました(電波のない場所では無料地図をお使いください)"]
}, {
  ver: "v8.39",
  date: "2026-08",
  isNew: false,
  notes: ["🗺 一度開いた地図を、他のタブへ移っても残しておくようにしました。タブを行き来しても地図が作り直されないので、戻ったときの表示が速くなり、見ていた場所・拡大率もそのまま保たれます", "💰 Googleマップを使う場合、地図を作るたびに課金対象(Map load)になります。この変更で、アプリを開いている間は原則1回だけになります", "地図タブを一度も開かなければ地図は読み込まれません", "地区の非表示はタブを離れても保たれるようになりました(アプリを開き直すと元に戻ります)"]
}, {
  ver: "v8.38",
  date: "2026-08",
  isNew: false,
  notes: ["🗺 住所検索で移動したとき、どこに移動したのかを画面に出すようにしました。住所検索はあいまい一致なので、打った文字と違う場所に飛んでも気づけないおそれがあったためです", "🐞 共有データから読み込んだ記録に水量が入っていないとき、記録欄に「水 NaN L」と出ていた不具合を修正(「—」表示になります)", "🧪 計算部分の自己テスト(86項目)を tools/selftest.cjs に追加しました。面積・薬液量・タンク補給・転記のまとめ方などを、配布する app.js そのままに対して検証できます"]
}, {
  ver: "v8.37",
  date: "2026-08",
  isNew: false,
  notes: ["🗺 地図タブに住所・地名で検索して移動できる欄を追加しました。国土地理院の住所検索を使うのでAPIキー不要で、無料地図・Googleマップのどちらでも使えます"]
}, {
  ver: "v8.36",
  date: "2026-08",
  isNew: false,
  notes: ["🐞 「面積から一括計算」の予告で、面積が未入力の圃場まで「実績入力済み」として数えていた表示を修正。実績入力済みと面積未入力を分けて出すようになり、ボタンを押した後のメッセージと理由が一致します", "🧹 使われていないコードを整理しました(呼び出されていない薬剤適用の処理2つ、渡されるだけで使われていなかった項目9か所、廃止したコースの見た目の設定、使われていない地図ラベルのCSS)", "🗺 地図の高さを画面に合わせる処理がGoogle版・無料地図版で二重に書かれていたので1つにまとめました。動きは変わりません"]
}, {
  ver: "v8.35",
  date: "2026-08",
  notes: ["🗺 地図の圃場を1色(蛍光イエロー)に戻しました。登録済みの圃場が地図で分かれば十分なので、作業状況による3色の塗り分けと凡例をやめています", "🗺 地図タブの一覧からも、色見本と「未予定/予定あり/散布済み」の表示を外しました。圃場名と面積だけの見やすい一覧になります", "地区ごとの折りたたみ・検索・表示/非表示の切り替えはそのままです"]
}, {
  ver: "v8.34",
  date: "2026-08",
  notes: ["📋 「プリセット」タブの名前を「データベース」に変えました", "🧮 面積から薬液量を出す計算を1か所にまとめ、調合タブと作業タブで式も端数処理(0.01L単位)も同じになるようにしました", "🐞 「面積から一括計算」の下に出る予告が、押した結果と食い違っていた不具合を修正。実績入力済みの圃場は上書きされないのに、その圃場の面積まで含めて概算していました(実測では予告339.9Lに対し実際は288.09L)。修正後は対象の圃場だけを実際の値で合計するので、予告と結果が必ず一致します", "🧮 集計バーの「合計薬液量」に「実績 ◯/◯圃場」を添えました。実績を入力した圃場は実散布量で数えるため、予定だけの合計とは差が出ます。その差がどこから来ているのかが分かるようにしています"]
}, {
  ver: "v8.33",
  date: "2026-08",
  notes: ["🗺 地図の圃場の色を蛍光色にしました。未予定はグレーだと衛星写真に埋もれて見えなかったため蛍光イエローに、予定ありは蛍光シアン、散布済みは蛍光グリーンにし、輪郭線も太くしています", "🗺 未予定だけ塗りを薄くしてあります。大半の圃場が未予定になる日が多いため、同じ濃さだと予定あり・散布済みが埋もれてしまうためです", "🗺 圃場名・作物名・面積の札が出はじめる倍率を1段下げました。これまでは初期表示から1段でも縮小すると札が消えていました", "🐞 圃場名の札の見た目の指定が地図ライブラリ側の指定に負けていて、まったく効いていなかった不具合を修正。白い枠付きの札から、黒地に白文字の読みやすい札になります"]
}, {
  ver: "v8.32",
  date: "2026-08",
  notes: ["🗺 地図が画面の縦幅いっぱいに自動で広がるようになりました。これまでは画面をスクロールしないと地図の下側が見えない状態でした。端末の回転やアドレスバーの出入りにも追従します", "🗺 「⛶」ボタンを追加。見出しもタブバーも隠して地図だけの全画面にできます(「✕ 全画面をやめる」で戻ります)", "🗺 地図を見ているときは下の圃場一覧を出さないようにしました。一覧は「📋 一覧」に切り替えたときだけ出ます", "🗺 「地図／一覧」の切替を見出しの位置に移し、地図に使える高さを広げました"]
}, {
  ver: "v8.31",
  date: "2026-08",
  notes: ["🌾 圃場に「地区」を登録できるようにしました。プリセットの圃場一覧・地図タブの一覧が地区ごとの見出しでまとまり、圃場が増えても探しやすくなります", "🚁 作業タブの「圃場を追加」に地区のボタンを追加。地区で絞り込んで「まとめて追加」を押すと、その地区の圃場を一度にこの日のリストへ入れられます", "🗺 地図の圃場を作業日の状況で塗り分けるようにしました(グレー=未予定、青=予定あり、緑=散布済み)。地図の下に凡例が出ます", "🗺 地図タブの一覧を地区ごとに折りたためるようにし、検索欄を追加。地区ごと・圃場ごとに地図の表示/非表示も切り替えられます", "🗺 「📋 一覧」ボタンで地図を隠し、一覧を画面いっぱいに表示できるようにしました", "🚜 圃場コースを廃止しました。役割は「地区でまとめる」と「作業リストの並べ替え」に引き継がれています。登録済みのコース名は圃場の地区として自動で引き継がれ、元のコースのデータも端末に残してあります", "🐞 コース保存時にIDが重複しうる不具合がありましたが、コースの廃止にともない解消しました"]
}, {
  ver: "v8.30",
  date: "2026-08",
  notes: ["🗺 圃場を囲むときに線が交差していると警告を出し、そのままでは登録できないようにしました。ねじれた形は面積が実際よりはるかに小さく計算され(交点が真ん中なら0a)、その面積が予定薬液量やAgriNoteの転記にそのまま流れていました", "🧮 作業タブの集計バーの「合計薬量」を「合計薬液量」に改名し、集計もAgriNote転記と同じ基準(実績があれば実散布量)に揃えました。これまでは実績を入力した後も予定量で足していたため、転記画面の数字と合いませんでした", "📋 AgriNoteのまとめ方に剤型を加えました。同じ薬剤名・同じ倍率でも水和剤(kg)と乳剤(mL)は単位が違うため、1つにまとめると先に出た方の単位に引きずられていました", "🧪 薬剤マスタの名前の照合を、農薬使用回数と同じ全角・半角の統一ルールに揃えました。半角カナで登録すると同じ薬剤が二重に登録される・剤型が引き継がれない・検索で見つからない、が直ります", "📤 CSV出力で、圃場名や備考にカンマ・改行が入っていると列がずれる不具合を修正", "🐞 まとめ散布で記録したとき、個別に入力していた古いフライト内訳が残って実散布量と食い違う不具合を修正", "☁ 共有データの読み込みで、壊れた形のデータを取り込んでアプリが動かなくなることがないようにしました"]
}, {
  ver: "v8.29",
  date: "2026-08",
  notes: ["🐞 まとめ散布(連続散布)の面積比按分で、圃場と散布量の組み合わせが入れ替わる不具合を修正。一覧の並びと違う順に圃場をタップして選ぶと、確認画面に出た数字と保存される数字が食い違っていました", "🐞 農薬の使用回数で、半角カナと全角カナの薬剤名が別の薬剤として数えられ、上限の警告が出ないことがある不具合を修正", "🐞 圃場名を変更すると、その圃場の農薬使用回数が変更前と変更後に分かれて数えられる不具合を修正(圃場の登録そのもので数えるようにしました)", "🐞 農薬使用回数の作期の判定を、実績を入力した日ではなく散布した日で行うように修正。後日まとめて実績を入力したとき、前作期の記録が今作期に混ざっていました"]
}, {
  ver: "v8.28",
  date: "2026-08",
  isNew: false,
  notes: ["🗺 地図の「圃場を囲む」を作り直しました。頂点をつかんでも動かせない不具合を修正しています", "🐞 頂点をドラッグしても動かなかった原因を修正。ドラッグ中に頂点そのものが作り直されていたため、つかんだ手から外れていました", "✕ 頂点を1つずつ消せるように。頂点をタップすると「✕」に変わり、もう一度タップで削除します(1回の誤タップでは消えません)。作図パネルからも消せます", "➕ 辺の途中に頂点を足せるように。頂点と頂点の間に出る小さな丸をタップ、またはドラッグすると、その位置に頂点が入ります。四角形以外の複雑な形も囲めます", "↩ 「1つ戻す」が、追加だけでなく移動・削除・挿入も1手ずつ戻せるようになりました(最大50手)", "🐞 スマホでドラッグが途中で中断されたとき(画面のスクロールにブラウザが割り込んだ場合など)、作図中の地図が固まって以後何も反映されなくなる不具合を修正"]
}, {
  ver: "v8.27",
  date: "2026-08",
  isNew: false,
  notes: ["⛽ 作業タブの各圃場に「累計」を表示。その日に回る順で予定薬液量を上から足していくので、どの圃場まででどれだけ使うのかが一目で分かります", "⛽ タンク容量を超える手前に「⛽ ここで補給(タンク1杯目 180L / 200L)」の区切りを表示。補給の後は累計を数え直し、2杯目・3杯目として続けます", "圃場を並べ替えると累計と補給の位置がその場で計算し直されます", "実績入力済みの圃場は散布も補給も済んでいる前提で累計に入れません(これから回る分だけが分かります)", "⚙ 設定タブに「散布タンク」を新設。タンク容量を変更できます(既定200L)。空欄や0にすると補給の目印は出ず、累計だけを表示します", "1つの圃場だけでタンク容量を超える場合は「⚠ この圃場だけでタンク容量を超えます」と表示します"]
}, {
  ver: "v8.26",
  date: "2026-08",
  isNew: false,
  notes: ["🚗 作業タブの各圃場に「🚗 ナビ」を追加。その圃場までのナビをGoogleマップで開けます(地図タブで囲んで登録した圃場の位置を使います)", "🚗 その日の圃場を散布する順に1つずつ回る「順送りナビ」を追加。作業タブの上部に「次の圃場」が出るので、ナビを開いて向かい、実績を入力すると自動で次の圃場に進みます", "「⏭ この圃場は飛ばす」で順番を飛ばせます(飛ばした記録はその日の画面内だけのもので、保存されません。「↩ 飛ばした圃場を戻す」で元に戻せます)", "回る順は作業タブの並び順そのままです。⣿マークのドラッグで並べ替えると、ナビの順番もそのとおりになります", "まだ地図で囲んでいない圃場のナビボタンは薄く表示され、押すと登録方法を案内します"]
}, {
  ver: "v8.25",
  date: "2026-08",
  isNew: false,
  notes: ["🐞 データベースタブの「登録番号・名称で検索して登録」で、検索し直しても前の検索結果の行が残り、無関係な薬剤が混ざって表示される不具合を修正", "🐞 同じ農薬が2回以上表示される不具合を修正。農薬データは有効成分ごとに行が分かれているため(例: ベジセイバーはペンチオピラドとTPNの2行)、登録番号ごとに1件へまとめ、成分は「ペンチオピラド・TPN」のように並べて表示します", "🔍 検索結果を「完全一致 → 前方一致 → 部分一致」の順に並べ替え。「ベジセイバー」で検索するとベジセイバーが先頭に出ます", "🔍 候補が多いときの打ち切り(200件)を並べ替えの後に行うように変更。探している薬剤が打ち切りで消える場合があったのを直しました"]
}, {
  ver: "v8.24",
  date: "2026-08",
  isNew: false,
  notes: ["📋 作業タブの記録に「アグリノート」ボタンを追加。アグリノートへ手で書き写すための数字を、そのまま貼れる形にまとめて表示します", "「同じ日 × 同じ調合」の記録が1グループにまとまり、アグリノートの1レコードに対応します", "圃場一覧・散布液量の合計・農薬ごとの希釈倍数と使用量を表示し、⧉ボタンで1つずつコピーできます", "使用量はアグリノートと同じ計算(散布液量 ÷ 希釈倍数)で出すので、貼り付けた数字がアグリノート側の自動計算と一致します", "剤型から単位を判断し、粉剤・粒剤・水和剤などは kg、液剤は mL で表示します(アグリノートで単位の警告が出るのを防ぐため)", "同じ圃場に同じ日・同じ調合の記録が2件あるときは、圃場と面積は1回だけ数え、散布液量だけ合算します(アグリノートでは圃場を1回しか選べないため)", "🔢 データベースタブの🧪薬剤に「登録番号・名称で検索して登録」を追加。農薬の登録番号・農薬名・成分名で検索して、そのまま薬剤に登録できます", "農薬の種類と剤型は検索結果から自動で入るため、手で選び直す必要がありません", "農薬データ(約6,300件)はアプリに同梱しているので、圏外でも検索できます", "半角カナで入力しても全角カナの農薬名が見つかります。登録済みの薬剤は「✓登録済」と表示され、二重登録になりません", "🐞 希釈倍数の「16」と「16.0」、半角カナと全角カナの薬剤名が別の調合として扱われ、転記が二度手間になる不具合を修正", "🐞 数値の末尾のゼロを消す処理に誤りがあり、桁によっては「100」が「1」と表示されうる不具合を修正", "🐞 作業日が入っていない記録があると画面が表示できなくなる不具合を修正"]
}, {
  ver: "v8.22",
  date: "2026-08",
  isNew: false,
  notes: ["☁ 送信が「作業日で選んでいる日」ぶんだけに限定されました(これまでは未送信のデータが日付に関係なく一斉に送られていました)", "送信ボタン・見出し・画面右上のバッジに日付と件数を表示(例:8月7日(金)の未送信 3件を送信)", "他の日にも未送信が残っているときは、件数と「作業日を切り替えてください」の案内を表示", "電波が戻ったときの自動送信も、選んでいる日ぶんだけを送るように変更", "🎨 「この日の薬剤」パネルを2つのゾーンに色分け。「① 何を撒くか(薬剤)」は青、「② どこに撒くか(圃場)」は緑にして、どちらの操作をしているか一目で分かるように(これまで全体が同じ緑系で工程が読み取りにくかったため)", "🚁 薬剤の適用先をプルダウンからチェックリストに変更。圃場を複数チェックしてまとめて適用できます(1日のうちで場所によって薬剤が変わる場合、チェックを付け替えて何度でも適用できます)", "「未実施すべて」「この日すべて」「選択解除」のボタンで一括選択。開いたときは未実施の圃場が最初から選ばれています", "各行に現在入っている薬剤名と、予定薬液量(実績入力済みなら実散布量)を表示", "🚁 実績入力済みの圃場にも、あとから薬剤を適用できるように。適用先の一覧に✅付きで出ます", "実績入力済みの圃場に適用したときは、予定薬液量ではなく実散布量を基準に薬量を計算します", "あとから適用した薬剤は、次回の送信でスプレッドシートの薬剤欄(薬剤数・薬剤内容・総量・水量)が上書きされます(行は増えません)", "📊 スプレッドシートで散布日ごとに行の背景色が変わるように(5色を循環)", "📊 送信データと列名がズレていた問題の修正用に、Code.gs に fixHeaders() を追加"]
}, {
  ver: "v8.21",
  date: "2026-07",
  isNew: false,
  notes: ["🧪 薬剤マスタを単純化。薬剤名・種類・剤型・使用回数の上限だけの名前帳にし、希釈倍率と10aあたり薬量の登録をやめました", "🚁 作業タブに「この日に使用した薬剤」を新設。その日使う薬剤名と希釈倍率をその場で入力して圃場に適用できます(散布水量が変わってもその日の倍率を入れるだけ)", "入力した薬剤はタブを移動しても保持され、日付を変えると空から始まります", "⭐プリセット・↩前回と同じ薬液は「読み込み」として当日の薬剤欄を埋める形になりました", "調合タブは「タンク1杯分の電卓」として役割を明確化", "🧮 調合タブの「↩ この薬液を控える」を廃止。作業タブの「薬剤を圃場に適用」に「🧮 いま調合タブで計算中の薬液」が出るようになり、保存操作なしでそのまま適用できます", "圃場に薬剤を適用すると、自動で「前回薬液」として控えられるように(控え忘れが起きない)", "⚠ 農薬使用回数の上限を薬剤ごとに登録できるように(データベースタブの🧪薬剤)", "⚠ 設定タブに「農薬の使用回数」を新設。作期の開始日を設定すると、その日以降の実績だけを数えます", "🐞 プリセット保存の不具合を修正(空の薬剤行が混ざる・同名で増え続ける・空白名で保存できる・ID採番)", "使われていない旧コード(調合タブの圃場選択の名残)を削除", "集計バーの「残り圃場」を「圃場数」に変更。合計面積・合計薬量も実績入力済みを含めたその日の合計に統一(見出しの「合計」と中身を一致)", "🚁 作業タブの「圃場を検索」を廃止し、「圃場を追加」に統合。「🚜 コースから」と「🌾 圃場を選んで」を切り替えて追加できるように", "「🌾 圃場を選んで」では検索しなくても登録済みの圃場が一覧で出て、タップで追加できるように", "🔄 更新が自動で反映されるように修正(これまではスマホで2回開き直すか、アプリを完全終了しないと切り替わらなかった)", "ホーム画面アプリを前面に戻したときにも新しいバージョンを確認するように", "設定タブに「アプリの更新」を新設。「🔄 最新版に更新する」ボタンで確実に切り替えられます(保存データは消えません)", "🐞 デプロイ直後に更新すると、古いファイルをキャッシュに取り込んでしまう不具合を修正"]
}, {
  ver: "v8.20",
  date: "2026-07",
  isNew: false,
  notes: ["🚁 実績入力しても作業タブから消えず、そのまま一覧に残って編集できるように変更", "実績値(散布量・面積・備考)をその場に表示。「✎ 実績を修正」を押すと入力済みの値を復元して編集可能に", "送信が完了した圃場だけ色が変わり「✓送信済」と表示(未送信は「実績入力済(未送信)」)", "実績入力(散布量)の初期値を空欄に変更(誤った数値の入力保存を防止)", "作業タブの圃場名・作物名・面積の編集ボタンが実績入力済みの圃場でも使えるように", "予定薬液量を圃場マスタから廃止。「本日の投下量」入力で計算した当日限りの値のみを使用し、日をまたいだ古い値の誤使用を防止", "投下量が未入力の圃場があるとき、作業タブに常時注意バナーを表示", "データベースの圃場マスタ・作業タブの✎編集から「予定薬液量」欄を削除(面積のみ)", "作業タブ下部の「記録」は一覧表示をやめ、CSV出力・印刷のみに整理", "🔒 地図ラベル(圃場名・作物名)の表示方法を修正し、記号を含む名前でも安全に表示されるように", "APIキーの説明文を修正(Google読み込み時に送信される点を明記)", "APIキー入力欄でブラウザの自動入力候補が出ないように変更", "農薬使用回数警告に「簡易的な目安・作期リセットなし」の注記を追加", "「この端末のデータをすべて消去」に誤タップ防止の二段階確認(「消去」と入力)を追加", "作業リストのドラッグ並べ替えで、つかんでいる圃場名がその場に浮かんで見えるように改善", "並べ替えは右の⣿マークのみで行うように変更し、左の番号に触れて誤って動いてしまわないように修正", "設定タブの各項目をバージョン履歴と同じように開閉式にし、タップするまで折りたたまれているように変更", "🌾 プリセットの圃場「編集」をポップアップ化。画面上部まで戻らずその場で編集できるように変更", "圃場名・面積の変更が、作業タブに入っている同じ圃場にも同時に反映されるように", "🐞 コース一括投入などで作業・圃場のIDが重複し、別の圃場を書き換えてしまう不具合を修正(25圃場で約26%発生)", "使われていない処理(旧並べ替え・旧圃場追加・未使用フラグ)を整理", "🚁 作業タブの実績入力・実績修正をポップアップ化(その場で開くので画面を動かさずに入力できる)", "作業タブの✎圃場編集もポップアップ化", "🗑 作業リストに「選択して削除」を追加。チェックした圃場だけ外す・この日をすべて外すが可能に", "まとめ散布と選択削除は同時に動かないようにし、モードを切り替えると選択がリセットされるように", "🗺 地図タブで下のタブバーが地図に隠れる不具合を修正", "実績入力を散布量のみに簡素化。散布面積は圃場の登録面積が自動で記録されるように(面積の修正は✎から)", "まとめ散布にあった、入力しても記録に反映されない面積欄を削除", "🧪 薬剤を1つずつプリセット登録できるように(薬剤名・種類・剤型・希釈倍率)", "調合タブの📋ボタンから、登録した薬剤を種類・倍率ごとそのまま呼び出せるように(呼び出し後に倍率だけ変更も可能)", "🚜 コースの編集画面を「コースの順番」と「追加できる圃場」に分割。⣿ドラッグで順番の入れ替え、「外す」で除外ができるように", "コース編集に圃場の検索を追加。圃場数が多くても探しやすく", "🐞 コース編集をキャンセルした後に新規作成すると既存コースを上書きしてしまう恐れがあった箇所を修正"]
}, {
  ver: "v8.19",
  date: "2026-07",
  isNew: false,
  notes: ["🌐 Google マップに対応(設定タブでLeaflet/Googleを切替可能)", "Google版でも圃場を囲む・頂点ドラッグ・面積計算・ナビが利用可能", "衛星写真+道路名を同時表示(hybridモード)", "APIキーは設定タブで入力し、この端末にのみ保存(ソースコードに含めない設計)", "設定タブに「この端末のデータを消去」ボタンを追加(端末譲渡・売却前に利用)"]
}, {
  ver: "v8.18",
  date: "2026-07",
  isNew: false,
  notes: ["🏠 ホームタブを廃止し調合タブに戻す", "⚠ 農薬警告をヘッダー直下の帯に統合(全タブで常時表示)", "地図タブをPC・デスクトップでフルワイド表示に対応", "使い方ガイドをv8.18の構成に完全更新"]
}, {
  ver: "v8.17",
  date: "2026-07",
  isNew: false,
  notes: ["バージョン履歴を折りたたみ式に(タップで開閉)", "最新バージョンに「New」バッジを追加"]
}, {
  ver: "v8.16",
  date: "2026-07",
  isNew: false,
  notes: ["農薬使用回数警告機能追加(上限3回)", "圃場登録をデータベースタブに一本化"]
}, {
  ver: "v8.15",
  date: "2026-07",
  isNew: false,
  notes: ["設定タブに使い方ガイド・バージョン履歴を追加", "地図タブのレスポンシブ改善・OSM切替追加"]
}, {
  ver: "v8.14",
  date: "2026-07",
  isNew: false,
  notes: ["作業リストをシンプルに整理(実績入力に変更)", "圃場名を大きく太く・作物名を非表示に"]
}, {
  ver: "v8.13",
  date: "2026-07",
  isNew: false,
  notes: ["地図を大きく・最大ズームアップ・頂点ドラッグ調整", "作業リストの並べ替えをドラッグ&ドロップに"]
}, {
  ver: "v8.12",
  date: "2026-07",
  isNew: false,
  notes: ["作業タブに薬剤適用(全圃場一括/個別/プリセット)を新設"]
}, {
  ver: "v8.11",
  date: "2026-07",
  isNew: false,
  notes: ["🗺 地図タブ新設(衛星写真・圃場登録・ナビ・GPS)"]
}, {
  ver: "v8.10",
  date: "2026-07",
  isNew: false,
  notes: ["⚙ 設定タブ追加、送信中止・再開、共有シート方式"]
}, {
  ver: "v8.9",
  date: "2026-07",
  isNew: false,
  notes: ["10aあたり投下量から予定薬液量を一括計算"]
}, {
  ver: "v8.8",
  date: "2026-07",
  isNew: false,
  notes: ["前回と同じ薬液・未送信バッジ・自動リトライ"]
}];

// 設定タブ。開いている欄は、画面の新旧を切り替えても残す(v9.67)
function SettingsTab(p) {
  const [newCrop, setNewCrop] = useState("");
  const [openSec, setOpenSec] = useState({});
  // 上部の「チームの設定を開く」から来たとき
  useEffect(() => {
    if (!p.teamJump) return;
    setOpenSec(s => ({
      ...s,
      team: true
    }));
    p.setTeamJump(false);
  }, [p.teamJump]);
  const toggleSec = key => setOpenSec(s => ({
    ...s,
    [key]: !s[key]
  }));
  // 普段は使わない設定(送り直し・移行・開発用・タンク・使用回数・全消去など)は既定で隠す(v9.55)
  const [adv, setAdvState] = useState(() => {
    try {
      return localStorage.getItem("tankmix:settingsadv") === "on";
    } catch (e) {
      return false;
    }
  });
  const setAdv = v => {
    setAdvState(v);
    try {
      localStorage.setItem("tankmix:settingsadv", v ? "on" : "off");
    } catch (e) {/* 保存できなくても表示は切り替わる */}
  };
  // 農薬データの取り込み状態。例:「6,275件・2026-08-23 取り込み」
  const chemDbStatus = p.chemDbInfo ? Number(p.chemDbInfo.count || 0).toLocaleString() + "件・" + String(p.chemDbInfo.savedAt || "").slice(0, 10) + " 取り込み" : "未取り込み";
  const props = {
    ...p,
    view: {
      openSec,
      toggleSec,
      adv,
      setAdv,
      chemDbStatus,
      newCrop,
      setNewCrop
    }
  };
  return pickUi(React.createElement(AxSettingsTab, props), React.createElement(SettingsTabOld, props));
}
function SettingsTabOld(p) {
  const {
    openSec,
    toggleSec,
    adv,
    setAdv,
    chemDbStatus,
    newCrop,
    setNewCrop
  } = p.view;
  // APIキーは肩越しに見られると悪用されるので、既定では伏せて表示する。
  // 打ち間違いの確認ができないと困るので、目のボタンで一時的に出せるようにする。
  const [showKey, setShowKey] = useState(false);
 // 共有パスワードの伏せ字を一時的に外す
  const [openVer, setOpenVer] = useState({});
 // 古い共有方式の開閉
  // 送信・共有カードの中の段見出し。ボタンが6つ並んでいて
  // どれを押せばいいのか分からなかったのを、番号付きの段に分ける。
  const secHead = (t, first) => /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 14,
      fontWeight: 800,
      color: "#1C2B21",
      marginTop: first ? 4 : 18,
      marginBottom: 8,
      paddingTop: first ? 0 : 14,
      borderTop: first ? "none" : "1px solid #E3E8E0"
    }
  }, t);
  // v9.48: 見出しだけの箱が11枚並んでいたので、罫線でつないだ1つの一覧にする
  return /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    style: S.settingsGroupCap
  }, "基本"), /*#__PURE__*/React.createElement("div", {
    className: "settings-list"
  }, /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, collapsibleHead("共有とチーム", openSec.team, () => toggleSec("team")), openSec.team && /*#__PURE__*/React.createElement(React.Fragment, null, adv && (secHead("共有の入切", true)), adv && (React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 10,
      flexWrap: "wrap",
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setShareOn(!p.shareOn),
    style: {
      ...S.secondaryBtn,
      background: p.shareOn ? "#2F6B45" : "#9A3B26",
      color: "#fff",
      borderColor: "transparent",
      minWidth: 150
    }
  }, p.shareOn ? "☁ 共有オン" : "🚫 共有オフ"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontSize: 12,
      color: "#5b6b60"
    }
  }, SETTINGS_NOTE.shareWhere))), adv && (React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.share)), secHead("記録者とチーム", !adv), React.createElement("div", {
    style: {
      ...S.areaGrid,
      marginTop: 10
    }
  }, /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "記録者名"), /*#__PURE__*/React.createElement("input", {
    value: p.recorder,
    onChange: e => p.setRecorder(e.target.value),
    placeholder: "例:藤本",
    style: S.fieldInput
  })), /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "チームコード(共有用)"), /*#__PURE__*/React.createElement("input", {
    value: p.teamCode,
    onChange: e => p.setTeamCode(e.target.value),
    placeholder: "推測されにくい英数字(12文字以上を推奨)",
    style: S.fieldInput,
    autoCapitalize: "off"
  }), p.teamCodeAtLoad && p.teamCode.trim() && p.teamCodeAtLoad !== p.teamCode.trim() && /*#__PURE__*/React.createElement("div", {
    // チームを変えても端末の圃場・作業・薬剤は残る。
    // 残るだけならさして問題はないが、そのあと編集すると
    // 自動送信に乗って新しいチームへ出ていく。勝手に消さず知らせるだけにする(v8.78)
    style: {
      marginTop: 8,
      padding: "9px 11px",
      borderRadius: 8,
      background: "#FFF4D6",
      border: "1px solid #E3B505",
      fontSize: 12,
      lineHeight: 1.6,
      color: "#6B4E00"
    }
  }, "⚠ " + teamChangedText(p.teamCodeAtLoad)))), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.team)))), /*#__PURE__*/adv && React.createElement(React.Fragment, null, React.createElement("div", {
    style: S.settingsGroupCap
  }, "データのやりとり"), /*#__PURE__*/React.createElement("div", {
    className: "settings-list"
  }, /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, collapsibleHead("同期と送り直し", openSec.send, () => toggleSec("send")), openSec.send && /*#__PURE__*/React.createElement(React.Fragment, null, adv && (React.createElement("button", {
    onClick: p.testConnection,
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 12
    }
  }, "接続テスト")), adv && (secHead("圃場・薬剤の同期")), adv && (React.createElement("button", {
    onClick: p.syncShared,
    disabled: p.syncing,
    style: {
      ...S.secondaryBtn,
      width: "100%"
    }
  }, "🔁 今すぐ同期する")), adv && (React.createElement("label", {
    style: {
      ...S.areaField,
      marginTop: 12
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "自動取得の間隔(作業タブ・地図タブを開いている間)"), /*#__PURE__*/React.createElement("select", {
    value: p.pullSec,
    onChange: e => p.setPullSec(e.target.value),
    style: S.unitSelect
  }, PULL_SEC_CHOICES.map(v => /*#__PURE__*/React.createElement("option", {
    key: v,
    value: v
  }, PULL_SEC_LABELS[v]))))), adv && (React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.pull)), adv && (React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.sync)), adv && (secHead("作業データの送り直し")), adv && (React.createElement("button", {
    onClick: () => p.pushPlan(),
    disabled: p.syncing,
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginBottom: 8
    }
  }, "📋 作業予定を送り直す")), adv && (React.createElement("button", {
    onClick: () => p.pushResults(),
    disabled: p.syncing,
    style: {
      ...S.secondaryBtn,
      width: "100%"
    }
  }, "🚦 実績を送り直す")), adv && (React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.resend)), adv && (React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.privacy)))))), /*#__PURE__*/React.createElement("div", {
    style: S.settingsGroupCap
  }, "記録・表示"), /*#__PURE__*/React.createElement("div", {
    className: "settings-list"
  }, React.createElement("section", {
    style: S.card
  }, collapsibleHead("表示単位", openSec.unit, () => toggleSec("unit")), openSec.unit && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("label", {
    style: {
      ...S.areaField,
      marginBottom: 14
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "面積の単位"), /*#__PURE__*/React.createElement("select", {
    value: p.areaUnitKey,
    onChange: e => p.setAreaUnitKey(e.target.value),
    style: S.unitSelect
  }, AREA_UNITS.map(u => /*#__PURE__*/React.createElement("option", {
    key: u.key,
    value: u.key
  }, u.label)))), /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "薬量・液量の単位"), /*#__PURE__*/React.createElement("select", {
    value: p.volUnitKey,
    onChange: e => p.setVolUnitKey(e.target.value),
    style: S.unitSelect
  }, VOL_UNITS.map(u => /*#__PURE__*/React.createElement("option", {
    key: u.key,
    value: u.key
  }, u.label)))), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.unit))), React.createElement("section", {
    style: S.card
  }, collapsibleHead("画面の新旧", openSec.workui, () => toggleSec("workui")), openSec.workui && React.createElement(React.Fragment, null, React.createElement("label", {
    style: S.areaField
  }, React.createElement("span", {
    style: S.smallLabel
  }, "使う画面"), React.createElement("select", {
    value: workUiOf(readWorkUi(), canUseAstryx()),
    disabled: !canUseAstryx(),
    onChange: e => {
      saveWorkUi(e.target.value);
      p.redraw(n => n + 1);
    },
    style: S.unitSelect
  }, React.createElement("option", {
    value: "new"
  }, "新しい画面"), React.createElement("option", {
    value: "old"
  }, "以前の画面"))), React.createElement("p", {
    style: S.note
  }, canUseAstryx() ? SETTINGS_NOTE.workui : SETTINGS_NOTE.workuiOff))), React.createElement("section", {
    style: S.card
  }, collapsibleHead("作物マスタ(圃場登録時に選べる作物)", openSec.crop, () => toggleSec("crop")), openSec.crop && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("input", {
    value: newCrop,
    placeholder: "作物名を追加(例:キャベツ)",
    onChange: e => setNewCrop(e.target.value),
    style: {
      ...S.fieldInput,
      flex: 1
    }
  }), /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      if (newCrop.trim()) {
        p.addCrop(newCrop.trim());
        setNewCrop("");
      }
    },
    disabled: !newCrop.trim(),
    style: {
      ...S.smallPrimary,
      opacity: newCrop.trim() ? 1 : 0.4
    }
  }, "追加")), p.crops.length === 0 && /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.empty,
      padding: "16px 8px"
    }
  }, "まだ作物がありません。よく使う作物を登録しておくと、圃場登録で選べます。"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 12
    }
  }, p.crops.map(c => /*#__PURE__*/React.createElement("span", {
    key: c,
    style: S.cropChip
  }, c, /*#__PURE__*/React.createElement("button", {
    onClick: () => p.deleteCrop(c),
    style: S.cropChipX,
    "aria-label": "削除"
  }, "✕")))))), adv && (React.createElement("section", {
    style: S.card
  }, collapsibleHead("散布タンク", openSec.tank, () => toggleSec("tank")), openSec.tank && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "タンク容量(L)"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    inputMode: "decimal",
    min: "0",
    step: "10",
    value: p.tankCapacityL,
    onChange: e => p.setTankCapacityL(e.target.value),
    placeholder: "200",
    style: S.fieldInput,
    className: "num"
  })), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.tank)))), adv && (React.createElement("section", {
    style: S.card
  }, collapsibleHead("農薬の使用回数", openSec.season, () => toggleSec("season")), openSec.season && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("label", {
    style: S.areaField
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "作期の開始日"), /*#__PURE__*/React.createElement("input", {
    type: "date",
    value: p.seasonStart,
    onChange: e => e.target.value && p.setSeasonStart(e.target.value),
    style: S.fieldInput,
    className: "num"
  })), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.season)))), React.createElement("section", {
    style: S.card
  }, collapsibleHead("農薬データ", openSec.chemdb, () => toggleSec("chemdb")), openSec.chemdb && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, "この端末の状態"), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 6,
      fontWeight: 700,
      color: p.chemDbInfo ? "#166534" : "#92400e"
    }
  }, chemDbStatus), /*#__PURE__*/React.createElement("button", {
    onClick: p.importChemDb,
    disabled: p.chemDbBusy,
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 12,
      opacity: p.chemDbBusy ? 0.6 : 1
    }
  }, p.chemDbBusy ? "取り込み中… " + (p.chemDbProgress || "") : "⬇ 農薬データを取り込む"), /*#__PURE__*/React.createElement("button", {
    onClick: p.deleteChemDb,
    disabled: p.chemDbBusy || !p.chemDbInfo,
    style: {
      ...S.smallSecondary,
      width: "100%",
      marginTop: 8,
      padding: "13px 0",
      opacity: p.chemDbBusy || !p.chemDbInfo ? 0.5 : 1
    }
  }, "🗑 取り込んだデータを削除"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.chemdb), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.source))), p.excluded && p.excluded.length > 0 && /*#__PURE__*/React.createElement("section", {
    style: S.card
  }, collapsibleHead("この端末で外した圃場(" + p.excluded.length + "件)", openSec.excluded, () => toggleSec("excluded")), openSec.excluded && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.excluded), /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      if (confirm("外した" + p.excluded.length + "件をすべてこの端末の一覧へ戻しますか？")) p.setExcluded([]);
    },
    style: {
      ...S.smallDanger,
      marginTop: 10,
      marginBottom: 4
    }
  }, "すべて一覧に戻す"), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8
    }
  }, p.excluded.map(id => {
    // 除外したあと他の端末がその圃場を削除した場合、生の一覧からも引けない。
    // その場合もIDだけ出し、戻すボタンは残す(消さないと永久に残ってしまう)
    const f = (p.fieldsAll || []).find(x => String(x.id) === id);
    const label = f ? f.name : "(共有データにありません) ID:" + id;
    return /*#__PURE__*/React.createElement("div", {
      key: id,
      style: {
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 0",
        borderTop: "1px solid #E3E8E0"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: {
        flex: 1
      }
    }, label), /*#__PURE__*/React.createElement("button", {
      onClick: () => p.setExcluded(toggleExcluded(p.excluded, [id], false)),
      style: S.smallSecondary
    }, "戻す"));
  }))))), /*#__PURE__*/React.createElement("div", {
    style: S.settingsGroupCap
  }, "地図"), /*#__PURE__*/React.createElement("div", {
    className: "settings-list"
  }, React.createElement("section", {
    style: S.card
  }, collapsibleHead("地図タブの設定", openSec.map, () => toggleSec("map")), openSec.map && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, "既定の地図エンジン"), /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.segWrap,
      marginTop: 6,
      marginBottom: 14
    }
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setMapEngine("leaflet"),
    style: {
      ...S.seg,
      ...(p.mapEngine === "leaflet" ? S.segOn : {})
    }
  }, "無料地図(Leaflet)"), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.setMapEngine("google"),
    style: {
      ...S.seg,
      ...(p.mapEngine === "google" ? S.segOn : {})
    }
  }, "Google マップ")), /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, "Google Maps APIキー"), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      alignItems: "center",
      marginTop: 6
    }
  }, /*#__PURE__*/React.createElement("input", {
    // type=password にすると端末が伏せ字にしてくれる(自前で● に置き換えると
    // 本物の値が消えてしまい、保存で空のキーを書き込む事故になる)
    type: showKey ? "text" : "password",
    value: p.gmapKeyInput,
    onChange: e => p.setGmapKeyInput(e.target.value),
    placeholder: "AIzaSy...",
    style: {
      ...S.fieldInput,
      flex: 1,
      fontFamily: "monospace",
      fontSize: 14
    },
    autoCapitalize: "off",
    autoCorrect: "off",
    autoComplete: "off",
    spellCheck: false
  }), /*#__PURE__*/React.createElement("button", {
    onClick: () => setShowKey(v => !v),
    style: {
      ...S.smallSecondary,
      flexShrink: 0
    },
    title: showKey ? "キーを隠す" : "キーを表示する",
    "aria-label": showKey ? "キーを隠す" : "キーを表示する"
  }, showKey ? "🙈" : "👁")), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.saveGmapKey(p.gmapKeyInput),
    style: {
      ...S.smallSecondary,
      marginTop: 10
    }
  }, "💾 APIキーを保存"), p.gmapKey && /*#__PURE__*/React.createElement("span", {
    style: {
      ...S.smallLabel,
      marginLeft: 10,
      color: "#2E7D4F"
    }
  }, "✓ 保存済み"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.map), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 16,
      paddingTop: 14,
      borderTop: "1px solid #E3E9DF"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: S.smallLabel
  }, "マップID(任意・地図を指で回したいとき)"), /*#__PURE__*/React.createElement("input", {
    value: p.gmapIdInput,
    onChange: e => p.setGmapIdInput(e.target.value),
    placeholder: "例: 8f3a1b2c4d5e6f70",
    style: {
      ...S.fieldInput,
      width: "100%",
      marginTop: 6,
      fontFamily: "monospace",
      fontSize: 14
    },
    autoCapitalize: "off",
    autoCorrect: "off",
    autoComplete: "off",
    spellCheck: false
  }), /*#__PURE__*/React.createElement("button", {
    onClick: () => p.saveGmapId(p.gmapIdInput),
    style: {
      ...S.smallSecondary,
      marginTop: 10
    }
  }, "💾 マップIDを保存"), p.gmapId && /*#__PURE__*/React.createElement("span", {
    style: {
      ...S.smallLabel,
      marginLeft: 10,
      color: "#2E7D4F"
    }
  }, "✓ 保存済み"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.mapid))))), /*#__PURE__*/React.createElement("div", {
    style: S.settingsGroupCap
  }, "その他"), /*#__PURE__*/React.createElement("div", {
    className: "settings-list"
  }, React.createElement("section", {
    style: S.card
  }, collapsibleHead("アプリの更新", openSec.update, () => toggleSec("update")), openSec.update && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: S.updateNow
  }, "この端末のバージョン ", /*#__PURE__*/React.createElement("strong", null, APP_VERSION)), progressDiffLine(), /*#__PURE__*/React.createElement("button", {
    onClick: p.forceUpdate,
    style: {
      ...S.primaryBtn,
      width: "100%",
      marginTop: 12
    }
  }, "🔄 最新版に更新する"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.update))), adv && (React.createElement("section", {
    style: S.card
  }, collapsibleHead("データ管理", openSec.data, () => toggleSec("data")), openSec.data && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("button", {
    onClick: p.eraseAllData,
    style: {
      ...S.smallDanger,
      width: "100%",
      padding: "13px 0"
    }
  }, "🗑 この端末のデータをすべて消去"), /*#__PURE__*/React.createElement("p", {
    style: S.note
  }, SETTINGS_NOTE.erase)))), React.createElement("section", {
    style: S.card
  }, collapsibleHead("使い方ガイド", openSec.guide, () => toggleSec("guide")), openSec.guide && APP_GUIDE.map((item, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      marginBottom: 14,
      borderLeft: "3px solid #2E7D4F",
      paddingLeft: 12
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 15,
      fontWeight: 800,
      color: "#1C2B21",
      marginBottom: 4
    }
  }, item.title), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13.5,
      color: "#4a5a50",
      lineHeight: 1.7
    }
  }, item.desc)))), React.createElement("section", {
    style: S.card
  }, collapsibleHead("バージョン履歴", openSec.history, () => toggleSec("history")), openSec.history && APP_HISTORY.map(v => {
    const open = openVer[v.ver] != null ? openVer[v.ver] : v.isNew;
    return /*#__PURE__*/React.createElement("div", {
      key: v.ver,
      style: {
        marginBottom: 6,
        border: "1px solid #E4EAE0",
        borderRadius: 10,
        overflow: "hidden"
      }
    }, /*#__PURE__*/React.createElement("button", {
      onClick: () => setOpenVer(s => ({
        ...s,
        [v.ver]: !open
      })),
      style: {
        width: "100%",
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "11px 14px",
        background: open ? "#EDF5EE" : "#fff",
        border: "none",
        cursor: "pointer",
        textAlign: "left"
      }
    }, v.isNew && /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 11,
        fontWeight: 800,
        color: "#fff",
        background: "#C74E36",
        borderRadius: 6,
        padding: "2px 7px",
        flexShrink: 0
      }
    }, "New"), /*#__PURE__*/React.createElement("span", {
      style: {
        ...S.versionTag,
        fontSize: 13,
        flexShrink: 0
      }
    }, v.ver), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 12.5,
        color: "#8a978e",
        flex: 1
      }
    }, v.date), /*#__PURE__*/React.createElement("span", {
      style: {
        fontSize: 16,
        color: "#8a978e",
        marginLeft: "auto"
      }
    }, open ? "▲" : "▼")), open && /*#__PURE__*/React.createElement("ul", {
      style: {
        paddingLeft: 20,
        margin: "4px 0 10px"
      }
    }, v.notes.map((n, i) => /*#__PURE__*/React.createElement("li", {
      key: i,
      style: {
        fontSize: 13,
        color: "#4a5a50",
        lineHeight: 1.8
      }
    }, n))));
  }))), /*#__PURE__*/React.createElement("button", {
    onClick: () => setAdv(!adv),
    style: {
      ...S.secondaryBtn,
      width: "100%",
      marginTop: 16
    }
  }, adv ? "詳しい設定を隠す" : "詳しい設定を表示"), /*#__PURE__*/React.createElement("p", {
    style: {
      ...S.note,
      textAlign: "center"
    }
  }, adv ? "送り直し・接続テストなどの普段使わない設定も出しています" : "送り直し・タンク・使用回数・全消去などは、ここを押すと出ます"));
}

// ═══════════════════ 全画面で作図するときの操作バー ═══════════════════
// 通常表示の作図パネルをそのまま全画面に出すと、画面の半分近くを占めて
// 肝心の地図が見えなくなる(説明文2行・大きなトグル・入力欄3つ・登録ボタン)。
// 全画面のときは1行に畳み、圃場名などの入力は「登録」を押したときだけ
// ポップアップで出す。地図を見ながら使う操作(頂点の追加・戻す・全消し)だけを残す。
//
// 作物名・地区の候補(datalist)はこの中に持つ。通常のパネルの中にある候補を
// 参照すると、全画面ではそのパネルごと描画されないため候補が出なくなる。
function DrawBarFull(p) {
  const [nameOpen, setNameOpen] = React.useState(false);
  const ready = p.drawPts.length >= 3 && !p.drawCrossed;
  const iconBtn = (label, onClick, disabled, title) => /*#__PURE__*/React.createElement("button", {
    onClick,
    disabled: !!disabled,
    title,
    "aria-label": title,
    style: {
      ...S.drawBarBtn,
      opacity: disabled ? 0.35 : 1
    }
  }, label);
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: S.drawBarFull
  }, /*#__PURE__*/React.createElement("div", {
    style: S.drawBarInfo,
    className: "num"
  }, p.drawPts.length, "点 ／ ", /*#__PURE__*/React.createElement("strong", {
    // ドラッグ中は React を動かせないので、この要素の中身を
    // 直接書き換えて面積を動かす(useLiveAreaReadout)。
    // v8.58までは ref を通常パネルにしか付けていなかったので、
    // 全画面だと指を離すまで面積が変わらなかった。
    ref: p.areaRef
  }, fmt(p.drawCrossed ? 0 : p.drawArea, 2)), " a", /*#__PURE__*/React.createElement("span", {
    ref: p.warnRef,
    style: {
      color: "#C74E36",
      fontWeight: 800,
      display: p.drawCrossed ? "" : "none"
    }
  }, " ⚠交差")),
  // 交差しているときだけ出す。全画面には説明を置く余地がないので、
  // 押せば直るボタンそのものを見せる
  p.drawCrossed ? iconBtn("🔀 並び順", p.fixTwist, false, "頂点の並び順を直す") : null, iconBtn(p.addMode ? "✏ ON" : "🔒 OFF", () => p.changeAddMode(!p.addMode), false, p.addMode ? "地図をタップすると頂点が増えます" : "地図をタップしても頂点は増えません"), iconBtn("↩", p.undoPt, p.histLen === 0, "1つ戻す"), /*#__PURE__*/React.createElement("button", {
    // ここは「全消し」ではなく「頂点を消すモード」。
    // ON の間は頂点をタップするとその頂点が消える。
    onClick: () => p.changeDelMode(!p.delMode),
    title: p.delMode ? "頂点をタップすると消えます" : "頂点を消すモードにする",
    "aria-label": "頂点を消す",
    style: {
      ...S.drawBarBtn,
      ...(p.delMode ? {
        background: "#FBE9E4",
        borderColor: "#C74E36",
        color: "#8a2f1c"
      } : {})
    }
  }, p.delMode ? "🗑 ON" : "🗑"), iconBtn("🧹", p.resetDrawState, p.drawPts.length === 0, "全消し"), iconBtn("✕", p.onCancel, false, "作図をやめる"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setNameOpen(true),
    disabled: !ready,
    style: {
      ...S.drawBarSave,
      opacity: ready ? 1 : 0.35
    }
  }, p.editing ? "✓ 保存" : "✓ 登録")), nameOpen && /*#__PURE__*/React.createElement("div", {
    style: S.modalOverlay,
    onClick: () => setNameOpen(false)
  }, /*#__PURE__*/React.createElement("div", {
    style: S.modalBox,
    "data-modal": "",
    onClick: e => e.stopPropagation()
  }, /*#__PURE__*/React.createElement("div", {
    style: S.listTitle
  }, p.editing ? "圃場を保存" : "圃場を登録"), /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel,
    className: "num"
  }, "頂点 ", p.drawPts.length, "点 ／ 面積 ", fmt(p.drawArea, 2), " a"), /*#__PURE__*/React.createElement("input", {
    value: p.newName,
    placeholder: "圃場名 ※必須",
    autoFocus: true,
    onChange: e => p.setNewName(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 10
    }
  }), /*#__PURE__*/React.createElement("input", {
    value: p.newCrop,
    placeholder: "作物名(任意)",
    list: "croplist-full",
    onChange: e => p.setNewCrop(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 8
    }
  }), /*#__PURE__*/React.createElement("datalist", {
    id: "croplist-full"
  }, (p.crops || []).map(c => /*#__PURE__*/React.createElement("option", {
    key: c,
    value: c
  }))), /*#__PURE__*/React.createElement("input", {
    value: p.newZone,
    placeholder: "地区(任意)",
    list: "arealist-full",
    onChange: e => p.setNewZone(e.target.value),
    style: {
      ...S.fieldInput,
      marginTop: 8
    }
  }), /*#__PURE__*/React.createElement("datalist", {
    id: "arealist-full"
  }, (p.areas || []).map(a => /*#__PURE__*/React.createElement("option", {
    key: a,
    value: a
  }))), /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      p.saveDraw();
      setNameOpen(false);
    },
    disabled: !p.newName.trim(),
    style: {
      ...S.primaryBtn,
      width: "100%",
      marginTop: 14,
      opacity: p.newName.trim() ? 1 : 0.4
    }
  }, p.editing ? "この圃場を保存(" : "この圃場を登録(", fmt(p.drawArea, 2), " a)"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setNameOpen(false),
    style: {
      ...S.smallSecondary,
      width: "100%",
      marginTop: 8
    }
  }, "地図に戻る"))));
}

// ═══════════════════ 進捗マップ(作業タブの「🚦 進捗地図」) ═══════════════════
// 作業タブの中で、作業一覧と切り替えて出す。圃場の位置を作図・編集する地図タブとは
// 別物で、その日の進み具合だけを見る。編集の操作は一切置いていない。散布の最中に
// 地図を触って、囲んだ形を壊す事故を避けるため(作図・編集は地図タブでしかできない)。
//
// 緑=実施済、赤=未実施、青=前日までに済、黄=その日の作業に入っていない圃場(対象外)。
// 屋外の直射日光下では中間の色(調合済の黄・未送信の橙)が赤とも緑とも読めず、
// 凡例も5つになって読む手間が増えていたので、v8.56で3つに絞った。
// 「調合済だがまだ散布していない」は未実施(赤)に含める。散布したかどうかだけが
// 現場で要る情報で、調合済かどうかは作業一覧側で分かる。
// 「実施済だがこの端末から未送信」も実施済(緑)。件数は地図の上に文字で出す。
const PROGRESS_STATES = {
  done: {
    fill: "#2E7D4F",
    stroke: "#14532B",
    mark: "✓",
    label: "実施済"
  },
  planned: {
    fill: "#D81111",
    stroke: "#7A0B0B",
    mark: "",
    label: "未実施"
  },
  // 今日の作業には入っていないが、直近の日に散布し終えている圃場。
  // 170圃場を数日かけて回るとき、赤(今日やる)と見分けが付かないと
  // 済んだ場所へまた向かうことになる。
  // 青にしたのは、衛星写真が緑と茶で埋まっているため。緑(実施済)と
  // 同系色にすると、少し離れただけで見分けられない。
  donePrev: {
    fill: "#2F6FA8",
    stroke: "#17415F",
    mark: "✓",
    label: "前日までに済"
  },
  none: {
    // 灰色だと衛星写真の上で地面と見分けにくい。
    // 黄色なら緑(実施済)・赤(未実施)のどちらとも見違えない。
    fill: "#E3B505",
    stroke: "#8A6D00",
    mark: "",
    label: "対象外"
  }
};
// 同じ圃場に複数の作業がぶら下がることがある(午前と午後で分けた等)。
// そのときは「いちばん進んでいる状態」を圃場の色にする。
const PROGRESS_RANK = {
  none: 0,
  donePrev: 1,
  planned: 2,
  done: 3
};
const PROGRESS_ORDER = ["done", "planned", "donePrev", "none"];

// ── 何日ぶんさかのぼって「済」を見るか ──
// 選んでいる作業日を含めた日数。3 なら「今日・前日・前々日」。
// 長くするほど古い実績まで青で残るので、次の作期に入ると邪魔になる。
//
// 広げたときの費用を実測した(170圃場・1日あたり170件・作業シート510行)。
//
//   サーバーが読むセル数   1日 12,264 → 3日 12,264(同じ)
//   応答(生)               26.5KB → 79.2KB
//   応答(gzip)             1.2KB → 2.7KB
//   端末で畳む時間         0.26ms → 0.50ms
//   署名と差分             0.22ms → 0.23ms
//
// 読む量が変わらないのは progressItems_ が範囲に関係なくシート全行を
// 読んでから絞るため。増えるのは応答の大きさだけで、それも圧縮が効く。
// 0.3Mbps でも 0.07 秒。45秒ごとの通信量は gzip で 1時間あたり約0.2MB。
//
// ※ gzip が実際に効くかは、Googleのフロントが Accept-Encoding を
//   尊重するかによる。未検証。効かない場合は1時間あたり約6MBになる。
// ※ GAS の実行時間と往復そのもの(通常0.5〜3秒)は測れていない。
//   ただし読む量が同じなので、範囲を広げたことでは増えないはず。
// 進捗地図がさかのぼる日数(選んでいる日を含む)。
// 2 = 今日と前日だけ。v9.00 までは 3 だったが、青(前日までに済)は
// 前の日1日で十分という現場の判断で 2 にした(v9.01)。
// この値は「地図の青」と「引き継ぎの対象」の両方に効く。
// 大きくするとそのぶんだけサーバーから取る行が増える。
const PROGRESS_CARRY_DAYS = 2;
// サーバーから来る状態は planned / mixed / done の3種類(Code.gs の「状態」列)。
// 地図は実施済かどうかしか見ないので、ここで2つに寄せる。
const toMapStatus = st => st === "done" || st === "local" ? "done" : "planned";
// 進捗地図を開いている間の自動取得の間隔。短くするほど他の端末の実績が早く
// 映るが、そのぶんGASの実行回数と通信量が増える。45秒は未計測の暫定値。
// 圃場名の札を出しはじめる倍率。Leaflet版とGoogle版で揃える
const PROGRESS_LABEL_MIN_ZOOM = 15;
// 圃場登録タブの地図で札を出しはじめる倍率。こちらも Leaflet版と Google版で揃える。
// 進捗地図(15)より1つ寄ってからにしてある。作図中は頂点を掴むので、
// 札が多いと掴みたい点が隠れる。
//
// v9.10 まで、この 16 を2つの component の中に別々に書いていた。片方だけ
// 動かしても誰も気づかない。実際、Leaflet に入れた手当てが Google 側に
// 入っていない不具合が v9.10 で見つかっている(08節)。定数は1か所に置く。
const FIELD_LABEL_MIN_ZOOM = 16;


// ── 進捗地図の土台を作る(v9.03で関数に出した) ──
//
// サーバーの progress が返した内容(items)を土台にし、この端末にしかない
// 未送信の実績(works)を上へ重ねる。同じ作業が両方に出るので作業IDで畳み、
// あとから入れる works が勝つ。散布済を外した直後は手元が正しいため。
//
// 古い Code.gs は作業IDを返さない。そのときは重ねられず二重に数えるが、
// 分かれるのは「手元だけ済」の途中の状態だけで、出るのは赤(安全側)。
//
// items を空で呼べば「pull で受け取った作業だけ」で同じものが作れる。
// 提案A(progress をやめて pull に寄せる)の突き合わせに使う。
const progressEntries = (items, works, from, to, recorder) => {
  const byWork = new Map();
  let anon = 0;
  const put = (id, fieldId, wd, st) => {
    const key = id === undefined || id === null || id === "" ? "?" + ++anon : String(id);
    byWork.set(key, Object.assign({}, st, {
      // どの日の作業か。日をまたいで畳むので、これが無いと
      // 前の日の実績と今日の実績を区別できない(v8.95)
      workDate: String(wd || ""),
      // 圃場IDはサーバー経由だと数値、端末側も数値だが、過去の版で文字列に
      // なったデータが混ざりうる。取り違えると同じ圃場が2件に割れて、
      // 片方が地図に出ない。キーは文字列に揃えて突き合わせる。
      fieldKey: String(fieldId)
    }));
  };
  // サーバー由来にも同じ範囲を掛ける(v9.08)。
  //
  // items は端末に保存した写し(tankmix:progresssnap)から来ることがある。
  // 写しは前に取ったときの範囲のままなので、範囲を狭めたあと
  // (v9.01 で 3日 → 2日にした)や、作業日を切り替えた直後は、
  // 範囲の外の日が混ざる。手元の作業だけ範囲で切っていたため、
  // 写しにしか無い古い日が「前の日に済んだ(青)」として地図に残っていた。
  //
  // 提案A の照合が実データで拾った(prevDate 進捗=2026-08-29 / 受信=空 が9圃場)。
  // 直したのは進捗地図そのものの振る舞いで、照合はそれを見つける役に立った。
  (items || []).forEach(it => {
    const wd = String(it.workDate || "");
    if (!wd || wd < from || wd > to) return;
    put(it.id, it.fieldId, it.workDate, {
    status: toMapStatus(it.status || "planned"),
    by: it.by || "",
    at: it.at || "",
    // 最後に済ませた人を選ぶための刻。古い Code.gs は返さない(空になる)
    atTime: it.atTime || "",
    sprayedL: it.sprayedL || 0,
    plannedL: it.plannedL || 0,
    areaA: it.areaA || "",
    pending: false
    });
  });
  (works || []).forEach(w => {
    if (!w.workDate || w.workDate < from || w.workDate > to) return;
    put(w.id, w.fieldId, w.workDate, {
      status: w.reported ? "done" : "planned",
      // 他の端末から受け取った作業は、その端末の記録者名を使う。手元を後に
      // 重ねるので、ここで recorder を入れるとサーバーの名前を潰す(v8.97)
      by: workBy(w, recorder),
      at: w.reportDate || "",
      atTime: w.reportAt || "",
      sprayedL: parseFloat(w.sprayedL) || 0,
      plannedL: parseFloat(w.plannedL) || 0,
      areaA: w.reportAreaA || "",
      // この端末で入れたが、まだ送れていない実績。色は変えず件数だけ出す
      pending: !!(w.reported && w.updatedAt && w.updatedAt !== w.pushedAt)
    });
  });
  return Array.from(byWork.values());
};

// ── サーバーにだけ残っている作業を拾う ──
// v9.09 までは ProgressMapTab の useMemo に直に書いていた。
// 拾ったものは「サーバーから外す」ボタンに渡る。墓標が積まれて他の端末からも
// 消える。取り消せないので、拾いすぎはそのまま事故になる。
const serverOrphans = (items, works, from, to) => {
  const localIds = new Set();
  (works || []).forEach(w => {
    if (!w.workDate || w.workDate < from || w.workDate > to) return;
    localIds.add(String(w.id));
  });
  return (items || []).filter(it => {
    if (it.id === undefined || it.id === null || it.id === "") return false;
    // 手元と同じ範囲でサーバー側も絞る。絞らないと、端末に保存した写し
    // (tankmix:progresssnap)が前の期間のまま残っている間、その期間の作業が
    // まるごと残骸に見える。手元にちゃんとある作業なのに、
    // 「直近3日の作業N件」と言いながら別の期間を消すことになる。
    // 作業日を変えた直後は取り直しが終わっておらず、圏外なら永久に終わらない。
    // 日付が入っていない行は判断できないので、拾わない側に倒す(v9.10)
    const wd = String(it.workDate || "");
    if (!wd || wd < from || wd > to) return false;
    return !localIds.has(String(it.id));
  });
};

// ── 2つの土台を突き合わせる(提案A の下ごしらえ・v9.03) ──
//
// progress をやめて pull だけにしてよいかは、理屈では決められない。
// 実際のデータで「同じものが出るか」を見てから外す。
// 地図に出しているのは a のほう。b は works だけで作ったもの。
// 見るのは地図の見た目を決める項目だけ。at や sprayedL は吹き出しの中身で、
// ここがずれても色は変わらないが、吹き出しも見比べる対象なので入れる。
const PROGRESS_DIFF_KEY = "tankmix:progressdiff";
const PROGRESS_DIFF_KEYS = ["status", "by", "at", "sprayedL", "plannedL", "areaA", "prevDate"];
const progressMapDiff = (a, b) => {
  const out = [];
  const keys = new Set();
  (a || new Map()).forEach((v, k) => keys.add(k));
  (b || new Map()).forEach((v, k) => keys.add(k));
  Array.from(keys).sort().forEach(k => {
    const x = a && a.get(k), y = b && b.get(k);
    if (!x && !y) return;
    if (!x) { out.push({ field: k, why: "pullだけにある" }); return; }
    if (!y) { out.push({ field: k, why: "progressだけにある" }); return; }
    for (let i = 0; i < PROGRESS_DIFF_KEYS.length; i++) {
      const key = PROGRESS_DIFF_KEYS[i];
      if (String(x[key] == null ? "" : x[key]) !== String(y[key] == null ? "" : y[key])) {
        out.push({ field: k, why: key, a: x[key], b: y[key] });
        return;
      }
    }
  });
  return out;
};


// 圃場名・面積の札を出すか。
//
// 札は圃場1枚につきDOMを1つ(Leaflet)ないし2つ(Google:名前と面積で別マーカー)
// 作る。効くのはパンより「作り直し」で、札は中央寄せのために実寸を測らせるので
// レイアウトが同期的に走る。進捗地図は45秒ごとに全部作り直すため、そのたびに
// 画面が止まる。
//
// Leaflet 1.9.4 / PC(Chromium・1280x720)での実測。中央値。
//   圃場数   作り直し(札なし → 札あり)   1回のパン(札なし → 札あり)
//     50       1.4ms →  28.2ms            0.51ms → 0.70ms
//    100       2.3ms →  74.5ms            0.48ms → 1.04ms
//    200       3.5ms → 173.7ms            0.64ms → 1.60ms
//    400       7.6ms → 537.5ms            1.32ms → 1.74ms
// 圃場数に対して加速度的に増える。スマホはこれより数倍遅い。
// 計測に使ったページは残していない(tools/ には入れていない)。
//
// 倍率のしきい値だけでは、寄った状態で圃場が密なときに逃げ道がない。
// 手で消せるようにする(既定は従来どおり出す)。
const labelsVisible = (on, zoom) => on !== false && zoom >= PROGRESS_LABEL_MIN_ZOOM;

// ── 札はツールチップではなく divIcon で作る(v9.01) ──
//
// Leaflet の permanent ツールチップは、中央寄せの位置を決めるために
// 1枚ごとに offsetWidth / offsetHeight を読む。これが同期のレイアウトを
// 強制するため、枚数に対して二乗的に遅くなる。
//
// 実測(Leaflet 1.9.4 / Chromium / 375px幅の入れ物、中央値):
//   枚数   札なし   ツールチップ   divIcon
//     30    1.0ms     64.8ms      2.3ms
//     60    2.9ms    243.6ms      6.3ms
//    128    6.6ms    995.1ms     11.4ms
//    170    6.2ms    886.3ms     17.1ms
// 170枚で 886ms → 17ms(52倍)。スマホはこれより数倍遅いので、
// 従来は1回の描き直しで数秒止まっていたと見られる(実機は未計測)。
//
// divIcon は大きさを測らない(位置はアンカーだけで決まる)。
// 中央寄せは CSS の transform で行うので、見た目は変わらない。
// iconSize を null にして外側を 0×0 にし、中の span をずらす。
//
// interactive:false は必須。札がクリックを食うと、圃場を押しても
// 吹き出しが開かなくなる(札は圃場の真上に重なっている)。
const makeFieldLabel = (L, latlng, html, sizeClass) => L.marker(latlng, {
  icon: L.divIcon({
    className: "field-label fl-" + sizeClass,
    html: '<span class="fl-inner">' + html + "</span>",
    iconSize: null
  }),
  interactive: false,
  keyboard: false
});

// ── Google マップ版の札(v9.44) ──
// 旧版は名前・面積・記録者を透明マーカー(g.Marker)3枚に分けて縦積みしていた。
// g.Marker のラベルは1行しか入らず改行も効かないためで、圃場1枚で最大3
// オーバーレイになる。50〜150圃場では札ありのピンチ・パンが重い(レガシー
// Marker は数が増えると重い)。AdvancedMarkerElement は content に任意のDOMを
// 置けるので、名前・面積・記録者を1枚のDOMに入れて1オーバーレイに集約する。
// 見た目は Leaflet 版の札(.fl-inner)に揃える。
// AdvancedMarkerElement は mapId のあるベクター地図でしか描けない。
// このアプリは gmapId があるときだけベクターにしているので、そこを満たすときだけ使う。
const gmAdvSupported = (g, gmapId) =>
  !!(g && g.marker && g.marker.AdvancedMarkerElement && gmapId);
// lines は [{cls, text}]。cls は Leaflet 版と同じ fl-name / fl-area / fl-by。
// 圃場名も記録者名も他端末から来た文字列なので、必ずエスケープしてから入れる(XSS)。
const makeGmAdvLabel = (g, map, ctr, lines, size) => {
  const el = document.createElement("div");
  el.className = "gm-adv-label gm-adv-" + size;
  el.innerHTML = (lines || []).map(ln =>
    '<span class="' + ln.cls + '">' + escapeHtml(ln.text) + "</span>").join("");
  return new g.marker.AdvancedMarkerElement({
    map: map,
    position: { lat: ctr[0], lng: ctr[1] },
    content: el,
    // 札はクリックを食わない。圃場(ポリゴン)のタップで吹き出しを開く
    gmpClickable: false
  });
};
// オーバーレイの取り外し。g.Polygon / g.Marker は setMap(null) で外すが、
// AdvancedMarkerElement は setMap を持たず、map=null で外す。混在しても
// 落ちないよう両対応にする(v9.44)。片方しか見ないと札が消えずに残る
const removeGmOverlay = o => {
  if (!o) return;
  if (typeof o.setMap === "function") o.setMap(null);
  else o.map = null;
};

// ── 面積ごとに札を出す倍率を分ける ──
//
// 一律のしきい値(15)だと、小さい圃場の札が圃場より大きくなり、
// 隣と重なってどれがどれか分からなくなる。
//
// 地図上で圃場が何pxになるかは倍率で決まる。
// 地上分解能(m/px) = 156543.03 × cos(緯度) ÷ 2^倍率。
// 熊本(北緯32.8度、cos≈0.84)で計算すると:
//   倍率 14 = 8.03 m/px / 15 = 4.02 / 16 = 2.01 / 17 = 1.00 / 18 = 0.50
// 圃場を正方形と見なした一辺は √(面積 a × 100) m なので:
//   面積    一辺    倍率15   倍率16   倍率17
//     5a    22.4m    5.6px   11.1px   22.3px
//    10a    31.6m    7.9px   15.7px   31.5px
//    30a    54.8m   13.6px   27.3px   54.6px
//   100a   100.0m   24.9px   49.8px   99.6px
// 札の幅は 60～90px ある。つまり倍率15 では 100a でさえ札のほうが大きい。
//
// それでも大きい圃場は従来どおり 15 で出す。引いた状態で
// 「どのへんに何があるか」を見るのに使っているから。
// 小さいものだけ先送りにする。
//
// 境目は日本の水田の常識に合わせた。
//   30a 以上 = 大(基準區画の30a区画以上)     → 15
//   10a 以上 = 中(1反～)                        → 16
//   10a 未満 = 小                                → 17
// 面積が未登録(空)のものは大扱いにする。出さないと
// 「寄っても名前が出ない圃場がある」という見え方になる。
// step は「その地図の基準の倍率から何段寄ってから出すか」。
// 基準は地図ごとに違う(進捗地図 15 / 圃場登録タブ 16)ので、
// ここに絶対の倍率を書かない。書くと片方の地図の振る舞いが変わる。
const LABEL_SIZE_BREAKS = [
  { min: 30, step: 0, size: "lg" }, // 大
  { min: 10, step: 1, size: "md" }, // 中
  { min: 0,  step: 2, size: "sm" }  // 小
];
const labelSizeOf = areaA => {
  const a = parseFloat(areaA);
  if (!isFinite(a) || a <= 0) return LABEL_SIZE_BREAKS[0]; // 未登録は大扱い
  for (let i = 0; i < LABEL_SIZE_BREAKS.length; i++) {
    if (a >= LABEL_SIZE_BREAKS[i].min) return LABEL_SIZE_BREAKS[i];
  }
  return LABEL_SIZE_BREAKS[LABEL_SIZE_BREAKS.length - 1];
};
// この圃場の札を今の倍率で出すか。
// on は手動の入切(「🏷 札なし」)。これが優先する。
// v9.01 までは「帯(大だけ/大・中/全部)」を作って描き直しの回数を減らしていたが、
// v9.02 の間引きは倍率ごとに結果が変わるので、帯では足りなくなった(帯のままだと
// 十分に寄っても落とされた札が出てこない)。今は Math.floor(zoom) を直接見る。
const fieldLabelVisible = (on, zoom, areaA, base) =>
  on !== false && zoom >= (base === undefined ? PROGRESS_LABEL_MIN_ZOOM : base) + labelSizeOf(areaA).step;

// ── 札の重なりを見て間引く(v9.02) ──
//
// 倍率のしきい値(v9.00)だけでは、引いた状態で札が重なるのを
// 止められない。倍率15では30aの圃場でさえ地図上 27px しかないのに
// 札は 60～90px あるので、「札のほうが圃場より大きい」という関係は
// しきい値をどう動かしても変わらない。170圃場を一番引いた状態で見ると
// 札が連なって地図が見えなくなる。
//
// そこで札を実際に置く位置に並べ、重なるものを落とす。
// 大きい圃場を優先して残す（引いた状態で目印になるのは大きい圃場）。
//
// 札の大きさは測らない。測ると v9.01 で消した同期レイアウトが戻る。
// CSS の font-size と padding から見積もる。
const LABEL_FONT = {
  lg: { name: 13, sub: 12, padX: 7, padY: 3 },
  md: { name: 12, sub: 11, padX: 6, padY: 2 },
  sm: { name: 11, sub: 10, padX: 5, padY: 1 }
};
// 1文字の幅を em で見積もる。ラテン・数字は半幅、それ以外(和字・記号)は全幅。
// 間引きの判定にしか使わないので、多少ずれても見た目は変わらない。
const LABEL_EM_NARROW = 0.58;
const textEmWidth = t => {
  const s = String(t == null ? "" : t);
  let w = 0;
  for (let i = 0; i < s.length; i++) w += s.charCodeAt(i) < 0x250 ? LABEL_EM_NARROW : 1;
  return w;
};
// 行の配列から札の外形(px)を見積もる。sub:true は小さい行(面積・記録者名)。
const labelBoxOf = (lines, size) => {
  const f = LABEL_FONT[size] || LABEL_FONT.md;
  let w = 0, h = 0;
  (lines || []).forEach(ln => {
    const fs = ln.sub ? f.sub : f.name;
    const x = textEmWidth(ln.text) * fs;
    if (x > w) w = x;
    h += Math.round(fs * (ln.sub ? 1.2 : 1.25));
  });
  return { w: Math.round(w) + f.padX * 2, h: h + f.padY * 2 };
};
// 圃場の札1枚分。中身は描画側と揃えること。
// 揃っていないと、実際より狭い札として判定し、重なったまま残る。
const fieldLabelBox = (nameText, areaText, byText, size) => labelBoxOf(
  [{ text: nameText }, { text: areaText, sub: true }].concat(
    byText ? [{ text: byText, sub: true }] : []),
  size);
// 重なる札を落とす。x,y は札の中心(px)、pri が大きいものを残す。
// pri が同じときは id 順。並び順で結果が変わると、45秒ごとの取り直しの
// たびに出たり消えたりする（ちらつきに見える）。
const thinLabels = items => {
  const kept = [];
  const out = new Set();
  (items || []).slice().sort((a, b) =>
    (b.pri - a.pri) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  ).forEach(it => {
    const l = it.x - it.w / 2, r = it.x + it.w / 2,
      t = it.y - it.h / 2, b = it.y + it.h / 2;
    for (let i = 0; i < kept.length; i++) {
      const k = kept[i];
      if (l < k.r && k.l < r && t < k.b && k.t < b) return;
    }
    kept.push({ l: l, r: r, t: t, b: b });
    out.add(it.id);
  });
  return out;
};
// 間引きの優先度。面積が大きいほど先に残る。
// 面積が未登録のものは labelSizeOf と揃えて「大」扱いにする。
const labelPriOf = areaA => {
  const a = parseFloat(areaA);
  return isFinite(a) && a > 0 ? a : LABEL_SIZE_BREAKS[0].min;
};

// ── 差分描画 ──
//
// 進捗地図は45秒ごとに取り直し、そのたびに全部の形と札を作り直していた。
// 中身が1つも変わっていなくても作り直す。statusByField が毎回別の Map に
// なるためで、実測で200圃場・札ありなら1回 173.7ms 画面が止まる。
//
// そこで「圃場1枚を描くのに要る材料」を1本の文字列にまとめ、前回と同じなら
// 触らない。違うものだけ消して作り直す。1枚を作り直すのは安いので、
// 部分的に塗り替えるような細工はしない(そこを間違えると、色だけ古いまま
// といった直しにくい不具合になる)。
//
// 材料に何を入れるかが全部で、入れ忘れると
// 「サーバーには届いているのに地図が変わらない」という形で出る。
// 利用者からは共有が壊れたのと見分けが付かないので、描画が読むものは
// 漏れなく入れる。実績・記録者・入力日は色を変えないが、圃場をタップした
// ときの吹き出しに出るので、これも入れる(落とすと吹き出しだけ古くなる)。
// showLabel は「地図全体で札を出すか」ではなく、
// **この圃場の札を今の倍率で出すか** を渡すこと(v9.00)。
// 札を出す倍率は面積ごとに違うので、全体の on/off だけを入れると
// 倍率を上げても署名が変わらず、小さい圃場の札が永久に出ない。
const fieldDrawSig = (f, st, showLabel, areaUnitKey) => {
  const U = "␟";
  return [
    st ? st.status : "none",
    st ? st.by || "" : "",
    st ? st.at || "" : "",
    st ? st.sprayedL || 0 : "",
    // 予定薬液量も吹き出しに出る(v9.26)。色は変わらないが、
    // 入れ忘れると「一括計算したのに吹き出しの予定量だけ古い」になる
    st ? st.plannedL || 0 : "",
    st ? st.areaA || "" : "",
    st && st.pending ? "1" : "",
    // 前の日に済ませた日付。色は donePrev のまま変わらないが、吹き出しに
    // 出るので入れる。落とすと吹き出しの日付だけ古くなる(v8.95)
    st ? st.prevDate || "" : "",
    // この圃場の札を出すかと、札の大きさ。面積で変わるので
    // 全体の on/off だけでは足りない(v9.00)。落とすと、倍率を変えても
    // 一部の札だけ古いまま残る
    showLabel ? "L" : "-",
    showLabel ? labelSizeOf(f.areaA).size : "",
    areaUnitKey || "",
    f.name || "",
    f.areaA == null ? "" : f.areaA,
    // 形を変えたとき(頂点を動かした・囲み直した)に気づくため。
    // 編集時刻が入らない古いデータのために、頂点の数も併せて見る
    f.updatedAt || "",
    (f.polygon || []).length
  ].join(U);
};

// 前回と今回の署名表を比べ、作り直す圃場と消す圃場を返す。
// 変わったものは「消してから作り直す」に寄せる(draw に入れる)。
//
// 45秒ごとに必ず走るので、ここ自体が高いと意味がない。node で実測(中央値)。
//   圃場数   変化なし(署名を作って比べるだけ)   1枚だけ変わったとき
//     50       0.17ms / 作り直し 0枚            0.11ms / 1枚
//    100       0.14ms / 0枚                     0.21ms / 1枚
//    200       0.40ms / 0枚                     0.32ms / 1枚
//    400       0.74ms / 0枚                     0.47ms / 1枚
// 全部作り直していた頃は 200圃場・札ありで 173.7ms だった(v8.89 の実測)。
const diffDraw = (prev, next) => {
  const draw = [],
    drop = [];
  next.forEach((sig, key) => {
    if (prev.get(key) !== sig) draw.push(key);
  });
  prev.forEach((sig, key) => {
    // 今回いないものは消す。変わったものも一度消してから作り直す
    if (!next.has(key) || next.get(key) !== sig) drop.push(key);
  });
  return {
    draw,
    drop
  };
};

// ── 進捗地図の中身(Leaflet版) ──
// 見出し・凡例・件数は親(ProgressMapTab)が持ち、ここは地図そのものだけを描く。
// 地図タブと同じく、無料地図(Leaflet)とGoogleマップを設定で切り替えられる。
// 親とは apiRef({ resize, fit })でやり取りする。地図の実体はライブラリごとに
// 別物なので、共通の関数名だけを約束して中身は各自が持つ。
function ProgressLeafletCanvas(p) {
  const containerRef = React.useRef(null);
  const mapRef = React.useRef(null);
  const layerRef = React.useRef(null);
  const fitRef = React.useRef([]); // 直近に描いた「その日の圃場」のポリゴン
  const fittedRef = React.useRef(false); // 最初の1回だけ自動で寄せる
  // 描いてある圃場。キー(圃場ID) → { layer, sig }。差分描画に使う
  const drawnRef = React.useRef(new Map());
  const [ready, setReady] = React.useState(false);
  const [zoom, setZoom] = React.useState(15);

  const fit = () => {
    const L = window.L;
    const pts = (fitRef.current || []).flat();
    if (!L || !mapRef.current || pts.length === 0) return;
    try {
      mapRef.current.fitBounds(L.latLngBounds(pts), {
        padding: [24, 24],
        maxZoom: 17
      });
    } catch (e) {
      // 座標が壊れている圃場が混ざっている場合。表示位置だけの話なので
      // ここで落とさず、今の表示のままにする
    }
  };

  // Leaflet 版も同じ理由で、作れなかったときにやり直せるようにしておく
  const [loadAttempt, setLoadAttempt] = React.useState(0);
  React.useEffect(() => {
    if (ready || mapRef.current) return;
    const t = setTimeout(() => {
      if (!mapRef.current) setLoadAttempt(n => n + 1);
    }, 2500);
    return () => clearTimeout(t);
  }, [ready, loadAttempt]);
  React.useEffect(() => {
    if (!window.L || !containerRef.current || mapRef.current) return;
    const L = window.L;
    const withPoly = (p.fields || []).filter(f => f.center);
    const map = L.map(containerRef.current, {
      zoomControl: true,
      attributionControl: true,
      maxZoom: 21
    }).setView(withPoly.length ? withPoly[0].center : [35.0, 137.0], withPoly.length ? 16 : 5);
    // タイルは地図タブと同じ国土地理院タイル(出典表示も同じ)。
    // 進捗地図のためだけに別の配信元を足さない
    L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg", {
      attribution: "地理院タイル",
      maxZoom: 21,
      maxNativeZoom: 18
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    // 入れ物が新しくなったので、前の地図に描いたという記憶は捨てる。
    // 残すと差分が「もう描いてある」と判断して、新しい地図が空のままになる
    drawnRef.current = new Map();
    map.on("zoomend", () => setZoom(map.getZoom()));
    mapRef.current = map;
    setZoom(map.getZoom());
    setReady(true);
    setTimeout(() => map.invalidateSize(), 200);
    if (p.apiRef) p.apiRef.current = {
      resize: () => mapRef.current && mapRef.current.invalidateSize(),
      fit,
      locate
    };
    return () => {
      map.remove();
      mapRef.current = null;
      drawnRef.current = new Map();
      if (p.apiRef) p.apiRef.current = null;
    };
  }, [loadAttempt]);

  // ── 現在地を常に出す ──
  // 押したときだけでなく、進捗地図を開いている間ずっと印を出す。
  // 散布中に見たいのは「自分がいま、どの圃場にいるか」で、
  // それは押した瞬間ではなく歩いている間ずっと要る。
  //
  // 地図は動かさない。追いかけて中心を変えると、少し先の圃場を
  // 見ようとしても引き戻されて、見たい場所を見ていられない。
  // 寄せたいときは「📍 現在地」を押す。
  const gpsRef = React.useRef(null);     // 現在地の印
  const gpsAccRef = React.useRef(null);  // 測位の精度を表す円
  const lastPosRef = React.useRef(null); // 直近の位置。寄せるときに使い回す
  const drawGps = pos => {
    const L = window.L,
      m = mapRef.current;
    if (!L || !m) return;
    const ll = [pos.coords.latitude, pos.coords.longitude];
    lastPosRef.current = ll;
    // 精度の円。半径が小さいと点に埋もれるので、印より大きいときだけ出す。
    // 精度を出さないと、大きくずれているのか正確なのかが画面から分からない
    const acc = Number(pos.coords.accuracy) || 0;
    if (!gpsRef.current) {
      gpsAccRef.current = L.circle(ll, {
        radius: acc,
        color: "#3B7EA1",
        weight: 1,
        opacity: 0.5,
        fillColor: "#3B7EA1",
        fillOpacity: 0.12,
        interactive: false
      }).addTo(m);
      gpsRef.current = L.circleMarker(ll, {
        radius: 8,
        color: "#fff",
        weight: 3,
        fillColor: "#3B7EA1",
        fillOpacity: 1,
        interactive: false
      }).addTo(m).bindTooltip("現在地", {
        permanent: false,
        direction: "top"
      });
      return;
    }
    // 2回目以降は作り直さず動かすだけ。作り直すと点滅する
    gpsRef.current.setLatLng(ll);
    if (gpsAccRef.current) {
      gpsAccRef.current.setLatLng(ll);
      gpsAccRef.current.setRadius(acc);
    }
  };
  const geoStopRef = React.useRef(null);
  React.useEffect(() => {
    if (!ready) return;
    // 一度断られると geoWatch は止まる。許可し直したときに測位を始め直せる
    // よう、親が geoAttempt を1つ増やしてここをやり直させる(v8.94)。
    // これが無いと、設定で許可してもアプリを開き直すまで現在地が出ない。
    geoStopRef.current = geoWatch(navigator, pos => {
      drawGps(pos);
      // 位置が取れたことを親に伝える。案内を引っ込める判断に使う
      p.onGeoFix && p.onGeoFix();
    }, msg => p.flash && p.flash(msg));
    return () => {
      // 止め忘れると、地図を閉じても測位が続いて電池を食う
      geoStopRef.current && geoStopRef.current();
      geoStopRef.current = null;
      const m = mapRef.current;
      if (m) {
        if (gpsRef.current) m.removeLayer(gpsRef.current);
        if (gpsAccRef.current) m.removeLayer(gpsAccRef.current);
      }
      gpsRef.current = null;
      gpsAccRef.current = null;
    };
  }, [ready, p.geoAttempt]);

  // 「📍 現在地」。印は監視が出しているので、ここは寄せるだけ。
  // 直近の位置があればその場で寄せる(測り直しを待たせない)。
  const locate = () => {
    const m = mapRef.current;
    if (!m) return;
    if (lastPosRef.current) {
      m.setView(lastPosRef.current, 17);
      return;
    }
    // まだ一度も取れていない(権限待ち・測位中・監視が止まっている)。
    // ここだけは押した人を待たせないよう、その場で1回測る
    if (!navigator.geolocation) {
      p.flash && p.flash("この端末は位置情報に対応していません");
      return;
    }
    navigator.geolocation.getCurrentPosition(pos => {
      if (!mapRef.current) return;
      drawGps(pos);
      mapRef.current.setView([pos.coords.latitude, pos.coords.longitude], 17);
    }, () => {
      p.flash && p.flash("位置情報を取得できませんでした(権限を確認してください)");
    }, {
      enableHighAccuracy: true,
      timeout: 10000
    });
  };

  // 「⊙ 今日の圃場へ」。親が数字を1つ増やして知らせる
  React.useEffect(() => {
    if (p.fitSeq) fit();
  }, [p.fitSeq]);

  React.useEffect(() => {
    if (!ready || !window.L || !layerRef.current) return;
    const L = window.L;
    const grp = layerRef.current;
    const showLabel = labelsVisible(p.showLabels, zoom);
    // 寄せる範囲は「その日の作業に入っている圃場」だけにする。登録済みの
    // 全圃場で寄せると、遠くに1枚でも登録があるだけで地図が県単位まで
    // 引いてしまい、今日の圃場が点にしか見えなくなる。
    const targetBounds = [];
    // まず「今回描くべきもの」を作る。ここではまだ地図に触らない
    const want = new Map();  // キー → { f, st, key, label }
    // 札を出す候補。このあと重なりを見て間引く(v9.02)
    const cand = [];
    (p.fields || []).forEach(f => {
      if (!f.polygon || f.polygon.length < 3) return;
      // キーは文字列で統一(statusByField 側と揃える)。数値と文字列が混ざると
      // 突き合わせに失敗して、作業に入っている圃場まで対象外(黄)になる
      const id = String(f.id);
      const st = p.statusByField.get(id);
      const key = st ? st.status : "none";
      if (p.onlyTarget && key === "none") return;
      if (key !== "none") targetBounds.push(f.polygon);
      const w = {
        f,
        st,
        key,
        label: null
      };
      want.set(id, w);
      // 小さい圃場の札はもう少し寄ってから出す(v9.00)
      const lsz = labelSizeOf(f.areaA);
      if (!(showLabel && zoom >= PROGRESS_LABEL_MIN_ZOOM + lsz.step)) return;
      const c0 = PROGRESS_STATES[key] || PROGRESS_STATES.none;
      // 札の中身はここで作って描画側で使い回す。
      // 2か所で作ると、間引きの判定に使った大きさと実際の札がずれる
      w.label = {
        size: lsz.size,
        name: (c0.mark ? c0.mark + " " : "") + f.name,
        area: fieldAreaText(f, p.areaUnitKey),
        // 実施済みのときだけ、済ませた人の名前を3行目に出す(v8.97)
        by: labelByText(key, st && st.by)
      };
      const box = fieldLabelBox(w.label.name, w.label.area, w.label.by, lsz.size);
      const ctr = f.center || polygonCenter(f.polygon);
      // project は見ている場所によらない絶対座標を返すので、
      // 地図を動かしても間引きの結果が変わらない(動かすたびに
      // 出たり消えたりすると読めない)。倍率は整数に丸める
      const pt = mapRef.current.project([ctr[0], ctr[1]], Math.floor(zoom));
      cand.push({
        id: id,
        x: pt.x,
        y: pt.y,
        w: box.w,
        h: box.h,
        pri: labelPriOf(f.areaA)
      });
    });
    // 重なる札を落とす(v9.02)。倍率のしきい値だけでは重なりが残る
    const keep = thinLabels(cand);
    const nextSig = new Map();
    want.forEach((w, id) => {
      if (w.label && !keep.has(id)) w.label = null;
      // 間引いた結果を署名に入れる。入れないと、隣の圃場が実施済みになって
      // 札が広がったときに、押し出されたすべき札が残り続ける
      nextSig.set(id, fieldDrawSig(w.f, w.st, !!w.label, p.areaUnitKey));
    });

    // 前回との差だけを地図に当てる。45秒ごとの取り直しで中身が変わって
    // いなければ、ここは1つも動かない(v8.91)
    const drawn = drawnRef.current;
    const prevSig = new Map();
    drawn.forEach((v, k) => prevSig.set(k, v.sig));
    const d = diffDraw(prevSig, nextSig);
    d.drop.forEach(id => {
      const cur = drawn.get(id);
      if (cur) {
        grp.removeLayer(cur.layer);
        // 札を消し忘れると、圃場だけ消えて名前が宙に浮く
        if (cur.label) grp.removeLayer(cur.label);
      }
      drawn.delete(id);
    });
    d.draw.forEach(id => {
      const w = want.get(id);
      if (!w) return;
      const f = w.f,
        st = w.st,
        key = w.key;
      const c = PROGRESS_STATES[key] || PROGRESS_STATES.none;
      const poly = L.polygon(f.polygon, {
        color: c.stroke,
        weight: key === "none" ? 1.5 : 3,
        fillColor: c.fill,
        fillOpacity: key === "none" ? 0.3 : 0.55
      }).addTo(grp);
      // 札は圃場とは別のレイヤになるので、消すときのために覚えておく。
      // 出すかどうかと中身は上で決め済み(倍率のしきい値と重なりの間引き)
      let label = null;
      const lb = w.label;
      if (lb) {
        // 圃場名も記録者名も他の端末から受け取った文字列なので、
        // 必ずエスケープしてから札のHTMLに入れる(そのまま入れるとXSSになる)。
        // 名前と面積は行を分ける。名前に数字が入る圃場だと、
        // 同じ行に並べた面積と続きの数字に見える
        label = makeFieldLabel(L, f.center || polygonCenter(f.polygon),
          '<span class="fl-name">' + escapeHtml(lb.name) + '</span><span class="fl-area">' + escapeHtml(lb.area) + '</span>' + (lb.by ? '<span class="fl-by">' + escapeHtml(lb.by) + '</span>' : ''),
          lb.size).addTo(grp);
      }
      poly.on("click", () => p.onSelect({
        field: f,
        st: st || null
      }));
      drawn.set(id, {
        layer: poly,
        label: label,
        sig: nextSig.get(id)
      });
    });
    fitRef.current = targetBounds;
    // 初回だけ自動で寄せる。以後は動かさない(見ている場所が勝手に飛ぶため)。
    // 地図の高さは表示後に実測して入るので、まだ大きさが入っていないうちに
    // 寄せると倍率がでたらめになる。大きさが入るまでは寄せずに待つ。
    if (!fittedRef.current && targetBounds.length && mapRef.current.getSize().y > 80) {
      fittedRef.current = true;
      fit();
    }
    // 札の出し分けが変わったときだけ描き直す。zoom そのものを入れると、
    // 少し動かすたびに全部の形を作り直すことになる
  // zoom をそのまま入れているのは、札を出す倍率が面積ごとに違うから(v9.00)。
  // labelsVisible だけだと 15 を超えないと走らず、16・17 で出るはずの札が出ない。
  // 倍率を変えるたびに走るが、変わらない圃場は署名が同じなので触らない
  // (200圃場で 0.40ms の実測あり)。
  }, [ready, p.fields, p.statusByField, labelsVisible(p.showLabels, zoom), zoom, p.onlyTarget, p.areaUnitKey]);
  // 地図を作ったあとで入れ物の幅が決まることがある。
  // そのとき地図は 0px のままで、タイルも形も出ない。
  // 他のタブを往復すると直るのは、その拍子に大きさが測り直されるから。
  // 大きさが変わるたびに自分で測り直す。
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastW = 0,
      lastH = 0;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!mapRef.current || (w === lastW && h === lastH)) return;
      lastW = w;
      lastH = h;
      if (w < 20 || h < 20) return;
      mapRef.current.invalidateSize();
      // 幅が0の間は寄せられないので、大きさが決まった時点でもう一度寄せる
      if (!fittedRef.current) {
        fit();
        fittedRef.current = (fitRef.current || []).length > 0;
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);


  return /*#__PURE__*/React.createElement("div", {
    ref: containerRef,
    style: p.style,
    "data-map-box": ""
  });
}

// ── 進捗地図の中身(Googleマップ版) ──
// ★Googleマップは地図を作るたびに課金対象(Map load)になる。地図タブとは別の
//   地図なので、作業タブで進捗地図を開くとそのぶん回数が増える。無料地図
//   (Leaflet)のままなら増えない。設定タブで選べる。
function ProgressGoogleCanvas(p) {
  const containerRef = React.useRef(null);
  const mapRef = React.useRef(null);
  // 描いてある圃場。キー(圃場ID) → { overlays, sig }。差分描画に使う
  const drawnRef = React.useRef(new Map());
  const fitRef = React.useRef([]);
  const fittedRef = React.useRef(false);
  const [ready, setReady] = React.useState(false);
  const [zoom, setZoom] = React.useState(15);
  const [loadErr, setLoadErr] = React.useState(false);
  // 地図を作り直すための回数。これを増やすと下の effect がもう一度走る
  const [loadAttempt, setLoadAttempt] = React.useState(0);

  const fit = () => {
    const g = window.google && window.google.maps;
    const pts = (fitRef.current || []).flat();
    if (!g || !mapRef.current || pts.length === 0) return;
    try {
      const b = new g.LatLngBounds();
      pts.forEach(pt => b.extend({
        lat: pt[0],
        lng: pt[1]
      }));
      mapRef.current.fitBounds(b, 24);
    } catch (e) {
      // 座標が壊れている圃場が混ざっている場合。表示位置だけの話なので
      // ここで落とさず、今の表示のままにする
    }
  };

  React.useEffect(() => {
    let cancelled = false;
    loadGoogleMaps(p.gmapKey).then(() => {
      if (cancelled || !containerRef.current || mapRef.current) return;
      const g = window.google.maps;
      const withPoly = (p.fields || []).filter(f => f.center);
      const map = new g.Map(containerRef.current, {
        center: withPoly.length ? {
          lat: withPoly[0].center[0],
          lng: withPoly[0].center[1]
        } : {
          lat: 35.0,
          lng: 137.0
        },
        zoom: withPoly.length ? 16 : 5,
        mapTypeId: "hybrid",
        // マップIDが入っているときだけベクター地図にする。
        // ベクターにすると、指二本での回転が使える。
        // headingInteractionEnabled はベクター地図のときだけ効く(公式)。
        // 傾け(tilt)はここでは指定しない。公式によれば、コードで書かなければ
        // マップID側の設定が使われる。Cloud Console のチェックを
        // 付け外ししたとおりに効くようにしてある。
        ...(p.gmapId ? {
          mapId: p.gmapId,
          headingInteractionEnabled: true
        } : {}),
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        // 既定だとスマホで指 1 本で動かそうとしたときに
        // 「地図を移動させるには指 2 本で操作します」と出て地図が動かない。
        // このアプリは地図が主役で、背後のページをスクロールさせたい場面がないので、
        // 1 本指でそのまま動かせる greedy にする。
        gestureHandling: "greedy",
        // 進捗を見るだけの地図なので、作図で要る細かい操作は載せない
        clickableIcons: false
      });
      // ベクター地図はピンチ中に zoom_changed が小数倍率で連打される。整数に
      // 丸めて保存し、段が変わったときだけ札の描画 effect を走らせる。全圃場ぶんの
      // project＋札サイズ計算＋O(n²)間引きが1ジェスチャーで何十回も走るのを防ぐ。
      // 見える札は丸め前と同一(整数バンド判定・scale=2^floor(zoom))(v9.44)
      map.addListener("zoom_changed", () => setZoom(Math.floor(map.getZoom())));
      mapRef.current = map;
      // 新しい地図には何も描いていない。前の記憶を残すと、差分が
      // 「もう描いてある」と判断して空のままになる(Leaflet版と同じ)
      drawnRef.current = new Map();
      setZoom(Math.floor(map.getZoom()));
      setReady(true);
      if (p.apiRef) p.apiRef.current = {
        resize: () => {
          if (mapRef.current && window.google) window.google.maps.event.trigger(mapRef.current, "resize");
        },
        fit,
        locate
      };
    }).catch(() => {
      if (!cancelled) setLoadErr(true);
    });
    return () => {
      cancelled = true;
      drawnRef.current.forEach(v => v.overlays.forEach(removeGmOverlay));
      // 入れ物が新しくなるので、前の地図に描いたという記憶は捨てる。
      // 残すと差分が「もう描いてある」と判断して、新しい地図が空のままになる
      drawnRef.current = new Map();
      mapRef.current = null;
      if (p.apiRef) p.apiRef.current = null;
    };
  }, [loadAttempt]);

  // 読み込めなかったときのやり直し。
  // v8.74 までは依存が [] だったので、最初の1回で失敗すると
  // そのまま白いままだった。地図タブを開くとそちらのやり直しで
  // window.google が入り、戻ってきたときに作り直されて初めて出る
  // ―― これが「圃場タブを一度開かないと出ない」の正体だった。
  React.useEffect(() => {
    if (!loadErr) return;
    const t = setTimeout(() => {
      setLoadErr(false);
      setLoadAttempt(n => n + 1);
    }, 4000);
    return () => clearTimeout(t);
  }, [loadErr]);

  // 失敗としては返ってこないが、地図ができていないことがある
  // (入れ物の幅がまだ決まっていない等)。黙って白いままにしない。
  React.useEffect(() => {
    if (ready) return;
    const t = setTimeout(() => {
      if (!mapRef.current) setLoadAttempt(n => n + 1);
    }, 2500);
    return () => clearTimeout(t);
  }, [ready, loadAttempt]);

  // ── 現在地を常に出す(Leaflet版と同じ方針) ──
  // 地図は動かさない。寄せたいときは「📍 現在地」を押す。
  const gpsRef = React.useRef(null);     // 現在地の印
  const gpsAccRef = React.useRef(null);  // 測位の精度を表す円
  const lastPosRef = React.useRef(null);
  const drawGps = pos => {
    const m = mapRef.current;
    if (!m || !window.google) return;
    const g = window.google.maps;
    const ll = {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude
    };
    lastPosRef.current = ll;
    const acc = Number(pos.coords.accuracy) || 0;
    if (!gpsRef.current) {
      gpsAccRef.current = new g.Circle({
        map: m,
        center: ll,
        radius: acc,
        strokeColor: "#3B7EA1",
        strokeOpacity: 0.5,
        strokeWeight: 1,
        fillColor: "#3B7EA1",
        fillOpacity: 0.12,
        clickable: false
      });
      gpsRef.current = new g.Marker({
        position: ll,
        map: m,
        title: "現在地",
        clickable: false,
        // 圃場のポリゴンより前に出す。埋もれると探すことになる
        zIndex: 9999,
        icon: {
          path: g.SymbolPath.CIRCLE,
          scale: 9,
          fillColor: "#3B7EA1",
          fillOpacity: 1,
          strokeColor: "#fff",
          strokeWeight: 3
        }
      });
      return;
    }
    // 2回目以降は作り直さず動かすだけ。作り直すと点滅する
    gpsRef.current.setPosition(ll);
    if (gpsAccRef.current) {
      gpsAccRef.current.setCenter(ll);
      gpsAccRef.current.setRadius(acc);
    }
  };
  const geoStopRef = React.useRef(null);
  React.useEffect(() => {
    if (!ready) return;
    // Leaflet版と同じ。断られたあと許可し直したときにやり直せるようにする
    geoStopRef.current = geoWatch(navigator, pos => {
      drawGps(pos);
      p.onGeoFix && p.onGeoFix();
    }, msg => p.flash && p.flash(msg));
    return () => {
      // 止め忘れると、地図を閉じても測位が続いて電池を食う
      geoStopRef.current && geoStopRef.current();
      geoStopRef.current = null;
      if (gpsRef.current) gpsRef.current.setMap(null);
      if (gpsAccRef.current) gpsAccRef.current.setMap(null);
      gpsRef.current = null;
      gpsAccRef.current = null;
    };
  }, [ready, p.geoAttempt]);

  // 「📍 現在地」。印は監視が出しているので、ここは寄せるだけ。
  const locate = () => {
    const m = mapRef.current;
    if (!m || !window.google) return;
    if (lastPosRef.current) {
      m.setCenter(lastPosRef.current);
      m.setZoom(17);
      return;
    }
    if (!navigator.geolocation) {
      p.flash && p.flash("この端末は位置情報に対応していません");
      return;
    }
    navigator.geolocation.getCurrentPosition(pos => {
      if (!mapRef.current) return;
      drawGps(pos);
      mapRef.current.setCenter({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude
      });
      mapRef.current.setZoom(17);
    }, () => {
      p.flash && p.flash("位置情報を取得できませんでした(権限を確認してください)");
    }, {
      enableHighAccuracy: true,
      timeout: 10000
    });
  };

  React.useEffect(() => {
    if (p.fitSeq) fit();
  }, [p.fitSeq]);

  React.useEffect(() => {
    if (!ready || !mapRef.current || !window.google) return;
    const g = window.google.maps;
    const showLabel = labelsVisible(p.showLabels, zoom);
    const targetBounds = [];
    // Leaflet版と同じ差分描画。45秒ごとの取り直しで中身が変わって
    // いなければ、地図に1つも触らない(v8.91)
    const want = new Map();
    const cand = [];
    // getProjection は地図の準備ができるまで null。null のときは間引かない
    // (間引けないだけで、札は従来どおり出る)
    const proj = mapRef.current.getProjection ? mapRef.current.getProjection() : null;
    const scale = Math.pow(2, Math.floor(zoom));
    (p.fields || []).forEach(f => {
      if (!f.polygon || f.polygon.length < 3) return;
      const id = String(f.id);
      const st = p.statusByField.get(id);
      const key = st ? st.status : "none";
      if (p.onlyTarget && key === "none") return;
      if (key !== "none") targetBounds.push(f.polygon);
      const w = {
        f,
        st,
        key,
        showLabel: false
      };
      want.set(id, w);
      const lsz = labelSizeOf(f.areaA);
      if (!(showLabel && zoom >= PROGRESS_LABEL_MIN_ZOOM + lsz.step)) return;
      w.showLabel = true;
      if (!proj) return;
      // Leaflet 側と同じ間引き(v9.02)。Google の札は3枚に分かれていて
      // 背景も余白もないので、大きさの見積りは Leaflet 側の流用。
      // Google マップ版は API キーがなく未検証
      const c0 = PROGRESS_STATES[key] || PROGRESS_STATES.none;
      const box = fieldLabelBox((c0.mark ? c0.mark + " " : "") + f.name,
        fieldAreaText(f, p.areaUnitKey), labelByText(key, st && st.by), lsz.size);
      const ctr = f.center || polygonCenter(f.polygon);
      const wp = proj.fromLatLngToPoint(new g.LatLng(ctr[0], ctr[1]));
      cand.push({
        id: id,
        x: wp.x * scale,
        y: wp.y * scale,
        w: box.w,
        h: box.h,
        pri: labelPriOf(f.areaA)
      });
    });
    const keep = proj ? thinLabels(cand) : null;
    const nextSig = new Map();
    want.forEach((w, id) => {
      if (w.showLabel && keep && !keep.has(id)) w.showLabel = false;
      nextSig.set(id, fieldDrawSig(w.f, w.st, w.showLabel, p.areaUnitKey));
    });
    const drawn = drawnRef.current;
    const prevSig = new Map();
    drawn.forEach((v, k) => prevSig.set(k, v.sig));
    const d = diffDraw(prevSig, nextSig);
    d.drop.forEach(id => {
      const cur = drawn.get(id);
      // 1圃場ぶんの重ね物(形・名前の札・面積の札)をまとめて外す
      if (cur) cur.overlays.forEach(removeGmOverlay);
      drawn.delete(id);
    });
    d.draw.forEach(id => {
      const w = want.get(id);
      if (!w) return;
      const f = w.f,
        st = w.st,
        key = w.key;
      const mine = [];
      const c = PROGRESS_STATES[key] || PROGRESS_STATES.none;
      const poly = new g.Polygon({
        paths: f.polygon.map(pt => ({
          lat: pt[0],
          lng: pt[1]
        })),
        strokeColor: c.stroke,
        strokeWeight: key === "none" ? 1.5 : 3,
        fillColor: c.fill,
        fillOpacity: key === "none" ? 0.3 : 0.55,
        map: mapRef.current,
        clickable: true
      });
      poly.addListener("click", () => p.onSelect({
        field: f,
        st: st || null
      }));
      mine.push(poly);
      const lsz = labelSizeOf(f.areaA);
      // 出すかどうかは上で決め済み(倍率のしきい値と重なりの間引き)
      if (w.showLabel) {
        const ctr = f.center || polygonCenter(f.polygon);
        const nameText = (c.mark ? c.mark + " " : "") + f.name;
        const areaText = fieldAreaText(f, p.areaUnitKey);
        // 実施済みのときだけ、済ませた人の名前を出す(v8.97)
        const byText = labelByText(key, st && st.by);
        if (gmAdvSupported(g, p.gmapId)) {
          // 名前・面積・記録者を1枚のDOMに入れて1オーバーレイに集約(v9.44)。
          // 旧版は透明マーカー3枚に分けていた(g.Marker のラベルは1行のみ)。
          const lines = [{ cls: "fl-name", text: nameText }, { cls: "fl-area", text: areaText }];
          if (byText) lines.push({ cls: "fl-by", text: byText });
          mine.push(makeGmAdvLabel(g, mapRef.current, ctr, lines, lsz.size));
        } else {
          // 旧経路: mapId 無し=ラスター地図で AdvancedMarkerElement が使えない。
          // 透明アイコン+ラベルの g.Marker を1行ずつ縦積みする。Googleマップ側は
          // 文字列として扱うのでHTMLにはならない(Leaflet側のエスケープは不要)
          mine.push(new g.Marker({
            position: { lat: ctr[0], lng: ctr[1] },
            map: mapRef.current,
            icon: { path: 0, scale: 0 },
            label: {
              text: nameText,
              color: "#fff",
              // 面積で大きさを変える(v9.00)。Leaflet 側の CSS と揃えてある
              fontSize: lsz.size === "lg" ? "13px" : lsz.size === "md" ? "12px" : "11px",
              fontWeight: "700",
              className: "gm-field-label"
            }
          }));
          // 面積は別の札にして CSS(gm-field-area)で名前の下へずらす
          mine.push(new g.Marker({
            position: { lat: ctr[0], lng: ctr[1] },
            map: mapRef.current,
            icon: { path: 0, scale: 0 },
            label: {
              text: areaText,
              color: "#BFE3CD",
              fontSize: "11px",
              fontWeight: "600",
              className: "gm-field-area"
            }
          }));
          if (byText) {
            mine.push(new g.Marker({
              position: { lat: ctr[0], lng: ctr[1] },
              map: mapRef.current,
              icon: { path: 0, scale: 0 },
              label: {
                text: byText,
                color: "#FFE9A8",
                fontSize: "11px",
                fontWeight: "600",
                className: "gm-field-by"
              }
            }));
          }
        }
      }
      drawn.set(id, {
        overlays: mine,
        sig: nextSig.get(id)
      });
    });
    fitRef.current = targetBounds;
    // 高さが入ってから寄せる。Leaflet 側と同じ理由(v9.10)。
    // 高さが 0 のまま fitBounds を呼ぶと倍率がでたらめになるうえ、
    // ここで fittedRef を立ててしまうと、下の ResizeObserver の
    // 「大きさが決まったらもう一度寄せる」も走らず、直る機会が無くなる。
    const boxH = containerRef.current ? containerRef.current.clientHeight : 0;
    if (!fittedRef.current && targetBounds.length && boxH > 80) {
      fittedRef.current = true;
      fit();
    }
    // 札の出し分けが変わったときだけ描き直す。zoom そのものを入れると、
    // 少し動かすたびに全部の形を作り直すことになる
  // zoom をそのまま入れているのは、札を出す倍率が面積ごとに違うから(v9.00)。
  // labelsVisible だけだと 15 を超えないと走らず、16・17 で出るはずの札が出ない。
  // 倍率を変えるたびに走るが、変わらない圃場は署名が同じなので触らない
  // (200圃場で 0.40ms の実測あり)。
  }, [ready, p.fields, p.statusByField, labelsVisible(p.showLabels, zoom), zoom, p.onlyTarget, p.areaUnitKey]);
  // 地図を作ったあとで入れ物の幅が決まることがある。
  // そのとき地図は 0px のままで、タイルも形も出ない。
  // 他のタブを往復すると直るのは、その拍子に大きさが測り直されるから。
  // 大きさが変わるたびに自分で測り直す。
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastW = 0,
      lastH = 0;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!mapRef.current || (w === lastW && h === lastH)) return;
      lastW = w;
      lastH = h;
      if (w < 20 || h < 20) return;
      window.google.maps.event.trigger(mapRef.current, "resize");
      // 幅が0の間は寄せられないので、大きさが決まった時点でもう一度寄せる
      if (!fittedRef.current) {
        fit();
        fittedRef.current = (fitRef.current || []).length > 0;
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);


  if (loadErr) {
    return /*#__PURE__*/React.createElement("div", {
      style: {
        ...p.style,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        textAlign: "center"
      }
    }, /*#__PURE__*/React.createElement("span", {
      style: S.empty
    }, "Googleマップを読み込めませんでした。APIキーと電波を確かめてください。"));
  }
  return /*#__PURE__*/React.createElement("div", {
    ref: containerRef,
    style: p.style,
    "data-map-box": ""
  });
}

function ProgressMapTab(p) {
  // 確認。p.ask があればそれで尋ねる(新しい画面)。待つ間に共有の取り込みが走ることがあるので、
  // 実行するときは開いたときの p ではなく、その時点の p に対して行う
  const liveRef = React.useRef(p);
  liveRef.current = p;
  const askThen = (text, title, label, run) => {
    if (p.ask) p.ask(title, text, label, () => run(liveRef.current));else if (confirm(text)) run(p);
  };
  const mapWrapRef = React.useRef(null);
  // 地図の実体(Leaflet/Google)とのやり取り口。{ resize, fit } を子が入れる
  const apiRef = React.useRef(null);
  const [fitSeq, setFitSeq] = React.useState(0);
  // forceFull=true(作業タブの「作業圃場」から開いたとき)は最初から全画面。
  const [fullMap, setFullMap] = React.useState(!!p.forceFull);
  // 全画面のときは下部タブバーを隠す(v9.44)。地図が画面いっぱいになる。
  React.useEffect(() => {
    if (fullMap) document.body.classList.add("map-full");else document.body.classList.remove("map-full");
    return () => document.body.classList.remove("map-full");
  }, [fullMap]);
  // 圃場名・面積の札を出すか。端末に残す(現場で消したまま使い続けられるように)。
  // 既定は出す。これまで出ていたものが更新で消えると、壊れたように見える。
  // ── 位置情報の状態 ──
  // これまで、現在地が出ないときに画面へ何も出していなかった。
  // 断られたのか・測っている最中なのか・端末が非対応なのかが分からず、
  // 直しようがない。状態を出して、そこから許可を出せるようにする(v8.94)。
  const [geoState, setGeoState] = React.useState("unknown");
  const [geoFix, setGeoFix] = React.useState(false);   // 一度でも位置が取れたか
  const [geoAttempt, setGeoAttempt] = React.useState(0); // 増やすと測り直す
  React.useEffect(() => {
    if (!navigator.geolocation) {
      setGeoState("unsupported");
      return;
    }
    // Permissions API は返さない環境もある。そのときは "unknown" のまま。
    // 分からないなら案内を出す側に倒す(geoHintFor)
    const perms = navigator.permissions;
    if (!perms || !perms.query) return;
    let alive = true,
      st = null;
    perms.query({
      name: "geolocation"
    }).then(x => {
      if (!alive) return;
      st = x;
      setGeoState(x.state);
      // 端末の設定で許可し直したとき、アプリを開き直さずに気づける
      x.onchange = () => {
        if (!alive) return;
        setGeoState(x.state);
        if (x.state === "granted") setGeoAttempt(n => n + 1);
      };
    }).catch(() => {});
    return () => {
      alive = false;
      if (st) st.onchange = null;
    };
  }, []);
  // 案内を押したとき。ここで測ると、まだ聞かれていない端末では
  // ブラウザの確認が出る。押したのが操作の直後であることが大事で、
  // 読み込みのついでに測ると確認を出さない端末がある。
  const askGeo = () => {
    if (!navigator.geolocation) {
      setGeoState("unsupported");
      p.flash && p.flash("この端末は位置情報に対応していません");
      return;
    }
    if (geoState === "denied") {
      // 一度断ると、ブラウザは二度と確認を出さない。設定から戻してもらう
      p.flash && p.flash("端末の設定から位置情報を許可してください(iPhoneは 設定 → プライバシーとセキュリティ → 位置情報サービス、またはブラウザの「あ」メニュー →『Webサイトの設定』)");
      return;
    }
    navigator.geolocation.getCurrentPosition(() => {
      setGeoState("granted");
      // 測位を始め直す。断られたあとは watch が止まったままのため
      setGeoAttempt(n => n + 1);
    }, err => {
      if (err && err.code === 1) {
        setGeoState("denied");
        p.flash && p.flash("位置情報が許可されませんでした。端末の設定から許可してください");
      } else {
        p.flash && p.flash("位置情報を取得できませんでした(空の見えない場所では時間がかかります)");
      }
    }, {
      enableHighAccuracy: true,
      timeout: 15000
    });
  };
  const geoHint = geoHintFor(geoState, geoFix);
  const [showLabels, setShowLabelsState] = React.useState(() => localStorage.getItem("tankmix:proglabels") !== "0");
  const setShowLabels = v => {
    setShowLabelsState(v);
    try {
      localStorage.setItem("tankmix:proglabels", v ? "1" : "0");
    } catch (e) {
      // 保存できなくても表示は切り替わる。次に開いたとき既定に戻るだけ
    }
  };
  // 地名(ラスター)⇔回転(ベクター)の切替(v9.44)。状態は App と共有(圃場登録の地図と同じ)。
  // labels=地名優先(ラスター・回転なし) / rotate=回転優先(ベクター)。
  const mapLabelMode = p.mapVector ? "rotate" : "labels";
  const setMapLabelMode = v => p.setMapVector && p.setMapVector(v === "rotate");
  // 既定は全部出す。周りの圃場が見えていないと、どこを見ているのか分からなくなるため。
  // 圃場が多くて対象が埋もれるときのために、絞り込めるようにしてある。
  const [onlyTarget, setOnlyTarget] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [sel, setSel] = React.useState(null);
  // 最後に取れた内容は端末に残す。圏外では取り直せないので、
  // 「いつ時点のものか」を添えてそのまま出す(古い情報を今の状態として見せない)
  const [snap, setSnap] = React.useState(() => load("tankmix:progresssnap", {
    items: [],
    at: "",
    from: "",
    to: ""
  }));
  // 「⊙ 今日の圃場へ」。地図の実体は子が持っているので、数字を1つ増やして頼む
  const fitToTargets = () => setFitSeq(n => n + 1);

  // 期間は選ばせない。見たいのは「作業タブで選んでいる日の圃場が済んだかどうか」で、
  // 日付を別に選べると作業タブと食い違って、どちらが本当か分からなくなる。
  // 取得は「選んでいる日を含めた直近 PROGRESS_CARRY_DAYS 日」。
  // サーバー(Code.gs の progress)は元から from/to の範囲で返すので、
  // ここを広げるだけでよい。GAS の差し替えは要らない。
  // 名前を fetchFrom / fetchTo にしてある。v8.95 でここを from = 作業日 から
  // 「2日前」に変えたとき、from を「今日」のつもりで使っている箇所が5つ
  // あるのに気づかず、吹き出しの「散布済にする」が2日前の作業を掴んで
  // 現場で使えなくなった(v8.96)。取得範囲だと名前で分かるようにする。
  // 「その日」が要るところは p.workDate を直に使うこと。
  const fetchFrom = daysBefore(p.workDate, PROGRESS_CARRY_DAYS - 1);
  const fetchTo = p.workDate;
  // 地図エンジンは地図タブと共通の設定を使う。進捗地図だけ別の地図にすると
  // 見え方がタブごとに変わって混乱する。Googleを選んでいてAPIキーがないときは
  // 地図を出せないので、地図タブと同じ案内を出す。
  const useGoogle = p.mapEngine === "google";
  // 地名優先(labels)のときはマップIDを渡さない=ラスターのハイブリッドになり、
  // Googleの地名が必ず出る(回転は不可)。回転優先(rotate)のときだけマップIDを渡す。
  const effGmapId = mapLabelMode === "rotate" ? p.gmapId || "" : "";
  // 切替はマップIDが実際に入っていて、かつGoogleを使うときだけ意味がある。
  const canToggleMap = useGoogle && !!p.gmapKey && !!p.gmapId;

  const refresh = async () => {
    if (loading) return;
    setLoading(true);
    setErr("");
    const r = await p.fetchProgress(fetchFrom, fetchTo);
    setLoading(false);
    if (!r || r.error) {
      const e = r && r.error;
      setErr(e === "共有オフ" ? "共有がオフです。画面右上の「🚫 共有オフ」を押すと、最新を取りに行けます" : e === "設定" ? "設定タブで「チームコード」を入れてください" : e === "通信" ? "取得できません。電波の届く場所でもう一度お試しください" : e === "GAS" || e === "invalid payload" ? "スプレッドシート側のスクリプトが古い版です。Code.gs を貼り直して「新バージョン」でデプロイしてください" :e === "auth" ? "共有パスワードが違います。設定タブで確認してください" : "取得できません(" + (e || "不明") + ")");
      return;
    }
    const next = {
      items: r.items || [],
      at: new Date().toISOString(),
      from: fetchFrom,
      to: fetchTo
    };
    setSnap(next);
    save("tankmix:progresssnap", next);
  };

  // ── 開いている間は自動で取り直す ──
  // 他の端末が「☁ 実績を送信」を押すと、その実績がサーバーへ送られる。
  // (v9.38以降、散布済にした瞬間の自動送信はやめ、送信はボタンを押したときだけ)。
  // こちらが取りに行かないと色が変わらないので、進捗地図を出している間だけ
  // 一定間隔で取り直す。
  // 閉じている間・画面が裏に回っている間は取りに行かない(通信量とGASの
  // 実行回数を増やさないため)。表に戻ってきたときは即座に1回取り直す。
  // 進捗地図の取り直しも設定の間隔に合わせる。
  // ここだけ別の間隔だと、設定を短くしても地図の色だけ遅れる。
  const refreshMs = (p.pullSec || 45) * 1000;
  const refreshRef = React.useRef(refresh);
  refreshRef.current = refresh;
  React.useEffect(() => {
    if (!p.active) return;
    refreshRef.current();
    const tick = () => {
      if (document.visibilityState === "visible") refreshRef.current();
    };
    const id = setInterval(tick, refreshMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [p.active, fetchFrom, fetchTo, refreshMs]);

  // 地図から圃場を出し入れした直後は、その場で取り直す。
  // 送信は非同期なので、少し待ってから取りに行く。
  // 間に合わなかったときは次の拍子(自動取得の間隔)で揃う。
  // これがないと、「外す」を押しても最大で間隔の分だけ赤いままに見える。
  const dayWorkCount = (p.works || []).filter(w => w.workDate === p.workDate).length;
  const firstCountRef = React.useRef(true);
  React.useEffect(() => {
    if (firstCountRef.current) {
      firstCountRef.current = false;
      return;
    }
    const t = setTimeout(() => refreshRef.current(), 1500);
    return () => clearTimeout(t);
  }, [dayWorkCount]);

  // 手元で外した(墓標を積んだ)作業を、サーバーの写しから取り除く。
  //
  // removeWork は手元の works から外して墓標を積むが、v9.38 で本日の作業の
  // 自動送信をやめたため、サーバーの写し(snap.items)は「☁ 作業予定を共有」を
  // 押すまでその作業を実施予定のまま返し続ける。除いておかないと、外した圃場が
  // 進捗地図で未実施(赤)のまま残り、対象外(黄)に戻らない。
  // 墓標はサーバーへ送れた時点で消える(pushWorks_)ので、送信後は写しから
  // 消えたぶんと入れ替わりに、この除外も外れて食い違わない。
  // 他の端末は従来どおり、共有ボタンを押すまで色が変わらない(v9.38 の意図)。
  const liveItems = React.useMemo(() => {
    const dead = new Set(loadTombs().works.map(t => String(t.id)));
    return (snap.items || []).filter(it => !dead.has(String(it.id)));
  }, [snap, p.works]);
  // ── 圃場ごとの状態を決める ──
  // サーバーから来た内容を土台にし、この端末にしかない未送信の実績を上へ重ねる。
  // 自分で入れた実績が、送信するまで地図に出ないのはかえって迷うため。
  const statusByField = React.useMemo(() => {
    // 中身は progressEntries にある。まず作業ごとに1件へまとめ、
    // そのあと圃場ごとに畳む。
    // v8.82までは圃場ごとに「状態の大きい方」を採っていたため、
    // 同じ日に同じ圃場を二度入れると(午前と午後で分けた等)、
    // 片方が済んだ時点でもう片方が未実施でも緑になっていた。
    // 緑は「終わった」と読まれるので、残りが見えないのは危ない(v8.83)。
    return foldProgress(
      progressEntries(liveItems, p.works, fetchFrom, fetchTo, p.recorder),
      p.workDate);
  }, [liveItems, p.works, fetchFrom, fetchTo, p.recorder]);

  // ── 提案A の下ごしらえ: progress をやめて pull だけにできるか照合する ──
  //
  // 進捗地図を開いている間、この端末は同じ間隔で pull と progress の
  // 両方を呼んでいる。pull で受け取った作業には progress が返すものが
  // すべて入っているはずなので、progress は要らないはず——という「はず」を、
  // 実データで確かめてから外す。
  //
  // ここでは地図の見た目は変えない。works だけで作った結果を裏で作り、
  // 違いがあったときだけ記録する。設定タブに出る。
  React.useEffect(() => {
    if (!p.active) return;
    const onlyWorks = foldProgress(
      progressEntries([], p.works, fetchFrom, fetchTo, p.recorder),
      p.workDate);
    const d = progressMapDiff(statusByField, onlyWorks);
    const saved = load(PROGRESS_DIFF_KEY, null);
    // 版が変わったら数え直す。直した版でも古い差分の数が出続けると、
    //「差分0が続いたら progress を外す」を二度と観測できない(v9.09)
    const prev = saved && saved.ver === APP_VERSION
      ? saved
      : { runs: 0, diffs: 0, last: null, sample: [] };
    const next = {
      ver: APP_VERSION,
      runs: (prev.runs || 0) + 1,
      diffs: (prev.diffs || 0) + (d.length ? 1 : 0),
      last: new Date().toISOString(),
      // 直近の違いだけ残す。全部貯めると localStorage を食う
      sample: d.length ? d.slice(0, 10) : (prev.sample || [])
    };
    save(PROGRESS_DIFF_KEY, next);
  }, [statusByField, p.active]);

  const counts = React.useMemo(() => {
    const c = {
      done: 0,
      planned: 0,
      donePrev: 0,
      pending: 0,
      total: 0,
      areaA: 0,
      // その日の作業に入っているのに、地図で囲まれていない圃場。
      // 数えて出さないと「登録したのに地図に出ない」の理由が分からない
      noPolygon: 0
    };
    const hasPoly = new Map((p.fields || []).map(f => [String(f.id), !!(f.polygon && f.polygon.length >= 3)]));
    statusByField.forEach((v, key) => {
      c[v.status] = (c[v.status] || 0) + 1;
      // 前日までに済(青)はその日の作業ではない。合計に混ぜると
      // 「この日の圃場数」が実際より多く出る
      if (v.status === "donePrev") return;
      c.total++;
      if (v.pending) c.pending++;
      if (v.status === "done") c.areaA += parseFloat(v.areaA) || 0;
      if (!hasPoly.get(key)) c.noPolygon++;
    });
    return c;
  }, [statusByField, p.fields]);

  // この端末には無いのに、サーバーの進捗に載っている作業。
  // 削除がサーバーへ届かなかった残骸で、地図が赤いまま戻らない。
  // 端末から作業が消えているので removeWork では触れない。
  // ※ 作業IDは Code.gs を v8.80 以降にしないと進捗に入ってこない。
  //   古いままなら id が undefined なので0件になり、何も出ない。
  // liveItems を渡す(snap.items ではなく)。墓標を積んだばかりで未送信の作業は
  // 「残骸」ではなく送信待ちなので、残骸の件数に混ぜない。共有すれば消える。
  const orphans = React.useMemo(
    () => serverOrphans(liveItems, p.works, fetchFrom, fetchTo),
    [liveItems, p.works, fetchFrom, fetchTo]);

  // 地図の初期化・塗り分け・寄せはすべて子(ProgressLeafletCanvas /
  // ProgressGoogleCanvas)が持つ。ここは取得した状態と見出しだけを扱う。

  const legend = /*#__PURE__*/React.createElement("span", {
    style: {
      display: "inline-flex",
      flexWrap: "wrap",
      gap: 8
    }
  }, PROGRESS_ORDER.map(k => /*#__PURE__*/React.createElement("span", {
    key: k,
    style: {
      display: "inline-flex",
      alignItems: "center",
      gap: 5,
      fontSize: 12.5,
      fontWeight: 700,
      color: "#3d4a42"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      width: 15,
      height: 15,
      borderRadius: 4,
      background: PROGRESS_STATES[k].fill,
      border: "2px solid " + PROGRESS_STATES[k].stroke,
      display: "inline-block"
    }
  }), PROGRESS_STATES[k].mark ? PROGRESS_STATES[k].mark + " " : "", PROGRESS_STATES[k].label)));

  const fetchedLabel = snap.at ? new Date(snap.at).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }) : "未取得";

  return /*#__PURE__*/React.createElement(React.Fragment, null,
  // 地図の操作は地図のすぐ上に1行だけ。以前は件数や凡例も含めた
  // カードを地図の上に置いていたため、地図が画面の下半分から始まっていた。
  /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      alignItems: "center",
      flexWrap: "wrap",
      marginBottom: 8
    },
    className: "no-print"
  }, /*#__PURE__*/React.createElement("button", {
    onClick: () => setOnlyTarget(!onlyTarget),
    style: {
      ...S.mapSeg,
      ...(onlyTarget ? S.segOn : {})
    },
    title: "その日の作業に入っている圃場だけを地図に出す"
  }, onlyTarget ? "◉ 対象だけ" : "○ 全圃場"), /*#__PURE__*/React.createElement("button", {
    onClick: () => setShowLabels(!showLabels),
    style: {
      ...S.mapSeg,
      ...(showLabels ? S.segOn : {})
    },
    title: "圃場名と面積の札を出す・消す。圃場が多いと札の数だけ地図が重くなります"
  }, showLabels ? "🏷 札あり" : "🏷 札なし"), canToggleMap && /*#__PURE__*/React.createElement("button", {
    // 地名(ラスター)⇔回転(ベクター)の切替。マップID設定時のみ出す(v9.44)
    onClick: () => setMapLabelMode(mapLabelMode === "rotate" ? "labels" : "rotate"),
    style: {
      ...S.mapSeg,
      ...(mapLabelMode === "labels" ? S.segOn : {})
    },
    title: mapLabelMode === "labels" ? "地名優先(ラスター)。地名が必ず出ますが地図は回せません。押すと回転優先に切り替わります" : "回転優先(ベクター)。指で回せますが地名はGoogle Cloud設定次第です。押すと地名優先に切り替わります"
  }, mapLabelMode === "labels" ? "🗺 地名優先" : "🧭 回転優先"), geoHint && /*#__PURE__*/React.createElement("button", {
    // 現在地が出ているときは出さない。出ていないときだけ、理由と入口を出す
    onClick: askGeo,
    style: {
      ...S.mapSeg,
      ...S.geoHintBtn
    },
    title: geoHint.guide ? "端末の設定から位置情報を許可してください" : "押すと位置情報の確認が出ます"
  }, geoHint.text), /*#__PURE__*/React.createElement("button", {
    onClick: () => apiRef.current && apiRef.current.locate && apiRef.current.locate(),
    style: S.mapSeg,
    title: "今いる場所を測って、そこへ地図を寄せる"
  }, "📍 現在地"), /*#__PURE__*/React.createElement("button", {
    onClick: refresh,
    disabled: loading,
    style: {
      ...S.smallSecondary,
      marginLeft: "auto"
    }
  }, loading ? "取得中…" : "🔄 最新を取得")), err && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.smallLabel,
      color: "#C74E36",
      marginBottom: 8,
      fontWeight: 700
    }
  }, err), useGoogle && !p.gmapKey && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "Googleマップを使うにはAPIキーの設定が必要です。設定タブで入力してください。"), !useGoogle && !window.L && /*#__PURE__*/React.createElement("p", {
    style: S.empty
  }, "地図ライブラリを読み込めませんでした。オンラインで開き直してください。"), /*#__PURE__*/React.createElement("div", {
    ref: mapWrapRef,
    style: fullMap ? S.mapWrapFull : S.mapWrap
  }, /*#__PURE__*/React.createElement(useGoogle && p.gmapKey ? ProgressGoogleCanvas : ProgressLeafletCanvas, {
    // 地図の実体を入れ替える。key を分けておかないと、設定を切り替えたとき
    // React が同じ位置のコンポーネントとして使い回し、前の地図のDOMが残る
    // マップIDを入れ替えたときも作り直させる。
    // 地図は一度作るとラスターかベクターかが変わらないので、
    // key を変えないと保存しても回せないままになる。
    key: (useGoogle && p.gmapKey ? "google" : "leaflet") + ":" + effGmapId,
    fields: p.fields,
    statusByField,
    onlyTarget,
    onSelect: setSel,
    apiRef,
    fitSeq,
    gmapKey: p.gmapKey,
    // v8.70: これを渡し忘れていたため、進捗地図だけ回せなかった
    // v9.44: 地名優先のときは空(ラスター)にして地名を必ず出す
    gmapId: effGmapId,
    // 位置情報が取れないときの知らせに使う
    flash: p.flash,
    areaUnitKey: p.areaUnitKey,
    showLabels,
    // 増えると測位をやり直す。許可し直したあとに現在地を出すため
    geoAttempt,
    onGeoFix: () => setGeoFix(true),
    style: fullMap ? {
      ...S.mapBox,
      borderRadius: 0,
      border: "none"
    } : S.mapBox
    }), fullMap && /*#__PURE__*/React.createElement("div", {
      // ── 全画面の操作は「地図の右わき」に置く ──
      //
      // 上端(v8.89)も下端(v8.90〜8.92)も駄目だった。実機(iPhone15)では
      // 見出しとタブバーが覆い(mapWrapFull)より手前に描かれるため、
      // 画面の上下に置いたものはその裏に回って見えない。
      // 手元のエミュレータでは覆いが最前面に出るので再現できなかった。
      //
      // 上下を使わなければこの問題に当たらない。地図の右わきに縦一列で
      // 置く。position:absolute で覆いを基準にするので、覆いがどこに
      // どう置かれても地図の右わきから動かない(fixed のように画面を
      // 基準にしない)。
      //
      // 絵文字だけにして小さくする。文字を入れると幅が要り、狭い端末で
      // 地図を削る。何のボタンかは title と、押したときの動きで分かる。
      style: S.mapSideBtns,
      className: "no-print"
    }, /*#__PURE__*/React.createElement("button", {
      // 作業圃場から開いたときは本日の予定へ戻す。それ以外は全画面をやめて埋め込みに戻す。
      onClick: () => {
        if (p.onBack) {
          p.onBack();
          return;
        }
        setFullMap(false);
      },
      style: S.mapSideBtn,
      title: p.onBack ? "本日の予定に戻る" : "全画面をやめる",
      "aria-label": p.onBack ? "本日の予定に戻る" : "全画面をやめる"
    }, "✕"), /*#__PURE__*/React.createElement("button", {
      // 位置が出ていないときは、寄せる先が無いので許可を求めるほうへ回す。
      // 全画面のまま何も起きないと、壊れているのか許可の問題かが分からない
      onClick: () => {
        if (geoHint) {
          askGeo();
          return;
        }
        apiRef.current && apiRef.current.locate && apiRef.current.locate();
      },
      style: {
        ...S.mapSideBtn,
        ...(geoHint ? S.mapSideBtnWarn : {})
      },
      title: geoHint ? geoHint.text : "今いる場所へ地図を寄せる",
      "aria-label": geoHint ? geoHint.text : "現在地へ寄せる"
    }, "📍"), /*#__PURE__*/React.createElement("button", {
      // 重くなるのは全画面のときが一番はっきり出る。ここで消せないと、
      // 一度全画面をやめて上のツールバーまで戻ることになる
      onClick: () => setShowLabels(!showLabels),
      style: {
        ...S.mapSideBtn,
        ...(showLabels ? {} : S.mapSideBtnOff)
      },
      title: showLabels ? "圃場名と面積の札を消す" : "圃場名と面積の札を出す",
      "aria-label": showLabels ? "札を消す" : "札を出す"
    }, "🏷"), canToggleMap && /*#__PURE__*/React.createElement("button", {
      // 地名(ラスター)⇔回転(ベクター)の切替。全画面でもここから切れる(v9.44)
      onClick: () => setMapLabelMode(mapLabelMode === "rotate" ? "labels" : "rotate"),
      style: {
        ...S.mapSideBtn,
        ...(mapLabelMode === "labels" ? {} : S.mapSideBtnOff)
      },
      title: mapLabelMode === "labels" ? "地名優先(ラスター)。押すと回転優先へ" : "回転優先(ベクター)。押すと地名優先へ",
      "aria-label": mapLabelMode === "labels" ? "回転優先に切り替える" : "地名優先に切り替える"
    }, mapLabelMode === "labels" ? "🗺" : "🧭"))), !fullMap && /*#__PURE__*/React.createElement("button", {
    onClick: () => setFullMap(true),
    style: {
      ...S.smallSecondary,
      marginTop: 8
    }
  }, "⛶ 地図を全画面で見る"), !fullMap && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.smallLabel,
      marginTop: 8,
      display: "flex",
      gap: 12,
      flexWrap: "wrap",
      alignItems: "center"
    },
    className: "num"
  }, legend, /*#__PURE__*/React.createElement("span", null, "最終取得 ", fetchedLabel, " ／ ", Math.round(refreshMs / 1000), "秒ごとに自動更新"), counts.pending > 0 && /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#A15E08",
      fontWeight: 700
    }
  }, "未送信 ", counts.pending), counts.noPolygon > 0 && /*#__PURE__*/React.createElement("span", {
    style: {
      color: "#7A0B0B",
      fontWeight: 700
    },
    title: "地図タブで囲むと、この地図にも出るようになります"
  }, "地図に出せない圃場 ", counts.noPolygon, "件(位置未登録)"), orphans.length > 0 && p.removeServerWorks && /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 8,
      padding: "10px 12px",
      borderRadius: 8,
      background: "#FFF4D6",
      border: "1px solid #E3B505",
      fontSize: 12,
      lineHeight: 1.6,
      color: "#6B4E00"
    }
  }, "⚠ この端末にない作業が ", orphans.length, "件、サーバーに残っています。地図が赤いまま戻らない原因です。", /*#__PURE__*/React.createElement("button", {
    onClick: () => {
      const names = [];
      orphans.forEach(o => {
        const n = o.by || "(不明)";
        if (names.indexOf(n) < 0) names.push(n);
      });
      // 別の端末が登録した予定だった場合、そちらからも消える。
      // 記録者を見せてから確かめる。
      askThen("直近" + PROGRESS_CARRY_DAYS + "日の作業 " + orphans.length + "件をサーバーから外します。\n記録者: " + names.join("、") + "\n\n別の端末が登録した予定だった場合、その端末からも消えます。\n(圃場マスタには残ります)\nこの操作は取り消せません。よろしいですか？", "サーバーから外しますか?", "外す", q => {
        q.removeServerWorks(orphans.map(o => o.id));
        setTimeout(() => refreshRef.current(), 2500);
      });
    },
    style: {
      ...S.smallDanger,
      width: "100%",
      marginTop: 8,
      padding: "10px 0"
    }
  }, "🧹 サーバーから外す(" + orphans.length + "件)"))), sel && /*#__PURE__*/React.createElement("div", {
    style: S.modalOverlay,
    onClick: () => setSel(null)
  }, /*#__PURE__*/React.createElement("div", {
    style: S.modalBox,
    "data-modal": "",
    onClick: e => e.stopPropagation()
  }, /*#__PURE__*/React.createElement("div", {
    style: S.listTitle
  }, sel.field.name), /*#__PURE__*/React.createElement("div", {
    style: S.smallLabel
  }, sel.field.crop || "作物未設定", " ／ ", dispArea(parseFloat(sel.field.areaA) || 0, p.areaUnitKey), areaSuffix(p.areaUnitKey)), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 10,
      fontSize: 16,
      fontWeight: 800
    }
  }, sel.st ? (PROGRESS_STATES[sel.st.status] || PROGRESS_STATES.none).label : "この期間の作業はありません"), sel.st && sel.st.total > 1 && /*#__PURE__*/React.createElement("div", {
    // 1枚の圃場にその日の作業が複数あるときだけ出す。
    // 地図は圃場単位で塗るので、色だけでは何件残っているかが見えない(v8.83)
    style: {
      ...S.smallLabel,
      marginTop: 6,
      fontWeight: 700,
      color: sel.st.status === "done" ? "#1F6B43" : "#9A3B26"
    },
    className: "num"
  }, "この日の作業 " + sel.st.total + "件（" + sel.st.doneCount + "件済）"), sel.st && sel.st.status === "donePrev" && /*#__PURE__*/React.createElement("div", {
    // 前の日に済ませた圃場。今日の実績は無いので、数量や記録者は出さない。
    // 「いつ済んだか」だけが要る情報
    style: {
      ...S.smallLabel,
      marginTop: 6,
      color: "#2F6FA8",
      fontWeight: 700
    },
    className: "num"
  }, sel.st.prevDate, " に散布済（この日の作業には入っていません）"), sel.st && sel.st.status === "planned" && sel.st.plannedL > 0 && /*#__PURE__*/React.createElement("div", {
    // まだ撒いていない圃場。積んで行く量が要るので予定薬液量を出す(v9.26)。
    // 予定が入っていない(0)ときは行ごと出さない。「予定 0L」と書くと
    // 「0Lで撒く」と読めてしまい、未入力と区別が付かない
    style: {
      ...S.smallLabel,
      marginTop: 6,
      fontWeight: 700,
      color: "#9A3B26"
    },
    className: "num"
  }, "予定散布量 ", fmt(sel.st.plannedL, 1), " L"), sel.st && sel.st.status === "done" && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.smallLabel,
      marginTop: 6
    },
    className: "num"
  }, sel.st.sprayedL > 0 ? "実散布量 " + fmt(sel.st.sprayedL, 1) + " L" + (sel.st.plannedL > 0 ? "(予定 " + fmt(sel.st.plannedL, 1) + " L)" : "") + "／" : "", "入力者 ", sel.st.by || "(不明)", sel.st.at ? " ／ " + sel.st.at : ""), naviLink(fieldCenter(sel.field), {
    // 現場は「向かう → 撮く → 記録」の順なので、ナビを先頭に置く。
    // a タグなので block と textAlign がいる(button と見た目を揃えるため)。
    // 座標の無い圃場では naviLink が button に差し替え、登録方法を案内する(v8.79)
    ...S.smallPrimary,
    width: "100%",
    marginTop: 14,
    display: "block",
    boxSizing: "border-box",
    textAlign: "center",
    textDecoration: "none"
  }, "🚗 この圃場へナビ"), (() => {
    // この日の作業に入っている場合だけ、ここで散布済を切り替えられる。
    // 作業に入っていない圃場をここから追加はしない。
    // 圃場の登録は作業一覧側の仕事のままにしてある。
    // 同じ日に同じ圃場が2件あることがある(午前と午後で分けた等)。
    // 先頭を決め打ちで取ると、済んだほうをつかんで二件目に手が届かない。
    // まだ済んでいないものを先に、全部済んでいれば最後の1件を取る(v8.83)。
    const sw = pickWorkOfDay(p.works, sel.field.id, p.workDate);
    if (!sw) return p.addWork && /*#__PURE__*/React.createElement("button", {
      // 地図を見ながら「ここも撒こう」となったときの道。
      // v8.72 までは「作業一覧で追加してください」と案内するだけだった。
      onClick: () => {
        p.addWork(sel.field.id);
        setSel(null);
      },
      style: {
        ...S.primaryBtn,
        width: "100%",
        marginTop: 8
      }
    }, "＋ 本日の作業に追加");
    if (!p.toggleDone) return null;
    return /*#__PURE__*/React.createElement("button", {
      onClick: () => {
        // 取り消すと実散布量も消える。入れた値があるときだけ確かめる
        const run = q => {
          // 確認を待つ間に別の端末で取り消されていると、反転して散布済に戻ってしまう
          const now = load("tankmix:works", []).find(w => w.id === sw.id); // toggleDone と同じ所を見る
          if (now && !!now.reported === !!sw.reported) q.toggleDone(sw.id);
          setSel(null);
        };
        if (sw.reported && parseFloat(sw.sprayedL) > 0) askThen("「" + sel.field.name + "」の散布済を取り消します。\n入力済みの実散布量 " + fmt(parseFloat(sw.sprayedL), 1) + " L も消えます。よろしいですか？", "散布済を取り消しますか?", "取り消す", run);else run(p);
      },
      style: {
        ...(sw.reported ? S.secondaryBtn : S.primaryBtn),
        width: "100%",
        marginTop: 8
      }
    }, sw.reported ? "↩ 散布済を取り消す" : "✓ 散布済にする");
  })(), (() => {
    // 実散布量・フライト回数・備考の入力。
    // 数字を入れる作業なので、地図の上ではなく専用のポップアップで行う。
    // 同じ日に同じ圃場が2件あることがある(午前と午後で分けた等)。
    // 先頭を決め打ちで取ると、済んだほうをつかんで二件目に手が届かない。
    // まだ済んでいないものを先に、全部済んでいれば最後の1件を取る(v8.83)。
    const sw = pickWorkOfDay(p.works, sel.field.id, p.workDate);
    if (!sw || !p.onReport) return null;
    return /*#__PURE__*/React.createElement("button", {
      onClick: () => {
        p.onReport(sw);
        setSel(null);
      },
      style: {
        ...S.smallPrimary,
        width: "100%",
        marginTop: 8
      }
    }, sw.reported ? "🚁 実績を直す" : "🚁 実績入力");
  })(), (() => {
    // 今日はやめるとなったとき。圃場マスタからは消さない。
    // 同じ日に同じ圃場が2件あることがある(午前と午後で分けた等)。
    // 先頭を決め打ちで取ると、済んだほうをつかんで二件目に手が届かない。
    // まだ済んでいないものを先に、全部済んでいれば最後の1件を取る(v8.83)。
    const sw = pickWorkOfDay(p.works, sel.field.id, p.workDate);
    if (!sw || !p.removeWork) return null;
    return /*#__PURE__*/React.createElement("button", {
      onClick: () => {
        askThen("「" + sel.field.name + "」をこの日の作業から外します。\n" + (sw.reported ? "入力済みの実績も消えます。\n" : "") + "(圃場マスタには残ります)", "この日の作業から外しますか?", "外す", q => {
          q.removeWork(sw.id);
          setSel(null);
        });
      },
      style: {
        ...S.smallSecondary,
        width: "100%",
        marginTop: 8
      }
    }, "− 本日の作業から外す");
  })(), /*#__PURE__*/React.createElement("button", {
    onClick: () => setSel(null),
    style: {
      ...S.smallSecondary,
      width: "100%",
      marginTop: 8
    }
  }, "閉じる"))));
}

// ═══════════════════ スタイル ═══════════════════
const S = {
  page: {
    // 高さとスクロールは index.html の .app-shell が持つ。
    // ここで minHeight を持つと器より背が伸びて二重にスクロールする。
    background: "#F0F3EC",
    color: "#1C2B21",
    fontFamily: "'Hiragino Sans','Noto Sans JP',system-ui,sans-serif"
  },
  header: {
    // 上下の余白は画面の高さに合わせる。
    // スマホを横にすると高さが390pxしかなく、見出しだけで110px使っていた。
    padding: "clamp(6px, 1.7vh, 18px) 16px 4px",
    maxWidth: "var(--shell-w, 640px)",
    margin: "0 auto"
  },
  title: {
    // 画面が低いときだけ小さくする。幅ではなく高さで見るのは、
    // 幅が足りないのではなく高さが足りないから。
    fontSize: "clamp(19px, 3.4vh, 27px)",
    fontWeight: 800,
    margin: "2px 0 0",
    letterSpacing: "-0.01em"
  },
  main: {
    maxWidth: "var(--shell-w, 640px)",
    margin: "0 auto",
    padding: "10px 12px 0",
    display: "flex",
    flexDirection: "column",
    gap: 12
  },
  mainFull: {
    width: "100%",
    maxWidth: "100%",
    margin: "0",
    padding: "10px 12px 0",
    display: "flex",
    flexDirection: "column",
    gap: 12
  },
  modalOverlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(28,43,33,0.5)",
    zIndex: 1100,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 16
  },
  modalBox: {
    background: "#fff",
    borderRadius: 14,
    padding: "16px 16px 18px",
    border: "1.5px solid #D8E0D2",
    boxShadow: "0 8px 28px rgba(0,0,0,0.25)",
    width: "100%",
    maxWidth: 440,
    maxHeight: "88vh",
    overflowY: "auto"
  },
  toast: {
    position: "fixed",
    top: 14,
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: 1000,
    background: "#1C2B21",
    color: "#fff",
    padding: "12px 20px",
    borderRadius: 26,
    fontSize: 15,
    fontWeight: 700,
    boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
    maxWidth: "92%"
  },
  // v9.48: 影と大きな角丸をやめ、罫線1本の紙のような面にした。
  // 見出しの字間(0.12em)と薄い灰色もやめ、本文と同じ濃さの太字にする
  card: {
    background: "#fff",
    borderRadius: 8,
    padding: "14px 16px 16px",
    border: "1px solid #D3DCCB"
  },
  cardLabel: {
    fontSize: 15,
    fontWeight: 800,
    color: "#1C2B21",
    marginBottom: 12
  },
  segWrap: {
    display: "flex",
    background: "#EDF1EA",
    borderRadius: 8,
    padding: 3,
    marginBottom: 14
  },
  seg: {
    flex: 1,
    padding: "12px 0",
    fontSize: 15,
    fontWeight: 700,
    border: "none",
    background: "transparent",
    color: "#66756a",
    borderRadius: 6,
    cursor: "pointer"
  },
  segOn: {
    background: "#fff",
    color: "#1C2B21",
    boxShadow: "0 1px 4px rgba(0,0,0,0.12)"
  },
  totalRow: {
    display: "flex",
    alignItems: "baseline",
    gap: 8
  },
  totalInput: {
    fontSize: 44,
    fontWeight: 800,
    width: 170,
    border: "none",
    borderBottom: "3px solid #2E7D4F",
    background: "transparent",
    padding: "0 4px 2px",
    color: "#1C2B21"
  },
  totalUnit: {
    fontSize: 22,
    fontWeight: 700,
    color: "#2E7D4F"
  },
  areaGrid: {
    display: "grid",
    // 1fr だけだと中の選択欄の長い文字に引っ張られて列が広がり、
    // 390px 幅で「剤型」がカードの外へはみ出していた(v9.59)
    gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
    gap: 12
  },
  areaField: {
    display: "flex",
    flexDirection: "column",
    gap: 5,
    minWidth: 0
  },
  smallLabel: {
    fontSize: 14,
    fontWeight: 700,
    color: "#66756a"
  },
  inline: {
    display: "flex",
    alignItems: "baseline",
    gap: 5
  },
  midInput: {
    width: "100%",
    fontSize: 26,
    fontWeight: 700,
    padding: "10px 12px",
    border: "1.5px solid #D8E0D2",
    borderRadius: 9,
    background: "#FAFBF8"
  },
  midUnit: {
    fontSize: 16,
    fontWeight: 700,
    color: "#66756a"
  },
  derived: {
    marginTop: 12,
    padding: "12px 14px",
    background: "#EDF5EE",
    borderRadius: 9,
    fontSize: 16,
    fontWeight: 600,
    color: "#2E7D4F"
  },
  chemBlock: {
    border: "1.5px solid #E4EAE0",
    borderRadius: 10,
    padding: "10px 10px 12px",
    marginBottom: 10,
    background: "#FCFDFB"
  },
  chemTop: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginBottom: 8
  },
  chemBottom: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap"
  },

  dot: {
    width: 11,
    height: 11,
    borderRadius: 3,
    display: "inline-block",
    flexShrink: 0
  },
  nameInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 17,
    padding: "12px 12px",
    border: "1.5px solid #D8E0D2",
    borderRadius: 8,
    background: "#fff"
  },
  formSelect: {
    fontSize: 15.5,
    fontWeight: 600,
    padding: "12px 8px",
    border: "1.5px solid #D8E0D2",
    borderRadius: 8,
    background: "#fff",
    maxWidth: "60vw"
  },
  ratioInput: {
    width: 92,
    fontSize: 20,
    fontWeight: 700,
    padding: "11px 8px",
    textAlign: "right",
    border: "1.5px solid #D8E0D2",
    borderRadius: 8,
    background: "#fff"
  },
  chemResult: {
    fontSize: 16,
    marginLeft: "auto",
    whiteSpace: "nowrap"
  },
  removeBtn: {
    border: "none",
    background: "transparent",
    color: "#9aa89e",
    fontSize: 15,
    cursor: "pointer",
    padding: "6px 8px"
  },
  addBtn: {
    width: "100%",
    padding: "15px 0",
    fontSize: 16,
    fontWeight: 700,
    color: "#2E7D4F",
    background: "#EDF5EE",
    border: "1.5px dashed #2E7D4F",
    borderRadius: 10,
    cursor: "pointer"
  },
  alert: {
    background: "#FBEBE7",
    border: "1.5px solid #C74E36",
    color: "#8a2f1c",
    borderRadius: 9,
    padding: "12px 14px",
    fontSize: 15,
    fontWeight: 600,
    marginBottom: 12
  },
  waterBox: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 14,
    background: "#EAF3FA",
    border: "1.5px solid #BBD6E8",
    borderRadius: 12,
    padding: "14px 16px",
    marginBottom: 14
  },
  tank: {
    width: 64,
    height: 96,
    borderRadius: "8px 8px 12px 12px",
    overflow: "hidden",
    border: "2.5px solid #1C2B21",
    display: "flex",
    flexDirection: "column",
    background: "#F7F9F5",
    flexShrink: 0
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    marginBottom: 14
  },
  tr: {
    borderBottom: "1px solid #EDF1EA"
  },
  tdName: {
    padding: "12px 4px",
    fontSize: 16,
    display: "flex",
    alignItems: "center",
    gap: 7,
    flexWrap: "wrap"
  },
  tdSub: {
    fontSize: 13,
    color: "#8a978e",
    marginLeft: 3
  },
  tdMl: {
    padding: "12px 4px",
    textAlign: "right",
    fontSize: 20,
    fontWeight: 700,
    whiteSpace: "nowrap"
  },
  unit: {
    fontSize: 12,
    fontWeight: 400,
    color: "#8a978e"
  },
  orderBox: {
    background: "#FBF7EC",
    border: "1.5px solid #E4D6AC",
    borderRadius: 12,
    padding: "13px 14px",
    marginBottom: 16
  },
  orderTitle: {
    fontSize: 15,
    fontWeight: 800,
    color: "#7a621f",
    marginBottom: 9
  },
  orderList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: 7
  },
  orderItem: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 15,
    flexWrap: "wrap"
  },
  orderStep: {
    width: 26,
    height: 26,
    borderRadius: "50%",
    background: "#B78A1F",
    color: "#fff",
    fontSize: 14,
    fontWeight: 800,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0
  },
  note: {
    fontSize: 13,
    color: "#8a978e",
    margin: "10px 0 0"
  },
  fieldInput: {
    width: "100%",
    fontSize: 17,
    padding: "13px 14px",
    border: "1.5px solid #D8E0D2",
    borderRadius: 9,
    background: "#FAFBF8"
  },
  btnRow: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: 10
  },
  primaryBtn: {
    padding: "16px 0",
    fontSize: 17,
    fontWeight: 800,
    color: "#fff",
    background: "#2E7D4F",
    border: "none",
    borderRadius: 8,
    cursor: "pointer"
  },
  secondaryBtn: {
    padding: "16px 0",
    fontSize: 17,
    fontWeight: 800,
    color: "#2E7D4F",
    background: "#EDF5EE",
    border: "1.5px solid #2E7D4F",
    borderRadius: 11,
    cursor: "pointer"
  },
  smallPrimary: {
    padding: "10px 16px",
    fontSize: 14.5,
    fontWeight: 700,
    color: "#fff",
    background: "#2E7D4F",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
    flexShrink: 0
  },
  smallSecondary: {
    padding: "10px 16px",
    fontSize: 14.5,
    fontWeight: 700,
    color: "#2E7D4F",
    background: "#EDF5EE",
    border: "1.5px solid #2E7D4F",
    borderRadius: 8,
    cursor: "pointer",
    flexShrink: 0
  },
  smallDanger: {
    padding: "10px 14px",
    fontSize: 14.5,
    fontWeight: 700,
    color: "#8a2f1c",
    background: "#FBEBE7",
    border: "1.5px solid #E0B0A4",
    borderRadius: 8,
    cursor: "pointer",
    flexShrink: 0
  },
  smallDangerOn: {
    padding: "10px 14px",
    fontSize: 14.5,
    fontWeight: 700,
    color: "#fff",
    background: "#C74E36",
    border: "1.5px solid #C74E36",
    borderRadius: 8,
    cursor: "pointer",
    flexShrink: 0
  },
  listItem: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "13px 4px",
    borderBottom: "1px solid #EDF1EA",
    flexWrap: "wrap"
  },
  listTitle: {
    fontSize: 17,
    fontWeight: 800
  },
  listSub: {
    fontSize: 14,
    color: "#66756a",
    marginTop: 2,
    overflow: "hidden",
    textOverflow: "ellipsis"
  },
  empty: {
    fontSize: 15.5,
    color: "#8a978e",
    lineHeight: 1.8,
    textAlign: "center",
    padding: "24px 8px"
  },
  // 防除記録の表(v9.51)。横に長いので枠の中だけ横に流し、散布日の列は左に貼り付ける
  // 設定タブの区切り見出し(基本・データのやりとり・記録・表示・地図・その他)(v9.54)
  settingsGroupCap: {
    fontSize: 12,
    fontWeight: 800,
    color: "#5B6B60",
    letterSpacing: "0.04em",
    margin: "18px 4px 6px"
  },
  mirrorBox: {
    marginTop: 12,
    padding: "12px 12px 10px",
    border: "1px solid #D3DCCB",
    borderRadius: 8,
    background: "#F7F9F4"
  },
  recTableWrap: {
    overflowX: "auto",
    WebkitOverflowScrolling: "touch",
    marginTop: 10,
    border: "1px solid #D3DCCB",
    borderRadius: 6
  },
  recTable: {
    width: "100%",
    borderCollapse: "separate",
    borderSpacing: 0,
    fontSize: 13,
    lineHeight: 1.45,
    color: "#1C2B21"
  },
  recTh: {
    position: "sticky",
    top: 0,
    background: "#EAF0E5",
    color: "#3D4A41",
    fontWeight: 700,
    textAlign: "left",
    padding: "7px 8px",
    borderBottom: "1px solid #C9D4C0",
    borderRight: "1px solid #DCE4D6",
    whiteSpace: "nowrap",
    zIndex: 1
  },
  recStickyTh: {
    left: 0,
    zIndex: 2
  },
  recTd: {
    padding: "6px 8px",
    maxWidth: "16em",
    borderBottom: "1px solid #E4EADF",
    borderRight: "1px solid #EEF2EA",
    verticalAlign: "top"
  },
  recStickyTd: {
    position: "sticky",
    left: 0,
    zIndex: 1,
    boxShadow: "1px 0 0 #DCE4D6"
  },
  record: {
    border: "1.5px solid #E4EAE0",
    borderRadius: 6,
    marginBottom: 12,
    overflow: "hidden"
  },
  recordSelected: {
    border: "2.5px solid #B78A1F",
    background: "#FFFDF5"
  },
  recordSent: {
    border: "1.5px solid #BFE1CC",
    background: "#F6FBF7"
  },
  recordHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 12px",
    background: "#F4F7F1",
    borderBottom: "1px solid #E4EAE0",
    gap: 8
  },
  recordDate: {
    fontSize: 15.5,
    fontWeight: 800
  },
  recordField: {
    fontSize: 20,
    fontWeight: 800,
    color: "#2E7D4F",
    wordBreak: "keep-all",
    overflowWrap: "anywhere",
    lineHeight: 1.35
  },
  recordBody: {
    padding: "10px 12px"
  },
  recordTotal: {
    fontSize: 15.5,
    marginBottom: 8,
    color: "#33443a"
  },
  recordChem: {
    display: "flex",
    alignItems: "center",
    gap: 7,
    fontSize: 15,
    padding: "5px 0",
    borderTop: "1px dashed #EDF1EA"
  },
  memoLine: {
    fontSize: 14,
    color: "#66756a",
    marginTop: 8
  },
  reportBtn: {
    width: "100%",
    marginTop: 10,
    padding: "15px 0",
    fontSize: 16.5,
    fontWeight: 800,
    color: "#2b5a7a",
    background: "#EAF3FA",
    border: "1.5px solid #BBD6E8",
    borderRadius: 10,
    cursor: "pointer"
  },
  reportForm: {
    marginTop: 10,
    padding: "12px 12px 14px",
    background: "#F4F9FC",
    border: "1.5px solid #BBD6E8",
    borderRadius: 10
  },
  tabbar: {
    // position:fixed をやめた。器(.app-shell)の一番下にいるので、
    // アドレスバーやキーボードで位置が動かない。
    display: "flex",
    // 帯は画面いっぱいのまま、ボタンだけ中央に寄せる。
    // 1366pxのノートPCだと4つのボタンが341pxずつになって間延びる。
    justifyContent: "center",
    background: "#fff",
    borderTop: "1px solid #D3DCCB",
    paddingBottom: "env(safe-area-inset-bottom)",
    // 地図(Leafletは内部でz-index 400〜800を使う)より必ず上に出す。重なり順は
    // 地図=0 < タブバー=850 < ドラッグ中の札=900 < トースト=1000 < ポップアップ=1100
    zIndex: 850
  },
  hdrChip: {
    fontSize: 11.5,
    fontWeight: 700,
    padding: "3px 8px",
    borderRadius: 4,
    border: "1.5px solid transparent",
    lineHeight: 1.4
  },
  tabBtn: {
    flex: 1,
    maxWidth: 180,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 2,
    padding: "8px 0 8px",
    border: "none",
    // 選んでいるタブは上に線を引いて示す。色だけだと日なたで見分けにくい。
    // 一括指定(borderTop)で書くと、タブを切り替えたとき React が色だけを外して
    // 線が黒く残る。幅・種類・色を別々に持たせ、色は常に値を入れる
    borderTopWidth: 3,
    borderTopStyle: "solid",
    borderTopColor: "transparent",
    background: "transparent",
    color: "#6E7C72",
    cursor: "pointer"
  },
  tabBtnActive: {
    color: "#2E7D4F",
    borderTopColor: "#2E7D4F"
  },
  linkBtn: {
    border: "none",
    background: "transparent",
    color: "#3B7EA1",
    fontSize: 15,
    fontWeight: 700,
    cursor: "pointer",
    textDecoration: "underline",
    padding: "4px 2px"
  },
  settingsBox: {
    marginTop: 12,
    padding: "12px 12px 14px",
    background: "#F7F9F5",
    border: "1.5px solid #E4EAE0",
    borderRadius: 10
  },
  badgeOk: {
    fontSize: 12.5,
    fontWeight: 800,
    color: "#2E7D4F",
    background: "#EDF5EE",
    borderRadius: 6,
    padding: "3px 8px",
    marginLeft: 8,
    whiteSpace: "nowrap"
  },
  badgePending: {
    fontSize: 12.5,
    fontWeight: 800,
    color: "#8a5a1c",
    background: "#FBF7EC",
    border: "1px solid #E4D6AC",
    borderRadius: 6,
    padding: "3px 8px",
    marginLeft: 8,
    whiteSpace: "nowrap"
  },
  badgePlan: {
    fontSize: 12.5,
    fontWeight: 800,
    color: "#66756a",
    background: "#EDF1EA",
    borderRadius: 6,
    padding: "3px 8px",
    whiteSpace: "nowrap"
  },
  // 各圃場の「散布済」チェック。手袋でも押せる大きさにする
  doneBox: {
    width: 40,
    height: 40,
    flexShrink: 0,
    fontSize: 20,
    fontWeight: 800,
    color: "#2E7D4F",
    background: "#fff",
    border: "2.5px solid #B9C3B4",
    borderRadius: 9,
    cursor: "pointer",
    lineHeight: 1
  },
  doneBoxOn: {
    color: "#fff",
    background: "#2E7D4F",
    borderColor: "#1B5E36"
  },
  orderNum: {
    width: 36,
    height: 36,
    borderRadius: 9,
    background: "#1C2B21",
    color: "#fff",
    fontSize: 18,
    fontWeight: 800,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    WebkitUserSelect: "none",
    userSelect: "none",
    WebkitTouchCallout: "none"
  },
  orderBtn: {
    width: 48,
    height: 48,
    fontSize: 16,
    fontWeight: 800,
    color: "#1C2B21",
    background: "#EDF1EA",
    border: "1.5px solid #D8E0D2",
    borderRadius: 9,
    cursor: "pointer"
  },
  bigSendBtn: {
    width: "100%",
    padding: "20px 0",
    fontSize: 18,
    fontWeight: 800,
    color: "#fff",
    background: "#3B7EA1",
    border: "none",
    borderRadius: 13,
    cursor: "pointer"
  },
  dateRow: {
    display: "flex",
    alignItems: "center",
    gap: 8
  },
  dateInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: 700,
    padding: "10px 10px",
    border: "1.5px solid #D8E0D2",
    borderRadius: 6,
    background: "#FAFBF8",
    minWidth: 0
  },
  totalsBar: {
    display: "flex",
    gap: 10,
    marginTop: 14
  },
  totalsItem: {
    flex: 1,
    background: "#EDF5EE",
    borderRadius: 6,
    padding: "10px 6px",
    textAlign: "center"
  },
  totalsNum: {
    fontSize: 24,
    whiteSpace: "nowrap",
    fontWeight: 800,
    color: "#1C2B21",
    lineHeight: 1.1
  },
  totalsUnit: {
    fontSize: 13,
    fontWeight: 600,
    color: "#66756a"
  },
  totalsNote: {
    display: "block",
    marginTop: 2,
    fontSize: 10.5,
    fontWeight: 600,
    color: "#8a978e"
  },
  totalsLabel: {
    fontSize: 12.5,
    fontWeight: 700,
    color: "#66756a",
    marginTop: 3
  },
  orderBadge: {
    fontSize: 14,
    fontWeight: 800,
    color: "#fff",
    background: "#B78A1F",
    borderRadius: 8,
    padding: "8px 12px",
    whiteSpace: "nowrap"
  },
  checkBtn: {
    width: 48,
    height: 48,
    fontSize: 22,
    fontWeight: 800,
    color: "#fff",
    background: "#fff",
    border: "2.5px solid #B78A1F",
    borderRadius: 10,
    cursor: "pointer",
    flexShrink: 0
  },
  checkBtnOn: {
    background: "#B78A1F"
  },
  updateNow: {
    fontSize: 14.5,
    fontWeight: 700,
    color: "#33443a",
    padding: "10px 12px",
    background: "#EDF5EE",
    border: "1.5px solid #BFE1CC",
    borderRadius: 9
  },
  dayChemRow: {
    padding: "10px 12px",
    marginBottom: 8,
    background: "#fff",
    border: "1.5px solid #BBD6E8",
    borderRadius: 10
  },
  dayChemSummary: {
    marginTop: 6,
    padding: "10px 12px",
    background: "#EDF5EE",
    border: "1.5px solid #BFE1CC",
    borderRadius: 9,
    fontSize: 14,
    fontWeight: 700,
    color: "#33443a"
  },
  chemPickBtn: {
    width: 40,
    height: 40,
    fontSize: 17,
    border: "1.5px solid #BBD6E8",
    background: "#EAF3FA",
    borderRadius: 8,
    cursor: "pointer",
    flexShrink: 0
  },
  chemPickRow: {
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "12px 14px",
    marginTop: 8,
    background: "#fff",
    border: "1.5px solid #D8E0D2",
    borderRadius: 10,
    cursor: "pointer"
  },
  checkBtnDanger: {
    background: "#C74E36",
    borderColor: "#C74E36"
  },
  recordDeleting: {
    border: "2.5px solid #C74E36",
    background: "#FDF3F1"
  },
  delBar: {
    marginTop: 10,
    marginBottom: 12,
    padding: "10px 12px",
    background: "#FBF0EE",
    border: "1.5px solid #E8C4BB",
    borderRadius: 10
  },
  anbunBox: {
    marginTop: 10,
    padding: "10px 12px",
    background: "#FBF7EC",
    border: "1.5px solid #E4D6AC",
    borderRadius: 9
  },
  anbunTitle: {
    fontSize: 12.5,
    fontWeight: 800,
    color: "#7a621f",
    marginBottom: 6
  },
  anbunRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    fontSize: 14.5,
    padding: "5px 0",
    borderTop: "1px dashed #E4D6AC"
  },
  pickRow: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "12px 10px",
    borderRadius: 9,
    border: "1.5px solid #E4EAE0",
    marginBottom: 8,
    background: "#fff",
    cursor: "pointer",
    fontSize: 16
  },
  pickNum: {
    width: 30,
    height: 30,
    borderRadius: 8,
    background: "#EDF1EA",
    color: "#8a978e",
    fontSize: 15,
    fontWeight: 800,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0
  },
  // 薬剤の適用先チェックリスト(選択中の行・チェック枠・上部の一括選択ボタン)
  pickRowOn: {
    borderColor: "#2E7D4F",
    background: "#EDF5EE"
  },
  pickNumOn: {
    background: "#2E7D4F",
    color: "#fff"
  },
  chemPickQuick: {
    padding: "8px 12px",
    fontSize: 13.5,
    fontWeight: 700,
    color: "#2E7D4F",
    background: "#EDF5EE",
    border: "1.5px solid #B9D4C0",
    borderRadius: 8,
    cursor: "pointer"
  },
  // 「この日の薬剤」パネルは2工程あるので、面の色で分ける。
  // ①何を撒くか = 青系(linkBtn・chemPickBtnで既に使っている青に揃える) / ②どこに撒くか = 緑系
  zoneChem: {
    background: "#F2F7FB",
    border: "1.5px solid #BBD6E8",
    borderRadius: 12,
    padding: "12px 12px 14px",
    marginTop: 6
  },
  zoneChemHead: {
    fontSize: 14.5,
    fontWeight: 800,
    color: "#1C6EA4",
    marginBottom: 10
  },
  zoneField: {
    background: "#F4F8F3",
    border: "1.5px solid #BFE1CC",
    borderRadius: 12,
    padding: "12px 12px 14px",
    marginTop: 12
  },
  zoneFieldHead: {
    fontSize: 14.5,
    fontWeight: 800,
    color: "#2E7D4F",
    marginBottom: 10
  },
  // 青ゾーン内の「追加」ボタン(緑のaddBtnと役割は同じだが、ゾーンの色に合わせる)
  addBtnBlue: {
    width: "100%",
    padding: "15px 0",
    fontSize: 16,
    fontWeight: 700,
    color: "#1C6EA4",
    background: "#EAF2F8",
    border: "1.5px dashed #1C6EA4",
    borderRadius: 10,
    cursor: "pointer"
  },
  flightNum: {
    width: 30,
    height: 30,
    borderRadius: 8,
    background: "#3B7EA1",
    color: "#fff",
    fontSize: 15,
    fontWeight: 800,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0
  },
  flightSumBox: {
    marginTop: 10,
    padding: "10px 14px",
    background: "#EAF3FA",
    border: "1.5px solid #BBD6E8",
    borderRadius: 9,
    fontSize: 15,
    fontWeight: 600,
    color: "#2b5a7a"
  },
  // 調合電卓の「本日の薬剤を使う」(v9.59)
  dayChemUse: {
    width: "100%",
    textAlign: "left",
    padding: "11px 14px",
    marginBottom: 12,
    borderRadius: 10,
    border: "1.5px solid #2E7D4F",
    background: "#EEF6EF",
    color: "#1F5A37",
    cursor: "pointer"
  },
  dayChemSame: {
    padding: "8px 12px",
    marginBottom: 12,
    borderRadius: 10,
    background: "#F4F8F2",
    border: "1px solid #D8E3D3",
    color: "#2E7D4F",
    fontSize: 13,
    fontWeight: 700
  },
  recallBtn: {
    padding: "9px 14px",
    fontSize: 14,
    fontWeight: 800,
    color: "#B78A1F",
    background: "#FBF7EC",
    border: "1.5px solid #E4D6AC",
    borderRadius: 20,
    cursor: "pointer",
    whiteSpace: "nowrap",
    flexShrink: 0
  },
  headerBadge: {
    padding: "10px 16px",
    fontSize: 14,
    fontWeight: 800,
    color: "#fff",
    background: "#C74E36",
    border: "none",
    borderRadius: 6,
    cursor: "pointer",
    whiteSpace: "nowrap",
    flexShrink: 0
  },
  warnBand: {
    background: "#FBF0EE",
    borderBottom: "1.5px solid #E8C4BB",
    padding: "8px 16px",
    display: "flex",
    alignItems: "center",
    gap: 8,
    maxWidth: 640,
    margin: "0 auto",
    width: "100%"
  },
  warnIcon: {
    fontSize: 16,
    flexShrink: 0,
    color: "#C74E36"
  },
  recordNext: {
    border: "2.5px solid #2E7D4F",
    boxShadow: "0 2px 10px rgba(46,125,79,0.18)"
  },
  nextTag: {
    fontSize: 12,
    fontWeight: 800,
    color: "#2E7D4F",
    letterSpacing: "0.04em",
    marginBottom: 2
  },
  dayChemStrip: {
    display: "block",
    width: "100%",
    marginTop: 10,
    padding: "9px 12px",
    background: "#EDF5EE",
    border: "1.5px solid #BFE1CC",
    borderRadius: 9,
    fontSize: 14,
    fontWeight: 700,
    color: "#33443a",
    textAlign: "left",
    cursor: "pointer"
  },
  prepBlock: {
    marginTop: 16
  },
  progWrap: {
    marginTop: 12
  },
  progTop: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    fontSize: 15,
    fontWeight: 700,
    color: "#33443a",
    marginBottom: 6
  },
  progRest: {
    fontSize: 24,
    fontWeight: 800,
    color: "#C74E36",
    margin: "0 2px"
  },
  progSub: {
    fontSize: 13.5,
    color: "#66756a"
  },
  progRestSub: {
    fontSize: 15,
    fontWeight: 700,
    color: "#33443a",
    marginBottom: 6
  },
  progBar: {
    height: 10,
    borderRadius: 5,
    background: "#E4EAE0",
    overflow: "hidden"
  },
  progFill: {
    height: "100%",
    background: "#2E7D4F",
    borderRadius: 5,
    transition: "width 0.25s"
  },
  // 準備の手順(v9.58)
  stepHead: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    width: "100%",
    padding: "12px 2px",
    background: "none",
    border: "none",
    borderTop: "1px solid #E6ECE2",
    textAlign: "left",
    cursor: "pointer",
    font: "inherit",
    color: "inherit"
  },
  stepNo: {
    flex: "0 0 auto",
    width: 26,
    height: 26,
    borderRadius: "50%",
    color: "#fff",
    fontSize: 13,
    fontWeight: 800,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center"
  },
  stepTitle: {
    display: "block",
    fontSize: 15,
    fontWeight: 800,
    color: "#1C2B21"
  },
  stepSummary: {
    display: "block",
    fontSize: 12,
    color: "#5B6B57",
    marginTop: 2,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap"
  },
  stepNextBadge: {
    flex: "0 0 auto",
    fontSize: 11,
    fontWeight: 800,
    color: "#6B4E00",
    background: "#FFF4D6",
    border: "1px solid #E3B505",
    borderRadius: 999,
    padding: "2px 8px"
  },
  stepBody: {
    padding: "2px 0 14px 36px"
  },
  rosterBox: {
    background: "#F4F8F2",
    border: "1px solid #D8E3D3",
    borderRadius: 10,
    padding: "10px 12px"
  },
  rosterList: {
    display: "flex",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 6
  },
  rosterChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    background: "#fff",
    border: "1px solid #CBD6C4",
    borderRadius: 999,
    padding: "4px 4px 4px 10px",
    fontSize: 13,
    fontWeight: 700
  },
  rosterX: {
    border: "none",
    background: "none",
    color: "#8A9A86",
    fontSize: 13,
    cursor: "pointer",
    padding: "2px 6px",
    minWidth: 28,
    minHeight: 28
  },
  guideBox: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 12,
    padding: "10px 12px",
    borderRadius: 10,
    background: "#FFF8E6",
    border: "1.5px solid #E3B505"
  },
  guideDone: {
    background: "#EEF6EF",
    border: "1.5px solid #9CC5A6"
  },
  guideText: {
    flex: "1 1 12em",
    fontSize: 14,
    fontWeight: 800,
    color: "#3B3220",
    lineHeight: 1.5
  },
  guideActs: {
    display: "flex",
    gap: 6,
    flexWrap: "wrap"
  },
  rateWarnBand: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    background: "#FBF0EE",
    border: "1.5px solid #E8C4BB",
    borderRadius: 10,
    padding: "10px 12px",
    fontSize: 13.5,
    fontWeight: 700,
    color: "#8a2f1c"
  },
  naviPanel: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    marginTop: 10,
    background: "#EDF4F8",
    border: "1.5px solid #BBD6E8",
    borderRadius: 10,
    padding: "10px 12px"
  },
  naviPanelLabel: {
    fontSize: 11.5,
    fontWeight: 700,
    color: "#5b7386",
    letterSpacing: "0.04em"
  },
  naviPanelName: {
    fontSize: 15.5,
    fontWeight: 800,
    color: "#2b5a7a",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis"
  },
  rateBox: {
    marginTop: 14,
    padding: "12px 14px",
    background: "#FBF7EC",
    border: "1.5px solid #E4D6AC",
    borderRadius: 10
  },
  rateHint: {
    marginTop: 8,
    fontSize: 13.5,
    color: "#7a621f",
    fontWeight: 600
  },
  // v9.48: 枠付きの丸い札をやめ、ただの小さな文字にした。版数は見たい人だけが見ればよい
  versionTag: {
    fontSize: 12,
    fontWeight: 600,
    color: "#7A877E",
    padding: "6px 0 0",
    whiteSpace: "nowrap"
  },
  workUiNotice: {
    fontSize: 14,
    lineHeight: 1.6,
    color: "#5C3D00",
    background: "#FFF4D6",
    border: "1px solid #E0B64A",
    borderRadius: 8,
    padding: "10px 12px",
    margin: "0 0 12px"
  },
  unitSelect: {
    fontSize: 17,
    fontWeight: 700,
    padding: "13px 12px",
    border: "1.5px solid #D8E0D2",
    borderRadius: 9,
    background: "#FAFBF8"
  },
  cropChip: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: 15,
    fontWeight: 700,
    color: "#2E7D4F",
    background: "#EDF5EE",
    border: "1.5px solid #2E7D4F",
    borderRadius: 20,
    padding: "8px 8px 8px 14px"
  },
  cropChipX: {
    border: "none",
    background: "transparent",
    color: "#2E7D4F",
    fontSize: 14,
    cursor: "pointer",
    padding: "0 4px",
    fontWeight: 800
  },
  cropPickChip: {
    padding: "8px 14px",
    fontSize: 14.5,
    fontWeight: 700,
    color: "#66756a",
    background: "#fff",
    border: "1.5px solid #D8E0D2",
    borderRadius: 20,
    cursor: "pointer"
  },
  cropPickChipOn: {
    color: "#fff",
    background: "#2E7D4F",
    border: "1.5px solid #2E7D4F"
  },
  mapWrap: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    minHeight: 280 // 高さは実測して JS が入れる。ここは測る前の初期値
  },
  // 全画面。タブバー(850)より上に出し、地図だけを見せる
  mapWrapFull: {
    position: "fixed",
    inset: 0,
    zIndex: 900,
    display: "flex",
    flexDirection: "column",
    background: "#dfe6da",
    padding: "0 0 env(safe-area-inset-bottom)"
  },
  // 全画面のまま作図するときの操作バー。地図の覆い(mapWrapFull, zIndex 900)より
  // 前に出す。高さは1行ぶんに抑え、地図をできるだけ広く残す。
  // 全画面で作図していないときの帯。囲む・全画面をやめるをここに集める
  fullBar: {
    position: "fixed",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 920,
    display: "flex",
    alignItems: "center",
    gap: 8,
    background: "rgba(255,255,255,0.96)",
    borderTop: "1.5px solid #D8E0D2",
    padding: "8px 10px calc(8px + env(safe-area-inset-bottom))",
    boxShadow: "0 -3px 14px rgba(0,0,0,0.2)"
  },
  fullBarHint: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    fontWeight: 700,
    color: "#66756a",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap"
  },
  fullBarPrimary: {
    flexShrink: 0,
    background: "#2E7D4F",
    color: "#fff",
    border: "none",
    borderRadius: 10,
    padding: "12px 18px",
    fontSize: 15,
    fontWeight: 800,
    cursor: "pointer"
  },
  drawBarFull: {
    position: "fixed",
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 920,
    display: "flex",
    alignItems: "center",
    gap: 5,
    flexWrap: "nowrap",
    overflowX: "auto",
    background: "rgba(255,255,255,0.96)",
    borderTop: "1.5px solid #D8E0D2",
    padding: "8px 10px calc(8px + env(safe-area-inset-bottom))",
    boxShadow: "0 -3px 14px rgba(0,0,0,0.2)"
  },
  drawBarInfo: {
    fontSize: 14,
    fontWeight: 700,
    color: "#1C2B21",
    whiteSpace: "nowrap",
    marginRight: 2
  },
  drawBarBtn: {
    flexShrink: 0,
    minWidth: 44,
    padding: "10px 10px",
    fontSize: 14,
    fontWeight: 700,
    color: "#1C2B21",
    background: "#fff",
    border: "1.5px solid #D8E0D2",
    borderRadius: 9,
    cursor: "pointer",
    whiteSpace: "nowrap"
  },
  drawBarSave: {
    flexShrink: 0,
    marginLeft: "auto",
    padding: "10px 16px",
    fontSize: 15,
    fontWeight: 800,
    color: "#fff",
    background: "#2E7D4F",
    border: "1.5px solid #1B5E36",
    borderRadius: 9,
    cursor: "pointer",
    whiteSpace: "nowrap"
  },
  mapFullExit: {
    position: "fixed",
    top: "calc(10px + env(safe-area-inset-top))",
    right: 12,
    zIndex: 910,
    background: "rgba(255,255,255,0.94)",
    border: "1.5px solid #D8E0D2",
    borderRadius: 10,
    padding: "8px 12px",
    fontSize: 14,
    fontWeight: 700,
    color: "#1C2B21",
    boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
    cursor: "pointer"
  },
  // 全画面のときだけ出す操作ボタン。「✕ 全画面をやめる」(mapFullExit)の
  // 下に縦に並べる。地図の覆い(mapWrapFull, zIndex 900)より前に出す。
  // 右上に寄せているのは、地図を見ながら片手の親指で届く位置のため。
  // ── 進捗地図を全画面にしたときの操作ボタン(v8.93) ──
  //
  // 地図の右わきに縦一列。上端でも下端でもない場所に置く。
  // 実機(iPhone15)では見出しとタブバーが覆い(mapWrapFull)より手前に
  // 描かれるため、画面の上下に置いたものは裏に回って見えなくなる。
  // 上端に置いた v8.89、下端に置いた v8.90〜8.92 が両方これで駄目になった。
  // 手元のエミュレータでは覆いが最前面に出るので再現できない。
  //
  // position:absolute で覆いを基準にする。覆いは position:fixed なので
  // 絶対配置の基準になる。fixed のように画面を基準にしないので、
  // 覆いがどこにどう置かれても地図の右わきから動かない。
  //
  // 縦の位置は真ん中。上下の端から離すほど、見出し・タブバー・ノッチ・
  // ホームバーのどれにも当たらない。
  mapSideBtns: {
    position: "absolute",
    right: 10,
    top: "50%",
    transform: "translateY(-50%)",
    // 地図(mapBox)は zIndex 0 の入れ物なので、その上に出す
    zIndex: 2,
    display: "flex",
    flexDirection: "column",
    gap: 8
  },
  mapSideBtn: {
    // 44px角は指で押す的の下限。文字を入れないので幅もこれで足りる
    width: 44,
    height: 44,
    padding: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "rgba(255,255,255,0.94)",
    border: "1.5px solid #D8E0D2",
    borderRadius: 10,
    fontSize: 19,
    lineHeight: 1,
    color: "#1C2B21",
    boxShadow: "0 2px 8px rgba(0,0,0,0.25)",
    cursor: "pointer"
  },
  // 位置情報が出ていないときの案内。目立たせるが、赤にはしない。
  // 壊れているのではなく、押せば進む状態なので
  geoHintBtn: {
    background: "#FDF3E0",
    color: "#A15E08",
    border: "1.5px solid #EBD3A8"
  },
  mapSideBtnWarn: {
    background: "rgba(253,243,224,0.96)",
    color: "#A15E08",
    border: "1.5px solid #EBD3A8"
  },
  // OFFのときは沈んで見えるようにする。押せることは変えない
  mapSideBtnOff: {
    background: "rgba(240,243,238,0.94)",
    color: "#8a988e"
  },
  mapSegWrap: {
    display: "flex",
    flex: "0 0 auto",
    background: "#EDF1EA",
    borderRadius: 10,
    padding: 3
  },
  mapSeg: {
    padding: "7px 14px",
    fontSize: 14,
    fontWeight: 700,
    border: "none",
    background: "transparent",
    color: "#66756a",
    borderRadius: 8,
    cursor: "pointer",
    whiteSpace: "nowrap"
  },
  mapBox: {
    width: "100%",
    flex: 1,
    minHeight: 0,
    borderRadius: 12,
    overflow: "hidden",
    border: "1.5px solid #D8E0D2",
    background: "#dfe6da",
    // Leafletは内部でz-index 400〜800を使うため、そのままだと下のタブバーを覆ってしまう。
    // ここで独立した重なり階層(スタッキングコンテキスト)を作り、地図の中に閉じ込める。
    position: "relative",
    zIndex: 0,
    isolation: "isolate"
  },
  drawInfo: {
    marginTop: 8,
    padding: "10px 14px",
    background: "#FBEEEB",
    border: "1.5px solid #E8C4BB",
    borderRadius: 9,
    fontSize: 15,
    color: "#8a3f2c",
    fontWeight: 600
  },
  zoneToggle: {
    flex: 1,
    minWidth: 0,
    textAlign: "left",
    background: "transparent",
    border: "none",
    padding: 0,
    font: "inherit",
    color: "inherit",
    cursor: "pointer"
  },
  zoneEye: {
    flexShrink: 0,
    background: "#fff",
    border: "1px solid #d7dee7",
    borderRadius: 7,
    padding: "3px 9px",
    fontSize: 12,
    color: "#5a6b7d",
    cursor: "pointer"
  },
  zoneHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 14,
    marginBottom: 2,
    padding: "6px 10px",
    background: "#EEF3F8",
    borderRadius: 8,
    fontSize: 13,
    fontWeight: 700,
    color: "#41576e"
  },
  zoneCount: {
    fontSize: 12,
    fontWeight: 600,
    color: "#7a8ca0"
  },
  drawWarn: {
    marginTop: 8,
    padding: "10px 14px",
    background: "#FFF3CD",
    border: "1.5px solid #E0A800",
    borderRadius: 9,
    fontSize: 14,
    lineHeight: 1.5,
    color: "#7a5200",
    fontWeight: 600
  },
  naviBtn: {
    display: "inline-flex",
    alignItems: "center",
    padding: "9px 14px",
    fontSize: 14,
    fontWeight: 800,
    color: "#fff",
    background: "#3B7EA1",
    borderRadius: 9,
    textDecoration: "none",
    whiteSpace: "nowrap"
  },
  applyChemBtn: {
    display: "block",
    width: "100%",
    textAlign: "left",
    padding: "13px 16px",
    fontSize: 15,
    fontWeight: 700,
    color: "#1C2B21",
    background: "#F7F9F5",
    border: "1.5px solid #D8E0D2",
    borderRadius: 10,
    cursor: "pointer"
  },
  workMeta: {
    fontSize: 16,
    fontWeight: 800,
    color: "#3a4a40",
    marginTop: 4,
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: 6
  },
  workMetaUnit: {
    fontSize: 12.5,
    fontWeight: 700,
    marginLeft: 1
  },
  workMetaSep: {
    color: "#66756a",
    fontWeight: 700
  },
  tankOverWarn: {
    fontSize: 13,
    fontWeight: 800,
    color: "#B03A2E"
  },
  tankBand: {
    margin: "10px 0",
    padding: "9px 12px",
    fontSize: 14,
    fontWeight: 800,
    color: "#8a5a12",
    background: "#FFF6E3",
    border: "1.5px dashed #E0BE79",
    borderRadius: 10,
    textAlign: "center"
  },
  dragHandle: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 48,
    height: 48,
    fontSize: 22,
    color: "#8a978e",
    cursor: "grab",
    touchAction: "none",
    userSelect: "none",
    WebkitUserSelect: "none",
    WebkitTouchCallout: "none",
    borderRadius: 8,
    background: "#EDF1EA"
  },
};
ReactDOM.createRoot(document.getElementById("root")).render(/*#__PURE__*/React.createElement(App, null));
