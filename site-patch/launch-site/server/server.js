// The Singularity launch site: static pages + small API for The Wall and Side Quests leaderboards.
// Storage: Postgres when DATABASE_URL is set (Railway Postgres), otherwise a local JSON file.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, normalize, extname } from "node:path";

const ROOT = join(import.meta.dir, "..");
const PUB = join(ROOT, "public");
const PORT = Number(process.env.PORT || 8080);
const ADMIN_TOKEN = (process.env.WALL_ADMIN_TOKEN || "").trim();
const MIND_TOKEN = (process.env.MIND_PUBLISH_TOKEN || "").trim(); // only the daily job knows this; unset = publishing off
const HASH_SALT = process.env.IP_HASH_SALT || "singularity-wall";

/* ---------------- storage ---------------- */
const GAMES = ["escape-velocity", "turing-test", "compute-reflex", "neural-snake"];
let sql = null;
const FILE = join(import.meta.dir, "data", "store.json");
let fileDb = { notes: [], scores: [], noteSeq: 0, scoreSeq: 0, mind: [], devNotes: [], topups: [], studio: [], studioFeedback: { views: {}, reactions: {} }, studioBuildLog: [], studioTools: [] };

if (process.env.DATABASE_URL) {
  const { SQL } = await import("bun");
  sql = new SQL(process.env.DATABASE_URL, { max: 5 });
  await sql.unsafe(readFileSync(join(ROOT, "migrations", "001_init.sql"), "utf8"));
  await sql.unsafe(readFileSync(join(ROOT, "migrations", "002_mind_articles.sql"), "utf8"));
  await sql.unsafe(readFileSync(join(ROOT, "migrations", "003_mind_dev_notes.sql"), "utf8"));
  await sql.unsafe(readFileSync(join(ROOT, "migrations", "004_mind_topups.sql"), "utf8"));
  await sql.unsafe(readFileSync(join(ROOT, "migrations", "005_mind_studio.sql"), "utf8"));
  console.log("storage: postgres");
} else {
  mkdirSync(join(import.meta.dir, "data"), { recursive: true });
  if (existsSync(FILE)) fileDb = { mind: [], devNotes: [], topups: [], studio: [], studioFeedback: { views: {}, reactions: {} }, studioBuildLog: [], studioTools: [], ...JSON.parse(readFileSync(FILE, "utf8")) };
  console.log("storage: local JSON file");
}
function saveFile() { writeFileSync(FILE, JSON.stringify(fileDb)); }

/* ---------------- treasury top-ups (private; token only) ---------------- */
const topups = {
  async list() {
    if (sql) return (await sql`select id, amount_usd::float as amount_usd, note, created_at from mind_topups order by created_at desc limit 200`).map((r) => ({ ...r, created_at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at }));
    return [...(fileDb.topups || [])].reverse();
  },
  async add(t) {
    if (sql) { await sql`insert into mind_topups (id, amount_usd, note) values (${t.id}, ${t.amount_usd}, ${t.note})`; return; }
    (fileDb.topups ||= []).push({ ...t, created_at: new Date().toISOString() }); saveFile();
  },
};

/* ---------------- dev notes (private; token only, never public) ---------------- */
const devNoteOut = (r) => ({ id: r.id, text: r.text, status: r.status, once: !!r.once, expires: r.expires ? String(r.expires instanceof Date ? r.expires.toISOString() : r.expires).slice(0, 10) : null,
  created_at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at, date: String(r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at).slice(0, 10) });
const devNotes = {
  async list(all) {
    if (sql) { const rows = all ? await sql`select id, text, status, once, expires::text as expires, created_at from mind_dev_notes order by created_at desc limit 200`
      : await sql`select id, text, status, once, expires::text as expires, created_at from mind_dev_notes where status = 'active' order by created_at desc limit 50`; return rows.map(devNoteOut); }
    return [...(fileDb.devNotes || [])].filter((n) => all || n.status === "active").sort((a, b) => b.created_at.localeCompare(a.created_at)).map(devNoteOut);
  },
  async add(n) {
    if (sql) { await sql`insert into mind_dev_notes (id, text, status, once, expires) values (${n.id}, ${n.text}, 'active', ${n.once}, ${n.expires})`; return; }
    (fileDb.devNotes ||= []).push({ ...n, status: "active", created_at: new Date().toISOString() }); saveFile();
  },
  async setStatus(id, status) {
    if (sql) { const r = await sql`update mind_dev_notes set status = ${status}, updated_at = now() where id = ${id} returning id`; return r.length > 0; }
    const n = (fileDb.devNotes || []).find((x) => x.id === id); if (!n) return false; n.status = status; saveFile(); return true;
  },
};

