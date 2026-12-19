// Local memory store for the Mind's articles. One JSON file per New York date (the idempotency key).
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync, openSync, closeSync, unlinkSync, statSync, appendFileSync } from "node:fs";
import path from "node:path";

export function openStore(dir) {
  mkdirSync(path.join(dir, "articles"), { recursive: true });
  const p = (...a) => path.join(dir, ...a);
  const corrupt = [];
  // A file that exists but does not parse is corrupt. It is moved aside (kept for inspection) and the default is used;
  // the run logs it and restores memory from the site snapshot when it can.
  const readJ = (f, d) => {
    if (!existsSync(p(f))) return d;
    try { return JSON.parse(readFileSync(p(f), "utf8")); }
    catch { try { renameSync(p(f), p(f) + `.corrupt-${Date.now()}`); } catch {} corrupt.push(f); return d; }
  };
  const writeJ = (f, v) => { const tmp = p(f) + ".tmp"; writeFileSync(tmp, JSON.stringify(v, null, 2) + "\n"); renameSync(tmp, p(f)); }; // atomic
  return {
    dir, p, readJ, writeJ,
    corrupt,
    articles() {
      const out = [];
      for (const f of readdirSync(p("articles")).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort()) {
        try { out.push(JSON.parse(readFileSync(p("articles", f), "utf8"))); }
        catch { try { renameSync(p("articles", f), p("articles", f) + `.corrupt-${Date.now()}`); } catch {} corrupt.push("articles/" + f); }
      }
      return out;
    },
    has(date) { return existsSync(p("articles", `${date}.json`)); },
    trimLines(f, keep) { try { const L = readFileSync(p(f), "utf8").split("\n").filter(Boolean); if (L.length > keep) writeFileSync(p(f), L.slice(-keep).join("\n") + "\n"); } catch {} },
    trimDir(sub, keep) { try { const fs = readdirSync(p(sub)).sort(); for (const f of fs.slice(0, Math.max(0, fs.length - keep))) unlinkSync(p(sub, f)); } catch {} },
    trimSpend(keepDays = 120) { const l = readJ("spend-ledger.json", { days: {} }); const ks = Object.keys(l.days || {}).sort(); if (ks.length > keepDays) { for (const k of ks.slice(0, ks.length - keepDays)) delete l.days[k]; writeJ("spend-ledger.json", l); } },
    trimStatus(keepDays = 120) { const st = readJ("status.json", { days: {} }); const ks = Object.keys(st.days || {}).sort(); if (ks.length > keepDays) { for (const k of ks.slice(0, ks.length - keepDays)) delete st.days[k]; writeJ("status.json", st); } },
    get(date) { return readJ(path.join("articles", `${date}.json`), null); },
    put(a) { writeJ(path.join("articles", `${a.date}.json`), a); },
    status() { return readJ("status.json", { days: {} }); },
    setStatus(s) { writeJ("status.json", s); },
    log(entry) { appendFileSync(p("run-log.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); },
    notes() { return readJ("notes-to-self.json", []); },
    setNotes(n) { writeJ("notes-to-self.json", n); },
    mind() { return readJ("mind-state.json", {}); },
    setMind(m) { writeJ("mind-state.json", m); },
    banned() { return readJ("banned-phrases.json", { manual: [], mined: [] }); },
    setBanned(b) { writeJ("banned-phrases.json", b); },
    queue() { return readJ("onchain-queue.json", []); },
    setQueue(q) { writeJ("onchain-queue.json", q); },
    spend() { return readJ("spend-ledger.json", { days: {} }); },
    addSpend(date, e) { const l = this.spend(); (l.days[date] ||= []).push(e); writeJ("spend-ledger.json", l); },
    spentOn(date) { return (this.spend().days[date] || []).reduce((a, e) => a + (e.usd || 0), 0); },
  };
}

// Exclusive lock so two runs never overlap. A lock older than staleMin is treated as a crashed run.
export function acquireLock(dir, staleMin = 30) {
  const f = path.join(dir, ".lock");
  try {
    if (existsSync(f) && Date.now() - statSync(f).mtimeMs > staleMin * 60000) unlinkSync(f);
    const fd = openSync(f, "wx"); writeFileSync(fd, String(process.pid)); closeSync(fd);
    return () => { try { unlinkSync(f); } catch {} };
  } catch { return null; }
}
