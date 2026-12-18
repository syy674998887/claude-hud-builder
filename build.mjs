// Builds one self-contained HTML page: the claude-hud builder, with the plugin's own renderer packed inside.
// Usage:
//   node build.mjs [claude-hud-folder] [config.json] [out.html]
//   node build.mjs --plugin DIR --config FILE --out FILE
//   node build.mjs --hosted [--plugin DIR] [--out FILE] [--upstream-commit SHA] [--upstream-date ISO]
// Every argument is optional: the plugin is the one given, else $CLAUDE_HUD_DIR, else the installed one; its
// saved config is found automatically; the page is written next to this file.
// --hosted builds the public page: it starts from the plugin's defaults, reads nothing else from this machine,
// writes site/index.html by default, and puts version.json beside the page.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { configPath as findConfig, overridePath, pluginRoot as findPlugin, readConfig } from "./paths.mjs";
import { escapeHtml } from "./src/ansi.js";
import { buildCatalog, schemaFrom } from "./src/catalog.js";
import { createModel } from "./src/model.js";
import { makeDemo, renderCard, renderHud, SCENARIOS } from "./src/sim.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UPSTREAM_REPO = "https://github.com/jarrodwatts/claude-hud";
const USAGE = `usage: node build.mjs [claude-hud-folder] [config.json] [out.html]
       node build.mjs [--plugin DIR] [--config FILE] [--out FILE] [--hosted] [--upstream-commit SHA] [--upstream-date ISO]`;

function fail(message) {
  console.error(`build failed: ${message}`);
  process.exit(1);
}
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// ---------- arguments ----------

let parsed;
try {
  parsed = parseArgs({
    options: {
      plugin: { type: "string" },
      config: { type: "string" },
      out: { type: "string" },
      hosted: { type: "boolean", default: false },
      "upstream-commit": { type: "string" },
      "upstream-date": { type: "string" }
    },
    allowPositionals: true
  });
} catch (error) {
  fail(`${error.message}\n${USAGE}`);
}
const { values: flags, positionals } = parsed;
if (positionals.length > 3) fail(`too many arguments\n${USAGE}`);
// An empty argument means "not given", so `node build.mjs "" config.json` keeps finding the plugin by itself.
const given = (value) => (value === undefined || value === "" ? undefined : value);
function pick(name, index) {
  const flag = given(flags[name]);
  const positional = given(positionals[index]);
  if (flag !== undefined && positional !== undefined) fail(`the ${name} is given twice: as --${name} and as argument ${index + 1}`);
  return flag ?? positional;
}
const hosted = flags.hosted;
const pluginArg = pick("plugin", 0);
const configArg = pick("config", 1);
const outArg = pick("out", 2);
if (hosted && configArg !== undefined) fail("--hosted builds from the plugin's defaults and never reads a config file; leave the config out");

let pluginDir;
try {
  pluginDir = findPlugin(pluginArg);
} catch (error) {
  fail(error.message);
}
const srcRoot = path.join(pluginDir, "src");
const configFile = hosted ? null : findConfig(configArg);
const outFile = path.resolve(outArg ?? (hosted ? path.join(HERE, "site", "index.html") : path.join(HERE, "claude-hud-builder.html")));

// ---------- what the page needs from the plugin ----------

// src/app.js imports exactly these from the renderer; this build reads the config ones in Node as well.
// Checking them here turns a renamed export upstream into a clear build failure instead of a blank page.
const NEEDS = {
  "render/index.ts": ["renderLines"],
  "config.ts": ["configKeys", "mergeConfig", "checkValue"],
  "i18n/index.ts": ["setLanguage"],
  "stdin.ts": ["getUsageFromStdin", "isContextUnreported"]
};
const upstream = {};
const lacking = [];
for (const [file, names] of Object.entries(NEEDS)) {
  const full = path.join(srcRoot, file);
  if (!fs.existsSync(full)) {
    lacking.push(`src/${file} is missing`);
    continue;
  }
  try {
    upstream[file] = await import(pathToFileURL(full).href);
  } catch (error) {
    lacking.push(`src/${file} does not load: ${error.message}`);
    continue;
  }
  for (const name of names) if (typeof upstream[file][name] !== "function") lacking.push(`src/${file} has no ${name}()`);
}
if (lacking.length > 0) fail(`this claude-hud lacks what the page needs:\n  ${lacking.join("\n  ")}`);
const config = upstream["config.ts"];

