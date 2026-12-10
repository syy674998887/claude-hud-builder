// Drives the builder page in headless Chrome: adds tags, drags, picks variants, exports, takes screenshots.
// Usage: node test/browser.test.mjs
// CHROME_PATH points at another Chrome; SHOTS_DIR keeps the screenshots somewhere you choose.
// It builds its own page from the fixture config, so the checks do not depend on the HUD settings of the day.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const chromePath = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!fs.existsSync(chromePath)) {
  console.error(`Chrome was not found at ${chromePath}. Set CHROME_PATH to its binary.`);
  process.exit(1);
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), "claude-hud-builder-"));
const pagePath = path.join(work, "builder.html");
const outDir = process.env.SHOTS_DIR || path.join(work, "shots");
const profileDir = path.join(work, "chrome-profile");
execFileSync(process.execPath, [path.join(HERE, "..", "build.mjs"), "", path.join(HERE, "fixture-config.json"), pagePath], { stdio: ["ignore", "ignore", "inherit"] });
fs.mkdirSync(outDir, { recursive: true });

const chrome = spawn(chromePath, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--user-data-dir=${profileDir}`, "--remote-debugging-port=0", "--window-size=1440,1000", "about:blank"
], { stdio: ["ignore", "ignore", "pipe"] });
process.on("exit", () => chrome.kill());

const endpoint = await new Promise((resolve, reject) => {
  let buffer = "";
  const timer = setTimeout(() => reject(new Error("Chrome did not report a DevTools endpoint")), 20_000);
  chrome.stderr.on("data", (chunk) => {
    buffer += chunk;
    const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
    if (match) {
      clearTimeout(timer);
      resolve(match[1]);
    }
  });
});
const socket = new WebSocket(endpoint);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve);
  socket.addEventListener("error", reject);
});
let nextId = 0;
const pending = new Map();
const waiters = [];
const browserLog = [];
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id !== undefined && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
    return;
  }
  if (message.method === "Runtime.exceptionThrown") browserLog.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") browserLog.push(message.params.entry.text);
  for (const waiter of [...waiters]) {
    if (waiter.method === message.method) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve(message.params);
    }
  }
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const once = (method) => new Promise((resolve) => waiters.push({ method, resolve }));

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
const page = (method, params) => send(method, params, sessionId);
await page("Page.enable");
await page("Runtime.enable");
await page("Log.enable");
await page("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

async function evaluate(expression) {
  const result = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}
async function load() {
  const loaded = once("Page.loadEventFired");
  await page("Page.navigate", { url: pathToFileURL(pagePath).href });
  await loaded;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (await evaluate(`document.documentElement.dataset.ready === "1"`)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`page never became ready; browser said: ${browserLog.join(" | ") || "nothing"}; page errors: ${JSON.stringify(await evaluate("window.__errors"))}`);
}
async function shot(name, selector) {
  if (selector) await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "start", behavior: "instant" })`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const { data } = await page("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data, "base64"));
}
const preview = () => evaluate(`[...document.querySelectorAll("#preview .ln")].map((line) => line.textContent)`);
const click = (selector) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error("no element for ${selector.replace(/"/g, "'")}"); el.click(); })()`);
const addTag = (id) => click(`#palette-body [data-tag="${id}"]`);
const rows = () => evaluate(`[...document.querySelectorAll("#board-body .row:not(.row-fixed):not(.row-tail)")].map((row) => [...row.querySelectorAll("[data-block]")].map((b) => b.dataset.block))`);
const trayCount = () => evaluate(`document.querySelector("#tray-n").textContent`);
const drag = (source, target, side) => evaluate(`(() => {
  const from = document.querySelector(${JSON.stringify(source)});
  const to = document.querySelector(${JSON.stringify(target)});
  if (!from || !to) throw new Error("drag: missing " + (${JSON.stringify(source)}) + " or " + (${JSON.stringify(target)}));
  const box = to.getBoundingClientRect();
  const x = ${JSON.stringify(side)} === "before" ? box.left + 2 : ${JSON.stringify(side)} === "after" ? box.right - 2 : box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const transfer = new DataTransfer();
  const fire = (element, type) => element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: x, clientY: y }));
  fire(from, "dragstart");
  const allowed = !fire(to, "dragover");
  fire(to, "drop");
  fire(document.querySelector("#board-body"), "dragend");
  return allowed;
})()`);

const report = {};
// Never hang: say where it stopped and what the browser complained about.
const step = (name) => { report.lastStep = name; };
setTimeout(async () => {
  console.log("TIMED OUT at step:", report.lastStep, "| browser log:", JSON.stringify(browserLog));
  process.exit(2);
}, 45_000).unref();
step("first load");
await load();
await evaluate("localStorage.clear()");
await load();

// 1. It starts empty.
report.empty = await preview();
assert.equal(report.empty.length, 1);
assert.match(report.empty[0], /还是空的/);
assert.equal(await evaluate(`document.querySelectorAll("#palette-body .tag.on").length`), 0);
await shot("1-empty");

// 2. Adding tags draws them at once.
await addTag("model");
report.afterModel = await preview();
assert.deepEqual(report.afterModel, ["[Fable 5.2 ● max]"]);
for (const id of ["projectPath", "addedDirs", "git", "context", "usage", "configCounts", "lastReply"]) await addTag(id);
report.built = await preview();
report.builtRows = await rows();
assert.deepEqual(report.builtRows, [["project"], ["context", "usage"], ["environment"], ["sessionTime"]]);
assert.equal(report.built[0], "[Fable 5.2 ● max] │ web +shared-docs +notes git:(feat/login* [+148 -37])");

