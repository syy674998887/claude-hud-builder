// The path gate for repair patches: a patch may only touch the code that the tests check.
// Usage: node scripts/check-patch.mjs PATCH        exit 0 when every path the patch touches is allowed, else 1
//        node scripts/check-patch.mjs --staged     checks what `git apply --index` really staged in this checkout
//
// Allowed: src/**, test/**, scripts/drift.mjs, build.mjs, paths.mjs. Everything else is refused: the workflows
// and their helpers, package.json, the README, and every dotfile or dot folder at any depth.
// The patch is read with a strict grammar of `git diff --binary` output: every line must belong to a file
// header, a hunk (counted exactly as git apply counts it) or a binary block, so nothing can hide in text that
// git apply would skip or read differently. Git's own reading of the same patch is compared on top.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ALLOWED = ["src/**", "test/**", "scripts/drift.mjs", "build.mjs", "paths.mjs"];
const ALLOWED_FILES = new Set(["scripts/drift.mjs", "build.mjs", "paths.mjs"]);
const ALLOWED_DIRS = new Set(["src", "test"]);
// Plain files only: a symlink (120000) could point anywhere, a gitlink (160000) pulls in another repository.
const REGULAR_MODES = new Set(["100644", "100755"]);
// No leading dot (dotfiles) or dash (option look-alikes), no spaces, quotes, backslashes or control characters.
const SEGMENT = /^[A-Za-z0-9_@+,=][A-Za-z0-9._@+,=-]*$/;
const MAX_BYTES = 2 * 1024 * 1024;
const BASE85_LINE = /^[A-Za-z][0-9A-Za-z!#$%&()*+;<=>?@^_`{|}~-]+$/;

/** Why a path is refused, or null when it is allowed. */
export function pathProblem(file) {
  if (typeof file !== "string" || file === "") return "empty path";
  if (file.length > 300) return "path too long";
  if (file.startsWith("/")) return "absolute path";
  const segments = file.split("/");
  for (const segment of segments) {
    if (segment === "") return "empty path segment";
    if (segment === "." || segment === "..") return "relative path segment";
    if (segment.startsWith(".")) return "dotfile or dot folder";
    if (!SEGMENT.test(segment)) return "unusual characters in the name";
  }
  if (ALLOWED_FILES.has(file)) return null;
  if (segments.length >= 2 && ALLOWED_DIRS.has(segments[0])) return null;
  return "outside the allowed paths";
}

const C_ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };

/** Reads a C-style quoted name as git writes it ("a/\303\244.txt"); returns [name, rest] or null. */
function unquote(text) {
  if (!text.startsWith('"')) return null;
  const bytes = [];
  for (let i = 1; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') return [Buffer.from(bytes).toString("utf8"), text.slice(i + 1)];
    if (char !== "\\") {
      bytes.push(...Buffer.from(char, "utf8"));
      continue;
    }
    const next = text[i + 1];
    if (/[0-7]/.test(next ?? "")) {
      const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1))[0];
      bytes.push(parseInt(octal, 8) & 0xff);
      i += octal.length;
    } else if (next in C_ESCAPES) {
      bytes.push(C_ESCAPES[next]);
      i += 1;
    } else {
      return null;
    }
  }
  return null;
}

/** The two names of a "diff --git" line, without their a/ and b/ prefixes; null when they cannot be told apart. */
function headerNames(rest) {
  if (rest.startsWith('"')) {
    const first = unquote(rest);
    if (!first || !first[1].startsWith(" ")) return null;
    const after = first[1].slice(1);
    const second = after.startsWith('"') ? unquote(after) : [after, ""];
    if (!second || second[1] !== "") return null;
    return stripPrefixes(first[0], second[0]);
  }
  const quoted = rest.indexOf(' "');
  if (quoted > 0) {
    const second = unquote(rest.slice(quoted + 1));
    if (!second || second[1] !== "") return null;
    return stripPrefixes(rest.slice(0, quoted), second[0]);
  }
  // Unquoted names may contain spaces, so look for the split git itself would pick: a/NAME b/NAME.
  const splits = [];
  for (let i = rest.indexOf(" "); i >= 0; i = rest.indexOf(" ", i + 1)) {
    const names = stripPrefixes(rest.slice(0, i), rest.slice(i + 1));
    if (names) splits.push(names);
  }
  const same = splits.filter(([a, b]) => a === b);
  if (same.length === 1) return same[0];
  return splits.length === 1 ? splits[0] : null;
}

function stripPrefixes(a, b) {
  return a.startsWith("a/") && b.startsWith("b/") ? [a.slice(2), b.slice(2)] : null;
}

