# claude-hud-builder

English | [简体中文](./README.zh-CN.md)

Visual configurator for [claude-hud](https://github.com/jarrodwatts/claude-hud), the status line plugin for Claude Code. It builds a single self-contained HTML page that bundles claude-hud's real renderer, lets you toggle tags, tune options, arrange rows and main-bar segments, switch between **Chinese / English**, **4 page skins** (each with independent light & dark modes), and export a minimal `config.json` (or `/hud` diff list).

Options are generated directly from claude-hud's own schema (`configKeys()` / `schema.ts`), so upstream releases with new options work automatically without manual wiring.

## Usage

1. **Choose a starting point**: Start from plugin defaults (or your local `config.json` when built locally), click **Start empty**, or click **Import my config.json** above the preview to pick/drop a file or paste JSON as your baseline.
2. **Customize & simulate your HUD**: Use the live sliders above the HUD preview (Context %, 5h usage %, terminal width, plus **More ▾** for model, effort, 7d usage, 5h elapsed time, Git/jj branch, worktree, cache, memory, and activity) to test thresholds in real time. Toggle items in **Tags**, configure an active tag in **Selected tag**, use row `↑ / ↓` buttons for vertical row ordering and drag-and-drop for in-row swapping / merging / main-bar segments in **Layout**, and adjust global layout, built-in ANSI colors or custom `#rrggbb` / `0–255` codes in **Whole HUD**.
3. **Export**:
   - **`config.json` (recommended)**: Copy or download a minimal `config.json` (only keys that differ from plugin defaults) and save it to `~/.claude/plugins/claude-hud/config.json`.
   - **Diff list (for `/hud`)**: Expand the bottom tray and switch to **Diff list (for /hud)** to copy `key=value` lines to paste after `/hud` in Claude Code.

### Privacy & Safe Import

- Imported `config.json` files are parsed entirely in your browser and never uploaded.
- Files without any recognized claude-hud keys (such as accidentally selecting `~/.claude/settings.json` containing API tokens) are rejected before touching `localStorage`.
- Unknown keys and local file-path options (`display.externalUsagePath`, `display.externalUsageWritePath`) are automatically stripped.

### Hosted Page

Once GitHub Pages is enabled (see **First-Time Setup** below), the site is served at `https://<owner>.github.io/claude-hud-builder/`.

The UI automatically matches your browser language (`zh` or `en`) and can be switched anytime from the header (`中文 / EN`, or via `?lang=zh` / `?lang=en`).

### Local Build

Requires Node.js `>= 22.18.0` and an installed `claude-hud` plugin (zero npm dependencies).

```sh
node build.mjs
```

This finds your installed `claude-hud` plugin and `~/.claude/plugins/claude-hud/config.json`, writing a standalone `claude-hud-builder.html` you can open offline in any modern browser.

You can also pass explicit paths (`node build.mjs --plugin DIR --config FILE --out FILE`), set `CLAUDE_HUD_DIR`, or pass `--hosted` to build the public `site/index.html` from plugin defaults.

## Page Skins

Page skins restyle only the builder UI (colors, fonts, borders, shadows, subtle motion) and never alter the HUD terminal preview or exported settings. Four distinctive skins are built in (`paper`, `terminal`, `glass` / Liquid Glass, `retro`), and **every skin has its own light and dark mode**. Switching `☾ Dark / ☀ Light` keeps your chosen page style intact, and switching page style keeps your current light/dark mode intact. First visits default to `paper` and match your OS color scheme (`light` or `dark`); both can be overridden temporarily via `?skin=<id>` and `?mode=light|dark`. All skin animations respect `prefers-reduced-motion: reduce`.

Skins live in `src/skins.js` and `src/skins/<id>.css` (with `paper` light/dark defined in `src/builder.css`). Scope isolation, per-mode WCAG contrast, layout integrity, and HUD invariance are enforced by `build.mjs`, `test/invariants.test.mjs`, and `test/browser.test.mjs`.

## Testing

```sh
node scripts/upstream.mjs --dest /tmp/claude-hud     # Fetch latest claude-hud release
CLAUDE_HUD_DIR=/tmp/claude-hud npm test               # Model invariants + headless Chrome browser suite
CLAUDE_HUD_DIR=/tmp/claude-hud node scripts/drift.mjs # Upstream schema drift report
```

The browser test uses Chrome or Chromium (override path with `CHROME_PATH`).

## Automation

1. **Schema-driven catalog**: Options are derived directly from upstream `configKeys()` / `schema.ts`, with hand-written grouping and wording overlays in `src/overlay.js` (Chinese) and `src/i18n.js` (English).
2. **Daily update** (`.github/workflows/update.yml`): Fetches the latest `claude-hud` release, builds the hosted page, and runs all tests. If all hard checks pass, deploys to GitHub Pages; otherwise keeps the last good deployment live and opens/updates a failure issue.
3. **Auto-repair** (`.github/workflows/repair.yml`): Optionally runs Claude Code in a sandboxed job on hard failures or schema drift and opens a reviewable PR (never auto-merges or deploys).
4. **CI** (`.github/workflows/ci.yml`): Runs `npm test`, hosted build, and drift check on pull requests.

## First-Time Setup (Repository Owner)

1. Make the repository **Public** (Settings → General → Danger Zone).
2. Enable **GitHub Pages** with Source set to **GitHub Actions** (Settings → Pages), then manually run **Actions → Update → Run workflow**.
3. *(Optional, only for auto-repair)* Add `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` in repository secrets, and enable "Allow GitHub Actions to create and approve pull requests" in Actions settings. Set repository variable `AUTO_REPAIR=off` to disable auto-repair anytime.
