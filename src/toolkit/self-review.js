// "Eyes on its own work" (self-review):
// Launches headless Google Chrome via CDP (using built-in Node 24 WebSocket + fetch, zero npm deps),
// renders a web creation inside a strict sandbox="allow-scripts" iframe,
// collects JS runtime/console errors, verifies non-blank visual output, and saves a preview PNG.
import { spawn } from "node:child_process";
import { stopDetachedTree } from "../proc-guard.js";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";

const CHROME_CANDIDATES = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

function findChrome() {
  return CHROME_CANDIDATES.find((p) => existsSync(p)) || null;
}

// Fast PNG non-blank detector: inspects inflated scanlines for color variance
function isPngBlank(pngBuf) {
  try {
    let off = 8;
    const idatParts = [];
    while (off < pngBuf.length) {
      const len = pngBuf.readUInt32BE(off);
      const type = pngBuf.subarray(off + 4, off + 8).toString("ascii");
      if (type === "IDAT") idatParts.push(pngBuf.subarray(off + 8, off + 8 + len));
      off += 12 + len;
    }
    const raw = inflateSync(Buffer.concat(idatParts));
    const step = Math.max(16, Math.floor(raw.length / 4000));
    const seen = new Set();
    for (let i = 1; i < raw.length; i += step) {
      seen.add(raw[i] >> 3);
      if (seen.size >= 6) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function reviewWebCreation({ html, screenshotPath, width = 960, height = 560, waitMs = 900 }) {
  const chromePath = findChrome();
  if (!chromePath) {
    return { ok: false, skipped: true, errors: ["Chrome binary not found"], blank: false, screenshotPath: null };
  }

  const port = 9400 + Math.floor(Math.random() * 400);
  const proc = spawn(chromePath, [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    `--remote-debugging-port=${port}`,
    `--window-size=${width},${height}`,
    "about:blank",
  ], { stdio: "ignore", detached: process.platform === "linux" });

  const errors = [];
  let ws = null;

  try {
    // Wait for DevTools JSON endpoint
    let targetWsUrl = null;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !targetWsUrl) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        const pages = await res.json();
        const page = pages.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) targetWsUrl = page.webSocketDebuggerUrl;
      } catch {
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    if (!targetWsUrl) throw new Error("Chrome DevTools did not start in time");

    ws = new WebSocket(targetWsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });

    let msgId = 0;
    const pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        const d = msg.params?.exceptionDetails;
        errors.push(d?.exception?.description || d?.text || "Runtime exception");
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const text = (msg.params.args || []).map((a) => a.value || a.description || "").join(" ");
        if (text) errors.push(text);
      }
    });

    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });

    // Load inside a strict sandbox="allow-scripts" iframe harness with an ephemeral local-only error reporter
    const probe = '<script>addEventListener("error",function(e){parent.postMessage({__mindErr:e.message||"Script error"},"*");});addEventListener("unhandledrejection",function(e){parent.postMessage({__mindErr:String(e.reason||"Promise rejection")},"*");});</script>';
    const instrumented = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + probe) : probe + html;
    const escaped = instrumented.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const harness = `<!doctype html><html><head><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;background:#050302;overflow:hidden}</style><script>addEventListener("message",function(e){if(e.data&&e.data.__mindErr)console.error(e.data.__mindErr);});</script></head><body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${escaped}"></iframe></body></html>`;
    const frameTree = await send("Page.getFrameTree");
    await send("Page.setDocumentContent", { frameId: frameTree.frameTree.frame.id, html: harness });
    await new Promise((r) => setTimeout(r, waitMs));

    const shot = await send("Page.captureScreenshot", { format: "png" });
    const pngBuf = Buffer.from(shot.data, "base64");
    const blank = isPngBlank(pngBuf);

    if (screenshotPath) {
      mkdirSync(path.dirname(screenshotPath), { recursive: true });
      writeFileSync(screenshotPath, pngBuf);
    }

    return {
      ok: errors.length === 0 && !blank,
      skipped: false,
      errors,
      blank,
      screenshotPath: screenshotPath || null,
      dimensions: { width, height },
      bytes: pngBuf.length,
    };
  } finally {
    try { ws?.close(); } catch {}
    try { await stopDetachedTree(proc); } catch { try { proc.kill("SIGKILL"); } catch {} }
  }
}
