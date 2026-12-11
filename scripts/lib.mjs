// Shared helpers for the workflow scripts: text that is safe to show in issues and summaries,
// step outputs, and GitHub REST calls through the gh CLI (which reads its token from GH_TOKEN).
import { spawnSync } from "node:child_process";
import fs from "node:fs";

// ---- Untrusted text ------------------------------------------------------------------------------

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-_]/g;
// C0/C1 controls except tab and newline, plus zero-width and text-direction characters that can hide
// or reorder what a reader sees.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g;

/** Untrusted text made plain: no terminal escapes, control characters or hidden characters. */
export function clean(text) {
  return String(text ?? "").replace(/\r\n?/g, "\n").replace(ANSI, "").replace(HIDDEN, "");
}

const chars = (text) => Array.from(text);

/** The end of a text: at most maxLines lines and maxChars characters, with a note when cut. */
export function tail(text, maxLines = 60, maxChars = 6000) {
  const lines = clean(text).replace(/\n+$/, "").split("\n");
  let cut = lines.length > maxLines;
  let out = lines.slice(-maxLines).join("\n");
  if (chars(out).length > maxChars) {
    out = chars(out).slice(-maxChars).join("");
    const newline = out.indexOf("\n");
    if (newline >= 0) out = out.slice(newline + 1);
    cut = true;
  }
  return cut ? `……（前面的输出省略）\n${out}` : out;
}

/** The start of a text, at most maxChars characters, with a note when cut. */
export function head(text, maxChars) {
  const all = chars(clean(text));
  return all.length > maxChars ? `${all.slice(0, maxChars).join("")}\n……（后面的内容省略）` : all.join("");
}

const longestRun = (text, char) => Math.max(0, ...Array.from(text.matchAll(new RegExp(`\\${char}+`, "g")), (m) => m[0].length));

/** A fenced code block the text cannot break out of: mentions, links and HTML stay inert inside it. */
export function fence(text, info = "text") {
  const body = clean(text).replace(/\n+$/, "");
  const ticks = "`".repeat(Math.max(3, longestRun(body, "`") + 1));
  return `${ticks}${info}\n${body}\n${ticks}`;
}

/** One line of untrusted text as inline code; in a table cell its pipes are escaped too. */
export function code(text, { max = 200, cell = false } = {}) {
  let body = clean(text).replace(/\s+/g, " ").trim();
  if (chars(body).length > max) body = `${chars(body).slice(0, max).join("")}…`;
  if (body === "") return "（空）";
  if (cell) body = body.replace(/\|/g, "\\|");
  const ticks = "`".repeat(longestRun(body, "`") + 1);
  const pad = body.startsWith("`") || body.endsWith("`") ? " " : "";
  return `${ticks}${pad}${body}${pad}${ticks}`;
}

// ---- Values that come from other jobs or from upstream -------------------------------------------

export const SHA = /^[0-9a-f]{40}$/;
export const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
export const DATE = /^\d{4}-\d{2}-\d{2}T[0-9:.+Z-]{8,30}$/;

/** The value when it matches the pattern, else "". */
export function valid(value, pattern) {
  const text = String(value ?? "").trim();
  return pattern.test(text) ? text : "";
}

/** The upstream release as one short Chinese phrase, e.g. "v0.22.0（34bdd0b，2026-12-06）". */
export function describeUpstream({ version, commit, date }) {
  const v = valid(version, VERSION);
  const details = [valid(commit, SHA).slice(0, 7), valid(date, DATE).slice(0, 10)].filter(Boolean);
  return `${v ? `v${v}` : "（版本未知）"}${details.length ? `（${details.join("，")}）` : ""}`;
}

// ---- Step outputs and summaries -------------------------------------------------------------------

/** Appends name=value lines to $GITHUB_OUTPUT; values are single-line by construction. */
export function setOutputs(values) {
  const lines = Object.entries(values).map(([name, value]) => {
    const text = String(value ?? "");
    if (/[\r\n]/.test(text)) throw new Error(`output ${name} must be a single line`);
    return `${name}=${text}\n`;
  });
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines.join(""));
  else process.stdout.write(lines.map((line) => `output ${line}`).join(""));
}

/** Appends markdown to the job summary when running in Actions. */
export function addSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

const escapeCommand = (text) => String(text).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

/** A workflow notice or warning annotation (our own fixed wording only). */
export function annotate(level, text) {
  console.log(`::${level}::${escapeCommand(text)}`);
}

// ---- GitHub REST through gh ------------------------------------------------------------------------

