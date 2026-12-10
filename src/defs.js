// What the builder offers: tags you can add, where each one lives, and the variants each one has.
// Every claude-hud config key is owned by exactly one entry here (checked when the page is built).

const onOff = [[true, "开"], [false, "关"]];

/** Pieces of the first line that can change places, in the renderer's own order. */
export const SEGMENTS = [
  { id: "model", title: "模型" },
  { id: "project", title: "项目" },
  { id: "advisor", title: "顾问模型" },
  { id: "sessionName", title: "会话名" },
  { id: "version", title: "版本" },
  { id: "duration", title: "时长" },
  { id: "cost", title: "费用" },
  { id: "speed", title: "输出速度" },
  { id: "auth", title: "登录方式" }
];

/** Rows of the multi-line layout, in the plugin's default order. Each one is a claude-hud "element". */
export const BLOCKS = [
  { id: "project", title: "第一行" },
  { id: "addedDirs", title: "附加目录" },
  { id: "context", title: "上下文" },
  { id: "usage", title: "用量" },
  { id: "promptCache", title: "缓存到期" },
  { id: "cacheHitRate", title: "缓存命中率" },
  { id: "memory", title: "内存" },
  { id: "environment", title: "环境" },
  { id: "tools", title: "工具" },
  { id: "skills", title: "技能" },
  { id: "mcp", title: "MCP" },
  { id: "agents", title: "子代理" },
  { id: "todos", title: "待办" },
  { id: "sessionTime", title: "会话时间" },
  { id: "sessionTokens", title: "令牌" },
  { id: "compactions", title: "压缩次数" },
  { id: "cost", title: "费用" }
];

export const TAG_GROUPS = [
  { id: "line1", title: "第一行" },
  { id: "meter", title: "上下文与用量" },
  { id: "cache", title: "缓存与令牌" },
  { id: "activity", title: "正在发生的事" },
  { id: "around", title: "环境与时间" }
];

/**
 * A tag is something you can add to the HUD.
 *   flag     config key that turns it on
 *   segment  the first-line piece it belongs to, or
 *   block    the row element it belongs to
 *   off      extra keys forced off while the tag is absent, so nothing of it lingers
 *   options  its variants
 */
