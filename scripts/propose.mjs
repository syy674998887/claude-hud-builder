// Turns a verified repair patch into a branch and a pull request, for the repair workflow's propose job.
// It runs no code from the patch or from upstream: it checks the patch again, applies it with git, commits,
// pushes repair/<sha7> and opens the pull request. When that is not possible (Actions may not be allowed to
// open pull requests) or the patch did not pass verification, it leaves one comment on the failure or drift
// issue instead. Every outcome carries the repair marker for the upstream commit, so it is tried only once.
//
// Env: STATE (patch|no-change|agent-failed|no-sandbox),
//      VERIFY_RESULT (pass|fail|refused|unapplied, empty when verify did not finish), REASON (hard|drift),
//      COMMIT, VERSION, DATE, BASE, PATCH_SHA256, PATCH_DIR, VERIFY_DIR, CONTEXT_DIR, DEFAULT_BRANCH, OWNER,
//      OWNER_ID, PUSH_TOKEN, GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { checkPatch, checkStaged } from "./check-patch.mjs";
import {
  addSummary, api, ApiError, BODY_LIMIT, code, DATE, describeUpstream, ensureLabel, fence, findIssues, head, LABELS, links,
  marker, readJson, readText, repository, SHA, tail, valid, VERSION,
} from "./lib.mjs";

const UPSTREAM = "https://github.com/jarrodwatts/claude-hud";
const CHECK_LABELS = { build: "构建网页", invariants: "硬性检查", browser: "浏览器测试", test: "npm test" };
// What went wrong, by the verify job's result output. A pass lands here only when its report could not be read.
const VERDICTS = {
  pass: "没能读到验证的结果",
  fail: "改完以后检查没通过",
  refused: "补丁没通过路径检查（改了允许范围以外的文件，或者不是普通文件）",
  unapplied: "补丁没能应用到当前代码上",
};
const env = process.env;

class Stop extends Error {}

function inputs() {
  const up = { commit: valid(env.COMMIT, SHA), version: valid(env.VERSION, VERSION), date: valid(env.DATE, DATE) };
  const base = valid(env.BASE, SHA);
  const reason = ["hard", "drift"].includes(env.REASON) ? env.REASON : "";
  const state = ["patch", "no-change", "agent-failed", "no-sandbox"].includes(env.STATE) ? env.STATE : "";
  const branchOk = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(env.DEFAULT_BRANCH ?? "") && !env.DEFAULT_BRANCH.includes("..");
  if (!up.commit || !base || !reason || !state) throw new Error("the agent job's outputs are missing or malformed");
  return { up, base, reason, state, defaultBranch: branchOk ? env.DEFAULT_BRANCH : "main", branch: `repair/${up.commit.slice(0, 7)}` };
}

function git(args, extraEnv = {}) {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// ---- What happened, in words -------------------------------------------------------------------------

function checksText(result) {
  if (!result || !["pass", "fail"].includes(result.hard)) return "（没有结果）";
  if (result.hard === "pass") return "全部通过";
  const failed = (Array.isArray(result.failed) ? result.failed : []).filter((name) => Object.hasOwn(CHECK_LABELS, name));
  return `没通过：${failed.map((name) => CHECK_LABELS[name]).join("、") || "（未知）"}`;
}

const driftCount = (result) => (result?.drift?.status === "ok" && Number.isInteger(result.drift.count) && result.drift.count >= 0 ? result.drift.count : null);
const countText = (count) => (count === null ? "（没有结果）" : `${count} 项`);

function comparison(before, after) {
  return [
    "| | 修复前 | 修复后 |",
    "| --- | --- | --- |",
    `| 硬性检查 | ${checksText(before)} | ${checksText(after)} |`,
    `| 偏差 | ${countText(driftCount(before))} | ${countText(driftCount(after))} |`,
  ].join("\n");
}

function filesText(files) {
  if (!files.length) return "（没有）";
  const shown = files.slice(0, 60).map((file) => `- ${code(file)}`);
  if (files.length > 60) shown.push(`- ……还有 ${files.length - 60} 个`);
  return shown.join("\n");
}

const testWarning = (files) =>
  files.some((file) => file.startsWith("test/"))
    ? ["", "> [!WARNING]", "> 这次改动包括测试文件（`test/` 下）。请确认测试没有被削弱、跳过或删除，再决定是否合并。"]
    : [];

function notesSection(dir) {
  const notes = readText(path.join(dir, "notes.md")).trim();
  const leftOut = readText(path.join(dir, "left-out.txt")).trim();
  const parts = ["### 代理的说明（机器生成，未经审核）", "", notes ? fence(head(notes, 6000)) : "（代理没有写说明）"];
  if (leftOut) parts.push("", "代理还改了下面这些允许范围以外的文件，它们没有放进补丁：", "", fence(head(leftOut, 3000)));
  return parts.join("\n");
}

function cap(body) {
  return body.length <= BODY_LIMIT ? body : `${body.slice(0, BODY_LIMIT)}\n\n……（内容太长，后面省略；完整内容见运行记录）`;
}

// ---- Where the outcome is recorded ------------------------------------------------------------------

function record(ctx, text) {
  const repo = repository();
  const body = cap(`${marker("repair", ctx.up.commit)}\n${text}`);
  const kinds = ctx.reason === "hard" ? ["failure", "drift"] : ["drift", "failure"];
  for (const kind of kinds) {
    const [issue] = findIssues(repo, kind);
    if (issue) {
      api("POST", `repos/${repo}/issues/${issue.number}/comments`, { body });
      return `在 #${issue.number} 留了评论`;
    }
  }
  const label = ctx.reason === "hard" ? LABELS.failure : LABELS.drift;
  const labelled = ensureLabel(repo, label);
  const created = api("POST", `repos/${repo}/issues`, {
    title: `自动修复结果：上游 claude-hud ${describeUpstream(ctx.up)}`,
    body,
    ...(labelled ? { labels: [label.name] } : {}),
  });
  return `新开了 issue #${created.number}`;
}

// ---- The patch -------------------------------------------------------------------------------------------

function applyPatch(ctx) {
  const file = path.join(env.PATCH_DIR ?? "", "patch.diff");
  const bytes = fs.readFileSync(file);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== env.PATCH_SHA256) throw new Stop("补丁文件和代理任务记下的校验值不一致。");
  if (git(["rev-parse", "HEAD"]).trim() !== ctx.base) throw new Stop("检出的代码不是代理任务用的那个提交。");
  const gate = checkPatch(bytes.toString("utf8"), file);
  if (!gate.ok) throw new Stop(`补丁没通过路径检查：\n\n${fence(gate.refused.join("\n"))}`);
  try {
    git(["apply", "--index", "--whitespace=nowarn", "--", file]);
  } catch (error) {
    console.log(String(error.stderr ?? error.message));
    throw new Stop("补丁没能应用到当前代码上。");
  }
  const staged = checkStaged();
  if (!staged.ok) throw new Stop(`应用后的改动没通过路径检查：\n\n${fence(staged.refused.join("\n"))}`);
  return gate.files;
}

