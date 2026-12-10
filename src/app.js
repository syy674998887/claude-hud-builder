// The builder page. Runs claude-hud's own renderer in the browser, so the preview is the real thing.
import { renderLines } from "hud/render/index.ts";
import { checkValue, mergeConfig } from "hud/config.ts";
import { setLanguage } from "hud/i18n/index.ts";
import { getUsageFromStdin, isContextUnreported } from "hud/stdin.ts";
import { ansiToHtml, escapeHtml, xterm256 } from "./ansi.js";
import { BAR_CHARS, BLOCKS, COLOR_ROLES, GLOBALS, NAMED_COLORS, NUMBERED_COLORS, SEGMENTS, TAG_GROUPS, TAGS } from "./defs.js";
import { createModel, getPath, TAIL } from "./model.js";
import { makeDemo, renderHud, SCENARIOS } from "./sim.js";

const boot = window.HUD_BUILDER;
const hud = { renderLines, mergeConfig, setLanguage, getUsageFromStdin, isContextUnreported };
const model = createModel({ base: boot.base, allKeys: boot.allKeys });
const now = Date.now();
const demo = makeDemo(now);
const STORE = "claude-hud-builder-v1";
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const blockTitle = (id) => BLOCKS.find((block) => block.id === id).title;
const segmentTitle = (id) => SEGMENTS.find((segment) => segment.id === id).title;

let state = model.empty();
let view = { scenario: "normal", width: 140, theme: "dark", selected: null, notes: "" };

// ---------- preview ----------

function draw() {
  const preview = $("#preview");
  let lines;
  try {
    const patch = SCENARIOS.find((entry) => entry.id === view.scenario).patch(now);
    lines = renderHud(hud, model.raw(state), { demo, patch, width: view.width, now });
  } catch (error) {
    preview.innerHTML = `<span class="ln stage-empty">预览出错：${escapeHtml(error.message)}</span>`;
    return [];
  }
  preview.innerHTML = lines.length > 0
    ? lines.map((line) => `<span class="ln">${ansiToHtml(line)}</span>`).join("")
    : `<span class="ln stage-empty">${anythingOn() ? "加进来的内容在这个示例状态下都不出现，换一个示例状态看看。" : "还是空的。点下面的标签，把想看的东西加进来。"}</span>`;
  return lines;
}
const anythingOn = () => TAGS.some((tag) => model.isOn(state, tag.id));

// ---------- palette ----------

function paintPalette() {
  $("#palette-body").innerHTML = TAG_GROUPS.map((group) => `
<div class="tag-group">
<h3>${group.title}</h3>
<div class="tags">${TAGS.filter((tag) => tag.group === group.id).map((tag) => {
    const on = model.isOn(state, tag.id);
    return `<span class="tag${on ? " on" : ""}${view.selected === tag.id ? " sel" : ""}"><button type="button" class="tag-main" data-tag="${tag.id}" aria-pressed="${on}" title="${escapeHtml(tag.desc)}">${escapeHtml(tag.title)}</button>${on ? `<button type="button" class="tag-x" data-remove="${tag.id}" aria-label="拿掉${escapeHtml(tag.title)}">×</button>` : ""}</span>`;
  }).join("")}</div>
</div>`).join("");
}

// ---------- board ----------

const tagsIn = (predicate) => TAGS.filter((tag) => model.isOn(state, tag.id) && predicate(model.place(state, tag), tag));
const tagButton = (tag) => `<span role="button" tabindex="0" class="chip${view.selected === tag.id ? " sel" : ""}" data-tag="${tag.id}" aria-pressed="${view.selected === tag.id}">${escapeHtml(tag.title)}</span>`;

function projectBlockHtml() {
  const custom = model.tagById.get("custom");
  const customOn = model.isOn(state, "custom");
  const customFirst = model.get(state, "display.customLinePosition") === "first";
  const fixedChip = customOn ? `<span class="piece fixed" title="自定义文字只能放在开头或结尾，在它的细节里选">${tagButton(custom)}</span>` : "";
  const pieces = model.activeSegments(state).map((segmentId) => {
    const members = tagsIn((spot) => spot.segment === segmentId);
    return `<span class="piece" draggable="true" data-seg="${segmentId}" aria-label="${escapeHtml(segmentTitle(segmentId))}，可以拖动"><span class="grip" aria-hidden="true">⋮⋮</span>${members.map(tagButton).join("")}</span>`;
  }).join("");
  return `${customFirst ? fixedChip : ""}${pieces}${customFirst ? "" : fixedChip}`;
}

