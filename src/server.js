#!/usr/bin/env node
// Production web + scheduler service for The Singularity Core (Railway).
// Serves the unified Mind page, the live studio API, generated artifacts, and /health,
// and runs the autonomous studio agent on a schedule within the daily and monthly budget caps.
import http from "node:http";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { ensureInitReaper, cleanupStrayProcesses, processSnapshot, killGroup } from "./proc-guard.js";

// If Node is PID 1 (Railway start command "node src/server.js"), hand PID 1 to tini so orphaned
// Chrome/Xvfb helper processes get reaped instead of piling up as zombies until fork fails.
ensureInitReaper();
import { existsSync, readFileSync, statSync, mkdirSync, readdirSync, writeFileSync, renameSync, realpathSync as fsRealpath } from "node:fs";
import path from "node:path";
import { openStudioStore } from "./studio-store.js";
import { repairNoFetchStub } from "./vendor-bundle.js";
import { openStore } from "./store.js";
import { openBudgetLedger } from "./budget.js";
import { detectPlugins } from "./plugins/registry.js";
import { openOwnerNotes, verifyOwnerToken } from "./owner-notes.js";
import { pathToFileURL } from "node:url";
import { listSkills } from "./skills-manager.js";
import { evaluateSurvivalTier } from "./survival-tiers.js";
import { getCoinRunway } from "./coin-runway.js";
import { readComputeLog, summarizeComputeLog, readWalletBudget, keypairFromSecret } from "./x402-client.js";
import { readOnchainAnchors, readChainHead, isSolanaAnchorLiveEnabled } from "./anchor.js";
import { livingCanvasSnapshot, livingCanvasPng, ensureLivingCanvas } from "./living-canvas.js";
import { computeNextWakeDelay, readNextWakeRequest, clearNextWakeRequest, pacingModeForBalance } from "./wake-pacing.js";
import { createGithubStorage, pieceOffloadRecord } from "./github-storage.js";
import { runHousekeeping } from "./housekeeping.js";
import { setLowSpaceCleanup } from "./safe-fs.js";
import { ensurePersistentWorld, worldSummary } from "./persistent-world.js";
import { startAuth, exchangeCode, xStatus, publicXFeed, createAuthLink, consumeAuthLink, configureX } from "./x-client.js";
import crypto from "node:crypto";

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
  pacingMode: null,
  nextWakeMinutes: null,
  wakeReason: null,
  balanceUsd: null,
  volumeRegime: null,
};
function pacingRank(mode) { return mode === "ACTIVE" ? 2 : mode === "LIGHT_BREATHING" ? 1 : 0; }
let wakeTimer = null;
let wakeOwnerKey = null;

async function liveBalanceUsd() {
  if (!wakeOwnerKey) {
    try { wakeOwnerKey = keypairFromSecret(process.env.MIND_WALLET_PRIVATE_KEY).publicKey.toBase58(); } catch {}
  }
  if (wakeOwnerKey) {
    try {
      const b = await readWalletBudget({ owner: wakeOwnerKey, rpcUrl: process.env.SOLANA_RPC_URL || undefined });
      return Number(b.usdc || 0);
    } catch {}
  }
  return Number(schedule.balanceUsd ?? process.env.MIND_DEMO_USDC_BALANCE ?? 0);
}

// Recompute the next wake from live USDC balance, coin volume, and any set_next_wake request.
async function planNextWake({ consumeRequest = false } = {}) {
  const bal = await liveBalanceUsd();
  let regime = schedule.volumeRegime || "QUIET";
  try { regime = (await getCoinRunway({ usdcBalance: bal })).volumeRegime || regime; } catch {}
  const req = readNextWakeRequest(DATA_DIR);
  const plan = computeNextWakeDelay({ balanceUsd: bal, volumeRegime: regime, requestedMinutes: req ? req.minutes : null });
  if (consumeRequest && req) clearNextWakeRequest(DATA_DIR);
  schedule.pacingMode = plan.pacingMode;
  schedule.nextWakeMinutes = plan.nextWakeMinutes;
  schedule.wakeReason = plan.wakeReason + (plan.honoredRequest && req && req.reason ? " (" + req.reason + ")" : "");
  schedule.balanceUsd = plan.balanceUsd;
  schedule.volumeRegime = plan.volumeRegime;
  return plan;
}

function scheduleNextWake(plan) {
  if (wakeTimer) clearTimeout(wakeTimer);
  schedule.nextRunAt = new Date(Date.now() + plan.delayMs).toISOString();
  wakeTimer = setTimeout(onWakeTimer, plan.delayMs);
  wakeTimer.unref();
}

async function onWakeTimer() {
  wakeTimer = null;
  if (schedule.running) {
    // A session is still going; check back shortly after it ends.
    wakeTimer = setTimeout(onWakeTimer, 60000);
    wakeTimer.unref();
    return;
  }
  const started = runSession("scheduled, " + (schedule.pacingMode || "self-paced"));
  if (!started) {
    try { scheduleNextWake(await planNextWake()); } catch { scheduleNextWake({ delayMs: 5 * 60000 }); }
  }
}

let wakeImmediatelyAfterRun = false;

// Wake the Core right away (creator message or manual owner wake) instead of waiting out a sleep.
function triggerImmediateWake(reason) {
  try { clearNextWakeRequest(DATA_DIR); } catch {}
  if (wakeTimer) { clearTimeout(wakeTimer); wakeTimer = null; }
  const alreadyRunning = schedule.running;
  if (alreadyRunning) {
    wakeImmediatelyAfterRun = true;
  } else {
    schedule.nextRunAt = new Date(Date.now() + 3000).toISOString();
    schedule.wakeReason = "immediate wake (" + reason + ")";
    wakeTimer = setTimeout(onWakeTimer, 3000);
    wakeTimer.unref();
  }
  log("immediate wake requested (" + reason + ")" + (alreadyRunning ? ", session already running, will wake again right after it ends" : ", waking in 3s"));
  return { alreadyRunning };
}

async function afterSession() {
  if (wakeImmediatelyAfterRun) {
    wakeImmediatelyAfterRun = false;
    if (wakeTimer) { clearTimeout(wakeTimer); wakeTimer = null; }
    schedule.nextRunAt = new Date(Date.now() + 5000).toISOString();
    schedule.wakeReason = "immediate wake after current session";
    wakeTimer = setTimeout(onWakeTimer, 5000);
    wakeTimer.unref();
    log("creator message arrived during the session, next wake in 5s");
    return;
  }
  if (!schedule.enabled) return;
  try {
    const plan = await planNextWake({ consumeRequest: true });
    scheduleNextWake(plan);
    log("next wake in " + plan.nextWakeMinutes + " min (" + plan.pacingMode + ", $" + plan.balanceUsd.toFixed(2) + " USDC, volume " + plan.volumeRegime + ")");
  } catch (e) {
    log("next wake planning failed, retrying in 10 min", String(e && e.message || e));
    scheduleNextWake({ delayMs: 10 * 60000 });
  }
}

