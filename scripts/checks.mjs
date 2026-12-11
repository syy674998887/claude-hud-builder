// Runs the project's checks against an upstream claude-hud checkout and records what happened.
// Usage: node scripts/checks.mjs --plugin DIR --report DIR [--commit SHA] [--version V] [--date ISO] CHECK...
//
// Checks (run in the order given, each one even when an earlier one failed):
//   build       node build.mjs --hosted (must leave site/index.html and site/version.json)   hard
//   invariants  node test/invariants.test.mjs                                                 hard
//   browser     node test/browser.test.mjs                                                    hard
//   test        npm test (invariants, then the browser test)                                  hard
//   drift       node scripts/drift.mjs --json --md                                            soft: reported, never fails
//
// Writes REPORT/result.json, REPORT/tail.txt (the end of each failed check's output), REPORT/<check>.log
// and REPORT/summary.md, adds the summary to the job summary, and sets the step outputs
// hard=pass|fail, failed=<check,...>, drift=<count, empty when unknown>, drift-found=true|false.
// It exits 0 whenever the checks could run, so a later workflow step decides what a failure means.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { addSummary, clean, describeUpstream, DATE, fence, readJson, readText, SHA, setOutputs, tail, valid, VERSION } from "./lib.mjs";

const CHECKS = {
  build: {
    label: "构建网页（--hosted）",
    hard: true,
    minutes: 5,
    command: (o) => ["node", ["build.mjs", "--hosted", "--plugin", o.plugin, ...(o.commit ? ["--upstream-commit", o.commit] : []), ...(o.date ? ["--upstream-date", o.date] : [])]],
    // A site left over from an earlier build must not count as this build's output.
    before: () => fs.rmSync("site", { recursive: true, force: true }),
    after: () => {
      const missing = ["site/index.html", "site/version.json"].filter((file) => !(fs.statSync(file, { throwIfNoEntry: false })?.size > 0));
      return missing.length ? `构建没有生成 ${missing.join("、")}` : "";
    },
  },
  invariants: { label: "硬性检查（invariants）", hard: true, minutes: 5, command: (o) => ["node", ["test/invariants.test.mjs", o.plugin]] },
  browser: { label: "浏览器测试", hard: true, minutes: 10, command: () => ["node", ["test/browser.test.mjs"]] },
  test: { label: "npm test（硬性检查 + 浏览器测试）", hard: true, minutes: 15, command: () => ["npm", ["test"]] },
  drift: {
    label: "偏差报告（只报告，不阻止发布）",
    hard: false,
    minutes: 5,
    command: (o) => ["node", ["scripts/drift.mjs", "--plugin", o.plugin, "--json", path.join(o.report, "drift.json"), "--md", path.join(o.report, "drift.md")]],
  },
};

// Step files and tokens stay out of the checks: they run upstream code and, in the repair workflow, patched code.
const HIDDEN_ENV = ["GITHUB_OUTPUT", "GITHUB_ENV", "GITHUB_PATH", "GITHUB_STATE", "GITHUB_STEP_SUMMARY", "GITHUB_TOKEN", "GH_TOKEN",
  "ACTIONS_RUNTIME_TOKEN", "ACTIONS_RUNTIME_URL", "ACTIONS_RESULTS_URL", "ACTIONS_CACHE_URL", "ACTIONS_ID_TOKEN_REQUEST_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_URL"];
const LOG_LIMIT = 50 * 1024 * 1024;
const TAIL_BUFFER = 256 * 1024;

// When the step is cancelled, take the running check's whole process group along.
let activeGroup = 0;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (activeGroup) {
      try {
        process.kill(-activeGroup, "SIGKILL");
      } catch {
        // already gone
      }
    }
    process.exit(130);
  });
}

function findChrome() {
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
      const file = path.join(dir, name);
      try {
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch {
        // keep looking
      }
    }
  }
  return "";
}

function childEnv(plugin) {
  const env = { ...process.env, CLAUDE_HUD_DIR: plugin, NO_COLOR: "1", FORCE_COLOR: "0" };
  for (const name of HIDDEN_ENV) delete env[name];
  if (!env.CHROME_PATH) {
    const chrome = findChrome();
    if (chrome) env.CHROME_PATH = chrome;
  }
  return env;
}

