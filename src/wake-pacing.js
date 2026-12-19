// Self-paced wake scheduling for The Singularity Core.
// Replaces the old fixed 6 hour sleep with balance and volume aware breathers.
//   ACTIVE            balance > $10  : keep working on short breathers (about 5 to 20 min), or its own choice
//   LIGHT_BREATHING   $5 < balance <= $10 : small low-cost work only, longer breathers (45 to 90 min)
//   SURVIVAL_STANDBY  balance <= $5  : quiet standby, check every 3 hours until fees arrive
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

export function computeNextWakeDelay({ balanceUsd, volumeRegime = "QUIET", requestedMinutes = null } = {}) {
  const bal = Number.isFinite(Number(balanceUsd)) ? Number(balanceUsd) : 0;
  const mode = pacingModeForBalance(bal);
  const busy = isVolumeBusy(volumeRegime);
  const reqNum = requestedMinutes == null || requestedMinutes === "" ? null : Number(requestedMinutes);
  const hasReq = reqNum != null && Number.isFinite(reqNum) && reqNum > 0;
  let minutes;
  let wakeReason;
  let honoredRequest = false;

  if (mode === PACING.SURVIVAL_STANDBY) {
    minutes = 180;
    wakeReason = "Survival standby: balance at or below $5 USDC, checking every 3 hours until new fee USDC arrives";
  } else if (mode === PACING.LIGHT_BREATHING) {
    minutes = busy ? 45 : 90;
    wakeReason = busy
      ? "Light breathing: balance between $5 and $10 USDC, volume picking up, small low-cost session in 45 minutes"
      : "Light breathing: balance between $5 and $10 USDC, volume quiet, small low-cost session in 90 minutes";
    if (hasReq) {
      minutes = clamp(reqNum, 30, 360);
      honoredRequest = true;
      wakeReason = "Light breathing: honored its own set_next_wake request (clamped to 30 to 360 minutes)";
    }
  } else {
    if (bal >= 25 || busy) {
      minutes = busy ? 5 : 8;
      wakeReason = busy
        ? "Active: healthy balance and live coin volume, short breather before the next session"
        : "Active: healthy balance above $25 USDC, short breather before the next session";
    } else {
      minutes = 18;
      wakeReason = "Active: balance between $10 and $25 USDC and volume quiet, slightly longer breather";
    }
    if (hasReq) {
      minutes = clamp(reqNum, 3, 360);
      honoredRequest = true;
      wakeReason = "Active: honored its own set_next_wake request (clamped to 3 to 360 minutes)";
    }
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
    lightOnly: mode !== PACING.ACTIVE,
  };
}

function requestPath(dataDir) {
  return path.join(dataDir, "studio", "next-wake-request.json");
}

export function saveNextWakeRequest(dataDir, { minutes, reason } = {}) {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return { ok: false, error: "minutes must be a positive number" };
  const file = requestPath(dataDir);
  mkdirSync(path.dirname(file), { recursive: true });
  const rec = { minutes: m, reason: String(reason || "").slice(0, 300), requestedAt: new Date().toISOString() };
  writeFileSync(file, JSON.stringify(rec, null, 2));
  return { ok: true, request: rec };
}

export function readNextWakeRequest(dataDir) {
  try {
    const file = requestPath(dataDir);
    if (!existsSync(file)) return null;
    const rec = JSON.parse(readFileSync(file, "utf8"));
    return rec && Number.isFinite(Number(rec.minutes)) ? rec : null;
  } catch {
    return null;
  }
}

export function clearNextWakeRequest(dataDir) {
  try { rmSync(requestPath(dataDir), { force: true }); } catch {}
}
