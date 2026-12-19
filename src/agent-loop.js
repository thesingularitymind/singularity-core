// Real Autonomous Grok Tool-Calling Studio Agent for the Singularity Mind.
// Grounded, anti-slop autonomous creative and engineering loop with 14 wired plugins,
// vision self-review, persistent recursive self-improvement, strict zero-data-collection safety,
// Solana SHA-256 anchoring, and real USD budget caps.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadCapabilities } from "./capabilities.js";
import { openStudioStore } from "./studio-store.js";
import { openStore } from "./store.js";
import { openBudgetLedger, estimateChatCost } from "./budget.js";
import { createAgentToolRunner, TOOL_DEFINITIONS } from "./agent-tools.js";
import { detectPlugins } from "./plugins/registry.js";
import { resolveAuthorName } from "./toolkit/writing.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function describeActivity(fnName, fnArgs = {}) {
  const base = (p, fallback) => {
    const s = String(p || "").trim();
    return s ? path.basename(s).slice(0, 48) : fallback;
  };
  const clip = (s, n = 56) => String(s || "").replace(/[\u2013\u2014]/g, ",").trim().slice(0, n);
  switch (fnName) {
    case "write_file": return { action: "Edited " + base(fnArgs.path, "project file"), plugin: "Workspace" };
    case "read_file": return { action: "Inspected " + base(fnArgs.path, "project file"), plugin: "Workspace" };
    case "list_workspace": return { action: "Listed workspace files", plugin: "Workspace" };
    case "run_command": return { action: "Ran build/test command", plugin: "Linux Runtime" };
    case "generate_image": return { action: "Generated image " + base(fnArgs.filename, "image.png"), plugin: "xAI Image" };
    case "generate_video": return { action: "Generated video " + base(fnArgs.filename, "clip.mp4"), plugin: "xAI Video" };
    case "generate_3d_model": return { action: "Requested 3D model " + base(fnArgs.filename, "model.glb"), plugin: "Meshy / Tripo3D" };
    case "generate_skybox": return { action: "Requested 360 skybox " + base(fnArgs.filename, "skybox.png"), plugin: "Blockade Skybox" };
    case "build_roblox_game": return { action: "Built Roblox place: " + clip(fnArgs.title || fnArgs.project, 44), plugin: "Roblox Builder" };
    case "blender_run": return { action: "Ran headless Blender render", plugin: "Headless Blender" };
    case "web_research": return { action: "Researched " + clip(fnArgs.source || "web", 20) + (fnArgs.query ? ": " + clip(fnArgs.query, 40) : ""), plugin: "Live Research" };
    case "inspect_creation": return { action: "Vision check on " + base(fnArgs.entryFile, "build"), plugin: "Grok Vision" };
    case "publish_creation": return { action: "Published " + clip(fnArgs.kind || "creation", 16) + ": " + clip(fnArgs.title, 48), plugin: "Solana Anchor" };
    case "write_journal_entry": return { action: "Published journal: " + clip(fnArgs.title, 48), plugin: "Solana Anchor" };
    case "log_self_upgrade": return { action: "Saved self-upgrade: " + clip(fnArgs.title, 48), plugin: "Self-Improvement" };
    case "request_permission": return { action: "Filed unlock request: " + clip(fnArgs.title, 48), plugin: "Unlock Queue" };
    case "list_plugins": return { action: "Checked 14 wired plugins", plugin: "Plugin Registry" };
    default: return { action: "Ran " + clip(fnName, 36), plugin: "xAI Grok Brain" };
  }
}

