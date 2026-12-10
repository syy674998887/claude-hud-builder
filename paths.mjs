// Where claude-hud lives on this machine. The build and the tests both ask here, so nothing is hard-coded.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const claudeConfigDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const looksLikePlugin = (folder) => fs.existsSync(path.join(folder, "src", "render", "index.ts"));

/** The installed plugin folder, from Claude Code's own record of installed plugins. */
export function pluginRoot(given) {
  if (given) {
    if (!looksLikePlugin(given)) throw new Error(`${given} is not a claude-hud folder`);
    return given;
  }
  const record = path.join(claudeConfigDir(), "plugins", "installed_plugins.json");
  let installed;
  try {
    installed = JSON.parse(fs.readFileSync(record, "utf8"));
  } catch {
    throw new Error(`could not read ${record}; pass the claude-hud folder as the first argument`);
  }
  const found = Object.entries(installed.plugins ?? installed)
    .filter(([name]) => name.startsWith("claude-hud@"))
    .flatMap(([, entry]) => [].concat(entry))
    .map((entry) => entry.installPath)
    .find((folder) => folder && looksLikePlugin(folder));
  if (!found) throw new Error("claude-hud is not installed; pass its folder as the first argument");
  return found;
}

/** The HUD's saved config. A missing file means the plugin's defaults are in effect. */
export function configPath(given) {
  return given || path.join(claudeConfigDir(), "plugins", "claude-hud", "config.json");
}

export function readConfig(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}