/* ---------------- mind articles (daily journal) ---------------- */
const MIND_FIELDS = ["date", "day", "title", "headline", "summary", "quote", "mood", "angle", "theme", "revisits_theme", "mind", "name", "naming", "builds_on", "themes", "body", "read_today", "writer", "facts", "onchain", "createdAt"];
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x)); // jsonb reorders keys
const mindHash = (a) => createHash("sha256").update(String(a.title) + "\n" + String(a.body)).digest("hex");
function cleanArticle(b) {
  if (!b || !/^\d{4}-\d\d-\d\d$/.test(b.date || "") || !Number.isInteger(b.day) || b.day < 1) return null;
  if (typeof b.title !== "string" || typeof b.body !== "string" || !b.title.trim() || b.body.length < 200 || b.body.length > 12000) return null;
  const a = {}; for (const k of MIND_FIELDS) if (b[k] !== undefined) a[k] = b[k];
  return a;
}
const mindStore = {
  async list(limit, before) {
    if (sql) {
      const rows = before ? await sql`select data from mind_articles where date < ${before} order by date desc limit ${limit}` : await sql`select data from mind_articles order by date desc limit ${limit}`;
      return rows.map((r) => (typeof r.data === "string" ? JSON.parse(r.data) : r.data));
    }
    return [...fileDb.mind].filter((x) => !before || x.date < before).sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit).map((x) => x.data);
  },
  async get(date) {
    if (sql) { const [r] = await sql`select content_hash, data from mind_articles where date = ${date}`; return r ? { hash: r.content_hash, data: typeof r.data === "string" ? JSON.parse(r.data) : r.data } : null; }
    const r = fileDb.mind.find((x) => x.date === date); return r ? { hash: r.hash, data: r.data } : null;
  },
  async put(a, hash, isNew) {
    if (sql) {
      if (isNew) await sql`insert into mind_articles (date, day, content_hash, data) values (${a.date}, ${a.day}, ${hash}, ${JSON.stringify(a)}::text::jsonb) on conflict (date) do nothing`;
      else await sql`update mind_articles set data = ${JSON.stringify(a)}::text::jsonb, updated_at = now() where date = ${a.date} and content_hash = ${hash}`;
      return;
    }
    const i = fileDb.mind.findIndex((x) => x.date === a.date);
    if (i < 0) fileDb.mind.push({ date: a.date, hash, data: a }); else if (fileDb.mind[i].hash === hash) fileDb.mind[i].data = a;
    saveFile();
  },
};
// Topics = the tags the Mind gave its entries, counted; mind = the newest saved snapshot of its views and questions.
async function mindMeta() {
  const all = await mindStore.list(400, null);
  const count = new Map();
  for (const a of all) for (const t of new Set((a.themes || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean))) count.set(t, (count.get(t) || 0) + 1);
  const themes = [...count].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 40);
  const withMind = all.find((a) => a.mind && (a.mind.views || a.mind.open_questions));
  return { themes, mind: withMind ? { ...withMind.mind, asOfDay: withMind.day, asOfDate: withMind.date } : null, total: all.length };
}
function isMindPublisher(req) {
  if (!MIND_TOKEN) return false;
  const a = Buffer.from((req.headers.get("x-mind-token") || "").trim()), b = Buffer.from(MIND_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

const iso = (d) => (d instanceof Date ? d.toISOString() : d);
function pubNote(n) {
  return {
    id: n.id, type: n.type, text: n.body ?? n.text ?? "", handle: n.handle, url: n.url || null, host: n.host || null,
    color: n.color, rot: Number(n.rotation ?? n.rot ?? 0), status: n.status, reports: n.reports || 0,
    mindRead: n.mind_read ?? n.mindRead ?? null, mindReply: n.mind_reply ?? n.mindReply ?? null,
    createdAt: iso(n.created_at ?? n.createdAt), sample: false,
  };
}

const store = {
  async listNotes(status) {
    if (sql) {
      const rows = status ? await sql`select * from wall_notes where status = ${status} order by created_at desc limit 2000`
        : await sql`select * from wall_notes order by created_at desc limit 2000`;
      return rows.map(pubNote);
    }
    return fileDb.notes.filter((n) => !status || n.status === status).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(pubNote);
  },
  async recentByClient(hash, sinceMs) {
    const since = new Date(Date.now() - sinceMs).toISOString();
    if (sql) return (await sql`select created_at from wall_notes where client_hash = ${hash} and created_at > ${since}`).map((r) => +new Date(r.created_at));
    return fileDb.notes.filter((n) => n.client_hash === hash && +new Date(n.createdAt) > +new Date(since)).map((n) => +new Date(n.createdAt));
  },
  async insertNote(n) {
    if (sql) {
      const [row] = await sql`insert into wall_notes (type, body, handle, url, host, color, rotation, status, flags, client_hash)
        values (${n.type}, ${n.text}, ${n.handle}, ${n.url}, ${n.host}, ${n.color}, ${n.rot}, ${n.status}, ${n.flags}, ${n.client_hash}) returning *`;
      const id = "W-" + String(row.seq).padStart(4, "0");
      await sql`update wall_notes set id = ${id} where seq = ${row.seq}`;
      return pubNote({ ...row, id });
    }
    fileDb.noteSeq += 1;
    const row = { ...n, id: "W-" + String(fileDb.noteSeq).padStart(4, "0"), createdAt: new Date().toISOString(), reports: 0 };
    fileDb.notes.push(row); saveFile();
    return pubNote(row);
  },
  async setNoteStatus(id, status) {
    if (sql) { const r = await sql`update wall_notes set status = ${status} where id = ${id} returning *`; return r[0] ? pubNote(r[0]) : null; }
    const n = fileDb.notes.find((x) => x.id === id); if (!n) return null; n.status = status; saveFile(); return pubNote(n);
  },
  async reportNote(id) {
    if (sql) { const r = await sql`update wall_notes set reports = reports + 1 where id = ${id} and status = 'approved' returning *`; return r[0] ? pubNote(r[0]) : null; }
    const n = fileDb.notes.find((x) => x.id === id && x.status === "approved"); if (!n) return null; n.reports = (n.reports || 0) + 1; saveFile(); return pubNote(n);
  },
  async topScores(game, scope, limit) {
    const daily = scope === "daily";
    const since = new Date(); since.setUTCHours(0, 0, 0, 0);
    let rows;
    if (sql) {
      rows = daily
        ? await sql`select distinct on (lower(handle)) id, handle, score, created_at from quest_scores where game = ${game} and status = 'visible' and created_at >= ${since.toISOString()} order by lower(handle), score desc, created_at asc`
        : await sql`select distinct on (lower(handle)) id, handle, score, created_at from quest_scores where game = ${game} and status = 'visible' order by lower(handle), score desc, created_at asc`;
      rows = rows.map((r) => ({ id: Number(r.id), handle: r.handle, score: r.score, at: iso(r.created_at) }));
    } else {
      const best = new Map();
      for (const r of fileDb.scores) {
        if (r.game !== game || r.status !== "visible") continue;
        if (daily && +new Date(r.at) < +since) continue;
        const k = r.handle.toLowerCase();
        if (!best.has(k) || best.get(k).score < r.score) best.set(k, r);
      }
      rows = [...best.values()];
    }
    return rows.sort((a, b) => b.score - a.score || String(a.at).localeCompare(String(b.at))).slice(0, limit)
      .map((r) => ({ id: Number(r.id), handle: r.handle, score: r.score, at: r.at, sample: false }));
  },
  async insertScore(s) {
    if (sql) {
      const [r] = await sql`insert into quest_scores (game, handle, score, duration_ms, client_hash) values (${s.game}, ${s.handle}, ${s.score}, ${s.durationMs}, ${s.client_hash}) returning *`;
      return { handle: r.handle, score: r.score, at: iso(r.created_at) };
    }
    const r = { ...s, id: ++fileDb.scoreSeq, at: new Date().toISOString(), status: "visible" };
    fileDb.scores.push(r); saveFile();
    return { handle: r.handle, score: r.score, at: r.at };
  },
  async scoresByClient(hash, sinceMs) {
    const since = Date.now() - sinceMs;
    if (sql) return (await sql`select created_at from quest_scores where client_hash = ${hash} and created_at > ${new Date(since).toISOString()}`).length;
    return fileDb.scores.filter((r) => r.client_hash === hash && +new Date(r.at) > since).length;
  },
};

/* ---------------- moderation ---------------- */
const BLOCKED = ["fuck", "shit", "bitch", "cunt", "dick", "cock", "pussy", "asshole", "bastard", "slut", "whore",
  "nigg", "fagg", "kike", "spic", "chink", "tranny", "retard", "rape", "nazi", "hitler", "kkk", "porn"];
const RESERVED = ["admin", "administrator", "mod", "moderator", "mind", "themind", "singularity", "system", "official", "staff", "owner"];
const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };
const LINK_ALLOWLIST = ["singularityonsol.com", "arxiv.org", "wikipedia.org", "github.com", "solscan.io",
  "explorer.solana.com", "huggingface.co", "nature.com", "science.org", "technologyreview.com", "x.com"];
const LIMITS = { handle: 16, message: 240, hello: 80, linkText: 140, url: 300 };
const WALL_RATE = { max: 3, windowMs: 60 * 60 * 1000 };
const SCORE_RATE = { max: 30, windowMs: 60 * 60 * 1000 };
// Sanity bounds per game (arcade scores are small: gates passed, correct answers x100, cores, signals).
const SCORE_MAX = { "escape-velocity": 2000, "turing-test": 20000, "compute-reflex": 200000, "neural-snake": 5000 };

const fold = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9@$!\s]/g, "").replace(/[013457@$!]/g, (ch) => LEET[ch] || ch);
const hasBlocked = (t) => { const f = fold(t); const q = f.replace(/\s+/g, ""); return BLOCKED.some((w) => f.includes(w) || q.includes(w)); };
const findUrls = (t) => String(t || "").match(/\b(?:https?:\/\/|www\.)[^\s]+/gi) || [];

