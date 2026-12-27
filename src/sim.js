// A made-up Claude Code session and the glue that feeds it to claude-hud's own renderer.
// Pure JavaScript: the page and the Node tests both import this file.

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// Dates are values here, never merged key by key.
const isObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date);

function mergeDeep(base, patch) {
  if (!isObject(base) || !isObject(patch)) return patch;
  return Object.fromEntries(
    [...new Set([...Object.keys(base), ...Object.keys(patch)])].map((key) => [
      key,
      key in patch ? mergeDeep(base[key], patch[key]) : base[key]
    ])
  );
}

/** A session that exercises every HUD element. Nothing in it comes from a real project. */
export function makeDemo(now) {
  const seconds = (ms) => Math.floor((now + ms) / 1000);
  const ago = (ms) => new Date(now - ms);
  const stdin = {
    session_id: "demo-session",
    session_name: "fix-login-flow",
    version: "2.1.341",
    cwd: "/Users/you/Development/my-app/packages/web",
    workspace: {
      current_dir: "/Users/you/Development/my-app/packages/web",
      project_dir: "/Users/you/Development/my-app",
      added_dirs: ["/Users/you/Development/shared-docs", "/Users/you/notes"],
      repo: { host: "github.com", owner: "you", name: "my-app" }
    },
    model: { id: "claude-fable-5-2", display_name: "Fable 5.2" },
    output_style: { name: "Explanatory" },
    effort: { level: "max" },
    context_window: {
      context_window_size: 1_000_000,
      used_percentage: 45,
      remaining_percentage: 55,
      total_input_tokens: 450_000,
      total_output_tokens: 38_000,
      current_usage: { input_tokens: 2_000, output_tokens: 1_800, cache_creation_input_tokens: 18_000, cache_read_input_tokens: 430_000 }
    },
    cost: { total_cost_usd: 17.7, total_duration_ms: 2 * HOUR + 5 * MIN, total_api_duration_ms: 41 * MIN, total_lines_added: 412, total_lines_removed: 96 },
    rate_limits: {
      five_hour: { used_percentage: 34, resets_at: seconds(2 * HOUR + 10 * MIN) },
      seven_day: { used_percentage: 62, resets_at: seconds(2 * DAY + 4 * HOUR) }
    },
    prompt_cache: { warm: true, caching_observed: true, ttl: "1h", expires_at: seconds(42 * MIN), hit_ratio: 0.93 }
  };

  const tool = (id, name, status, target) => ({
    id, name, status, target,
    startTime: ago(30_000),
    ...(status === "running" ? {} : { endTime: ago(20_000) })
  });
  const completed = (name, count) => Array.from({ length: count }, (_, index) => tool(`${name}-${index}`, name, "completed"));
  const transcript = {
    tools: [
      ...completed("Read", 12), ...completed("Bash", 9), ...completed("Edit", 5), ...completed("Grep", 4), ...completed("Glob", 2),
      ...completed("mcp__github__create_pull_request", 3), ...completed("Skill", 1),
      tool("run-1", "Bash", "running", "npm test -- --watch=false"),
      tool("run-2", "Edit", "running", "/Users/you/Development/my-app/packages/web/src/auth/login.ts")
    ],
    skills: ["frontend-design", "code-review", "docs", "pdf", "xlsx"],
    mcpServers: ["github", "pencil", "xcode"],
    mcpErrors: [],
    agents: [
      { id: "agent-1", type: "Explore", model: "claude-haiku-5-5", description: "Find every auth call site", status: "running", startTime: ago(48_000), effort: "medium" },
      { id: "agent-2", type: "code-reviewer", model: "claude-sonnet-5-5", description: "Review the login changes", status: "completed", startTime: ago(3 * MIN), endTime: ago(20_000), effort: "high" }
    ],
    // What is still running, for the two counts: the agent above that has not finished, and one workflow.
    openTasks: [
      { kind: "agent", startTime: ago(48_000) },
      { kind: "workflow", startTime: ago(6 * MIN) }
    ],
    todos: [
      { content: "Reproduce the login redirect bug", status: "completed" },
      { content: "Patch the redirect guard", status: "completed" },
      { content: "Add token refresh handling", status: "in_progress" },
      { content: "Cover the empty-session case", status: "pending" },
      { content: "Update the docs", status: "pending" }
    ],
    sessionStart: ago(2 * HOUR + 5 * MIN),
    lastAssistantResponseAt: ago(44_000),
    sessionTokens: { inputTokens: 6_200, outputTokens: 48_300, cacheCreationTokens: 310_000, cacheReadTokens: 4_200_000 },
    lastTurnTokens: { inputTokens: 300, outputTokens: 2_100, cacheCreationTokens: 9_000, cacheReadTokens: 37_000 },
    compactionCount: 2,
    advisorModel: "claude-opus-5-5"
  };

  const gitStatus = {
    branch: "feat/login",
    isDirty: true,
    ahead: 3,
    behind: 1,
    branchUrl: "https://github.com/you/my-app/tree/feat/login",
    lineDiff: { added: 148, deleted: 37 },
    fileStats: {
      modified: 3, added: 1, deleted: 1, untracked: 2,
      trackedFiles: [
        { basename: "login.ts", fullPath: "src/auth/login.ts", type: "modified", lineDiff: { added: 86, deleted: 21 } },
        { basename: "session.ts", fullPath: "src/auth/session.ts", type: "modified", lineDiff: { added: 12, deleted: 9 } },
        { basename: "token.ts", fullPath: "src/auth/token.ts", type: "added", lineDiff: { added: 50, deleted: 0 } },
        { basename: "legacy-auth.ts", fullPath: "src/legacy-auth.ts", type: "deleted", lineDiff: { added: 0, deleted: 7 } },
        { basename: "README.md", fullPath: "README.md", type: "modified" }
      ]
    }
  };

  return {
    stdin,
    transcript,
    gitStatus,
    counts: { claudeMdCount: 2, rulesCount: 3, mcpCount: 3, hooksCount: 5 },
    costTotals: { todayUsd: 42.18, weekUsd: 213.4 },
    outputSpeed: 42.1,
    memoryUsage: { totalBytes: 32 * 2 ** 30, usedBytes: 21.4 * 2 ** 30, freeBytes: 10.6 * 2 ** 30, usedPercent: 67 },
    authInfo: { method: "Claude Max 20x", user: "alexander.chen", email: "alexander.chen@example.com" },
    scopedWindows: []
  };
}