// The option descriptions are optional: without them an option the overlay doesn't word shows only its key.
const schemaFile = path.join(srcRoot, "schema.ts");
let schemaModule = {};
let schemaTrouble = fs.existsSync(schemaFile) ? null : "there is no src/schema.ts";
if (!schemaTrouble) {
  try {
    schemaModule = await import(pathToFileURL(schemaFile).href);
    if (!schemaModule.DESCRIPTIONS) schemaTrouble = "src/schema.ts has no DESCRIPTIONS";
  } catch (error) {
    schemaTrouble = `src/schema.ts does not load (${error.message})`;
  }
}
if (schemaTrouble) console.warn(`warning: ${schemaTrouble}; options the overlay doesn't word show only their keys`);

let schema;
let catalog;
try {
  schema = schemaFrom(config, schemaModule);
  // No keys, or entries without a key name, would build a page with nothing to pick or with nameless options.
  const nameless = schema.filter((entry) => typeof entry.key !== "string" || entry.key === "").length;
  if (schema.length === 0 || nameless > 0) fail(`configKeys() in src/config.ts ${schema.length === 0 ? "lists no keys, so the page would have no options to offer" : `gives ${nameless} of ${schema.length} keys without a "key" name, so the page cannot name those options`}`);
  catalog = buildCatalog(schema);
} catch (error) {
  fail(`the option catalog does not build from this claude-hud:\n${error.stack}`);
}
const allKeys = schema.map((entry) => entry.key);
const unowned = allKeys.filter((key) => !Object.hasOwn(catalog.owner, key));
const strangers = Object.keys(catalog.owner).filter((key) => !allKeys.includes(key));
if (unowned.length > 0 || strangers.length > 0) {
  fail([
    unowned.length > 0 ? `config keys nobody owns in the catalog: ${unowned.join(", ")}` : "",
    strangers.length > 0 ? `catalog owners for keys the plugin does not have: ${strangers.join(", ")}` : ""
  ].filter(Boolean).join("\n"));
}

// ---------- the config the page starts from ----------

// The config file as written. The page settles its changes against it, because claude-hud reads some keys
// only while others are unset (an old "layout" key, say). The hosted page knows nothing of this machine.
let rawConfig = {};
if (!hosted) {
  try {
    rawConfig = readConfig(configFile);
  } catch (error) {
    fail(error.message);
  }
  // claude-hud ignores a config.json it cannot use and runs on its defaults, and `hud set` refuses to write over it.
  // Its readConfigFile (src/config.ts) opens the file without following a symbolic link (where the system can) and
  // wants at most 64 KB holding a JSON object no deeper than 8 levels, with no __proto__, prototype or constructor key.
  const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);
  const safeShape = (value, depth = 0) => depth <= 8 && (Array.isArray(value)
    ? value.every((item) => safeShape(item, depth + 1))
    : !isObject(value) || Object.entries(value).every(([key, child]) => !UNSAFE_KEYS.has(key) && safeShape(child, depth + 1)));
  const stat = fs.lstatSync(configFile, { throwIfNoEntry: false });
  // A missing config.json means the defaults, but a config named on the command line that isn't there is a typo.
  if (!stat && configArg !== undefined) fail(`${configFile} does not exist; leave the config out to use the one claude-hud reads`);
  const ignored = stat?.isSymbolicLink() && fs.constants.O_NOFOLLOW !== undefined ? "is a symbolic link"
    : stat && stat.size > 64 * 1024 ? "is larger than 64 KB"
    : !isObject(rawConfig) ? "is not a JSON object"
    : !safeShape(rawConfig) ? "nests deeper than 8 levels or uses a __proto__, prototype or constructor key"
    : null;
  if (ignored) fail(`${configFile} ${ignored}, so claude-hud ignores it; fix the file first`);
}
let base;
try {
  base = config.mergeConfig(structuredClone(rawConfig));
} catch (error) {
  fail(`claude-hud cannot read ${hosted ? "its own defaults" : configFile}: ${error.message}`);
}

