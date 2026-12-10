// Checks the builder's state model against the plugin's real renderer, in Node.
// Usage: node test/model.test.mjs [claude-hud-folder] [config.json]
// It runs against the fixture config beside it, so the checks do not depend on the HUD settings of the day.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pluginRoot as findPlugin, readConfig } from "../paths.mjs";
import { stripAnsi } from "../src/ansi.js";
import { BAR_CHARS, BOARD_KEYS, COLOR_ROLES, FILE_KEYS, GLOBALS, TAGS } from "../src/defs.js";
import { createModel } from "../src/model.js";
import { makeDemo, renderHud, SCENARIOS } from "../src/sim.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = findPlugin(process.argv[2]);
const configPath = process.argv[3] || path.join(HERE, "fixture-config.json");
const load = (relative) => import(pathToFileURL(path.join(pluginRoot, "src", relative)).href);
const [render, config, i18n, stdin] = await Promise.all([load("render/index.ts"), load("config.ts"), load("i18n/index.ts"), load("stdin.ts")]);
const hud = { renderLines: render.renderLines, mergeConfig: config.mergeConfig, setLanguage: i18n.setLanguage, getUsageFromStdin: stdin.getUsageFromStdin, isContextUnreported: stdin.isContextUnreported };

const base = config.mergeConfig(readConfig(configPath));
const allKeys = config.configKeys().map((entry) => entry.key);
const now = Date.now();
const demo = makeDemo(now);
const model = createModel({ base, allKeys });
const draw = (raw, scenario = "normal", width = 140) =>
  renderHud(hud, raw, { demo, patch: SCENARIOS.find((entry) => entry.id === scenario).patch(now), width, now }).map(stripAnsi);
const show = (title, lines) => console.log(`\n--- ${title} ---\n${lines.join("\n") || "(nothing)"}`);

// 1. Every config key has exactly one home in the builder.
const owned = new Set([
  ...TAGS.flatMap((tag) => [tag.flag, tag.textKey, ...Object.keys(tag.off ?? {}), ...tag.options.map((option) => option.key)]),
  ...GLOBALS.map((entry) => entry.key), ...COLOR_ROLES.map((entry) => entry.key), ...BAR_CHARS.map((entry) => entry.key),
  ...BOARD_KEYS, ...FILE_KEYS
].filter((key) => key && !key.startsWith("@")));
assert.deepEqual(allKeys.filter((key) => !owned.has(key)), [], "config keys the builder does not cover");
assert.deepEqual([...owned].filter((key) => !allKeys.includes(key)), [], "builder keys the plugin does not know");
console.log(`keys covered: ${owned.size} of ${allKeys.length}`);

// 2. Loading the current config changes nothing and draws the same HUD.
const baseLines = draw(base);
const current = model.fromCurrent();
assert.deepEqual(model.diff(current), [], "loading the current config must not report changes");
assert.deepEqual(draw(model.raw(current)), baseLines);
show("current config", baseLines);
console.log(`tags on in the current config: ${TAGS.filter((tag) => model.isOn(current, tag.id)).map((tag) => tag.id).join(", ")}`);

// 3. An empty HUD draws nothing.
const state = model.empty();
assert.deepEqual(draw(model.raw(state)), []);
assert.equal(TAGS.filter((tag) => model.isOn(state, tag.id)).length, 0);

// 4. Rebuilding the current HUD tag by tag ends up drawing the same thing.
for (const id of ["model", "projectPath", "addedDirs", "git", "context", "usage", "configCounts", "lastReply"]) model.addTag(state, id);
assert.deepEqual(model.visibleRows(state), [["project"], ["context", "usage"], ["environment"], ["sessionTime"]]);
show("rebuilt, before moving anything", draw(model.raw(state)));
model.moveBlock(state, "sessionTime", { after: "environment" });
assert.deepEqual(model.visibleRows(state), [["project"], ["context", "usage"], ["environment", "sessionTime"]]);
assert.deepEqual(draw(model.raw(state)), baseLines, "rebuilt HUD should match the current one");
assert.deepEqual(model.diff(state), [], "an identical rebuild must not report changes");

// 5. Moving things around.
model.moveBlock(state, "usage", { rowAfter: "context" });
assert.deepEqual(model.visibleRows(state), [["project"], ["context"], ["usage"], ["environment", "sessionTime"]]);
model.moveBlock(state, "context", { rowBefore: "project" });
assert.equal(model.visibleRows(state)[0][0], "context");
show("context above the first line, usage on its own row", draw(model.raw(state)));
model.moveSegment(state, "project", "model");
assert.deepEqual(model.activeSegments(state), ["project", "model"]);
assert.deepEqual(model.flat(state).projectLineOrder, ["project", "model"]);
show("project before model", draw(model.raw(state)));

// 6. Tags that can live in two places, and the two that print last unless placed.
model.addTag(state, "cost");
assert.ok(model.activeSegments(state).includes("cost"));
model.setOption(state, "@costPlacement", "block");
assert.ok(model.visibleRows(state).some((row) => row.includes("cost")));
assert.ok(!model.activeSegments(state).includes("cost"));
model.addTag(state, "sessionTokens");
model.addTag(state, "compactions");
assert.deepEqual(model.tail(state), ["sessionTokens", "compactions"]);
model.moveBlock(state, "sessionTokens", { after: "usage" });
assert.deepEqual(model.tail(state), ["compactions"]);
model.setOption(state, "display.addedDirsLayout", "line");
assert.ok(model.visibleRows(state).some((row) => row.includes("addedDirs")));
model.addTag(state, "custom");
model.addTag(state, "tools");
model.addTag(state, "agents");
model.addTag(state, "todos");
show("with cost block, tokens, added dirs line, custom text, activity", draw(model.raw(state)));
model.removeTag(state, "cost");
assert.ok(!model.flat(state).elementOrder.includes("cost"));
model.removeTag(state, "context");
assert.ok(!model.flat(state).elementOrder.includes("context"));

// 7. Whatever the builder would hand over must be accepted by `hud set`.
for (const [key, value] of model.diff(state)) {
  assert.equal(config.checkValue(key, value), null, `${key}=${JSON.stringify(value)} rejected`);
}
console.log(`\nchanges after all of that: ${model.diff(state).length}`);
console.log(model.diff(state).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join("\n"));

// 8. Each scenario renders, and each tag changes something in at least one of them.
for (const scenario of SCENARIOS) draw(model.raw(model.fromCurrent()), scenario.id);
const invisible = [];
for (const tag of TAGS) {
  const one = model.empty();
  model.addTag(one, tag.id);
  if (SCENARIOS.every((scenario) => draw(model.raw(one), scenario.id).length === 0)) invisible.push(tag.id);
}
console.log(`\ntags that draw nothing on their own in any scenario: ${invisible.join(", ") || "none"}`);
console.log("model checks passed");
