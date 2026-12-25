// Decides whether the update workflow should start the repair workflow for this upstream commit.
// Repair runs at most once per upstream commit and only one repair pull request is open at a time:
// it is skipped when the branch repair/<sha7> exists, when any repair/* pull request is open, or when
// one of this project's issues already records an attempt for the commit.
// Sets the step outputs run=true|false, commit=SHA, reason=hard|drift. Never fails the job.
//
// Env: REPORT_DIR, AUTO_REPAIR (repository variable), HAS_CREDENTIAL (true when a model secret is set),
//      GH_TOKEN, GITHUB_REPOSITORY.
import path from "node:path";
import { addSummary, annotate, api, commentsOf, hasMarker, list, markersOf, readJson, repository, SHA, setOutputs, valid } from "./lib.mjs";

function decide() {
  const result = readJson(path.join(process.env.REPORT_DIR ?? "", "result.json"));
  if (!result || !["pass", "fail"].includes(result.hard)) return { reason: "没有拿到检查结果" };
  const commit = valid(result.upstream?.commit, SHA);
  const why = result.hard === "fail" ? "hard" : result.drift?.status === "ok" && result.drift.count > 0 ? "drift" : "";
  if (!why) return { reason: "硬性检查通过，也没有偏差，不需要修复" };
  if (!commit) return { reason: "不知道上游提交，没法给修复去重" };
  if (String(process.env.AUTO_REPAIR ?? "").trim().toLowerCase() === "off") return { reason: "仓库变量 AUTO_REPAIR 是 off" };
  if (process.env.HAS_CREDENTIAL !== "true") {
    return { reason: "没有设置 ANTHROPIC_API_KEY 或 CLAUDE_CODE_OAUTH_TOKEN，跳过自动修复（见 README.zh-CN.md 第一次设置的第 3 步）", notice: true };
  }

  const repo = repository();
  const branch = `repair/${commit.slice(0, 7)}`;
  try {
    api("GET", `repos/${repo}/git/ref/heads/${branch}`);
    return { reason: `分支 ${branch} 已经存在，这个上游提交修过了` };
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  const open = list(`repos/${repo}/pulls?state=open`).find((pr) => pr.head?.ref?.startsWith("repair/") && pr.head?.repo?.full_name === repo);
  if (open) return { reason: `已经有一个自动修复 PR 开着（#${open.number}），先处理它` };
  const issues = list(`repos/${repo}/issues?state=open`).filter((item) => !item.pull_request && markersOf(item).length > 0);
  for (const issue of issues) {
    if (hasMarker(issue, "repair", commit) || commentsOf(repo, issue.number).some((c) => hasMarker(c, "repair", commit))) {
      return { reason: `#${issue.number} 里已经记录过对上游提交 ${commit.slice(0, 7)} 的修复尝试` };
    }
  }
  return { run: true, commit, why, reason: why === "hard" ? "硬性检查没通过" : `有 ${result.drift.count} 项偏差` };
}

let decision;
try {
  decision = decide();
} catch (error) {
  // When the history cannot be read, do not risk a duplicate repair.
  decision = { reason: `没能确认之前有没有修过：${error.message}`, warn: true };
}
if (decision.warn) annotate("warning", `跳过自动修复：${decision.reason}`);
else if (decision.notice) annotate("notice", decision.reason);
addSummary(`### 自动修复\n\n${decision.run ? `开始自动修复：${decision.reason}。` : `不启动自动修复：${decision.reason}。`}\n`);
setOutputs({ run: decision.run ? "true" : "false", commit: decision.commit ?? "", reason: decision.why ?? "" });
console.log(`repair-gate: run=${Boolean(decision.run)} (${decision.reason})`);
