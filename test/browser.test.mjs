// Drives the built page in a real browser and checks what a visitor can do with it against claude-hud itself.
//
// Nothing here quotes HUD text or names a tag or an option: what the page offers comes from its own catalog
// (window.__builder.catalog, itself checked against the catalog built here from the plugin), and every preview
// is compared with claude-hud's own renderer, run here in Node on the same config, clock, time zone and locale.
//
// Usage: node test/browser.test.mjs [claude-hud-folder]      (or set CLAUDE_HUD_DIR, which wins)
//   CHROME_PATH      the Chrome binary; empty counts as unset (test/chrome-driver.mjs says where else it looks)
//   HUD_TEST_DRIVER  the absolute path of another driver with the same openPage(); default test/chrome-driver.mjs
//   HUD_TEST_KEEP=1  keeps the temp folder with the built pages and says where it is
// It builds five pages into a temp folder: one from test/fixture-config.json, the hosted one from the plugin's
// defaults, a hosted one from a copy of the plugin that declares config keys the page has never heard of, the hosted
// one again, for a visitor's first look at its ready-made styles at a desktop and at a phone width, and once more for
// the page's own looks (页面风格), each picked from the list at both widths.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { pluginRoot as findPlugin } from "../paths.mjs";
import { stripAnsi } from "../src/ansi.js";
import { buildCatalog, holds, schemaFrom } from "../src/catalog.js";
import { createModel, getPath, setPath } from "../src/model.js";
import { CARD_COLUMNS, makeDemo, renderHud, SCENARIOS } from "../src/sim.js";
import { DEFAULT_SKIN, ROOT_SKIN, skins as pageSkins } from "../src/skins.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(HERE);
// Planted in the HUD config and terminal width of the machine that builds the hosted page; neither may reach it.
const BUILDER_MARK = `hudTestBuilderPrivate${process.pid}x${Date.now().toString(36)}`;
const BUILDER_COLUMNS = 123;

// ---------- one clock, time zone and locale for the page and for Node ----------

// The renderer prints clock times and dates, so both sides must agree on all three. The time zone is not UTC,
// so a browser that ignored it would show other times than Node does even on a UTC machine.
const NOW = Date.UTC(2026, 5, 15, 9, 30);
const TIMEZONE = "Asia/Tokyo";
const LOCALE = "en-US";
process.env.TZ = TIMEZONE;
// Node fixes its default locale at startup from LC_ALL / LANG, so a machine set to another one runs this file
// again under en_US.
if (new Intl.DateTimeFormat().resolvedOptions().locale !== LOCALE) {
  if (process.env.HUD_TEST_LOCALE_PINNED) {
    console.log(`FAIL [setup] Node runs in the locale ${new Intl.DateTimeFormat().resolvedOptions().locale} even with LC_ALL=en_US.UTF-8, so its renders cannot be compared with the page's`);
    process.exit(1);
  }
  const again = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, LC_ALL: "en_US.UTF-8", LANG: "en_US.UTF-8", HUD_TEST_LOCALE_PINNED: "1" }
  });
  process.exit(again.status ?? 1);
}

// ---------- reporting ----------

const INV = {
  setup: "0 setup",
  load: "1 page loads",
  tags: "2 every tag adds, selects and removes",
  options: "3 every option type works through its control",
  unsorted: "4 unsorted, file and new upstream keys",
  current: "5 start from current matches claude-hud",
  empty: "6 start empty",
  export: "7 export",
  import: "8 import and the hosted page",
  reload: "9 reload restores",
  dnd: "10 drag and drop",
  view: "11 width and scenarios",
  styles: "12 styles, the copy step and the folded editor",
  skins: "13 page skins"
};
const failures = new Map();
const checks = new Map();
const SHOWN_PER_INVARIANT = 12;
const DETAIL_MAX = 3000;
const J = (value) => (value === undefined ? "undefined" : JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clip = (text, max = DETAIL_MAX) => (text.length > max ? `${text.slice(0, max)}… (${text.length - max} more characters)` : text);
// Chrome names a module packed into the page by its whole data: URL, tens of kilobytes of base64, in every stack
// trace. Messages name it by its import specifier instead, so that where an error happened survives the clipping.
const moduleNames = new Map();
function readable(file, text) {
  if (typeof text !== "string" || !text.includes("data:")) return text;
  if (!moduleNames.has(file)) {
    let imports = {};
    try {
      const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(fs.readFileSync(file, "utf8"));
      imports = map ? JSON.parse(map[1]).imports ?? {} : {};
    } catch {
      // No page to read: the shortening below still applies.
    }
    moduleNames.set(file, Object.entries(imports).filter(([, url]) => typeof url === "string" && url.startsWith("data:")).sort((a, b) => b[1].length - a[1].length));
  }
  for (const [name, url] of moduleNames.get(file)) text = text.replaceAll(url, `<${name}>`);
  return text.replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]{80,}/g, (url) => `${url.slice(0, 60)}… (a data: URL of ${url.length} characters)`);
}
const isJson = (text) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};
// Workflow commands end at a newline, and their title is a property, where : and , end it too.
const escapeData = (text) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (text) => escapeData(text).replace(/:/g, "%3A").replace(/,/g, "%2C");

function fail(invariant, detail) {
  const list = failures.get(invariant) ?? [];
  list.push(detail);
  failures.set(invariant, list);
  if (list.length <= SHOWN_PER_INVARIANT) console.log(`FAIL [${invariant}] ${clip(detail)}`);
  else if (list.length === SHOWN_PER_INVARIANT + 1) console.log(`FAIL [${invariant}] (more failures of this invariant are counted, not shown)`);
}
/** Counts a check and fails it when `ok` is false; `detail` may be a function, so messages cost nothing when it passes. */
function check(invariant, ok, detail) {
  checks.set(invariant, (checks.get(invariant) ?? 0) + 1);
  if (!ok) fail(invariant, typeof detail === "function" ? detail() : detail);
  return ok;
}

let finished = false;
let lastStep = "starting";
const sessions = new Set();
async function finish() {
  if (finished) return;
  finished = true;
  for (const session of sessions) await session.page.close().catch(() => {});
  console.log("");
  for (const invariant of Object.values(INV)) {
    const failed = failures.get(invariant) ?? [];
    const count = checks.get(invariant) ?? 0;
    // An invariant nothing checked has not passed: say so instead of skipping it.
    if (failed.length === 0 && count === 0 && invariant !== INV.setup) fail(invariant, "nothing checked this invariant (an earlier failure stopped the run before it)");
  }
  let bad = 0;
  for (const invariant of Object.values(INV)) {
    const failed = failures.get(invariant) ?? [];
    const count = checks.get(invariant) ?? 0;
    if (failed.length === 0) {
      if (invariant !== INV.setup) console.log(`ok   ${invariant} (${count} checks)`);
      continue;
    }
    bad += 1;
    console.log(`FAIL ${invariant}: ${failed.length} failure${failed.length === 1 ? "" : "s"} of ${Math.max(count, failed.length)} checks`);
    if (process.env.GITHUB_ACTIONS) {
      const more = failed.length > 1 ? ` (and ${failed.length - 1} more failures of this invariant in the log)` : "";
      // scripts/checks.mjs passes on only a line of at most 1500 characters after the "::", and escaping can
      // triple a character; the cut never splits an escape.
      let data = escapeData(clip(failed[0], 900) + more);
      if (data.length > 1500) data = `${data.slice(0, 1499).replace(/%[0-9A-F]?$/, "")}…`;
      console.log(`::error title=${escapeProperty(`browser test: ${invariant}`)}::${data}`);
    }
  }
  if (process.env.HUD_TEST_KEEP) console.log(`kept the built pages in ${work}`);
  else fs.rmSync(work, { recursive: true, force: true });
  console.log(bad === 0 ? "browser test passed" : `browser test failed: ${bad} invariant${bad === 1 ? "" : "s"} broken`);
  process.exit(bad === 0 ? 0 : 1);
}

// The whole run must end well inside the ten minutes the runner allows, with a message saying where it hung.
const WATCHDOG = setTimeout(() => {
  fail(INV.setup, `the test did not finish within 8 minutes; the last step was: ${lastStep}`);
  finish();
}, 8 * 60_000);
WATCHDOG.unref();

// ---------- claude-hud in Node ----------

const work = fs.mkdtempSync(path.join(os.tmpdir(), "claude-hud-browser-test-"));
// Ctrl-C, or a runner stopping the job, must not leave the built pages behind (the Chrome driver clears its own
// on the same signals); the process then dies of the signal, as if nobody had listened.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => {
    try {
      if (!process.env.HUD_TEST_KEEP) fs.rmSync(work, { recursive: true, force: true });
    } catch {
      // Whatever cannot go now stays in the system's temp space.
    }
    process.kill(process.pid, signal);
  });
}
let pluginDir;
try {
  pluginDir = findPlugin(process.env.CLAUDE_HUD_DIR || process.argv[2]);
} catch (error) {
  fail(INV.setup, error.message);
  await finish();
}

/** One claude-hud checkout loaded in Node: the renderer the page runs, set up the way src/app.js sets it up. */
async function loadClaudeHud(folder) {
  const load = (relative) => import(pathToFileURL(path.join(folder, "src", relative)).href);
  const [render, config, i18n, stdin] = await Promise.all([load("render/index.ts"), load("config.ts"), load("i18n/index.ts"), load("stdin.ts")]);
  const schemaModule = fs.existsSync(path.join(folder, "src", "schema.ts")) ? await load("schema.ts").catch(() => ({})) : {};
  const schema = schemaFrom(config, schemaModule);
  const catalog = buildCatalog(schema);
  return {
    folder,
    config,
    schema,
    catalog,
    allKeys: schema.map((entry) => entry.key),
    hud: {
      renderLines: render.renderLines, mergeConfig: config.mergeConfig, checkValue: config.checkValue, setLanguage: i18n.setLanguage,
      getUsageFromStdin: stdin.getUsageFromStdin, isContextUnreported: stdin.isContextUnreported
    }
  };
}

/**
 * claude-hud's own render of `raw` in one scenario and width, made exactly as src/app.js makes the preview.
 * The renderer reads environment variables (one can name a cloud provider and change the model badge); the page
 * cannot know the visitor's, so both sides render with none: Node's are swapped out while the render runs, and a
 * page that hands its renderer any that change the output fails the comparison.
 */
function nodeRender(session, raw, scenarioId, width) {
  const scenario = SCENARIOS.find((entry) => entry.id === scenarioId);
  if (!scenario) throw new Error(`the page shows a scenario Node does not know: ${scenarioId}`);
  const saved = process.env;
  process.env = {};
  if (process.env === saved) throw new Error("process.env could not be swapped for an empty one, so Node would render with this machine's environment");
  try {
    return renderHud(session.node.hud, raw, { demo: makeDemo(NOW), patch: scenario.patch(NOW), width, now: NOW });
  } finally {
    process.env = saved;
  }
}

// The page's lines must equal Node's exactly, escapes and all; nothing is normalised. That includes the targets
// of OSC 8 hyperlinks, which the preview never shows: the renderer builds them with node:path and node:url, which
// the page replaces with its own small stand-ins, and stand-ins that build them differently are a page that no
// longer renders what claude-hud renders. (Both sides render the same demo with the same ?now= instant in the same
// time zone and locale, so dates, durations and number formats need no allowance either.)

/** Says where two lists of lines first differ, with escapes visible. */
function linesDiff(pageLines, nodeLines) {
  const count = Math.max(pageLines.length, nodeLines.length);
  for (let index = 0; index < count; index += 1) {
    if (pageLines[index] !== nodeLines[index]) {
      return `the page drew ${pageLines.length} lines and claude-hud ${nodeLines.length}; line ${index + 1} is ${J(pageLines[index])} on the page but ${J(nodeLines[index])} in claude-hud`;
    }
  }
  return "no difference";
}
const sameLines = (pageLines, nodeLines) => pageLines.length === nodeLines.length && pageLines.every((line, index) => line === nodeLines[index]);

/** What `hud set` does with exported key=JSON lines (as test/invariants.test.mjs has it): each value, JSON or else text, goes into the raw config. */
function applyLines(raw, lines) {
  const out = structuredClone(raw);
  for (const line of lines) {
    const at = line.indexOf("=");
    const text = line.slice(at + 1);
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      value = text;
    }
    setPath(out, line.slice(0, at).trim(), value);
  }
  return out;
}

function pluginVersion(folder) {
  for (const file of [path.join(".claude-plugin", "plugin.json"), "package.json"]) {
    try {
      const version = JSON.parse(fs.readFileSync(path.join(folder, file), "utf8")).version;
      if (typeof version === "string" && version) return version;
    } catch {
      // Try the next file.
    }
  }
  return null;
}

// ---------- building the pages ----------

function build(args, label, env = {}) {
  const result = spawnSync(process.execPath, [path.join(REPO, "build.mjs"), ...args], { encoding: "utf8", cwd: REPO, env: { ...process.env, ...env } });
  for (const line of `${result.stdout}\n${result.stderr}`.split("\n")) {
    if (/^warning:/i.test(line.trim())) console.log(`note: building ${label}: ${line.trim()}`);
  }
  if (result.status !== 0) throw new Error(`node build.mjs ${args.join(" ")} failed (${result.signal ?? `exit ${result.status}`}): ${clip(`${result.stderr}${result.stdout}`.trim(), 2000)}`);
}

/**
 * A copy of the plugin that declares four config keys no page has heard of, in config.ts and schema.ts, the way
 * those files declare their own: a switch, a choice, a number, and a value whose `accepts` text the page cannot
 * read. Only src/ is touched, and only in the copy.
 */
const NEWCOMER = "hudTestNewcomer";
const NEWCOMERS = [
  { key: `display.${NEWCOMER}Switch`, type: "enum", valid: [true, false] },
  { key: `display.${NEWCOMER}Mode`, type: "enum", valid: ["one", "two", "three"] },
  { key: `${NEWCOMER}.level`, type: "number", min: 0, max: 10 },
  { key: `${NEWCOMER}.span`, type: "json", valid: ["5m", "2h", "90m"], invalid: ["5x", "", 5, { span: "5m" }] }
];
function doctorPlugin() {
  const copy = path.join(work, "doctored-claude-hud");
  fs.cpSync(pluginDir, copy, { recursive: true, filter: (source) => ![".git", "node_modules"].includes(path.basename(source)) });
  fs.appendFileSync(path.join(copy, "src", "config.ts"), `
// Added by the builder's browser test: keys a newer claude-hud might bring, declared with this file's own helpers.
DEFAULT_CONFIG.display.${NEWCOMER}Switch = false;
DEFAULT_CONFIG.display.${NEWCOMER}Mode = "two";
DEFAULT_CONFIG.${NEWCOMER} = { level: 3, span: "5m" };
RULES["display.${NEWCOMER}Mode"] = oneOf(["one", "two", "three"]);
RULES["${NEWCOMER}.level"] = clamp(0, 10);
RULES["${NEWCOMER}.span"] = rule('a span of time such as "5m" or "2h"', (value, fallback) => (typeof value === "string" && /^[0-9]+[mh]$/.test(value) ? value : fallback));
`);
  const schemaFile = path.join(copy, "src", "schema.ts");
  if (fs.existsSync(schemaFile)) {
    fs.appendFileSync(schemaFile, `
// Added by the builder's browser test, for the keys it adds to config.ts.
DESCRIPTIONS["display.${NEWCOMER}Switch"] = "A switch a newer claude-hud might add.";
DESCRIPTIONS["display.${NEWCOMER}Mode"] = "A choice a newer claude-hud might add.";
DESCRIPTIONS["${NEWCOMER}.level"] = "A number a newer claude-hud might add.";
DESCRIPTIONS["${NEWCOMER}.span"] = "A value in a format the builder cannot read yet.";
`);
  }
  return copy;
}

// ---------- in the page ----------

