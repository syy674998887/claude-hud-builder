// Bilingual UI dictionary and English catalog overlay for the builder page.
// Chinese catalog wording lives in src/overlay.js; this file adds English equivalents
// plus shared UI chrome strings in both Chinese (zh) and English (en).
export const UI_LANGS = ["zh", "en"];

export function detectUiLang() {
  const lang = (navigator.languages?.[0] || navigator.language || "").toLowerCase();
  return lang.startsWith("zh") ? "zh" : "en";
}

export const EN = {
  groups: {
    line1: "Line 1",
    meter: "Context & Usage",
    cache: "Cache & Tokens",
    activity: "Live Activity",
    around: "Environment & Time",
    unsorted: "Other"
  },
  segments: {
    model: "Model", project: "Project", advisor: "Advisor", sessionName: "Session name", version: "Version",
    extra: "Extra output", agentCount: "Agent count", workflowCount: "Workflow count", duration: "Duration",
    cost: "Cost", speed: "Speed", auth: "Auth", compactions: "Compactions"
  },
  blocks: {
    project: "Line 1", addedDirs: "Added dirs", context: "Context", usage: "Usage", promptCache: "Prompt cache",
    cacheHitRate: "Cache hit rate", memory: "Memory", environment: "Environment", tools: "Tools", skills: "Skills",
    mcp: "MCP", agents: "Agents", todos: "Todos", sessionTime: "Session time", sessionTokens: "Tokens",
    compactions: "Compactions", cost: "Cost"
  },
  tags: {
    model: { title: "Model", desc: "Model name shown in square brackets." },
    projectPath: { title: "Project path", desc: "Current working directory." },
    addedDirs: { title: "Added dirs", desc: "Directories added via /add-dir (up to 5 shown)." },
    git: { title: "Git", desc: "Current branch and repository status." },
    advisor: { title: "Advisor", desc: "Advisor model set via /advisor." },
    sessionName: { title: "Session name", desc: "Custom name from /rename or auto-generated session title." },
    version: { title: "Claude Code version", desc: "Running Claude Code version." },
    duration: { title: "Duration", desc: "How long this session has been open." },
    cost: { title: "Cost", desc: "Session cost reported by Claude Code." },
    speed: { title: "Output speed", desc: "Tokens per second of the latest response." },
    auth: { title: "Auth", desc: "Active subscription plan, or API Key when authenticated via key." },
    agentCount: { title: "Running agents", desc: "Count of running subagents in this session (shown even when 0)." },
    workflowCount: { title: "Running workflows", desc: "Count of running workflows in this session (shown even when 0)." },
    custom: { title: "Custom text", desc: "Add a custom note to line 1.", defaultText: "✦ focus" },
    context: { title: "Context", desc: "How much of the context window is used." },
    usage: { title: "Usage limits", desc: "5-hour and 7-day subscription rate limits." },
    promptCache: { title: "Prompt cache TTL", desc: "When the main conversation's prompt cache expires." },
    cacheHitRate: { title: "Cache hit rate", desc: "Prompt cache hit ratio for this session." },
    sessionTokens: { title: "Session tokens", desc: "Cumulative token usage across the session." },
    lastTurnTokens: { title: "Last turn tokens", desc: "Tokens consumed since your last prompt." },
    compactions: { title: "Compactions", desc: "How many context compactions happened (hidden until the first one)." },
    tools: { title: "Tool activity", desc: "Running tools and completed tool call counts." },
    skills: { title: "Skills used", desc: "Skills invoked during this session." },
    mcp: { title: "MCP servers", desc: "MCP servers used in this session." },
    agents: { title: "Subagents", desc: "Currently running and recently completed subagents." },
    todos: { title: "Todo progress", desc: "Current in-progress task and overall completion count." },
    configCounts: { title: "Config counts", desc: "Counts of CLAUDE.md files, rules, MCPs, and hooks." },
    outputStyle: { title: "Output style", desc: "Active output style." },
    memory: { title: "Memory usage", desc: "Approximate system memory usage (expanded layout only)." },
    sessionStart: { title: "Session start", desc: "Timestamp when this session started." },
    lastReply: { title: "Last reply", desc: "How long ago the last assistant reply arrived." }
  },
  // Boolean choices automatically translate to On / Off in tOption(), so only non-boolean choices are listed here.
  options: {
    "display.showEffortLevel": { title: "Effort level", desc: "Show current reasoning effort next to the model name." },
    "display.effortFormat": { title: "Effort format", choices: { full: "Symbol + text", symbol: "Symbol only", text: "Text only" } },
    "display.modelFormat": {
      title: "Model format",
      desc: 'The demo model name "Fable 5.2" has no prefix or suffix, so this looks identical in the preview.',
      choices: { full: "Full", compact: "Drop context suffix", short: 'Also drop leading "Claude"' }
    },
    "display.modelOverride": { title: "Custom model label", placeholder: "Leave blank for actual model name" },
    "display.showProvider": { title: "Show provider prefix", desc: "Useful with proxies when multiple providers serve similar models. Has no effect if no provider is detected or set." },
    "display.providerName": { title: "Provider name", placeholder: "Leave blank to auto-detect" },
    "display.modelSource": {
      title: "Model source",
      desc: "All three match when not using a model proxy.",
      choices: { stdin: "Requested by Claude Code (stdin)", auto: "Auto (actual model when proxied)", transcript: "Actual API response (transcript)" }
    },
    pathLevels: { title: "Directory depth", choices: { 1: "1 level", 2: "2 levels", 3: "3 levels", full: "Full path" } },
    "display.showLaunchDir": { title: "Show launch directory", desc: "Prepend the directory where Claude Code launched if you have moved into a subdirectory." },
    "display.addedDirsLayout": { title: "Placement", choices: { inline: "Inline after project", line: "Own row" } },
    "gitStatus.showDirty": { title: "Dirty indicator", desc: "Append * to the branch name when there are uncommitted changes." },
    "gitStatus.showAheadBehind": { title: "Ahead / behind counts", desc: "Commits ahead or behind upstream, e.g. ↑3 ↓1." },
    "gitStatus.showFileStats": { title: "File diff stats", desc: "Show added/deleted line counts after the branch, plus a list of changed files at the bottom." },
    "gitStatus.showWorktree": { title: "Worktree name", desc: 'Only shown inside a git worktree. Switch to the "Worktree on main" scenario to preview.' },
    "gitStatus.protectedBranches": { title: "Protected branches", desc: 'Highlight these branches in critical color with 🚨. Preview in the "Worktree on main" scenario.', placeholder: "e.g. main, master" },
    "gitStatus.pushWarningThreshold": { title: "Unpushed warning threshold", desc: "Highlight ahead count in warning color at this threshold (0 disables). Requires ahead/behind counts." },
    "gitStatus.pushCriticalThreshold": { title: "Unpushed critical threshold", desc: "Highlight ahead count in critical color at this threshold (0 disables)." },
    "gitStatus.branchOverflow": { title: "Long branch overflow", choices: { truncate: "Keep inline with project", wrap: "Allow Git segment to wrap" } },
    "jjStatus.enabled": { title: "Jujutsu (jj) support", desc: "Use jj status instead of Git when a .jj directory is present." },
    "jjStatus.showDirty": { title: "jj dirty indicator" },
    "jjStatus.showConflicts": { title: "jj conflict indicator" },
    "display.advisorOverride": { title: "Custom advisor label", placeholder: "Leave blank to auto-detect" },
    "display.showDailyCost": { title: "Daily total", desc: "Show today's accumulated cost across sessions (resets at local midnight)." },
    "display.showWeeklyCost": { title: "Weekly total", desc: "Accumulated cost for the current week." },
    "display.weeklyCostPeriod": {
      title: "Weekly reset window",
      desc: "Affects totals only, not formatting.",
      choices: {
        quota: "Follow 7-day quota window", monday: "Starts Monday", tuesday: "Starts Tuesday", wednesday: "Starts Wednesday",
        thursday: "Starts Thursday", friday: "Starts Friday", saturday: "Starts Saturday", sunday: "Starts Sunday"
      }
    },
    "display.showRoutedCost": { title: "Show on Bedrock / Vertex", desc: "Also display cost for sessions routed through AWS Bedrock or Google Vertex AI." },
    "@costPlacement": { title: "Placement", choices: { line1: "On line 1", block: "Own block (draggable to any row)" } },
    "display.showAuthUser": { title: "Account name", desc: "Show the local part of the signed-in email." },
    "display.authUserFullEmail": { title: "Full email address" },
    "display.authUserLength": { title: "Max account length", desc: "Truncate longer names with … (0 = no limit)." },
    "display.customLine": { title: "Text", placeholder: "Up to 80 characters" },
    "display.customLinePosition": { title: "Position", choices: { last: "End of line 1", first: "Start of line 1" } },
    "display.showContextBar": { title: "Progress bar" },
    "display.contextValue": { title: "Value format", choices: { percent: "Percent", tokens: "Token count", remaining: "Remaining %", both: "Percent + tokens" } },
    "display.showTokenBreakdown": { title: "Token breakdown when critical", desc: 'Appears once context hits critical. Preview in "Near context limit".' },
    "display.contextWarningThreshold": { title: "Warning threshold", desc: "Switch to warning color at this percentage.", unit: "%" },
    "display.contextCriticalThreshold": { title: "Critical threshold", desc: "Switch to critical color and show token breakdown at this percentage.", unit: "%" },
    "display.autoCompactWindow": { title: "Auto-compact window size", desc: "Calculate percentage against this window size (matching /context) instead of the full model window.", placeholder: "e.g. 200000" },
    "display.usageBarEnabled": { title: "Progress bar", desc: "Text only when turned off." },
    "display.usageCompact": { title: "Compact format", desc: 'Short text like "5h: 34% (2h 10m)"; overrides the progress bar setting.' },
    "display.usageValue": { title: "Value mode", choices: { percent: "Used %", remaining: "Remaining %" } },
    "display.timeFormat": {
      title: "Reset time format",
      choices: { relative: "Countdown", absolute: "Clock time", both: "Both", elapsed: "Window elapsed %", elapsedAndAbsolute: "Elapsed % + clock time" }
    },
    "display.showResetLabel": { title: 'Show "resets in" label' },
    "display.hourCycle": { title: "Clock format", choices: { auto: "System default", h12: "12-hour", h23: "24-hour", h11: "h11", h24: "h24" } },
    "display.showClockSeconds": { title: "Include seconds" },
    "display.usagePace": { title: "Usage pace alert", desc: 'Escalate color and show ▲ when burn rate would exhaust quota before reset. Preview in "Tight usage".' },
    "display.sevenDayThreshold": { title: "7-day display threshold", desc: "Hide the 7-day window below this % (0 = always show).", unit: "%" },
    "display.usageThreshold": { title: "Hide usage below", desc: "Hide usage completely when both windows are below this % (0 = always show).", unit: "%" },
    "display.usageCautionThreshold": { title: "Caution threshold", desc: "Use caution color between this % and warning threshold (0 disables).", unit: "%" },
    "display.usageWarningThreshold": { title: "Warning threshold", unit: "%" },
    "display.usageCriticalThreshold": { title: "Critical threshold", unit: "%" },
    "display.showModelScopedUsage": { title: "Model-scoped weekly limits", desc: "Requires an external usage snapshot; not shown in the demo." },
    "display.externalUsageFreshnessMs": { title: "External snapshot TTL", desc: "Ignore snapshots older than this duration. Does not change appearance.", unit: "ms" },
    "display.promptCacheFormat": { title: "Format", desc: "Relative countdown ticks smoothly when paired with statusLine.refreshInterval.", choices: { absolute: "Expiry clock time", relative: "Time remaining" } },
    "display.toolsMaxVisible": { title: "Max completed tools shown", desc: 'Collapse extras into "+N more" (0 = show all).' },
    "display.toolNameMaxLength": { title: "Max tool name length", desc: "0 = no truncation; MCP tools keep their trailing name segment when truncated." },
    "display.skillsMaxVisible": { title: "Max skills shown", desc: 'Collapse extras into "+N more" (0 = show all).' },
    "display.showAgentEffort": { title: "Show subagent effort" },
    "display.environmentThreshold": { title: "Minimum total to display", desc: "0 = always show. The demo total is 13." },
    lineLayout: { title: "Layout mode", desc: "Compact packs session info into one line; only first-line segments can be reordered.", choices: { expanded: "Multi-line (expanded)", compact: "Single-line (compact)" } },
    language: { title: "HUD output language", choices: { en: "English", zh: "简体中文", "zh-Hant": "繁體中文", "pt-BR": "Português" } },
    showSeparators: { title: "Separator above activity rows", desc: "Draw a horizontal rule between session info and tool/agent activity rows." },
    maxWidth: { title: "Fallback width", desc: "Used only when terminal width cannot be detected.", unit: "cols", placeholder: "e.g. 120" },
    forceMaxWidth: { title: "Force fallback width", desc: "Always wrap at fallback width even when terminal width is detected." }
  },
  colorRoles: {
    "colors.model": { title: "Model badge" },
    "colors.project": { title: "Project path" },
    "colors.git": { title: "Git wrapper", desc: '"git:(" and ")"' },
    "colors.gitBranch": { title: "Git branch" },
    "colors.context": { title: "Context", desc: "Within normal range" },
    "colors.usage": { title: "Usage", desc: "Within normal range" },
    "colors.warning": { title: "Warning" },
    "colors.usageCaution": { title: "Usage caution", desc: "At/above caution and below warning" },
    "colors.usageWarning": { title: "Usage warning" },
    "colors.critical": { title: "Critical" },
    "colors.label": { title: "Labels & muted text" },
    "colors.custom": { title: "Custom text" }
  },
  barChars: { "colors.barFilled": "Bar filled char", "colors.barEmpty": "Bar empty char" },
  colors: {
    39: "Sky", 141: "Lavender", 208: "Orange", 214: "Gold", 245: "Gray", dim: "Dim", red: "Red",
    green: "Green", yellow: "Yellow", magenta: "Magenta", cyan: "Cyan", brightBlue: "Bright blue", brightMagenta: "Bright magenta"
  },
  scenarios: {
    normal: { title: "Normal", note: "A typical active session." },
    context: { title: "Near context limit", note: "Context at 88% — previews critical color and token breakdown." },
    usage: { title: "Tight usage", note: "5h window at 78% after 2h and weekly at 91% — previews usage thresholds and pace alerts." },
    main: { title: "Worktree on main", note: 'On branch "main" inside a git worktree named "hotfix" — previews protected branches and worktree labels.' },
    idle: { title: "Fresh session", note: "No tools, subagents, todos, or compactions yet; context at 3% — previews minimal idle output." }
  },
  skins: { paper: "Paper", night: "Night", plain: "Plain", terminal: "Terminal", brutal: "Brutal", glass: "Glass", cream: "Cream", retro: "Retro" }
};

