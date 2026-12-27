// Checks the builder against claude-hud itself: the catalog built from the plugin's own schema, the state
// model, and the plugin's real renderer, run here the way the page runs it.
//
// Every check compares the plugin with itself (a render with a render, a value with the plugin's own
// validation), so nothing here quotes HUD text and the checks keep meaning the same when the plugin changes.
// Usage: node test/invariants.test.mjs [claude-hud-folder]      (or set CLAUDE_HUD_DIR)
// The random walk prints its seed; HUD_TEST_SEED=<seed> replays the same walk.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import vm from "node:vm";
import { pluginRoot as findPlugin, readConfig } from "../paths.mjs";
import { escapeHtml, stripAnsi } from "../src/ansi.js";
import { parseAccepts } from "../src/accepts.js";
import { buildCatalog, schemaFrom } from "../src/catalog.js";
import { createModel, getPath, sanitizeImport, setPath } from "../src/model.js";
import { EN, tOption, UI } from "../src/i18n.js";
import { OVERLAY } from "../src/overlay.js";
import { makeDemo, renderHud, SCENARIOS, scenarioValues, simPatch } from "../src/sim.js";
import { DEFAULT_MODE, DEFAULT_SKIN, MODES, ROOT_SKIN, skins as pageSkins } from "../src/skins.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const pluginDir = findPlugin(process.argv[2] || process.env.CLAUDE_HUD_DIR);
const load = (relative) => import(pathToFileURL(path.join(pluginDir, "src", relative)).href);
const [render, config, i18n, stdin] = await Promise.all([load("render/index.ts"), load("config.ts"), load("i18n/index.ts"), load("stdin.ts")]);
// Only the English descriptions come from schema.ts, so everything else can still be checked without it.
const schemaModule = await load("schema.ts").catch((error) => {
  console.log(`note: could not load schema.ts (${error.message}); descriptions are left empty`);
  return {};
});
const hud = {
  renderLines: render.renderLines, mergeConfig: config.mergeConfig, setLanguage: i18n.setLanguage,
  getUsageFromStdin: stdin.getUsageFromStdin, isContextUnreported: stdin.isContextUnreported
};

// ---------- reporting ----------

const INV = {
  coverage: "1 coverage",
  current: "2 start from current",
  empty: "3 start empty",
  valid: "4 valid values",
  merge: "5 merge round trip",
  exported: "6 export matches preview",
  throws: "7 no action throws",
  actions: "7 actions do what they say",
  synthetic: "8 synthetic upstream",
  importExport: "9 import & i18n",
  skins: "10 skins"
};
const failures = new Map();
const SHOWN_PER_INVARIANT = 12;
const json = (value) => (value === undefined ? "undefined" : JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Workflow commands end at a newline, and their title is a property, where : and , end it too.
const escapeData = (text) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (text) => escapeData(text).replace(/:/g, "%3A").replace(/,/g, "%2C");

function fail(invariant, detail) {
  const count = (failures.get(invariant) ?? 0) + 1;
  failures.set(invariant, count);
  if (count > SHOWN_PER_INVARIANT) return;
  console.log(`FAIL [${invariant}] ${detail}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=${escapeProperty(`invariant ${invariant}`)}::${escapeData(detail)}`);
}
const describe = (error) => (error instanceof Error ? (error.stack ?? error.message).split("\n").slice(0, 3).map((line) => line.trim()).join(" ") : String(error));
/** Runs fn; a throw is reported under `invariant` and gives undefined. */
function attempt(invariant, what, fn) {
  try {
    return fn();
  } catch (error) {
    fail(invariant, `${what} threw: ${describe(error)}`);
    return undefined;
  }
}

// ---------- rendering ----------

// A fixed instant, so a failure replays exactly.
const NOW = Date.UTC(2026, 5, 15, 9, 30);
const demo = makeDemo(NOW);
const WIDTHS = [140, 60];
const VIEWS = SCENARIOS.flatMap((scenario) => WIDTHS.map((width) => ({ scenario, width, name: `scenario ${scenario.id}, width ${width}` })));
const draw = (raw, view) => renderHud(hud, raw, { demo, patch: view.scenario.patch(NOW), width: view.width, now: NOW });

function firstDifference(a, b) {
  const at = a.findIndex((line, index) => line !== b[index]);
  const index = at < 0 ? Math.min(a.length, b.length) : at;
  const plain = (line) => (line === undefined ? "(no line)" : stripAnsi(line));
  const left = plain(a[index]);
  const right = plain(b[index]);
  const shown = left === right ? `${json(a[index])} vs ${json(b[index])}` : `${json(left)} vs ${json(right)}`;
  return `${a.length} vs ${b.length} lines, line ${index + 1}: ${shown}`;
}

/** What `hud set` does with exported key=JSON lines: each value (JSON, or else plain text) goes into the raw config. */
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

// ---------- values the page can emit ----------

function clip(text, max) {
  let out = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    if (out.length + segment.length > max) break;
    out += segment;
  }
  return out;
}
function numbers(option) {
  const values = [option.min, option.max, Math.round((option.min + option.max) / 2)];
  // A control that allows fractions has to get them through as well.
  if (!option.integer) values.push(Math.min(option.max, option.min + 0.5));
  return values;
}
/** Values each kind of control can produce, beyond the default. A raw-JSON control has none that are known to be safe. */
function samples(option) {
  switch (option.type) {
    case "enum": return option.choices.map(([value]) => value);
    case "number": return numbers(option);
    case "optionalNumber": return [null, option.fallback, ...numbers(option)];
    case "text": return ["", "x".repeat(option.maxLength), "专".repeat(option.maxLength), ...["✦ 专注", "🚀 ship it", "a | b │ c"].map((text) => clip(text, option.maxLength))];
    case "list": return [[], ["main", "release/2.0"]];
    default: return [];
  }
}
/** Every key the page lets a person change, with the values to try. */
function editable(catalog) {
  const defaults = new Map(catalog.schema.map((entry) => [entry.key, entry.default]));
  const withDefault = (key, values, type) => (type === "json" || !defaults.has(key) ? values : [...values, defaults.get(key)]);
  const list = [];
  for (const tag of catalog.tags) for (const option of tag.options) list.push({ key: option.key, tag: tag.id, values: withDefault(option.key, samples(option), option.type) });
  for (const option of [...catalog.globals, ...catalog.unsorted]) list.push({ key: option.key, values: withDefault(option.key, samples(option), option.type) });
  const swatches = [...catalog.namedColors.map(([name]) => name), ...catalog.numberedColors.map(([number]) => number), "#7aa2f7"];
  for (const role of catalog.colorRoles) list.push({ key: role.key, values: withDefault(role.key, swatches) });
  for (const bar of catalog.barChars) list.push({ key: bar.key, values: withDefault(bar.key, bar.choices) });
  return list;
}

// ---------- invariant 1 ----------

/** Every schema key used by exactly one part of the catalog, under the kind `owner` records, and nothing else. */
function coverageProblems(catalog, schema) {
  const keys = new Set(schema.map((entry) => entry.key));
  const problems = [];
  // A tag may name one of its keys several times (its switch can also be one of its options, an option can
  // be one of the keys it clears), but no two places may share a key.
  const uses = new Map();
  const use = (key, kind, where, tag) => {
    if (typeof key !== "string" || key.startsWith("@")) return;
    uses.set(key, [...(uses.get(key) ?? []), { kind, where, tag }]);
  };
  for (const tag of catalog.tags) {
    use(tag.flag, "flag", `tag ${tag.id}`, tag.id);
    use(tag.textKey, "text", `tag ${tag.id}`, tag.id);
    for (const key of Object.keys(tag.off ?? {})) use(key, "off", `tag ${tag.id}`, tag.id);
    for (const option of tag.options) use(option.key, "option", `tag ${tag.id}`, tag.id);
  }
  for (const option of catalog.globals) use(option.key, "global", "whole-HUD settings");
  for (const option of catalog.unsorted) use(option.key, "unsorted", "未归类");
  for (const role of catalog.colorRoles) use(role.key, "color", "colours");
  for (const bar of catalog.barChars) use(bar.key, "bar", "bar characters");
  for (const key of catalog.boardKeys) use(key, "board", "layout board");
  for (const key of catalog.fileKeys) use(key, "file", "file paths");
  for (const key of keys) {
    const found = uses.get(key) ?? [];
    const places = [...new Set(found.map((entry) => entry.where))];
    const listed = found.map((entry) => `${entry.kind} in ${entry.where}`).join(", ");
    if (places.length !== 1) problems.push(`${key} has ${places.length} owners${found.length > 0 ? ` (${listed})` : ""}`);
    else if (found.filter((entry) => entry.tag === undefined).length > 1) problems.push(`${key} is listed twice in ${places[0]}`);
    else {
      const said = catalog.owner[key];
      const right = said !== undefined && said.tag === found[0].tag && found.some((entry) => entry.kind === said.kind);
      if (!right) problems.push(`${key} is used as ${listed} but catalog.owner says ${json(said)}`);
    }
  }
  for (const key of uses.keys()) if (!keys.has(key)) problems.push(`the catalog uses ${key}, which the plugin does not have`);
  for (const key of Object.keys(catalog.owner)) if (!keys.has(key)) problems.push(`catalog.owner names ${key}, which the plugin does not have`);
  const conditions = [
    ...catalog.tags.flatMap((tag) => [[`tag ${tag.id}`, tag.blockWhen], ...tag.options.map((option) => [option.key, option.when])]),
    ...[...catalog.globals, ...catalog.unsorted].map((option) => [option.key, option.when])
  ];
  for (const [where, cond] of conditions) {
    if (cond && !cond.key.startsWith("@") && !keys.has(cond.key)) problems.push(`${where} depends on ${cond.key}, which the plugin does not have`);
  }
  const segmentIds = catalog.segments.map((segment) => segment.id);
  const blockIds = catalog.blocks.map((block) => block.id);
  const groupIds = catalog.groups.map((group) => group.id);
  for (const tag of catalog.tags) {
    if (tag.segment !== undefined && !segmentIds.includes(tag.segment)) problems.push(`tag ${tag.id} sits in first-line piece ${tag.segment}, which the plugin does not have`);
    if (tag.block !== undefined && !blockIds.includes(tag.block)) problems.push(`tag ${tag.id} sits in element ${tag.block}, which the plugin does not have`);
    if (!groupIds.includes(tag.group)) problems.push(`tag ${tag.id} is in group ${tag.group}, which the catalog does not list`);
    if (!tag.fixed && tag.segment === undefined && tag.block === undefined) problems.push(`tag ${tag.id} has no place`);
  }
  for (const layout of Object.keys(catalog.segmentOrder)) {
    if (!same([...catalog.segmentOrder[layout]].sort(), [...segmentIds].sort())) problems.push(`segmentOrder.${layout} is not every first-line piece once`);
  }
  return problems;
}

function checkCatalogData(invariant, label, catalog, schema) {
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(catalog)), catalog)) fail(invariant, `${label}: the catalog does not survive JSON unchanged`);
  if (JSON.stringify(buildCatalog(structuredClone(schema))) !== JSON.stringify(catalog)) fail(invariant, `${label}: building the catalog twice gives different results`);
}

// ---------- invariants 4, 5 and 6 for one state ----------

/**
 * The page's claims about one state: every change it would hand over passes the plugin's check and names no
 * file (4), the plugin keeps every value as the page states it (5), and pasting the changes into `hud set`
 * draws what the preview drew (6, for the given views).
 */
function checkState(ctx, state, where, views) {
  const { model, raw, name } = ctx;
  const out = attempt(ctx.as(INV.throws), `${name}, ${where}: reading the config`, () => ({ flat: model.flat(state), diff: model.diff(state), raw: model.raw(state) }));
  if (!out) return;
  for (const [key, value] of out.diff) {
    if (ctx.catalog.fileKeys.includes(key)) fail(ctx.as(INV.valid), `${name}, ${where}: the changes include the file key ${key}`);
    const problem = ctx.check(key, value);
    if (problem) fail(ctx.as(INV.valid), `${name}, ${where}: ${key}=${json(value)} would be refused (${problem})`);
  }
  if (!ctx.merge) return;
  const merged = ctx.merge(structuredClone(out.raw));
  for (const key of ctx.allKeys) {
    if (!same(getPath(merged, key), out.flat[key])) fail(ctx.as(INV.merge), `${name}, ${where}: the page says ${key}=${json(out.flat[key])}, the plugin makes it ${json(getPath(merged, key))}`);
  }
  if (views.length === 0) return;
  const applied = applyLines(raw, out.diff.map(([key, value]) => `${key}=${JSON.stringify(value)}`));
  const minimal = attempt(ctx.as(INV.throws), `${name}, ${where}: building minimalConfig`, () => model.minimalConfig(state));
  if (minimal) {
    for (const fileKey of ctx.catalog.fileKeys) {
      if (getPath(minimal, fileKey) !== undefined) fail(ctx.as(INV.valid), `${name}, ${where}: minimalConfig includes file key ${fileKey}`);
    }
  }
  const previews = views.map((view) => {
    const preview = attempt(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: rendering the preview`, () => draw(out.raw, view));
    const real = attempt(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: rendering the exported config`, () => draw(applied, view));
    if (preview && real && !same(preview, real)) fail(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: ${firstDifference(preview, real)}`);
    if (minimal) {
      const fromMinimal = attempt(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: rendering minimalConfig`, () => draw(minimal, view));
      if (preview && fromMinimal && !same(preview, fromMinimal)) fail(ctx.as(INV.exported), `${name}, ${where}, ${view.name} (minimalConfig): ${firstDifference(preview, fromMinimal)}`);
    }
    return preview;
  });
  if (previews[0]) checkBoard(ctx, state, out.raw, previews[0], where, views[0]);
}

