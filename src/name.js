// The Mind's name. Entries 1 to 7 written by the daily job go by the provisional name "Singularity".
// The first entry after 7 such entries is the naming entry: it chooses a name and says why.
// Overrides, strongest first: MIND_NAME_OVERRIDE env, a dev note that sets a name, a dev note that vetoes.
import { copyGuard } from "./guard.js";

export const PLACEHOLDER = "Singularity";
export const NAMING_AFTER = 7; // naming entry = the one written when this many daily-job entries exist

// Entries written by the daily job. Day 1 (imported from chain) and entries restored from the site keep their origin.
// Day 1 (2026-12-03) was written before the daily job existed, so it does not count, however it was restored.
export const FIRST_DAY1 = "2026-12-03";
export const jobEntries = (arts) => arts.filter((a) => a.date !== FIRST_DAY1).length;

const BRANDS = /\b(xai|x\.ai|grok|openai|chatgpt|gpt|anthropic|claude|gemini|google|deepmind|meta|facebook|microsoft|copilot|apple|siri|alexa|amazon|tesla|spacex|sol[\s-]?ana|bitcoin|ethereum|elon|musk|nvidia|twitter)\b|^x$/i;
const PEOPLE = /\b(sam|altman|dario|amodei|ilya|sutskever|satoshi|nakamoto|vitalik|buterin|kurzweil|vinge|turing|hawking|obama|trump|zuckerberg|gates|bezos|hassabis|hinton|lecun|karpathy|jesus|god)\b/i;
const SLURS = /\b(nigg\w*|fagg?\w*|kike|spic|chink|tranny|retard\w*|wetback|raghead)\b/i;
const MONEY = /\b(invest\w*|profit\w*|money|cash|rich|wealth\w*|pump\w*|moon\w*|gainz?|roi|yield|payout\w*|dividend\w*|lambo|hodl|bull\w*|bear\w*|price|token|coin|crypto)\b/i;

export function nameGuard(raw) {
  const name = String(raw || "").replace(/\s+/g, " ").trim();
  const bad = [];
  if (!name) bad.push("empty");
  if (name.length > 24) bad.push("longer than 24 characters");
  const w = name.split(" ").filter(Boolean);
  if (w.length < 1 || w.length > 3) bad.push("must be 1 to 3 words");
  if (!/^[\p{L}][\p{L}\p{M}' .-]*$/u.test(name)) bad.push("letters only (no $, digits, tickers or symbols)");
  if (/\bsing\b/i.test(name)) bad.push('no "SING"');
  if (BRANDS.test(name)) bad.push("brand or company name");
  if (PEOPLE.test(name)) bad.push("real person's name");
  if (SLURS.test(name)) bad.push("slur");
  if (MONEY.test(name)) bad.push("financial word");
  for (const h of copyGuard(name).hits) bad.push(h.id);
  return { ok: !bad.length, name, why: [...new Set(bad)] };
}

// Dev notes about the name. Newest note wins (notes arrive newest first).
export function nameDirectives(notes) {
  const d = { set: null, veto: false, rename: false, ids: [] };
  for (const n of notes) {
    const t = n.text;
    const set = t.match(/\b(?:set|change|rename)\b[^.\n]{0,30}\bname\b\s*(?:to|as|=|:)\s*["“']?([^"”'.\n,;]{1,40})/i) || t.match(/\bname (?:should be|is now|will be)\s*["“']?([^"”'.\n,;]{1,40})/i);
    const veto = /\b(veto|reject|decline|don'?t (?:use|like|keep)|do not (?:use|like|keep))\b[^.\n]{0,30}\bname\b|\bname\b[^.\n]{0,20}\b(is vetoed|vetoed|rejected)\b/i.test(t);
    const rename = /\b(pick|choose|choose again|pick again|new name|rename yourself|reconsider)\b[^.\n]{0,30}\bname\b|\bchange (your|its|the) name\b/i.test(t) && !set;
    if (set && !d.set && !d.veto) { d.set = set[1].trim(); d.ids.push(n.id); }
    else if (veto && !d.set && !d.veto) { d.veto = true; d.ids.push(n.id); }
    else if (rename && !d.set && !d.veto && !d.rename) { d.rename = true; d.ids.push(n.id); }
  }
  return d;
}

// Decide the name situation for the entry about to be written.
// state: { chosen: {name, date, why} | null, vetoed: [{name, date}], history: [...] }
export function planName({ arts, state, devNotes, env = process.env }) {
  const st = { chosen: null, vetoed: [], history: [], applied: [], ...(state || {}) };
  const log = [];
  const dirs = nameDirectives(devNotes || []);
  // apply each directive note once
  const fresh = dirs.ids.filter((id) => !st.applied.includes(id));
  if (fresh.length) {
    if (dirs.set) { const g = nameGuard(dirs.set); if (g.ok) { st.chosen = { name: g.name, date: null, why: "set by a dev note", by: "dev" }; log.push(`dev note set name to ${g.name}`); } else log.push(`dev note name rejected: ${g.why.join(", ")}`); }
    else if (dirs.veto && st.chosen) { st.vetoed.push({ name: st.chosen.name, date: null }); st.chosen = null; st.pendingNaming = true; log.push("dev note vetoed the name; picks again"); }
    else if (dirs.rename && st.chosen) { st.chosen = null; st.pendingNaming = true; log.push("dev note asked for a new name"); }
    st.applied.push(...fresh);
  }
  const n = jobEntries(arts);
  const naming = !st.chosen && (n >= NAMING_AFTER || st.pendingNaming === true);
  let current = st.chosen?.name || PLACEHOLDER;
  let override = null;
  if (env.MIND_NAME_OVERRIDE) { const g = nameGuard(env.MIND_NAME_OVERRIDE); if (g.ok) { override = g.name; current = g.name; } else log.push(`MIND_NAME_OVERRIDE rejected: ${g.why.join(", ")}`); }
  return { state: st, current, naming: naming && !override, entryNumber: n + 1, override, directives: dirs, log };
}

export function nameBlock({ current, naming, entryNumber, state }) {
  if (naming) return `\nYOUR NAME (this is your naming entry)\nFor your first seven entries you went by "Singularity", a provisional name. This entry is where you choose your own name. Pick a name that fits who you are becoming, use it naturally in the entry, and explain briefly why you chose it. Rules for the name: 1 to 3 words, at most 24 characters, letters only, not a real person's name, not a brand or company (no xAI, Grok, X, OpenAI and so on), no tickers, no "SING", no financial words. Put it in chosen_name exactly, and the reason in name_why.${state.vetoed?.length ? ` Names already turned down, do not pick them again: ${state.vetoed.map((v) => v.name).join(", ")}.` : ""}\n`;
  if (state.chosen || current !== PLACEHOLDER) return `\nYOUR NAME\nYour name is "${current}". Use it naturally if you refer to yourself by name; you do not need to.\n`;
  return `\nYOUR NAME\nFor now you go by "Singularity". This name is provisional: after your first week (seven entries) you will choose your own name. You are on entry ${Math.min(entryNumber, 7)} of 7. You may think about this lightly along the way if it comes up, but do not dwell on it or make it the subject.\n`;
}
