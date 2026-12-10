// Fetches claude-hud into a folder: its latest release, or a ref you name. Plain git, no token, no npm packages.
// Usage: node scripts/upstream.mjs --dest DIR [--ref REF] [--repo OWNER/NAME]
// Prints one JSON line { repo, ref, commit, version, date } and, inside GitHub Actions, writes commit=, version=
// and date= to $GITHUB_OUTPUT.
//
// "Latest release" is the newest commit on the default branch that changed the `version` field of
// .claude-plugin/plugin.json (package.json when the plugin manifest has none). Upstream's release tags stop at
// v0.15.0 while releases go on as "Release vX" commits, so tags cannot be trusted for this.
// --ref takes a branch, a tag or a commit SHA and checks out exactly that, with no release search.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const DEFAULT_REPO = "jarrodwatts/claude-hud";
const VERSION_FILES = [".claude-plugin/plugin.json", "package.json"];
// Commits that touch the manifest without changing its version are rare; this only bounds the blob fetches.
const MAX_CANDIDATES = 50;
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,199}$/;
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SHORT_SHA = /^[0-9a-f]{7,39}$/;

class Failure extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Answers that will not change on a second try: a wrong repository or ref name.
const PERMANENT = /could not read Username|Repository not found|couldn't find remote ref|not our ref|unadvertised object/i;

/** Runs git without a terminal prompt or a credential helper: the clone is anonymous, and a wrong name must
 * fail at once instead of waiting for a password. */
function git(args, { cwd, timeout = 120_000 } = {}) {
  try {
    return execFileSync("git", ["-c", "credential.helper=", "-c", "advice.detachedHead=false", ...args], {
      cwd,
      encoding: "utf8",
      timeout,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
    });
  } catch (error) {
    const detail = String(error.stderr || error.message).trim().split("\n").slice(-3).join(" | ");
    throw new Failure(`git ${args[0]} failed: ${detail}`);
  }
}

/** Network steps get three tries, because one dropped connection should not fail a whole daily run. */
async function withRetries(label, step) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return step();
    } catch (error) {
      if (!(error instanceof Failure) || attempt === 3 || PERMANENT.test(error.message)) throw error;
      console.error(`upstream: ${label} failed (try ${attempt} of 3), retrying: ${error.message}`);
      await sleep(attempt * 4000);
    }
  }
}

function readVersion(text) {
  try {
    const version = JSON.parse(text).version;
    return typeof version === "string" && version !== "" ? version : undefined;
  } catch {
    return undefined;
  }
}

/** The blob id of a file at a commit, read from trees only, so it needs no download. */
function blobAt(repoDir, commit, file) {
  const line = git(["ls-tree", "--full-tree", commit, "--", file], { cwd: repoDir }).trim();
  const match = /^\d{6} blob ([0-9a-f]+)\t/.exec(line);
  return match ? match[1] : undefined;
}

/** The version field of a file at a commit. In a blob-less clone this downloads one blob. */
async function versionAt(repoDir, commit, file) {
  const blob = blobAt(repoDir, commit, file);
  if (!blob) return undefined;
  return readVersion(await withRetries("reading a version file", () => git(["cat-file", "blob", blob], { cwd: repoDir })));
}

function firstParent(repoDir, commit) {
  const parents = git(["rev-list", "--parents", "-n", "1", commit], { cwd: repoDir }).trim().split(" ");
  return parents[1];
}

async function findRelease(repoDir, tip) {
  let file;
  for (const candidate of VERSION_FILES) {
    if (await versionAt(repoDir, tip, candidate)) {
      file = candidate;
      break;
    }
  }
  if (!file) throw new Failure(`neither ${VERSION_FILES.join(" nor ")} has a version field at ${tip.slice(0, 7)}`);
  // --first-parent keeps to the default branch's own history; a release merged in from a side branch shows up
  // as the merge commit, which is where the new version reached the branch.
  const candidates = git(["rev-list", "--first-parent", `--max-count=${MAX_CANDIDATES}`, tip, "--", file], { cwd: repoDir })
    .split("\n")
    .filter(Boolean);
  for (const commit of candidates) {
    const parent = firstParent(repoDir, commit);
    const before = parent && blobAt(repoDir, parent, file);
    if (before && before === blobAt(repoDir, commit, file)) continue;
    const version = await versionAt(repoDir, commit, file);
    if (version && version !== (parent ? await versionAt(repoDir, parent, file) : undefined)) return commit;
  }
  throw new Failure(`no commit among the last ${candidates.length} that touched ${file} changed its version`);
}

