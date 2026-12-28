// 3-Tier Survival & Growth Wallet System for The Singularity Mind.
// Protects a configurable Survival Floor (default $5.00 USDC) so low-volume stretches
// never kill the agent, while unlocking full builds and surge runs when fees arrive.

import { FLAGSHIP_MODEL_IDS, FLAGSHIP_MIN_USD } from "./wake-pacing.js";

export const TIERS = {
  DORMANT: "DORMANT",
  HEARTBEAT: "HEARTBEAT",
  ACTIVE_BUILD: "ACTIVE_BUILD",
  SURGE: "SURGE",
};

export const HEARTBEAT_MODELS = [
  "qwen/qwen3.7-flash",
  "deepseek/deepseek-v4.1-flash",
  "google/gemini-2.5-flash-lite",
  "openai/gpt-6-luna",
  "openai/gpt-4o-mini",
  "zai/glm-5.3-flash",
  "anthropic/claude-haiku-5.5",
];

export const ACTIVE_BUILD_MODELS = [
  "xai/grok-4.7",
  "xai/grok-4.3",
  "xai/grok-build-0.1",
  "anthropic/claude-sonnet-5.5",
  "openai/gpt-5.3-codex",
  "google/gemini-3.8-flash",
  "xai/grok-imagine-image-2.0",
  "xai/grok-imagine-image",
  ...HEARTBEAT_MODELS,
];

export const SURGE_MODELS = [
  "anthropic/claude-opus-5.5",
  "openai/gpt-6.2-sol",
  "xai/grok-imagine-video-1.5",
  "xai/grok-imagine-video",
  "google/nano-banana-2",
  ...ACTIVE_BUILD_MODELS,
];

export function resolveSurvivalConfig(env = process.env, overrides = {}) {
  const survivalFloorUsd = Math.max(
    0.5,
    Number(overrides.survivalFloorUsd ?? env.MIND_SURVIVAL_FLOOR_USD ?? 5.0)
  );
  const surgeThresholdUsd = Math.max(
    survivalFloorUsd + 5,
    Number(overrides.surgeThresholdUsd ?? env.MIND_SURGE_THRESHOLD_USD ?? 25.0)
  );
  const wakeupsPerDay = Math.max(
    1,
    Number(overrides.wakeupsPerDay ?? env.MIND_WAKEUPS_PER_DAY ?? 4)
  );
  const heartbeatCostUsd = Math.max(
    0.002,
    Number(overrides.heartbeatCostUsd ?? env.MIND_HEARTBEAT_COST_USD ?? 0.008)
  );
  const minSwapSol = Math.max(
    0.01,
    Number(overrides.minSwapSol ?? env.MIND_MIN_SWAP_SOL ?? 0.05)
  );
  return {
    survivalFloorUsd,
    surgeThresholdUsd,
    wakeupsPerDay,
    heartbeatCostUsd,
    minSwapSol,
  };
}

