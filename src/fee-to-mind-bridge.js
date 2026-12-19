#!/usr/bin/env node
// Fee-to-Mind bridge (standalone, DRY RUN BY DEFAULT).
//
// Shows how claimed creator-fee SOL can be routed automatically to fund the Mind's compute:
//   claimed SOL fees --(split %)--> Jupiter swap SOL -> Solana USDC --> transfer USDC to the Mind's wallet.
//
// Safety:
//   - Dry run unless BOTH --live and FEE_BRIDGE_LIVE=1 are given. Even then this module only builds
//     UNSIGNED transactions for review; it holds no key and never signs or broadcasts.
//   - Never touches the live fee bot. It is a separate script that a fee bot could call later.
//   - Guards: minimum claimed SOL threshold, SOL reserve kept for fees/rent, max split %,
//     slippage cap, minimum USDC output, price-impact cap, destination must be a valid address.
//
// Usage:
//   node src/fee-to-mind-bridge.js --claimed-sol 0.85 --mind-wallet <MIND_USDC_OWNER> [--split-pct 50]
//        [--min-sol 0.05] [--reserve-sol 0.01] [--slippage-bps 50] [--max-slippage-bps 100] [--min-usdc-out 0.5]
import { PublicKey } from "@solana/web3.js";
import { USDC_MINT, associatedTokenAddress, transferCheckedInstruction, USDC_DECIMALS } from "./x402-client.js";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const JUPITER_QUOTE_URL = "https://lite-api.jup.ag/swap/v1/quote";
export const JUPITER_SWAP_URL = "https://lite-api.jup.ag/swap/v1/swap";
export const LAMPORTS_PER_SOL = 1_000_000_000;

export const BRIDGE_DEFAULTS = {
  splitPct: 50,            // share of newly claimed SOL fees routed to the Mind
  minSolThreshold: 0.05,   // do nothing until at least this much SOL has been claimed
  reserveSol: 0.01,        // SOL kept back in the fee wallet for network fees and rent
  slippageBps: 50,         // requested slippage
  maxSlippageBps: 100,     // refuse if requested slippage is above this
  maxPriceImpactPct: 1.0,  // refuse if Jupiter price impact is above this
  minUsdcOut: 0.5,         // refuse dust swaps
  maxSolPerRun: 5,         // refuse unusually large single routes
};

export class BridgeError extends Error {
  constructor(message, code) { super(message); this.name = "BridgeError"; this.code = code; }
}

function isPubkey(s) { try { return Boolean(new PublicKey(s)); } catch { return false; } }

export function planSplit({ claimedSol, config = {} }) {
  const c = { ...BRIDGE_DEFAULTS, ...config };
  const claimed = Number(claimedSol);
  if (!Number.isFinite(claimed) || claimed < 0) throw new BridgeError("claimedSol must be a non-negative number", "bad_claimed");
  if (!(c.splitPct > 0 && c.splitPct <= 100)) throw new BridgeError("splitPct must be between 0 and 100", "bad_split");
  if (c.slippageBps < 0 || c.slippageBps > c.maxSlippageBps) throw new BridgeError("slippage " + c.slippageBps + " bps exceeds max " + c.maxSlippageBps + " bps", "slippage_too_high");
  if (claimed < c.minSolThreshold) return { proceed: false, reason: "claimed " + claimed + " SOL is below the minimum threshold of " + c.minSolThreshold + " SOL", config: c };
  const spendable = Math.max(0, claimed - c.reserveSol);
  const routeSol = Math.floor(spendable * (c.splitPct / 100) * LAMPORTS_PER_SOL) / LAMPORTS_PER_SOL;
  if (routeSol <= 0) return { proceed: false, reason: "nothing left to route after the " + c.reserveSol + " SOL reserve", config: c };
  if (routeSol > c.maxSolPerRun) return { proceed: false, reason: "route " + routeSol + " SOL exceeds maxSolPerRun " + c.maxSolPerRun, config: c };
  return { proceed: true, claimedSol: claimed, routeSol, routeLamports: Math.round(routeSol * LAMPORTS_PER_SOL), keptSol: Number((claimed - routeSol).toFixed(9)), config: c };
}