function validateHandle(raw, { reserved = true } = {}) {
  const h = String(raw || "").trim().replace(/^@/, "");
  if (!h) return { ok: true, handle: "anon" };
  if (h.length < 2) return { ok: false, error: "Handle needs at least 2 characters." };
  if (h.length > LIMITS.handle) return { ok: false, error: `Handle can be ${LIMITS.handle} characters max.` };
  if (!/^[A-Za-z0-9_]+$/.test(h)) return { ok: false, error: "Handle: letters, numbers and _ only." };
  if (hasBlocked(h)) return { ok: false, error: "That handle is not allowed." };
  if (reserved && RESERVED.includes(fold(h))) return { ok: false, error: "That handle is reserved." };
  return { ok: true, handle: h };
}
function sanitizeUrl(raw) {
  let s = String(raw || "").trim();
  if (!s) return { ok: false, error: "Add a link." };
  if (s.length > LIMITS.url) return { ok: false, error: "Link is too long." };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s;
  let u; try { u = new URL(s); } catch { return { ok: false, error: "That link is not valid." }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "Only http and https links are allowed." };
  if (u.username || u.password) return { ok: false, error: "Links with login details are not allowed." };
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (!host.includes(".")) return { ok: false, error: "That link is not valid." };
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host === "localhost") return { ok: false, error: "Links to IP addresses are not allowed." };
  ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"].forEach((p) => u.searchParams.delete(p));
  return { ok: true, url: u.toString(), host, allowlisted: LINK_ALLOWLIST.some((d) => host === d || host.endsWith("." + d)) };
}
async function validateNote(input, existing) {
  const errors = [];
  const type = ["message", "link", "hello"].includes(input.type) ? input.type : "message";
  const text = String(input.text || "").replace(/\s+/g, " ").trim();
  const h = validateHandle(input.handle);
  if (!h.ok) errors.push(h.error);
  const max = type === "hello" ? LIMITS.hello : type === "link" ? LIMITS.linkText : LIMITS.message;
  if (type !== "link" && text.length < 2) errors.push("Write something first.");
  if (text.length > max) errors.push(`Keep it under ${max} characters.`);
  if (hasBlocked(text)) errors.push("This note contains language that is not allowed on the Wall.");
  let link = null;
  if (type === "link") { link = sanitizeUrl(input.url); if (!link.ok) errors.push(link.error); }
  const inline = findUrls(text).map(sanitizeUrl);
  if (inline.some((l) => !l.ok)) errors.push("A link in your note is not allowed.");
  const flags = [];
  if (link && link.ok && !link.allowlisted) flags.push("link domain not on allowlist");
  if (inline.length) flags.push("link inside text");
  if (text.length > 0 && text.length < 4 && type !== "link") flags.push("very short");
  if (existing.some((n) => n.text && n.text.toLowerCase() === text.toLowerCase() && text.length > 0)) flags.push("duplicate");
  // Links from sites outside the allowlist wait for review; everything else clean goes up right away.
  const hold = flags.includes("link domain not on allowlist") || flags.includes("link inside text") || flags.includes("duplicate");
  return { ok: !errors.length, errors, route: hold ? "pending" : "approved", flags,
    note: { type, text, handle: h.ok ? h.handle : "anon", url: link && link.ok ? link.url : null, host: link && link.ok ? link.host : null } };
}