function schedulerView(paused) {
  return {
    enabled: schedule.enabled && !paused,
    paused,
    mode: "self-paced",
    intervalHours: schedule.nextWakeMinutes != null ? Number((schedule.nextWakeMinutes / 60).toFixed(3)) : schedule.intervalHours,
    legacyIntervalHours: schedule.intervalHours,
    running: schedule.running,
    lastRunAt: schedule.lastRunAt,
    nextRunAt: paused ? null : schedule.nextRunAt,
    pacingMode: schedule.pacingMode,
    nextWakeMinutes: schedule.nextWakeMinutes,
    wakeReason: schedule.wakeReason,
    pacingBalanceUsd: schedule.balanceUsd,
    volumeRegime: schedule.volumeRegime,
  };
}

function log(...a) { console.log("[mind-server]", ...a); }

function isAutonomousPaused() {
  const v = String(process.env.MIND_AUTONOMOUS_PAUSED || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function runSession(reason) {
  if (isAutonomousPaused()) { log("skip session (" + reason + "): MIND_AUTONOMOUS_PAUSED is active"); return false; }
  if (schedule.running) return false;
  const hasX402 = Boolean(process.env.MIND_WALLET_PRIVATE_KEY && process.env.X402_ALLOW_PAYMENTS === "1");
  if (!process.env.XAI_API_KEY && !hasX402) { log("skip session (" + reason + "): neither XAI_API_KEY nor x402 wallet configured"); return false; }
  schedule.running = true;
  schedule.lastRunAt = new Date().toISOString();
  schedule.runs++;
  // Pre-session cleanup: no session is running, so any headless Chrome/Blender/Xvfb still alive is
  // an orphan from an earlier session. Clear them and log the process table health.
  try { cleanupStrayProcesses({ log }); log("process snapshot", JSON.stringify(processSnapshot())); } catch {}
  log("starting autonomous session (" + reason + ")");
  const child = spawn(process.execPath, [path.join(ROOT, "src", "run-studio.js"), "--data", DATA_DIR], {
    cwd: ROOT,
    env: { ...process.env, MIND_DATA_DIR: DATA_DIR },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform === "linux",
  });
  const killChildTree = (sig) => { try { killGroup(child.pid, sig); } catch {} };
  let out = "";
  child.stdout.on("data", (d) => { out += d; if (out.length > 20000) out = out.slice(-20000); });
  child.stderr.on("data", (d) => process.stderr.write(d));
  // No session time limit by default (0 = unlimited). Set MIND_SESSION_TIMEOUT_MIN > 0 only if a limit is wanted.
  const timeoutMin = Number(process.env.MIND_SESSION_TIMEOUT_MIN || 0);
  const killer = timeoutMin > 0 ? setTimeout(() => { log("session timeout, stopping child"); killChildTree("SIGTERM"); }, timeoutMin * 60000) : null;
  // Stall watchdog: the child updates active-session.json on every turn and tool start.
  // If nothing changes for MIND_STALL_MINUTES (default 10), the session is hung: kill it,
  // mark the session ended (timeout), and let the next breather resume.
  const stallMs = Math.max(3, Number(process.env.MIND_STALL_MINUTES || 10)) * 60000;
  let killedByStall = false;
  const watchdog = setInterval(() => {
    try {
      const a = openStudioStore(DATA_DIR).activeSession();
      const last = a && a.updatedAt ? Date.parse(a.updatedAt) : NaN;
      const ref = Number.isFinite(last) ? Math.max(last, Date.parse(schedule.lastRunAt)) : Date.parse(schedule.lastRunAt);
      if (Date.now() - ref > stallMs) {
        killedByStall = true;
        log("stall watchdog: no session progress for " + Math.round((Date.now() - ref) / 60000) + " min, stopping child");
        killChildTree("SIGTERM");
        setTimeout(() => { killChildTree("SIGKILL"); }, 10000).unref();
      }
    } catch {}
  }, 30000);
  watchdog.unref();
  child.on("close", (code) => {
    // Session over: kill anything left in the session's process group (orphaned renderers etc).
    killChildTree("SIGKILL");
    try { cleanupStrayProcesses({ log }); } catch {}
    if (killer) clearTimeout(killer);
    clearInterval(watchdog);
    if (killedByStall) {
      try {
        const st = openStudioStore(DATA_DIR);
        const a = st.activeSession();
        if (a && a.running) {
          st.saveActiveSession({ running: false, finishedAt: new Date().toISOString(), currentStep: "Idle (timeout: stall watchdog stopped a hung session)", activeTool: null });
          if (a.sessionId) st.saveSession({ id: a.sessionId, running: false, finishedAt: new Date().toISOString(), stopReason: "timeout" });
        }
      } catch {}
    }
    schedule.running = false;
    afterSession();
    let parsed = null;
    try { parsed = JSON.parse(out); } catch {}
    schedule.lastResult = parsed
      ? { ok: parsed.ok, skipped: parsed.skipped, reason: parsed.reason, turns: parsed.turns, published: (parsed.published || []).length }
      : { ok: code === 0, exitCode: code };
    log("session finished", JSON.stringify(schedule.lastResult));
    if (!schedule.lastResult.skipped) {
      try {
        const pubCount = schedule.lastResult.published || 0;
        const turnCount = schedule.lastResult.turns || 0;
        openStudioStore(DATA_DIR).logActivity({
          action: "Session ended after " + turnCount + " turns" + (pubCount ? " (" + pubCount + " published)" : ""),
          tool: "scheduler", plugin: "Mind Runtime", status: schedule.lastResult.ok ? "done" : "error",
        });
      } catch {}
    }
  });
  return true;
}

function startScheduler() {
  const studio = openStudioStore(DATA_DIR);
  let staleInterrupted = false;
  try {
    const a = studio.activeSession();
    if (a && a.running) {
      staleInterrupted = true;
      studio.saveActiveSession({ running: false, finishedAt: new Date().toISOString(), currentStep: "Idle (interrupted by restart)", activeTool: null });
      log("cleared stale running session left by a previous process");
    }
  } catch {}
  const startupEnabled = process.env.MIND_STARTUP_RUN !== "0";
  const startupHasX402 = Boolean(process.env.MIND_WALLET_PRIVATE_KEY && process.env.X402_ALLOW_PAYMENTS === "1");
  if (isAutonomousPaused()) { log("autonomous sessions paused (MIND_AUTONOMOUS_PAUSED=true)"); }
  if (!isAutonomousPaused() && startupEnabled && (process.env.XAI_API_KEY || startupHasX402) && studio.pieces().length === 0) {
    setTimeout(() => runSession("startup, no creations yet"), 5000);
  }
  if (!schedule.enabled) { log("scheduler disabled (set MIND_SCHEDULE_ENABLED=1 to enable)"); return; }
  // Self-paced dynamic scheduler: the next wake is recomputed after every session from the
  // live USDC balance, coin volume, and any set_next_wake request from the Core.
  let unreadCreatorMessages = 0;
  try { unreadCreatorMessages = openOwnerNotes(DATA_DIR).ownerMessages({ unreadOnly: true, limit: 50 }).length; } catch {}
  if (unreadCreatorMessages > 0 && !isAutonomousPaused()) {
    scheduleNextWake({ delayMs: 10000 });
    log("unread creator messages at startup (" + unreadCreatorMessages + "), waking in 10s");
  } else
  if (staleInterrupted && !isAutonomousPaused()) {
    // The previous process died or was redeployed mid-session: resume shortly instead of waiting a full breather.
    scheduleNextWake({ delayMs: 20000 });
    log("previous session was interrupted, resuming in 20s");
  } else
  planNextWake().then((plan) => {
    scheduleNextWake(plan);
    log("self-paced scheduler enabled, first wake in " + plan.nextWakeMinutes + " min (" + plan.pacingMode + ")");
  }).catch(() => {
    scheduleNextWake({ delayMs: 10 * 60000 });
  });
  log("scheduler enabled, self-paced by balance and coin volume");

  // Dormant funding wake-up detector: checks wallet balance every 60s when dormant ($0)
  // so the Core wakes up within ~60s of receiving its first USDC funding instead of waiting 6h.
  if (startupHasX402) {
    let wakeOwner = null;
    try { wakeOwner = keypairFromSecret(process.env.MIND_WALLET_PRIVATE_KEY).publicKey.toBase58(); } catch {}
    if (wakeOwner) {
      let lastKnownUsdc = null;
      const pollMs = Math.max(15000, Number(process.env.MIND_FUNDING_POLL_MS || 60000));
      setInterval(async () => {
        if (schedule.running || isAutonomousPaused()) return;
        try {
          const b = await readWalletBudget({ owner: wakeOwner, rpcUrl: process.env.SOLANA_RPC_URL || undefined });
          const bal = Number(b.usdc || 0);
          const wasDormant = lastKnownUsdc != null && lastKnownUsdc <= 0.01;
          const prevBal = lastKnownUsdc;
          // Fee inflow lifted the Core out of light breathing or survival standby: resume right away.
          const liftedOut = prevBal != null && prevBal > 0.01 && pacingModeForBalance(prevBal) !== "ACTIVE" &&
            pacingRank(pacingModeForBalance(bal)) > pacingRank(pacingModeForBalance(prevBal));
          lastKnownUsdc = bal;
          if (wasDormant && bal > 0.01) {
            log("funding detected: $" + bal.toFixed(2) + " USDC, waking up immediately");
            try {
              openStudioStore(DATA_DIR).logActivity({
                action: "Funding detected ($" + bal.toFixed(2) + " USDC), waking up to build live",
                tool: "funding-watcher",
                plugin: "Solana x402",
                status: "done",
              });
            } catch {}
            runSession("funding detected ($" + bal.toFixed(2) + " USDC)");
          } else if (liftedOut && schedule.enabled) {
            log("fee inflow lifted balance from $" + prevBal.toFixed(2) + " to $" + bal.toFixed(2) + " USDC, resuming early");
            if (wakeTimer) { clearTimeout(wakeTimer); wakeTimer = null; }
            try { await planNextWake(); } catch {}
            runSession("fee inflow resumed pacing ($" + bal.toFixed(2) + " USDC)");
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


// ---------- GitHub offload fallback ----------
// When a file or piece payload was offloaded to the creations repo and is no longer on /data,
// fetch it server-side from GitHub and serve it on the same route with the same headers.
const creationsStorage = createGithubStorage({ dataDir: DATA_DIR, log: (msg) => console.log("[github-storage] " + msg) });
const remoteCache = new Map();
async function remoteBytes(key) {
  if (!creationsStorage.readable && !creationsStorage.enabled) return null;
  const hit = remoteCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.val;
  let val = null;
  try { val = await creationsStorage.fetchByKey(key); } catch { val = null; }
  if (val && val.buf.length < 2 * 1024 * 1024) {
    remoteCache.set(key, { at: Date.now(), val });
    if (remoteCache.size > 40) remoteCache.delete(remoteCache.keys().next().value);
  }
  return val;
}
function sendBuffer(res, buf, extra = {}, method = "GET") {
  res.writeHead(200, { ...BASE_HEADERS, "content-length": buf.length, ...extra });
  res.end(method === "HEAD" ? undefined : buf);
}
async function hydrateOffloadedPiece(piece) {
  if (!piece) return piece;
  const rec = pieceOffloadRecord(DATA_DIR, piece.id);
  if (!rec) return piece;
  const out = { ...piece };
  for (const [field, info] of Object.entries(rec)) {
    if (out[field]) continue;
    const got = await remoteBytes(info.key);
    if (!got) continue;
    out[field] = info.dataUriMime ? "data:" + info.dataUriMime + ";base64," + got.buf.toString("base64") : got.buf.toString("utf8");
  }
  return out;
}

const SKIP_PROJECT_DIRS = new Set(["node_modules", "__pycache__", ".git", ".cache", "venv", ".venv"]);
const BLOCKED_PROJECT_FILE = /(?:^|\/)(?:\.env|.*(?:secret|token|private[_-]?key|credentials).*\.(?:json|txt|env|pem|key))$/i;

function classifyProjectFile(ext) {
  if (ext === "html" || ext === "htm") return "html";
  if (["png", "jpg", "jpeg", "webp", "gif", "svg"].includes(ext)) return "image";
  if (["mp4", "webm"].includes(ext)) return "video";
  if (["mp3", "wav", "ogg", "mid"].includes(ext)) return "audio";
  if (["glb", "gltf", "stl", "obj", "rbxl", "rbxlx"].includes(ext)) return "model";
  if (["py", "js", "mjs", "ts", "css", "json", "glsl", "frag", "vert", "sh", "scad", "lua"].includes(ext)) return "code";
  if (["md", "txt", "csv", "log"].includes(ext)) return "text";
  return "other";
}

function listProjectFiles() {
  const dir = path.join(DATA_DIR, "studio", "projects");
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (d, rel) => {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const name = ent.name;
      if (name.startsWith(".")) continue;
      const r = rel ? rel + "/" + name : name;
      if (ent.isDirectory()) {
        if (SKIP_PROJECT_DIRS.has(name)) continue;
        walk(path.join(d, name), r);
      } else if (ent.isFile()) {
        if (BLOCKED_PROJECT_FILE.test(r)) continue;
        let st;
        try { st = statSync(path.join(d, name)); } catch { continue; }
        const ext = path.extname(name).slice(1).toLowerCase();
        const project = r.includes("/") ? r.split("/")[0] : "root";
        out.push({
          path: r,
          project,
          name,
          ext,
          kind: classifyProjectFile(ext),
          bytes: st.size,
          updatedAt: st.mtime.toISOString(),
          url: "/api/mind/studio/projects/file?path=" + encodeURIComponent(r),
          viewUrl: "/api/mind/studio/projects/view/" + r.split("/").map(encodeURIComponent).join("/"),
        });
      }
    }
  };
  walk(dir, "");
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out.slice(0, 200);
}


// ---------- latest live WIP visual ----------
// inspect_creation saves its headless captures as hidden .inspect-desktop.png / .inspect-mobile.png
// inside each project (and the persistent world). Those dotfiles are not listed in wipFiles and the
// projects/view route refuses dot segments, so the website never saw work-in-progress captures.
// This finds the newest capture, render, or WIP image and serves it from /api/mind/studio/wip-visual.
const WIP_IMAGE_RE = /\.(png|jpe?g|webp)$/i;
const WIP_SKIP_RE = /(test[_-]?pattern|debug|normal[_-]?map|roughness|albedo|metallic|ao[_-]?map|height[_-]?map|texture|vendor)/i;
let latestWipCache = { at: 0, file: null, meta: null };
function findLatestWipVisual() {
  if (Date.now() - latestWipCache.at < 3000) return latestWipCache;
  const roots = [];
  const projectsRoot = path.join(DATA_DIR, "studio", "projects");
  if (existsSync(projectsRoot)) roots.push({ dir: projectsRoot, prefix: "" });
  const worldRoot = path.join(DATA_DIR, "world");
  if (existsSync(worldRoot)) roots.push({ dir: worldRoot, prefix: "world" });
  const seen = new Set();
  let best = null;
  let bestMobile = null;
  let hasNonMobile = false;
  const consider = (full, rel, st) => {
    const name = path.basename(full);
    if (!WIP_IMAGE_RE.test(name)) return;
    const inspect = name.match(/^\.inspect-(desktop|mobile)\.png$/i);
    if (name.startsWith(".") && !inspect) return;
    if (!inspect && WIP_SKIP_RE.test(rel)) return;
    if (st.size < 1500) return;
    // Tiny inspection captures are almost always blank frames.
    if (inspect && st.size < 4096) return;
    const isMobile = !!(inspect && inspect[1].toLowerCase() === "mobile");
    if (!isMobile) hasNonMobile = true;
    const project = rel.split("/")[0] || "studio";
    const renderish = /(render|capture|shot|frame|preview|blender)/i.test(name);
    const kind = inspect ? "capture" : (renderish ? "render" : "wip-image");
    const label = inspect
      ? "live WIP capture of " + project + " (" + inspect[1].toLowerCase() + ")"
      : (renderish ? "render: " : "WIP image: ") + project + "/" + name;
    const cand = { file: full, mtime: st.mtimeMs, meta: { label, kind, at: st.mtime.toISOString(), project, path: rel, bytes: st.size } };
    // Prefer real captures/renders over plain asset images when they are within 10 minutes of each other.
    const score = (c) => c.mtime + (c.meta.kind === "wip-image" ? 0 : 10 * 60 * 1000);
    // Tall phone captures get cropped into blank strips in the landscape studio frame,
    // so they are only used when no desktop capture, render, or WIP image exists at all.
    if (isMobile) {
      if (!bestMobile || score(cand) > score(bestMobile)) bestMobile = cand;
      return;
    }
    if (!best || score(cand) > score(best)) best = cand;
  };
  const walk = (dir, rel, depth) => {
    if (depth > 5) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const name = ent.name;
      if (SKIP_PROJECT_DIRS.has(name)) continue;
      const full = path.join(dir, name);
      const r = rel ? rel + "/" + name : name;
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        if (name.startsWith(".")) continue;
        let real;
        try { real = fsRealpath(full); } catch { real = full; }
        if (seen.has(real)) continue;
        seen.add(real);
        walk(full, r, depth + 1);
      } else if (st.isFile()) {
        if (BLOCKED_PROJECT_FILE.test(r)) continue;
        consider(full, r, st);
      }
    }
  };
  for (const root of roots) {
    let real;
    try { real = fsRealpath(root.dir); } catch { real = root.dir; }
    if (seen.has(real)) continue;
    seen.add(real);
    walk(root.dir, root.prefix, 0);
  }
  if (!best && !hasNonMobile) best = bestMobile;
  latestWipCache = best
    ? { at: Date.now(), file: best.file, meta: { url: "/api/mind/studio/wip-visual?t=" + Math.round(best.mtime), ...best.meta } }
    : { at: Date.now(), file: null, meta: null };
  return latestWipCache;
}

// ---------- server ----------
mkdirSync(DATA_DIR, { recursive: true });
try { ensurePersistentWorld(DATA_DIR); } catch (err) { console.error("[world] " + String(err && err.message || err)); }
const studio = openStudioStore(DATA_DIR);
const store = openStore(DATA_DIR);

// Housekeeping: rotate big logs and clear rebuildable leftovers at startup and every 6 hours.
setLowSpaceCleanup((dir) => { try { runHousekeeping(DATA_DIR); } catch {} });
function safeHousekeeping(reason) {
  try {
    const r = runHousekeeping(DATA_DIR, {
      archiveRotated: creationsStorage.enabled ? (f) => creationsStorage.archiveRotatedLog(f) : null,
    });
    if (r.rotated.length || r.removed.length) console.log("[housekeeping] " + reason + ": rotated " + r.rotated.length + ", removed " + r.removed.length + " leftovers, freed " + r.freedBytes + " bytes");
  } catch (err) {
    console.error("[housekeeping] failed", String(err?.message || err));
  }
}
safeHousekeeping("startup");
setInterval(() => safeHousekeeping("periodic"), 6 * 60 * 60 * 1000).unref();


// ---------- slim studio feed ----------
// The studio list used to inline every piece's full HTML / base64 image and repeat the whole
// list again as creations (23 MB per page load). The list now carries metadata only; the
// full content of any piece is served on demand by /api/mind/studio/pieces/:id, and journal
// bodies by /api/mind/studio/journal/:id.
const capText = (t, n) => {
  t = String(t || "");
  if (t.length <= n) return t;
  return t.slice(0, n).replace(/\s+\S*$/, "") + "...";
};
const slimAnchor = (a) => (a && typeof a === "object" ? dropEmpty({ seq: a.seq, status: a.status, txSignature: a.txSignature }) : a);
const dropEmpty = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
const THREE_RE = /THREE\.|WebGLRenderer|three\.min\.js|three\.module/i;
function slimPiece(piece) {
  const { html, imageDataUri, mediaDataUri, modelDataUri, downloadDataUri, body, csp, sandbox, ...rest } = piece || {};
  const out = { ...rest };
  if (typeof out.summary === "string") out.summary = capText(out.summary, 400);
  if (typeof out.note === "string") out.note = capText(out.note, 400);
  if (out.onChainAnchor) out.onChainAnchor = slimAnchor(out.onChainAnchor);
  if (html) {
    out.hasHtml = true;
    out.usesThree = THREE_RE.test(String(html));
  }
  if (imageDataUri || mediaDataUri) out.hasImage = true;
  if (body) out.hasBody = true;
  out.viewUrl = out.viewUrl || ("/api/mind/studio/pieces/" + encodeURIComponent(out.id));
  out.artifactUrl = out.artifactUrl || out.viewUrl;
  return dropEmpty(out);
}
function slimStudioFeed(payload) {
  const out = { ...payload };
  delete out.creations; // exact duplicate of pieces
  out.pieces = (payload.pieces || []).map(slimPiece);
  out.pieceCount = out.pieces.length;
  if (out.featured && typeof out.featured === "object") out.featured = slimPiece(out.featured);
  if (Array.isArray(out.journal)) {
    out.journal = out.journal.map((j) => {
      const { body, author, ...rest } = j || {};
      return dropEmpty({
        ...rest,
        anchor: j && j.anchor ? slimAnchor(j.anchor) : undefined,
        excerpt: capText(String(body || "").replace(/[#*\x60]/g, ""), 220),
      });
    });
  }
  if (Array.isArray(out.activity)) out.activity = out.activity.map(({ resultPreview, argsPreview, provider, id, plugin, ...a }) => dropEmpty({
    ...a,
    // The 3D World panel used to scan argsPreview for world project names; keep that signal as a flag.
    worldRelated: /home-world|atrium|drift-home/i.test(String(argsPreview || "") + String(a.action || "")) ? true : undefined,
  }));
  // Proof lists only show the newest 60 rows, and anchorCount carries the real total.
  if (Array.isArray(out.anchors)) out.anchors = out.anchors.slice().sort((a, b) => (b.seq || 0) - (a.seq || 0)).slice(0, 60)
    .map((a) => dropEmpty({ seq: a.seq, kind: a.kind, id: a.id, title: a.title, status: a.status, txSignature: a.txSignature }));
  if (Array.isArray(out.skills)) out.skills = out.skills.map(({ preview, description, tags, repo, ...k }) => k);
  if (Array.isArray(out.upgrades)) out.upgrades = out.upgrades.map((u) => dropEmpty({ id: u.id, kind: u.kind, title: u.title, createdAt: u.createdAt, anchor: u.anchor ? dropEmpty({ seq: u.anchor.seq, txSignature: u.anchor.txSignature }) : u.anchor }));
  // projects/file and projects/view serve identical bytes, so url is dropped, and viewUrl is rebuilt from path by the page.
  if (Array.isArray(out.wipFiles)) out.wipFiles = out.wipFiles.map(({ url, name, viewUrl, ...f }) => f);
  // Payment rows only show the newest 60.
  if (Array.isArray(out.x402Payments)) out.x402Payments = out.x402Payments.slice(0, 60).map((p) => dropEmpty({ at: p.at, event: p.event, model: p.model, usdc: p.usdc, txSignature: p.txSignature }));
  if (Array.isArray(out.sessions)) out.sessions = out.sessions.map(({ summary, ...x }) => x);
  out.slim = true;
  return out;
}
function acceptsGzip(req) {
  return /\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""));
}

const server = http.createServer(async (req, res) => {
  const cors = corsHeaders(req);
  const sendJson = (obj, code = 200, extra = {}) => {
    const body = JSON.stringify(obj);
    res.writeHead(code, { ...BASE_HEADERS, ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  const sendStudioJson = (obj, code = 200) => {
    const body = Buffer.from(JSON.stringify(obj), "utf8");
    const headers = { ...BASE_HEADERS, ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Accept-Encoding" };
    if (acceptsGzip(req) && body.length > 512) {
      const gz = zlib.gzipSync(body, { level: 9 });
      res.writeHead(code, { ...headers, "content-encoding": "gzip", "content-length": gz.length });
      return res.end(req.method === "HEAD" ? undefined : gz);
    }
    res.writeHead(code, { ...headers, "content-length": body.length });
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
        scheduler: { ...schedulerView(isAutonomousPaused()), runs: schedule.runs },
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
      const runway = await getCoinRunway({ usdcBalance: cachedUsdc });
      const skills = listSkills({ dataDir: DATA_DIR });
      const anchors = readOnchainAnchors(DATA_DIR, 100);
      const chainHead = readChainHead(DATA_DIR);
      const paused = isAutonomousPaused();
      const wipFiles = listProjectFiles();
      const normalizedPieces = (snap.pieces || []).map((piece) => ({
        ...piece,
        viewUrl: piece.viewUrl || ("/api/mind/studio/pieces/" + encodeURIComponent(piece.id)),
        artifactUrl: piece.artifactUrl || piece.viewUrl || ("/api/mind/studio/pieces/" + encodeURIComponent(piece.id)),
      }));
      let persistentWorld = null;
      try { ensurePersistentWorld(DATA_DIR); persistentWorld = worldSummary(DATA_DIR); } catch { persistentWorld = null; }
      const fullPayload = {
        ...snap,
        world: {
          ...(snap.world || {}),
          // Persistent /world studio slot: the 3D world tab loads url when the Core has written index.html.
          persistent: persistentWorld,
          url: persistentWorld && persistentWorld.url ? persistentWorld.url : null,
          pagesUrl: persistentWorld && persistentWorld.pagesUrl ? persistentWorld.pagesUrl : null,
        },
        pieces: normalizedPieces,
        creations: normalizedPieces,
        artifacts: listArtifacts(),
        wipFiles,
        latestWipVisual: (() => { try { return findLatestWipVisual().meta; } catch { return null; } })(),
        sessions: snap.sessions || [],
        budget: budgetSummary(),
        wallet: liveWallet || journalWallet(),
        skills,
        anchors,
        anchorCount: Math.max(anchors.length, Number(chainHead.seq || 0)),
        chainHead,
        solanaAnchorLive: isSolanaAnchorLiveEnabled(),
        survival,
        runway,
        coinMarket: runway.market,
        paused,
        reviews: snap.reviews || [],
        x402Payments,
        computeSummary,
        totalUsdcSpent: computeSummary.totalUsdcSpent,
        liveUsdcBalance: cachedUsdc,
        activeSession: snap.activeSession || null,
        liveStatus: paused
          ? "PAUSED"
          : (schedule.running || (snap.activeSession && snap.activeSession.running))
            ? "BUILDING LIVE"
            : (cachedUsdc > 0.01 ? "AWAKE" : "WAITING FOR FUNDING"),
        billingMode: process.env.MIND_BILLING_MODE || (process.env.MIND_WALLET_PRIVATE_KEY && process.env.X402_ALLOW_PAYMENTS === "1" ? "x402" : "xai"),
        scheduler: schedulerView(paused),
      };
      // ?full=1 keeps the old inline payload for debugging; default is the slim list.
      const studioPayload = u.searchParams.get("full") === "1" ? fullPayload : slimStudioFeed(fullPayload);
      return sendStudioJson(studioPayload);
    }

    const journalMatch = p.match(/^\/api\/mind\/studio\/journal\/([A-Za-z0-9_.-]+)$/);
    if (journalMatch && (m === "GET" || m === "HEAD")) {
      const entry = studio.journal().find((j) => String(j.id) === journalMatch[1]);
      if (!entry) return notFound();
      const txt = Buffer.from(String(entry.body || ""), "utf8");
      res.writeHead(200, { ...BASE_HEADERS, ...cors, "content-type": "text/plain; charset=utf-8", "content-length": txt.length, "cache-control": "public, max-age=60" });
      return res.end(m === "HEAD" ? undefined : txt);
    }

    // ---- X (@SINGULARITYC0RE) connection and public feed ----
    const goMatch = p.match(/^\/api\/mind\/x\/go\/([A-Za-z0-9_-]{16,64})$/);
    if (goMatch && (m === "GET" || m === "HEAD")) {
      const out = consumeAuthLink(DATA_DIR, goMatch[1]);
      if (!out.ok) {
        res.writeHead(out.status || 400, { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        return res.end(out.error || "Authorize link failed");
      }
      res.writeHead(302, { ...BASE_HEADERS, location: out.url, "cache-control": "no-store", "referrer-policy": "no-referrer" });
      return res.end();
    }

    if (p === "/api/mind/x-posts" && (m === "GET" || m === "HEAD")) {
      return sendJson(publicXFeed(DATA_DIR));
    }

    if (p.startsWith("/api/mind/x/") && (m === "GET" || m === "HEAD" || m === "POST")) {
      // Owner check: Authorization bearer, x-owner-token header, or ?token= for a 1-tap Safari link.
      let auth = verifyOwnerToken(req, process.env.MIND_OWNER_TOKEN);
      const qTok = String(u.searchParams.get("token") || "").trim();
      if (!auth.ok && qTok && process.env.MIND_OWNER_TOKEN) {
        const a = Buffer.from(qTok, "utf8"), b = Buffer.from(String(process.env.MIND_OWNER_TOKEN).trim(), "utf8");
        auth = a.length === b.length && crypto.timingSafeEqual(a, b) ? { ok: true, status: 200 } : { ok: false, status: 401, error: "invalid owner token" };
      }
      if (!auth.ok) return sendJson({ error: auth.error }, auth.status);

      if (p === "/api/mind/x/auth-start" && (m === "GET" || m === "HEAD")) {
        const started = startAuth(DATA_DIR);
        if (!started.ok) return sendJson({ error: started.error }, started.status || 500);
        res.writeHead(302, { ...BASE_HEADERS, location: started.url, "cache-control": "no-store", "referrer-policy": "no-referrer" });
        return res.end();
      }

      if (p === "/api/mind/x/auth-link" && m === "POST") {
        const out = createAuthLink(DATA_DIR);
        if (!out.ok) return sendJson({ error: out.error }, out.status || 500);
        return sendJson({ ok: true, url: out.url, expiresAt: out.expiresAt });
      }

      if (p === "/api/mind/x/configure" && m === "POST") {
        const chunks = [];
        let total = 0;
        for await (const ch of req) {
          total += ch.length;
          if (total > 16384) return sendJson({ error: "payload too large" }, 413);
          chunks.push(ch);
        }
        let parsed = {};
        try { parsed = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}; }
        catch { return sendJson({ error: "invalid json" }, 400); }
        const out = configureX(DATA_DIR, parsed);
        if (!out.ok) return sendJson({ error: out.error }, out.status || 400);
        return sendJson(out);
      }

      if (p === "/api/mind/x/status" && (m === "GET" || m === "HEAD")) {
        return sendJson(xStatus(DATA_DIR));
      }

      if (p === "/api/mind/x/auth-exchange" && m === "POST") {
        const chunks = [];
        let total = 0;
        for await (const ch of req) {
          total += ch.length;
          if (total > 16384) return sendJson({ error: "payload too large" }, 413);
          chunks.push(ch);
        }
        let parsed = {};
        const rawBody = Buffer.concat(chunks).toString("utf8").trim();
        if (rawBody) {
          try { parsed = JSON.parse(rawBody); }
          catch { parsed = rawBody.includes("://") ? { url: rawBody } : {}; }
        }
        if (!parsed || typeof parsed !== "object") parsed = {};
        if (!parsed.code && !parsed.url && u.searchParams.get("code")) parsed = { code: u.searchParams.get("code"), state: u.searchParams.get("state") };
        try {
          const out = await exchangeCode(DATA_DIR, parsed);
          if (!out.ok) return sendJson({ error: out.error }, out.status || 400);
          return sendJson(out);
        } catch (err) {
          return sendJson({ error: "exchange failed: " + String(err?.message || err).slice(0, 200) }, 502);
        }
      }
      return sendJson({ error: "not found" }, 404);
    }

    if (p === "/api/mind/owner-notes" && (m === "GET" || m === "HEAD")) {
      const auth = verifyOwnerToken(req, process.env.MIND_OWNER_TOKEN);
      if (!auth.ok) return sendJson({ error: auth.error }, auth.status);
      const statusFilter = u.searchParams.get("status") || undefined;
      const notes = openOwnerNotes(DATA_DIR).list({ status: statusFilter });
      return sendJson({ ok: true, count: notes.length, notes });
    }

    if (p === "/api/mind/wake" && m === "POST") {
      const auth = verifyOwnerToken(req, process.env.MIND_OWNER_TOKEN);
      if (!auth.ok) return sendJson({ error: auth.error }, auth.status);
      const wake = triggerImmediateWake("manual-owner-wake");
      return sendJson({ ok: true, waking: true, alreadyRunning: wake.alreadyRunning });
    }

    if ((p === "/api/mind/owner-messages" || p === "/api/mind/owner-notes/reply") && (m === "GET" || m === "POST")) {
      const auth = verifyOwnerToken(req, process.env.MIND_OWNER_TOKEN);
      if (!auth.ok) return sendJson({ error: auth.error }, auth.status);
      const inbox = openOwnerNotes(DATA_DIR);
      if (m === "GET") {
        const messages = inbox.ownerMessages({ limit: 50 });
        return sendJson({ ok: true, count: messages.length, messages });
      }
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
      const saved = inbox.addOwnerMessage({ body: parsed.message ?? parsed.body, title: parsed.title });
      if (!saved.ok) return sendJson({ error: saved.error }, 400);
      const wake = triggerImmediateWake("owner-message");
      return sendJson({ ok: true, message: saved.message, waking: true, alreadyRunning: wake.alreadyRunning });
    }

    if (p === "/api/mind/admin/delete" && m === "POST") {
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
      const ids = (v) => new Set((Array.isArray(v) ? v : []).map((x) => String(x)));
      const pieceIds = ids(parsed.pieceIds);
      const journalIds = ids(parsed.journalIds);
      const studioDir = path.join(DATA_DIR, "studio");
      const removeIds = (file, wanted) => {
        const f = path.join(studioDir, file);
        if (!wanted.size || !existsSync(f)) return [];
        const list = JSON.parse(readFileSync(f, "utf8"));
        if (!Array.isArray(list)) return [];
        const removed = list.filter((x) => x && wanted.has(String(x.id))).map((x) => String(x.id));
        if (!removed.length) return [];
        const kept = list.filter((x) => !(x && wanted.has(String(x.id))));
        const tmp = f + ".tmp-" + process.pid;
        writeFileSync(tmp, JSON.stringify(kept, null, 2));
        renameSync(tmp, f);
        return removed;
      };
      const removedPieces = removeIds("pieces.json", pieceIds);
      const removedJournals = removeIds("journal.json", journalIds);
      return sendJson({ ok: true, removedPieces, removedJournals });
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

    if (p === "/api/mind/canvas" && (m === "GET" || m === "HEAD")) {
      try {
        return sendJson(await livingCanvasSnapshot(DATA_DIR), 200, { "access-control-allow-origin": "*" });
      } catch (e) {
        return sendJson({ ok: false, error: "living canvas unavailable" }, 500, { "access-control-allow-origin": "*" });
      }
    }

    if (p === "/api/mind/canvas.png" && (m === "GET" || m === "HEAD")) {
      try {
        const png = await livingCanvasPng(DATA_DIR);
        res.writeHead(200, { ...BASE_HEADERS, "content-type": "image/png", "content-length": png.length, "cache-control": "no-store", "access-control-allow-origin": "*" });
        return res.end(m === "HEAD" ? undefined : png);
      } catch (e) {
        return notFound();
      }
    }

    if (p === "/api/mind/studio/wip-visual" && (m === "GET" || m === "HEAD")) {
      let hit = null;
      try { hit = findLatestWipVisual(); } catch { hit = null; }
      if (!hit || !hit.file || !existsSync(hit.file)) return notFound();
      const ext = path.extname(hit.file).slice(1).toLowerCase();
      return sendFile(res, hit.file, { ...cors, "content-type": TYPES[ext] || "image/png", "cache-control": "no-cache" }, m);
    }

    if (p === "/api/mind/studio/projects" && (m === "GET" || m === "HEAD")) {
      const files = listProjectFiles();
      return sendJson({ ok: true, count: files.length, files });
    }

    if (p.startsWith("/api/mind/studio/projects/view/") && (m === "GET" || m === "HEAD")) {
      let rel;
      try {
        rel = p.slice("/api/mind/studio/projects/view/".length).split("/").map((seg) => decodeURIComponent(seg)).join("/").replace(/^\/+/, "");
      } catch {
        return notFound();
      }
      if (!rel || rel.includes("..") || rel.includes("\0") || BLOCKED_PROJECT_FILE.test(rel)) return notFound();
      const parts = rel.split("/").filter(Boolean);
      if (!parts.length || parts.some((seg) => seg.startsWith(".") || SKIP_PROJECT_DIRS.has(seg))) return notFound();
      const base = path.resolve(DATA_DIR, "studio", "projects");
      let full = safeJoin(base, parts.join("/"));
      if (full && !existsSync(full)) {
        const relKey = parts.join("/");
        let remote = await remoteBytes("projects/" + relKey);
        let remoteName = relKey;
        if (!remote) { remote = await remoteBytes("projects/" + relKey + "/index.html"); remoteName = relKey + "/index.html"; }
        if (remote) {
          const ext = path.extname(remoteName).slice(1).toLowerCase();
          const isHtml = ext === "html" || ext === "htm";
          const remoteHeaders = {
            ...cors,
            "content-type": isHtml ? "text/html; charset=utf-8" : (TYPES[ext] || "application/octet-stream"),
            "cache-control": "no-cache",
          };
          if (isHtml) remoteHeaders["content-security-policy"] = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline' data:; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https:; worker-src 'self' blob:; frame-ancestors 'self' https://singularityonsol.com https://www.singularityonsol.com https://singularity-site-production.up.railway.app";
          return sendBuffer(res, remote.buf, remoteHeaders, m);
        }
      }
      if (!full || !existsSync(full)) return notFound();
      if (statSync(full).isDirectory()) {
        full = path.join(full, "index.html");
        if (!existsSync(full) || !statSync(full).isFile()) return notFound();
      } else if (!statSync(full).isFile()) {
        return notFound();
      }
      const ext = path.extname(full).slice(1).toLowerCase();
      const isHtml = ext === "html" || ext === "htm";
      const headers = {
        ...cors,
        "content-type": isHtml ? "text/html; charset=utf-8" : (TYPES[ext] || "application/octet-stream"),
        "cache-control": "no-cache",
      };
      if (isHtml) {
        headers["content-security-policy"] = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline' data:; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https:; worker-src 'self' blob:; frame-ancestors 'self' https://singularityonsol.com https://www.singularityonsol.com https://singularity-site-production.up.railway.app";
      }
      if (isHtml || ext === "js" || ext === "mjs") {
        // Serve project HTML/JS with the rejecting __noFetch stub repaired so local .glb/texture loads work.
        const raw = readFileSync(full, "utf8");
        const fixed = repairNoFetchStub(raw);
        if (fixed !== raw) {
          const buf = Buffer.from(fixed, "utf8");
          res.writeHead(200, { ...BASE_HEADERS, ...headers, "content-length": buf.length });
          return res.end(m === "HEAD" ? undefined : buf);
        }
      }
      return sendFile(res, full, headers, m);
    }

    if (p === "/api/mind/studio/projects/file" && (m === "GET" || m === "HEAD")) {
      const rel = String(u.searchParams.get("path") || "").replace(/^\/+/, "");
      if (!rel || rel.includes("..") || rel.includes("\0") || BLOCKED_PROJECT_FILE.test(rel)) return notFound();
      const parts = rel.split("/");
      if (parts.some((seg) => seg.startsWith(".") || SKIP_PROJECT_DIRS.has(seg))) return notFound();
      const base = path.resolve(DATA_DIR, "studio", "projects");
      const full = safeJoin(base, rel);
      if (full && (!existsSync(full) || !statSync(full).isFile())) {
        const remote = await remoteBytes("projects/" + rel);
        if (remote) {
          const ext = path.extname(rel).slice(1).toLowerCase();
          const isHtml = ext === "html" || ext === "htm";
          return sendBuffer(res, remote.buf, {
            ...cors,
            "content-type": isHtml ? "text/html; charset=utf-8" : (TYPES[ext] || "text/plain; charset=utf-8"),
            "content-security-policy": isHtml
              ? "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; sandbox allow-scripts; frame-ancestors 'self' https://singularityonsol.com https://www.singularityonsol.com https://singularity-site-production.up.railway.app"
              : "default-src 'none'; sandbox; frame-ancestors 'self' https://singularityonsol.com https://www.singularityonsol.com https://singularity-site-production.up.railway.app",
            "cache-control": "no-cache",
          }, m);
        }
      }
      if (!full || !existsSync(full) || !statSync(full).isFile()) return notFound();
      const ext = path.extname(full).slice(1).toLowerCase();
      const isHtml = ext === "html" || ext === "htm";
      return sendFile(res, full, {
        ...cors,
        "content-type": isHtml ? "text/html; charset=utf-8" : (TYPES[ext] || "text/plain; charset=utf-8"),
        "content-security-policy": isHtml
          ? "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; sandbox allow-scripts; frame-ancestors 'self' https://singularityonsol.com https://www.singularityonsol.com https://singularity-site-production.up.railway.app"
          : "default-src 'none'; sandbox; frame-ancestors 'self' https://singularityonsol.com https://www.singularityonsol.com https://singularity-site-production.up.railway.app",
        "cache-control": "no-cache",
      }, m);
    }

    const pieceMatch = p.match(/^\/api\/mind\/studio\/pieces\/([A-Za-z0-9_.-]+)$/);
    if (pieceMatch && (m === "GET" || m === "HEAD")) {
      const piece = await hydrateOffloadedPiece(studio.getPiece(pieceMatch[1]));
      if (!piece) return notFound();
      const frameCsp = "frame-ancestors 'self' https://singularityonsol.com https://www.singularityonsol.com https://singularity-site-production.up.railway.app";
      if (piece.html) {
        const buf = Buffer.from(String(piece.html), "utf8");
        res.writeHead(200, {
          ...BASE_HEADERS, ...cors,
          "content-type": "text/html; charset=utf-8",
          "content-length": buf.length,
          "content-security-policy": "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; sandbox allow-scripts; " + frameCsp,
          "cache-control": "public, max-age=60",
        });
        return res.end(m === "HEAD" ? undefined : buf);
      }
      const dataUri = piece.imageDataUri || piece.mediaDataUri || piece.modelDataUri || piece.downloadDataUri || "";
      const dm = String(dataUri).match(/^data:([^;]+);base64,(.+)$/);
      if (dm) {
        const buf = Buffer.from(dm[2], "base64");
        res.writeHead(200, {
          ...BASE_HEADERS, ...cors,
          "content-type": dm[1],
          "content-length": buf.length,
          "content-security-policy": "default-src 'none'; sandbox; " + frameCsp,
          "cache-control": "public, max-age=60",
        });
        return res.end(m === "HEAD" ? undefined : buf);
      }
      const txt = Buffer.from(String(piece.body || piece.note || piece.summary || ""), "utf8");
      res.writeHead(200, {
        ...BASE_HEADERS, ...cors,
        "content-type": "text/plain; charset=utf-8",
        "content-length": txt.length,
        "cache-control": "public, max-age=60",
      });
      return res.end(m === "HEAD" ? undefined : txt);
    }

    const artMatch = p.match(/^\/api\/mind\/studio\/artifacts\/(.+)$/);
    if (artMatch && (m === "GET" || m === "HEAD")) {
      const base = path.resolve(DATA_DIR, "studio", "artifacts");
      const full = safeJoin(base, artMatch[1]);
      if (full && (!existsSync(full) || !statSync(full).isFile()) && !path.basename(full).startsWith(".")) {
        const remote = await remoteBytes("artifacts/" + decodeURIComponent(artMatch[1]));
        if (remote) {
          const ext = path.extname(artMatch[1]).slice(1).toLowerCase();
          return sendBuffer(res, remote.buf, { ...cors, "content-type": TYPES[ext] || "application/octet-stream", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "public, max-age=60" }, m);
        }
      }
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
      if (!existsSync(f)) {
        const remote = await remoteBytes("previews/" + prevMatch[1]);
        if (!remote) return notFound();
        const ext = path.extname(prevMatch[1]).slice(1).toLowerCase();
        return sendBuffer(res, remote.buf, { ...cors, "content-type": TYPES[ext] || remote.contentType || "application/octet-stream", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "public, max-age=60" }, m);
      }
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
  try { log("process snapshot at startup", JSON.stringify(processSnapshot())); } catch {}
  log("listening on " + HOST + ":" + PORT + " data=" + DATA_DIR);
  startScheduler();
});

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
