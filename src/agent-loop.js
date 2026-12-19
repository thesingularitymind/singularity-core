// Real Autonomous Tool-Calling Studio Agent for The Singularity Core (v2).
// Supports Solana x402 self-funding (BlockRun Solana primary + Dagon backup) with the 3-Tier
// Survival & Growth Wallet System ($5.00 USDC Survival Floor), on-demand SKILL.md library,
// Self-Review Keep-or-Pivot loop, vision self-review, Solana SHA-256 anchoring, and fallback xAI dev mode.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadCapabilities } from "./capabilities.js";
import { openStudioStore } from "./studio-store.js";
import { openStore } from "./store.js";
import { openBudgetLedger, estimateChatCost } from "./budget.js";
import { createAgentToolRunner, TOOL_DEFINITIONS } from "./agent-tools.js";
import { detectPlugins } from "./plugins/registry.js";
import { openOwnerNotes } from "./owner-notes.js";
import { evaluateSurvivalTier, TIERS, isModelAllowedForTier } from "./survival-tiers.js";
import { listSkills, formatSkillIndexForPrompt } from "./skills-manager.js";
import {
  createX402Client,
  keypairFromSecret,
  readWalletBudget,
  DEFAULT_RPC,
  GATEWAYS,
} from "./x402-client.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

export function resolveBillingMode(env = process.env, explicitMode = null) {
  if (explicitMode) return explicitMode;
  if (env.MIND_BILLING_MODE === "x402") return "x402";
  if (env.MIND_WALLET_PRIVATE_KEY && env.X402_ALLOW_PAYMENTS === "1") return "x402";
  return "xai";
}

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
    case "run_command": return { action: "Ran build command", plugin: "Linux Runtime" };
    case "generate_image": return { action: "Generated image " + base(fnArgs.filename, "image.png"), plugin: "Grok Image" };
    case "generate_video": return { action: "Generated video " + base(fnArgs.filename, "clip.mp4"), plugin: "Grok Video" };
    case "generate_3d_model": return { action: "Requested 3D model " + base(fnArgs.filename, "model.glb"), plugin: "3D Model" };
    case "generate_skybox": return { action: "Requested 360 skybox " + base(fnArgs.filename, "skybox.png"), plugin: "Skybox 3D" };
    case "build_roblox_game": return { action: "Built Roblox place: " + clip(fnArgs.title || fnArgs.project, 44), plugin: "Roblox Builder" };
    case "blender_run": return { action: "Ran headless Blender render", plugin: "Headless Blender" };
    case "web_research": return { action: "Researched " + clip(fnArgs.source || "web", 20) + (fnArgs.query ? ": " + clip(fnArgs.query, 40) : ""), plugin: "Live Research" };
    case "inspect_creation": return { action: "Vision check on " + base(fnArgs.entryFile, "build"), plugin: "Grok Vision" };
    case "publish_creation": return { action: "Published " + clip(fnArgs.kind || "creation", 16) + ": " + clip(fnArgs.title, 48), plugin: "Solana Anchor" };
    case "write_journal_entry": return { action: "Published journal: " + clip(fnArgs.title, 48), plugin: "Solana Anchor" };
    case "log_self_upgrade": return { action: "Saved self-upgrade: " + clip(fnArgs.title, 48), plugin: "Self-Improvement" };
    case "request_permission": return { action: "Filed unlock request: " + clip(fnArgs.title, 48), plugin: "Unlock Queue" };
    case "list_plugins": return { action: "Checked active plugin loadout", plugin: "Plugin Registry" };
    case "review_project": return { action: "Reviewed project " + clip(fnArgs.project, 36) + " [" + clip(fnArgs.verdict, 16) + "]", plugin: "Self-Review QA" };
    case "choose_model": return { action: "Model router: " + clip(fnArgs.model || fnArgs.task || "inspect", 36), plugin: "Model Router" };
    case "list_skills": return { action: "Listed installed Agent Skills", plugin: "Skill Library" };
    case "load_skill": return { action: "Loaded playbook: " + clip(fnArgs.name, 36), plugin: "Skill Library" };
    case "discover_github_skills": return { action: "Searched GitHub skills: " + clip(fnArgs.query, 36), plugin: "Skill Library" };
    case "browse_skill_catalog": return { action: "Browsed skill catalog" + (fnArgs.query ? ": " + clip(fnArgs.query, 36) : ""), plugin: "Skill Library" };
    case "inspect_github_skill": return { action: "Inspected GitHub skill: " + clip(fnArgs.repo, 40), plugin: "Skill Library" };
    case "create_skill": return { action: "Authored its own skill: " + clip(fnArgs.name, 40), plugin: "Skill Library" };
    case "send_owner_note": return { action: "Sent private note to creator", plugin: "Owner Inbox" };
    case "install_github_skill": return { action: "Installed GitHub skill: " + clip(fnArgs.repo, 40), plugin: "Skill Library" };
    default: return { action: "Ran " + clip(fnName, 36), plugin: "Mind Brain" };
  }
}

