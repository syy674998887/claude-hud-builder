// The builder page. Runs claude-hud's own renderer in the browser, so the preview is the real thing.
// What it offers comes from the catalog: claude-hud's own list of options, with the hand-written overlay on top.
import * as hudConfig from "hud/config.ts";
import { setLanguage } from "hud/i18n/index.ts";
import { renderLines } from "hud/render/index.ts";
import { getUsageFromStdin, isContextUnreported } from "hud/stdin.ts";
import { ansiToHtml, escapeHtml, xterm256 } from "./ansi.js";
import { buildCatalog, holds } from "./catalog.js";
import {
  detectUiLang, EN, listWords, tBarChar, tBlock, tColorName, tColorRole, tGroup, tOption, tSegment, tSkin, tTag,
  UI, UI_LANGS
} from "./i18n.js";
import { createModel, getPath, sanitizeImport, setPath } from "./model.js";
import { makeDemo, renderHud, scenarioValues, simPatch } from "./sim.js";
import { DEFAULT_MODE, DEFAULT_SKIN, MODES, skins } from "./skins.js";

// configProblems is read through the namespace: an older claude-hud without it still loads the page.
const { checkValue, mergeConfig } = hudConfig;
const configProblems = typeof hudConfig.configProblems === "function" ? hudConfig.configProblems : null;
const boot = window.HUD_BUILDER;
const hud = { renderLines, mergeConfig, checkValue, setLanguage, getUsageFromStdin, isContextUnreported };
const catalog = buildCatalog(boot.schema);
// ?now=<ms> pins the page's clock, so a test can render the same instant in Node.
const searchParams = new URLSearchParams(location.search);
const pinned = Number(searchParams.get("now"));
const now = Number.isFinite(pinned) && pinned > 0 ? pinned : Date.now();
const demo = makeDemo(now);
// The work in progress. Builds of the page come and go (the hosted one daily), so it is read back through model.adopt.
const STORE = "claude-hud-builder-v1";
const DEFAULT_WIDTH = 140;
const MAX_WIDTH = Math.max(240, boot.columns || 240);
// A sanitized config.json the visitor imported. It stays in this browser.
const PASTED = "claude-hud-builder-config";
const PASTE_LIMIT = 64 * 1024; // claude-hud itself ignores a bigger config.json
// It also ignores one that nests deeper than this or uses one of these keys anywhere (readConfigFile in its config.ts).
const PASTE_DEPTH = 8;
const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);
// The element that draws the first line, which the board shows as a row of movable pieces.
const FIRST_LINE = catalog.blocks.find((block) => block.firstLine)?.id;
// Elements that print on their own last lines until they are given a place in a row.
const TAIL = catalog.blocks.filter((block) => block.tail).map((block) => block.id);
// Two layout facts the catalog has no words for, named here so that they degrade safely: if claude-hud drops the
// key, the custom text sits at the end of the first line and the board shows no file-list row.
const FIXED_AT_START = { key: "display.customLinePosition", is: "first" };
const FILE_LIST_KEY = "gitStatus.showFileStats";
// The page's own looks (页面风格) and colour mode (浅色 / 深色): independent dimensions that restyle the page chrome only.
const SKIN_BY_ID = new Map(skins.map((skin) => [skin.id, skin]));
const isSkin = (id) => SKIN_BY_ID.has(id);
const isMode = (mode) => MODES.includes(mode);
const darkMedia = matchMedia("(prefers-color-scheme: dark)");
const systemDefaultMode = () => (darkMedia.matches ? "dark" : DEFAULT_MODE);
const isLang = (lang) => UI_LANGS.includes(lang);

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const safeShape = (value, depth = 0) => depth <= PASTE_DEPTH && (Array.isArray(value)
  ? value.every((item) => safeShape(item, depth + 1))
  : !isObject(value) || Object.entries(value).every(([key, child]) => !UNSAFE_KEYS.has(key) && safeShape(child, depth + 1)));
const isHex = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const report = (where, error) => window.__errors.push(`${where}: ${error?.message ?? error}`);
const optionByKey = new Map([...catalog.tags.flatMap((tag) => tag.options), ...catalog.globals, ...catalog.unsorted].map((option) => [option.key, option]));
const acceptsOf = new Map(catalog.schema.map((entry) => [entry.key, entry.accepts]));
const schemaDescOf = new Map(catalog.schema.map((entry) => [entry.key, entry.description ?? ""]));

let pasted = readPasted();
let importStatus = null;
let base;
let model;
try {
  rebase();
} catch (error) {
  // A pasted config that breaks the plugin's own merge must not lock this browser out of the page.
  report("pasted config", error);
  pasted = null;
  forgetPasted();
  rebase();
}
let view;
let state = restore();
let lastLines = [];
let copyFeedback = null;

/**
 * The config "现在" stands for: what the visitor imported, else what the page was built with. The model also gets
 * the file as written, because claude-hud reads some keys only while others are unset (an old "layout" key, say).
 */
function rebase() {
  base = pasted ? mergeConfig(structuredClone(pasted)) : boot.base;
  model = createModel({ base, allKeys: boot.allKeys, catalog, check: checkValue, rawConfig: pasted ?? boot.rawConfig, merge: mergeConfig });
}
const onDefaults = () => boot.hosted && !pasted;
const lang = () => view.uiLang;
const t = () => UI[lang()] ?? UI.zh;
const baseWord = () => (onDefaults() ? t().baseDefault : t().baseCurrent);
const blockTitle = (id) => {
  const entry = catalog.blocks.find((block) => block.id === id);
  return entry ? tBlock(entry, lang()) : id;
};
const segmentTitle = (id) => {
  const entry = catalog.segments.find((segment) => segment.id === id);
  return entry ? tSegment(entry, lang()) : id;
};

// ---------- preview ----------

const SIM_DEFAULTS = scenarioValues(demo, null, now);
const SIM_FIELDS = [
  { id: "sim-ctx", key: "contextPct", label: "simContext", kind: "range", fmt: (v) => `${v}%` },
  { id: "sim-u5", key: "usage5h", label: "simUsage5h", kind: "range", fmt: (v) => `${v}%` },
  { id: "sim-u7", key: "usage7d", label: "simUsage7d", kind: "range", fmt: (v) => `${v}%` },
  { id: "sim-elapsed", key: "usage5hElapsed", label: "simElapsed", kind: "range", fmt: (v, ui) => ui.simElapsedVal(v) },
  { id: "sim-cache", key: "cacheHitPct", label: "simCacheHit", kind: "range", fmt: (v) => `${v}%` },
  { id: "sim-mem", key: "memoryPct", label: "simMemory", kind: "range", fmt: (v) => `${v}%` },
  { id: "sim-ahead", key: "ahead", label: "simAhead", kind: "range" },
  { id: "sim-behind", key: "behind", label: "simBehind", kind: "range" },
  { id: "sim-comp", key: "compactions", label: "simCompactions", kind: "range" },
  { id: "sim-agents", key: "agents", label: "simAgents", kind: "range" },
  { id: "sim-wf", key: "workflows", label: "simWorkflows", kind: "range" },
  { id: "sim-model", key: "modelName", label: "simModel", kind: "select" },
  { id: "sim-effort", key: "effort", label: "simEffort", kind: "select" },
  { id: "sim-branch", key: "branch", label: "simBranch", kind: "text" },
  { id: "sim-vcs", key: "vcs", label: "simVcs", kind: "select" },
  { id: "sim-worktree", key: "worktree", label: "simWorktree", kind: "check" },
  { id: "sim-dirty", key: "dirty", label: "simDirty", kind: "check" },
  { id: "sim-active", key: "active", label: "simActive", kind: "check" }
];
const SIM_BY_ID = new Map(SIM_FIELDS.map((field) => [field.id, field]));