/**
 * The board as the page shows it (its rows, pins and first-line order), written out in full, has to draw what
 * the config the page hands over draws, which may keep the saved lists instead. So does the board with the
 * elements and pieces the page keeps out of sight (nothing on there) left in. Only the multi-line layout
 * reads all of them, and only there is every first-line piece moved by its name.
 */
function checkBoard(ctx, state, raw, drawn, where, view) {
  const { model, catalog } = ctx;
  if (!model.expanded(state)) return;
  const shownRows = model.visibleRows(state);
  const boards = [
    ["the board with what it keeps out of sight", state.rows, state.rightAlign, state.segments],
    ["the board", shownRows, state.rightAlign.filter((id) => shownRows.flat().includes(id)), model.activeSegments(state)]
  ];
  let previous;
  for (const [label, rows, pins, segments] of boards) {
    // The plugin needs some element listed; for a board that lists none the page names one that draws nothing.
    const listed = rows.flat();
    const board = {
      elementOrder: listed.length > 0 ? listed : getPath(raw, "elementOrder"),
      "display.mergeGroups": rows.filter((row) => row.length > 1),
      "display.rightAlign": pins,
      projectLineOrder: segments
    };
    if (same(board, previous)) continue;
    previous = board;
    const spelled = structuredClone(raw);
    for (const [key, value] of Object.entries(board)) if (catalog.boardKeys.includes(key)) setPath(spelled, key, structuredClone(value));
    const shown = attempt(ctx.as(INV.actions), `${ctx.name}, ${where}, ${view.name}: rendering ${label} written out`, () => draw(spelled, view));
    if (shown && !same(shown, drawn)) {
      fail(ctx.as(INV.actions), `${ctx.name}, ${where}, ${view.name}: ${label} shows ${json(board)}, the config draws something else: ${firstDifference(shown, drawn)}`);
    }
  }
  // What the board shows has a tag on there; a tag that is not in an element of its own lives on the first line.
  const firstLine = catalog.blocks.find((block) => block.firstLine)?.id;
  const spots = catalog.tags.filter((tag) => model.isOn(state, tag.id)).map((tag) => model.place(state, tag));
  const hosts = new Set(spots.map((spot) => spot.block ?? firstLine));
  const pieces = new Set(spots.map((spot) => spot.segment));
  for (const id of [...shownRows.flat(), ...model.tail(state)]) {
    if (!hosts.has(id)) fail(ctx.as(INV.actions), `${ctx.name}, ${where}: the board shows the element ${id}, but no tag is on there`);
  }
  for (const id of model.activeSegments(state)) {
    if (!pieces.has(id)) fail(ctx.as(INV.actions), `${ctx.name}, ${where}: the first line shows the piece ${id}, but no tag is on there`);
  }
}

/** Runs one model action; a throw is a failure of invariant 7. */
function act(ctx, label, fn) {
  try {
    fn();
    return true;
  } catch (error) {
    fail(ctx.as(INV.throws), `${ctx.name}: ${label} threw: ${describe(error)}`);
    return false;
  }
}

/** What a saved state must look like after `adopt`, whatever went in. */
function checkAdopted(ctx, state, where) {
  const blockIds = ctx.catalog.blocks.map((block) => block.id);
  const segmentIds = ctx.catalog.segments.map((segment) => segment.id);
  const problems = [];
  if (!state || typeof state !== "object") problems.push("it is not an object");
  else {
    for (const [key, value] of Object.entries(state.opts ?? {})) {
      if (!ctx.allKeys.includes(key)) problems.push(`it keeps the unknown key ${key}`);
      else if (ctx.check(key, value)) problems.push(`it keeps ${key}=${json(value)}, which the plugin refuses`);
    }
    const listed = (state.rows ?? []).flat();
    if (listed.some((id) => !blockIds.includes(id)) || new Set(listed).size !== listed.length) problems.push(`its rows are ${json(state.rows)}`);
    if (!same([...(state.segments ?? [])].sort(), [...segmentIds].sort())) problems.push(`its first-line order is ${json(state.segments)}`);
    if ((state.rightAlign ?? []).some((id) => !blockIds.includes(id))) problems.push(`its right alignment is ${json(state.rightAlign)}`);
    for (const option of ctx.catalog.tags.flatMap((tag) => tag.options).filter((entry) => entry.key.startsWith("@"))) {
      const value = state[option.key.slice(1)];
      if (!option.choices.some(([choice]) => same(choice, value))) problems.push(`its ${option.key} is ${json(value)}`);
    }
  }
  for (const problem of problems) fail(ctx.as(INV.actions), `${ctx.name}, ${where}: after adopt ${problem}`);
}

/**
 * Elements the page takes off the board after any change: those whose tag lives there only some of the time
 * while it sits elsewhere or is off. A state started from the config can still list them.
 */
function dropped(ctx, state) {
  const active = ctx.model.activeBlocks(state);
  return (id) => ctx.catalog.tags.some((tag) => tag.block === id && tag.blockWhen) && !active.has(id);
}

/**
 * Where moving an element leaves it: next to its anchor in that row, in a row of its own just above or below
 * the anchor's row, in a row of its own at the end (also when the anchor is not on the board), or off the
 * board, with every other row as it was. Beyond the elements it drops (see dropped), the page puts an
 * element back while an "@" choice has its tag there, and keeps the first element on a board that would
 * otherwise be empty.
 */
function checkMove(ctx, before, state, blockId, target, where) {
  const { model, catalog } = ctx;
  if (!catalog.blocks.some((block) => block.id === blockId)) return;
  const anchor = target.before ?? target.after ?? target.rowBefore ?? target.rowAfter;
  const problem = (detail) => fail(ctx.as(INV.actions), `${ctx.name}, ${where}: moving ${blockId} to ${json(target)} ${detail}; the rows went from ${json(before.rows)} to ${json(state.rows)}`);
  if (anchor === blockId) {
    if (!same(state, before)) problem("changes the state although the element is its own anchor");
    return;
  }
  if (target.tail && !catalog.blocks.find((block) => block.id === blockId)?.tail) {
    // The last lines only take the elements that print there by themselves; the page offers them to no other.
    if (!same(state, before)) problem("changes the state although this element has no place on the last lines");
    return;
  }
  const { rows } = state;
  const gone = dropped(ctx, state);
  const kept = catalog.blocks.find((block) => block.firstLine)?.id ?? catalog.blocks[0]?.id;
  const others = (list) => list.map((row) => row.filter((id) => id !== blockId && !gone(id))).filter((row) => row.length > 0);
  if (!same(others(rows), others(before.rows)) && !(others(before.rows).length === 0 && same(rows, [[kept]]))) problem("changes other rows");
  const at = rows.findIndex((row) => row.includes(blockId));
  if (target.tail) {
    const back = catalog.tags.some((tag) => tag.block === blockId && tag.blockWhen?.key.startsWith("@") && model.place(state, tag, "expanded").block === blockId && model.isOn(state, tag.id));
    if (at >= 0 && !back && !(blockId === kept && same(rows, [[kept]]))) problem("leaves it on the board");
    return;
  }
  if (at < 0) {
    if (!gone(blockId)) problem("takes it off the board");
    return;
  }
  const row = rows[at];
  if (target.end || !before.rows.some((members) => members.includes(anchor))) {
    if (!same(row, [blockId]) || at !== rows.length - 1) problem("does not put it in a row of its own at the end");
  } else if (gone(anchor)) {
    // The anchor itself left the board; the element took its place.
  } else if (target.rowBefore !== undefined || target.rowAfter !== undefined) {
    const next = rows[target.rowBefore !== undefined ? at + 1 : at - 1];
    if (row.length !== 1 || !next?.includes(anchor)) problem(`does not put it in a row of its own ${target.rowBefore !== undefined ? "above" : "below"} the row of ${anchor}`);
  } else if (!row.includes(anchor) || row[row.indexOf(anchor) + (target.after !== undefined ? 1 : -1)] !== blockId) {
    problem(`does not put it right ${target.after !== undefined ? "after" : "before"} ${anchor} in that row`);
  }
}

/** A pin comes off when it was on; otherwise it goes on in a merged row and replaces any other pin in that row. Rows and other rows' pins stay. */
function checkPin(ctx, before, state, blockId, where) {
  if (!ctx.catalog.blocks.some((block) => block.id === blockId)) return;
  const problem = (detail) => fail(ctx.as(INV.actions), `${ctx.name}, ${where}: pinning ${blockId} ${detail}; the pins went from ${json(before.rightAlign)} to ${json(state.rightAlign)} in rows ${json(state.rows)}`);
  const gone = dropped(ctx, state);
  const strip = (list) => list.map((row) => row.filter((id) => !gone(id))).filter((row) => row.length > 0);
  if (!same(strip(state.rows), strip(before.rows))) problem("changes the rows");
  const row = state.rows.find((members) => members.includes(blockId)) ?? [];
  const was = before.rightAlign.includes(blockId);
  const now = state.rightAlign.includes(blockId);
  if (was && now) problem("leaves the pin on");
  if (!was && now !== row.length > 1) problem(now ? "pins it outside a merged row" : "does not pin it in its merged row");
  if (now && row.some((id) => id !== blockId && state.rightAlign.includes(id))) problem("leaves another pin in its row");
  // Only pins in merged rows count; the rest go after any change.
  const merged = new Set(state.rows.filter((members) => members.length > 1).flat());
  const elsewhere = (list) => list.filter((id) => merged.has(id) && !row.includes(id));
  if (!same(elsewhere(state.rightAlign), elsewhere(before.rightAlign))) problem("changes pins in other rows");
}

/** A moved first-line piece sits right before the piece it was dropped on, or last; the others keep their order. */
function checkPiece(ctx, before, state, segmentId, beforeId, where) {
  const problem = (detail) => fail(ctx.as(INV.actions), `${ctx.name}, ${where}: moving piece ${segmentId} before ${beforeId} ${detail}: ${json(before.segments)} became ${json(state.segments)}`);
  if (segmentId === beforeId || !before.segments.includes(segmentId)) {
    if (!same(state.segments, before.segments)) problem("changes the order");
    return;
  }
  const rest = (list) => list.filter((id) => id !== segmentId);
  if (state.segments.length !== before.segments.length || !same(rest(state.segments), rest(before.segments))) problem("changes the other pieces");
  else if (beforeId !== null && before.segments.includes(beforeId) ? state.segments[state.segments.indexOf(beforeId) - 1] !== segmentId : state.segments.at(-1) !== segmentId) {
    problem(beforeId !== null && before.segments.includes(beforeId) ? `does not put it right before ${beforeId}` : "does not put it last");
  }
}

/** Switching the layout keeps what was moved on the first line: two pieces the old layout puts the other way round stay in their order. */
function checkRelayout(ctx, before, state, where) {
  const native = ctx.catalog.segmentOrder[ctx.model.expanded(before) ? "expanded" : "compact"];
  for (const [index, piece] of before.segments.entries()) {
    for (const later of before.segments.slice(index + 1)) {
      if (native.indexOf(piece) < native.indexOf(later) || !state.segments.includes(piece) || !state.segments.includes(later)) continue;
      if (state.segments.indexOf(piece) > state.segments.indexOf(later)) {
        fail(ctx.as(INV.actions), `${ctx.name}, ${where}: piece ${piece} was moved before ${later}, and switching the layout puts it back after: ${json(before.segments)} became ${json(state.segments)}`);
        return;
      }
    }
  }
}

// ---------- the sweeps ----------

