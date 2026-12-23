// アプリに同梱する astryx.bundle.js と astryx.css を作る。
//
//   cd tools/astryx && npm ci && node build.mjs
//
// 部品や版を変えるときだけ使う。版を変えたら THIRD-PARTY-LICENSES.md も直すこと。
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const CORE = join(HERE, "node_modules", "@astryxdesign", "core");
const OUT = join(HERE, "out");
const read = f => readFileSync(f, "utf8");

// 明るい側の色だけを残す。light-dark(A, B) → A。
// A の中にも括弧やカンマがあるので(var(--x, #fff) など)、対応を数えて切り分ける
function lightOnly(css) {
  const KEY = "light-dark(";
  for (let at; (at = css.indexOf(KEY)) >= 0;) {
    let depth = 0, comma = -1, i = at + KEY.length;
    for (; i < css.length; i++) {
      const c = css[i];
      if (c === "(") depth++;
      else if (c === ")") { if (depth === 0) break; depth--; }
      else if (c === "," && depth === 0 && comma < 0) comma = i;
    }
    if (comma < 0 || i >= css.length) throw new Error("light-dark() を読み取れない: " + css.slice(at, at + 80));
    css = css.slice(0, at) + css.slice(at + KEY.length, comma).trim() + css.slice(i + 1);
  }
  return css;
}

// 1. テーマを CSS と JS に書き出す
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
copyFileSync(join(HERE, "agriTheme.js"), join(OUT, "agriTheme.js"));
execFileSync(join(HERE, "node_modules", ".bin", "astryx"), ["theme", "build", "out/agriTheme.js"], { cwd: HERE, stdio: "inherit" });

// 2. 部品をまとめる。target は app.js が動く範囲に合わせて低くしてある。上げると、
// 古い端末がファイル全体を読めなくなり、アプリが開かなくなる。
// 日本語の文言は、まとめた結果に出てくるものだけを入れる
const bundle = ja => build({
  absWorkingDir: HERE, entryPoints: ["entry.js"], bundle: true, minify: true, write: false,
  metafile: true, format: "iife", charset: "utf8", target: ["safari14.1", "chrome87"],
  // Object.hasOwn は Safari 15.4 以降にしか無い。無い端末でも読み込めるように補う
  banner: { js: "Object.hasOwn||(Object.hasOwn=function(o,k){return Object.prototype.hasOwnProperty.call(o,k)});" }, define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{
    name: "agri-ja", setup(b) {
      b.onResolve({ filter: /^agri:ja$/ }, () => ({ path: "ja", namespace: "agri" }));
      b.onLoad({ filter: /.*/, namespace: "agri" }, () => ({ contents: JSON.stringify(ja), loader: "json" }));
    }
  }]
}).then(r => ({ text: r.outputFiles[0].text, inputs: Object.values(r.metafile.outputs)[0].inputs }));

const all = JSON.parse(read(join(CORE, "locales", "ja-JP.json")));
const keys = new Set((await bundle({})).text.match(/@astryx\.[A-Za-z0-9.]+/g));
const ja = Object.fromEntries(Object.keys(all).filter(k => keys.has(k)).map(k => [k, { defaultMessage: all[k].defaultMessage }]));
const js = await bundle(ja);
writeFileSync(join(ROOT, "astryx.bundle.js"), js.text);

// 3. 見た目の定義。reset.css はほかのタブに効くので入れない
// (テーマにもリセットがあるが、@scope で Astryx の部品の中だけに限られている)
const noComments = s => s.replace(/\/\*[\s\S]*?\*\//g, "");
const css = lightOnly(noComments(read(join(CORE, "dist", "astryx.css")) + "\n" + read(join(OUT, "agri.css"))));
writeFileSync(join(ROOT, "astryx.css"), "/* Astryx(MIT)。tools/astryx/build.mjs で作った。直接書き換えない */\n" + css.replace(/\n\s*\n+/g, "\n").trim() + "\n");

// 4. 実際に入ったパッケージの一覧。THIRD-PARTY-LICENSES.md と見比べる
const packages = new Set(Object.entries(js.inputs).filter(([, v]) => v.bytesInOutput > 0)
  .map(([f]) => (f.split("node_modules/").pop().match(/^(@[^/]+\/)?[^/]+/) || [])[0])
  .filter(n => { try { return !!read(join(HERE, "node_modules", n, "package.json")); } catch { return false; } }));
for (const n of [...packages].sort()) {
  const j = JSON.parse(read(join(HERE, "node_modules", n, "package.json")));
  console.log(n + " " + j.version + " " + j.license);
}
console.log("文言 " + Object.keys(ja).length + " 件");