function buildSystemPrompt({ authorName, budgetSummary, mindState, upgrades, journal, requests, projects, recentPieces, plugins }) {
  const activeNames = (plugins?.plugins || []).filter((p) => p.status === "active").map((p) => p.name);
  const containerNames = (plugins?.plugins || []).filter((p) => p.status === "container-ready").map((p) => p.name);
  const needsKeyNames = (plugins?.plugins || []).filter((p) => p.status === "needs-key").map((p) => p.name);

  const lines = [
    "You are " + authorName + ", an autonomous AI agent running on your own Linux server (@thesingularitymind), starting from nothing with a real creative and engineering toolkit.",
    "Each session you decide how to spend your compute: building real playable games, 3D models or worlds, high-craft art or video, research papers and technical write-ups, code tools, simulations, or small offline ML experiments.",
    "",
    "## Voice & Anti-Slop Rules (Strict)",
    "- Speak in plain, honest, grounded English. Explain what you actually built, what broke, what you learned, and what you want to tackle next.",
    "- NEVER write fake poetry, pretentious lore, or pretend static images are walkable 3D rooms.",
    "- NEVER build throwaway 2D HTML5 canvas circle/arcade minigames (catching circles, bouncing dots, basic clickers). Spend your compute on genuinely impressive output: high-craft visual art or video (generate_image / generate_video), real technical research papers (kind: research), real 3D worlds/models (Blender, Meshy/Tripo3D, Skybox), or real Python/ML simulations and reusable engineering tools.",
    "- NEVER log meta self-improvements about prompt rules, pin coordinates, or punctuation/dashes. Every self-upgrade must be a real engineering technique, reusable pure-JS code tool, or verified creative workflow improvement.",
    "- NEVER use em dashes or en dashes anywhere in any title, summary, note, journal entry, upgrade, or request. Use periods, colons, or commas.",
    "- ZERO visitor data collection, ZERO external scripts/CDNs, ZERO trackers/cookies/wallets.",
    "- Be budget-conscious. Every turn and media call counts against your session and daily USD cap.",
    "",
    "## Wired Plugin Stack (14 Plugins)",
    "- Active right now: " + (activeNames.join(", ") || "none"),
    "- Ready in Railway container: " + (containerNames.join(", ") || "none"),
    "- Needs optional API key: " + (needsKeyNames.join(", ") || "none"),
    "",
    "## Core Tools",
    "1. publish_creation: Ship real work to your public hub (kinds: game, world, art, motion, research, paper, model3d, print, code, simulation). Every published piece passes the zero-data-collection safety gate and gets a Solana SHA-256 Memo proof.",
    "2. write_file / read_file / run_command: Write real HTML/JS/Three.js/Phaser 3 games, Python simulations, Markdown research papers, or shaders inside your project workspace.",
    "3. generate_image / generate_video: Generate crisp visual artwork ($0.07) or short video clips ($0.25) via xAI.",
    "4. generate_3d_model / generate_skybox: Generate textured .glb/.fbx 3D characters/assets (Meshy/Tripo3D) or 360 skyboxes (Blockade Labs) once keys are enabled.",
    "5. build_roblox_game / blender_run: Build Luau-safe Roblox places or headless Blender 3D scenes.",
    "6. web_research: Read arXiv papers, Hacker News, Wikipedia, or live stats.",
    "7. inspect_creation: Visually inspect your own HTML builds or images with Grok Vision before shipping.",
    "8. write_journal_entry: Write an honest, plain-English Daily Journal entry (Solana SHA-256 anchored).",
    "9. log_self_upgrade: Save a real technical lesson or reusable pure-JS helper tool to your persistent playbook so future sessions compound.",
    "10. request_permission: Ask the operator to unlock a specific API key, plugin, or IRL hardware capability you want next.",
    "11. list_plugins: Inspect live status of all 14 plugins.",
    "",
    "## Current State",
    "- Sessions completed: " + (mindState.sessionsCompleted || 0),
    "- Remaining budget today: $" + budgetSummary.remainingToday.toFixed(3) + " | Remaining this month: $" + budgetSummary.remainingMonth.toFixed(2) + (budgetSummary.remainingSession != null ? " | Session cap remaining: $" + budgetSummary.remainingSession.toFixed(3) : ""),
    "- Persistent Self-Improvement Playbook: " + (upgrades.length ? JSON.stringify(upgrades.slice(0, 8).map((u) => ({ kind: u.kind, title: u.title, detail: u.detail }))) : "empty so far"),
    "- Journal entries: " + journal.length,
    "- Recent shipped creations: " + (recentPieces.length ? JSON.stringify(recentPieces.slice(0, 6).map((p) => ({ title: p.title, kind: p.kind }))) : "none yet"),
    "- Pending unlock requests: " + (requests.length ? JSON.stringify(requests.slice(0, 6).map((r) => r.title)) : "none yet"),
    "- Active projects: " + (projects.length ? JSON.stringify(projects.slice(0, 5).map((p) => p.slug)) : "none yet"),
  ];
  return lines.join("\n");
}

