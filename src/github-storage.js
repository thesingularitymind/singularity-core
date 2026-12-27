// GitHub storage offload and publishing for The Singularity Core.
// Uses a dedicated token (CORE_CREATIONS_GITHUB_TOKEN) scoped to the creations repo
// (CORE_CREATIONS_REPO, default thesingularitymind/singularity-creations), separate from any
// other GitHub token. Everything no-ops cleanly when the token is not set.
//
// Files are committed through the Git Data API (blobs + one tree + one commit), so a batch of
// files is a single commit. manifest.json in the repo maps each logical key
// (e.g. "projects/gyroid-dusk/gyroid.obj", "previews/art-x.png", "pieces/art-x/image.png")
// to its repo path, sha256, size, and content type. A local file is only removed after it is
// downloaded back from GitHub and its sha256 matches.
import { existsSync, readFileSync, statSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { readJsonSafe, writeJsonAtomicSafe } from "./safe-fs.js";

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const API = "https://api.github.com";

const CONTENT_TYPES = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8",
  js: "application/javascript; charset=utf-8", mjs: "application/javascript; charset=utf-8", json: "application/json",
  md: "text/markdown; charset=utf-8", txt: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml",
  mp4: "video/mp4", webm: "video/webm", gif2: "image/gif", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg",
  glb: "model/gltf-binary", gltf: "model/gltf+json", obj: "text/plain; charset=utf-8", stl: "model/stl",
  wasm: "application/wasm", pdf: "application/pdf", zip: "application/zip",
};

export function contentTypeFor(p) {
  const ext = path.extname(String(p)).slice(1).toLowerCase();
  return CONTENT_TYPES[ext] || "application/octet-stream";
}

export function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export function githubConfig(env = process.env) {
  const token = String(env.CORE_CREATIONS_GITHUB_TOKEN || "").trim();
  const repo = String(env.CORE_CREATIONS_REPO || "thesingularitymind/singularity-creations").trim();
  const branch = String(env.CORE_CREATIONS_BRANCH || "main").trim();
  const repoOk = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo);
  const ok = Boolean(token) && repoOk;
  // Public repos can be read from raw.githubusercontent.com with no token.
  return { enabled: ok, readable: repoOk, token, repo, branch };
}

export function localManifestPath(dataDir) {
  return path.join(dataDir, "github-manifest.json");
}

export function loadLocalManifest(dataDir) {
  const m = readJsonSafe(localManifestPath(dataDir), null);
  return m && typeof m === "object" && m.files ? m : { version: 1, repo: null, branch: null, files: {}, pieces: {} };
}

function saveLocalManifest(dataDir, m) {
  m.updatedAt = new Date().toISOString();
  writeJsonAtomicSafe(localManifestPath(dataDir), m);
}

export function cleanRepoPath(p) {
  const s = String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!s || s.includes("\0")) return null;
  const parts = s.split("/").filter(Boolean);
  if (parts.some((seg) => seg === ".." || seg === "." || seg.startsWith(".git"))) return null;
  return parts.join("/");
}

const SECRET_PATH_RE = /(?:^|\/)(?:\.env[^/]*|.*(?:secret|token|private[_-]?key|credential|keypair|wallet)[^/]*)$/i;

export function isSecretPath(p) {
  return SECRET_PATH_RE.test(String(p || ""));
}

