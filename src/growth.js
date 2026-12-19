// Learning loop memory: lessons learned, mistakes corrected, and "things I want to be able to do next".
// Lists are capped; older items are compacted into a short rolling summary so memory cannot grow without bound.
export const CAPS = { lessons: 12, mistakes: 10, next: 8, summaryChars: 1500 };
const norm = (s) => String(s || "").trim().toLowerCase().replace(/[^a-z0-9 ]+/g, "");

export function loadGrowth(store) {
  const g = store.readJ("growth.json", null) || {};
  return { lessons: g.lessons || [], mistakes: g.mistakes || [], next: g.next || [], olderSummary: g.olderSummary || "", capabilityRequests: g.capabilityRequests || [] };
}

function compact(list, cap, toLine, g) {
  if (list.length <= cap) return list;
  const drop = list.slice(0, list.length - cap);
  const add = drop.map(toLine).join(" | ");
  g.olderSummary = (g.olderSummary ? g.olderSummary + " | " : "") + add;
  if (g.olderSummary.length > CAPS.summaryChars) g.olderSummary = "..." + g.olderSummary.slice(-CAPS.summaryChars);
  return list.slice(list.length - cap);
}

export function updateGrowth(g, o, date) {
  g = { ...g, lessons: [...g.lessons], mistakes: [...g.mistakes], next: [...g.next] };
  for (const l of Array.isArray(o.lessons) ? o.lessons : []) {
    const t = String(typeof l === "string" ? l : l?.text || "").trim().slice(0, 240);
    if (t && !g.lessons.some((x) => norm(x.text) === norm(t))) g.lessons.push({ text: t, date });
  }
  for (const m of Array.isArray(o.mistakes_corrected) ? o.mistakes_corrected : []) {
    if (!m || !m.mistake) continue;
    const e = { mistake: String(m.mistake).trim().slice(0, 200), fix: String(m.fix || "").trim().slice(0, 200), date };
    if (!g.mistakes.some((x) => norm(x.mistake) === norm(e.mistake))) g.mistakes.push(e);
  }
  if (Array.isArray(o.next_abilities)) {
    for (const x of o.next_abilities) {
      const want = String(typeof x === "string" ? x : x?.want || "").trim().slice(0, 160); if (!want) continue;
      const status = ["new", "working on it", "done", "dropped"].includes(x?.status) ? x.status : "new";
      const i = g.next.findIndex((y) => norm(y.want) === norm(want));
      if (i >= 0) g.next[i] = { ...g.next[i], status, note: String(x?.note || g.next[i].note || "").slice(0, 160), updated: date };
      else g.next.push({ want, status, note: String(x?.note || "").slice(0, 160), since: date });
    }
  }
  g.next = g.next.filter((x) => x.status !== "dropped" || x.updated === date).slice(-CAPS.next * 2);
  g.lessons = compact(g.lessons, CAPS.lessons, (l) => `lesson ${l.date}: ${l.text}`, g);
  g.mistakes = compact(g.mistakes, CAPS.mistakes, (m) => `fixed ${m.date}: ${m.mistake} -> ${m.fix}`, g);
  g.next = g.next.slice(-CAPS.next);
  return g;
}
