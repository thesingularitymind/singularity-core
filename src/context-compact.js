// Bounded context window for The Singularity Core agent loop.
//
// Every turn used to resend the full, ever-growing conversation (system prompt, every tool
// result up to 12,000 chars each, every loaded skill playbook) to the model. This helper builds
// a compact VIEW of the full history for each model call, without mutating the stored history:
//   - system prompt + opening task brief stay intact
//   - the most recent turn groups stay at full detail (giant fresh tool results are trimmed
//     head+tail, never dropped)
//   - tool results older than `freshToolTurns` turn groups become one-line stubs
//   - older completed turn groups are folded into one rolling working-memory summary message
//   - assistant tool_calls and their tool results always travel together, so pairing stays valid

export const COMPACT_DEFAULTS = {
  keepRecentTurns: 10,     // newest turn groups kept in the window
  freshToolTurns: 9,       // newest turn groups whose tool results stay detailed (last 8 to 10 turns)
  freshToolMaxChars: 2600, // cap for a detailed tool result
  recentToolMaxChars: 1200,// cap for tool results in the recent window but older than freshToolTurns
  oldArgMaxChars: 400,     // cap for tool-call arguments in recent-but-not-fresh groups
  freshArgMaxChars: 12000, // cap for tool-call arguments in the fresh groups
  summaryMaxChars: 4000,   // rolling working-memory summary budget
  maxWindowChars: 96000,   // hard ceiling on the serialized window (excluding system prompt)
};

// Inline base64 / data URIs are useless as text and expensive: replace long blobs with a short marker.
export function stripBase64Blobs(s) {
  return String(s ?? "")
    .replace(/data:[\w.+-]+\/[\w.+-]+;base64,[A-Za-z0-9+/=]{200,}/g, (m) => "[data URI omitted, " + m.length + " chars]")
    // Bare base64 only when it mixes upper, lower, and digits (plain repeated letters or code stay intact).
    .replace(/[A-Za-z0-9+/]{600,}={0,2}/g, (m) => (/[a-z]/.test(m) && /[A-Z]/.test(m) && /[0-9]/.test(m)) ? "[base64 blob omitted, " + m.length + " chars]" : m);
}

const clip = (s, n) => {
  const t = String(s ?? "");
  if (t.length <= n) return t;
  const head = Math.ceil(n * 0.65);
  const tail = Math.max(0, n - head - 60);
  return t.slice(0, head) + " ...[" + (t.length - head - tail) + " chars trimmed]... " + (tail ? t.slice(-tail) : "");
};

function safeParse(s) {
  try { return typeof s === "string" ? JSON.parse(s) : s; } catch { return null; }
}

function targetOf(name, args = {}) {
  const a = args || {};
  const t = a.path || a.entryFile || a.filename || a.name || a.project || a.query || a.url || a.repo || a.model || a.command || a.title || a.source || "";
  return String(t).replace(/\s+/g, " ").slice(0, 70);
}

function statusOf(content) {
  const j = safeParse(content);
  if (j && typeof j === "object") {
    if (j.ok === false) return "error" + (j.error ? ": " + String(j.error).replace(/\s+/g, " ").slice(0, 80) : "");
    if (Array.isArray(j)) return "ok, " + j.length + " items";
    if (Array.isArray(j.results)) return "ok, " + j.results.length + " results";
    if (Array.isArray(j.files)) return "ok, " + j.files.length + " files";
    if (Array.isArray(j.skills)) return "ok, " + j.skills.length + " skills";
  }
  return "ok";
}

export function stubToolResult(name, args, content) {
  const target = targetOf(name, args);
  const len = String(content ?? "").length;
  return "[compacted " + (name || "tool") + (target ? " " + target : "") + ": " + statusOf(content) + ", " + len + " chars. Call the tool again if you need the full output.]";
}

// Split history into prefix (system + opening user brief) and turn groups.
export function splitTurnGroups(messages) {
  const prefix = [];
  let i = 0;
  while (i < messages.length && messages[i].role === "system") prefix.push(messages[i++]);
  if (i < messages.length && messages[i].role === "user") prefix.push(messages[i++]);
  const groups = [];
  let cur = null;
  for (; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "tool" && cur) { cur.push(m); continue; }
    cur = [m];
    groups.push(cur);
  }
  return { prefix, groups };
}

function callIndex(groups) {
  const map = new Map();
  for (const g of groups) {
    for (const m of g) {
      if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) map.set(tc.id, { name: tc.function?.name, args: safeParse(tc.function?.arguments) || {} });
      }
    }
  }
  return map;
}

function summarizeGroup(g, idx, calls, n) {
  const parts = [];
  for (const m of g) {
    if (m.role === "assistant") {
      const txt = typeof m.content === "string" ? m.content.replace(/\s+/g, " ").trim() : "";
      if (txt) parts.push("said: " + txt.slice(0, 180));
      for (const tc of m.tool_calls || []) {
        const name = tc.function?.name;
        const args = safeParse(tc.function?.arguments) || {};
        const res = g.find((x) => x.role === "tool" && x.tool_call_id === tc.id);
        let extra = "";
        if (name === "write_file" && typeof args.content === "string") extra = " (" + args.content.length + " chars written)";
        parts.push(name + (targetOf(name, args) ? " " + targetOf(name, args) : "") + extra + (res ? " -> " + statusOf(res.content) : ""));
      }
    } else if (m.role === "user") {
      const txt = typeof m.content === "string" ? m.content.replace(/\s+/g, " ").trim() : "";
      if (txt) parts.push("note: " + txt.slice(0, 160));
    }
  }
  return "Step " + n + ": " + (parts.join("; ") || "(no action)");
}

