# claude-hud-builder

[English](./README.md) | 简体中文

[claude-hud](https://github.com/jarrodwatts/claude-hud) 是 Claude Code 的状态栏插件。这个项目生成一个单文件网页，用来可视化地配置它：点选标签、调整选项、编排行序与主信息栏、切换界面语言（中文 / EN）和 **4 套页面风格**（各自带独立浅色/深色模式），预览由插件自己的渲染代码实时画出，最后一键复制或下载精简版 `config.json`（也可切换为 `/hud` 差量清单）。

网页里的选项来自 claude-hud 自己的设置说明（schema），所以插件出了新版本，这里大多不用手改就能跟上。

## 用法

1. **选择起点**：在预览区上方选择起点——默认从插件默认设置开始（本地构建版从你本机的 `config.json` 开始），也可点「清空重来」从空白搭起，或点「导入我的 config.json」选择/拖入本地文件或粘贴 JSON。
2. **自定义与实时模拟**：通过预览栏的实时滑条（上下文 %、5h 用量 %、终端宽度，以及展开「更多参数」调节模型、推理强度、7 天用量、5h 已过时间、Git/jj 分支与 Worktree、缓存、内存、活跃度）实时检验预警阈值；在「标签」增减内容、右侧微调细节、在「排版」用每行左侧 `↑ / ↓` 调换整行顺序并用拖拽做行内互换或跨行合并，在「整体」调整全局布局、内置终端色名或自定义 `#rrggbb` / `0–255` 色值。
3. **导出使用**：
   - **`config.json`（推荐）**：底部托盘默认输出相对插件官方默认值的精简 `config.json`，可一键「复制 config.json」或「下载 config.json」，保存到 `~/.claude/plugins/claude-hud/config.json` 即可生效。
   - **差量清单（贴给 `/hud`）**：展开底部托盘切换到「差量清单（贴给 /hud）」，复制后在 Claude Code 中输入 `/hud` 并粘贴发送。

### 安全与隐私

- 导入 `config.json` 完全在浏览器本地解析，不会上传到任何服务器。
- 自动拦截不含任何已知 claude-hud 键的文件（如误选包含 API 密钥的 `~/.claude/settings.json`），并自动过滤未知键和本地路径字段（`display.externalUsagePath` / `display.externalUsageWritePath`），过滤前不会写入 `localStorage`。

### 在线

网站开启以后（见下面的「第一次设置」），地址显示在 Settings → Pages 页面上，一般是 `https://<仓库所有者>.github.io/claude-hud-builder/`。

网页支持中/英双语，首次打开自动跟随浏览器语言，也可以随时在右上角切换 `中文 / EN`（或通过 `?lang=zh` / `?lang=en` 指定）。

### 本地

需要 Node.js 22.18 或更新的版本，并且已经安装了 claude-hud 插件。

```sh
node build.mjs
```

它会自动找到已安装的插件和你保存的设置（`~/.claude/plugins/claude-hud/config.json`），在项目文件夹里生成 `claude-hud-builder.html`。用浏览器打开这个文件就能用，不需要联网。

也可以显式指定路径（`node build.mjs --plugin DIR --config FILE --out FILE`，或位置参数 `node build.mjs <claude-hud 文件夹> <config.json> <输出.html>`）、设置环境变量 `CLAUDE_HUD_DIR`，或传 `--hosted` 构建面向公网的 `site/index.html`。

## 页面风格

页面风格只换网页本身的样子：底色、字体、边框、圆角、阴影与微动效。它不动 HUD：预览里终端的颜色、字体都不变，导出的配置也一个字不差。右上角的「页面风格」提供 4 套特色风格（纸面、命令行、液态玻璃、复古），且**每套风格各自都有对应的浅色与深色模式**。点击 `☾ 深色 / ☀ 浅色` 只切换明暗而不改当前风格，切换风格时也会保持当前的深浅色状态。首次访问默认使用「纸面」并自动跟随系统深浅色模式，手动选择后分别记在浏览器里，网址加 `?skin=<id>` 与 `?mode=light|dark` 可仅对本次访问生效。所有皮肤动效均遵循系统 `prefers-reduced-motion: reduce`。

列表在 `src/skins.js`，每个风格对应 `src/skins/<id>.css`（默认风格 `ROOT_SKIN` 的浅色与深色定义在 `src/builder.css` 中）。新增风格需为浅色、深色双模式同时满足对比度、作用域隔离和不触碰 HUD 样式的规则，由 `build.mjs`、`test/invariants.test.mjs`（第 10 组）和 `test/browser.test.mjs`（第 13 组）自动校验。

## 运行测试

```sh
node scripts/upstream.mjs --dest /tmp/claude-hud     # 取 claude-hud 最新发布版
CLAUDE_HUD_DIR=/tmp/claude-hud npm test               # 硬性检查 + 浏览器测试
CLAUDE_HUD_DIR=/tmp/claude-hud node scripts/drift.mjs # 偏差报告
```

浏览器测试需要 Chrome 或 Chromium，找不到时用 `CHROME_PATH` 指定。

`scripts/upstream.mjs` 说的“最新发布版”，是上游默认分支上最近一次改了版本号的提交（上游的发布标签停在 v0.15.0，所以不看标签）。

## 三层自动化

1. **选项自动生成**：选项从上游的 schema 生成，手写的部分只剩可选的分组与双语措辞（`src/overlay.js`、`src/i18n.js`）。测试检查的是不变的规律，不写死屏幕上的文字。
2. **每日更新**（`.github/workflows/update.yml`）：每天取 claude-hud 最新发布版，构建网页并检查。全部硬性检查通过，就发布到 GitHub Pages；没通过，网站保留上一次的好版本，并开一个 issue 说明原因。推送到 `main` 时也会运行。只有这个工作流会发布网站。
3. **自动修复**（`.github/workflows/repair.yml`）：硬性检查没通过或者有偏差时，用固定的提示词和受限的工具让 Claude Code 尝试修复。它只会开 PR（或者在 issue 里留言），从不合并，也不发布网站。

另外，`.github/workflows/ci.yml` 在每个 PR 上运行 `npm test`、网页构建和偏差报告。

### 什么会阻止发布，什么只报告

| 检查 | 没通过时 |
| --- | --- |
| 构建网页（`node build.mjs --hosted`） | 不发布，开失败 issue |
| 硬性检查（`test/invariants.test.mjs`） | 不发布，开失败 issue |
| 浏览器测试（`test/browser.test.mjs`） | 不发布，开失败 issue |
| 偏差报告（`scripts/drift.mjs`） | 只报告：更新偏差看板，照常发布 |
| 取不到上游代码 | 这次运行失败，不开 issue，网站不变 |

## 第一次设置（仓库所有者，按顺序做）

下面的步骤在 GitHub 网页上完成：

1. **把仓库改成公开**：Settings → General → Danger Zone → Change visibility → Public。
2. **开启 GitHub Pages**：Settings → Pages → Build and deployment → Source 选 **GitHub Actions**。再到 Actions → Update → Run workflow 手动运行一次即可发布。
3. **添加模型密钥（仅自动修复需要，可选）**：Settings → Secrets and variables → Actions → New repository secret，添加 `ANTHROPIC_API_KEY` 或 `CLAUDE_CODE_OAUTH_TOKEN`。不设置时自动修复会安全跳过。
4. **允许工作流直接开 PR（可选）**：Settings → Actions → General → Workflow permissions → 勾选 “Allow GitHub Actions to create and approve pull requests”。
5. **开关与手动运行**：设置变量 `AUTO_REPAIR=off` 可关闭自动修复；手动运行 Update 时可通过 `ref` 指定上游版本，或取消勾选 `deploy` 仅做检查。
