// Joins claude-hud's own schema (every config key, its default, what it accepts and an English description)
// with the hand-written overlay (src/overlay.js) into the catalog the page and the model work from.
// Pure JavaScript and plain data: the same schema, overlay and styles always give the same catalog, and the
// catalog survives JSON.stringify, so tests can dump and compare it.
//
// The schema decides what exists; the overlay only groups and words it. Anything the overlay points at that
// the plugin no longer has is left out, and anything the plugin has that the overlay doesn't know still gets
// a control generated from its `accepts`. Each such mismatch is recorded in `notes` for the drift report.
// The ready-made styles (src/styles.js) are cleaned the same way: what a style names that the catalog lacks
// is left out of that style, with a note.
import { parseAccepts } from "./accepts.js";
import { OVERLAY } from "./overlay.js";
import { STYLES } from "./styles.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const includes = (list, value) => list.some((item) => same(item, value));
const show = (value) => (typeof value === "string" ? value : JSON.stringify(value));
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
/** A value as JSON gives it back, or undefined when JSON cannot carry it (a function, a cycle, nesting too deep). */
function jsonValue(value) {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}
/** A short rendering of anything for a note, whatever it is. */
function brief(value) {
  let text;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    // Nested too deep, or a type JSON refuses.
  }
  text ??= typeof value;
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}
/** Text cut to `max` UTF-16 units on a character boundary, the way the plugin measures and cuts it. */
function clip(text, max) {
  if (text.length <= max) return text;
  let out = "";
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    if (out.length + segment.length > max) break;
    out += segment;
  }
  return out;
}

// The element order and its companions are written by the layout board itself, never as options.
const BOARD_KEYS = ["elementOrder", "projectLineOrder", "display.mergeGroups", "display.rightAlign"];
const UNSORTED = { id: "unsorted", title: "未归类" };
// What a number the plugin leaves open-ended gets as its largest value when nothing narrows it.
const OPEN_MAX = 1000;

/** The schema as C1 describes it, from the plugin's config.ts and schema.ts modules. */
export function schemaFrom(configModule, schemaModule) {
  const descriptions = schemaModule?.DESCRIPTIONS ?? {};
  return configModule.configKeys().map((entry) => ({
    key: entry.key, default: entry.default, accepts: entry.accepts, freeText: entry.freeText, description: descriptions[entry.key] ?? ""
  }));
}

/** Whether a declarative `when` holds; `get` reads a key's current value. No condition always holds. */
export function holds(cond, get) {
  if (!cond) return true;
  const value = get(cond.key);
  if ("is" in cond) return same(value, cond.is);
  if ("in" in cond) return includes(cond.in, value);
  if ("not" in cond) return !same(value, cond.not);
  return true;
}