function compactGroup(g, { fresh, o }) {
  const calls = new Map();
  for (const m of g) {
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) calls.set(tc.id, { name: tc.function?.name, args: safeParse(tc.function?.arguments) || {} });
    }
  }
  return g.map((m) => {
    if (m.role === "tool") {
      const info = calls.get(m.tool_call_id) || {};
      const content = stripBase64Blobs(typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
      if (!fresh) {
        if (content.startsWith("[compacted ")) return m;
        // Loaded skill playbooks are the craft rules: keep a generous slice even when older.
        if (info.name === "load_skill" && content.length <= o.recentToolMaxChars * 2) return { ...m, content };
        if (content.length <= 320) return { ...m, content };
        return { ...m, content: stubToolResult(info.name, info.args, content) };
      }
      return { ...m, content: clip(content, o.freshToolMaxChars) };
    }
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const lim = fresh ? o.freshArgMaxChars : o.oldArgMaxChars;
      const tool_calls = m.tool_calls.map((tc) => {
        const a = tc.function?.arguments;
        if (typeof a !== "string" || a.length <= lim) return tc;
        const parsed = safeParse(a);
        if (parsed && typeof parsed === "object") {
          const shrunk = {};
          for (const [k, v] of Object.entries(parsed)) {
            shrunk[k] = typeof v === "string" && v.length > 240 ? v.slice(0, 240) + " ...[" + (v.length - 240) + " chars omitted from history]" : v;
          }
          return { ...tc, function: { ...tc.function, arguments: JSON.stringify(shrunk) } };
        }
        return { ...tc, function: { ...tc.function, arguments: JSON.stringify({ _compacted: clip(a, 240) }) } };
      });
      return { ...m, tool_calls };
    }
    return m;
  });
}

export function validateToolPairing(messages) {
  const errors = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const ids = m.tool_calls.map((t) => t.id);
      const seen = [];
      let j = i + 1;
      while (j < messages.length && messages[j].role === "tool") seen.push(messages[j++].tool_call_id);
      for (const id of ids) if (!seen.includes(id)) errors.push("missing tool result for " + id);
      for (const id of seen) if (!ids.includes(id)) errors.push("unexpected tool result " + id);
    } else if (m.role === "tool") {
      // must be preceded (skipping earlier tool msgs) by an assistant with tool_calls
      let k = i - 1;
      while (k >= 0 && messages[k].role === "tool") k--;
      const prev = messages[k];
      if (!prev || prev.role !== "assistant" || !(prev.tool_calls || []).some((t) => t.id === m.tool_call_id)) errors.push("orphan tool result " + m.tool_call_id);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function compactMessagesForTurn(messages, opts = {}) {
  const o = { ...COMPACT_DEFAULTS, ...opts };
  const { prefix, groups } = splitTurnGroups(messages);
  const total = groups.length;
  const recentStart = Math.max(0, total - o.keepRecentTurns);
  const freshStart = Math.max(0, total - o.freshToolTurns);
  const older = groups.slice(0, recentStart);

  const out = [...prefix];
  if (older.length) {
    const lines = older.map((g, k) => summarizeGroup(g, null, null, k + 1));
    // Keep the newest lines when over budget, and say how many earlier ones were folded away.
    const kept = [];
    let size = 0;
    for (let k = lines.length - 1; k >= 0; k--) {
      if (size + lines[k].length + 1 > o.summaryMaxChars && kept.length) break;
      kept.unshift(lines[k]);
      size += lines[k].length + 1;
    }
    const dropped = lines.length - kept.length;
    const files = new Set();
    for (const g of older) for (const m of g) for (const tc of m.tool_calls || []) {
      const a = safeParse(tc.function?.arguments) || {};
      if (["write_file", "generate_image", "generate_video", "blender_run", "generate_3d_model"].includes(tc.function?.name)) {
        const t = a.path || a.filename || a.scriptPath;
        if (t) files.add((a.project ? a.project + "/" : "") + t);
      }
    }
    const summary = [
      "Working memory of your earlier steps this session (older tool outputs were compacted to save compute; your files on disk are unchanged):",
      files.size ? "Files you created or edited earlier: " + [...files].slice(-40).join(", ") : null,
      dropped ? "(" + dropped + " earliest steps omitted for brevity)" : null,
      ...kept,
    ].filter(Boolean).join("\n");
    out.push({ role: "user", content: summary });
  }

  for (let k = recentStart; k < total; k++) {
    out.push(...compactGroup(groups[k], { fresh: k >= freshStart, o }));
  }

  // Hard ceiling: if still too big, rebuild with a tighter window.
  if (JSON.stringify(out.slice(prefix.length)).length > o.maxWindowChars) {
    if (!opts._tight) {
      return compactMessagesForTurn(messages, {
        ...opts,
        _tight: true,
        // Stay lean by shrinking each result, not by forgetting the last 8 turns of file reads.
        keepRecentTurns: Math.max(8, Math.min(o.keepRecentTurns, 8)),
        freshToolTurns: 8,
        freshToolMaxChars: Math.min(o.freshToolMaxChars, 1400),
        summaryMaxChars: Math.min(o.summaryMaxChars, 3000),
      });
    }
  }
  return out;
}

export function windowChars(messages) {
  return JSON.stringify(messages).length;
}