export const TAGS = [
  {
    id: "model", group: "line1", title: "模型", segment: "model", flag: "display.showModel",
    desc: "方括号里的模型名。",
    options: [
      { key: "display.showEffortLevel", title: "推理强度", type: "enum", choices: onOff, desc: "在模型名后面显示当前的推理强度。" },
      { key: "display.effortFormat", title: "推理强度的写法", type: "enum", choices: [["full", "符号加文字"], ["symbol", "只要符号"], ["text", "只要文字"]], when: (get) => get("display.showEffortLevel") },
      { key: "display.modelFormat", title: "模型名的长短", type: "enum", choices: [["full", "完整"], ["compact", "去掉 (1M context) 这类后缀"], ["short", "再去掉开头的 Claude"]], desc: "示例里的模型名「Fable 5.2」本来就没有前后缀，所以这里看不出差别。" },
      { key: "display.modelOverride", title: "换成自己写的名字", type: "text", maxLength: 80, placeholder: "不填就显示真实的模型名" },
      { key: "display.showProvider", title: "服务商放在模型名前面", type: "enum", choices: onOff, desc: "走代理、不同服务商有同名模型时用得上。识别不到服务商又没填名称时没有效果。" },
      { key: "display.providerName", title: "服务商名称", type: "text", maxLength: 40, placeholder: "不填就用自动识别的", when: (get) => get("display.showProvider") },
      { key: "display.modelSource", title: "模型名取自哪里", type: "enum", choices: [["stdin", "Claude Code 请求的模型"], ["auto", "代理换成了非 Claude 模型时显示实际的"], ["transcript", "接口实际返回的模型"]], desc: "不走代理时三者没有差别。" }
    ]
  },
  {
    id: "projectPath", group: "line1", title: "项目路径", segment: "project", flag: "display.showProject",
    desc: "当前所在的目录。",
    options: [
      { key: "pathLevels", title: "显示几级目录", type: "enum", choices: [[1, "1 级"], [2, "2 级"], [3, "3 级"], ["full", "完整路径"]] },
      { key: "display.showLaunchDir", title: "补上启动目录的名字", type: "enum", choices: onOff, desc: "当前目录已经离开启动 Claude Code 的那一级时，在前面补上启动目录名。" }
    ]
  },
  {
    id: "addedDirs", group: "line1", title: "附加目录", segment: "project", block: "addedDirs", flag: "display.showAddedDirs",
    desc: "用 /add-dir 加进来的目录，最多显示 5 个。",
    options: [
      { key: "display.addedDirsLayout", title: "放在哪里", type: "enum", choices: [["inline", "跟在项目名后面"], ["line", "单独占一行"]] }
    ]
  },
  {
    id: "git", group: "line1", title: "Git", segment: "project", flag: "gitStatus.enabled",
    desc: "当前分支和改动情况。",
    options: [
      { key: "gitStatus.showDirty", title: "未提交标记", type: "enum", choices: onOff, desc: "有未提交的改动时，分支名后面加 *。" },
      { key: "gitStatus.showAheadBehind", title: "领先和落后的提交数", type: "enum", choices: onOff, desc: "比远端多几个、少几个提交，比如 ↑3 ↓1。" },
      { key: "gitStatus.showFileStats", title: "文件改动统计", type: "enum", choices: onOff, desc: "分支后显示增删行数，并在最后另起一行列出改动的文件。" },
      { key: "gitStatus.showWorktree", title: "工作树名", type: "enum", choices: onOff, desc: "在 git worktree 里才会出现。切到「在 main 的工作树里」这个示例状态可以看到。" },
      { key: "gitStatus.protectedBranches", title: "需要小心的分支", type: "list", placeholder: "例如 main, master", desc: "在这些分支上，分支名用危险色加 🚨 标出来。切到「在 main 的工作树里」可以看到。" },
      { key: "gitStatus.pushWarningThreshold", title: "未推送提交的警告线", type: "number", min: 0, max: 999, desc: "未推送的提交达到这个数时用警告色，0 表示不启用。要先打开「领先和落后的提交数」。", when: (get) => get("gitStatus.showAheadBehind") },
      { key: "gitStatus.pushCriticalThreshold", title: "未推送提交的危险线", type: "number", min: 0, max: 999, desc: "达到这个数时用危险色，0 表示不启用。", when: (get) => get("gitStatus.showAheadBehind") },
      { key: "gitStatus.branchOverflow", title: "分支名太长时", type: "enum", choices: [["truncate", "始终和项目名连在一起"], ["wrap", "允许 Git 这一段单独换行"]] },
      { key: "jjStatus.enabled", title: "jj（Jujutsu）支持", type: "enum", choices: onOff, desc: "目录里有 .jj 时改用 jj 的状态，不再显示 Git。只对 jj 仓库有意义。" },
      { key: "jjStatus.showDirty", title: "jj 的未提交标记", type: "enum", choices: onOff, when: (get) => get("jjStatus.enabled") },
      { key: "jjStatus.showConflicts", title: "jj 的冲突标记", type: "enum", choices: onOff, when: (get) => get("jjStatus.enabled") }
    ]
  },
  {
    id: "advisor", group: "line1", title: "顾问模型", segment: "advisor", flag: "display.showAdvisor",
    desc: "你用 /advisor 设置的顾问模型。",
    options: [{ key: "display.advisorOverride", title: "换成自己写的文字", type: "text", maxLength: 80, placeholder: "不填就自动识别" }]
  },
  { id: "sessionName", group: "line1", title: "会话名", segment: "sessionName", flag: "display.showSessionName", desc: "/rename 起的名字，或 Claude Code 自动生成的标题。", options: [] },
  { id: "version", group: "line1", title: "Claude Code 版本", segment: "version", flag: "display.showClaudeCodeVersion", desc: "正在运行的版本号。", options: [] },
  { id: "duration", group: "line1", title: "会话时长", segment: "duration", flag: "display.showDuration", desc: "这次会话已经开了多久。", options: [] },
  {
    id: "cost", group: "line1", title: "费用", segment: "cost", block: "cost", flag: "display.showCost",
    off: { "display.showDailyCost": false, "display.showWeeklyCost": false },
    desc: "Claude Code 报告的这次会话的费用。",
    options: [
      { key: "display.showDailyCost", title: "今天的累计", type: "enum", choices: onOff, desc: "把各个会话的费用记进一个按天的小账本，显示今天的合计，本地时间零点清零。" },
      { key: "display.showWeeklyCost", title: "本周的累计", type: "enum", choices: onOff, desc: "同一个账本里这一周的合计。" },
      { key: "display.weeklyCostPeriod", title: "一周怎么算", type: "enum", choices: [["quota", "跟随 7 天限额窗口"], ["monday", "周一起"], ["tuesday", "周二起"], ["wednesday", "周三起"], ["thursday", "周四起"], ["friday", "周五起"], ["saturday", "周六起"], ["sunday", "周日起"]], desc: "只改变金额，不改变样子。", when: (get) => get("display.showWeeklyCost") },
      { key: "display.showRoutedCost", title: "Bedrock / Vertex 的会话也显示", type: "enum", choices: onOff, desc: "只对走这两家云厂商计费的会话有影响。" },
      { key: "@costPlacement", title: "放在哪里", type: "enum", choices: [["line1", "第一行里"], ["block", "单独一块，可以拖到别的行"]] }
    ]
  },
  { id: "speed", group: "line1", title: "输出速度", segment: "speed", flag: "display.showSpeed", desc: "最近一次回复的输出速度。", options: [] },
  {
    id: "auth", group: "line1", title: "登录方式", segment: "auth", flag: "display.showAuth",
    off: { "display.showAuthUser": false },
    desc: "当前登录的订阅方案；用 API Key 时显示 API Key。",
    options: [
      { key: "display.showAuthUser", title: "登录账号", type: "enum", choices: onOff, desc: "显示账号的用户名，也就是邮箱 @ 前面的部分。" },
      { key: "display.authUserFullEmail", title: "显示完整邮箱", type: "enum", choices: onOff, when: (get) => get("display.showAuthUser") },
      { key: "display.authUserLength", title: "账号最多几个字符", type: "number", min: 0, max: 128, desc: "超出的部分用 … 截断，0 表示不截断。", when: (get) => get("display.showAuthUser") }
    ]
  },
  {
    id: "custom", group: "line1", title: "自定义文字", fixed: true, textKey: "display.customLine",
    desc: "在第一行加一段你自己的文字。",
    options: [
      { key: "display.customLine", title: "文字", type: "text", maxLength: 80, placeholder: "最多 80 个字符" },
      { key: "display.customLinePosition", title: "位置", type: "enum", choices: [["last", "第一行结尾"], ["first", "第一行开头"]] }
    ]
  },

  {
    id: "context", group: "meter", title: "上下文", block: "context",
    desc: "上下文窗口用了多少。",
    options: [
      { key: "display.showContextBar", title: "进度条", type: "enum", choices: onOff },
      { key: "display.contextValue", title: "数值写法", type: "enum", choices: [["percent", "百分比"], ["tokens", "令牌数"], ["remaining", "剩余百分比"], ["both", "百分比加令牌数"]] },
      { key: "display.showTokenBreakdown", title: "占用高时列出令牌明细", type: "enum", choices: onOff, desc: "达到危险线后才出现。切到「上下文快满」可以看到。" },
      { key: "display.contextWarningThreshold", title: "警告线", type: "number", min: 0, max: 100, unit: "%", desc: "占用达到这个百分比时变成警告色。" },
      { key: "display.contextCriticalThreshold", title: "危险线", type: "number", min: 0, max: 100, unit: "%", desc: "达到这个百分比时变成危险色，并显示令牌明细。" },
      { key: "display.autoCompactWindow", title: "按自动压缩窗口算百分比", type: "optionalNumber", min: 1, max: 100000000, placeholder: "例如 200000", desc: "填一个窗口大小后，百分比按它来算，和 /context 显示的一致；不填按模型的完整窗口算。" }
    ]
  },
  {
    id: "usage", group: "meter", title: "订阅用量", block: "usage", flag: "display.showUsage",
    desc: "5 小时和每周两个用量窗口。",
    options: [
      { key: "display.usageBarEnabled", title: "进度条", type: "enum", choices: onOff, desc: "关掉后只有文字。" },
      { key: "display.usageCompact", title: "紧凑写法", type: "enum", choices: onOff, desc: "写成「5h: 34% (2h 10m)」这样的短文字；开启后进度条的设置不再生效。" },
      { key: "display.usageValue", title: "数值写法", type: "enum", choices: [["percent", "已经用掉的"], ["remaining", "还剩下的"]] },
      { key: "display.timeFormat", title: "重置时间的写法", type: "enum", choices: [["relative", "倒计时"], ["absolute", "几点重置"], ["both", "两者都要"], ["elapsed", "窗口已过去的比例"], ["elapsedAndAbsolute", "比例加几点重置"]] },
      { key: "display.showResetLabel", title: "倒计时前写「resets in」", type: "enum", choices: onOff },
      { key: "display.hourCycle", title: "小时制", type: "enum", choices: [["auto", "跟随系统"], ["h12", "12 小时制"], ["h23", "24 小时制"], ["h11", "h11"], ["h24", "h24"]], when: (get) => ["absolute", "both", "elapsedAndAbsolute"].includes(get("display.timeFormat")) },
      { key: "display.showClockSeconds", title: "时刻精确到秒", type: "enum", choices: onOff, when: (get) => ["absolute", "both", "elapsedAndAbsolute"].includes(get("display.timeFormat")) },
      { key: "display.usagePace", title: "节奏提醒", type: "enum", choices: onOff, desc: "按当前速度会在重置前用完时，标成警告色或危险色并加上 ▲。切到「用量吃紧」可以看到。" },
      { key: "display.sevenDayThreshold", title: "每周用量从多少开始显示", type: "number", min: 0, max: 100, unit: "%", desc: "低于这个百分比时不显示每周用量，0 表示一直显示。" },
      { key: "display.usageThreshold", title: "用量低于多少时整段隐藏", type: "number", min: 0, max: 100, unit: "%", desc: "两个窗口都低于这个百分比时不显示用量，0 表示一直显示。" },
      { key: "display.usageWarningThreshold", title: "警告线", type: "number", min: 0, max: 100, unit: "%" },
      { key: "display.usageCriticalThreshold", title: "危险线", type: "number", min: 0, max: 100, unit: "%" },
      { key: "display.showModelScopedUsage", title: "按模型的每周限额", type: "enum", choices: onOff, desc: "这份数据要靠外部用量快照提供，没有配置时看不到，示例里也没有。" },
      { key: "display.externalUsageFreshnessMs", title: "外部用量快照的有效期", type: "number", min: 0, max: 86400000, unit: "毫秒", desc: "快照超过这么久就不再采用。不改变样子。" }
    ]
  },

  { id: "promptCache", group: "cache", title: "缓存到期时间", block: "promptCache", flag: "display.showPromptCache", desc: "主对话的提示缓存什么时候过期。",
    options: [{ key: "display.promptCacheFormat", title: "写法", type: "enum", choices: [["absolute", "几点过期"], ["relative", "还剩多久"]], desc: "「还剩多久」要配合状态栏自动刷新才会走动。" }] },
  { id: "cacheHitRate", group: "cache", title: "缓存命中率", block: "cacheHitRate", flag: "display.showCacheHitRate", desc: "这次会话的提示缓存命中率。", options: [] },
  { id: "sessionTokens", group: "cache", title: "会话累计令牌", block: "sessionTokens", flag: "display.showSessionTokens", desc: "这次会话一共用了多少令牌。", options: [] },
  { id: "lastTurnTokens", group: "cache", title: "上一轮用掉的令牌", block: "sessionTokens", flag: "display.showLastTurnTokens", desc: "从你上一次提问到现在用掉的令牌。", options: [] },
  { id: "compactions", group: "cache", title: "压缩次数", block: "compactions", flag: "display.showCompactions", desc: "这次会话发生过几次上下文压缩；第一次压缩之前不显示。", options: [] },

  { id: "tools", group: "activity", title: "工具活动", block: "tools", flag: "display.showTools", desc: "正在运行的工具和已完成工具的次数。",
    options: [
      { key: "display.toolsMaxVisible", title: "最多列几种已完成的工具", type: "number", min: 0, max: 50, desc: "超出的合并成「+N more」，0 表示全部列出。" },
      { key: "display.toolNameMaxLength", title: "工具名最多几个字符", type: "number", min: 0, max: 200, desc: "0 表示不截断；截断时 MCP 工具只保留最后一段名字。" }
    ] },
  { id: "skills", group: "activity", title: "用过的技能", block: "skills", flag: "display.showSkills", desc: "这次会话调用过的技能。",
    options: [{ key: "display.skillsMaxVisible", title: "最多列几个", type: "number", min: 0, max: 50, desc: "超出的合并成「+N more」，0 表示全部列出。" }] },
  { id: "mcp", group: "activity", title: "用过的 MCP", block: "mcp", flag: "display.showMcp", desc: "这次会话用到的 MCP 服务。", options: [] },
  { id: "agents", group: "activity", title: "子代理", block: "agents", flag: "display.showAgents", desc: "正在运行和刚刚结束的子代理。",
    options: [{ key: "display.showAgentEffort", title: "显示子代理的推理强度", type: "enum", choices: onOff }] },
  { id: "todos", group: "activity", title: "待办进度", block: "todos", flag: "display.showTodos", desc: "正在做的那条待办和完成进度。", options: [] },

  { id: "configCounts", group: "around", title: "配置计数", block: "environment", flag: "display.showConfigCounts", desc: "CLAUDE.md、规则、MCP、钩子各有多少个。",
    options: [{ key: "display.environmentThreshold", title: "合计达到多少才显示", type: "number", min: 0, max: 100, desc: "0 表示一直显示。示例里合计是 13。" }] },
  { id: "outputStyle", group: "around", title: "输出风格", block: "environment", flag: "display.showOutputStyle", desc: "当前的输出风格。", options: [] },
  { id: "memory", group: "around", title: "内存占用", block: "memory", flag: "display.showMemoryUsage", desc: "系统内存的大致占用，只在多行布局里有。", options: [] },
  { id: "sessionStart", group: "around", title: "会话开始时间", block: "sessionTime", flag: "display.showSessionStartDate", desc: "这次会话是什么时候开始的。", options: [] },
  { id: "lastReply", group: "around", title: "上次回复时间", block: "sessionTime", flag: "display.showLastResponseAt", desc: "最后一次回复是多久以前。", options: [] }
];