// The page runs this model and this renderer on the demo session. Whatever throws here would leave it blank.
const hud = {
  renderLines: upstream["render/index.ts"].renderLines, mergeConfig: config.mergeConfig, setLanguage: upstream["i18n/index.ts"].setLanguage,
  getUsageFromStdin: upstream["stdin.ts"].getUsageFromStdin, isContextUnreported: upstream["stdin.ts"].isContextUnreported
};
try {
  const model = createModel({ base, allKeys, catalog, check: config.checkValue, rawConfig, merge: config.mergeConfig });
  const current = model.fromCurrent();
  const everything = model.empty();
  for (const tag of catalog.tags) model.addTag(everything, tag.id);
  const now = Date.now();
  const demo = makeDemo(now);
  for (const state of [current, model.empty(), everything]) {
    for (const scenario of SCENARIOS) {
      const lines = renderHud(hud, model.raw(state), { demo, patch: scenario.patch(now), width: 140, now });
      // The page draws what it gets as a list of lines; anything else breaks it at the first change.
      if (!Array.isArray(lines) || !lines.every((line) => typeof line === "string")) {
        throw new Error(`renderLines() gave no list of lines in scenario ${scenario.id} (got ${Array.isArray(lines) ? "a list holding something other than text" : typeof lines})`);
      }
    }
  }
  // "Start from my current config" must show no changes; if it does, the page misreads this config.
  const changed = model.diff(current).map(([key]) => key);
  if (changed.length > 0) console.warn(`warning: the page will list ${changed.length} changes before anything is touched: ${changed.join(", ")}`);
  // A style the renderer cannot draw only loses the picture on its card, so it is a warning, not a failure.
  for (const style of catalog.styles ?? []) {
    try {
      const lines = renderCard(hud, model.raw(model.styled(style)), { demo, now });
      if (!Array.isArray(lines) || !lines.every((line) => typeof line === "string")) throw new Error("renderLines() gave no list of lines");
    } catch (error) {
      console.warn(`warning: the style ${style.id} cannot be drawn on the demo session, so its card on the page shows no picture: ${error.message}`);
    }
  }
  // The page asks which style the HUD shows after every change; failing that only leaves every card unpressed.
  if ((catalog.styles ?? []).length > 0) {
    try {
      model.styleOf(current);
    } catch (error) {
      console.warn(`warning: the page cannot tell which style the HUD shows, so no style card will show as in use: ${error.message}`);
    }
  }
} catch (error) {
  fail(`the page's model or claude-hud's renderer fails on the demo session:\n${error.stack}`);
}

let columns = null;
if (!hosted) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(path.dirname(configFile), "heartbeat.json"), "utf8")).columns;
    if (Number.isInteger(value) && value > 0 && value <= 1000) columns = value;
  } catch {
    // No render has happened yet; the page falls back to its own widths.
  }
}
const widths = [...new Set([80, 100, 120, 140, 180, ...(columns ? [columns] : [])])].sort((a, b) => a - b);

// ---------- which claude-hud this is ----------

function pluginVersion(folder) {
  for (const file of [path.join(".claude-plugin", "plugin.json"), "package.json"]) {
    try {
      const version = JSON.parse(fs.readFileSync(path.join(folder, file), "utf8")).version;
      if (typeof version === "string" && version.trim() !== "") return version.trim();
    } catch {
      // Try the next file.
    }
  }
  return null;
}

/** A commit (the checked-out one unless named) and its date, when the folder is a git checkout of its own. */
function gitFacts(folder, ref = "HEAD") {
  const git = (...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    // A plugin copied into some other repository must not borrow that repository's commit.
    if (fs.realpathSync(git("rev-parse", "--show-toplevel")) !== fs.realpathSync(folder)) return {};
    const [commit, date] = git("log", "-1", "--format=%H%n%cI", ref, "--").split("\n");
    return { commit, date };
  } catch {
    return {};
  }
}

const isCommit = (value) => typeof value === "string" && /^[0-9a-f]{7,64}$/i.test(value);
const isDate = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));
const version = pluginVersion(pluginDir);
if (!version) fail("this claude-hud has no version in .claude-plugin/plugin.json or package.json");
if (flags["upstream-commit"] !== undefined && !isCommit(flags["upstream-commit"])) fail(`--upstream-commit must be a commit hash, not ${JSON.stringify(flags["upstream-commit"])}`);
if (flags["upstream-date"] !== undefined && !isDate(flags["upstream-date"])) fail(`--upstream-date must be an ISO date, not ${JSON.stringify(flags["upstream-date"])}`);
// What the flags leave out comes from git: the date of the commit given, or the commit checked out and its date.
const facts = flags["upstream-commit"] !== undefined && flags["upstream-date"] !== undefined ? {} : gitFacts(pluginDir, flags["upstream-commit"]);
const commit = flags["upstream-commit"] ?? (isCommit(facts.commit) ? facts.commit : null);
const date = flags["upstream-date"] ?? (isDate(facts.date) ? facts.date : null);
const upstreamInfo = { version, commit: commit && commit.toLowerCase(), date };
const builtAt = new Date().toISOString();