/** A name on a ---/+++ line: /dev/null, or the given prefix and a (maybe quoted) path. */
function lineName(text, prefix) {
  if (text === "/dev/null") return { none: true };
  const quoted = text.startsWith('"') ? unquote(text) : null;
  if (text.startsWith('"') && (!quoted || quoted[1] !== "")) return null;
  const name = quoted ? quoted[0] : text;
  return name.startsWith(prefix) ? { name: name.slice(prefix.length) } : null;
}

/** Parses a patch into its file sections; any line outside the grammar is a problem. */
export function parsePatch(text) {
  const problems = [];
  const files = [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let i = 0;
  const problem = (message) => {
    problems.push(`line ${i + 1}: ${message}`);
  };
  const preview = (line) => JSON.stringify(line.length > 60 ? `${line.slice(0, 60)}…` : line);

  while (i < lines.length && problems.length === 0) {
    const line = lines[i];
    if (!line.startsWith("diff --git ")) {
      problem(`expected a "diff --git" line, found ${preview(line)}`);
      break;
    }
    const file = { names: [], modes: [], binary: false };
    files.push(file);
    const names = headerNames(line.slice("diff --git ".length));
    if (!names) {
      problem("cannot tell the file names apart");
      break;
    }
    file.names.push(...names);
    i += 1;

    for (; i < lines.length; i += 1) {
      const header = lines[i];
      let match;
      if ((match = /^(?:old mode|new mode|deleted file mode|new file mode) ([0-7]{6})$/.exec(header))) file.modes.push(match[1]);
      else if ((match = /^(?:rename from|rename to|copy from|copy to) (.+)$/.exec(header))) {
        const quoted = match[1].startsWith('"') ? unquote(match[1]) : null;
        if (match[1].startsWith('"') && (!quoted || quoted[1] !== "")) problem("cannot read a rename or copy name");
        file.names.push(quoted ? quoted[0] : match[1]);
      } else if ((match = /^index [0-9a-f]{4,64}\.\.[0-9a-f]{4,64}(?: ([0-7]{6}))?$/.exec(header))) {
        if (match[1]) file.modes.push(match[1]);
      } else if (!/^(?:similarity|dissimilarity) index \d{1,3}%$/.test(header)) break;
    }

    if (lines[i]?.startsWith("--- ")) {
      const before = lineName(lines[i].slice(4), "a/");
      i += 1;
      const after = lines[i]?.startsWith("+++ ") ? lineName(lines[i].slice(4), "b/") : null;
      if (!before || !after) {
        problem("cannot read the ---/+++ names");
        break;
      }
      for (const entry of [before, after]) if (!entry.none) file.names.push(entry.name);
      i += 1;
      let hunks = 0;
      while (problems.length === 0 && lines[i]?.startsWith("@@ ")) {
        const range = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(lines[i]);
        if (!range) {
          problem(`cannot read the hunk header ${preview(lines[i])}`);
          break;
        }
        let oldLeft = range[1] === undefined ? 1 : Number(range[1]);
        let newLeft = range[2] === undefined ? 1 : Number(range[2]);
        i += 1;
        // Count lines exactly as git apply does: a hunk ends when both counts are used up, never earlier.
        while (oldLeft > 0 || newLeft > 0) {
          const body = lines[i];
          if (body === undefined) {
            problem("the patch ends inside a hunk");
            break;
          }
          const kind = body[0];
          if (kind === " " || body === "") {
            oldLeft -= 1;
            newLeft -= 1;
          } else if (kind === "-") oldLeft -= 1;
          else if (kind === "+") newLeft -= 1;
          else if (!/^\\ .{9,}/.test(body)) {
            problem(`unexpected line inside a hunk: ${preview(body)}`);
            break;
          }
          if (oldLeft < 0 || newLeft < 0) {
            problem("a hunk is longer than its header says");
            break;
          }
          i += 1;
        }
        // git apply takes one "\ No newline at end of file" line after a hunk, and only one.
        if (/^\\ .{9,}/.test(lines[i] ?? "")) i += 1;
        hunks += 1;
      }
      if (hunks === 0 && problems.length === 0) problem("a ---/+++ pair without any hunk");
    } else if (lines[i] === "GIT binary patch") {
      file.binary = true;
      i += 1;
      for (let block = 0; block < 2 && problems.length === 0; block += 1) {
        const start = /^(?:literal|delta) \d+$/.test(lines[i] ?? "");
        if (!start) {
          if (block === 0) problem("a binary patch without data");
          break;
        }
        i += 1;
        let data = 0;
        for (; i < lines.length && lines[i] !== ""; i += 1, data += 1) {
          const encoded = lines[i];
          const size = encoded.charCodeAt(0) <= 90 ? encoded.charCodeAt(0) - 64 : encoded.charCodeAt(0) - 96 + 26;
          if (!BASE85_LINE.test(encoded) || encoded.length !== 1 + Math.ceil(size / 4) * 5) {
            problem("a damaged binary data line");
            break;
          }
        }
        if (problems.length > 0) break;
        if (data === 0 || lines[i] !== "") problem("a binary block that is empty or not closed by a blank line");
        i += 1;
      }
    } else if (/^Binary files .* differ$/.test(lines[i] ?? "")) {
      problem("a binary change without its data (the patch was made without --binary)");
    }
  }
  if (files.length === 0 && problems.length === 0) problems.push("the patch is empty");
  return { files, problems };
}

/** The paths git itself reads from the patch, for comparison with the parser above. */
export function gitPaths(patchFile) {
  const out = execFileSync("git", ["apply", "--numstat", "-z", "--", patchFile], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const fields = out.split("\0");
  const paths = [];
  for (let i = 0; i < fields.length; i += 1) {
    const match = /^(?:\d+|-)\t(?:\d+|-)\t(.*)$/s.exec(fields[i]);
    if (!match) continue;
    if (match[1] === "") {
      paths.push(fields[i + 1], fields[i + 2]);
      i += 2;
    } else paths.push(match[1]);
  }
  return paths;
}

/** Checks a patch text (and, given its file, git's reading of it). Returns { ok, files: [path], refused: [text] }. */
export function checkPatch(text, patchFile) {
  const refused = [];
  if (Buffer.byteLength(text) > MAX_BYTES) return { ok: false, files: [], refused: [`the patch is larger than ${MAX_BYTES} bytes`] };
  if (text.includes("\0")) return { ok: false, files: [], refused: ["the patch contains NUL bytes"] };
  const { files, problems } = parsePatch(text);
  refused.push(...problems);
  const seen = new Set();
  for (const file of files) {
    for (const name of file.names) {
      seen.add(name);
      const why = pathProblem(name);
      if (why) refused.push(`${JSON.stringify(name)}: ${why}`);
    }
    for (const mode of file.modes) {
      if (!REGULAR_MODES.has(mode)) refused.push(`${JSON.stringify(file.names.at(-1))}: file mode ${mode} is not a plain file`);
    }
  }
  if (patchFile && refused.length === 0) {
    try {
      for (const name of gitPaths(patchFile)) {
        if (!seen.has(name)) refused.push(`${JSON.stringify(name)}: git reads this path from the patch, this check did not`);
      }
    } catch (error) {
      refused.push(`git cannot read the patch: ${String(error.stderr || error.message).trim().split("\n")[0]}`);
    }
  }
  return { ok: refused.length === 0, files: [...seen].sort(), refused: [...new Set(refused)] };
}

/** Checks what is staged (and left untracked) in a checkout after `git apply --index`. */
export function checkStaged(cwd = process.cwd()) {
  const git = (...args) => execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const refused = [];
  const files = [];
  const raw = git("diff", "--cached", "--raw", "-z", "--no-renames", "--no-ext-diff", "--abbrev=40").split("\0");
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const match = /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])$/.exec(raw[i]);
    const name = raw[i + 1];
    if (!match) {
      refused.push(`cannot read git's list of staged changes near ${JSON.stringify(raw[i])}`);
      break;
    }
    files.push(name);
    const why = pathProblem(name);
    if (why) refused.push(`${JSON.stringify(name)}: ${why}`);
    for (const mode of [match[1], match[2]]) {
      if (mode !== "000000" && !REGULAR_MODES.has(mode)) refused.push(`${JSON.stringify(name)}: file mode ${mode} is not a plain file`);
    }
  }
  // What gets committed is the index, so the working tree must say the same and hold nothing extra.
  for (const name of git("diff", "--name-only", "-z", "--no-ext-diff").split("\0").filter(Boolean)) {
    refused.push(`${JSON.stringify(name)}: changed in the working tree but not staged`);
  }
  for (const name of git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean)) {
    refused.push(`${JSON.stringify(name)}: left untracked beside the staged changes`);
  }
  if (files.length === 0 && refused.length === 0) refused.push("nothing is staged");
  return { ok: refused.length === 0, files, refused };
}

function main() {
  const [arg, extra] = process.argv.slice(2);
  if (!arg || extra !== undefined) {
    console.error("usage: node scripts/check-patch.mjs PATCH | --staged");
    process.exit(1);
  }
  let result;
  try {
    result = arg === "--staged" ? checkStaged() : checkPatch(fs.readFileSync(arg, "utf8"), arg);
  } catch (error) {
    console.error(`check-patch: refused, the check itself failed: ${String(error.message).split("\n")[0]}`);
    process.exit(1);
  }
  if (result.ok) {
    console.log(`check-patch: allowed, ${result.files.length} path(s): ${result.files.join(", ")}`);
    return;
  }
  console.log(`check-patch: refused. Allowed paths are ${ALLOWED.join(", ")}.`);
  for (const line of result.refused) console.log(`  - ${line}`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
