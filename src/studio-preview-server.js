#!/usr/bin/env node
// Local dry-run preview server for "The Mind" Studio Page (pure Node 24, zero external deps).
// Serves site-patch/launch-site/public + /api/mind/studio* backed by a local studio data dir.
import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { openStudioStore } from "./studio-store.js";
import { openStore } from "./store.js";
import { resolveAuthorName } from "./toolkit/writing.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PUB = path.join(ROOT, "site-patch", "launch-site", "public");

const TYPES = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "application/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  ttf: "font/ttf",
  woff2: "font/woff2",
};

export function startStudioPreviewServer({ dataDir, port = 0 }) {
  const studio = openStudioStore(dataDir);
  const store = openStore(dataDir);

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    const p = u.pathname;
    const m = req.method;

    const sendJson = (obj, code = 200) => {
      res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(obj));
    };

    try {
      if (p === "/api/mind/studio" && m === "GET") {
        const naming = resolveAuthorName({ existingArticles: store.articles() });
        const snap = studio.studioSnapshot({
          name: naming.author,
          namingPhase: naming.phase,
          safetyGate: "strict-sandbox",
          autoPost: true,
        });
        return sendJson(snap);
      }

      if (p === "/api/mind/studio/feedback" && m === "GET") {
        return sendJson({ feedback: studio.feedback() });
      }

      const viewMatch = p.match(/^\/api\/mind\/studio\/([A-Za-z0-9_-]+)\/view$/);
      if (viewMatch && m === "POST") {
        const views = studio.recordView(viewMatch[1]);
        return sendJson({ ok: true, id: viewMatch[1], views });
      }

      const rxMatch = p.match(/^\/api\/mind\/studio\/([A-Za-z0-9_-]+)\/react$/);
      if (rxMatch && m === "POST") {
        let body = "";
        for await (const chunk of req) body += chunk;
        const parsed = body ? JSON.parse(body) : {};
        const reactions = studio.recordReaction(rxMatch[1], parsed.kind);
        if (!reactions) return sendJson({ error: "invalid reaction" }, 400);
        return sendJson({ ok: true, id: rxMatch[1], reactions });
      }

      const prevMatch = p.match(/^\/api\/mind\/studio\/preview\/([A-Za-z0-9_.-]+\.png)$/);
      if (prevMatch && m === "GET") {
        const f = studio.path("previews", prevMatch[1]);
        if (!existsSync(f)) { res.writeHead(404); return res.end("Not found"); }
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(readFileSync(f));
      }

      let rel = decodeURIComponent(p);
      if (rel.includes("..")) { res.writeHead(400); return res.end("Bad request"); }
      if (rel.endsWith("/")) rel += "index.html";
      let full = path.join(PUB, rel);
      if (!existsSync(full) && existsSync(path.join(PUB, rel, "index.html"))) {
        full = path.join(PUB, rel, "index.html");
      }
      if (!existsSync(full)) { res.writeHead(404); return res.end("Not found"); }
      const ext = path.extname(full).slice(1).toLowerCase();
      res.writeHead(200, { "content-type": TYPES[ext] || "application/octet-stream" });
      res.end(readFileSync(full));
    } catch (err) {
      sendJson({ error: String(err?.message || err) }, 500);
    }
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port, url: "http://127.0.0.1:" + addr.port });
    });
  });
}

if (import.meta.url === "file://" + process.argv[1]) {
  const args = process.argv.slice(2);
  const arg = (k, d = null) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const dataDir = path.resolve(ROOT, arg("--data", "data/studio-dryrun"));
  const port = Number(arg("--port", "8787"));
  const { url } = await startStudioPreviewServer({ dataDir, port });
  console.log("Mind Studio preview running at " + url + "/mind/studio/");
}