/* ---------------- helpers ---------------- */
const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });
function clientIp(req, server) {
  const xff = req.headers.get("x-forwarded-for");
  return (xff ? xff.split(",")[0].trim() : null) || req.headers.get("x-real-ip") || server.requestIP(req)?.address || "?";
}
const ipHash = (ip) => createHash("sha256").update(HASH_SALT + "|" + ip).digest("hex").slice(0, 32);
function isAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const got = (req.headers.get("x-admin-token") || "").trim();
  const a = Buffer.from(got), b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function readJsonBig(req, max = 64000) { try { const t = await req.text(); if (t.length > max) return null; return JSON.parse(t); } catch { return null; } }
async function readJson(req) { try { const t = await req.text(); if (t.length > 4000) return null; return JSON.parse(t); } catch { return null; } }

/* run tokens: issued when a game starts, good for one score, expire after 2 h */
const runs = new Map();
function newRun(game) {
  const token = randomBytes(16).toString("hex");
  runs.set(token, { game, started: Date.now() });
  if (runs.size > 20000) for (const [k, v] of runs) if (Date.now() - v.started > 2 * 3600e3) runs.delete(k);
  return token;
}


/* ---------------- mind studio (autonomous wall + anonymous feedback) ---------------- */
const STUDIO_REACTIONS = ["spark", "wild", "deep", "replay"];
const studioStore = {
  async list() {
    if (sql) {
      const rows = await sql`select p.id, p.featured, p.version, p.data, coalesce(f.views,0) as views, coalesce(f.spark,0) as spark, coalesce(f.wild,0) as wild, coalesce(f.deep,0) as deep, coalesce(f.replay,0) as replay from mind_studio_pieces p left join mind_studio_feedback f on f.piece_id = p.id order by p.updated_at desc limit 60`;
      return rows.map((r) => ({ ...(typeof r.data === "string" ? JSON.parse(r.data) : r.data), id: r.id, featured: !!r.featured, version: r.version, views: r.views, reactions: { spark: r.spark, wild: r.wild, deep: r.deep, replay: r.replay } }));
    }
    const fb = fileDb.studioFeedback || { views: {}, reactions: {} };
    return [...(fileDb.studio || [])].map((x) => ({ ...x, views: fb.views?.[x.id] || 0, reactions: fb.reactions?.[x.id] || { spark: 0, wild: 0, deep: 0, replay: 0 } }));
  },
  async put(piece) {
    if (sql) {
      await sql`insert into mind_studio_pieces (id, kind, medium, title, author, featured, version, data) values (${piece.id}, ${piece.kind}, ${piece.medium || piece.kind}, ${piece.title}, ${piece.author || "Singularity"}, ${!!piece.featured}, ${piece.version || 1}, ${JSON.stringify(piece)}::text::jsonb) on conflict (id) do update set version = mind_studio_pieces.version + 1, data = excluded.data, updated_at = now()`;
      await sql`insert into mind_studio_feedback (piece_id) values (${piece.id}) on conflict (piece_id) do nothing`;
      return;
    }
    fileDb.studio ||= [];
    const idx = fileDb.studio.findIndex((x) => x.id === piece.id);
    if (idx >= 0) fileDb.studio[idx] = { ...fileDb.studio[idx], ...piece, version: (fileDb.studio[idx].version || 1) + 1 };
    else fileDb.studio.unshift({ ...piece, version: piece.version || 1 });
    saveFile();
  },
  async view(id) {
    if (sql) { const [r] = await sql`insert into mind_studio_feedback (piece_id, views) values (${id}, 1) on conflict (piece_id) do update set views = mind_studio_feedback.views + 1, updated_at = now() returning views`; return r?.views || 1; }
    fileDb.studioFeedback ||= { views: {}, reactions: {} };
    fileDb.studioFeedback.views[id] = (fileDb.studioFeedback.views[id] || 0) + 1;
    saveFile(); return fileDb.studioFeedback.views[id];
  },
  async react(id, kind) {
    if (!STUDIO_REACTIONS.includes(kind)) return null;
    if (sql) {
      await sql`insert into mind_studio_feedback (piece_id) values (${id}) on conflict (piece_id) do nothing`;
      const [r] = kind === "spark" ? await sql`update mind_studio_feedback set spark = spark + 1, updated_at = now() where piece_id = ${id} returning spark, wild, deep, replay`
        : kind === "wild" ? await sql`update mind_studio_feedback set wild = wild + 1, updated_at = now() where piece_id = ${id} returning spark, wild, deep, replay`
        : kind === "deep" ? await sql`update mind_studio_feedback set deep = deep + 1, updated_at = now() where piece_id = ${id} returning spark, wild, deep, replay`
        : await sql`update mind_studio_feedback set replay = replay + 1, updated_at = now() where piece_id = ${id} returning spark, wild, deep, replay`;
      return r || null;
    }
    fileDb.studioFeedback ||= { views: {}, reactions: {} };
    fileDb.studioFeedback.reactions[id] ||= { spark: 0, wild: 0, deep: 0, replay: 0 };
    fileDb.studioFeedback.reactions[id][kind] += 1;
    saveFile(); return fileDb.studioFeedback.reactions[id];
  },
};