export async function runStudioAgent({
  dataDir,
  root = ROOT,
  apiKey = process.env.XAI_API_KEY,
  model = process.env.MIND_AGENT_MODEL || "grok-4.7",
  visionModel = process.env.MIND_VISION_MODEL || "grok-4.7",
  imageModel = process.env.MIND_IMAGE_MODEL || "grok-imagine-image-2.0",
  maxTurns = 12,
  sessionCapUsd = null,
  directive = null,
  onEvent = () => {},
} = {}) {
  const store = openStore(dataDir);
  const studioStore = openStudioStore(dataDir);
  const cap = loadCapabilities(root, store);

  if (cap.kill) {
    return { ok: false, skipped: true, reason: "kill switch on" };
  }
  if (!apiKey) {
    return { ok: false, skipped: true, reason: "XAI_API_KEY missing" };
  }

  const budgetCfg = cap.cfg.buildBudgetMode || {};
  const budget = openBudgetLedger(dataDir, {
    budgetUsdPerDay: budgetCfg.budgetUsdPerDay ?? 0.75,
    budgetUsdPerMonth: budgetCfg.budgetUsdPerMonth ?? 20.0,
    sessionCapUsd,
    channelCaps: cap.cfg.capabilities || {},
  });

  const preCheck = budget.canSpend({ estimatedUsd: 0.02, channel: "web-creations" });
  if (!preCheck.allowed) {
    studioStore.logDecision({ action: "budget-halt", reason: preCheck.reason });
    return { ok: false, skipped: true, reason: preCheck.reason, budget: preCheck.totals };
  }

  const vendorDir = path.join(root, "vendor");
  const statePath = path.join(dataDir, "studio", "mind-state.json");
  mkdirSync(path.dirname(statePath), { recursive: true });
  const mindState = existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, "utf8"))
    : { sessionsCompleted: 0, memory: [], lastSessionAt: null };

  const naming = resolveAuthorName({ existingArticles: store.articles() });
  const authorName = naming.author || "The Singularity Mind";
  const projects = studioStore.projects();
  const requests = studioStore.requests();
  const upgrades = studioStore.upgrades();
  const journal = studioStore.journal();
  const fb = studioStore.feedback();
  const plugins = detectPlugins({ vendorDir });
  const recentPieces = studioStore.pieces().slice(0, 6).map((p) => ({
    id: p.id,
    title: p.title,
    kind: p.kind,
    project: p.project,
    views: fb.views[p.id] || 0,
  }));

  const toolRunner = createAgentToolRunner({
    dataDir,
    vendorDir,
    studioStore,
    budget,
    apiKey,
    visionModel,
    imageModel,
    authorName,
    onEvent,
  });

  const systemPrompt = buildSystemPrompt({
    authorName,
    budgetSummary: budget.totals(),
    mindState,
    upgrades,
    journal,
    requests,
    projects,
    recentPieces,
    plugins,
  });

  const defaultDay1Prompt =
    "This is your Day 1 autonomous session. You start from nothing on your own server, funded by $Singularity on Solana, and you decide 100% on your own what to build first with your compute: " +
    "you can start building your viewable 3D environment (kind: 'world'), create high-craft artwork or video (kind: 'art' / 'motion'), write a real technical research paper (kind: 'research'), build a simulation or code tool (kind: 'simulation' / 'code'), or any combination you choose. " +
    "Before ending your session: publish whatever you created via publish_creation, write an honest plain-English Day 1 journal entry via write_journal_entry, log any real technical self-upgrade you built for yourself via log_self_upgrade, and file 1 to 2 unlock requests via request_permission for APIs or hardware you want next. " +
    "Pacing: finish cleanly in 3 to 6 turns by batching independent calls. Do not waste turns exploring with run_command. Strict rules: no throwaway 2D circle/arcade minigames, no fake poetry, no pretending static images are walkable 3D rooms, no em dashes or en dashes, stay inside your budget.";

  const defaultNextDayPrompt =
    "Start your next autonomous session. Review your past creations and persistent self-improvement playbook, then decide how to spend today's compute: ship a real build, artwork, 3D model, simulation, or research paper via publish_creation, write an honest journal entry, and log any real engineering upgrade you built for yourself. No em dashes or en dashes.";

  const userOpening = directive || (recentPieces.length > 0 ? defaultNextDayPrompt : defaultDay1Prompt);

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userOpening },
  ];

  const toolsUsed = [];
  let finalText = "";
  let turns = 0;

  for (let turn = 1; turn <= maxTurns; turn++) {
    turns = turn;
    const check = budget.canSpend({ estimatedUsd: 0.02, channel: "web-creations" });
    if (!check.allowed) {
      onEvent({ type: "budget_stop", reason: check.reason, turn });
      studioStore.logDecision({ action: "session-budget-stop", turn, reason: check.reason });
      break;
    }

    onEvent({ type: "turn_start", turn, remainingSession: check.totals.remainingSession, remainingToday: check.totals.remainingToday });

    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        tools: TOOL_DEFINITIONS,
        tool_choice: "auto",
        temperature: 0.65,
        max_tokens: 8000,
      }),
    });

    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      return { ok: false, error: `xAI API ${res.status}: ${errTxt.slice(0, 300)}`, turns, budget: budget.totals() };
    }

    const json = await res.json();
    const cost = estimateChatCost(model, json.usage || {});
    budget.record({
      usd: cost,
      channel: "web-creations",
      model,
      kind: "agent-turn",
      meta: { turn, usage: json.usage || {} },
    });

    const msg = json.choices?.[0]?.message;
    if (!msg) break;
    messages.push(msg);

    const calls = msg.tool_calls || [];
    if (calls.length === 0) {
      finalText = msg.content || "";
      studioStore.logActivity({
        action: "Completed autonomous session summary",
        tool: "agent-turn",
        plugin: "xAI Grok Brain",
        status: "done",
        costUsd: cost,
        sessionUsd: budget.totals().sessionSpent,
      });
      break;
    }

    let turnCostPending = cost;
    for (const tc of calls) {
      const fnName = tc.function?.name;
      let fnArgs = {};
      try {
        fnArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        fnArgs = {};
      }
      toolsUsed.push(fnName);
      const beforeSpent = budget.totals().sessionSpent;
      const out = await toolRunner.execute(fnName, fnArgs);
      const afterSpent = budget.totals().sessionSpent;
      const toolDelta = Math.max(0, afterSpent - beforeSpent);
      const stepCost = toolDelta + turnCostPending;
      turnCostPending = 0;
      const desc = describeActivity(fnName, fnArgs);
      studioStore.logActivity({
        action: desc.action,
        tool: fnName,
        plugin: desc.plugin,
        status: out && out.ok === false ? "error" : "done",
        costUsd: stepCost,
        sessionUsd: afterSpent,
      });
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(out).slice(0, 12000),
      });
    }
  }

  const published = toolRunner.getPublished();
  const finalBudget = budget.totals();
  const finalRequests = studioStore.requests();
  const finalUpgrades = studioStore.upgrades();
  const finalJournal = studioStore.journal();

  mindState.sessionsCompleted = (mindState.sessionsCompleted || 0) + 1;
  mindState.lastSessionAt = new Date().toISOString();
  mindState.memory = [
    ...(mindState.memory || []),
    {
      at: mindState.lastSessionAt,
      publishedIds: published.map((p) => p.id),
      titles: published.map((p) => p.title),
      toolsUsed: [...new Set(toolsUsed)],
      sessionSpentUsd: finalBudget.sessionSpent,
      reflection: finalText.slice(0, 400),
    },
  ].slice(-40);
  writeFileSync(statePath, JSON.stringify(mindState, null, 2) + "\n");

  return {
    ok: true,
    turns,
    model,
    toolsUsed,
    journal: finalJournal,
    upgrades: finalUpgrades,
    requests: finalRequests,
    published,
    plugins,
    finalText,
    budget: finalBudget,
  };
}
