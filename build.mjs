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
import { DEMO_EFFORTS, DEMO_MODELS, makeDemo, renderHud, SCENARIOS } from "./src/sim.js";
import { DEFAULT_MODE, DEFAULT_SKIN, MODES, ROOT_SKIN, skins as pageSkins } from "./src/skins.js";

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
const maxSimWidth = Math.max(240, columns ?? 240);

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

// ---------- the page's own looks (页面风格) ----------

// src/skins.js lists the skins. One, ROOT_SKIN, is the page as src/builder.css draws it (the tokens in its :root
// block); every other one is src/skins/<id>.css, which gives those tokens other values under html[data-skin="<id>"] and goes
// into the page's stylesheet after builder.css, in the list's order. A skin restyles the page around the HUD and
// never the HUD, and all of them share one <style>, so a file that reaches past its own skin, or leaves a comment,
// string, bracket or block open and so swallows whatever follows it, stops the build. test/invariants.test.mjs holds
// every skin to all of its rules; the build holds it to those a glance at the text shows.

/**
 * The outline of a stylesheet: every rule with what stands before its { and the @media / @supports around it, every
 * statement that ends in ;, and the declarations of each style rule, read the way a browser reads them (comments
 * dropped, strings and url() kept whole, ( ) and [ ] kept together), with what is wrong with the text itself.
 */
