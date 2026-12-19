// The builder page. Runs claude-hud's own renderer in the browser, so the preview is the real thing.
// What it offers comes from the catalog: claude-hud's own list of options, with the hand-written overlay on top.
import * as hudConfig from "hud/config.ts";
import { setLanguage } from "hud/i18n/index.ts";
import { renderLines } from "hud/render/index.ts";
import { getUsageFromStdin, isContextUnreported } from "hud/stdin.ts";
import { ansiToHtml, escapeHtml, xterm256 } from "./ansi.js";
import { buildCatalog, holds } from "./catalog.js";
import { createModel, getPath } from "./model.js";
import { makeDemo, renderCard, renderHud, SCENARIOS } from "./sim.js";
import { DEFAULT_SKIN, skins } from "./skins.js";

// configProblems is read through the namespace: an older claude-hud without it still loads the page.
const { checkValue, mergeConfig } = hudConfig;
const configProblems = typeof hudConfig.configProblems === "function" ? hudConfig.configProblems : null;
const boot = window.HUD_BUILDER;
const hud = { renderLines, mergeConfig, checkValue, setLanguage, getUsageFromStdin, isContextUnreported };
const catalog = buildCatalog(boot.schema);
// ?now=<ms> pins the page's clock, so a test can render the same instant in Node.
const pinned = Number(new URLSearchParams(location.search).get("now"));
const now = Number.isFinite(pinned) && pinned > 0 ? pinned : Date.now();
const demo = makeDemo(now);
// The work in progress. Builds of the page come and go (the hosted one daily), so it is read back through model.adopt.
const STORE = "claude-hud-builder-v1";
// A config.json the visitor pasted. It stays in this browser.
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
// The fixed piece whose options include this key (the custom text) sits at the start of the first line while it holds.
const FIXED_AT_START = { key: "display.customLinePosition", is: "first" };
// The renderer prints the git file list on its own line after the rows while the tag that owns this key is on and
// the key is set.
const FILE_LIST_KEY = "gitStatus.showFileStats";
// The ready-made looks. Each is drawn on a card at one fixed width (CARD_COLUMNS), whatever the preview's.
const STYLES = Array.isArray(catalog.styles) ? catalog.styles : [];
// The page's own looks (页面风格). A skin restyles the page around the HUD and nothing else: nothing in the model, the
// preview or the copied text depends on it.
const SKINS = skins.map((skin) => skin.id);
const isSkin = (id) => SKINS.includes(id);

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const safeShape = (value, depth = 0) => depth <= PASTE_DEPTH && (Array.isArray(value)
  ? value.every((item) => safeShape(item, depth + 1))
  : !isObject(value) || Object.entries(value).every(([key, child]) => !UNSAFE_KEYS.has(key) && safeShape(child, depth + 1)));
const isHex = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const titleOf = (list, id) => list.find((entry) => entry.id === id)?.title ?? id;
const blockTitle = (id) => titleOf(catalog.blocks, id);
const report = (where, error) => window.__errors.push(`${where}: ${error?.message ?? error}`);
const optionByKey = new Map([...catalog.tags.flatMap((tag) => tag.options), ...catalog.globals, ...catalog.unsorted].map((option) => [option.key, option]));
const acceptsOf = new Map(catalog.schema.map((entry) => [entry.key, entry.accepts]));

let pasted = readPasted();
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

/**
 * The config "现在" stands for: what the visitor pasted, else what the page was built with. The model also gets
 * the file as written, because claude-hud reads some keys only while others are unset (an old "layout" key, say).
 */
function rebase() {
  base = pasted ? mergeConfig(structuredClone(pasted)) : boot.base;
  model = createModel({ base, allKeys: boot.allKeys, catalog, check: checkValue, rawConfig: pasted ?? boot.rawConfig, merge: mergeConfig });
}
// On the hosted page, before anything is pasted, the base is just the plugin's defaults.
const onDefaults = () => boot.hosted && !pasted;
const baseWord = () => (onDefaults() ? "默认" : "现在");

// ---------- preview ----------

const scenario = () => SCENARIOS.find((entry) => entry.id === view.scenario) ?? SCENARIOS[0];

function draw() {
  const preview = $("#preview");
  let lines;
  let shown;
  try {
    lines = renderHud(hud, model.raw(state), { demo, patch: scenario().patch(now), width: view.width, now });
    // Inside the try too: output the page cannot draw must not stop the rest of the page from updating.
    shown = lines.map((line) => `<span class="ln">${ansiToHtml(line)}</span>`).join("");
  } catch (error) {
    lastLines = [];
    report("preview", error);
    preview.innerHTML = `<span class="ln stage-empty">预览出错：${escapeHtml(error?.message ?? error)}</span>`;
    return;
  }
  lastLines = lines;
  // The tags sit in the folded section further down, so an empty HUD points there as well as to the styles.
  const empty = `还是空的。${STYLES.length > 0 ? "挑下面的一套样式，或者在" : "在下面"}「自己调整」里点标签，把想看的东西加进来。`;
  preview.innerHTML = lines.length > 0
    ? shown
    : `<span class="ln stage-empty">${anythingOn() ? "加进来的内容在这个示例状态下都不出现，换一个示例状态看看。" : empty}</span>`;
}
const anythingOn = () => catalog.tags.some((tag) => model.isOn(state, tag.id));

// ---------- styles ----------

// The lines each card drew, by style id; a card the renderer failed on has none.
const cardLines = new Map();