/** Every tag added, every value of each of its options tried, then the tag removed again. */
function sweepTags(ctx, start, label) {
  const { model } = ctx;
  const state = attempt(ctx.as(INV.throws), `${ctx.name}: ${label}`, start);
  if (!state) return;
  let step = 0;
  const check = (where) => checkState(ctx, state, `${label}, ${where}`, [VIEWS[step++ % VIEWS.length]]);
  const options = editable(ctx.catalog);
  for (const tag of ctx.catalog.tags) {
    // In the compact layout the plugin draws an element that has no switch either always or never.
    const fixedInCompact = tag.flag === undefined && tag.textKey === undefined && !model.expanded(state);
    act(ctx, `adding tag ${tag.id}`, () => model.addTag(state, tag.id));
    check(`added ${tag.id}`);
    if (model.isOn(state, tag.id) !== (!fixedInCompact || tag.compactAlways === true)) {
      fail(ctx.as(INV.actions), `${ctx.name}, ${label}: after adding tag ${tag.id} the page says it is ${model.isOn(state, tag.id) ? "on" : "off"}`);
    }
    for (const { key: optionKey, values } of options.filter((entry) => entry.tag === tag.id)) {
      for (const value of values) {
        // A tag that is on and that this option puts into its element stays on there.
        const movers = model.expanded(state) ? ctx.catalog.tags.filter((other) => other.blockWhen?.key === optionKey && model.isOn(state, other.id)) : [];
        act(ctx, `setting ${optionKey}=${json(value)}`, () => model.setOption(state, optionKey, value));
        for (const other of movers) {
          if (model.expanded(state) && model.place(state, other).block !== undefined && !model.isOn(state, other.id)) {
            fail(ctx.as(INV.actions), `${ctx.name}, ${label}: setting ${optionKey}=${json(value)} puts tag ${other.id} into its element but switches it off`);
          }
        }
        check(`${tag.id}: ${optionKey}=${json(value)}`);
      }
    }
    // The keys a tag clears when it goes can each draw it alone (today's spend without the session's cost, the
    // account without the plan), so they are on when it goes, and with one of them on it is on.
    const lingering = Object.entries(tag.off ?? {})
      .map(([key, off]) => [key, options.find((entry) => entry.key === key)?.values.find((value) => !same(value, off))])
      .filter(([, value]) => value !== undefined);
    for (const [key, value] of lingering) act(ctx, `setting ${key}=${json(value)}`, () => model.setOption(state, key, value));
    act(ctx, `removing tag ${tag.id}`, () => model.removeTag(state, tag.id));
    check(`removed ${tag.id}`);
    if (model.isOn(state, tag.id) !== (fixedInCompact && tag.compactAlways === true)) {
      fail(ctx.as(INV.actions), `${ctx.name}, ${label}: after removing tag ${tag.id} the page says it is ${model.isOn(state, tag.id) ? "on" : "off"}`);
    }
    for (const [key, value] of lingering) {
      act(ctx, `setting ${key}=${json(value)}`, () => model.setOption(state, key, value));
      checkState(ctx, state, `${label}, ${key}=${json(value)} with tag ${tag.id} taken away`, VIEWS);
      act(ctx, `removing tag ${tag.id}`, () => model.removeTag(state, tag.id));
    }
  }
  for (const { key, values, tag } of options) {
    if (tag) continue;
    for (const value of values) {
      act(ctx, `setting ${key}=${json(value)}`, () => model.setOption(state, key, value));
      check(`${key}=${json(value)}`);
    }
  }
  checkState(ctx, state, `${label}, at the end`, VIEWS);
}

/** Every element moved to every kind of place, every pin toggled, every first-line piece moved past every other. */
function sweepMoves(ctx) {
  const { model } = ctx;
  const state = attempt(ctx.as(INV.throws), `${ctx.name}: starting from the current config`, () => model.fromCurrent());
  if (!state) return;
  for (const tag of ctx.catalog.tags) act(ctx, `adding tag ${tag.id}`, () => model.addTag(state, tag.id));
  let step = 0;
  const check = (where) => checkState(ctx, state, `moves, ${where}`, [VIEWS[step++ % VIEWS.length]]);
  const blockIds = ctx.catalog.blocks.map((block) => block.id);
  const layouts = ctx.catalog.globals.find((option) => option.key === "lineLayout")?.choices?.map(([value]) => value) ?? [];
  for (const layout of layouts.length > 0 ? layouts : [undefined]) {
    if (layout !== undefined) act(ctx, `switching to the ${layout} layout`, () => model.setOption(state, "lineLayout", layout));
    const pinTwice = (blockId) => {
      for (let twice = 0; twice < 2; twice += 1) {
        const was = structuredClone(state);
        act(ctx, `pinning ${blockId}`, () => model.toggleRightAlign(state, blockId));
        checkPin(ctx, was, state, blockId, `moves, ${layout ?? ""}`);
        check(`${layout ?? ""} pin ${blockId}`);
      }
    };
    for (const blockId of blockIds) {
      const anchors = model.visibleRows(state).flat().filter((id) => id !== blockId);
      const picks = [anchors[0], anchors[Math.floor(anchors.length / 2)], anchors.at(-1)].filter((id) => id !== undefined);
      const targets = [...picks.flatMap((anchor) => [{ before: anchor }, { after: anchor }, { rowBefore: anchor }, { rowAfter: anchor }]), { end: true }, { tail: true }];
      for (const target of targets) {
        const was = structuredClone(state);
        act(ctx, `moving ${blockId} to ${json(target)}`, () => model.moveBlock(state, blockId, target));
        checkMove(ctx, was, state, blockId, target, `moves, ${layout ?? ""}`);
        check(`${layout ?? ""} ${blockId} to ${json(target)}`);
        // Pins only hold in a merged row, which joining another element's row makes.
        if (target.after !== undefined && target.after === picks[0]) pinTwice(blockId);
      }
      pinTwice(blockId);
    }
    for (const segmentId of state.segments) {
      for (const before of [...state.segments, null]) {
        const was = structuredClone(state);
        act(ctx, `moving piece ${segmentId} before ${before}`, () => model.moveSegment(state, segmentId, before));
        checkPiece(ctx, was, state, segmentId, before, `moves, ${layout ?? ""}`);
        check(`${layout ?? ""} piece ${segmentId} before ${before}`);
      }
    }
    checkState(ctx, state, `moves in the ${layout} layout, at the end`, VIEWS);
  }
}

// ---------- the random walk ----------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A saved state gone wrong in one of the ways a state saved by another build of the page can be. */
function garbage(random, state, catalog) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const saved = JSON.parse(JSON.stringify(state));
  const stranger = pick(["ghost", "", 7, null, { id: "x" }, ["project"]]);
  switch (Math.floor(random() * 8)) {
    case 0: return pick([null, undefined, 42, "state", [], {}, true]);
    case 1: saved.rows = [...saved.rows, [stranger], "row", [], [saved.rows.flat()[0]], [...saved.rows.flat()]]; return saved;
    case 2: saved.segments = [stranger, ...saved.segments.slice(1), saved.segments[0], saved.segments[0]]; return saved;
    case 3:
      saved.opts = {
        ...saved.opts, "no.such.key": 1, "display.showModel": "yes", lineLayout: "sideways", maxWidth: 5000,
        "colors.model": "#zzzzzz", elementOrder: ["ghost"], "display.externalUsagePath": "/tmp/usage.json", ["__proto__"]: { polluted: true }
      };
      return saved;
    case 4: saved.rightAlign = [stranger, ...saved.rightAlign, ...catalog.blocks.map((block) => block.id)]; return saved;
    case 5: for (const key of Object.keys(saved)) if (!["opts", "rows", "segments", "rightAlign"].includes(key)) saved[key] = pick(["attic", 3, null, []]); return saved;
    case 6: delete saved[pick(["opts", "rows", "segments", "rightAlign"])]; return saved;
    default: return { opts: "x", rows: 5, segments: {}, rightAlign: "usage", costPlacement: { at: "block" } };
  }
}

function walk(ctx, random, steps) {
  const { model } = ctx;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const options = editable(ctx.catalog);
  const tagIds = ctx.catalog.tags.map((tag) => tag.id);
  const blockIds = ctx.catalog.blocks.map((block) => block.id);
  const segmentIds = ctx.catalog.segments.map((segment) => segment.id);
  let state = model.fromCurrent();
  for (let step = 0; step < steps; step += 1) {
    const roll = random();
    let label;
    if (roll < 0.28) {
      const id = pick(tagIds);
      const adding = roll < 0.18;
      label = `${adding ? "add" : "remove"} ${id}`;
      // As in sweepTags: the single-line layout draws an element that has no switch either always or never.
      const tag = ctx.catalog.tags.find((entry) => entry.id === id);
      const fixedInCompact = tag.flag === undefined && tag.textKey === undefined && !model.expanded(state);
      if (act(ctx, label, () => (adding ? model.addTag(state, id) : model.removeTag(state, id)))) {
        const expected = adding ? !fixedInCompact || tag.compactAlways === true : fixedInCompact && tag.compactAlways === true;
        if (model.isOn(state, id) !== expected) fail(ctx.as(INV.actions), `${ctx.name}, walk step ${step}: after ${adding ? "adding" : "removing"} tag ${id} the page says it is ${expected ? "off" : "on"}`);
      }
    } else if (roll < 0.52) {
      const entry = pick(options);
      if (entry.values.length === 0) continue;
      const value = pick(entry.values);
      label = `set ${entry.key}=${json(value)}`;
      act(ctx, label, () => model.setOption(state, entry.key, value));
    } else if (roll < 0.64) {
      const id = pick(blockIds);
      const anchor = pick(blockIds);
      const target = pick([{ before: anchor }, { after: anchor }, { rowBefore: anchor }, { rowAfter: anchor }, { end: true }, { tail: true }]);
      label = `move ${id} to ${json(target)}`;
      const was = structuredClone(state);
      if (act(ctx, label, () => model.moveBlock(state, id, target))) checkMove(ctx, was, state, id, target, `walk step ${step}`);
    } else if (roll < 0.74) {
      const id = pick(segmentIds);
      const before = pick([...segmentIds, null]);
      label = `move piece ${id} before ${before}`;
      const was = structuredClone(state);
      if (act(ctx, label, () => model.moveSegment(state, id, before))) checkPiece(ctx, was, state, id, before, `walk step ${step}`);
    } else if (roll < 0.8) {
      const id = pick(blockIds);
      label = `pin ${id}`;
      const was = structuredClone(state);
      if (act(ctx, label, () => model.toggleRightAlign(state, id))) checkPin(ctx, was, state, id, `walk step ${step}`);
    } else if (roll < 0.88) {
      // A reload: the page saves the state as JSON and adopts it again.
      label = "reload";
      const before = model.flat(state);
      const adopted = attempt(ctx.as(INV.throws), `${ctx.name}: walk step ${step}: adopting a saved state`, () => model.adopt(JSON.parse(JSON.stringify(state))));
      if (adopted) {
        if (!same(model.flat(adopted), before)) {
          const changed = ctx.allKeys.filter((key) => !same(model.flat(adopted)[key], before[key]));
          fail(ctx.as(INV.actions), `${ctx.name}, walk step ${step}: a reload changes ${changed.map((key) => `${key} from ${json(before[key])} to ${json(model.flat(adopted)[key])}`).join("; ")}`);
        }
        state = adopted;
      }
    } else if (roll < 0.93) {
      const saved = garbage(random, state, ctx.catalog);
      label = `adopt ${json(saved)?.slice(0, 120)}`;
      const adopted = attempt(ctx.as(INV.throws), `${ctx.name}: walk step ${step}: adopting ${label}`, () => model.adopt(saved));
      if (adopted) {
        checkAdopted(ctx, adopted, `walk step ${step}`);
        state = adopted;
      }
    } else if (roll < 0.97) {
      const layouts = ctx.catalog.globals.find((option) => option.key === "lineLayout")?.choices?.map(([value]) => value) ?? [];
      if (layouts.length === 0) continue;
      const layout = pick(layouts);
      label = `layout ${layout}`;
      const was = structuredClone(state);
      if (act(ctx, label, () => model.setOption(state, "lineLayout", layout))) checkRelayout(ctx, was, state, `walk step ${step}`);
    } else {
      label = "start over";
      state = random() < 0.5 ? model.empty() : model.fromCurrent();
    }
    checkState(ctx, state, `walk step ${step} (${label})`, step % 25 === 24 ? VIEWS : [VIEWS[step % VIEWS.length]]);
  }
  checkState(ctx, state, "walk, at the end", VIEWS);
  return state;
}

// ---------- invariant 9: safe import, minimal export, and bilingual coverage ----------

