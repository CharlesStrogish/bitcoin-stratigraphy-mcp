// Isolated, dependency-free Chromium driver for the grounding page only.
// Unlike the site's navigation auditor, this permits the four local GET
// fixtures so native browser cryptography and verifier interactions really run.
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function launchGroundingBrowser() {
  const profile = mkdtempSync(path.join(tmpdir(), "grounding-verifier-browser-"));
  const child = spawn(process.env.SITE_AUDIT_CHROMIUM ?? "/repl/tools/bin/chromium", [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
    "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore" });
  let socket;
  const errors = [], requests = [], pending = new Map();
  let id = 0;
  const close = async () => {
    socket?.close(); child.kill("SIGKILL");
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error("Browser closed")); }
    pending.clear();
    await delay(100);
    rmSync(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  };
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    for (let i = 0; !existsSync(portFile) && i < 150; i++) await delay(100);
    if (!existsSync(portFile)) throw new Error("Grounding Chromium did not start");
    const port = readFileSync(portFile, "utf8").split("\n")[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const target = targets.find(t => t.type === "page");
    assertTarget(target);
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    socket.onmessage = event => {
      const data = JSON.parse(event.data);
      if (data.id && pending.has(data.id)) {
        const item = pending.get(data.id); pending.delete(data.id); clearTimeout(item.timer);
        data.error ? item.reject(new Error(data.error.message)) : item.resolve(data.result);
      } else if (data.method === "Runtime.exceptionThrown") errors.push(data.params.exceptionDetails.text);
      else if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error")
        errors.push(data.params.args.map(a => a.value ?? a.description).join(" "));
      else if (data.method === "Network.requestWillBeSent") requests.push({
        url: data.params.request.url, method: data.params.request.method,
      });
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const number = ++id;
      const timer = setTimeout(() => { pending.delete(number); reject(new Error(`Browser timed out: ${method}`)); }, 20_000);
      pending.set(number, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: number, method, params }));
    });
    const evaluate = async expression => {
      const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    const waitFor = async expression => {
      for (let i = 0; i < 150; i++) { if (await evaluate(expression)) return; await delay(50); }
      throw new Error(`Grounding condition timed out: ${expression}`);
    };
    await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
    // Test pages may contact only the disposable loopback fixture server.
    await send("Network.setBlockedURLs", { urls: ["https://*"] });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__groundingCopies = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async text => { window.__groundingCopies.push(String(text)); }
      }});
    ` });
    return { send, evaluate, waitFor, errors, requests, close };
  } catch (error) { await close(); throw error; }
}
function assertTarget(target) { if (!target) throw new Error("Grounding Chromium has no page target"); }
