// SM3: the Singularity Mind onchain record format. Isomorphic (Node + browser).
//
// A RECORD is UTF-8 text:  "SMREC/3\nkind: ..\nday: ..\ndate: ..\nprev: <sha256 of previous record>\n...\n---\n<body>"
// Its sha256 is the record hash. Every record except genesis names the hash of the
// record before it on its "prev:" line, so all records form ONE linear hash chain.
//
// Each record is written to Solana as 1..n SPL Memo instructions, one per transaction,
// signed by the journal wallet. Each memo is:
//   SM3 <K><day> <i>/<t> h:<first 12 hex of this record's hash> p:<first 12 hex of prev>\n<slice of record bytes>
// K: G genesis, D daily entry, M memory, A Living Canvas edit, F favorites board,
//    W weekly reflection, Q monthly "who I am now", I identity link.
// Reassembly: group by h, order by i, strip header line, concatenate, sha256 must start with h.
import { sha256, utf8 } from "./sha256.js";
export { sha256, utf8 };

export const MAGIC = "SM3";
export const MEMO_MAX_BYTES = 900; // memo bytes incl. header; tx ~1.1 KB < 1232 packet limit (measured)
export const KINDS = { G: "genesis", D: "daily", M: "memory", A: "canvas", F: "favorites", W: "weekly", Q: "monthly", I: "identity" };
export const KIND_LETTER = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v, k]));
const dec = new TextDecoder("utf-8", { fatal: true });

export function buildRecordText({ kind, day, date, prev, writer, fields = {}, sections = [], body = null }) {
  if (!KIND_LETTER[kind]) throw new Error(`unknown kind ${kind}`);
  const lines = ["SMREC/3", `kind: ${kind}`, `day: ${day}`, `date: ${date}`, `prev: ${prev || "none"}`];
  if (writer) lines.push(`writer: ${writer}`);
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === "") continue;
    if (!/^[a-z_][a-z0-9_]*$/.test(k)) throw new Error(`bad field ${k}`);
    lines.push(`${k}: ${String(v).replace(/\s*\n\s*/g, " ")}`);
  }
  lines.push("---");
  if (body != null) { lines.push(String(body).replace(/\r/g, "").replace(/\n+$/, "")); return lines.join("\n") + "\n"; }
  for (const s of sections) {
    const ls = (s?.lines || []).filter((l) => l != null);
    if (!ls.filter((l) => String(l).trim()).length) continue;
    lines.push(`## ${s.name}`, ...ls, "");
  }
  return lines.join("\n").replace(/\n+$/, "") + "\n";
}

export function parseRecordText(text) {
  const out = { fields: {}, sections: [], body: "" };
  const idx = text.indexOf("\n---\n");
  const head = idx >= 0 ? text.slice(0, idx) : "";
  const body = idx >= 0 ? text.slice(idx + 5) : text;
  out.body = body;
  for (const line of head.split("\n")) { const m = /^([a-z_][a-z0-9_]*):\s?(.*)$/.exec(line); if (m) out.fields[m[1]] = m[2]; }
  let cur = null;
  for (const line of body.split("\n")) {
    const m = /^## (.+)$/.exec(line);
    if (m) { cur = { name: m[1].trim(), lines: [] }; out.sections.push(cur); continue; }
    if (!cur) { if (!line.trim()) continue; cur = { name: "Body", lines: [] }; out.sections.push(cur); }
    cur.lines.push(line);
  }
  for (const s of out.sections) while (s.lines.length && !s.lines[s.lines.length - 1].trim()) s.lines.pop();
  return out;
}
export const section = (p, name) => (p.sections.find((x) => x.name.toLowerCase() === name.toLowerCase()) || { lines: [] }).lines;
export function parseListLine(line) {
  const m = /^\s*-\s*(?:\[([^\]]+)\]\s*)?(.*)$/.exec(line);
  return m ? { tag: m[1] || null, parts: m[2].split(" | ").map((p) => p.trim()) } : null;
}

// ---------- memo chunks ----------
export const header = ({ letter, day, i, t, h, prev }) => `${MAGIC} ${letter}${day} ${i}/${t} h:${h.slice(0, 12)} p:${(prev || "none").slice(0, 12)}`;

function splitUtf8(bytes, max) {
  const parts = []; let start = 0;
  while (start < bytes.length) {
    let end = Math.min(bytes.length, start + max);
    while (end < bytes.length && end > start && (bytes[end] & 0xc0) === 0x80) end--;
    parts.push(bytes.subarray(start, end)); start = end;
  }
  return parts;
}

