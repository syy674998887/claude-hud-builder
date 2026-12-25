// Tells the update workflow whether GitHub Pages is set up to take a deployment from GitHub Actions.
// Sets the step output ready=true|false. It never fails: Pages that is off is a notice, not an error,
// so the daily run stays green before the owner turns Pages on.
import { addSummary, annotate, api, repository, setOutputs } from "./lib.mjs";

function check() {
  try {
    const site = api("GET", `repos/${repository()}/pages`);
    if (site?.build_type === "workflow") return { ready: true, message: "GitHub Pages 的来源是 GitHub Actions，开始发布。" };
    if (site?.build_type === "legacy") {
      return {
        ready: false,
        message: "GitHub Pages 现在是“从分支发布”（Deploy from a branch）。要让这个工作流发布网站，请到 Settings → Pages → Build and deployment → Source 选 GitHub Actions。这次跳过发布。",
      };
    }
    return { ready: true, warn: true, message: "GitHub Pages 已开启，但没能确认它的来源是 GitHub Actions；照常尝试发布。" };
  } catch (error) {
    if (error.status === 404) {
      return {
        ready: false,
        message: "GitHub Pages 还没有开启（私有仓库在免费套餐下也用不了 Pages）。这次跳过发布，检查结果照常记录。开启方法见 README.zh-CN.md 的“第一次设置”。",
      };
    }
    return { ready: false, warn: true, message: `没能读取 GitHub Pages 的设置，这次跳过发布：${error.message}` };
  }
}

const { ready, warn, message } = check();
if (!ready || warn) annotate(warn ? "warning" : "notice", message);
addSummary(`### 发布到 GitHub Pages\n\n${message}\n`);
setOutputs({ ready: ready ? "true" : "false" });
console.log(`pages-ready: ${ready}`);
