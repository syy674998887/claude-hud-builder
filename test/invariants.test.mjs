// Checks the builder against claude-hud itself: the catalog built from the plugin's own schema, the state
// model, and the plugin's real renderer, run here the way the page runs it.
//
// Every check compares the plugin with itself (a render with a render, a value with the plugin's own
// validation), so nothing here quotes HUD text and the checks keep meaning the same when the plugin changes.
// Usage: node test/invariants.test.mjs [claude-hud-folder]      (or set CLAUDE_HUD_DIR)
// The random walk prints its seed; HUD_TEST_SEED=<seed> replays the same walk.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { pluginRoot as findPlugin, readConfig } from "../paths.mjs";
import { stripAnsi } from "../src/ansi.js";
import { parseAccepts } from "../src/accepts.js";
import { buildCatalog, schemaFrom } from "../src/catalog.js";
import { createModel, getPath, setPath } from "../src/model.js";
import { OVERLAY } from "../src/overlay.js";
import { CARD_COLUMNS, makeDemo, renderCard, renderHud, SCENARIOS } from "../src/sim.js";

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
  styles: "9 styles"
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
const linesOf = (pairs) => pairs.map(([key, value]) => `${key}=${JSON.stringify(value)}`);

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
  const previews = views.map((view) => {
    const preview = attempt(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: rendering the preview`, () => draw(out.raw, view));
    const real = attempt(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: rendering the exported config`, () => draw(applied, view));
    if (preview && real && !same(preview, real)) fail(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: ${firstDifference(preview, real)}`);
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
    } else if (roll < 0.48) {
      const entry = pick(options);
      if (entry.values.length === 0) continue;
      const value = pick(entry.values);
      label = `set ${entry.key}=${json(value)}`;
      act(ctx, label, () => model.setOption(state, entry.key, value));
    } else if (roll < 0.52) {
      // A ready-made style picked on the page, which then marks the style it shows.
      if (ctx.catalog.styles.length === 0) continue;
      const style = pick(ctx.catalog.styles);
      label = `apply style ${style.id}`;
      const applied = attempt(ctx.as(INV.throws), `${ctx.name}: walk step ${step}: applying style ${style.id}`, () => model.styled(style.id));
      if (applied) {
        state = applied;
        const named = attempt(ctx.as(INV.throws), `${ctx.name}: walk step ${step}: asking which style it shows`, () => model.styleOf(state));
        const right = named !== undefined && named !== null && isDeepStrictEqual(model.flat(model.styled(named)), model.flat(state));
        if (named !== undefined && !right) fail(ctx.as(INV.styles), `${ctx.name}, walk step ${step}: after applying style ${style.id} the page marks ${json(named)}`);
      }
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

// ---------- invariant 9: the ready-made styles ----------

const STYLE_FIELDS = ["id", "name", "blurb", "plain", "tags", "rows", "line", "rightAlign", "set"];
const isMap = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const twice = (list) => new Set(list).size !== list.length;

/**
 * The catalog's styles name only what that catalog has, each in the cleaned shape with nothing in it twice,
 * and styleKeys is what every style resets: the layout, the separators, every colour and bar character, and
 * whatever some style sets, in the plugin's own order.
 */
function styleProblems(catalog, schema) {
  const problems = [];
  const keys = new Set(schema.map((entry) => entry.key));
  const tagIds = new Set(catalog.tags.map((tag) => tag.id));
  const blockIds = new Set(catalog.blocks.map((block) => block.id));
  const segmentIds = new Set(catalog.segments.map((segment) => segment.id));
  const choices = new Set(catalog.tags.flatMap((tag) => [tag.blockWhen?.key, ...tag.options.map((option) => option.key)]).filter((key) => key?.startsWith("@")));
  if (!Array.isArray(catalog.styles)) return [`the catalog's styles are ${json(catalog.styles)}`];
  const seen = new Set();
  for (const style of catalog.styles) {
    const where = `style ${json(style?.id)}`;
    if (!isMap(style) || !same(Object.keys(style).sort(), [...STYLE_FIELDS].sort())) {
      problems.push(`${where} has the fields ${json(isMap(style) ? Object.keys(style) : style)}`);
      continue;
    }
    if (typeof style.id !== "string" || style.id === "" || seen.has(style.id)) problems.push(`${where}: its id is empty, not text, or an earlier style's`);
    seen.add(style.id);
    if ([style.name, style.blurb].some((text) => typeof text !== "string" || text.trim() === "")) problems.push(`${where} has no name or no blurb`);
    if (typeof style.plain !== "boolean") problems.push(`${where}: plain is ${json(style.plain)}`);
    if (![style.tags, style.rows, style.line, style.rightAlign].every(Array.isArray) || !style.rows.every(Array.isArray) || !isMap(style.set)) {
      problems.push(`${where} is not in the cleaned shape`);
      continue;
    }
    if (style.tags.some((id) => !tagIds.has(id)) || twice(style.tags)) problems.push(`${where} names the tags ${json(style.tags)}`);
    const listed = style.rows.flat();
    if (listed.some((id) => !blockIds.has(id)) || twice(listed) || style.rows.some((row) => row.length === 0)) problems.push(`${where} has the rows ${json(style.rows)}`);
    if (style.line.some((id) => !segmentIds.has(id)) || twice(style.line)) problems.push(`${where} leads the first line with ${json(style.line)}`);
    if (style.rightAlign.some((id) => !blockIds.has(id)) || twice(style.rightAlign)) problems.push(`${where} pins ${json(style.rightAlign)}`);
    for (const key of Object.keys(style.set)) {
      const usable = key.startsWith("@") ? choices.has(key) : keys.has(key) && !catalog.boardKeys.includes(key) && !catalog.fileKeys.includes(key);
      if (!usable) problems.push(`${where} sets ${key}`);
    }
    const more = style.tags.length + style.rows.length + style.line.length + style.rightAlign.length + Object.keys(style.set).length;
    if (style.plain && more > 0) problems.push(`${where} stands for the plugin's defaults and still lists more`);
  }
  const reset = new Set([
    ...["lineLayout", "showSeparators"].filter((key) => keys.has(key)), ...catalog.colorRoles.map((role) => role.key), ...catalog.barChars.map((bar) => bar.key),
    ...catalog.styles.flatMap((style) => (isMap(style?.set) ? Object.keys(style.set) : [])).filter((key) => !key.startsWith("@"))
  ]);
  const expected = schema.map((entry) => entry.key).filter((key) => reset.has(key));
  if (!same(catalog.styleKeys, expected)) problems.push(`styleKeys is ${json(catalog.styleKeys)}, not ${json(expected)}`);
  return problems;
}

/** A style as someone could get it wrong: real entries mixed with unknown ones, repeats, refused values and wrong types. */
function madeUpStyle(random, catalog, index) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const some = (list, most) => Array.from({ length: Math.floor(random() * (most + 1)) }, () => pick(list));
  const strangers = ["ghost", "", 7, null, true, { id: "x" }, ["x"], "__proto__", "constructor"];
  const wrong = () => pick(["text", 7, null, { id: "x" }, true]);
  const listOf = (ids, most) => (random() < 0.15 ? wrong() : some([...ids, ...ids, ...strangers], most));
  const offered = editable(catalog);
  const pseudoKeys = catalog.tags.flatMap((tag) => tag.options.map((option) => option.key)).filter((key) => key.startsWith("@"));
  const keys = [...catalog.styleKeys, ...catalog.keys, ...catalog.boardKeys, ...catalog.fileKeys, ...pseudoKeys, "no.such.key", "@nowhere", "__proto__", "constructor"];
  const valueFor = (key) => {
    const known = offered.find((entry) => entry.key === key)?.values ?? [];
    if (known.length > 0 && random() < 0.6) return structuredClone(pick(known));
    return pick([true, false, 0, -1, 1e9, 0.5, "", "sideways", "#zzzzzz", 214, "●", "far too long for one cell", null, [], {}, ["x"], { deep: [[1]] }, 10n, undefined]);
  };
  const style = { id: `made-up-${index}`, name: "made up", blurb: "made up" };
  style.tags = listOf(catalog.tags.map((tag) => tag.id), 10);
  style.rows = random() < 0.15 ? wrong() : Array.from({ length: Math.floor(random() * 5) }, () => (random() < 0.15 ? wrong() : some([...catalog.blocks.map((block) => block.id), ...strangers], 3)));
  style.line = listOf(catalog.segments.map((segment) => segment.id), 5);
  style.rightAlign = listOf(catalog.blocks.map((block) => block.id), 3);
  style.set = random() < 0.1 ? wrong() : Object.fromEntries(some(keys, 12).map((key) => [key, valueFor(key)]));
  if (random() < 0.15) style.plain = pick([true, false, "yes", 1, null]);
  return style;
}

/**
 * Invariant 9 on one base. Applying a style, the catalog's or a made-up one, never throws (a), gives a state
 * the page can hand over (b), the same one every time, whatever was applied in between and whatever became of
 * the last one (c), that survives a reload (d), leaves every key outside what a style decides as the base has
 * it (g), and is recognised by styleOf (h). On the plugin's defaults a plain style is the HUD as it is (e), and
 * every catalog style draws something in every scenario (f). Copied with every key the styles change stated,
 * any catalog style pasted over any other gives the second one alone (l), and each one's card keeps to its
 * width whatever width the base forces (m).
 */
function checkStyles(ctx, random, onDefaults) {
  const { model, catalog, name } = ctx;
  const inv = ctx.as(INV.styles);
  const untouched = JSON.stringify(catalog);
  const apply = (style, what) => attempt(inv, `${name}: applying ${what}`, () => model.styled(style));
  const label = (style) => (typeof style?.id === "string" ? `style ${style.id}` : json(style));

  // (a) What is not a style gives the HUD as it is.
  const current = model.flat(model.fromCurrent());
  for (const odd of ["no-such-style", "", null, undefined, 7, true, [], {}, { id: 7 }]) {
    const state = apply(odd, `${json(odd)} as a style`);
    if (state && !isDeepStrictEqual(model.flat(state), current)) fail(inv, `${name}: applying ${json(odd)} as a style is not the HUD as it is`);
  }

  const scope = new Set([...catalog.tags.flatMap((tag) => [tag.flag, tag.textKey, ...Object.keys(tag.off ?? {})]), ...catalog.boardKeys, ...catalog.styleKeys]);
  const outside = ctx.allKeys.filter((key) => !scope.has(key));
  const plain = { id: "made-up-plain", name: "plain", blurb: "plain", plain: true, tags: [], rows: [], line: [], rightAlign: [], set: {} };
  const madeUp = [plain, ...Array.from({ length: 6 }, (_, index) => madeUpStyle(random, catalog, index))];
  const trials = [...catalog.styles, ...madeUp];
  const configs = [];
  const states = [];
  for (const [index, style] of trials.entries()) {
    const given = structuredClone(style);
    const state = apply(style, label(style));
    if (!state) continue;
    const where = `${label(style)} applied`;
    // (b)
    checkState(ctx, state, where, VIEWS);
    const config = attempt(ctx.as(INV.throws), `${name}, ${where}: reading the config`, () => model.flat(state));
    if (!config) continue;
    if (index < catalog.styles.length) configs[index] = config;
    states.push([state, where]);
    // (c)
    apply(trials[(index + 1) % trials.length], "another style in between");
    const again = apply(style, `${label(style)} again`);
    if (again && !isDeepStrictEqual(again, state)) fail(inv, `${name}: applying ${label(style)} twice gives two different states: ${json(state)} and ${json(again)}`);
    if (!isDeepStrictEqual(style, given)) fail(inv, `${name}: applying ${label(style)} changes the style itself`);
    // (d)
    const restored = attempt(inv, `${name}, ${where}: adopting it as saved`, () => model.adopt(structuredClone(state)));
    if (restored) {
      const back = model.flat(restored);
      const changed = ctx.allKeys.filter((key) => !isDeepStrictEqual(back[key], config[key]));
      if (changed.length > 0) fail(inv, `${name}, ${where}: saving and restoring it changes ${changed.map((key) => `${key} from ${json(config[key])} to ${json(back[key])}`).join("; ")}`);
    }
    // (g)
    const strays = outside.filter((key) => !isDeepStrictEqual(config[key], getPath(ctx.base, key)));
    if (strays.length > 0) fail(inv, `${name}, ${where}: it changes ${strays.map((key) => `${key} from ${json(getPath(ctx.base, key))} to ${json(config[key])}`).join("; ")}, which no style decides`);
    // The state is the caller's to change: changing it changes nothing a later call gives.
    if (again) {
      const kept = structuredClone(again);
      act(ctx, `changing what ${label(style)} gave`, () => {
        for (const tag of catalog.tags) model.addTag(again, tag.id);
        for (const row of again.rows) row.push("ghost");
        again.segments.reverse();
        again.rightAlign.push("ghost");
        again.opts.ghost = true;
      });
      const later = apply(style, `${label(style)} once more`);
      if (later && !isDeepStrictEqual(later, kept)) fail(inv, `${name}: changing the state ${label(style)} gave changes what applying it gives next`);
    }
  }

  // (h) styleOf names the first style whose config a state has, and none when no style has it.
  if (configs.filter(Boolean).length === catalog.styles.length) {
    const recognised = (state, where) => {
      const config = model.flat(state);
      const at = configs.findIndex((look) => isDeepStrictEqual(look, config));
      const expected = at < 0 ? null : catalog.styles[at].id;
      const got = attempt(inv, `${name}, ${where}: asking which style it shows`, () => model.styleOf(state));
      if (got !== undefined && got !== expected) fail(inv, `${name}, ${where}: styleOf gives ${json(got)}, the first style with this config is ${json(expected)}`);
    };
    for (const [state, where] of states) recognised(state, where);
    recognised(model.empty(), "the empty HUD");
    recognised(model.fromCurrent(), "the HUD as it is");
    if (ctx.walked) recognised(ctx.walked, "the end of the random walk");
  }

  // (l) The keys some catalog style changes are the pins. Stated on top of a style's changes they stand for the
  // same HUD, and they are what lets one style follow another: whoever pastes a second style has the first
  // one's values in the config, and only a stated key takes one back.
  const pins = attempt(inv, `${name}: listing the keys the styles change`, () => model.stylePins());
  if (pins) {
    const again = attempt(inv, `${name}: listing the keys the styles change once more`, () => model.stylePins());
    if (again && !isDeepStrictEqual(again, pins)) fail(inv, `${name}: stylePins gives two different lists`);
    const strangers = pins.filter((key) => !ctx.allKeys.includes(key) || catalog.fileKeys.includes(key));
    if (strangers.length > 0) fail(inv, `${name}: the styles' keys include ${strangers.join(", ")}, which the page never hands over`);
    const stated = [];
    for (const style of catalog.styles) {
      const state = apply(style, label(style));
      if (!state) continue;
      const where = `${label(style)} with every style key stated`;
      const read = attempt(ctx.as(INV.throws), `${name}, ${where}: reading the config`, () => ({ flat: model.flat(state), changes: model.diff(state), full: model.diff(state, pins), raw: model.raw(state) }));
      if (!read) continue;
      const fullKeys = read.full.map(([key]) => key);
      const unpinned = read.changes.map(([key]) => key).filter((key) => !pins.includes(key));
      if (unpinned.length > 0) fail(inv, `${name}: ${label(style)} changes ${unpinned.join(", ")}, which the styles' keys leave out`);
      const dropped = [...read.changes.map(([key]) => key), ...pins].filter((key) => !fullKeys.includes(key));
      if (dropped.length > 0) fail(inv, `${name}, ${where}: ${[...new Set(dropped)].join(", ")} ${dropped.length > 1 ? "are" : "is"} not stated`);
      if (new Set(fullKeys).size !== fullKeys.length) fail(inv, `${name}, ${where}: a key is stated twice: ${fullKeys.join(", ")}`);
      for (const [key, value] of read.full) {
        if (catalog.fileKeys.includes(key)) fail(ctx.as(INV.valid), `${name}, ${where}: the file key ${key} is stated`);
        if (!isDeepStrictEqual(value, read.flat[key])) fail(inv, `${name}, ${where}: ${key} is stated as ${json(value)}, the HUD has ${json(read.flat[key])}`);
        const problem = ctx.check(key, value);
        if (problem) fail(ctx.as(INV.valid), `${name}, ${where}: ${key}=${json(value)} would be refused (${problem})`);
      }
      const lines = linesOf(read.full);
      // Pasted alone they draw the style, as its plain changes do.
      const alone = applyLines(ctx.raw, lines);
      for (const view of VIEWS) {
        const preview = attempt(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: rendering the preview`, () => draw(read.raw, view));
        const real = attempt(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: rendering the exported config`, () => draw(alone, view));
        if (preview && real && !same(preview, real)) fail(ctx.as(INV.exported), `${name}, ${where}, ${view.name}: ${firstDifference(preview, real)}`);
      }
      stated.push({ style, lines, alone });
    }
    // One style over another is the second one: the plugin reads the same config either way.
    const reads = (raw) => (ctx.merge ? ctx.merge(structuredClone(raw)) : raw);
    for (const second of stated) {
      const wanted = attempt(inv, `${name}: reading the config ${label(second.style)} makes`, () => reads(second.alone));
      if (!wanted) continue;
      for (const first of stated) {
        if (first === second) continue;
        const got = attempt(inv, `${name}: reading the config ${label(second.style)} makes over ${label(first.style)}`, () => reads(applyLines(first.alone, second.lines)));
        if (!got) continue;
        const left = ctx.allKeys.filter((key) => !catalog.fileKeys.includes(key) && !isDeepStrictEqual(getPath(got, key), getPath(wanted, key)));
        if (left.length > 0) fail(inv, `${name}: ${label(second.style)} pasted over ${label(first.style)} keeps ${left.map((key) => `${key}=${json(getPath(got, key))}`).join(", ")} from the first`);
      }
    }
  }

  // (m) A card draws its own number of columns, also where the base forces a width on the HUD.
  for (const style of catalog.styles) {
    const state = apply(style, label(style));
    if (!state) continue;
    const lines = attempt(inv, `${name}: drawing the card of ${label(style)}`, () => renderCard(hud, model.raw(state), { demo, now: NOW }));
    if (!lines) continue;
    const wide = lines.map((line) => [...stripAnsi(line)].length).filter((width) => width > CARD_COLUMNS);
    if (wide.length > 0) fail(inv, `${name}: the card of ${label(style)} has a line of ${Math.max(...wide)} columns, more than its ${CARD_COLUMNS}`);
  }

  if (onDefaults) {
    // (e)
    const now = model.flat(model.fromCurrent());
    for (const style of [...catalog.styles.filter((entry) => entry.plain), plain]) {
      const state = apply(style, label(style));
      if (!state) continue;
      const changes = model.diff(state);
      if (changes.length > 0) fail(inv, `${name}: ${label(style)} stands for the plugin's defaults but changes ${changes.map(([key, value]) => `${key}=${json(value)}`).join(", ")}`);
      const config = model.flat(state);
      const differs = ctx.allKeys.filter((key) => !isDeepStrictEqual(config[key], now[key]));
      if (differs.length > 0) fail(inv, `${name}: ${label(style)} is not the HUD as it is: ${differs.map((key) => `${key}=${json(config[key])}`).join(", ")}`);
    }
    // (f)
    for (const style of catalog.styles) {
      const state = apply(style, label(style));
      if (!state) continue;
      for (const scenario of SCENARIOS) {
        for (const width of [140, 72]) {
          const lines = attempt(inv, `${name}: drawing ${label(style)} in scenario ${scenario.id}, width ${width}`, () => draw(model.raw(state), { scenario, width }));
          if (lines && !lines.some((line) => stripAnsi(line).trim() !== "")) fail(inv, `${name}: ${label(style)} draws nothing in scenario ${scenario.id} at width ${width}`);
        }
      }
    }
  }
  if (JSON.stringify(catalog) !== untouched) fail(inv, `${name}: applying styles changes the catalog`);
}

/**
 * (i) A style list that names what the plugin does not have, what a style may not write, entries twice, an id
 * twice, no usable words and a plain style with more in it: the catalog keeps none of that, notes each, and
 * every style that survives applies cleanly. A list with no styles gives no styles and only what every style
 * would reset.
 */
function checkCleaning(ctx) {
  const inv = INV.styles;
  const { catalog } = ctx;
  const schema = catalog.schema;
  const tag = catalog.tags[0]?.id;
  const block = catalog.blocks.find((entry) => !entry.tail)?.id;
  const segment = catalog.segments[0]?.id;
  const key = catalog.styleKeys[0];
  if ([tag, block, segment, key].includes(undefined)) {
    fail(inv, "made-up styles: the catalog has no tag, element, first-line piece or style key to build them from");
    return;
  }
  const value = schema.find((entry) => entry.key === key)?.default;
  const unknown = ["zz-no-such-tag", "zz-no-such-element", "zz-no-such-piece", "zz.noSuchKey", "@zzNoSuchChoice"];
  const [noTag, noBlock, noSegment, noKey, noChoice] = unknown;
  const forbidden = [catalog.boardKeys[0], catalog.fileKeys[0]].filter((entry) => entry !== undefined);
  const list = [
    {
      id: "mixed", name: "混合", blurb: "认识的和不认识的都有",
      tags: [tag, noTag, tag], rows: [[block, noBlock], [block]], line: [segment, noSegment, segment], rightAlign: [block, noBlock, block],
      set: { [key]: value, [noKey]: 1, [noChoice]: "x", ...Object.fromEntries(forbidden.map((entry) => [entry, []])) }
    },
    { id: "mixed", name: "同名", blurb: "和前面那套是同一个 id" },
    { id: "nameless", name: " ", blurb: "" },
    { name: "没有 id", blurb: "没有 id" },
    { id: "plain-and-more", name: "默认", blurb: "插件默认", plain: true, tags: [tag], rows: [[block]], line: [segment], rightAlign: [block], set: { [key]: value } },
    { id: "survivor", name: "留下", blurb: "什么问题都没有", tags: [tag], rows: [[block]], line: [segment], set: { [key]: value } }
  ];
  const made = attempt(inv, "building a catalog with made-up styles", () => buildCatalog(structuredClone(schema), OVERLAY, list));
  if (!made) return;
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(made)), made)) fail(inv, "made-up styles: the catalog does not survive JSON unchanged");
  for (const problem of styleProblems(made, schema)) fail(inv, `made-up styles: ${problem}`);
  const ids = made.styles.map((style) => style.id);
  if (!same(ids, ["mixed", "plain-and-more", "survivor"])) fail(inv, `made-up styles: the catalog keeps ${json(ids)}`);
  const mixed = made.styles.find((style) => style.id === "mixed");
  const left = { tags: [tag], rows: [[block]], line: [segment], rightAlign: [block], set: { [key]: value } };
  if (mixed && !Object.entries(left).every(([field, kept]) => isDeepStrictEqual(mixed[field], kept))) fail(inv, `made-up styles: what is left of the mixed style is ${json(mixed)}`);
  const notes = made.notes.filter((note) => note.kind === "stale-style");
  const about = (id, text) => notes.filter((note) => note.id === id && (text === undefined || note.detail.includes(text)));
  for (const thing of [...unknown, ...forbidden]) if (about("mixed", thing).length === 0) fail(inv, `made-up styles: no note says the mixed style names ${thing}`);
  if (about("mixed", tag).length < 1 || about("mixed", block).length < 2 || about("mixed", segment).length < 1) fail(inv, "made-up styles: not every entry listed twice is noted");
  if (about("mixed").length < unknown.length + forbidden.length + 6) fail(inv, `made-up styles: the mixed style and the one that repeats its id have only ${about("mixed").length} notes`);
  if (about("plain-and-more").length < 5) fail(inv, `made-up styles: the plain style with more in it has only ${about("plain-and-more").length} notes`);
  if (about("nameless").length < 1 || notes.filter((note) => note.id === undefined).length < 1) fail(inv, "made-up styles: the styles without usable words or id are not both noted");
  // The styles list adds notes of its own kind and changes no other note.
  const others = (list) => list.filter((note) => note.kind !== "stale-style");
  if (!isDeepStrictEqual(others(made.notes), others(catalog.notes))) fail(inv, `made-up styles: the notes of other kinds are ${json(others(made.notes))} instead of ${json(others(catalog.notes))}`);

  const model = attempt(inv, "made-up styles: building the model", () => createModel({ base: ctx.base, allKeys: ctx.allKeys, catalog: made, check: ctx.check, rawConfig: ctx.raw, merge: ctx.merge }));
  if (model) {
    const madeCtx = { ...ctx, catalog: made, model, name: `${ctx.name}, made-up styles`, as: () => inv };
    for (const style of made.styles) {
      const state = attempt(inv, `made-up styles: applying ${style.id}`, () => model.styled(style.id));
      if (state) checkState(madeCtx, state, `style ${style.id} applied`, VIEWS);
    }
  }
  for (const nothing of [[], null, "styles"]) {
    const none = attempt(inv, `building a catalog with ${json(nothing)} as its styles`, () => buildCatalog(structuredClone(schema), OVERLAY, nothing));
    if (!none) continue;
    if (!same(none.styles, [])) fail(inv, `${json(nothing)} as the styles gives the styles ${json(none.styles)}`);
    for (const problem of styleProblems(none, schema)) fail(inv, `${json(nothing)} as the styles: ${problem}`);
  }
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
console.log(`keys ${allKeys.length}, tags ${catalog.tags.length}, elements ${catalog.blocks.length}, first-line pieces ${catalog.segments.length}, styles ${catalog.styles?.length}, catalog notes (soft drift) ${catalog.notes.length}`);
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

  // 9j: the styles name only what this plugin has, what they named that it lacks is noted, and they still apply.
  for (const problem of styleProblems(fake, doctored.schema)) fail(INV.synthetic, `styles: ${problem}`);
  const fakeKeys = new Set(keys);
  const has = {
    tag: (id) => fake.tags.some((tag) => tag.id === id), block: (id) => fake.blocks.some((block) => block.id === id),
    segment: (id) => fake.segments.some((segment) => segment.id === id), key: (key) => key.startsWith("@") || fakeKeys.has(key)
  };
  for (const style of catalog.styles) {
    const named = [
      ...style.tags.filter((id) => !has.tag(id)), ...[...style.rows.flat(), ...style.rightAlign].filter((id) => !has.block(id)),
      ...style.line.filter((id) => !has.segment(id)), ...Object.keys(style.set).filter((key) => !has.key(key))
    ];
    for (const thing of named) {
      if (!fake.notes.some((note) => note.kind === "stale-style" && note.id === style.id && note.detail.includes(thing))) fail(INV.synthetic, `style ${style.id} names ${thing}, which the synthetic plugin lacks, and no note says so`);
    }
  }
  checkStyles(ctx, mulberry32(seed ^ 0x57e1e), false);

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

// ---------- 9. the ready-made styles ----------

for (const problem of styleProblems(catalog, schema)) fail(INV.styles, problem);
checkCleaning(contexts[0]);
for (const [index, ctx] of contexts.entries()) checkStyles(ctx, mulberry32(seed + 7919 * (index + 1)), index === 0);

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
