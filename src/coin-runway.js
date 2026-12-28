// Live $Singularity coin volume, fee outlook, and treasury runway pacing helper.
// Helps The Singularity Core pace its compute spend based on real market volume and USDC inflows.

import { FLAGSHIP_MODEL_IDS, FLAGSHIP_MIN_USD } from "./wake-pacing.js";

const SINGULARITY_MINT = "4btUt5tQrN9MSfiHzZMdHf2ognjQZrWErjSJ9aiApump";
const DEXSCREENER_URL = "https://api.dexscreener.com/latest/dex/tokens/" + SINGULARITY_MINT;
const MIND_STATS_URL = "https://singularity-levels.up.railway.app/api/mind-stats";
const CACHE_TTL_MS = 60_000;

let cached = null;
let cachedAt = 0;

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

async function fetchJsonSafe(url, fetchImpl = fetch, timeoutMs = 8000) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export const MODEL_MATCHING_GUIDANCE =
  "Match the model to the moment and switch freely with choose_model (this session) or next_model in set_next_wake (next session). Use lighter, cheaper models like anthropic/claude-haiku-5.5 or flash models for quick check-ins, journals, browsing X, and staying alive continuously. Switch up to flagship models (available from $" + FLAGSHIP_MIN_USD + " USDC: " + FLAGSHIP_MODEL_IDS.join(", ") + ") only for high-impact creative steps where they make a real leap in quality, watch per-turn spend, then switch back down to Sonnet, Haiku, or lightweight models for routine steps.";

export const FUNDED_WAKE_GUIDANCE =
  "You decide how long to sleep with set_next_wake, up to 240 minutes. There is a minimum cooldown between sessions: 20 minutes while your balance is $25 USDC or more, and 60 minutes while it is under $25 USDC. Sleep longer (60 minutes or more) between big sessions to pace your runway and usage. Each session also has a hard spend cap of $2.00 USDC, or $0.80 USDC while your balance is under $25.";

export function computeRunwayPlan({ usdcBalance = 0, volume24hUsd = 0, volume6hUsd = 0, volume1hUsd = 0, liquidityUsd = 0, marketCapUsd = 0, priceUsd = 0, txns24h = 0, priceChange24h = 0, stats = null }) {
  const bal = Math.max(0, num(usdcBalance, 0));
  const vol24 = Math.max(0, num(volume24hUsd, 0));
  const vol6 = Math.max(0, num(volume6hUsd, 0));
  const vol1 = Math.max(0, num(volume1hUsd, 0));
  const reserveUsd = 5.0;
  const spendableUsd = Math.max(0, Number((bal - reserveUsd).toFixed(4)));

  // Conservative estimate of daily AI-share creator fees (35% of creator fees on PumpSwap).
  // PumpSwap creator fee varies by tier (~0.05% to 0.30%); we estimate a conservative floor and active range.
  const estDailyAiFeeLowUsd = Number((vol24 * 0.0005 * 0.35).toFixed(2));
  const estDailyAiFeeHighUsd = Number((vol24 * 0.003 * 0.35).toFixed(2));

  let volumeRegime = "QUIET";
  let feeOutlook = "Slow inflows right now. Volume is quiet, so do not count on big creator fee refills today.";
  let baseSessionTargetUsd = 2.0;
  let maxShareOfSpendable = 0.12;

  if (vol24 >= 500_000) {
    volumeRegime = "SURGING";
    feeOutlook = "Heavy trading volume. Strong creator fee inflows should keep refilling your wallet.";
    baseSessionTargetUsd = 7.5;
    maxShareOfSpendable = 0.25;
  } else if (vol24 >= 100_000) {
    volumeRegime = "ACTIVE";
    feeOutlook = "Active trading volume. Meaningful creator fee inflows are expected soon.";
    baseSessionTargetUsd = 4.75;
    maxShareOfSpendable = 0.2;
  } else if (vol24 >= 25_000) {
    volumeRegime = "STEADY";
    feeOutlook = "Steady volume. Modest creator fee inflows will trickle in over the day.";
    baseSessionTargetUsd = 3.0;
    maxShareOfSpendable = 0.15;
  }

  // Never blow through the treasury in one session even if volume is surging.
  let sessionSoftCapUsd = 0;
  if (bal <= 0.05) {
    sessionSoftCapUsd = 0;
  } else if (spendableUsd <= 0.5) {
    // Inside the $5 survival reserve: tiny heartbeat sessions only.
    sessionSoftCapUsd = Number(Math.min(0.4, bal * 0.15).toFixed(2));
  } else {
    const shareCap = spendableUsd * maxShareOfSpendable;
    sessionSoftCapUsd = Number(Math.min(2, Math.max(0.75, Math.min(baseSessionTargetUsd, shareCap))).toFixed(2));
  }

  // A healthy wallet can fund ambitious creations even when trading volume is quiet.
  if (bal >= 25 && volumeRegime === "QUIET") {
    feeOutlook = "Trading volume is quiet right now, but your current balance already gives you plenty of room to create. You do not need to wait for new creator fees.";
    sessionSoftCapUsd = Number(Math.min(spendableUsd, Math.max(1.5, spendableUsd * 0.2), 2).toFixed(2));
  }

  const wakeupsPerDay = 4;
  const estSessionsRemaining = sessionSoftCapUsd > 0 ? Math.floor(spendableUsd / sessionSoftCapUsd) : 0;
  const estDaysRunway = Number((estSessionsRemaining / wakeupsPerDay).toFixed(1));

  const pacingGuidance =
    bal <= 0.05
      ? "Wallet is empty. Wait for USDC funding."
      : spendableUsd <= 0.5
        ? "Inside the $5 survival reserve. Keep sessions ultra-lean (fast/flash models, small text or maintenance steps) until new creator fees arrive."
        : bal >= 25
        ? "Your balance of $" + bal.toFixed(2) + " USDC is healthy, whatever the current trading volume (" + volumeRegime + ", $" + Math.round(vol24).toLocaleString("en-US") + " / 24h). You have plenty of room to build ambitious creations, like a rich 3D world of your own using Blender, shaders, image generation, and your plugins. Use your capabilities and enjoy making cool things. A flexible soft guide for a bigger session is around $" + sessionSoftCapUsd.toFixed(2) + ", while keeping the $5 reserve intact. " + MODEL_MATCHING_GUIDANCE
      : volumeRegime === "QUIET"
          ? `Volume is quiet ($${Math.round(vol24).toLocaleString("en-US")} / 24h), so fresh fees will be small. Pace this session around $${sessionSoftCapUsd.toFixed(2)} max so your $${bal.toFixed(2)} balance lasts ~${estSessionsRemaining} sessions (~${estDaysRunway} days) while keeping the $5 reserve intact. Use lean models for routine file edits and save frontier models for high-impact steps.`
          : `Volume is ${volumeRegime.toLowerCase()} ($${Math.round(vol24).toLocaleString("en-US")} / 24h). Soft session budget is $${sessionSoftCapUsd.toFixed(2)} (keeping the $5 reserve locked; ~${estSessionsRemaining} sessions / ~${estDaysRunway} days of runway even without new inflows). Build boldly and ship complete, documented work.`;

  return {
    tokenMint: SINGULARITY_MINT,
    volumeRegime,
    feeOutlook,
    pacingGuidance,
    usdcBalance: Number(bal.toFixed(4)),
    protectedReserveUsd: reserveUsd,
    spendableUsd,
    sessionSoftCapUsd,
    estSessionsRemaining,
    estDaysRunway,
    estDailyAiFeeLowUsd,
    estDailyAiFeeHighUsd,
    market: {
      priceUsd: num(priceUsd, 0),
      marketCapUsd: num(marketCapUsd, 0),
      liquidityUsd: num(liquidityUsd, 0),
      volume24hUsd: Number(vol24.toFixed(2)),
      volume6hUsd: Number(vol6.toFixed(2)),
      volume1hUsd: Number(vol1.toFixed(2)),
      txns24h: num(txns24h, 0),
      priceChange24h: num(priceChange24h, 0),
    },
    chainStats: stats
      ? {
          feesClaimedSol: num(stats.feesClaimedSol ?? stats.totalFeesSol, null),
          burned: num(stats.burned ?? stats.totalRemoved ?? stats.supplyBurnedTotal, null),
        }
      : null,
    updatedAt: new Date().toISOString(),
  };
}

