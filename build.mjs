// Builds one self-contained HTML page: the claude-hud builder, with the plugin's own renderer packed inside.
// Usage: node build.mjs [claude-hud-folder] [config.json] [out.html]
// Every argument is optional: the installed plugin and its saved config are found automatically,
// and the page is written next to this file.
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { configPath as findConfig, pluginRoot as findPlugin, readConfig } from "./paths.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const pluginRoot = findPlugin(args[0]);
const configPath = findConfig(args[1]);
const outFile = args[2] || path.join(HERE, "claude-hud-builder.html");
const srcRoot = path.join(pluginRoot, "src");
const posix = path.posix;

// ---------- pack the renderer's modules so a browser can import them ----------

const FROM = /^(\s*(?:import|export)\s+[\w$*\s{},]+?\s*from\s*)(['"])([^'"]+)\2/gm;
const SIDE_EFFECT = /^(\s*import\s*)(['"])([^'"]+)\2/gm;
const dataUrl = (code) => `data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`;

function packModules(entries, prefix, readSource, resolveSpecifier) {
  const packed = new Map();
  const queue = [...entries];
  while (queue.length > 0) {
    const relative = queue.pop();
    if (packed.has(relative)) continue;
    const rewrite = (all, head, quote, specifier) => {
      const target = resolveSpecifier(relative, specifier);
      if (target.follow) queue.push(target.follow);
      return `${head}${quote}${target.name}${quote}`;
    };
    packed.set(relative, readSource(relative).replace(FROM, rewrite).replace(SIDE_EFFECT, rewrite));
  }
  return Object.fromEntries([...packed].sort().map(([relative, code]) => [`${prefix}/${relative}`, dataUrl(code)]));
}

const shimsUsed = new Set();
const hudModules = packModules(
  ["render/index.ts", "config.ts", "i18n/index.ts", "stdin.ts"],
  "hud",
  (relative) => stripTypeScriptTypes(fs.readFileSync(path.join(srcRoot, relative), "utf8")),
  (from, specifier) => {
    if (specifier.startsWith("node:")) {
      shimsUsed.add(specifier.slice(5));
      return { name: `shim/${specifier.slice(5)}` };
    }
    if (!specifier.startsWith(".")) throw new Error(`${from} imports ${specifier}, which the page cannot provide`);
    const target = posix.normalize(posix.join(posix.dirname(from), specifier));
    return { name: `hud/${target}`, follow: target };
  }
);

const appModules = packModules(
  ["app.js"],
  "app",
  (relative) => fs.readFileSync(path.join(HERE, "src", relative), "utf8"),
  (from, specifier) => {
    if (!specifier.startsWith(".")) return { name: specifier };
    const target = posix.normalize(posix.join(posix.dirname(from), specifier));
    return { name: `app/${target}`, follow: target };
  }
);

// The few Node built-ins the renderer touches. Nothing here reads a file: the page feeds the renderer directly.
const SHIMS = {
  fs: `const unavailable = () => { throw new Error("no file system in the browser"); };
export const constants = { O_RDONLY: 0, O_NOFOLLOW: 0 };
export const readFileSync = unavailable, openSync = unavailable, fstatSync = unavailable, readSync = unavailable;
export const closeSync = () => {}, existsSync = () => false;
export default { constants, readFileSync, openSync, fstatSync, readSync, closeSync, existsSync };`,
  path: `const parts = (value) => value.split("/").filter((part) => part && part !== ".");
function squash(list) {
  const out = [];
  for (const part of list) { if (part === "..") out.pop(); else out.push(part); }
  return out;
}
export const sep = "/";
export const isAbsolute = (value) => value.startsWith("/");
export function resolve(...values) {
  let joined = "";
  for (const value of values) joined = isAbsolute(value) ? value : joined + "/" + value;
  return "/" + squash(parts(joined)).join("/");
}
export function relative(from, to) {
  const a = squash(parts(resolve(from)));
  const b = squash(parts(resolve(to)));
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared += 1;
  return [...a.slice(shared).map(() => ".."), ...b.slice(shared)].join("/");
}
export const join = (...values) => squash(parts(values.join("/"))).join("/");
export const basename = (value) => parts(value).at(-1) ?? "";
export const dirname = (value) => "/" + parts(value).slice(0, -1).join("/");
export default { sep, isAbsolute, resolve, relative, join, basename, dirname };`,
  os: `export const totalmem = () => 0, freemem = () => 0, homedir = () => "/Users/you", platform = () => "darwin";
export default { totalmem, freemem, homedir, platform };`,
  url: `export const pathToFileURL = (value) => new URL("file://" + value.split("/").map(encodeURIComponent).join("/"));
export const fileURLToPath = (value) => decodeURIComponent(new URL(value).pathname);
export default { pathToFileURL, fileURLToPath };`
};
for (const name of shimsUsed) if (!SHIMS[name]) throw new Error(`no browser stand-in for node:${name}`);
const shimModules = Object.fromEntries([...shimsUsed].sort().map((name) => [`shim/${name}`, dataUrl(SHIMS[name])]));

// ---------- what the page needs to know about this machine's HUD ----------

const config = await import(pathToFileURL(path.join(srcRoot, "config.ts")).href);
const base = config.mergeConfig(readConfig(configPath));
const allKeys = config.configKeys().map((entry) => entry.key);
let columns = null;
try {
  columns = JSON.parse(fs.readFileSync(path.join(path.dirname(configPath), "heartbeat.json"), "utf8")).columns ?? null;
} catch {
  // No render has happened yet; the page falls back to its own widths.
}
const widths = [...new Set([80, 100, 120, 140, 180, ...(columns ? [columns] : [])])].sort((a, b) => a - b);
const version = JSON.parse(fs.readFileSync(path.join(pluginRoot, "package.json"), "utf8")).version;

const css = fs.readFileSync(path.join(HERE, "src", "builder.css"), "utf8");
const inline = (value) => JSON.stringify(value).replace(/</g, "\\u003c");

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>搭一条你的 HUD</title>
<style>
${css}
</style>
<script>
window.__errors = [];
addEventListener("error", (event) => window.__errors.push(String(event.message || event.error)));
addEventListener("unhandledrejection", (event) => window.__errors.push(String(event.reason?.message || event.reason)));
// The renderer was written for Node; these are the two globals it reads.
window.process = { env: {}, platform: "darwin", stdout: {}, stderr: { write() {} } };
window.Buffer = { alloc: () => new Uint8Array(0) };
window.HUD_BUILDER = ${inline({ base, allKeys, columns, version })};
</script>
<script type="importmap">
${inline({ imports: { ...shimModules, ...hudModules, ...appModules } })}
</script>
</head>
<body data-term="dark">
<div class="app">
<p class="boot-fail" id="boot-fail" hidden>这个浏览器没能运行页面里内置的渲染代码，所以下面是空的。请换用 Chrome 打开这个文件。<span id="boot-why"></span></p>
<header class="top">
<h1>搭一条你的 HUD</h1>
<div class="top-actions">
<button type="button" class="plain-btn" id="start-current">载入我现在的设置</button>
<button type="button" class="plain-btn" id="start-empty">清空重来</button>
</div>
</header>
<p class="lede">从空白开始：点标签把内容加进来，上面的 HUD 立刻跟着变；点已经加进来的标签可以换写法，位置在「排版」里拖。预览由 claude-hud ${version} 自己的渲染代码画出，会话内容是虚构的示例。</p>

<section class="stage" id="stage" aria-label="HUD 预览">
<div class="stage-bar">
<span class="ctl">示例状态<span class="seg" id="scenarios"></span></span>
<label class="ctl">终端宽度<select id="width">${widths.map((width) => `<option value="${width}">${width} 列${width === columns ? "（你的终端）" : ""}</option>`).join("")}</select></label>
<span class="ctl">终端底色<span class="seg" id="term-theme"><button type="button" data-theme="dark">深色</button><button type="button" data-theme="light">浅色</button></span></span>
</div>
<pre class="term" id="preview" aria-live="polite"></pre>
<p class="stage-note" id="scenario-note"></p>
</section>

<div class="work">
<section id="palette">
<h2>标签</h2>
<p class="hint">点一下加进 HUD。已经加进来的会变黄：再点是选中它，点 × 是拿掉。</p>
<div id="palette-body"></div>
</section>
<section id="board">
<h2>排版</h2>
<p class="hint">拖动来换位置：拖到另一块的左边或右边，是并到同一行；拖到两行之间，是单独成行。第一行里的各段也可以互相拖。</p>
<div id="board-body"></div>
</section>
<aside class="right" id="detail" aria-label="选中标签的写法">
<h2>选中的标签</h2>
<div id="detail-body"></div>
</aside>
</div>
<section id="whole">
<h2>整体</h2>
<p class="hint">不属于某一个标签的设置：布局、语言、分隔线、宽度和颜色。</p>
<div id="whole-body"></div>
</section>
</div>

<aside class="tray" id="tray" aria-label="和现在相比的改动">
<div class="tray-panel" id="tray-panel">
<ul class="picks" id="picks"></ul>
<label class="notes">还有别的想法？写在这里，会一起复制。
<textarea id="notes" rows="2"></textarea></label>
</div>
<div class="tray-bar">
<button type="button" class="tray-count" id="tray-toggle" aria-expanded="false" aria-controls="tray-panel"><span id="tray-label"></span></button>
<span class="spacer"></span>
<button type="button" class="primary" id="copy">复制选择</button>
</div>
</aside>
<script type="module">
import "app/app.js";
</script>
<script>
// If the packed renderer could not start, say so instead of leaving a blank page.
setTimeout(() => {
  if (document.documentElement.dataset.ready === "1") return;
  document.getElementById("boot-fail").hidden = false;
  document.getElementById("boot-why").textContent = window.__errors.length > 0 ? "（" + window.__errors.join("；") + "）" : "";
}, 3000);
</script>
</body>
</html>
`;

fs.writeFileSync(outFile, html);
console.log(`wrote ${outFile} (${(html.length / 1024).toFixed(0)} KB)`);
console.log(`renderer modules packed: ${Object.keys(hudModules).length}; page modules: ${Object.keys(appModules).length}; stand-ins: ${Object.keys(shimModules).join(", ")}`);
console.log(`config keys: ${allKeys.length}; terminal columns from the last real render: ${columns ?? "unknown"}`);