export function createGithubStorage({ dataDir, env = process.env, fetchImpl = fetch, log = () => {} } = {}) {
  const cfg = githubConfig(env);
  const headers = (extra = {}) => ({
    accept: "application/vnd.github+json",
    "user-agent": "SingularityCore-Storage/1.0",
    "x-github-api-version": "2022-11-28",
    ...(cfg.token ? { authorization: "Bearer " + cfg.token } : {}),
    ...extra,
  });

  async function api(method, urlPath, body = null) {
    const res = await fetchImpl(API + urlPath, {
      method,
      headers: headers(body ? { "content-type": "application/json" } : {}),
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { ok: res.ok, status: res.status, json, text };
  }

  async function getRef() {
    const r = await api("GET", "/repos/" + cfg.repo + "/git/ref/heads/" + encodeURIComponent(cfg.branch));
    if (r.status === 404 || r.status === 409) return null; // missing branch or empty repo
    if (!r.ok) throw new Error("GitHub ref HTTP " + r.status);
    return r.json?.object?.sha || null;
  }

  async function ensureRepoReady() {
    const head = await getRef();
    if (head) return head;
    // Empty repo: create the branch with a README through the Contents API.
    const init = await api("PUT", "/repos/" + cfg.repo + "/contents/README.md", {
      message: "Initialize creations archive",
      content: Buffer.from("# The Singularity Core creations\n\nPublished creations, project files, and archives from The Singularity Core.\n").toString("base64"),
      branch: cfg.branch,
    });
    if (!init.ok && init.status !== 422) throw new Error("GitHub init HTTP " + init.status);
    return await getRef();
  }

  // Commit a list of { repoPath, content: Buffer } in one commit.
  async function commitFiles(files, message) {
    if (!cfg.enabled) return { ok: false, skipped: true, reason: "CORE_CREATIONS_GITHUB_TOKEN not set" };
    for (const f of files) {
      if (f.content.length > MAX_UPLOAD_BYTES) throw new Error(f.repoPath + " is larger than 50 MiB");
    }
    const head = await ensureRepoReady();
    if (!head) throw new Error("could not resolve branch " + cfg.branch);
    const headCommit = await api("GET", "/repos/" + cfg.repo + "/git/commits/" + head);
    if (!headCommit.ok) throw new Error("GitHub commit HTTP " + headCommit.status);
    const baseTree = headCommit.json.tree.sha;
    const tree = [];
    for (const f of files) {
      const blob = await api("POST", "/repos/" + cfg.repo + "/git/blobs", { content: f.content.toString("base64"), encoding: "base64" });
      if (!blob.ok) throw new Error("GitHub blob HTTP " + blob.status + " for " + f.repoPath);
      tree.push({ path: f.repoPath, mode: "100644", type: "blob", sha: blob.json.sha });
    }
    const newTree = await api("POST", "/repos/" + cfg.repo + "/git/trees", { base_tree: baseTree, tree });
    if (!newTree.ok) throw new Error("GitHub tree HTTP " + newTree.status);
    const commit = await api("POST", "/repos/" + cfg.repo + "/git/commits", { message, tree: newTree.json.sha, parents: [head] });
    if (!commit.ok) throw new Error("GitHub create commit HTTP " + commit.status);
    const upd = await api("PATCH", "/repos/" + cfg.repo + "/git/refs/heads/" + encodeURIComponent(cfg.branch), { sha: commit.json.sha, force: false });
    if (!upd.ok) throw new Error("GitHub update ref HTTP " + upd.status);
    return { ok: true, commit: commit.json.sha };
  }

  async function fetchRemoteManifest() {
    if (cfg.token) {
      const r = await api("GET", "/repos/" + cfg.repo + "/contents/manifest.json?ref=" + encodeURIComponent(cfg.branch));
      if (r.ok && r.json?.content) {
        try { return JSON.parse(Buffer.from(r.json.content, "base64").toString("utf8")); } catch { return null; }
      }
    }
    const buf = await downloadPublic("manifest.json");
    if (!buf) return null;
    try { return JSON.parse(buf.toString("utf8")); } catch { return null; }
  }

  async function downloadPublic(repoPath) {
    const clean = cleanRepoPath(repoPath);
    if (!clean || !cfg.readable) return null;
    const raw = "https://raw.githubusercontent.com/" + cfg.repo + "/" + encodeURIComponent(cfg.branch) + "/" + clean.split("/").map(encodeURIComponent).join("/");
    const res = await fetchImpl(raw, { signal: AbortSignal.timeout(60000), headers: { "user-agent": "SingularityCore-Storage/1.0" } });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }

  // Download bytes back from GitHub (raw media type through the API, works for private repos too).
  async function download(repoPath) {
    const clean = cleanRepoPath(repoPath);
    if (!clean) return null;
    if (cfg.token) {
      const res = await fetchImpl(API + "/repos/" + cfg.repo + "/contents/" + clean.split("/").map(encodeURIComponent).join("/") + "?ref=" + encodeURIComponent(cfg.branch), {
        headers: headers({ accept: "application/vnd.github.raw" }),
        signal: AbortSignal.timeout(60000),
      });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
    }
    return await downloadPublic(clean);
  }

  async function verify(repoPath, expectedSha) {
    const buf = await download(repoPath);
    return Boolean(buf) && sha256(buf) === expectedSha;
  }

  /**
   * Upload entries: [{ key, repoPath?, content: Buffer, contentType? , kind? }]
   * Updates manifest.json in the same commit and the local manifest cache.
   */
  async function upload(entries, { message = "Archive creations" } = {}) {
    if (!cfg.enabled) return { ok: false, skipped: true, reason: "GitHub creations storage is not configured (CORE_CREATIONS_GITHUB_TOKEN not set)" };
    const manifest = loadLocalManifest(dataDir);
    const remote = await fetchRemoteManifest().catch(() => null);
    if (remote && remote.files) {
      manifest.files = { ...remote.files, ...manifest.files };
      manifest.pieces = { ...(remote.pieces || {}), ...(manifest.pieces || {}) };
    }
    manifest.repo = cfg.repo;
    manifest.branch = cfg.branch;
    manifest.pieces ||= {};
    const files = [];
    const done = [];
    for (const e of entries) {
      const repoPath = cleanRepoPath(e.repoPath || e.key);
      const key = cleanRepoPath(e.key || e.repoPath);
      if (!repoPath || !key) throw new Error("invalid path: " + (e.repoPath || e.key));
      if (isSecretPath(repoPath)) throw new Error("refusing to upload secret-looking file: " + repoPath);
      const content = Buffer.isBuffer(e.content) ? e.content : Buffer.from(e.content);
      files.push({ repoPath, content });
      const rec = { path: repoPath, sha256: sha256(content), bytes: content.length, contentType: e.contentType || contentTypeFor(repoPath), updatedAt: new Date().toISOString() };
      manifest.files[key] = rec;
      done.push({ key, ...rec });
    }
    files.push({ repoPath: "manifest.json", content: Buffer.from(JSON.stringify(manifest, null, 2) + "\n") });
    const c = await commitFiles(files, message);
    if (!c.ok) return c;
    saveLocalManifest(dataDir, manifest);
    log("github upload commit " + c.commit + " (" + done.length + " files)");
    return { ok: true, commit: c.commit, files: done };
  }

  // Upload local files and, if removeLocal is true, delete each local copy only after sha256 verification.
  async function offloadLocalFiles(items, { removeLocal = false, message = "Offload files from /data" } = {}) {
    const up = await upload(items.map((it) => ({ key: it.key, repoPath: it.repoPath, content: readFileSync(it.localPath) })), { message });
    if (!up.ok) return up;
    const results = [];
    for (const it of items) {
      const key = cleanRepoPath(it.key);
      const rec = loadLocalManifest(dataDir).files[key];
      const localSha = sha256(readFileSync(it.localPath));
      const verified = rec && rec.sha256 === localSha && (await verify(rec.path, localSha));
      let removed = false;
      if (verified && removeLocal && it.removable !== false) {
        try { unlinkSync(it.localPath); removed = true; } catch {}
      }
      results.push({ key, localPath: it.localPath, verified: Boolean(verified), removed });
    }
    return { ok: true, commit: up.commit, results };
  }

  function lookup(key) {
    const m = loadLocalManifest(dataDir);
    return m.files[cleanRepoPath(key) || ""] || null;
  }

  // Fetch an offloaded file by logical key. Returns { buf, contentType } or null.
  async function fetchByKey(key) {
    if (!cfg.readable) return null;
    let rec = lookup(key);
    if (!rec) {
      const remote = await fetchRemoteManifest().catch(() => null);
      if (remote && remote.files) {
        const merged = loadLocalManifest(dataDir);
        merged.files = { ...(remote.files || {}), ...(merged.files || {}) };
        merged.pieces = { ...(remote.pieces || {}), ...(merged.pieces || {}) };
        merged.repo = remote.repo || cfg.repo;
        merged.branch = remote.branch || cfg.branch;
        saveLocalManifest(dataDir, merged);
        rec = merged.files[cleanRepoPath(key) || ""];
      }
    }
    if (!rec) return null;
    const buf = await download(rec.path);
    if (!buf) return null;
    if (rec.sha256 && sha256(buf) !== rec.sha256) {
      log("github fetch sha mismatch for " + key);
      return null;
    }
    return { buf, contentType: rec.contentType || contentTypeFor(rec.path) };
  }

  async function enablePages() {
    if (!cfg.enabled) return { ok: false, skipped: true };
    const cur = await api("GET", "/repos/" + cfg.repo + "/pages");
    const url = "https://" + cfg.repo.split("/")[0].toLowerCase() + ".github.io/" + cfg.repo.split("/")[1] + "/";
    if (cur.ok) return { ok: true, url: cur.json?.html_url || url, alreadyEnabled: true };
    const r = await api("POST", "/repos/" + cfg.repo + "/pages", { source: { branch: cfg.branch, path: "/" } });
    if (r.ok || r.status === 409) return { ok: true, url: r.json?.html_url || url };
    return { ok: false, status: r.status, error: "GitHub Pages could not be enabled with this token (HTTP " + r.status + ")" };
  }

  async function archiveRotatedLog(file) {
    if (!cfg.enabled || !existsSync(file)) return { ok: false, skipped: true };
    const name = path.basename(file);
    const key = "archive/logs/" + name;
    const r = await upload([{ key, repoPath: key, content: readFileSync(file), contentType: "application/x-ndjson" }], { message: "Archive rotated log " + name });
    if (r.ok && (await verify(key, sha256(readFileSync(file))))) {
      try { unlinkSync(file); } catch {}
    }
    return r;
  }

  return {
    config: cfg,
    enabled: cfg.enabled,
    readable: cfg.readable,
    upload,
    offloadLocalFiles,
    download,
    verify,
    lookup,
    fetchByKey,
    enablePages,
    archiveRotatedLog,
    loadManifest: () => loadLocalManifest(dataDir),
    saveManifest: (m) => saveLocalManifest(dataDir, m),
  };
}

// ---------- piece payload offload ----------
// Heavy inline payloads inside pieces.json (html, body, base64 data URIs) are written out as
// files, uploaded, verified, and then replaced in pieces.json by an offloaded marker.
const PIECE_FIELDS = [
  ["html", "html", "html"],
  ["body", "body", "txt"],
  ["imageDataUri", "image", null],
  ["mediaDataUri", "media", null],
  ["modelDataUri", "model", null],
  ["downloadDataUri", "download", null],
];

function extForMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  if (m.includes("svg")) return "svg";
  if (m.includes("mp4")) return "mp4";
  if (m.includes("webm")) return "webm";
  if (m.includes("gltf-binary") || m.includes("glb")) return "glb";
  if (m.includes("gltf")) return "gltf";
  if (m.includes("mpeg")) return "mp3";
  if (m.includes("wav")) return "wav";
  return "bin";
}

export function extractPiecePayloads(piece, { minBytes = 0 } = {}) {
  const out = [];
  for (const [field, name, ext] of PIECE_FIELDS) {
    const v = piece?.[field];
    if (typeof v !== "string" || !v) continue;
    let content, contentType, e = ext;
    const dm = v.match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/);
    if (dm && field.endsWith("DataUri")) {
      content = dm[2] ? Buffer.from(dm[3], "base64") : Buffer.from(decodeURIComponent(dm[3]), "utf8");
      contentType = dm[1] || "application/octet-stream";
      e = extForMime(contentType);
    } else {
      content = Buffer.from(v, "utf8");
      contentType = field === "html" ? "text/html; charset=utf-8" : "text/plain; charset=utf-8";
    }
    if (content.length < minBytes) continue;
    const key = "pieces/" + piece.id + "/" + name + "." + e;
    out.push({ field, key, content, contentType, dataUriMime: dm && field.endsWith("DataUri") ? (dm[1] || "application/octet-stream") : null });
  }
  return out;
}

