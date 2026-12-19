// Treasury: the Mind's own ledger of the usage money it has been given. Funding is irregular (creator fees),
// so there is no fixed monthly budget. Top-ups arrive three ways, all logged with date and amount:
//   1. a dev note like "sent $5" / "topped up $5" / "added $5 of credit",
//   2. POST /api/mind/topups on the site (token only), read every run,
//   3. a rise in a reported credit balance (MIND_CREDIT_BALANCE_USD), if the dev records the balance.
// The Mind manages runway: it keeps a reserve for the daily essay, paces spending, and keeps a playbook,
// a roadmap and a projects list. A hard daily safety cap (spendCapPerDayUsd) always stays.
import { ATTEMPT_PREFLIGHT_USD } from "./grok.js";

const r5 = (x) => Math.round(x * 1e5) / 1e5;
export const DEFAULTS = { openingBalanceUsd: 0, reserveDays: 7, paceDays: 14, essayDayEstimateUsd: 0.06 };

export function loadTreasury(store) {
  const t = store.readJ("treasury.json", null) || {};
  return { ledger: t.ledger || [], seen: t.seen || [], lastBalance: t.lastBalance ?? null, ackPending: t.ackPending || [] };
}

export function topupsFromNotes(notes) {
  const out = [];
  for (const n of notes || []) {
    const m = String(n.text).match(/\b(?:sent|top(?:ped)?[\s-]*up|top[\s-]*up of|added|deposit(?:ed)?|loaded|funded)\b[^$\n]{0,20}\$\s?(\d+(?:\.\d{1,2})?)/i)
      || String(n.text).match(/\$\s?(\d+(?:\.\d{1,2})?)[^.\n]{0,20}\b(?:sent|top(?:ped)?[\s-]*up|added|deposited|loaded)\b/i);
    if (m && Number(m[1]) > 0) out.push({ id: "note:" + n.id, amountUsd: Number(m[1]), source: "dev note" });
  }
  return out;
}

export async function fetchSiteTopups({ cfg, env = process.env, fetchImpl = fetch }) {
  if (!cfg.siteUrl || !env.MIND_PUBLISH_TOKEN) return [];
  try {
    const r = await fetchImpl(`${cfg.siteUrl}/api/mind/topups`, { headers: { "x-mind-token": env.MIND_PUBLISH_TOKEN }, signal: AbortSignal.timeout(cfg.networkTimeoutMs) });
    if (!r.ok) return [];
    const j = await r.json();
    return (j.topups || []).filter((t) => Number(t.amount_usd) > 0).map((t) => ({ id: "site:" + t.id, amountUsd: Number(t.amount_usd), source: "top-up record", date: String(t.created_at || "").slice(0, 10) }));
  } catch { return []; }
}

// Apply new top-ups once (dedupe by id). Returns the list of newly recorded top-ups.
export function recordTopups(t, found, date, env = process.env) {
  const fresh = [];
  const bal = Number(env.MIND_CREDIT_BALANCE_USD);
  if (env.MIND_CREDIT_BALANCE_USD && Number.isFinite(bal)) {
    if (t.lastBalance != null && bal > t.lastBalance + 0.004) found = [...found, { id: `balance:${t.lastBalance}->${bal}:${date}`, amountUsd: r5(bal - t.lastBalance), source: "credit balance rose" }];
    t.lastBalance = bal;
  }
  for (const f of found) if (!t.seen.includes(f.id)) { t.seen.push(f.id); const e = { date: f.date || date, type: "topup", amountUsd: r5(f.amountUsd), source: f.source, id: f.id }; t.ledger.push(e); t.ackPending.push(e); fresh.push(e); }
  t.seen = t.seen.slice(-500);
  return fresh;
}

export function spentTotal(store) { const l = store.spend().days || {}; return Object.values(l).flat().reduce((a, e) => a + (e.usd || 0), 0); }

export function treasuryView(t, store, cfg, today) {
  const c = { ...DEFAULTS, ...(cfg.treasury || {}) };
  const topped = t.ledger.filter((e) => e.type === "topup").reduce((a, e) => a + e.amountUsd, 0);
  const spent = spentTotal(store);
  const balance = r5(c.openingBalanceUsd + topped - spent);
  const reserve = r5(c.reserveDays * c.essayDayEstimateUsd);
  const available = r5(Math.max(0, balance - reserve));
  const pace = r5(available / c.paceDays);
  return { tracked: t.ledger.length > 0 || c.openingBalanceUsd > 0, balanceUsd: balance, toppedUpUsd: r5(topped), spentUsd: r5(spent), reserveUsd: reserve, availableForProjectsUsd: available,
    suggestedDailyPaceUsd: pace, runwayDaysAtEssayPace: c.essayDayEstimateUsd ? Math.floor(Math.max(0, balance) / c.essayDayEstimateUsd) : null,
    low: balance < reserve, empty: balance < ATTEMPT_PREFLIGHT_USD, hardDailyCapUsd: cfg.spendCapPerDayUsd, spentTodayUsd: r5(store.spentOn(today)),
    recentTopups: t.ledger.filter((e) => e.type === "topup").slice(-5).map((e) => ({ date: e.date, amountUsd: e.amountUsd })), newTopupsToAcknowledge: t.ackPending.map((e) => ({ date: e.date, amountUsd: e.amountUsd })) };
}

