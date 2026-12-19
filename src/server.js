#!/usr/bin/env node
// Production web + scheduler service for The Singularity Core (Railway).
// Serves the unified Mind page, the live studio API, generated artifacts, and /health,
// and runs the autonomous studio agent on a schedule within the daily and monthly budget caps.
import http from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openStudioStore } from "./studio-store.js";
import { openStore } from "./store.js";
import { openBudgetLedger } from "./budget.js";
import { detectPlugins } from "./plugins/registry.js";
import { openOwnerNotes, verifyOwnerToken } from "./owner-notes.js";
import { pathToFileURL } from "node:url";
import { listSkills } from "./skills-manager.js";
import { evaluateSurvivalTier } from "./survival-tiers.js";
import { readComputeLog, summarizeComputeLog, readWalletBudget, keypairFromSecret } from "./x402-client.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PUB = path.join(ROOT, "site-patch", "launch-site", "public");
const MIND_PAGE = path.join(PUB, "mind", "index.html");

export function resolveDataDir(env = process.env) {
  if (env.DATA_DIR) return path.resolve(env.DATA_DIR);
  if (env.MIND_DATA_DIR) return path.resolve(env.MIND_DATA_DIR);
  if (existsSync("/data")) return "/data";
  return path.join(ROOT, "data");
}

const DATA_DIR = resolveDataDir();
const PORT = Number(process.env.PORT || 3000);
const HOST = "0.0.0.0";

const TYPES = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "application/javascript; charset=utf-8",
  mjs: "application/javascript; charset=utf-8", json: "application/json; charset=utf-8", png: "image/png",
  jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml",
  ico: "image/x-icon", ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mid: "audio/midi",
  glb: "model/gltf-binary", gltf: "model/gltf+json", stl: "model/stl", obj: "text/plain; charset=utf-8",
  wasm: "application/wasm", pck: "application/octet-stream", zip: "application/zip", rbxl: "application/octet-stream",
  rbxlx: "application/xml", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8", pdf: "application/pdf",
  py: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8",
};

const ALLOWED_ORIGINS = new Set(
  String(process.env.MIND_CORS_ORIGINS || "https://singularityonsol.com,https://www.singularityonsol.com,https://singularity-site-production.up.railway.app")
    .split(",").map((s) => s.trim()).filter(Boolean),
);

const BASE_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "cross-origin-resource-policy": "cross-origin",
};

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    return { "access-control-allow-origin": origin, vary: "Origin", "access-control-allow-methods": "GET, HEAD, OPTIONS", "access-control-allow-headers": "content-type" };
  }
  return {};
}

// ---------- scheduler ----------
const schedule = {
  enabled: process.env.MIND_SCHEDULE_ENABLED === "1",
  intervalHours: Math.max(0.25, Number(process.env.MIND_INTERVAL_HOURS || 6)),
  running: false,
  lastRunAt: null,
  lastResult: null,
  nextRunAt: null,
  runs: 0,
};

function log(...a) { console.log("[mind-server]", ...a); }