// Installed after every load as window.__bt. Everything the test does to the page goes through these, the way a
// visitor would: clicks, typed values with their input and change events, and drags with real drag events.
const HELPERS = String.raw`(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const builder = () => window.__builder;
  const root = (selector) => {
    const found = $(selector);
    if (!found) throw new Error(selector + " is missing");
    return found;
  };
  // What a reader sees: the text outside scripts, styles and hidden elements.
  function seen(selectorOrElement) {
    const start = typeof selectorOrElement === "string" ? $(selectorOrElement) : selectorOrElement;
    let out = "";
    const walk = (node) => {
      if (node.nodeType === 3) out += node.data;
      if (node.nodeType !== 1 || node.hidden || ["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"].includes(node.tagName)) return;
      for (const child of node.childNodes) walk(child);
    };
    if (start) walk(start);
    return out.replace(/\s+/g, " ").trim();
  }
  const isHidden = (element) => {
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) if (node.hidden) return true;
    return false;
  };
  // Whether the browser draws an element: not under display:none or the hidden attribute, nor inside a closed
  // <details>, whichever way this Chrome folds one away.
  const rendered = (element) => Boolean(element) && (typeof element.checkVisibility === "function" ? element.checkVisibility() : element.getClientRects().length > 0);
  const name = (element) => (element ? element.tagName.toLowerCase() + (element.id ? "#" + element.id : "") + [...element.classList].map((entry) => "." + entry).join("") : null);
  const controls = (selector, key) => $$("[data-key]", root(selector)).filter((element) => element.dataset.key === key);
  function find(selector, key, kind, value) {
    const found = controls(selector, key).filter((element) => (kind === "button" ? element.dataset.value === value : element.dataset.kind === kind));
    if (found.length === 0) throw new Error("no " + (kind === "button" ? "button " + value : kind + " control") + " for " + key + " in " + selector);
    return found[0];
  }
  const describe = (selector, key) => controls(selector, key).map((element) => ({
    kind: element.dataset.kind ?? (element.dataset.value !== undefined ? "button" : element.tagName.toLowerCase()),
    value: element.dataset.value ?? null,
    checked: typeof element.checked === "boolean" ? element.checked : null
  }));
  const keysIn = (selector) => [...new Set($$("[data-key]", root(selector)).map((element) => element.dataset.key))];
  function set(element, text) {
    element.value = text;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const palette = (id) => $$("#palette-body [data-tag]").filter((element) => element.dataset.tag === id);
  function remover(selector, id) {
    const found = $$("[data-remove]", root(selector)).filter((element) => element.dataset.remove === id);
    if (found.length === 0) throw new Error("no remove button for " + id + " in " + selector);
    return found[0];
  }
  function click(selector) {
    const element = $(selector);
    if (!element) throw new Error(selector + " is missing");
    element.click();
  }
  // Waits for what the page does after an event it fires later (a <details> announces a toggle only after the
  // click), instead of sleeping for a guessed time.
  async function until(test, what, ms = 5000) {
    const deadline = Date.now() + ms;
    while (!test()) {
      if (Date.now() > deadline) throw new Error("waited " + ms + " ms in vain for " + what);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  const block = (id) => {
    const found = $$("#board-body [data-block]").filter((element) => element.dataset.block === id);
    if (found.length === 0) throw new Error("the board shows no block " + id);
    return found[0];
  };
  const piece = (id) => {
    const found = $$("#board-body [data-seg]").filter((element) => element.dataset.seg === id);
    if (found.length === 0) throw new Error("the board shows no piece " + id);
    return found[0];
  };
  // Dropping on the left or right half of an element, as the page tells them apart by the pointer's position.
  function drag(source, target, where) {
    const box = target.getBoundingClientRect();
    const x = where === "before" ? box.left + 2 : where === "after" ? box.right - 2 : box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const data = new DataTransfer();
    const fire = (element, type) => {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: data, clientX: x, clientY: y });
      element.dispatchEvent(event);
      return event;
    };
    fire(source, "dragstart");
    const allowed = fire(target, "dragover").defaultPrevented;
    if (allowed) fire(target, "drop");
    fire(source.isConnected ? source : root("#board-body"), "dragend");
    return allowed;
  }
  const copied = [];
  function interceptClipboard() {
    if (!navigator.clipboard) Object.defineProperty(navigator, "clipboard", { value: {}, configurable: true });
    navigator.clipboard.writeText = async (text) => {
      copied.push(String(text));
    };
  }
  // The style the page's own model finds in the HUD, or null; a throw is reported, not allowed to end the snapshot.
  function styleNow(state) {
    try {
      return builder().model.styleOf(state);
    } catch (error) {
      return { error: String((error && error.message) || error) };
    }
  }
  function optionKeys() {
    const catalog = builder().catalog;
    const keys = new Set(builder().boot.allKeys);
    for (const option of [...catalog.tags.flatMap((tag) => tag.options), ...catalog.globals, ...catalog.unsorted]) keys.add(option.key);
    for (const entry of [...catalog.colorRoles, ...catalog.barChars]) keys.add(entry.key);
    return [...keys];
  }
  function snap(seenErrors) {
    const b = builder();
    const model = b.model;
    const state = b.getState();
    const diff = model.diff(state);
    const values = {};
    for (const key of optionKeys()) values[key] = model.get(state, key);
    const pressed = $$("#scenarios [data-scenario]").filter((element) => element.getAttribute("aria-pressed") === "true");
    const theme = $$("[data-theme]").filter((element) => element.getAttribute("aria-pressed") === "true");
    const detailRemove = $("#detail-body [data-remove]");
    const board = root("#board-body");
    return {
      errorCount: window.__errors.length,
      errors: window.__errors.slice(seenErrors),
      ready: document.documentElement.dataset.ready ?? null,
      bootFail: !root("#boot-fail").hidden,
      lines: b.lines(),
      dom: $$("#preview .ln").map((element) => element.textContent),
      state,
      raw: model.raw(state),
      diff,
      invalid: diff.map(([key, value]) => [key, b.hud.checkValue(key, value)]).filter(([, problem]) => problem !== null),
      on: b.catalog.tags.filter((tag) => model.isOn(state, tag.id)).map((tag) => tag.id),
      expanded: model.expanded(state),
      rows: model.expanded(state) ? model.visibleRows(state) : null,
      segments: model.activeSegments(state),
      tail: model.expanded(state) ? model.tail(state) : [],
      // What the board and the palette show, read from the page itself rather than from the model.
      shown: {
        rows: $$("[data-row-last]", board).map((row) => $$("[data-block]", row).map((element) => element.dataset.block)),
        tail: $$("[data-tail] [data-block]", board).map((element) => element.dataset.block),
        pieces: $$("[data-seg]", board).map((element) => element.dataset.seg),
        removable: $$("#palette-body [data-remove]").map((element) => element.dataset.remove)
      },
      values,
      scenario: pressed.length === 1 ? pressed[0].dataset.scenario : null,
      width: Number(root("#width").value),
      theme: theme.length === 1 ? theme[0].dataset.theme : null,
      notes: $("#notes") ? $("#notes").value : null,
      trayN: $("#tray-n") ? $("#tray-n").textContent.trim() : null,
      copyDisabled: root("#copy").disabled,
      // The copy step under the styles, and the style cards marked as in use.
      copyMainDisabled: $("#copy-main") ? $("#copy-main").disabled : null,
      useCount: $("#use-count") ? $("#use-count").textContent : null,
      pressedStyles: $$("#styles-body [data-style]").filter((element) => element.getAttribute("aria-pressed") === "true").map((element) => element.dataset.style),
      styleNow: styleNow(state),
      selected: detailRemove ? detailRemove.dataset.remove : null
    };
  }
  // The global choice that switches between the multi-line and the single-line layout, worked out from the model.
  function layoutSwitch() {
    const b = builder();
    const state = b.getState();
    for (const option of b.catalog.globals) {
      if (option.type !== "enum") continue;
      for (const [choice] of option.choices) {
        const copy = structuredClone(state);
        b.model.setOption(copy, option.key, choice);
        if (b.model.expanded(copy) !== b.model.expanded(state)) return { key: option.key, value: JSON.stringify(choice), back: JSON.stringify(b.model.get(state, option.key)) };
      }
    }
    return null;
  }
  // The page as laid out in this window: how wide it is against the window, the sticky HUD's height, the folded
  // editor and the tray, and each style card with its picture (its widest line against the room inside it, and
  // how tall its lines are against its box).
  function layout() {
    const page = document.documentElement;
    const tune = $("#tune");
    const tray = $("#tray");
    const range = document.createRange();
    const cards = $$("#styles-body [data-style]").map((card) => {
      const mark = $(".style-now", card);
      const term = $(".style-term", card);
      let picture = null;
      if (term) {
        const style = getComputedStyle(term);
        const padLeft = parseFloat(style.paddingLeft);
        const left = term.getBoundingClientRect().left + term.clientLeft + padLeft;
        let widest = 0;
        for (const line of $$(".ln", term)) {
          range.selectNodeContents(line);
          const box = range.getBoundingClientRect();
          if (box.width > 0) widest = Math.max(widest, box.right - left);
        }
        picture = { inner: term.clientWidth - padLeft - parseFloat(style.paddingRight), widest, fontSize: parseFloat(style.fontSize), scrollHeight: term.scrollHeight, clientHeight: term.clientHeight };
      }
      return { id: card.dataset.style, pressed: card.getAttribute("aria-pressed"), left: card.getBoundingClientRect().left, mark: mark ? getComputedStyle(mark).display : null, picture };
    });
    return {
      window: { width: innerWidth, height: innerHeight },
      scrollWidth: page.scrollWidth,
      clientWidth: page.clientWidth,
      stage: $("#stage") ? $("#stage").getBoundingClientRect().height : null,
      tuneOpen: tune ? tune.open : null,
      bodyTune: document.body.dataset.tune ?? null,
      editorShown: rendered($("#tune .work")),
      tray: tray ? getComputedStyle(tray).display : null,
      cards
    };
  }
  // What the saved views say about the folded editor: the tune field of every view in localStorage.
  function savedTune() {
    const found = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      let saved;
      try {
        saved = JSON.parse(localStorage.getItem(localStorage.key(index)));
      } catch {
        continue;
      }
      if (saved && typeof saved === "object" && saved.view && typeof saved.view === "object" && Object.hasOwn(saved.view, "tune")) found.push(saved.view.tune);
    }
    return found;
  }
  // The page's own look (页面风格), as the browser draws it: the skin on <html> and in the list, the colour tokens in
  // effect, the HUD's computed styles (which no skin may change), the sticky HUD's height and background, and the
  // page's background behind its first words.
  // (The words the page writes into an empty preview, .stage-empty, are the page's own and take its font.)
  function hudStyles(start, sizes) {
    if (!start) return null;
    return [start, ...start.querySelectorAll("*")].filter((element) => !element.classList.contains("stage-empty")).map((element) => {
      const style = getComputedStyle(element);
      return [name(element), style.color, style.backgroundColor, style.backgroundImage, style.opacity, style.fontFamily, sizes ? style.fontSize : "", style.fontWeight, style.fontStyle, style.letterSpacing, style.wordSpacing, style.textTransform, style.textShadow, style.webkitTextFillColor];
    });
  }
  // A text's colour and the first background colour drawn under it, its own or an ancestor's: a title on a bar of
  // its own colour is measured against that bar, not against the page behind the bar.
  function textOn(selector) {
    const element = $(selector);
    if (!element) return null;
    let node = element;
    while (node.parentElement && getComputedStyle(node).backgroundColor === "rgba(0, 0, 0, 0)") node = node.parentElement;
    const style = getComputedStyle(node);
    return { colour: getComputedStyle(element).color, ground: style.backgroundColor, image: style.backgroundImage, from: name(node) };
  }
  // What reaches the HUD from the boxes it sits in without being one of its own styles: a filter, a blend or an
  // opacity on any of them would recolour it.
  function hudAround(start) {
    const found = [];
    for (let node = start ? start.parentElement : null; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      found.push([node.tagName.toLowerCase() + (node.id ? "#" + node.id : ""), style.filter, style.mixBlendMode, style.opacity]);
    }
    return found;
  }
  function skinFacts(colours) {
    const page = document.documentElement;
    const style = getComputedStyle(page);
    const select = $("#skin");
    const stage = $("#stage");
    const stageStyle = stage ? getComputedStyle(stage) : null;
    const b = builder();
    return {
      skin: page.dataset.skin ?? null,
      select: select ? select.value : null,
      options: select ? [...select.options].map((option) => [option.value, option.textContent]) : null,
      said: typeof b.skin === "function" ? b.skin() : null,
      skins: typeof b.skins === "function" ? b.skins() : null,
      colours: Object.fromEntries(colours.map((token) => [token, style.getPropertyValue("--" + token).trim().toLowerCase()])),
      preview: hudStyles($("#preview"), true),
      picture: hudStyles($("#styles-body .style-term"), false),
      around: hudAround($("#preview")),
      stageH: style.getPropertyValue("--stage-h").trim(),
      stageHeight: stage ? stage.offsetHeight : null,
      stageBack: stageStyle ? { color: stageStyle.backgroundColor, image: stageStyle.backgroundImage, blur: stageStyle.backdropFilter || stageStyle.webkitBackdropFilter || "none" } : null,
      words: { title: textOn(".top h1"), lede: textOn(".lede") },
      layout: layout()
    };
  }
  // Whether a click lands on each control where it is drawn: the control is scrolled into view (the page's scroll
  // padding keeps it clear of the sticky HUD and the tray), and the page is asked what it shows at its middle.
  function hits(selectors) {
    return selectors.map((selector) => {
      const element = $(selector);
      if (!element) return { selector, missing: true, ok: false, hit: null };
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      const box = element.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { selector, missing: false, ok: hit !== null && element.contains(hit), hit: name(hit), x: Math.round(x), y: Math.round(y), size: Math.round(box.width) + "×" + Math.round(box.height) };
    });
  }
  // Every saved entry that holds a view, as the page saved it.
  function savedViews() {
    const found = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      let saved;
      try {
        saved = JSON.parse(localStorage.getItem(key));
      } catch {
        continue;
      }
      if (saved && typeof saved === "object" && saved.view && typeof saved.view === "object" && !Array.isArray(saved.view)) found.push({ key, state: saved.state ?? null, view: saved.view });
    }
    return found;
  }
  // Saves the given skin with every saved view, as another build of the page might have saved it.
  function plantSkin(skin) {
    const planted = [];
    for (const { key } of savedViews()) {
      const saved = JSON.parse(localStorage.getItem(key));
      saved.view.skin = skin;
      localStorage.setItem(key, JSON.stringify(saved));
      planted.push(key);
    }
    return planted;
  }
  // Two frames, so that what the page measures on its next frame is done; half a second at most.
  const frames = () => Promise.race([new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))), new Promise((resolve) => setTimeout(resolve, 500))]);
  window.__bt = { $, $$, seen, isHidden, rendered, name, controls, find, describe, keysIn, set, palette, remover, click, until, block, piece, drag, copied, interceptClipboard, snap, layoutSwitch, layout, savedTune, hudStyles, skinFacts, hits, savedViews, plantSkin, frames };
  interceptClipboard();
  return true;
})()`;

// ---------- sessions: one page in one browser ----------

const { openPage } = await import(pathToFileURL(path.resolve(process.env.HUD_TEST_DRIVER || path.join(HERE, "chrome-driver.mjs"))).href);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitReady(session) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const state = await session.page.evaluate(`(() => ({ ready: document.documentElement.dataset.ready ?? null, errors: window.__errors ?? null, bootFail: document.getElementById("boot-fail")?.hidden === false ? document.getElementById("boot-fail").textContent : null }))()`);
    if (state.ready === "1") break;
    if (Date.now() > deadline) {
      const driverErrors = await session.page.errors?.() ?? [];
      const log = await session.page.log?.() ?? [];
      throw new Error(`the page never became ready (html[data-ready="1"]) within 20s; page errors: ${J(state.errors)}; uncaught: ${J(driverErrors.map((entry) => readable(session.file, entry)))}; browser log: ${J(log.map((entry) => readable(session.file, entry)))}; boot message: ${J(state.bootFail)}`);
    }
    await wait(100);
  }
  await session.page.evaluate(HELPERS);
  session.seen = 0;
}

// The window every page opens in, in CSS pixels; the driver sets it when the page opens, and it stays. The phone
// size is a common phone's, well inside the page's narrowest layout (760 px and less).
const DESKTOP = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

async function openSession(name, file, node, size = DESKTOP) {
  lastStep = `${name}: opening the page`;
  const page = await openPage(`${pathToFileURL(file).href}?now=${NOW}`, { width: size.width, height: size.height, timezone: TIMEZONE, locale: LOCALE });
  const session = { name, file, node, page, seen: 0, seenUncaught: 0, seenLog: 0, inv: INV.load, catalog: null };
  sessions.add(session);
  try {
    await waitReady(session);
    session.catalog = await session.page.evaluate("window.__builder.catalog");
  } catch (error) {
    sessions.delete(session);
    await page.close().catch(() => {});
    throw error;
  }
  return session;
}

async function reloadSession(session) {
  lastStep = `${session.name}: reloading`;
  await session.page.reload();
  await waitReady(session);
}

/**
 * Runs `action` (the body of an async function, with `bt` for the helpers) in the page, lets the page settle,
 * and checks what must hold after every step. Returns { value, thrown, snap }.
 */
async function step(session, label, action = "") {
  lastStep = `${session.name}: ${label}`;
  const result = await session.page.evaluate(`(async () => {
    const bt = window.__bt;
    let value = null;
    let thrown = null;
    try {
      value = await (async () => { ${action} })();
    } catch (error) {
      thrown = String((error && error.stack) || error);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { value: value === undefined ? null : value, thrown, snap: bt.snap(${session.seen}) };
  })()`);
  if (result.thrown) fail(session.inv, `${session.name}: ${label}: the step could not be done on the page: ${readable(session.file, result.thrown)}`);
  await verify(session, label, result.snap);
  return result;
}
const click = (selector) => `bt.click(${J(selector)});`;

async function verify(session, label, snap) {
  // Labels name the step ("add model"); the few that already say when ("before reloading: …") are kept as they are.
  const where = /^(after|before) /.test(label) ? `${session.name}: ${label}` : `${session.name}: after ${label}`;
  const inv = session.inv;
  const node = session.node;
  session.seen = snap.errorCount;
  check(inv, snap.errors.length === 0, () => `${where}: the page reported errors in window.__errors: ${J(snap.errors)}`);
  const uncaught = (await session.page.errors?.()) ?? [];
  check(inv, uncaught.length <= session.seenUncaught, () => `${where}: the browser reported uncaught errors, dialogs or network requests: ${J(uncaught.slice(session.seenUncaught).map((entry) => readable(session.file, entry)))}`);
  session.seenUncaught = uncaught.length;
  // Chrome logs failed loads and other trouble as errors; a page that loads nothing should cause none. The one
  // exception is a favicon request, which some Chrome versions make for any page.
  const log = (await session.page.log?.()) ?? [];
  const logged = log.slice(session.seenLog).filter((entry) => !/favicon\.ico/.test(entry));
  check(inv, logged.length === 0, () => `${where}: the browser logged errors: ${J(logged.map((entry) => readable(session.file, entry)))}`);
  session.seenLog = log.length;
  check(inv, snap.ready === "1" && !snap.bootFail, () => `${where}: the page is no longer ready (data-ready ${J(snap.ready)}, boot failure shown: ${snap.bootFail})`);

  // The preview shows exactly the lines the page rendered, or one placeholder when there are none.
  const shown = snap.lines.map(stripAnsi);
  check(inv, snap.lines.length > 0 ? same(snap.dom, shown) : snap.dom.length === 1, () => `${where}: #preview shows ${J(snap.dom)} but the page rendered ${J(shown)}`);

  // Every change the page would export is one claude-hud takes as it is.
  check(inv, snap.invalid.length === 0, () => `${where}: the page's own checkValue rejects changes it lists: ${J(snap.invalid)}`);
  for (const [key, value] of snap.diff) {
    const known = node.allKeys.includes(key);
    check(inv, known, () => `${where}: the page lists a change to ${key}, which is not a claude-hud config key`);
    if (known) {
      const problem = node.config.checkValue(key, value);
      check(inv, problem === null, () => `${where}: claude-hud rejects the change ${key}=${J(value)}: ${problem}`);
    }
    check(inv, !node.catalog.fileKeys.includes(key), () => `${where}: the page lists a change to the file path ${key}, which hud set does not take`);
  }

  // The tray: the copy button works only once something is on, and the count is the number of changes.
  const anything = snap.on.length > 0;
  check(inv, snap.copyDisabled === !anything, () => `${where}: #copy is ${snap.copyDisabled ? "disabled" : "enabled"} with ${snap.on.length} tags on`);
  check(inv, anything ? snap.trayN === String(snap.diff.length) : snap.trayN === null, () => `${where}: #tray-n says ${J(snap.trayN)} with ${snap.on.length} tag(s) on and ${snap.diff.length} change(s)`);
  // The copy step under the styles copies what the tray copies, so its button works exactly when the tray's does,
  // and it names the tray's number of changes, or no number while there is nothing to change. These, and the
  // style card marked as in use, belong to the redesign's invariant whichever group the step is in.
  check(INV.styles, snap.copyMainDisabled === snap.copyDisabled, () => `${where}: #copy-main is ${snap.copyMainDisabled === null ? "missing" : snap.copyMainDisabled ? "disabled" : "enabled"} while #copy is ${snap.copyDisabled ? "disabled" : "enabled"}`);
  const counted = snap.useCount === null ? null : snap.useCount.match(/\d+/g) ?? [];
  check(INV.styles, counted !== null && same(counted, anything && snap.diff.length > 0 ? [snap.trayN] : []), () => `${where}: #use-count says ${J(snap.useCount)}, while #tray-n says ${J(snap.trayN)} with ${snap.on.length} tag(s) on and ${snap.diff.length} change(s)`);
  // The card marked as in use is the style the page's own model finds in the HUD, and no other card is marked.
  const inUse = typeof snap.styleNow === "string" ? [snap.styleNow] : [];
  check(INV.styles, (snap.styleNow === null || typeof snap.styleNow === "string") && same(snap.pressedStyles, inUse), () => `${where}: the style cards marked as in use are ${J(snap.pressedStyles)}, but the page's model finds ${J(snap.styleNow)} in the HUD`);

  // The board and the palette show what the page's model holds: the rows, the last row and the first-line pieces in
  // their order, and a remove button in the palette for exactly the tags that are on.
  const rows = snap.expanded ? snap.rows : [];
  check(inv, same(snap.shown.rows, rows) && same(snap.shown.tail, snap.tail), () => `${where}: the board shows the rows ${J(snap.shown.rows)} and the last row ${J(snap.shown.tail)}, but the page's model has ${J(rows)} and ${J(snap.tail)}`);
  check(inv, same(snap.shown.pieces, snap.segments), () => `${where}: the board shows the first-line pieces ${J(snap.shown.pieces)}, but the page's model has ${J(snap.segments)}`);
  check(inv, same([...snap.shown.removable].sort(), [...snap.on].sort()), () => `${where}: the palette has remove buttons for ${J(snap.shown.removable)}, but the tags on are ${J(snap.on)}`);

  // The preview is what claude-hud itself draws for the config the page holds.
  if (!check(inv, snap.scenario !== null, () => `${where}: no scenario button is marked as pressed`)) return;
  let expected;
  try {
    expected = nodeRender(session, snap.raw, snap.scenario, snap.width);
  } catch (error) {
    fail(inv, `${where}: claude-hud's renderer throws on the config the page holds: ${error.message}; config ${clip(J(snap.raw), 800)}`);
    return;
  }
  check(inv, sameLines(snap.lines, expected), () => `${where}: the preview (scenario ${snap.scenario}, width ${snap.width}) differs from claude-hud's own render of the page's config: ${linesDiff(snap.lines, expected)}`);
}

/**
 * What a visitor can see of a state: the config and the changes it makes, the tags on, the board, every option's
 * value. model.adopt may tidy the state's own lists (a block that cannot draw drops out of the rows and comes
 * back in its place when it can), so restoring is judged by this rather than by the state object.
 */
const observable = (snap) => ({ raw: snap.raw, diff: snap.diff, on: snap.on, rows: snap.rows, segments: snap.segments, values: snap.values });

/** Runs one group of checks; an exception ends the group with a failure instead of ending the run. */
async function group(session, invariant, run) {
  session.inv = invariant;
  try {
    await run();
  } catch (error) {
    fail(invariant, `${session.name}: stopped at "${lastStep}": ${readable(session.file, String(error?.stack ?? error))}`);
  }
}

/**
 * Opens the folded editor (#tune), unless it is open, the way a visitor does: by clicking its summary. The page
 * folds the editor and the tray away until then, and a view saved before or reset since folds them again, so every
 * group that works the editor or the tray starts with this. The page hears of the click from the toggle event,
 * which comes after it, so the step waits for body[data-tune] to say so.
 */
async function openTune(session) {
  await step(session, "opening the folded editor (#tune)", `const tune = bt.$("#tune");
    if (!tune) throw new Error("#tune is missing");
    const was = tune.open;
    if (!was) bt.click("#tune > summary");
    await bt.until(() => tune.open && document.body.dataset.tune === "open", "#tune to be open and body[data-tune] to say so" + (was ? "" : " after a click on its summary"));`);
}

// ---------- 1: the page loads ----------