export async function jupiterQuote({ lamports, slippageBps, fetchImpl = fetch, quoteUrl = JUPITER_QUOTE_URL }) {
  const u = new URL(quoteUrl);
  u.searchParams.set("inputMint", SOL_MINT);
  u.searchParams.set("outputMint", USDC_MINT);
  u.searchParams.set("amount", String(lamports));
  u.searchParams.set("slippageBps", String(slippageBps));
  u.searchParams.set("swapMode", "ExactIn");
  const r = await fetchImpl(u.toString(), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new BridgeError("Jupiter quote HTTP " + r.status, "quote_failed");
  const q = await r.json();
  if (!q || !q.outAmount) throw new BridgeError("Jupiter quote missing outAmount", "quote_failed");
  return q;
}

export function checkQuote(q, c) {
  if (q.outputMint && q.outputMint !== USDC_MINT) throw new BridgeError("quote output is not Solana USDC", "wrong_output");
  const out = Number(q.outAmount) / 10 ** USDC_DECIMALS;
  const minOut = Number(q.otherAmountThreshold ?? q.outAmount) / 10 ** USDC_DECIMALS;
  const impact = Number(q.priceImpactPct || 0) * (Number(q.priceImpactPct) < 1 ? 100 : 1); // Jupiter returns a fraction
  if (Number(q.slippageBps) > c.maxSlippageBps) throw new BridgeError("quote slippage above cap", "slippage_too_high");
  if (impact > c.maxPriceImpactPct) throw new BridgeError("price impact " + impact.toFixed(3) + "% above cap " + c.maxPriceImpactPct + "%", "price_impact_too_high");
  if (minOut < c.minUsdcOut) throw new BridgeError("minimum USDC out " + minOut + " is below minUsdcOut " + c.minUsdcOut, "dust_swap");
  return { expectedUsdc: out, minUsdcOut: minOut, priceImpactPct: Number(impact.toFixed(4)), route: (q.routePlan || []).map((r) => r?.swapInfo?.label).filter(Boolean) };
}

// Unsigned USDC transfer instruction from the fee wallet's USDC account to the Mind's USDC account.
export function buildUsdcTransferToMind({ feeWalletOwner, mindWalletOwner, usdcBaseUnits }) {
  return transferCheckedInstruction({
    source: associatedTokenAddress(feeWalletOwner, USDC_MINT),
    mint: USDC_MINT,
    destination: associatedTokenAddress(mindWalletOwner, USDC_MINT),
    owner: feeWalletOwner,
    amount: usdcBaseUnits,
  });
}

/**
 * runBridge({ claimedSol, mindWallet, feeWallet, config, live, env, fetchImpl })
 * Dry run by default: plans the split, fetches a live Jupiter quote, checks guards, and returns the plan.
 * Live mode (live === true AND env.FEE_BRIDGE_LIVE === "1") additionally asks Jupiter for the UNSIGNED swap
 * transaction. It never signs or broadcasts anything.
 */
export async function runBridge({ claimedSol, mindWallet, feeWallet = null, config = {}, live = false, env = process.env, fetchImpl = fetch, quoteUrl } = {}) {
  if (!mindWallet || !isPubkey(mindWallet)) throw new BridgeError("mindWallet must be a valid Solana address (owner of the Mind's USDC account)", "bad_mind_wallet");
  if (feeWallet && !isPubkey(feeWallet)) throw new BridgeError("feeWallet must be a valid Solana address", "bad_fee_wallet");
  const wantLive = Boolean(live);
  const liveAllowed = wantLive && env.FEE_BRIDGE_LIVE === "1";
  if (wantLive && !liveAllowed) throw new BridgeError("--live requires FEE_BRIDGE_LIVE=1; refusing", "live_not_allowed");

  const plan = planSplit({ claimedSol, config });
  const base = { mode: liveAllowed ? "live-unsigned" : "dry-run", broadcast: false, signed: false, mindWallet, plan };
  if (!plan.proceed) return { ...base, status: "skipped", reason: plan.reason };

  const q = await jupiterQuote({ lamports: plan.routeLamports, slippageBps: plan.config.slippageBps, fetchImpl, quoteUrl });
  const checked = checkQuote(q, plan.config);
  const steps = [
    "1. Fee wallet keeps " + plan.keptSol + " SOL (includes the " + plan.config.reserveSol + " SOL reserve).",
    "2. Swap " + plan.routeSol + " SOL to Solana USDC on Jupiter (expected about " + checked.expectedUsdc + " USDC, minimum " + checked.minUsdcOut + " USDC).",
    "3. Transfer the received USDC from the fee wallet to the Mind wallet " + mindWallet + " (creates the Mind's USDC account if missing).",
  ];
  const transferPreview = feeWallet ? describeIx(buildUsdcTransferToMind({ feeWalletOwner: feeWallet, mindWalletOwner: mindWallet, usdcBaseUnits: BigInt(q.otherAmountThreshold ?? q.outAmount) })) : null;

  let unsignedSwap = null;
  if (liveAllowed) {
    if (!feeWallet) throw new BridgeError("live mode needs feeWallet (the swap user public key)", "no_fee_wallet");
    const r = await fetchImpl(JUPITER_SWAP_URL, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ quoteResponse: q, userPublicKey: feeWallet, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new BridgeError("Jupiter swap HTTP " + r.status, "swap_build_failed");
    const s = await r.json();
    unsignedSwap = { present: Boolean(s.swapTransaction), note: "Unsigned swap transaction returned for manual review. Not signed, not broadcast." };
  }
  return { ...base, status: "planned", quote: checked, steps, transferPreview, unsignedSwap };
}

function describeIx(ix) {
  return { program: ix.programId.toBase58(), source: ix.keys[0].pubkey.toBase58(), destination: ix.keys[2].pubkey.toBase58(), owner: ix.keys[3].pubkey.toBase58() };
}

function arg(argv, name, def = null) { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] != null ? argv[i + 1] : def; }

const isMain = process.argv[1] && new URL(import.meta.url).pathname === (await import("node:path")).resolve(process.argv[1]);
if (isMain) {
  const argv = process.argv.slice(2);
  const num = (n, d) => (arg(argv, n) == null ? d : Number(arg(argv, n)));
  try {
    const out = await runBridge({
      claimedSol: num("--claimed-sol", NaN),
      mindWallet: arg(argv, "--mind-wallet", process.env.MIND_WALLET || null),
      feeWallet: arg(argv, "--fee-wallet", null),
      live: argv.includes("--live"),
      config: {
        splitPct: num("--split-pct", BRIDGE_DEFAULTS.splitPct),
        minSolThreshold: num("--min-sol", BRIDGE_DEFAULTS.minSolThreshold),
        reserveSol: num("--reserve-sol", BRIDGE_DEFAULTS.reserveSol),
        slippageBps: num("--slippage-bps", BRIDGE_DEFAULTS.slippageBps),
        maxSlippageBps: num("--max-slippage-bps", BRIDGE_DEFAULTS.maxSlippageBps),
        minUsdcOut: num("--min-usdc-out", BRIDGE_DEFAULTS.minUsdcOut),
      },
    });
    console.log(JSON.stringify(out, null, 2));
  } catch (e) {
    console.error(JSON.stringify({ error: e.message, code: e.code || null }));
    process.exit(1);
  }
}