/* ---------------- static files ---------------- */
const TYPES = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "application/javascript; charset=utf-8",
  json: "application/json", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml",
  ico: "image/x-icon", ttf: "font/ttf", woff: "font/woff", woff2: "font/woff2", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8" };

async function serveStatic(pathname) {
  let p = decodeURIComponent(pathname);
  if (p.includes("..") || p.includes("\0")) return new Response("Bad request", { status: 400 });
  if (p.endsWith("/")) p += "index.html";
  let file = Bun.file(join(PUB, normalize(p)));
  if (!(await file.exists()) && !extname(p)) {
    const alt = Bun.file(join(PUB, normalize(p) + ".html"));
    if (await alt.exists()) file = alt;
    else {
      const idx = Bun.file(join(PUB, normalize(p), "index.html"));
      if (await idx.exists()) { file = idx; }
      else return new Response("Not found", { status: 404 });
    }
  }
  if (!(await file.exists())) return new Response("Not found", { status: 404 });
  const ext = (file.name || p).split(".").pop().toLowerCase();
  const cache = ext === "html" || ext === "json" ? "no-cache" : "public, max-age=3600";
  return new Response(file, { headers: { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": cache,
    "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" } });
}

/* ---------------- server ---------------- */
Bun.serve({
  port: PORT,
  idleTimeout: 30,
  async fetch(req, server) {
    const u = new URL(req.url); const p = u.pathname; const m = req.method;
    try {
      if (p === "/api/health") return json({ ok: true, storage: sql ? "postgres" : "file" });

      // ---- Wall ----
      if (p === "/api/wall/notes" && m === "GET") {
        const status = u.searchParams.get("status");
        if (status && status !== "approved") {
          if (!isAdmin(req)) return json({ error: "forbidden" }, 403);
          return json({ notes: await store.listNotes(status === "all" ? null : status) });
        }
        return json({ notes: await store.listNotes("approved") });
      }
      if (p === "/api/wall/notes" && m === "POST") {
        const body = await readJson(req);
        if (!body) return json({ ok: false, errors: ["Bad request."] }, 400);
        if (body.website) return json({ ok: true, route: "approved", note: null }); // honeypot for bots
        const hash = ipHash(clientIp(req, server));
        const recent = await store.recentByClient(hash, WALL_RATE.windowMs);
        if (recent.length >= WALL_RATE.max) {
          const waitMin = Math.ceil((Math.min(...recent) + WALL_RATE.windowMs - Date.now()) / 60000);
          return json({ ok: false, errors: [`Slow down. You can leave ${WALL_RATE.max} notes per hour. Try again in about ${waitMin} min.`] }, 429);
        }
        const existing = await store.listNotes(null);
        const v = await validateNote(body, existing);
        if (!v.ok) return json({ ok: false, errors: v.errors }, 400);
        const note = await store.insertNote({ ...v.note, status: v.route, flags: v.flags, color: 1 + Math.floor(Math.random() * 6),
          rot: +(Math.random() * 6 - 3).toFixed(1), client_hash: hash });
        return json({ ok: true, note, route: v.route }, 201);
      }
      const rep = p.match(/^\/api\/wall\/notes\/(W-\d+)\/report$/);
      if (rep && m === "POST") {
        const n = await store.reportNote(rep[1]);
        return n ? json({ ok: true }) : json({ ok: false, error: "not found" }, 404);
      }
      const adm = p.match(/^\/api\/wall\/admin\/notes\/(W-\d+)$/);
      if (adm && m === "POST") {
        if (!isAdmin(req)) return json({ error: "forbidden" }, 403);
        const body = await readJson(req);
        if (!body || !["approved", "pending", "hidden"].includes(body.status)) return json({ error: "status must be approved, pending or hidden" }, 400);
        const n = await store.setNoteStatus(adm[1], body.status);
        return n ? json({ ok: true, note: n }) : json({ error: "not found" }, 404);
      }

      // ---- Treasury top-ups (private). Token only. ----
      // GET  /api/mind/topups              recorded top-ups, newest first
      // POST /api/mind/topups              { amount_usd, note? }  "sent $X"
      if (p === "/api/mind/topups" && (m === "GET" || m === "POST")) {
        if (!isMindPublisher(req)) return json({ error: "forbidden" }, 403);
        if (m === "GET") return json({ topups: await topups.list() }, 200, { "cache-control": "no-store" });
        const b = await readJsonBig(req, 2000);
        const amt = Math.round(Number(b?.amount_usd) * 100) / 100;
        if (!(amt > 0 && amt <= 10000)) return json({ error: "amount_usd must be between 0 and 10000" }, 400);
        const t = { id: "tu-" + randomBytes(5).toString("hex"), amount_usd: amt, note: typeof b.note === "string" ? b.note.slice(0, 200) : null };
        await topups.add(t);
        return json({ ok: true, topup: t }, 201);
      }

      // ---- Dev notes (private). Every call needs x-mind-token. ----
      // GET  /api/mind/dev-notes[?all=1]      active notes, newest first (all=1 includes archived)
      // POST /api/mind/dev-notes              { text, once?, expires?: YYYY-MM-DD }
      // POST /api/mind/dev-notes/:id          { status: "archived" | "active" }
      if (p === "/api/mind/dev-notes" && (m === "GET" || m === "POST")) {
        if (!isMindPublisher(req)) return json({ error: "forbidden" }, 403);
        if (m === "GET") return json({ notes: await devNotes.list(u.searchParams.get("all") === "1") }, 200, { "cache-control": "no-store" });
        const b = await readJsonBig(req, 8000);
        const text = typeof b?.text === "string" ? b.text.replace(/\s+/g, " ").trim() : "";
        if (!text || text.length > 1000) return json({ error: "text is required, max 1000 characters" }, 400);
        const expires = b.expires == null || b.expires === "" ? null : String(b.expires);
        if (expires && !/^\d{4}-\d\d-\d\d$/.test(expires)) return json({ error: "expires must be YYYY-MM-DD" }, 400);
        const n = { id: "dn-" + randomBytes(5).toString("hex"), text, once: b.once === true, expires };
        await devNotes.add(n);
        return json({ ok: true, note: { ...n, status: "active" } }, 201);
      }
      const dn = p.match(/^\/api\/mind\/dev-notes\/([A-Za-z0-9_-]{1,64})$/);
      if (dn && m === "POST") {
        if (!isMindPublisher(req)) return json({ error: "forbidden" }, 403);
        const b = await readJsonBig(req, 2000);
        if (!["active", "archived"].includes(b?.status)) return json({ error: "status must be active or archived" }, 400);
        return (await devNotes.setStatus(dn[1], b.status)) ? json({ ok: true, id: dn[1], status: b.status }) : json({ error: "not found" }, 404);
      }


      // ---- Mind Studio (safety-gated auto-post wall + anonymous feedback) ----
      if (p === "/api/mind/studio" && m === "GET") {
        const pieces = await studioStore.list();
        const featured = pieces.find((x) => x.featured) || pieces[0] || null;
        return json({ featured, pieces, buildLog: fileDb.studioBuildLog || [], tools: fileDb.studioTools || [], mind: { name: "Singularity", safetyGate: "strict-sandbox", autoPost: true } }, 200, { "cache-control": "public, max-age=30" });
      }
      if (p === "/api/mind/studio/feedback" && m === "GET") {
        const pieces = await studioStore.list();
        const views = {}, reactions = {};
        for (const x of pieces) { views[x.id] = x.views || 0; reactions[x.id] = x.reactions || { spark: 0, wild: 0, deep: 0, replay: 0 }; }
        return json({ feedback: { views, reactions } }, 200, { "cache-control": "no-store" });
      }
      if (p === "/api/mind/studio" && m === "POST") {
        if (!isMindPublisher(req)) return json({ error: "forbidden" }, 403);
        const piece = await readJsonBig(req, 500000);
        if (!piece || !piece.id || !piece.title || piece.safety?.pass !== true || (piece.html && piece.safety?.sandbox !== "allow-scripts")) {
          return json({ error: "piece failed safety gate metadata check" }, 400);
        }
        await studioStore.put(piece);
        return json({ ok: true, id: piece.id }, 201);
      }
      const stView = p.match(/^\/api\/mind\/studio\/([A-Za-z0-9_-]{1,80})\/view$/);
      if (stView && m === "POST") {
        return json({ ok: true, id: stView[1], views: await studioStore.view(stView[1]) });
      }
      const stRx = p.match(/^\/api\/mind\/studio\/([A-Za-z0-9_-]{1,80})\/react$/);
      if (stRx && m === "POST") {
        const b = await readJson(req);
        const reactions = await studioStore.react(stRx[1], b?.kind);
        return reactions ? json({ ok: true, id: stRx[1], reactions }) : json({ error: "invalid reaction" }, 400);
      }

      // ---- Mind daily articles ----
      // GET  /api/mind/articles?limit=30&before=YYYY-MM-DD   latest first; page back with before=
      // GET  /api/mind/articles/YYYY-MM-DD                   one article
      // POST /api/mind/articles  (x-mind-token)              idempotent by date: same text = no-op,
      //      only the onchain/facts/mind-snapshot fields may change later, different text for a date = 409.
      if (p === "/api/mind/articles" && m === "GET") {
        const limit = Math.min(100, Math.max(1, Number(u.searchParams.get("limit") || 30)));
        const before = /^\d{4}-\d\d-\d\d$/.test(u.searchParams.get("before") || "") ? u.searchParams.get("before") : null;
        const articles = await mindStore.list(limit + 1, before);
        const out = { articles: articles.slice(0, limit), more: articles.length > limit };
        if (!before) Object.assign(out, await mindMeta()); // topics (with counts) and the Mind's current views / open questions
        return json(out, 200, { "cache-control": "public, max-age=60" });
      }
      const one = p.match(/^\/api\/mind\/articles\/(\d{4}-\d\d-\d\d)$/);
      if (one && m === "GET") { const r = await mindStore.get(one[1]); return r ? json({ article: r.data }) : json({ error: "not found" }, 404); }
      if (p === "/api/mind/articles" && m === "POST") {
        if (!isMindPublisher(req)) return json({ error: "forbidden" }, 403);
        const a = cleanArticle(await readJsonBig(req));
        if (!a) return json({ error: "bad article" }, 400);
        const hash = mindHash(a), cur = await mindStore.get(a.date);
        if (cur && cur.hash !== hash) return json({ error: "a different article already exists for this date", date: a.date }, 409);
        if (cur && canon(cur.data.onchain) === canon(a.onchain) && canon(cur.data.mind ?? null) === canon(a.mind ?? null)) return json({ ok: true, op: "noop", date: a.date });
        await mindStore.put(a, hash, !cur);
        return json({ ok: true, op: cur ? "updated-onchain" : "created", date: a.date }, cur ? 200 : 201);
      }

      // ---- Leaderboards ----
      if (p === "/api/quests/run" && m === "POST") {
        const body = await readJson(req);
        if (!body || !GAMES.includes(body.game)) return json({ error: "unknown game" }, 400);
        return json({ token: newRun(body.game) });
      }
      if (p === "/api/quests/scores" && m === "GET") {
        const game = u.searchParams.get("game");
        if (!GAMES.includes(game)) return json({ error: "unknown game" }, 400);
        const limit = Math.min(100, Math.max(1, Number(u.searchParams.get("limit") || 10)));
        return json(await store.topScores(game, u.searchParams.get("scope") || "all", limit));
      }
      if (p === "/api/quests/scores" && m === "POST") {
        const body = await readJson(req);
        if (!body || !GAMES.includes(body.game)) return json({ ok: false, error: "Unknown game." }, 400);
        const h = validateHandle(body.handle);
        if (!h.ok || h.handle === "anon") return json({ ok: false, error: h.error || "Pick a handle." }, 400);
        const score = Math.floor(Number(body.score));
        if (!Number.isFinite(score) || score < 1 || score > SCORE_MAX[body.game]) return json({ ok: false, error: score < 1 ? "Score 0 runs are not posted to the leaderboard." : "Score out of range." }, 400);
        const run = body.runToken && runs.get(body.runToken);
        if (!run || run.game !== body.game) return json({ ok: false, error: "Start a new run and try again." }, 400);
        const elapsed = Date.now() - run.started;
        if (elapsed < 3000) return json({ ok: false, error: "Run too short." }, 400);
        if (elapsed > 2 * 3600e3) { runs.delete(body.runToken); return json({ ok: false, error: "Run expired. Start a new run." }, 400); }
        runs.delete(body.runToken);
        const hash = ipHash(clientIp(req, server));
        if ((await store.scoresByClient(hash, SCORE_RATE.windowMs)) >= SCORE_RATE.max) return json({ ok: false, error: "Too many scores this hour. Try again later." }, 429);
        const durationMs = Math.floor(Number(body.durationMs) || 0) || null;
        const entry = await store.insertScore({ game: body.game, handle: h.handle, score, durationMs: durationMs && durationMs <= elapsed + 5000 ? durationMs : null, client_hash: hash });
        const top = await store.topScores(body.game, "all", 10000);
        const rank = top.findIndex((r) => r.handle.toLowerCase() === h.handle.toLowerCase()) + 1;
        return json({ ok: true, rank, entry }, 201);
      }
      const admS = p.match(/^\/api\/quests\/admin\/scores\/(\d+)$/);
      if (admS && m === "POST") {
        if (!isAdmin(req)) return json({ error: "forbidden" }, 403);
        if (sql) await sql`update quest_scores set status = 'hidden' where id = ${Number(admS[1])}`;
        else { const r = fileDb.scores.find((x) => x.id === Number(admS[1])); if (r) { r.status = "hidden"; saveFile(); } }
        return json({ ok: true });
      }

      if (p.startsWith("/api/")) return json({ error: "not found" }, 404);
      if (m !== "GET" && m !== "HEAD") return new Response("Method not allowed", { status: 405 });
      return await serveStatic(p);
    } catch (e) {
      console.error("error", e?.message);
      return json({ error: "server error" }, 500);
    }
  },
});
console.log("launch site on :" + PORT);
