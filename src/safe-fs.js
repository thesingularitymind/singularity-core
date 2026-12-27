// Safe file helpers for The Singularity Core persistent store.
// Atomic writes (temp file + fsync + rename), a .bak copy of the previous good file,
// a free-space guard so a nearly full volume never truncates JSON, and tolerant JSON reads.
import {
  existsSync, readFileSync, writeFileSync, renameSync, copyFileSync, openSync, fsyncSync, closeSync,
  statfsSync, mkdirSync, statSync, unlinkSync, appendFileSync,
} from "node:fs";
import path from "node:path";

export const LOW_SPACE_BYTES = Number(process.env.MIND_LOW_SPACE_BYTES || 10 * 1024 * 1024);

export function freeBytes(dir) {
  try {
    const s = statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Infinity;
  }
}

export function isLowSpace(dir, threshold = LOW_SPACE_BYTES) {
  return freeBytes(dir) < threshold;
}

function fsyncFile(file) {
  try {
    const fd = openSync(file, "r");
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } catch {}
}

// Optional hook the server sets so a low-space write can try cleanup first.
let lowSpaceCleanup = null;
export function setLowSpaceCleanup(fn) { lowSpaceCleanup = typeof fn === "function" ? fn : null; }

export class LowSpaceError extends Error {
  constructor(message) { super(message); this.name = "LowSpaceError"; this.code = "low_space"; }
}

// Write text atomically. Before replacing an existing file that still parses (when it is JSON),
// keep it as <file>.bak. Throws LowSpaceError (leaving the original untouched) if space stays critical.
export function writeFileAtomicSafe(file, text, { backup = true, checkSpace = true, isJson = true } = {}) {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  if (checkSpace && isLowSpace(dir)) {
    if (lowSpaceCleanup) { try { lowSpaceCleanup(dir); } catch {} }
    if (isLowSpace(dir)) {
      throw new LowSpaceError("free space on " + dir + " is below " + Math.round(LOW_SPACE_BYTES / 1048576) + " MB; refusing to write " + path.basename(file) + " so the existing file stays intact");
    }
  }
  const tmp = file + ".tmp-" + process.pid;
  writeFileSync(tmp, text);
  fsyncFile(tmp);
  if (backup && existsSync(file)) {
    let good = true;
    if (isJson) { try { JSON.parse(readFileSync(file, "utf8")); } catch { good = false; } }
    if (good) { try { copyFileSync(file, file + ".bak"); } catch {} }
  }
  renameSync(tmp, file);
}

export function writeJsonAtomicSafe(file, value, opts = {}) {
  writeFileAtomicSafe(file, JSON.stringify(value, null, 2), { ...opts, isJson: true });
}

// Read JSON with fallback: file -> file.bak -> default. A corrupt file is kept aside as
// <file>.corrupt-<ts> for inspection instead of being lost, and nothing throws.
export function readJsonSafe(file, def, { onRecover = null } = {}) {
  if (!existsSync(file)) {
    if (existsSync(file + ".bak")) {
      try {
        const v = JSON.parse(readFileSync(file + ".bak", "utf8"));
        if (onRecover) onRecover({ file, from: "bak", missing: true });
        return v;
      } catch {}
    }
    return def;
  }
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    try { copyFileSync(file, file + ".corrupt-" + Date.now()); } catch {}
    if (existsSync(file + ".bak")) {
      try {
        const v = JSON.parse(readFileSync(file + ".bak", "utf8"));
        try { copyFileSync(file + ".bak", file); } catch {}
        console.error("[safe-fs] recovered " + path.basename(file) + " from .bak (" + String(err?.message || err).slice(0, 120) + ")");
        if (onRecover) onRecover({ file, from: "bak" });
        return v;
      } catch {}
    }
    console.error("[safe-fs] " + path.basename(file) + " is corrupt and has no usable .bak; using default (" + String(err?.message || err).slice(0, 120) + ")");
    if (onRecover) onRecover({ file, from: "default" });
    return def;
  }
}

// Read JSON Lines, skipping unparsable lines instead of throwing.
export function readJsonLinesSafe(file) {
  if (!existsSync(file)) return [];
  const out = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch {}
  }
  return out;
}

export function fileSize(file) {
  try { return statSync(file).size; } catch { return 0; }
}

export { appendFileSync, unlinkSync };