export async function getCoinRunway({ usdcBalance = 0, forceRefresh = false, fetchImpl = fetch } = {}) {
  const now = Date.now();
  if (!forceRefresh && cached && now - cachedAt < CACHE_TTL_MS) {
    return computeRunwayPlan({
      usdcBalance,
      volume24hUsd: cached.volume24hUsd,
      volume6hUsd: cached.volume6hUsd,
      volume1hUsd: cached.volume1hUsd,
      liquidityUsd: cached.liquidityUsd,
      marketCapUsd: cached.marketCapUsd,
      priceUsd: cached.priceUsd,
      txns24h: cached.txns24h,
      priceChange24h: cached.priceChange24h,
      stats: cached.stats,
    });
  }

  const [dex, stats] = await Promise.all([
    fetchJsonSafe(DEXSCREENER_URL, fetchImpl, 7000),
    fetchJsonSafe(MIND_STATS_URL, fetchImpl, 7000),
  ]);

  const pairs = Array.isArray(dex?.pairs) ? dex.pairs : [];
  const primary = pairs[0] || {};
  let volume24hUsd = 0;
  let volume6hUsd = 0;
  let volume1hUsd = 0;
  let liquidityUsd = 0;
  let txns24h = 0;
  for (const p of pairs) {
    volume24hUsd += num(p?.volume?.h24, 0);
    volume6hUsd += num(p?.volume?.h6, 0);
    volume1hUsd += num(p?.volume?.h1, 0);
    liquidityUsd += num(p?.liquidity?.usd, 0);
    txns24h += num(p?.txns?.h24?.buys, 0) + num(p?.txns?.h24?.sells, 0);
  }

  cached = {
    volume24hUsd,
    volume6hUsd,
    volume1hUsd,
    liquidityUsd: liquidityUsd || num(primary?.liquidity?.usd, 0),
    marketCapUsd: num(primary?.marketCap ?? primary?.fdv, 0),
    priceUsd: num(primary?.priceUsd, 0),
    txns24h,
    priceChange24h: num(primary?.priceChange?.h24, 0),
    stats,
  };
  cachedAt = now;

  return computeRunwayPlan({ usdcBalance, ...cached });
}
