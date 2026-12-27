// The hand-written layer on top of claude-hud's own schema: grouping, Chinese wording, and the few layout
// facts only a person can know. Data only, so it can be dumped, diffed and checked.
//
// Every entry is optional. The page builds its options from the plugin's schema (src/catalog.js); this file
// only decides how they are grouped and worded. An entry that points at something the plugin no longer has
// is dropped with a note, and a key, element or segment missing here still shows up, in English, under 未归类.
//
// Tags (things you can add to the HUD):
//   flag         boolean key that turns it on
//   textKey      text key that turns it on when not empty (the tag has no flag)
//   segment      first-line piece it is drawn in; block  element (row) it is drawn in
//   blockWhen    with both: it lives in its block while this holds, else in its segment. Without it, a tag with
//                both is a block in the multi-line layout and a first-line piece in the single-line one
//   off          extra keys set to these values when the tag is removed, so nothing of it lingers
//   fixed        it has a fixed spot on the first line instead of a movable piece
//   defaultText  what a textKey tag starts with when it is added
//   compactAlways  the single-line layout always draws it, whatever its flags or the element order
//   options      its option keys, in display order (worded under `keys`)
// A tag with no flag and no textKey is on while its block is in the element order.
//
// Keys (wording for options, global settings and anything else the page lists):
//   title, desc, placeholder, unit; labels [[value, label]] in display order; hide [values]; min/max narrow
//   what the plugin accepts, and integer: true where its rule rounds what its words call "a number";
//   fallback is the number an optional number starts at when switched on;
//   when is { key, is } | { key, in: [values] } | { key, not } and shows the option only while it holds.
//   A key with a title but no desc shows no description; without a title it falls back to the plugin's English.
//   Keys starting with @ are the builder's own and never reach the config.

const PERCENT = { min: 0, max: 100, unit: "%" };
const MAX_VISIBLE_DESC = "超出的合并成「+N more」，0 表示全部列出。";
const ABSOLUTE_TIMES = ["absolute", "both", "elapsedAndAbsolute"];

