// Soft drift between the builder and a claude-hud checkout: nothing here breaks the page, it only shows where
// the page has fallen behind the plugin. The catalog notes what it noticed while building (keys nobody worded,
// overlay entries the plugin no longer backs, ...). On top of that the demo is drawn with the plugin's real
// renderer to find tags that never draw anything, fields of the plugin's RenderContext that the demo does not
// fill (or fills although the plugin dropped them), and first-line pieces the catalog orders unlike the renderer.
// The ready-made styles are applied as well, to find values the plugin no longer takes and styles that draw
// the same as another one.
//
// Usage: node scripts/drift.mjs [--plugin DIR] [--json FILE] [--md FILE] [--fail-on-drift]
// The plugin folder defaults to $CLAUDE_HUD_DIR, then to the installed plugin. The exit code is 0, or 3 with
// --fail-on-drift when there is drift. The markdown is written for the body of an issue.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pluginRoot } from "../paths.mjs";
import { stripAnsi } from "../src/ansi.js";
import { buildCatalog, schemaFrom } from "../src/catalog.js";
import { createModel } from "../src/model.js";
import { makeDemo, renderCard, renderContext, renderHud, SCENARIOS } from "../src/sim.js";

const USAGE = "usage: node scripts/drift.mjs [--plugin DIR] [--json FILE] [--md FILE] [--fail-on-drift]";

