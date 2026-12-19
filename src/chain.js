// Chain side: read the journal (public RPC or a local copy), import landed articles, and build
// the SM3 records for new ones. Records use the same SMREC/3 format the live /mind page already renders.
import { readFileSync, writeFileSync } from "node:fs";
import { reassemble, verifyChain, buildRecordText, parseRecordText, chunkRecord, sha256 } from "../lib/codec.js";
import { parseRecord, memoryRecordText } from "../lib/records.js";
import { readJournalMemos } from "../lib/rpc-read.js";

export async function loadChain({ source, file, rpc, journal, genesis, cacheFile = null }) {
  let cache = null;
  if (cacheFile) { // on-disk cache of verified memo txs by signature (only helps when /data persists)
    let m = {}; try { m = JSON.parse(readFileSync(cacheFile, "utf8")); } catch {}
    cache = { get: (k) => m[k], set: (k, v) => { m[k] = v; } , save: () => writeFileSync(cacheFile, JSON.stringify(m)) };
  }
  const memos = source === "file" ? JSON.parse(readFileSync(file, "utf8")).memos : await readJournalMemos(rpc, journal, { cache });
  cache?.save();
  const recs = reassemble(memos);
  const v = verifyChain(recs, { genesisHash: genesis });
  if (!v.genesisFound) throw new Error("genesis not found on the journal chain");
  // A record whose memos are only partly on chain is normal while a send is being resumed; it is not an error.
  // Real problems: a complete record whose hash does not match its header, an orphan, or a fork.
  const corrupt = v.incomplete.filter((r) => r.complete && !r.hashMatchesHeader);
  if (v.orphans.length || v.forks.length || corrupt.length) throw new Error(`journal chain does not verify (${v.orphans.length} orphans, ${v.forks.length} forks, ${corrupt.length} corrupt)`);
  const landedParts = new Set(memos.map((m) => { const h = /^SM3 [A-Z]\d+ (\d+)\/(\d+) h:([0-9a-f]{12})/.exec(m.memo); return h ? `${h[3]}:${h[1]}/${h[2]}` : null; }).filter(Boolean));
  return { memos, partial: v.incomplete.filter((r) => !r.complete).map((r) => ({ kind: r.kind, day: r.day, missing: r.missing })), ordered: v.ordered, head: v.head, landedHashes: new Set(v.ordered.map((r) => r.hash)), landedParts,
    handoff: parseRecordText(v.ordered[0].text).body };
}

// Turn landed daily + memory records into store articles (so memory always includes what is on chain).
export function importFromChain(chain, store) {
  let imported = 0;
  const parsed = chain.ordered.map(parseRecord);
  for (const d of parsed.filter((r) => r.kind === "daily")) {
    if (store.has(d.date)) { const a = store.get(d.date); if (a.onchain?.status !== "landed") { a.onchain = { status: "landed", hash: d.hash, txs: d.txs.map((t) => t.signature || t) }; store.put(a); } continue; }
    store.put({ date: d.date, day: d.day, title: d.title, headline: d.headline, summary: d.summary, quote: d.quote, mood: d.mood, themes: d.themes,
      angle: "first entry", builds_on: "", body: d.entry.join("\n\n"), read_today: d.read, writer: d.writer, source: "imported-from-chain",
      onchain: { status: "landed", hash: d.hash, txs: d.txs.map((t) => t.signature || t) }, createdAt: new Date((chain.ordered.find((r) => r.hash === d.hash)?.firstBlockTime || 0) * 1000).toISOString() });
    imported++;
  }
  const mem = parsed.filter((r) => r.kind === "memory").at(-1);
  if (mem && !store.mind().self_description) store.setMind({ beliefs: mem.beliefs, interests: mem.interests, curiosities: mem.curiosities, self_description: mem.self, fromDay: mem.day });
  return { imported, latestOnchainDay: Math.max(0, ...parsed.map((r) => r.day || 0)) };
}

const one = (s) => String(s ?? "").replace(/\s*\n\s*/g, " ").trim();
export function articleRecordText({ a, prev, facts }) {
  const d = facts.day, t = facts.allTime;
  const coin = [`runs_today: ${d.runs}`, `sol_claimed_today: ${d.claimedSol}`, `burned_today_tokens: ${d.burnedTokens}`, `lp_sol_today: ${d.lpSol}`,
    `measured_split_pct: ${d.measuredSplitPct ? `${d.measuredSplitPct.burn}/${d.measuredSplitPct.lp}/${d.measuredSplitPct.dev} burn/lp/dev` : "n/a"}`,
    `all_time_runs: ${t.runs}`, `all_time_removed_tokens: ${t.totalRemovedTokens}`, `all_time_as_of: ${t.asOf}`,
    ...(facts.market?.forThatDay ? [`market_cap_usd: ${facts.market.marketCapUsd}`, `liquidity_usd: ${facts.market.liquidityUsd}`] : []),
    `sources: mind-stats | DexScreener`, `facts_as_of: ${facts.collectedAt}`];
  return buildRecordText({ kind: "daily", day: a.day, date: a.date, prev, writer: a.writer,
    fields: { title: one(a.title), mood: one(a.mood), headline: one(a.headline), summary: one(a.summary), quote: one(a.quote), themes: (a.themes || []).map(one).join(", "), angle: one(a.angle) },
    sections: [
      { name: "Entry", lines: String(a.body).split(/\n\s*\n/).map(one).filter(Boolean).flatMap((p, i) => (i ? ["", p] : [p])) },
      { name: "Thinking", lines: a.builds_on ? [one(a.builds_on)] : [] },
      { name: "Read today", lines: (a.read_today || []).map((s) => `- ${one(s)}`) },
      { name: "Coin", lines: coin },
    ] });
}
export function memoryText({ a, prev, mind, notes }) {
  return memoryRecordText({ day: a.day, date: a.date, prev, writer: a.writer,
    out: { memory: { learned: (notes || []).filter((n) => n.since === a.date).map((n) => n.text), open_questions: [...(mind.open_questions || mind.curiosities || []), ...(mind.revised_positions || []).slice(-4).map((r) => `revised (${r.date}): ${r.was} -> ${r.now}`)] },
      beliefs: mind.views || mind.beliefs || [], interests: mind.interests || [], methods: (notes || []).map((n) => n.text).slice(0, 12), self_description: mind.self_description } });
}

// Queue the article's records after the current tail (queue tail, else chain head). Never duplicates a hash.
export function enqueue(store, chain, recordTexts, meta) {
  const q = store.queue();
  for (const text of recordTexts) {
    const hash = sha256(text);
    if (chain.landedHashes.has(hash) || q.some((x) => x.hash === hash)) continue;
    const c = chunkRecord(text);
    q.push({ ...meta, kind: c.kind, hash, prev: c.prev, bytes: c.bytes, memos: c.memos, status: "pending" });
  }
  store.setQueue(q);
  return q;
}
export function queueTail(store, chain) { const q = store.queue().filter((x) => x.status !== "landed"); return q.length ? q.at(-1).hash : chain.head; }