export const OVERLAY = {
  groups: [
    { id: "line1", title: "主信息栏" },
    { id: "meter", title: "上下文与用量" },
    { id: "cache", title: "缓存与令牌" },
    { id: "activity", title: "正在发生的事" },
    { id: "around", title: "环境与时间" }
  ],

  /** Pieces of the first line that can change places. `external` ones are drawn from outside the config. */
  segments: [
    { id: "model", title: "模型" },
    { id: "project", title: "项目" },
    { id: "advisor", title: "顾问模型" },
    { id: "sessionName", title: "会话名" },
    { id: "version", title: "版本" },
    // The output of the statusLine command's --extra-cmd: no config key switches it, it can only be ordered.
    { id: "extra", title: "命令输出", external: true },
    { id: "agentCount", title: "子代理数" },
    { id: "workflowCount", title: "工作流数" },
    { id: "duration", title: "时长" },
    { id: "cost", title: "费用" },
    { id: "speed", title: "输出速度" },
    { id: "auth", title: "登录方式" },
    // Only the single-line layout draws it on the first line; the multi-line one gives it an element.
    { id: "compactions", title: "压缩次数" }
  ],
  /**
   * The order each layout draws the first-line pieces in when projectLineOrder is empty. Neither follows the
   * plugin's own list of pieces any more: since 0.23.0 both draw the two counts in the middle of the line
   * while the list names them last. A layout left out here falls back to that list.
   */
  segmentOrder: {
    expanded: ["model", "project", "advisor", "sessionName", "version", "extra", "agentCount", "workflowCount", "duration", "cost", "speed", "auth", "compactions"],
    compact: ["model", "project", "sessionName", "version", "compactions", "advisor", "duration", "cost", "speed", "extra", "agentCount", "workflowCount", "auth"]
  },

  /** Rows of the multi-line layout. Each one is a claude-hud "element". */
  blocks: [
    // The element that draws the primary composite bar, where every first-line piece lives.
    { id: "project", title: "主信息栏", firstLine: true },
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
    // These two print on their own last lines until they are given a place in the element order.
    { id: "sessionTokens", title: "会话令牌", tail: true },
    { id: "compactions", title: "压缩次数", tail: true },
    { id: "cost", title: "费用" }
  ],

  tags: [
    {
      id: "model", group: "line1", title: "模型", segment: "model", flag: "display.showModel",
      desc: "方括号里的模型名。",
      options: ["display.showEffortLevel", "display.effortFormat", "display.modelFormat", "display.modelOverride", "display.showProvider", "display.providerName", "display.modelSource"]
    },
    {
      id: "projectPath", group: "line1", title: "项目路径", segment: "project", flag: "display.showProject",
      desc: "当前所在的目录。",
      options: ["pathLevels", "display.showLaunchDir"]
    },
    {
      id: "addedDirs", group: "line1", title: "附加目录", segment: "project", block: "addedDirs", flag: "display.showAddedDirs",
      blockWhen: { key: "display.addedDirsLayout", is: "line" },
      desc: "用 /add-dir 加进来的目录，最多显示 5 个。",
      options: ["display.addedDirsLayout"]
    },
    {
      id: "git", group: "line1", title: "Git", segment: "project", flag: "gitStatus.enabled",
      // The list of changed files prints on a line of its own, whether or not the first line is on the board.
      elsewhere: true,
      desc: "当前分支和改动情况。",
      options: [
        "gitStatus.showDirty", "gitStatus.showAheadBehind", "gitStatus.showFileStats", "gitStatus.showWorktree", "gitStatus.protectedBranches",
        "gitStatus.pushWarningThreshold", "gitStatus.pushCriticalThreshold", "gitStatus.branchOverflow",
        "jjStatus.enabled", "jjStatus.showDirty", "jjStatus.showConflicts"
      ]
    },
    {
      id: "advisor", group: "line1", title: "顾问模型", segment: "advisor", flag: "display.showAdvisor",
      desc: "你用 /advisor 设置的顾问模型。",
      options: ["display.advisorOverride"]
    },
    { id: "sessionName", group: "line1", title: "会话名", segment: "sessionName", flag: "display.showSessionName", desc: "/rename 起的名字，或 Claude Code 自动生成的标题。", options: [] },
    { id: "version", group: "line1", title: "Claude Code 版本", segment: "version", flag: "display.showClaudeCodeVersion", desc: "正在运行的版本号。", options: [] },
    { id: "duration", group: "line1", title: "会话时长", segment: "duration", flag: "display.showDuration", desc: "这次会话已经开了多久。", options: [] },
    {
      id: "cost", group: "line1", title: "费用", segment: "cost", block: "cost", flag: "display.showCost",
      blockWhen: { key: "@costPlacement", is: "block" },
      off: { "display.showDailyCost": false, "display.showWeeklyCost": false },
      desc: "Claude Code 报告的这次会话的费用。",
      options: ["display.showDailyCost", "display.showWeeklyCost", "display.weeklyCostPeriod", "display.showRoutedCost", "@costPlacement"]
    },
    { id: "speed", group: "line1", title: "输出速度", segment: "speed", flag: "display.showSpeed", desc: "最近一次回复的输出速度。", options: [] },
    {
      id: "auth", group: "line1", title: "登录方式", segment: "auth", flag: "display.showAuth",
      off: { "display.showAuthUser": false },
      desc: "当前登录的订阅方案；用 API Key 时显示 API Key。",
      options: ["display.showAuthUser", "display.authUserFullEmail", "display.authUserLength"]
    },
    { id: "agentCount", group: "line1", title: "运行中的子代理数", segment: "agentCount", flag: "display.showAgentCount", desc: "这次会话里还在跑的子代理有几个，一个都没有时显示 0。和「子代理」那一行不同，它只报个数，而且每一个在跑的都算。", options: [] },
    { id: "workflowCount", group: "line1", title: "运行中的工作流数", segment: "workflowCount", flag: "display.showWorkflowCount", desc: "这次会话里还在跑的工作流有几个，一个都没有时显示 0。工作流里面的子代理不算进子代理数。", options: [] },
    {
      id: "custom", group: "line1", title: "自定义文字", fixed: true, textKey: "display.customLine", defaultText: "✦ 专注",
      desc: "在主信息栏加一段你自己的文字。",
      options: ["display.customLine", "display.customLinePosition"]
    },

    {
      id: "context", group: "meter", title: "上下文", block: "context", compactAlways: true,
      desc: "上下文窗口用了多少。",
      options: ["display.showContextBar", "display.contextValue", "display.showTokenBreakdown", "display.contextWarningThreshold", "display.contextCriticalThreshold", "display.autoCompactWindow"]
    },
    {
      id: "usage", group: "meter", title: "订阅用量", block: "usage", flag: "display.showUsage",
      desc: "5 小时和每周两个用量窗口。",
      options: [
        "display.usageBarEnabled", "display.usageCompact", "display.usageValue", "display.timeFormat", "display.showResetLabel", "display.hourCycle",
        "display.showClockSeconds", "display.usagePace", "display.sevenDayThreshold", "display.usageThreshold", "display.usageCautionThreshold",
        "display.usageWarningThreshold", "display.usageCriticalThreshold", "display.showModelScopedUsage", "display.externalUsageFreshnessMs"
      ]
    },

    { id: "promptCache", group: "cache", title: "缓存到期时间", block: "promptCache", flag: "display.showPromptCache", desc: "主对话的提示缓存什么时候过期。", options: ["display.promptCacheFormat"] },
    { id: "cacheHitRate", group: "cache", title: "缓存命中率", block: "cacheHitRate", flag: "display.showCacheHitRate", desc: "这次会话的提示缓存命中率。", options: [] },
    { id: "sessionTokens", group: "cache", title: "会话累计令牌", block: "sessionTokens", flag: "display.showSessionTokens", desc: "这次会话一共用了多少令牌。", options: [] },
    { id: "lastTurnTokens", group: "cache", title: "上一轮用掉的令牌", block: "sessionTokens", flag: "display.showLastTurnTokens", desc: "从你上一次提问到现在用掉的令牌。", options: [] },
    { id: "compactions", group: "cache", title: "压缩次数", segment: "compactions", block: "compactions", flag: "display.showCompactions", desc: "这次会话发生过几次上下文压缩；第一次压缩之前不显示。", options: [] },

    { id: "tools", group: "activity", title: "工具活动", block: "tools", flag: "display.showTools", desc: "正在运行的工具和已完成工具的次数。", options: ["display.toolsMaxVisible", "display.toolNameMaxLength"] },
    // While this is switched on the plugin leaves Skill calls out of the tools line, even when no order lists the element.
    { id: "skills", group: "activity", title: "用过的技能", block: "skills", flag: "display.showSkills", elsewhere: true, desc: "这次会话调用过的技能。打开后，工具活动里不再重复列出技能调用。", options: ["display.skillsMaxVisible"] },
    { id: "mcp", group: "activity", title: "用过的 MCP", block: "mcp", flag: "display.showMcp", desc: "这次会话用到的 MCP 服务。", options: [] },
    { id: "agents", group: "activity", title: "子代理", block: "agents", flag: "display.showAgents", desc: "正在运行和刚刚结束的子代理。", options: ["display.showAgentEffort"] },
    { id: "todos", group: "activity", title: "待办进度", block: "todos", flag: "display.showTodos", desc: "正在做的那条待办和完成进度。", options: [] },

    { id: "configCounts", group: "around", title: "配置计数", block: "environment", flag: "display.showConfigCounts", desc: "CLAUDE.md、规则、MCP、钩子各有多少个。", options: ["display.environmentThreshold"] },
    { id: "outputStyle", group: "around", title: "输出风格", block: "environment", flag: "display.showOutputStyle", desc: "当前的输出风格。", options: [] },
    { id: "memory", group: "around", title: "内存占用", block: "memory", flag: "display.showMemoryUsage", desc: "系统内存的大致占用，只在多行布局里有。", options: [] },
    { id: "sessionStart", group: "around", title: "会话开始时间", block: "sessionTime", flag: "display.showSessionStartDate", desc: "这次会话是什么时候开始的。", options: [] },
    { id: "lastReply", group: "around", title: "上次回复时间", block: "sessionTime", flag: "display.showLastResponseAt", desc: "最后一次回复是多久以前。", options: [] }
  ],

  keys: {
    "display.showEffortLevel": { title: "推理强度", desc: "在模型名后面显示当前的推理强度。" },
    "display.effortFormat": {
      title: "推理强度的写法", labels: [["full", "符号加文字"], ["symbol", "只要符号"], ["text", "只要文字"]],
      when: { key: "display.showEffortLevel", is: true }
    },
    "display.modelFormat": {
      title: "模型名的长短", labels: [["full", "完整"], ["compact", "去掉 (1M context) 这类后缀"], ["short", "再去掉开头的 Claude"]],
      desc: "可在上方预览栏「更多参数」里把模型切换为 Claude Opus 4.6 (1M context) 来查看三者差别。"
    },
    "display.modelOverride": { title: "换成自己写的名字", placeholder: "不填就显示真实的模型名" },
    "display.showProvider": { title: "服务商放在模型名前面", desc: "走代理、不同服务商有同名模型时用得上。识别不到服务商又没填名称时没有效果。" },
    "display.providerName": { title: "服务商名称", placeholder: "不填就用自动识别的", when: { key: "display.showProvider", is: true } },
    "display.modelSource": {
      title: "模型名取自哪里", labels: [["stdin", "Claude Code 请求的模型"], ["auto", "代理换成了非 Claude 模型时显示实际的"], ["transcript", "接口实际返回的模型"]],
      desc: "不走代理时三者没有差别。"
    },

    "pathLevels": { title: "显示几级目录", labels: [[1, "1 级"], [2, "2 级"], [3, "3 级"], ["full", "完整路径"]] },
    "display.showLaunchDir": { title: "补上启动目录的名字", desc: "当前目录已经离开启动 Claude Code 的那一级时，在前面补上启动目录名。" },

    "display.addedDirsLayout": { title: "放在哪里", labels: [["inline", "跟在项目名后面"], ["line", "单独占一行"]] },

    "gitStatus.showDirty": { title: "未提交标记", desc: "有未提交的改动时，分支名后面加 *。" },
    "gitStatus.showAheadBehind": { title: "领先和落后的提交数", desc: "比远端多几个、少几个提交，比如 ↑3 ↓1。" },
    "gitStatus.showFileStats": { title: "文件改动统计", desc: "分支后显示增删行数，并在最后另起一行列出改动的文件。" },
    "gitStatus.showWorktree": { title: "工作树名", desc: "在 git worktree 里才会出现。可在上方「更多参数」中勾选 Worktree 预览。" },
    "gitStatus.protectedBranches": { title: "需要小心的分支", placeholder: "例如 main, master", desc: "在这些分支上，分支名用危险色加 🚨 标出来。可在上方「更多参数」里把分支改成 main 预览。" },
    "gitStatus.pushWarningThreshold": {
      title: "未推送提交的警告线", min: 0, max: 999, desc: "未推送的提交达到这个数时用警告色，0 表示不启用。要先打开「领先和落后的提交数」。",
      when: { key: "gitStatus.showAheadBehind", is: true }
    },
    "gitStatus.pushCriticalThreshold": {
      title: "未推送提交的危险线", min: 0, max: 999, desc: "达到这个数时用危险色，0 表示不启用。",
      when: { key: "gitStatus.showAheadBehind", is: true }
    },
    "gitStatus.branchOverflow": { title: "分支名太长时", labels: [["truncate", "始终和项目名连在一起"], ["wrap", "允许 Git 这一段单独换行"]] },
    "jjStatus.enabled": { title: "jj（Jujutsu）支持", desc: "目录里有 .jj 时改用 jj 的状态，不再显示 Git。只对 jj 仓库有意义。" },
    "jjStatus.showDirty": { title: "jj 的未提交标记", when: { key: "jjStatus.enabled", is: true } },
    "jjStatus.showConflicts": { title: "jj 的冲突标记", when: { key: "jjStatus.enabled", is: true } },

    "display.advisorOverride": { title: "换成自己写的文字", placeholder: "不填就自动识别" },

    "display.showDailyCost": { title: "今天的累计", desc: "把各个会话的费用记进一个按天的小账本，显示今天的合计，本地时间零点清零。" },
    "display.showWeeklyCost": { title: "本周的累计", desc: "同一个账本里这一周的合计。" },
    "display.weeklyCostPeriod": {
      title: "一周怎么算",
      labels: [["quota", "跟随 7 天限额窗口"], ["monday", "周一起"], ["tuesday", "周二起"], ["wednesday", "周三起"], ["thursday", "周四起"], ["friday", "周五起"], ["saturday", "周六起"], ["sunday", "周日起"]],
      desc: "只改变金额，不改变样子。", when: { key: "display.showWeeklyCost", is: true }
    },
    "display.showRoutedCost": { title: "Bedrock / Vertex 的会话也显示", desc: "只对走这两家云厂商计费的会话有影响。" },
    "@costPlacement": { title: "放在哪里", labels: [["line1", "主信息栏里"], ["block", "单独一块，可以拖到别的行"]] },

    "display.showAuthUser": { title: "登录账号", desc: "显示账号的用户名，也就是邮箱 @ 前面的部分。" },
    "display.authUserFullEmail": { title: "显示完整邮箱", when: { key: "display.showAuthUser", is: true } },
    "display.authUserLength": { title: "账号最多几个字符", min: 0, max: 128, desc: "超出的部分用 … 截断，0 表示不截断。", when: { key: "display.showAuthUser", is: true } },

    "display.customLine": { title: "文字", placeholder: "最多 80 个字符" },
    "display.customLinePosition": { title: "位置", labels: [["last", "主信息栏结尾"], ["first", "主信息栏开头"]] },

    "display.showContextBar": { title: "进度条" },
    "display.contextValue": { title: "数值写法", labels: [["percent", "百分比"], ["tokens", "令牌数"], ["remaining", "剩余百分比"], ["both", "百分比加令牌数"]] },
    "display.showTokenBreakdown": { title: "占用高时列出令牌明细", desc: "达到危险线后才出现。拖动上方「上下文」滑条超过危险线即可预览。" },
    "display.contextWarningThreshold": { title: "警告线", ...PERCENT, desc: "占用达到这个百分比时变成警告色。" },
    "display.contextCriticalThreshold": { title: "危险线", ...PERCENT, desc: "达到这个百分比时变成危险色，并显示令牌明细。" },
    "display.autoCompactWindow": {
      title: "按自动压缩窗口算百分比", min: 1, max: 100000000, fallback: 200000, placeholder: "例如 200000",
      desc: "填一个窗口大小后，百分比按它来算，和 /context 显示的一致；不填按模型的完整窗口算。"
    },

    "display.usageBarEnabled": { title: "进度条", desc: "关掉后只有文字。" },
    "display.usageCompact": { title: "紧凑写法", desc: "写成「5h: 34% (2h 10m)」这样的短文字；开启后进度条的设置不再生效。" },
    "display.usageValue": { title: "数值写法", labels: [["percent", "已经用掉的"], ["remaining", "还剩下的"]] },
    "display.timeFormat": {
      title: "重置时间的写法",
      labels: [["relative", "倒计时"], ["absolute", "几点重置"], ["both", "两者都要"], ["elapsed", "窗口已过去的比例"], ["elapsedAndAbsolute", "比例加几点重置"]]
    },
    "display.showResetLabel": { title: "倒计时前写「resets in」" },
    "display.hourCycle": {
      title: "小时制", labels: [["auto", "跟随系统"], ["h12", "12 小时制"], ["h23", "24 小时制"], ["h11", "h11"], ["h24", "h24"]],
      when: { key: "display.timeFormat", in: ABSOLUTE_TIMES }
    },
    "display.showClockSeconds": { title: "时刻精确到秒", when: { key: "display.timeFormat", in: ABSOLUTE_TIMES } },
    "display.usagePace": { title: "节奏提醒", desc: "按当前速度会在重置前用完时，标成警告色或危险色并加上 ▲。拉高上方「5h 用量」并调小「更多参数」里的 5h 已过时间可预览。" },
    "display.sevenDayThreshold": { title: "每周用量从多少开始显示", ...PERCENT, desc: "低于这个百分比时不显示每周用量，0 表示一直显示。" },
    "display.usageThreshold": { title: "用量低于多少时整段隐藏", ...PERCENT, desc: "两个窗口都低于这个百分比时不显示用量，0 表示一直显示。" },
    "display.usageCautionThreshold": { title: "提醒线", ...PERCENT, desc: "用量到这个百分比先变成提醒色，再往上才是警告色。0 表示不分这一档；设得不比警告线低也等于没有。" },
    "display.usageWarningThreshold": { title: "警告线", ...PERCENT },
    "display.usageCriticalThreshold": { title: "危险线", ...PERCENT },
    "display.showModelScopedUsage": { title: "按模型的每周限额", desc: "这份数据要靠外部用量快照提供，没有配置时看不到，示例里也没有。" },
    "display.externalUsageFreshnessMs": { title: "外部用量快照的有效期", min: 0, max: 86400000, unit: "毫秒", desc: "快照超过这么久就不再采用。不改变样子。" },

    "display.promptCacheFormat": { title: "写法", labels: [["absolute", "几点过期"], ["relative", "还剩多久"]], desc: "「还剩多久」要配合状态栏自动刷新才会走动。" },

    "display.toolsMaxVisible": { title: "最多列几种已完成的工具", min: 0, max: 50, desc: MAX_VISIBLE_DESC },
    "display.toolNameMaxLength": { title: "工具名最多几个字符", min: 0, max: 200, desc: "0 表示不截断；截断时 MCP 工具只保留最后一段名字。" },
    "display.skillsMaxVisible": { title: "最多列几个", min: 0, max: 50, desc: MAX_VISIBLE_DESC },
    "display.showAgentEffort": { title: "显示子代理的推理强度" },
    "display.environmentThreshold": { title: "合计达到多少才显示", min: 0, max: 100, desc: "0 表示一直显示。示例里合计是 13。" },

    "lineLayout": {
      title: "布局", labels: [["expanded", "多行"], ["compact", "单行"]],
      desc: "单行布局把会话信息压成一行，各部分的位置由插件决定，只有主信息栏里的先后可以调。"
    },
    // zh-Hans and zh-TW are the plugin's aliases of zh and zh-Hant.
    "language": { title: "标签语言", labels: [["en", "English"], ["zh", "简体中文"], ["zh-Hant", "繁體中文"], ["pt-BR", "Português"]], hide: ["zh-Hans", "zh-TW"] },
    "showSeparators": { title: "活动行上方的分隔线", desc: "在会话信息和工具、子代理这些活动行之间画一条线。" },
    // The plugin floors it and caps it at 1000 columns, so anything else would come back changed.
    "maxWidth": { title: "后备宽度", min: 10, max: 1000, integer: true, fallback: 120, placeholder: "例如 120", unit: "列", desc: "只在探测不到终端宽度时使用。" },
    "forceMaxWidth": { title: "强制使用后备宽度", desc: "即使探测到了终端宽度，也按后备宽度折行。", when: { key: "maxWidth", not: null } }
  },

  /** Settings that belong to the whole HUD rather than to one tag, in display order. */
  globals: ["lineLayout", "language", "showSeparators", "maxWidth", "forceMaxWidth"],

  colorRoles: [
    { key: "colors.model", title: "模型徽标" },
    { key: "colors.project", title: "项目路径" },
    { key: "colors.git", title: "Git 外框", desc: "「git:(」和「)」" },
    { key: "colors.gitBranch", title: "分支名" },
    { key: "colors.context", title: "上下文", desc: "正常范围内" },
    { key: "colors.usage", title: "用量", desc: "正常范围内" },
    { key: "colors.warning", title: "警告色" },
    { key: "colors.usageCaution", title: "用量提醒色", desc: "提醒线到警告线之间；没设提醒线时用不到" },
    { key: "colors.usageWarning", title: "用量警告色" },
    { key: "colors.critical", title: "危险色" },
    { key: "colors.label", title: "标签和次要文字" },
    { key: "colors.custom", title: "自定义文字" }
  ],
  namedColors: [["dim", "暗"], ["red", "红"], ["green", "绿"], ["yellow", "黄"], ["magenta", "品红"], ["cyan", "青"], ["brightBlue", "亮蓝"], ["brightMagenta", "亮品红"]],
  numberedColors: [],
  barChars: [
    { key: "colors.barFilled", title: "进度条已用部分", choices: ["█", "■", "▰", "●", "▮", "#"] },
    { key: "colors.barEmpty", title: "进度条未用部分", choices: ["░", "□", "▱", "○", "▯", "-", "·"] }
  ]
};
