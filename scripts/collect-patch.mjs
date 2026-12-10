// Collects the repair agent's edits as one patch, for the repair workflow's agent job.
// Usage: node scripts/collect-patch.mjs OUTDIR [--git-dir DIR]
//
// Only regular files at paths that scripts/check-patch.mjs allows are staged; anything else the agent changed
// (other paths, symbolic links, folders that are repositories of their own) is listed in OUTDIR/left-out.txt
// and not included. Writes OUTDIR/patch.diff (when there is a change), OUTDIR/notes.md (the agent's notes, if
// it wrote any) and sets the step outputs changed=true|false, files=N, sha256=HEX.
//
// In the workflow this runs after the agent, from a copy made before the agent started, with --git-dir naming a
// copy of .git made at the same time: the agent's commands could write to the working tree, including .git, so
// nothing git reads here may come from there except the files themselves.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { pathProblem } from "./check-patch.mjs";
import { head, setOutputs } from "./lib.mjs";

const NOTES = ".repair/notes.md";
const NOTES_LIMIT = 64 * 1024;

function gitRunner(gitDir) {
  // Attributes come from the committed tree, so a .gitattributes the agent dropped into src/ cannot name a filter;
  // system and global config are left out, and hooks, fsmonitor, textconv and external diff tools are off.
  const location = gitDir ? [`--git-dir=${gitDir}`, `--work-tree=${process.cwd()}`] : [];
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_EXTERNAL_DIFF"]) delete env[name];
  return (args) =>
    execFileSync("git", [...location, "--attr-source=HEAD", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
}

/** True for a deletion or a plain file whose folders are real folders, never reached through a symbolic link. */
function plainPath(file) {
  const parts = file.split("/");
  for (let index = 1; index < parts.length; index += 1) {
    const stat = fs.lstatSync(parts.slice(0, index).join("/"), { throwIfNoEntry: false });
    if (!stat) return true;
    if (!stat.isDirectory()) return false;
  }
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  return !stat || stat.isFile();
}

/** The agent's notes, only from a regular file inside a real .repair folder: never through a symbolic link. */
function readNotes() {
  try {
    if (!fs.lstatSync(path.dirname(NOTES)).isDirectory()) return "";
    const fd = fs.openSync(NOTES, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile()) return "";
      const buffer = Buffer.alloc(Math.min(stat.size, NOTES_LIMIT));
      const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
      return buffer.subarray(0, read).toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { "git-dir": { type: "string" } } });
  const out = positionals[0];
  if (!out || positionals.length > 1) throw new Error("usage: node scripts/collect-patch.mjs OUTDIR [--git-dir DIR]");
  const git = gitRunner(values["git-dir"] ? path.resolve(values["git-dir"]) : "");
  fs.mkdirSync(out, { recursive: true });

  const entries = git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=all"]).split("\0").filter(Boolean);
  const allowed = [];
  const leftOut = [];
  for (const entry of entries) {
    const file = entry.slice(3);
    (pathProblem(file) === null && plainPath(file) ? allowed : leftOut).push(file);
  }
  if (allowed.length) git(["add", "-A", "--", ...allowed]);
  const patch = allowed.length
    ? git(["diff", "--cached", "--binary", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=all", "--src-prefix=a/", "--dst-prefix=b/"])
    : "";

  fs.writeFileSync(path.join(out, "left-out.txt"), leftOut.map((file) => `${JSON.stringify(file)}\n`).join(""));
  const notes = readNotes().trim();
  if (notes) fs.writeFileSync(path.join(out, "notes.md"), `${head(notes, 20_000)}\n`);
  if (patch) fs.writeFileSync(path.join(out, "patch.diff"), patch);

  const sha256 = patch ? crypto.createHash("sha256").update(patch).digest("hex") : "";
  console.log(`collect-patch: ${allowed.length} file(s) in the patch${leftOut.length ? `, ${leftOut.length} left out: ${leftOut.map((f) => JSON.stringify(f)).join(", ")}` : ""}`);
  setOutputs({ changed: patch ? "true" : "false", files: allowed.length, sha256 });
}

try {
  main();
} catch (error) {
  console.error(`collect-patch: ${error.message}`);
  process.exit(1);
}
