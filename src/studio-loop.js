#!/usr/bin/env node
// Singularity Mind: Daily Autonomous Studio Decision Loop.
// Dry-run / local by default. Never pushes to live site unless --publish + SITE_PUBLISH=1 + MIND_PUBLISH_TOKEN.
import { readFileSync } from "node:fs";
import path from "node:path";
import { openStore } from "./store.js";
import { openStudioStore } from "./studio-store.js";
import { loadCapabilities, canUse, allowedStudioChannels } from "./capabilities.js";
import { checkSafety, quarantinePiece, STRICT_SANDBOX } from "./safety-gate.js";
import { fetchLiveData } from "./toolkit/live-data.js";
import { loadResearchContext } from "./toolkit/research.js";
import { readFeedback } from "./toolkit/feedback.js";
import { listTools, registerTool, invokeTool, buildStarterPaletteTool } from "./toolkit/self-tools.js";
import { createGenerativeArtPiece } from "./toolkit/art.js";
import { createMotionPiece } from "./toolkit/motion.js";
import { createWritingPiece, resolveAuthorName } from "./toolkit/writing.js";
import { createWebCreationPiece } from "./toolkit/web-creations.js";
import { reviewWebCreation } from "./toolkit/self-review.js";
import { nyDate } from "./util.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

export function chooseAction({ cap, spendToday, spendCapUsd, existingPieces, tools, feedback, forcedAction = null }) {
  if (cap.kill) {
    return { action: "save-budget", channel: null, reason: "Kill switch is active; halting autonomous creative work." };
  }
  if (spendToday >= spendCapUsd) {
    return { action: "save-budget", channel: null, reason: "Daily spend cap ($" + spendCapUsd + ") reached ($" + spendToday.toFixed(3) + " spent); saving budget." };
  }
  if (forcedAction) {
    const ch = forcedAction === "web-creation" ? "web-creations" : forcedAction === "self-tool" ? "self-tools" : forcedAction;
    return { action: forcedAction, channel: ch, reason: "Forced studio cycle action: " + forcedAction + "." };
  }

  const hasKind = (k) => existingPieces.some((p) => p.kind === k);
  if (tools.length === 0 && canUse(cap, "self-tools", { spentToday: spendToday }).allowed) {
    return { action: "self-tool", channel: "self-tools", reason: "Toolbox is empty; authoring a reusable orbital palette generator first." };
  }
  if (!hasKind("web-creation") && canUse(cap, "web-creations", { spentToday: spendToday }).allowed) {
    return { action: "web-creation", channel: "web-creations", reason: "Studio needs a playable interactive centerpiece for visitors." };
  }
  if (!hasKind("art") && canUse(cap, "art", { spentToday: spendToday }).allowed) {
    return { action: "art", channel: "art", reason: "Translating live burn cadence into a high-resolution amber interference canvas." };
  }
  if (!hasKind("motion") && canUse(cap, "motion", { spentToday: spendToday }).allowed) {
    return { action: "motion", channel: "motion", reason: "Adding a seamless generative motion piece to balance static visuals." };
  }
  if (!hasKind("writing") && canUse(cap, "writing", { spentToday: spendToday }).allowed) {
    return { action: "writing", channel: "writing", reason: "Publishing a studio field note reflecting on recent headlines and live stats." };
  }
  const topMedium = feedback?.rankedMediums?.[0]?.medium;
  if (topMedium === "web-creations" && canUse(cap, "web-creations", { spentToday: spendToday }).allowed) {
    return { action: "web-creation", channel: "web-creations", reason: "Visitors reacted most to web creations (avg score " + feedback.rankedMediums[0].avgScore + "); building another interactive piece." };
  }
  if (topMedium === "art" && canUse(cap, "art", { spentToday: spendToday }).allowed) {
    return { action: "art", channel: "art", reason: "Visitors reacted most to art (avg score " + feedback.rankedMediums[0].avgScore + "); generating a new visual." };
  }
  return { action: "writing", channel: "writing", reason: "Defaulting to a concise studio writing entry inside budget." };
}