export function evaluateSurvivalTier(usdcBalanceRaw, opts = {}) {
  const cfg = resolveSurvivalConfig(opts.env || process.env, opts);
  const usdcBalance = Math.max(0, Number(Number(usdcBalanceRaw || 0).toFixed(4)));
  const protectedReserveUsd = Number(Math.min(usdcBalance, cfg.survivalFloorUsd).toFixed(4));
  const spendableBuildBudgetUsd = Number(Math.max(0, usdcBalance - cfg.survivalFloorUsd).toFixed(4));

  let tier = TIERS.DORMANT;
  let tierNumber = 0;
  let label = "TIER 0 DORMANT";
  let summary = "Wallet empty. Waiting for creator fee USDC to arrive.";
  let allowedModels = [];
  let allowedCapabilities = [];
  let recommendedSessionCapUsd = 0;
  let preferredDefaultModel = "qwen/qwen3.7-flash";
  let canGenerateImage = false;
  let canGenerateVideo = false;
  let canRunHeavyBuild = false;

  if (usdcBalance <= 0) {
    tier = TIERS.DORMANT;
  } else if (usdcBalance <= cfg.survivalFloorUsd) {
    tier = TIERS.HEARTBEAT;
    tierNumber = 1;
    label = "TIER 1 HEARTBEAT";
    summary =
      "Survival Floor active. Protects reserve using ultra-cheap models for health checks, journal updates, self-reviews, and small code fixes.";
    allowedModels = [...HEARTBEAT_MODELS];
    allowedCapabilities = ["checks", "journal", "self-review", "small-fixes"];
    recommendedSessionCapUsd = Number(Math.min(usdcBalance, 0.05).toFixed(4));
    preferredDefaultModel = "qwen/qwen3.7-flash";
  } else if (usdcBalance < cfg.surgeThresholdUsd) {
    tier = TIERS.ACTIVE_BUILD;
    tierNumber = 2;
    label = "TIER 2 ACTIVE BUILD";
    summary =
      "Continuous growth mode. Unlocks Grok 4.7, Claude Sonnet 5.5, GPT-5.3 Codex, images, Blender, Three.js, Python, Roblox, shaders, and audio while protecting the Survival Floor.";
    allowedModels = [...ACTIVE_BUILD_MODELS];
    allowedCapabilities = [
      "3d-worlds",
      "blender",
      "roblox",
      "python-sims",
      "shaders",
      "audio",
      "images",
      "research",
      "journal",
      "self-review",
    ];
    // Strictly never exceed spendableBuildBudgetUsd so Survival Floor stays intact.
    recommendedSessionCapUsd = Number(
      Math.min(spendableBuildBudgetUsd, Math.max(0.25, spendableBuildBudgetUsd * 0.25), 4.0).toFixed(4)
    );
    preferredDefaultModel = "xai/grok-4.7";
    canGenerateImage = spendableBuildBudgetUsd >= 0.05;
    canRunHeavyBuild = spendableBuildBudgetUsd >= 0.25;
  } else {
    tier = TIERS.SURGE;
    tierNumber = 3;
    label = "TIER 3 SURGE";
    summary =
      "Big Swing mode. Unlocks major 3D world overhauls, Grok Imagine Video 1.5, Claude Opus 5.5, Claude Fable 5.1, GPT-6.3 Astra, Gemini 4 Carbon, Grok 4.7, DeepSeek V4 Pro, and deep multi-turn builds while keeping the Survival Floor locked.";
    allowedModels = [...SURGE_MODELS];
    allowedCapabilities = [
      "world-overhaul",
      "video",
      "opus-reasoning",
      "3d-worlds",
      "blender",
      "roblox",
      "python-sims",
      "shaders",
      "audio",
      "images",
      "research",
      "journal",
      "self-review",
    ];
    recommendedSessionCapUsd = Number(
      Math.min(spendableBuildBudgetUsd, Math.max(1.5, spendableBuildBudgetUsd * 0.2), 12.0).toFixed(4)
    );
    preferredDefaultModel = "xai/grok-4.7";
    canGenerateImage = true;
    canGenerateVideo = true;
    canRunHeavyBuild = true;
  }

  // Every flagship on the Core's menu unlocks at the same balance, including between $20 and surge.
  if (tier !== TIERS.DORMANT && usdcBalance >= FLAGSHIP_MIN_USD) {
    allowedModels = [...new Set([...allowedModels, ...FLAGSHIP_MODEL_IDS])];
  } else {
    allowedModels = allowedModels.filter((id) => !FLAGSHIP_MODEL_IDS.includes(id) || id === "anthropic/claude-sonnet-5.5");
    if (tier === TIERS.ACTIVE_BUILD && FLAGSHIP_MODEL_IDS.includes(preferredDefaultModel)) {
      preferredDefaultModel = usdcBalance >= 10 ? "anthropic/claude-haiku-5.5" : "qwen/qwen3.7-flash";
    }
  }

  const heartbeatRunwayWakeups = Math.floor(usdcBalance / cfg.heartbeatCostUsd);
  const protectedRunwayWakeups = Math.floor(protectedReserveUsd / cfg.heartbeatCostUsd);
  const heartbeatRunwayDays = Number((heartbeatRunwayWakeups / cfg.wakeupsPerDay).toFixed(1));

  return {
    tier,
    tierNumber,
    label,
    summary,
    usdcBalance,
    survivalFloorUsd: cfg.survivalFloorUsd,
    surgeThresholdUsd: cfg.surgeThresholdUsd,
    protectedReserveUsd,
    spendableBuildBudgetUsd,
    recommendedSessionCapUsd,
    heartbeatRunwayWakeups,
    protectedRunwayWakeups,
    heartbeatRunwayDays,
    wakeupsPerDay: cfg.wakeupsPerDay,
    minSwapSol: cfg.minSwapSol,
    allowedModels,
    allowedCapabilities,
    preferredDefaultModel,
    canGenerateImage,
    canGenerateVideo,
    canRunHeavyBuild,
  };
}

export function isModelAllowedForTier(modelId, tierState) {
  if (!modelId || !tierState) return false;
  if (tierState.tier === TIERS.DORMANT) return false;
  const norm = String(modelId).trim();
  if (tierState.allowedModels.includes(norm)) return true;
  // Allow bare model names (e.g. "grok-4.7") if their xai/ prefixed form is allowed
  if (tierState.allowedModels.includes("xai/" + norm)) return true;
  return false;
}

export function enforceFloorBudget({ usdcBalance, proposedSpendUsd, opts = {} }) {
  const state = evaluateSurvivalTier(usdcBalance, opts);
  const spend = Math.max(0, Number(proposedSpendUsd || 0));
  if (state.tier === TIERS.DORMANT) {
    return { allowed: false, reason: "Wallet is dormant ($0.00 USDC).", state };
  }
  if (state.tier === TIERS.HEARTBEAT) {
    if (spend > state.recommendedSessionCapUsd) {
      return {
        allowed: false,
        reason: `Heartbeat tier caps single spend at $${state.recommendedSessionCapUsd.toFixed(3)} USDC to protect survival runway.`,
        state,
      };
    }
    return { allowed: true, reason: "Allowed within Heartbeat survival cap.", state };
  }
  const postBalance = Number((state.usdcBalance - spend).toFixed(4));
  if (postBalance < state.survivalFloorUsd) {
    return {
      allowed: false,
      reason: `Spend of $${spend.toFixed(3)} USDC would breach the $${state.survivalFloorUsd.toFixed(2)} USDC Survival Floor (spendable build budget is $${state.spendableBuildBudgetUsd.toFixed(3)} USDC).`,
      state,
    };
  }
  return { allowed: true, reason: "Allowed above Survival Floor.", state };
}