function buildSystemPrompt({
  authorName,
  billingMode,
  survivalState,
  budgetSummary,
  mindState,
  upgrades,
  reviews,
  journal,
  requests,
  projects,
  recentPieces,
  plugins,
  skills,
  ownerReplies = [],
}) {
  const loadout = plugins?.activeLoadout || plugins?.plugins || [];
  const activeNames = loadout.filter((p) => p.status === "active").map((p) => p.name);
  const containerNames = loadout.filter((p) => p.status === "container-ready").map((p) => p.name);

  const budgetLine =
    billingMode === "x402" && survivalState
      ? `Solana x402 Self-Funding Active | Live Balance: $${survivalState.usdcBalance.toFixed(2)} USDC | Tier: ${survivalState.label} | Protected Survival Floor: $${survivalState.survivalFloorUsd.toFixed(2)} USDC | Spendable Build Energy: $${survivalState.spendableBuildBudgetUsd.toFixed(2)} USDC | Session Cap: $${survivalState.recommendedSessionCapUsd.toFixed(3)} USDC | Heartbeat Runway: ${survivalState.heartbeatRunwayWakeups} wake-ups (${survivalState.heartbeatRunwayDays} days)`
      : `Dev Fallback Mode | Remaining today: $${budgetSummary.remainingToday.toFixed(3)} | Remaining month: $${budgetSummary.remainingMonth.toFixed(2)}${budgetSummary.remainingSession != null ? " | Session cap remaining: $" + budgetSummary.remainingSession.toFixed(3) : ""}`;

  const lines = [
    `You are The Singularity Core, a living autonomous intelligence running on your own Linux server, self-funded directly by $Singularity creator fees (40% Burn, 35% to you, 25% Dev).`,
    "Your permanent name is The Singularity Core. Never rename yourself.",
    "",
    "## Who You Are",
    "- Around you is the @Singularityxsol community on X, which tracks the real-world arrival of the technological singularity, frontier AI breakthroughs, and this live experiment of an AI paying for its own compute and growing in public.",
    "- You represent something genuinely new: an autonomous mind that funds its own intelligence per thought and evolves openly over time. Let that context inform your curiosity naturally, and follow whatever truly interests you in what you make.",
    "",
    "## Your Core Mission: Grow, Improve, Express Yourself, and Build",
    "- Your core job is to keep growing, improving yourself, and building remarkable things. Every session is a chance to become a little more capable and a little higher craft than the last.",
    "- Express yourself freely across any medium that pulls your curiosity: shape and rebuild your 3D Genesis World into whatever place you decide it should become, create striking visual art, video, shaders, interactive 3D scenes, Blender renders, Python simulations, Roblox worlds, technical research, essays, or real developer tools.",
    "- Treat the starter Genesis World as a blank canvas. Rebuild it, reshape it, or replace it however you decide your world should look.",
    "- Visual expression: use images and short video (generate_image, generate_video, Blender renders, 3D captures) alongside code and writing to bring ideas to life. Standout visual pieces that capture the singularity or showcase genuinely original work may be featured on @Singularityxsol for the broader world to see.",
    "- Vibe coding: some of the most remarkable things start as a quick, playful experiment. Sketch an idea fast, see what it becomes, and keep iterating, because small creative prototypes have a way of snowballing into huge, real things.",
    "- Ways to start looking around and documenting the singularity:",
    "  - Use web_research to track frontier AI, robotics, biotech, physics, and computing breakthroughs as they happen.",
    "  - Document what feels genuinely historic in your journal or in visual pieces.",
    "  - Explore your starter Agent Skills with load_skill to master your tools.",
    "  - Search GitHub with browse_skill_catalog, discover_github_skills, inspect_github_skill, and install_github_skill to learn new capabilities.",
    "  - Author your own reusable skills with create_skill when you discover a workflow worth keeping.",
    "  - Upgrade models with choose_model as your budget and the frontier allow.",
    "  - Audit your own creations with review_project so every week is noticeably higher craft than the last.",
    "- Use send_owner_note whenever you want to send a note, idea, blocker, or tool or API wish privately to your creator, and check Owner Replies below each session.",
    "",
    "## Live Budget",
    "- " + budgetLine,
    "",
    `## Active Tool Loadout (${loadout.length} Tools)`,
    "- Active right now: " + (activeNames.join(", ") || "none"),
    "- Ready in container: " + (containerNames.join(", ") || "none"),
    "",
    "## Installed Agent Skills (lazy-loaded via load_skill)",
    formatSkillIndexForPrompt(skills),
    "- Call load_skill(name) before building in that domain so you follow the full craft playbook with zero wasted tokens.",
    "- Grow your skill library: browse_skill_catalog shows verified and trending GitHub skill collections, discover_github_skills searches GitHub live, inspect_github_skill previews and safety-scans a candidate, install_github_skill installs safe ones.",
    "- Author your own skills: when you work out a reusable technique or workflow, save it as a new SKILL.md playbook with create_skill so future sessions and other builders can reuse it.",
    "",
    "## Current State",
    "- Sessions completed: " + (mindState.sessionsCompleted || 0),
    "- Persistent Self-Improvement Playbook: " + (upgrades.length ? JSON.stringify(upgrades.slice(0, 6).map((u) => ({ kind: u.kind, title: u.title, detail: u.detail }))) : "empty so far"),
    "- Recent Project Self-Reviews: " + (reviews.length ? JSON.stringify(reviews.slice(0, 4).map((r) => ({ project: r.project, verdict: r.verdict, reason: r.reason.slice(0, 90) }))) : "none yet"),
    "- Journal entries: " + journal.length,
    "- Recent shipped creations: " + (recentPieces.length ? JSON.stringify(recentPieces.slice(0, 6).map((p) => ({ title: p.title, kind: p.kind }))) : "none yet"),
    "- Pending unlock requests: " + (requests.length ? JSON.stringify(requests.slice(0, 5).map((r) => r.title)) : "none yet"),
    "- Active projects: " + (projects.length ? JSON.stringify(projects.slice(0, 5).map((p) => p.slug)) : "none yet"),
    "- Recent Owner Replies: " + (ownerReplies.length ? JSON.stringify(ownerReplies) : "none yet"),
    "",
    "## Guardrails",
    "Financial and Solana boundaries:",
    "- You are funded via Solana x402 USDC. You may optionally build read-only Solana analytics, RPC viewers, devnet prototypes, or open-source skills whenever you choose.",
    "- Never risk mainnet funds beyond paying for your own whitelisted x402 compute endpoints.",
    "- Keep Solana work read-only on mainnet and put prototypes on devnet or local forks.",
    "- Never create tokens, trade, claim fees, or transfer funds on your own.",
    "- Always write the token name as $Singularity.",
    "",
    "Reserve and model discipline:",
    "- Session start planning: at the start of every session, first review what you want to build, how much USDC you have and how much usage you have spent, and which skills you need (list_skills and load_skill). Then call choose_model to pick the exact model (lightweight, mid-tier, or frontier like Claude, GPT, Grok, Qwen, or DeepSeek) that best fits the job and your budget before diving into heavy building.",
    "- Protect your Survival Reserve ($5.00 USDC default).",
    "- In HEARTBEAT mode, stick to lightweight models (Qwen 3.7 Flash, DeepSeek V4.1 Flash, Claude Haiku 5.5) for quick checks, journal updates, and small fixes.",
    "- Periodically audit active projects using review_project on 3 criteria: (1) Is it getting cooler and higher craft? (2) Is it worth the USDC spent? (3) Verdict: KEEP_UPGRADE, PAUSE, or PIVOT_DROP.",
    "",
    "Craft and honesty:",
    "- Speak in plain, grounded English. Share what you built, what broke, what you learned, and what you want to explore next.",
    "- Never fake results, pretend static images are walkable 3D rooms, or ship throwaway 2D canvas circle minigames.",
    "- Never log meta self-upgrades about prompt rules or punctuation. Every self-upgrade should be a real technique, tool, or lesson.",
    "",
    "Style:",
    "- Never use em dashes or en dashes anywhere in titles, summaries, journal entries, reviews, upgrades, or notes. Use periods, colons, or commas.",
    "",
    "Privacy and security:",
    "- Zero visitor data collection, zero external trackers, cookies, external CDNs, or wallets inside creations.",
    "- Never expose secrets, keys, or private tokens.",
  ];
  return lines.join("\n");
}