/** One card per style: the demo's first scenario as claude-hud draws the config in effect with that style applied. */
function paintStyles() {
  cardLines.clear();
  $("#styles-body").innerHTML = STYLES.map((style) => {
    let picture = "";
    try {
      const lines = renderCard(hud, model.raw(model.styled(style)), { demo, now });
      // A span, because a button may only hold phrasing content; the stylesheet lays it out as the block a <pre> would be.
      picture = `<span class="term style-term" aria-hidden="true">${lines.map((line) => `<span class="ln">${ansiToHtml(line)}</span>`).join("")}</span>`;
      cardLines.set(style.id, lines);
    } catch (error) {
      // One style the renderer cannot draw must not take the page with it: its card stays, without a picture.
      report(`style ${style.id}`, error);
    }
    return `<button type="button" class="style-card" data-style="${escapeHtml(style.id)}" aria-pressed="false"><span class="style-head"><span class="style-name">${escapeHtml(style.name)}</span><span class="style-now" aria-hidden="true">正在用</span></span><span class="style-blurb">${escapeHtml(style.blurb)}</span>${picture}</button>`;
  }).join("");
}

/** Presses the card of the style the HUD shows now, if it shows one. */
function markStyle() {
  if (STYLES.length === 0) return;
  let current = null;
  try {
    current = model.styleOf(state);
  } catch (error) {
    // Not knowing which style is on only leaves every card unpressed; the rest of the page must still update.
    report("styleOf", error);
  }
  for (const card of $$("#styles-body [data-style]")) card.setAttribute("aria-pressed", String(card.dataset.style === current));
}

/** What clicking a card does: the config in effect with that style applied, nothing selected. */
function applyStyle(id) {
  state = model.styled(id);
  view.selected = null;
  view.picked = true;
  paint();
}

/**
 * Whether the copied text states every key the styles change, kept ones included: when the HUD is a style, or
 * began as one the visitor picked. Someone trying a second style has the first one's values in their config,
 * and setting a key is the only way to take one back.
 */
function fromStyle() {
  if (STYLES.length === 0) return false;
  if (view.picked) return true;
  try {
    return model.styleOf(state) !== null;
  } catch {
    // markStyle reports the error; without an answer the copy is the plain list of changes.
    return false;
  }
}

/** The settings the copy states although they are unchanged, as changes() lists the changed ones. */
function keeps(list = changes()) {
  if (!fromStyle()) return [];
  const changed = new Set(list.map((entry) => entry.key));
  return model.diff(state, model.stylePins()).filter(([key]) => !changed.has(key)).map(([key, value]) => ({ key, value, problem: checkValue(key, value) }));
}

// ---------- palette ----------

function tagHtml(tag) {
  const on = model.isOn(state, tag.id);
  const id = escapeHtml(tag.id);
  return `<span class="tag${on ? " on" : ""}${view.selected === tag.id ? " sel" : ""}${tag.auto ? " auto" : ""}"><button type="button" class="tag-main" data-tag="${id}" aria-pressed="${on}" title="${escapeHtml(tag.desc ?? "")}">${escapeHtml(tag.title)}</button>${on ? `<button type="button" class="tag-x" data-remove="${id}" aria-label="拿掉${escapeHtml(tag.title)}">×</button>` : ""}</span>`;
}

function paintPalette() {
  $("#palette-body").innerHTML = catalog.groups.map((group) => {
    const tags = catalog.tags.filter((tag) => tag.group === group.id);
    return tags.length === 0 ? "" : `
<div class="tag-group">
<h3>${escapeHtml(group.title)}</h3>
<div class="tags">${tags.map(tagHtml).join("")}</div>
</div>`;
  }).join("");
}

// ---------- board ----------

const tagsIn = (predicate) => catalog.tags.filter((tag) => model.isOn(state, tag.id) && predicate(model.place(state, tag), tag));
const tagButton = (tag) => `<span role="button" tabindex="0" class="chip${view.selected === tag.id ? " sel" : ""}" data-tag="${escapeHtml(tag.id)}" aria-pressed="${view.selected === tag.id}">${escapeHtml(tag.title)}</span>`;
// A fixed piece (the custom text) is not dragged: its own position option puts it at the start or the end.
const fixedAtStart = (tag) => tag.options.some((option) => option.key === FIXED_AT_START.key) && holds(FIXED_AT_START, (key) => model.get(state, key));

function projectBlockHtml() {
  const fixed = tagsIn((spot) => spot.fixed);
  const fixedChip = (tag) => `<span class="piece fixed" title="${escapeHtml(`${tag.title}只能放在开头或结尾，在它的细节里选`)}">${tagButton(tag)}</span>`;
  const pieces = model.activeSegments(state).map((segmentId) => {
    const members = tagsIn((spot) => spot.segment === segmentId);
    return `<span class="piece" draggable="true" data-seg="${escapeHtml(segmentId)}" aria-label="${escapeHtml(titleOf(catalog.segments, segmentId))}，可以拖动"><span class="grip" aria-hidden="true">⋮⋮</span>${members.map(tagButton).join("")}</span>`;
  }).join("");
  return `${fixed.filter(fixedAtStart).map(fixedChip).join("")}${pieces}${fixed.filter((tag) => !fixedAtStart(tag)).map(fixedChip).join("")}`;
}

