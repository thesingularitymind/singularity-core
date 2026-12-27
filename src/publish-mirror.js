// Publish-time cover check and automatic GitHub mirror for The Singularity Core.
import { existsSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createGithubStorage, isSecretPath, contentTypeFor, listFilesRecursive } from "./github-storage.js";
import { publishWorld, worldDir } from "./persistent-world.js";

function pngLooksBlank(buf) {
  return !buf || buf.length < 5500;
}

function imageLooksReal(file) {
  try {
    if (!existsSync(file) || !statSync(file).isFile()) return false;
    const buf = readFileSync(file);
    if (buf.length < 2000) return false;
    const png = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50;
    if (png && pngLooksBlank(buf)) return false;
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

// Make sure a published piece has a real, non-blank cover/preview image.
// Order: explicit coverImage, existing preview screenshot, fresh headless Chromium capture
// of the HTML (or of a title card for non-visual entries).
export async function ensurePublishCover({ piece, projDir, coverRel, studioStore, renderHtml }) {
  const prevPng = studioStore.path("previews", piece.id + ".png");
  if (coverRel) {
    const coverFull = path.join(projDir, coverRel);
    if (imageLooksReal(coverFull)) {
      if (!existsSync(prevPng) || !imageLooksReal(prevPng)) {
        mkdirSync(path.dirname(prevPng), { recursive: true });
        writeFileSync(prevPng, readFileSync(coverFull));
        piece.previewUrl = "/api/mind/studio/preview/" + piece.id + ".png";
      }
      return { ok: true, cover: "coverImage" };
    }
    return { ok: false, error: "coverImage is missing or blank: " + coverRel };
  }
  if (imageLooksReal(prevPng)) return { ok: true, cover: "preview" };

  let html = piece.html || null;
  if (!html && piece.imageDataUri) html = "<!doctype html><html><body style=\"margin:0;background:#060504\"><img src=\"" + piece.imageDataUri + "\" style=\"width:100vw;height:100vh;object-fit:contain\"></body></html>";
  if (!html) {
    const text = String(piece.body || piece.summary || "").slice(0, 1400);
    html = "<!doctype html><html><body style=\"margin:0;background:#0b0806;color:#f3c77a;font-family:Georgia,serif;padding:72px;box-sizing:border-box\"><div style=\"font-size:22px;letter-spacing:.2em;opacity:.7\">THE SINGULARITY CORE</div><h1 style=\"font-size:64px;margin:28px 0\">" + escapeHtml(piece.title) + "</h1><p style=\"font-size:26px;line-height:1.45;color:#e8dcc8\">" + escapeHtml(text) + "</p></body></html>";
  }
  for (const waitMs of [2500, 5000]) {
    const r = await renderHtml(html, { width: 1280, height: 720, waitMs, screenshotPath: prevPng });
    if (r && !r.skipped && imageLooksReal(prevPng)) {
      piece.previewUrl = "/api/mind/studio/preview/" + piece.id + ".png";
      return { ok: true, cover: "captured", bytes: statSync(prevPng).size };
    }
    if (r && r.skipped) break;
  }
  return { ok: false, error: "No real non-blank cover screenshot could be captured for this piece. Fix the scene so it renders visibly (lighting, camera, assets), or pass coverImage with a real image, then publish again." };
}

// Mirror a newly published piece (metadata, preview, cover, project files) to the creations repo.
export async function mirrorPublishedPiece({ dataDir, piece, projDir, studioStore, storage = null }) {
  const gh = storage || createGithubStorage({ dataDir });
  if (!gh.enabled) return { ok: false, skipped: true, reason: "GitHub creations storage is not configured" };
  const entries = [];
  const meta = { ...piece };
  for (const k of ["html", "imageDataUri", "mediaDataUri", "modelDataUri", "downloadDataUri"]) {
    if (typeof meta[k] === "string" && meta[k].length > 0) {
      const field = k;
      let content, ext;
      if (meta[k].startsWith("data:")) {
        const m = meta[k].match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
        content = m && m[2] ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m ? m[3] : ""), "utf8");
        ext = field === "html" ? "html" : (m && /png/.test(m[1] || "") ? "png" : m && /jpe?g/.test(m[1] || "") ? "jpg" : m && /webp/.test(m[1] || "") ? "webp" : m && /mp4/.test(m[1] || "") ? "mp4" : m && /webm/.test(m[1] || "") ? "webm" : m && /gltf-binary/.test(m[1] || "") ? "glb" : "bin");
      } else {
        content = Buffer.from(meta[k], "utf8");
        ext = "html";
      }
      const rp = "pieces/" + piece.id + "/" + field + "." + ext;
      entries.push({ key: rp, repoPath: rp, content, contentType: contentTypeFor(rp) });
      delete meta[field];
    }
  }
  if (typeof meta.body === "string" && meta.body.length > 64 * 1024) {
    const rp = "pieces/" + piece.id + "/body.txt";
    entries.push({ key: rp, repoPath: rp, content: Buffer.from(meta.body, "utf8"), contentType: "text/plain; charset=utf-8" });
  }
  entries.push({ key: "pieces/" + piece.id + "/piece.json", repoPath: "pieces/" + piece.id + "/piece.json", content: Buffer.from(JSON.stringify(meta, null, 2) + "\n"), contentType: "application/json" });
  const prev = studioStore.path("previews", piece.id + ".png");
  if (existsSync(prev)) entries.push({ key: "previews/" + piece.id + ".png", repoPath: "previews/" + piece.id + ".png", content: readFileSync(prev) });
  const world = path.resolve(worldDir(dataDir));
  const isWorld = piece.project === "world" || (projDir && existsSync(projDir) && path.resolve(projDir) === world);
  if (projDir && existsSync(projDir) && !isWorld) {
    for (const f of listFilesRecursive(projDir)) {
      if (f.rel.split("/").some((s) => s.startsWith(".") || s === "node_modules" || s === "__pycache__")) continue;
      if (isSecretPath(f.rel) || f.bytes > 50 * 1024 * 1024) continue;
      const rp = "projects/" + piece.project + "/" + f.rel;
      entries.push({ key: rp, repoPath: rp, content: readFileSync(f.localPath), contentType: contentTypeFor(f.rel) });
    }
  }
  const up = await gh.upload(entries, { message: "Publish " + piece.id + (piece.title ? ": " + String(piece.title).slice(0, 60) : "") });
  let worldMirror = null;
  if (isWorld) worldMirror = await publishWorld(dataDir, { message: "Update persistent world (" + piece.id + ")", storage: gh });
  return { ok: up.ok, commit: up.commit || null, files: entries.length, world: worldMirror ? { ok: worldMirror.ok, commit: worldMirror.commit || null } : undefined, error: up.ok ? undefined : (up.error || up.reason) };
}