/** Settings that belong to the whole HUD rather than to one tag. */
export const GLOBALS = [
  { key: "lineLayout", title: "布局", type: "enum", choices: [["expanded", "多行"], ["compact", "单行"]], desc: "单行布局把会话信息压成一行，各部分的位置由插件决定，只有第一行里的先后可以调。" },
  { key: "language", title: "标签语言", type: "enum", choices: [["en", "English"], ["zh", "简体中文"], ["zh-Hant", "繁體中文"], ["pt-BR", "Português"]] },
  { key: "showSeparators", title: "活动行上方的分隔线", type: "enum", choices: onOff, desc: "在会话信息和工具、子代理这些活动行之间画一条线。" },
  { key: "maxWidth", title: "后备宽度", type: "optionalNumber", min: 10, max: 1000, placeholder: "例如 120", unit: "列", desc: "只在探测不到终端宽度时使用。" },
  { key: "forceMaxWidth", title: "强制使用后备宽度", type: "enum", choices: onOff, desc: "即使探测到了终端宽度，也按后备宽度折行。", when: (get) => get("maxWidth") !== null }
];

export const COLOR_ROLES = [
  { key: "colors.model", title: "模型徽标" },
  { key: "colors.project", title: "项目路径" },
  { key: "colors.git", title: "Git 外框", desc: "「git:(」和「)」" },
  { key: "colors.gitBranch", title: "分支名" },
  { key: "colors.context", title: "上下文", desc: "正常范围内" },
  { key: "colors.usage", title: "用量", desc: "正常范围内" },
  { key: "colors.warning", title: "警告色" },
  { key: "colors.usageWarning", title: "用量警告色" },
  { key: "colors.critical", title: "危险色" },
  { key: "colors.label", title: "标签和次要文字" },
  { key: "colors.custom", title: "自定义文字" }
];
export const NAMED_COLORS = [["dim", "暗"], ["red", "红"], ["green", "绿"], ["yellow", "黄"], ["magenta", "品红"], ["cyan", "青"], ["brightBlue", "亮蓝"], ["brightMagenta", "亮品红"]];
export const NUMBERED_COLORS = [[208, "橙"], [214, "金"], [39, "天蓝"], [141, "淡紫"], [245, "灰"]];
export const BAR_CHARS = [
  { key: "colors.barFilled", title: "进度条已用部分", choices: ["█", "■", "▰", "●", "▮", "#"] },
  { key: "colors.barEmpty", title: "进度条未用部分", choices: ["░", "□", "▱", "○", "▯", "-", "·"] }
];

/** Keys the layout board writes by itself. */
export const BOARD_KEYS = ["elementOrder", "projectLineOrder", "display.mergeGroups", "display.rightAlign"];
/** Paths to files outside the plugin: `hud set` refuses them, so the builder only mentions them. */
export const FILE_KEYS = ["display.externalUsagePath", "display.externalUsageWritePath"];