function draw() {
  const preview = $("#preview");
  let lines;
  let shown;
  try {
    lines = renderHud(hud, model.raw(state), { demo, patch: simPatch(demo, view.sim, now), width: view.width, now });
    // Inside the try too: output the page cannot draw must not stop the rest of the page from updating.
    shown = lines.map((line) => `<span class="ln">${ansiToHtml(line)}</span>`).join("");
  } catch (error) {
    lastLines = [];
    report("preview", error);
    preview.innerHTML = `<span class="ln stage-empty">${escapeHtml(t().previewError(error?.message ?? error))}</span>`;
    return;
  }
  lastLines = lines;
  preview.innerHTML = lines.length > 0
    ? shown
    : `<span class="ln stage-empty">${escapeHtml(anythingOn() ? t().emptyPreviewNoMatch : t().emptyPreviewStart)}</span>`;
}
const anythingOn = () => catalog.tags.some((tag) => model.isOn(state, tag.id));

// ---------- chrome (static text translated for active language) ----------

function renderAboutHtml() {
  const info = boot.upstream;
  const commitHtml = info.commit ? `<a href="${escapeHtml(boot.upstreamRepo)}/commit/${escapeHtml(info.commit)}">${escapeHtml(info.commit.slice(0, 7))}</a>` : "";
  const day = info.date ? new Date(info.date).toISOString().slice(0, 10) : "";
  const builtAt = boot.builtAt.slice(0, 16).replace("T", " ");
  return t().aboutHtml({ version: escapeHtml(boot.version), commitHtml, day: escapeHtml(day), builtAt: escapeHtml(builtAt), repo: escapeHtml(boot.upstreamRepo) });
}

function paintChrome() {
  const ui = t();
  const uiLang = lang();
  document.documentElement.lang = ui.htmlLang;
  document.title = ui.pageTitle;
  $("#page-heading").textContent = ui.heading;
  $("#skin-label").textContent = ui.skinLabel;
  $("#ui-lang").setAttribute("aria-label", ui.langLabel);
  for (const button of $$("#ui-lang [data-lang]")) button.setAttribute("aria-pressed", String(button.dataset.lang === uiLang));
  for (const option of $$("#skin option")) {
    const skin = SKIN_BY_ID.get(option.value);
    if (skin) option.textContent = tSkin(skin, uiLang);
  }
  paintModeButton();
  $("#page-lede").textContent = ui.lede(boot.version);
  $("#stage").setAttribute("aria-label", ui.stageAria);
  const simOpen = !$("#sim-panel").hidden;
  $("#sim-toggle").textContent = simOpen ? ui.simToggleOpen : ui.simToggle;
  $("#sim-panel").setAttribute("aria-label", ui.simPanelAria);
  for (const field of SIM_FIELDS) $(`#${field.id}-label`).textContent = ui[field.label];
  $("#sim-width-label").textContent = ui.simWidth;
  $("#sim-reset").textContent = ui.simReset;
  $("#theme-label").textContent = ui.themeLabel;
  for (const button of $$("#term-theme [data-theme]")) {
    button.textContent = button.dataset.theme === "dark" ? ui.themeDark : ui.themeLight;
  }
  $("#start-current").textContent = ui.btnStartCurrent(Boolean(pasted), boot.hosted);
  $("#start-empty").textContent = ui.btnStartEmpty;
  $("#import-open").textContent = ui.btnImportOpen;
  const hostedNote = $("#hosted-note");
  if (hostedNote) {
    hostedNote.textContent = ui.hostedNote;
    hostedNote.hidden = Boolean(pasted);
  }
  $("#import").setAttribute("aria-label", ui.importAria);
  $("#import-title").textContent = ui.importTitle;
  $("#import-hint").textContent = ui.importHint;
  $("#import-pick").textContent = ui.importPickFile;
  $("#import-drop-hint").textContent = ui.importDropHint;
  $("#import-apply").textContent = ui.importApply;
  $("#import-clear").textContent = ui.importClear(boot.hosted);
  $("#import-clear").hidden = !pasted;
  $("#palette-title").textContent = ui.paletteTitle;
  $("#palette-hint").textContent = ui.paletteHint;
  $("#board-title").textContent = ui.boardTitle;
  $("#board-hint").textContent = ui.boardHint;
  $("#detail").setAttribute("aria-label", ui.detailAria);
  $("#detail-title").textContent = ui.detailTitle;
  $("#whole-title").textContent = ui.wholeTitle;
  $("#whole-hint").textContent = ui.wholeHint;
  $("#about").innerHTML = renderAboutHtml();
  $("#tray").setAttribute("aria-label", ui.trayAria);
  $("#tab-json").textContent = ui.tabJson;
  $("#tab-diff").textContent = ui.tabDiff;
  $("#json-path-hint").textContent = ui.jsonPathHint;
  $("#notes-label").textContent = ui.notesLabel;
  $("#download-json").textContent = ui.btnDownloadJson;
  renderImportStatus();
}

// ---------- palette ----------

function tagHtml(rawTag) {
  const tag = tTag(rawTag, lang());
  const on = model.isOn(state, tag.id);
  const id = escapeHtml(tag.id);
  return `<span class="tag${on ? " on" : ""}${view.selected === tag.id ? " sel" : ""}${tag.auto ? " auto" : ""}"><button type="button" class="tag-main" data-tag="${id}" aria-pressed="${on}" title="${escapeHtml(tag.desc ?? "")}">${escapeHtml(tag.title)}</button>${on ? `<button type="button" class="tag-x" data-remove="${id}" aria-label="${escapeHtml(t().removeTagAria(tag.title))}">×</button>` : ""}</span>`;
}

function paintPalette() {
  const uiLang = lang();
  const ui = t();
  $("#palette-body").innerHTML = catalog.groups.map((group) => {
    const tags = catalog.tags.filter((tag) => tag.group === group.id);
    const hint = group.id === "line1" ? `<p class="group-hint">${escapeHtml(ui.groupLine1Hint)}</p>` : "";
    return tags.length === 0 ? "" : `
<div class="tag-group">
<h3>${escapeHtml(tGroup(group, uiLang))}</h3>${hint}
<div class="tags">${tags.map(tagHtml).join("")}</div>
</div>`;
  }).join("");
}

// ---------- board ----------

const tagsIn = (predicate) => catalog.tags.filter((tag) => model.isOn(state, tag.id) && predicate(model.place(state, tag), tag));
const tagButton = (rawTag) => {
  const tag = tTag(rawTag, lang());
  return `<span role="button" tabindex="0" class="chip${view.selected === tag.id ? " sel" : ""}" data-tag="${escapeHtml(tag.id)}" aria-pressed="${view.selected === tag.id}">${escapeHtml(tag.title)}</span>`;
};
// A fixed piece (the custom text) is not dragged: its own position option puts it at the start or the end.
const fixedAtStart = (tag) => tag.options.some((option) => option.key === FIXED_AT_START.key) && holds(FIXED_AT_START, (key) => model.get(state, key));

function projectBlockHtml() {
  const ui = t();
  const uiLang = lang();
  const fixed = tagsIn((spot) => spot.fixed);
  const fixedChip = (rawTag) => {
    const tag = tTag(rawTag, uiLang);
    return `<span class="piece fixed" title="${escapeHtml(ui.fixedPieceTitle(tag.title))}">${tagButton(rawTag)}</span>`;
  };
  const pieces = model.activeSegments(state).map((segmentId) => {
    const members = tagsIn((spot) => spot.segment === segmentId);
    return `<span class="piece" draggable="true" data-seg="${escapeHtml(segmentId)}" aria-label="${escapeHtml(ui.boardDraggableAria(segmentTitle(segmentId)))}"><span class="grip" aria-hidden="true">⋮⋮</span>${members.map(tagButton).join("")}</span>`;
  }).join("");
  return `${fixed.filter(fixedAtStart).map(fixedChip).join("")}${pieces}${fixed.filter((tag) => !fixedAtStart(tag)).map(fixedChip).join("")}`;
}