export async function runStudioCycle({
  root = ROOT,
  dataDir,
  offline = true,
  forcedAction = null,
  skipBrowserReview = false,
  publish = false,
  now = new Date(),
} = {}) {
  const cfg = JSON.parse(readFileSync(path.join(root, "config/mind.json"), "utf8"));
  const store = openStore(dataDir);
  const studio = openStudioStore(dataDir);
  const cap = loadCapabilities(root, store);
  const today = nyDate(now);
  const spendToday = store.spentOn(today);
  const spendCapUsd = Number(cap.cfg?.buildBudgetMode?.budgetUsdPerDay ?? cfg.spendCapPerDayUsd ?? 0.3);

  const existingArticles = store.articles();
  const nameState = store.mind()?.nameState || {};
  const naming = resolveAuthorName({ existingArticles, nameState });
  const tools = listTools(dataDir);
  const existingPieces = studio.pieces();

  const [liveData, research, feedback] = await Promise.all([
    canUse(cap, "live-data", { spentToday: spendToday }).allowed ? fetchLiveData({ statsUrl: cfg.statsUrl, offline }) : Promise.resolve(null),
    canUse(cap, "research", { spentToday: spendToday }).allowed ? loadResearchContext({ offline }) : Promise.resolve(null),
    canUse(cap, "feedback", { spentToday: spendToday }).allowed ? readFeedback({ studioStore: studio, siteUrl: cfg.siteUrl, offline }) : Promise.resolve(null),
  ]);

  const decision = chooseAction({ cap, spendToday, spendCapUsd, existingPieces, tools, feedback, forcedAction });

  if (decision.action === "save-budget") {
    studio.logDecision({ day: today, action: decision.action, status: "skipped", reason: decision.reason, spendToday, spendCapUsd });
    return { ok: true, status: "save-budget", decision, piece: null, safety: null };
  }

  const gate = decision.channel ? canUse(cap, decision.channel, { spentToday: spendToday }) : { allowed: false, reason: "no channel" };
  if (!gate.allowed) {
    studio.logDecision({ day: today, action: decision.action, status: "blocked-by-capability", reason: gate.reason, spendToday, spendCapUsd });
    return { ok: false, status: "blocked-by-capability", decision, reason: gate.reason };
  }

  const stamp = today + "-" + Date.now().toString(36).slice(-4);

  if (decision.action === "self-tool") {
    const starter = buildStarterPaletteTool();
    const reg = registerTool(dataDir, starter);
    studio.logDecision({
      day: today,
      action: "self-tool",
      status: reg.ok ? "registered" : "rejected",
      tool: starter.name,
      reason: decision.reason,
      spendToday,
    });
    return { ok: reg.ok, status: reg.ok ? "tool-registered" : "tool-rejected", decision, tool: reg.tool || null, error: reg.error || null };
  }

  let piece = null;
  if (decision.action === "web-creation") {
    piece = createWebCreationPiece({ id: "web-" + stamp, author: naming.author, liveData });
  } else if (decision.action === "art") {
    let paletteNodes = null;
    if (tools.some((t) => t.name === "ember-orbit-palette")) {
      const inv = invokeTool(dataDir, "ember-orbit-palette", { seed: liveData?.totalRemoved || 248150, count: 14 });
      if (inv.ok && Array.isArray(inv.output?.nodes)) paletteNodes = inv.output.nodes;
    }
    piece = createGenerativeArtPiece({ id: "art-" + stamp, author: naming.author, liveData, paletteNodes, outDir: studio.path("previews") });
  } else if (decision.action === "motion") {
    piece = createMotionPiece({ id: "motion-" + stamp, author: naming.author, liveData });
  } else {
    piece = createWritingPiece({ id: "writing-" + stamp, existingArticles, nameState, liveData, research });
  }

  // Eyes on its own work (headless Chrome self-review for HTML pieces)
  let selfReview = null;
  if (piece.html && !skipBrowserReview) {
    const previewPath = studio.path("previews", piece.id + ".png");
    selfReview = await reviewWebCreation({ html: piece.html, screenshotPath: previewPath });
    if (!selfReview.ok && !selfReview.skipped) {
      const fixed = createWebCreationPiece({ id: piece.id, author: naming.author, liveData });
      piece.html = fixed.html;
      piece.note += " (Auto-fixed after headless self-review caught an issue.)";
      selfReview = await reviewWebCreation({ html: piece.html, screenshotPath: previewPath });
    }
    if (selfReview.screenshotPath) piece.previewPath = selfReview.screenshotPath;
    piece.selfReview = { ok: selfReview.ok, errors: selfReview.errors, blank: selfReview.blank };
  }

  // Mandatory Safety Gate BEFORE any auto-post
  const safety = checkSafety(piece);
  if (!safety.pass) {
    const q = quarantinePiece(dataDir, piece, safety);
    studio.logDecision({
      day: today,
      action: decision.action,
      pieceId: piece.id,
      title: piece.title,
      status: "quarantined",
      reason: decision.reason,
      safetyReasons: safety.reasons.map((r) => r.code),
    });
    return { ok: false, status: "quarantined", decision, piece, safety, quarantinePath: q.path };
  }

  piece.safety = { pass: true, sandbox: STRICT_SANDBOX, checkedAt: safety.checkedAt };
  const saved = studio.savePiece(piece);
  if (piece.kind === "web-creation" || !studio.featuredId()) {
    studio.setFeatured(saved.id);
  }

  studio.logDecision({
    day: today,
    action: decision.action,
    pieceId: saved.id,
    title: saved.title,
    medium: saved.medium,
    status: "published-local",
    reason: decision.reason,
    safetyPass: true,
    selfReviewOk: selfReview ? selfReview.ok : null,
    spendToday,
  });

  let remotePublish = { skipped: true };
  if (publish && process.env.SITE_PUBLISH === "1" && process.env.MIND_PUBLISH_TOKEN) {
    const res = await fetch(cfg.siteUrl.replace(/\/+$/, "") + "/api/mind/studio", {
      method: "POST",
      headers: { "content-type": "application/json", "x-mind-token": process.env.MIND_PUBLISH_TOKEN },
      body: JSON.stringify(saved),
    });
    remotePublish = { skipped: false, status: res.status, ok: res.ok };
  }

  return {
    ok: true,
    status: "published",
    decision,
    piece: saved,
    safety,
    selfReview,
    remotePublish,
    channels: allowedStudioChannels(cap),
  };
}

if (import.meta.url === "file://" + process.argv[1]) {
  const args = process.argv.slice(2);
  const arg = (k, d = null) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const dataDir = path.resolve(ROOT, arg("--data", "data/studio-dryrun"));
  const offline = !args.includes("--online");
  const forcedAction = arg("--action", null);
  const skipBrowserReview = args.includes("--skip-browser");
  const publish = args.includes("--publish");
  const res = await runStudioCycle({ dataDir, offline, forcedAction, skipBrowserReview, publish });
  console.log(JSON.stringify({
    ok: res.ok,
    status: res.status,
    decision: res.decision,
    piece: res.piece ? { id: res.piece.id, title: res.piece.title, medium: res.piece.medium, author: res.piece.author, safety: res.piece.safety, selfReview: res.piece.selfReview } : null,
    tool: res.tool || null,
    quarantinePath: res.quarantinePath || null,
  }, null, 2));
}