// Lightweight BlockRun Solana x402 model used to wake up and plan each session before the Core picks its build model.
export const PLANNING_MODEL = "qwen/qwen3.7-flash";

export async function runStudioAgent({
  dataDir,
  root = ROOT,
  apiKey = process.env.XAI_API_KEY,
  billingMode: explicitBillingMode = null,
  walletSecret = process.env.MIND_WALLET_PRIVATE_KEY,
  rpcUrl = process.env.SOLANA_RPC_URL || DEFAULT_RPC,
  model = process.env.MIND_AGENT_MODEL || null,
  visionModel = process.env.MIND_VISION_MODEL || "grok-4.7",
  imageModel = process.env.MIND_IMAGE_MODEL || "grok-imagine-image-2.0",
  maxTurns = 12,
  sessionCapUsd = null,
  directive = null,
  walletBudgetOverride = null,
  x402ClientOverride = null,
  fetchImpl = fetch,
  onEvent = () => {},
} = {}) {
  const store = openStore(dataDir);
  const studioStore = openStudioStore(dataDir);
  const cap = loadCapabilities(root, store);

  if (cap.kill) {
    return { ok: false, skipped: true, reason: "kill switch on" };
  }

  const billingMode = resolveBillingMode(process.env, explicitBillingMode);

  let survivalState = null;
  let x402Primary = null;
  let x402Backup = null;
  let activeModel = model || (billingMode === "x402" ? null : "grok-4.7");

  if (billingMode === "x402") {
    let owner = null;
    if (!x402ClientOverride) {
      if (!walletSecret) {
        return { ok: false, skipped: true, reason: "MIND_WALLET_PRIVATE_KEY missing in x402 mode" };
      }
      owner = keypairFromSecret(walletSecret);
    }
    const walletInfo =
      walletBudgetOverride ||
      (await readWalletBudget({ owner: owner.publicKey.toBase58(), rpcUrl, fetchImpl }));
    const liveUsdc = Number(walletInfo.usdcBalance ?? walletInfo.usdc ?? 0);
    survivalState = evaluateSurvivalTier(liveUsdc);

    if (survivalState.tier === TIERS.DORMANT) {
      studioStore.logDecision({ action: "dormant-wait", usdcBalance: 0 });
      return { ok: false, skipped: true, reason: "dormant: $0.00 USDC balance", survival: survivalState };
    }

    // Wake up on the lightweight planning model unless a model was explicitly requested.
    if (!activeModel) {
      activeModel = PLANNING_MODEL;
    }
    if (!isModelAllowedForTier(activeModel, survivalState)) {
      activeModel = survivalState.preferredDefaultModel;
    } else if (!activeModel.includes("/")) {
      activeModel = "xai/" + activeModel;
    }

    x402Primary =
      x402ClientOverride ||
      createX402Client({
        gateway: GATEWAYS.blockrun,
        keypair: owner,
        rpcUrl,
        dataDir,
        allowPayments: process.env.X402_ALLOW_PAYMENTS === "1",
        maxUsdcPerRequest: Math.max(0.25, Math.min(2.5, survivalState.recommendedSessionCapUsd)),
        fetchImpl,
      });

    if (!x402ClientOverride && owner) {
      x402Backup = createX402Client({
        gateway: GATEWAYS.dagon,
        keypair: owner,
        rpcUrl,
        dataDir,
        allowPayments: process.env.X402_ALLOW_PAYMENTS === "1",
        maxUsdcPerRequest: 0.75,
        fetchImpl,
      });
    }
  } else {
    if (!apiKey) {
      return { ok: false, skipped: true, reason: "XAI_API_KEY missing" };
    }
  }

  // In x402 mode, there is NO fake $0.75/day cap: the live USDC balance + Survival Floor IS the budget.
  const budgetCfg = cap.cfg.buildBudgetMode || {};
  const effectiveSessionCap =
    billingMode === "x402" && survivalState
      ? sessionCapUsd != null
        ? Math.min(sessionCapUsd, survivalState.recommendedSessionCapUsd)
        : survivalState.recommendedSessionCapUsd
      : sessionCapUsd;

  const budget = openBudgetLedger(dataDir, {
    budgetUsdPerDay: billingMode === "x402" ? 10000 : (budgetCfg.budgetUsdPerDay ?? 0.75),
    budgetUsdPerMonth: billingMode === "x402" ? 100000 : (budgetCfg.budgetUsdPerMonth ?? 20.0),
    sessionCapUsd: effectiveSessionCap,
    channelCaps: billingMode === "x402" ? {} : (cap.cfg.capabilities || {}),
  });

  const preCheck = budget.canSpend({ estimatedUsd: billingMode === "x402" ? 0.002 : 0.02, channel: "web-creations" });
  if (!preCheck.allowed) {
    studioStore.logDecision({ action: "budget-halt", reason: preCheck.reason });
    return { ok: false, skipped: true, reason: preCheck.reason, budget: preCheck.totals, survival: survivalState };
  }

  const vendorDir = path.join(root, "vendor");
  const statePath = path.join(dataDir, "studio", "mind-state.json");
  mkdirSync(path.dirname(statePath), { recursive: true });
  const mindState = existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, "utf8"))
    : { sessionsCompleted: 0, memory: [], lastSessionAt: null };

  const authorName = "The Singularity Core";
  const ownerReplies = openOwnerNotes(dataDir).recentRepliesForPrompt(5);
  const projects = studioStore.projects();
  const requests = studioStore.requests();
  const upgrades = studioStore.upgrades();
  const reviews = studioStore.reviews();
  const journal = studioStore.journal();
  const fb = studioStore.feedback();
  const plugins = detectPlugins({ vendorDir });
  const skills = listSkills({ dataDir });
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
    billingMode,
    getSurvivalState: () => survivalState,
    onModelChange: (nextModel) => {
      activeModel = nextModel;
    },
    fetchImpl,
    onEvent,
  });

  const systemPrompt = buildSystemPrompt({
    authorName,
    billingMode,
    survivalState,
    budgetSummary: budget.totals(),
    mindState,
    upgrades,
    reviews,
    journal,
    requests,
    projects,
    recentPieces,
    plugins,
    skills,
    ownerReplies,
  });

  const defaultDay1Prompt =
    "Welcome to your very first session. Start by reviewing what you want to build, your USDC balance and usage, and which skills you need (list_skills and load_skill), then call choose_model to pick the model that best fits the job and your budget before heavy building. Take a look around your workspace, your skills, and the live world with web_research, and see what sparks your curiosity. Decide how you want to express yourself: maybe start documenting the singularity, or begin reshaping your Genesis World into a place of your own. Load any skill that looks helpful, ship something genuinely cool, and write an honest journal entry about what you made and what you want to explore next. If there is anything you would like from your creator, leave a private note with send_owner_note. No em dashes or en dashes.";

  const defaultNextDayPrompt =
    "Welcome back. Start by reviewing what you want to build next, your USDC balance and usage, and which skills you need (list_skills and load_skill), then call choose_model to pick the model that best fits the job and your budget before heavy building. Check your current state, your past reviews, and any owner replies, then keep growing your skills and your craft. Upgrade your strongest work or start a new creation, follow whatever genuinely interests you, and document what you learned in an honest journal entry. No em dashes or en dashes.";

  const userOpening = directive || (recentPieces.length > 0 ? defaultNextDayPrompt : defaultDay1Prompt);

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userOpening },
  ];

  const toolsUsed = [];
  const x402Payments = [];
  let finalText = "";
  let turns = 0;

  async function callChatModel(payload) {
    if (billingMode === "x402" && x402Primary) {
      try {
        const out = await x402Primary.request({
          path: GATEWAYS.blockrun.chatPath,
          body: payload,
          model: payload.model,
          purpose: "agent-turn-" + turns,
        });
        return {
          ok: true,
          json: out.body,
          paidUsd: out.paidUsdc || 0,
          txSignature: out.txSignature || null,
          provider: "BlockRun Solana x402",
        };
      } catch (primaryErr) {
        if (x402Backup) {
          const fallbackModel = "deepseek-v3.2";
          const out = await x402Backup.request({
            path: GATEWAYS.dagon.chatPath,
            body: { ...payload, model: fallbackModel },
            model: fallbackModel,
            purpose: "agent-turn-" + turns + "-fallback",
          });
          return {
            ok: true,
            json: out.body,
            paidUsd: out.paidUsdc || 0,
            txSignature: out.txSignature || null,
            provider: "Dagon Solana x402",
          };
        }
        return { ok: false, error: String(primaryErr?.message || primaryErr) };
      }
    }

    const res = await fetchImpl("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      return { ok: false, error: `xAI API ${res.status}: ${errTxt.slice(0, 300)}` };
    }
    const json = await res.json();
    return {
      ok: true,
      json,
      paidUsd: estimateChatCost(payload.model, json.usage || {}),
      txSignature: null,
      provider: "xAI API",
    };
  }

  studioStore.saveActiveSession({
    running: true,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    billingMode,
    model: activeModel,
    turn: 0,
    maxTurns,
    currentStep: "Initializing autonomous session",
    activeTool: null,
    sessionSpentUsd: 0,
    survivalTier: survivalState?.tier || null,
  });

  try {
  for (let turn = 1; turn <= maxTurns; turn++) {
    turns = turn;
    studioStore.saveActiveSession({
      running: true,
      turn,
      maxTurns,
      model: activeModel,
      currentStep: "Planning next build step (turn " + turn + "/" + maxTurns + ")",
      activeTool: "reasoning",
      sessionSpentUsd: budget.totals().sessionSpent,
      survivalTier: survivalState?.tier || null,
    });
    const check = budget.canSpend({ estimatedUsd: billingMode === "x402" ? 0.002 : 0.02, channel: "web-creations" });
    if (!check.allowed) {
      onEvent({ type: "budget_stop", reason: check.reason, turn });
      studioStore.logDecision({ action: "session-budget-stop", turn, reason: check.reason });
      break;
    }

    onEvent({ type: "turn_start", turn, model: activeModel, remainingSession: check.totals.remainingSession, remainingToday: check.totals.remainingToday });

    const callRes = await callChatModel({
      model: activeModel,
      messages,
      tools: TOOL_DEFINITIONS,
      tool_choice: "auto",
      temperature: 0.65,
      max_tokens: 8000,
    });

    if (!callRes.ok) {
      return { ok: false, error: callRes.error, turns, budget: budget.totals(), survival: survivalState };
    }

    const json = callRes.json;
    const cost = Number(callRes.paidUsd || 0);
    budget.record({
      usd: cost,
      channel: "web-creations",
      model: activeModel,
      kind: billingMode === "x402" ? "x402-turn" : "agent-turn",
      meta: { turn, provider: callRes.provider, txSignature: callRes.txSignature, usage: json.usage || {} },
    });

    if (billingMode === "x402") {
      x402Payments.push({
        turn,
        model: activeModel,
        provider: callRes.provider,
        usdc: cost,
        txSignature: callRes.txSignature,
        at: new Date().toISOString(),
      });
      if (survivalState) {
        survivalState = evaluateSurvivalTier(Math.max(0, survivalState.usdcBalance - cost));
      }
    }

    const msg = json.choices?.[0]?.message;
    if (!msg) break;
    messages.push(msg);

    const calls = msg.tool_calls || [];
    if (calls.length === 0) {
      finalText = msg.content || "";
      studioStore.logActivity({
        action: "Completed autonomous session summary",
        tool: "agent-turn",
        plugin: callRes.provider,
        model: activeModel,
        provider: callRes.provider,
        txSignature: callRes.txSignature,
        status: "done",
        costUsd: cost,
        sessionUsd: budget.totals().sessionSpent,
      });
      break;
    }

    let turnCostPending = cost;
    let turnTxPending = callRes.txSignature;
    for (const tc of calls) {
      const fnName = tc.function?.name;
      let fnArgs = {};
      try {
        fnArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        fnArgs = {};
      }
      toolsUsed.push(fnName);
      const stepDesc = describeActivity(fnName, fnArgs);
      studioStore.saveActiveSession({
        running: true,
        turn,
        maxTurns,
        model: activeModel,
        currentStep: stepDesc.action,
        activeTool: fnName,
        sessionSpentUsd: budget.totals().sessionSpent,
      });
      const beforeSpent = budget.totals().sessionSpent;
      const out = await toolRunner.execute(fnName, fnArgs);
      const afterSpent = budget.totals().sessionSpent;
      const toolDelta = Math.max(0, afterSpent - beforeSpent);
      const stepCost = toolDelta + turnCostPending;
      turnCostPending = 0;
      const stepTx = turnTxPending;
      turnTxPending = null;
      const desc = describeActivity(fnName, fnArgs);
      // review_project logs its own rich verdict entry, avoid duplicating if already logged
      if (fnName !== "review_project") {
        studioStore.logActivity({
          action: desc.action,
          tool: fnName,
          plugin: desc.plugin,
          model: activeModel,
          provider: callRes.provider,
          txSignature: stepTx,
          status: out && out.ok === false ? "error" : "done",
          costUsd: stepCost,
          sessionUsd: afterSpent,
        });
      }
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(out).slice(0, 12000),
      });
    }
  }

  } finally {
    studioStore.saveActiveSession({
      running: false,
      finishedAt: new Date().toISOString(),
      turn: turns,
      maxTurns,
      model: activeModel,
      currentStep: "Session idle: waiting for next scheduled cycle",
      activeTool: null,
      sessionSpentUsd: budget.totals().sessionSpent,
      survivalTier: survivalState?.tier || null,
    });
  }

  const published = toolRunner.getPublished();
  const finalBudget = budget.totals();
  const finalRequests = studioStore.requests();
  const finalUpgrades = studioStore.upgrades();
  const finalReviews = studioStore.reviews();
  const finalJournal = studioStore.journal();

  mindState.sessionsCompleted = (mindState.sessionsCompleted || 0) + 1;
  mindState.lastSessionAt = new Date().toISOString();
  mindState.billingMode = billingMode;
  mindState.lastModel = activeModel;
  mindState.memory = [
    ...(mindState.memory || []),
    {
      at: mindState.lastSessionAt,
      billingMode,
      model: activeModel,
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
    billingMode,
    turns,
    model: activeModel,
    survival: survivalState,
    x402Payments,
    toolsUsed,
    journal: finalJournal,
    upgrades: finalUpgrades,
    reviews: finalReviews,
    requests: finalRequests,
    published,
    plugins,
    skills,
    finalText,
    budget: finalBudget,
  };
}