function blockHtml(blockId) {
  const ui = t();
  if (blockId === FIRST_LINE) {
    return `<div class="block block-line1" draggable="true" data-block="${escapeHtml(FIRST_LINE)}" aria-label="${escapeHtml(ui.boardLine1DragAria)}"><span class="grip" aria-hidden="true">⋮⋮</span><span class="block-label">${escapeHtml(ui.boardMainBadge)}</span><span class="pieces">${projectBlockHtml()}</span></div>`;
  }
  const members = tagsIn((spot) => spot.block === blockId);
  const right = state.rightAlign.includes(blockId)
    ? `<span class="pin" title="${escapeHtml(ui.rightAlignTitle)}">${escapeHtml(ui.rightAlignBadge)}</span>`
    : "";
  return `<div class="block" draggable="true" data-block="${escapeHtml(blockId)}" aria-label="${escapeHtml(ui.boardDraggableAria(blockTitle(blockId)))}"><span class="grip" aria-hidden="true">⋮⋮</span>${members.map(tagButton).join("")}${right}</div>`;
}

function paintBoard() {
  const board = $("#board-body");
  const ui = t();
  const uiLang = lang();
  if (!model.expanded(state)) {
    const pieces = projectBlockHtml();
    board.innerHTML = `<p class="hint">${escapeHtml(ui.compactBoardHint)}</p>
<div class="rows"><div class="row"><div class="row-meta"><span class="row-n">${escapeHtml(ui.boardRow1)}</span></div><div class="row-cells"><div class="block block-line1"><span class="pieces">${pieces || `<span class="none">${escapeHtml(ui.boardEmptyLine1)}</span>`}</span></div></div></div></div>`;
    return;
  }
  const rows = model.visibleRows(state);
  const tail = model.tail(state);
  if (rows.length === 0 && tail.length === 0) {
    board.innerHTML = `<p class="none">${escapeHtml(ui.boardEmpty)}</p>`;
    return;
  }
  const gap = (attr) => `<div class="gap" ${attr} aria-hidden="true"></div>`;
  const rowsHtml = rows.map((row, index) => `${gap(`data-gap-before="${escapeHtml(row[0])}"`)}
<div class="row" data-row-last="${escapeHtml(row.at(-1))}"><div class="row-meta"><span class="row-n">${escapeHtml(ui.boardRowN(index + 1))}</span><span class="row-move"><button type="button" class="row-btn" data-move-row="${index}" data-dir="-1" aria-label="${escapeHtml(ui.rowMoveUp(index + 1))}" ${index === 0 ? "disabled" : ""}>↑</button><button type="button" class="row-btn" data-move-row="${index}" data-dir="1" aria-label="${escapeHtml(ui.rowMoveDown(index + 1))}" ${index === rows.length - 1 ? "disabled" : ""}>↓</button></span></div><div class="row-cells">${row.map(blockHtml).join("")}</div></div>`).join("");
  const fileListTag = catalog.owner[FILE_LIST_KEY]?.tag;
  const filesRow = fileListTag !== undefined && model.isOn(state, fileListTag) && model.get(state, FILE_LIST_KEY) === true
    ? `<div class="row row-fixed"><div class="row-meta"><span class="row-n">${escapeHtml(ui.boardFixed)}</span></div><div class="row-cells"><span class="fixed-note">${escapeHtml(ui.boardFilesNote)}</span></div></div>`
    : "";
  const tailNote = tail.length > 0
    ? ui.boardTailNoteHas(tail.length)
    : ui.boardTailNoteEmpty(listWords(TAIL.map(blockTitle), uiLang));
  const tailRow = `<div class="row row-tail" data-tail="1"><div class="row-meta"><span class="row-n">${escapeHtml(ui.boardTail)}</span></div><div class="row-cells">${tail.map(blockHtml).join("")}<span class="fixed-note">${escapeHtml(tailNote)}</span></div></div>`;
  const showTail = tail.length > 0 || TAIL.some((id) => model.activeBlocks(state).has(id));
  board.innerHTML = `<div class="rows">${rowsHtml}${rows.length > 0 ? gap('data-gap-end="1"') : ""}${filesRow}${showTail ? tailRow : ""}</div>`;
}

// ---------- controls shared by the detail panel and the whole-HUD section ----------

const TERM_COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "gray", "bred", "bgreen", "byellow", "bblue", "bmagenta", "bcyan", "bwhite"];
/** A swatch colour for a HUD colour value: theme variables for names, so the swatch follows the terminal theme. */
function cssColor(value) {
  if (typeof value === "number") return xterm256(value);
  if (isHex(value)) return value;
  const name = String(value).replace(/^bright(.)/, (all, first) => `b${first}`).toLowerCase();
  return TERM_COLORS.includes(name) ? `var(--t-${name})` : "var(--t-fg)";
}
const fieldId = (key) => `opt-${key.replace(/[^a-zA-Z0-9]/g, "-")}`;
const attr = (value) => escapeHtml(value ?? "");
const nowMark = (choice, current) => (current !== undefined && same(choice, current) ? `<i class="now">${escapeHtml(baseWord())}</i>` : "");
// Wording the overlay doesn't give falls back to the key and to claude-hud's own English description.
const titleHtml = (entry) => (entry.title === entry.key ? `<code class="key">${escapeHtml(entry.key)}</code>` : escapeHtml(entry.title));
const english = (entry) => (entry.source ? entry.source === "upstream" : entry.title === entry.key);
const descLang = (entry) => (lang() === "zh" && english(entry) ? ' lang="en"' : "");
const problemSlot = '<p class="problem" hidden></p>';

function swatchesHtml(key, label) {
  const ui = t();
  const uiLang = lang();
  const value = model.get(state, key);
  const current = getPath(base, key);
  const choices = [...catalog.namedColors, ...catalog.numberedColors]
    .filter(([choice]) => checkValue(key, choice) === null)
    .map(([choice, name]) => [choice, tColorName(choice, name, uiLang)]);
  // A value from the config that no swatch shows still gets one, so "现在" and the selection stay visible.
  for (const extra of [current, value]) {
    if (extra !== undefined && !isHex(extra) && (typeof extra !== "number" || extra === current) && !choices.some(([choice]) => same(choice, extra))) {
      choices.push([extra, String(extra)]);
    }
  }
  const hasSwatch = choices.some(([choice]) => same(choice, value));
  const customHex = isHex(value);
  const customNum = typeof value === "number" && !hasSwatch;
  const customText = customHex || customNum ? String(value) : "";
  const pickerVal = (customHex ? value : isHex(current) ? current : "#7aa2f7").toLowerCase();
  return `<div class="swatches">${choices.map(([choice, name]) =>
    `<button type="button" class="sw" data-key="${attr(key)}" data-value="${attr(JSON.stringify(choice))}" aria-pressed="${same(choice, value)}" title="${attr(String(choice))}"><i style="background:${attr(cssColor(choice))};opacity:${choice === "dim" ? 0.55 : 1}"></i>${escapeHtml(name)}${nowMark(choice, current)}</button>`).join("")}<label class="sw sw-hex${customHex ? " on" : ""}">${escapeHtml(ui.colorCustom)}${isHex(current) ? `<i class="now">${escapeHtml(baseWord())}</i>` : ""}<input type="color" data-key="${attr(key)}" data-kind="color" value="${attr(pickerVal)}" aria-label="${attr(ui.colorCustomAria(label))}"></label><input type="text" class="sw-hex-text${customNum ? " on" : ""}" data-key="${attr(key)}" data-kind="color-text" value="${attr(customText)}" placeholder="${attr(ui.colorCodePlaceholder)}" aria-label="${attr(ui.colorCodeAria(label))}" autocomplete="off" spellcheck="false"></div>`;
}

function charsHtml(key, label, presets) {
  const ui = t();
  const value = model.get(state, key);
  const current = getPath(base, key);
  const choices = [...new Set([current, ...presets, value])].filter((char) => typeof char === "string" && checkValue(key, char) === null);
  return `<div class="swatches">${choices.map((char) =>
    `<button type="button" class="sw sw-char" data-key="${attr(key)}" data-value="${attr(JSON.stringify(char))}" aria-pressed="${same(char, value)}">${escapeHtml(char.repeat(4))}${nowMark(char, current)}</button>`).join("")}<label class="sw sw-own">${escapeHtml(ui.colorCustom)}<input type="text" data-key="${attr(key)}" data-kind="char" size="2" autocomplete="off" aria-label="${attr(ui.charCustomAria(label))}"></label></div>`;
}