function runSession(reason) {
  if (schedule.running) return false;
  const hasX402 = Boolean(process.env.MIND_WALLET_PRIVATE_KEY && process.env.X402_ALLOW_PAYMENTS === "1");
  if (!process.env.XAI_API_KEY && !hasX402) { log("skip session (" + reason + "): neither XAI_API_KEY nor x402 wallet configured"); return false; }
  schedule.running = true;
  schedule.lastRunAt = new Date().toISOString();
  schedule.runs++;
  log("starting autonomous session (" + reason + ")");
  const studio = openStudioStore(DATA_DIR);
  studio.logActivity({ action: "Autonomous session started (" + reason + ")", tool: "scheduler", plugin: "Mind Runtime", status: "done" });
  const child = spawn(process.execPath, [path.join(ROOT, "src", "run-studio.js"), "--data", DATA_DIR], {
    cwd: ROOT,
    env: { ...process.env, MIND_DATA_DIR: DATA_DIR },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => { out += d; if (out.length > 20000) out = out.slice(-20000); });
  child.stderr.on("data", (d) => process.stderr.write(d));
  const timeoutMs = Number(process.env.MIND_SESSION_TIMEOUT_MIN || 45) * 60000;
  const killer = setTimeout(() => { log("session timeout, stopping child"); child.kill("SIGTERM"); }, timeoutMs);
  child.on("close", (code) => {
    clearTimeout(killer);
    schedule.running = false;
    let parsed = null;
    try { parsed = JSON.parse(out); } catch {}
    schedule.lastResult = parsed
      ? { ok: parsed.ok, skipped: parsed.skipped, reason: parsed.reason, turns: parsed.turns, published: (parsed.published || []).length }
      : { ok: code === 0, exitCode: code };
    log("session finished", JSON.stringify(schedule.lastResult));
    try {
      openStudioStore(DATA_DIR).logActivity({
        action: "Autonomous session finished" + (schedule.lastResult.published ? " (" + schedule.lastResult.published + " published)" : ""),
        tool: "scheduler", plugin: "Mind Runtime", status: schedule.lastResult.ok || schedule.lastResult.skipped ? "done" : "error",
      });
    } catch {}
  });
  return true;
}

function startScheduler() {
  const studio = openStudioStore(DATA_DIR);
  const startupEnabled = process.env.MIND_STARTUP_RUN !== "0";
  const startupHasX402 = Boolean(process.env.MIND_WALLET_PRIVATE_KEY && process.env.X402_ALLOW_PAYMENTS === "1");
  if (startupEnabled && (process.env.XAI_API_KEY || startupHasX402) && studio.pieces().length === 0) {
    setTimeout(() => runSession("startup, no creations yet"), 5000);
  }
  if (!schedule.enabled) { log("scheduler disabled (set MIND_SCHEDULE_ENABLED=1 to enable)"); return; }
  const ms = schedule.intervalHours * 3600000;
  schedule.nextRunAt = new Date(Date.now() + ms).toISOString();
  setInterval(() => {
    schedule.nextRunAt = new Date(Date.now() + ms).toISOString();
    runSession("scheduled");
  }, ms).unref();
  log("scheduler enabled, every " + schedule.intervalHours + "h");

  // Dormant funding wake-up detector: checks wallet balance every 60s when dormant ($0)
  // so the Core wakes up within ~60s of receiving its first USDC funding instead of waiting 6h.
  if (startupHasX402) {
    let wakeOwner = null;
    try { wakeOwner = keypairFromSecret(process.env.MIND_WALLET_PRIVATE_KEY).publicKey.toBase58(); } catch {}
    if (wakeOwner) {
      let lastKnownUsdc = 0;
      const pollMs = Math.max(15000, Number(process.env.MIND_FUNDING_POLL_MS || 60000));
      setInterval(async () => {
        if (schedule.running) return;
        try {
          const b = await readWalletBudget({ owner: wakeOwner, rpcUrl: process.env.SOLANA_RPC_URL || undefined });
          const bal = Number(b.usdc || 0);
          const wasDormant = lastKnownUsdc <= 0.01;
          lastKnownUsdc = bal;
          if (wasDormant && bal > 0.01) {
            log("funding detected: $" + bal.toFixed(2) + " USDC — waking up immediately");
            try {
              openStudioStore(DATA_DIR).logActivity({
                action: "Funding detected ($" + bal.toFixed(2) + " USDC) — waking up to build live",
                tool: "funding-watcher",
                plugin: "Solana x402",
                status: "done",
              });
            } catch {}
            runSession("funding detected ($" + bal.toFixed(2) + " USDC)");
          }
        } catch {
          // Transient RPC hiccup — will retry on next 60s tick
        }
      }, pollMs).unref();
      log("funding wake-up watcher enabled (every " + Math.round(pollMs / 1000) + "s)");
    }
  }
}

// ---------- helpers ----------
function safeJoin(base, rel) {
  const full = path.resolve(base, "." + path.posix.normalize("/" + rel));
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

function sendFile(res, file, extra = {}, method = "GET") {
  const ext = path.extname(file).slice(1).toLowerCase();
  const body = readFileSync(file);
  res.writeHead(200, { ...BASE_HEADERS, "content-type": TYPES[ext] || "application/octet-stream", "content-length": body.length, ...extra });
  res.end(method === "HEAD" ? undefined : body);
}

function budgetSummary() {
  try {
    const t = openBudgetLedger(DATA_DIR, { budgetUsdPerDay: 0.75, budgetUsdPerMonth: 20 }).totals();
    return { day: t.day, month: t.month, spentToday: t.spentToday, dailyCapUsd: t.dailyCapUsd, spentMonth: t.spentMonth, monthlyCapUsd: t.monthlyCapUsd, remainingToday: t.remainingToday, remainingMonth: t.remainingMonth };
  } catch { return null; }
}

function journalWallet() {
  try { return JSON.parse(readFileSync(path.join(ROOT, "config", "mind.json"), "utf8")).journalWallet || null; } catch { return null; }
}

function listArtifacts() {
  const dir = path.join(DATA_DIR, "studio", "artifacts");
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (d, rel) => {
    for (const name of readdirSync(d)) {
      if (name.startsWith(".")) continue;
      const f = path.join(d, name);
      const st = statSync(f);
      const r = rel ? rel + "/" + name : name;
      if (st.isDirectory()) walk(f, r);
      else out.push({ path: r, url: "/api/mind/studio/artifacts/" + r.split("/").map(encodeURIComponent).join("/"), bytes: st.size, updatedAt: st.mtime.toISOString() });
    }
  };
  walk(dir, "");
  return out;
}

// ---------- server ----------
mkdirSync(DATA_DIR, { recursive: true });
const studio = openStudioStore(DATA_DIR);
const store = openStore(DATA_DIR);

const server = http.createServer(async (req, res) => {
  const cors = corsHeaders(req);
  const sendJson = (obj, code = 200, extra = {}) => {
    const body = JSON.stringify(obj);
    res.writeHead(code, { ...BASE_HEADERS, ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  const notFound = () => { res.writeHead(404, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8" }); res.end("Not found"); };

  try {
    const u = new URL(req.url, "http://localhost");
    let p;
    try { p = decodeURIComponent(u.pathname); } catch { res.writeHead(400); return res.end("Bad request"); }
    const m = req.method;
    if (p.includes("\0") || p.split("/").includes("..")) { res.writeHead(400); return res.end("Bad request"); }

    if (m === "OPTIONS") { res.writeHead(204, { ...BASE_HEADERS, ...cors }); return res.end(); }
    if (m !== "GET" && m !== "HEAD" && m !== "POST") { res.writeHead(405, BASE_HEADERS); return res.end("Method not allowed"); }

    if (p === "/health" || p === "/healthz") {
      const plugins = detectPlugins();
      return sendJson({
        ok: true,
        plugins: plugins.total ?? (plugins.plugins || []).length,
        pluginCounts: plugins.counts || null,
        creations: studio.pieces().length,
        dataDirPersistent: DATA_DIR === "/data" || DATA_DIR.startsWith("/data/"),
        scheduler: { enabled: schedule.enabled, intervalHours: schedule.intervalHours, running: schedule.running, lastRunAt: schedule.lastRunAt, nextRunAt: schedule.nextRunAt, runs: schedule.runs },
        budget: budgetSummary(),
        uptimeSec: Math.round(process.uptime()),
      });
    }

    if (p === "/api/mind/studio" && (m === "GET" || m === "HEAD")) {
      const snap = studio.studioSnapshot({ name: "The Singularity Core", namingPhase: "permanent", safetyGate: "strict-sandbox", autoPost: true });
      const x402Payments = readComputeLog(DATA_DIR, 100).reverse();
      const computeSummary = summarizeComputeLog(DATA_DIR);
      let liveWallet = null;
      if (process.env.MIND_WALLET_PRIVATE_KEY) {
        try { liveWallet = keypairFromSecret(process.env.MIND_WALLET_PRIVATE_KEY).publicKey.toBase58(); } catch {}
      }
      let cachedUsdc = Number(process.env.MIND_DEMO_USDC_BALANCE || 0);
      if (liveWallet && process.env.MIND_DEMO_USDC_BALANCE == null) {
        try {
          const liveBudget = await readWalletBudget({ owner: liveWallet, rpcUrl: process.env.SOLANA_RPC_URL || undefined });
          cachedUsdc = liveBudget.usdc;
        } catch {
          // RPC hiccup: fall back to the cached value instead of failing the page
        }
      }
      const survival = evaluateSurvivalTier(cachedUsdc);
      const skills = listSkills({ dataDir: DATA_DIR });
      return sendJson({
        ...snap,
        creations: snap.pieces,
        artifacts: listArtifacts(),
        budget: budgetSummary(),
        wallet: liveWallet || journalWallet(),
        skills,
        survival,
        reviews: snap.reviews || [],
        x402Payments,
        computeSummary,
        totalUsdcSpent: computeSummary.totalUsdcSpent,
        liveUsdcBalance: cachedUsdc,
        activeSession: snap.activeSession || null,
        liveStatus: (schedule.running || (snap.activeSession && snap.activeSession.running))
          ? "BUILDING LIVE"
          : (cachedUsdc > 0.01 ? "AWAKE" : "WAITING FOR FUNDING"),
        billingMode: process.env.MIND_BILLING_MODE || (process.env.MIND_WALLET_PRIVATE_KEY && process.env.X402_ALLOW_PAYMENTS === "1" ? "x402" : "xai"),
        scheduler: { enabled: schedule.enabled, intervalHours: schedule.intervalHours, running: schedule.running, lastRunAt: schedule.lastRunAt, nextRunAt: schedule.nextRunAt },
      });
    }

    if (p === "/api/mind/owner-notes" && (m === "GET" || m === "HEAD")) {
      const auth = verifyOwnerToken(req, process.env.MIND_OWNER_TOKEN);
      if (!auth.ok) return sendJson({ error: auth.error }, auth.status);
      const statusFilter = u.searchParams.get("status") || undefined;
      const notes = openOwnerNotes(DATA_DIR).list({ status: statusFilter });
      return sendJson({ ok: true, count: notes.length, notes });
    }

    const ackMatch = p.match(/^\/api\/mind\/owner-notes\/([A-Za-z0-9_-]+)\/ack$/);
    if (ackMatch && m === "POST") {
      const auth = verifyOwnerToken(req, process.env.MIND_OWNER_TOKEN);
      if (!auth.ok) return sendJson({ error: auth.error }, auth.status);
      const chunks = [];
      let total = 0;
      for await (const ch of req) {
        total += ch.length;
        if (total > 16384) return sendJson({ error: "payload too large" }, 413);
        chunks.push(ch);
      }
      let parsed = {};
      if (chunks.length) {
        try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch { return sendJson({ error: "invalid json" }, 400); }
      }
      const resAck = openOwnerNotes(DATA_DIR).ack(ackMatch[1], { status: parsed.status, reply: parsed.reply });
      if (!resAck.ok) return sendJson({ error: resAck.error }, resAck.status || 400);
      return sendJson({ ok: true, note: resAck.note });
    }

    if (p === "/api/mind/studio/feedback" && m === "GET") return sendJson({ feedback: studio.feedback() });

    const artMatch = p.match(/^\/api\/mind\/studio\/artifacts\/(.+)$/);
    if (artMatch && (m === "GET" || m === "HEAD")) {
      const base = path.resolve(DATA_DIR, "studio", "artifacts");
      const full = safeJoin(base, artMatch[1]);
      if (!full || !existsSync(full) || !statSync(full).isFile() || path.basename(full).startsWith(".")) return notFound();
      const ext = path.extname(full).slice(1).toLowerCase();
      const isHtml = ext === "html" || ext === "htm";
      return sendFile(res, full, {
        ...cors,
        "content-type": isHtml ? "text/html; charset=utf-8" : (TYPES[ext] || "application/octet-stream"),
        "content-security-policy": isHtml
          ? "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; sandbox allow-scripts"
          : "default-src 'none'; sandbox",
        "cache-control": "public, max-age=60",
      }, m);
    }

    const prevMatch = p.match(/^\/api\/mind\/studio\/preview\/([A-Za-z0-9_.-]+\.(png|jpg|webp|gif))$/);
    if (prevMatch && (m === "GET" || m === "HEAD")) {
      const f = studio.path("previews", prevMatch[1]);
      if (!existsSync(f)) return notFound();
      return sendFile(res, f, { ...cors, "content-security-policy": "default-src 'none'; sandbox", "cache-control": "public, max-age=60" }, m);
    }

    if (m === "POST") {
      const viewMatch = p.match(/^\/api\/mind\/studio\/([A-Za-z0-9_-]+)\/view$/);
      if (viewMatch) return sendJson({ ok: true, id: viewMatch[1], views: studio.recordView(viewMatch[1]) }, 200);
      const rxMatch = p.match(/^\/api\/mind\/studio\/([A-Za-z0-9_-]+)\/react$/);
      if (rxMatch) {
        let body = "";
        for await (const chunk of req) { body += chunk; if (body.length > 4096) break; }
        let parsed = {};
        try { parsed = body ? JSON.parse(body) : {}; } catch {}
        const reactions = studio.recordReaction(rxMatch[1], parsed.kind);
        if (!reactions) return sendJson({ error: "invalid reaction" }, 400);
        return sendJson({ ok: true, id: rxMatch[1], reactions });
      }
      res.writeHead(405, BASE_HEADERS); return res.end("Method not allowed");
    }

    // Unified Mind page
    if (["/", "/mind", "/mind/", "/mind/index.html", "/mind/studio", "/mind/studio/", "/mind/studio/index.html"].includes(p)) {
      // <base> keeps the page's relative nav links correct whether it is opened at /, /mind or /mind/studio.
      const body = Buffer.from(readFileSync(MIND_PAGE, "utf8").replace(/<head([^>]*)>/i, '<head$1>\n<base href="/mind/" />'));
      res.writeHead(200, { ...BASE_HEADERS, "content-type": TYPES.html, "content-length": body.length, "cache-control": "no-cache", "content-security-policy": "frame-ancestors 'self' https://singularityonsol.com https://www.singularityonsol.com https://singularity-site-production.up.railway.app" });
      return res.end(m === "HEAD" ? undefined : body);
    }

    // Static site files shipped with the page (favicons, fonts, vendor libs)
    let rel = p;
    let full = safeJoin(PUB, rel);
    if (!full) { res.writeHead(400); return res.end("Bad request"); }
    if (existsSync(full) && statSync(full).isDirectory()) full = path.join(full, "index.html");
    if (!existsSync(full) || !statSync(full).isFile()) return notFound();
    return sendFile(res, full, { "cache-control": "public, max-age=300" }, m);
  } catch (err) {
    sendJson({ error: "internal error" }, 500);
    console.error("[mind-server] error", String(err?.message || err));
  }
});

server.listen(PORT, HOST, () => {
  log("listening on " + HOST + ":" + PORT + " data=" + DATA_DIR);
  startScheduler();
});

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