/** Resolves --ref to a commit, fetching it when the clone of the default branch does not have it. */
async function resolveRef(repoDir, ref, defaultBranch) {
  const local = (name) => {
    try {
      return git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${name}^{commit}`], { cwd: repoDir }).trim();
    } catch {
      return undefined;
    }
  };
  if (ref === defaultBranch) return local(`refs/remotes/origin/${ref}`);
  if (FULL_SHA.test(ref) || SHORT_SHA.test(ref)) {
    const found = local(ref);
    if (found) return found;
  }
  // A tag, another branch, a pull request ref or a SHA outside the default branch: ask the server for it.
  // A short SHA cannot be fetched by name, so it fails here with a clear message.
  try {
    await withRetries(`fetching ${ref}`, () => git(["fetch", "--quiet", "--no-tags", "--filter=blob:none", "origin", ref], { cwd: repoDir, timeout: 300_000 }));
  } catch (error) {
    throw new Failure(`could not find ref "${ref}" (${error.message})`);
  }
  const fetched = local("FETCH_HEAD");
  if (!fetched) throw new Failure(`ref "${ref}" does not point at a commit`);
  return fetched;
}

function checkDest(dest) {
  if (!fs.existsSync(dest)) return;
  if (!fs.statSync(dest).isDirectory() || fs.readdirSync(dest).length > 0) {
    throw new Failure(`${dest} already exists and is not an empty folder; remove it first`);
  }
}

export async function fetchUpstream({ dest, ref = "", repo = DEFAULT_REPO }) {
  if (!dest) throw new Failure("--dest is required");
  if (!REPO_PATTERN.test(repo) || repo.includes("..")) throw new Failure(`--repo must look like OWNER/NAME, got ${JSON.stringify(repo)}`);
  if (ref && (!REF_PATTERN.test(ref) || ref.includes("..") || ref.includes("//") || ref.endsWith("/") || ref.endsWith(".lock"))) {
    throw new Failure(`--ref must be a branch, tag or commit name, got ${JSON.stringify(ref)}`);
  }
  const target = path.resolve(dest);
  checkDest(target);
  try {
    return await fetchInto(target, ref, repo);
  } catch (error) {
    // The folder was empty or missing before, so everything in it is ours; a half-made clone helps nobody.
    fs.rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

async function fetchInto(target, ref, repo) {
  const url = `https://github.com/${repo}.git`;
  // Blob-less: commits and trees come at once (enough to search the history), file contents only on demand.
  await withRetries("cloning", () => {
    fs.rmSync(target, { recursive: true, force: true });
    git(["clone", "--quiet", "--filter=blob:none", "--no-checkout", "--single-branch", "--no-tags", "--", url, target], { timeout: 300_000 });
  });
  const head = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { cwd: target }).trim();
  const defaultBranch = head.replace(/^origin\//, "");
  const commit = ref ? await resolveRef(target, ref, defaultBranch) : await findRelease(target, git(["rev-parse", "refs/remotes/origin/HEAD"], { cwd: target }).trim());
  if (!commit) throw new Failure(`could not resolve ${ref}`);
  await withRetries("checking out", () => git(["checkout", "--quiet", "--detach", commit], { cwd: target, timeout: 300_000 }));

  let version = null;
  for (const file of VERSION_FILES) {
    const found = readVersion(fs.existsSync(path.join(target, file)) ? fs.readFileSync(path.join(target, file), "utf8") : "");
    if (found) {
      version = found;
      break;
    }
  }
  // The version ends up in issue titles and step outputs; anything unusual is refused rather than passed on.
  if (version !== null && !VERSION_PATTERN.test(version)) throw new Failure(`the version field looks wrong: ${JSON.stringify(version.slice(0, 80))}`);
  const date = git(["log", "-1", "--format=%cI", commit], { cwd: target }).trim();
  return { repo, ref: ref || defaultBranch, commit, version, date };
}

async function main() {
  const { values } = parseArgs({
    options: { dest: { type: "string" }, ref: { type: "string" }, repo: { type: "string" } },
    strict: true,
    allowPositionals: false
  });
  const result = await fetchUpstream({ dest: values.dest, ref: values.ref ?? "", repo: values.repo || DEFAULT_REPO });
  console.log(JSON.stringify(result));
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `commit=${result.commit}\nversion=${result.version ?? ""}\ndate=${result.date}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`upstream: ${error instanceof Failure || error.code?.startsWith?.("ERR_PARSE_ARGS") ? error.message : error.stack}`);
    process.exit(1);
  });
}
