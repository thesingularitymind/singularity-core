// Anti-repeat: word-shingle Jaccard for bodies, token Jaccard for titles and openings,
// plus a banned-phrase list mined from phrases the Mind has already used too often.
const STOP = new Set("the a an and or of to in on at for is it its was are be by with as that this from i my me we our you".split(" "));
export const words = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9$%.\s']/g, " ").replace(/\.(?!\d)/g, " ").split(/\s+/).filter(Boolean);
export function shingles(text, k = 5) {
  const w = words(text), s = new Set();
  for (let i = 0; i + k <= w.length; i++) s.add(w.slice(i, i + k).join(" "));
  return s;
}
export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0; for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
const content = (t) => new Set(words(t).filter((w) => !STOP.has(w) && !/^\d/.test(w)));
export const firstSentence = (t) => (String(t || "").trim().match(/^[\s\S]*?[.!?](\s|$)/) || [String(t || "")])[0].trim();

// Compare a draft with every past article. Returns problems to feed back to the writer.
export function compare(draft, past, cfg) {
  const k = cfg.shingleSize || 5;
  const ds = shingles(draft.body, k), dt = content(draft.title), dop = content(firstSentence(draft.body));
  const problems = []; let maxBody = 0, closest = null;
  for (const p of past) {
    const jb = jaccard(ds, shingles(p.body, k));
    if (jb > maxBody) { maxBody = jb; closest = p.date; }
    const jt = jaccard(dt, content(p.title));
    if (String(draft.title).trim().toLowerCase() === String(p.title).trim().toLowerCase() || jt > cfg.titleJaccardMax)
      problems.push(`Title is too close to the ${p.date} title "${p.title}". Pick a different angle and wording.`);
    const jo = jaccard(dop, content(firstSentence(p.body)));
    if (jo > cfg.openingJaccardMax) problems.push(`Opening sentence is too close to the ${p.date} opening ("${firstSentence(p.body).slice(0, 90)}"). Open a new way.`);
  }
  // Echo check: any run of `echoNgram` words (with 3+ content words, no figures) copied from one of the
  // last 10 articles. Catches recycled closing lines that a whole-body overlap score misses.
  const n = cfg.echoNgram || 6, maxEcho = cfg.echoMaxShared ?? 0;
  const grams = (t) => { const w = words(t), out = new Set(); for (let i = 0; i + n <= w.length; i++) { const g = w.slice(i, i + n); if (g.some((x) => /\d/.test(x)) || g.filter((x) => !STOP.has(x)).length < 3) continue; out.add(g.join(" ")); } return out; };
  const dg = grams(draft.body); const echoes = [];
  for (const p of past.slice(-10)) for (const g of grams(p.body)) if (dg.has(g)) echoes.push({ date: p.date, g });
  const uniq = [...new Map(echoes.map((e) => [e.g, e])).values()];
  if (uniq.length > maxEcho) problems.push(`These phrases are copied from earlier entries, say it a new way or drop it: ${uniq.slice(0, 6).map((e) => `"${e.g}" (${e.date})`).join("; ")}`);
  if (maxBody > cfg.bodyJaccardMax) problems.push(`Body reuses too much wording from ${closest} (overlap ${(maxBody * 100).toFixed(0)}%). Rewrite with new structure and phrasing.`);
  return { ok: problems.length === 0, maxBody: Math.round(maxBody * 1000) / 1000, closest, echoes: uniq.length, problems };
}

// Phrases (n-word, at least 2 content words) used in >= minArticles past articles become banned.
export function minePhrases(past, { ngram = 4, minArticles = 3 } = {}) {
  const count = new Map();
  for (const p of past) {
    const w = words(p.body), seen = new Set();
    for (let i = 0; i + ngram <= w.length; i++) {
      const g = w.slice(i, i + ngram);
      if (g.filter((x) => !STOP.has(x) && !/^\d/.test(x)).length < 2) continue;
      seen.add(g.join(" "));
    }
    for (const g of seen) count.set(g, (count.get(g) || 0) + 1);
  }
  return [...count].filter(([, n]) => n >= minArticles).sort((a, b) => b[1] - a[1]).map(([g]) => g).slice(0, 60);
}
export function bannedHits(text, banned) {
  const w = " " + words(text).join(" ") + " ";
  return banned.filter((b) => w.includes(" " + b + " "));
}

// Themes explored: the main idea of each article. A draft whose theme matches one explored in the last
// `themeLookback` articles is rejected, unless it deliberately revisits that theme to develop it.
const themeKey = (t) => new Set(words(t).filter((w) => !STOP.has(w) && !/^(runs?|day|days|the)$/.test(w)).map((w) => w.replace(/(ly|ing|s|ed)$/, "")));
export function themeOf(a) { return a.theme || (a.themes || []).slice(0, 3).join(" ") || a.angle || ""; }
export function themeCheck(draft, past, { themeLookback = 6, themeJaccardMax = 0.5 } = {}) {
  const dt = themeKey(draft.theme || ""); if (!dt.size) return { problem: null, themes: past.slice(-themeLookback).map((p) => `Day ${p.day}: ${themeOf(p)}`) };
  const rev = themeKey(draft.revisits_theme || "");
  for (const p of past.slice(-themeLookback)) {
    const pt = themeKey(themeOf(p)); if (!pt.size) continue;
    let inter = 0; for (const x of dt) if (pt.has(x)) inter++;
    const j = inter / Math.min(dt.size, pt.size); // overlap: a short theme contained in a longer one still counts
    if (j < (themeJaccardMax ?? 0.5) || inter < 1) continue;
    if (inter === 1 && Math.min(dt.size, pt.size) > 2) continue;
    if (rev.size && jaccard(rev, pt) > themeJaccardMax) return { problem: null, deliberateRevisit: p.date, themes: [] };
    return { problem: `Theme "${draft.theme}" was already explored on ${p.date} ("${themeOf(p)}"). Pick a different idea, or if you are deliberately returning to it to develop or revise it, set revisits_theme to that theme and move your thinking forward.`, themes: [] };
  }
  return { problem: null, themes: [] };
}
export const recentThemes = (past, n = 6) => past.slice(-n).map((p) => `Day ${p.day} (${p.date}): ${themeOf(p)}`);