async function loadChecks(session, { hosted, rawConfig }) {
  const node = session.node;
  const facts = await session.page.evaluate(`(() => {
    const b = window.__builder;
    const boot = window.HUD_BUILDER;
    return {
      hooks: b ? Object.fromEntries(["model", "catalog", "boot", "getState", "setState", "exportText", "keeps", "hud", "importConfig", "lines"].map((name) => [name, typeof b[name]])) : null,
      hudHooks: b && b.hud ? Object.fromEntries(["checkValue", "mergeConfig", "renderLines"].map((name) => [name, typeof b.hud[name]])) : null,
      boot: boot ? { base: boot.base, allKeys: boot.allKeys, hosted: boot.hosted, upstream: boot.upstream } : null,
      about: window.__bt.seen("#about"),
      scenarios: window.__bt.$$("#scenarios [data-scenario]").map((element) => element.dataset.scenario)
    };
  })()`);
  const where = session.name;
  check(INV.load, facts.hooks && Object.values(facts.hooks).every((type) => type !== "undefined"), () => `${where}: window.__builder lacks hooks: ${J(facts.hooks)}`);
  check(INV.load, facts.hudHooks && Object.values(facts.hudHooks).every((type) => type === "function"), () => `${where}: window.__builder.hud lacks functions: ${J(facts.hudHooks)}`);
  if (!check(INV.load, facts.boot !== null, `${where}: window.HUD_BUILDER is missing`)) return;
  check(INV.load, same(session.catalog, node.catalog), () => `${where}: the page's catalog is not the one built here from the plugin: first difference at ${firstDifference(session.catalog, node.catalog)}`);
  check(INV.load, same(facts.boot.allKeys, node.allKeys), () => `${where}: HUD_BUILDER.allKeys differs from the plugin's config keys`);
  const base = node.config.mergeConfig(structuredClone(rawConfig));
  check(INV.load, isDeepStrictEqual(facts.boot.base, JSON.parse(JSON.stringify(base))), () => `${where}: HUD_BUILDER.base is not claude-hud's merge of the config the page was built from: first difference at ${firstDifference(facts.boot.base, base)}`);
  check(INV.load, facts.boot.hosted === hosted, () => `${where}: HUD_BUILDER.hosted is ${J(facts.boot.hosted)}`);
  const version = pluginVersion(node.folder);
  check(INV.load, facts.boot.upstream?.version === version, () => `${where}: HUD_BUILDER.upstream.version is ${J(facts.boot.upstream?.version)}, the plugin says ${J(version)}`);
  check(INV.load, typeof version === "string" && facts.about.includes(version), () => `${where}: #about does not name claude-hud ${version}: ${J(facts.about)}`);
  const commit = facts.boot.upstream?.commit;
  if (commit) check(INV.load, facts.about.includes(commit.slice(0, 7)), () => `${where}: #about does not name the commit ${commit.slice(0, 7)}: ${J(facts.about)}`);
  check(INV.load, same(facts.scenarios, SCENARIOS.map((entry) => entry.id)), () => `${where}: the scenario buttons ${J(facts.scenarios)} are not src/sim.js's ${J(SCENARIOS.map((entry) => entry.id))}`);
  // The page as it first appears.
  await step(session, "loading");
}

function firstDifference(a, b, at = "(top)") {
  if (same(a, b)) return "none";
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return `${at}: ${clip(J(a), 300)} vs ${clip(J(b), 300)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!same(a[key], b[key])) return firstDifference(a[key], b[key], at === "(top)" ? key : `${at}.${key}`);
  }
  return at;
}

// ---------- 5 and 6: the two starting points ----------

async function eachScenario(session, label, after) {
  for (const scenario of SCENARIOS) {
    const { snap } = await step(session, `${label}, scenario ${scenario.id}`, `bt.$$("#scenarios [data-scenario]").find((element) => element.dataset.scenario === ${J(scenario.id)}).click();`);
    await after(snap, scenario.id);
  }
}

async function startEmpty(session) {
  await openTune(session);
  const { snap } = await step(session, "start empty", click("#start-empty"));
  check(INV.empty, snap.on.length === 0, () => `${session.name}: after start empty these tags are still on: ${J(snap.on)}`);
  await eachScenario(session, "start empty", (shot) => {
    check(INV.empty, shot.lines.length === 0, () => `${session.name}: start empty still draws ${J(shot.lines.map(stripAnsi))} in scenario ${shot.scenario}`);
    check(INV.empty, shot.trayN === null && shot.copyDisabled, () => `${session.name}: start empty: the tray counts ${J(shot.trayN)} and #copy is ${shot.copyDisabled ? "disabled" : "enabled"}`);
  });
  const tray = await session.page.evaluate(`window.__bt.seen("#tray-label")`);
  check(INV.empty, tray.length > 0 && !/\d/.test(tray), () => `${session.name}: start empty: the tray label should say the HUD is empty, not count changes: ${J(tray)}`);
}

async function startCurrent(session, rawConfig, invariant = INV.current) {
  await openTune(session);
  const { snap } = await step(session, "start from current", click("#start-current"));
  check(invariant, snap.diff.length === 0, () => `${session.name}: start from current lists ${snap.diff.length} changes: ${clip(J(snap.diff), 600)}`);
  // Node renders the config file as written; the page renders what its model makes of it.
  await eachScenario(session, "start from current", (shot, scenarioId) => {
    const expected = nodeRender(session, rawConfig, scenarioId, shot.width);
    check(invariant, sameLines(shot.lines, expected), () => `${session.name}: start from current, scenario ${scenarioId}: the preview is not claude-hud's render of the config itself: ${linesDiff(shot.lines, expected)}`);
  });
  return snap;
}

// ---------- 2 and 3: every tag, every option ----------

const visible = (option, snap) => !option.when || holds(option.when, (key) => snap.values[key]);
// The control each option type gets; an option the catalog has no control for is edited as JSON.
const KINDS = { enum: ["button"], number: ["number"], optionalNumber: ["optional-toggle"], text: ["text"], list: ["list"], color: ["button", "color"], char: ["button", "char"], path: [] };
const kindsFor = (type) => KINDS[type] ?? ["json"];
const exercised = new Set();

/** Checks that `selector` holds a control for each option in `options` that shows, and none for anything else. */
async function controlsMatch(session, selector, options, snap, label, invariant) {
  const present = await session.page.evaluate(`window.__bt.keysIn(${J(selector)})`);
  const shown = options.filter((option) => visible(option, snap));
  for (const option of shown) {
    const kinds = kindsFor(option.type);
    const found = await session.page.evaluate(`window.__bt.describe(${J(selector)}, ${J(option.key)})`);
    if (kinds.length === 0) {
      check(invariant, found.length === 0, () => `${session.name}: ${label}: ${option.key} is a file path, yet ${selector} has a control for it`);
      continue;
    }
    check(invariant, kinds.every((kind) => found.some((control) => control.kind === kind)), () => `${session.name}: ${label}: ${option.key} (${option.type}) needs ${kinds.join(" and ")} controls in ${selector}, found ${J(found.map((control) => control.kind))}`);
  }
  const allowed = new Set(shown.map((option) => option.key));
  const stray = present.filter((key) => !allowed.has(key));
  check(invariant, stray.length === 0, () => `${session.name}: ${label}: ${selector} has controls for options that should not show there: ${J(stray)}`);
}

/** Whether claude-hud takes this value for this key; the page's own @-keys are always taken. */
const takes = (session, key, value) => key.startsWith("@") || session.node.config.checkValue(key, value) === null;

/**
 * Tries an option through its real control: every choice of a choice, a new value in a field, a value claude-hud
 * refuses (which must show a problem and change nothing). The state is put back afterwards.
 */
async function exercise(session, selector, option, label) {
  const inv = INV.options;
  const key = option.key;
  const before = (await step(session, `${label}: before ${key}`)).snap;
  const start = before.values[key];
  const where = `${session.name}: ${label}: ${key}`;
  // The last state seen, which a refused value must leave as it is.
  let last = before;
  const expectValue = (snap, value, what, previous) => {
    if (takes(session, key, value)) check(inv, same(snap.values[key], value), () => `${where}: after ${what} the model holds ${J(snap.values[key])}, not ${J(value)}`);
    else check(inv, same(snap.state, previous.state), () => `${where}: after ${what}, which claude-hud refuses, the state changed: first difference at ${firstDifference(snap.state, previous.state)}`);
    last = snap;
  };
  const button = async (value) => {
    const previous = last;
    const { snap } = await step(session, `${label}: ${key} ← ${J(value)} (button)`, `bt.find(${J(selector)}, ${J(key)}, "button", ${J(J(value))}).click();`);
    expectValue(snap, value, `clicking ${J(value)}`, previous);
    return snap;
  };
  const typed = async (kind, text, value) => {
    const previous = last;
    const { snap } = await step(session, `${label}: ${key} ← ${J(text)} (${kind})`, `bt.set(bt.find(${J(selector)}, ${J(key)}, ${J(kind)}), ${J(text)});`);
    expectValue(snap, value, `typing ${J(text)}`, previous);
    return snap;
  };
  // Typing a value the page must refuse: a problem appears in the panel, and nothing else changes. The field
  // first gets the value it holds (`reset`), which claude-hud takes, so no earlier problem is still showing.
  const refused = async (kind, text, why, reset) => {
    const { value, snap } = await step(session, `${label}: ${key} ← ${J(text)} (${kind}, refused)`, `const panel = ${J(selector)}; ${reset === undefined ? "" : `bt.set(bt.find(panel, ${J(key)}, ${J(kind)}), ${J(reset)});`} const shown = bt.seen(panel); const state = JSON.stringify(window.__builder.getState()); bt.set(bt.find(panel, ${J(key)}, ${J(kind)}), ${J(text)}); return { before: shown, after: bt.seen(panel), state };`);
    if (!value) return;
    check(inv, J(snap.state) === value.state, () => `${where}: typing ${J(text)} (${why}) changed the state: first difference at ${firstDifference(snap.state, JSON.parse(value.state))}`);
    check(inv, value.before !== value.after, () => `${where}: typing ${J(text)} (${why}) showed no problem in ${selector}`);
    last = snap;
  };

  const type = option.type;
  if (type === "enum") {
    for (const [choice] of option.choices) await button(choice);
  } else if (type === "number") {
    const low = option.min ?? (typeof start === "number" ? start - 10 : 0);
    const high = option.max ?? (typeof start === "number" ? start + 10 : 10);
    let inside = option.integer ? Math.round((low + high) / 2) : (low + high) / 2;
    if (inside === start) inside = low;
    await typed("number", String(inside), inside);
    // Past the end: the page may clamp, but the model must never hold a value claude-hud would change.
    if (Number.isFinite(option.max)) {
      const { snap } = await step(session, `${label}: ${key} ← far past the end`, `bt.set(bt.find(${J(selector)}, ${J(key)}, "number"), ${J(String(option.max + 1000))});`);
      check(inv, takes(session, key, snap.values[key]) && snap.values[key] <= option.max, () => `${where}: after typing ${option.max + 1000} the model holds ${J(snap.values[key])}`);
    }
  } else if (type === "optionalNumber") {
    const on = start !== null && start !== undefined;
    let snap = (await step(session, `${label}: ${key} switched ${on ? "off" : "on"}`, `bt.find(${J(selector)}, ${J(key)}, "optional-toggle").click();`)).snap;
    if (on) check(inv, snap.values[key] === null, () => `${where}: switching it off left ${J(snap.values[key])}`);
    else check(inv, typeof snap.values[key] === "number" && takes(session, key, snap.values[key]), () => `${where}: switching it on gave ${J(snap.values[key])}`);
    if (!on) {
      const value = Number.isFinite(option.max) ? option.max : (option.min ?? 0) + 1;
      snap = await typed("number", String(value), value);
      snap = (await step(session, `${label}: ${key} switched off again`, `bt.find(${J(selector)}, ${J(key)}, "optional-toggle").click();`)).snap;
      check(inv, snap.values[key] === null, () => `${where}: switching it off again left ${J(snap.values[key])}`);
    }
  } else if (type === "text") {
    const text = start === "hud test words" ? "other test words" : "hud test words";
    await typed("text", text, text);
  } else if (type === "list") {
    const items = Array.isArray(start) ? start.filter((item) => typeof item === "string" && /^[^,，\s]+$/.test(item)) : [];
    const value = items.length > 1 ? items.slice(0, -1) : items.length === 1 ? [] : ["hud-test"];
    await typed("list", value.join(", "), value);
  } else if (type === "color") {
    const buttons = await session.page.evaluate(`window.__bt.describe(${J(selector)}, ${J(key)})`);
    const other = buttons.find((control) => control.kind === "button" && control.value !== J(start));
    if (other) await button(JSON.parse(other.value));
    await typed("color", "#3a7bd5", "#3a7bd5");
  } else if (type === "char") {
    const buttons = await session.page.evaluate(`window.__bt.describe(${J(selector)}, ${J(key)})`);
    const other = buttons.find((control) => control.kind === "button" && control.value !== J(start));
    if (other) await button(JSON.parse(other.value));
    for (const text of ["#", "ab"]) {
      if (takes(session, key, text)) await typed("char", text, text);
      else await refused("char", text, "claude-hud refuses it", last.values[key]);
    }
  } else if (type !== "path") {
    // JSON: the key's default, a value claude-hud refuses, and text that is not JSON at all.
    const entry = session.node.schema.find((candidate) => candidate.key === key);
    const fallback = entry ? entry.default : start;
    if (fallback !== undefined) await typed("json", J(fallback), fallback);
    const wrong = [{ hudTest: true }, "hud test words", 1234567, [1, 2, 3]].find((value) => !takes(session, key, value));
    if (wrong !== undefined) await refused("json", J(wrong), "claude-hud refuses it", J(last.values[key]));
    await refused("json", "{\"unfinished\": ", "not JSON", J(last.values[key]));
    // Words claude-hud would take as a string are still not JSON without their quotes, so the field refuses them
    // too; a page that took the bare text as a string would pass the check above whenever claude-hud refused it.
    const words = "hud test words";
    if (words !== last.values[key] && takes(session, key, words)) await refused("json", words, "not JSON, though claude-hud takes it in quotes", J(last.values[key]));
  }
  exercised.add(type === "path" ? "path" : kindsFor(type).includes("json") ? "json" : type);

  // Put the state back the way it was before this option.
  const { snap } = await step(session, `${label}: put back after ${key}`, `window.__builder.setState(${J(before.state)});`);
  check(inv, same(observable(snap), observable(before)), () => `${where}: setState did not bring back the state it was given: first difference at ${firstDifference(observable(snap), observable(before))}`);
}

async function tagSweep(session) {
  const tags = session.catalog.tags;
  await openTune(session);
  let snap = (await step(session, "start empty for the tag sweep", click("#start-empty"))).snap;
  const ids = await session.page.evaluate(`window.__bt.$$("#palette-body [data-tag]").map((element) => element.dataset.tag)`);
  check(INV.tags, same([...ids].sort(), tags.map((tag) => tag.id).sort()), () => `${session.name}: the palette's buttons ${J(ids)} are not the catalog's tags ${J(tags.map((tag) => tag.id))}`);
  for (const [index, tag] of tags.entries()) {
    session.inv = INV.tags;
    const where = `${session.name}: tag ${tag.id}`;
    // In the single-line layout claude-hud draws an element without a switch always or never.
    const fixedInCompact = tag.flag === undefined && tag.textKey === undefined && !snap.expanded;
    const wasOn = snap.on.includes(tag.id);
    snap = (await step(session, `add ${tag.id}`, `bt.palette(${J(tag.id)})[0].click();`)).snap;
    const on = snap.on.includes(tag.id);
    check(INV.tags, on === (wasOn || !fixedInCompact || tag.compactAlways === true), () => `${where}: after clicking its palette button the model says it is ${on ? "on" : "off"}`);
    if (!on) continue;
    check(INV.tags, snap.selected === tag.id, () => `${where}: after adding it the detail panel shows ${J(snap.selected)}`);
    // Clicking an added tag selects it and leaves it on.
    snap = (await step(session, `select ${tag.id}`, `bt.palette(${J(tag.id)})[0].click();`)).snap;
    check(INV.tags, snap.on.includes(tag.id) && snap.selected === tag.id, () => `${where}: clicking it again turned it off or did not select it (selected ${J(snap.selected)})`);
    await controlsMatch(session, "#detail-body", tag.options, snap, `detail panel of ${tag.id}`, INV.tags);

    session.inv = INV.options;
    for (const option of tag.options) {
      if (!visible(option, snap)) continue;
      await exercise(session, "#detail-body", option, `tag ${tag.id}`);
    }
    session.inv = INV.tags;
    // Removing, alternately with the palette's × and the detail panel's button.
    const panel = index % 2 === 0 ? "#palette-body" : "#detail-body";
    snap = (await step(session, `remove ${tag.id} from ${panel}`, `bt.remover(${J(panel)}, ${J(tag.id)}).click();`)).snap;
    const still = snap.on.includes(tag.id);
    check(INV.tags, still === (fixedInCompact && tag.compactAlways === true), () => `${where}: after its remove button in ${panel} the model says it is ${still ? "on" : "off"}`);
  }

  // The same in the single-line layout, where some elements cannot be switched at all.
  const layout = await session.page.evaluate("window.__bt.layoutSwitch()");
  if (!check(INV.tags, layout !== null, `${session.name}: no global choice switches between the two layouts, so the single-line rules went unchecked`)) return;
  snap = (await step(session, `switch the layout with ${layout.key}=${layout.value}`, `bt.find("#whole-body", ${J(layout.key)}, "button", ${J(layout.value)}).click();`)).snap;
  for (const tag of tags) {
    const fixedInCompact = tag.flag === undefined && tag.textKey === undefined && !snap.expanded;
    const wasOn = snap.on.includes(tag.id);
    snap = (await step(session, `single-line layout: add ${tag.id}`, `bt.palette(${J(tag.id)})[0].click();`)).snap;
    const on = snap.on.includes(tag.id);
    check(INV.tags, on === (wasOn || !fixedInCompact || tag.compactAlways === true), () => `${session.name}: single-line layout: after adding ${tag.id} the model says it is ${on ? "on" : "off"}`);
    if (!on) continue;
    snap = (await step(session, `single-line layout: remove ${tag.id}`, `bt.remover("#palette-body", ${J(tag.id)}).click();`)).snap;
    const still = snap.on.includes(tag.id);
    check(INV.tags, still === (fixedInCompact && tag.compactAlways === true), () => `${session.name}: single-line layout: after removing ${tag.id} the model says it is ${still ? "on" : "off"}`);
  }
  await step(session, "switch the layout back", `bt.find("#whole-body", ${J(layout.key)}, "button", ${J(layout.back)}).click();`);
}

/** The whole-HUD settings, the colours and bar characters, the unsorted keys, and the file keys. */
async function wholeSettings(session) {
  await openTune(session);
  let snap = (await step(session, "start from current for the whole-HUD settings", click("#start-current"))).snap;
  const catalog = session.catalog;
  const unsorted = catalog.unsorted;
  const roles = catalog.colorRoles.map((role) => ({ ...role, type: "color" }));
  const bars = catalog.barChars.map((bar) => ({ ...bar, type: "char" }));
  session.inv = INV.options;
  await controlsMatch(session, "#whole-body", [...catalog.globals, ...roles, ...bars, ...unsorted], snap, "whole-HUD settings", INV.options);
  for (const option of [...catalog.globals, ...roles, ...bars]) {
    snap = (await step(session, `whole-HUD settings: before ${option.key}`)).snap;
    if (visible(option, snap)) await exercise(session, "#whole-body", option, "whole-HUD settings");
  }

  session.inv = INV.unsorted;
  if (unsorted.length > 0) {
    await controlsMatch(session, "#unsorted-body", unsorted, snap, "unsorted settings", INV.unsorted);
    for (const option of unsorted) {
      snap = (await step(session, `unsorted: before ${option.key}`)).snap;
      if (!visible(option, snap)) continue;
      session.inv = INV.options;
      await exercise(session, "#unsorted-body", option, "unsorted settings");
      session.inv = INV.unsorted;
    }
  }
  // File paths are named for the visitor, never offered as a control (hud set does not take them).
  const text = await session.page.evaluate(`window.__bt.seen("#whole-body")`);
  for (const key of catalog.fileKeys) {
    check(INV.unsorted, text.includes(key), () => `${session.name}: the whole-HUD settings do not mention the file key ${key}`);
    const anywhere = await session.page.evaluate(`window.__bt.$$("[data-key]").filter((element) => element.dataset.key === ${J(key)}).length`);
    check(INV.unsorted, anywhere === 0, () => `${session.name}: the page has a control for the file key ${key}`);
  }
}

// ---------- 7: export ----------

/** A line of the copied text that sets a key: key=JSON. */
const SETTING = /^([^=\s]+)=(.*)$/;
/**
 * The copied text in its parts: the header, the lines of changes, and, when the HUD is a style or began as one,
 * a line of words followed by the settings the styles change that this HUD keeps as they are.
 */
function copyParts(text) {
  const [header = "", ...body] = text.split("\n");
  const at = body.findIndex((line) => !SETTING.test(line));
  return at < 0 ? { header, changes: body, words: null, kept: [] } : { header, changes: body.slice(0, at), words: body[at], kept: body.slice(at + 1) };
}
/** A value as the page got it: through JSON. */
const viaJson = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/**
 * Clicks #copy, or `button` (the copy step's #copy-main copies the same), and checks the copied text against the
 * changes the page lists and the settings it says it keeps; returns the lines, or null.
 */