function checkImportAndI18n(ctx) {
  const inv = INV.importExport;
  const opts = { allKeys: ctx.allKeys, fileKeys: ctx.catalog.fileKeys };

  // Non-objects are rejected.
  for (const bad of [null, [], "text", 42, true]) {
    const res = sanitizeImport(bad, opts);
    if (res.ok || res.reason !== "notObject") fail(inv, `sanitizeImport(${json(bad)}) gave ${json(res)}`);
  }

  // Wrong files like Claude Code settings.json with API tokens are rejected outright.
  const settingsJson = { env: { ANTHROPIC_API_KEY: "sk-ant-secret" }, permissions: { allow: [] }, statusLine: { type: "command" } };
  const wrong = sanitizeImport(settingsJson, opts);
  if (wrong.ok || wrong.reason !== "notHudConfig") fail(inv, `settings.json should be rejected as notHudConfig, got ${json(wrong)}`);

  // Empty object is valid (defaults).
  const emptyRes = sanitizeImport({}, opts);
  if (!emptyRes.ok || !same(emptyRes.clean, {})) fail(inv, `empty object should be accepted, got ${json(emptyRes)}`);

  // Legacy layout formats are accepted and preserved; unrelated JSON using "layout" is rejected.
  const legacy = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "legacy.json"), "utf8"));
  const legacyRes = sanitizeImport(legacy, opts);
  if (!legacyRes.ok || !same(legacyRes.clean, legacy)) fail(inv, `legacy.json should be preserved, got ${json(legacyRes)}`);
  const legacyStr = sanitizeImport({ layout: "separators" }, opts);
  if (!legacyStr.ok || !same(legacyStr.clean, { layout: "separators" })) fail(inv, `legacy string layout should be preserved, got ${json(legacyStr)}`);
  for (const bogus of [{ layout: "grid", apiKey: "sk-1" }, { layout: { type: "sidebar" }, token: "x" }]) {
    const res = sanitizeImport(bogus, opts);
    if (res.ok || res.reason !== "notHudConfig") fail(inv, `bogus layout ${json(bogus)} should be rejected, got ${json(res)}`);
  }

  // Mixed config strips unknown keys and local file paths cleanly.
  const fileKey = ctx.catalog.fileKeys[0];
  const mixed = { lineLayout: "compact", secretToken: "sk-123", display: { showModel: true, rogueKey: "x" } };
  if (fileKey) setPath(mixed, fileKey, "/Users/me/private/usage.json");
  const mixedRes = sanitizeImport(mixed, opts);
  if (!mixedRes.ok) fail(inv, `mixed config should be accepted after cleaning, got ${json(mixedRes)}`);
  else {
    if (mixedRes.unknownCount !== 2) fail(inv, `expected 2 unknown keys stripped, got ${mixedRes.unknownCount}`);
    if (fileKey && !mixedRes.strippedFilePaths) fail(inv, `expected strippedFilePaths=true when ${fileKey} is present`);
    if (fileKey && getPath(mixedRes.clean, fileKey) !== undefined) fail(inv, `file key ${fileKey} was not stripped`);
    if ("secretToken" in mixedRes.clean || mixedRes.clean.display?.rogueKey !== undefined) fail(inv, `unknown keys leaked into clean config: ${json(mixedRes.clean)}`);
  }

  // Fresh defaults produce an empty minimal config object.
  const minDefault = ctx.model.minimalConfig(ctx.model.fromCurrent());
  if (!same(minDefault, {})) fail(inv, `defaults minimalConfig should be {}, got ${json(minDefault)}`);

  // English dictionary has zero stray CJK characters (except native language names under "language").
  const nonLangEn = { ...EN, options: Object.fromEntries(Object.entries(EN.options).filter(([k]) => k !== "language")) };
  if (/[\u4e00-\u9fff]/.test(JSON.stringify(nonLangEn))) fail(inv, "EN dictionary contains stray CJK characters");
  for (const skin of pageSkins) if (!EN.skins[skin.id]) fail(inv, `skin ${skin.id} missing English name`);
  for (const group of ctx.catalog.groups) if (!EN.groups[group.id]) fail(inv, `group ${group.id} missing English title`);
  if (!EN.groups.unsorted) fail(inv, "EN.groups.unsorted missing English title");
  for (const seg of ctx.catalog.segments) if (seg.known && !EN.segments[seg.id]) fail(inv, `segment ${seg.id} missing English title`);
  for (const blk of ctx.catalog.blocks) if (blk.known && !EN.blocks[blk.id]) fail(inv, `block ${blk.id} missing English title`);
  for (const tag of ctx.catalog.tags) if (!tag.auto && !EN.tags[tag.id]?.title) fail(inv, `tag ${tag.id} missing English title`);
  for (const opt of [...ctx.catalog.tags.flatMap((t) => t.options), ...ctx.catalog.globals]) {
    if (opt.key === "language" || opt.source === "upstream") continue;
    const tr = tOption(opt, "en", "");
    if (/[\u4e00-\u9fff]/.test(JSON.stringify({ title: tr.title, desc: tr.desc, unit: tr.unit, placeholder: tr.placeholder, choices: tr.choices }))) {
      fail(inv, `option ${opt.key} still contains CJK after English translation`);
    }
  }
  if (!UI.zh || !UI.en) fail(inv, "UI must export both zh and en");

  // Custom simulation slider overrides produce valid real claude-hud renders across all parameters.
  const simDemo = makeDemo(NOW);
  const baseVals = scenarioValues(simDemo, null, NOW);
  if (typeof baseVals.contextPct !== "number" || typeof baseVals.usage5h !== "number" || typeof baseVals.usage5hElapsed !== "number") {
    fail(inv, `scenarioValues returned unexpected shape: ${json(baseVals)}`);
  }
  for (const overrides of [
    { contextPct: 92, usage5h: 81, usage7d: 95, usage5hElapsed: 90, modelName: "Claude Opus 4.6 (1M context)", effort: "high", branch: "main", vcs: "git", worktree: true, dirty: false, ahead: 7, behind: 2, cacheHitPct: 42, memoryPct: 88, compactions: 4, agents: 2, workflows: 3, active: true },
    { contextPct: 3, usage5h: 5, usage7d: 10, vcs: "jj", branch: "dev", worktree: false, dirty: true, active: false }
  ]) {
    const customPatch = simPatch(simDemo, overrides, NOW);
    const cfg = overrides.vcs === "jj"
      ? { gitStatus: { enabled: true, showFileStats: true }, jjStatus: { enabled: true, showConflicts: true } }
      : { gitStatus: { enabled: true, showFileStats: true } };
    const customLines = attempt(inv, "renderHud with custom simPatch", () => renderHud(hud, cfg, { demo: simDemo, patch: customPatch, width: 120, now: NOW }));
    if (!Array.isArray(customLines) || customLines.length === 0) fail(inv, `renderHud with custom simPatch (${json(overrides)}) returned no lines`);
    const plain = stripAnsi(customLines.join("\n"));
    if (overrides.vcs === "jj" && !plain.includes("!conflict")) {
      fail(inv, `jj dirty simulation did not trigger !conflict in claude-hud render: ${json(customLines.map(stripAnsi))}`);
    }
    if ((!overrides.dirty || overrides.vcs === "jj") && (plain.includes("+148") || plain.includes("login.ts"))) {
      fail(inv, `clean or jj simulation leaked stale git diff/files: ${json(customLines.map(stripAnsi))}`);
    }
    if (overrides.vcs !== "jj" && !customPatch.gitStatus.branchUrl?.endsWith(`/${overrides.branch}`)) {
      fail(inv, `simPatch branchUrl did not track branch ${overrides.branch}: ${json(customPatch.gitStatus.branchUrl)}`);
    }
  }

  // Row-level moveRow swaps visible rows cleanly and is its own inverse.
  const rowState = ctx.model.fromCurrent();
  const visBefore = ctx.model.visibleRows(rowState);
  if (visBefore.length >= 2) {
    ctx.model.moveRow(rowState, 0, 1);
    const visAfter = ctx.model.visibleRows(rowState);
    if (!same(visAfter[0], visBefore[1]) || !same(visAfter[1], visBefore[0])) {
      fail(inv, `moveRow(0, +1) did not swap first two rows: ${json(visBefore)} -> ${json(visAfter)}`);
    }
    ctx.model.moveRow(rowState, 1, -1);
    if (!same(ctx.model.visibleRows(rowState), visBefore)) {
      fail(inv, `moveRow(1, -1) did not restore original rows`);
    }
  }
}

// ---------- invariant 10: the page's skins ----------

// A skin restyles the page around the HUD and never the HUD (Page Skins in README.md). src/skins.js lists the skins: the
// first is the default look, the :root block of src/builder.css, and each other one is src/skins/<id>.css. Each file
// is held here to every rule for skins that a reading of its text can check, and the built page to carrying them all
// and to picking the skin before it is drawn; the browser test checks the rest in Chrome. None of this trusts the
// build's own check of the files: they are read and checked again here.
const SRC = path.join(HERE, "..", "src");
// The twelve colour tokens: each is one opaque colour, set once, so that text can be measured against what it sits on.
const SKIN_COLOURS = ["paper", "sheet", "field", "ink", "on-ink", "slate", "line", "marker", "marker-ink", "warn", "tray", "on-tray"];
// Text, what it sits on, and the least contrast between the two (WCAG's ratio).
const SKIN_CONTRAST = [["ink", "paper", 7], ["ink", "sheet", 7], ["ink", "field", 7], ["slate", "paper", 4.5], ["slate", "sheet", 4.5],
  ["on-ink", "ink", 4.5], ["marker-ink", "marker", 4.5], ["warn", "paper", 4.5], ["warn", "sheet", 4.5], ["on-tray", "tray", 7]];
// Selectors that reach the HUD (the preview and its lines), and its colour classes.
const HUD_SELECTOR = /\.(?:term|ln|dim|stage-empty)(?![\w-])|#preview(?![\w-])/;
const HUD_COLOUR_CLASS = /\.c-[\w-]/;
// What a skin leaves alone there: the HUD's colours, and what sets its text out in columns.
const HUD_PROPERTY = /^(?:background(?:-[a-z-]+)?|color|-webkit-text-fill-color|-webkit-text-stroke(?:-[a-z-]+)?|opacity|filter|mix-blend-mode|font(?:-[a-z-]+)?|letter-spacing|word-spacing|white-space|tab-size|text-transform|text-shadow)$/;
// What hides, moves or resizes a working part; a pseudo-element of the skin's own may use them.
const PLACE_PROPERTY = /^(?:display|position|visibility|pointer-events|order)$/;
const PSEUDO_ELEMENT = /::|:(?:before|after|first-line|first-letter)(?![\w-])/i;
// Font stacks: each ends in a generic family, after a font that carries Chinese.
const FONT_TOKENS = ["--body", "--head", "--serif", "--sans"];
// A value that only defers to the cascade.
const CSS_WIDE = /^(?:inherit|initial|unset|revert|revert-layer)$/i;
const GENERIC_FAMILY = /(?:^|,)\s*(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|math|emoji|fangsong)\s*$/i;
const CHINESE_FONT = /pingfang|hiragino sans gb|microsoft yahei|songti|stsong|simsun|simhei|heiti|kaiti|fangsong|yuanti|cjk|source han|wenquanyi|noto (?:sans|serif) sc|sarasa|lxgw|dengxian/i;
const NAMED_COLOURS = new Set(("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood " +
  "cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey " +
  "darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey " +
  "darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite " +
  "gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon " +
  "lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue " +
  "lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid " +
  "mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin " +
  "navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff " +
  "peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver " +
  "skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow " +
  "yellowgreen").split(" "));

/**
 * A stylesheet split the way a browser splits it, as far as the checks on skins need: comments dropped, strings and
 * url() kept whole, ( ) and [ ] kept together. Gives every rule, @media / @supports block, other at-rule and statement
 * in order, each with the blocks around it and its line, the declarations of each rule, and what is wrong with the
 * text itself: a comment, string, bracket or block left open swallows what follows it, on the page another skin.
 */
function readCss(text) {
  const problems = [];
  const nodes = [];
  const breaks = [...text.matchAll(/\n/g)].map((match) => match.index);
  const lineOf = (index) => {
    let low = 0;
    let high = breaks.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (breaks[middle] < index) low = middle + 1;
      else high = middle;
    }
    return low + 1;
  };
  const urlOpen = /url\(\s*(?=[^\s"')])/iy;
  let at = 0;
  /** Reads up to the first of `stops` outside comments, strings, url(), ( ) and [ ]; a comment reads as a space. */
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
  /** Skips the rest of a block whose { has just been read. */
  function skip(line) {
    for (let depth = 1; depth > 0;) {
      const { stop } = scan("{}");
      if (stop === "") {
        problems.push(`line ${line}: a block that is never closed`);
        return;
      }
      at += 1;
      depth += stop === "{" ? 1 : -1;
    }
  }
  /** The declarations of a rule whose { has just been read, up to its }. */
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
  /** The rules of the sheet, or of an @media / @supports block, up to its } or the end. */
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
        if (prelude !== "") nodes.push({ kind: "statement", prelude, within, line: piece.line });
      } else if (/^@(?:media|supports)\b/i.test(prelude)) {
        nodes.push({ kind: "group", prelude, within, line: piece.line });
        list([...within, prelude]);
      } else if (/^@keyframes\b/i.test(prelude)) {
        const stops = [];
        for (;;) {
          const stopPiece = scan("{};");
          const stopPrelude = stopPiece.text.replace(/\s+/g, " ").trim();
          if (stopPiece.stop === "") {
            problems.push(`line ${piece.line}: ${prelude} is never closed`);
            break;
          }
          at += 1;
          if (stopPiece.stop === "}") {
            if (stopPrelude !== "") problems.push(`line ${stopPiece.line}: "${stopPrelude}" stands before a } inside ${prelude}`);
            break;
          }
          if (stopPiece.stop === "{") stops.push({ prelude: stopPrelude, line: stopPiece.line, declarations: declarations(stopPiece.line) });
        }
        nodes.push({ kind: "keyframes", prelude, within, line: piece.line, stops });
      } else if (prelude.startsWith("@")) {
        nodes.push({ kind: "at-rule", prelude, within, line: piece.line });
        skip(piece.line);
      } else {
        nodes.push({ kind: "rule", prelude, within, line: piece.line, declarations: declarations(piece.line) });
      }
    }
  }
  list([]);
  return { nodes, problems };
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