export function buildCatalog(schema, overlay = OVERLAY, styles = STYLES) {
  const notes = [];
  const note = (kind, where, detail) => notes.push({ kind, ...where, detail });
  const entries = new Map(schema.map((entry) => [entry.key, entry]));
  const specs = new Map(schema.map((entry) => [entry.key, parseAccepts(entry.accepts)]));
  const has = (key) => entries.has(key);
  const typeOf = (key) => specs.get(key)?.type;
  const isSwitch = (key) => typeOf(key) === "enum" && specs.get(key).values.length === 2 && [true, false].every((value) => specs.get(key).values.includes(value));
  const words = overlay.keys ?? {};

  const owner = {};
  // Own properties only, so a key named like "constructor" or "__proto__" is a key like any other.
  const owned = (key) => Object.hasOwn(owner, key);
  /** Gives a key to one owner. True when it now belongs to that owner, false when someone else has it. */
  const claim = (key, kind, tag) => {
    if (!has(key)) return false;
    if (owned(key)) return owner[key].tag !== undefined && owner[key].tag === tag;
    Object.defineProperty(owner, key, { value: tag === undefined ? { kind } : { kind, tag }, enumerable: true, writable: true, configurable: true });
    return true;
  };

  // ---------- first-line pieces and elements: what the plugin lists, worded by the overlay ----------

  const namesOf = (key) => (typeOf(key) === "order" ? specs.get(key).names : []);
  const segmentIds = namesOf("projectLineOrder");
  const blockIds = namesOf("elementOrder");
  const segmentWords = new Map((overlay.segments ?? []).map((segment) => [segment.id, segment]));
  const blockWords = new Map((overlay.blocks ?? []).map((block) => [block.id, block]));
  for (const id of segmentWords.keys()) if (!segmentIds.includes(id)) note("stale-overlay", { id }, `覆盖层写了第一行的「${id}」段，插件已经没有这一段。`);
  for (const id of blockWords.keys()) if (!blockIds.includes(id)) note("stale-overlay", { id }, `覆盖层写了元素「${id}」，插件已经没有这个元素。`);

  let firstLine = [...blockWords.values()].find((block) => block.firstLine && blockIds.includes(block.id))?.id;
  if (!firstLine && blockIds.length > 0) {
    firstLine = blockIds[0];
    note("stale-overlay", { id: firstLine }, `覆盖层没有说哪个元素画第一行，暂时当作「${firstLine}」。`);
  }

  const segments = segmentIds.map((id) => {
    const known = segmentWords.get(id);
    return { id, title: known?.title ?? id, known: Boolean(known), ...(known?.external ? { external: true } : {}) };
  });
  const blocks = blockIds.map((id) => {
    const known = blockWords.get(id);
    return {
      id, title: known?.title ?? id, known: Boolean(known),
      ...(id === firstLine ? { firstLine: true } : {}), ...(known?.tail ? { tail: true } : {})
    };
  });
  for (const segment of segments) if (!segment.known) note("unknown-segment", { id: segment.id }, `插件的第一行多了「${segment.id}」段，覆盖层还不认识它。`);

  // Each layout's own order of the pieces. A piece the overlay's list lacks goes right after the piece the
  // plugin lists before it, which is the best guess there is.
  const orderFor = (listed) => {
    const order = (listed ?? segmentIds).filter((id) => segmentIds.includes(id));
    segmentIds.forEach((id, index) => {
      if (order.includes(id)) return;
      const before = segmentIds.slice(0, index).reverse().find((other) => order.includes(other));
      order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
    });
    return order;
  };
  const segmentOrder = { expanded: orderFor(overlay.segmentOrder?.expanded), compact: orderFor(overlay.segmentOrder?.compact) };

  // ---------- controls ----------

  function condition(cond, key) {
    if (!cond || typeof cond.key !== "string") return undefined;
    if (!cond.key.startsWith("@") && !has(cond.key)) {
      note("stale-overlay", { key }, `「${key}」的显示条件依赖 ${cond.key}，插件已经没有这个设置，改为一直显示。`);
      return undefined;
    }
    const spec = specs.get(cond.key);
    const accepted = (value) => spec?.type !== "enum" || includes(spec.values, value);
    if ("in" in cond) {
      const kept = cond.in.filter(accepted);
      if (kept.length < cond.in.length) note("stale-overlay", { key }, `「${key}」的显示条件里有 ${cond.key} 已经不接受的取值。`);
      return kept.length > 0 ? { key: cond.key, in: kept } : undefined;
    }
    if ("is" in cond) {
      if (accepted(cond.is)) return { key: cond.key, is: cond.is };
      note("stale-overlay", { key }, `「${key}」的显示条件要求 ${cond.key} 为 ${show(cond.is)}，插件已经不接受这个取值，改为一直显示。`);
      return undefined;
    }
    if ("not" in cond) return accepted(cond.not) ? { key: cond.key, not: cond.not } : undefined;
    return undefined;
  }

  function choicesFor(key, spec, wording) {
    const hidden = (wording?.hide ?? []).filter((value) => includes(spec.values, value));
    const choices = [];
    for (const [value, label] of wording?.labels ?? []) {
      if (!includes(spec.values, value)) {
        note("stale-overlay", { key }, `覆盖层给 ${key} 的取值 ${show(value)} 写了说明，插件已经不接受这个取值。`);
        continue;
      }
      if (!includes(hidden, value)) choices.push([value, label]);
    }
    const unlabeled = [];
    for (const value of spec.values) {
      if (includes(hidden, value) || choices.some(([choice]) => same(choice, value))) continue;
      if (typeof value === "boolean") choices.push([value, value ? "开" : "关"]);
      else {
        choices.push([value, String(value)]);
        unlabeled.push(value);
      }
    }
    if (unlabeled.length > 0 && wording?.title !== undefined) {
      note("unlabeled-value", { key }, `${key} 的取值 ${unlabeled.map(show).join("、")} 没有中文说明，按原样显示。`);
    }
    return choices;
  }

  /** The smallest and largest number the page offers: the plugin's range, narrowed by the overlay. */
  function rangeFor(key, spec, wording, fallbackMax) {
    const low = spec.exclusiveMin ? Math.floor(spec.min) + 1 : spec.min;
    const high = spec.max ?? Infinity;
    let min = Math.max(low, wording?.min ?? low);
    let max = Math.min(high, wording?.max ?? high);
    if ((wording?.min ?? low) < low || (wording?.max ?? high) > high || min > max) {
      note("stale-overlay", { key }, `覆盖层给 ${key} 的范围超出了插件接受的范围，已按插件的范围收窄。`);
      if (min > max) [min, max] = [low, high];
    }
    if (max === Infinity) max = Math.max(fallbackMax, min);
    return { min, max };
  }

  function optionFor(key) {
    const entry = entries.get(key);
    const spec = specs.get(key);
    const wording = words[key];
    const described = typeof wording?.title === "string";
    if (!described) note("untranslated", { key }, `${key} 没有中文名称和说明，用的是插件的英文说明。`);
    const option = {
      key, title: described ? wording.title : key, desc: described ? wording.desc ?? "" : wording?.desc ?? entry.description ?? "",
      type: spec.type, source: described ? "overlay" : "upstream"
    };
    const extra = (field) => (wording?.[field] !== undefined ? { [field]: wording[field] } : {});
    const openMax = Math.max(OPEN_MAX, 10 * Math.abs(typeof entry.default === "number" ? entry.default : 0));
    // The overlay can only make a number stricter: some rules round what their words call "a number".
    const integer = spec.integer || wording?.integer === true;
    if (spec.type === "enum") option.choices = choicesFor(key, spec, wording);
    else if (spec.type === "number") Object.assign(option, rangeFor(key, spec, wording, openMax), { integer }, extra("unit"));
    else if (spec.type === "optionalNumber") {
      const range = rangeFor(key, spec, wording, openMax);
      const wanted = Math.min(range.max, Math.max(range.min, wording?.fallback ?? range.min));
      Object.assign(option, range, { integer, fallback: integer ? Math.round(wanted) : wanted }, extra("unit"), extra("placeholder"));
    } else if (spec.type === "text") Object.assign(option, { maxLength: spec.maxLength }, extra("placeholder"));
    else if (spec.type === "list") Object.assign(option, extra("placeholder"));
    else if (!["color", "char", "path"].includes(spec.type)) option.type = "json";
    if (option.type === "json") note("json-control", { key }, `看不懂 ${key} 接受什么（${entry.accepts}），只能让人直接填 JSON。`);
    const when = condition(wording?.when, key);
    if (when) option.when = when;
    return option;
  }

  // ---------- keys the board, the colour section and the file list own by their kind ----------

  const boardKeys = BOARD_KEYS.filter((key) => claim(key, "board"));
  const keysOfType = (type) => schema.map((entry) => entry.key).filter((key) => typeOf(key) === type);
  const fileKeys = keysOfType("path").filter((key) => claim(key, "file"));

  const colorKeys = keysOfType("color").filter((key) => claim(key, "color"));
  const colorRoles = [];
  for (const role of overlay.colorRoles ?? []) {
    if (!colorKeys.includes(role.key)) {
      note("stale-overlay", { key: role.key }, `覆盖层写了颜色 ${role.key}，插件已经没有这个颜色设置。`);
      continue;
    }
    colorRoles.push({ key: role.key, title: role.title, ...(role.desc ? { desc: role.desc } : {}) });
  }
  for (const key of colorKeys) {
    if (colorRoles.some((role) => role.key === key)) continue;
    note("untranslated", { key }, `颜色 ${key} 没有中文名称，用的是插件的英文说明。`);
    colorRoles.push({ key, title: key, ...(entries.get(key).description ? { desc: entries.get(key).description } : {}) });
  }

  const charKeys = keysOfType("char").filter((key) => claim(key, "bar"));
  const barChars = [];
  for (const bar of overlay.barChars ?? []) {
    if (!charKeys.includes(bar.key)) {
      note("stale-overlay", { key: bar.key }, `覆盖层写了 ${bar.key}，插件已经没有这个设置。`);
      continue;
    }
    barChars.push({ key: bar.key, title: bar.title, choices: [...bar.choices] });
  }
  for (const key of charKeys) {
    if (barChars.some((bar) => bar.key === key)) continue;
    note("untranslated", { key }, `${key} 没有中文名称，用的是插件的英文说明。`);
    barChars.push({ key, title: key, choices: [] });
  }

  // Swatches only offer colour names every colour key accepts.
  const named = colorKeys.length > 0 ? colorKeys.map((key) => specs.get(key).named).reduce((all, list) => all.filter((name) => list.includes(name))) : [];
  const namedColors = [];
  for (const [name, label] of overlay.namedColors ?? []) {
    if (named.includes(name)) namedColors.push([name, label]);
    else note("stale-overlay", { id: name }, `插件的颜色已经不接受「${name}」这个名字。`);
  }
  const unnamed = named.filter((name) => !namedColors.some(([known]) => known === name));
  if (unnamed.length > 0) note("unlabeled-value", { key: colorKeys[0] }, `颜色名 ${unnamed.join("、")} 没有中文说明，按原样显示。`);
  namedColors.push(...unnamed.map((name) => [name, name]));
  const numberedColors = colorKeys.length > 0
    ? (overlay.numberedColors ?? []).filter(([number]) => Number.isInteger(number) && number >= 0 && number <= 255).map(([number, label]) => [number, label])
    : [];

  // ---------- the overlay's tags ----------

  const groupIds = new Set((overlay.groups ?? []).map((group) => group.id));
  const free = (key) => has(key) && !owned(key);
  const gone = (key) => (has(key) ? "已经归别处管了" : "在插件里已经没有了");
  const tags = [];
  for (const wanted of overlay.tags ?? []) {
    const title = wanted.title ?? wanted.id;
    const stale = (detail) => note("stale-overlay", { id: wanted.id }, `标签「${title}」${detail}`);
    // Everything is checked before anything is claimed, so a tag that is left out leaves its keys free.
    if (tags.some((tag) => tag.id === wanted.id)) {
      stale("和前面的标签同名，只保留前面那个。");
      continue;
    }
    if (wanted.flag !== undefined && !(isSwitch(wanted.flag) && free(wanted.flag))) {
      stale(`的开关 ${wanted.flag} ${isSwitch(wanted.flag) ? gone(wanted.flag) : "在插件里已经不是一个开关"}，这个标签先拿掉。`);
      continue;
    }
    if (wanted.textKey !== undefined && !(typeOf(wanted.textKey) === "text" && free(wanted.textKey))) {
      stale(`的文字设置 ${wanted.textKey} ${typeOf(wanted.textKey) === "text" ? gone(wanted.textKey) : "在插件里已经不是文字"}，这个标签先拿掉。`);
      continue;
    }
    const segment = segmentIds.includes(wanted.segment) ? wanted.segment : undefined;
    if (wanted.segment !== undefined && !segment) stale(`所在的第一行「${wanted.segment}」段在插件里已经没有了。`);
    const block = blockIds.includes(wanted.block) ? wanted.block : undefined;
    if (wanted.block !== undefined && !block) stale(`所在的元素「${wanted.block}」在插件里已经没有了。`);
    if (!wanted.fixed && !segment && !block) {
      stale("在插件里已经没有可以出现的位置，先拿掉。");
      continue;
    }
    if (wanted.flag === undefined && wanted.textKey === undefined && !block) {
      stale("没有开关可用，先拿掉。");
      continue;
    }

    const tag = { id: wanted.id, group: groupIds.has(wanted.group) ? wanted.group : UNSORTED.id, title, desc: wanted.desc ?? "" };
    if (segment) tag.segment = segment;
    if (block) tag.block = block;
    if (wanted.blockWhen && segment && block) {
      const { key, is } = wanted.blockWhen;
      const accepted = key.startsWith("@") || (has(key) && (typeOf(key) !== "enum" || includes(specs.get(key).values, is)));
      if (accepted) tag.blockWhen = { key, is };
      else stale(`决定它放在哪里的 ${key} 在插件里已经变了，多行布局下先当作单独一块。`);
    }
    if (wanted.flag !== undefined) {
      tag.flag = wanted.flag;
      claim(tag.flag, "flag", tag.id);
    }
    if (wanted.textKey !== undefined) {
      tag.textKey = wanted.textKey;
      claim(tag.textKey, "text", tag.id);
      // Adding the tag has to put some text in, or it would stay off.
      const wording = typeof wanted.defaultText === "string" && wanted.defaultText !== "" ? wanted.defaultText : title;
      tag.defaultText = clip(wording, specs.get(tag.textKey).maxLength);
    }
    if (wanted.fixed) tag.fixed = true;
    if (wanted.compactAlways) tag.compactAlways = true;
    // Its keys also change something outside its own place; the drift report looks for tags that do so unannounced.
    if (wanted.elsewhere) tag.elsewhere = true;

    tag.options = [];
    for (const key of wanted.options ?? []) {
      if (key.startsWith("@")) {
        // A builder-only choice of where the tag lives, which only means something while it has both places.
        if (tag.blockWhen?.key === key) {
          const wording = words[key] ?? {};
          tag.options.push({ key, title: wording.title ?? key, desc: wording.desc ?? "", type: "enum", choices: (wording.labels ?? []).map(([value, label]) => [value, label]), source: "overlay" });
        } else stale(`的 ${key} 只在它既能在第一行、又能单独一块时才有意义。`);
        continue;
      }
      if (claim(key, "option", tag.id)) tag.options.push(optionFor(key));
      else stale(`的选项 ${key} ${gone(key)}。`);
    }
    const off = {};
    for (const [key, value] of Object.entries(wanted.off ?? {})) {
      if (has(key) && typeOf(key) === "enum" && !includes(specs.get(key).values, value)) stale(`拿掉时要把 ${key} 设成 ${show(value)}，插件已经不接受这个取值。`);
      else if (claim(key, "off", tag.id)) off[key] = value;
      else stale(`拿掉时要关掉的 ${key} ${gone(key)}。`);
    }
    if (Object.keys(off).length > 0) tag.off = off;
    tags.push(tag);
  }

  const globals = [];
  for (const key of overlay.globals ?? []) {
    if (!has(key)) note("stale-overlay", { key }, `整体设置 ${key} 在插件里已经没有了。`);
    else if (claim(key, "global")) globals.push(optionFor(key));
  }

  // ---------- elements and pieces nobody places: tags of their own ----------

  const placedSegments = new Set(tags.map((tag) => tag.segment).filter(Boolean));
  const placedBlocks = new Set(tags.map((tag) => tag.block).filter(Boolean));
  const loose = [
    ...blockIds.filter((id) => id !== firstLine && !placedBlocks.has(id)),
    ...segmentIds.filter((id) => !placedSegments.has(id) && !segmentWords.get(id)?.external)
  ].filter((id, index, all) => all.indexOf(id) === index);
  for (const id of loose) {
    const block = blockIds.includes(id) && id !== firstLine && !placedBlocks.has(id);
    const segment = segmentIds.includes(id) && !placedSegments.has(id) && !segmentWords.get(id)?.external;
    const switchKey = `display.show${id.charAt(0).toUpperCase()}${id.slice(1)}`;
    const flag = isSwitch(switchKey) && !owned(switchKey) ? switchKey : undefined;
    if (!block && !flag) {
      note("unknown-segment", { id }, `第一行的「${id}」段没有找到开关（${switchKey}），页面上没法加它。`);
      continue;
    }
    const tagId = tags.some((tag) => tag.id === id) ? `${id}-auto` : id;
    const tag = {
      id: tagId, group: UNSORTED.id, title: blockWords.get(id)?.title ?? segmentWords.get(id)?.title ?? id,
      desc: flag ? entries.get(flag).description ?? "" : "", auto: true,
      ...(segment ? { segment: id } : {}), ...(block ? { block: id } : {}), ...(flag ? { flag } : {}), options: []
    };
    if (flag) claim(flag, "flag", tagId);
    note("auto-tag", { id: tagId }, `「${id}」没有对应的标签，自动生成了一个${flag ? `（开关 ${flag}）` : "（没有开关，放进元素顺序就会画）"}。`);
    tags.push(tag);
  }

  // ---------- whatever is left ----------

  const unsorted = [];
  for (const entry of schema) {
    if (owned(entry.key)) continue;
    claim(entry.key, "unsorted");
    note("unsorted-key", { key: entry.key }, `${entry.key} 没有归到任何标签或整体设置，列在「未归类」里。`);
    unsorted.push(optionFor(entry.key));
  }

  const groups = (overlay.groups ?? []).map((group) => ({ id: group.id, title: group.title }));
  if (tags.some((tag) => tag.group === UNSORTED.id)) groups.push({ ...UNSORTED });

  // ---------- ready-made styles ----------

  const keys = schema.map((entry) => entry.key);
  const cleaned = cleanStyles(styles, { keys, tags, blocks, segments, boardKeys, fileKeys });
  notes.push(...cleaned.notes);
  // Every style sets these, to its own value or the plugin's default, so that going from one style to another
  // leaves nothing of the first: the look of the whole HUD, and anything some style sets. A setting no style
  // touches keeps the value the config has.
  const reset = new Set([
    ...["lineLayout", "showSeparators"].filter((key) => has(key)),
    ...colorRoles.map((role) => role.key),
    ...barChars.map((bar) => bar.key),
    ...cleaned.styles.flatMap((style) => Object.keys(style.set)).filter((key) => !key.startsWith("@"))
  ]);
  const styleKeys = keys.filter((key) => reset.has(key));

  return {
    schema, keys, segments, segmentOrder, blocks, groups, tags, globals, unsorted,
    colorRoles, barChars, namedColors, numberedColors, boardKeys, fileKeys, owner, styles: cleaned.styles, styleKeys, notes
  };
}