async function copyAndCheck(session, label, baseRaw, invariant = INV.export, button = "#copy") {
  const { value, snap } = await step(session, `${label}: copy`, `bt.copied.length = 0; bt.interceptClipboard(); const notes = bt.$("#notes"); if (notes && notes.value !== "") bt.set(notes, ""); bt.click(${J(button)}); await new Promise((resolve) => setTimeout(resolve, 50)); return { copied: bt.copied.slice(), text: window.__builder.exportText(), keeps: window.__builder.keeps() };`);
  const where = `${session.name}: ${label}`;
  if (!check(invariant, value && value.copied.length === 1, () => `${where}: ${button} put ${value?.copied.length ?? 0} texts on the clipboard`)) return null;
  const copied = value.copied[0];
  check(invariant, copied === value.text, () => `${where}: the clipboard got ${J(copied)} but exportText() says ${J(value.text)}`);
  const lines = copied.split("\n");
  const header = lines[0] ?? "";
  check(invariant, header.trim() !== "" && !/^[\w.@-]+=/.test(header), () => `${where}: the copied text does not start with a header line: ${J(header)}`);
  // The changes come first, one line each. Then, only when the HUD is a style or began as one, a line of words and
  // the settings the styles change that this HUD leaves as the config has them: stated too, so that the text reads
  // the same over a config another style was applied to before.
  const { changes, words, kept } = copyParts(copied);
  const body = [...changes, ...kept];
  check(invariant, changes.length === snap.diff.length, () => `${where}: the copied text has ${changes.length} lines of changes for ${snap.diff.length} changes (changes not copied: ${J(snap.diff.map(([key]) => key).filter((key) => !changes.some((line) => line.startsWith(`${key}=`))))}): ${clip(J(lines), 1500)}`);
  const keeps = Array.isArray(value.keeps) ? value.keeps : null;
  check(invariant, keeps !== null, () => `${where}: window.__builder.keeps() gave ${J(value.keeps)}, not the list of kept settings`);
  if (words === null) check(invariant, (keeps ?? []).length === 0, () => `${where}: the page keeps ${(keeps ?? []).length} settings as they are, but the copied text ends with its changes: ${clip(J(lines), 1500)}`);
  else {
    // No "=" in the line of words: whatever reads the copy tells a setting from anything else by that.
    check(invariant, words.trim() !== "" && !words.includes("="), () => `${where}: the line between the changes and the kept settings reads as a setting: ${J(words)}`);
    check(invariant, kept.length > 0 && kept.length === (keeps ?? []).length, () => `${where}: after ${J(words)} the copied text has ${kept.length} lines, but the page keeps ${(keeps ?? []).length} settings as they are: ${clip(J(lines), 1500)}`);
  }
  const untouched = session.node.config.mergeConfig(structuredClone(baseRaw));
  const seenKeys = new Set();
  for (const line of body) {
    const isChange = changes.includes(line);
    const match = SETTING.exec(line);
    if (!check(invariant, match !== null, () => `${where}: the copied line ${J(line)} is not key=JSON`)) continue;
    const [, key, text] = match;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      fail(invariant, `${where}: the copied value of ${key} is not JSON: ${J(text)}`);
      continue;
    }
    check(invariant, !seenKeys.has(key), () => `${where}: ${key} is copied twice`);
    seenKeys.add(key);
    if (isChange) {
      const change = snap.diff.find(([changed]) => changed === key);
      check(invariant, change !== undefined && same(change[1], parsed), () => `${where}: the copied ${key}=${text} is not among the changes the page lists`);
    } else {
      // A kept setting is one the page says it keeps, and its value is the one the config already has.
      const entry = (keeps ?? []).find(([name]) => name === key);
      check(invariant, entry !== undefined && same(entry[1], parsed), () => `${where}: the copied ${key}=${text} is not among the settings the page says it keeps`);
      const has = viaJson(getPath(untouched, key));
      check(invariant, same(parsed, has), () => `${where}: the copied text keeps ${key}=${text}, but the config it starts from has ${J(has)} there`);
      check(invariant, !session.node.catalog.fileKeys.includes(key), () => `${where}: the copied text keeps the file path ${key}, which hud set does not take`);
    }
    const problem = session.node.allKeys.includes(key) ? session.node.config.checkValue(key, parsed) : `${key} is not a config key`;
    check(invariant, problem === null, () => `${where}: claude-hud rejects the copied ${key}=${text}: ${problem}`);
  }
  // Pasting the copied lines into hud set gives the HUD the preview shows.
  const applied = applyLines(baseRaw, body);
  let expected;
  try {
    expected = nodeRender(session, applied, snap.scenario, snap.width);
  } catch (error) {
    fail(invariant, `${where}: claude-hud's renderer throws on the config the copied lines make: ${error.message}`);
    return lines;
  }
  check(invariant, sameLines(snap.lines, expected), () => `${where}: the config the copied lines make does not draw the preview: ${linesDiff(snap.lines, expected)}`);
  return lines;
}

async function exportChecks(session, baseRaw) {
  await openTune(session);
  let snap = (await step(session, "start from current for the export", click("#start-current"))).snap;
  const tags = session.catalog.tags;
  // Several kinds of change: two tags added, one removed, a choice changed, a colour changed.
  for (const tag of tags.filter((candidate) => !snap.on.includes(candidate.id)).slice(0, 2)) {
    snap = (await step(session, `export: add ${tag.id}`, `bt.palette(${J(tag.id)})[0].click();`)).snap;
  }
  const removable = tags.find((tag) => snap.on.includes(tag.id) && tag.id !== snap.selected);
  if (removable) snap = (await step(session, `export: remove ${removable.id}`, `bt.remover("#palette-body", ${J(removable.id)}).click();`)).snap;
  for (const tag of tags.filter((candidate) => snap.on.includes(candidate.id))) {
    const option = tag.options.find((candidate) => candidate.type === "enum" && visible(candidate, snap) && !candidate.key.startsWith("@") && candidate.choices.some(([choice]) => !same(choice, snap.values[candidate.key])));
    if (!option) continue;
    const choice = option.choices.find(([value]) => !same(value, snap.values[option.key]))[0];
    await step(session, `export: select ${tag.id}`, `bt.palette(${J(tag.id)})[0].click();`);
    snap = (await step(session, `export: ${option.key} ← ${J(choice)}`, `bt.find("#detail-body", ${J(option.key)}, "button", ${J(J(choice))}).click();`)).snap;
    break;
  }
  const role = session.catalog.colorRoles[0];
  if (role) snap = (await step(session, `export: ${role.key} ← #3a7bd5`, `bt.set(bt.find("#whole-body", ${J(role.key)}, "color"), "#3a7bd5");`)).snap;
  check(INV.export, snap.diff.length >= 3, () => `${session.name}: after several changes the page lists only ${snap.diff.length} changes`);
  await copyAndCheck(session, "after several changes", baseRaw);
}

// ---------- 8: import ----------

async function importText(session, label, text) {
  return step(session, label, `if (bt.isHidden(bt.$("#import-text"))) bt.click("#import-open"); if (bt.isHidden(bt.$("#import-text"))) throw new Error("#import-open did not show #import-text"); const status = bt.seen("#import-status"); const area = bt.$("#import-text"); area.value = ${J(text)}; area.dispatchEvent(new Event("input", { bubbles: true })); bt.click("#import-apply"); return { before: status, after: bt.seen("#import-status") };`);
}

async function importChecks(session, fixtures, builtBase) {
  await openTune(session);
  const baseline = (await step(session, "start from current before importing", click("#start-current"))).snap;
  for (const [name, raw] of fixtures) {
    session.inv = INV.import;
    const where = `${session.name}: importing ${name}`;
    let { thrown, snap } = await importText(session, `import ${name}`, JSON.stringify(raw, null, 2));
    if (thrown) continue;
    const merged = session.node.config.mergeConfig(structuredClone(raw));
    const wrong = session.node.allKeys.filter((key) => !same(snap.values[key], getPath(merged, key)));
    check(INV.import, wrong.length === 0, () => `${where}: the model does not hold the imported values for ${J(wrong.slice(0, 8))}${wrong.length > 8 ? ` and ${wrong.length - 8} more` : ""}`);
    snap = (await startCurrent(session, raw, INV.import));
    // One change against the imported config: what the page exports must still draw the preview.
    const tag = session.catalog.tags.find((candidate) => !snap.on.includes(candidate.id));
    if (tag) {
      await step(session, `${name}: add ${tag.id}`, `bt.palette(${J(tag.id)})[0].click();`);
      await copyAndCheck(session, `${name} with ${tag.id} added`, raw, INV.import);
    }
  }
  session.inv = INV.import;
  // Text that is not a config changes nothing and says why.
  // Besides text that is no config, config files claude-hud ignores as a whole (nested too deep, an unsafe key,
  // too large), as its own loadConfigFiles says, which the page must refuse just the same.
  let deep = {};
  for (let level = 0; level < 9; level += 1) deep = { a: deep };
  const ignoredByHud = (text) => {
    const folder = fs.mkdtempSync(path.join(work, "ignored-"));
    fs.writeFileSync(path.join(folder, "config.json"), text);
    return session.node.config.loadConfigFiles({ config: path.join(folder, "config.json"), override: path.join(folder, "claude-hud.json") }).baseUnreadable !== null;
  };
  // The size case sits between the other two, which may be refused in the same words: each refusal has to show.
  const ignored = [
    ["a config nested deeper than claude-hud reads", JSON.stringify({ lineLayout: "compact", deep })],
    ["a config larger than claude-hud reads", JSON.stringify({ lineLayout: "compact", padding: "x".repeat(70_000) })],
    ["a config with a __proto__ key", "{\"lineLayout\": \"compact\", \"display\": {\"__proto__\": {\"showModel\": false}}}"]
  ].filter(([, text]) => typeof session.node.config.loadConfigFiles === "function" && ignoredByHud(text));
  for (const [label, text] of [["text that is not JSON", "{ \"lineLayout\": "], ["JSON that is not an object", "[1, 2, 3]"], ...ignored]) {
    const before = (await step(session, `before importing ${label}`)).snap;
    const { value, snap } = await importText(session, `import ${label}`, text);
    check(INV.import, value && value.after !== "" && value.after !== value.before, () => `${session.name}: importing ${label} showed nothing in #import-status (${J(value)})`);
    check(INV.import, same(snap.state, before.state) && same(snap.raw, before.raw), () => `${session.name}: importing ${label} changed the page`);
    const answer = await session.page.evaluate(`window.__builder.importConfig(${J(text)})`);
    check(INV.import, answer && answer.ok === false && Array.isArray(answer.problems) && answer.problems.length > 0, () => `${session.name}: importConfig(${label}) answered ${J(answer)}`);
  }
  // Clearing goes back to the config the page was built from, also after a reload; the config cleared is one that
  // differs from the built-in one, so that a clear which leaves it saved shows.
  const other = fixtures.find(([, raw]) => !same(session.node.config.mergeConfig(structuredClone(raw)), builtBase));
  if (other) await importText(session, `import ${other[0]} again before clearing`, JSON.stringify(other[1], null, 2));
  const expected = Object.fromEntries(session.node.allKeys.map((key) => [key, getPath(builtBase, key)]));
  for (const reload of [false, true]) {
    const when = reload ? "after #import-clear and a reload" : "after #import-clear";
    if (reload) await reloadSession(session);
    const { snap } = await step(session, reload ? "reload after clearing the imported config" : "clear the imported config", reload ? click("#start-current") : `bt.click("#import-clear"); bt.click("#start-current");`);
    check(INV.import, same(snap.raw, baseline.raw), () => `${session.name}: ${when} and start from current the config is not the built-in one: first difference at ${firstDifference(snap.raw, baseline.raw)}`);
    const base = await session.page.evaluate("window.__builder.model.flat(window.__builder.model.fromCurrent())");
    check(INV.import, same(base, expected), () => `${session.name}: ${when} the base is not the built-in one: first difference at ${firstDifference(base, expected)}`);
  }
}

// ---------- 9: reload ----------

async function reloadChecks(session) {
  // Open, the editor lays out the board the drags below measure; the saved view keeps it open across the reloads,
  // until the last ones, from saves that are no state at all, fold it away again.
  await openTune(session);
  let snap = (await step(session, "start from current before reloading", click("#start-current"))).snap;
  // What a reload must bring back, each part set the way a user sets it: an option through its button, a block
  // dragged to another row, a right alignment, a tag, the order of the first line, the view, and last a typed colour,
  // which nothing else saves before the reload.
  for (const candidate of session.catalog.tags.filter((entry) => snap.on.includes(entry.id))) {
    const option = candidate.options.find((entry) => entry.type === "enum" && visible(entry, snap) && !entry.key.startsWith("@") && entry.choices.some(([choice]) => !same(choice, snap.values[entry.key])));
    if (!option) continue;
    const choice = option.choices.find(([value]) => !same(value, snap.values[option.key]))[0];
    await step(session, `before reloading: select ${candidate.id}`, `bt.palette(${J(candidate.id)})[0].click();`);
    snap = (await step(session, `before reloading: ${option.key} ← ${J(choice)}`, `bt.find("#detail-body", ${J(option.key)}, "button", ${J(J(choice))}).click();`)).snap;
    break;
  }
  if (snap.expanded && snap.rows.length >= 2) {
    const block = snap.rows.at(-1).at(-1);
    const onto = snap.rows[0].at(-1);
    snap = (await step(session, `before reloading: drag block ${block} onto the right half of ${onto}`, `bt.drag(bt.block(${J(block)}), bt.block(${J(onto)}), "after");`)).snap;
    const pinned = await step(session, "before reloading: pin a block to the right", `const b = window.__builder;
      const state = b.getState();
      const rows = b.model.visibleRows(state);
      const tag = b.catalog.tags.find((candidate) => b.model.isOn(state, candidate.id) && rows.some((row) => row.indexOf(b.model.place(state, candidate).block) > 0));
      if (!tag) return null;
      bt.palette(tag.id)[0].click();
      const pin = bt.$('#detail-body [data-move-block="pin"]');
      if (!pin) throw new Error("the detail panel of " + tag.id + " has no button to pin it to the right");
      pin.click();
      return b.model.place(b.getState(), tag).block;`);
    snap = pinned.snap;
    check(INV.reload, pinned.value === null || snap.state.rightAlign.includes(pinned.value), () => `${session.name}: pinning ${pinned.value} to the right left the right alignment at ${J(snap.state.rightAlign)}`);
  }
  const tag = session.catalog.tags.find((candidate) => !snap.on.includes(candidate.id));
  if (tag) snap = (await step(session, `before reloading: add ${tag.id}`, `bt.palette(${J(tag.id)})[0].click();`)).snap;
  if (snap.segments.length >= 2) {
    const [first, last] = [snap.segments[0], snap.segments.at(-1)];
    snap = (await step(session, `before reloading: drag piece ${last} onto the left half of ${first}`, `bt.drag(bt.piece(${J(last)}), bt.piece(${J(first)}), "before");`)).snap;
  }
  const selected = snap.selected;
  // A scenario and a width that change what the preview shows, so that losing them would show.
  const scenario = SCENARIOS.find((entry) => entry.id !== snap.scenario && !sameLines(nodeRender(session, snap.raw, entry.id, snap.width), snap.lines)) ?? SCENARIOS.find((entry) => entry.id !== snap.scenario);
  snap = (await step(session, `before reloading: scenario ${scenario.id}`, `bt.$$("#scenarios [data-scenario]").find((element) => element.dataset.scenario === ${J(scenario.id)}).click();`)).snap;
  const widths = await session.page.evaluate(`window.__bt.$$("#width option").map((option) => Number(option.value))`);
  const width = widths.find((candidate) => candidate !== snap.width && !sameLines(nodeRender(session, snap.raw, snap.scenario, candidate), snap.lines)) ?? widths.find((candidate) => candidate !== snap.width);
  if (width !== undefined) snap = (await step(session, `before reloading: width ${width}`, `const select = bt.$("#width"); select.value = ${J(String(width))}; select.dispatchEvent(new Event("change", { bubbles: true }));`)).snap;
  const themes = await session.page.evaluate(`window.__bt.$$("[data-theme]").map((element) => element.dataset.theme)`);
  const theme = themes.find((candidate) => candidate !== snap.theme);
  if (theme !== undefined) snap = (await step(session, `before reloading: terminal theme ${theme}`, `bt.$$("[data-theme]").find((element) => element.dataset.theme === ${J(theme)}).click();`)).snap;
  snap = (await step(session, "before reloading: notes", `bt.set(bt.$("#notes"), "notes kept across a reload");`)).snap;
  const role = session.catalog.colorRoles.find((entry) => snap.values[entry.key] !== "#3a7bd5");
  if (role) {
    snap = (await step(session, `before reloading: ${role.key} ← #3a7bd5`, `bt.set(bt.find("#whole-body", ${J(role.key)}, "color"), "#3a7bd5");`)).snap;
    check(INV.reload, snap.values[role.key] === "#3a7bd5", () => `${session.name}: typing #3a7bd5 for ${role.key} left ${J(snap.values[role.key])}`);
  }
  const before = snap;

  await reloadSession(session);
  snap = (await step(session, "reloading")).snap;
  const where = `${session.name}: after reloading`;
  check(INV.reload, same(observable(snap), observable(before)), () => `${where}: the page does not show the state it had: first difference at ${firstDifference(observable(snap), observable(before))}`);
  check(INV.reload, same(snap.lines, before.lines), () => `${where}: the preview is not the one before: ${linesDiff(snap.lines, before.lines)}`);
  check(INV.reload, snap.scenario === before.scenario && snap.width === before.width, () => `${where}: the view is scenario ${snap.scenario} at ${snap.width} columns, not ${before.scenario} at ${before.width}`);
  check(INV.reload, snap.theme === before.theme && snap.notes === before.notes, () => `${where}: the terminal theme is ${J(snap.theme)} and the notes ${J(snap.notes)}, not ${J(before.theme)} and ${J(before.notes)}`);
  check(INV.reload, snap.selected === selected, () => `${where}: the detail panel shows ${J(snap.selected)}, not ${J(selected)}`);

  // What another build of the page might have saved: ids and keys this build does not know, a value claude-hud
  // refuses, fields it never wrote. The page must come up without errors and keep what it does know.
  const injected = await session.page.evaluate(`(() => {
    const b = window.__builder;
    const target = JSON.stringify(b.getState());
    const catalog = b.catalog;
    const blocks = new Set(catalog.blocks.map((entry) => entry.id));
    const segments = new Set(catalog.segments.map((entry) => entry.id));
    const keys = new Set(b.boot.allKeys);
    const base = b.model.flat(b.model.fromCurrent());
    const now = b.model.flat(b.getState());
    const locate = (node, at) => {
      if (JSON.stringify(node) === target) return at;
      if (node && typeof node === "object") for (const [key, child] of Object.entries(node)) {
        const found = locate(child, [...at, key]);
        if (found) return found;
      }
      return null;
    };
    for (let index = 0; index < localStorage.length; index += 1) {
      const name = localStorage.key(index);
      let saved;
      try { saved = JSON.parse(localStorage.getItem(name)); } catch { continue; }
      const at = locate(saved, []);
      if (!at) continue;
      const done = [];
      let state = saved;
      for (const key of at) state = state[key];
      const walk = (node) => {
        if (Array.isArray(node)) {
          const flat = node.flat();
          if (node.length > 0 && node.every(Array.isArray) && flat.length > 0 && flat.every((id) => blocks.has(id))) { node[0].push("ghost-block"); node.push(["ghost-row-block"]); done.push("rows"); return; }
          if (node.length > 0 && node.every((id) => typeof id === "string" && blocks.has(id))) { node.push("ghost-block"); done.push("block list"); return; }
          if (node.length > 0 && node.every((id) => typeof id === "string" && segments.has(id))) { node.unshift("ghost-segment"); done.push("segments"); return; }
          node.forEach(walk);
          return;
        }
        if (!node || typeof node !== "object") return;
        const names = Object.keys(node);
        if (names.length > 0 && names.every((key) => keys.has(key))) {
          node["ghost.option"] = true;
          const victim = [...keys].find((key) => ["boolean", "string"].includes(typeof base[key]) && JSON.stringify(now[key]) === JSON.stringify(base[key]) && b.hud.checkValue(key, "ghost-value") !== null);
          if (victim) { node[victim] = "ghost-value"; done.push("options (unknown key, refused value for " + victim + ")"); }
          else done.push("options (unknown key)");
        }
        for (const child of Object.values(node)) walk(child);
      };
      walk(state);
      state.ghostField = { from: "another build" };
      // The selected tag lives outside the state; any copy of its id there becomes an unknown one.
      const selected = document.querySelector("#detail-body [data-remove]")?.dataset.remove;
      const rename = (node) => {
        if (!node || typeof node !== "object" || node === state) return;
        for (const [key, child] of Object.entries(node)) {
          if (child === selected) { node[key] = "ghost-tag"; done.push("selected tag"); } else rename(child);
        }
      };
      if (selected) rename(saved);
      saved.ghostTop = 1;
      localStorage.setItem(name, JSON.stringify(saved));
      return { name, done };
    }
    return null;
  })()`);
  if (!check(INV.reload, injected !== null, `${session.name}: no saved entry in localStorage holds the page's state, so a save from another build could not be simulated`)) return;
  for (const part of ["rows", "segments", "options", "selected tag"]) {
    check(INV.reload, injected.done.some((entry) => entry.startsWith(part)), () => `${session.name}: the saved state has no ${part} the test could recognise (it found ${J(injected.done)}); update the test if the saved shape changed`);
  }
  await reloadSession(session);
  snap = (await step(session, `reloading a save from another build (${injected.done.join(", ")})`)).snap;
  const there = `${session.name}: after reloading a save from another build`;
  check(INV.reload, !J(snap.state).includes("ghost"), () => `${there}: unknown ids or keys survived: ${clip(J(snap.state), 1500)}`);
  check(INV.reload, same(observable(snap), observable(before)), () => `${there}: the page does not show the state it had: first difference at ${firstDifference(observable(snap), observable(before))}`);
  check(INV.reload, same(snap.lines, before.lines), () => `${there}: the preview is not the one before: ${linesDiff(snap.lines, before.lines)}`);
  check(INV.reload, snap.selected === null, () => `${there}: the detail panel shows ${J(snap.selected)} for a tag id this build does not know`);

  // Saved data that is no state at all.
  for (const [label, text] of [["text that is not JSON", "{\"state\": "], ["JSON of the wrong shape", "{\"state\": 42, \"view\": [\"x\"]}"]]) {
    await session.page.evaluate(`localStorage.setItem(${J(injected.name)}, ${J(text)})`);
    await reloadSession(session);
    await step(session, `reloading a saved entry holding ${label}`);
  }
}