function controlHtml(rawOption) {
  const ui = t();
  const option = tOption(rawOption, lang(), schemaDescOf.get(rawOption.key));
  const key = option.key;
  const value = model.get(state, key);
  const current = key.startsWith("@") ? undefined : getPath(base, key);
  const id = fieldId(key);
  const unit = option.unit ? `<span class="unit">${escapeHtml(option.unit)}</span>` : "";
  const numberField = (number) => `<input type="number" id="${id}" data-key="${attr(key)}" data-kind="number" min="${attr(option.min)}" max="${attr(option.max)}" step="${option.integer ? "1" : "any"}" value="${attr(number)}">`;
  let control;
  let field = true;
  if (option.type === "enum") {
    field = false;
    // A value the overlay hides (an alias, say) still shows while the config uses it.
    const choices = [...option.choices];
    for (const extra of [current, value]) {
      if (extra !== undefined && !choices.some(([choice]) => same(choice, extra))) choices.push([extra, String(extra)]);
    }
    control = `<div class="choices" role="group" aria-label="${attr(option.title)}">${choices.map(([choice, label]) =>
      `<button type="button" class="choice" data-key="${attr(key)}" data-value="${attr(JSON.stringify(choice))}" aria-pressed="${same(choice, value)}">${escapeHtml(label)}${nowMark(choice, current)}</button>`).join("")}</div>`;
  } else if (option.type === "number") {
    control = `<span class="field">${numberField(value)}${unit}</span>`;
  } else if (option.type === "optionalNumber") {
    const enabled = value !== null && value !== undefined;
    control = `<span class="field"><label class="check"><input type="checkbox" data-key="${attr(key)}" data-kind="optional-toggle" data-fallback="${attr(option.fallback)}" ${enabled ? "checked" : ""}>${escapeHtml(ui.optEnable)}</label>${enabled ? `${numberField(value)}${unit}` : ""}</span>`;
  } else if (option.type === "text") {
    control = `<input type="text" id="${id}" data-key="${attr(key)}" data-kind="text"${option.maxLength ? ` maxlength="${attr(option.maxLength)}"` : ""} value="${attr(value)}" placeholder="${attr(option.placeholder)}">`;
  } else if (option.type === "list") {
    control = `<input type="text" id="${id}" data-key="${attr(key)}" data-kind="list" value="${attr((Array.isArray(value) ? value : []).join(", "))}" placeholder="${attr(option.placeholder)}">`;
  } else if (option.type === "color") {
    field = false;
    control = swatchesHtml(key, option.title);
  } else if (option.type === "char") {
    field = false;
    control = charsHtml(key, option.title, option.choices ?? []);
  } else if (option.type === "path") {
    field = false;
    const valHtml = value ? `<code>${escapeHtml(value)}</code>` : "";
    control = `<p class="path-note">${ui.pathNote(escapeHtml(baseWord()), valHtml)}</p>`;
  } else {
    // Anything the catalog has no control for is edited as raw JSON and checked the way claude-hud checks it.
    const text = value === undefined ? "" : JSON.stringify(value);
    control = `<textarea id="${id}" data-key="${attr(key)}" data-kind="json" rows="${Math.min(4, Math.max(1, Math.ceil(text.length / 56)))}" spellcheck="false" autocomplete="off">${escapeHtml(text)}</textarea><span class="json-hint">${ui.jsonHint(escapeHtml(acceptsOf.get(key) ?? ""))}</span>`;
  }
  const desc = option.desc ? `<p class="option-desc"${descLang(rawOption)}>${escapeHtml(option.desc)}</p>` : "";
  return `<div class="option"><label class="option-title"${field ? ` for="${id}"` : ""}>${titleHtml(option)}</label>${control}${problemSlot}${desc}</div>`;
}
const visibleOptions = (options) => options.filter((option) => !option.when || holds(option.when, (key) => model.get(state, key)));

// ---------- detail panel ----------

function positionHtml(tag) {
  const ui = t();
  const spot = model.place(state, tag);
  if (spot.fixed) return "";
  if (spot.segment) {
    const order = model.activeSegments(state);
    const at = order.indexOf(spot.segment);
    if (order.length < 2) return "";
    return `<div class="option"><span class="option-title">${escapeHtml(ui.posLine1Title)}</span><div class="choices">
<button type="button" class="choice" data-move-seg="left" ${at === 0 ? "disabled" : ""}>${escapeHtml(ui.posMoveLeft)}</button>
<button type="button" class="choice" data-move-seg="right" ${at === order.length - 1 ? "disabled" : ""}>${escapeHtml(ui.posMoveRight)}</button></div>
<p class="option-desc">${escapeHtml(ui.posDragHint)}</p></div>`;
  }
  if (!model.expanded(state)) return "";
  const rows = model.visibleRows(state);
  const rowIndex = rows.findIndex((row) => row.includes(spot.block));
  if (rowIndex < 0) return `<div class="option"><span class="option-title">${escapeHtml(ui.posTitle)}</span><p class="option-desc">${escapeHtml(ui.posTailDesc)}</p></div>`;
  const row = rows[rowIndex];
  const colIndex = row.indexOf(spot.block);
  const alone = row.length === 1;
  const canPin = colIndex > 0;
  const horizontal = alone ? "" : `
<button type="button" class="choice" data-move-block="left" ${colIndex === 0 ? "disabled" : ""}>${escapeHtml(ui.posMoveLeft)}</button>
<button type="button" class="choice" data-move-block="right" ${colIndex === row.length - 1 ? "disabled" : ""}>${escapeHtml(ui.posMoveRight)}</button>`;
  return `<div class="option"><span class="option-title">${escapeHtml(ui.posTitle)}</span><div class="choices">${horizontal}
<button type="button" class="choice" data-move-block="up" ${rowIndex === 0 && alone ? "disabled" : ""}>${escapeHtml(ui.posUp)}</button>
<button type="button" class="choice" data-move-block="down" ${rowIndex === rows.length - 1 && alone ? "disabled" : ""}>${escapeHtml(ui.posDown)}</button>
<button type="button" class="choice" data-move-block="join" ${rowIndex === 0 ? "disabled" : ""}>${escapeHtml(ui.posJoin)}</button>
<button type="button" class="choice" data-move-block="split" ${alone ? "disabled" : ""}>${escapeHtml(ui.posSplit)}</button>
${canPin ? `<button type="button" class="choice" data-move-block="pin" aria-pressed="${state.rightAlign.includes(spot.block)}">${escapeHtml(ui.posPinRight)}</button>` : ""}</div>
<p class="option-desc">${escapeHtml(ui.posBlockHint)}</p></div>`;
}

function paintDetail() {
  const ui = t();
  const panel = $("#detail-body");
  const rawTag = view.selected ? model.tagById.get(view.selected) : null;
  if (!rawTag || !model.isOn(state, rawTag.id)) {
    panel.innerHTML = `<p class="none">${escapeHtml(ui.detailEmpty)}</p>`;
    return;
  }
  const tag = tTag(rawTag, lang());
  panel.innerHTML = `<div class="detail-head"><h3>${escapeHtml(tag.title)}</h3><button type="button" class="link" data-remove="${escapeHtml(tag.id)}">${escapeHtml(ui.detailRemove)}</button></div>
${tag.desc ? `<p class="detail-desc"${lang() === "zh" && tag.auto ? ' lang="en"' : ""}>${escapeHtml(tag.desc)}</p>` : ""}
${visibleOptions(tag.options).map(controlHtml).join("")}
${positionHtml(rawTag)}`;
}

// ---------- whole-HUD settings ----------

