# claude-hud-builder

[claude-hud](https://github.com/jarrodwatts/claude-hud) 是 Claude Code 的状态栏插件。这个项目生成一个网页，用来可视化地配置它：添加标签、选样式、拖动排列，预览就是插件自己画出来的样子，最后复制生成的设置。

网页里的选项来自 claude-hud 自己的设置说明（schema），所以插件出了新版本，这里大多不用手改就能跟上。

## 用法

网页上从上到下是三步：

1. **选一套样式**：点一张卡片，上面的预览就换成这一套。
2. **复制，贴进 Claude Code**：点「复制这套设置」，在 Claude Code 里输入 `/hud`，后面贴上复制的内容，回车。Claude 会先给你看预览，等你同意再保存。想退回去，再输入 `/hud`，让它撤销刚才的改动。
3. **想再改改（可以不做）**：展开「想再改改？自己调整」，加减标签、拖动排列、换颜色，改好以后同样复制、贴进 Claude Code。

### 在线

网站开启以后（见下面的“第一次设置”），地址显示在 Settings → Pages 页面上，一般是 `https://<仓库所有者>.github.io/claude-hud-builder/`。

在线版读不到你电脑上的设置，所以从 claude-hud 最新发布版的默认设置开始，复制出来的是相对默认设置的改动。选了样式的时候，复制的内容还会把各套样式会动到的设置都写明（没改的写默认值），所以用过一套再换另一套，前一套不会留下痕迹。别的设置以前自己改过的话，先在「自己调整」里点「贴入我的 config.json」，把自己的 config.json 内容贴进去，这样贴进 Claude Code 以后才和预览一样。

### 本地

需要 Node.js 22.18 或更新的版本，并且已经安装了 claude-hud 插件。

```sh
node build.mjs
```

它会自动找到已安装的插件和你保存的设置（`~/.claude/plugins/claude-hud/config.json`），在项目文件夹里生成 `claude-hud-builder.html`。用浏览器打开这个文件就能用，不需要联网。本地版从你现在的设置开始，复制出来的是相对它的改动。

也可以指定插件文件夹、设置文件和输出文件：`node build.mjs <claude-hud 文件夹> <config.json> <输出.html>`，或者用环境变量 `CLAUDE_HUD_DIR` 指定插件文件夹。

## 现成样式

一套样式是一个现成的 HUD 外观：显示哪些标签、分几行、怎么排列、用什么颜色、进度条用什么字符。页面上的每张卡片都是 claude-hud 自己的渲染代码按这套样式画出来的，不是截图，也不是手画的示意图；会话内容是虚构的示例。「经典」就是插件的默认设置。

样式都写在 `src/styles.js` 里，一套是一项，卡片按这里的顺序排列。加一套就加一项，改一套就改那一项：

- `id` 只用字母、数字、`_` 和 `-`，不能重复；`name` 和 `blurb` 是卡片上的名字和一句话介绍。
- `tags` 是打开的标签，没列出的都关掉；`rows` 是多行布局里每一行放哪些块，从上到下；`line` 是第一行里各项的顺序；`rightAlign` 是靠右的块。
- `set` 是其他设置，按设置名写，比如 `lineLayout`、`colors.<角色>`。颜色用 256 色的固定编号，不跟着终端自己的配色变；它们是照深色背景调的，浅色背景的终端上有几套会偏淡。
- `plain: true` 表示直接用插件的默认设置，其他都不写。

套用一套样式时，外观方面的设置（布局、分隔符、颜色、进度条字符），加上任何一套样式改过的设置，都先回到插件的默认值，再按这套样式来设；没有任何样式碰过的设置，保持你配置里原来的值。所以从一套换到另一套，前一套什么都不会留下。

标签用 `src/overlay.js` 里的名字，块和第一行各项用插件设置里 `elementOrder`、`projectLineOrder` 的取值。写错的名字不会让构建失败，只会在套用时被跳过，并在偏差报告里列为 `stale-style`，所以改完按下面“运行测试”把硬性检查和偏差报告都跑一遍。硬性检查会确认每套样式套用以后的设置都合法、在每个示例场景里都画得出来。

上游去掉了某套样式用到的东西（标签、块、第一行的某一项、某个设置或者某个取值）时，套用这套样式会跳过这一项，其余照旧；只要它在每个示例场景里还画得出东西，网站就照常构建和发布。偏差报告会把它列为 `stale-style`；两套样式在所有示例场景里画得一模一样，或者只是卡片上画得一样时，列为 `twin-style`。这两种都算偏差：更新偏差看板，自动修复可能开 PR 改 `src/styles.js`。

## 页面风格

页面风格只换网页本身的样子：底色、字体、边框、圆角、阴影。它不动 HUD：预览和样式卡片里终端的颜色、字体都不变，复制出去的设置也一个字不差。标题右边的「页面风格」可以切换，选过的记在这个浏览器里；网址后面加 `?skin=<id>`（比如 `?skin=night`）只在这次打开时用那个风格，不会记下来，除非你又在列表里选了一个。

列表在 `src/skins.js`，一个风格一项：`id`、`name`（列表里的名字）、`blurb`（一句话介绍）、`scheme`（`light` 或 `dark`）。「纸面」（`ROOT_SKIN`）就是 `src/builder.css` 开头 `:root` 里的那组变量，没有自己的文件；其他每个风格是一个 `src/skins/<id>.css`，构建时按列表顺序接在 `builder.css` 后面。第一次打开用哪个风格由 `DEFAULT_SKIN` 决定，可以是列表里的任何一个；没在列表里选过的访客一直跟着它走，以后改了也跟着变。

加一个风格：

1. 在 `src/skins.js` 里加一项。`id` 只用小写字母；`id`、`name`、`blurb` 都不能和别的重复。
2. 新建 `src/skins/<id>.css`。第一段必须是 `html[data-skin="<id>"] { ... }`：写 `color-scheme`（和 `scheme` 一致），把 `builder.css` 开头的十二个颜色变量都写成 `#rrggbb`，再写别的变量。这十二个颜色只在这一段里写。
3. 后面可以加自己的规则，但每个选择器都以 `html[data-skin="<id>"]` 开头，`@media`、`@supports` 里也一样。

规则，简单说：

- 不碰 HUD：不设 `--t-*` 和 `--mono`，不改 `.term`、`.style-term`、`#preview` 的颜色、背景和字体（可以加边、圆角、阴影），不碰 `.c-*`。
- 不用 `!important`、`@import`、`@font-face`；`url()` 只能是 1 KB 以下的 `data:` 图片；字体只用系统自带的，最后是能显示中文的字体和一个通用字体族。
- 只改样子，不改功能：不靠 `display`、`position`、`visibility`、`pointer-events`、`order` 隐藏或移动控件（自己加的 `::before`、`::after` 除外）；`--bw` 最多 3px；`--shadow-card`、`--shadow-btn` 必须是阴影，不能是 `none`；没有动画，过渡最多 150ms；手机宽度下不能横向滚动；置顶的 HUD 要挡住后面滚过去的内容（半透明就得加模糊，并给不支持模糊的浏览器一个不透明的底色）。
- 对比度（WCAG）：`--ink` 在 `--paper`、`--sheet`、`--field` 上至少 7:1；`--slate`、`--warn` 在 `--paper`、`--sheet` 上，`--on-ink` 在 `--ink` 上，`--marker-ink` 在 `--marker` 上至少 4.5:1；`--on-tray` 在 `--tray` 上至少 7:1。浅色风格的 `--paper` 亮度至少 0.4，深色的最多 0.15。

谁来检查：

- 构建（`node build.mjs`）：缺文件、`src/skins/` 里有没登记的文件，或者一眼能看出的违规（选择器没有前缀、`--t-*`、`!important`、`@import`、不是 `data:` 的 `url()`、没闭合的注释或括号），直接失败。
- 硬性检查（`test/invariants.test.mjs` 第 10 组）：把上面能从文字看出来的规则逐个文件再查一遍，算对比度；再构建一次网页，确认每个风格都原样放进去了，`<head>` 里那段在页面画出来之前选风格的小脚本在每种情况下都选对。
- 浏览器测试（`test/browser.test.mjs` 第 13 组，在 GitHub 上跑）：在真的 Chrome 里，桌面和手机宽度、编辑区收起和展开时，逐个切换：颜色变量生效，HUD 每个元素和复制的内容都不变，不横向滚动，主要按钮点得到，置顶 HUD 的高度跟着变；还有刷新以后还记得、`?skin=` 只管这一次、不认识的风格退回默认。

风格和上游无关，自动修复不会改它们。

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

公开仓库 60 天没有活动（没有新的提交）时，GitHub 会暂停定时运行，并发邮件通知你。到 Actions → Update 页面点 Enable workflow 就恢复了。这里没有加自动续期，需要时手动点一下。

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
