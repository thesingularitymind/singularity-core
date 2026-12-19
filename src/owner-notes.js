// Private Owner Notes & Requests Inbox for The Singularity Core.
// Stored at ${DATA_DIR}/owner-notes.json (atomic writes). Never exposed publicly without MIND_OWNER_TOKEN.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import crypto from "node:crypto";
import path from "node:path";

const VALID_CATEGORIES = new Set(["request", "note", "alert", "milestone"]);
const VALID_PRIORITIES = new Set(["low", "normal", "high"]);
const VALID_STATUSES = new Set(["unread", "read", "replied"]);

function cleanDashes(s) {
  return String(s || "").replace(/[\u2014\u2013]/g, ", ").trim();
}

export function verifyOwnerToken(req, expectedToken = process.env.MIND_OWNER_TOKEN) {
  if (!expectedToken || !String(expectedToken).trim()) {
    return { ok: false, status: 503, error: "MIND_OWNER_TOKEN is not configured" };
  }
  const auth = String(req?.headers?.authorization || "");
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const headerTok = String(req?.headers?.["x-owner-token"] || "").trim();
  const provided = bearer || headerTok;
  if (!provided) {
    return { ok: false, status: 401, error: "missing owner token" };
  }
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(String(expectedToken).trim(), "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: "invalid owner token" };
  }
  return { ok: true, status: 200 };
}

export function openOwnerNotes(dataDir) {
  const dir = path.resolve(dataDir);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "owner-notes.json");

  function readAll() {
    if (!existsSync(file)) return [];
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeAll(items) {
    const tmp = file + ".tmp-" + process.pid + "-" + Date.now();
    writeFileSync(tmp, JSON.stringify(items, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, file);
  }

  return {
    file,
    list({ status } = {}) {
      const items = readAll();
      if (status && VALID_STATUSES.has(status)) {
        return items.filter((n) => n.status === status);
      }
      return items;
    },
    add({ title, category = "note", priority = "normal", body } = {}) {
      const cleanTitle = cleanDashes(title).slice(0, 140);
      const cleanBody = cleanDashes(body).slice(0, 4000);
      if (!cleanTitle || !cleanBody) {
        return { ok: false, error: "title and body are required" };
      }
      const cat = VALID_CATEGORIES.has(String(category).toLowerCase()) ? String(category).toLowerCase() : "note";
      const pri = VALID_PRIORITIES.has(String(priority).toLowerCase()) ? String(priority).toLowerCase() : "normal";
      const now = new Date().toISOString();
      const note = {
        id: "note-" + Date.now().toString(36) + "-" + crypto.randomBytes(3).toString("hex"),
        title: cleanTitle,
        category: cat,
        priority: pri,
        body: cleanBody,
        status: "unread",
        reply: null,
        createdAt: now,
        updatedAt: now,
      };
      const items = readAll();
      items.unshift(note);
      writeAll(items.slice(0, 200));
      return { ok: true, note };
    },
    ack(id, { status, reply } = {}) {
      const items = readAll();
      const idx = items.findIndex((n) => n.id === id);
      if (idx === -1) return { ok: false, error: "note not found", status: 404 };
      const note = items[idx];
      const hasReply = reply != null && String(reply).trim().length > 0;
      const nextStatus = status && VALID_STATUSES.has(status)
        ? status
        : (hasReply ? "replied" : "read");
      note.status = nextStatus;
      if (hasReply) note.reply = cleanDashes(reply).slice(0, 4000);
      note.updatedAt = new Date().toISOString();
      items[idx] = note;
      writeAll(items);
      return { ok: true, note };
    },
    // Messages from the owner to the Core, stored in the same private file with from: "owner".
    addOwnerMessage({ body, title } = {}) {
      const cleanBody = cleanDashes(body).slice(0, 4000);
      if (!cleanBody) return { ok: false, error: "message is required" };
      const now = new Date().toISOString();
      const msg = {
        id: "msg-" + Date.now().toString(36) + "-" + crypto.randomBytes(3).toString("hex"),
        from: "owner",
        title: cleanDashes(title || "Message from your creator").slice(0, 140),
        category: "owner-message",
        priority: "normal",
        body: cleanBody,
        status: "unread",
        readByCore: false,
        reply: null,
        createdAt: now,
        updatedAt: now,
      };
      const items = readAll();
      items.unshift(msg);
      writeAll(items.slice(0, 300));
      return { ok: true, message: msg };
    },
    ownerMessages({ unreadOnly = false, limit = 20 } = {}) {
      return readAll()
        .filter((n) => n.from === "owner" && (!unreadOnly || !n.readByCore))
        .slice(0, limit);
    },
    markOwnerMessagesRead() {
      const items = readAll();
      let n = 0;
      for (const it of items) {
        if (it.from === "owner" && !it.readByCore) { it.readByCore = true; it.coreReadAt = new Date().toISOString(); n++; }
      }
      if (n) writeAll(items);
      return n;
    },
    recentRepliesForPrompt(limit = 5) {
      return readAll()
        .filter((n) => n.reply && String(n.reply).trim())
        .slice(0, limit)
        .map((n) => ({
          id: n.id,
          title: n.title,
          category: n.category,
          reply: n.reply,
          updatedAt: n.updatedAt,
        }));
    },
  };
}
