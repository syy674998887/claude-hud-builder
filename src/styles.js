// Ready-made looks for the HUD: the cards a visitor picks from before changing anything by hand.
// Plain data, written by hand like the overlay. A style only names things the catalog knows by id:
//   plain      true for the plugin's own defaults; such a style lists nothing else
//   tags       the tags that are on; every other tag is off
//   rows       elements per row of the multi-line layout, top to bottom
//   line       first-line pieces in order; the rest follow as the layout has them
//   rightAlign elements pinned to the right of their merged row
//   set        option values by config key; a tag is switched on by listing it in tags, not by its switch here
// Anything a style names that the plugin no longer has, or a value it no longer accepts, is left out when the
// style is applied and shows up in the drift report as `stale-style`. Colours are 256-colour numbers: fixed
// colours that do not follow the terminal's theme. They are picked for a dark background; on a light one the
// pale ones fade, which the page says above the cards.

const colors = (roles) => Object.fromEntries(Object.entries(roles).map(([role, value]) => [`colors.${role}`, value]));

export const STYLES = [
  {
    id: "classic", name: "经典", blurb: "插件装好就是这样：两行，模型、项目、上下文和用量",
    plain: true
  },
  {
    id: "minimal", name: "极简", blurb: "只占一行，没有进度条，颜色很淡",
    tags: ["model", "projectPath", "git", "context"],
    set: {
      lineLayout: "compact", "display.showContextBar": false, "display.modelFormat": "short",
      ...colors({ model: 250, project: 255, git: 243, gitBranch: 246, context: 108, usage: 108, label: 243, warning: 179, usageCaution: 144, usageWarning: 179, critical: 167, custom: 246 })
    }
  },
  {
    id: "sakura", name: "樱花", blurb: "一行，粉和淡紫，圆点进度条",
    tags: ["model", "projectPath", "git", "context", "usage"],
    set: {
      lineLayout: "compact", "display.usageCompact": true,
      ...colors({ model: 218, project: 225, git: 139, gitBranch: 183, context: 211, usage: 182, label: 139, warning: 222, usageCaution: 223, usageWarning: 216, critical: 197, custom: 218, barFilled: "●", barEmpty: "·" })
    }
  },
  {
    id: "ink", name: "墨色", blurb: "只有黑白灰，快到上限时才出现颜色",
    tags: ["model", "projectPath", "git", "context", "usage"],
    rows: [["project"], ["context", "usage"]],
    set: {
      "display.showResetLabel": false,
      ...colors({ model: 255, project: 252, git: 242, gitBranch: 248, context: 250, usage: 246, label: 242, custom: 250, barFilled: "▮", barEmpty: "▯" })
    }
  },
  {
    id: "glacier", name: "冰川", blurb: "一身冷蓝，细线进度条，用量靠右",
    tags: ["model", "projectPath", "git", "duration", "context", "usage"],
    rows: [["project"], ["context", "usage"]],
    rightAlign: ["usage"],
    set: {
      "display.showResetLabel": false,
      ...colors({ model: 153, project: 117, git: 67, gitBranch: 81, context: 75, usage: 111, label: 103, warning: 222, usageCaution: 229, usageWarning: 216, critical: 204, custom: 153, barFilled: "━", barEmpty: "─" })
    }
  },
  {
    id: "forest", name: "森林", blurb: "苔绿和土黄，圆圈进度条，带上待办",
    tags: ["model", "projectPath", "git", "context", "usage", "todos"],
    rows: [["project"], ["context", "usage"], ["todos"]],
    set: {
      ...colors({ model: 150, project: 179, git: 65, gitBranch: 108, context: 71, usage: 143, label: 101, warning: 221, usageCaution: 185, usageWarning: 215, critical: 167, custom: 150, barFilled: "●", barEmpty: "○" })
    }
  },
  {
    id: "sunset", name: "日落", blurb: "珊瑚、金、紫的暖色，模型后面带上思考强度",
    tags: ["model", "projectPath", "git", "duration", "context", "usage"],
    rows: [["project"], ["context", "usage"]],
    set: {
      "display.showEffortLevel": true, "display.usageCompact": true,
      ...colors({ model: 209, project: 221, git: 133, gitBranch: 176, context: 215, usage: 204, label: 138, warning: 227, usageCaution: 222, usageWarning: 227, critical: 196, custom: 209, barFilled: "▰", barEmpty: "▱" })
    }
  },
  {
    id: "amber", name: "琥珀", blurb: "老式单色屏：一身琥珀色，一项一行，进度条用 # 和 -",
    tags: ["model", "projectPath", "git", "context", "usage", "sessionStart"],
    rows: [["project"], ["context"], ["usage"], ["sessionTime"]],
    set: {
      "display.modelFormat": "short", "display.timeFormat": "absolute",
      ...colors({ model: 214, project: 220, git: 172, gitBranch: 214, context: 214, usage: 208, label: 136, warning: 226, usageCaution: 220, usageWarning: 226, critical: 196, custom: 214, barFilled: "#", barEmpty: "-" })
    }
  },
  {
    id: "neon", name: "霓虹", blurb: "亮粉、青、荧光绿，方块进度条，带输出速度和工具",
    tags: ["model", "projectPath", "git", "speed", "context", "usage", "tools"],
    rows: [["project"], ["context", "usage"], ["tools"]],
    set: {
      ...colors({ model: 201, project: 51, git: 135, gitBranch: 123, context: 46, usage: 207, label: 99, warning: 226, usageCaution: 227, usageWarning: 214, critical: 197, custom: 201, barFilled: "■", barEmpty: "□" })
    }
  },
  {
    id: "focus", name: "专注", blurb: "只看手上的活：项目、分支、待办、正在跑的工具和子代理",
    tags: ["projectPath", "git", "context", "todos", "tools", "agents"],
    rows: [["project", "context"], ["todos"], ["tools"], ["agents"]],
    set: {
      "display.showContextBar": false,
      ...colors({ project: 255, git: 245, gitBranch: 114, context: 245, label: 243, custom: 114 })
    }
  },
  {
    id: "stats", name: "数据控", blurb: "费用、输出速度、令牌、缓存命中率，数字都在",
    tags: ["model", "projectPath", "cost", "speed", "context", "usage", "cacheHitRate", "promptCache", "sessionTokens", "lastTurnTokens"],
    rows: [["project"], ["context", "usage"], ["promptCache", "cacheHitRate"]],
    set: {
      "display.contextValue": "both", "display.usagePace": true, "display.showDailyCost": true, "display.promptCacheFormat": "relative",
      ...colors({ model: 221, project: 255, context: 114, usage: 75, label: 245, custom: 221, barFilled: "▰", barEmpty: "▱" })
    }
  },
  {
    id: "dashboard", name: "仪表盘", blurb: "能看的都摆出来：时长、费用、工具、子代理、待办、配置计数",
    tags: ["model", "projectPath", "git", "duration", "cost", "context", "usage", "tools", "agents", "todos", "configCounts"],
    rows: [["project"], ["context", "usage"], ["tools"], ["agents"], ["todos"], ["environment"]],
    set: {
      showSeparators: true, "display.contextValue": "both", "gitStatus.showAheadBehind": true,
      ...colors({ barFilled: "▰", barEmpty: "▱" })
    }
  }
];