function paintWhole() {
  const ui = t();
  const uiLang = lang();
  const globals = visibleOptions(catalog.globals).map(controlHtml).join("");
  const roles = catalog.colorRoles.map((rawRole) => {
    const role = tColorRole(rawRole, uiLang, schemaDescOf.get(rawRole.key));
    return `<div class="role"><div class="role-name">${titleHtml(role)}${role.desc ? `<span${descLang(rawRole)}>${escapeHtml(role.desc)}</span>` : ""}</div>
${swatchesHtml(role.key, role.title)}${problemSlot}</div>`;
  }).join("");
  const bars = catalog.barChars.map((rawBar) => {
    const bar = tBarChar(rawBar, uiLang);
    return `<div class="role"><div class="role-name">${titleHtml(bar)}</div>
${charsHtml(bar.key, bar.title, bar.choices ?? [])}${problemSlot}</div>`;
  }).join("");
  const colours = roles || bars ? `<h3 class="sub">${escapeHtml(ui.colorsTitle)}</h3>
<p class="hint">${escapeHtml(ui.colorsHint)}</p>
${roles ? `<div class="color-roles">${roles}</div>` : ""}${bars ? `<div class="bar-roles">${bars}</div>` : ""}` : "";
  const unsorted = catalog.unsorted.length > 0 ? `<h3 class="sub">${escapeHtml(ui.unsortedTitle)}</h3>
<p class="hint">${escapeHtml(ui.unsortedHint)}</p>
<div class="unsorted" id="unsorted-body">${visibleOptions(catalog.unsorted).map(controlHtml).join("")}</div>` : "";
  const files = catalog.fileKeys.map((key) => `<code>${escapeHtml(key)}</code>`);
  const filesHint = files.length > 0
    ? `<p class="hint files">${ui.filesHint(files.length, listWords(files, uiLang, " "))}</p>`
    : "";
  $("#whole-body").innerHTML = `<div class="whole-globals">${globals}</div>
${colours}
${unsorted}
${filesHint}`;
}

// ---------- tray ----------

function changes() {
  return model.diff(state).map(([key, value]) => ({ key, value, problem: checkValue(key, value) }));
}
const lineOf = (entry) => `${entry.key}=${JSON.stringify(entry.value)}`;

function jsonFromEntries(entries) {
  const config = {};
  for (const [key, value] of entries) setPath(config, key, value);
  return JSON.stringify(config, null, 2);
}

function exportJson() {
  return jsonFromEntries(model.minimalEntries(state));
}

function exportText() {
  const ui = t();
  const list = changes().filter((entry) => !entry.problem);
  const lines = [ui.exportDiffHeader(list.length, onDefaults()), ...list.map(lineOf)];
  if (view.notes.trim()) lines.push(ui.exportNotes(view.notes.trim()));
  return lines.join("\n");
}

function paintTray() {
  const ui = t();
  const list = changes();
  const minEntries = model.minimalEntries(state);
  const built = anythingOn();
  const tab = view.trayTab === "diff" ? "diff" : "json";

  $("#tab-json").setAttribute("aria-selected", String(tab === "json"));
  $("#tab-diff").setAttribute("aria-selected", String(tab === "diff"));
  $("#tray-view-json").hidden = tab !== "json";
  $("#tray-view-diff").hidden = tab !== "diff";

  $("#json-out").textContent = jsonFromEntries(minEntries);

  const picks = list.length === 0
    ? `<li class="none">${escapeHtml(ui.diffEmpty(onDefaults()))}</li>`
    : list.map((entry) => `<li><code>${escapeHtml(lineOf(entry))}</code>${entry.problem ? `<span class="bad">${escapeHtml(entry.problem)}</span>` : ""}</li>`).join("");
  $("#picks").innerHTML = picks;

  $("#tray-label").innerHTML = !built
    ? escapeHtml(ui.trayEmpty)
    : tab === "json"
      ? ui.trayJsonLabel(minEntries.length)
      : ui.trayDiffLabel(list.length, onDefaults());

  $("#copy").disabled = !built;
  $("#download-json").disabled = !built;
  if (!copyFeedback) {
    $("#copy").textContent = tab === "json" ? ui.btnCopyJson : ui.btnCopyDiff;
  }
}

// ---------- importing a config.json ----------

function readPasted() {
  try {
    const saved = JSON.parse(localStorage.getItem(PASTED) || "null");
    if (!isObject(saved) || !safeShape(saved)) return null;
    const checked = sanitizeImport(saved, { allKeys: boot.allKeys, fileKeys: catalog.fileKeys });
    return checked.ok ? checked.clean : null;
  } catch {
    return null;
  }
}
const problemsOf = (raw) => (configProblems ? configProblems(raw) : []);

function importStatusText({ kind, unknownCount = 0, strippedFilePaths = false, problems = [] }) {
  const ui = t();
  if (Object.hasOwn(ui.importErr, kind)) {
    const err = ui.importErr[kind];
    return ui.importNoChange(typeof err === "function" ? err(unknownCount) : err);
  }
  const extra = ui.importExtra(unknownCount, strippedFilePaths);
  if (kind === "ok") return problems.length > 0 ? ui.importOkProblems(extra) : ui.importOk(extra);
  if (kind === "restored") return problems.length > 0 ? ui.importRestoredProblems : ui.importRestored;
  return kind === "cleared" ? ui.importCleared(boot.hosted) : "";
}

function renderImportStatus() {
  const status = $("#import-status");
  if (!importStatus) {
    status.classList.remove("bad");
    status.innerHTML = "";
    return;
  }
  const { problems = [], bad = false } = importStatus;
  status.classList.toggle("bad", bad);
  status.innerHTML = `<p>${escapeHtml(importStatusText(importStatus))}</p>${problems.length > 0 ? `<ul>${problems.map((problem) => `<li><code lang="en">${escapeHtml(problem)}</code></li>`).join("")}</ul>` : ""}`;
}

/** Validates, sanitizes, and applies a config.json as the page's baseline. Nothing changes unless ok. */
function importConfig(text) {
  const refuse = (kind, { problems = [], unknownCount = 0 } = {}) => {
    importStatus = { kind, problems, unknownCount, bad: true };
    renderImportStatus();
    return { ok: false, problems: [importStatusText(importStatus), ...problems] };
  };
  if (String(text).trim() === "") return refuse("empty");
  if (new TextEncoder().encode(text).length > PASTE_LIMIT) return refuse("tooLarge");
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return refuse("json", { problems: [error.message] });
  }
  if (!isObject(raw)) return refuse("notObject");
  if (!safeShape(raw)) return refuse("unsafe");
  const checked = sanitizeImport(raw, { allKeys: boot.allKeys, fileKeys: catalog.fileKeys });
  if (!checked.ok) return refuse("notHud", { unknownCount: checked.unknownCount });
  const previous = pasted;
  pasted = checked.clean;
  try {
    rebase();
  } catch (error) {
    pasted = previous;
    rebase();
    report("pasted config", error);
    return refuse("merge", { problems: [error.message] });
  }
  state = model.fromCurrent();
  view.selected = null;
  try {
    localStorage.setItem(PASTED, JSON.stringify(checked.clean));
  } catch {
    // Without storage the import lasts until the page is closed.
  }
  $("#import-text").value = JSON.stringify(checked.clean, null, 2);
  const problems = problemsOf(checked.clean);
  importStatus = {
    kind: "ok",
    unknownCount: checked.unknownCount,
    strippedFilePaths: checked.strippedFilePaths,
    problems,
    bad: false
  };
  paint();
  return {
    ok: true,
    problems,
    recognizedCount: checked.recognizedCount,
    unknownCount: checked.unknownCount,
    strippedFilePaths: checked.strippedFilePaths
  };
}

async function importFile(file) {
  if (!file) return;
  if (file.size > PASTE_LIMIT) {
    importStatus = { kind: "tooLarge", bad: true };
    renderImportStatus();
    return;
  }
  const text = await file.text();
  $("#import-text").value = text;
  importConfig(text);
}

function forgetPasted() {
  try {
    localStorage.removeItem(PASTED);
  } catch {
    // Nothing was stored.
  }
}

function clearImport() {
  pasted = null;
  rebase();
  state = model.fromCurrent();
  view.selected = null;
  forgetPasted();
  $("#import-text").value = "";
  importStatus = { kind: "cleared", bad: false };
  paint();
}