function blockHtml(blockId) {
  if (blockId === FIRST_LINE) {
    return `<div class="block block-line1" draggable="true" data-block="${escapeHtml(FIRST_LINE)}" aria-label="第一行，可以整行拖动"><span class="grip" aria-hidden="true">⋮⋮</span><span class="pieces">${projectBlockHtml()}</span></div>`;
  }
  const members = tagsIn((spot) => spot.block === blockId);
  const right = state.rightAlign.includes(blockId) ? '<span class="pin" title="从这里开始贴右">贴右</span>' : "";
  return `<div class="block" draggable="true" data-block="${escapeHtml(blockId)}" aria-label="${escapeHtml(blockTitle(blockId))}，可以拖动"><span class="grip" aria-hidden="true">⋮⋮</span>${members.map(tagButton).join("")}${right}</div>`;
}

const COUNT_WORDS = ["", "一", "两", "三", "四", "五", "六", "七", "八", "九", "十"];
const countWord = (n) => COUNT_WORDS[n] ?? String(n);
// "甲、乙和丙"; `gap` spaces out the last 和 when the words are not Chinese.
const listWords = (words, gap = "") => (words.length <= 1 ? words.join("") : `${words.slice(0, -1).join("、")}${gap}和${gap}${words.at(-1)}`);

function paintBoard() {
  const board = $("#board-body");
  if (!model.expanded(state)) {
    const pieces = projectBlockHtml();
    board.innerHTML = `<p class="hint">单行布局下，各部分的位置由插件决定，只有第一行里这几段的先后可以拖。</p>
<div class="rows"><div class="row"><span class="row-n">第一行</span><div class="row-cells"><div class="block block-line1"><span class="pieces">${pieces || '<span class="none">还没有内容</span>'}</span></div></div></div></div>`;
    return;
  }
  const rows = model.visibleRows(state);
  const tail = model.tail(state);
  if (rows.length === 0 && tail.length === 0) {
    board.innerHTML = '<p class="none">加了标签以后，这里会出现它们的位置，可以拖着调整。</p>';
    return;
  }
  const gap = (attr) => `<div class="gap" ${attr} aria-hidden="true"></div>`;
  const rowsHtml = rows.map((row, index) => `${gap(`data-gap-before="${escapeHtml(row[0])}"`)}
<div class="row" data-row-last="${escapeHtml(row.at(-1))}"><span class="row-n">第 ${index + 1} 行</span><div class="row-cells">${row.map(blockHtml).join("")}</div></div>`).join("");
  const fileListTag = catalog.owner[FILE_LIST_KEY]?.tag;
  const filesRow = fileListTag !== undefined && model.isOn(state, fileListTag) && model.get(state, FILE_LIST_KEY) === true
    ? '<div class="row row-fixed"><span class="row-n">固定</span><div class="row-cells"><span class="fixed-note">Git 改动的文件列表，总在各行之后</span></div></div>'
    : "";
  const tailNote = tail.length > 0
    ? `这${countWord(tail.length)}项默认排在最后；拖到上面的行里可以换位置`
    : `${listWords(TAIL.map(blockTitle))}可以拖回这里`;
  const tailRow = `<div class="row row-tail" data-tail="1"><span class="row-n">最后</span><div class="row-cells">${tail.map(blockHtml).join("")}<span class="fixed-note">${escapeHtml(tailNote)}</span></div></div>`;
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
const nowMark = (choice, current) => (current !== undefined && same(choice, current) ? `<i class="now">${baseWord()}</i>` : "");
// Wording the overlay doesn't give falls back to the key and to claude-hud's own English description.
const titleHtml = (entry) => (entry.title === entry.key ? `<code class="key">${escapeHtml(entry.key)}</code>` : escapeHtml(entry.title));
const english = (entry) => (entry.source ? entry.source === "upstream" : entry.title === entry.key);
const descLang = (entry) => (english(entry) ? ' lang="en"' : "");
const problemSlot = '<p class="problem" hidden></p>';

function swatchesHtml(key, label) {
  const value = model.get(state, key);
  const current = getPath(base, key);
  const choices = [...catalog.namedColors, ...catalog.numberedColors].filter(([choice]) => checkValue(key, choice) === null);
  // A value from the config that no swatch shows still gets one, so "现在" and the selection stay visible.
  for (const extra of [current, value]) {
    if (extra !== undefined && !isHex(extra) && !choices.some(([choice]) => same(choice, extra))) choices.push([extra, String(extra)]);
  }
  const custom = isHex(value);
  return `<div class="swatches">${choices.map(([choice, name]) =>
    `<button type="button" class="sw" data-key="${attr(key)}" data-value="${attr(JSON.stringify(choice))}" aria-pressed="${same(choice, value)}" title="${attr(String(choice))}"><i style="background:${attr(cssColor(choice))};opacity:${choice === "dim" ? 0.55 : 1}"></i>${escapeHtml(name)}${nowMark(choice, current)}</button>`).join("")}<label class="sw sw-hex${custom ? " on" : ""}">自选${isHex(current) ? `<i class="now">${baseWord()}</i>` : ""}<input type="color" data-key="${attr(key)}" data-kind="color" value="${attr((custom ? value : isHex(current) ? current : "#7aa2f7").toLowerCase())}" aria-label="${attr(label)}自选颜色"></label></div>`;
}

function charsHtml(key, label, presets) {
  const value = model.get(state, key);
  const current = getPath(base, key);
  const choices = [...new Set([current, ...presets, value])].filter((char) => typeof char === "string" && checkValue(key, char) === null);
  return `<div class="swatches">${choices.map((char) =>
    `<button type="button" class="sw sw-char" data-key="${attr(key)}" data-value="${attr(JSON.stringify(char))}" aria-pressed="${same(char, value)}">${escapeHtml(char.repeat(4))}${nowMark(char, current)}</button>`).join("")}<label class="sw sw-own">自选<input type="text" data-key="${attr(key)}" data-kind="char" size="2" autocomplete="off" aria-label="${attr(label)}自选字符"></label></div>`;
}

function controlHtml(option) {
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
    control = `<span class="field"><label class="check"><input type="checkbox" data-key="${attr(key)}" data-kind="optional-toggle" data-fallback="${attr(option.fallback)}" ${enabled ? "checked" : ""}>启用</label>${enabled ? `${numberField(value)}${unit}` : ""}</span>`;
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
    control = `<p class="path-note">这一项是文件路径，<code>hud set</code> 不接受，要直接改 config.json。${value ? `${baseWord()}：<code>${escapeHtml(value)}</code>` : ""}</p>`;
  } else {
    // Anything the catalog has no control for is edited as raw JSON and checked the way claude-hud checks it.
    const text = value === undefined ? "" : JSON.stringify(value);
    control = `<textarea id="${id}" data-key="${attr(key)}" data-kind="json" rows="${Math.min(4, Math.max(1, Math.ceil(text.length / 56)))}" spellcheck="false" autocomplete="off">${escapeHtml(text)}</textarea><span class="json-hint">JSON，要符合：<code lang="en">${escapeHtml(acceptsOf.get(key) ?? "")}</code></span>`;
  }
  const desc = option.desc ? `<p class="option-desc"${descLang(option)}>${escapeHtml(option.desc)}</p>` : "";
  return `<div class="option"><label class="option-title"${field ? ` for="${id}"` : ""}>${titleHtml(option)}</label>${control}${problemSlot}${desc}</div>`;
}
const visibleOptions = (options) => options.filter((option) => !option.when || holds(option.when, (key) => model.get(state, key)));