// ---------- 10: drag and drop ----------

async function dragChecks(session, baseRaw) {
  // The drags drop by position on the board, which a folded editor does not lay out.
  await openTune(session);
  let snap = (await step(session, "start from current for dragging", click("#start-current"))).snap;
  // Enough to drag: two rows on the board and two pieces in the first line, three where the catalog has them, so
  // that a piece dropped in the middle cannot pass for one that went to the front.
  for (const tag of session.catalog.tags) {
    if (snap.expanded && snap.rows.length >= 2 && snap.segments.length >= 3) break;
    if (snap.on.includes(tag.id)) continue;
    snap = (await step(session, `dragging: add ${tag.id}`, `bt.palette(${J(tag.id)})[0].click();`)).snap;
  }
  if (!check(INV.dnd, snap.expanded && snap.rows.length >= 2 && snap.segments.length >= 2, () => `${session.name}: could not get two rows and two first-line pieces to drag (rows ${J(snap.rows)}, pieces ${J(snap.segments)})`)) return;

  // A drop moves the dragged block or piece and nothing else.
  const without = (list, id) => list.map((members) => members.filter((member) => member !== id)).filter((members) => members.length > 0);
  const rows = snap.rows;
  const moving = rows.at(-1).at(-1);
  const onto = rows[0][0];
  let result = await step(session, `drag block ${moving} onto the right half of ${onto}`, `return bt.drag(bt.block(${J(moving)}), bt.block(${J(onto)}), "after");`);
  snap = result.snap;
  check(INV.dnd, result.value === true, () => `${session.name}: the board refused to let ${moving} drop onto ${onto}`);
  const row = snap.rows.find((candidate) => candidate.includes(onto));
  check(INV.dnd, row && row.indexOf(moving) === row.indexOf(onto) + 1, () => `${session.name}: after dropping ${moving} onto the right half of ${onto} the rows are ${J(snap.rows)}`);
  check(INV.dnd, same(without(snap.rows, moving), without(rows, moving)), () => `${session.name}: dropping ${moving} onto ${onto} also moved other blocks: ${J(rows)} became ${J(snap.rows)}`);
  // The left half of a block further down, inside its row where there is one: not a place any fixed rule would pick.
  const later = snap.rows.slice(1).flatMap((members) => members.map((id, at) => ({ id, at })));
  const below = (later.find(({ at }) => at > 0) ?? later[0])?.id;
  if (below !== undefined) {
    const earlier = snap.rows;
    const lifted = snap.rows[0].at(-1);
    result = await step(session, `drag block ${lifted} onto the left half of ${below}`, `return bt.drag(bt.block(${J(lifted)}), bt.block(${J(below)}), "before");`);
    snap = result.snap;
    const landed = snap.rows.find((candidate) => candidate.includes(below));
    check(INV.dnd, result.value === true && landed !== undefined && landed.indexOf(lifted) === landed.indexOf(below) - 1, () => `${session.name}: after dropping ${lifted} onto the left half of ${below} the rows are ${J(snap.rows)} (they were ${J(earlier)})`);
    check(INV.dnd, same(without(snap.rows, lifted), without(earlier, lifted)), () => `${session.name}: dropping ${lifted} onto ${below} also moved other blocks: ${J(earlier)} became ${J(snap.rows)}`);
  }
  await copyAndCheck(session, `after dragging ${moving}`, baseRaw, INV.dnd);

  // Between the rows: the gap above the first row makes a row of its own at the top, the gap after the last row
  // one at the bottom, and a row's free space takes the block at its end. Everything else stays where it was.
  const mover = snap.rows.at(-1).at(-1);
  const drops = [
    ["the gap above the first row", `bt.$$("#board-body .gap").find((gap) => gap.dataset.gapBefore === ${J(snap.rows[0][0])})`, (rows) => same(rows[0], [mover])],
    ["the gap below the last row", `bt.$$("#board-body .gap").find((gap) => gap.dataset.gapEnd)`, (rows) => same(rows.at(-1), [mover])],
    ["the free space of the first row", `bt.$$("#board-body [data-row-last]")[0]`, (rows, earlier) => same(rows[0], [...earlier[0].filter((member) => member !== mover), mover])]
  ];
  for (const [label, target, landed] of drops) {
    const earlier = snap.rows;
    result = await step(session, `drag block ${mover} into ${label}`, `const target = ${target}; if (!target) throw new Error("the board has no ${label}"); return bt.drag(bt.block(${J(mover)}), target, "middle");`);
    snap = result.snap;
    check(INV.dnd, result.value === true && landed(snap.rows, earlier), () => `${session.name}: after dropping ${mover} into ${label} the rows are ${J(snap.rows)} (they were ${J(earlier)})`);
    check(INV.dnd, same(without(snap.rows, mover), without(earlier, mover)), () => `${session.name}: dropping ${mover} into ${label} also moved other blocks: ${J(earlier)} became ${J(snap.rows)}`);
  }
  await copyAndCheck(session, `after dragging ${mover} between rows`, baseRaw, INV.dnd);

  // Onto the second piece where there are three, so that a piece sent to the front does not pass.
  const pieces = snap.segments;
  const first = pieces[pieces.length >= 3 ? 1 : 0];
  const last = pieces.at(-1);
  result = await step(session, `drag piece ${last} onto the left half of ${first}`, `return bt.drag(bt.piece(${J(last)}), bt.piece(${J(first)}), "before");`);
  snap = result.snap;
  check(INV.dnd, result.value === true, () => `${session.name}: the board refused to let ${last} drop onto ${first}`);
  check(INV.dnd, snap.segments.indexOf(last) === snap.segments.indexOf(first) - 1, () => `${session.name}: after dropping ${last} onto the left half of ${first} the first line is ${J(snap.segments)}`);
  check(INV.dnd, same(snap.segments.filter((id) => id !== last), pieces.filter((id) => id !== last)), () => `${session.name}: dropping ${last} onto ${first} also moved other pieces: ${J(pieces)} became ${J(snap.segments)}`);
  await copyAndCheck(session, `after dragging ${last}`, baseRaw, INV.dnd);

  // The detail panel's position buttons, the way to arrange without dragging: each moves the selected tag's block
  // or piece one place, as a drop there would, and is disabled where there is no such place.
  const places = await session.page.evaluate(`(() => { const b = window.__builder; const state = b.getState(); return b.catalog.tags.filter((tag) => b.model.isOn(state, tag.id)).map((tag) => ({ id: tag.id, ...b.model.place(state, tag) })); })()`);
  const blockTag = places.find((place) => snap.rows.some((members, index) => index > 0 && members.length > 1 && members.includes(place.block))) ?? places.find((place) => snap.rows.flat().includes(place.block));
  const pieceTag = places.find((place) => snap.segments.indexOf(place.segment) > 0);
  const press = async (tagId, button, expected, now) => {
    const result = await step(session, `${tagId}: position button ${button}`, `bt.palette(${J(tagId)})[0].click(); const button = bt.$(${J(`#detail-body [${button}]`)}); if (!button) throw new Error(${J(`the detail panel of ${tagId} has no [${button}] button`)}); if (button.disabled) return "disabled"; button.click(); return "clicked";`);
    check(INV.dnd, result.value === (expected === null ? "disabled" : "clicked"), () => `${session.name}: ${tagId}'s [${button}] button is ${result.value} where ${expected === null ? "there is no place to move to" : "there is one"}`);
    check(INV.dnd, same(now(result.snap), expected ?? now(snap)), () => `${session.name}: after ${tagId}'s [${button}] button the board is ${J(now(result.snap))}, not ${J(expected ?? now(snap))}`);
    snap = result.snap;
  };
  if (blockTag) {
    const block = blockTag.block;
    // Split first, so that the join that follows has a row other than the first one to join.
    for (const action of ["split", "join", "up", "down", "up"]) {
      const current = snap.rows;
      const at = current.findIndex((members) => members.includes(block));
      const alone = current[at].length === 1;
      const rest = current.map((members) => members.filter((id) => id !== block));
      const put = (list, index) => [...list.slice(0, index), [block], ...list.slice(index)];
      const kept = rest.filter((members) => members.length > 0);
      const expected = {
        join: at === 0 ? null : rest.map((members, index) => (index === at - 1 ? [...members, block] : members)).filter((members) => members.length > 0),
        split: alone ? null : put(rest, at + 1),
        up: alone ? (at === 0 ? null : put(kept, at - 1)) : put(rest, at),
        down: alone ? (at === current.length - 1 ? null : put(kept, at + 1)) : put(rest, at + 1)
      }[action];
      await press(blockTag.id, `data-move-block="${action}"`, expected, (state) => state.rows);
    }
  }
  if (pieceTag) {
    for (const [direction, offset] of [["left", -1], ["right", 1]]) {
      const order = snap.segments;
      const at = order.indexOf(pieceTag.segment);
      const to = at + offset;
      const expected = to < 0 || to >= order.length ? null : order.map((id, index) => (index === at ? order[to] : index === to ? order[at] : id));
      await press(pieceTag.id, `data-move-seg="${direction}"`, expected, (state) => state.segments);
    }
  }
  check(INV.dnd, blockTag !== undefined && pieceTag !== undefined, () => `${session.name}: no tag on the board to try the position buttons with (rows ${J(snap.rows)}, pieces ${J(snap.segments)})`);

  // The single-line layout has no rows to arrange: the board says so and keeps only the first-line pieces.
  const layout = await session.page.evaluate("window.__bt.layoutSwitch()");
  if (!check(INV.dnd, layout !== null, `${session.name}: no global choice switches to the single-line layout`)) return;
  snap = (await step(session, `single-line layout via ${layout.key}=${layout.value}`, `bt.find("#whole-body", ${J(layout.key)}, "button", ${J(layout.value)}).click();`)).snap;
  const board = await session.page.evaluate(`({ blocks: window.__bt.$$("#board-body [data-block]").length, pieces: window.__bt.$$("#board-body [data-seg]").map((element) => element.dataset.seg), text: window.__bt.seen("#board-body") })`);
  check(INV.dnd, !snap.expanded && board.blocks === 0, () => `${session.name}: single-line layout: the board still offers ${board.blocks} blocks to arrange in rows`);
  check(INV.dnd, board.text.length > 0, () => `${session.name}: single-line layout: the board shows no hint`);
  check(INV.dnd, same([...board.pieces].sort(), [...snap.segments].sort()), () => `${session.name}: single-line layout: the board's pieces ${J(board.pieces)} are not the first line's ${J(snap.segments)}`);
  if (snap.segments.length >= 2) {
    const line = snap.segments;
    const a = line[line.length >= 3 ? 1 : 0];
    const b = line.at(-1);
    result = await step(session, `single-line layout: drag piece ${b} onto the left half of ${a}`, `return bt.drag(bt.piece(${J(b)}), bt.piece(${J(a)}), "before");`);
    snap = result.snap;
    check(INV.dnd, result.value === true && snap.segments.indexOf(b) === snap.segments.indexOf(a) - 1, () => `${session.name}: single-line layout: after dropping ${b} onto the left half of ${a} the first line is ${J(snap.segments)}`);
    check(INV.dnd, same(snap.segments.filter((id) => id !== b), line.filter((id) => id !== b)), () => `${session.name}: single-line layout: dropping ${b} onto ${a} also moved other pieces: ${J(line)} became ${J(snap.segments)}`);
    await copyAndCheck(session, `single-line layout, after dragging ${b}`, baseRaw, INV.dnd);
  }
  await step(session, "back to the multi-line layout", `bt.find("#whole-body", ${J(layout.key)}, "button", ${J(layout.back)}).click();`);
}

// ---------- 9 and 10: a board with no rows ----------

/**
 * The elements the catalog marks `tail` can leave the rows for the last row and come back. A config that lists only
 * such elements, all dragged there, leaves a board with no rows at all; the saved state then holds no rows, and a
 * reload must bring back that board, not the rows of the config it started from.
 */
async function emptyBoardChecks(session) {
  session.inv = INV.dnd;
  await openTune(session);
  const tails = session.catalog.blocks.filter((block) => block.tail).map((block) => block.id);
  // A switch in each such element: the config lists the first one and leaves the others in the last row.
  const switches = tails.map((id) => session.catalog.tags.find((tag) => tag.block === id && tag.flag !== undefined)).filter(Boolean);
  if (!check(INV.dnd, switches.length > 0, `${session.name}: no tag with a switch lives in an element that can go to the last row, so a board with no rows could not be made; update the test if the catalog changed`)) return;
  const listed = switches[0].block;
  const raw = {};
  setPath(raw, "elementOrder", [listed]);
  for (const tag of switches) setPath(raw, tag.flag, true);
  if ((await importText(session, `import a config that lists only ${listed}`, JSON.stringify(raw))).thrown) return;
  let snap = (await step(session, `start from current with only ${listed} listed`, click("#start-current"))).snap;
  if (!snap.expanded) {
    const layout = await session.page.evaluate("window.__bt.layoutSwitch()");
    if (layout) snap = (await step(session, `multi-line layout via ${layout.key}=${layout.value}`, `bt.find("#whole-body", ${J(layout.key)}, "button", ${J(layout.value)}).click();`)).snap;
  }
  if (!check(INV.dnd, snap.expanded && snap.rows.length > 0 && snap.rows.flat().every((id) => tails.includes(id)), () => `${session.name}: with only ${listed} listed and ${switches.map((tag) => tag.flag).join(", ")} on, the board should show rows of elements that can go to the last row, but it shows ${snap.expanded ? J(snap.rows) : "the single-line layout"}`)) return;
  const lastRow = () => session.page.evaluate(`window.__bt.$$("#board-body [data-tail] [data-block]").map((element) => element.dataset.block)`);
  // A block waiting in the last row joins a row like any other.
  const waiting = (await lastRow()).find((id) => !snap.rows.flat().includes(id));
  if (waiting !== undefined) {
    const onto = snap.rows[0].at(-1);
    const result = await step(session, `drag block ${waiting} from the last row onto the right half of ${onto}`, `return bt.drag(bt.block(${J(waiting)}), bt.block(${J(onto)}), "after");`);
    snap = result.snap;
    const row = snap.rows.find((members) => members.includes(onto));
    const last = await lastRow();
    check(INV.dnd, result.value === true && row !== undefined && row.indexOf(waiting) === row.indexOf(onto) + 1 && !last.includes(waiting), () => `${session.name}: after dropping ${waiting} from the last row onto the right half of ${onto} the rows are ${J(snap.rows)} and the last row holds ${J(last)}`);
  }
  for (const id of snap.rows.flat()) {
    const result = await step(session, `drag block ${id} into the last row`, `const target = bt.$("#board-body [data-tail]"); if (!target) throw new Error("the board has no last row"); return bt.drag(bt.block(${J(id)}), target, "middle");`);
    snap = result.snap;
    const last = await lastRow();
    check(INV.dnd, result.value === true && !snap.rows.flat().includes(id) && last.includes(id), () => `${session.name}: after dropping ${id} into the last row the rows are ${J(snap.rows)} and the last row holds ${J(last)}`);
  }
  if (!check(INV.dnd, snap.rows.length === 0, () => `${session.name}: with every element dragged into the last row the board still shows the rows ${J(snap.rows)}`)) return;
  await copyAndCheck(session, "with every element in the last row", raw, INV.dnd);
  const before = snap;

  session.inv = INV.reload;
  await reloadSession(session);
  snap = (await step(session, "reloading a board with no rows")).snap;
  const where = `${session.name}: after reloading a board with no rows`;
  check(INV.reload, same(observable(snap), observable(before)), () => `${where}: the page does not show the state it had: first difference at ${firstDifference(observable(snap), observable(before))}`);
  check(INV.reload, same(snap.lines, before.lines), () => `${where}: the preview is not the one before: ${linesDiff(snap.lines, before.lines)}`);
  await step(session, "clear the imported config", `bt.click("#import-clear"); bt.click("#start-current");`);
}

// ---------- 11: width and scenarios ----------

async function viewChecks(session) {
  await openTune(session);
  await step(session, "start from current for the view", click("#start-current"));
  const widths = await session.page.evaluate(`window.__bt.$$("#width option").map((option) => option.value)`);
  check(INV.view, widths.length > 0, `${session.name}: #width offers no widths`);
  for (const width of widths) {
    const { snap } = await step(session, `width ${width}`, `const select = bt.$("#width"); select.value = ${J(width)}; select.dispatchEvent(new Event("change", { bubbles: true }));`);
    check(INV.view, snap.width === Number(width), () => `${session.name}: after choosing width ${width} the page shows ${snap.width}`);
  }
  for (const scenario of SCENARIOS) {
    const { snap } = await step(session, `scenario ${scenario.id}`, `bt.$$("#scenarios [data-scenario]").find((element) => element.dataset.scenario === ${J(scenario.id)}).click();`);
    check(INV.view, snap.scenario === scenario.id, () => `${session.name}: after clicking scenario ${scenario.id} the page marks ${J(snap.scenario)}`);
  }
  const themes = await session.page.evaluate(`window.__bt.$$("[data-theme]").map((element) => element.dataset.theme)`);
  // Each terminal theme is marked when picked and gives the preview a background of its own.
  const backgrounds = {};
  for (const theme of themes) {
    const { value, snap } = await step(session, `terminal theme ${theme}`, `bt.$$("[data-theme]").find((element) => element.dataset.theme === ${J(theme)}).click(); return getComputedStyle(bt.$("#preview")).backgroundColor;`);
    check(INV.view, snap.theme === theme, () => `${session.name}: after clicking terminal theme ${theme} the page marks ${J(snap.theme)}`);
    backgrounds[theme] = value;
  }
  check(INV.view, new Set(Object.values(backgrounds)).size === themes.length, () => `${session.name}: the terminal themes do not each give the preview its own background: ${J(backgrounds)}`);
}

// ---------- the hosted page ----------

/**
 * Every path of this machine the hosted page could have picked up, and the mark of the HUD config planted for its
 * build, in the HTML, in the modules it packs and in the version.json published beside it.
 */
function machinePaths(file) {
  const html = fs.readFileSync(file, "utf8");
  let text = html;
  const version = path.join(path.dirname(file), "version.json");
  if (fs.existsSync(version)) text += "\n" + fs.readFileSync(version, "utf8");
  const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html);
  if (map) {
    for (const url of Object.values(JSON.parse(map[1]).imports ?? {})) {
      if (typeof url !== "string" || !url.startsWith("data:")) continue;
      const comma = url.indexOf(",");
      const meta = url.slice(5, comma);
      text += "\n" + (meta.endsWith(";base64") ? Buffer.from(url.slice(comma + 1), "base64").toString("utf8") : decodeURIComponent(url.slice(comma + 1)));
    }
  }
  const real = (place) => {
    try {
      return fs.realpathSync(place);
    } catch {
      return place;
    }
  };
  const candidates = new Set([pluginDir, real(pluginDir), REPO, real(REPO), os.homedir(), real(os.homedir()), process.cwd(), work, real(work), BUILDER_MARK].map((place) => place.replace(/[\\/]+$/, "")));
  const found = [];
  for (const place of candidates) {
    if (place.length < 5) continue;
    for (let at = text.indexOf(place); at >= 0; at = text.indexOf(place, at + 1)) {
      // Only the whole path counts, not a longer name that starts the same.
      if (!/[\w.-]/.test(text[at + place.length] ?? "")) {
        found.push(`${place} in …${J(text.slice(Math.max(0, at - 40), at + place.length + 40))}…`);
        break;
      }
    }
  }
  return found;
}