/** Runs one command; its output goes to the log file and, fenced off from workflow commands, to our stdout. */
function run(command, args, { env, minutes, log }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const file = fs.openSync(log, "w");
    let written = 0;
    let recent = Buffer.alloc(0);
    let lastByte = 10;
    const token = crypto.randomBytes(16).toString("hex");
    // Output from upstream or patched code must not be able to run workflow commands such as ::add-mask::.
    process.stdout.write(`::stop-commands::${token}\n`);
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    activeGroup = child.pid ?? 0;
    let done = false;
    const onData = (chunk) => {
      process.stdout.write(chunk);
      lastByte = chunk[chunk.length - 1];
      if (written < LOG_LIMIT) {
        fs.writeSync(file, chunk.subarray(0, LOG_LIMIT - written));
        written += Math.min(chunk.length, LOG_LIMIT - written);
      }
      recent = Buffer.concat([recent, chunk]);
      if (recent.length > TAIL_BUFFER) recent = recent.subarray(recent.length - TAIL_BUFFER);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    let timedOut = false;
    const kill = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        // already gone
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill("SIGTERM");
      setTimeout(() => kill("SIGKILL"), 10_000).unref();
    }, minutes * 60_000);
    const finish = (exitCode, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // The whole process group goes, so a browser left behind cannot outlive its check.
      kill("SIGKILL");
      activeGroup = 0;
      if (lastByte !== 10) process.stdout.write("\n");
      process.stdout.write(`::${token}::\n`);
      fs.closeSync(file);
      resolve({ exitCode, timedOut, error, seconds: (Date.now() - started) / 1000, output: recent.toString("utf8") });
    };
    child.on("error", (error) => finish(null, error.message));
    // Once the command itself has exited, anything it left running in its group would only hold the pipes open.
    child.on("exit", () => kill("SIGKILL"));
    child.on("close", (code, signal) => finish(code ?? (signal ? 128 : null), ""));
  });
}

function driftResult(report) {
  const data = readJson(path.join(report, "drift.json"));
  if (!data || typeof data !== "object") return { status: "error", count: null };
  const count = Number.isInteger(data.count) && data.count >= 0 ? data.count : Array.isArray(data.items) ? data.items.length : null;
  return count === null ? { status: "error", count: null } : { status: "ok", count };
}

const STATUS_TEXT = { pass: "通过", fail: "未通过", timeout: "超时", error: "没能运行" };

const escapeData = (text) => String(text).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (text) => escapeData(text).replace(/:/g, "%3A").replace(/,/g, "%2C");
// One whole ::error command with a title, the shape the tests print: nothing else gets passed on.
const TEST_ERROR = /^::error title=[^:\n]{1,200}::[^\n]{1,1500}$/;

/**
 * Marks a failed hard check on the workflow run. The tests' own ::error lines were inert inside the fence
 * `run` puts around a check's output, so they are printed again here; a check that printed none gets one
 * annotation holding the end of its output.
 */
function annotate(check) {
  const own = clean(check.output).split("\n").filter((line) => TEST_ERROR.test(line));
  if (own.length > 0) {
    for (const line of [...new Set(own)].slice(0, 10)) console.log(line);
    return;
  }
  const text = check.output.trim() ? tail(check.output, 15, 1500) : "（没有输出）";
  console.log(`::error title=${escapeProperty(`${check.label}：${outcomeText(check)}`)}::${escapeData(text)}`);
}

/** "未通过（退出码 1）：note" for people; the exit code only when it says something. */
function outcomeText(check) {
  let text = STATUS_TEXT[check.status];
  if (check.status === "fail" && check.exitCode) text += `（退出码 ${check.exitCode}）`;
  return check.note ? `${text}：${check.note}` : text;
}

