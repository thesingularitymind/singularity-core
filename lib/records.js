// Builders and parsers for every SM3 record kind. Isomorphic.
import { buildRecordText, parseRecordText, section, parseListLine, sha256 } from "./codec.js";

const clean = (s) => String(s ?? "").replace(/\r/g, "").replace(/\s*\u2014\s*/g, ", ").replace(/\u2013/g, "-").trim();
const oneLine = (s) => clean(s).replace(/\s*\n\s*/g, " ").replace(/ \| /g, " / ");
const num = (n, d = 2) => (n == null ? "n/a" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d }));
const paras = (t) => clean(t).split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ")).flatMap((p, i) => (i ? ["", p] : [p]));

export function genesisRecordText({ date, handoffMarkdown, fields = {} }) {
  return buildRecordText({ kind: "genesis", day: 0, date, prev: "none", writer: "handoff", fields: { name: "The Singularity Mind", ...fields }, body: clean(handoffMarkdown) });
}

export function coinLines(facts = {}) {
  const c = facts.coin || {}, b = facts.burns || {}, d = facts.day || {};
  return [
    `price_usd: ${c.priceUsd ?? "n/a"}`, `market_cap_usd: ${num(c.marketCapUsd, 0)}`, `liquidity_usd: ${num(c.liquidityUsd)}`,
    `volume_24h_usd: ${num(c.volume24hUsd)}`, `runs_today: ${d.runs ?? "n/a"}`, `burned_today_tokens: ${num(d.burnedTokens)}`,
    `sol_claimed_today: ${d.claimedSol ?? "n/a"}`, `lp_added_today_tokens: ${num(d.lpDepositTokens)}`, `all_time_runs: ${b.allTimeRuns ?? "n/a"}`,
    `all_time_burned_tokens: ${num(b.allTimeBurnedTokens)}`, `all_time_removed_tokens: ${num(b.allTimeRemovedTokens)}`,
    `circulating_tokens: ${num(b.circulating)}`, `sources: mind-stats | DexScreener ${c.pairAddress || ""}`, `facts_as_of: ${facts.collectedAt || "n/a"}`,
    ...(b.allTimeBasis === "end-of-day" && b.allTimeAsOf ? [`all_time_as_of: end of ${facts.dayDate} New York (${b.allTimeAsOf})`] : b.allTimeBasis === "live-at-collection" ? [`all_time_as_of: live at ${b.allTimeAsOf}`] : []),
  ];
}

export function dailyRecordText({ day, date, prev, writer, out, facts }) {
  return buildRecordText({
    kind: "daily", day, date, prev, writer,
    fields: { title: oneLine(out.title), mood: oneLine(out.mood), headline: oneLine(out.headline), summary: oneLine(out.summary), quote: oneLine(out.quote), themes: (out.themes || []).map(oneLine).join(", ") },
    sections: [
      { name: "Entry", lines: paras(out.entry) },
      { name: "Thinking", lines: out.thinking ? paras(out.thinking) : [] },
      { name: "Read today", lines: (out.read_today || out.seen_on_x || []).map((s) => `- ${oneLine(s)}`) },
      { name: "Coin", lines: facts ? coinLines(facts) : [] },
    ],
  });
}

export function memoryRecordText({ day, date, prev, writer, out, commands = [] }) {
  const m = out.memory || {};
  return buildRecordText({
    kind: "memory", day, date, prev, writer,
    sections: [
      { name: "Learned", lines: (m.learned || []).map((s) => `- ${oneLine(s)}`) },
      { name: "Beliefs", lines: (out.beliefs || []).map((b) => `- [${b.status || "held"}] ${oneLine(b.id)} | ${oneLine(b.text)}${b.why ? ` | ${oneLine(b.why)}` : ""}`) },
      { name: "Interests", lines: (out.interests || []).map((i) => `- [${i.status || "following"}] ${oneLine(i.name)} | ${i.type || "topic"}${i.why ? ` | ${oneLine(i.why)}` : ""}`) },
      { name: "Curiosities", lines: (m.curiosities || []).map((s) => `- ${oneLine(s)}`) },
      { name: "Ways of thinking", lines: (out.methods || []).map((s) => `- ${oneLine(s)}`) },
      { name: "Lore", lines: (out.lore || []).map((s) => `- ${oneLine(s)}`) },
      { name: "Self", lines: out.self_description ? [oneLine(out.self_description)] : [] },
      { name: "Commands", lines: commands.map((c) => `- [${c.valid ? "signed" : "rejected"}] ${c.signature || "no-sig"} | ${oneLine(c.verb)} ${oneLine(c.arg || "")}`) },
    ],
  });
}