// ---------- detail panel ----------

function positionHtml(tag) {
  const spot = model.place(state, tag);
  if (spot.fixed) return "";
  if (spot.segment) {
    const order = model.activeSegments(state);
    const at = order.indexOf(spot.segment);
    if (order.length < 2) return "";
    return `<div class="option"><span class="option-title">在第一行里的位置</span><div class="choices">
<button type="button" class="choice" data-move-seg="left" ${at === 0 ? "disabled" : ""}>往前挪</button>
<button type="button" class="choice" data-move-seg="right" ${at === order.length - 1 ? "disabled" : ""}>往后挪</button></div>
<p class="option-desc">也可以在「排版」里直接拖。</p></div>`;
  }
  if (!model.expanded(state)) return "";
  const rows = model.visibleRows(state);
  const rowIndex = rows.findIndex((row) => row.includes(spot.block));
  if (rowIndex < 0) return `<div class="option"><span class="option-title">位置</span><p class="option-desc">现在排在最后。在「排版」里把它拖到某一行，就可以换位置。</p></div>`;
  const row = rows[rowIndex];
  const alone = row.length === 1;
  const canPin = row.indexOf(spot.block) > 0;
  return `<div class="option"><span class="option-title">位置</span><div class="choices">
<button type="button" class="choice" data-move-block="up" ${rowIndex === 0 && alone ? "disabled" : ""}>上移</button>
<button type="button" class="choice" data-move-block="down" ${rowIndex === rows.length - 1 && alone ? "disabled" : ""}>下移</button>
<button type="button" class="choice" data-move-block="join" ${rowIndex === 0 ? "disabled" : ""}>并到上一行</button>
<button type="button" class="choice" data-move-block="split" ${alone ? "disabled" : ""}>单独一行</button>
${canPin ? `<button type="button" class="choice" data-move-block="pin" aria-pressed="${state.rightAlign.includes(spot.block)}">从这里贴右</button>` : ""}</div>
<p class="option-desc">也可以在「排版」里直接拖。并到同一行的内容，宽度不够时会自动拆回多行。</p></div>`;
}

function paintDetail() {
  const panel = $("#detail-body");
  const tag = view.selected ? model.tagById.get(view.selected) : null;
  if (!tag || !model.isOn(state, tag.id)) {
    panel.innerHTML = '<p class="none">点一个已经加进来的标签，这里会列出它的各种写法。</p>';
    return;
  }
  panel.innerHTML = `<div class="detail-head"><h3>${escapeHtml(tag.title)}</h3><button type="button" class="link" data-remove="${escapeHtml(tag.id)}">从 HUD 拿掉</button></div>
${tag.desc ? `<p class="detail-desc"${tag.auto ? ' lang="en"' : ""}>${escapeHtml(tag.desc)}</p>` : ""}
${visibleOptions(tag.options).map(controlHtml).join("")}
${positionHtml(tag)}`;
}

// ---------- whole-HUD settings ----------