function parseArgs(argv) {
  const args = { failOnDrift: false };
  const valued = { "--plugin": "plugin", "--json": "json", "--md": "md" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--fail-on-drift") args.failOnDrift = true;
    // A value that starts like an option is a missing value, not a file named "--fail-on-drift".
    else if (valued[arg] && index + 1 < argv.length && !argv[index + 1].startsWith("--")) args[valued[arg]] = argv[++index];
    else {
      console.error(`unknown or incomplete argument ${arg}\n${USAGE}`);
      process.exit(2);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const pluginDir = (() => {
  try {
    return pluginRoot(args.plugin || process.env.CLAUDE_HUD_DIR);
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exit(2);
  }
})();
const load = (relative) => import(pathToFileURL(path.join(pluginDir, "src", relative)).href);
const [render, config, i18n, stdin] = await Promise.all([load("render/index.ts"), load("config.ts"), load("i18n/index.ts"), load("stdin.ts")]);
// The English descriptions only fill in wording, so the rest can still be checked without them.
const schemaModule = await load("schema.ts").catch((error) => {
  console.error(`note: could not load schema.ts (${error.message}); descriptions are left empty`);
  return {};
});
const hud = {
  renderLines: render.renderLines, mergeConfig: config.mergeConfig, setLanguage: i18n.setLanguage,
  getUsageFromStdin: stdin.getUsageFromStdin, isContextUnreported: stdin.isContextUnreported
};

const catalog = buildCatalog(schemaFrom(config, schemaModule));
const base = config.mergeConfig({});
const model = createModel({ base, allKeys: catalog.keys, catalog, check: config.checkValue });
const items = catalog.notes.map((note) => ({ ...note }));

// ---------- the demo, drawn by the plugin ----------

// A fixed instant, so two runs report the same.
const NOW = Date.UTC(2026, 5, 15, 9, 30);
const demo = makeDemo(NOW);
const VIEWS = SCENARIOS.flatMap((scenario) => [140, 60].map((width) => ({ scenario, width })));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const draw = (raw, view) => renderHud(hud, raw, { demo, patch: view.scenario.patch(NOW), width: view.width, now: NOW });
const drawAll = (state) => VIEWS.map((view) => draw(model.raw(state), view));

// ---------- silent-tag ----------

// A tag counts as drawing something when switching it on alone, or switching it off in a HUD that has every
// tag on, changes the picture in some scenario. The second covers tags that only show beside another one.
const blankDrawn = drawAll(model.empty());
const full = model.empty();
for (const tag of catalog.tags) model.addTag(full, tag.id);
const fullDrawn = drawAll(full);
for (const tag of catalog.tags) {
  const alone = model.empty();
  model.addTag(alone, tag.id);
  const without = structuredClone(full);
  model.removeTag(without, tag.id);
  const aloneDrawn = drawAll(alone);
  const withoutDrawn = drawAll(without);
  const draws = VIEWS.some((view, index) => !same(aloneDrawn[index], blankDrawn[index]) || !same(withoutDrawn[index], fullDrawn[index]));
  if (!draws) {
    items.push({
      kind: "silent-tag", id: tag.id,
      detail: `标签「${tag.title}」在所有演示场景里都画不出东西：单独打开它，或者在全开的 HUD 里关掉它，预览都不变。可能是演示数据缺了它要的内容，或者插件换了它的开关。`
    });
  }
}

// ---------- reaches-elsewhere ----------

// The page shows a tag as off while its element, or the first line it sits on, is not on the board, even when
// its keys are still switched on (a config can be like that). That is only accurate when those keys change
// nothing then. The plugin reads a few switches outside their own element; the overlay marks the tags that
// have one with `elsewhere`. A tag that does so unmarked is reported, and so is a mark that no longer shows.
const firstLine = catalog.blocks.find((block) => block.firstLine)?.id;
for (const tag of catalog.tags) {
  // One try with the tag as it is added, then one for each value of each of its own choices.
  const variants = [null, ...tag.options.flatMap((option) => (option.type === "enum" ? option.choices.map(([value]) => [option.key, value]) : []))];
  const reaches = variants.some((variant) => {
    const parked = structuredClone(full);
    if (variant) model.setOption(parked, variant[0], variant[1]);
    const home = model.place(parked, tag, "expanded").block ?? firstLine;
    // A tag that sits in its own element just by being listed there cannot be both there and unlisted.
    if (home === undefined || (home === tag.block && tag.blockWhen?.key.startsWith("@"))) return false;
    parked.rows = parked.rows.map((row) => row.filter((id) => id !== home)).filter((row) => row.length > 0);
    // Elements that print last unless placed stay on without a row.
    if (parked.rows.length === 0 || model.isOn(parked, tag.id)) return false;
    const off = structuredClone(parked);
    model.removeTag(off, tag.id);
    return VIEWS.some((view) => !same(draw(model.raw(parked), view), draw(model.raw(off), view)));
  });
  if (reaches && !tag.elsewhere) {
    items.push({
      kind: "reaches-elsewhere", id: tag.id,
      detail: `标签「${tag.title}」的位置不在版面上时，它的开关仍然会改变预览里别的地方。页面这时把它显示成没加，覆盖层里还没有给它标 elsewhere。`
    });
  }
  if (!reaches && tag.elsewhere) {
    items.push({
      kind: "stale-overlay", id: tag.id,
      detail: `覆盖层给标签「${tag.title}」标了 elsewhere（它的开关会改变别的地方），但在演示里已经看不出这种影响。`
    });
  }
}

// ---------- render-context ----------

/** The top-level fields of the plugin's RenderContext type, read from its source. */
function contextType() {
  const files = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(path.join(folder, entry.name));
      else if (entry.name.endsWith(".ts")) files.push(path.join(folder, entry.name));
    }
  };
  walk(path.join(pluginDir, "src"));
  for (const file of files.sort()) {
    const source = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const found = /\b(?:interface\s+RenderContext\b([^{]*)|type\s+RenderContext\s*=\s*)\{/.exec(source);
    if (!found) continue;
    const fields = [];
    let depth = 1;
    let line = "";
    for (const char of source.slice(found.index + found[0].length)) {
      if (char === "{" || char === "(" || char === "[" || char === "<") depth += 1;
      else if (char === "}" || char === ")" || char === "]" || (char === ">" && line.at(-1) !== "=")) depth -= 1;
      if (depth === 0) break;
      if (depth === 1 && (char === ";" || char === "\n" || char === ",")) {
        const field = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*\??\s*[:(]/.exec(line);
        if (field) fields.push(field[1]);
        line = "";
      } else if (depth === 1 || line !== "") line += char;
    }
    return { file: path.relative(pluginDir, file), fields, extended: /\bextends\b/.test(found[1] ?? "") ? found[1].replace(/^\s*extends\s+/, "").trim() : null };
  }
  return null;
}

const type = contextType();
if (!type) items.push({ kind: "render-context", detail: "在插件的源码里找不到 RenderContext 类型，没法核对演示数据。" });
else {
  const provided = Object.keys(renderContext(hud, base, { demo }));
  for (const field of type.fields.filter((name) => !provided.includes(name))) {
    items.push({ kind: "render-context", id: field, detail: `插件的 RenderContext（${type.file}）有字段 ${field}，演示数据没有提供，预览里靠它的内容画不出来。` });
  }
  for (const field of provided.filter((name) => !type.fields.includes(name))) {
    items.push({ kind: "render-context", id: field, detail: `演示数据还在提供 ${field}，插件的 RenderContext（${type.file}）已经没有这个字段了。` });
  }
  if (type.extended) items.push({ kind: "render-context", detail: `插件的 RenderContext 继承了 ${type.extended}，继承来的字段这里核对不了。` });
}

// ---------- segment-mismatch ----------

// With every first-line piece on, listing the catalog's order in projectLineOrder has to draw what the plugin
// draws with no order at all, or the board shows the pieces in an order the HUD does not use. No terminal
// width here, so the plugin's defaults draw the first line whole rather than wrapping its tail away.
const ORDER_VIEWS = SCENARIOS.map((scenario) => ({ scenario, width: null }));
const layoutOption = catalog.globals.find((option) => option.key === "lineLayout");
const measured = new Set();
for (const [value] of layoutOption?.choices ?? [[undefined]]) {
  const state = model.empty();
  if (value !== undefined) model.setOption(state, "lineLayout", value);
  const layout = model.expanded(state) ? "expanded" : "compact";
  if (measured.has(layout)) continue;
  measured.add(layout);
  for (const tag of catalog.tags) if (tag.segment !== undefined && !tag.fixed) model.addTag(state, tag.id);
  const raw = model.raw(state);
  const listed = catalog.segmentOrder[layout];
  const view = ORDER_VIEWS.find((candidate) => !same(draw({ ...raw, projectLineOrder: [] }, candidate), draw({ ...raw, projectLineOrder: listed }, candidate)));
  if (!view) continue;
  const order = drawnOrder(state, raw, view);
  const where = `（场景「${view.scenario.title}」）`;
  const name = layout === "expanded" ? "多行" : "紧凑";
  if (order) {
    items.push({ kind: "segment-mismatch", id: layout, detail: `${name}布局下第一行片段的顺序对不上：目录里是 ${listed.filter((id) => order.includes(id)).join("、")}，插件画出来是 ${order.join("、")}${where}。` });
  } else {
    const first = (order) => stripAnsi(draw({ ...raw, projectLineOrder: order }, view)[0] ?? "");
    items.push({ kind: "segment-mismatch", id: layout, detail: `${name}布局下按目录的顺序排第一行，画出来和插件自己的顺序不一样${where}：目录的顺序画出「${first(listed)}」，插件画出「${first([])}」。` });
  }
}

/**
 * The order the renderer itself puts the drawn first-line pieces in, or null when it cannot be told. A list
 * in projectLineOrder leaves the first line as the plugin draws it exactly when the list is a prefix of that
 * order, so the order is found one piece at a time.
 */
function drawnOrder(state, raw, view) {
  const first = (order) => draw({ ...raw, projectLineOrder: order }, view)[0];
  const own = first([]);
  const drawn = catalog.segments.map((segment) => segment.id).filter((id) => {
    const without = structuredClone(state);
    for (const tag of catalog.tags) if (tag.segment === id) model.removeTag(without, tag.id);
    return draw({ ...model.raw(without), projectLineOrder: [] }, view)[0] !== own;
  });
  const order = [];
  while (order.length < drawn.length) {
    const next = drawn.filter((id) => !order.includes(id) && first([...order, id]) === own);
    if (next.length !== 1) return null;
    order.push(next[0]);
  }
  return order;
}

// ---------- stale-style and twin-style ----------

// What a style names that the plugin no longer has is already in the catalog's notes. A value the plugin no
// longer takes only shows when the style is applied, which leaves it out.
const shown = (value) => (typeof value === "string" ? value : JSON.stringify(value) ?? String(value));
for (const style of catalog.styles) {
  for (const { key, value } of model.styleSkips(style)) {
    items.push({
      kind: "stale-style", id: style.id,
      detail: key.startsWith("@")
        ? `样式「${style.name}」把 ${key} 设成 ${shown(value)}，页面已经没有这个选择，套用时跳过了这一项。`
        : `样式「${style.name}」把 ${key} 设成 ${shown(value)}，插件已经不接受这个取值，套用时跳过了这一项。`
    });
  }
}
// Two styles that draw the same are one look offered twice. A visitor chooses by the cards, so two styles
// whose cards alone are the same count too, even where another scenario or width would tell them apart.
const looks = catalog.styles.map((style) => drawAll(model.styled(style)));
const cards = catalog.styles.map((style) => renderCard(hud, model.raw(model.styled(style)), { demo, now: NOW }));
catalog.styles.forEach((style, index) => {
  const earlier = catalog.styles.slice(0, index);
  const twin = earlier.find((other, at) => same(looks[at], looks[index]));
  const sameCard = twin ? undefined : earlier.find((other, at) => same(cards[at], cards[index]));
  if (twin) {
    items.push({
      kind: "twin-style", id: style.id,
      detail: `样式「${style.name}」和「${twin.name}」在所有演示场景里画出来都一样，页面上会是两张一样的卡片。`
    });
  } else if (sameCard) {
    items.push({
      kind: "twin-style", id: style.id,
      detail: `样式「${style.name}」和「${sameCard.name}」在卡片上画出来一样，访客光看卡片分不出这两套。`
    });
  }
});

// ---------- the report ----------

const HEADINGS = {
  "unsorted-key": "没人认领的设置（页面把它们列在「未归类」里）",
  "auto-tag": "插件新加的元素或片段，页面自动给了标签",
  "unknown-segment": "插件新加的第一行片段，没有开关可用",
  "json-control": "看不懂取值的设置，只能直接填 JSON",
  "stale-overlay": "覆盖层指向插件已经没有的东西",
  "unlabeled-value": "没有中文说明的取值",
  "untranslated": "没有中文名称的设置",
  "silent-tag": "在所有演示场景里都画不出东西的标签",
  "reaches-elsewhere": "开关会影响别处、覆盖层还没标出来的标签",
  "render-context": "演示数据和插件的 RenderContext 对不上",
  "segment-mismatch": "第一行片段的默认顺序和插件不一致",
  "stale-style": "现成样式用到了插件已经没有或不再接受的东西",
  "twin-style": "画出来完全一样的两套现成样式"
};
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

// Plugin text ends up in an issue: keep it from turning into HTML or into a mention of somebody.
const plain = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/@/g, "@​");
const code = (text) => {
  const ticks = "`".repeat(Math.max(0, ...(String(text).match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return `${ticks}${String(text).replace(/@/g, "@​")}${ticks}`;
};
// GitHub refuses issue bodies over 65536 characters.
const MAX_MARKDOWN = 60_000;

function markdown() {
  const lines = [`claude-hud ${plain(version)} 和构建器之间有 ${items.length} 处软漂移。它们不挡发布，页面照常能用，只是有些地方还没跟上插件。`, ""];
  const kinds = [...new Set([...Object.keys(HEADINGS), ...items.map((item) => item.kind)])];
  let cut = 0;
  for (const kind of kinds) {
    const group = items.filter((item) => item.kind === kind);
    if (group.length === 0) continue;
    const section = [`### ${HEADINGS[kind] ?? "其他"}（${kind}）`, ""];
    for (const item of group) {
      const subject = item.key ?? item.id;
      section.push(`- ${subject !== undefined ? `${code(subject)}：` : ""}${plain(item.detail)}`);
    }
    section.push("");
    if ([...lines, ...section].join("\n").length > MAX_MARKDOWN) {
      cut += group.length;
      continue;
    }
    lines.push(...section);
  }
  if (cut > 0) lines.push(`还有 ${cut} 处写不下，完整的列表在 JSON 报告里。`, "");
  lines.push("这份报告由 `node scripts/drift.mjs` 生成。");
  return `${lines.join("\n")}\n`;
}

const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, text);
};
if (args.json) write(args.json, `${JSON.stringify({ count: items.length, items }, null, 2)}\n`);
if (args.md) write(args.md, items.length > 0 ? markdown() : `claude-hud ${plain(version)} 和构建器之间没有软漂移。\n`);

console.log(`claude-hud ${version} at ${pluginDir}: ${items.length} drift item${items.length === 1 ? "" : "s"}`);
for (const item of items) console.log(`  ${item.kind}${item.key ?? item.id ? ` ${item.key ?? item.id}` : ""}: ${item.detail}`);
process.exit(args.failOnDrift && items.length > 0 ? 3 : 0);
