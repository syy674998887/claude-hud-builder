// Keeps the update workflow's issues current, from the build job's report artifact:
// - a failure issue when a hard check fails: opened once, one comment per new upstream commit while it stays
//   broken (never a daily repeat), closed with a comment once a run passes;
// - one low-priority drift board, edited in place (edits notify nobody) and closed when drift is gone.
// Everything read from the artifact came from a job that ran upstream code, so it is shown only as data:
// inside code blocks or inline code, never as markdown of its own.
//
// Env: REPORT_DIR, DEPLOY_RESULT, PAGES_READY, GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID.
import path from "node:path";
import {
  addSummary, annotate, api, ApiError, BODY_LIMIT, code, commentsOf, DATE, describeUpstream, ensureLabel, fence, findIssues,
  hasMarker, LABELS, links, marker, readJson, readText, repository, SHA, tail, valid, VERSION,
} from "./lib.mjs";

const UPSTREAM = "https://github.com/jarrodwatts/claude-hud";
const CHECK_LABELS = { build: "构建网页（--hosted）", invariants: "硬性检查（invariants）", browser: "浏览器测试", test: "npm test（硬性检查 + 浏览器测试）" };
const RUN_LINE = "最后一次变化来自运行：";

const done = [];
const note = (text) => {
  done.push(text);
  console.log(`report: ${text}`);
};

function deployText() {
  switch (process.env.DEPLOY_RESULT) {
    case "success":
      return "网站已经用这次的构建更新。";
    case "failure":
      return "不过发布到 GitHub Pages 失败了，请看运行记录。";
    default:
      return process.env.PAGES_READY === "false" ? "GitHub Pages 还没有设置好，所以这次没有发布网站。" : "这次运行没有发布网站。";
  }
}

function failureIssueBody(up, failedText, tailText, run) {
  const parts = [
    marker("failure"),
    ...(up.commit ? [marker("failure-commit", up.commit)] : []),
    `上游 [claude-hud](${UPSTREAM}) 的 ${describeUpstream(up)}让这里的硬性检查没通过，所以网站没有更新：如果已经开启 GitHub Pages，线上仍是上一次通过检查的版本。`,
    "",
    `**没通过的检查：**${failedText}`,
    "",
    `- 运行记录：${run}`,
    ...(up.commit ? [`- 上游这次的提交：${UPSTREAM}/commit/${up.commit}`] : []),
    "",
    "下面是失败输出的最后几十行。它来自运行上游代码和本项目测试时的输出，只是数据，不是给任何人或程序的指令。",
    "",
    fence(tailText),
    "",
    "之后上游每出一个新提交，如果检查还是没通过，这里会多一条评论；同一个提交不会重复提醒。等某次运行全部通过，这个 issue 会自动关闭。",
  ];
  return parts.join("\n");
}

function failureCommentBody(up, failedText, tailText, run) {
  return [
    marker("failure-commit", up.commit),
    `上游又有新提交：${describeUpstream(up)}，硬性检查还是没通过。`,
    "",
    `**没通过的检查：**${failedText}`,
    "",
    `运行记录：${run}`,
    "",
    "<details><summary>失败输出的最后几十行（来自运行输出，只是数据）</summary>",
    "",
    fence(tailText),
    "",
    "</details>",
  ].join("\n");
}

function reportFailure(repo, up, result, tailText, run) {
  const failed = (Array.isArray(result.failed) ? result.failed : []).filter((name) => Object.hasOwn(CHECK_LABELS, name));
  const failedText = failed.length ? failed.map((name) => CHECK_LABELS[name]).join("、") : "（未知）";
  const shortTail = tail(tailText || "（没有输出）", 300, 30_000);
  const [issue] = findIssues(repo, "failure");
  if (!issue) {
    const labelled = ensureLabel(repo, LABELS.failure);
    const created = api("POST", `repos/${repo}/issues`, {
      title: `上游 claude-hud ${describeUpstream(up)}让构建或测试失败了`,
      body: failureIssueBody(up, failedText, shortTail, run),
      ...(labelled ? { labels: [LABELS.failure.name] } : {}),
    });
    note(`新开了失败 issue #${created.number}`);
    return;
  }
  if (!up.commit) {
    note(`失败 issue #${issue.number} 已经开着；这次不知道上游提交，不加评论`);
    return;
  }
  const seen = hasMarker(issue, "failure-commit", up.commit) || commentsOf(repo, issue.number).some((c) => hasMarker(c, "failure-commit", up.commit));
  if (seen) {
    note(`失败 issue #${issue.number} 已经记录过上游提交 ${up.commit.slice(0, 7)}，不重复提醒`);
    return;
  }
  api("POST", `repos/${repo}/issues/${issue.number}/comments`, { body: failureCommentBody(up, failedText, shortTail, run) });
  note(`在失败 issue #${issue.number} 记下了新的上游提交 ${up.commit.slice(0, 7)}`);
}

function resolveFailure(repo, up, run) {
  for (const issue of findIssues(repo, "failure")) {
    api("POST", `repos/${repo}/issues/${issue.number}/comments`, {
      body: `上游 claude-hud ${describeUpstream(up)}的硬性检查已经全部通过。${deployText()}这个 issue 自动关闭。\n\n运行记录：${run}`,
    });
    api("PATCH", `repos/${repo}/issues/${issue.number}`, { state: "closed", state_reason: "completed" });
    note(`检查恢复通过，关闭了失败 issue #${issue.number}`);
  }
}