function blockHtml(blockId) {
  if (blockId === "project") {
    return `<div class="block block-line1" draggable="true" data-block="project" aria-label="第一行，可以整行拖动"><span class="grip" aria-hidden="true">⋮⋮</span><span class="pieces">${projectBlockHtml()}</span></div>`;
  }
  const members = tagsIn((spot) => spot.block === blockId);
  const right = state.rightAlign.includes(blockId) ? '<span class="pin" title="从这里开始贴右">贴右</span>' : "";
  return `<div class="block" draggable="true" data-block="${blockId}" aria-label="${escapeHtml(blockTitle(blockId))}，可以拖动"><span class="grip" aria-hidden="true">⋮⋮</span>${members.map(tagButton).join("")}${right}</div>`;
}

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
  const rowsHtml = rows.map((row, index) => `${gap(`data-gap-before="${row[0]}"`)}
<div class="row" data-row-last="${row.at(-1)}"><span class="row-n">第 ${index + 1} 行</span><div class="row-cells">${row.map(blockHtml).join("")}</div></div>`).join("");
  const filesRow = model.isOn(state, "git") && model.get(state, "gitStatus.showFileStats")
    ? '<div class="row row-fixed"><span class="row-n">固定</span><div class="row-cells"><span class="fixed-note">Git 改动的文件列表，总在各行之后</span></div></div>'
    : "";
  const tailRow = `<div class="row row-tail" data-tail="1"><span class="row-n">最后</span><div class="row-cells">${tail.map(blockHtml).join("")}<span class="fixed-note">${tail.length > 0 ? "这两项默认排在最后；拖到上面的行里可以换位置" : "会话令牌和压缩次数可以拖回这里"}</span></div></div>`;
  const showTail = tail.length > 0 || TAIL.some((id) => model.activeBlocks(state).has(id));
  board.innerHTML = `<div class="rows">${rowsHtml}${rows.length > 0 ? gap('data-gap-end="1"') : ""}${filesRow}${showTail ? tailRow : ""}</div>`;
}

// ---------- controls shared by the detail panel and the whole-HUD section ----------

function controlHtml(option) {
  const value = model.get(state, option.key);
  const current = option.key.startsWith("@") ? undefined : getPath(boot.base, option.key);
  const id = `opt-${option.key.replace(/[^a-zA-Z0-9]/g, "-")}`;
  let control = "";
  if (option.type === "enum") {
    control = `<div class="choices" role="group" aria-label="${escapeHtml(option.title)}">${option.choices.map(([choice, label]) =>
      `<button type="button" class="choice" data-key="${option.key}" data-value="${escapeHtml(JSON.stringify(choice))}" aria-pressed="${same(choice, value)}">${escapeHtml(label)}${current !== undefined && same(choice, current) ? '<i class="now">现在</i>' : ""}</button>`).join("")}</div>`;
  } else if (option.type === "number") {
    control = `<span class="field"><input type="number" id="${id}" data-key="${option.key}" data-kind="number" min="${option.min}" max="${option.max}" value="${value}">${option.unit ? `<span class="unit">${option.unit}</span>` : ""}</span>`;
  } else if (option.type === "optionalNumber") {
    control = `<span class="field"><label class="check"><input type="checkbox" data-key="${option.key}" data-kind="optional-toggle" data-fallback="${option.fallback ?? 200000}" ${value === null ? "" : "checked"}>启用</label>${value === null ? "" : `<input type="number" id="${id}" data-key="${option.key}" data-kind="number" min="${option.min}" max="${option.max}" value="${value}">`}${option.unit && value !== null ? `<span class="unit">${option.unit}</span>` : ""}</span>`;
  } else if (option.type === "text") {
    control = `<input type="text" id="${id}" data-key="${option.key}" data-kind="text" maxlength="${option.maxLength}" value="${escapeHtml(value ?? "")}" placeholder="${escapeHtml(option.placeholder ?? "")}">`;
  } else if (option.type === "list") {
    control = `<input type="text" id="${id}" data-key="${option.key}" data-kind="list" value="${escapeHtml((value ?? []).join(", "))}" placeholder="${escapeHtml(option.placeholder ?? "")}">`;
  }
  return `<div class="option"><label class="option-title" ${["number", "text", "list"].includes(option.type) ? `for="${id}"` : ""}>${escapeHtml(option.title)}</label>${control}${option.desc ? `<p class="option-desc">${escapeHtml(option.desc)}</p>` : ""}</div>`;
}
const visibleOptions = (options) => options.filter((option) => !option.when || option.when((key) => model.get(state, key)));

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
  const options = visibleOptions(tag.options);
  panel.innerHTML = `<div class="detail-head"><h3>${escapeHtml(tag.title)}</h3><button type="button" class="link" data-remove="${tag.id}">从 HUD 拿掉</button></div>
<p class="detail-desc">${escapeHtml(tag.desc)}</p>
${options.map(controlHtml).join("")}
${positionHtml(tag)}`;
}