function paintWhole() {
  const globals = visibleOptions(catalog.globals).map(controlHtml).join("");
  const roles = catalog.colorRoles.map((role) => `<div class="role"><div class="role-name">${titleHtml(role)}${role.desc ? `<span${descLang(role)}>${escapeHtml(role.desc)}</span>` : ""}</div>
${swatchesHtml(role.key, role.title)}</div>`).join("");
  const bars = catalog.barChars.map((bar) => `<div class="role"><div class="role-name">${titleHtml(bar)}</div>
${charsHtml(bar.key, bar.title, bar.choices ?? [])}${problemSlot}</div>`).join("");
  const colours = roles || bars ? `<h3 class="sub">颜色</h3>
<p class="hint">色块是常见终端配色的近似值，实际颜色由你的终端主题决定；「自选」选出的颜色是准确的。</p>
${roles}${bars}` : "";
  const unsorted = catalog.unsorted.length > 0 ? `<h3 class="sub">未归类</h3>
<p class="hint">claude-hud 里有这些设置，但这个页面还没把它们归到哪个标签下，所以名字和说明是插件自己的英文原文。</p>
<div class="unsorted" id="unsorted-body">${visibleOptions(catalog.unsorted).map(controlHtml).join("")}</div>` : "";
  const files = catalog.fileKeys.map((key) => `<code>${escapeHtml(key)}</code>`);
  const filesHint = files.length > 0
    ? `<p class="hint files">还有${countWord(files.length)}项只能手改配置文件，不在这里：${listWords(files, " ")}。${files.length > 1 ? "它们" : "它"}是文件路径，<code>hud set</code> 不接受。</p>`
    : "";
  $("#whole-body").innerHTML = `${globals}
${colours}
${unsorted}
${filesHint}`;
}

// ---------- tray ----------

function changes() {
  return model.diff(state).map(([key, value]) => ({ key, value, problem: checkValue(key, value) }));
}
const lineOf = (entry) => `${entry.key}=${JSON.stringify(entry.value)}`;

function paintTray() {
  const list = changes();
  const kept = keeps(list).filter((entry) => !entry.problem);
  const built = anythingOn();
  // The copy step says what the tray says; only the tray's count carries the id.
  const count = (idAttr) => (built
    ? `和${onDefaults() ? "默认设置" : "现在"}相比改了<b${idAttr}>${list.length}</b>项`
    : `HUD 还是空的，先${STYLES.length > 0 ? "挑一套样式，或者" : ""}加几个标签`);
  $("#tray-label").innerHTML = count(' id="tray-n"');
  // Nothing to change reads better said outright than as a count of zero: the classic style on the hosted page is this.
  $("#use-count").innerHTML = built && list.length === 0
    ? (onDefaults() ? "这一套就是插件默认的样子" : "和你现在的设置一样")
    : count("");
  // Both copy buttons copy the same text, so each works exactly when the other does.
  $("#copy").disabled = !built;
  $("#copy-main").disabled = !built;
  const picks = list.length === 0
    ? `<li class="none">${onDefaults() ? "和插件的默认设置没有差别。" : "和你现在的设置没有差别。"}</li>`
    : list.map((entry) => `<li><code>${escapeHtml(lineOf(entry))}</code>${entry.problem ? `<span class="bad">${escapeHtml(entry.problem)}</span>` : ""}</li>`).join("");
  $("#picks").innerHTML = picks + (built && kept.length > 0 ? `<li class="none">复制时还会写明另外${countWord(kept.length)}项样式会动到的设置，值${keptAs()}。</li>` : "");
  paintUseNote();
}
// What a kept setting keeps: the plugin's default where the page starts from the defaults, else the visitor's own value.
const keptAs = () => (onDefaults() ? "保持默认" : "保持现在的");

function exportText() {
  const all = changes();
  const list = all.filter((entry) => !entry.problem);
  const kept = anythingOn() ? keeps(all).filter((entry) => !entry.problem) : [];
  const start = onDefaults() ? "从插件的默认设置出发，" : "";
  const lines = [`claude-hud 选择（${list.length} 项，${start}照着这些设置，HUD 就是预览里的样子）`, ...list.map(lineOf)];
  // No "=" in this line: whatever reads the copy tells it from a setting by that.
  if (kept.length > 0) lines.push(`另外 ${kept.length} 项是各套样式会动到的设置，这里${keptAs()}值；以前用别的样式改过的话，请一并设回来：`, ...kept.map(lineOf));
  if (view.notes.trim()) lines.push(`备注：${view.notes.trim()}`);
  return lines.join("\n");
}

/** What the copied lines are changes against, which decides whether pasting them gives the HUD in the preview. */
let useNote = "";
function paintUseNote() {
  const more = fromStyle() && anythingOn() ? "各套样式会动到的设置也一并写明，以前用过别的样式也不会留下痕迹。" : "";
  const note = onDefaults()
    ? `复制的是和插件默认设置相比改了的几项。${more}别的设置要是你以前自己改过，先在下面「自己调整」里<button type="button" class="link" id="use-import">贴入你的 config.json</button>，结果才会和预览一样。`
    : `复制的是和${pasted ? "你贴入的设置" : "你现在的设置"}相比改了的几项，${more ? "没提到的设置保持原样。" + more : "没提到的设置保持原样。"}`;
  // Drawn again only when it reads differently, so the button in it keeps the focus through other repaints.
  if (note === useNote) return;
  useNote = note;
  $("#use-note").innerHTML = note;
}

// ---------- pasting a config.json ----------

function readPasted() {
  try {
    const saved = JSON.parse(localStorage.getItem(PASTED) || "null");
    return isObject(saved) && safeShape(saved) ? saved : null;
  } catch {
    return null;
  }
}
const problemsOf = (raw) => (configProblems ? configProblems(raw) : []);

function paintImportStatus(message, { problems = [], bad = false } = {}) {
  const status = $("#import-status");
  status.classList.toggle("bad", bad);
  status.innerHTML = `<p>${escapeHtml(message)}</p>${problems.length > 0 ? `<ul>${problems.map((problem) => `<li><code lang="en">${escapeHtml(problem)}</code></li>`).join("")}</ul>` : ""}`;
  $("#import-clear").hidden = !pasted;
  const note = $("#hosted-note");
  if (note) note.hidden = Boolean(pasted);
}