// ---------- ready-made styles ----------

const STYLE_FIELDS = ["id", "name", "blurb", "plain", "tags", "rows", "line", "rightAlign", "set"];
// The page puts ids into attributes and selectors, so they stay plain words.
const STYLE_ID = /^[\w-]+$/;
const usable = (text) => typeof text === "string" && text.trim() !== "";

/**
 * The styles made safe for one catalog, in order, each with every field present. Whatever a style names that
 * the catalog does not have, or that a style may not write, is left out with a `stale-style` note: unknown
 * tags, elements and first-line pieces, keys the plugin does not have, the board's keys and file paths,
 * anything listed twice, and anything but its words on a style that stands for the plugin's defaults. A style
 * without a usable id, name or blurb, or with the id of an earlier one, is left out whole. Values are kept as
 * JSON gives them back; whether the plugin accepts them is for the model, which skips what it refuses.
 * Cleaning a cleaned style changes nothing.
 */
export function cleanStyles(list, catalog) {
  const notes = [];
  const styles = [];
  const note = (where, detail) => notes.push({ kind: "stale-style", ...where, detail });
  if (!Array.isArray(list)) {
    note({}, "样式表不是一个列表，一套样式也用不了。");
    return { styles, notes };
  }
  const tagIds = new Set(catalog.tags.map((tag) => tag.id));
  const blockIds = new Set(catalog.blocks.map((block) => block.id));
  const segmentIds = new Set(catalog.segments.map((segment) => segment.id));
  const keys = new Set(catalog.keys);
  const board = new Set(catalog.boardKeys);
  const files = new Set(catalog.fileKeys);
  // A builder-only "@" choice only means something while some tag is placed by it.
  const choices = new Set(catalog.tags.flatMap((tag) => [tag.blockWhen?.key, ...tag.options.map((option) => option.key)])
    .filter((key) => typeof key === "string" && key.startsWith("@")));
  const known = (id, ids) => typeof id === "string" && ids.has(id);

  list.forEach((wanted, index) => {
    const id = isObject(wanted) && typeof wanted.id === "string" && STYLE_ID.test(wanted.id) ? wanted.id : undefined;
    if (id === undefined || !usable(wanted.name) || !usable(wanted.blurb)) {
      note(id === undefined ? {} : { id }, `第 ${index + 1} 套样式没有可用的 id、名称或说明，整套不用。`);
      return;
    }
    const say = (detail) => note({ id }, `样式「${wanted.name}」${detail}`);
    if (styles.some((style) => style.id === id)) {
      say(`的 id「${id}」和前面的样式重复，只保留前面那套。`);
      return;
    }
    const style = { id, name: wanted.name, blurb: wanted.blurb, plain: wanted.plain === true, tags: [], rows: [], line: [], rightAlign: [], set: {} };
    styles.push(style);
    for (const field of Object.keys(wanted)) if (!STYLE_FIELDS.includes(field)) say(`有一个不认识的字段 ${brief(field)}，不用它。`);
    if (wanted.plain !== undefined && typeof wanted.plain !== "boolean") say("的 plain 不是 true 或 false，当作不是插件默认的样子。");
    if (style.plain) {
      // The plugin's defaults are the whole style; anything else it lists could only contradict them.
      const lists = (value) => value !== undefined && !(Array.isArray(value) && value.length === 0) && !(isObject(value) && Object.keys(value).length === 0);
      for (const field of ["tags", "rows", "line", "rightAlign", "set"]) if (lists(wanted[field])) say(`就是插件默认的样子，不该再写 ${field}，这部分不用。`);
      return;
    }

    const listOf = (field) => {
      if (wanted[field] === undefined) return [];
      if (Array.isArray(wanted[field])) return wanted[field];
      say(`的 ${field} 不是列表，这部分不用。`);
      return [];
    };
    for (const tagId of listOf("tags")) {
      if (!known(tagId, tagIds)) say(`用到的标签「${brief(tagId)}」插件里已经没有了，先不加它。`);
      else if (style.tags.includes(tagId)) say(`把标签「${tagId}」写了两次，只算一次。`);
      else style.tags.push(tagId);
    }
    const listed = new Set();
    for (const row of listOf("rows")) {
      if (!Array.isArray(row)) {
        say("的 rows 里有一行不是列表，这一行不用。");
        continue;
      }
      const kept = [];
      for (const blockId of row) {
        if (!known(blockId, blockIds)) say(`排了元素「${brief(blockId)}」，插件已经没有这个元素。`);
        else if (listed.has(blockId)) say(`把元素「${blockId}」排了两次，只保留第一次。`);
        else {
          listed.add(blockId);
          kept.push(blockId);
        }
      }
      if (kept.length > 0) style.rows.push(kept);
    }
    for (const segmentId of listOf("line")) {
      if (!known(segmentId, segmentIds)) say(`排了第一行的「${brief(segmentId)}」段，插件已经没有这一段。`);
      else if (style.line.includes(segmentId)) say(`把第一行的「${segmentId}」段排了两次，只保留第一次。`);
      else style.line.push(segmentId);
    }
    for (const blockId of listOf("rightAlign")) {
      if (!known(blockId, blockIds)) say(`让元素「${brief(blockId)}」靠右，插件已经没有这个元素。`);
      else if (style.rightAlign.includes(blockId)) say(`让元素「${blockId}」靠右写了两次，只算一次。`);
      else style.rightAlign.push(blockId);
    }

    if (wanted.set !== undefined && !isObject(wanted.set)) say("的 set 不是一组设置，这部分不用。");
    for (const [key, value] of Object.entries(isObject(wanted.set) ? wanted.set : {})) {
      if (key.startsWith("@") ? !choices.has(key) : !keys.has(key)) {
        say(key.startsWith("@") ? `设置了 ${key}，已经没有标签用到这个选择。` : `设置了 ${key}，插件已经没有这个设置。`);
        continue;
      }
      // The board writes the order keys from the rows and pieces, and file paths are never part of the page.
      if (board.has(key)) {
        say(`直接设置了 ${key}，这一项由版面决定，样式要用 rows、line 和 rightAlign 来写。`);
        continue;
      }
      if (files.has(key)) {
        say(`设置了文件路径 ${key}，样式不写文件路径。`);
        continue;
      }
      const kept = jsonValue(value);
      if (kept === undefined) say(`给 ${key} 的取值没法写进设置，不用它。`);
      // Keys named like object members are keys like any other.
      else Object.defineProperty(style.set, key, { value: kept, enumerable: true, writable: true, configurable: true });
    }
  });
  return { styles, notes };
}