export const BOT = "github-actions[bot]";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** One REST call; returns the parsed body, throws ApiError with the HTTP status otherwise. */
export function api(method, route, body) {
  const args = ["api", "--include", "--method", method, route, "-H", "Accept: application/vnd.github+json", "-H", "X-GitHub-Api-Version: 2022-11-28"];
  if (body !== undefined) args.push("--input", "-");
  for (let attempt = 1; ; attempt += 1) {
    const run = spawnSync("gh", args, {
      input: body === undefined ? "" : JSON.stringify(body),
      encoding: "utf8",
      timeout: 60_000,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" },
    });
    const out = run.stdout ?? "";
    const status = Number(/^HTTP\/[\d.]+ (\d{3})/.exec(out)?.[1] ?? 0);
    const split = /\r?\n\r?\n/.exec(out);
    const text = split ? out.slice(split.index + split[0].length).trim() : "";
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (run.status === 0 && status >= 200 && status < 300) return json;
    const message = json?.message || clean(run.stderr || run.error?.message || "").trim().split("\n")[0] || "no answer";
    const retry = status === 0 || status === 429 || status >= 500;
    if (!retry || attempt >= 3) throw new ApiError(status, `${method} ${route}: ${message}${status ? ` (HTTP ${status})` : ""}`);
    sleep(attempt * 3000);
  }
}

/** Every page of a list endpoint (up to maxPages pages of 100). */
export function list(route, maxPages = 10) {
  const items = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const batch = api("GET", `${route}${route.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new ApiError(0, `GET ${route}: expected a list`);
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

/** owner/name of this repository, checked so it is safe to put into API routes. */
export function repository() {
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)) throw new Error("GITHUB_REPOSITORY is missing or malformed");
  return repo;
}

/** The web address of this repository and of this workflow run. */
export function links() {
  const server = /^https:\/\/[A-Za-z0-9.-]+$/.test(process.env.GITHUB_SERVER_URL ?? "") ? process.env.GITHUB_SERVER_URL : "https://github.com";
  const repo = `${server}/${repository()}`;
  const id = /^\d+$/.test(process.env.GITHUB_RUN_ID ?? "") ? process.env.GITHUB_RUN_ID : "";
  return { server, repo, run: id ? `${repo}/actions/runs/${id}` : `${repo}/actions` };
}

// ---- Markers: how the workflows recognise their own issues and comments ---------------------------

const MARKER = /^<!-- claude-hud-builder:([a-z-]+)(?: ([0-9a-f]{40}))? -->$/;

export function marker(kind, commit = "") {
  return `<!-- claude-hud-builder:${kind}${commit ? ` ${commit}` : ""} -->`;
}

/**
 * The markers at the very start of an issue or comment. Only bodies written by the workflow token count,
 * so nobody can steer the workflows by pasting a marker into their own issue or comment.
 */
export function markersOf(item) {
  if (item?.user?.login !== BOT) return [];
  const found = [];
  for (const line of String(item.body ?? "").split("\n")) {
    const match = MARKER.exec(line.trim());
    if (!match) break;
    found.push({ kind: match[1], commit: match[2] ?? "" });
  }
  return found;
}

export const hasMarker = (item, kind, commit) => markersOf(item).some((m) => m.kind === kind && (commit === undefined || m.commit === commit));

/** Open issues (not pull requests) that this project's workflows opened with the given marker, oldest first. */
export function findIssues(repo, kind) {
  return list(`repos/${repo}/issues?state=open&sort=created&direction=asc`)
    .filter((item) => !item.pull_request && hasMarker(item, kind))
    .sort((a, b) => a.number - b.number);
}

export function commentsOf(repo, number) {
  return list(`repos/${repo}/issues/${number}/comments`);
}

/** Creates the label when it is missing; a label is a nicety, so failing to make one is only logged. */
export function ensureLabel(repo, label) {
  try {
    api("GET", `repos/${repo}/labels/${encodeURIComponent(label.name)}`);
    return true;
  } catch (error) {
    if (error.status !== 404) {
      console.log(`label check failed: ${error.message}`);
      return false;
    }
  }
  try {
    api("POST", `repos/${repo}/labels`, label);
    return true;
  } catch (error) {
    if (error.status === 422) return true;
    console.log(`label not created: ${error.message}`);
    return false;
  }
}

export const LABELS = {
  failure: { name: "upstream-failure", color: "d73a4a", description: "上游 claude-hud 的新版本让构建或测试失败了（由工作流自动维护）" },
  drift: { name: "upstream-drift", color: "fbca04", description: "上游 claude-hud 有了这里还没跟上的变化（只报告，不影响发布）" },
};

/** GitHub caps issue and comment bodies at 65536 characters; stay well below. */
export const BODY_LIMIT = 60000;

/** Reads a file, or returns the fallback when it is missing or unreadable. */
export function readText(file, fallback = "") {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return fallback;
  }
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