function cssOutline(text) {
  const problems = [];
  const rules = [];
  const breaks = [...text.matchAll(/\n/g)].map((match) => match.index);
  const lineOf = (index) => breaks.filter((position) => position < index).length + 1;
  const urlOpen = /url\(\s*(?=[^\s"')])/iy;
  let at = 0;
  // Reads up to the first of `stops` outside comments, strings, url(), ( ) and [ ]; comments come back as a space.
  function scan(stops) {
    let out = "";
    let first = -1;
    let depth = 0;
    const keep = (end) => {
      if (first < 0 && /\S/.test(text.slice(at, end))) first = at;
      out += text.slice(at, end);
      at = end;
    };
    while (at < text.length) {
      const char = text[at];
      urlOpen.lastIndex = at;
      if (char === "/" && text[at + 1] === "*") {
        const end = text.indexOf("*/", at + 2);
        if (end < 0) {
          problems.push(`line ${lineOf(at)}: a comment that is never closed`);
          at = text.length;
          break;
        }
        out += " ";
        at = end + 2;
      } else if (char === '"' || char === "'") {
        let end = at + 1;
        while (end < text.length && text[end] !== char && text[end] !== "\n") end += text[end] === "\\" ? 2 : 1;
        if (text[end] !== char) problems.push(`line ${lineOf(at)}: a string that is never closed`);
        keep(Math.min(end + 1, text.length));
      } else if (!/[\w-]/.test(text[at - 1] ?? "") && urlOpen.test(text)) {
        const end = text.indexOf(")", at);
        if (end < 0) problems.push(`line ${lineOf(at)}: a url( that is never closed`);
        keep(end < 0 ? text.length : end + 1);
      } else if (depth === 0 && stops.includes(char)) {
        return { text: out, stop: char, line: lineOf(first < 0 ? at : first) };
      } else {
        if (char === "(" || char === "[") depth += 1;
        else if ((char === ")" || char === "]") && depth > 0) depth -= 1;
        keep(at + 1);
      }
    }
    if (depth > 0) problems.push(`line ${lineOf(first < 0 ? at : first)}: a ( or [ that is never closed`);
    return { text: out, stop: "", line: lineOf(first < 0 ? at : first) };
  }
  // Skips the rest of a block whose { has just been read, returning its comment-stripped body.
  function skip(line) {
    let body = "";
    for (let depth = 1; depth > 0;) {
      const piece = scan("{}");
      body += piece.text;
      if (piece.stop === "") {
        problems.push(`line ${line}: a block that is never closed`);
        return body;
      }
      at += 1;
      depth += piece.stop === "{" ? 1 : -1;
    }
    return body;
  }
  // The declarations of a style rule whose { has just been read, up to its }.
  function declarations(line) {
    const found = [];
    for (;;) {
      const piece = scan("{};");
      const words = piece.text.replace(/\s+/g, " ").trim();
      if (piece.stop === "{") {
        problems.push(`line ${piece.line}: a rule nested inside another rule ("${words}")`);
        at += 1;
        skip(piece.line);
        continue;
      }
      if (words !== "") {
        const colon = words.indexOf(":");
        if (colon <= 0) problems.push(`line ${piece.line}: "${words}" is not a declaration`);
        else found.push({ name: words.slice(0, colon).trim(), value: words.slice(colon + 1).trim(), line: piece.line });
      }
      if (piece.stop === "") {
        problems.push(`line ${line}: a rule that is never closed`);
        return found;
      }
      at += 1;
      if (piece.stop === "}") return found;
    }
  }
  // The rules of the sheet, or of an @media / @supports block, up to its } or the end.
  function list(within) {
    for (;;) {
      const piece = scan("{};");
      const prelude = piece.text.replace(/\s+/g, " ").trim();
      if (piece.stop === "") {
        if (prelude !== "") problems.push(`line ${piece.line}: "${prelude}" ends the file with no { } after it`);
        if (within.length > 0) problems.push(`the block of ${within.at(-1)} is never closed`);
        return;
      }
      at += 1;
      if (piece.stop === "}") {
        if (prelude !== "") problems.push(`line ${piece.line}: "${prelude}" stands before a } with no { of its own`);
        if (within.length > 0) return;
        problems.push(`line ${piece.line}: a } that closes nothing`);
      } else if (piece.stop === ";") {
        if (prelude !== "") rules.push({ kind: "statement", prelude, within, line: piece.line });
      } else if (/^@(?:media|supports)\b/i.test(prelude)) {
        list([...within, prelude]);
      } else if (/^@keyframes\b/i.test(prelude)) {
        rules.push({ kind: "keyframes", prelude, within, line: piece.line, body: skip(piece.line) });
      } else if (prelude.startsWith("@")) {
        rules.push({ kind: "at-rule", prelude, within, line: piece.line });
        skip(piece.line);
      } else {
        rules.push({ kind: "rule", prelude, within, line: piece.line, declarations: declarations(piece.line) });
      }
    }
  }
  list([]);
  return { rules, problems };
}

/** A selector list split at its own commas, not at those inside ( ), [ ] or a string. */
function selectorsOf(prelude) {
  const found = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let index = 0; index < prelude.length; index += 1) {
    const char = prelude[index];
    if (quote) {
      if (char === "\\") index += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === "," && depth === 0) {
      found.push(prelude.slice(start, index).trim());
      start = index + 1;
    }
  }
  found.push(prelude.slice(start).trim());
  return found;
}

/** What a value would load: the target of each url(), and each string inside an image-set() or src(). */
function loads(value) {
  const found = [...value.matchAll(/(?<![\w-])url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)"']*))/gi)].map((match) => match[1] ?? match[2] ?? match[3]);
  for (const call of value.matchAll(/(?<![\w-])(?:-webkit-)?(?:image-set|src)\(/gi)) {
    let end = call.index + call[0].length;
    for (let depth = 1; end < value.length && depth > 0; end += 1) depth += value[end] === "(" ? 1 : value[end] === ")" ? -1 : 0;
    for (const string of value.slice(call.index + call[0].length, end).matchAll(/"([^"]*)"|'([^']*)'/g)) found.push(string[1] ?? string[2]);
  }
  return found;
}

/** What keeps src/skins/<id>.css from going into the page as it is; none when it may. */
function skinProblems(id, text) {
  const head = `html[data-skin="${id}"]`;
  const { rules, problems } = cssOutline(text);
  // The page's stylesheet is the raw text of a <style> element, which the first </style anywhere ends, comments too.
  if (/<\/style/i.test(text)) problems.push("it holds </style, which would end the page's <style> element there");
  for (const rule of rules) {
    const where = `line ${rule.line}`;
    if (rule.kind === "statement") {
      problems.push(/^@import\b/i.test(rule.prelude) ? `${where}: @import, which would load a stylesheet from elsewhere` : `${where}: "${rule.prelude}" is not a rule; a skin holds rules only, inside @media and @supports at most`);
      continue;
    }
    if (rule.kind === "keyframes") {
      const kf = /^@keyframes\s+([a-z][a-z0-9-]*)$/i.exec(rule.prelude);
      if (!kf || !kf[1].startsWith(`${id}-`)) {
        problems.push(`${where}: "${rule.prelude}" must be named @keyframes ${id}-<name> so it cannot collide with other skins`);
      }
      for (const target of loads(rule.body)) {
        if (!/^data:/i.test(target.trim())) problems.push(`${where}: ${rule.prelude} loads ${JSON.stringify(target.length > 80 ? `${target.slice(0, 80)}…` : target)}; a skin loads nothing but a small data: image`);
      }
      continue;
    }
    if (rule.kind === "at-rule") {
      problems.push(`${where}: ${rule.prelude.split(/[\s({]/)[0]} is not allowed; a skin holds rules only, inside @media and @supports, or @keyframes ${id}-*`);
      continue;
    }
    const strays = selectorsOf(rule.prelude).filter((selector) => !selector.startsWith(head));
    if (strays.length > 0) problems.push(`${where}: the selector ${strays.map((selector) => `"${selector}"`).join(", ")}${rule.within.length > 0 ? ` (inside ${rule.within.join(" and ")})` : ""} does not start with ${head}, so it would reach beyond this skin`);
    for (const { name, value, line } of rule.declarations) {
      if (name.startsWith("--t-")) problems.push(`line ${line}: it sets ${name}, one of the terminal's colours, which belong to the HUD`);
      if (/!\s*important/i.test(value)) problems.push(`line ${line}: ${name} is !important`);
      for (const target of loads(value)) {
        if (!/^data:/i.test(target.trim())) problems.push(`line ${line}: ${name} loads ${JSON.stringify(target.length > 80 ? `${target.slice(0, 80)}…` : target)}; a skin loads nothing but a small data: image`);
      }
    }
  }
  return problems;
}

const skinIds = Array.isArray(pageSkins) ? pageSkins.map((skin) => skin?.id) : [];
const badIds = skinIds.filter((id, index) => typeof id !== "string" || !/^[a-z]+$/.test(id) || skinIds.indexOf(id) !== index);
if (skinIds.length === 0 || badIds.length > 0) fail(`src/skins.js must list the skins, each with an id of lowercase letters that no other skin has${badIds.length > 0 ? `; these are not: ${badIds.map((id) => JSON.stringify(id)).join(", ")}` : ""}`);
if (!skinIds.includes(DEFAULT_SKIN)) fail(`DEFAULT_SKIN in src/skins.js is ${JSON.stringify(DEFAULT_SKIN)}, which its list of skins does not name`);
if (!skinIds.includes(ROOT_SKIN)) fail(`ROOT_SKIN in src/skins.js is ${JSON.stringify(ROOT_SKIN)}, which its list of skins does not name`);
const nameless = pageSkins.filter((skin) => typeof skin.name !== "string" || skin.name.trim() === "").map((skin) => skin.id);
if (nameless.length > 0) fail(`these skins in src/skins.js have no name to show in the page's list: ${nameless.join(", ")}`);
const skinDir = path.join(HERE, "src", "skins");
const skinFiles = skinIds.filter((id) => id !== ROOT_SKIN).map((id) => ({ id, name: `${id}.css`, file: path.join(skinDir, `${id}.css`) }));
const skinTrouble = [];
// Hidden files (.DS_Store, an editor's swap file) are no skins, and the build never reads them.
const strayFiles = (fs.existsSync(skinDir) ? fs.readdirSync(skinDir) : []).filter((name) => !name.startsWith(".") && !skinFiles.some((skin) => skin.name === name));
for (const name of strayFiles) {
  skinTrouble.push(`src/skins/${name} is no skin in src/skins.js${name === `${ROOT_SKIN}.css` ? ` (${ROOT_SKIN} is the :root block of src/builder.css and has no file)` : ""}: list the skin in src/skins.js, or remove the file`);
}
const skinSheets = [];
for (const { id, name, file } of skinFiles) {
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
    skinTrouble.push(`src/skins.js lists the skin ${id}, but there is no src/skins/${name}`);
    continue;
  }
  const text = fs.readFileSync(file, "utf8");
  for (const problem of skinProblems(id, text)) skinTrouble.push(`src/skins/${name}, ${problem}`);
  skinSheets.push({ id, name, text });
}
if (skinTrouble.length > 0) fail(`the page's skins break their rules (see Page Skins in README.md):\n  ${skinTrouble.join("\n  ")}`);

// The script that picks the look before the page is drawn reads the skin saved with the view, from the very
// localStorage entry src/app.js keeps its work in.
const storeKey = /^const STORE = ("[^"\\\n]+");/m.exec(fs.readFileSync(path.join(HERE, "src", "app.js"), "utf8"))?.[1];
if (!storeKey) fail('src/app.js no longer declares its storage entry as const STORE = "<name>"; the script that picks the page\'s look before it is drawn must read the same entry');

// ---------- the page ----------

const css = [
  fs.readFileSync(path.join(HERE, "src", "builder.css"), "utf8"),
  ...skinSheets.map(({ id, name, text }) => `/* ---- 页面风格 ${id}: src/skins/${name} ---- */\n${text}`)
].join("\n");
// Data inside a <script> must not be able to close the script or start a comment, whatever text upstream ships;
// U+2028 and U+2029 end a line in older script parsers.
const inline = (value) => JSON.stringify(value)
  .replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")
  .replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const boot = { base, rawConfig, allKeys, schema, columns, version, upstream: upstreamInfo, hosted, builtAt, upstreamRepo: UPSTREAM_REPO };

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

// Picks the page's look and colour mode before anything of it is drawn: ?skin= / ?mode= for this visit; else saved
// view.skin / view.mode; else DEFAULT_SKIN and the OS colour scheme.
const skinScript = `(() => {
  const skins = ${inline(skinIds)};
  const modes = ${inline(MODES)};
  let skin = null;
  let mode = null;
  try {
    const params = new URLSearchParams(location.search);
    skin = params.get("skin");
    mode = params.get("mode");
    const savedView = JSON.parse(localStorage.getItem(${inline(JSON.parse(storeKey))}) || "null")?.view;
    if (!skins.includes(skin)) skin = savedView?.skin;
    if (!modes.includes(mode)) mode = savedView?.mode;
  } catch {
    // Storage can be unavailable (some browsers keep it from local files), or hold what is not JSON: follow system/default.
  }
  const dark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.skin = skins.includes(skin) ? skin : ${inline(DEFAULT_SKIN)};
  document.documentElement.dataset.mode = modes.includes(mode) ? mode : (dark ? "dark" : ${inline(DEFAULT_MODE)});
})();`;

const html = `<!doctype html>
<html lang="zh-CN" data-skin="${DEFAULT_SKIN}" data-mode="${DEFAULT_MODE}">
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
<script id="skin-pick">
${skinScript}
</script>
<script type="importmap">
${inline({ imports: { ...shimModules, ...hudModules, ...appModules } })}
</script>
</head>
<body data-term="dark">
<div class="app">
<p class="boot-fail" id="boot-fail" hidden>这个浏览器没能运行页面里内置的渲染代码，所以下面是空的。请换用 Chrome 打开这个${hosted ? "页面" : "文件"}。<span id="boot-why"></span></p>
<header class="top">
<h1 id="page-heading">搭一条你的 HUD</h1>
<div class="top-tools">
<label class="ctl skin-ctl"><span id="skin-label">页面风格</span><select id="skin">${pageSkins.map((skin) => `<option value="${skin.id}">${escapeHtml(skin.name)}</option>`).join("")}</select></label>
<button type="button" class="plain-btn mode-btn" id="mode-toggle">☾ 深色</button>
<span class="seg lang-seg" id="ui-lang" role="group" aria-label="界面语言"><button type="button" data-lang="zh" aria-pressed="true">中文</button><button type="button" data-lang="en" aria-pressed="false">EN</button></span>
</div>
</header>
<script>
// The controls show the look and mode picked in <head> from the first paint; src/app.js takes them over when it starts.
document.getElementById("skin").value = document.documentElement.dataset.skin;
if (document.documentElement.dataset.mode === "dark") document.getElementById("mode-toggle").textContent = "☀ 浅色";
</script>
<div class="intro-bar">
<p class="lede" id="page-lede">点标签加入 HUD，选中后在右侧微调，排版区调整行列，底部复制或下载配置。由 claude-hud ${escapeHtml(version)} 真实渲染器实时预览。</p>
<div class="tune-actions">
<button type="button" class="plain-btn" id="start-current">${hosted ? "从插件默认设置开始" : "载入我现在的设置"}</button>
<button type="button" class="plain-btn" id="start-empty">清空重来</button>
<button type="button" class="plain-btn" id="import-open" aria-expanded="false" aria-controls="import">导入我的 config.json</button>
</div>
</div>
${hosted ? '<p class="hosted-note" id="hosted-note">这是放在网上的版本，读不到你电脑上的 HUD 设置，所以拿插件的默认设置当「现在」。想从你自己的设置改起，点「导入我的 config.json」，选择本地文件或粘贴内容。</p>\n' : ""}<section class="import" id="import" aria-label="导入 config.json" hidden>
<label class="import-title" id="import-title" for="import-text">导入你的 config.json</label>
<p class="hint" id="import-hint">文件通常在 ~/.claude/plugins/claude-hud/config.json。仅在浏览器本地解析，不会上传到任何地方；未知键和本地路径字段会被自动过滤。</p>
<div class="import-grid">
<div class="import-left">
<div class="import-drop" id="import-drop">
<button type="button" class="plain-btn" id="import-pick">选择本地 config.json 文件</button>
<input type="file" id="import-file" accept=".json,application/json" hidden>
<span class="hint" id="import-drop-hint">或将文件拖到这里，也可直接粘贴 JSON 内容：</span>
</div>
<div class="import-actions">
<button type="button" class="plain-btn" id="import-apply">用这份设置</button>
<button type="button" class="plain-btn" id="import-clear" hidden>${hosted ? "换回插件默认设置" : "换回原来的设置"}</button>
</div>
<div class="import-status" id="import-status" role="status"></div>
</div>
<textarea id="import-text" rows="7" spellcheck="false" autocomplete="off" placeholder='{ "lineLayout": "expanded", "display": { "showTools": true } }'></textarea>
</div>
</section>

<section class="stage" id="stage" aria-label="HUD 预览">
<div class="stage-bar">
<span class="ctl stage-slider"><label id="sim-ctx-label" for="sim-ctx">上下文</label><input type="range" id="sim-ctx" min="0" max="100" step="1" value="45"><output id="sim-ctx-val" for="sim-ctx">45%</output></span>
<span class="ctl stage-slider"><label id="sim-u5-label" for="sim-u5">5h 用量</label><input type="range" id="sim-u5" min="0" max="100" step="1" value="34"><output id="sim-u5-val" for="sim-u5">34%</output></span>
<span class="ctl stage-slider"><label id="sim-width-label" for="sim-width">终端宽度</label><input type="range" id="sim-width" min="50" max="${maxSimWidth}" step="1" value="140"><output id="sim-width-val" for="sim-width">140 列</output></span>
<span class="ctl"><span id="theme-label">终端底色</span><span class="seg" id="term-theme"><button type="button" data-theme="dark">深色</button><button type="button" data-theme="light">浅色</button></span></span>
<span class="ctl stage-more"><button type="button" class="plain-btn sim-toggle" id="sim-toggle" aria-expanded="false" aria-controls="sim-panel">更多参数 ▾</button><button type="button" class="plain-btn sim-reset" id="sim-reset" disabled>重置</button></span>
</div>
<div class="sim-panel" id="sim-panel" role="region" aria-label="更多模拟会话参数" hidden>
<div class="sim-grid">
<div class="sim-field"><span class="sim-lbl"><label id="sim-u7-label" for="sim-u7">7 天用量</label><output id="sim-u7-val" for="sim-u7">62%</output></span><input type="range" id="sim-u7" min="0" max="100" step="1" value="62"></div>
<div class="sim-field"><span class="sim-lbl"><label id="sim-elapsed-label" for="sim-elapsed">5h 已过时间</label><output id="sim-elapsed-val" for="sim-elapsed">2h 50m</output></span><input type="range" id="sim-elapsed" min="0" max="295" step="5" value="170"></div>
<div class="sim-field"><span class="sim-lbl"><label id="sim-cache-label" for="sim-cache">缓存命中</label><output id="sim-cache-val" for="sim-cache">93%</output></span><input type="range" id="sim-cache" min="0" max="100" step="1" value="93"></div>
<div class="sim-field"><span class="sim-lbl"><label id="sim-mem-label" for="sim-mem">内存占用</label><output id="sim-mem-val" for="sim-mem">67%</output></span><input type="range" id="sim-mem" min="0" max="100" step="1" value="67"></div>
<div class="sim-field"><span class="sim-lbl"><label id="sim-ahead-label" for="sim-ahead">领先 ↑</label><output id="sim-ahead-val" for="sim-ahead">3</output></span><input type="range" id="sim-ahead" min="0" max="20" step="1" value="3"></div>
<div class="sim-field"><span class="sim-lbl"><label id="sim-behind-label" for="sim-behind">落后 ↓</label><output id="sim-behind-val" for="sim-behind">1</output></span><input type="range" id="sim-behind" min="0" max="20" step="1" value="1"></div>
<div class="sim-field"><span class="sim-lbl"><label id="sim-comp-label" for="sim-comp">压缩次数</label><output id="sim-comp-val" for="sim-comp">2</output></span><input type="range" id="sim-comp" min="0" max="10" step="1" value="2"></div>
<div class="sim-field"><span class="sim-lbl"><label id="sim-agents-label" for="sim-agents">运行中子代理</label><output id="sim-agents-val" for="sim-agents">1</output></span><input type="range" id="sim-agents" min="0" max="5" step="1" value="1"></div>
<div class="sim-field"><span class="sim-lbl"><label id="sim-wf-label" for="sim-wf">运行中工作流</label><output id="sim-wf-val" for="sim-wf">1</output></span><input type="range" id="sim-wf" min="0" max="5" step="1" value="1"></div>
</div>
<div class="sim-toggles">
<label class="sim-inline"><span id="sim-model-label">模拟模型</span><select id="sim-model">${DEMO_MODELS.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("")}</select></label>
<label class="sim-inline"><span id="sim-effort-label">推理强度</span><select id="sim-effort">${DEMO_EFFORTS.map((e) => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("")}</select></label>
<label class="sim-inline sim-branch"><span id="sim-branch-label">分支</span><input type="text" id="sim-branch" list="sim-branches" value="feat/login" maxlength="60" autocomplete="off" spellcheck="false"><datalist id="sim-branches"><option value="feat/login"><option value="main"><option value="master"><option value="release/v2"></datalist></label>
<label class="sim-inline"><span id="sim-vcs-label">版本库</span><select id="sim-vcs"><option value="git">Git</option><option value="jj">jj</option></select></label>
<label class="check"><input type="checkbox" id="sim-worktree"><span id="sim-worktree-label">Worktree</span></label>
<label class="check"><input type="checkbox" id="sim-dirty" checked><span id="sim-dirty-label">未提交 *</span></label>
<label class="check"><input type="checkbox" id="sim-active" checked><span id="sim-active-label">活动内容（工具/待办）</span></label>
</div>
</div>
<pre class="term" id="preview" aria-live="polite"></pre>
<p class="stage-note" id="scenario-note"></p>
</section>

<div class="work">
<section id="palette">
<h2 id="palette-title">标签</h2>
<p class="hint" id="palette-hint">点一下加进 HUD。已经加进来的会高亮：再点是选中它，点 × 是拿掉。</p>
<div id="palette-body"></div>
</section>
<section id="board">
<h2 id="board-title">排版</h2>
<p class="hint" id="board-hint">点每行左侧 ↑ / ↓ 调整整行上下顺序；拖动块做行内左右互换、跨行合并或拖到行间横线拆分。主信息栏可整块移动，栏内各段也可左右互换。</p>
<div id="board-body"></div>
</section>
<aside class="right" id="detail" aria-label="选中标签的写法">
<h2 id="detail-title">选中的标签</h2>
<div id="detail-body"></div>
</aside>
</div>
<section id="whole">
<h2 id="whole-title">整体</h2>
<p class="hint" id="whole-hint">不属于某一个标签的设置：布局、语言、分隔线、宽度和颜色。</p>
<div id="whole-body"></div>
</section>
<footer class="about" id="about">${aboutHtml}</footer>
</div>

<aside class="tray" id="tray" aria-label="导出配置">
<div class="tray-panel" id="tray-panel">
<div class="tray-tabs" role="tablist">
<button type="button" role="tab" id="tab-json" data-tray-tab="json" aria-selected="true" aria-controls="tray-view-json">config.json（推荐）</button>
<button type="button" role="tab" id="tab-diff" data-tray-tab="diff" aria-selected="false" aria-controls="tray-view-diff">差量清单（贴给 /hud）</button>
</div>
<div id="tray-view-json" role="tabpanel" aria-labelledby="tab-json">
<p class="tray-hint" id="json-path-hint"></p>
<pre class="json-out" id="json-out"></pre>
</div>
<div id="tray-view-diff" role="tabpanel" aria-labelledby="tab-diff" hidden>
<ul class="picks" id="picks"></ul>
<label class="notes"><span id="notes-label">还有别的想法？写在这里，复制差量清单时会一起带上。</span>
<textarea id="notes" rows="2"></textarea></label>
</div>
</div>
<div class="tray-bar">
<button type="button" class="tray-count" id="tray-toggle" aria-expanded="false" aria-controls="tray-panel"><span id="tray-label"></span></button>
<span class="spacer"></span>
<button type="button" id="download-json">下载 config.json</button>
<button type="button" class="primary" id="copy">复制 config.json</button>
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
console.log(`config keys: ${allKeys.length}; tags: ${catalog.tags.length}; unsorted keys: ${catalog.unsorted.length}; catalog notes: ${noteKinds.join(", ") || "none"}`);
console.log(`page skins: ${skinIds.length} (${ROOT_SKIN} from src/builder.css${skinSheets.length > 0 ? `; ${skinSheets.map(({ id }) => id).join(", ")} from src/skins/` : ""}); each supports light and dark modes (default: ${DEFAULT_SKIN}, mode follows OS)`);
if (!hosted) console.log(`terminal columns from the last real render: ${columns ?? "unknown"}`);
// The page starts from config.json alone. Keys set in claude-hud.json win over it in the real HUD.
if (!hosted && configArg === undefined && fs.existsSync(overridePath())) {
  console.log(`note: ${overridePath()} exists. claude-hud lets its keys win over config.json, and this page does not read it, so "现在" can differ from your HUD for those keys`);
}
