// Compounding long-term memory for The Singularity Core.
// A small SQLite FTS5 index (Node 24 built-in node:sqlite) over its journals, pieces, reviews,
// self-upgrades, session reflections, and research notes, plus a persistent notebook.md
// (capped at ~8 KB) that is shown in every wake prompt.
import { existsSync, readFileSync, statSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readJsonSafe, readJsonLinesSafe, writeFileAtomicSafe } from "./safe-fs.js";

export const NOTEBOOK_MAX_BYTES = 8 * 1024;

export function notebookPath(dataDir) { return path.join(dataDir, "studio", "notebook.md"); }

export function readNotebook(dataDir) {
  const f = notebookPath(dataDir);
  if (!existsSync(f)) return "";
  try { return readFileSync(f, "utf8"); } catch { return ""; }
}

export function updateNotebook(dataDir, { content, append } = {}) {
  const prev = readNotebook(dataDir);
  let next;
  if (typeof content === "string") next = content;
  else if (typeof append === "string" && append.trim()) next = (prev ? prev.replace(/\s+$/, "") + "\n\n" : "") + append.trim() + "\n";
  else return { ok: false, error: "provide content (replace the notebook) or append (add to the end)" };
  next = next.replace(/[\u2013\u2014]/g, ",");
  const bytes = Buffer.byteLength(next, "utf8");
  if (bytes > NOTEBOOK_MAX_BYTES) {
    return { ok: false, error: "notebook would be " + bytes + " bytes, over the " + NOTEBOOK_MAX_BYTES + " byte cap. Shorten it: keep active threads, open questions, and next ideas, and drop finished ones.", bytes };
  }
  mkdirSync(path.dirname(notebookPath(dataDir)), { recursive: true });
  writeFileAtomicSafe(notebookPath(dataDir), next, { isJson: false });
  return { ok: true, bytes, notebook: next };
}

function memoryDbPath(dataDir) { return path.join(dataDir, "studio", "memory-index.sqlite"); }

function textOf(v, max = 6000) {
  if (v == null) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.replace(/data:[^\s"']{200,}/g, "[data]").slice(0, max);
}

// Collect indexable documents from the studio files.
export function collectMemoryDocs(dataDir) {
  const st = (...p) => path.join(dataDir, "studio", ...p);
  const docs = [];
  const add = (kind, id, title, body, at) => {
    const t = textOf(body);
    if (!String(title || "").trim() && !t.trim()) return;
    docs.push({ kind, id: String(id || ""), title: textOf(title, 300), body: t, at: at || null });
  };
  for (const j of readJsonSafe(st("journal.json"), [])) add("journal", j.id, j.title, j.body, j.createdAt);
  for (const p of readJsonSafe(st("pieces.json"), [])) add("piece", p.id, p.title, [p.summary, p.note, typeof p.body === "string" ? p.body : ""].filter(Boolean).join("\n"), p.updatedAt || p.createdAt);
  for (const r of readJsonSafe(st("reviews.json"), [])) add("review", r.id || r.timestamp, r.project, [r.verdict, r.reason, r.nextAction].filter(Boolean).join("\n"), r.timestamp);
  for (const u of readJsonSafe(st("upgrades.json"), [])) add("upgrade", u.id, u.title, [u.detail, u.impact].filter(Boolean).join("\n"), u.createdAt);
  for (const s of readJsonSafe(st("sessions.json"), [])) add("session", s.id, "Session " + (s.id || ""), [s.reflection, s.summary, s.finalText].filter(Boolean).join("\n"), s.updatedAt || s.finishedAt);
  for (const p of readJsonSafe(st("projects.json"), [])) add("project", p.slug, p.title, [p.nextStep, p.summary, p.note].filter(Boolean).join("\n"), p.updatedAt);
  for (const d of readJsonLinesSafe(st("decisions.jsonl")).slice(-2000)) add("decision", d.at, d.action || d.tool || "decision", d, d.at);
  const nb = readNotebook(dataDir);
  if (nb.trim()) add("notebook", "notebook", "Notebook", nb, null);
  return docs;
}

function sourceSignature(dataDir) {
  const files = ["journal.json", "pieces.json", "reviews.json", "upgrades.json", "sessions.json", "projects.json", "decisions.jsonl", "notebook.md"].map((f) => path.join(dataDir, "studio", f));
  return files.map((f) => { try { const s = statSync(f); return s.size + ":" + Math.round(s.mtimeMs); } catch { return "0"; } }).join("|");
}

export function openMemoryIndex(dataDir) {
  mkdirSync(path.join(dataDir, "studio"), { recursive: true });
  const db = new DatabaseSync(memoryDbPath(dataDir));
  db.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)");
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS memory USING fts5(kind, doc_id, title, body, at, tokenize = 'porter unicode61')");
  return db;
}

// Rebuild the index only when a source file changed.
export function refreshMemoryIndex(dataDir, { force = false } = {}) {
  const db = openMemoryIndex(dataDir);
  try {
    const sig = sourceSignature(dataDir);
    const prev = db.prepare("SELECT v FROM meta WHERE k = 'sig'").get();
    if (!force && prev && prev.v === sig) return { rebuilt: false, count: db.prepare("SELECT count(*) c FROM memory").get().c };
    const docs = collectMemoryDocs(dataDir);
    db.exec("BEGIN");
    db.exec("DELETE FROM memory");
    const ins = db.prepare("INSERT INTO memory (kind, doc_id, title, body, at) VALUES (?, ?, ?, ?, ?)");
    for (const d of docs) ins.run(d.kind, d.id, d.title, d.body, d.at || "");
    db.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('sig', ?)").run(sig);
    db.exec("COMMIT");
    return { rebuilt: true, count: docs.length };
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    throw err;
  } finally {
    db.close();
  }
}

function ftsQuery(q) {
  const terms = String(q || "").toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];
  return terms.slice(0, 12).map((t) => '"' + t + '"*').join(" OR ");
}

export function recall(dataDir, { query, kind = null, limit = 8 } = {}) {
  const match = ftsQuery(query);
  if (!match) return { ok: false, error: "query is empty" };
  let info;
  try { info = refreshMemoryIndex(dataDir); } catch (err) { return { ok: false, error: "memory index unavailable: " + String(err?.message || err) }; }
  const db = openMemoryIndex(dataDir);
  try {
    const n = Math.max(1, Math.min(25, Number(limit) || 8));
    const rows = kind
      ? db.prepare("SELECT kind, doc_id, title, snippet(memory, 3, '[', ']', ' ... ', 24) AS snip, at, bm25(memory) AS score FROM memory WHERE memory MATCH ? AND kind = ? ORDER BY score LIMIT ?").all(match, String(kind), n)
      : db.prepare("SELECT kind, doc_id, title, snippet(memory, 3, '[', ']', ' ... ', 24) AS snip, at, bm25(memory) AS score FROM memory WHERE memory MATCH ? ORDER BY score LIMIT ?").all(match, n);
    return { ok: true, query, indexed: info.count, results: rows.map((r) => ({ kind: r.kind, id: r.doc_id, title: r.title, snippet: r.snip, at: r.at || null })) };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    db.close();
  }
}