const COUNT_WORDS = ["", "一", "两", "三", "四", "五", "六", "七", "八", "九", "十"];
const countWord = (n) => COUNT_WORDS[n] ?? String(n);
const isAscii = (text) => typeof text === "string" && /^[\x00-\x7f]*$/.test(text);

export const listWords = (words, lang = "zh", gap = "") => {
  if (words.length <= 1) return words.join("");
  if (lang === "en") return words.length === 2 ? `${words[0]} and ${words[1]}` : `${words.slice(0, -1).join(", ")}, and ${words.at(-1)}`;
  return `${words.slice(0, -1).join("、")}${gap}和${gap}${words.at(-1)}`;
};

export const tGroup = (group, lang) => (lang === "en" ? EN.groups[group.id] ?? group.title : group.title);
export const tSegment = (segment, lang) => (lang === "en" ? EN.segments[segment.id] ?? segment.title : segment.title);
export const tBlock = (block, lang) => (lang === "en" ? EN.blocks[block.id] ?? block.title : block.title);
export const tSkin = (skin, lang) => (lang === "en" ? EN.skins[skin.id] ?? skin.name : skin.name);
export const tScenario = (scenario, lang) => (lang === "en" && EN.scenarios[scenario.id] ? { ...scenario, ...EN.scenarios[scenario.id] } : scenario);
export const tTag = (tag, lang) => {
  if (lang !== "en") return tag;
  const tr = EN.tags[tag.id];
  return tr ? { ...tag, title: tr.title || tag.title, desc: tr.desc ?? tag.desc } : tag;
};
export const tOption = (option, lang, schemaDesc) => {
  if (lang !== "en") return option;
  const tr = EN.options[option.key];
  const choices = option.choices?.map(([val, lbl]) => {
    if (tr?.choices && Object.hasOwn(tr.choices, String(val))) return [val, tr.choices[String(val)]];
    if (typeof val === "boolean") return [val, val ? "On" : "Off"];
    return [val, lbl];
  });
  return {
    ...option,
    title: tr?.title || (option.source === "upstream" ? option.title : option.key),
    desc: tr?.desc ?? (option.source === "upstream" ? option.desc : schemaDesc ?? ""),
    unit: tr?.unit ?? (isAscii(option.unit) ? option.unit : undefined),
    placeholder: tr?.placeholder ?? (option.source === "upstream" ? option.placeholder : undefined),
    ...(choices ? { choices } : {})
  };
};
export const tColorRole = (role, lang, schemaDesc) => {
  if (lang !== "en") return role;
  const tr = EN.colorRoles[role.key];
  return { ...role, title: tr?.title || role.key, desc: tr?.desc ?? (tr ? "" : schemaDesc ?? role.desc ?? "") };
};
export const tBarChar = (bar, lang) => (lang === "en" ? { ...bar, title: EN.barChars[bar.key] || bar.key } : bar);
export const tColorName = (value, zhLabel, lang) => (lang === "en" ? EN.colors[String(value)] ?? String(value) : zhLabel);