// ---------- everything together ----------

function syncSimControls(v) {
  const ui = t();
  const active = document.activeElement;
  for (const field of SIM_FIELDS) {
    const el = $(`#${field.id}`);
    const val = v[field.key];
    if (field.kind === "check") el.checked = val;
    else if (field.kind !== "text" || active !== el) el.value = String(val);
    if (field.kind === "range") $(`#${field.id}-val`).textContent = field.fmt ? field.fmt(val, ui) : String(val);
  }
  $("#sim-width").value = String(view.width);
  $("#sim-width-val").textContent = ui.simWidthVal(view.width, !boot.hosted && view.width === boot.columns);
  $("#sim-reset").disabled = view.sim === null && view.width === DEFAULT_WIDTH;
}

function paint({ detail = true, whole = true, chrome = true } = {}) {
  if (chrome) paintChrome();
  draw();
  paintPalette();
  paintBoard();
  if (detail) paintDetail();
  if (whole) paintWhole();
  paintTray();
  const simValues = scenarioValues(demo, view.sim, now);
  $("#scenario-note").textContent = t().simSummary(simValues);
  for (const button of $$("#term-theme button")) button.setAttribute("aria-pressed", String(button.dataset.theme === view.theme));
  document.body.dataset.term = view.theme;
  syncSimControls(simValues);
  stageHeight();
  save();
}
// The detail panel sticks just below the HUD, and scrolling keeps what it brings into view clear of it; the HUD's
// height changes with what is on it and with the window.
function stageHeight() {
  document.documentElement.style.setProperty("--stage-h", `${$("#stage").offsetHeight}px`);
}

// The HUD exactly as it is configured, as save() would write it, and the model that read it.
let untouched = { model: null, json: null };
function save() {
  if (untouched.model !== model) {
    untouched = { model, json: null };
    try {
      untouched.json = JSON.stringify(model.fromCurrent());
    } catch {
      // restore() reports this error on the next visit; until then every HUD is saved as it is.
    }
  }
  try {
    // A HUD nobody touched is not kept: the next visit then starts from the config as it is by then.
    localStorage.setItem(STORE, JSON.stringify({ state: JSON.stringify(state) === untouched.json ? null : state, view }));
  } catch {
    // Storage can be unavailable for local files; the page still works.
  }
}

/** The saved work, made valid for this build of the page whatever build saved it. */
function restore() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORE) || "null");
  } catch {
    // Unreadable storage counts as nothing saved.
  }
  view = viewFrom(isObject(saved) ? saved.view : null);
  if (isObject(saved) && isObject(saved.state)) return adopt(saved.state);
  try {
    return model.fromCurrent();
  } catch (error) {
    report("model.fromCurrent", error);
    return model.empty();
  }
}
function adopt(saved) {
  try {
    return model.adopt(saved ?? null);
  } catch (error) {
    report("model.adopt", error);
    return model.empty();
  }
}
function viewFrom(saved) {
  const urlLang = searchParams.get("lang");
  const defaultLang = isLang(urlLang) ? urlLang : detectUiLang();
  const fresh = {
    width: DEFAULT_WIDTH,
    theme: "dark",
    selected: null,
    notes: "",
    skin: null,
    mode: null,
    sim: null,
    uiLang: defaultLang,
    trayTab: "json"
  };
  if (!isObject(saved)) return fresh;
  const validWidth = typeof saved.width === "number" && Number.isFinite(saved.width) && saved.width >= 50 && saved.width <= MAX_WIDTH;
  return {
    width: validWidth ? Math.round(saved.width) : fresh.width,
    theme: saved.theme === "light" ? "light" : "dark",
    selected: typeof saved.selected === "string" && model.tagById.has(saved.selected) ? saved.selected : null,
    notes: typeof saved.notes === "string" ? saved.notes : "",
    skin: isSkin(saved.skin) ? saved.skin : null,
    mode: isMode(saved.mode) ? saved.mode : null,
    sim: isObject(saved.sim) && Object.keys(saved.sim).length > 0 ? saved.sim : null,
    uiLang: isLang(urlLang) ? urlLang : (isLang(saved.uiLang) ? saved.uiLang : defaultLang),
    trayTab: saved.trayTab === "diff" ? "diff" : "json"
  };
}

function select(tagId) {
  view.selected = tagId;
}
function addTag(tagId) {
  const tag = model.tagById.get(tagId);
  const wasOn = model.isOn(state, tagId);
  model.addTag(state, tagId);
  const enDefault = lang() === "en" ? EN.tags[tagId]?.defaultText : undefined;
  if (!wasOn && enDefault && tag?.textKey && model.get(state, tag.textKey) === tag.defaultText) {
    trySet(tag.textKey, enDefault);
  }
  select(tagId);
}
function removeTag(tagId) {
  model.removeTag(state, tagId);
  if (view.selected === tagId) view.selected = null;
}

/** Sets an option unless claude-hud would refuse or change the value; returns the problem, if any. */
function trySet(key, value) {
  const problem = key.startsWith("@") ? null : checkValue(key, value);
  if (!problem) model.setOption(state, key, value);
  return problem;
}
function showProblem(field, text) {
  const slot = field.closest(".option, .role")?.querySelector(".problem");
  if (!slot) return;
  slot.hidden = !text;
  slot.textContent = text ?? "";
}
const hasProblem = (field) => field.closest(".option, .role")?.querySelector(".problem")?.hidden === false;

// ---------- events: tags and options ----------

document.addEventListener("click", (event) => {
  const remove = event.target.closest("[data-remove]");
  if (remove) {
    removeTag(remove.dataset.remove);
    paint({ chrome: false });
    return;
  }
  const tagButton = event.target.closest("[data-tag]");
  if (tagButton) {
    const id = tagButton.dataset.tag;
    if (model.isOn(state, id)) select(id);
    else addTag(id);
    paint({ chrome: false });
    return;
  }
  const choice = event.target.closest("[data-key][data-value]");
  if (choice) {
    trySet(choice.dataset.key, JSON.parse(choice.dataset.value));
    paint({ chrome: false });
    return;
  }
  const moveRow = event.target.closest("[data-move-row]");
  if (moveRow) {
    model.moveRow(state, Number(moveRow.dataset.moveRow), Number(moveRow.dataset.dir));
    paint({ chrome: false });
    return;
  }
  const moveSeg = event.target.closest("[data-move-seg]");
  if (moveSeg && view.selected) {
    const segmentId = model.place(state, model.tagById.get(view.selected)).segment;
    const order = model.activeSegments(state);
    const at = order.indexOf(segmentId);
    if (moveSeg.dataset.moveSeg === "left" && at > 0) model.moveSegment(state, segmentId, order[at - 1]);
    if (moveSeg.dataset.moveSeg === "right" && at < order.length - 1) model.moveSegment(state, segmentId, order[at + 2] ?? null);
    paint({ chrome: false });
    return;
  }
  const moveBlock = event.target.closest("[data-move-block]");
  if (moveBlock && view.selected) {
    const blockId = model.place(state, model.tagById.get(view.selected)).block;
    const rows = model.visibleRows(state);
    const rowIndex = rows.findIndex((row) => row.includes(blockId));
    const row = rows[rowIndex];
    const colIndex = row.indexOf(blockId);
    const action = moveBlock.dataset.moveBlock;
    if (action === "left" && colIndex > 0) model.moveBlock(state, blockId, { before: row[colIndex - 1] });
    else if (action === "right" && colIndex < row.length - 1) model.moveBlock(state, blockId, { after: row[colIndex + 1] });
    else if (action === "pin") model.toggleRightAlign(state, blockId);
    else if (action === "split") model.moveBlock(state, blockId, { rowAfter: row.find((id) => id !== blockId) });
    else if (action === "join") model.moveBlock(state, blockId, { after: rows[rowIndex - 1].at(-1) });
    else if (action === "up") {
      if (row.length > 1) model.moveBlock(state, blockId, { rowBefore: row.find((id) => id !== blockId) });
      else if (rowIndex > 0) model.moveBlock(state, blockId, { rowBefore: rows[rowIndex - 1][0] });
    } else if (action === "down") {
      if (row.length > 1) model.moveBlock(state, blockId, { rowAfter: row.find((id) => id !== blockId) });
      else if (rowIndex < rows.length - 1) model.moveBlock(state, blockId, { rowAfter: rows[rowIndex + 1][0] });
    }
    paint({ chrome: false });
  }
});

