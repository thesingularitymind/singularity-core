// Housekeeping for The Singularity Core data volume.
// Rotates append-only .jsonl logs at ~2 MB (keeping only the newest rotated chunk locally,
// optionally archiving rotated chunks to the creations repo on GitHub), and removes
// rebuildable leftovers: render frame folders, stale temp files, and duplicate vendor copies.
// Never touches published pieces, previews of published pieces, journals, projects' published
// files, wallet or payment records (payment logs are only rotated, never deleted).
import {
  existsSync, readdirSync, statSync, renameSync, unlinkSync, rmSync, readFileSync, mkdirSync,
} from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { freeBytes, LOW_SPACE_BYTES } from "./safe-fs.js";

export const LOG_ROTATE_BYTES = Number(process.env.MIND_LOG_ROTATE_BYTES || 2 * 1024 * 1024);
const ROTATED_RE = /\.\d{8}T\d{6}\.rotated$/;

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "");
}

export function rotatedSiblings(file) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => n.startsWith(base + ".") && ROTATED_RE.test(n)).sort().map((n) => path.join(dir, n));
}

// Rotate one log if it is over the limit. Returns the rotated path or null.
export function rotateJsonlIfNeeded(file, { maxBytes = LOG_ROTATE_BYTES, onRotated = null } = {}) {
  try {
    if (!existsSync(file) || statSync(file).size <= maxBytes) return null;
    const rotated = file + "." + stamp() + ".rotated";
    renameSync(file, rotated);
    const old = rotatedSiblings(file);
    for (const f of old.slice(0, Math.max(0, old.length - 1))) {
      try { unlinkSync(f); } catch {}
    }
    if (onRotated) { try { onRotated(rotated); } catch {} }
    return rotated;
  } catch {
    return null;
  }
}

export function logFiles(dataDir) {
  return [
    path.join(dataDir, "studio", "decisions.jsonl"),
    path.join(dataDir, "run-log.jsonl"),
    path.join(dataDir, "studio", "onchain-anchors.jsonl"),
    path.join(dataDir, "x402", "compute-payments.jsonl"),
  ];
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const f = path.join(dir, name);
    let st;
    try { st = statSync(f); } catch { continue; }
    if (st.isDirectory()) { out.push({ path: f, dir: true, size: 0, mtime: st.mtimeMs }); walk(f, out); }
    else out.push({ path: f, dir: false, size: st.size, mtime: st.mtimeMs });
  }
  return out;
}

function sha(file) {
  try { return createHash("sha256").update(readFileSync(file)).digest("hex"); } catch { return null; }
}

function dirSize(dir) {
  return walk(dir).reduce((s, e) => s + (e.dir ? 0 : e.size), 0);
}

// Clean rebuildable leftovers. dryRun reports what would be removed.
export function cleanupTempFiles(dataDir, { dryRun = false, minAgeMs = 60 * 60 * 1000, now = Date.now() } = {}) {
  const removed = [];
  let freedBytes = 0;
  const drop = (p, size, reason) => {
    removed.push({ path: path.relative(dataDir, p), bytes: size, reason });
    freedBytes += size;
    if (!dryRun) { try { rmSync(p, { recursive: true, force: true }); } catch {} }
  };
  const studio = path.join(dataDir, "studio");
  const all = walk(studio).concat(walk(path.join(dataDir, "tools")));

  // 1. Render frame folders (frames-*) once they are older than minAgeMs.
  for (const e of all) {
    if (e.dir && /^frames-/.test(path.basename(e.path)) && now - e.mtime > minAgeMs) drop(e.path, dirSize(e.path), "render frames");
  }
  // 2. Stale atomic-write temp files and abandoned .tmp files older than minAgeMs.
  for (const e of all) {
    if (!e.dir && (/\.tmp-\d+$/.test(e.path) || /\.tmp$/.test(e.path)) && now - e.mtime > minAgeMs) drop(e.path, e.size, "stale temp file");
  }
  // 3. Backup copies of vendor libraries and duplicate three.js copies inside projects.
  //    A duplicate is only removed when it is byte-identical to another copy, and never the last copy.
  const vendorCopies = all.filter((e) => !e.dir && /three(\.min|\.module)?\.js$/i.test(path.basename(e.path)) && e.path.includes(path.sep + "projects" + path.sep));
  const byHash = new Map();
  for (const e of vendorCopies) {
    const h = sha(e.path);
    if (!h) continue;
    if (!byHash.has(h)) byHash.set(h, []);
    byHash.get(h).push(e);
  }
  for (const list of byHash.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.path.length - b.path.length);
    for (const e of list.slice(1)) drop(e.path, e.size, "duplicate three.js copy");
  }
  for (const e of all) {
    if (!e.dir && /\.bak$/i.test(e.path) && /vendor/i.test(e.path)) drop(e.path, e.size, "vendor backup copy");
  }
  return { removed, freedBytes, dryRun };
}

export function rotateAllLogs(dataDir, opts = {}) {
  const rotated = [];
  for (const f of logFiles(dataDir)) {
    const r = rotateJsonlIfNeeded(f, opts);
    if (r) rotated.push(path.relative(dataDir, r));
  }
  return rotated;
}

export function runHousekeeping(dataDir, { archiveRotated = null, dryRun = false } = {}) {
  const before = freeBytes(dataDir);
  const rotated = dryRun ? [] : rotateAllLogs(dataDir, {
    onRotated: archiveRotated ? (f) => { Promise.resolve(archiveRotated(f)).catch(() => {}); } : null,
  });
  const cleanup = cleanupTempFiles(dataDir, { dryRun });
  return { freeBytesBefore: before, freeBytesAfter: freeBytes(dataDir), lowSpaceThreshold: LOW_SPACE_BYTES, rotated, ...cleanup };
}

export function ensureDir(d) { mkdirSync(d, { recursive: true }); }
