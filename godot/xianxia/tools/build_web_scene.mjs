// 把一个网页场景（index.html + js/*.js + config.json，three.js 通过 importmap 加载）打成一个离线可用的单文件 HTML：
// three.js 与全部模块内联、config.json 内联、去掉外部字体。仙阶 App 的「导入场景」直接在内置浏览器（WebView）里运行它 —— 效果与网页版同源。
// 用法：node build_web_scene.mjs <网页场景目录> <输出 .html>
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import * as esbuild from "esbuild";

const [src, out] = process.argv.slice(2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webscene-"));
fs.cpSync(path.join(src, "js"), path.join(tmp, "js"), { recursive: true });
const app = path.join(tmp, "js", "app.js");
let code = fs.readFileSync(app, "utf8");
const n0 = code.length;
code = code.replace(/await \(await fetch\("config\.json"\)\)\.json\(\)/g, "window.__SCENE_CONFIG");
if (code.length === n0) throw new Error("app.js 里没找到 fetch(\"config.json\")");
fs.writeFileSync(app, code);
const three = path.dirname(new URL(import.meta.resolve("three")).pathname);   // node_modules/three/build
const res = await esbuild.build({
  entryPoints: [app], bundle: true, format: "iife", minify: true, write: false, target: "es2020", charset: "utf8",
  alias: { "three": path.join(three, "three.module.js") },
  plugins: [{ name: "three-addons", setup(b) { b.onResolve({ filter: /^three\/addons\// }, a => ({ path: path.join(three, "..", "examples", "jsm", a.path.slice("three/addons/".length)) })); } }],
});
let html = fs.readFileSync(path.join(src, "index.html"), "utf8");
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>\s*/, "").replace(/<script type="module" src="js\/app\.js"><\/script>\s*/, "")
  .replace(/<link rel="(preconnect|stylesheet)"[^>]*fonts\.(googleapis|gstatic)[^>]*>\s*/g, "");
const cfg = fs.readFileSync(path.join(src, "config.json"), "utf8");
const js = res.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
html = html.replace("</body>", () => `<script>window.__SCENE_CONFIG = ${cfg.trim()};</script>\n<script>${js}</script>\n</body>`);   // 用函数替换：代码里的 $& $' 不会被当成替换模式
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`[web-scene] ${out}: ${(html.length / 1024).toFixed(0)} KB`);