document.addEventListener("keydown", (event) => {
  if ((event.key === "Enter" || event.key === " ") && event.target.matches('span[role="button"]')) {
    event.preventDefault();
    event.target.click();
  }
});

/** The value a field holds, as claude-hud would take it, or { problem } when it can't be read. */
function fieldValue(field) {
  const kind = field.dataset.kind;
  if (kind === "number") {
    if (field.value.trim() === "") return null;
    let number = Number(field.value);
    if (!Number.isFinite(number)) return null;
    if (field.step !== "any") number = Math.round(number);
    const min = field.min === "" ? -Infinity : Number(field.min);
    const max = field.max === "" ? Infinity : Number(field.max);
    return { value: Math.min(max, Math.max(min, number)) };
  }
  if (kind === "list") return { value: [...new Set(field.value.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean))] };
  if (kind === "json") {
    try {
      return { value: JSON.parse(field.value) };
    } catch {
      return { problem: t().invalidJson };
    }
  }
  if (kind === "color-text") {
    const trimmed = field.value.trim();
    if (trimmed === "") return null;
    if (/^\d+$/.test(trimmed)) return { value: Number(trimmed) };
    return { value: trimmed };
  }
  if (kind === "char" && field.value === "") return null;
  return { value: field.value };
}

// Typing must not rebuild the field being typed in, so text and number fields repaint everything else.
document.addEventListener("input", (event) => {
  const field = event.target;
  if (field.id === "notes") {
    view.notes = field.value;
    save();
    return;
  }
  const key = field.dataset?.key;
  const kind = field.dataset?.kind;
  if (!key || !["number", "text", "list", "color", "color-text", "char", "json"].includes(kind)) return;
  const read = fieldValue(field);
  if (!read) {
    showProblem(field, null);
    return;
  }
  if (read.problem) {
    showProblem(field, read.problem);
    return;
  }
  const problem = trySet(key, read.value);
  showProblem(field, problem && t().rejectedValue(problem));
  if (!problem) {
    if (kind === "color-text") {
      const box = field.closest(".swatches");
      if (box) {
        const val = read.value;
        const hex = isHex(val);
        const picker = box.querySelector('input[type="color"]');
        if (picker && hex) picker.value = val.toLowerCase();
        box.querySelector(".sw-hex")?.classList.toggle("on", hex);
        let matched = false;
        for (const btn of $$(".sw[aria-pressed]", box)) {
          const hit = same(JSON.parse(btn.dataset.value), val);
          btn.setAttribute("aria-pressed", String(hit));
          if (hit) matched = true;
        }
        field.classList.toggle("on", typeof val === "number" && !matched);
      }
      paint({ detail: false, whole: false, chrome: false });
    } else {
      paint({ detail: false, whole: kind === "color", chrome: false });
    }
  }
});
document.addEventListener("change", (event) => {
  const field = event.target;
  const kind = field.dataset?.kind;
  if (kind === "optional-toggle") {
    const key = field.dataset.key;
    const suggested = field.dataset.fallback ? Number(field.dataset.fallback) : NaN;
    const start = [suggested, optionByKey.get(key)?.min].find((value) => Number.isFinite(value) && checkValue(key, value) === null);
    if (!field.checked) trySet(key, null);
    else if (start !== undefined) trySet(key, start);
    paint({ chrome: false });
  } else if (["number", "text", "list", "color-text", "char", "json"].includes(kind)) {
    if (!hasProblem(field)) paint({ chrome: false });
  }
});

function showSimPanel(open) {
  $("#sim-panel").hidden = !open;
  $("#sim-toggle").setAttribute("aria-expanded", String(open));
  $("#sim-toggle").textContent = open ? t().simToggleOpen : t().simToggle;
  stageHeight();
  requestAnimationFrame(stageHeight);
}
$("#sim-toggle").addEventListener("click", () => showSimPanel($("#sim-panel").hidden));
$("#sim-reset").addEventListener("click", () => {
  view.sim = null;
  view.width = DEFAULT_WIDTH;
  paint({ detail: false, whole: false, chrome: false });
});
function updateSim(key, value) {
  const next = { ...(view.sim ?? {}) };
  if (value === SIM_DEFAULTS[key]) delete next[key];
  else next[key] = value;
  view.sim = Object.keys(next).length > 0 ? next : null;
  paint({ detail: false, whole: false, chrome: false });
}
const stage = $("#stage");
stage.addEventListener("input", (event) => {
  const el = event.target;
  if (el.id === "sim-width") {
    view.width = Number(el.value);
    paint({ detail: false, whole: false, chrome: false });
    return;
  }
  const field = SIM_BY_ID.get(el.id);
  if (field?.kind === "range") updateSim(field.key, Number(el.value));
  else if (field?.kind === "text") updateSim(field.key, el.value.trim() || SIM_DEFAULTS[field.key]);
});
stage.addEventListener("change", (event) => {
  const field = SIM_BY_ID.get(event.target.id);
  if (field?.kind === "select") updateSim(field.key, event.target.value);
  else if (field?.kind === "check") updateSim(field.key, event.target.checked);
  else if (field?.kind === "text") {
    const val = event.target.value.trim() || SIM_DEFAULTS[field.key];
    event.target.value = val;
    updateSim(field.key, val);
  }
});
$("#term-theme").addEventListener("click", (event) => {
  const button = event.target.closest("[data-theme]");
  if (!button) return;
  view.theme = button.dataset.theme;
  paint({ detail: false, chrome: false });
});
$("#start-empty").addEventListener("click", () => {
  state = model.empty();
  view.selected = null;
  paint({ chrome: false });
});
$("#start-current").addEventListener("click", () => {
  state = model.fromCurrent();
  view.selected = null;
  paint({ chrome: false });
});

/** Shows or hides the box a config.json is imported into. */
function showImport(show) {
  $("#import").hidden = !show;
  $("#import-open").setAttribute("aria-expanded", String(show));
  if (show) $("#import-text").focus();
}
$("#import-open").addEventListener("click", () => showImport($("#import").hidden));
$("#import-apply").addEventListener("click", () => importConfig($("#import-text").value));
$("#import-clear").addEventListener("click", clearImport);
$("#import-pick").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (file) importFile(file);
});
const dropZone = $("#import-drop");
dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropZone.classList.add("dragover");
});
dropZone.addEventListener("dragleave", (event) => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove("dragover");
});
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZone.classList.remove("dragover");
  const file = event.dataTransfer?.files?.[0];
  if (file) importFile(file);
});

// ---------- the page's look and UI language ----------

function forgetParam(name) {
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has(name)) return;
    url.searchParams.delete(name);
    history.replaceState(history.state, "", url.href);
  } catch {
    // An address the browser will not rewrite keeps its query string.
  }
}

function paintModeButton(mode = document.documentElement.dataset.mode) {
  const button = $("#mode-toggle");
  const ui = t();
  const dark = mode === "dark";
  button.textContent = dark ? ui.modeToLight : ui.modeToDark;
  button.title = dark ? ui.modeToLightTitle : ui.modeToDarkTitle;
}

function showSkin(id) {
  document.documentElement.dataset.skin = id;
  $("#skin").value = id;
}

function showMode(mode) {
  document.documentElement.dataset.mode = mode;
  paintModeButton(mode);
}

function pickUserSkin(id) {
  if (!isSkin(id)) return;
  showSkin(id);
  view.skin = id;
  forgetParam("skin");
  save();
  stageHeight();
  requestAnimationFrame(stageHeight);
}

function pickUserMode(mode) {
  if (!isMode(mode)) return;
  showMode(mode);
  view.mode = mode;
  forgetParam("mode");
  save();
  stageHeight();
  requestAnimationFrame(stageHeight);
}