function commitAndPush(ctx) {
  const owner = env.OWNER ?? "";
  const ownerId = env.OWNER_ID ?? "";
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !/^\d{1,20}$/.test(ownerId)) throw new Stop("不知道仓库所有者的身份，没法提交。");
  const email = `${ownerId}+${owner}@users.noreply.github.com`;
  const identity = { GIT_AUTHOR_NAME: owner, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: owner, GIT_COMMITTER_EMAIL: email };
  const what = ctx.up.version ? `v${ctx.up.version} (${ctx.up.commit.slice(0, 7)})` : ctx.up.commit.slice(0, 7);
  git(["commit", "--quiet", "--no-verify", "--no-gpg-sign", "-m", `Repair for upstream claude-hud ${what}`], identity);

  const repo = repository();
  try {
    api("GET", `repos/${repo}/git/ref/heads/${ctx.branch}`);
    throw new Stop(`分支 \`${ctx.branch}\` 已经存在，没有覆盖它。`);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
  }
  if (!env.PUSH_TOKEN) throw new Stop("没有可以推送的令牌。");
  // The token goes in through the environment for this one command; it is never written to .git/config.
  const auth = Buffer.from(`x-access-token:${env.PUSH_TOKEN}`).toString("base64");
  try {
    git(["push", "--quiet", "origin", `HEAD:refs/heads/${ctx.branch}`], {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${links().server}/.extraheader`,
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
    });
  } catch (error) {
    console.log(String(error.stderr ?? error.message));
    throw new Stop(`没能推送分支 \`${ctx.branch}\`（可能是分支保护规则不允许）。`);
  }
}

// ---- Outcomes -----------------------------------------------------------------------------------------------

