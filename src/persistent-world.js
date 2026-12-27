// Persistent /world studio slot for The Singularity Core.
// The world lives at <dataDir>/world on the persistent volume and survives across sessions.
// <dataDir>/studio/projects/world is a symlink to it, so the existing project file tools and
// /api/mind/studio/projects/view/world/... serve it with no path-rule changes.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import path from "node:path";
import { readJsonSafe, writeJsonAtomicSafe } from "./safe-fs.js";
import { createGithubStorage, isSecretPath, contentTypeFor, listFilesRecursive } from "./github-storage.js";

export const WORLD_STATE_FILE = "world-state.json";
export const WORLD_VIEW_PATH = "/api/mind/studio/projects/view/world/index.html";
export const WORLD_PAGES_URL = "https://thesingularitymind.github.io/singularity-creations/world/index.html";

export function worldDir(dataDir) {
  return path.join(dataDir, "world");
}

export function defaultWorldState() {
  return {
    name: null,
    landmarks: [],
    weather: "clear",
    timeOfDay: "dusk",
    avatar: null,
    changelog: [],
    createdAt: new Date().toISOString(),
    updatedAt: null,
    publishedAt: null,
    githubCommit: null,
  };
}

// Create /data/world, its state file, and the projects/world symlink.
export function ensurePersistentWorld(dataDir) {
  const dir = worldDir(dataDir);
  mkdirSync(dir, { recursive: true });
  mkdirSync(path.join(dir, "assets"), { recursive: true });
  const statePath = path.join(dir, WORLD_STATE_FILE);
  if (!existsSync(statePath)) writeJsonAtomicSafe(statePath, defaultWorldState());
  const projectsRoot = path.join(dataDir, "studio", "projects");
  mkdirSync(projectsRoot, { recursive: true });
  const link = path.join(projectsRoot, "world");
  try {
    const st = lstatSync(link, { throwIfNoEntry: false });
    if (!st) {
      symlinkSync(dir, link, "dir");
    } else if (st.isSymbolicLink()) {
      let target = null;
      try { target = realpathSync(link); } catch { target = null; }
      if (target !== realpathSync(dir)) { rmSync(link, { force: true }); symlinkSync(dir, link, "dir"); }
    } else if (st.isDirectory() && readdirSync(link).length === 0) {
      rmSync(link, { recursive: true, force: true });
      symlinkSync(dir, link, "dir");
    }
    // A non-empty real projects/world folder is left alone; /data/world stays the source of truth.
  } catch (err) {
    console.error("[world] could not link projects/world: " + String(err && err.message || err));
  }
  return dir;
}

export function readWorldState(dataDir) {
  return readJsonSafe(path.join(worldDir(dataDir), WORLD_STATE_FILE), defaultWorldState());
}

export function updateWorldState(dataDir, patch = {}, note = null) {
  const prev = readWorldState(dataDir);
  const next = { ...prev };
  for (const k of ["name", "weather", "timeOfDay", "avatar"]) if (patch[k] !== undefined) next[k] = patch[k];
  if (Array.isArray(patch.landmarks)) next.landmarks = patch.landmarks.slice(0, 200);
  if (patch.landmark && typeof patch.landmark === "object") {
    const list = Array.isArray(next.landmarks) ? [...next.landmarks] : [];
    const id = String(patch.landmark.id || patch.landmark.name || "").trim();
    const i = list.findIndex((l) => l && String(l.id || l.name) === id);
    if (i >= 0) list[i] = { ...list[i], ...patch.landmark };
    else list.push(patch.landmark);
    next.landmarks = list.slice(0, 200);
  }
  const entry = note || patch.changelogEntry;
  if (entry) next.changelog = [...(Array.isArray(next.changelog) ? next.changelog : []), { at: new Date().toISOString(), note: String(entry).slice(0, 400) }].slice(-100);
  next.updatedAt = new Date().toISOString();
  writeJsonAtomicSafe(path.join(worldDir(dataDir), WORLD_STATE_FILE), next);
  return next;
}

function safeWorldPath(dataDir, rel) {
  const cleaned = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/^world\//, "");
  if (!cleaned) throw new Error("path is required");
  const full = path.resolve(worldDir(dataDir), cleaned);
  const r = path.relative(worldDir(dataDir), full);
  if (r.startsWith("..") || path.isAbsolute(r)) throw new Error("path escapes /world");
  if (cleaned.split("/").some((s) => s.startsWith("."))) throw new Error("hidden paths are not allowed in /world");
  return { full, rel: cleaned };
}