$("#skin").addEventListener("change", (event) => pickUserSkin(event.target.value));
$("#mode-toggle").addEventListener("click", () => {
  const current = document.documentElement.dataset.mode;
  pickUserMode(current === "dark" ? "light" : "dark");
});
darkMedia.addEventListener("change", () => {
  if (view.mode !== null || isMode(new URLSearchParams(location.search).get("mode"))) return;
  showMode(systemDefaultMode());
  stageHeight();
  requestAnimationFrame(stageHeight);
});

function setUiLang(nextLang) {
  if (!isLang(nextLang)) return;
  view.uiLang = nextLang;
  clearCopyFeedback();
  forgetParam("lang");
  paint();
  requestAnimationFrame(stageHeight);
}

$("#ui-lang").addEventListener("click", (event) => {
  const button = event.target.closest("[data-lang]");
  if (button) setUiLang(button.dataset.lang);
});

// ---------- events: drag and drop on the board ----------

let dragging = null;
const board = $("#board-body");
const clearMarks = () => {
  for (const marked of $$(".drop-before, .drop-after, .drop-here", board)) marked.classList.remove("drop-before", "drop-after", "drop-here");
};
const side = (element, event) => {
  const box = element.getBoundingClientRect();
  return event.clientX < box.left + box.width / 2 ? "before" : "after";
};

/** Works out what dropping here would do, and which element to mark. */
function dropTarget(event) {
  if (!dragging) return null;
  if (dragging.type === "seg") {
    const piece = event.target.closest("[data-seg]");
    if (!piece || piece.dataset.seg === dragging.id) return null;
    const order = model.activeSegments(state);
    const dragIdx = order.indexOf(dragging.id);
    const targetIdx = order.indexOf(piece.dataset.seg);
    // Dropping anywhere onto an immediate neighbor swaps cleanly instead of acting as a misleading no-op.
    const where = dragIdx + 1 === targetIdx ? "after" : dragIdx - 1 === targetIdx ? "before" : side(piece, event);
    const before = where === "before" ? piece.dataset.seg : order[targetIdx + 1] ?? null;
    return { mark: piece, cls: `drop-${where}`, apply: () => model.moveSegment(state, dragging.id, before === dragging.id ? order[order.indexOf(before) + 1] ?? null : before) };
  }
  const tailRow = event.target.closest("[data-tail]");
  if (tailRow) {
    return TAIL.includes(dragging.id) ? { mark: tailRow, cls: "drop-here", apply: () => model.moveBlock(state, dragging.id, { tail: true }) } : null;
  }
  const blockElement = event.target.closest("[data-block]");
  if (blockElement) {
    const targetId = blockElement.dataset.block;
    if (targetId === dragging.id) return null;
    const rows = model.visibleRows(state);
    const shared = rows.find((row) => row.includes(dragging.id) && row.includes(targetId));
    const dragIdx = shared ? shared.indexOf(dragging.id) : -1;
    const targetIdx = shared ? shared.indexOf(targetId) : -1;
    // Dropping anywhere onto an immediate neighbor in the same row swaps cleanly instead of being a silent no-op.
    const where = shared && dragIdx + 1 === targetIdx ? "after" : shared && dragIdx - 1 === targetIdx ? "before" : side(blockElement, event);
    return { mark: blockElement, cls: `drop-${where}`, apply: () => model.moveBlock(state, dragging.id, { [where]: targetId }) };
  }
  const gap = event.target.closest(".gap");
  if (gap) {
    const apply = gap.dataset.gapEnd
      ? () => model.moveBlock(state, dragging.id, { rowAfter: model.visibleRows(state).at(-1).at(-1) })
      : () => model.moveBlock(state, dragging.id, { rowBefore: gap.dataset.gapBefore });
    return { mark: gap, cls: "drop-here", apply };
  }
  const row = event.target.closest("[data-row-last]");
  if (row && row.dataset.rowLast !== dragging.id) {
    return { mark: row, cls: "drop-here", apply: () => model.moveBlock(state, dragging.id, { after: row.dataset.rowLast }) };
  }
  return null;
}

board.addEventListener("dragstart", (event) => {
  const source = event.target.closest('[draggable="true"]');
  if (!source) return;
  dragging = source.dataset.seg ? { type: "seg", id: source.dataset.seg } : { type: "block", id: source.dataset.block };
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", dragging.id);
  requestAnimationFrame(() => source.classList.add("dragging"));
  board.classList.add(dragging.type === "seg" ? "drag-seg" : "drag-block");
  event.stopPropagation();
});
board.addEventListener("dragover", (event) => {
  const target = dropTarget(event);
  clearMarks();
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  target.mark.classList.add(target.cls);
});
board.addEventListener("dragleave", (event) => {
  if (!board.contains(event.relatedTarget)) clearMarks();
});
board.addEventListener("drop", (event) => {
  const target = dropTarget(event);
  if (!target) return;
  event.preventDefault();
  target.apply();
  dragging = null;
  board.classList.remove("drag-seg", "drag-block");
  paint({ chrome: false });
});
board.addEventListener("dragend", () => {
  dragging = null;
  board.classList.remove("drag-seg", "drag-block");
  clearMarks();
  for (const element of $$(".dragging", board)) element.classList.remove("dragging");
});

// ---------- tray ----------

function showTray(open) {
  $("#tray").classList.toggle("open", open);
  $("#tray-toggle").setAttribute("aria-expanded", String(open));
}
$("#tray-toggle").addEventListener("click", () => showTray(!$("#tray").classList.contains("open")));

function setTrayTab(tab) {
  if (tab !== "json" && tab !== "diff") return;
  view.trayTab = tab;
  clearCopyFeedback();
  paintTray();
  save();
}
for (const tabBtn of $$("[data-tray-tab]")) {
  tabBtn.addEventListener("click", () => setTrayTab(tabBtn.dataset.trayTab));
}

function clearCopyFeedback() {
  if (copyFeedback) {
    clearTimeout(copyFeedback);
    copyFeedback = null;
  }
}

$("#copy").addEventListener("click", async () => {
  const button = $("#copy");
  const text = view.trayTab === "diff" ? exportText() : exportJson();
  let done = false;
  try {
    await navigator.clipboard.writeText(text);
    done = true;
  } catch {
    const scratch = document.createElement("textarea");
    scratch.value = text;
    document.body.append(scratch);
    scratch.select();
    done = document.execCommand("copy");
    scratch.remove();
  }
  clearCopyFeedback();
  if (done) {
    button.textContent = t().copied;
  } else {
    button.textContent = t().copyFailed;
    showTray(true);
  }
  copyFeedback = setTimeout(() => {
    copyFeedback = null;
    paintTray();
  }, 2400);
});

$("#download-json").addEventListener("click", () => {
  const blob = new Blob([`${exportJson()}\n`], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "config.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ---------- start ----------

$("#notes").value = view.notes;
const shownSkin = document.documentElement.dataset.skin;
showSkin(isSkin(shownSkin) ? shownSkin : view.skin ?? DEFAULT_SKIN);
const shownMode = document.documentElement.dataset.mode;
showMode(isMode(shownMode) ? shownMode : view.mode ?? systemDefaultMode());
if (pasted) {
  $("#import-text").value = JSON.stringify(pasted, null, 2);
  importStatus = { kind: "restored", problems: problemsOf(pasted), bad: false };
}
paint();
addEventListener("resize", stageHeight);
window.__builder = {
  get model() {
    return model;
  },
  catalog,
  boot,
  getState: () => state,
  setState(next) {
    state = adopt(next);
    paint();
  },
  getView: () => ({ ...view }),
  setTrayTab,
  exportText,
  exportJson,
  hud: { ...hud, ...(configProblems ? { configProblems } : {}) },
  importConfig,
  lines: () => [...lastLines],
  skin: () => document.documentElement.dataset.skin,
  skins: () => [...SKIN_BY_ID.keys()],
  mode: () => document.documentElement.dataset.mode
};
$("#boot-fail").hidden = true;
document.documentElement.dataset.ready = "1";