// ---------- whole-HUD settings ----------

const NAMED_VAR = { red: "red", green: "green", yellow: "yellow", magenta: "magenta", cyan: "cyan", brightBlue: "bblue", brightMagenta: "bmagenta" };
const cssColor = (value) => (typeof value === "number" ? xterm256(value) : value === "dim" ? "var(--t-fg)" : value.startsWith("#") ? value : `var(--t-${NAMED_VAR[value]})`);

function paintWhole() {
  const globals = visibleOptions(GLOBALS).map(controlHtml).join("");
  const roles = COLOR_ROLES.map((role) => {
    const value = model.get(state, role.key);
    const current = getPath(boot.base, role.key);
    const swatch = ([choice, name]) => `<button type="button" class="sw" data-key="${role.key}" data-value="${escapeHtml(JSON.stringify(choice))}" aria-pressed="${same(choice, value)}" title="${escapeHtml(String(choice))}"><i style="background:${cssColor(choice)};opacity:${choice === "dim" ? 0.55 : 1}"></i>${name}${same(choice, current) ? '<i class="now">现在</i>' : ""}</button>`;
    const custom = typeof value === "string" && value.startsWith("#");
    return `<div class="role"><div class="role-name">${escapeHtml(role.title)}${role.desc ? `<span>${escapeHtml(role.desc)}</span>` : ""}</div>
<div class="swatches">${[...NAMED_COLORS, ...NUMBERED_COLORS].map(swatch).join("")}<label class="sw sw-hex${custom ? " on" : ""}">自选<input type="color" data-key="${role.key}" data-kind="color" value="${custom ? value : "#7aa2f7"}" aria-label="${escapeHtml(role.title)}自选颜色"></label></div></div>`;
  }).join("");
  const bars = BAR_CHARS.map((bar) => {
    const value = model.get(state, bar.key);
    const current = getPath(boot.base, bar.key);
    return `<div class="role"><div class="role-name">${escapeHtml(bar.title)}</div><div class="swatches">${[...new Set([current, ...bar.choices])].map((char) =>
      `<button type="button" class="sw sw-char" data-key="${bar.key}" data-value="${escapeHtml(JSON.stringify(char))}" aria-pressed="${same(char, value)}">${escapeHtml(char.repeat(4))}${same(char, current) ? '<i class="now">现在</i>' : ""}</button>`).join("")}</div></div>`;
  }).join("");
  $("#whole-body").innerHTML = `${globals}
<h3 class="sub">颜色</h3>
<p class="hint">色块是常见终端配色的近似值，实际颜色由你的终端主题决定；「自选」选出的颜色是准确的。</p>
${roles}${bars}
<p class="hint files">还有两项只能手改配置文件，不在这里：display.externalUsagePath 和 display.externalUsageWritePath，它们是外部用量快照的文件路径。</p>`;
}

// ---------- tray ----------

function changes() {
  return model.diff(state).map(([key, value]) => ({ key, value, problem: checkValue(key, value) }));
}
const lineOf = (entry) => `${entry.key}=${JSON.stringify(entry.value)}`;

