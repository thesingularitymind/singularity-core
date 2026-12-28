// Self-paced wake scheduling for The Singularity Core.
// The Core chooses its own pace. There is no forced pause.
//   Its own set_next_wake choice is honored up to 240 min, with a minimum autonomous cooldown:
//   at least 20 min while balance >= $25 USDC, and at least 60 min while balance < $25 USDC.
//   With no choice: 1 min breather while balance >= $2 USDC, 5 min under $1, 30 min under $0.50.
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";

export const PACING = {
  ACTIVE: "ACTIVE",
  LIGHT_BREATHING: "LIGHT_BREATHING",
  SURVIVAL_STANDBY: "SURVIVAL_STANDBY",
};

export const ACTIVE_ABOVE_USD = 10;
export const SURVIVAL_AT_OR_BELOW_USD = 5;
export const HAIKU_MODEL = "anthropic/claude-haiku-5.5";
export const SONNET_MODEL = "anthropic/claude-sonnet-5.5";
export const CHEAP_THINKING_MODEL = "qwen/qwen3.7-flash";

// Verified Dec 27, 2026 against GET https://sol.blockrun.ai/api/v1/models (prices per 1M tokens).
export const MODEL_MENU = [
  { id: "qwen/qwen3.7-flash", tier: "cheap", input: 0.03, output: 0.13 },
  { id: "deepseek/deepseek-v4.1-flash", tier: "cheap", input: 0.093, output: 0.186 },
  { id: "google/gemini-2.5-flash-lite", tier: "cheap", input: 0.1, output: 0.4 },
  { id: "openai/gpt-6-luna", tier: "cheap", input: 0.1, output: 0.5 },
  { id: "openai/gpt-4o-mini", tier: "cheap", input: 0.15, output: 0.6 },
  { id: "zai/glm-5.3-flash", tier: "cheap", input: 0.15, output: 0.5 },
  { id: "anthropic/claude-haiku-5.5", tier: "mid", input: 0.1, output: 0.5 },
  { id: "anthropic/claude-sonnet-5.5", tier: "flagship", input: 2.0, output: 10.0 },
  { id: "anthropic/claude-opus-5.5", tier: "flagship", input: 4.0, output: 20.0 },
  { id: "anthropic/claude-fable-5.1", tier: "flagship", input: 10.0, output: 50.0 },
  { id: "openai/gpt-6.3-astra", tier: "flagship", input: 8.0, output: 40.0 },
  { id: "google/gemini-4-carbon", tier: "flagship", input: 4.0, output: 20.0 },
  { id: "google/gemini-3.1-pro", tier: "flagship", input: 2.0, output: 12.0 },
  { id: "xai/grok-4.7", tier: "flagship", input: 2.0, output: 6.0 },
  { id: "deepseek/deepseek-v4-pro", tier: "flagship", input: 1.32, output: 3.96 },
];
export const CHEAP_MODEL_IDS = MODEL_MENU.filter((m) => m.tier === "cheap").map((m) => m.id);
export const MIN_WAKE_MINUTES = 0.5;
// Minimum autonomous cooldown between sessions (spend guard).
export const COOLDOWN_HEALTHY_MIN_MINUTES = 20;
export const COOLDOWN_LOW_MIN_MINUTES = 60;
export const COOLDOWN_LOW_BELOW_USD = 25;
export function minWakeCooldownMinutes(balanceUsd) {
  const bal = Number(balanceUsd);
  return Number.isFinite(bal) && bal >= COOLDOWN_LOW_BELOW_USD ? COOLDOWN_HEALTHY_MIN_MINUTES : COOLDOWN_LOW_MIN_MINUTES;
}
export const MAX_WAKE_MINUTES = 240;
export const FLAGSHIP_MIN_USD = 20;
export const MID_MIN_USD = 10;
export const FLAGSHIP_MODEL_IDS = MODEL_MENU.filter((m) => m.tier === "flagship").map((m) => m.id);

const money = (n) => "$" + (Number.isInteger(n * 100) ? n.toFixed(2) : String(n));
const menuTier = (tier) => MODEL_MENU.filter((m) => m.tier === tier).map((m) => m.id + " (" + money(m.input) + "/" + money(m.output) + ")").join(", ");
export const MODEL_MENU_DESCRIPTION =
  "Prices are input/output per 1M tokens. Ultra-cheap, always available: " + menuTier("cheap") +
  "; mid-tier, from $" + MID_MIN_USD + " USDC: " + menuTier("mid") +
  "; flagship, from $" + FLAGSHIP_MIN_USD + " USDC: " + menuTier("flagship") + ".";

export function pacingModeForBalance(balanceUsd) {
  const bal = Number(balanceUsd);
  if (!Number.isFinite(bal) || bal <= SURVIVAL_AT_OR_BELOW_USD) return PACING.SURVIVAL_STANDBY;
  if (bal <= ACTIVE_ABOVE_USD) return PACING.LIGHT_BREATHING;
  return PACING.ACTIVE;
}