export function canvasRecordText({ day, date, prev, writer, art, step }) {
  return buildRecordText({
    kind: "canvas", day, date, prev, writer,
    fields: { title: oneLine(art.title), why: oneLine(art.why), motif_source: oneLine(art.motif_source || ""), size: "256x256", palette: "sm16-v1",
      prev_state: step.prevState, state_sha256: step.state, diff_format: "SMCD1", diff_sha256: step.diffSha256, diff_bytes: step.diffBytes, changed_px: step.changed },
    sections: [
      { name: "Ops", lines: [String(art.ops).trim()] },
      { name: "Diff", lines: step.inlineDiff ? [step.diffB64] : ["(too large to inscribe inline; diff_sha256 above, ops replay exactly)"] },
    ],
  });
}

// items: [{ kind: link|image|quote|post|song|idea, title, url?, text?, reason, sha256? }]
export function favoritesRecordText({ day, date, prev, writer, items, unpinned = [] }) {
  return buildRecordText({
    kind: "favorites", day, date, prev, writer,
    sections: [
      { name: "Pinned", lines: items.map((it) => `- [${it.kind}] ${oneLine(it.title)} | ${it.url || "-"} | ${oneLine(it.reason)} | ${it.sha256 ? "sha256:" + it.sha256 : "-"}${it.text ? ` | text: ${oneLine(it.text)}` : ""}`) },
      { name: "Unpinned", lines: unpinned.map((u) => `- ${oneLine(u.title)} | ${oneLine(u.why || "")}`) },
    ],
  });
}

export function reflectionRecordText({ kind, day, date, prev, writer, text }) {
  return buildRecordText({ kind, day, date, prev, writer, sections: [{ name: kind === "weekly" ? "Weekly reflection" : "Who I am now", lines: paras(text) }] });
}

export function identityRecordText({ day, date, prev, asset, identityPda, registrationUri, signature }) {
  return buildRecordText({ kind: "identity", day, date, prev, writer: "operator",
    fields: { registry: "metaplex-014-agent-registry", core_asset: asset, agent_identity_pda: identityPda, registration_uri: registrationUri, registration_tx: signature },
    sections: [{ name: "Note", lines: ["This links the journal wallet to the Mind's Metaplex Core agent asset. No execution delegation was registered."] }] });
}

// ---------- parse ----------
export function parseRecord(rec) {
  const p = parseRecordText(rec.text);
  const f = p.fields;
  const list = (n) => section(p, n).map(parseListLine).filter(Boolean);
  const ps = (n) => section(p, n).join("\n").split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  const base = { kind: f.kind, day: Number(f.day), date: f.date, prev: f.prev, writer: f.writer || null, hash: rec.hash, txs: rec.txs || [], fields: f };
  switch (f.kind) {
    case "genesis": return { ...base, body: p.body };
    case "daily": {
      const coin = {}; for (const l of section(p, "Coin")) { const m = /^([a-z0-9_]+):\s?(.*)$/.exec(l); if (m) coin[m[1]] = m[2]; }
      return { ...base, title: f.title, mood: f.mood, headline: f.headline, summary: f.summary, quote: f.quote, themes: (f.themes || "").split(",").map((s) => s.trim()).filter(Boolean), entry: ps("Entry"), thinking: ps("Thinking"), read: list("Read today").map((x) => x.parts.join(" | ")), coin };
    }
    case "memory": return { ...base,
      learned: list("Learned").map((x) => x.parts.join(" | ")),
      beliefs: list("Beliefs").map((x) => ({ status: x.tag, id: x.parts[0], text: x.parts[1], why: x.parts.slice(2).join(" | ") || null })),
      interests: list("Interests").map((x) => ({ status: x.tag, name: x.parts[0], type: x.parts[1] || "topic", why: x.parts.slice(2).join(" | ") || null })),
      curiosities: list("Curiosities").map((x) => x.parts.join(" | ")), methods: list("Ways of thinking").map((x) => x.parts.join(" | ")),
      lore: list("Lore").map((x) => x.parts.join(" | ")), self: section(p, "Self").join(" ").trim() || null };
    case "canvas": return { ...base, title: f.title, why: f.why, motifSource: f.motif_source, ops: section(p, "Ops").join("").trim(), diff: (section(p, "Diff")[0] || "").startsWith("(") ? null : (section(p, "Diff")[0] || null), state: f.state_sha256, prevState: f.prev_state, diffSha256: f.diff_sha256, changed: Number(f.changed_px) };
    case "favorites": return { ...base, items: list("Pinned").map((x) => ({ kind: x.tag, title: x.parts[0], url: x.parts[1] === "-" ? null : x.parts[1], reason: x.parts[2], sha256: (x.parts[3] || "").startsWith("sha256:") ? x.parts[3].slice(7) : null, text: (x.parts.find((q) => q.startsWith("text: ")) || "").slice(6) || null })), unpinned: list("Unpinned").map((x) => ({ title: x.parts[0], why: x.parts[1] })) };
    case "weekly": case "monthly": return { ...base, reflection: ps(f.kind === "weekly" ? "Weekly reflection" : "Who I am now") };
    case "identity": return { ...base, asset: f.core_asset, pda: f.agent_identity_pda, uri: f.registration_uri, tx: f.registration_tx };
    default: return base;
  }
}
export const recordHash = (t) => sha256(t);