export const UI = {
  zh: {
    htmlLang: "zh-CN",
    pageTitle: "搭一条你的 HUD",
    heading: "搭一条你的 HUD",
    skinLabel: "页面风格",
    langLabel: "界面语言",
    modeToDark: "☾ 深色",
    modeToLight: "☀ 浅色",
    modeToDarkTitle: "切换到深色皮肤",
    modeToLightTitle: "切换到浅色皮肤",
    lede: (version) =>
      `把想看的东西加进来，点已加进来的标签可调整写法，位置在「排版」里拖，然后复制或下载配置即可。预览由 claude-hud ${version} 自己的渲染代码画出，会话内容是虚构的示例。`,
    stageAria: "HUD 预览",
    scenarioLabel: "示例状态",
    widthLabel: "终端宽度",
    widthCols: (w, isYours) => `${w} 列${isYours ? "（你的终端）" : ""}`,
    themeLabel: "终端底色",
    themeDark: "深色",
    themeLight: "浅色",
    previewError: (msg) => `预览出错：${msg}`,
    emptyPreviewNoMatch: "加进来的内容在这个示例状态下都不出现，换一个示例状态看看。",
    emptyPreviewStart: "还是空的。点下面的标签，把想看的东西加进来。",
    btnStartCurrent: (pasted, hosted) => (pasted ? "载入我导入的设置" : hosted ? "从插件默认设置开始" : "载入我现在的设置"),
    btnStartEmpty: "清空重来",
    btnImportOpen: "导入我的 config.json",
    hostedNote:
      "这是放在网上的版本，读不到你电脑上的 HUD 设置，所以拿插件的默认设置当「现在」。想从你自己的设置改起，点「导入我的 config.json」，选择本地文件或粘贴内容。",
    importAria: "导入 config.json",
    importTitle: "导入你的 config.json",
    importHint:
      "文件通常在 ~/.claude/plugins/claude-hud/config.json。仅在浏览器本地解析，不会上传到任何地方；未知键和本地路径字段会被自动过滤。",
    importPickFile: "选择本地 config.json 文件",
    importDropHint: "或将文件拖到这里，也可直接粘贴 JSON 内容：",
    importApply: "用这份设置",
    importClear: (hosted) => (hosted ? "换回插件默认设置" : "换回原来的设置"),
    importNoChange: (msg) => `${msg}页面没有变。`,
    importErr: {
      empty: "请先选择文件，或把 config.json 的内容贴进上面的框里。",
      tooLarge: "内容超过 64 KB，claude-hud 也不会读这么大的 config.json。",
      json: "这不是有效的 JSON。",
      notObject: "要导入的是整个 config.json，也就是一个用 { } 包起来的 JSON 对象。",
      unsafe: "里面嵌套超过 8 层，或者用了 __proto__、prototype、constructor 这样的键名，claude-hud 会整份忽略这样的 config.json。",
      notHud: (n) => `没有识别到任何 claude-hud 配置项（包含 ${n} 个未知键）。请确认没有误选 settings.json 或其他文件，本次未导入。`,
      merge: "claude-hud 读不了这份设置。"
    },
    importExtra: (unknownCount, strippedFilePaths) => {
      const notes = [
        ...(unknownCount > 0 ? [`已过滤 ${unknownCount} 个未知键`] : []),
        ...(strippedFilePaths ? ["已跳过本地路径字段"] : [])
      ];
      return notes.length > 0 ? `（${notes.join("，并")}）` : "";
    },
    importOk: (extra) => `换好了：页面上的「现在」就是这份设置，改动也从它算起${extra}。`,
    importOkProblems: (extra) => `换好了${extra}。下面这几项 claude-hud 不会原样采用（会忽略或改掉），页面按它实际会用的值来算：`,
    importRestored: "正在用你之前导入的设置。",
    importRestoredProblems: "正在用你之前导入的设置。其中这几项 claude-hud 不会原样采用：",
    importCleared: (hosted) => (hosted ? "已经换回插件默认设置。" : "已经换回原来的设置。"),
    paletteTitle: "标签",
    paletteHint: "点一下加进 HUD。已经加进来的会高亮：再点是选中它，点 × 是拿掉。",
    removeTagAria: (title) => `拿掉${title}`,
    boardTitle: "排版",
    boardHint: "拖动来换位置：拖到另一块的左边或右边，是并到同一行；拖到两行之间，是单独成行。第一行里的各段也可以互相拖。",
    compactBoardHint: "单行布局下，各部分的位置由插件决定，只有第一行里这几段的先后可以拖。",
    boardRow1: "第一行",
    boardRowN: (n) => `第 ${n} 行`,
    boardEmptyLine1: "还没有内容",
    boardEmpty: "加了标签以后，这里会出现它们的位置，可以拖着调整。",
    boardFixed: "固定",
    boardFilesNote: "Git 改动的文件列表，总在各行之后",
    boardTail: "最后",
    boardTailNoteHas: (n) => `这${countWord(n)}项默认排在最后；拖到上面的行里可以换位置`,
    boardTailNoteEmpty: (names) => `${names}可以拖回这里`,
    boardDraggableAria: (title) => `${title}，可以拖动`,
    boardLine1DragAria: "第一行，可以整行拖动",
    fixedPieceTitle: (title) => `${title}只能放在开头或结尾，在它的细节里选`,
    rightAlignBadge: "贴右",
    rightAlignTitle: "从这里开始贴右",
    detailAria: "选中标签的写法",
    detailTitle: "选中的标签",
    detailEmpty: "点一个已经加进来的标签，这里会列出它的各种写法。",
    detailRemove: "从 HUD 拿掉",
    optEnable: "启用",
    baseCurrent: "现在",
    baseDefault: "默认",
    colorCustom: "自选",
    colorCustomAria: (label) => `${label}自选颜色`,
    charCustomAria: (label) => `${label}自选字符`,
    pathNote: (baseWord, valHtml) => `这一项是文件路径，<code>hud set</code> 不接受，要直接改 config.json。${valHtml ? `${baseWord}：${valHtml}` : ""}`,
    jsonHint: (accepts) => `JSON，要符合：<code lang="en">${accepts}</code>`,
    invalidJson: "这不是有效的 JSON。",
    rejectedValue: (problem) => `claude-hud 不接受这个值：${problem}`,
    posLine1Title: "在第一行里的位置",
    posMoveLeft: "往前挪",
    posMoveRight: "往后挪",
    posDragHint: "也可以在「排版」里直接拖。",
    posTitle: "位置",
    posTailDesc: "现在排在最后。在「排版」里把它拖到某一行，就可以换位置。",
    posUp: "上移",
    posDown: "下移",
    posJoin: "并到上一行",
    posSplit: "单独一行",
    posPinRight: "从这里贴右",
    posBlockHint: "也可以在「排版」里直接拖。并到同一行的内容，宽度不够时会自动拆回多行。",
    wholeTitle: "整体",
    wholeHint: "不属于某一个标签的设置：布局、语言、分隔线、宽度和颜色。",
    colorsTitle: "颜色",
    colorsHint: "色块是常见终端配色的近似值，实际颜色由你的终端主题决定；「自选」选出的颜色是准确的。",
    unsortedTitle: "未归类",
    unsortedHint: "claude-hud 里有这些设置，但这个页面还没把它们归到哪个标签下，所以名字和说明是插件自己的英文原文。",
    filesHint: (n, listHtml) =>
      `还有${countWord(n)}项只能手改配置文件，不在这里：${listHtml}。${n > 1 ? "它们" : "它"}是文件路径，<code>hud set</code> 不接受。`,
    trayAria: "导出配置",
    trayEmpty: "HUD 还是空的，先加几个标签",
    trayJsonLabel: (n) => (n === 0 ? "config.json（与插件默认一致）" : `config.json（相对默认设了<b id="tray-n">${n}</b>项）`),
    trayDiffLabel: (n, onDef) => `和${onDef ? "默认设置" : "现在"}相比改了<b id="tray-n">${n}</b>项`,
    tabJson: "config.json（推荐）",
    tabDiff: "差量清单（贴给 /hud）",
    jsonPathHint: "保存到 ~/.claude/plugins/claude-hud/config.json 即可生效（未列出的项自动使用插件默认值）。",
    diffEmpty: (onDef) => (onDef ? "和插件的默认设置没有差别。" : "和你现在的设置没有差别。"),
    notesLabel: "还有别的想法？写在这里，复制差量清单时会一起带上。",
    btnDownloadJson: "下载 config.json",
    btnCopyJson: "复制 config.json",
    btnCopyDiff: "复制差量清单",
    copied: "已复制",
    copyFailed: "复制失败，请展开托盘手动复制",
    exportDiffHeader: (n, onDef) => `claude-hud 选择（${n} 项，${onDef ? "从插件的默认设置出发，" : ""}照着这些设置，HUD 就是预览里的样子）`,
    exportNotes: (text) => `备注：${text}`,
    aboutHtml: ({ version, commitHtml, day, builtAt, repo }) => {
      const note = [commitHtml, day].filter(Boolean).join("，");
      return [
        `预览用的是 claude-hud ${version}${note ? `（${note}）` : ""}`,
        `页面生成于 ${builtAt} UTC`,
        `<a href="${repo}">claude-hud 的源代码</a>`
      ].join('<span class="sep">·</span>');
    }
  },
  en: {
    htmlLang: "en",
    pageTitle: "Claude HUD Builder",
    heading: "Build Your Claude HUD",
    skinLabel: "Page style",
    langLabel: "Language",
    modeToDark: "☾ Dark",
    modeToLight: "☀ Light",
    modeToDarkTitle: "Switch to dark skin",
    modeToLightTitle: "Switch to light skin",
    lede: (version) =>
      `Click tags to add items to your HUD, click an active tag to configure it, drag blocks in Layout, then copy or download your config. Rendered live by claude-hud ${version}'s own renderer with sample session data.`,
    stageAria: "HUD preview",
    scenarioLabel: "Scenario",
    widthLabel: "Terminal width",
    widthCols: (w, isYours) => `${w} cols${isYours ? " (your terminal)" : ""}`,
    themeLabel: "Terminal theme",
    themeDark: "Dark",
    themeLight: "Light",
    previewError: (msg) => `Preview error: ${msg}`,
    emptyPreviewNoMatch: "None of the enabled items appear in this scenario — try another scenario.",
    emptyPreviewStart: "Empty HUD. Click tags below to add items.",
    btnStartCurrent: (pasted, hosted) => (pasted ? "Reset to imported" : hosted ? "Load plugin defaults" : "Load current config"),
    btnStartEmpty: "Start empty",
    btnImportOpen: "Import my config.json",
    hostedNote:
      'This hosted page cannot read files from your computer, so it starts from plugin defaults. Click "Import my config.json" to pick a local file or paste your config.',
    importAria: "Import config.json",
    importTitle: "Import your config.json",
    importHint:
      "Usually at ~/.claude/plugins/claude-hud/config.json. Parsed locally in your browser and never uploaded; unknown keys and local file paths are filtered out automatically.",
    importPickFile: "Choose local config.json file",
    importDropHint: "Or drop a file here, or paste JSON below:",
    importApply: "Use this config",
    importClear: (hosted) => (hosted ? "Back to plugin defaults" : "Back to original config"),
    importNoChange: (msg) => `${msg} Nothing was changed.`,
    importErr: {
      empty: "Choose a file or paste your config.json first.",
      tooLarge: "Content exceeds 64 KB — claude-hud ignores config.json files larger than 64 KB.",
      json: "Invalid JSON.",
      notObject: "Expected a complete config.json object starting with {.",
      unsafe: "Nested deeper than 8 levels or contains __proto__, prototype, or constructor — claude-hud ignores such files.",
      notHud: (n) => `No claude-hud keys recognized (${n} unknown keys). Make sure you did not pick settings.json or another file.`,
      merge: "claude-hud could not read this config."
    },
    importExtra: (unknownCount, strippedFilePaths) => {
      const notes = [
        ...(unknownCount > 0 ? [`${unknownCount} unknown keys filtered`] : []),
        ...(strippedFilePaths ? ["local file paths skipped"] : [])
      ];
      return notes.length > 0 ? ` (${notes.join(", ")})` : "";
    },
    importOk: (extra) => `Loaded: this config is now your baseline${extra}.`,
    importOkProblems: (extra) => `Loaded${extra}. claude-hud will ignore or adjust these entries, so the page uses the effective values:`,
    importRestored: "Using your previously imported config as baseline.",
    importRestoredProblems: "Using your previously imported config. claude-hud will ignore or adjust these entries:",
    importCleared: (hosted) => (hosted ? "Switched back to plugin defaults." : "Switched back to original config."),
    paletteTitle: "Tags",
    paletteHint: "Click to add to the HUD. Active tags are highlighted: click to configure, or click × to remove.",
    removeTagAria: (title) => `Remove ${title}`,
    boardTitle: "Layout",
    boardHint: "Drag to rearrange: drop to the left or right of another block to share a row, or between rows for a new row. First-line segments can also be dragged.",
    compactBoardHint: "In single-line mode, overall order is fixed by the plugin — only first-line segments can be reordered.",
    boardRow1: "Line 1",
    boardRowN: (n) => `Line ${n}`,
    boardEmptyLine1: "Nothing yet",
    boardEmpty: "Add tags to see and drag their layout here.",
    boardFixed: "Fixed",
    boardFilesNote: "Git modified file list — always printed after all rows",
    boardTail: "Last",
    boardTailNoteHas: (n) => (n === 1 ? "Printed last by default; drag into a row above to place it" : "Printed last by default; drag into a row above to place them"),
    boardTailNoteEmpty: (names) => `${names} can be dragged back here`,
    boardDraggableAria: (title) => `${title}, draggable`,
    boardLine1DragAria: "Line 1, draggable",
    fixedPieceTitle: (title) => `${title} can only sit at the start or end of line 1; change it in its options`,
    rightAlignBadge: "Right",
    rightAlignTitle: "Right-aligned from here",
    detailAria: "Selected tag options",
    detailTitle: "Selected tag",
    detailEmpty: "Click an active tag to customize its options.",
    detailRemove: "Remove from HUD",
    optEnable: "Enable",
    baseCurrent: "Current",
    baseDefault: "Default",
    colorCustom: "Custom",
    colorCustomAria: (label) => `Custom color for ${label}`,
    charCustomAria: (label) => `Custom char for ${label}`,
    pathNote: (baseWord, valHtml) => `File path option — not accepted by <code>hud set</code>; edit config.json directly.${valHtml ? ` ${baseWord}: ${valHtml}` : ""}`,
    jsonHint: (accepts) => `JSON matching: <code lang="en">${accepts}</code>`,
    invalidJson: "Invalid JSON.",
    rejectedValue: (problem) => `Rejected by claude-hud: ${problem}`,
    posLine1Title: "Position on line 1",
    posMoveLeft: "Move left",
    posMoveRight: "Move right",
    posDragHint: "You can also drag it directly in Layout.",
    posTitle: "Position",
    posTailDesc: "Currently printed last. Drag it into a row in Layout to change its position.",
    posUp: "Move up",
    posDown: "Move down",
    posJoin: "Join row above",
    posSplit: "Own row",
    posPinRight: "Right-align from here",
    posBlockHint: "You can also drag in Layout. Merged rows wrap back onto separate lines if the terminal is too narrow.",
    wholeTitle: "Whole HUD",
    wholeHint: "Settings for the whole HUD: layout, language, separators, width, and colors.",
    colorsTitle: "Colors",
    colorsHint: "Swatches approximate typical terminal themes; actual colors depend on your terminal. Custom hex colors are exact.",
    unsortedTitle: "Other settings",
    unsortedHint: "Additional claude-hud settings not grouped under a specific tag yet, shown with upstream descriptions.",
    filesHint: (n, listHtml) =>
      `${n} file-path ${n > 1 ? "settings are" : "setting is"} edited directly in config.json: ${listHtml} (not accepted by <code>hud set</code>).`,
    trayAria: "Export configuration",
    trayEmpty: "HUD is empty — add some tags first",
    trayJsonLabel: (n) => (n === 0 ? "config.json (matches plugin defaults)" : `config.json (<b id="tray-n">${n}</b> overrides from defaults)`),
    trayDiffLabel: (n, onDef) => `<b id="tray-n">${n}</b> changes from ${onDef ? "plugin defaults" : "current config"}`,
    tabJson: "config.json (recommended)",
    tabDiff: "Diff list (for /hud)",
    jsonPathHint: "Save to ~/.claude/plugins/claude-hud/config.json (omitted keys automatically use claude-hud defaults).",
    diffEmpty: (onDef) => (onDef ? "No differences from plugin defaults." : "No differences from your current config."),
    notesLabel: "Extra notes? Included when copying the diff list.",
    btnDownloadJson: "Download config.json",
    btnCopyJson: "Copy config.json",
    btnCopyDiff: "Copy diff list",
    copied: "Copied",
    copyFailed: "Copy failed — expand the tray to copy manually",
    exportDiffHeader: (n, onDef) => `claude-hud choices (${n} changes${onDef ? " from plugin defaults" : ""} to match the preview)`,
    exportNotes: (text) => `Notes: ${text}`,
    aboutHtml: ({ version, commitHtml, day, builtAt, repo }) => {
      const note = [commitHtml, day].filter(Boolean).join(", ");
      return [
        `Preview rendered by claude-hud ${version}${note ? ` (${note})` : ""}`,
        `Built ${builtAt} UTC`,
        `<a href="${repo}">claude-hud source</a>`
      ].join('<span class="sep">·</span>');
    }
  }
};