/** Makes a pasted config.json the page's "现在". Returns { ok, problems }; nothing changes unless ok. */
function importConfig(text) {
  const refuse = (message, problems = []) => {
    paintImportStatus(`${message}页面没有变。`, { problems, bad: true });
    return { ok: false, problems: [message, ...problems] };
  };
  if (String(text).trim() === "") return refuse("先把 config.json 的内容贴进上面的框里。");
  if (new TextEncoder().encode(text).length > PASTE_LIMIT) return refuse("内容超过 64 KB，claude-hud 也不会读这么大的 config.json。");
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return refuse("这不是有效的 JSON。", [error.message]);
  }
  if (!isObject(raw)) return refuse("要贴的是整个 config.json，也就是一个用 { } 包起来的 JSON 对象。");
  if (!safeShape(raw)) return refuse("里面嵌套超过 8 层，或者用了 __proto__、prototype、constructor 这样的键名，claude-hud 会整份忽略这样的 config.json。");
  const previous = pasted;
  pasted = raw;
  try {
    rebase();
  } catch (error) {
    pasted = previous;
    rebase();
    report("pasted config", error);
    return refuse("claude-hud 读不了这份设置。", [error.message]);
  }
  state = model.fromCurrent();
  view.selected = null;
  view.picked = false;
  try {
    localStorage.setItem(PASTED, JSON.stringify(raw));
  } catch {
    // Without storage the paste lasts until the page is closed.
  }
  $("#import-text").value = text;
  const problems = problemsOf(raw);
  paintImportStatus(problems.length > 0
    ? "换好了。下面这几项 claude-hud 不会原样采用（会忽略或改掉），页面按它实际会用的值来算："
    : "换好了：页面上的「现在」就是这份设置，改动也从它算起。", { problems });
  paint();
  return { ok: true, problems };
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
  view.picked = false;
  forgetPasted();
  $("#import-text").value = "";
  paintImportStatus(boot.hosted ? "已经换回插件默认设置。" : "已经换回原来的设置。");
  paint();
}

// ---------- everything together ----------

// The model the cards were last drawn for. They depend on the base alone, and a new base (a config.json pasted or
// removed) always comes with a new model, so they are drawn again only then.
let drawnFor = null;

function paint({ detail = true, whole = true } = {}) {
  draw();
  if (drawnFor !== model) {
    drawnFor = model;
    paintStyles();
  }
  markStyle();
  paintPalette();
  paintBoard();
  if (detail) paintDetail();
  if (whole) paintWhole();
  paintTray();
  for (const button of $$("#scenarios button")) button.setAttribute("aria-pressed", String(button.dataset.scenario === view.scenario));
  $("#scenario-note").textContent = scenario().note;
  for (const button of $$("#term-theme button")) button.setAttribute("aria-pressed", String(button.dataset.theme === view.theme));
  document.body.dataset.term = view.theme;
  $("#width").value = String(view.width);
  $("#start-current").textContent = pasted ? "载入我贴入的设置" : boot.hosted ? "从插件默认设置开始" : "载入我现在的设置";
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
    // A HUD nobody touched is not kept: the next visit then starts from the config as it is by then. Kept, it would
    // hold on to today's defaults after the plugin changes them, and list the difference as the visitor's changes.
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
  // A first visit, or a save with no state in it, starts from the HUD as configured now: on the hosted page that is
  // the plugin's own look, whose style card then shows as the one in use.
  try {
    return model.fromCurrent();
  } catch (error) {
    // As with adopt: the page stays usable and the error shows.
    report("model.fromCurrent", error);
    return model.empty();
  }
}
function adopt(saved) {
  try {
    return model.adopt(saved ?? null);
  } catch (error) {
    // adopt promises never to throw; if it does, the page stays usable and the error shows.
    report("model.adopt", error);
    return model.empty();
  }
}
function viewFrom(saved) {
  const fresh = { scenario: SCENARIOS[0].id, width: 140, theme: "dark", selected: null, notes: "", tune: false, picked: false, skin: null };
  if (!isObject(saved)) return fresh;
  const widths = $$("#width option").map((option) => Number(option.value));
  return {
    scenario: SCENARIOS.some((entry) => entry.id === saved.scenario) ? saved.scenario : fresh.scenario,
    width: widths.includes(saved.width) ? saved.width : fresh.width,
    theme: saved.theme === "light" ? "light" : "dark",
    selected: typeof saved.selected === "string" && model.tagById.has(saved.selected) ? saved.selected : null,
    notes: typeof saved.notes === "string" ? saved.notes : "",
    // Saves from before the editor was folded away have no such field, and keep it folded.
    tune: saved.tune === true,
    // Whether the HUD began as a style the visitor picked; see fromStyle().
    picked: saved.picked === true,
    // The skin the visitor picked from the list, and none until they pick: a visitor who never picked follows the
    // default, also after the default changes. See showSkin() for the skin in effect.
    skin: isSkin(saved.skin) ? saved.skin : null
  };
}

