// Where claude-hud lives on this machine. The build and the tests both ask here, so nothing is hard-coded.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const claudeConfigDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const looksLikePlugin = (folder) => fs.existsSync(path.join(folder, "src", "render", "index.ts"));

/** The plugin folder: the one given, else $CLAUDE_HUD_DIR, else the installed plugin from Claude Code's own record. */
export function pluginRoot(given) {
  if (given) {
    if (!looksLikePlugin(given)) throw new Error(`${given} is not a claude-hud folder (no src/render/index.ts in it)`);
    return path.resolve(given);
  }
  const fromEnv = process.env.CLAUDE_HUD_DIR;
  if (fromEnv) {
    if (!looksLikePlugin(fromEnv)) throw new Error(`CLAUDE_HUD_DIR=${fromEnv} is not a claude-hud folder (no src/render/index.ts in it)`);
    return path.resolve(fromEnv);
  }
  const record = path.join(claudeConfigDir(), "plugins", "installed_plugins.json");
  let installed;
  try {
    installed = JSON.parse(fs.readFileSync(record, "utf8"));
  } catch {
    throw new Error(`could not read ${record}; pass the claude-hud folder as the first argument, or set CLAUDE_HUD_DIR`);
  }
  const found = Object.entries(installed.plugins ?? installed)
    .filter(([name]) => name.startsWith("claude-hud@"))
    .flatMap(([, entry]) => [].concat(entry))
    .map((entry) => entry.installPath)
    .find((folder) => folder && looksLikePlugin(folder));
  if (!found) throw new Error("claude-hud is not installed; pass its folder as the first argument, or set CLAUDE_HUD_DIR");
  return found;
}

/** The HUD's saved config. A missing file means the plugin's defaults are in effect. */
export function configPath(given) {
  return given || path.join(claudeConfigDir(), "plugins", "claude-hud", "config.json");
}

/** claude-hud.json: claude-hud lays its keys over config.json, and `hud set` never writes it. */
export const overridePath = () => path.join(claudeConfigDir(), "claude-hud.json");

export function readConfig(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`);
  }
}
