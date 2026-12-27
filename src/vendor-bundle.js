// Local vendor & asset bundler for sandboxed Mind creations.
// Resolves ./vendor/<file> and ./assets/<file> into self-contained HTML so creations run
// inside <iframe sandbox="allow-scripts" srcdoc="..."> with zero external network requests.
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { STRICT_CSP } from "./safety-gate.js";

export const ALLOWED_VENDORS = new Set([
  "three.min.js",
  "phaser.min.js",
  "mind-noise.js",
  "mind-audio.js",
  "mind-hud.js",
  // 3D realism world kit
  "fastnoise-lite.js",
  "meshoptimizer.js",
  "recast-navigation.js",
  "rapier3d.js",
  "three-postfx.js",
  "mind-world-kit.js",
]);

const MIME_MAP = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".bin": "application/octet-stream",
  ".hdr": "application/octet-stream",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".json": "application/json",
};

function safeResolve(baseDir, relPath) {
  const cleaned = String(relPath || "").replace(/^\.?\//, "");
  const full = path.resolve(baseDir, cleaned);
  const rel = path.relative(path.resolve(baseDir), full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return full;
}

// The Core's project copies of three.min.js replaced fetch with a rejecting stub
// (window.__noFetch = () => Promise.reject("network disabled")) to satisfy the old no-fetch rule.
// That also broke loading local .glb and texture files. Restore a local-only loader: data:, blob:,
// and relative / same-origin URLs load normally; absolute http(s) and protocol-relative URLs to other
// hosts stay rejected, and the sandbox CSP still governs what the browser will actually fetch.
export const LOCAL_FETCH_SHIM =
  "window.__noFetch=function(u,o){try{var s=typeof u===\"string\"?u:(u&&u.url)||String(u||\"\");" +
  "var ok=/^(data:|blob:)/i.test(s);if(!ok){var m=/^(?:[a-z][a-z0-9+.-]*:)?\\/\\//i.test(s);" +
  "var sch=/^[a-z][a-z0-9+.-]*:/i.test(s);if(!m&&!sch)ok=true;else if(!m){ok=false;}else{try{var a=new URL(s,location.href);" +
  "ok=(location.origin!==\"null\"&&a.origin===location.origin);}catch(e){ok=false;}}}if(ok)return fetch(u,o);}" +
  "catch(e){}return Promise.reject(new Error(\"network disabled\"));};";

const NOFETCH_STUB_RE =
  /window\.__noFetch\s*=\s*function\s*\(\s*\)\s*\{\s*return\s+Promise\.reject\(\s*new\s+Error\(\s*["']network disabled["']\s*\)\s*\)\s*;?\s*\}\s*;?/g;

export function repairNoFetchStub(text) {
  return String(text || "").replace(NOFETCH_STUB_RE, LOCAL_FETCH_SHIM);
}

function insideRoot(root, full) {
  if (!root) return true;
  const rel = path.relative(path.resolve(root), full);
  return !(rel.startsWith("..") || path.isAbsolute(rel));
}

function resolveLocal(entryDir, projectRoot, relPath) {
  const raw = String(relPath || "").split(/[?#]/)[0];
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//")) return null;
  const full = path.resolve(entryDir, raw.replace(/^\/(?!\/)/, ""));
  if (!insideRoot(projectRoot, full)) return null;
  try {
    if (!existsSync(full) || !statSync(full).isFile()) return null;
  } catch {
    return null;
  }
  return full;
}

function sniffMime(buf, fallback) {
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buf.length >= 4 && buf.toString("ascii", 0, 4) === "glTF") return "model/gltf-binary";
  return fallback;
}

export function bundleCreationHtml(sourceHtml, { vendorDir, projectDir = null, entryDir = null, projectRoot = null } = {}) {
  let html = String(sourceHtml || "");
  const inlinedVendors = [];
  const inlinedAssets = [];

  // 1. Inline <script src="./vendor/xxx.js"></script> (also accepts /mind/studio/vendor/xxx.js or vendor/xxx.js)
  if (vendorDir) {
    html = html.replace(
      /<script\b([^>]*)\bsrc\s*=\s*["'](?:\.?\/|\/mind\/studio\/)?vendor\/([A-Za-z0-9_.-]+\.js)["']([^>]*)>\s*<\/script>/gi,
      (full, pre, fileName) => {
        if (!ALLOWED_VENDORS.has(fileName)) return full;
        const fullPath = safeResolve(vendorDir, fileName);
        if (!fullPath || !existsSync(fullPath)) return full;
        const js = readFileSync(fullPath, "utf8").replace(/<\/script>/gi, "<\\/script>");
        inlinedVendors.push(fileName);
        return `<script data-mind-vendor="${fileName}">\n${js}\n</script>`;
      }
    );
  }

  // 1b. Inline local project scripts referenced by relative src (e.g. <script src="./three.min.js">),
  // resolving relative to the entry HTML's own folder, and never escaping the project root.
  const baseDir = entryDir || projectDir;
  const rootDir = projectRoot || projectDir;
  if (baseDir) {
    html = html.replace(
      /<script\b([^>]*)\bsrc\s*=\s*["']([^"']+\.js)["']([^>]*)>\s*<\/script>/gi,
      (full, pre, src) => {
        if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(src) || /^(?:data|blob):/i.test(src)) return full;
        if (/(?:^|\/)vendor\/[A-Za-z0-9_.-]+\.js$/i.test(src)) return full;
        const fp = resolveLocal(baseDir, rootDir, src);
        if (!fp) return full;
        const js = readFileSync(fp, "utf8").replace(/<\/script>/gi, "<\\/script>");
        inlinedVendors.push(src);
        return `<script data-mind-vendor="${path.basename(fp)}">\n${js}\n</script>`;
      }
    );
  }

  // 2. Inline local project assets: ./assets/<file> in src="..." or JS string literals "./assets/<file>"
  if (projectDir) {
    const replaceAsset = (full, quote, fileName) => {
      const fullPath = safeResolve(path.join(projectDir, "assets"), fileName);
      if (!fullPath || !existsSync(fullPath)) return full;
      const ext = path.extname(fullPath).toLowerCase();
      const mime = MIME_MAP[ext];
      if (!mime) return full;
      const buf = readFileSync(fullPath);
      let realMime = mime;
      if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) realMime = "image/jpeg";
      else if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50) realMime = "image/png";
      else if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") realMime = "image/webp";
      const b64 = buf.toString("base64");
      inlinedAssets.push(fileName);
      return `${quote}data:${realMime};base64,${b64}${quote}`;
    };
    html = html.replace(/(["'])(?:\.\/)?assets\/([A-Za-z0-9_./-]+)\1/g, replaceAsset);
  }

  // 2b. Inline other local project assets (e.g. "avatar.glb", "../atrium/room_shell.glb", "./tex/wood.jpg")
  // referenced in quoted strings or src/href attributes, resolved relative to the entry HTML folder.
  if (baseDir) {
    const exts = Object.keys(MIME_MAP).map((e) => e.slice(1)).join("|");
    const assetRe = new RegExp("([\"'])((?:\\.{1,2}/|/)?[A-Za-z0-9_./-]+\\.(?:" + exts + "))(?:[?#][^\"']*)?\\1", "gi");
    const sourceForKeys = html;
    html = html.replace(assetRe, (full, quote, rel, offset, whole) => {
      // Skip object keys like {"room_shell.glb": "<base64>"} used by embedded-asset lookups.
      if (/^\s*:/.test(whole.slice(offset + full.length, offset + full.length + 8))) return full;
      const base = path.basename(rel);
      const keyRe = new RegExp("[\"']" + base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[\"']\\s*:");
      if (/__GLB|GLTFLoader[\s\S]{0,40}\.parse\(/.test(sourceForKeys) && keyRe.test(sourceForKeys)) return full;
      const fp = resolveLocal(baseDir, rootDir, rel);
      if (!fp) return full;
      const ext = path.extname(fp).toLowerCase();
      const mime = MIME_MAP[ext];
      if (!mime) return full;
      const buf = readFileSync(fp);
      inlinedAssets.push(rel);
      return `${quote}data:${sniffMime(buf, mime)};base64,${buf.toString("base64")}${quote}`;
    });
  }

  // 3. Inject strict Content-Security-Policy meta tag if not already present
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${STRICT_CSP}">`;
  if (!/http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(html)) {
    if (/<head\b[^>]*>/i.test(html)) {
      html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n  ${cspMeta}`);
    } else if (/<html\b[^>]*>/i.test(html)) {
      html = html.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${cspMeta}</head>`);
    } else {
      html = `<!doctype html><html><head>${cspMeta}</head><body>${html}</body></html>`;
    }
  }

  // Older pages may carry a self-declared CSP that blocks all connections; allow data:/blob: reads.
  html = html.replace(/(<meta[^>]*Content-Security-Policy[^>]*content="[^"]*?)connect-src 'none'/gi, "$1connect-src data: blob:");

  // 4. Repair the rejecting __noFetch stub so local assets can load.
  html = repairNoFetchStub(html);

  return {
    html,
    inlinedVendors: [...new Set(inlinedVendors)],
    inlinedAssets: [...new Set(inlinedAssets)],
  };
}
