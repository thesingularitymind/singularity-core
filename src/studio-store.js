// Persistent local store for The Singularity Core Living World, studio wall, build log, projects, requests, feedback, previews, and quarantine.
import { mkdirSync, readFileSync, appendFileSync, existsSync, readdirSync } from "node:fs";
import { readJsonSafe, writeJsonAtomicSafe, readJsonLinesSafe } from "./safe-fs.js";
import { rotateJsonlIfNeeded } from "./housekeeping.js";
import path from "node:path";
import { detectPlugins } from "./plugins/registry.js";

// Older sessions logged both the requested and the applied wake time. Keep one entry with the applied time.
function mergeWakeActivity(list) {
  if (!Array.isArray(list)) return list;
  const raw = /^Set its own next wake in .* min$/;
  const applied = /^Set its own next wake in [\d.]+ min \([A-Z_]+\)$/;
  if (!list.some((a) => a && a.tool === "set_next_wake" && raw.test(String(a.action || "")))) return list;
  const removed = new Set();
  const merged = new Map();
  list.forEach((a, i) => {
    if (!a || a.tool !== "set_next_wake" || !raw.test(String(a.action || ""))) return;
    let match = -1;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (!b || b.tool !== "set_next_wake") continue;
      if (raw.test(String(b.action || ""))) break;
      if (!b.sessionId && applied.test(String(b.action || "")) && !removed.has(j)) {
        match = j;
        break;
      }
    }
    if (match >= 0) {
      removed.add(match);
      merged.set(i, { ...a, action: list[match].action, argsPreview: null, resultPreview: null });
    } else {
      merged.set(i, { ...a, action: a.status === "error" ? "Could not set its next wake" : "Set its next wake", argsPreview: null, resultPreview: null });
    }
  });
  return list.flatMap((a, i) => removed.has(i) ? [] : [merged.get(i) || a]);
}