export function chunkRecord(text, { maxBytes = MEMO_MAX_BYTES } = {}) {
  const p = parseRecordText(text);
  const letter = KIND_LETTER[p.fields.kind];
  if (!letter) throw new Error("record has no valid kind");
  const day = Number(p.fields.day), prev = p.fields.prev, h = sha256(text);
  const raw = utf8(text);
  let t = 1;
  for (let guard = 0; guard < 12; guard++) {
    const room = maxBytes - utf8(header({ letter, day, i: t, t, h, prev }) + "\n").length;
    const parts = splitUtf8(raw, room);
    if (parts.length <= t) {
      t = parts.length;
      return { hash: h, kind: p.fields.kind, day, prev, bytes: raw.length, memos: parts.map((b, k) => header({ letter, day, i: k + 1, t, h, prev }) + "\n" + dec.decode(b)) };
    }
    t = parts.length;
  }
  throw new Error("chunking did not converge");
}

const HEADER_RE = /^SM3 ([GDMAFWQI])(\d+) (\d+)\/(\d+) h:([0-9a-f]{12}) p:([0-9a-f]{12}|none)\n([\s\S]*)$/;
export function parseMemo(memo) {
  const m = HEADER_RE.exec(memo);
  return m ? { letter: m[1], kind: KINDS[m[1]], day: +m[2], i: +m[3], t: +m[4], h: m[5], prevHint: m[6], slice: m[7] } : null;
}

// memos: [{ memo, signature, blockTime, slot, signer }] oldest first.
// Only memos whose transaction was SIGNED by the journal wallet should be passed in.
export function reassemble(memos) {
  const groups = new Map();
  for (const m of memos) {
    const p = parseMemo(m.memo); if (!p) continue;
    if (!groups.has(p.h)) groups.set(p.h, { ...p, parts: new Map() });
    const g = groups.get(p.h);
    if (g.t !== p.t) continue;
    if (!g.parts.has(p.i)) g.parts.set(p.i, { slice: p.slice, signature: m.signature, blockTime: m.blockTime ?? null, slot: m.slot ?? null });
  }
  const records = [];
  for (const g of groups.values()) {
    const missing = []; const txs = []; let text = "";
    for (let i = 1; i <= g.t; i++) { const part = g.parts.get(i); if (!part) { missing.push(i); continue; } text += part.slice; txs.push({ part: i, ...part, slice: undefined }); }
    const hash = missing.length ? null : sha256(text);
    const fields = missing.length ? {} : parseRecordText(text).fields;
    records.push({ kind: g.kind, day: g.day, parts: g.t, missing, complete: !missing.length, text, hash, headerHash: g.h,
      hashMatchesHeader: !!hash && hash.startsWith(g.h), prev: fields.prev || null, date: fields.date || null, txs, firstSlot: txs[0]?.slot ?? null, firstBlockTime: txs[0]?.blockTime ?? null });
  }
  return records;
}

// Walk the chain from genesis. Returns ordered records plus a verification report.
export function verifyChain(records, { genesisHash = null } = {}) {
  const ok = records.filter((r) => r.complete && r.hashMatchesHeader);
  const bad = records.filter((r) => !(r.complete && r.hashMatchesHeader));
  const genesis = ok.find((r) => r.kind === "genesis" && (!genesisHash || r.hash === genesisHash));
  const byPrev = new Map();
  for (const r of ok) if (r.kind !== "genesis") { if (!byPrev.has(r.prev)) byPrev.set(r.prev, []); byPrev.get(r.prev).push(r); }
  const ordered = []; const used = new Set();
  const forks = [];
  if (genesis) {
    ordered.push(genesis); used.add(genesis);
    let cur = genesis.hash;
    for (;;) {
      const next = (byPrev.get(cur) || []).filter((r) => !used.has(r)).sort((a, b) => (a.firstSlot ?? 0) - (b.firstSlot ?? 0));
      if (!next.length) break;
      if (next.length > 1) forks.push({ at: cur, candidates: next.map((r) => r.hash) });
      ordered.push(next[0]); used.add(next[0]); cur = next[0].hash;
    }
  }
  const orphans = ok.filter((r) => !used.has(r));
  return { ordered, orphans, incomplete: bad, forks, genesisFound: !!genesis, head: ordered.at(-1)?.hash || null,
    valid: !!genesis && !orphans.length && !bad.length && !forks.length };
}