function paintTray() {
  const list = changes();
  const built = anythingOn();
  $("#tray-label").innerHTML = built ? `和现在相比改了<b id="tray-n">${list.length}</b>项` : "HUD 还是空的，先加几个标签";
  $("#copy").disabled = !built;
  $("#picks").innerHTML = list.length === 0
    ? '<li class="none">和你现在的设置没有差别。</li>'
    : list.map((entry) => `<li><code>${escapeHtml(lineOf(entry))}</code>${entry.problem ? `<span class="bad">${escapeHtml(entry.problem)}</span>` : ""}</li>`).join("");
}

function exportText() {
  const list = changes().filter((entry) => !entry.problem);
  const lines = [`claude-hud 选择（${list.length} 项，照着这些设置，HUD 就是预览里的样子）`, ...list.map(lineOf)];
  if (view.notes.trim()) lines.push(`备注：${view.notes.trim()}`);
  return lines.join("\n");
}

// ---------- everything together ----------

function paint({ detail = true, whole = true } = {}) {
  draw();
  paintPalette();
  paintBoard();
  if (detail) paintDetail();
  if (whole) paintWhole();
  paintTray();
  for (const button of $$("#scenarios button")) button.setAttribute("aria-pressed", String(button.dataset.scenario === view.scenario));
  $("#scenario-note").textContent = SCENARIOS.find((entry) => entry.id === view.scenario).note;
  for (const button of $$("#term-theme button")) button.setAttribute("aria-pressed", String(button.dataset.theme === view.theme));
  document.body.dataset.term = view.theme;
  $("#width").value = String(view.width);
  // The side panel sticks just below the HUD, whose height changes with what is on it.
  document.documentElement.style.setProperty("--stage-h", `${$("#stage").offsetHeight}px`);
  save();
}

function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ state, view }));
  } catch {
    // Storage can be unavailable for local files; the page still works.
  }
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "null");
    if (saved?.state?.rows && saved?.state?.opts) {
      state = saved.state;
      view = { ...view, ...saved.view };
    }
  } catch {
    // A broken saved state is simply ignored.
  }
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
    model.setOption(state, choice.dataset.key, JSON.parse(choice.dataset.value));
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

// Typing must not rebuild the field being typed in, so text and number fields repaint everything else.
document.addEventListener("input", (event) => {
  const field = event.target;
  if (field.id === "notes") {
    view.notes = field.value;
    save();
    return;
  }
  const key = field.dataset?.key;
  if (!key) return;
  const kind = field.dataset.kind;
  if (kind === "number") {
    if (field.value === "") return;
    const number = Math.min(Number(field.max), Math.max(Number(field.min), Math.round(Number(field.value))));
    if (Number.isFinite(number)) model.setOption(state, key, number);
  } else if (kind === "text") model.setOption(state, key, field.value);
  else if (kind === "list") model.setOption(state, key, [...new Set(field.value.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean))]);
  else if (kind === "color") model.setOption(state, key, field.value);
  else return;
  paint({ detail: false, whole: kind === "color" });
});
document.addEventListener("change", (event) => {
  const field = event.target;
  if (field.dataset?.kind === "optional-toggle") {
    model.setOption(state, field.dataset.key, field.checked ? Number(field.dataset.fallback) : null);
    paint();
  } else if (field.dataset?.kind === "number" || field.dataset?.kind === "text" || field.dataset?.kind === "list") {
    paint();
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
  paint();
});
$("#start-current").addEventListener("click", () => {
  state = model.fromCurrent();
  view.selected = null;
  paint();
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

$("#tray-toggle").addEventListener("click", () => {
  const open = $("#tray").classList.toggle("open");
  $("#tray-toggle").setAttribute("aria-expanded", String(open));
});
const copyButton = $("#copy");
copyButton.addEventListener("click", async () => {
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
  copyButton.textContent = done ? "已复制" : "复制失败，请展开托盘手动复制";
  if (!done) $("#tray").classList.add("open");
  setTimeout(() => { copyButton.textContent = "复制选择"; }, 2400);
});

// ---------- start ----------

$("#scenarios").innerHTML = SCENARIOS.map((entry) => `<button type="button" data-scenario="${entry.id}">${entry.title}</button>`).join("");
restore();
$("#notes").value = view.notes;
paint();
window.__builder = { model, getState: () => state, exportText, hud };
document.documentElement.dataset.ready = "1";