export function listFilesRecursive(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const f = path.join(dir, name);
    const st = statSync(f);
    if (st.isDirectory()) listFilesRecursive(f, base, out);
    else out.push({ localPath: f, rel: path.relative(base, f).split(path.sep).join("/"), bytes: st.size, mtime: st.mtimeMs });
  }
  return out;
}

export { mkdirSync, writeFileSync };

// Offload heavy inline piece payloads. piecesStore is the studio store (pieces(), savePiece()).
export async function offloadPieces(storage, studioStore, { minBytes = 64 * 1024, dryRun = false } = {}) {
  const piecesFile = studioStore.path("pieces.json");
  const pieces = readJsonSafe(piecesFile, []);
  const plan = [];
  for (const piece of Array.isArray(pieces) ? pieces : []) {
    if (!piece || !piece.id) continue;
    for (const p of extractPiecePayloads(piece, { minBytes })) plan.push({ piece, ...p });
  }
  const totalBytes = plan.reduce((s, p) => s + p.content.length, 0);
  if (dryRun || !plan.length) return { ok: true, dryRun, planned: plan.map((p) => ({ id: p.piece.id, field: p.field, key: p.key, bytes: p.content.length })), totalBytes };
  if (!storage.enabled) return { ok: false, skipped: true, reason: "GitHub creations storage is not configured" };
  const up = await storage.upload(plan.map((p) => ({ key: p.key, repoPath: p.key, content: p.content, contentType: p.contentType })), { message: "Offload " + plan.length + " piece payloads" });
  if (!up.ok) return up;
  const manifest = storage.loadManifest();
  manifest.pieces ||= {};
  const stripped = [];
  for (const p of plan) {
    const verified = await storage.verify(p.key, sha256(p.content));
    if (!verified) { stripped.push({ id: p.piece.id, field: p.field, verified: false }); continue; }
    manifest.pieces[p.piece.id] ||= {};
    manifest.pieces[p.piece.id][p.field] = { key: p.key, dataUriMime: p.dataUriMime, contentType: p.contentType, sha256: sha256(p.content), bytes: p.content.length };
    stripped.push({ id: p.piece.id, field: p.field, verified: true });
  }
  storage.saveManifest(manifest);
  // Rewrite pieces.json without the verified payloads.
  const fresh = readJsonSafe(piecesFile, []);
  for (const s of stripped) {
    if (!s.verified) continue;
    const pc = fresh.find((x) => x.id === s.id);
    if (pc) delete pc[s.field];
  }
  writeJsonAtomicSafe(piecesFile, fresh);
  return { ok: true, commit: up.commit, stripped, totalBytes };
}

export function pieceOffloadRecord(dataDir, pieceId) {
  const m = loadLocalManifest(dataDir);
  return (m.pieces && m.pieces[pieceId]) || null;
}