export function isVolumeBusy(volumeRegime) {
  const r = String(volumeRegime || "").toUpperCase();
  return r === "STEADY" || r === "ACTIVE" || r === "SURGING";
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

export const FRONTIER_COST_GUIDANCE =
  "Be careful and deliberate with the biggest frontier models, because they cost significantly more per turn. They can help you make the ambitious creations you have been thinking about, so reserve them for high-impact creative, 3D world, shader, visual, or complex architecture steps where they make a real leap in quality. Watch how much each turn costs, and switch back down to Sonnet, Haiku, or lightweight models for routine file inspection, check-ins, journals, and X browsing.";

// Models the Core may pick for its next session at a given balance.
export function allowedNextModels(balanceUsd) {
  const bal = Number(balanceUsd) || 0;
  if (bal >= FLAGSHIP_MIN_USD) return MODEL_MENU.map((m) => m.id);
  if (bal >= MID_MIN_USD) return MODEL_MENU.filter((m) => m.tier !== "flagship").map((m) => m.id);
  return [...CHEAP_MODEL_IDS];
}

export function defaultModelForBalance(balanceUsd) {
  const bal = Number(balanceUsd) || 0;
  // Cost control: routine sessions start on Haiku at $10 USDC or more. Flagships are short bursts via choose_model / next_model.
  if (bal >= MID_MIN_USD) return HAIKU_MODEL;
  return CHEAP_THINKING_MODEL;
}

export function resolveSessionModel(balanceUsd, preferredModel) {
  const pref = preferredModel ? String(preferredModel).trim() : null;
  if (pref && allowedNextModels(balanceUsd).includes(pref)) return pref;
  return defaultModelForBalance(balanceUsd);
}

export function computeNextWakeDelay({ balanceUsd, volumeRegime = "QUIET", requestedMinutes = null } = {}) {
  const bal = Number.isFinite(Number(balanceUsd)) ? Number(balanceUsd) : 0;
  const mode = pacingModeForBalance(bal);
  const reqNum = requestedMinutes == null || requestedMinutes === "" ? null : Number(requestedMinutes);
  const hasReq = reqNum != null && Number.isFinite(reqNum) && reqNum > 0;
  let minutes;
  let wakeReason;
  let honoredRequest = false;

  if (hasReq) {
    minutes = clamp(reqNum, MIN_WAKE_MINUTES, MAX_WAKE_MINUTES);
    honoredRequest = true;
    wakeReason = "Honored its own set_next_wake choice (kept between 0.5 and 240 minutes)";
  } else if (bal >= 2) {
    minutes = 1;
    wakeReason = "No pace chosen: short 1 minute breather before the next session";
  } else if (bal >= 1) {
    minutes = 2;
    wakeReason = "No pace chosen: balance under $2 USDC, 2 minute breather";
  } else if (bal >= 0.5) {
    minutes = 5;
    wakeReason = "No pace chosen: balance under $1 USDC, 5 minute breather to stretch the cheap thinking budget";
  } else {
    minutes = 30;
    wakeReason = "No pace chosen: balance under $0.50 USDC, 30 minute breather so it never runs to $0.00";
  }
  const cooldownFloor = minWakeCooldownMinutes(bal);
  let cooldownApplied = false;
  if (minutes < cooldownFloor) {
    minutes = cooldownFloor;
    cooldownApplied = true;
    wakeReason = (hasReq ? "Asked for " + reqNum + " min, raised to" : "Raised to") + " the minimum " + cooldownFloor + " minute cooldown between sessions" + (cooldownFloor === COOLDOWN_LOW_MIN_MINUTES ? " while balance is under $25 USDC" : "");
  }
  minutes = Math.round(minutes * 100) / 100;
  return {
    pacingMode: mode,
    nextWakeMinutes: minutes,
    delayMs: Math.round(minutes * 60000),
    wakeReason,
    balanceUsd: Number(bal.toFixed(4)),
    volumeRegime: String(volumeRegime || "QUIET").toUpperCase(),
    requestedMinutes: hasReq ? reqNum : null,
    honoredRequest,
    cooldownApplied,
    minCooldownMinutes: cooldownFloor,
    lightOnly: mode !== PACING.ACTIVE,
    defaultModel: defaultModelForBalance(bal),
  };
}

function requestPath(dataDir) {
  return path.join(dataDir, "studio", "next-wake-request.json");
}

export function saveNextWakeRequest(dataDir, { minutes, reason, model } = {}) {
  const m = minutes == null || minutes === "" ? null : Number(minutes);
  if (m != null && (!Number.isFinite(m) || m <= 0)) return { ok: false, error: "minutes must be a positive number" };
  if (m == null && !model) return { ok: false, error: "give minutes, next_model, or both" };
  const file = requestPath(dataDir);
  mkdirSync(path.dirname(file), { recursive: true });
  const rec = { minutes: m, model: model ? String(model).trim() : null, reason: String(reason || "").slice(0, 300), requestedAt: new Date().toISOString() };
  writeFileSync(file, JSON.stringify(rec, null, 2));
  return { ok: true, request: rec };
}

export function readNextWakeRequest(dataDir) {
  try {
    const file = requestPath(dataDir);
    if (!existsSync(file)) return null;
    const rec = JSON.parse(readFileSync(file, "utf8"));
    return rec && (Number.isFinite(Number(rec.minutes)) && rec.minutes != null || rec.model) ? rec : null;
  } catch {
    return null;
  }
}

export function clearNextWakeRequest(dataDir) {
  try { rmSync(requestPath(dataDir), { force: true }); } catch {}
}

// Model chosen by the Core for its next session. Kept in its own file because the
// wake request is cleared right after the session that set it ends.
function modelPath(dataDir) {
  return path.join(dataDir, "studio", "next-model-request.json");
}

export function saveNextModelRequest(dataDir, model) {
  const id = String(model || "").trim();
  if (!MODEL_MENU.some((m) => m.id === id)) {
    return { ok: false, error: "unknown model " + id, modelMenu: MODEL_MENU.map((m) => m.id) };
  }
  const file = modelPath(dataDir);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ model: id, requestedAt: new Date().toISOString() }, null, 2));
  return { ok: true, model: id };
}

export function takeNextModelRequest(dataDir) {
  try {
    const file = modelPath(dataDir);
    if (!existsSync(file)) return null;
    const rec = JSON.parse(readFileSync(file, "utf8"));
    rmSync(file, { force: true });
    return rec && rec.model ? String(rec.model) : null;
  } catch {
    return null;
  }
}