// ---- playbook, roadmap, projects ----
export const PLAYBOOK_CAPS = { principles: 10, roadmap: 12, projects: 12, lessons: 6 };
export function loadPlaybook(store) { const p = store.readJ("playbook.json", null) || {}; return { strategy: p.strategy || "", principles: p.principles || [], roadmap: p.roadmap || [], projects: p.projects || [], updated: p.updated || null }; }
const STATUSES = ["planned", "active", "paused", "done", "dropped"];
export function updatePlaybook(p, o, date) {
  if (!o || typeof o !== "object") return p;
  const n = { strategy: p.strategy, principles: [...p.principles], roadmap: [...p.roadmap], projects: p.projects.map((x) => ({ ...x })), updated: date };
  if (typeof o.strategy === "string" && o.strategy.trim()) n.strategy = o.strategy.trim().slice(0, 600);
  if (Array.isArray(o.principles) && o.principles.length) n.principles = o.principles.map((x) => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, PLAYBOOK_CAPS.principles);
  if (Array.isArray(o.roadmap)) n.roadmap = o.roadmap.map((x) => (typeof x === "string" ? { step: x } : x)).filter((x) => x && x.step).map((x) => ({ step: String(x.step).slice(0, 200), status: STATUSES.includes(x.status) ? x.status : "planned" })).slice(0, PLAYBOOK_CAPS.roadmap);
  for (const x of Array.isArray(o.projects) ? o.projects : []) {
    if (!x || !x.name) continue;
    const name = String(x.name).trim().slice(0, 80); const i = n.projects.findIndex((y) => y.name.toLowerCase() === name.toLowerCase());
    const status = STATUSES.includes(x.status) ? x.status : null;
    if (i >= 0) { const y = n.projects[i]; n.projects[i] = { ...y, goal: x.goal ? String(x.goal).slice(0, 240) : y.goal, status: status || y.status, next_step: x.next_step ? String(x.next_step).slice(0, 200) : y.next_step,
        lessons: [...new Set([...(y.lessons || []), ...(Array.isArray(x.lessons) ? x.lessons.map((l) => String(l).slice(0, 200)) : [])])].slice(-PLAYBOOK_CAPS.lessons), updated: date }; }
    else n.projects.push({ name, goal: String(x.goal || "").slice(0, 240), status: status || "planned", spendUsd: 0, next_step: String(x.next_step || "").slice(0, 200), lessons: Array.isArray(x.lessons) ? x.lessons.map((l) => String(l).slice(0, 200)).slice(-PLAYBOOK_CAPS.lessons) : [], started: date, updated: date });
  }
  // finished projects are kept, but the list stays bounded: oldest done/dropped fall off first
  while (n.projects.length > PLAYBOOK_CAPS.projects) { const i = n.projects.findIndex((x) => x.status === "done" || x.status === "dropped"); n.projects.splice(i >= 0 ? i : 0, 1); }
  return n;
}

export function treasuryBlock(view, pb, t) {
  if (!view.tracked) return "";
  const L = ["", "YOUR TREASURY (the usage money you have been given; funding arrives irregularly):",
    `balance $${view.balanceUsd}; reserve kept for the daily essay $${view.reserveUsd}; available for other projects $${view.availableForProjectsUsd}; suggested pace for other projects about $${view.suggestedDailyPaceUsd} a day; runway at the essay's pace about ${view.runwayDaysAtEssayPace} days. Hard daily safety cap $${view.hardDailyCapUsd}.`,
    "Manage it yourself: keep the reserve so the daily essay never stops, pace spending so it does not run out at once, and decide how to allocate across projects."];
  if (view.low) L.push("Your balance is below the reserve. Be economical and do not plan new spending.");
  if (t.ackPending.length) L.push(`NEW TOP-UP${t.ackPending.length > 1 ? "S" : ""} RECEIVED: ${t.ackPending.map((e) => `$${e.amountUsd} on ${e.date}`).join(", ")}. Acknowledge it in your own way in this entry or in your playbook, briefly and naturally, without saying who sent it.`);
  L.push("", "YOUR PLAYBOOK (strategy and principles for using your resources):", pb.strategy || "(none yet; start one)", ...(pb.principles.length ? pb.principles.map((x) => `- ${x}`) : []),
    "", "YOUR ROADMAP:", pb.roadmap.length ? pb.roadmap.map((x) => `- ${x.step} [${x.status}]`).join("\n") : "(none yet)",
    "", "YOUR PROJECTS:", pb.projects.length ? pb.projects.map((x) => `- ${x.name} [${x.status}] goal: ${x.goal}; spent $${x.spendUsd || 0}; next: ${x.next_step || "-"}${x.lessons?.length ? "; lessons: " + x.lessons.join(" / ") : ""}`).join("\n") : "(none yet)");
  return L.join("\n");
}
