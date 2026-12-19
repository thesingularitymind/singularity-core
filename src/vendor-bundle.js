// Local vendor & asset bundler for sandboxed Mind creations.
// Resolves ./vendor/<file> and ./assets/<file> into self-contained HTML so creations run
// inside <iframe sandbox="allow-scripts" srcdoc="..."> with zero external network requests.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { STRICT_CSP } from "./safety-gate.js";

export const ALLOWED_VENDORS = new Set([
  "three.min.js",
  "phaser.min.js",
  "mind-noise.js",
  "mind-audio.js",
  "mind-hud.js",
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
};

function safeResolve(baseDir, relPath) {
  const cleaned = String(relPath || "").replace(/^\.?\//, "");
  const full = path.resolve(baseDir, cleaned);
  const rel = path.relative(path.resolve(baseDir), full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return full;
}

export function bundleCreationHtml(sourceHtml, { vendorDir, projectDir = null } = {}) {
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

  return {
    html,
    inlinedVendors: [...new Set(inlinedVendors)],
    inlinedAssets: [...new Set(inlinedAssets)],
  };
}