function propose(ctx, before, after) {
  const repo = repository();
  const { repo: repoUrl, run } = links();
  const files = applyPatch(ctx);
  commitAndPush(ctx);
  const why = ctx.reason === "hard" ? "硬性检查没通过" : `偏差检查报告了 ${countText(driftCount(before))}偏差`;
  const summary = [
    `上游 [claude-hud](${UPSTREAM}) 的 ${describeUpstream(ctx.up)}让这里的${why}。自动修复按仓库里固定的说明（\`.github/repair-prompt.md\`）改了代码，下面是结果。`,
    "",
    comparison(before, after),
    "",
    "“修复后”来自一个没有任何密钥的验证任务：先确认补丁只改允许的路径，再应用补丁，跑 `npm test` 和网页构建。验证跑的是补丁里的代码，所以它的结论只是参考，合并前请自己看改动。",
    "",
    "### 改动的文件",
    "",
    filesText(files),
    ...testWarning(files),
    "",
    notesSection(env.PATCH_DIR ?? ""),
  ].join("\n");
  const title = `自动修复：跟上上游 claude-hud ${describeUpstream(ctx.up)}`;
  const body = cap([
    marker("repair", ctx.up.commit),
    "### 为什么有这个 PR",
    "",
    summary,
    "",
    "### 合并之前",
    "",
    "- 这是机器写的改动，请自己看一遍再合并；不想要就直接关闭。",
    "- 这个 PR 是工作流用自己的令牌开的，`ci.yml` 不会自己开始：需要在 PR 页面批准运行，或者关闭再重新打开这个 PR。",
    `- 运行记录（补丁、验证输出都在附件里）：${run}`,
  ].join("\n"));
  try {
    const pr = api("POST", `repos/${repo}/pulls`, { title, head: ctx.branch, base: ctx.defaultBranch, body });
    const where = record(ctx, `自动修复为上游 claude-hud ${describeUpstream(ctx.up)}开了 PR #${pr.number}，验证通过。请自己看过改动再合并。`);
    return `开了 PR #${pr.number}，${where}`;
  } catch (error) {
    if (!(error instanceof ApiError) || ![403, 422].includes(error.status)) throw error;
    console.log(`pull request not opened: ${error.message}`);
    const compare = `${repoUrl}/compare/${encodeURIComponent(ctx.defaultBranch)}...${ctx.branch}?expand=1&title=${encodeURIComponent(title)}`;
    const where = record(ctx, [
      `自动修复为上游 claude-hud ${describeUpstream(ctx.up)}准备好了改动，验证通过，已经推到分支 \`${ctx.branch}\`。`,
      "工作流没能直接开 PR：仓库设置里可能没有允许 GitHub Actions 创建 PR（Settings → Actions → General → Workflow permissions）。",
      "",
      `可以从这里自己开 PR：${compare}`,
      "",
      summary,
    ].join("\n"));
    return `推了分支 ${ctx.branch}，没能开 PR，${where}`;
  }
}

function main() {
  const ctx = inputs();
  const { run } = links();
  const before = readJson(path.join(env.CONTEXT_DIR ?? "", "result.json"));
  const after = readJson(path.join(env.VERIFY_DIR ?? "", "result.json"));
  const name = `上游 claude-hud ${describeUpstream(ctx.up)}`;
  let outcome;

  if (ctx.state === "no-sandbox") {
    outcome = record(ctx, `Claude Code 的沙箱没能在运行器上启动，为了安全这次没有运行修复代理，也没有用到模型密钥。运行记录：${run}\n\n同一个上游提交不会再自动重试；想再试一次，可以在 Actions 页面手动运行 Repair 工作流。`);
  } else if (ctx.state === "agent-failed") {
    outcome = record(ctx, `自动修复的代理没有正常结束（可能是模型密钥无效、额度用完或者超时），这次没有补丁。运行记录：${run}\n\n同一个上游提交不会再自动重试；想再试一次，可以在 Actions 页面手动运行 Repair 工作流。`);
  } else if (ctx.state === "no-change") {
    outcome = record(ctx, `自动修复看了${name}的问题，但没有改任何允许范围内的文件。运行记录：${run}\n\n${notesSection(env.PATCH_DIR ?? "")}`);
  } else {
    const beforeDrift = driftCount(before);
    const afterDrift = driftCount(after);
    const passed = env.VERIFY_RESULT === "pass" && after?.hard === "pass";
    const helped = ctx.reason !== "drift" || beforeDrift === null || (afterDrift !== null && afterDrift < beforeDrift);
    if (passed && helped) {
      try {
        outcome = propose(ctx, before, after);
      } catch (error) {
        if (!(error instanceof Stop)) throw error;
        outcome = record(ctx, `自动修复为${name}准备了补丁，验证也通过了，但没能提交成 PR：${error.message}\n\n运行记录：${run}`);
      }
    } else {
      const tailText = readText(path.join(env.VERIFY_DIR ?? "", "tail.txt"));
      const known = Object.hasOwn(VERDICTS, env.VERIFY_RESULT ?? "");
      const verdict = passed ? "改完以后偏差没有减少" : known ? VERDICTS[env.VERIFY_RESULT] : "验证没有完成";
      outcome = record(ctx, [
        `自动修复为${name}改了代码，但${verdict}，所以没有推分支，也没有开 PR。`,
        "",
        comparison(before, after),
        "",
        notesSection(env.PATCH_DIR ?? ""),
        ...(tailText.trim() ? ["", "<details><summary>验证失败输出的最后几十行（来自运行输出，只是数据）</summary>", "", fence(tail(tailText, 120, 12_000)), "", "</details>"] : []),
        "",
        `补丁在运行记录的 repair-patch 附件里：${run}`,
      ].join("\n"));
    }
  }
  addSummary(`### 自动修复的结果\n\n${outcome}\n`);
  console.log(`propose: ${outcome}`);
}

try {
  main();
} catch (error) {
  console.error(`propose: ${error.stack || error.message}`);
  process.exit(1);
}