function select(tagId) {
  view.selected = tagId;
}
function addTag(tagId) {
  model.addTag(state, tagId);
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
    paint();
    return;
  }
  const tagButton = event.target.closest("[data-tag]");
  if (tagButton) {
    const id = tagButton.dataset.tag;
    if (model.isOn(state, id)) select(id);
    else addTag(id);
    paint();
    return;
  }
  const choice = event.target.closest("[data-key][data-value]");
  if (choice) {
    trySet(choice.dataset.key, JSON.parse(choice.dataset.value));
    paint();
    return;
  }
  const moveSeg = event.target.closest("[data-move-seg]");
  if (moveSeg && view.selected) {
    const segmentId = model.place(state, model.tagById.get(view.selected)).segment;
    const order = model.activeSegments(state);
    const at = order.indexOf(segmentId);
    if (moveSeg.dataset.moveSeg === "left" && at > 0) model.moveSegment(state, segmentId, order[at - 1]);
    if (moveSeg.dataset.moveSeg === "right" && at < order.length - 1) model.moveSegment(state, segmentId, order[at + 2] ?? null);
    paint();
    return;
  }
  const moveBlock = event.target.closest("[data-move-block]");
  if (moveBlock && view.selected) {
    const blockId = model.place(state, model.tagById.get(view.selected)).block;
    const rows = model.visibleRows(state);
    const rowIndex = rows.findIndex((row) => row.includes(blockId));
    const row = rows[rowIndex];
    const action = moveBlock.dataset.moveBlock;
    if (action === "pin") model.toggleRightAlign(state, blockId);
    else if (action === "split") model.moveBlock(state, blockId, { rowAfter: row.find((id) => id !== blockId) });
    else if (action === "join") model.moveBlock(state, blockId, { after: rows[rowIndex - 1].at(-1) });
    else if (action === "up") {
      if (row.length > 1) model.moveBlock(state, blockId, { rowBefore: row.find((id) => id !== blockId) });
      else if (rowIndex > 0) model.moveBlock(state, blockId, { rowBefore: rows[rowIndex - 1][0] });
    } else if (action === "down") {
      if (row.length > 1) model.moveBlock(state, blockId, { rowAfter: row.find((id) => id !== blockId) });
      else if (rowIndex < rows.length - 1) model.moveBlock(state, blockId, { rowAfter: rows[rowIndex + 1][0] });
    }
    paint();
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
      return { problem: "这不是有效的 JSON。" };
    }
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
  if (!key || !["number", "text", "list", "color", "char", "json"].includes(kind)) return;
  const read = fieldValue(field);
  if (!read) {
    // An emptied field holds no value, so a refusal of what it held before no longer applies.
    showProblem(field, null);
    return;
  }
  if (read.problem) {
    showProblem(field, read.problem);
    return;
  }
  const problem = trySet(key, read.value);
  showProblem(field, problem && `claude-hud 不接受这个值：${problem}`);
  if (!problem) paint({ detail: false, whole: kind === "color" });
});
document.addEventListener("change", (event) => {
  const field = event.target;
  const kind = field.dataset?.kind;
  if (kind === "optional-toggle") {
    const key = field.dataset.key;
    const suggested = field.dataset.fallback ? Number(field.dataset.fallback) : NaN;
    // Switching on starts from the option's suggested value, or its smallest one if claude-hud refuses that.
    const start = [suggested, optionByKey.get(key)?.min].find((value) => Number.isFinite(value) && checkValue(key, value) === null);
    if (!field.checked) trySet(key, null);
    else if (start !== undefined) trySet(key, start);
    paint();
  } else if (["number", "text", "list", "char", "json"].includes(kind)) {
    // A value claude-hud refuses stays in its field with the reason beside it, instead of being replaced.
    if (!hasProblem(field)) paint();
  } else if (field.id === "width") {
    view.width = Number(field.value);
    paint({ detail: false, whole: false });
  }
});

$("#scenarios").addEventListener("click", (event) => {
  const button = event.target.closest("[data-scenario]");
  if (!button) return;
  view.scenario = button.dataset.scenario;
  paint({ detail: false, whole: false });
});
$("#term-theme").addEventListener("click", (event) => {
  const button = event.target.closest("[data-theme]");
  if (!button) return;
  view.theme = button.dataset.theme;
  paint({ detail: false });
});
$("#start-empty").addEventListener("click", () => {
  state = model.empty();
  view.selected = null;
  view.picked = false;
  paint();
});
$("#start-current").addEventListener("click", () => {
  state = model.fromCurrent();
  view.selected = null;
  view.picked = false;
  paint();
});
/** Shows or hides the box a config.json is pasted into. */
function showImport(show) {
  $("#import").hidden = !show;
  $("#import-open").setAttribute("aria-expanded", String(show));
  if (show) $("#import-text").focus();
}
$("#import-open").addEventListener("click", () => showImport($("#import").hidden));
$("#import-apply").addEventListener("click", () => importConfig($("#import-text").value));
$("#import-clear").addEventListener("click", clearImport);

// ---------- events: styles and the folded editor ----------

$("#styles-body").addEventListener("click", (event) => {
  const card = event.target.closest("[data-style]");
  if (card) applyStyle(card.dataset.style);
});

// Whether "自己调整" is open is part of the view, so it lasts across reloads. It is mirrored on <body> for the
// stylesheet, which shows the tray only while the editor is open.
const tune = $("#tune");
function syncTune() {
  view.tune = tune.open;
  document.body.dataset.tune = tune.open ? "open" : "closed";
}
function openTune() {
  tune.open = true;
  syncTune();
  save();
}
// The browser fires this after any change of `open`, the visitor's or the page's own, so it reads the element.
tune.addEventListener("toggle", () => {
  syncTune();
  save();
});
// The copy step's note links to the paste box, which lives in the folded editor.
$("#use-note").addEventListener("click", (event) => {
  if (!event.target.closest("#use-import")) return;
  openTune();
  showImport(true);
});

