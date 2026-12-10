# claude-hud-builder

[claude-hud](https://github.com/jarrodwatts/claude-hud) 是 Claude Code 的状态栏插件。这个项目生成一个网页，用来可视化地配置它：添加标签、选样式、拖动排列，预览就是插件自己画出来的样子，最后复制生成的设置。

网页里的选项来自 claude-hud 自己的设置说明（schema），所以插件出了新版本，这里大多不用手改就能跟上。

## 用法

### 在线

网站开启以后（见下面的“第一次设置”），地址显示在 Settings → Pages 页面上，一般是 `https://<仓库所有者>.github.io/claude-hud-builder/`。

在线版从 claude-hud 最新发布版的默认设置开始。想从自己现在的设置开始改，可以把自己的 config.json 内容粘贴进页面。

### 本地

需要 Node.js 22.18 或更新的版本，并且已经安装了 claude-hud 插件。

```sh
node build.mjs
```

它会自动找到已安装的插件和你保存的设置（`~/.claude/plugins/claude-hud/config.json`），在项目文件夹里生成 `claude-hud-builder.html`。用浏览器打开这个文件就能用，不需要联网。

也可以指定插件文件夹、设置文件和输出文件：`node build.mjs <claude-hud 文件夹> <config.json> <输出.html>`，或者用环境变量 `CLAUDE_HUD_DIR` 指定插件文件夹。

## 运行测试

```sh
node scripts/upstream.mjs --dest /tmp/claude-hud     # 取 claude-hud 最新发布版
CLAUDE_HUD_DIR=/tmp/claude-hud npm test               # 硬性检查 + 浏览器测试
CLAUDE_HUD_DIR=/tmp/claude-hud node scripts/drift.mjs # 偏差报告
```

浏览器测试需要 Chrome 或 Chromium，找不到时用 `CHROME_PATH` 指定。

`scripts/upstream.mjs` 说的“最新发布版”，是上游默认分支上最近一次改了版本号的提交（上游的发布标签停在 v0.15.0，所以不看标签）。

## 三层自动化

1. **选项自动生成**：选项从上游的 schema 生成，手写的部分只剩可选的分组和中文措辞（`src/overlay.js`）。测试检查的是不变的规律，不写死屏幕上的文字。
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

### Issue

- **失败 issue**（标签 `upstream-failure`）：同一时间只开一个。之后上游每出一个新提交而检查还是没通过，就加一条评论；同一个提交不会重复提醒。某次运行全部通过时，自动评论并关闭。
- **偏差看板**（标签 `upstream-drift`）：只有一个，每次检查后原地更新（编辑不会发通知），偏差清零时自动关闭。偏差不开失败 issue。
- 上游一直坏着的时候，每天的定时运行都会显示为失败（红色）。这是有意的：网站保持上一次的好版本，失败 issue 只提醒一次。
- 工作流只认自己写的 issue 和评论（开头有隐藏标记，作者是 `github-actions[bot]`），别人贴同样的标记不起作用。
- 手动运行时如果指定了上游版本（见第 ⑤ 步），这次运行不会改动 issue。

### 自动修复

- 只在硬性检查没通过或有偏差时启动；同一个上游提交只试一次；已经有自动修复的 PR 开着时不启动。
- 改动先在一个没有密钥的任务里验证：确认只改了允许的文件，再跑完整的 `npm test` 和网页构建。硬性检查全部通过（修偏差时还要偏差变少）才开 PR，分支名是 `repair/<上游提交号前 7 位>`。
- 结果写在失败 issue 或偏差看板的评论里：开了哪个 PR，或者为什么没开。
- 修复的 PR 是工作流用自己的令牌开的，所以 `ci.yml` 不会自动在上面运行：在 PR 页面批准运行，或者关闭再重新打开这个 PR。
- 修复代理只能改 `src/`、`test/`、`scripts/drift.mjs`、`build.mjs` 和 `paths.mjs`。提示词在 `.github/repair-prompt.md`。
- 运行时用到的本地文件夹 `.upstream/`、`.repair/` 和 `site/` 都在 `.gitignore` 里。

## 第一次设置（仓库所有者，按顺序做）

下面的步骤要你在 GitHub 网页上自己做。做之前，工作流会跳过对应的部分，并在运行记录里给出提示，不会报错。

**① 把仓库改成公开。** Settings → General → 页面最下面的 Danger Zone → Change visibility，选择改为公开（public），按提示确认。私有仓库要用 GitHub Pages 需要付费套餐。公开以后，所有人都能看到代码、issue 和 Actions 的运行记录。

**② 开启 GitHub Pages。** Settings → Pages → Build and deployment → Source 选 “GitHub Actions”。然后到 Actions → Update → Run workflow 手动运行一次，检查通过后网站就会发布。

**③ 添加模型密钥（只有自动修复要用，可以不做）。** Settings → Secrets and variables → Actions → New repository secret，二选一：

- 名字 `ANTHROPIC_API_KEY`，值是 Claude Console 里创建的 API key；
- 名字 `CLAUDE_CODE_OAUTH_TOKEN`，值是在自己电脑上运行 `claude setup-token` 得到的令牌（用你的 Claude 订阅额度）。

只有修复层会用到它。不设置时，自动修复会跳过并给出提示。

**④ 允许工作流直接开 PR（可以不做）。** Settings → Actions → General → Workflow permissions → 勾选 “Allow GitHub Actions to create and approve pull requests”。不勾选时，修复的改动仍会推到 `repair/…` 分支，issue 评论里会给一个自己开 PR 的链接。

**⑤ 开关和手动运行。**

- 关掉自动修复：Settings → Secrets and variables → Actions → Variables → New repository variable，名字 `AUTO_REPAIR`，值 `off`。删掉这个变量就重新打开。
- 手动运行每日更新：Actions → Update → Run workflow。
- 用指定的上游版本构建：手动运行时在 `ref` 里填上游的标签、分支或提交号。这次运行只构建、检查，通过时发布，不改 issue，也不自动修复。下一次定时运行又会用最新发布版。
- 只检查不发布：手动运行时取消勾选 `deploy`。
- 手动修复：Actions → Repair → Run workflow，选择修复原因（`hard` 或 `drift`），需要第 ③ 步的密钥。手动修复不受“同一个提交只试一次”的限制，但不会覆盖已经存在的 `repair/…` 分支：要重试同一个提交，先删掉那个分支。

公开仓库 60 天没有活动时，GitHub 会暂停定时运行。每日更新的定时运行每次都会重新启用自己，但 GitHub 没有写明这算不算活动。如果定时运行被暂停了，到 Actions → Update 页面点 Enable workflow。

## 安全

- 每个工作流默认没有任何权限，每个任务只拿到自己需要的最小权限。
- 构建和检查会运行上游代码。这些任务都没有密钥，令牌也只能读。唯一的例外是修复代理，见下面。
- 发布网站的任务只部署构建任务上传的文件，自己不运行仓库或上游的任何代码。
- 来自上游的文字（失败输出、偏差列表）在 issue 和 PR 里只以代码格式显示，里面的 @提及、链接和 HTML 都不起作用。
- 自动修复分成四个任务，拆分本身就是安全设计：
  - **context**：没有密钥，运行检查，记录哪里出了问题。
  - **agent**：持有模型密钥，运行 Claude Code。提示词固定在仓库里，从默认分支读取。它只能改允许的文件，只能运行三条固定的命令（`node test/invariants.test.mjs`、`node scripts/drift.mjs`、`node build.mjs`），不能上网搜索或抓网页。这些命令会运行上游代码，所以它们在沙箱里运行：不能联网，看不到别的进程，只能写工作目录（`.git` 除外）和临时文件夹，环境里的密钥会被去掉。沙箱启动不了时，这一步直接跳过，不会在沙箱外运行。Claude 结束后的步骤只运行事先复制到别处的脚本，并且不信任工作目录里的 `.git`。
  - **verify**：没有密钥，再次检查补丁只改了允许的文件，应用补丁，运行完整的测试和构建。
  - **propose**：有写权限，但没有模型密钥，也不运行补丁或上游的代码。它再检查一次补丁的路径，以仓库所有者的 noreply 身份提交，推送分支并开 PR。
- 不会自动合并。每个修复 PR 都要人看过再合并。

还剩下的风险：

- 修复代理会读上游的代码和运行输出，里面的文字可能想误导它（提示注入）。它能做的事被限制住了，但仍可能写出看起来合理、其实有问题的改动。合并前请自己看 diff，尤其是 `test/` 下的改动。
- verify 任务运行的是补丁里的代码，恶意的补丁可以伪造“通过”。这个结果只能当参考。
- 沙箱和权限限制依赖 Claude Code 和 claude-code-action 本身的实现，不是完美的隔离。
- 模型密钥会出现在 agent 任务里。万一被盗用，会产生费用。**请使用设了花费上限的密钥**：比如在 Claude Console 里给这个密钥所在的工作区设置花费上限。用 `CLAUDE_CODE_OAUTH_TOKEN` 时，被盗用的会是你的订阅额度。不用自动修复时，删掉这个 secret，或者把 `AUTO_REPAIR` 设为 `off`。
