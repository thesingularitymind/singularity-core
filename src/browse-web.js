// browse_web: open a public https page in the headless Chromium already installed in the
// container, let its JavaScript run, and return the title, clean visible text, and links.
// Uses the DevTools protocol (same approach as self-review). Text-only, so nothing is kept on disk.
// HTTPS only; private/local hosts are blocked up front and on every document navigation.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertSafeHttpsUrl } from "./x402-universal.js";

const CHROME_CANDIDATES = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

function chromeBinary() {
  return CHROME_CANDIDATES.find((p) => existsSync(p)) || null;
}

function decodeEntities(s) {
  return s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

export function extractFromHtml(html, baseUrl, { maxChars = 8000, maxLinks = 40 } = {}) {
  const title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").trim()).slice(0, 300);
  const links = [];
  const seen = new Set();
  for (const m of html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let href = decodeEntities(m[1].trim());
    try { href = new URL(href, baseUrl).toString(); } catch { continue; }
    if (!/^https?:/i.test(href) || seen.has(href)) continue;
    seen.add(href);
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 120);
    links.push({ text, href });
    if (links.length >= maxLinks) break;
  }
  const text = decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  ).replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  return { title, text: text.slice(0, maxChars), truncated: text.length > maxChars, links };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function renderDom(bin, url, { timeoutMs, waitMs, lookupImpl }) {
  const port = 9900 + Math.floor(Math.random() * 90);
  const profile = mkdtempSync(path.join(os.tmpdir(), "core-browse-"));
  const proc = spawn(bin, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--user-data-dir=" + profile, "--remote-debugging-port=" + port, "--window-size=1280,900", "about:blank",
  ], { stdio: "ignore", detached: process.platform === "linux" });
  let ws = null;
  const stop = () => {
    try { ws && ws.close(); } catch {}
    try { process.platform === "linux" ? process.kill(-proc.pid, "SIGKILL") : proc.kill("SIGKILL"); } catch { try { proc.kill("SIGKILL"); } catch {} }
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  const deadline = Date.now() + timeoutMs;
  try {
    let targetWsUrl = null;
    while (Date.now() < deadline && !targetWsUrl) {
      try {
        const pages = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
        const page = pages.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) targetWsUrl = page.webSocketDebuggerUrl;
      } catch {}
      if (!targetWsUrl) await sleep(120);
    }
    if (!targetWsUrl) throw new Error("Chromium DevTools did not start in time");
    ws = new WebSocket(targetWsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    let msgId = 0;
    const pending = new Map();
    let loaded = false;
    let blockedReason = null;
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === "Page.loadEventFired") {
        loaded = true;
      } else if (msg.method === "Fetch.requestPaused") {
        const { requestId, request, resourceType } = msg.params;
        (async () => {
          let block = false;
          if (resourceType === "Document") {
            try { await assertSafeHttpsUrl(request.url, lookupImpl ? { lookupImpl } : {}); } catch (e) { block = true; blockedReason = e.message; }
          }
          try {
            if (block) await send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
            else await send("Fetch.continueRequest", { requestId });
          } catch {}
        })();
      }
    });
    await send("Page.enable");
    await send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }] });
    await send("Page.navigate", { url });
    while (!loaded && !blockedReason && Date.now() < deadline) await sleep(100);
    if (blockedReason) throw new Error("navigation blocked: " + blockedReason);
    if (!loaded) throw new Error("page load timed out");
    await sleep(Math.max(0, Math.min(8000, waitMs)));
    const finalUrl = (await send("Runtime.evaluate", { expression: "location.href", returnByValue: true }))?.result?.value || url;
    await assertSafeHttpsUrl(finalUrl, lookupImpl ? { lookupImpl } : {});
    const html = (await send("Runtime.evaluate", { expression: "document.documentElement.outerHTML", returnByValue: true }))?.result?.value || "";
    return { html, finalUrl };
  } finally {
    stop();
  }
}

export async function browseWeb({ url, maxChars = 8000, timeoutMs = 25000, waitMs = 2000 } = {}, { lookupImpl } = {}) {
  let u;
  try { u = await assertSafeHttpsUrl(url, lookupImpl ? { lookupImpl } : {}); } catch (e) { return { ok: false, error: e.message }; }
  const bin = chromeBinary();
  if (!bin) return { ok: false, error: "Chromium is not installed in this container" };
  try {
    const { html, finalUrl } = await renderDom(bin, u.toString(), { timeoutMs: Math.max(5000, Number(timeoutMs) || 25000), waitMs: Number(waitMs) || 2000, lookupImpl });
    if (!html) return { ok: false, url: u.toString(), error: "the browser returned an empty page" };
    return { ok: true, url: u.toString(), finalUrl, ...extractFromHtml(html, finalUrl, { maxChars: Math.max(500, Math.min(24000, Number(maxChars) || 8000)) }) };
  } catch (e) {
    return { ok: false, url: u.toString(), error: String(e?.message || e) };
  }
}