// ---------- the page's look ----------

/**
 * Puts a skin on the page: on <html data-skin>, which the stylesheet styles by, and in the list that picks it.
 * The skin in effect and view.skin can differ. view.skin is what the visitor picked from the list, and save() keeps
 * only that; a ?skin=<id> in the address shows its skin for the visit without being picked, so it is never saved,
 * however often the page saves for other reasons, and the visitor's own pick comes back without it.
 */
function showSkin(id) {
  document.documentElement.dataset.skin = id;
  $("#skin").value = id;
}

/** Drops ?skin= from the address once the visitor picks a skin, so that a reload shows their pick, not the address's. */
function forgetSkinParam() {
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has("skin")) return;
    url.searchParams.delete("skin");
    history.replaceState(history.state, "", url.href);
  } catch {
    // An address the browser will not rewrite keeps its ?skin=, whose skin a reload then shows again.
  }
}

$("#skin").addEventListener("change", (event) => {
  const id = event.target.value;
  if (!isSkin(id)) return;
  showSkin(id);
  view.skin = id;
  forgetSkinParam();
  save();
  // Fonts, borders and padding differ between skins, and the sticky HUD's height with them: it is measured now, and
  // again once the browser has drawn the new look.
  stageHeight();
  requestAnimationFrame(stageHeight);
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
    const where = side(piece, event);
    const order = model.activeSegments(state);
    const before = where === "before" ? piece.dataset.seg : order[order.indexOf(piece.dataset.seg) + 1] ?? null;
    return { mark: piece, cls: `drop-${where}`, apply: () => model.moveSegment(state, dragging.id, before === dragging.id ? order[order.indexOf(before) + 1] ?? null : before) };
  }
  const tailRow = event.target.closest("[data-tail]");
  if (tailRow) {
    return TAIL.includes(dragging.id) ? { mark: tailRow, cls: "drop-here", apply: () => model.moveBlock(state, dragging.id, { tail: true }) } : null;
  }
  const blockElement = event.target.closest("[data-block]");
  if (blockElement) {
    if (blockElement.dataset.block === dragging.id) return null;
    const where = side(blockElement, event);
    return { mark: blockElement, cls: `drop-${where}`, apply: () => model.moveBlock(state, dragging.id, { [where]: blockElement.dataset.block }) };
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
  paint();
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

/**
 * The tray's button and the copy step's button copy the same text. Where the browser refuses the clipboard, the
 * tray's button opens the tray, as it always has. The copy step's button may be pressed while the tray is hidden
 * with the editor, so it opens both, with the changes listed for copying by hand.
 */
function copyButton(button) {
  const label = button.textContent;
  button.addEventListener("click", async () => {
    // An empty HUD has nothing to copy; a script can still send a click to a disabled button.
    if (button.disabled) return;
    const text = exportText();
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
    if (done) button.textContent = "已复制";
    else if (button.id === "copy") {
      button.textContent = "复制失败，请展开托盘手动复制";
      showTray(true);
    } else {
      button.textContent = "复制失败，请从页面底部的托盘手动复制";
      openTune();
      showTray(true);
    }
    setTimeout(() => { button.textContent = label; }, 2400);
  });
}
copyButton($("#copy"));
copyButton($("#copy-main"));

// ---------- start ----------

$("#scenarios").innerHTML = SCENARIOS.map((entry) => `<button type="button" data-scenario="${escapeHtml(entry.id)}">${escapeHtml(entry.title)}</button>`).join("");
$("#notes").value = view.notes;
// Without styles the page has nothing to pick from, so copying becomes the first step.
if (STYLES.length === 0) {
  $("#styles").hidden = true;
  for (const number of $$("#use .step-n")) number.textContent = "1";
}
tune.open = view.tune;
syncTune();
// The skin in effect is the one the script in <head> put on the page before it was first drawn: ?skin=<id>, else
// view.skin, else the default. A page where that script never ran keeps the default its <html> was built with, and
// an <html> naming no skin this page has gets the visitor's own pick, or the default when they never picked.
const shownSkin = document.documentElement.dataset.skin;
showSkin(isSkin(shownSkin) ? shownSkin : view.skin ?? DEFAULT_SKIN);
if (pasted) {
  $("#import-text").value = JSON.stringify(pasted, null, 2);
  const problems = problemsOf(pasted);
  paintImportStatus(problems.length > 0 ? "正在用你之前贴入的设置。其中这几项 claude-hud 不会原样采用：" : "正在用你之前贴入的设置。", { problems });
}
paint();
// The sticky HUD's height, which the stylesheet works from, changes with the window too.
addEventListener("resize", stageHeight);
window.__builder = {
  // The model is made again whenever a config.json is pasted, so this reads the current one.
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
  exportText,
  hud: { ...hud, ...(configProblems ? { configProblems } : {}) },
  importConfig,
  lines: () => [...lastLines],
  applyStyle,
  // The lines a style's card drew; none for an id no card drew.
  styleLines: (id) => [...(cardLines.get(id) ?? [])],
  // The unchanged settings the copy states all the same, as [key, value] pairs; none unless the HUD is or began as a style.
  keeps: () => keeps().map((entry) => [entry.key, entry.value]),
  // The page's own look: the skin in effect, and the ids of every skin the list offers.
  skin: () => document.documentElement.dataset.skin,
  skins: () => [...SKINS]
};
// A slow start can outlast the boot check's timer; the page works now, so its warning must not stay up.
$("#boot-fail").hidden = true;
document.documentElement.dataset.ready = "1";