/** Situations worth previewing, because parts of the HUD only react when something is going on. */
export const SCENARIOS = [
  { id: "normal", title: "平常", patch: () => ({}) },
  {
    id: "context",
    title: "上下文快满",
    patch: () => ({
      stdin: {
        context_window: {
          used_percentage: 88,
          remaining_percentage: 12,
          current_usage: { input_tokens: 2_000, cache_creation_input_tokens: 18_000, cache_read_input_tokens: 860_000 }
        }
      }
    })
  },
  {
    id: "usage",
    title: "用量吃紧",
    patch: (now) => ({
      stdin: {
        rate_limits: {
          five_hour: { used_percentage: 78, resets_at: Math.floor((now + 3 * HOUR) / 1000) },
          seven_day: { used_percentage: 91, resets_at: Math.floor((now + 2 * DAY + 4 * HOUR) / 1000) }
        }
      }
    })
  },
  {
    id: "main",
    title: "在 main 的工作树里",
    patch: () => ({ stdin: { workspace: { git_worktree: "hotfix" } }, gitStatus: { branch: "main" } })
  },
  {
    id: "idle",
    title: "刚开始的会话",
    patch: (now) => ({
      stdin: {
        context_window: { used_percentage: 3, remaining_percentage: 97, current_usage: { input_tokens: 2_000, cache_creation_input_tokens: 18_000, cache_read_input_tokens: 10_000 } },
        cost: { total_cost_usd: 0.42, total_duration_ms: 3 * MIN }
      },
      transcript: {
        tools: [], skills: [], mcpServers: [], agents: [], openTasks: [], todos: [], compactionCount: 0,
        sessionStart: new Date(now - 3 * MIN),
        sessionTokens: { inputTokens: 1_200, outputTokens: 900, cacheCreationTokens: 18_000, cacheReadTokens: 10_000 },
        lastTurnTokens: { inputTokens: 200, outputTokens: 400, cacheCreationTokens: 2_000, cacheReadTokens: 10_000 }
      },
      gitStatus: { isDirty: false, ahead: 0, behind: 0, lineDiff: undefined, fileStats: { modified: 0, added: 0, deleted: 0, untracked: 0, trackedFiles: [] } }
    })
  }
];

export const DEMO_MODELS = [
  "Fable 5.2",
  "Claude Opus 4.6 (1M context)",
  "Claude Sonnet 4.6",
  "Claude Haiku 4.5"
];

export const DEMO_EFFORTS = ["low", "medium", "high", "max"];

