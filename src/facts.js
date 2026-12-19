// Real, sourced facts for one New York day. Never invents numbers.
// Sources: the public mind-stats API (every hourly run, read from the fee wallet on chain) and DexScreener.
import { getJson, nyDate, nyTime, nyMidnightUtc, addDays, r2, r4 } from "./util.js";

const MINT = "4btUt5tQrN9MSfiHzZMdHf2ognjQZrWErjSJ9aiApump";
const DEX_URL = `https://api.dexscreener.com/latest/dex/tokens/${MINT}`;
const SOL_MINT = "So11111111111111111111111111111111111111112";

function runSol(r) {
  const lpBuy = (r.txs || []).filter((t) => t.type === "LP BUY").reduce((a, t) => a + (Number(t.solBuy) || 0), 0);
  return { claim: Number(r.claimSol) || 0, burn: Number(r.burnBuySol) || 0, lp: lpBuy + (Number(r.lpDepositSol) || 0) };
}

function dayStats(runs) {
  const s = runs.reduce((a, r) => { const x = runSol(r); a.claim += x.claim; a.burn += x.burn; a.lp += x.lp;
    a.burned += Number(r.burnedTokens) || 0; a.lpTok += Number(r.lpDepositTokens) || 0; a.lpBurn += Number(r.lpTokensBurned) || 0; return a; },
  { claim: 0, burn: 0, lp: 0, burned: 0, lpTok: 0, lpBurn: 0 });
  return { runs: runs.length, claimedSol: r4(s.claim), burnBuySol: r4(s.burn), lpSol: r4(s.lp), burnedTokens: r2(s.burned),
    lpDepositTokens: r2(s.lpTok), lpTokensBurned: r4(s.lpBurn),
    measuredSplitPct: s.claim > 0.01 ? { burn: Math.round((100 * s.burn) / s.claim), lp: Math.round((100 * s.lp) / s.claim), dev: Math.max(0, 100 - Math.round((100 * s.burn) / s.claim) - Math.round((100 * s.lp) / s.claim)) } : null };
}

export async function collectFacts({ dayDate, config, now = new Date(), fetchJson = getJson }) {
  const t = config.networkTimeoutMs || 20000;
  const [stats, dex, solDex] = await Promise.all([
    fetchJson(config.statsUrl, { timeoutMs: t }),
    fetchJson(DEX_URL, { timeoutMs: t }).catch((e) => ({ pairs: [], error: String(e.message || e) })),
    fetchJson(`https://api.dexscreener.com/latest/dex/tokens/${SOL_MINT}`, { timeoutMs: t }).catch(() => ({ pairs: [] })),
  ]);
  if (!stats || !Array.isArray(stats.runs)) throw new Error("mind-stats returned no run list");
  const all = stats.runs.map((r) => ({ ...r, nyDay: nyDate(new Date(r.startedAt)) }));
  const today = all.filter((r) => r.nyDay === dayDate);
  const d = dayStats(today);
  const biggest = [...today].sort((a, b) => (Number(b.claimSol) || 0) - (Number(a.claimSol) || 0))[0];

  const week = [];
  for (let i = 6; i >= 1; i--) { const ds = addDays(dayDate, -i); const st = dayStats(all.filter((r) => r.nyDay === ds)); week.push({ date: ds, relative: i === 1 ? "the day before" : `${i} days before`, runs: st.runs, claimedSol: st.claimedSol, burnedTokens: st.burnedTokens }); }

  // all-time totals as of the END of the day written about (later runs subtracted)
  const cutoff = nyMidnightUtc(addDays(dayDate, 1));
  const after = all.filter((r) => new Date(r.startedAt) >= cutoff);
  const tot = dayStats(all.filter((r) => new Date(r.startedAt) < cutoff));
  const burnedAfter = after.reduce((a, r) => a + (Number(r.burnedTokens) || 0), 0);

  const pairs = [...(dex.pairs || [])].sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
  const main = pairs[0];
  const solPx = [...(solDex.pairs || [])].sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0]?.priceUsd;
  // DexScreener only has "now", so a reading counts for the day only if it is actually taken (real clock,
  // not a simulated --now) within 6 hours after that day closed. The production run at 05:10 UTC qualifies.
  const readAt = Date.now();
  const marketIsForThatDay = readAt >= +cutoff && readAt - +cutoff < 6 * 3600e3;

  return {
    collectedAt: now.toISOString(), dayDate, timezone: "America/New_York", mint: MINT,
    dayComplete: Date.now() >= +cutoff, // real clock: false means the New York day has not ended, so its numbers are partial
    declaredSplitPct: { burn: config.split.burnPct, lp: config.split.lpPct, dev: config.split.devPct, lpMeaning: config.split.lpMeaning },
    day: { ...d, biggestRun: biggest ? { timeEt: nyTime(new Date(biggest.startedAt)), claimSol: r4(Number(biggest.claimSol)), burnedTokens: r2(Number(biggest.burnedTokens)) } : null,
      hourly: today.map((r) => ({ timeEt: nyTime(new Date(r.startedAt)), claimSol: r4(Number(r.claimSol)), burned: r2(Number(r.burnedTokens)) })) },
    lastSixDays: week,
    allTime: { asOf: `end of ${dayDate} New York`, runs: tot.runs, claimedSol: tot.claimedSol, botBurnedTokens: tot.burnedTokens, lpSol: tot.lpSol,
      lpTokensBurned: tot.lpTokensBurned,
      totalRemovedTokens: stats.totalRemoved != null ? r2(Number(stats.totalRemoved) - burnedAfter) : null,
      supplyRemovedPct: stats.totalRemoved != null && stats.mintSupply ? r2((100 * (Number(stats.totalRemoved) - burnedAfter)) / 1e9) : null,
      incineratorTokens: r2(stats.incinerator) },
    market: main && !marketIsForThatDay ? { forThatDay: false, note: "no market reading exists for that day (DexScreener is live-only); do not mention market cap, price, volume or liquidity" } : main ? { source: "DexScreener", asOf: now.toISOString(), forThatDay: marketIsForThatDay,
      note: marketIsForThatDay ? "read just after the day closed" : "live at writing time, NOT a reading for that day; only mention as 'now'",
      priceUsd: main.priceUsd != null ? Number(main.priceUsd) : null, marketCapUsd: main.marketCap || main.fdv || null,
      liquidityUsd: main.liquidity?.usd ?? null, volume24hUsd: main.volume?.h24 ?? null } : { error: dex.error || "no pair" },
    solPriceUsd: solPx && marketIsForThatDay ? Number(solPx) : null,
    sources: [config.statsUrl, DEX_URL],
  };
}

// Every number a model may quote, as strings in common renderings, for the number check.
export function allowedNumbers(facts) {
  const out = new Set();
  const add = (v) => {
    if (v == null || typeof v !== "number" || !isFinite(v)) return;
    for (const x of [v, r2(v), r4(v), Math.round(v), Math.round(v * 10) / 10]) {
      out.add(String(x)); out.add(Number(x).toLocaleString("en-US", { maximumFractionDigits: 4 }));
    }
    for (const [div, suf] of [[1e6, "M"], [1e3, "K"], [1e3, "k"], [1e6, " million"], [1e3, " thousand"]]) {
      if (Math.abs(v) >= div) for (const dp of [0, 1, 2]) out.add((v / div).toFixed(dp).replace(/\.0+$/, "") + suf);
    }
  };
  (function walk(o) { if (o == null) return; if (typeof o === "number") add(o); else if (typeof o === "object") for (const v of Object.values(o)) walk(v); })(facts);
  return out;
}