function summarize(result, options) {
  const rows = result.checks.map((check) => {
    const outcome = check.name !== "drift" ? outcomeText(check) : result.drift.status === "ok" ? `${result.drift.count} 项` : "没能生成（不影响发布）";
    return `| ${check.label} | ${outcome} | ${Math.round(check.seconds)} 秒 |`;
  });
  const parts = [
    `### 检查结果：上游 claude-hud ${describeUpstream(options)}`,
    "",
    "| 检查 | 结果 | 用时 |",
    "| --- | --- | --- |",
    ...rows,
    "",
    result.hard === "pass" ? "**硬性检查全部通过。**" : `**有硬性检查没通过：**${result.failed.map((name) => CHECKS[name].label).join("、")}。`,
  ];
  for (const check of result.checks.filter((c) => c.hard && c.status !== "pass")) {
    const output = check.output.trim() ? fence(tail(check.output)) : "（没有输出）";
    parts.push("", `<details><summary>${check.label}的输出（最后 60 行）</summary>`, "", output, "", "</details>");
  }
  if (result.drift.status === "ok") {
    const markdown = clean(readText(path.join(options.report, "drift.md"))).trim();
    parts.push("", "#### 偏差报告", "", markdown.length > 200_000 ? `${markdown.slice(0, 200_000)}\n\n……（偏差报告太长，后面省略）` : markdown || "（drift.mjs 没有写出 markdown）");
  }
  return `${parts.join("\n")}\n`;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { plugin: { type: "string" }, report: { type: "string" }, commit: { type: "string" }, version: { type: "string" }, date: { type: "string" } },
  });
  const unknown = positionals.filter((name) => !Object.hasOwn(CHECKS, name));
  if (!values.plugin || !values.report || positionals.length === 0 || unknown.length) {
    throw new Error(`usage: node scripts/checks.mjs --plugin DIR --report DIR [--commit SHA] [--version V] [--date ISO] ${Object.keys(CHECKS).join("|")}...${unknown.length ? ` (unknown: ${unknown.join(", ")})` : ""}`);
  }
  const options = {
    plugin: path.resolve(values.plugin),
    report: path.resolve(values.report),
    commit: valid(values.commit, SHA),
    version: valid(values.version, VERSION),
    date: valid(values.date, DATE),
  };
  fs.mkdirSync(options.report, { recursive: true });
  for (const name of ["drift.json", "drift.md"]) fs.rmSync(path.join(options.report, name), { force: true });
  const env = childEnv(options.plugin);
  // Only for trying this script out locally with short timeouts.
  const minutesOverride = Number(process.env.CHECKS_MINUTES) > 0 ? Number(process.env.CHECKS_MINUTES) : 0;

  const checks = [];
  for (const name of positionals) {
    const check = { ...CHECKS[name], minutes: minutesOverride || CHECKS[name].minutes };
    const [command, args] = check.command(options);
    console.log(`::group::${check.label}`);
    console.log(`$ ${command} ${args.join(" ")}`);
    check.before?.();
    const outcome = await run(command, args, { env, minutes: check.minutes, log: path.join(options.report, `${name}.log`) });
    let status = outcome.error ? "error" : outcome.timedOut ? "timeout" : outcome.exitCode === 0 ? "pass" : "fail";
    let note = outcome.error ? clean(outcome.error) : outcome.timedOut ? `超过 ${check.minutes} 分钟` : "";
    if (status === "pass" && check.after) {
      const problem = check.after();
      if (problem) [status, note] = ["fail", problem];
    }
    const entry = { name, label: check.label, hard: check.hard, status, exitCode: outcome.exitCode, seconds: outcome.seconds, note, output: outcome.output };
    console.log(`${check.label}：${check.hard ? outcomeText(entry) : `退出码 ${outcome.exitCode ?? "无"}`}`);
    console.log("::endgroup::");
    if (process.env.GITHUB_ACTIONS && entry.hard && entry.status !== "pass") annotate(entry);
    checks.push(entry);
  }

  const failed = checks.filter((c) => c.hard && c.status !== "pass").map((c) => c.name);
  const drift = positionals.includes("drift") ? driftResult(options.report) : { status: "not-run", count: null };
  const result = {
    upstream: { commit: options.commit, version: options.version, date: options.date },
    hard: failed.length ? "fail" : "pass",
    failed,
    drift,
    checks,
  };
  const tails = checks
    .filter((c) => c.hard && c.status !== "pass")
    .map((c) => `== ${c.label}：${outcomeText(c)} ==\n${c.output.trim() ? tail(c.output, 60, 6000) : "（没有输出）"}`);
  fs.writeFileSync(path.join(options.report, "tail.txt"), tails.join("\n\n"));
  fs.writeFileSync(path.join(options.report, "result.json"), `${JSON.stringify({ ...result, checks: checks.map(({ output, ...rest }) => rest) }, null, 2)}\n`);
  const summary = summarize(result, options);
  fs.writeFileSync(path.join(options.report, "summary.md"), summary);
  addSummary(summary);
  setOutputs({
    hard: result.hard,
    failed: failed.join(","),
    drift: drift.status === "ok" ? drift.count : "",
    "drift-found": drift.status === "ok" && drift.count > 0 ? "true" : "false",
  });
  console.log(`checks: hard ${result.hard}${failed.length ? ` (${failed.join(", ")})` : ""}; drift ${drift.status === "ok" ? drift.count : drift.status}`);
}

main().catch((error) => {
  console.error(`checks: ${error.message}`);
  process.exit(2);
});