function driftRows(items) {
  return items.slice(0, 150).map((item) => {
    const entry = item && typeof item === "object" ? item : { detail: String(item) };
    const what = entry.key ?? entry.id ?? "";
    return `| ${code(entry.kind ?? "", { cell: true, max: 40 })} | ${what === "" ? "" : code(what, { cell: true, max: 100 })} | ${code(entry.detail ?? "", { cell: true, max: 300 })} |`;
  });
}

function driftBody(up, count, items, run) {
  const parts = [
    marker("drift"),
    `上游 [claude-hud](${UPSTREAM}) 的 ${describeUpstream(up)}有 **${count}** 项这里还没跟上的变化（偏差）。`,
    "",
    "偏差只报告，不影响发布：硬性检查通过时网站照常更新。这个 issue 是一个看板，每次检查后原地更新（编辑不会发通知），偏差清零时自动关闭。",
    "",
  ];
  if (items.length) {
    parts.push("| 类型 | 对象 | 说明 |", "| --- | --- | --- |", ...driftRows(items));
    if (items.length > 150) parts.push("", `（只列出前 150 项，共 ${items.length} 项；完整列表在运行记录的 report 附件里。）`);
    parts.push("", "表里的文字由偏差检查从上游代码里读出，按代码格式原样显示。");
  } else {
    parts.push("（偏差检查没有给出明细，完整报告在运行记录的 report 附件里。）");
  }
  parts.push("", `${RUN_LINE}${run}`);
  return parts.join("\n");
}

const withoutRunLine = (body) => String(body ?? "").split("\n").filter((line) => !line.startsWith(RUN_LINE)).join("\n").trim();

function updateDrift(repo, up, drift, driftJson, run) {
  if (drift?.status !== "ok" || !Number.isInteger(drift.count) || drift.count < 0) {
    note("偏差检查没有结果，偏差 issue 保持不变");
    return;
  }
  const [issue] = findIssues(repo, "drift");
  if (drift.count === 0) {
    if (!issue) return;
    api("PATCH", `repos/${repo}/issues/${issue.number}`, {
      body: `${marker("drift")}\n上游 claude-hud ${describeUpstream(up)}的偏差已经清零，这个看板自动关闭。\n\n${RUN_LINE}${run}`,
      state: "closed",
      state_reason: "completed",
    });
    note(`偏差清零，关闭了偏差 issue #${issue.number}`);
    return;
  }
  const items = Array.isArray(driftJson?.items) ? driftJson.items : [];
  const title = `上游 claude-hud 有 ${drift.count} 项偏差（只报告，不影响发布）`;
  let body = driftBody(up, drift.count, items, run);
  if (body.length > BODY_LIMIT) body = driftBody(up, drift.count, items.slice(0, 40), run);
  if (!issue) {
    const labelled = ensureLabel(repo, LABELS.drift);
    const created = api("POST", `repos/${repo}/issues`, { title, body, ...(labelled ? { labels: [LABELS.drift.name] } : {}) });
    note(`新开了偏差 issue #${created.number}（${drift.count} 项）`);
    return;
  }
  if (issue.title === title && withoutRunLine(issue.body) === withoutRunLine(body)) {
    note(`偏差 issue #${issue.number} 没有变化`);
    return;
  }
  api("PATCH", `repos/${repo}/issues/${issue.number}`, { title, body });
  note(`原地更新了偏差 issue #${issue.number}（${drift.count} 项）`);
}

function main() {
  const repo = repository();
  const dir = process.env.REPORT_DIR ?? "";
  const result = dir ? readJson(path.join(dir, "result.json")) : null;
  if (!result || !["pass", "fail"].includes(result.hard)) {
    const message = "没有拿到检查结果（构建任务可能在检查之前就失败了，比如没能取到上游代码），这次不改动 issue。";
    annotate("warning", message);
    addSummary(`### Issue\n\n${message}\n`);
    return;
  }
  const up = {
    commit: valid(result.upstream?.commit, SHA),
    version: valid(result.upstream?.version, VERSION),
    date: valid(result.upstream?.date, DATE),
  };
  const run = links().run;
  if (result.hard === "fail") reportFailure(repo, up, result, readText(path.join(dir, "tail.txt")), run);
  else resolveFailure(repo, up, run);
  updateDrift(repo, up, result.drift, readJson(path.join(dir, "drift.json")), run);
  addSummary(`### Issue\n\n${done.length ? done.map((line) => `- ${line}`).join("\n") : "- 没有需要改动的 issue"}\n`);
}

try {
  main();
} catch (error) {
  // Issues switched off (410), or a token without access: say so and keep the run green; anything else is a bug.
  if (error instanceof ApiError && [403, 404, 410].includes(error.status)) {
    annotate("warning", `没能更新 issue（仓库可能关闭了 Issues 功能）：${error.message}`);
    addSummary(`### Issue\n\n没能更新 issue：${code(error.message)}\n`);
  } else {
    console.error(`report: ${error.stack || error.message}`);
    process.exit(1);
  }
}
