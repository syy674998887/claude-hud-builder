// Turns one line of terminal output (SGR colours, OSC 8 links) into HTML. Pure JavaScript.

const NAMED = { 30: "black", 31: "red", 32: "green", 33: "yellow", 34: "blue", 35: "magenta", 36: "cyan", 37: "white", 90: "gray", 91: "bred", 92: "bgreen", 93: "byellow", 94: "bblue", 95: "bmagenta", 96: "bcyan", 97: "bwhite" };
const BASE16 = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "gray", "bred", "bgreen", "byellow", "bblue", "bmagenta", "bcyan", "bwhite"];

export function xterm256(n) {
  // The first 16 are the terminal's own palette, which the page keeps as theme variables.
  if (n < 16) return `var(--t-${BASE16[n]})`;
  if (n >= 232) {
    const level = 8 + 10 * (n - 232);
    return `rgb(${level},${level},${level})`;
  }
  const steps = [0, 95, 135, 175, 215, 255];
  const index = n - 16;
  return `rgb(${steps[Math.floor(index / 36)]},${steps[Math.floor(index / 6) % 6]},${steps[index % 6]})`;
}

export const escapeHtml = (text) =>
  String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export const stripAnsi = (text) =>
  text.replace(/\x1b\]8;;[^\x1b\x07]*(?:\x1b\\|\x07)/g, "").replace(/\x1b\[[0-9;]*m/g, "");

export function ansiToHtml(line) {
  let html = "";
  let style = { named: null, color: null, dim: false, bold: false };
  const emit = (text) => {
    if (!text) return;
    let piece = escapeHtml(text);
    if (style.named) piece = `<span class="c-${style.named}">${piece}</span>`;
    else if (style.color) piece = `<span style="color:${style.color}">${piece}</span>`;
    if (style.bold) piece = `<b>${piece}</b>`;
    if (style.dim) piece = `<span class="dim">${piece}</span>`;
    html += piece;
  };
  const apply = (params) => {
    const codes = params === "" ? [0] : params.split(";").map(Number);
    for (let i = 0; i < codes.length; i += 1) {
      const code = codes[i];
      if (code === 0) style = { named: null, color: null, dim: false, bold: false };
      else if (code === 1) style.bold = true;
      else if (code === 2) style.dim = true;
      else if (code === 22) { style.bold = false; style.dim = false; }
      else if (code === 39) { style.named = null; style.color = null; }
      else if (NAMED[code]) { style.named = NAMED[code]; style.color = null; }
      else if (code === 38 && codes[i + 1] === 5) {
        const n = codes[i + 2];
        if (n < 16) { style.named = BASE16[n]; style.color = null; } else { style.named = null; style.color = xterm256(n); }
        i += 2;
      } else if (code === 38 && codes[i + 1] === 2) {
        style.named = null;
        style.color = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`;
        i += 4;
      }
    }
  };
  const pattern = /\x1b\[([0-9;]*)m|\x1b\]8;;[^\x1b\x07]*(?:\x1b\\|\x07)/g;
  let last = 0;
  for (let match = pattern.exec(line); match; match = pattern.exec(line)) {
    emit(line.slice(last, match.index));
    last = pattern.lastIndex;
    if (match[1] !== undefined) apply(match[1]);
  }
  emit(line.slice(last));
  return html || "&nbsp;";
}
