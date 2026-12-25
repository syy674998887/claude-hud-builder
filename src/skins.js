// The page's own looks, "页面风格". A skin restyles the page around the HUD and never the HUD: it sets none of the
// terminal's colours and changes nothing in the settings a visitor copies.
//
// One skin, ROOT_SKIN, is the page as src/builder.css draws it by itself. Every other skin is one file,
// src/skins/<id>.css, that gives the tokens at the top of builder.css other values under html[data-skin="<id>"].

/**
 * name is what the list on the page shows; blurb is one line about the look, for whoever reads this list.
 * scheme says whether the page is light or dark: the skin's file sets color-scheme to it, and the checks hold the
 * page's colour to it.
 */
export const skins = [
  { id: "paper", name: "纸面", blurb: "灰白纸面、宋体标题、黄色记号笔", scheme: "light" },
  { id: "night", name: "夜间", blurb: "纸面的深色版：炭黑底、琥珀色记号", scheme: "dark" },
  { id: "plain", name: "留白", blurb: "纯白、细线、黑体大标题，只留一点红", scheme: "light" },
  { id: "terminal", name: "命令行", blurb: "全等宽字、黑底绿字、直角虚线框", scheme: "dark" },
  { id: "brutal", name: "粗野", blurb: "奶黄底、粗黑边、硬阴影、撞色", scheme: "light" },
  { id: "glass", name: "玻璃", blurb: "极光渐变底、半透明毛玻璃卡片、大圆角", scheme: "dark" },
  { id: "cream", name: "奶油", blurb: "暖色、大圆角、软阴影、圆体字", scheme: "light" },
  { id: "retro", name: "复古", blurb: "九十年代桌面软件：灰窗口、凸起按钮、深蓝标题栏", scheme: "light" }
];

/** The skin src/builder.css draws by itself, in its :root block. It has no file in src/skins/. */
export const ROOT_SKIN = "paper";

/** The skin a first visit gets in light mode, and every visitor who never picked one. Any light skin of the list. */
export const DEFAULT_SKIN = "paper";

/** The skin a first visit gets when the system prefers dark mode (prefers-color-scheme: dark). Any dark skin of the list. */
export const DEFAULT_DARK_SKIN = "night";
