// Drives headless Chrome over the DevTools protocol, with nothing but Node's own WebSocket.
//   openPage(url, { width, height, timezone, locale }) → { evaluate, reload, errors, log, screenshot, close }
// CHROME_PATH picks the binary (empty counts as unset); otherwise the usual macOS install, then google-chrome,
// google-chrome-stable, chromium or chromium-browser on PATH. Each page gets its own Chrome and a throwaway profile.
// The protocol calls are the ones the old browser test made on the owner's machine, and Network.enable, which only
// reports the page's own requests; keep them that way.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ON_PATH = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];
const LOAD_TIMEOUT = 30_000;
// A protocol call that hangs (a page stuck in a loop, a promise that never settles) fails instead of the test.
const CALL_TIMEOUT = 60_000;
const STDERR_KEPT = 16_384;

function findChrome() {
  const given = process.env.CHROME_PATH;
  if (given) {
    if (!fs.existsSync(given)) throw new Error(`Chrome was not found at CHROME_PATH=${given}. Point CHROME_PATH at the Chrome binary, or unset it.`);
    return given;
  }
  if (fs.existsSync(MAC_CHROME)) return MAC_CHROME;
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const name of ON_PATH) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // Not in this folder.
      }
    }
  }
  throw new Error(`Chrome was not found: CHROME_PATH is not set, ${MAC_CHROME} does not exist, and none of ${ON_PATH.join(", ")} is on PATH. Install Chrome or set CHROME_PATH to its binary.`);
}

// CI runners (GitHub's Ubuntu among them) restrict the user namespaces Chrome's sandbox needs, and Chrome
// refuses to start sandboxed as root; everywhere else the sandbox stays on.
const noSandbox = () => Boolean(process.env.CI || process.env.GITHUB_ACTIONS) || (process.platform === "linux" && process.getuid?.() === 0);

// Every Chrome still running, so that an exit or a signal never leaves one behind.
const running = new Set();
function killAll() {
  for (const chrome of running) chrome.killNow();
}
let guarded = false;
function guardProcess() {
  if (guarded) return;
  guarded = true;
  process.on("exit", killAll);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.once(signal, () => {
      killAll();
      // Die of the same signal, as if nobody had listened.
      process.kill(process.pid, signal);
    });
  }
}