// ---------- pack the renderer's modules so a browser can import them ----------

const FROM = /^(\s*(?:import|export)\s+[\w$*\s{},]+?\s*from\s*)(['"])([^'"]+)\2/gm;
const SIDE_EFFECT = /^(\s*import\s*)(['"])([^'"]+)\2/gm;
const posix = path.posix;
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
let hudModules;
try {
  hudModules = packModules(
    Object.keys(NEEDS),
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
} catch (error) {
  fail(`the renderer cannot be packed for the browser: ${error.message}`);
}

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
const noShim = [...shimsUsed].filter((name) => !SHIMS[name]);
if (noShim.length > 0) fail(`the renderer imports node:${noShim.join(", node:")}, which has no browser stand-in in build.mjs`);
const shimModules = Object.fromEntries([...shimsUsed].sort().map((name) => [`shim/${name}`, dataUrl(SHIMS[name])]));

// ---------- the page ----------

const css = fs.readFileSync(path.join(HERE, "src", "builder.css"), "utf8");
// Data inside a <script> must not be able to close the script or start a comment, whatever text upstream ships;
// U+2028 and U+2029 end a line in older script parsers.
const inline = (value) => JSON.stringify(value)
  .replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")
  .replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const boot = { base, rawConfig, allKeys, schema, columns, version, upstream: upstreamInfo, hosted, builtAt };

const shortCommit = upstreamInfo.commit ? upstreamInfo.commit.slice(0, 7) : null;
const upstreamDay = upstreamInfo.date ? new Date(upstreamInfo.date).toISOString().slice(0, 10) : null;
const versionNote = [
  shortCommit ? `<a href="${UPSTREAM_REPO}/commit/${upstreamInfo.commit}">${shortCommit}</a>` : "",
  upstreamDay ?? ""
].filter(Boolean).join("，");
const aboutHtml = [
  `预览用的是 claude-hud ${escapeHtml(version)}${versionNote ? `（${versionNote}）` : ""}`,
  `页面生成于 ${builtAt.slice(0, 16).replace("T", " ")} UTC`,
  `<a href="${UPSTREAM_REPO}">claude-hud 的源代码</a>`
].join('<span class="sep">·</span>');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>搭一条你的 HUD</title>
<link rel="icon" href="data:,">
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
window.HUD_BUILDER = ${inline(boot)};
</script>
<script type="importmap">
${inline({ imports: { ...shimModules, ...hudModules, ...appModules } })}
</script>
</head>
<body data-term="dark" data-tune="closed">
<div class="app">
<p class="boot-fail" id="boot-fail" hidden>这个浏览器没能运行页面里内置的渲染代码，所以下面是空的。请换用 Chrome 打开这个${hosted ? "页面" : "文件"}。<span id="boot-why"></span></p>
<header class="top">
<h1>搭一条你的 HUD</h1>
</header>
<p class="lede">${(catalog.styles ?? []).length > 0 ? "挑一套喜欢的样式" : "把想看的东西加进来"}，复制，贴进 Claude Code 就能用。预览由 claude-hud ${escapeHtml(version)} 自己的渲染代码画出，会话内容是虚构的示例。</p>

<section class="stage" id="stage" aria-label="HUD 预览">
<div class="stage-bar">
<span class="ctl">示例状态<span class="seg" id="scenarios"></span></span>
<label class="ctl">终端宽度<select id="width">${widths.map((width) => `<option value="${width}">${width} 列${width === columns ? "（你的终端）" : ""}</option>`).join("")}</select></label>
<span class="ctl">终端底色<span class="seg" id="term-theme"><button type="button" data-theme="dark">深色</button><button type="button" data-theme="light">浅色</button></span></span>
</div>
<pre class="term" id="preview" aria-live="polite"></pre>
<p class="stage-note" id="scenario-note"></p>
</section>

<section class="step" id="styles">
<h2><span class="step-n">1</span>选一套样式</h2>
<p class="hint">点一下，上面的预览就换成这一套。每张小图都是 claude-hud 自己画的。配色是照深色终端调的，浅色终端上有几套会偏淡，可以把上面的终端底色换成浅色先看看。</p>
<div id="styles-body"></div>
</section>

<section class="step" id="use">
<h2><span class="step-n">2</span>复制，贴进 Claude Code</h2>
<div class="use-copy">
<button type="button" class="primary-btn" id="copy-main">复制这套设置</button>
<span class="use-count" id="use-count"></span>
</div>
<ol class="how">
<li>点「复制这套设置」。</li>
<li>在 Claude Code 里输入 <code>/hud</code>，后面贴上复制的内容，回车。</li>
<li>Claude 会先给你看预览，等你同意再保存。想退回去，再输入 <code>/hud</code>，让它撤销刚才的改动。</li>
</ol>
<p class="hint" id="use-note"></p>
</section>

<details class="step" id="tune">
<summary><span class="step-t">想再改改？自己调整</span><span class="hint">加减内容、换位置、换颜色。不改也可以。</span></summary>
<div class="tune-actions">
<button type="button" class="plain-btn" id="start-current">${hosted ? "从插件默认设置开始" : "载入我现在的设置"}</button>
<button type="button" class="plain-btn" id="start-empty">清空重来</button>
<button type="button" class="plain-btn" id="import-open" aria-expanded="false" aria-controls="import">贴入我的 config.json</button>
</div>
${hosted ? '<p class="hosted-note" id="hosted-note">这是放在网上的版本，读不到你电脑上的 HUD 设置，所以拿插件的默认设置当「现在」。想从你自己的设置改起，点「贴入我的 config.json」，把文件内容贴进来。</p>\n' : ""}<section class="import" id="import" aria-label="贴入 config.json" hidden>
<label class="import-title" for="import-text">config.json 的内容</label>
<p class="hint">文件通常在 ~/.claude/plugins/claude-hud/config.json。贴进来的内容只留在这个浏览器里，不会上传到任何地方。</p>
<textarea id="import-text" rows="7" spellcheck="false" autocomplete="off" placeholder='{ "lineLayout": "expanded", "display": { "showTools": true } }'></textarea>
<div class="import-actions">
<button type="button" class="plain-btn" id="import-apply">用这份设置</button>
<button type="button" class="plain-btn" id="import-clear" hidden>${hosted ? "换回插件默认设置" : "换回原来的设置"}</button>
</div>
<div class="import-status" id="import-status" role="status"></div>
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
</details>
<footer class="about" id="about">${aboutHtml}</footer>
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

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, html);
console.log(`wrote ${outFile} (${(html.length / 1024).toFixed(0)} KB)${hosted ? ", hosted: starts from the plugin's defaults" : ""}`);
if (hosted) {
  const versionFile = path.join(path.dirname(outFile), "version.json");
  fs.writeFileSync(versionFile, `${JSON.stringify({ claudeHud: upstreamInfo, builtAt }, null, 2)}\n`);
  console.log(`wrote ${versionFile}`);
}
console.log(`claude-hud ${version}${upstreamInfo.commit ? ` at ${upstreamInfo.commit.slice(0, 12)}` : ""}${upstreamInfo.date ? ` (${upstreamInfo.date})` : ""}`);
console.log(`renderer modules packed: ${Object.keys(hudModules).length}; page modules: ${Object.keys(appModules).length}; stand-ins: ${Object.keys(shimModules).join(", ")}`);
const noteKinds = Object.entries(Object.groupBy(catalog.notes ?? [], (note) => note.kind)).map(([kind, list]) => `${kind} ${list.length}`);
console.log(`config keys: ${allKeys.length}; tags: ${catalog.tags.length}; styles: ${catalog.styles?.length ?? 0}; unsorted keys: ${catalog.unsorted.length}; catalog notes: ${noteKinds.join(", ") || "none"}`);
if (!hosted) console.log(`terminal columns from the last real render: ${columns ?? "unknown"}`);
// The page starts from config.json alone. Keys set in claude-hud.json win over it in the real HUD.
if (!hosted && configArg === undefined && fs.existsSync(overridePath())) {
  console.log(`note: ${overridePath()} exists. claude-hud lets its keys win over config.json, and this page does not read it, so "现在" can differ from your HUD for those keys`);
}