/** Reads the editable simulation parameters from a demo (with optional sparse overrides applied). */
export function scenarioValues(demo, overrides = null, now = null) {
  const openTasks = demo.transcript.openTasks ?? [];
  const resetsAt = demo.stdin.rate_limits?.five_hour?.resets_at;
  const remainingMin = now !== null && typeof resetsAt === "number" ? Math.round((resetsAt * 1000 - now) / MIN) : 130;
  const base = {
    contextPct: Math.round(demo.stdin.context_window.used_percentage ?? 0),
    usage5h: Math.round(demo.stdin.rate_limits.five_hour.used_percentage ?? 0),
    usage7d: Math.round(demo.stdin.rate_limits.seven_day.used_percentage ?? 0),
    usage5hElapsed: Math.min(295, Math.max(0, 300 - remainingMin)),
    modelName: demo.stdin.model?.display_name ?? "Fable 5.2",
    effort: DEMO_EFFORTS.includes(demo.stdin.effort?.level) ? demo.stdin.effort.level : "max",
    branch: demo.gitStatus.branch ?? "feat/login",
    vcs: demo.gitStatus.vcs === "jj" ? "jj" : "git",
    worktree: Boolean(demo.stdin.workspace?.git_worktree),
    dirty: Boolean(demo.gitStatus.isDirty),
    ahead: Math.max(0, Math.round(demo.gitStatus.ahead ?? 0)),
    behind: Math.max(0, Math.round(demo.gitStatus.behind ?? 0)),
    cacheHitPct: Math.round((demo.stdin.prompt_cache?.hit_ratio ?? 0.93) * 100),
    memoryPct: Math.round(demo.memoryUsage?.usedPercent ?? 67),
    compactions: Math.max(0, Math.round(demo.transcript.compactionCount ?? 0)),
    agents: openTasks.filter((task) => task.kind === "agent").length,
    workflows: openTasks.filter((task) => task.kind === "workflow").length,
    active: (demo.transcript.tools?.length ?? 0) > 0
  };
  if (!overrides || typeof overrides !== "object") return base;
  const num = (value, min, max, fallback) => {
    const n = Number(value);
    return value !== undefined && value !== null && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };
  const str = (value, fallback) => (typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, 60) : fallback);
  const bool = (value, fallback) => (typeof value === "boolean" ? value : fallback);
  return {
    contextPct: num(overrides.contextPct, 0, 100, base.contextPct),
    usage5h: num(overrides.usage5h, 0, 100, base.usage5h),
    usage7d: num(overrides.usage7d, 0, 100, base.usage7d),
    usage5hElapsed: num(overrides.usage5hElapsed, 0, 295, base.usage5hElapsed),
    modelName: str(overrides.modelName, base.modelName),
    effort: DEMO_EFFORTS.includes(overrides.effort) ? overrides.effort : base.effort,
    branch: str(overrides.branch, base.branch),
    vcs: overrides.vcs === "jj" || overrides.vcs === "git" ? overrides.vcs : base.vcs,
    worktree: bool(overrides.worktree, base.worktree),
    dirty: bool(overrides.dirty, base.dirty),
    ahead: num(overrides.ahead, 0, 20, base.ahead),
    behind: num(overrides.behind, 0, 20, base.behind),
    cacheHitPct: num(overrides.cacheHitPct, 0, 100, base.cacheHitPct),
    memoryPct: num(overrides.memoryPct, 0, 100, base.memoryPct),
    compactions: num(overrides.compactions, 0, 10, base.compactions),
    agents: num(overrides.agents, 0, 5, base.agents),
    workflows: num(overrides.workflows, 0, 5, base.workflows),
    active: bool(overrides.active, base.active)
  };
}

