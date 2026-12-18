// The builder's state and the claude-hud config it stands for. Pure JavaScript, no DOM.
//
// The model works from the catalog (src/catalog.js): which tags, elements and first-line pieces exist, and
// the few layout facts the overlay records about them. It names no tag, element or piece itself, so a plugin
// release that adds or drops one only changes the catalog.
//
// State is a thin overlay on the config in effect now:
//   opts            option key -> value, only where it differs from the config in effect
//   rows            arrays of element ids, top to bottom; elements whose tags are all off stay parked in place
//   segments        every first-line piece, in the order the current layout draws them
//   rightAlign      elements that start a right-aligned run in their row
//   costPlacement   the builder's own "@costPlacement" choice; each "@name" choice lives in state.name
//
// A ready-made style (catalog.styles) is not a state of its own: styled() builds the state for it with the
// same actions the page offers, so whatever a style turns into is a state like any other.
import { holds } from "./catalog.js";
import { OVERLAY } from "./overlay.js";

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
/** A value as JSON gives it back, or undefined when JSON cannot carry it (a function, a cycle, a BigInt). */
function jsonValue(value) {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}
/** Deep equality of JSON data, whatever order an object's keys come in. */
function equal(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => equal(item, b[index]));
  if (!isObject(a) || !isObject(b)) return false;
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => Object.hasOwn(b, name) && equal(a[name], b[name]));
}

export const getPath = (source, key) => key.split(".").reduce((node, part) => (isObject(node) ? node[part] : undefined), source);
export function setPath(target, key, value) {
  const parts = key.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    if (!isObject(node[part])) node[part] = {};
    node = node[part];
  }
  node[parts.at(-1)] = value;
}

// The elements that print on their own last lines unless they are given a place. The model reads them from
// its catalog; this list is for code that has no catalog at hand.
export const TAIL = OVERLAY.blocks.filter((block) => block.tail).map((block) => block.id);

/** Splits an element order into rows the way the renderer's expanded layout does. */
export function rowsFrom(order, groups) {
  const groupOf = new Map();
  for (const group of groups) for (const element of group) if (!groupOf.has(element)) groupOf.set(element, new Set(group));
  const rows = [];
  const seen = new Set();
  for (let index = 0; index < order.length; index += 1) {
    const element = order[index];
    if (seen.has(element)) continue;
    const group = groupOf.get(element);
    const run = [];
    for (let next = index; group && next < order.length && group.has(order[next]) && !seen.has(order[next]); next += 1) run.push(order[next]);
    if (run.length <= 1) {
      seen.add(element);
      rows.push([element]);
      continue;
    }
    index += run.length - 1;
    run.forEach((member) => seen.add(member));
    rows.push(run);
  }
  return rows;
}

// State fields an "@name" choice must not take over.
const STATE_FIELDS = ["opts", "rows", "segments", "rightAlign"];
// The renderer draws the multi-line layout for this value and the single-line one for anything else.
const layoutFrom = (value) => ((value ?? "expanded") === "expanded" ? "expanded" : "compact");

/**
 * base is the config in effect (the plugin's mergeConfig of rawConfig), allKeys every config key, check the
 * plugin's checkValue. Given rawConfig (the config file as written) and the plugin's mergeConfig as merge,
 * diff() also names the keys the plugin would otherwise read differently once the changes are in.
 */