export function openStudioStore(dataDir) {
  const root = path.join(dataDir, "studio");
  for (const sub of ["", "artifacts", "previews", "quarantine"]) {
    mkdirSync(path.join(root, sub), { recursive: true });
  }
  mkdirSync(path.join(dataDir, "tools"), { recursive: true });

  const p = (...x) => path.join(root, ...x);
  // Safe reads: a corrupt file falls back to its .bak copy, then to the default, instead of throwing a 500.
  const readJ = (rel, def) => readJsonSafe(p(rel), def);
  // Safe writes: temp file + fsync + rename, previous good copy kept as .bak, free-space guard.
  const writeJ = (rel, v) => {
    try {
      writeJsonAtomicSafe(p(rel), v);
    } catch (err) {
      if (err && err.code === "low_space") { console.error("[studio-store] " + err.message); return; }
      throw err;
    }
  };

  return {
    dir: dataDir,
    root,
    path: p,
    world() {
      return readJ("world.json", {
        name: null,
        subtitle: null,
        mood: "obsidian-amber",
        thought: null,
        nextPlan: null,
        backdropImageDataUri: null,
        backdropVideoDataUri: null,
        backdropAsset: null,
        locations: [],
        updatedAt: null,
        anchor: null,
      });
    },
    saveWorld(patch) {
      const prev = this.world();
      const next = {
        ...prev,
        ...patch,
        locations: Array.isArray(patch.locations) ? patch.locations : (prev.locations || []),
        updatedAt: new Date().toISOString(),
      };
      writeJ("world.json", next);
      return next;
    },
    upsertWorldLocation(loc) {
      const w = this.world();
      const list = Array.isArray(w.locations) ? [...w.locations] : [];
      const idx = list.findIndex((x) => x.id === loc.id);
      const now = new Date().toISOString();
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...loc, updatedAt: now };
      } else {
        list.push({ ...loc, createdAt: loc.createdAt || now, updatedAt: now });
      }
      w.locations = list;
      w.updatedAt = now;
      writeJ("world.json", w);
      return list.find((x) => x.id === loc.id);
    },
    journal() {
      return readJ("journal.json", []);
    },
    addJournalEntry(entry) {
      const list = this.journal();
      const item = {
        id: entry.id || "journal-" + Date.now().toString(36),
        day: entry.day || list.length + 1,
        title: String(entry.title || "").trim(),
        body: String(entry.body || "").trim(),
        mood: entry.mood || null,
        author: entry.author || "The Singularity Core",
        anchor: entry.anchor || null,
        createdAt: entry.createdAt || new Date().toISOString(),
      };
      list.unshift(item);
      writeJ("journal.json", list);
      return item;
    },
    upgrades() {
      return readJ("upgrades.json", []);
    },
    addUpgrade(upg) {
      const list = this.upgrades();
      const item = {
        id: upg.id || "upg-" + Date.now().toString(36),
        kind: upg.kind || "lesson",
        title: String(upg.title || "").trim(),
        detail: String(upg.detail || "").trim(),
        code: upg.code ? String(upg.code) : null,
        impact: upg.impact ? String(upg.impact).trim() : null,
        anchor: upg.anchor || null,
        createdAt: upg.createdAt || new Date().toISOString(),
      };
      list.unshift(item);
      writeJ("upgrades.json", list);
      return item;
    },
    reviews() {
      return readJ("reviews.json", []);
    },
    addReview(rev) {
      const allowed = ["KEEP_UPGRADE", "PAUSE", "PIVOT_DROP"];
      const verdict = allowed.includes(rev.verdict) ? rev.verdict : "KEEP_UPGRADE";
      const list = this.reviews();
      const item = {
        id: rev.id || "rev-" + Date.now().toString(36),
        project: String(rev.project || "home-world").trim(),
        verdict,
        reason: String(rev.reason || "").replace(/[\u2013\u2014]/g, ",").trim(),
        qualityScore: rev.qualityScore != null ? Math.max(1, Math.min(10, Number(rev.qualityScore))) : null,
        worthContinuing: verdict === "KEEP_UPGRADE",
        usdcSpentSoFar: Number(Number(rev.usdcSpentSoFar || 0).toFixed(4)),
        nextAction: rev.nextAction ? String(rev.nextAction).replace(/[\u2013\u2014]/g, ",").trim() : null,
        timestamp: rev.timestamp || new Date().toISOString(),
      };
      list.unshift(item);
      writeJ("reviews.json", list.slice(0, 100));
      return item;
    },
    usageSummary() {
      const f = p("budget-ledger.json");
      if (!existsSync(f)) return null;
      try {
        const ledger = JSON.parse(readFileSync(f, "utf8"));
        const entries = Array.isArray(ledger.entries) ? ledger.entries : [];
        const totalUsd = entries.reduce((s, e) => s + Number(e.usd || 0), 0);
        const byKind = {};
        for (const e of entries) {
          const k = e.kind || "other";
          byKind[k] = Number(((byKind[k] || 0) + Number(e.usd || 0)).toFixed(4));
        }
        return {
          totalUsd: Number(totalUsd.toFixed(4)),
          calls: entries.length,
          byKind,
        };
      } catch {
        return null;
      }
    },
    requests() {
      return readJ("requests.json", []);
    },
    addRequest(req) {
      const list = this.requests();
      const entry = {
        id: req.id || "req-" + Date.now().toString(36),
        title: String(req.title || "").trim(),
        category: req.category || "capability",
        why: String(req.why || "").trim(),
        status: req.status || "pending",
        createdAt: req.createdAt || new Date().toISOString(),
      };
      list.unshift(entry);
      writeJ("requests.json", list);
      return entry;
    },
    pieces() {
      return readJ("pieces.json", []);
    },
    getPiece(id) {
      return this.pieces().find((x) => x.id === id) || null;
    },
    savePiece(piece) {
      const list = this.pieces();
      const idx = list.findIndex((x) => x.id === piece.id);
      if (idx >= 0) {
        const prev = list[idx];
        const versions = Array.isArray(prev.versions) ? [...prev.versions] : [];
        versions.push({
          version: prev.version || 1,
          updatedAt: prev.updatedAt || prev.createdAt,
          note: prev.note,
        });
        list[idx] = {
          ...prev,
          ...piece,
          version: (prev.version || 1) + 1,
          versions,
          updatedAt: new Date().toISOString(),
        };
      } else {
        list.unshift({
          ...piece,
          version: piece.version || 1,
          versions: piece.versions || [],
          createdAt: piece.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      writeJ("pieces.json", list);
      return list.find((x) => x.id === piece.id);
    },
    featuredId() {
      return readJ("featured.json", { id: null }).id;
    },
    setFeatured(id) {
      writeJ("featured.json", { id, updatedAt: new Date().toISOString() });
    },
    activity() {
      return mergeWakeActivity(readJ("activity.json", []));
    },
    logActivity(entry) {
      const list = this.activity();
      const item = {
        id: entry.id || "act-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 5),
        at: entry.at || new Date().toISOString(),
        sessionId: entry.sessionId ? String(entry.sessionId) : null,
        turn: entry.turn != null ? Number(entry.turn) : null,
        maxTurns: entry.maxTurns != null ? Number(entry.maxTurns) : null,
        action: String(entry.action || "").replace(/[\u2013\u2014]/g, ",").trim().slice(0, 160),
        tool: String(entry.tool || "agent").trim(),
        plugin: String(entry.plugin || "xAI Grok Brain").trim(),
        status: entry.status === "error" ? "error" : "done",
        costUsd: Number(Number(entry.costUsd || 0).toFixed(4)),
        sessionUsd: Number(Number(entry.sessionUsd || 0).toFixed(4)),
        model: entry.model ? String(entry.model) : null,
        provider: entry.provider ? String(entry.provider) : null,
        txSignature: entry.txSignature ? String(entry.txSignature) : null,
        verdict: entry.verdict ? String(entry.verdict) : null,
        argsPreview: entry.argsPreview ? String(entry.argsPreview).replace(/[\u2013\u2014]/g, ",").slice(0, 600) : null,
        resultPreview: entry.resultPreview ? String(entry.resultPreview).replace(/[\u2013\u2014]/g, ",").slice(0, 800) : null,
      };
      list.unshift(item);
      writeJ("activity.json", list.slice(0, 150));
      return item;
    },
    sessions() {
      return readJ("sessions.json", []);
    },
    saveSession(rec) {
      const list = this.sessions();
      const idx = list.findIndex((x) => x.id === rec.id);
      const merged = idx >= 0 ? { ...list[idx], ...rec, updatedAt: new Date().toISOString() } : { ...rec, updatedAt: new Date().toISOString() };
      if (idx >= 0) list[idx] = merged;
      else list.unshift(merged);
      writeJ("sessions.json", list.slice(0, 50));
      return merged;
    },
    decisions() {
      const f = p("decisions.jsonl");
      if (!existsSync(f)) return [];
      return readJsonLinesSafe(f);
    },
    logDecision(entry) {
      rotateJsonlIfNeeded(p("decisions.jsonl"));
      appendFileSync(p("decisions.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
    },
    projects() {
      return readJ("projects.json", []);
    },
    saveProjects(projects) {
      writeJ("projects.json", projects);
    },
    feedback() {
      return readJ("feedback.json", { views: {}, reactions: {} });
    },
    recordView(pieceId) {
      const fb = this.feedback();
      fb.views[pieceId] = (fb.views[pieceId] || 0) + 1;
      writeJ("feedback.json", fb);
      return fb.views[pieceId];
    },
    recordReaction(pieceId, kind) {
      const allowed = ["spark", "wild", "deep", "replay"];
      if (!allowed.includes(kind)) return null;
      const fb = this.feedback();
      fb.reactions[pieceId] ||= { spark: 0, wild: 0, deep: 0, replay: 0 };
      fb.reactions[pieceId][kind] = (fb.reactions[pieceId][kind] || 0) + 1;
      writeJ("feedback.json", fb);
      return fb.reactions[pieceId];
    },
    activeSession() {
      return readJ("active-session.json", null);
    },
    saveActiveSession(patch) {
      const prev = this.activeSession() || {};
      const next = { ...prev, ...patch, updatedAt: new Date().toISOString() };
      writeJ("active-session.json", next);
      return next;
    },
    quarantined() {
      const qDir = p("quarantine");
      return readdirSync(qDir)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => readJsonSafe(path.join(qDir, f), null))
        .filter(Boolean);
    },
    studioSnapshot(mindMeta = {}) {
      const pieces = this.pieces();
      const fb = this.feedback();
      const enriched = pieces.map((x) => ({
        ...x,
        views: fb.views[x.id] || 0,
        reactions: fb.reactions[x.id] || { spark: 0, wild: 0, deep: 0, replay: 0 },
      }));
      const featId = this.featuredId();
      const featured = enriched.find((x) => x.id === featId) || enriched[0] || null;
      const toolsFile = path.join(dataDir, "tools", "registry.json");
      const tools = readJsonSafe(toolsFile, []);
      return {
        world: this.world(),
        journal: this.journal(),
        upgrades: this.upgrades(),
        reviews: this.reviews(),
        usage: this.usageSummary(),
        requests: this.requests(),
        featured,
        pieces: enriched,
        projects: this.projects(),
        activity: this.activity(),
        sessions: this.sessions(),
        activeSession: this.activeSession(),
        buildLog: this.decisions().slice(-30).reverse(),
        tools,
        plugins: detectPlugins(),
        quarantineCount: this.quarantined().length,
        mind: { name: "The Singularity Core", namingPhase: "permanent", ...mindMeta },
      };
    },
  };
}