/** Builds a demo patch from live user slider/toggle overrides. */
export function simPatch(demo, overrides, now) {
  if (!overrides || typeof overrides !== "object" || Object.keys(overrides).length === 0) return {};
  const v = scenarioValues(demo, overrides, now);
  const windowSize = demo.stdin.context_window.context_window_size || 1_000_000;
  const usedTokens = Math.round((v.contextPct / 100) * windowSize);
  const inputTokens = Math.min(2_000, usedTokens);
  const cacheCreation = Math.min(18_000, Math.max(0, usedTokens - inputTokens));
  const cacheRead = Math.max(0, usedTokens - inputTokens - cacheCreation);
  const totalBytes = demo.memoryUsage?.totalBytes || 32 * 2 ** 30;
  const usedBytes = Math.round((v.memoryPct / 100) * totalBytes);
  const openTasks = [
    ...Array.from({ length: v.agents }, (_, i) => ({ kind: "agent", startTime: new Date(now - (48 + i * 15) * 1000) })),
    ...Array.from({ length: v.workflows }, (_, i) => ({ kind: "workflow", startTime: new Date(now - (6 + i * 2) * MIN) }))
  ];
  return {
    stdin: {
      model: { display_name: v.modelName },
      effort: { level: v.effort },
      workspace: { git_worktree: v.worktree ? "hotfix" : undefined },
      context_window: {
        used_percentage: v.contextPct,
        remaining_percentage: 100 - v.contextPct,
        current_usage: {
          input_tokens: inputTokens,
          cache_creation_input_tokens: cacheCreation,
          cache_read_input_tokens: cacheRead
        }
      },
      rate_limits: {
        five_hour: {
          used_percentage: v.usage5h,
          resets_at: Math.floor((now + (300 - v.usage5hElapsed) * MIN) / 1000)
        },
        seven_day: { used_percentage: v.usage7d }
      },
      prompt_cache: {
        hit_ratio: v.cacheHitPct / 100,
        warm: v.cacheHitPct > 0
      }
    },
    transcript: {
      ...(v.active
        ? {
            tools: demo.transcript.tools,
            skills: demo.transcript.skills,
            mcpServers: demo.transcript.mcpServers,
            agents: demo.transcript.agents,
            todos: demo.transcript.todos
          }
        : { tools: [], skills: [], mcpServers: [], agents: [], todos: [] }),
      openTasks,
      compactionCount: v.compactions
    },
    gitStatus: {
      vcs: v.vcs === "jj" ? "jj" : undefined,
      branch: v.branch,
      branchUrl: v.vcs === "jj" ? undefined : `https://github.com/you/my-app/tree/${v.branch.split("/").map(encodeURIComponent).join("/")}`,
      isDirty: v.dirty,
      ahead: v.ahead,
      behind: v.behind,
      ...(!v.dirty || v.vcs === "jj" ? { lineDiff: undefined, fileStats: undefined } : {}),
      ...(v.vcs === "jj" ? { conflict: v.dirty } : {})
    },
    memoryUsage: {
      totalBytes,
      usedBytes,
      freeBytes: Math.max(0, totalBytes - usedBytes),
      usedPercent: v.memoryPct
    }
  };
}

const EMPTY_TRANSCRIPT = { tools: [], skills: [], mcpServers: [], mcpErrors: [], agents: [], todos: [] };
const NO_COUNTS = { claudeMdCount: 0, rulesCount: 0, mcpCount: 0, hooksCount: 0 };

// Mirrors needsTranscript() in the plugin's src/main.ts.
function needsTranscript(config, stdin, hud) {
  const d = config.display;
  return (
    d.showTools || d.showSkills || d.showMcp || d.showAgents || d.showTodos ||
    d.showConfigCounts || d.showSessionTokens || d.showLastTurnTokens || d.showCompactions || d.showAdvisor ||
    d.showSessionStartDate || d.showLastResponseAt || d.showEffortLevel || d.showAgentCount || d.showWorkflowCount ||
    d.modelSource !== "stdin" ||
    hud.isContextUnreported(stdin)
  );
}

/**
 * The RenderContext renderStdin() in the plugin's src/main.ts would build for one merged config, with the
 * demo standing in for the files and probes a real render reads.
 */
export function renderContext(hud, config, { demo, patch = {} }) {
  const data = mergeDeep(demo, patch);
  const stdin = data.stdin;
  const display = config.display;
  const stdinUsage = hud.getUsageFromStdin(stdin);
  const usageData = display.showUsage && stdinUsage
    ? { ...stdinUsage, ...(data.scopedWindows.length > 0 ? { scopedWindows: data.scopedWindows } : {}) }
    : null;
  const vcsEnabled = data.gitStatus?.vcs === "jj" ? config.jjStatus.enabled : config.gitStatus.enabled;

  return {
    stdin,
    transcript: needsTranscript(config, stdin, hud) ? data.transcript : EMPTY_TRANSCRIPT,
    ...(display.showConfigCounts ? data.counts : NO_COUNTS),
    costTotals: display.showDailyCost || display.showWeeklyCost ? data.costTotals : null,
    outputSpeed: display.showSpeed ? data.outputSpeed : null,
    gitStatus: stdin.cwd && vcsEnabled ? data.gitStatus : null,
    usageData,
    memoryUsage: display.showMemoryUsage && config.lineLayout === "expanded" ? data.memoryUsage : null,
    config,
    extraLabel: null,
    authInfo: display.showAuth || display.showAuthUser ? data.authInfo : null
  };
}

/**
 * Renders the demo for one raw config object, the way renderStdin() does.
 * `hud` is { mergeConfig, renderLines, setLanguage, getUsageFromStdin, isContextUnreported }.
 */
export function renderHud(hud, rawConfig, { demo, patch = {}, width, now }) {
  const config = hud.mergeConfig(structuredClone(rawConfig));
  hud.setLanguage(config.language);
  return hud.renderLines(renderContext(hud, config, { demo, patch }), width, now);
}
