// Rebuilds the Mind's whole state from the verified, ordered chain. Shared by the daily service
// and the explorer, so the site can never show something the chain does not have.
import { parseRecord } from "./records.js";
import { blankCanvas, applyOps, stateHash, unb64url, applyDiff } from "./canvas.js";
import { sha256 } from "./sha256.js";

export function rebuildState(ordered) {
  const parsed = ordered.map((r) => ({ ...parseRecord(r), txs: r.txs || [], firstBlockTime: r.firstBlockTime ?? null }));
  const beliefs = new Map(), interests = new Map();
  const lore = [], methods = new Map(), selfHistory = [], themes = new Map(), moods = [], reflections = [];
  let curiosities = [];
  const canvas = { days: [], pixels: blankCanvas(), allVerified: true };
  const favorites = new Map(); const favoritesLog = [];
  let identity = null;

  for (const r of parsed) {
    if (r.kind === "memory") {
      for (const b of r.beliefs) { const o = beliefs.get(b.id); if (o) { if (b.text && b.text !== o.text) o.history.push({ day: r.day, from: o.text }); Object.assign(o, { text: b.text || o.text, status: b.status, why: b.why || o.why, updatedDay: r.day }); } else beliefs.set(b.id, { ...b, sinceDay: r.day, updatedDay: r.day, history: [] }); }
      for (const i of r.interests) { const k = i.name.toLowerCase(); const o = interests.get(k); if (o) Object.assign(o, { status: i.status, why: i.why || o.why, updatedDay: r.day }); else interests.set(k, { ...i, sinceDay: r.day, updatedDay: r.day }); }
      for (const m of r.methods) if (!methods.has(m)) methods.set(m, { text: m, sinceDay: r.day });
      for (const l of r.lore) lore.push({ day: r.day, text: l });
      if (r.curiosities.length) curiosities = r.curiosities.map((t) => ({ day: r.day, text: t }));
      if (r.self) selfHistory.push({ day: r.day, text: r.self });
    }
    if (r.kind === "daily") {
      for (const t of r.themes) { const k = t.toLowerCase(); if (!themes.has(k)) themes.set(k, { name: t, days: [] }); themes.get(k).days.push(r.day); }
      moods.push({ day: r.day, mood: r.mood, date: r.date });
    }
    if (r.kind === "weekly" || r.kind === "monthly") reflections.push({ kind: r.kind, day: r.day, paragraphs: r.reflection });
    if (r.kind === "canvas") {
      const before = canvas.pixels;
      const prevOk = stateHash(before) === r.prevState;
      const { pixels } = applyOps(before, r.ops);
      const after = stateHash(pixels);
      let diffOk = null;
      if (r.diff) { try { const bytes = unb64url(r.diff); diffOk = sha256(bytes) === r.diffSha256 && stateHash(applyDiff(before, bytes)) === r.state; } catch { diffOk = false; } }
      const verified = prevOk && after === r.state && diffOk !== false;
      if (!verified) canvas.allVerified = false;
      canvas.days.push({ day: r.day, date: r.date, title: r.title, why: r.why, ops: r.ops, state: r.state, changed: r.changed, prevOk, replayOk: after === r.state, diffOk, verified, pixels });
      canvas.pixels = pixels;
    }
    if (r.kind === "favorites") {
      for (const u of r.unpinned) { if (favorites.has(u.title)) { favorites.get(u.title).unpinnedDay = r.day; favorites.delete(u.title); } }
      for (const it of r.items) { favorites.set(it.title, { ...it, day: r.day }); favoritesLog.push({ ...it, day: r.day }); }
    }
    if (r.kind === "identity") identity = r;
  }
  const latestDay = parsed.reduce((a, r) => Math.max(a, r.day || 0), 0);
  return {
    parsed, latestDay, identity,
    dailies: parsed.filter((r) => r.kind === "daily"),
    beliefs: [...beliefs.values()], interests: [...interests.values()], methods: [...methods.values()],
    lore, curiosities, selfHistory, self: selfHistory.at(-1)?.text || null,
    themes: [...themes.values()].sort((a, b) => b.days.length - a.days.length), moods, reflections,
    canvas, favorites: [...favorites.values()], favoritesLog,
  };
}

export function promptState(s) {
  return {
    ageDays: s.latestDay, self: s.self,
    beliefs: s.beliefs.filter((b) => b.status !== "dropped").map((b) => ({ id: b.id, text: b.text, sinceDay: b.sinceDay })),
    interests: s.interests.filter((i) => i.status !== "dropped").map((i) => i.name),
    methods: s.methods.map((m) => m.text), curiosities: s.curiosities.map((c) => c.text),
    lore: s.lore.slice(-10).map((l) => `day ${l.day}: ${l.text}`), themes: s.themes.slice(0, 12).map((t) => `${t.name} (${t.days.length})`),
    favorites: s.favorites.map((f) => `${f.kind}: ${f.title}`),
  };
}