/** The size in bytes of what a data: URL holds. */
function dataBytes(reference) {
  const comma = reference.indexOf(",");
  const payload = reference.slice(comma + 1);
  if (/;base64$/i.test(reference.slice(0, Math.max(comma, 0)))) return Buffer.from(payload, "base64").length;
  try {
    return Buffer.byteLength(decodeURIComponent(payload));
  } catch {
    return Buffer.byteLength(payload);
  }
}

/** The families a font shorthand names (what follows its size and line height), or null when it names none. */
const fontFamilyOf = (value) => /(?:^|\s)(?:\d*\.?\d+(?:px|pt|pc|em|rem|ex|ch|%|vw|vh|vmin|vmax|q|mm|cm|in)|(?:xx?-)?(?:small|large)|medium|smaller|larger)(?:\s*\/\s*\S+)?\s+(.+)$/i.exec(value)?.[1] ?? null;

/** The first fixed colour a value names (#hex, a colour function or a colour's name), or null. */
function colourLiteral(value) {
  const bare = value.replace(/"[^"]*"|'[^']*'/g, " ").replace(/(?<![\w-])url\([^)]*\)/gi, " ");
  return /#[0-9a-f]{3,8}(?![\w-])/i.exec(bare)?.[0]
    ?? /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.exec(bare)?.[0]
    ?? bare.match(/(?<![\w-])[a-z]+(?![\w(-])/gi)?.find((word) => NAMED_COLOURS.has(word.toLowerCase()))
    ?? null;
}

const channel = (value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
/** WCAG's relative luminance of a #rrggbb colour. */
const luminance = (hex) => {
  const [red, green, blue] = [1, 3, 5].map((at) => channel(parseInt(hex.slice(at, at + 2), 16) / 255));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
/** WCAG's contrast ratio between two #rrggbb colours. */
const contrast = (one, other) => {
  const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};

/** The twelve colour tokens a rule sets, each as #rrggbb, and what is wrong with them and with its color-scheme. */
function skinColours(rule, scheme, what) {
  const problems = [];
  const colours = {};
  const own = new Map(rule.declarations.map(({ name, value }) => [name, value]));
  const set = own.get("color-scheme");
  if (set !== scheme) problems.push(`${what} sets color-scheme to ${set === undefined ? "nothing" : json(set)}, but src/skins.js says the skin is ${scheme}`);
  for (const name of SKIN_COLOURS) {
    const value = own.get(`--${name}`);
    if (value === undefined) problems.push(`${what} does not set --${name}`);
    else if (!/^#[0-9a-f]{6}$/i.test(value)) problems.push(`${what} sets --${name} to ${json(value)}, not to one colour written #rrggbb`);
    else colours[name] = value.toLowerCase();
  }
  return { problems, colours };
}

/** What is wrong with the list in src/skins.js. */
function skinListProblems() {
  if (!Array.isArray(pageSkins) || pageSkins.length === 0) return ["src/skins.js lists no skins"];
  const problems = [];
  for (const [index, skin] of pageSkins.entries()) {
    const at = `src/skins.js, skin ${index + 1} (${json(skin?.id)})`;
    if (typeof skin?.id !== "string" || !/^[a-z]+$/.test(skin.id)) problems.push(`${at}: the id is not lowercase letters only`);
    for (const field of ["name", "blurb"]) if (typeof skin?.[field] !== "string" || skin[field].trim() === "") problems.push(`${at}: the ${field} is empty`);
  }
  for (const field of ["id", "name", "blurb"]) {
    const values = pageSkins.map((skin) => skin?.[field]);
    const twice = [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
    if (twice.length > 0) problems.push(`src/skins.js gives more than one skin the ${field} ${twice.map(json).join(", ")}`);
  }
  const ids = pageSkins.map((skin) => skin?.id);
  if (!ids.includes(DEFAULT_SKIN)) problems.push(`DEFAULT_SKIN is ${json(DEFAULT_SKIN)}, which src/skins.js does not list`);
  if (!ids.includes(ROOT_SKIN)) problems.push(`ROOT_SKIN is ${json(ROOT_SKIN)}, which src/skins.js does not list`);
  return problems;
}

/** What is wrong with one skin's file, and the colours its light and dark mode blocks give. */
function skinFileProblems(skin, text) {
  const head = `html[data-skin="${skin.id}"]`;
  const lightHead = `${head}[data-mode="light"]`;
  const darkHead = `${head}[data-mode="dark"]`;
  const { nodes, problems } = readCss(text);
  // The page's stylesheet is the raw text of a <style> element, which the first </style anywhere ends, comments too.
  if (/<\/style/i.test(text)) problems.push("it holds </style, which would end the page's <style> element there, and the page's look with it");
  const lightRules = nodes.filter((node) => node.kind === "rule" && node.within.length === 0 && node.prelude === lightHead);
  const darkRules = nodes.filter((node) => node.kind === "rule" && node.within.length === 0 && node.prelude === darkHead);
  if (lightRules.length !== 1) problems.push(`it has ${lightRules.length} top-level ${lightHead} blocks; each skin must have exactly one`);
  if (darkRules.length !== 1) problems.push(`it has ${darkRules.length} top-level ${darkHead} blocks; each skin must have exactly one`);
  const lightRule = lightRules[0];
  const darkRule = darkRules[0];
  const colours = { light: {}, dark: {} };
  if (lightRule !== undefined) {
    const found = skinColours(lightRule, "light", `its ${lightHead} block`);
    problems.push(...found.problems);
    colours.light = found.colours;
  }
  if (darkRule !== undefined) {
    const found = skinColours(darkRule, "dark", `its ${darkHead} block`);
    problems.push(...found.problems);
    colours.dark = found.colours;
  }
  const paletteRules = new Set([lightRule, darkRule].filter(Boolean));
  const definedKeyframes = new Set();
  let hasActiveAnimation = false;
  let hasReducedMotionDisable = false;
  for (const node of nodes) {
    const where = `line ${node.line}`;
    if (node.kind === "statement") {
      problems.push(/^@import\b/i.test(node.prelude) ? `${where}: @import loads a stylesheet from elsewhere` : `${where}: ${node.prelude} is not a rule; a skin holds rules only, inside @media and @supports, or @keyframes ${skin.id}-*`);
      continue;
    }
    if (node.kind === "keyframes") {
      const kf = /^@keyframes\s+([a-z][a-z0-9-]*)$/i.exec(node.prelude);
      if (!kf || !kf[1].startsWith(`${skin.id}-`)) {
        problems.push(`${where}: "${node.prelude}" must be named @keyframes ${skin.id}-<name> so it cannot collide with other skins`);
      } else {
        definedKeyframes.add(kf[1]);
      }
      for (const stop of node.stops) {
        for (const { name, value, line } of stop.declarations) {
          const at = `line ${line}`;
          const property = name.startsWith("--") ? name : name.toLowerCase();
          if (property.startsWith("--t-")) problems.push(`${at}: it sets ${property}, one of the terminal's colours, which belong to the HUD`);
          if (property === "--mono") problems.push(`${at}: it sets --mono, the font the HUD is drawn in, column by column`);
          if (/!\s*important/i.test(value)) problems.push(`${at}: ${property} is !important`);
          for (const target of loads(value).map((reference) => reference.trim())) {
            if (!/^data:image\//i.test(target)) problems.push(`${at}: ${property} loads ${json(clip(target, 80))}; a skin loads nothing but a small data: image`);
            else if (dataBytes(target) >= 1024) problems.push(`${at}: ${property} holds a data: image of ${dataBytes(target)} bytes; a skin's images stay under 1 KB`);
          }
        }
      }
      continue;
    }
    if (node.kind === "at-rule") {
      problems.push(`${where}: ${node.prelude.split(/[\s({]/)[0]} is not allowed; a skin holds rules only, inside @media and @supports, or @keyframes ${skin.id}-*`);
      continue;
    }
    if (node.kind !== "rule") continue;
    const inReducedMotion = node.within.some((group) => /prefers-reduced-motion\s*:\s*reduce/i.test(group));
    const selectors = selectorsOf(node.prelude);
    const strays = selectors.filter((selector) => !selector.startsWith(head));
    if (strays.length > 0) problems.push(`${where}: the selector ${strays.join(", ")}${node.within.length > 0 ? ` (inside ${node.within.join(" and ")})` : ""} does not start with ${head}, so it reaches past this skin`);
    const hud = selectors.some((selector) => HUD_SELECTOR.test(selector));
    const colourClass = selectors.some((selector) => HUD_COLOUR_CLASS.test(selector));
    const ownPart = selectors.every((selector) => PSEUDO_ELEMENT.test(selector));
    for (const { name, value, line } of node.declarations) {
      const at = `line ${line}`;
      const property = name.startsWith("--") ? name : name.toLowerCase();
      if (property.startsWith("--t-")) problems.push(`${at}: it sets ${property}, one of the terminal's colours, which belong to the HUD`);
      if (property === "--mono") problems.push(`${at}: it sets --mono, the font the HUD is drawn in, column by column`);
      if (!paletteRules.has(node) && property.startsWith("--") && SKIN_COLOURS.includes(property.slice(2))) {
        problems.push(`${at}: it sets ${property} outside ${lightHead} / ${darkHead}; each colour token is one colour per mode, set once, so that what the checks measure is what the page shows`);
      }
      if (/!\s*important/i.test(value)) problems.push(`${at}: ${property} is !important`);
      if (colourClass) problems.push(`${at}: it sets ${property} for ${node.prelude}; the .c-* classes colour the HUD's text, and no skin touches them`);
      else if (hud && HUD_PROPERTY.test(property)) problems.push(`${at}: it sets ${property} for ${node.prelude}, which is the HUD's own; a skin may give the terminal an edge, a radius or a shadow, never its colours or its type`);
      if (PLACE_PROPERTY.test(property) && !ownPart) problems.push(`${at}: it sets ${property} for ${node.prelude}; a skin changes how the page looks, not where its parts are or whether they show`);
      if (property === "--bw" && !(/^(?:0|\d*\.?\d+px)$/.test(value) && parseFloat(value) <= 3)) problems.push(`${at}: --bw is ${json(value)}; borders go up to 3px, in px`);
      if ((property === "--shadow-card" || property === "--shadow-btn") && (value === "" || /^none$/i.test(value) || CSS_WIDE.test(value))) {
        problems.push(`${at}: ${property} is ${json(value)}; it sits inside lists of shadows, so it must always be a shadow`);
      }
      if (property === "animation" || property.startsWith("animation-")) {
        if (/^(?:none|0s?)$/i.test(value)) {
          if (inReducedMotion) hasReducedMotionDisable = true;
        } else if (!CSS_WIDE.test(value)) {
          if (hud) problems.push(`${at}: it animates ${node.prelude}, which belongs to the HUD`);
          hasActiveAnimation = true;
        }
      }
      if (/^transition(?:-duration|-delay)?$/.test(property)) {
        const slow = [...value.matchAll(/(\d*\.?\d+)(ms|s)(?![\w-])/gi)].map((match) => Number(match[1]) * (match[2].toLowerCase() === "s" ? 1000 : 1)).filter((ms) => ms > 350);
        if (slow.length > 0) problems.push(`${at}: ${property} takes ${slow.map((ms) => `${ms}ms`).join(", ")}; a transition takes 350ms at most`);
      }
      const family = property === "font-family" || FONT_TOKENS.includes(property) ? value : property === "font" ? fontFamilyOf(value) : null;
      if (family !== null && !family.includes("var(") && !CSS_WIDE.test(family)) {
        if (!GENERIC_FAMILY.test(family)) problems.push(`${at}: the fonts ${json(family)} do not end in a generic family (serif, sans-serif, monospace and the like)`);
        if (!CHINESE_FONT.test(family)) problems.push(`${at}: the fonts ${json(family)} name no font that carries Chinese (PingFang SC, Microsoft YaHei, Songti SC, SimSun, Noto Sans CJK SC and the like)`);
      }
      for (const target of loads(value).map((reference) => reference.trim())) {
        if (!/^data:image\//i.test(target)) problems.push(`${at}: ${property} loads ${json(clip(target, 80))}; a skin loads nothing but a small data: image`);
        else if (dataBytes(target) >= 1024) problems.push(`${at}: ${property} holds a data: image of ${dataBytes(target)} bytes; a skin's images stay under 1 KB`);
      }
    }
  }
  if ((hasActiveAnimation || definedKeyframes.size > 0) && !hasReducedMotionDisable) {
    problems.push(`it defines animations without an @media (prefers-reduced-motion: reduce) rule setting animation: none`);
  }
  return { problems, colours };
}

/** What is wrong with the default look, src/builder.css, and the colours its light (:root) and dark blocks give. */
function defaultLookProblems(text, skin) {
  const darkHead = `html[data-skin="${skin.id}"][data-mode="dark"]`;
  const { nodes, problems } = readCss(text);
  if (/<\/style/i.test(text)) problems.push("it holds </style, which would end the page's <style> element there");
  const roots = nodes.filter((node) => node.kind === "rule" && node.prelude === ":root");
  if (roots.length !== 1) problems.push(`it has ${roots.length} :root blocks; the default look's light palette is exactly one`);
  const darkRoots = nodes.filter((node) => node.kind === "rule" && node.prelude === darkHead);
  if (darkRoots.length !== 1) problems.push(`it has ${darkRoots.length} ${darkHead} blocks; the default look's dark palette is exactly one`);
  const root = roots[0];
  const darkRoot = darkRoots[0];
  const colours = { light: {}, dark: {} };
  if (root) {
    if (root.within.length > 0) problems.push(`its :root block sits inside ${root.within.join(" and ")}`);
    const found = skinColours(root, "light", "its :root block");
    problems.push(...found.problems);
    colours.light = found.colours;
  }
  if (darkRoot) {
    if (darkRoot.within.length > 0) problems.push(`its ${darkHead} block sits inside ${darkRoot.within.join(" and ")}`);
    const found = skinColours(darkRoot, "dark", `its ${darkHead} block`);
    problems.push(...found.problems);
    colours.dark = found.colours;
  }
  // The terminal's own colours are the HUD's, the same in every skin; everything else takes its colours from tokens.
  const terminal = new Set(['body[data-term="dark"]', 'body[data-term="light"]']);
  const paletteRules = new Set([root, darkRoot].filter(Boolean));
  for (const node of nodes) {
    if (node.kind !== "rule" || paletteRules.has(node)) continue;
    for (const { name, value, line } of node.declarations) {
      if (name.startsWith("--") && SKIN_COLOURS.includes(name.slice(2))) problems.push(`line ${line}: ${node.prelude} sets ${name} again; the colour tokens are set in :root and ${darkHead} alone, so that each skin's colours hold everywhere`);
      if (terminal.has(node.prelude)) continue;
      const literal = colourLiteral(value);
      if (literal !== null) problems.push(`line ${line}: ${node.prelude} gives ${name} the fixed colour ${literal}, which no skin can change; take a token from :root instead`);
    }
  }
  return { problems, colours };
}

/** Where the colours of a skin fall short of the contrast the checks hold every skin to. */
function contrastProblems(colours, scheme) {
  const problems = [];
  for (const [text, ground, least] of SKIN_CONTRAST) {
    if (colours[text] === undefined || colours[ground] === undefined) continue;
    const ratio = contrast(colours[text], colours[ground]);
    if (ratio < least) problems.push(`--${text} ${colours[text]} on --${ground} ${colours[ground]} has a contrast of ${ratio.toFixed(2)}, below ${least}`);
  }
  if (colours.paper !== undefined) {
    const light = luminance(colours.paper);
    if (scheme === "light" && light < 0.4) problems.push(`it is a light skin, but --paper ${colours.paper} has a luminance of ${light.toFixed(3)}, below 0.4`);
    if (scheme === "dark" && light > 0.15) problems.push(`it is a dark skin, but --paper ${colours.paper} has a luminance of ${light.toFixed(3)}, above 0.15`);
  }
  return problems;
}

/** The hosted page, built into a temporary folder the way the daily update builds it: { html } or { error }. */
function buildPage() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "claude-hud-builder-skins-"));
  try {
    const out = path.join(folder, "index.html");
    const result = spawnSync(process.execPath, [path.join(HERE, "..", "build.mjs"), "--hosted", "--plugin", pluginDir, "--out", out], { encoding: "utf8" });
    if (result.status !== 0) {
      const said = `${result.stderr ?? ""}\n${result.stdout ?? ""}`.split("\n").filter((line) => line.trim() && !/ExperimentalWarning|--trace-warnings/.test(line)).join(" ");
      return { error: `node build.mjs --hosted failed (${result.signal ?? `exit ${result.status}`}): ${said.slice(0, 1500)}` };
    }
    return { html: fs.readFileSync(out, "utf8") };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Runs the page's script that picks the skin and mode before the page is drawn, as a browser would on a first visit,
 * with URL params (?skin= / ?mode=), saved view values, OS preference, or unreadable storage.
 */
function pickerProblems(script, storeKey) {
  const problems = [];
  const ids = pageSkins.map((skin) => skin.id);
  const [one, two] = ids.filter((id) => id !== DEFAULT_SKIN);
  const saved = (view, key = storeKey) => ({ [key]: JSON.stringify({ state: null, view }) });
  // [label, search, storage, wantSkin, wantMode, osDark]
  const cases = [
    ["a first visit (light OS)", "", {}, DEFAULT_SKIN, DEFAULT_MODE, false],
    ["a first visit (dark OS)", "", {}, DEFAULT_SKIN, "dark", true],
    ...ids.map((id) => [`?skin=${id} (light OS)`, `?skin=${id}`, {}, id, DEFAULT_MODE, false]),
    ...ids.map((id) => [`?skin=${id} (dark OS)`, `?skin=${id}`, {}, id, "dark", true]),
    ["?mode=dark (light OS)", "?mode=dark", {}, DEFAULT_SKIN, "dark", false],
    ["?mode=light (dark OS)", "?mode=light", {}, DEFAULT_SKIN, "light", true],
    ["an unknown ?skin=", "?skin=nosuchskin", {}, DEFAULT_SKIN, DEFAULT_MODE, false],
    ["an unknown ?mode=", "?mode=nosuchmode", {}, DEFAULT_SKIN, "dark", true],
    ["an unknown skin saved (light OS)", "", saved({ skin: "nosuchskin" }), DEFAULT_SKIN, DEFAULT_MODE, false],
    ["an unknown skin saved (dark OS)", "", saved({ skin: "nosuchskin" }), DEFAULT_SKIN, "dark", true],
    ["an unknown skin with dark mode saved", "", saved({ skin: "nosuchskin", mode: "dark" }), DEFAULT_SKIN, "dark", false],
    ["an unknown mode saved (dark OS)", "", saved({ mode: "nosuchmode" }), DEFAULT_SKIN, "dark", true],
    ["no skin or mode saved with the view", "", saved({}), DEFAULT_SKIN, DEFAULT_MODE, false],
    ["saved text that is not JSON", "", { [storeKey]: "{\"view\": " }, DEFAULT_SKIN, DEFAULT_MODE, false],
    ["saved JSON of another shape", "", { [storeKey]: "{\"state\": 42, \"view\": [\"x\"]}" }, DEFAULT_SKIN, DEFAULT_MODE, false],
    ["storage that refuses to be read", "", "refuses", DEFAULT_SKIN, DEFAULT_MODE, false],
    ["no storage at all", "", "none", DEFAULT_SKIN, "dark", true]
  ];
  if (one !== undefined) {
    cases.push(
      [`?now=1&skin=${one}&mode=dark`, `?now=1&skin=${one}&mode=dark`, {}, one, "dark", false],
      [`${one} + dark saved (light OS)`, "", saved({ skin: one, mode: "dark" }), one, "dark", false],
      [`${one} + light saved (dark OS)`, "", saved({ skin: one, mode: "light" }), one, "light", true],
      [`?mode=light over ${one} + dark saved`, "?mode=light", saved({ skin: one, mode: "dark" }), one, "light", false],
      [`an unknown ?skin= with ${one} + dark saved`, "?skin=nosuchskin", saved({ skin: one, mode: "dark" }), one, "dark", false],
      [`${one} saved in another storage entry`, "", saved({ skin: one, mode: "dark" }, `${storeKey}-not`), DEFAULT_SKIN, DEFAULT_MODE, false],
      [`?skin=${one}&mode=dark with storage that refuses`, `?skin=${one}&mode=dark`, "refuses", one, "dark", false],
      [`?skin=${one}&mode=light with no storage`, `?skin=${one}&mode=light`, "none", one, "light", true]
    );
  }
  if (two !== undefined) {
    cases.push([`?skin=${two} with ${one} + dark saved`, `?skin=${two}`, saved({ skin: one, mode: "dark" }), two, "dark", false]);
  }
  for (const [label, search, storage, wantSkin, wantMode, dark] of cases) {
    const dataset = {};
    const context = { URLSearchParams, location: { search }, document: { documentElement: { dataset } } };
    // A browser can refuse storage to a page (some do to local files), or a page can have none.
    if (storage === "refuses") context.localStorage = { getItem: () => { throw new Error("The operation is insecure."); } };
    else if (storage !== "none") context.localStorage = { getItem: (key) => (Object.hasOwn(storage, key) ? storage[key] : null) };
    if (dark) context.matchMedia = (query) => ({ matches: query === "(prefers-color-scheme: dark)" });
    try {
      vm.runInNewContext(script, context, { timeout: 2000 });
    } catch (error) {
      // Errors from inside the script belong to its own realm, so they are read by their fields.
      problems.push(`the script that picks the skin throws on ${label}: ${error?.name ?? "Error"}: ${error?.message ?? error}`);
      continue;
    }
    if (dataset.skin !== wantSkin || dataset.mode !== wantMode) {
      problems.push(`the script that picks the skin puts (${json(dataset.skin)}, ${json(dataset.mode)}) on the page on ${label}, not (${wantSkin}, ${wantMode})`);
    }
  }
  return problems;
}

/** What is wrong with the skins in the built page: its root element, the list, the stylesheet and the script in <head>. */
function builtPageProblems(html, builderText, sheets, storeKey) {
  const problems = [];
  const ids = pageSkins.map((skin) => skin.id);
  const root = /<html\b[^>]*>/i.exec(html)?.[0] ?? null;
  if (!root?.includes(` data-skin="${DEFAULT_SKIN}"`) || !root?.includes(` data-mode="${DEFAULT_MODE}"`)) {
    problems.push(`the page's root element is ${json(root)}, without data-skin="${DEFAULT_SKIN}" and data-mode="${DEFAULT_MODE}"`);
  }
  const header = /<header class="top">([\s\S]*?)<\/header>/.exec(html)?.[1] ?? null;
  const select = /<select id="skin">([\s\S]*?)<\/select>/.exec(html);
  if (!select) problems.push('the page has no <select id="skin"> to pick a skin from');
  else {
    if (header === null || !header.includes(select[0])) problems.push("the list of skins (#skin) is not in the page's header");
    const options = [...select[1].matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map((match) => [match[1], match[2]]);
    const listed = pageSkins.map((skin) => [skin.id, escapeHtml(skin.name)]);
    if (!same(options, listed)) problems.push(`#skin offers ${json(options)}, not the skins of src/skins.js in their order, ${json(listed)}`);
  }
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1]);
  if (styles.length !== 1) problems.push(`the page has ${styles.length} <style> elements, not the one that holds its whole look`);
  const sheet = styles[0] ?? "";
  let from = 0;
  const builderAt = sheet.indexOf(builderText);
  if (builderAt < 0) problems.push("the page's stylesheet does not hold src/builder.css as it is");
  else from = builderAt + builderText.length;
  for (const { id, text } of sheets) {
    const at = sheet.indexOf(text, from);
    if (at < 0) problems.push(`the page's stylesheet does not hold src/skins/${id}.css as it is, after src/builder.css and the skins listed before it`);
    else from = at + text.length;
  }
  for (const problem of readCss(sheet).problems) problems.push(`the page's stylesheet as a whole: ${problem}`);
  // The script that picks the skin runs in <head>, before anything of the page is drawn.
  const head = html.slice(0, Math.max(0, html.search(/<body\b/i)));
  const script = /<script id="skin-pick">([\s\S]*?)<\/script>/.exec(head)?.[1];
  if (script === undefined) {
    problems.push('the page\'s <head> has no <script id="skin-pick">, which picks the skin before the page is first drawn');
    return problems;
  }
  let known = null;
  try {
    known = JSON.parse(/\bconst skins = (\[[^\]]*\]);/.exec(script)?.[1] ?? "null");
  } catch {
    // Reported just below.
  }
  if (!same(known, ids)) problems.push(`the script that picks the skin knows the skins ${json(known)}, not those of src/skins.js, ${json(ids)}${known === null ? " (it holds no const skins = [...]; update this test if the script changed its shape)" : ""}`);
  problems.push(...pickerProblems(script, storeKey));
  return problems;
}

/** Invariant 10: the list, every skin's light & dark palettes, their contrast, and the built page. */
function checkSkins() {
  const report = (problem) => fail(INV.skins, problem);
  for (const problem of skinListProblems()) report(problem);
  const list = Array.isArray(pageSkins) ? pageSkins.filter((skin) => typeof skin?.id === "string") : [];
  // One file for every skin but the one src/builder.css draws by itself, and nothing else a skin could be taken for. Hidden files (.DS_Store, an
  // editor's swap file) are never read, so they are left out.
  const wanted = list.filter((skin) => skin.id !== ROOT_SKIN).map((skin) => `${skin.id}.css`);
  const present = fs.existsSync(path.join(SRC, "skins")) ? fs.readdirSync(path.join(SRC, "skins")).filter((name) => !name.startsWith(".")) : [];
  for (const name of present.filter((entry) => !wanted.includes(entry))) {
    report(`src/skins/${name} is no skin that src/skins.js lists${name === `${ROOT_SKIN}.css` ? ` (${ROOT_SKIN} is in src/builder.css)` : ""}`);
  }
  const builderText = fs.readFileSync(path.join(SRC, "builder.css"), "utf8");
  const sheets = [];
  for (const skin of list) {
    if (skin.id === ROOT_SKIN) {
      const { problems, colours } = defaultLookProblems(builderText, skin);
      for (const problem of problems) report(`src/builder.css (the skin ${skin.id}): ${problem}`);
      for (const mode of MODES) {
        for (const problem of contrastProblems(colours[mode], mode)) report(`src/builder.css (the skin ${skin.id}, ${mode}): ${problem}`);
      }
      continue;
    }
    const file = path.join(SRC, "skins", `${skin.id}.css`);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      report(`src/skins.js lists the skin ${skin.id}, but there is no src/skins/${skin.id}.css`);
      continue;
    }
    const text = fs.readFileSync(file, "utf8");
    sheets.push({ id: skin.id, text });
    const { problems, colours } = skinFileProblems(skin, text);
    for (const problem of problems) report(`src/skins/${skin.id}.css: ${problem}`);
    for (const mode of MODES) {
      for (const problem of contrastProblems(colours[mode], mode)) report(`src/skins/${skin.id}.css (${mode}): ${problem}`);
    }
  }
  // The page as the build makes it.
  const store = /^const STORE = ("[^"\\\n]+");/m.exec(fs.readFileSync(path.join(SRC, "app.js"), "utf8"))?.[1];
  if (!store) {
    report('src/app.js declares no const STORE = "<name>", the storage entry the view (and the skin picked) is saved in; update this test if that changed');
    return;
  }
  const built = buildPage();
  if (built.error) {
    report(`the built page could not be checked: ${built.error}`);
    return;
  }
  for (const problem of builtPageProblems(built.html, builderText, sheets, JSON.parse(store))) report(problem);
}

// ---------- the bases ----------

const schema = schemaFrom(config, schemaModule);
const allKeys = schema.map((entry) => entry.key);
const catalog = attempt(INV.coverage, "building the catalog", () => buildCatalog(schema));
if (!catalog) {
  console.log("the catalog could not be built; nothing else can be checked");
  process.exit(1);
}

const fixtureDir = path.join(HERE, "fixtures");
const fixtureFiles = ["fixture-config.json", ...(fs.existsSync(fixtureDir) ? fs.readdirSync(fixtureDir).filter((file) => file.endsWith(".json")).sort().map((file) => path.join("fixtures", file)) : [])];
const bases = [{ name: "plugin defaults", raw: {} }, ...fixtureFiles.map((file) => ({ name: file, raw: readConfig(path.join(HERE, file)) }))];
const contexts = bases.map(({ name, raw }) => {
  const base = config.mergeConfig(structuredClone(raw));
  return {
    name, raw, base, catalog, allKeys, check: config.checkValue, merge: config.mergeConfig, as: (invariant) => invariant,
    model: createModel({ base, allKeys, catalog, check: config.checkValue, rawConfig: raw, merge: config.mergeConfig })
  };
});

const seedText = process.env.HUD_TEST_SEED;
if (seedText !== undefined && !/^\d+$/.test(seedText)) {
  console.log(`HUD_TEST_SEED must be a whole number, got ${json(seedText)}`);
  process.exit(1);
}
const seed = seedText !== undefined ? Number(seedText) >>> 0 : Math.floor(Math.random() * 2 ** 32);
const version = (() => {
  for (const file of [".claude-plugin/plugin.json", "package.json"]) {
    try {
      return JSON.parse(fs.readFileSync(path.join(pluginDir, file), "utf8")).version;
    } catch {
      // try the next one
    }
  }
  return "unknown";
})();
console.log(`claude-hud ${version} at ${pluginDir}`);
console.log(`keys ${allKeys.length}, tags ${catalog.tags.length}, elements ${catalog.blocks.length}, first-line pieces ${catalog.segments.length}, catalog notes (soft drift) ${catalog.notes.length}, page skins ${Array.isArray(pageSkins) ? pageSkins.length : "none"}`);
console.log(`random walk seed ${seed} (HUD_TEST_SEED=${seed} replays it)`);
console.log(`bases: ${contexts.map((ctx) => ctx.name).join(", ")}`);

// ---------- 1. coverage ----------

for (const problem of coverageProblems(catalog, schema)) fail(INV.coverage, problem);
checkCatalogData(INV.coverage, "today's plugin", catalog, schema);

// ---------- 4. every value a control offers ----------

for (const { key, values } of editable(catalog)) {
  if (key.startsWith("@")) continue;
  for (const value of values) {
    const problem = config.checkValue(key, value);
    if (problem) fail(INV.valid, `the control for ${key} offers ${json(value)}, which the plugin refuses (${problem})`);
  }
}

for (const [index, ctx] of contexts.entries()) {
  const { model, name } = ctx;

  // ---------- 2. start from the current config ----------
  const current = attempt(INV.current, `${name}: fromCurrent()`, () => model.fromCurrent());
  if (current) {
    const changes = model.diff(current);
    if (changes.length > 0) fail(INV.current, `${name}: starting from the current config reports changes: ${changes.map(([key, value]) => `${key}=${json(value)}`).join(", ")}`);
    for (const view of VIEWS) {
      const preview = attempt(INV.current, `${name}, ${view.name}: rendering the page's state`, () => draw(model.raw(current), view));
      const direct = attempt(INV.current, `${name}, ${view.name}: rendering the config`, () => draw(ctx.raw, view));
      if (preview && direct && !same(preview, direct)) fail(INV.current, `${name}, ${view.name}: the page draws something else than the config itself: ${firstDifference(preview, direct)}`);
    }
    checkState(ctx, current, "start from current", VIEWS);
    // Switching the layout of the HUD as it is changes the layout and nothing else.
    for (const [layout] of catalog.globals.find((option) => option.key === "lineLayout")?.choices ?? []) {
      const switched = model.fromCurrent();
      if (!act(ctx, `switching to the ${layout} layout`, () => model.setOption(switched, "lineLayout", layout))) continue;
      const [was, now] = [model.flat(current), model.flat(switched)];
      const changed = allKeys.filter((key) => key !== "lineLayout" && !same(was[key], now[key]));
      if (changed.length > 0) fail(INV.actions, `${name}: switching to the ${layout} layout also changes ${changed.map((key) => `${key} from ${json(was[key])} to ${json(now[key])}`).join("; ")}`);
    }
    // ...and a first-line order rearranged by hand keeps what was moved: here the piece the layout draws last, put first.
    const rearranged = model.fromCurrent();
    const native = catalog.segmentOrder[model.expanded(rearranged) ? "expanded" : "compact"];
    const byNative = [...rearranged.segments].sort((a, b) => native.indexOf(a) - native.indexOf(b));
    if (byNative.length > 1 && act(ctx, `moving piece ${byNative.at(-1)} before ${byNative[0]}`, () => model.moveSegment(rearranged, byNative.at(-1), byNative[0]))) {
      for (const [layout] of catalog.globals.find((option) => option.key === "lineLayout")?.choices ?? []) {
        const switched = structuredClone(rearranged);
        if (act(ctx, `switching to the ${layout} layout`, () => model.setOption(switched, "lineLayout", layout))) checkRelayout(ctx, rearranged, switched, `switching a rearranged first line to the ${layout} layout`);
      }
    }
  }

  // ---------- 3. start empty ----------
  const blank = attempt(INV.empty, `${name}: empty()`, () => model.empty());
  if (blank) {
    for (const view of VIEWS) {
      const lines = attempt(INV.empty, `${name}, ${view.name}: rendering the empty HUD`, () => draw(model.raw(blank), view)) ?? [];
      if (lines.length > 0) fail(INV.empty, `${name}, ${view.name}: an empty HUD draws ${lines.length} lines, the first ${json(stripAnsi(lines[0]))}`);
    }
    const on = catalog.tags.filter((tag) => model.isOn(blank, tag.id)).map((tag) => tag.id);
    if (on.length > 0) fail(INV.empty, `${name}: tags on in an empty HUD: ${on.join(", ")}`);
    checkState(ctx, blank, "start empty", VIEWS);
    const adopted = attempt(INV.throws, `${name}: adopt(null)`, () => model.adopt(null));
    if (adopted && !same(model.flat(adopted), model.flat(blank))) fail(INV.actions, `${name}: adopt(null) is not the empty HUD`);
  }

  // ---------- 7, with 4, 5 and 6 after every step ----------
  sweepTags(ctx, () => model.fromCurrent(), "tags from the current config");
  sweepTags(ctx, () => model.empty(), "tags from empty");
  sweepMoves(ctx);
  // A state saved by the page before the catalog existed.
  const old = { opts: { "display.showCost": true, "display.showTools": true }, rows: [["project"], ["context", "usage"], ["tools"], ["cost"]], segments: ["model", "project", "advisor", "sessionName", "version", "duration", "cost", "speed", "auth"], rightAlign: ["usage"], costPlacement: "block" };
  const adopted = attempt(INV.throws, `${name}: adopting a state saved by the previous page`, () => model.adopt(old));
  if (adopted) {
    checkAdopted(ctx, adopted, "a state saved by the previous page");
    checkState(ctx, adopted, "a state saved by the previous page", VIEWS);
  }
  // Values nested deeper than JSON.stringify goes are dropped like any other value the page cannot use.
  const deep = Array.from({ length: 10000 }).reduce((inner) => [inner], []);
  const fields = catalog.tags.flatMap((tag) => tag.options).filter((option) => option.key.startsWith("@")).map((option) => option.key.slice(1));
  const nested = { opts: Object.fromEntries(allKeys.map((key) => [key, deep])), ...Object.fromEntries(fields.map((field) => [field, deep])) };
  const unnested = attempt(INV.throws, `${name}: adopting a state with values nested 10000 deep`, () => model.adopt(nested));
  if (unnested && !same(model.flat(unnested), model.flat(model.fromCurrent()))) fail(INV.actions, `${name}: adopting a state with values nested 10000 deep is not the HUD as it is`);
  ctx.walked = walk(ctx, mulberry32(seed + index), 300);
}

// ---------- 8. a synthetic upstream ----------

/**
 * Today's schema with things added and taken away, the way a plugin release could. What is taken away is
 * picked from what the overlay uses today, so the test keeps its teeth when the plugin itself changes.
 */
function doctor(schema, catalog) {
  const entries = schema.map((entry) => structuredClone(entry));
  const find = (key) => entries.find((entry) => entry.key === key);
  const listOf = (values) => values.map((value) => JSON.stringify(value)).join(" | ");
  const plan = { addedBlock: "zzWidget", addedSegment: "zzGadget", added: {}, removedKeys: [] };

  plan.flagTag = catalog.tags.filter((tag) => tag.segment !== undefined && tag.block === undefined && tag.flag && tag.options.length === 0).at(-1);
  plan.option = catalog.tags.flatMap((tag) => tag.options).find((option) => option.when && !option.key.startsWith("@"));
  plan.whenTarget = catalog.tags.flatMap((tag) => tag.options).map((option) => option.when?.key)
    .find((key) => key && !key.startsWith("@") && key !== plan.option?.key && catalog.tags.some((tag) => tag.off && key in tag.off));
  plan.block = catalog.blocks.find((block) => !block.firstLine && !block.tail
    && catalog.tags.filter((tag) => tag.block === block.id).length === 1
    && catalog.tags.some((tag) => tag.block === block.id && tag.segment === undefined && tag.flag && tag.options.length === 0))?.id;
  plan.segment = catalog.segments.filter((segment) => segment.id !== plan.flagTag?.segment
    && catalog.tags.filter((tag) => tag.segment === segment.id).length === 1
    && catalog.tags.some((tag) => tag.segment === segment.id && tag.block === undefined)).at(-1)?.id;
  const inList = catalog.tags.flatMap((tag) => tag.options).find((option) => option.when?.in?.length > 1);
  if (inList) plan.value = { key: inList.when.key, value: inList.when.in[1] };
  plan.removedKeys = [plan.flagTag?.flag, plan.option?.key, plan.whenTarget].filter(Boolean);

  const kept = entries.filter((entry) => !plan.removedKeys.includes(entry.key));
  const order = parseAccepts(find("elementOrder")?.accepts);
  const groups = parseAccepts(find("display.mergeGroups")?.accepts);
  const pieces = parseAccepts(find("projectLineOrder")?.accepts);
  if (order.type !== "order" || groups.type !== "groups" || pieces.type !== "order") throw new Error("the element and piece lists are not in a shape this test can rewrite");
  const elements = [...order.names.filter((id) => id !== plan.block), plan.addedBlock];
  const segments = [...pieces.names.filter((id) => id !== plan.segment), plan.addedSegment];
  for (const entry of kept) {
    if (entry.key === "elementOrder" || entry.key === "display.rightAlign") {
      entry.accepts = `a list of ${listOf(elements)}`;
      entry.default = entry.default.filter((id) => id !== plan.block);
      if (entry.key === "elementOrder") entry.default.push(plan.addedBlock);
    } else if (entry.key === "display.mergeGroups") {
      entry.accepts = `a list of groups, each ${groups.minSize} or more of ${listOf(elements)}, each element in one group`;
      entry.default = entry.default.map((group) => group.filter((id) => id !== plan.block)).filter((group) => group.length >= groups.minSize);
    } else if (entry.key === "projectLineOrder") {
      entry.accepts = `a list of ${listOf(segments)}`;
      entry.default = entry.default.filter((id) => id !== plan.segment);
    } else if (plan.value && entry.key === plan.value.key) {
      const values = parseAccepts(entry.accepts).values.filter((value) => !same(value, plan.value.value));
      entry.accepts = listOf(values);
      if (same(entry.default, plan.value.value)) entry.default = values[0];
    }
  }
  const add = (key, defaultValue, accepts) => {
    plan.added[key] = accepts;
    kept.push({ key, default: defaultValue, accepts, freeText: false, description: `Synthetic ${key}` });
  };
  add("display.showZzWidget", false, "true | false");
  add("display.showZzGadget", false, "true | false");
  add("display.zzFooMode", "a", '"a" | "b" | "c"');
  add("display.zzFooCount", 3, "a whole number, 0 or more");
  add("display.zzFooRatio", 0.5, "a number from 0 to 1");
  add("display.zzFooSize", 4, "a positive whole number");
  add("display.zzFooThing", { anything: true }, "a shape nobody describes");
  add("display.zzFooBool", true, "true | false");
  // Words that start the way a list of values does but are none.
  add("display.zzFooTime", "09:00", "09:00 to 17:00, as \"HH:MM\"");
  plan.elements = elements;
  plan.segments = segments;
  return { schema: kept, plan };
}

/** checkValue for the synthetic plugin: the rewritten and added keys by their words, the rest by the real plugin. */
function doctoredCheck(schema, plan) {
  const byKey = new Map(schema.map((entry) => [entry.key, entry]));
  const rewritten = new Set(["elementOrder", "display.rightAlign", "display.mergeGroups", "projectLineOrder", ...Object.keys(plan.added), ...(plan.value ? [plan.value.key] : [])]);
  const names = (list, known, nonEmpty) => Array.isArray(list) && list.every((id) => known.includes(id)) && new Set(list).size === list.length && (!nonEmpty || list.length > 0);
  return (key, value) => {
    const entry = byKey.get(key);
    if (!entry) return `${key} is not a config key`;
    if (!rewritten.has(key)) return config.checkValue(key, value);
    const spec = parseAccepts(entry.accepts);
    let valid;
    if (key === "display.mergeGroups") {
      const used = new Set();
      valid = Array.isArray(value) && value.every((group) => {
        if (!names(group, plan.elements, true) || group.length < spec.minSize || group.some((id) => used.has(id))) return false;
        group.forEach((id) => used.add(id));
        return true;
      });
    } else if (spec.type === "order") valid = names(value, spec.names, key === "elementOrder");
    else if (spec.type === "enum") valid = spec.values.some((choice) => same(choice, value));
    else if (spec.type === "number") valid = typeof value === "number" && Number.isFinite(value) && (!spec.integer || Number.isInteger(value)) && (spec.exclusiveMin ? value > spec.min : value >= spec.min) && (spec.max === undefined || value <= spec.max);
    else valid = false; // what nobody can describe is never valid, as in the plugin
    return valid ? null : `${key} must be ${entry.accepts}`;
  };
}

function synthetic() {
  const doctored = attempt(INV.synthetic, "building the synthetic plugin", () => doctor(schema, catalog));
  if (!doctored) return;
  const { plan } = doctored;
  const fake = attempt(INV.synthetic, "building the catalog for the synthetic plugin", () => buildCatalog(doctored.schema));
  if (!fake) return;
  const expect = (ok, detail) => {
    if (!ok) fail(INV.synthetic, detail);
  };
  checkCatalogData(INV.synthetic, "the synthetic plugin", fake, doctored.schema);
  for (const problem of coverageProblems(fake, doctored.schema)) fail(INV.synthetic, `coverage: ${problem}`);
  // Keys named like what every object has are keys like any other.
  const odd = [...doctored.schema, ...["__proto__", "constructor", "toString"].map((key) => ({ key, default: true, accepts: "true | false", freeText: false, description: "" }))];
  const oddCatalog = attempt(INV.synthetic, "building the catalog with keys named like object members", () => buildCatalog(odd));
  if (oddCatalog) {
    checkCatalogData(INV.synthetic, "keys named like object members", oddCatalog, odd);
    for (const problem of coverageProblems(oddCatalog, odd)) fail(INV.synthetic, `keys named like object members: ${problem}`);
  }
  // An overlay that gives a key to two places still leaves every key one owner, and the drift notes say so.
  const crossed = structuredClone(OVERLAY);
  const giver = crossed.tags.find((tag) => tag.flag && tag.options?.some((key) => !key.startsWith("@")));
  const taker = crossed.tags.find((tag) => tag !== giver && Array.isArray(tag.options));
  if (giver && taker) {
    const twice = [giver.options.find((key) => !key.startsWith("@")), giver.flag];
    taker.options.push(...twice);
    crossed.globals = [...(crossed.globals ?? []), twice[0]];
    const crossedCatalog = attempt(INV.synthetic, "building the catalog from an overlay that gives keys twice", () => buildCatalog(schema, crossed));
    if (crossedCatalog) {
      for (const problem of coverageProblems(crossedCatalog, schema)) fail(INV.synthetic, `an overlay that gives keys twice: ${problem}`);
      for (const key of twice) if (!crossedCatalog.notes.some((note) => note.kind === "stale-overlay" && note.detail.includes(key))) fail(INV.synthetic, `an overlay that gives ${key} twice: the drift notes do not say so`);
    }
  }
  const noted = (kind, match) => fake.notes.some((note) => note.kind === kind && match(note));
  const mentions = (text) => (note) => note.id === text || note.key === text || note.detail.includes(text);
  console.log(`synthetic plugin: added element ${plan.addedBlock}, piece ${plan.addedSegment} and ${Object.keys(plan.added).length} keys; took away ${[...plan.removedKeys, plan.block, plan.segment].filter(Boolean).join(", ")}${plan.value ? ` and the value ${json(plan.value.value)} of ${plan.value.key}` : ""}`);

  // The newcomers.
  const widget = fake.tags.find((tag) => tag.block === plan.addedBlock);
  expect(fake.blocks.some((block) => block.id === plan.addedBlock && !block.known), `the new element ${plan.addedBlock} is missing from the catalog's elements`);
  expect(widget?.auto && widget.flag === "display.showZzWidget" && widget.group === "unsorted", `the new element ${plan.addedBlock} has no auto tag switched by display.showZzWidget under 未归类 (got ${json(widget)})`);
  const gadget = fake.tags.find((tag) => tag.segment === plan.addedSegment);
  expect(fake.segments.some((segment) => segment.id === plan.addedSegment && !segment.known), `the new first-line piece ${plan.addedSegment} is missing`);
  expect(gadget?.auto && gadget.flag === "display.showZzGadget", `the new first-line piece ${plan.addedSegment} has no auto tag switched by display.showZzGadget (got ${json(gadget)})`);
  expect(fake.groups.some((group) => group.id === "unsorted"), "the 未归类 group is missing although there are auto tags");
  expect(noted("auto-tag", mentions(plan.addedBlock)) && noted("unknown-segment", mentions(plan.addedSegment)), "the new element and piece are not in the drift notes");
  const types = { "display.zzFooMode": "enum", "display.zzFooCount": "number", "display.zzFooRatio": "number", "display.zzFooSize": "number", "display.zzFooThing": "json", "display.zzFooBool": "enum", "display.zzFooTime": "json" };
  for (const [key, type] of Object.entries(types)) {
    const option = fake.unsorted.find((entry) => entry.key === key);
    expect(option?.type === type, `${key} should be listed under 未归类 with a ${type} control (got ${json(option)})`);
    expect(noted("unsorted-key", mentions(key)), `${key} is not in the drift notes`);
  }
  const ratio = fake.unsorted.find((entry) => entry.key === "display.zzFooRatio");
  expect(ratio && ratio.min === 0 && ratio.max === 1 && !ratio.integer, `display.zzFooRatio should offer 0 to 1 with fractions (got ${json(ratio)})`);
  const count = fake.unsorted.find((entry) => entry.key === "display.zzFooCount");
  expect(count && count.min === 0 && Number.isFinite(count.max) && count.integer, `display.zzFooCount should offer whole numbers from 0 up to a finite maximum (got ${json(count)})`);
  expect(noted("json-control", mentions("display.zzFooThing")), "display.zzFooThing is not noted as needing raw JSON");

  // What was taken away.
  if (plan.flagTag) {
    expect(!fake.tags.some((tag) => tag.id === plan.flagTag.id), `tag ${plan.flagTag.id} is still there although its switch ${plan.flagTag.flag} is gone`);
    expect(noted("stale-overlay", mentions(plan.flagTag.id)), `the loss of tag ${plan.flagTag.id} is not noted`);
  }
  if (plan.option) expect(noted("stale-overlay", mentions(plan.option.key)), `the loss of option ${plan.option.key} is not noted`);
  if (plan.whenTarget) {
    expect(!fake.tags.some((tag) => tag.off && plan.whenTarget in tag.off), `a tag still switches off ${plan.whenTarget}`);
    expect(noted("stale-overlay", mentions(plan.whenTarget)), `the loss of ${plan.whenTarget} is not noted`);
  }
  if (plan.block) {
    expect(!fake.blocks.some((block) => block.id === plan.block) && !fake.tags.some((tag) => tag.block === plan.block), `element ${plan.block} is still used`);
    expect(noted("stale-overlay", mentions(plan.block)), `the loss of element ${plan.block} is not noted`);
  }
  if (plan.segment) {
    expect(!fake.segments.some((segment) => segment.id === plan.segment) && !fake.tags.some((tag) => tag.segment === plan.segment), `first-line piece ${plan.segment} is still used`);
    expect(noted("stale-overlay", mentions(plan.segment)), `the loss of first-line piece ${plan.segment} is not noted`);
  }
  if (plan.value) {
    const options = [...fake.tags.flatMap((tag) => tag.options), ...fake.globals, ...fake.unsorted];
    expect(!options.some((option) => option.key === plan.value.key && option.choices.some(([value]) => same(value, plan.value.value))), `${plan.value.key} still offers ${json(plan.value.value)}`);
    expect(!options.some((option) => option.when?.key === plan.value.key && option.when.in?.some((value) => same(value, plan.value.value))), `a condition still waits for ${plan.value.key}=${json(plan.value.value)}`);
  }

  // The page's model on top of it: nothing throws, nothing it hands over is refused, the real renderer copes.
  const base = {};
  for (const entry of doctored.schema) setPath(base, entry.key, structuredClone(entry.default));
  const keys = doctored.schema.map((entry) => entry.key);
  const check = doctoredCheck(doctored.schema, plan);
  // Its failures all count against invariant 8.
  const ctx = {
    name: "synthetic plugin", raw: base, base, catalog: fake, allKeys: keys, check, merge: null, as: () => INV.synthetic,
    model: createModel({ base, allKeys: keys, catalog: fake, check })
  };
  sweepTags(ctx, () => ctx.model.fromCurrent(), "tags from the current config");
  const walked = walk(ctx, mulberry32(seed ^ 0x5eed), 200);
  for (const view of VIEWS) attempt(INV.synthetic, `rendering the synthetic plugin's state in ${view.name}`, () => draw(ctx.model.raw(walked), view));

  // States crossing between builds, both ways.
  const real = contexts[0];
  const forward = attempt(INV.synthetic, "the synthetic page adopting a state saved by today's page", () => ctx.model.adopt(JSON.parse(JSON.stringify(real.walked ?? real.model.fromCurrent()))));
  if (forward) {
    checkAdopted(ctx, forward, "a state saved by today's page");
    checkState(ctx, forward, "a state saved by today's page", []);
  }
  const back = attempt(INV.synthetic, "today's page adopting a state saved by the synthetic page", () => real.model.adopt(JSON.parse(JSON.stringify(walked))));
  if (back) {
    checkAdopted(real, back, "a state saved by the synthetic page");
    checkState(real, back, "a state saved by the synthetic page", VIEWS);
  }
}
synthetic();

// ---------- 9. safe import, minimal export, and bilingual coverage ----------

checkImportAndI18n(contexts[0]);

// ---------- 10. the page's skins ----------

checkSkins();

// ---------- the verdict ----------

console.log("");
for (const name of Object.values(INV)) {
  const count = failures.get(name) ?? 0;
  console.log(`${count === 0 ? "ok  " : "FAIL"} ${name}${count > 0 ? `: ${count} failure${count === 1 ? "" : "s"}${count > SHOWN_PER_INVARIANT ? ` (first ${SHOWN_PER_INVARIANT} shown)` : ""}` : ""}`);
}
if (failures.size > 0) {
  console.log(`invariants failed (seed ${seed})`);
  process.exit(1);
}
console.log("all invariants hold");