async function hostedChecks(session, file, fixtures) {
  await openTune(session);
  const leaks = machinePaths(file);
  check(INV.import, leaks.length === 0, () => `${session.name}: the hosted page contains paths or the HUD config of the machine that built it: ${leaks.join("; ")}`);
  const boot = await session.page.evaluate(`({ rawConfig: window.HUD_BUILDER.rawConfig, columns: window.HUD_BUILDER.columns, widths: window.__bt.$$("#width option").map((option) => Number(option.value)) })`);
  check(INV.import, same(boot.rawConfig, {}) && boot.columns === null && !boot.widths.includes(BUILDER_COLUMNS), () => `${session.name}: the hosted page took the HUD config or the terminal width of the machine that built it: HUD_BUILDER.rawConfig is ${clip(J(boot.rawConfig), 300)}, HUD_BUILDER.columns ${J(boot.columns)}, the widths offered ${J(boot.widths)}`);
  const defaults = session.node.config.mergeConfig({});
  const pageDefaults = await session.page.evaluate("window.__builder.hud.mergeConfig({})");
  const base = await session.page.evaluate("window.HUD_BUILDER.base");
  check(INV.import, same(base, defaults) && same(pageDefaults, defaults), () => `${session.name}: the hosted page's base is not claude-hud's defaults: first difference at ${firstDifference(base, defaults)}`);
  const [name, raw] = fixtures[0];
  await importText(session, `hosted: import ${name}`, JSON.stringify(raw));
  await startCurrent(session, raw, INV.import);
  const { snap } = await step(session, "hosted: clear the imported config", `bt.click("#import-clear"); bt.click("#start-current");`);
  let expected;
  try {
    expected = nodeRender(session, {}, snap.scenario, snap.width);
  } catch (error) {
    fail(INV.import, `${session.name}: claude-hud's renderer throws on its own defaults: ${error.message}`);
    return;
  }
  check(INV.import, snap.diff.length === 0 && sameLines(snap.lines, expected), () => `${session.name}: after #import-clear the hosted page is not back on the plugin's defaults: ${snap.diff.length} changes; ${linesDiff(snap.lines, expected)}`);
}

// ---------- 4: keys the page has never heard of ----------

async function newcomerChecks(session) {
  const catalog = session.catalog;
  for (const newcomer of NEWCOMERS) {
    const option = catalog.unsorted.find((candidate) => candidate.key === newcomer.key);
    if (!check(INV.unsorted, option !== undefined, () => `${session.name}: ${newcomer.key}, new in the doctored claude-hud, is not among the page's unsorted options (${J(catalog.unsorted.map((entry) => entry.key))})`)) continue;
    const type = kindsFor(option.type).includes("json") ? "json" : option.type;
    check(INV.unsorted, type === newcomer.type, () => `${session.name}: the page treats ${newcomer.key} as ${option.type}, but its accepts text (${J(session.node.schema.find((entry) => entry.key === newcomer.key)?.accepts)}) makes it ${newcomer.type}`);
  }
  await openTune(session);
  let snap = (await step(session, "start from current for the new keys", click("#start-current"))).snap;
  const present = await session.page.evaluate(`window.__bt.$("#unsorted-body") ? window.__bt.keysIn("#unsorted-body") : null`);
  if (!check(INV.unsorted, present !== null, `${session.name}: the page has unsorted options but no #unsorted-body`)) return;
  await controlsMatch(session, "#unsorted-body", catalog.unsorted, snap, "unsorted settings", INV.unsorted);
  for (const option of catalog.unsorted) {
    session.inv = INV.options;
    await exercise(session, "#unsorted-body", option, "new keys");
    session.inv = INV.unsorted;
  }
  // Each new key changed through its control, then exported, validated and drawn.
  for (const newcomer of NEWCOMERS) {
    snap = (await step(session, `new keys: before ${newcomer.key}`)).snap;
    const now = snap.values[newcomer.key];
    if (newcomer.type === "enum") {
      const value = newcomer.valid.find((candidate) => !same(candidate, now));
      snap = (await step(session, `new keys: ${newcomer.key} ← ${J(value)}`, `bt.find("#unsorted-body", ${J(newcomer.key)}, "button", ${J(J(value))}).click();`)).snap;
      check(INV.unsorted, same(snap.values[newcomer.key], value), () => `${session.name}: clicking ${J(value)} for ${newcomer.key} left ${J(snap.values[newcomer.key])}`);
    } else if (newcomer.type === "number") {
      const value = now === newcomer.max ? newcomer.min : newcomer.max;
      snap = (await step(session, `new keys: ${newcomer.key} ← ${value}`, `bt.set(bt.find("#unsorted-body", ${J(newcomer.key)}, "number"), ${J(String(value))});`)).snap;
      check(INV.unsorted, snap.values[newcomer.key] === value, () => `${session.name}: typing ${value} for ${newcomer.key} left ${J(snap.values[newcomer.key])}`);
    } else {
      // Values the doctored claude-hud refuses, typed as JSON; then values it takes, typed without their quotes,
      // which is not JSON and so must be refused too.
      const attempts = [
        ...newcomer.invalid.map((wrong) => ({ text: J(wrong), why: "which the doctored claude-hud refuses" })),
        ...newcomer.valid.filter((good) => typeof good === "string" && !same(good, now) && !isJson(good)).map((good) => ({ text: good, why: "which is not JSON without its quotes" }))
      ];
      for (const { text, why } of attempts) {
        // The field first gets its own value back, so the problem shown is this value's.
        const field = `bt.find("#unsorted-body", ${J(newcomer.key)}, "json")`;
        const { value, snap: after } = await step(session, `new keys: ${newcomer.key} ← ${text} (refused)`, `bt.set(${field}, ${J(J(now))}); const shown = bt.seen("#unsorted-body"); const state = JSON.stringify(window.__builder.getState()); bt.set(${field}, ${J(text)}); return { before: shown, after: bt.seen("#unsorted-body"), state };`);
        check(INV.unsorted, value && J(after.state) === value.state && value.before !== value.after, () => `${session.name}: typing ${text}, ${why}, for ${newcomer.key} changed the state or showed no problem`);
        snap = after;
      }
      const value = newcomer.valid.find((candidate) => !same(candidate, now));
      snap = (await step(session, `new keys: ${newcomer.key} ← ${J(value)}`, `bt.set(bt.find("#unsorted-body", ${J(newcomer.key)}, "json"), ${J(J(value))});`)).snap;
      check(INV.unsorted, same(snap.values[newcomer.key], value), () => `${session.name}: typing ${J(value)} for ${newcomer.key} left ${J(snap.values[newcomer.key])}`);
    }
  }
  const lines = await copyAndCheck(session, "new keys changed", {}, INV.unsorted);
  if (lines) {
    for (const newcomer of NEWCOMERS) {
      check(INV.unsorted, lines.some((line) => line.startsWith(`${newcomer.key}=`)), () => `${session.name}: the copied text has no line for ${newcomer.key}: ${clip(J(lines), 1200)}`);
    }
  }
}

// ---------- 12: the styles, the copy step and the folded editor ----------

// The page draws every card's picture at CARD_COLUMNS columns, whatever the preview's width, and never at a width
// the config forces; each picture is compared with claude-hud's own render at that width.
// The sticky HUD stays at the top while the visitor scrolls the cards under it. In a desktop window it must take
// less than this share of the height: generous, since the tallest style leaves far more of a 1440×1000 window free,
// yet small enough to catch a HUD that hides the very cards it is there to preview.
const STAGE_SHARE = 0.6;
const sizeOf = (layout) => `${layout.window.width}×${layout.window.height}`;

/**
 * Clicks a style card where a visitor would, in its middle once it is scrolled into view: whatever the page shows at
 * that point takes the click, so a card hidden under the sticky HUD or the tray does not count as clicked. (A card
 * under something else is still clicked itself, so that the checks after it can go on; `onCard` says it was hidden.)
 */
function clickCard(session, id, label) {
  return step(session, label, `const card = bt.$$("#styles-body [data-style]").find((element) => element.dataset.style === ${J(id)});
    if (!card) throw new Error("there is no card for the style " + ${J(id)});
    card.scrollIntoView({ block: "center", inline: "nearest" });
    const box = card.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const hit = document.elementFromPoint(x, y);
    const onCard = hit !== null && card.contains(hit);
    (onCard ? hit : card).click();
    return { onCard, hit: bt.name(hit), x: Math.round(x), y: Math.round(y), layout: bt.layout(), exported: window.__builder.exportText() };`);
}

/** The page is no wider than the window, so it never scrolls sideways. */
function pageWidthCheck(at, layout) {
  check(INV.styles, layout.scrollWidth <= layout.clientWidth, () => `${at}: in a ${sizeOf(layout)} window the page is ${layout.scrollWidth} px wide (the window ${layout.clientWidth} px), so it scrolls sideways`);
}

/** The words that mark the card in use show on that card and on no other. */
function cardMarkCheck(at, layout) {
  const wrong = layout.cards.filter((card) => card.mark === null || (card.mark !== "none") !== (card.pressed === "true"));
  check(INV.styles, wrong.length === 0, () => `${at}: in a ${sizeOf(layout)} window the in-use mark (.style-now) is wrong on ${J(wrong.map((card) => ({ id: card.id, pressed: card.pressed, display: card.mark })))}`);
}

/** The cards stand in `columns` columns, every picture shows all its lines, and with `fit` every line fits its picture. */
function galleryChecks(at, layout, columns, fit) {
  const lefts = [...new Set(layout.cards.map((card) => Math.round(card.left)))].sort((a, b) => a - b);
  check(INV.styles, lefts.length === columns, () => `${at}: in a ${sizeOf(layout)} window the cards stand in ${lefts.length} column(s), their left edges at ${J(lefts)} px, not in ${columns}`);
  for (const card of layout.cards) {
    const picture = card.picture;
    if (!check(INV.styles, picture !== null, () => `${at}: the card of ${card.id} has no picture`)) continue;
    check(INV.styles, picture.scrollHeight <= picture.clientHeight + 1, () => `${at}: in a ${sizeOf(layout)} window the picture of ${card.id} needs ${picture.scrollHeight} px of height and has ${picture.clientHeight} px, so its last lines are cut off`);
    if (fit) check(INV.styles, picture.widest <= picture.inner + 1, () => `${at}: in a ${sizeOf(layout)} window the widest line of ${card.id}'s picture takes ${picture.widest.toFixed(1)} px, but the picture has ${picture.inner.toFixed(1)} px inside its padding (its text at ${picture.fontSize} px), so the line is cut off`);
  }
}

/**
 * A visitor's first look at the hosted page, then what each card and the copy step do, how the page lays out in a
 * desktop and a phone window, and the folded editor: opened and closed by its summary, kept across a reload, and
 * opened by the copy step's link to the paste box. What each style gives is worked out here in Node by the model
 * the page runs, from claude-hud's own defaults, and every picture is compared with claude-hud's own render.
 */
