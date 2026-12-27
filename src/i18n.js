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
    line1: "Main bar",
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
    project: "Main bar", addedDirs: "Added dirs", context: "Context", usage: "Usage", promptCache: "Prompt cache",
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
    custom: { title: "Custom text", desc: "Add a custom note to the main bar.", defaultText: "✦ focus" },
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
      desc: 'Switch the preview model to "Claude Opus 4.6 (1M context)" under More parameters above to compare all three.',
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
    "gitStatus.showWorktree": { title: "Worktree name", desc: 'Only shown inside a git worktree. Toggle Worktree under "More parameters" above to preview.' },
    "gitStatus.protectedBranches": { title: "Protected branches", desc: 'Highlight these branches in critical color with 🚨. Set the branch to "main" under "More parameters" above to preview.', placeholder: "e.g. main, master" },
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
    "@costPlacement": { title: "Placement", choices: { line1: "In main bar", block: "Own block (draggable to any row)" } },
    "display.showAuthUser": { title: "Account name", desc: "Show the local part of the signed-in email." },
    "display.authUserFullEmail": { title: "Full email address" },
    "display.authUserLength": { title: "Max account length", desc: "Truncate longer names with … (0 = no limit)." },
    "display.customLine": { title: "Text", placeholder: "Up to 80 characters" },
    "display.customLinePosition": { title: "Position", choices: { last: "End of main bar", first: "Start of main bar" } },
    "display.showContextBar": { title: "Progress bar" },
    "display.contextValue": { title: "Value format", choices: { percent: "Percent", tokens: "Token count", remaining: "Remaining %", both: "Percent + tokens" } },
    "display.showTokenBreakdown": { title: "Token breakdown when critical", desc: "Appears once context hits critical. Drag the Context slider above past the critical threshold to preview." },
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
    "display.usagePace": { title: "Usage pace alert", desc: 'Escalate color and show ▲ when burn rate would exhaust quota before reset. Raise 5h usage and lower elapsed time under "More parameters" to preview.' },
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
    lineLayout: { title: "Layout mode", desc: "Compact packs session info into one line; only segment order inside the main bar can be changed.", choices: { expanded: "Multi-line (expanded)", compact: "Single-line (compact)" } },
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
    dim: "Dim", red: "Red", green: "Green", yellow: "Yellow", magenta: "Magenta", cyan: "Cyan", brightBlue: "Bright blue", brightMagenta: "Bright magenta"
  },
  skins: { paper: "Paper", terminal: "Terminal", glass: "Liquid Glass", retro: "Retro" }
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
    modeToDarkTitle: "切换到深色模式",
    modeToLightTitle: "切换到浅色模式",
    lede: (version) =>
      `点标签加入 HUD，选中后在右侧微调，排版区调整行列，底部复制或下载配置。由 claude-hud ${version} 真实渲染器实时预览。`,
    stageAria: "HUD 预览",
    simToggle: "更多参数 ▾",
    simToggleOpen: "收起参数 ▴",
    simPanelAria: "更多模拟会话参数",
    simContext: "上下文",
    simUsage5h: "5h 用量",
    simUsage7d: "7 天用量",
    simElapsed: "5h 已过时间",
    simElapsedVal: (min) => `${Math.floor(min / 60)}h ${min % 60}m`,
    simWidth: "终端宽度",
    simWidthVal: (w, isYours) => `${w} 列${isYours ? "（本机）" : ""}`,
    simModel: "模拟模型",
    simEffort: "推理强度",
    simBranch: "分支",
    simVcs: "版本库",
    simAhead: "领先 ↑",
    simBehind: "落后 ↓",
    simCacheHit: "缓存命中",
    simMemory: "内存占用",
    simCompactions: "压缩次数",
    simAgents: "运行中子代理",
    simWorkflows: "运行中工作流",
    simWorktree: "Worktree",
    simDirty: "未提交 *",
    simActive: "活动内容（工具/待办）",
    simReset: "重置",
    simSummary: ({ modelName, branch, vcs, worktree, active }) =>
      `模拟会话：${modelName} · ${vcs === "jj" ? "jj" : "git"}:${branch}${worktree ? " (hotfix)" : ""}${active ? "" : " · 空闲会话"}`,
    themeLabel: "终端底色",
    themeDark: "深色",
    themeLight: "浅色",
    previewError: (msg) => `预览出错：${msg}`,
    emptyPreviewNoMatch: "加进来的内容在当前模拟参数下都不出现，可调整上方滑条或开关试试。",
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
    groupLine1Hint: "同属一个复合块，默认排在第 1 行，可整块拖到任意行，栏内各段可左右互换。",
    removeTagAria: (title) => `拿掉${title}`,
    boardTitle: "排版",
    boardHint: "点每行左侧 ↑ / ↓ 调整整行上下顺序；拖动块做行内左右互换、跨行合并或拖到行间横线拆分。主信息栏可整块移动，栏内各段也可左右互换。",
    compactBoardHint: "单行布局下，各部分的位置由插件决定，只有主信息栏里这几段的先后可以拖。",
    boardRow1: "主信息栏",
    boardMainBadge: "主栏",
    boardRowN: (n) => `第 ${n} 行`,
    rowMoveUp: (n) => `将第 ${n} 行上移`,
    rowMoveDown: (n) => `将第 ${n} 行下移`,
    boardEmptyLine1: "还没有内容",
    boardEmpty: "加了标签以后，这里会出现它们的位置，可以拖着调整。",
    boardFixed: "固定",
    boardFilesNote: "Git 改动的文件列表，总在各行之后",
    boardTail: "最后",
    boardTailNoteHas: (n) => `这${countWord(n)}项默认排在最后；拖到上面的行里可以换位置`,
    boardTailNoteEmpty: (names) => `${names}可以拖回这里`,
    boardDraggableAria: (title) => `${title}，可以拖动`,
    boardLine1DragAria: "主信息栏，可以整块拖动",
    fixedPieceTitle: (title) => `${title}只能放在主信息栏开头或结尾，在它的细节里选`,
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
    colorCodePlaceholder: "#rrggbb / 0-255",
    colorCodeAria: (label) => `${label}色值或 256 色号`,
    charCustomAria: (label) => `${label}自选字符`,
    pathNote: (baseWord, valHtml) => `这一项是文件路径，<code>hud set</code> 不接受，要直接改 config.json。${valHtml ? `${baseWord}：${valHtml}` : ""}`,
    jsonHint: (accepts) => `JSON，要符合：<code lang="en">${accepts}</code>`,
    invalidJson: "这不是有效的 JSON。",
    rejectedValue: (problem) => `claude-hud 不接受这个值：${problem}`,
    posLine1Title: "在主信息栏里的位置",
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
    colorsHint: "前 8 项是 claude-hud 内置终端色名（实际效果随你的终端主题变化，色块为常见主题参考）；其余精确颜色请点「自选」或直接输入 #rrggbb / 0–255 色号。",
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
    modeToDarkTitle: "Switch to dark mode",
    modeToLightTitle: "Switch to light mode",
    lede: (version) =>
      `Toggle tags, tune options on the right, arrange rows in Layout, and export below — rendered live by claude-hud ${version}.`,
    stageAria: "HUD preview",
    simToggle: "More ▾",
    simToggleOpen: "Less ▴",
    simPanelAria: "More simulation parameters",
    simContext: "Context",
    simUsage5h: "5h usage",
    simUsage7d: "7d usage",
    simElapsed: "5h elapsed",
    simElapsedVal: (min) => `${Math.floor(min / 60)}h ${min % 60}m`,
    simWidth: "Width",
    simWidthVal: (w, isYours) => `${w} cols${isYours ? " (yours)" : ""}`,
    simModel: "Demo model",
    simEffort: "Effort",
    simBranch: "Branch",
    simVcs: "VCS",
    simAhead: "Ahead ↑",
    simBehind: "Behind ↓",
    simCacheHit: "Cache hit",
    simMemory: "Memory",
    simCompactions: "Compactions",
    simAgents: "Running agents",
    simWorkflows: "Running workflows",
    simWorktree: "Worktree",
    simDirty: "Dirty *",
    simActive: "Active session (tools/todos)",
    simReset: "Reset",
    simSummary: ({ modelName, branch, vcs, worktree, active }) =>
      `Simulated session: ${modelName} · ${vcs === "jj" ? "jj" : "git"}:${branch}${worktree ? " (hotfix)" : ""}${active ? "" : " · idle"}`,
    themeLabel: "Terminal theme",
    themeDark: "Dark",
    themeLight: "Light",
    previewError: (msg) => `Preview error: ${msg}`,
    emptyPreviewNoMatch: "None of the enabled items appear with the current simulation values — adjust the sliders above.",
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
    groupLine1Hint: "Bundled into one movable bar (row 1 by default); drag the whole bar to any row or reorder segments inside it.",
    removeTagAria: (title) => `Remove ${title}`,
    boardTitle: "Layout",
    boardHint: "Use ↑ / ↓ on the left of each row to reorder rows vertically; drag blocks to swap within a row, merge across rows, or split between rows. Drag the main bar as a whole or reorder segments inside it.",
    compactBoardHint: "In single-line mode, overall order is fixed by the plugin — only segment order inside the main bar can be changed.",
    boardRow1: "Main bar",
    boardMainBadge: "Main",
    boardRowN: (n) => `Line ${n}`,
    rowMoveUp: (n) => `Move line ${n} up`,
    rowMoveDown: (n) => `Move line ${n} down`,
    boardEmptyLine1: "Nothing yet",
    boardEmpty: "Add tags to see and drag their layout here.",
    boardFixed: "Fixed",
    boardFilesNote: "Git modified file list — always printed after all rows",
    boardTail: "Last",
    boardTailNoteHas: (n) => (n === 1 ? "Printed last by default; drag into a row above to place it" : "Printed last by default; drag into a row above to place them"),
    boardTailNoteEmpty: (names) => `${names} can be dragged back here`,
    boardDraggableAria: (title) => `${title}, draggable`,
    boardLine1DragAria: "Main bar, draggable",
    fixedPieceTitle: (title) => `${title} can only sit at the start or end of the main bar; change it in its options`,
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
    colorCodePlaceholder: "#rrggbb / 0-255",
    colorCodeAria: (label) => `Hex or 256-color code for ${label}`,
    charCustomAria: (label) => `Custom char for ${label}`,
    pathNote: (baseWord, valHtml) => `File path option — not accepted by <code>hud set</code>; edit config.json directly.${valHtml ? ` ${baseWord}: ${valHtml}` : ""}`,
    jsonHint: (accepts) => `JSON matching: <code lang="en">${accepts}</code>`,
    invalidJson: "Invalid JSON.",
    rejectedValue: (problem) => `Rejected by claude-hud: ${problem}`,
    posLine1Title: "Position in main bar",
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
    colorsHint: "These 8 are claude-hud's built-in ANSI terminal color names (actual shades follow your terminal theme; swatches are approximate). Use Custom or type #rrggbb / 0–255 for an exact color.",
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