export function createModel({ base, allKeys, catalog, check, rawConfig, merge }) {
  if (!catalog) throw new Error("createModel needs a catalog (see buildCatalog in src/catalog.js)");
  const { tags } = catalog;
  const tagById = new Map(tags.map((tag) => [tag.id, tag]));
  const blockIds = catalog.blocks.map((block) => block.id);
  const first = catalog.blocks.find((block) => block.firstLine)?.id;
  const tailIds = catalog.blocks.filter((block) => block.tail).map((block) => block.id);
  const keys = new Set(allKeys);
  const board = new Set(catalog.boardKeys);
  const files = new Set(catalog.fileKeys);
  const options = new Map([...tags.flatMap((tag) => tag.options), ...catalog.globals, ...catalog.unsorted].map((option) => [option.key, option]));
  const choicesOf = (key) => (options.get(key)?.choices ?? []).map(([value]) => value);
  // Elements the plugin merges into one row by default share a row here too when they are added.
  const defaultGroups = (catalog.schema.find((entry) => entry.key === "display.mergeGroups")?.default ?? []).filter(Array.isArray);
  const baseList = (key) => (Array.isArray(getPath(base, key)) ? getPath(base, key) : []);

  // A tag whose place is an "@" choice moves off the first line exactly when its element is listed in the
  // order, so the config has no key for that choice: the order itself says it.
  const pseudo = new Map();
  for (const tag of tags) {
    const key = tag.blockWhen?.key;
    if (!key?.startsWith("@") || pseudo.has(key) || STATE_FIELDS.includes(key.slice(1))) continue;
    const other = choicesOf(key).find((value) => !same(value, tag.blockWhen.is));
    pseudo.set(key, { field: key.slice(1), block: tag.block, is: tag.blockWhen.is, other: other === undefined ? null : other });
  }
  const byPresence = (tag) => pseudo.has(tag.blockWhen?.key);

  const get = (state, key) => {
    if (pseudo.has(key)) return state[pseudo.get(key).field];
    return Object.hasOwn(state.opts, key) ? state.opts[key] : getPath(base, key);
  };
  const put = (state, key, value) => {
    if (same(value, getPath(base, key))) delete state.opts[key];
    else state.opts[key] = clone(value);
  };
  const allowed = (key, value) => (check ? check(key, value) === null : !options.get(key)?.choices || choicesOf(key).some((choice) => same(choice, value)));
  const placed = (state, blockId) => state.rows.some((row) => row.includes(blockId));
  const layoutOf = (state) => layoutFrom(get(state, "lineLayout"));
  const expanded = (state) => layoutOf(state) === "expanded";

  // ---------- first-line pieces ----------

  /** The order the renderer draws the pieces in for a projectLineOrder value: listed ones first, the rest as the layout has them. */
  const drawnOrder = (listed, layout) => {
    const native = catalog.segmentOrder[layout];
    const run = [...new Set(listed.filter((id) => native.includes(id)))];
    return [...run, ...native.filter((id) => !run.includes(id))];
  };
  /** The shortest projectLineOrder that draws `order`; an empty one leaves everything where the layout puts it. */
  const shortest = (order, layout) => {
    for (let length = 0; length < order.length; length += 1) {
      if (same(drawnOrder(order.slice(0, length), layout), order)) return order.slice(0, length);
    }
    return [...order];
  };
  /** Every piece once: the known ones in the given order, each missing one after the piece the layout draws before it. */
  const complete = (list, layout) => {
    const native = catalog.segmentOrder[layout];
    const order = [...new Set(list.filter((id) => native.includes(id)))];
    native.forEach((id, index) => {
      if (order.includes(id)) return;
      const before = native.slice(0, index).reverse().find((other) => order.includes(other));
      order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
    });
    return order;
  };

  // ---------- tags ----------

  /** Where a tag sits: a first-line piece, a row block, or a fixed spot. Rows are always about the multi-line layout. */
  function place(state, tag, layout = layoutOf(state)) {
    if (tag.fixed) return { fixed: true };
    if (tag.segment !== undefined && tag.block !== undefined) {
      if (layout === "compact") return { segment: tag.segment };
      if (tag.blockWhen && !holds(tag.blockWhen, (key) => get(state, key))) return { segment: tag.segment };
      return { block: tag.block };
    }
    return tag.segment !== undefined ? { segment: tag.segment } : { block: tag.block };
  }

  /** Whether the tag's own keys have it on, wherever it sits. */
  function switchedOn(state, tag) {
    if (tag.textKey !== undefined) {
      const text = get(state, tag.textKey);
      return typeof text === "string" && text !== "";
    }
    return (tag.flag !== undefined && get(state, tag.flag) === true) || Object.keys(tag.off ?? {}).some((key) => get(state, key) === true);
  }
  const keyless = (tag) => tag.flag === undefined && tag.textKey === undefined && tag.off === undefined;

  function tagOn(state, tag, layout = layoutOf(state)) {
    if (keyless(tag)) {
      // Nothing switches it: the single-line layout draws it or not by itself, the multi-line one whenever it is listed.
      return layout === "compact" ? Boolean(tag.compactAlways) : tag.block !== undefined && placed(state, tag.block);
    }
    if (!switchedOn(state, tag)) return false;
    if (layout === "compact") return true;
    // In the multi-line layout an element missing from the order is never drawn, whatever its keys say,
    // except the ones that print last unless placed; first-line pieces need the first line.
    const spot = place(state, tag, layout);
    if (spot.block !== undefined) return tailIds.includes(spot.block) || placed(state, spot.block);
    return first === undefined || placed(state, first);
  }
  const isOn = (state, tagId) => (tagById.has(tagId) ? tagOn(state, tagById.get(tagId)) : false);

  /**
   * Elements that draw something wherever an order lists them in the multi-line layout, whether or not the
   * board has them in a row now: listing is all it takes to draw an element nothing switches, and it moves a
   * tag placed by an "@" choice off the first line into its element.
   */
  function drawnWhenListed(state) {
    const drawing = new Set();
    for (const tag of tags) {
      if (!keyless(tag) && !switchedOn(state, tag)) continue;
      const spot = place(state, tag, "expanded");
      if (spot.block !== undefined) drawing.add(spot.block);
      else if (first !== undefined) drawing.add(first);
      if (byPresence(tag)) drawing.add(tag.block);
    }
    return drawing;
  }
  /** What to list for a board that lists nothing: the plugin needs an element, and one that draws nothing changes nothing. */
  const standIn = (drawing) => [first, ...blockIds].find((id) => id !== undefined && !drawing.has(id));

  /** Elements with something switched on in the multi-line layout. */
  function activeBlocks(state) {
    const active = new Set();
    for (const tag of tags) {
      if (!tagOn(state, tag, "expanded")) continue;
      const spot = place(state, tag, "expanded");
      if (spot.block !== undefined) active.add(spot.block);
      else if (first !== undefined) active.add(first);
    }
    return active;
  }

  // ---------- rows ----------

  function insertBlock(state, blockId) {
    const group = defaultGroups.find((members) => members.includes(blockId));
    const partners = group ? state.rows.find((row) => row.length > 0 && row.every((id) => id !== blockId && group.includes(id))) : undefined;
    if (partners) {
      partners.splice(partners.filter((id) => group.indexOf(id) < group.indexOf(blockId)).length, 0, blockId);
      return;
    }
    const rank = (id) => blockIds.indexOf(id);
    let at = state.rows.findIndex((row) => Math.min(...row.map(rank)) > rank(blockId));
    if (at < 0) at = state.rows.length;
    state.rows.splice(at, 0, [blockId]);
  }
  function removeBlock(state, blockId) {
    state.rows = state.rows.map((row) => row.filter((id) => id !== blockId)).filter((row) => row.length > 0);
  }

  /** Keeps the rows in step with the tags after any change; `wanted` elements get a row if they have none. */
  function sync(state, wanted = []) {
    // A tag placed by an "@" choice needs its element listed while it is on there, or the plugin would draw it
    // on the first line instead.
    const needed = tags.filter((tag) => byPresence(tag) && switchedOn(state, tag) && place(state, tag, "expanded").block !== undefined);
    for (const blockId of [...wanted, ...needed.map((tag) => tag.block)]) {
      if (blockIds.includes(blockId) && !placed(state, blockId) && !tailIds.includes(blockId)) insertBlock(state, blockId);
    }
    // A tag that only lives in its element some of the time takes the element out of the order when it is
    // elsewhere or off: being listed is what draws it, or what moves it off the first line.
    const active = activeBlocks(state);
    for (const tag of tags) if (tag.blockWhen && tag.block !== undefined && !active.has(tag.block)) removeBlock(state, tag.block);
    // An empty board needs an element that draws nothing to stand in for it (see flat). When every element
    // would draw, the board keeps a row, so that it shows what the plugin will draw.
    const kept = first ?? blockIds[0];
    if (state.rows.length === 0 && kept !== undefined && standIn(drawnWhenListed(state)) === undefined) state.rows = [[kept]];
    // Only merged rows align. Every member counts there: a listed first member keeps its row from aligning.
    state.rightAlign = state.rightAlign.filter((id) => state.rows.some((row) => row.length > 1 && row.includes(id)));
  }

  /** The first-line order after the layout changed: an untouched order follows the new layout, a rearranged one keeps what was moved. */
  function relayout(state, before) {
    const listed = baseList("projectLineOrder");
    const after = layoutOf(state);
    state.segments = same(state.segments, drawnOrder(listed, before)) ? drawnOrder(listed, after) : drawnOrder(shortest(state.segments, before), after);
  }

  // ---------- actions ----------

  function addTag(state, tagId) {
    const tag = tagById.get(tagId);
    if (!tag) return;
    if (tag.flag !== undefined) put(state, tag.flag, true);
    if (tag.textKey !== undefined && !switchedOn(state, tag)) put(state, tag.textKey, tag.defaultText ?? tag.title);
    const spot = place(state, tag, "expanded");
    sync(state, [spot.block ?? first]);
  }
  function removeTag(state, tagId) {
    const tag = tagById.get(tagId);
    if (!tag) return;
    if (tag.flag !== undefined) put(state, tag.flag, false);
    for (const [key, value] of Object.entries(tag.off ?? {})) put(state, key, value);
    if (tag.textKey !== undefined) put(state, tag.textKey, "");
    if (keyless(tag) && tag.block !== undefined) removeBlock(state, tag.block);
    sync(state);
  }

  function setOption(state, key, value) {
    // The board writes the order keys, and file paths are never part of the page.
    if (board.has(key) || files.has(key) || (!keys.has(key) && !pseudo.has(key))) return;
    // Whether a tag is on has to be read before it changes place: a row block only counts once it has a row.
    const movers = tags.filter((tag) => tag.blockWhen?.key === key && tag.block !== undefined);
    const wasOn = movers.map((tag) => tagOn(state, tag, "expanded"));
    const before = layoutOf(state);
    if (pseudo.has(key)) state[pseudo.get(key).field] = clone(value);
    else put(state, key, value);
    if (layoutOf(state) !== before) relayout(state, before);
    sync(state, movers.filter((tag, index) => wasOn[index] && place(state, tag, "expanded").block !== undefined).map((tag) => tag.block));
  }

  /** Rows as the board shows them: only blocks that have something switched on. */
  function visibleRows(state) {
    const active = activeBlocks(state);
    return state.rows.map((row) => row.filter((id) => active.has(id))).filter((row) => row.length > 0);
  }
  const tail = (state) => {
    const active = activeBlocks(state);
    return tailIds.filter((id) => active.has(id) && !placed(state, id));
  };

  const segmentActive = (state, segmentId) => tags.some((tag) => tagOn(state, tag) && place(state, tag).segment === segmentId);
  const activeSegments = (state) => state.segments.filter((id) => segmentActive(state, id));

  /** target: { before | after: blockId } joins that block's row, { rowBefore | rowAfter: blockId } makes a new row, { end } or { tail }. */
  function moveBlock(state, blockId, target) {
    if (!blockIds.includes(blockId)) return;
    const { before, after, rowBefore, rowAfter, end, tail: toTail } = target ?? {};
    const anchor = before ?? after ?? rowBefore ?? rowAfter;
    if (anchor === blockId) return;
    // Only an element that prints last while no order lists it has a place there. Taking any other off the
    // rows would leave its tag switched on but undrawn, which the page offers no way back from.
    if (toTail && !tailIds.includes(blockId)) return;
    removeBlock(state, blockId);
    if (toTail) {
      sync(state);
      return;
    }
    const rowIndex = state.rows.findIndex((row) => row.includes(anchor));
    if (end || anchor === undefined || rowIndex < 0) state.rows.push([blockId]);
    else if (rowBefore !== undefined) state.rows.splice(rowIndex, 0, [blockId]);
    else if (rowAfter !== undefined) state.rows.splice(rowIndex + 1, 0, [blockId]);
    else {
      const row = state.rows[rowIndex];
      row.splice(row.indexOf(anchor) + (after !== undefined ? 1 : 0), 0, blockId);
    }
    sync(state);
  }

  function moveSegment(state, segmentId, beforeId) {
    if (segmentId === beforeId || !state.segments.includes(segmentId)) return;
    const order = state.segments.filter((id) => id !== segmentId);
    const at = beforeId ? order.indexOf(beforeId) : order.length;
    order.splice(at < 0 ? order.length : at, 0, segmentId);
    state.segments = order;
  }

  function toggleRightAlign(state, blockId) {
    if (!blockIds.includes(blockId)) return;
    // A row aligns from its first listed member, so a new pin replaces any other in the same row.
    const row = state.rows.find((members) => members.includes(blockId)) ?? [blockId];
    state.rightAlign = state.rightAlign.includes(blockId)
      ? state.rightAlign.filter((id) => id !== blockId)
      : [...state.rightAlign.filter((id) => !row.includes(id)), blockId];
    sync(state);
  }

  // ---------- the config ----------

  /** Every config key and the value this state gives it. */
  function flat(state) {
    const out = {};
    for (const key of allKeys) out[key] = clone(getPath(base, key));
    for (const [key, value] of Object.entries(state.opts)) if (keys.has(key)) out[key] = clone(value);

    // Keep the saved order and groups when they already draw exactly what the board shows: the same rows of
    // the elements that would draw. An element the board leaves out may still draw when the saved order lists it.
    let rows = rowsFrom(baseList("elementOrder"), baseList("display.mergeGroups"));
    if (board.has("elementOrder")) {
      const drawing = drawnWhenListed(state);
      const visible = (list) => list.map((row) => row.filter((id) => drawing.has(id))).filter((row) => row.length > 0);
      const listed = state.rows.flat();
      // The plugin falls back to its default order when the order is empty, so an element that draws nothing stands in.
      const stand = listed.length > 0 ? undefined : standIn(drawing);
      if (!same(visible(rows), visible(state.rows)) && (listed.length > 0 || stand !== undefined)) {
        rows = listed.length > 0 ? state.rows : [[stand]];
        out.elementOrder = rows.flat();
        if (board.has("display.mergeGroups")) out["display.mergeGroups"] = rows.filter((row) => row.length > 1).map((row) => [...row]);
      }
    }

    // Right alignment only means something inside a merged row; keep the saved list while it aligns the same.
    if (board.has("display.rightAlign")) {
      const merged = new Set(rows.filter((row) => row.length > 1).flat());
      const effective = (list) => list.filter((id) => merged.has(id)).sort();
      const saved = baseList("display.rightAlign");
      out["display.rightAlign"] = same(effective(saved), effective(state.rightAlign)) ? clone(saved) : [...state.rightAlign];
    }

    if (board.has("projectLineOrder")) {
      const layout = layoutOf(state);
      const shown = activeSegments(state);
      const viaBase = drawnOrder(baseList("projectLineOrder"), layout).filter((id) => shown.includes(id));
      if (!same(viaBase, shown)) out.projectLineOrder = shortest(state.segments, layout);
    }
    return out;
  }

  function raw(state) {
    const config = {};
    for (const [key, value] of Object.entries(flat(state))) setPath(config, key, value);
    return config;
  }

  /**
   * The keys to set, as [key, value] pairs, so that the plugin reads what this state shows. File paths are never
   * part of it. Keys listed in `also` are part of it whether they changed or not, with the value they have now.
   */
  function diff(state, also = []) {
    const now = flat(state);
    const stated = new Set(Array.isArray(also) ? also : []);
    const changed = allKeys.filter((key) => !files.has(key) && (stated.has(key) || !same(now[key], getPath(base, key))));
    const set = rawConfig !== undefined && merge ? settled(now, changed) : changed;
    return allKeys.filter((key) => set.includes(key)).map((key) => [key, now[key]]);
  }

  /**
   * The changed keys plus whatever the plugin would otherwise read differently once they are in the raw config:
   * an old "layout" key, say, is read only while "lineLayout" is unset, and then wins over the keys it covers.
   * Each round adds the keys still read differently or, when all of those are set already, the key whose
   * value set alongside fixes the most of them.
   */
  function settled(now, changed) {
    const misread = (list) => {
      const config = clone(rawConfig) ?? {};
      for (const key of list) setPath(config, key, clone(now[key]));
      const merged = merge(config);
      return allKeys.filter((key) => !files.has(key) && !same(getPath(merged, key), now[key]));
    };
    const list = [...changed];
    for (let wrong = misread(list); wrong.length > 0; wrong = misread(list)) {
      const fresh = wrong.filter((key) => !list.includes(key));
      if (fresh.length > 0) {
        list.push(...fresh);
        continue;
      }
      let best;
      let fewest = wrong.length;
      for (const key of allKeys) {
        if (files.has(key) || list.includes(key)) continue;
        const left = misread([...list, key]).filter((other) => list.includes(other)).length;
        if (left < fewest) [best, fewest] = [key, left];
      }
      if (best === undefined) break;
      list.push(best);
    }
    return list;
  }

  // ---------- starting points ----------

  /** Nothing on the HUD at all. */
  function empty() {
    // The plugin falls back to its default order when the order is empty, so the first line keeps a parked
    // row: with nothing switched on it draws nothing.
    const state = { opts: {}, rows: first === undefined ? [] : [[first]], segments: [], rightAlign: [] };
    for (const { field, other } of pseudo.values()) state[field] = clone(other);
    // The single-line layout always draws the context value, so an empty HUD needs the multi-line one.
    if (keys.has("lineLayout") && allowed("lineLayout", "expanded")) put(state, "lineLayout", "expanded");
    for (const tag of tags) {
      if (tag.flag !== undefined) put(state, tag.flag, false);
      for (const [key, value] of Object.entries(tag.off ?? {})) put(state, key, value);
      if (tag.textKey !== undefined) put(state, tag.textKey, "");
    }
    state.segments = [...catalog.segmentOrder[layoutOf(state)]];
    return state;
  }

  /** The board and the "@" choices a config stands for, with no options changed; `read` gives its value for a key. */
  function startFrom(read) {
    const list = (key) => (Array.isArray(read(key)) ? read(key) : []);
    const order = list("elementOrder");
    const state = {
      opts: {},
      rows: rowsFrom(order, list("display.mergeGroups")),
      segments: drawnOrder(list("projectLineOrder"), layoutFrom(read("lineLayout"))),
      rightAlign: [...list("display.rightAlign")]
    };
    for (const { field, block, is, other } of pseudo.values()) state[field] = clone(order.includes(block) ? is : other);
    return state;
  }

  /** The HUD exactly as it is configured now. */
  function fromCurrent() {
    return startFrom((key) => getPath(base, key));
  }

  /**
   * A state saved by any build of the page, made valid for this one: what this catalog doesn't know, and
   * values `check` rejects, are dropped; what is missing comes from the current config.
   */
  function adopt(saved) {
    if (!isObject(saved)) return empty();
    const state = fromCurrent();
    // A value that cannot even be compared (nested deeper than JSON.stringify goes, say) is dropped like a refused one.
    const fits = (test) => {
      try {
        return test();
      } catch {
        return false;
      }
    };
    if (isObject(saved.opts)) {
      for (const [key, value] of Object.entries(saved.opts)) {
        if (!keys.has(key) || board.has(key) || files.has(key)) continue;
        if (!fits(() => (check ? check(key, value) === null : same(value, value)))) continue;
        put(state, key, value);
      }
    }
    if (Array.isArray(saved.rows)) {
      const seen = new Set();
      const rows = saved.rows.filter(Array.isArray).map((row) => row.filter((id) => {
        if (!blockIds.includes(id) || seen.has(id)) return false;
        seen.add(id);
        return true;
      })).filter((row) => row.length > 0);
      // An empty list is a board whose blocks all went to the last lines: keep it. Rows that only held
      // blocks this build doesn't know fall back to the current config.
      if (rows.length > 0 || saved.rows.length === 0) state.rows = rows;
    }
    const layout = layoutOf(state);
    state.segments = Array.isArray(saved.segments) ? complete(saved.segments, layout) : drawnOrder(baseList("projectLineOrder"), layout);
    if (Array.isArray(saved.rightAlign)) state.rightAlign = [...new Set(saved.rightAlign.filter((id) => blockIds.includes(id)))];
    for (const [key, { field }] of pseudo) {
      if (Object.hasOwn(saved, field) && fits(() => choicesOf(key).some((value) => same(value, saved[field])))) state[field] = clone(saved[field]);
    }
    sync(state);
    return state;
  }

  // ---------- ready-made styles ----------

  // What a style decides, beyond the board and the "@" choices: every tag's own switches and the keys every
  // style resets. Everything else keeps the value the config in effect has.
  const styleKeys = (catalog.styleKeys ?? []).filter((key) => keys.has(key));
  const switches = new Set(tags.flatMap((tag) => [tag.flag, tag.textKey, ...Object.keys(tag.off ?? {})]).filter((key) => keys.has(key)));
  const scope = allKeys.filter((key) => switches.has(key) || styleKeys.includes(key));
  const defaults = new Map(catalog.schema.map((entry) => [entry.key, entry.default]));
  // A value that makes the check itself fail is refused like any other.
  const takes = (key, value) => {
    try {
      return allowed(key, value);
    } catch {
      return false;
    }
  };
  /** The plugin's default for a key, when there is one the plugin takes. */
  const fallback = (key) => {
    const value = jsonValue(defaults.get(key));
    return value !== undefined && takes(key, value) ? { value } : undefined;
  };
  const listOf = (value) => (Array.isArray(value) ? [...new Set(value)] : []);

  /** The style an argument stands for: a catalog style by its id, or a style object; anything else is none. */
  function styleFor(styleOrId) {
    if (typeof styleOrId === "string") return (catalog.styles ?? []).find((style) => style.id === styleOrId);
    return isObject(styleOrId) && typeof styleOrId.id === "string" ? styleOrId : undefined;
  }

  /** The plugin's own look: its defaults for everything a style decides, and the board a fresh install has. */
  function plainLook() {
    const state = startFrom((key) => defaults.get(key));
    for (const key of scope) {
      const choice = fallback(key);
      if (choice) put(state, key, choice.value);
    }
    // In case the plugin refuses its own default layout, the pieces follow the layout the state really has.
    const listed = defaults.get("projectLineOrder");
    state.segments = drawnOrder(Array.isArray(listed) ? listed : [], layoutOf(state));
    // The board as the page keeps it after any change. The default order can list an element whose tag sits
    // elsewhere; it draws nothing there, but on a config with an order of its own the page would write it
    // out, and then drop it again after a reload.
    sync(state);
    return state;
  }

  /** A style built with the page's own actions, and the values it names that are left out. */
  function look(style) {
    const set = isObject(style.set) ? style.set : {};
    const named = (key) => Object.hasOwn(set, key);
    const skips = [];
    // The style's value when the plugin takes it, else the plugin's default. A tag's own switch that the
    // style does not name stays as the style's tags left it, so naming one in some style never switches a
    // tag on in the others.
    const valueFor = (key) => {
      if (named(key)) {
        const value = jsonValue(set[key]);
        if (value !== undefined && takes(key, value)) return { value };
        skips.push({ key, value: set[key] });
      }
      return switches.has(key) ? undefined : fallback(key);
    };

    const state = empty();
    // The layout first, so that tags land where it puts them and the first line follows it.
    const layout = styleKeys.includes("lineLayout") ? valueFor("lineLayout") : undefined;
    if (layout) setOption(state, "lineLayout", layout.value);
    for (const tagId of listOf(style.tags)) addTag(state, tagId);
    for (const key of styleKeys) {
      if (key === "lineLayout") continue;
      const choice = valueFor(key);
      if (choice) setOption(state, key, choice.value);
    }
    for (const key of Object.keys(set)) {
      if (!key.startsWith("@")) continue;
      const value = jsonValue(set[key]);
      if (pseudo.has(key) && value !== undefined && choicesOf(key).some((choice) => same(choice, value))) setOption(state, key, value);
      else skips.push({ key, value: set[key] });
    }

    // The rows it lists go on top, in its order, as far as their elements have a row now; the rest keep
    // their order below them. Each element counts once, where it is first listed.
    const arranged = new Set();
    let above;
    for (const row of Array.isArray(style.rows) ? style.rows : []) {
      let previous;
      for (const blockId of Array.isArray(row) ? row : []) {
        if (!blockIds.includes(blockId) || arranged.has(blockId)) continue;
        arranged.add(blockId);
        if (!placed(state, blockId)) continue;
        if (previous !== undefined) moveBlock(state, blockId, { after: previous });
        else if (above !== undefined) moveBlock(state, blockId, { rowAfter: above });
        else {
          // The very top: a row of its own above whatever else is in the first row.
          const anchor = state.rows[0].find((id) => id !== blockId);
          if (anchor !== undefined) moveBlock(state, blockId, { rowBefore: anchor });
        }
        if (previous === undefined) above = blockId;
        previous = blockId;
      }
    }
    // The pieces it lists lead the first line, in its order.
    const line = listOf(style.line).filter((id) => state.segments.includes(id));
    for (let index = line.length - 1; index >= 0; index -= 1) moveSegment(state, line[index], state.segments[0]);
    for (const blockId of listOf(style.rightAlign)) {
      if (blockIds.includes(blockId) && !state.rightAlign.includes(blockId)) toggleRightAlign(state, blockId);
    }
    return { state, skips };
  }

  /**
   * A new state: the config in effect with a style applied, given by its id or as a style object in the
   * catalog's shape. The same config and style always give the same state; an id no style has, or anything
   * that is not a style, gives the HUD as it is.
   */
  function styled(styleOrId) {
    const style = styleFor(styleOrId);
    if (!style) return fromCurrent();
    return style.plain === true ? plainLook() : look(style).state;
  }

  /** The values of a style's `set` that styled() leaves out because the plugin (or the "@" choice) refuses them. */
  function styleSkips(styleOrId) {
    const style = styleFor(styleOrId);
    return !style || style.plain === true ? [] : look(style).skips;
  }

  // Each catalog style's config, worked out once: styleOf runs on every repaint.
  let looks;
  /** The id of the first catalog style that gives exactly this state's config, else null. */
  function styleOf(state) {
    const styles = catalog.styles ?? [];
    looks ??= styles.map((style) => flat(styled(style)));
    const now = flat(state);
    const index = looks.findIndex((config) => equal(config, now));
    return index < 0 ? null : styles[index].id;
  }

  // The keys some catalog style changes on the config in effect, worked out once.
  let pins;
  /**
   * The keys any catalog style changes on the config in effect, in the order of the config's keys. Whoever
   * copies one style's changes after having applied another's needs all of these stated, kept ones included:
   * setting a key is the only way to take back what the earlier style did to it. diff(state, stylePins())
   * states them.
   */
  function stylePins() {
    if (!pins) {
      const named = new Set((catalog.styles ?? []).flatMap((style) => diff(styled(style)).map(([key]) => key)));
      pins = allKeys.filter((key) => named.has(key));
    }
    return [...pins];
  }

  return {
    catalog, get, isOn, place, tagById, addTag, removeTag, setOption, activeBlocks, visibleRows, tail, activeSegments, segmentActive,
    moveBlock, moveSegment, toggleRightAlign, flat, raw, diff, empty, fromCurrent, adopt, expanded, styled, styleOf, styleSkips, stylePins
  };
}