async function styleChecks(session, file) {
  const inv = INV.styles;
  const node = session.node;
  const styles = session.catalog.styles ?? [];
  const ids = styles.map((style) => style.id);
  check(inv, same(styles, node.catalog.styles ?? []), () => `${session.name}: the page's styles are not the ones built here from the plugin: first difference at ${firstDifference(styles, node.catalog.styles ?? [])}`);
  if (!check(inv, styles.length > 0, `${session.name}: the page knows no styles, so it has no cards to pick from`)) return;
  const plain = styles.filter((style) => style.plain).map((style) => style.id);
  if (!check(inv, plain.length > 0, () => `${session.name}: none of the styles ${J(ids)} is the plugin's own look, so a first visit has no card to mark as in use`)) return;
  // The page gets claude-hud's defaults as JSON, inside the page, and the model here gets them the same way.
  const model = createModel({ base: JSON.parse(JSON.stringify(node.config.mergeConfig({}))), allKeys: node.allKeys, catalog: node.catalog, check: node.config.checkValue, rawConfig: {}, merge: node.config.mergeConfig });
  const gives = new Map(styles.map((style) => [style.id, JSON.parse(JSON.stringify(model.raw(model.styled(style.id))))]));
  // Every setting some style changes. The text to copy for a style states them all, changed by that style or not.
  const pins = model.stylePins();
  check(inv, pins.length > 0, `${session.name}: no style changes any setting, so what the copied text keeps went unchecked`);

  // ---- a first visit: the plugin's own look, its card marked, the editor and the tray folded away ----
  // (Errors the page reported while it loaded fail this first step, as they would any other.)
  const first = await step(session, "a first visit", "return { layout: bt.layout(), exported: window.__builder.exportText() };");
  if (!first.value) return;
  const facts = first.value.layout;
  const plainExport = first.value.exported;
  const visit = `${session.name}: on a first visit`;
  check(inv, same(facts.cards.map((card) => card.id), ids), () => `${visit}: the cards are ${J(facts.cards.map((card) => card.id))}, but the page knows the styles ${J(ids)}`);
  check(inv, same(first.snap.pressedStyles, [plain[0]]), () => `${visit}: the cards marked as in use are ${J(first.snap.pressedStyles)}, not just ${plain[0]}, the plugin's own look`);
  check(inv, facts.tuneOpen === false && facts.bodyTune === "closed" && facts.editorShown === false, () => `${visit}: the editor is not folded away: #tune is ${facts.tuneOpen ? "open" : "closed"}, body[data-tune] says ${J(facts.bodyTune)}, and the editor is ${facts.editorShown ? "" : "not "}drawn`);
  check(inv, facts.tray === "none", () => `${visit}: the tray is displayed (${J(facts.tray)}) while the editor it belongs to is folded away`);
  check(inv, first.snap.copyMainDisabled === false, () => `${visit}: #copy-main is ${first.snap.copyMainDisabled === null ? "missing" : "disabled"}`);
  check(inv, first.snap.lines.length > 0, () => `${visit}: the preview is empty: ${J(first.snap.dom)}`);
  // Each picture is claude-hud's own render of its style, in the first scenario at the cards' width.
  const pictures = await session.page.evaluate(`window.__bt.$$("#styles-body [data-style]").map((card) => ({ id: card.dataset.style, lines: window.__builder.styleLines(card.dataset.style), shown: window.__bt.$$(".style-term .ln", card).map((line) => line.textContent) }))`);
  for (const picture of pictures) {
    if (!gives.has(picture.id)) continue;
    let expected;
    try {
      expected = nodeRender(session, { ...gives.get(picture.id), forceMaxWidth: false }, SCENARIOS[0].id, CARD_COLUMNS);
    } catch (error) {
      fail(inv, `${session.name}: claude-hud's renderer throws on the style ${picture.id}: ${error.message}`);
      continue;
    }
    check(inv, expected.length > 0, () => `${session.name}: claude-hud draws nothing for the style ${picture.id} in the scenario ${SCENARIOS[0].id}, so its card has an empty picture`);
    check(inv, sameLines(picture.lines, expected), () => `${session.name}: the picture on the card of ${picture.id} is not claude-hud's render of the style at ${CARD_COLUMNS} columns: ${linesDiff(picture.lines, expected)}`);
    check(inv, same(picture.shown, picture.lines.map(stripAnsi)), () => `${session.name}: the card of ${picture.id} shows ${J(picture.shown)}, but its picture has the lines ${J(picture.lines.map(stripAnsi))}`);
  }
  pageWidthCheck(visit, facts);
  // Two cards side by side at a desktop size.
  galleryChecks(visit, facts, Math.min(2, styles.length), true);
  cardMarkCheck(visit, facts);
  // The plugin's own look changes nothing, and #copy-main copies the same as #copy would: the header, and every
  // setting the styles change at the plugin's own value, for whoever comes back to this look from another style.
  const firstCopy = await copyAndCheck(session, "a first visit, with #copy-main", {}, inv, "#copy-main");
  if (firstCopy) {
    const parts = copyParts(firstCopy.join("\n"));
    check(inv, parts.changes.length === 0 && same(parts.kept.map((line) => line.slice(0, line.indexOf("="))), pins), () => `${visit}: the copied text has ${parts.changes.length} changes and keeps ${J(parts.kept.map((line) => line.slice(0, line.indexOf("="))))}, not no change and the settings the styles change, ${J(pins)}`);
  }

  // ---- each card, clicked where a visitor clicks it ----
  let tallest = null;
  let lastPressed = null;
  // The config the text copied for the card before makes, starting from the plugin's defaults.
  let before = null;
  for (const style of styles) {
    const { value, snap } = await clickCard(session, style.id, `clicking the card of ${style.id}`);
    if (!value) continue;
    const there = `${session.name}: after clicking the card of ${style.id}`;
    lastPressed = snap.pressedStyles[0] ?? null;
    check(inv, value.onCard, () => `${there}: the middle of the card, at (${value.x}, ${value.y}) in the window, shows ${value.hit ?? "nothing"} instead, so a click there misses the card (the sticky HUD is ${Math.round(value.layout.stage)} px tall)`);
    const twin = model.styleOf(model.styled(style.id));
    check(inv, same(snap.pressedStyles, [style.id]), () => `${there}: the cards marked as in use are ${J(snap.pressedStyles)}${twin !== style.id ? `; the style ${twin} comes first and gives the very same config, so this card can never be marked` : ""}`);
    const raw = gives.get(style.id);
    check(inv, isDeepStrictEqual(snap.raw, raw), () => `${there}: the page holds another config than the style gives: first difference at ${firstDifference(snap.raw, raw)}`);
    let drawn = null;
    try {
      drawn = nodeRender(session, raw, snap.scenario, snap.width);
    } catch (error) {
      fail(inv, `${there}: claude-hud's renderer throws on the style's config: ${error.message}`);
    }
    if (drawn) check(inv, sameLines(snap.lines, drawn), () => `${there}: the preview (scenario ${snap.scenario}, width ${snap.width}) is not claude-hud's render of the style: ${linesDiff(snap.lines, drawn)}`);
    check(inv, snap.selected === null, () => `${there}: the detail panel shows ${J(snap.selected)}, though picking a style selects no tag`);
    if (style.plain) check(inv, value.exported === plainExport, () => `${there}: the text to copy is not the first visit's, though this style is the plugin's own look too: ${J(value.exported)}, not ${J(plainExport)}`);
    else check(inv, value.exported !== plainExport, () => `${there}: the text to copy is the same as for ${plain[0]}, the plugin's own look: ${J(value.exported)}`);
    // The text states every setting some style changes, so nothing of a style applied before stays behind: pasted
    // over the config the previous card's text makes, it gives the HUD this card's preview shows.
    const parts = copyParts(value.exported);
    const settings = [...parts.changes, ...parts.kept];
    const stated = settings.map((line) => line.slice(0, line.indexOf("=")));
    const unstated = pins.filter((key) => !stated.includes(key));
    check(inv, unstated.length === 0, () => `${there}: the text to copy does not state ${J(unstated)}, which other styles change, so their values would stay behind`);
    if (before !== null) {
      let over = null;
      try {
        over = nodeRender(session, applyLines(before.raw, settings), snap.scenario, snap.width);
      } catch (error) {
        fail(inv, `${there}: claude-hud's renderer throws on the text to copy applied over the style ${before.id}: ${error.message}`);
      }
      if (over) check(inv, sameLines(snap.lines, over), () => `${there}: pasted over the config the text of ${before.id} makes, the text to copy does not draw the preview: ${linesDiff(snap.lines, over)}`);
    }
    before = { id: style.id, raw: applyLines({}, settings) };
    const layout = value.layout;
    pageWidthCheck(there, layout);
    cardMarkCheck(there, layout);
    if (typeof layout.stage === "number" && (tallest === null || layout.stage > tallest.height)) tallest = { id: style.id, height: layout.stage, window: layout.window.height };
  }
  if (check(inv, tallest !== null, `${session.name}: the sticky HUD's height was never measured`)) {
    check(inv, tallest.height / tallest.window < STAGE_SHARE, () => `${session.name}: with the style ${tallest.id} on, the sticky HUD is ${Math.round(tallest.height)} px tall, ${Math.round((tallest.height / tallest.window) * 100)}% of a ${DESKTOP.width}×${tallest.window} window; it may take less than ${Math.round(STAGE_SHARE * 100)}%`);
  }

  // ---- the copy step with changes: #copy-main copies them and says how many, as the tray does ----
  let snap = (await step(session, "before copying a style's changes")).snap;
  if (snap.diff.length === 0) {
    const changing = styles.find((style) => !style.plain);
    if (changing) snap = (await clickCard(session, changing.id, `clicking the card of ${changing.id} to have changes to copy`)).snap;
    lastPressed = snap.pressedStyles[0] ?? null;
  }
  if (check(inv, snap.diff.length > 0, `${session.name}: no style changes anything from the plugin's own look, so copying changes went unchecked`)) {
    const counted = (snap.useCount ?? "").match(/\d+/g) ?? [];
    check(inv, same(counted, [snap.trayN]) && snap.trayN === String(snap.diff.length), () => `${session.name}: with ${snap.diff.length} changes #use-count says ${J(snap.useCount)} and #tray-n says ${J(snap.trayN)}`);
    await copyAndCheck(session, `the style ${lastPressed}, with #copy-main`, {}, inv, "#copy-main");
  }

  // ---- the same first visit in a phone's window, in a browser of its own ----
  let phone = null;
  try {
    phone = await openSession(`${session.name} at ${PHONE.width}×${PHONE.height}`, file, node, PHONE);
  } catch (error) {
    fail(inv, `${session.name}: the page could not be opened at ${PHONE.width}×${PHONE.height}: ${error.message}`);
  }
  if (phone) {
    phone.inv = inv;
    try {
      const small = (await step(phone, "a first visit", "return bt.layout();")).value;
      if (small) {
        const at = `${phone.name}: on a first visit`;
        pageWidthCheck(at, small);
        // One card to a row; the lines are measured against their pictures only at the desktop size, since on a
        // phone the page shrinks the text to a floor and lets a card clip what is still too wide. Said, not failed.
        galleryChecks(at, small, 1, false);
        cardMarkCheck(at, small);
        const cut = small.cards.filter((card) => card.picture && card.picture.widest > card.picture.inner + 1);
        if (cut.length > 0) console.log(`note: ${at}: pictures with lines wider than the room inside them: ${cut.map((card) => `${card.id} ${card.picture.widest.toFixed(1)} px in ${card.picture.inner.toFixed(1)} px (text at ${card.picture.fontSize} px)`).join("; ")}`);
        if (small.stage / small.window.height >= STAGE_SHARE) console.log(`note: ${at}: the sticky HUD is ${Math.round(small.stage)} px tall, ${Math.round((small.stage / small.window.height) * 100)}% of the window`);
      }
      await openTune(phone);
      const open = (await step(phone, "with the editor open", "return bt.layout();")).value;
      if (open) {
        const at = `${phone.name}: with the editor open`;
        check(inv, open.tray !== "none", () => `${at}: the tray is not displayed (${J(open.tray)})`);
        pageWidthCheck(at, open);
      }
    } catch (error) {
      fail(inv, `${phone.name}: stopped at "${lastStep}": ${readable(phone.file, String(error?.stack ?? error))}`);
    } finally {
      sessions.delete(phone);
      await phone.page.close().catch((error) => fail(INV.setup, `${phone.name}: closing the browser failed: ${error.message}`));
    }
  }

  // ---- the folded editor: its summary opens and closes it with the tray, and a reload keeps the choice ----
  // The page hears of a click on the summary from the toggle event, which comes after it; each step waits for it.
  const toggle = (label, want) => step(session, label, `const before = bt.$("#tune").open;
    bt.click("#tune > summary");
    await bt.until(() => document.body.dataset.tune === ${J(want)}, "body[data-tune] to say " + ${J(want)});
    return { before, layout: bt.layout(), saved: bt.savedTune() };`);
  let toggled = (await toggle("clicking the summary of the folded editor", "open")).value;
  if (toggled) {
    const { before, layout, saved } = toggled;
    const at = `${session.name}: after clicking the summary of the folded editor`;
    check(inv, before === false, `${at}: the editor was open before the click, so opening it went unchecked`);
    check(inv, layout.tuneOpen === true && layout.bodyTune === "open" && layout.editorShown === true, () => `${at}: #tune is ${layout.tuneOpen ? "open" : "closed"}, body[data-tune] says ${J(layout.bodyTune)}, and the editor is ${layout.editorShown ? "" : "not "}drawn`);
    check(inv, layout.tray !== "none", () => `${at}: the tray is not displayed (${J(layout.tray)})`);
    check(inv, same(saved, [true]), () => `${at}: the saved views say ${J(saved)} of the editor, not that it is open`);
    pageWidthCheck(at, layout);
  }
  toggled = (await toggle("clicking the summary of the open editor", "closed")).value;
  if (toggled) {
    const { before, layout, saved } = toggled;
    const at = `${session.name}: after clicking the summary of the open editor`;
    check(inv, before === true, `${at}: the editor was not open before the click, so closing it went unchecked`);
    check(inv, layout.tuneOpen === false && layout.editorShown === false, () => `${at}: #tune is ${layout.tuneOpen ? "still open" : "closed"} and the editor is ${layout.editorShown ? "still drawn" : "not drawn"}`);
    check(inv, layout.tray === "none", () => `${at}: the tray is still displayed (${J(layout.tray)})`);
    check(inv, same(saved, [false]), () => `${at}: the saved views say ${J(saved)} of the editor, not that it is folded away`);
  }
  // A style other than the one on, then the editor opened, then a reload: both come back.
  const kept = styles.find((style) => !style.plain && style.id !== lastPressed) ?? styles.find((style) => style.id !== lastPressed) ?? styles[0];
  const picked = (await clickCard(session, kept.id, `clicking the card of ${kept.id} before reloading`)).snap;
  check(inv, same(picked.pressedStyles, [kept.id]), () => `${session.name}: after clicking the card of ${kept.id} the cards marked as in use are ${J(picked.pressedStyles)}`);
  const keptState = (await toggle("opening the folded editor before reloading", "open")).snap;
  await reloadSession(session);
  let back = await step(session, "reloading with the editor open", "return bt.layout();");
  if (back.value) {
    const at = `${session.name}: after reloading with the editor open and the style ${kept.id} on`;
    check(inv, back.value.tuneOpen === true && back.value.bodyTune === "open" && back.value.editorShown === true, () => `${at}: #tune is ${back.value.tuneOpen ? "open" : "closed"}, body[data-tune] says ${J(back.value.bodyTune)}, and the editor is ${back.value.editorShown ? "" : "not "}drawn`);
    check(inv, back.value.tray !== "none", () => `${at}: the tray is not displayed (${J(back.value.tray)})`);
    check(inv, same(back.snap.pressedStyles, [kept.id]), () => `${at}: the cards marked as in use are ${J(back.snap.pressedStyles)}`);
    check(inv, same(observable(back.snap), observable(keptState)), () => `${at}: the page does not show the state it had: first difference at ${firstDifference(observable(back.snap), observable(keptState))}`);
  }
  await toggle("folding the editor away before reloading", "closed");
  await reloadSession(session);
  back = await step(session, "reloading with the editor folded away", "return bt.layout();");
  if (back.value) {
    const at = `${session.name}: after reloading with the editor folded away`;
    check(inv, back.value.tuneOpen === false && back.value.bodyTune === "closed" && back.value.editorShown === false, () => `${at}: #tune is ${back.value.tuneOpen ? "open" : "closed"}, body[data-tune] says ${J(back.value.bodyTune)}, and the editor is ${back.value.editorShown ? "" : "not "}drawn`);
    check(inv, back.value.tray === "none", () => `${at}: the tray is displayed (${J(back.value.tray)})`);
    check(inv, same(back.snap.pressedStyles, [kept.id]), () => `${at}: the cards marked as in use are ${J(back.snap.pressedStyles)}, not ${kept.id}`);
  }
  // A style changed by hand is no longer any card's style, yet it began as one: the text to copy goes on stating
  // every setting the styles change, and a reload keeps that.
  const flag = node.catalog.tags.find((tag) => tag.flag !== undefined && !pins.includes(tag.flag) && !back.snap.on.includes(tag.id));
  if (check(inv, flag !== undefined, `${session.name}: every tag with a switch is on or is changed by a style, so a style changed by hand went unchecked`)) {
    const statedNow = "return (() => { const text = window.__builder.exportText(); return { text, keeps: window.__builder.keeps().map(([key]) => key) }; })();";
    await openTune(session);
    const tweaked = await step(session, `adding ${flag.id} to the style ${kept.id}`, `bt.palette(${J(flag.id)})[0].click(); ${statedNow}`);
    const covers = (result, at) => {
      if (!result.value) return;
      const lines = copyParts(result.value.text);
      const stated = [...lines.changes, ...lines.kept].map((line) => line.slice(0, line.indexOf("=")));
      const unstated = pins.filter((key) => !stated.includes(key));
      check(inv, result.snap.pressedStyles.length === 0, () => `${at}: the cards marked as in use are ${J(result.snap.pressedStyles)}, though the HUD is no card's style any more`);
      check(inv, unstated.length === 0, () => `${at}: the text to copy does not state ${J(unstated)}, which the styles change, though this HUD began as the style ${kept.id}`);
    };
    covers(tweaked, `${session.name}: after adding ${flag.id} to the style ${kept.id}`);
    await copyAndCheck(session, `the style ${kept.id} with ${flag.id} added`, {}, inv);
    await reloadSession(session);
    const reloaded = await step(session, "reloading a style changed by hand", statedNow);
    covers(reloaded, `${session.name}: after reloading the style ${kept.id} with ${flag.id} added`);
    if (tweaked.value && reloaded.value) check(inv, reloaded.value.text === tweaked.value.text, () => `${session.name}: after a reload the text to copy for the style ${kept.id} with ${flag.id} added changed from ${clip(J(tweaked.value.text), 800)} to ${clip(J(reloaded.value.text), 800)}`);
    await toggle("folding the editor away after changing a style by hand", "closed");
  }
  // On the hosted page the copy step links to the paste box, which lives in the folded editor: the link opens the
  // editor and the box, and puts the cursor in it.
  const link = (await step(session, "clicking the copy step's link to the paste box (#use-import)", `const before = { open: bt.$("#tune").open, importHidden: bt.$("#import").hidden };
    bt.click("#use-import");
    const active = document.activeElement;
    return { before, open: bt.$("#tune").open, body: document.body.dataset.tune ?? null, importHidden: bt.$("#import").hidden, importShown: bt.rendered(bt.$("#import")), textShown: bt.rendered(bt.$("#import-text")), focused: active ? active.id : null, focusedName: bt.name(active), tray: getComputedStyle(bt.$("#tray")).display };`)).value;
  if (link) {
    const at = `${session.name}: after clicking #use-import`;
    check(inv, link.before.open === false && link.before.importHidden === true, () => `${at}: before the click the editor was ${link.before.open ? "open" : "closed"} and the paste box ${link.before.importHidden ? "hidden" : "shown"}, so what the link opens went unchecked`);
    check(inv, link.open === true && link.body === "open", () => `${at}: #tune is ${link.open ? "open" : "closed"} and body[data-tune] says ${J(link.body)}`);
    check(inv, !link.importHidden && link.importShown && link.textShown, () => `${at}: the paste box (#import) is ${link.importHidden ? "hidden" : link.importShown ? "drawn" : "not drawn"} and its text field ${link.textShown ? "drawn" : "not drawn"}`);
    check(inv, link.focused === "import-text", () => `${at}: the focus is on ${J(link.focusedName)}, not on #import-text`);
    check(inv, link.tray !== "none", () => `${at}: the tray is not displayed (${J(link.tray)}), though the editor is open`);
  }

  // ---- starting empty: no card is in use and there is nothing to copy, until a card is picked again ----
  const emptied = (await step(session, "start empty", click("#start-empty"))).snap;
  check(inv, emptied.pressedStyles.length === 0, () => `${session.name}: after start empty the cards marked as in use are ${J(emptied.pressedStyles)}`);
  check(inv, emptied.copyDisabled === true && emptied.copyMainDisabled === true, () => `${session.name}: after start empty #copy is ${emptied.copyDisabled ? "disabled" : "enabled"} and #copy-main ${emptied.copyMainDisabled ? "disabled" : "enabled"}`);
  const idle = (await step(session, "clicking #copy-main with nothing on the HUD", `bt.copied.length = 0; bt.interceptClipboard(); bt.click("#copy-main"); await new Promise((resolve) => setTimeout(resolve, 50)); return bt.copied.slice();`)).value;
  check(inv, Array.isArray(idle) && idle.length === 0, () => `${session.name}: with nothing on the HUD #copy-main put ${J(idle)} on the clipboard`);
  // A HUD built up from nothing never was a style: its text is the plain list of changes again.
  const flagged = node.catalog.tags.find((tag) => tag.flag !== undefined);
  if (flagged) {
    const scratch = await step(session, `adding ${flagged.id} to an empty HUD`, `bt.palette(${J(flagged.id)})[0].click(); return window.__builder.keeps();`);
    if (scratch.snap.pressedStyles.length === 0) check(inv, same(scratch.value, []), () => `${session.name}: after start empty and adding ${flagged.id}, the page still keeps ${J(scratch.value)} as they are, though this HUD never was a style`);
    await copyAndCheck(session, `an empty HUD with ${flagged.id} added`, {}, inv);
    await step(session, "start empty again", click("#start-empty"));
  }
  const again = await clickCard(session, kept.id, `clicking the card of ${kept.id} on an empty HUD`);
  if (again.value) {
    const at = `${session.name}: after clicking the card of ${kept.id} on an empty HUD`;
    check(inv, again.value.onCard, () => `${at}: the middle of the card, at (${again.value.x}, ${again.value.y}) in the window, shows ${again.value.hit ?? "nothing"} instead, so a click there misses the card`);
    check(inv, same(again.snap.pressedStyles, [kept.id]) && isDeepStrictEqual(again.snap.raw, gives.get(kept.id)), () => `${at}: the cards marked as in use are ${J(again.snap.pressedStyles)}, and the config differs from the style's at ${firstDifference(again.snap.raw, gives.get(kept.id))}`);
    check(inv, again.snap.copyDisabled === false && again.snap.copyMainDisabled === false, () => `${at}: #copy is ${again.snap.copyDisabled ? "disabled" : "enabled"} and #copy-main ${again.snap.copyMainDisabled ? "disabled" : "enabled"}`);
  }
}

// ---------- 13: the page's skins ----------

// A skin (页面风格, src/skins.js) restyles the page around the HUD and never the HUD. These are the checks a reading of
// the files cannot make, which test/invariants.test.mjs leaves to a real browser.
// The colour tokens of every skin, which its file sets (src/builder.css's :root for the default).
const SKIN_COLOURS = ["paper", "sheet", "field", "ink", "on-ink", "slate", "line", "marker", "marker-ink", "warn", "tray", "on-tray"];
// The controls a visitor must still be able to press in every skin: the copy step, a style card, the list of skins
// itself and the folded editor's summary.
const SKIN_CONTROLS = ["#copy-main", "#styles-body [data-style]", "#skin", "#tune > summary"];
// What skinFacts gives of each element of the HUD, in its order.
const HUD_STYLE = ["element", "color", "background-color", "background-image", "opacity", "font-family", "font-size", "font-weight", "font-style", "letter-spacing", "word-spacing", "text-transform", "text-shadow", "-webkit-text-fill-color"];
// What the checks could not measure is said once, not failed.
const skinNotes = new Set();
const noteOnce = (text) => {
  if (skinNotes.has(text)) return;
  skinNotes.add(text);
  console.log(`note: ${text}`);
};

/** The colour tokens each skin gives the page, as its file sets them in its first block over the default's :root. */
function skinColours() {
  const read = (relative) => fs.readFileSync(path.join(REPO, "src", relative), "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");
  const block = (text, head) => {
    const escaped = head.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
    const found = new RegExp(escaped + "\\s*\\{([^}]*)\\}").exec(text);
    return Object.fromEntries([...(found?.[1] ?? "").matchAll(/--([\w-]+)\s*:\s*([^;]+)/g)].map((match) => [match[1], match[2].trim().toLowerCase()]));
  };
  const root = block(read("builder.css"), ":root");
  return new Map(pageSkins.map((skin) => {
    const own = skin.id === ROOT_SKIN ? {} : block(read(path.join("skins", `${skin.id}.css`)), `html[data-skin="${skin.id}"]`);
    return [skin.id, Object.fromEntries(SKIN_COLOURS.map((name) => [name, own[name] ?? root[name] ?? null]))];
  }));
}