function launch({ width, height, timezone, locale }) {
  const chromePath = findChrome();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "claude-hud-builder-chrome-"));
  guardProcess();
  const chrome = spawn(chromePath, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    `--user-data-dir=${path.join(work, "profile")}`, "--remote-debugging-port=0", `--window-size=${width},${height}`,
    ...(locale ? [`--lang=${locale}`] : []), ...(noSandbox() ? ["--no-sandbox"] : []), "about:blank"
  ], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ...(timezone ? { TZ: timezone } : {}) } });
  let gone = false;
  const exited = new Promise((resolve) => {
    chrome.once("exit", () => {
      gone = true;
      resolve();
    });
    chrome.once("error", () => {
      gone = true;
      resolve();
    });
  });
  const handle = {
    // Synchronous, for the exit hook: the browser process goes at once, and its helpers follow it.
    killNow() {
      if (!gone) chrome.kill("SIGKILL");
      try {
        fs.rmSync(work, { recursive: true, force: true });
      } catch {
        // A helper still holds a file; the folder is in the system's temp space.
      }
    }
  };
  running.add(handle);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref());

  // Chrome keeps writing to stderr; it is read to the end (a full pipe would stall Chrome) and only the tail is kept.
  let said = "";
  const stderrClosed = new Promise((resolve) => chrome.stderr.once("close", resolve));
  // Node may report Chrome's exit before the last of its stderr has been read, and those last lines are what
  // says why it died; an error that quotes them waits for the pipe to close, though never more than a second.
  const lastWords = () => Promise.race([Promise.all([exited, stderrClosed]), wait(1_000)]);
  const endpoint = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Chrome did not report a DevTools endpoint within 20s; it said: ${said || "nothing"}`)), 20_000);
    chrome.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`could not start ${chromePath}: ${error.message}`));
    });
    chrome.on("exit", (code, signal) => {
      clearTimeout(timer);
      lastWords().then(() => reject(new Error(`Chrome exited (${signal ?? `code ${code}`}) before it was ready; it said: ${said || "nothing"}`)));
    });
    let found = false;
    chrome.stderr.on("data", (chunk) => {
      said = (said + chunk).slice(-STDERR_KEPT);
      if (found) return;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(said);
      if (match) {
        found = true;
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });
  endpoint.catch(() => {});

  return {
    endpoint,
    said: () => said,
    lastWords,
    async stop() {
      if (!gone) chrome.kill("SIGTERM");
      await Promise.race([exited, wait(5_000)]);
      if (!gone) {
        chrome.kill("SIGKILL");
        await Promise.race([exited, wait(5_000)]);
      }
      running.delete(handle);
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
    }
  };
}

async function attach(chrome, url, { width, height, timezone, locale }) {
  const socket = new WebSocket(await chrome.endpoint);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", () => reject(new Error("could not connect to Chrome's DevTools endpoint")));
  });
  let nextId = 0;
  let closed = false;
  const pending = new Map();
  const waiters = [];
  // Exceptions the page did not catch, dialogs, and requests that leave the page's own file are page errors.
  // The log keeps whatever else Chrome reported as an error, for the messages.
  const pageErrors = [];
  const browserLog = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== undefined && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") pageErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") browserLog.push(`${message.params.entry.text}${message.params.entry.url ? ` (${message.params.entry.url.slice(0, 200)})` : ""}`);
    // The page and its modules are one file, so anything else it fetches, opens or sends would reach a server.
    const reached = message.method === "Network.requestWillBeSent" ? message.params.request.url
      : ["Network.webSocketCreated", "Network.webTransportCreated"].includes(message.method) ? message.params.url : null;
    if (typeof reached === "string" && !/^(file|data|blob|about):/i.test(reached)) pageErrors.push(`the page made a network request to ${reached.slice(0, 200)}`);
    // A dialog would block the page until someone answers it, so it is dismissed and counted as an error.
    if (message.method === "Page.javascriptDialogOpening") {
      pageErrors.push(`the page opened a ${message.params.type} dialog: ${message.params.message}`);
      send("Page.handleJavaScriptDialog", { accept: false }, message.sessionId).catch(() => {});
    }
    for (const waiter of [...waiters]) {
      if (waiter.method === message.method) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message.params);
      }
    }
  });
  socket.addEventListener("close", () => {
    closed = true;
    const failed = [...pending.values()];
    pending.clear();
    // A crashed Chrome's last stderr lines may still be on their way; the error waits for them (a second at most).
    chrome.lastWords().then(() => {
      for (const { reject } of failed) reject(new Error(`Chrome closed the DevTools connection; it said: ${chrome.said() || "nothing"}`));
    });
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (closed) {
      reject(new Error(`Chrome closed the DevTools connection before ${method}`));
      return;
    }
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} got no answer within ${CALL_TIMEOUT / 1000}s`));
    }, CALL_TIMEOUT);
    timer.unref();
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      }
    });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const once = (method) => {
    const promise = new Promise((resolve, reject) => {
      const waiter = { method, resolve };
      waiters.push(waiter);
      setTimeout(() => {
        if (!waiters.includes(waiter)) return;
        waiters.splice(waiters.indexOf(waiter), 1);
        reject(new Error(`no ${method} within ${LOAD_TIMEOUT / 1000}s; page errors: ${pageErrors.join(" | ") || "none"}; browser log: ${browserLog.join(" | ") || "nothing"}`));
      }, LOAD_TIMEOUT).unref();
    });
    // Awaited later or not at all (when the command before it fails), so it must never count as unhandled.
    promise.catch(() => {});
    return promise;
  };

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  await page("Page.enable");
  await page("Runtime.enable");
  await page("Log.enable");
  await page("Network.enable");
  await page("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  // TZ and --lang reach Chrome differently per platform (macOS takes its locale from the system), so the
  // page's time zone and locale are also set where every platform honours them.
  if (timezone) await page("Emulation.setTimezoneOverride", { timezoneId: timezone });
  if (locale) await page("Emulation.setLocaleOverride", { locale });

  const evaluate = async (expression) => {
    const result = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };

  const loaded = once("Page.loadEventFired");
  const { errorText } = await page("Page.navigate", { url });
  if (errorText) throw new Error(`could not open ${url}: ${errorText}`);
  await loaded;

  // A page that runs in another time zone or locale than the one asked for cannot be compared with Node.
  const intl = await evaluate("(() => { const options = new Intl.DateTimeFormat().resolvedOptions(); return { timeZone: options.timeZone, locale: options.locale }; })()");
  if (timezone && intl.timeZone !== timezone) throw new Error(`Chrome ignored the time zone: the page runs in ${intl.timeZone}, not ${timezone}`);
  if (locale && intl.locale !== locale) throw new Error(`Chrome ignored the locale: the page runs in ${intl.locale}, not ${locale}`);

  return {
    /** Runs a JavaScript expression in the page; a promise is awaited, and the value comes back as JSON. */
    evaluate,
    /** Reloads the page (its URL, query string and localStorage stay) and resolves once it has loaded. */
    async reload() {
      const reloaded = once("Page.loadEventFired");
      await page("Page.reload");
      await reloaded;
    },
    /** Every exception the page did not catch, every dialog it opened and every request beyond its own file, so far. */
    errors: async () => [...pageErrors],
    /** Everything else Chrome logged as an error so far. */
    log: async () => [...browserLog],
    async screenshot(file) {
      const { data } = await page("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(file, Buffer.from(data, "base64"));
    },
    async close() {
      socket.close();
      await chrome.stop();
    }
  };
}

/**
 * Opens `url` in a fresh headless Chrome and resolves once its load event has fired.
 * timezone ("Asia/Tokyo") and locale ("en-US") fix what Date and Intl use inside the page.
 */
export async function openPage(url, { width = 1440, height = 1000, timezone, locale } = {}) {
  const chrome = launch({ width, height, timezone, locale });
  try {
    return await attach(chrome, url, { width, height, timezone, locale });
  } catch (error) {
    await chrome.stop();
    throw error;
  }
}
