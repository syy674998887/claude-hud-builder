// The page's own looks, "页面风格". A skin restyles the page around the HUD and never the HUD: it sets none of the
// terminal's colours and changes nothing in the settings a visitor copies.
//
// Each skin supports both light and dark modes (html[data-mode="light" | "dark"]), independent of which skin is active.
// One skin, ROOT_SKIN, is the page as src/builder.css draws it (:root for light, html[data-skin="<ROOT_SKIN>"][data-mode="dark"]
// for dark). Every other skin is one file, src/skins/<id>.css, whose selectors all start with html[data-skin="<id>"].

/** Light and dark colour modes supported by every skin. */
export const MODES = ["light", "dark"];

/** Fallback mode when neither URL, storage, nor OS preference specifies dark mode. */
export const DEFAULT_MODE = "light";

/**
 * name is what the list on the page shows; blurb is one line about the look, for whoever reads this list.
 */
export const skins = [
  { id: "paper", name: "纸面", blurb: "灰白纸面或炭黑暗纸、宋体标题、记号笔高亮" },
  { id: "terminal", name: "命令行", blurb: "极客 TUI 终端：点阵网格、四角瞄准框、闪烁光标、复选标签与 tmux 状态栏" },
  { id: "glass", name: "液态玻璃", blurb: "流光极光底、高透磨砂透镜、镜面高光折射与弹性胶囊控件" },
  { id: "retro", name: "复古", blurb: "九十年代桌面软件：立体斜角窗口、凸起按钮、标题栏与任务栏" }
];

/** The skin src/builder.css draws by itself. It has no file in src/skins/. */
export const ROOT_SKIN = "paper";

/** The skin a first visit gets, and every visitor who never picked one. */
export const DEFAULT_SKIN = "paper";