/** A computed colour as [red, green, blue, alpha] (0 to 255, and 0 to 1), or null for a form this test does not read. */
function readColour(text) {
  const legacy = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(text ?? "");
  if (legacy) return [Number(legacy[1]), Number(legacy[2]), Number(legacy[3]), legacy[4] === undefined ? 1 : Number(legacy[4]) / (legacy[5] ? 100 : 1)];
  const srgb = /^color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/i.exec(text ?? "");
  if (srgb) return [...[srgb[1], srgb[2], srgb[3]].map((value) => Math.min(255, Math.max(0, Number(value) * 255))), srgb[4] === undefined ? 1 : Number(srgb[4]) / (srgb[5] ? 100 : 1)];
  return null;
}
/** WCAG's relative luminance. */
function relativeLuminance(rgb) {
  const [red, green, blue] = rgb.map((value) => {
    const share = value / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}
/** WCAG's contrast of text in `colour` (see-through as its alpha says) on the opaque `ground`. */
function contrastOn(colour, ground) {
  const drawn = colour.slice(0, 3).map((value, index) => value * colour[3] + ground[index] * (1 - colour[3]));
  const [light, dark] = [relativeLuminance(drawn), relativeLuminance(ground.slice(0, 3))].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
/**
 * Whether the sticky HUD hides what scrolls under it: an opaque colour, a gradient of opaque colours only, or a blur
 * (a skin that makes it see-through blurs what is behind it). null when this test cannot tell.
 */
function stageHides(back) {
  if (back === null) return false;
  if (back.blur && back.blur !== "none") return true;
  const colour = readColour(back.color);
  if (colour !== null && colour[3] >= 1) return true;
  if (!back.image || back.image === "none") return colour === null ? null : false;
  if (/url\(/i.test(back.image)) return null;
  const stops = [...back.image.matchAll(/(?:rgba?|color|hsla?|hwb|lab|lch|oklab|oklch)\([^)]*\)|\btransparent\b/gi)].map((match) => (match[0].toLowerCase() === "transparent" ? [0, 0, 0, 0] : readColour(match[0])));
  if (stops.length === 0 || stops.includes(null)) return null;
  return stops.every((stop) => stop[3] >= 1);
}
/** Where two lists of computed styles (from skinFacts) first differ, or null. */
function styleDifference(now, then) {
  if (!Array.isArray(now) || !Array.isArray(then)) return `the element is ${now === null ? "missing" : "there"} now and ${then === null ? "missing" : "there"} in the default skin`;
  if (now.length !== then.length) return `it has ${now.length} elements now and ${then.length} in the default skin`;
  for (let index = 0; index < now.length; index += 1) {
    for (let part = 0; part < HUD_STYLE.length; part += 1) {
      if (now[index][part] !== then[index][part]) return `element ${index + 1} (${now[index][0]}): ${HUD_STYLE[part]} is ${J(now[index][part])}, in the default skin ${J(then[index][part])}`;
    }
  }
  return null;
}

/**
 * Picks `id` from #skin as a visitor does (the list's input and change events), lets the page measure itself on its
 * next frame, and reads what it shows: the saved views before and after, the skin's facts, whether the main controls
 * take a click, and what #copy-main copies.
 */
const pickSkin = (id) => `const select = bt.$("#skin");
  if (!select) throw new Error("#skin is missing");
  if (![...select.options].some((option) => option.value === ${J(id)})) throw new Error("#skin offers no skin " + ${J(id)});
  const before = bt.savedViews();
  select.value = ${J(id)};
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await bt.frames();
  const facts = bt.skinFacts(${J(SKIN_COLOURS)});
  const hits = bt.hits(${J(SKIN_CONTROLS)});
  bt.copied.length = 0;
  bt.interceptClipboard();
  bt.click("#copy-main");
  await new Promise((resolve) => setTimeout(resolve, 50));
  return { before, after: bt.savedViews(), facts, hits, copied: bt.copied.slice(), exported: window.__builder.exportText(), search: location.search };`;
const readSkin = () => `return { facts: bt.skinFacts(${J(SKIN_COLOURS)}), saved: bt.savedViews(), search: location.search };`;

/** The skin in effect is `id`, on <html>, in the list and as the page itself says. */
function showsCheck(at, facts, id) {
  return check(INV.skins, facts.skin === id && facts.select === id && facts.said === id, () => `${at}: <html data-skin> says ${J(facts.skin)}, #skin shows ${J(facts.select)} and window.__builder.skin() says ${J(facts.said)}, not ${id}`);
}

/** A first visit: the default skin, and a list that offers every skin of src/skins.js in its order, by name. */
function firstVisitCheck(at, facts) {
  showsCheck(at, facts, DEFAULT_SKIN);
  check(INV.skins, same(facts.skins, pageSkins.map((skin) => skin.id)), () => `${at}: window.__builder.skins() gives ${J(facts.skins)}, not the ids of src/skins.js, ${J(pageSkins.map((skin) => skin.id))}`);
  check(INV.skins, same(facts.options, pageSkins.map((skin) => [skin.id, skin.name])), () => `${at}: #skin offers ${J(facts.options)}, not the skins of src/skins.js in their order, ${J(pageSkins.map((skin) => [skin.id, skin.name]))}`);
}

/** Everything that must hold once `id` is picked, against `reference`, the same pick of the default skin. */
function skinCheck(at, id, value, reference, colours, { pictures }) {
  const inv = INV.skins;
  const { facts } = value;
  showsCheck(at, facts, id);
  // The skin's colours are in effect, exactly as its file writes them.
  const expected = colours.get(id);
  const off = SKIN_COLOURS.filter((token) => facts.colours[token] !== expected[token]);
  check(inv, off.length === 0, () => `${at}: the colour tokens in effect are not the ones ${id === ROOT_SKIN ? "the :root block of src/builder.css" : `src/skins/${id}.css`} sets: ${off.map((token) => `--${token} is ${J(facts.colours[token])}, not ${J(expected[token])}`).join("; ")}`);
  // The HUD is the terminal's, the same in every skin: how each of its elements is drawn, and what is copied.
  const preview = styleDifference(facts.preview, reference.facts.preview);
  check(inv, preview === null, () => `${at}: the preview (#preview) is drawn otherwise than in the default skin: ${preview}`);
  const picture = styleDifference(facts.picture, reference.facts.picture);
  check(inv, same(facts.around, reference.facts.around), () => `${at}: a box the HUD sits in filters, blends or fades it otherwise than in the default skin: ${J(facts.around)}, not ${J(reference.facts.around)}`);
  check(inv, picture === null, () => `${at}: the first style card's picture is drawn otherwise than in the default skin: ${picture}`);
  check(inv, same(value.copied, reference.copied) && value.exported === reference.exported, () => `${at}: #copy-main copies ${J(value.copied)}, but in the default skin ${J(reference.copied)}`);
  // The page still fits its window, and the main controls take a click where they are drawn.
  check(inv, facts.layout.scrollWidth <= facts.layout.clientWidth, () => `${at}: in a ${sizeOf(facts.layout)} window the page is ${facts.layout.scrollWidth} px wide (the window ${facts.layout.clientWidth} px), so it scrolls sideways`);
  for (const hit of value.hits) {
    check(inv, hit.ok, () => `${at}: ${hit.missing ? `${hit.selector} is missing` : `the middle of ${hit.selector} (${hit.size} px), at (${hit.x}, ${hit.y}) in the window, shows ${hit.hit ?? "nothing"}, so a click there misses it`}`);
  }
  // The sticky HUD: the height the stylesheet works from is the one this skin gives it, and it hides what scrolls under it.
  check(inv, facts.stageHeight !== null && facts.stageH === `${facts.stageHeight}px`, () => `${at}: --stage-h is ${J(facts.stageH)}, but the sticky HUD (#stage) is ${facts.stageHeight} px tall`);
  const hides = stageHides(facts.stageBack);
  if (hides === null) noteOnce(`the skin ${id}: the sticky HUD's background (${J(facts.stageBack)}) is in a form this test cannot measure, so whether it hides what scrolls under it went unchecked`);
  else check(inv, hides, () => `${at}: the sticky HUD's background, ${J(facts.stageBack)}, lets what scrolls under it show through, with no blur`);
  // The title and the lede stay readable where that is cheap to tell: each against the first background colour drawn
  // under it, when that is one opaque colour with no picture over it. A gradient, a picture or a see-through colour is
  // skipped here; test/invariants.test.mjs holds the skin's colour tokens to their contrast.
  for (const [what, word] of [["the title (.top h1)", facts.words.title], ["the lede (.lede)", facts.words.lede]]) {
    const ground = readColour(word?.ground ?? null);
    const colour = readColour(word?.colour ?? null);
    if (!word || word.image !== "none" || ground === null || ground[3] < 1 || colour === null) {
      noteOnce(`the skin ${id}: ${what} sits on ${J(word)}, which this test cannot measure, so its contrast went unmeasured here`);
      continue;
    }
    const ratio = contrastOn(colour, ground);
    check(inv, ratio >= 4.5, () => `${at}: ${what} in ${word.colour} on ${word.ground} (the background of ${word.from}) has a contrast of ${ratio.toFixed(2)}, below 4.5`);
  }
  // Every card's picture shows all its lines; at a desktop size every line fits its picture, as in the default skin.
  for (const card of facts.layout.cards) {
    const shot = card.picture;
    if (!check(inv, shot !== null, () => `${at}: the card of ${card.id} has no picture`)) continue;
    check(inv, shot.scrollHeight <= shot.clientHeight + 1, () => `${at}: the picture of ${card.id} needs ${shot.scrollHeight} px of height and has ${shot.clientHeight} px, so its last lines are cut off`);
    if (pictures) check(inv, shot.widest <= shot.inner + 1, () => `${at}: the widest line of ${card.id}'s picture takes ${shot.widest.toFixed(1)} px, but the picture has ${shot.inner.toFixed(1)} px inside its padding (its text at ${shot.fontSize} px), so the line is cut off`);
  }
  // Picking a skin saves that skin with the view, and changes nothing else that is saved: not the HUD, not the view.
  const others = (entries) => entries.map(({ key, state, view }) => ({ key, state, view: Object.fromEntries(Object.entries(view).filter(([field]) => field !== "skin")) }));
  check(inv, value.after.length > 0 && value.after.every((entry) => entry.view.skin === id), () => `${at}: the saved views say the skin is ${J(value.after.map((entry) => entry.view.skin))}, not ${id}`);
  check(inv, same(others(value.after), others(value.before)), () => `${at}: picking a skin changed more than the skin saved with the view: first difference at ${firstDifference(others(value.after), others(value.before))}`);
}

/**
 * Every skin picked in turn, the default first and last, each checked against the default's own pick in this same
 * window and state, so that a pass on the light terminal background is compared with the default on it.
 */
async function skinPass(session, label, colours, options) {
  let reference = null;
  for (const [index, id] of [DEFAULT_SKIN, ...pageSkins.map((skin) => skin.id).filter((entry) => entry !== DEFAULT_SKIN), DEFAULT_SKIN].entries()) {
    const { value } = await step(session, `${label}: picking the skin ${id} from #skin`, pickSkin(id));
    if (index === 0) {
      reference = value;
      if (!check(INV.skins, reference !== null, `${session.name}: ${label}: the default skin could not be picked, so no skin could be compared with it`)) return;
      check(INV.skins, reference.copied.length === 1, () => `${session.name}: ${label}: in the default skin #copy-main copied ${J(reference.copied)}, so what each skin copies went unchecked`);
    }
    if (value) skinCheck(`${session.name}: ${label}: after picking the skin ${id}`, id, value, reference, colours, options);
  }
}

/**
 * Every skin at a desktop size, with the editor folded and then open over the light terminal background, and at a
 * phone's width in a browser of its own; then, once, what a reload keeps, what ?skin=<id> in the address does, and
 * what an unknown skin does, saved or in the address.
 */
async function skinChecks(session, file) {
  const inv = INV.skins;
  const colours = skinColours();
  const others = pageSkins.map((skin) => skin.id).filter((id) => id !== DEFAULT_SKIN);
  check(inv, others.length > 0, `${session.name}: src/skins.js lists no skin besides the default, so there is nothing to switch to`);

  // ---- a first visit, in a browser that has never opened the page ----
  const first = await step(session, "a first visit", readSkin());
  if (first.value) firstVisitCheck(`${session.name}: on a first visit`, first.value.facts);
  // A visitor who picked no skin has none saved, so they follow the default, also after it changes.
  if (first.value) check(inv, first.value.saved.every((entry) => (entry.view.skin ?? null) === null), () => `${session.name}: a first visit saved the skin ${J(first.value.saved.map((entry) => entry.view.skin))} with the view, though the visitor picked none`);

  // ---- a HUD with something to lose: a style picked, another scenario and another width ----
  const style = (session.catalog.styles ?? []).find((entry) => !entry.plain);
  if (style) await clickCard(session, style.id, `clicking the card of ${style.id}`);
  let snap = (await step(session, "before picking skins")).snap;
  const scenario = SCENARIOS.find((entry) => entry.id !== snap.scenario);
  if (scenario) snap = (await step(session, `scenario ${scenario.id}`, `bt.$$("#scenarios [data-scenario]").find((element) => element.dataset.scenario === ${J(scenario.id)}).click();`)).snap;
  const widths = await session.page.evaluate(`window.__bt.$$("#width option").map((option) => Number(option.value))`);
  const width = widths.find((candidate) => candidate !== snap.width);
  if (width !== undefined) await step(session, `width ${width}`, `const select = bt.$("#width"); select.value = ${J(String(width))}; select.dispatchEvent(new Event("change", { bubbles: true }));`);

  // ---- every skin at a desktop size ----
  await skinPass(session, "with the editor folded", colours, { pictures: true });
  await openTune(session);
  await step(session, "the light terminal background", `bt.$$("[data-theme]").find((element) => element.dataset.theme === "light").click();`);
  await skinPass(session, "with the editor open, on the light terminal background", colours, { pictures: true });
  await step(session, "folding the editor away", `bt.click("#tune > summary"); await bt.until(() => document.body.dataset.tune === "closed", "body[data-tune] to say closed");`);

  // ---- once: what lasts, and what the address does ----
  if (check(inv, others.length >= 2, `${session.name}: src/skins.js lists fewer than two skins besides the default, so a skin in the address over a saved one went unchecked`)) {
    const [kept, asked] = others;
    const third = others[2] ?? DEFAULT_SKIN;
    const plain = `?now=${NOW}`;
    const address = (query) => step(session, `the address ending in ${query}`, `history.replaceState(null, "", ${J(query)}); return location.search;`);
    const savedSkins = (value) => value.saved.map((entry) => entry.view.skin);
    const asks = (search) => new URLSearchParams(search).get("skin");
    // The skin picked comes back after a reload.
    await step(session, `picking the skin ${kept} before reloading`, pickSkin(kept));
    await reloadSession(session);
    let back = (await step(session, `reloading with the skin ${kept} picked`, readSkin())).value;
    if (back) {
      const at = `${session.name}: after reloading with the skin ${kept} picked`;
      showsCheck(at, back.facts, kept);
      check(inv, same(savedSkins(back), [kept]), () => `${at}: the saved views say the skin is ${J(savedSkins(back))}`);
    }
    // ?skin= shows its skin for the visit and leaves what is saved as it was.
    await address(`${plain}&skin=${asked}`);
    await reloadSession(session);
    back = (await step(session, `reloading with ?skin=${asked} in the address`, readSkin())).value;
    if (back) {
      const at = `${session.name}: after reloading with ?skin=${asked} in the address and ${kept} saved`;
      if (check(inv, asks(back.search) === asked, () => `${at}: the address after the reload ends in ${J(back.search)}, so the reload did not keep the ?skin= the test put there with history.replaceState; this test needs another way to open the page with it`)) {
        showsCheck(at, back.facts, asked);
        check(inv, same(savedSkins(back), [kept]), () => `${at}: the saved views say the skin is ${J(savedSkins(back))}, though only the address asked for ${asked}`);
      }
    }
    // A skin picked from the list on such a visit is saved, and the address forgets its ?skin=, so a reload shows the pick.
    const picked = (await step(session, `picking the skin ${third} with ?skin=${asked} in the address`, pickSkin(third))).value;
    if (picked) {
      const at = `${session.name}: after picking the skin ${third} with ?skin=${asked} in the address`;
      showsCheck(at, picked.facts, third);
      check(inv, same(picked.after.map((entry) => entry.view.skin), [third]), () => `${at}: the saved views say the skin is ${J(picked.after.map((entry) => entry.view.skin))}`);
      check(inv, asks(picked.search) === null && new URLSearchParams(picked.search).get("now") === String(NOW), () => `${at}: the address ends in ${J(picked.search)}; it should have dropped ?skin= and kept ?now=${NOW}`);
    }
    await reloadSession(session);
    back = (await step(session, `reloading after picking ${third} on a visit with ?skin=${asked}`, readSkin())).value;
    if (back) showsCheck(`${session.name}: after reloading the page where ${third} was picked over ?skin=${asked}`, back.facts, third);
    // An unknown ?skin= leaves the saved skin in effect.
    await address(`${plain}&skin=nosuchskin`);
    await reloadSession(session);
    back = (await step(session, "reloading with an unknown ?skin= in the address", readSkin())).value;
    if (back) {
      const at = `${session.name}: after reloading with ?skin=nosuchskin in the address and ${third} saved`;
      showsCheck(at, back.facts, third);
      check(inv, same(savedSkins(back), [third]), () => `${at}: the saved views say the skin is ${J(savedSkins(back))}`);
    }
    // An unknown skin saved with the view (from another build, say) gives the default, with or without an unknown ?skin=.
    for (const query of [plain, `${plain}&skin=nosuchskin`]) {
      const planted = (await step(session, `saving an unknown skin with the view, the address ending in ${query}`, `const planted = bt.plantSkin("nosuchskin"); history.replaceState(null, "", ${J(query)}); return planted;`)).value;
      check(inv, Array.isArray(planted) && planted.length > 0, () => `${session.name}: no saved view was found to save an unknown skin with, so an unknown saved skin went unchecked`);
      await reloadSession(session);
      back = (await step(session, `reloading with an unknown skin saved${query === plain ? "" : " and an unknown ?skin="}`, readSkin())).value;
      if (back) showsCheck(`${session.name}: after reloading with an unknown skin saved${query === plain ? "" : " and ?skin=nosuchskin in the address"}`, back.facts, DEFAULT_SKIN);
    }
    await address(plain);
  }

  // ---- every skin in a phone's window, in a browser of its own ----
  let phone = null;
  try {
    phone = await openSession(`${session.name} at ${PHONE.width}×${PHONE.height}`, file, session.node, PHONE);
  } catch (error) {
    fail(inv, `${session.name}: the page could not be opened at ${PHONE.width}×${PHONE.height}: ${error.message}`);
  }
  if (phone) {
    phone.inv = inv;
    try {
      const small = await step(phone, "a first visit", readSkin());
      if (small.value) firstVisitCheck(`${phone.name}: on a first visit`, small.value.facts);
      await skinPass(phone, "with the editor folded", colours, { pictures: false });
      await openTune(phone);
      await skinPass(phone, "with the editor open", colours, { pictures: false });
    } catch (error) {
      fail(inv, `${phone.name}: stopped at "${lastStep}": ${readable(phone.file, String(error?.stack ?? error))}`);
    } finally {
      sessions.delete(phone);
      await phone.page.close().catch((error) => fail(INV.setup, `${phone.name}: closing the browser failed: ${error.message}`));
    }
  }
}

// ---------- the run ----------

const fixtureFile = path.join(HERE, "fixture-config.json");
const fixtureRaw = JSON.parse(fs.readFileSync(fixtureFile, "utf8"));
const fixtureDir = path.join(HERE, "fixtures");
const fixtures = (fs.existsSync(fixtureDir) ? fs.readdirSync(fixtureDir).filter((name) => name.endsWith(".json")).sort() : [])
  .map((name) => [`fixtures/${name}`, JSON.parse(fs.readFileSync(path.join(fixtureDir, name), "utf8"))]);
fixtures.push(["fixture-config.json", fixtureRaw]);

let plugin;
try {
  plugin = await loadClaudeHud(pluginDir);
} catch (error) {
  fail(INV.setup, `claude-hud at ${pluginDir} does not load in Node: ${error.stack}`);
  await finish();
}
const intl = new Intl.DateTimeFormat().resolvedOptions();
console.log(`claude-hud ${pluginVersion(pluginDir) ?? "(no version)"} at ${pluginDir}; Node ${process.version} in ${intl.locale}, ${intl.timeZone}; driver ${process.env.HUD_TEST_DRIVER || "test/chrome-driver.mjs"}`);

/** Builds and opens one page, runs `body` on it, and closes it; a page that never opens fails `invariants`. */
async function withPage(name, buildArgs, file, node, invariants, body, buildEnv = {}) {
  let session;
  try {
    lastStep = `${name}: building`;
    build(buildArgs, name, buildEnv);
    session = await openSession(name, file, node);
  } catch (error) {
    for (const invariant of invariants) fail(invariant, `${name}: not checked, because the page could not be built or opened: ${error.message}`);
    return;
  }
  try {
    await body(session);
  } finally {
    sessions.delete(session);
    await session.page.close().catch((error) => fail(INV.setup, `${name}: closing the browser failed: ${error.message}`));
  }
}

const localFile = path.join(work, "local", "claude-hud-builder.html");
await withPage("local page", ["--plugin", pluginDir, "--config", fixtureFile, "--out", localFile], localFile, plugin,
  [INV.load, INV.tags, INV.options, INV.unsorted, INV.current, INV.empty, INV.export, INV.import, INV.reload, INV.dnd, INV.view],
  async (session) => {
    await group(session, INV.load, () => loadChecks(session, { hosted: false, rawConfig: fixtureRaw }));
    await group(session, INV.empty, () => startEmpty(session));
    await group(session, INV.current, () => startCurrent(session, fixtureRaw));
    await group(session, INV.tags, () => tagSweep(session));
    await group(session, INV.options, () => wholeSettings(session));
    await group(session, INV.export, () => exportChecks(session, fixtureRaw));
    await group(session, INV.import, () => importChecks(session, fixtures, plugin.config.mergeConfig(structuredClone(fixtureRaw))));
    await group(session, INV.reload, () => reloadChecks(session));
    await group(session, INV.dnd, () => dragChecks(session, fixtureRaw));
    await group(session, INV.view, () => viewChecks(session));
  });

// The machine that builds the hosted page has a HUD config and a terminal width of its own, found where the build
// would find them anywhere (CLAUDE_CONFIG_DIR); the hosted page must carry neither.
const builderDir = path.join(work, "builder-claude");
fs.mkdirSync(path.join(builderDir, "plugins", "claude-hud"), { recursive: true });
fs.writeFileSync(path.join(builderDir, "plugins", "claude-hud", "config.json"), JSON.stringify({ display: { customLine: BUILDER_MARK }, [BUILDER_MARK]: BUILDER_MARK }));
fs.writeFileSync(path.join(builderDir, "plugins", "claude-hud", "heartbeat.json"), JSON.stringify({ columns: BUILDER_COLUMNS }));
const hostedFile = path.join(work, "hosted", "index.html");
await withPage("hosted page", ["--hosted", "--plugin", pluginDir, "--out", hostedFile], hostedFile, plugin, [INV.load, INV.import, INV.reload, INV.dnd],
  async (session) => {
    await group(session, INV.load, () => loadChecks(session, { hosted: true, rawConfig: {} }));
    await group(session, INV.current, () => startCurrent(session, {}));
    await group(session, INV.import, () => hostedChecks(session, hostedFile, fixtures));
    await group(session, INV.reload, () => emptyBoardChecks(session));
  }, { CLAUDE_CONFIG_DIR: builderDir });

// The hosted page once more, as a visitor first sees it in a browser that has never opened it: the styles, the copy
// step under them and the folded editor, in a desktop window and, in a second browser, in a phone's.
const stylesFile = path.join(work, "styles", "index.html");
await withPage("hosted page on a first visit", ["--hosted", "--plugin", pluginDir, "--out", stylesFile], stylesFile, plugin, [INV.styles],
  async (session) => {
    await group(session, INV.styles, () => styleChecks(session, stylesFile));
  }, { CLAUDE_CONFIG_DIR: builderDir });

// The doctored plugin: its keys are checked in Node first, so a failure says whether the copy or the page is at fault.
let doctored = null;
try {
  lastStep = "doctoring a copy of the plugin";
  const copy = doctorPlugin();
  doctored = await loadClaudeHud(copy);
  for (const newcomer of NEWCOMERS) {
    const entry = doctored.schema.find((candidate) => candidate.key === newcomer.key);
    if (!entry) throw new Error(`the copy does not list ${newcomer.key} among its config keys`);
    for (const value of newcomer.valid ?? []) if (doctored.config.checkValue(newcomer.key, value) !== null) throw new Error(`the copy refuses ${newcomer.key}=${J(value)}`);
    for (const value of newcomer.invalid ?? []) if (doctored.config.checkValue(newcomer.key, value) === null) throw new Error(`the copy takes ${newcomer.key}=${J(value)}`);
  }
} catch (error) {
  fail(INV.unsorted, `could not give a copy of claude-hud new config keys the way its config.ts declares its own (DEFAULT_CONFIG, RULES with oneOf, clamp and rule); update doctorPlugin() in this test if config.ts changed how it declares keys: ${error.message}`);
  doctored = null;
}
if (doctored) {
  const doctoredFile = path.join(work, "doctored", "index.html");
  await withPage("page from a claude-hud with new keys", ["--hosted", "--plugin", doctored.folder, "--out", doctoredFile], doctoredFile, doctored, [INV.unsorted],
    async (session) => {
      await group(session, INV.load, () => loadChecks(session, { hosted: true, rawConfig: {} }));
      await group(session, INV.unsorted, () => newcomerChecks(session));
    });
}

// The hosted page once more, in a browser that has never opened it, for the page's own looks: every skin picked from
// the list at a desktop and a phone width, with the editor folded and open; what a reload keeps; ?skin= in the address.
const skinsFile = path.join(work, "skins", "index.html");
await withPage("hosted page in every skin", ["--hosted", "--plugin", pluginDir, "--out", skinsFile], skinsFile, plugin, [INV.skins],
  async (session) => {
    await group(session, INV.skins, () => skinChecks(session, skinsFile));
  }, { CLAUDE_CONFIG_DIR: builderDir });

// Every option type the catalogs have must have been tried through its control somewhere above.
const types = new Set();
for (const catalog of [plugin.catalog, doctored?.catalog].filter(Boolean)) {
  for (const option of [...catalog.tags.flatMap((tag) => tag.options), ...catalog.globals, ...catalog.unsorted]) types.add(kindsFor(option.type).includes("json") ? "json" : option.type);
  if (catalog.colorRoles.length > 0) types.add("color");
  if (catalog.barChars.length > 0) types.add("char");
}
types.add("json");
for (const type of types) check(INV.options, exercised.has(type), () => `no ${type} option was tried through its control`);

clearTimeout(WATCHDOG);
await finish();