// 3. Dragging a block next to another one puts them on the same row; that now equals the saved HUD.
assert.equal(await drag('[data-block="sessionTime"]', '[data-block="environment"]', "after"), true);
report.afterDrag = await rows();
assert.deepEqual(report.afterDrag, [["project"], ["context", "usage"], ["environment", "sessionTime"]]);
assert.equal(await trayCount(), "0");
assert.equal((await preview())[2], "2 CLAUDE.md | 3 rules | 3 MCPs | 5 hooks │ Last reply: 44s ago");

// 4. Dragging into the gap between rows makes a row of its own; dragging onto a row's empty space joins it.
await drag('[data-block="usage"]', '.gap[data-gap-end]', "center");
assert.deepEqual(await rows(), [["project"], ["context"], ["environment", "sessionTime"], ["usage"]]);
await drag('[data-block="usage"]', '.gap[data-gap-before="context"]', "center");
assert.deepEqual(await rows(), [["project"], ["usage"], ["context"], ["environment", "sessionTime"]]);
await drag('[data-block="usage"]', '[data-block="context"]', "after");
assert.deepEqual(await rows(), [["project"], ["context", "usage"], ["environment", "sessionTime"]]);

// 5. Pieces of the first line swap by dragging.
await drag('[data-seg="project"]', '[data-seg="model"]', "before");
report.afterSegmentDrag = (await preview())[0];
assert.equal(report.afterSegmentDrag, "web +shared-docs +notes git:(feat/login* [+148 -37]) │ [Fable 5.2 ● max]");
await drag('[data-seg="project"]', '[data-seg="model"]', "after");
assert.equal((await preview())[0], "[Fable 5.2 ● max] │ web +shared-docs +notes git:(feat/login* [+148 -37])");

// 6. A tag's variants: select Git on the board and switch one on.
await click('#board-body [data-tag="git"]');
assert.equal(await evaluate(`document.querySelector("#detail-body h3").textContent`), "Git");
await click('#detail-body [data-key="gitStatus.showAheadBehind"][data-value="true"]');
assert.match((await preview())[0], /↑3 ↓1/);
report.trayAfterVariant = await trayCount();
assert.equal(report.trayAfterVariant, "1");
await shot("2-built-with-detail");

// 7. Typing in a field keeps the field and updates the HUD.
await addTag("custom");
await evaluate(`(() => { const field = document.querySelector('#detail-body [data-key="display.customLine"]'); field.focus(); field.value = "写点什么"; field.dispatchEvent(new Event("input", { bubbles: true })); })()`);
assert.match((await preview())[0], /写点什么$/);
assert.equal(await evaluate(`document.activeElement?.dataset.key`), "display.customLine");

// 8. Scenarios and width.
await click('#scenarios [data-scenario="context"]');
assert.match((await preview())[1], /88% \(in: 2k, cache: 878k\)/);
await click('#scenarios [data-scenario="main"]');
await click('#board-body [data-tag="git"]');
await click('#detail-body [data-key="gitStatus.showWorktree"][data-value="true"]');
assert.match((await preview())[0], /git:\(main\*.*⎇ hotfix/);
await click('#scenarios [data-scenario="normal"]');

// 9. Activity tags, the two that print last, and cost as its own block.
for (const id of ["tools", "agents", "todos", "sessionTokens", "compactions", "cost"]) await addTag(id);
assert.equal(await evaluate(`document.querySelectorAll("#board-body .row-tail [data-block]").length`), 2);
await click('#detail-body [data-key="@costPlacement"][data-value="\\"block\\""]');
assert.ok((await rows()).some((row) => row.includes("cost")));
await drag('[data-block="sessionTokens"]', '[data-block="usage"]', "after");
assert.equal(await evaluate(`document.querySelectorAll("#board-body .row-tail [data-block]").length`), 1);
report.full = await preview();
await shot("3-full", "#stage");

// 10. Whole-HUD settings: language and a colour.
await click('#whole-body [data-key="language"][data-value="\\"zh\\""]');
assert.match((await preview()).join("\n"), /上下文/);
await click('#whole-body .sw[data-key="colors.model"][data-value="\\"magenta\\""]');
assert.equal(await evaluate(`document.querySelector("#preview .ln").querySelector(".c-magenta")?.textContent`), "[Fable 5.2 ● max]");
await shot("4-whole", "#whole");

// 11. What gets handed over.
report.exported = await evaluate(`window.__builder.exportText()`);
report.invalid = await evaluate(`window.__builder.model.diff(window.__builder.getState()).length - document.querySelectorAll("#picks li code").length`);
await click("#tray-toggle");
await shot("5-tray");
await click("#tray-toggle");

// 12. A reload keeps the work; loading the saved config shows no changes; clearing empties the HUD.
const before = await preview();
await load();
assert.deepEqual(await preview(), before);
await click("#start-current");
assert.equal(await trayCount(), "0");
report.current = await preview();
await shot("6-current");
await click("#start-empty");
assert.match((await preview())[0], /还是空的/);

// 13. Single-line layout and a narrow window.
await click("#start-current");
await click('#whole-body [data-key="lineLayout"][data-value="\\"compact\\""]');
report.compact = await preview();
await shot("7-compact", "#stage");
await page("Emulation.setDeviceMetricsOverride", { width: 760, height: 1000, deviceScaleFactor: 1, mobile: false });
await evaluate("window.scrollTo(0, 0)");
await shot("8-narrow");

report.pageErrors = await evaluate("window.__errors");
report.browserLog = browserLog;
console.log(JSON.stringify(report, null, 2));
assert.deepEqual(report.pageErrors, []);
assert.deepEqual(browserLog, []);
console.log(`builder checks passed; screenshots in ${outDir}`);
socket.close();
process.exit(0);
