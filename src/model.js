// The builder's state and the claude-hud config it stands for. Pure JavaScript, no DOM.
//
// State is a thin overlay on the config in effect now:
//   opts            option key -> value, only where it differs from the config in effect
//   rows            arrays of block ids, top to bottom; blocks whose tags are all off stay parked in place
//   segments        order of the pieces inside the first line
//   rightAlign      blocks that start a right-aligned run in their row
//   costPlacement   "line1" or "block"
import { BLOCKS, FILE_KEYS, SEGMENTS, TAGS } from "./defs.js";

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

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

const rank = (blockId) => BLOCKS.findIndex((block) => block.id === blockId);
// These two print after everything else unless they are given a row of their own.
export const TAIL = ["sessionTokens", "compactions"];
const NATIVE_SEGMENTS = SEGMENTS.map((segment) => segment.id);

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

/** The order the renderer ends up with for a projectLineOrder value: listed pieces first, the rest as they come. */
const segmentOrder = (listed) => [...listed.filter((id) => NATIVE_SEGMENTS.includes(id)), ...NATIVE_SEGMENTS.filter((id) => !listed.includes(id))];

export function createModel({ base, allKeys }) {
  const tagById = new Map(TAGS.map((tag) => [tag.id, tag]));

  const get = (state, key) => (key === "@costPlacement" ? state.costPlacement : key in state.opts ? state.opts[key] : getPath(base, key));
  const put = (state, key, value) => {
    if (same(value, getPath(base, key))) delete state.opts[key];
    else state.opts[key] = clone(value);
  };
  const placed = (state, blockId) => state.rows.some((row) => row.includes(blockId));
  const expanded = (state) => get(state, "lineLayout") === "expanded";

  /** Where a tag sits right now: a first-line piece, a row block, or a fixed spot. */
  function place(state, tag) {
    if (tag.fixed) return { fixed: true };
    if (tag.id === "addedDirs") return get(state, "display.addedDirsLayout") === "line" ? { block: "addedDirs" } : { segment: "project" };
    if (tag.id === "cost") return state.costPlacement === "block" ? { block: "cost" } : { segment: "cost" };
    return tag.segment ? { segment: tag.segment } : { block: tag.block };
  }

  function tagOn(state, tag) {
    if (tag.id === "context") return !expanded(state) || placed(state, "context");
    if (tag.textKey) return get(state, tag.textKey) !== "";
    const flagged = get(state, tag.flag) === true || Object.keys(tag.off ?? {}).some((key) => get(state, key) === true);
    if (!flagged) return false;
    const spot = place(state, tag);
    // In the multi-line layout an element missing from the order is never drawn, whatever its flag says.
    if (spot.block && expanded(state) && !TAIL.includes(spot.block) && !placed(state, spot.block)) return false;
    return true;
  }
  const isOn = (state, tagId) => tagOn(state, tagById.get(tagId));

  function activeBlocks(state) {
    const active = new Set();
    for (const tag of TAGS) {
      if (!tagOn(state, tag)) continue;
      const spot = place(state, tag);
      active.add(spot.block ?? "project");
    }
    return active;
  }

  function insertBlock(state, blockId) {
    // Context and usage share a row by default, as they do in the plugin.
    const partner = blockId === "usage" ? "context" : blockId === "context" ? "usage" : null;
    const partnerRow = partner ? state.rows.find((row) => row.length === 1 && row[0] === partner) : null;
    if (partnerRow) {
      if (blockId === "usage") partnerRow.push(blockId);
      else partnerRow.unshift(blockId);
      return;
    }
    let at = state.rows.findIndex((row) => Math.min(...row.map(rank)) > rank(blockId));
    if (at < 0) at = state.rows.length;
    state.rows.splice(at, 0, [blockId]);
  }
  function removeBlock(state, blockId) {
    state.rows = state.rows.map((row) => row.filter((id) => id !== blockId)).filter((row) => row.length > 0);
  }

  /** Keeps the rows in step with the tags after any change. */
  function sync(state, wanted = []) {
    for (const blockId of wanted) {
      if (!placed(state, blockId) && !TAIL.includes(blockId)) insertBlock(state, blockId);
    }
    // Being in the order is what draws these three, so they must leave it when their tag goes.
    const active = activeBlocks(state);
    for (const blockId of ["cost", "addedDirs"]) if (!active.has(blockId)) removeBlock(state, blockId);
    state.rightAlign = state.rightAlign.filter((id) => state.rows.some((row) => row.indexOf(id) > 0));
  }

  function addTag(state, tagId) {
    const tag = tagById.get(tagId);
    if (tag.flag) put(state, tag.flag, true);
    if (tag.textKey && get(state, tag.textKey) === "") put(state, tag.textKey, "✦ 专注");
    const spot = place(state, tag);
    sync(state, [spot.block ?? "project"]);
  }
  function removeTag(state, tagId) {
    const tag = tagById.get(tagId);
    if (tag.flag) put(state, tag.flag, false);
    for (const [key, value] of Object.entries(tag.off ?? {})) put(state, key, value);
    if (tag.textKey) put(state, tag.textKey, "");
    if (tag.id === "context") removeBlock(state, "context");
    sync(state);
  }

  function setOption(state, key, value) {
    // Whether the tag is on has to be read before it changes place: a row block only counts once it has a row.
    if (key === "@costPlacement") {
      const wasOn = isOn(state, "cost");
      state.costPlacement = value;
      sync(state, value === "block" && wasOn ? ["cost"] : []);
      return;
    }
    const dirsOn = key === "display.addedDirsLayout" && isOn(state, "addedDirs");
    put(state, key, value);
    sync(state, dirsOn && value === "line" ? ["addedDirs"] : []);
  }

  /** Rows as the board shows them: only blocks that have something switched on. */
  function visibleRows(state) {
    const active = activeBlocks(state);
    return state.rows.map((row) => row.filter((id) => active.has(id))).filter((row) => row.length > 0);
  }
  const tail = (state) => TAIL.filter((id) => activeBlocks(state).has(id) && !placed(state, id));

  function segmentActive(state, segmentId) {
    if (segmentId === "project") return TAGS.some((tag) => tagOn(state, tag) && place(state, tag).segment === "project");
    return TAGS.some((tag) => tagOn(state, tag) && place(state, tag).segment === segmentId);
  }
  const activeSegments = (state) => state.segments.filter((id) => segmentActive(state, id));

  /** target: { before | after: blockId } joins that block's row, { rowBefore | rowAfter: blockId } makes a new row, { end } or { tail }. */
  function moveBlock(state, blockId, target) {
    const anchor = target.before ?? target.after ?? target.rowBefore ?? target.rowAfter;
    if (anchor === blockId) return;
    removeBlock(state, blockId);
    if (target.tail) {
      sync(state);
      return;
    }
    if (target.end || anchor === undefined) {
      state.rows.push([blockId]);
    } else {
      const rowIndex = state.rows.findIndex((row) => row.includes(anchor));
      if (rowIndex < 0) state.rows.push([blockId]);
      else if (target.rowBefore !== undefined) state.rows.splice(rowIndex, 0, [blockId]);
      else if (target.rowAfter !== undefined) state.rows.splice(rowIndex + 1, 0, [blockId]);
      else {
        const row = state.rows[rowIndex];
        row.splice(row.indexOf(anchor) + (target.after !== undefined ? 1 : 0), 0, blockId);
      }
    }
    sync(state);
  }

  function moveSegment(state, segmentId, beforeId) {
    if (segmentId === beforeId) return;
    const order = state.segments.filter((id) => id !== segmentId);
    const at = beforeId ? order.indexOf(beforeId) : order.length;
    order.splice(at < 0 ? order.length : at, 0, segmentId);
    state.segments = order;
  }

  function toggleRightAlign(state, blockId) {
    state.rightAlign = state.rightAlign.includes(blockId) ? state.rightAlign.filter((id) => id !== blockId) : [...state.rightAlign, blockId];
    sync(state);
  }

  /** Every config key and the value this state gives it. */
  function flat(state) {
    const out = {};
    for (const key of allKeys) out[key] = clone(getPath(base, key));
    for (const [key, value] of Object.entries(state.opts)) out[key] = clone(value);

    // Keep the saved order and groups when they already draw exactly what the board shows.
    const active = activeBlocks(state);
    const visible = (rows) => rows.map((row) => row.filter((id) => active.has(id))).filter((row) => row.length > 0);
    const baseRows = rowsFrom(getPath(base, "elementOrder"), getPath(base, "display.mergeGroups"));
    const baseOrder = getPath(base, "elementOrder");
    // Context is drawn whenever it is in the order, and cost moves off the first line when it is, so
    // those two must agree as well; every other element only counts while one of its tags is on.
    const contextAlike = baseOrder.includes("context") === placed(state, "context");
    const costAlike = !isOn(state, "cost") || baseOrder.includes("cost") === (state.costPlacement === "block");
    if (!(contextAlike && costAlike && same(visible(baseRows), visible(state.rows)))) {
      out.elementOrder = state.rows.flat().length > 0 ? state.rows.flat() : ["project"];
      out["display.mergeGroups"] = state.rows.filter((row) => row.length > 1).map((row) => [...row]);
    }
    out["display.rightAlign"] = [...state.rightAlign];

    const shown = activeSegments(state);
    const viaBase = segmentOrder(getPath(base, "projectLineOrder")).filter((id) => shown.includes(id));
    if (!same(viaBase, shown)) {
      const native = NATIVE_SEGMENTS.filter((id) => shown.includes(id));
      out.projectLineOrder = same(native, shown) ? [] : shown;
    }
    return out;
  }

  function raw(state) {
    const config = {};
    for (const [key, value] of Object.entries(flat(state))) setPath(config, key, value);
    return config;
  }

  /** The keys that would change, as [key, value] pairs. File paths are never part of it. */
  function diff(state) {
    const now = flat(state);
    return allKeys.filter((key) => !FILE_KEYS.includes(key) && !same(now[key], getPath(base, key))).map((key) => [key, now[key]]);
  }

  /** Nothing on the HUD at all. */
  function empty() {
    // The plugin falls back to its default order when the order is empty, so the first line keeps a
    // parked row: with nothing switched on it draws nothing.
    const state = { opts: {}, rows: [["project"]], segments: [...NATIVE_SEGMENTS], rightAlign: [], costPlacement: "line1" };
    for (const tag of TAGS) {
      if (tag.flag) put(state, tag.flag, false);
      for (const [key, value] of Object.entries(tag.off ?? {})) put(state, key, value);
      if (tag.textKey) put(state, tag.textKey, "");
    }
    return state;
  }

  /** The HUD exactly as it is configured now. */
  function fromCurrent() {
    const order = getPath(base, "elementOrder");
    return {
      opts: {},
      rows: rowsFrom(order, getPath(base, "display.mergeGroups")),
      segments: segmentOrder(getPath(base, "projectLineOrder")),
      rightAlign: [...getPath(base, "display.rightAlign")],
      costPlacement: order.includes("cost") ? "block" : "line1"
    };
  }

  return {
    get, isOn, place, tagById, addTag, removeTag, setOption, activeBlocks, visibleRows, tail, activeSegments, segmentActive,
    moveBlock, moveSegment, toggleRightAlign, flat, raw, diff, empty, fromCurrent, expanded
  };
}