export function listWorldFiles(dataDir) {
  const dir = worldDir(dataDir);
  if (!existsSync(dir)) return [];
  return listFilesRecursive(dir).filter((f) => !f.rel.split("/").some((s) => s.startsWith("."))).map((f) => ({
    path: f.rel,
    bytes: f.bytes,
    url: "/api/mind/studio/projects/view/world/" + f.rel.split("/").map(encodeURIComponent).join("/"),
  }));
}

export function readWorldFile(dataDir, rel) {
  const { full, rel: clean } = safeWorldPath(dataDir, rel);
  if (!existsSync(full) || !statSync(full).isFile()) return { ok: false, error: "not found in /world: " + clean };
  const buf = readFileSync(full);
  const text = /\.(html?|js|mjs|css|json|md|txt|svg|glsl|py)$/i.test(clean);
  return text
    ? { ok: true, path: clean, content: buf.toString("utf8").slice(0, 60000), truncated: buf.length > 60000 }
    : { ok: true, path: clean, bytes: buf.length, binary: true };
}

export function writeWorldFile(dataDir, rel, content) {
  const { full, rel: clean } = safeWorldPath(dataDir, rel);
  if (typeof content !== "string" || content.length === 0) return { ok: false, error: "content must be a non-empty string" };
  if (clean === WORLD_STATE_FILE) {
    try { JSON.parse(content); } catch { return { ok: false, error: "world-state.json must be valid JSON" }; }
  }
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
  const st = readWorldState(dataDir);
  st.updatedAt = new Date().toISOString();
  writeJsonAtomicSafe(path.join(worldDir(dataDir), WORLD_STATE_FILE), st);
  return { ok: true, path: clean, bytes: Buffer.byteLength(content, "utf8"), url: "/api/mind/studio/projects/view/world/" + clean.split("/").map(encodeURIComponent).join("/") };
}

export function worldSummary(dataDir) {
  const dir = worldDir(dataDir);
  const state = existsSync(path.join(dir, WORLD_STATE_FILE)) ? readWorldState(dataDir) : null;
  const hasIndex = existsSync(path.join(dir, "index.html"));
  const files = listWorldFiles(dataDir);
  return {
    slot: "/world",
    persistent: true,
    hasIndex,
    url: hasIndex ? WORLD_VIEW_PATH : null,
    viewBase: "/api/mind/studio/projects/view/world/",
    pagesUrl: hasIndex && state && state.publishedAt ? WORLD_PAGES_URL : null,
    fileCount: files.length,
    updatedAt: state ? state.updatedAt : null,
    publishedAt: state ? state.publishedAt : null,
    state: state ? { name: state.name, weather: state.weather, timeOfDay: state.timeOfDay, avatar: state.avatar, landmarks: state.landmarks, changelog: (state.changelog || []).slice(-10) } : null,
  };
}

// Mirror /world to the creations repo under world/ (GitHub Pages serves it at WORLD_PAGES_URL).
export async function publishWorld(dataDir, { message = "Update persistent world", storage = null } = {}) {
  const dir = worldDir(dataDir);
  if (!existsSync(path.join(dir, "index.html"))) return { ok: false, error: "/world/index.html does not exist yet. Write the world entry page first." };
  const gh = storage || createGithubStorage({ dataDir });
  if (!gh.enabled) return { ok: false, skipped: true, error: "GitHub creations storage is not configured" };
  const files = listFilesRecursive(dir).filter((f) => !f.rel.split("/").some((s) => s.startsWith(".")) && !isSecretPath(f.rel) && f.bytes <= 50 * 1024 * 1024);
  const entries = files.map((f) => ({ key: "world/" + f.rel, repoPath: "world/" + f.rel, content: readFileSync(f.localPath), contentType: contentTypeFor(f.rel) }));
  const up = await gh.upload(entries, { message: String(message).slice(0, 120) });
  if (up.ok) {
    const st = readWorldState(dataDir);
    st.publishedAt = new Date().toISOString();
    st.githubCommit = up.commit || null;
    writeJsonAtomicSafe(path.join(dir, WORLD_STATE_FILE), st);
  }
  return { ...up, files: (up.files || []).length, url: WORLD_VIEW_PATH, pagesUrl: WORLD_PAGES_URL };
}
