// Real USD budget ledger for the Singularity Mind autonomous agent.
// Enforces BOTH daily and monthly global caps AND per-channel caps BEFORE every API call.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MODEL_MENU } from "./wake-pacing.js";

// Conservative per-unit pricing estimates (USD) for xAI models.
export const MODEL_PRICING = {
  ...Object.fromEntries(MODEL_MENU.map((m) => [m.id, { inputPerM: m.input, outputPerM: m.output }])),
  "grok-4.7": { inputPerM: 3.0, outputPerM: 15.0 },
  "grok-4.6": { inputPerM: 3.0, outputPerM: 15.0 },
  "grok-4.5": { inputPerM: 3.0, outputPerM: 15.0 },
  "grok-4.3": { inputPerM: 2.0, outputPerM: 10.0 },
  "grok-4.20-0309-reasoning": { inputPerM: 2.0, outputPerM: 6.0 },
  "grok-4.20-0309-non-reasoning": { inputPerM: 2.0, outputPerM: 6.0 },
  "grok-imagine-image-2.0": { perImage: 0.07 },
  "grok-imagine-image": { perImage: 0.07 },
  "grok-imagine-video-1.5": { perVideo: 0.25 },
  "grok-imagine-video-1.5-lite": { perVideo: 0.15 },
};

export function estimateChatCost(model, usage = {}) {
  if (typeof usage.cost_in_usd_ticks === "number" && usage.cost_in_usd_ticks > 0) {
    return Number((usage.cost_in_usd_ticks / 1e10).toFixed(6));
  }
  const p = MODEL_PRICING[model] || { inputPerM: 3.0, outputPerM: 15.0 };
  const promptTok = Number(usage.prompt_tokens || usage.input_tokens || 0);
  const compTok = Number(usage.completion_tokens || usage.output_tokens || 0);
  const cost = (promptTok / 1_000_000) * p.inputPerM + (compTok / 1_000_000) * p.outputPerM;
  return Number(cost.toFixed(6));
}

export function estimateImageCost(model, count = 1) {
  const p = MODEL_PRICING[model] || { perImage: 0.07 };
  return Number(((p.perImage || 0.07) * count).toFixed(6));
}

export function estimateVideoCost(model, count = 1) {
  const p = MODEL_PRICING[model] || { perVideo: 0.25 };
  return Number(((p.perVideo || 0.25) * count).toFixed(6));
}

export function nyDayKey(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t) => parts.find((x) => x.type === t)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function nyMonthKey(d = new Date()) {
  return nyDayKey(d).slice(0, 7);
}

export function openBudgetLedger(dataDir, caps = {}) {
  const studioDir = path.join(dataDir, "studio");
  mkdirSync(studioDir, { recursive: true });
  const ledgerPath = path.join(studioDir, "budget-ledger.json");

  const dailyCapUsd = Number(caps.budgetUsdPerDay ?? 0.75);
  const monthlyCapUsd = Number(caps.budgetUsdPerMonth ?? 20.0);
  const sessionCapUsd = caps.sessionCapUsd != null ? Number(caps.sessionCapUsd) : null;
  const channelCaps = caps.channelCaps || {};

  function load() {
    if (!existsSync(ledgerPath)) return { days: {}, months: {}, entries: [] };
    try {
      const parsed = JSON.parse(readFileSync(ledgerPath, "utf8"));
      return {
        days: parsed.days || {},
        months: parsed.months || {},
        entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      };
    } catch {
      return { days: {}, months: {}, entries: [] };
    }
  }

  function save(data) {
    const tmp = ledgerPath + ".tmp";
    writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
    renameSync(tmp, ledgerPath);
  }

  let sessionSpentUsd = 0;

  function totals(now = new Date()) {
    const data = load();
    const day = nyDayKey(now);
    const month = nyMonthKey(now);
    const dayRec = data.days[day] || { total: 0, byChannel: {} };
    const monthRec = data.months[month] || { total: 0, byChannel: {} };
    return {
      day,
      month,
      spentToday: Number((dayRec.total || 0).toFixed(6)),
      spentMonth: Number((monthRec.total || 0).toFixed(6)),
      sessionSpent: Number(sessionSpentUsd.toFixed(6)),
      byChannelDay: { ...(dayRec.byChannel || {}) },
      byChannelMonth: { ...(monthRec.byChannel || {}) },
      dailyCapUsd,
      monthlyCapUsd,
      sessionCapUsd,
      remainingToday: Number(Math.max(0, dailyCapUsd - (dayRec.total || 0)).toFixed(6)),
      remainingMonth: Number(Math.max(0, monthlyCapUsd - (monthRec.total || 0)).toFixed(6)),
      remainingSession: sessionCapUsd != null ? Number(Math.max(0, sessionCapUsd - sessionSpentUsd).toFixed(6)) : null,
    };
  }

  function canSpend({ estimatedUsd = 0.01, channel = "web-creations", now = new Date() } = {}) {
    const t = totals(now);
    const est = Number(estimatedUsd || 0);
    if (t.spentToday + est > dailyCapUsd + 1e-9) {
      return { allowed: false, reason: `daily cap reached ($${t.spentToday.toFixed(4)} / $${dailyCapUsd.toFixed(2)})`, totals: t };
    }
    if (t.spentMonth + est > monthlyCapUsd + 1e-9) {
      return { allowed: false, reason: `monthly cap reached ($${t.spentMonth.toFixed(4)} / $${monthlyCapUsd.toFixed(2)})`, totals: t };
    }
    if (sessionCapUsd != null && t.sessionSpent + est > sessionCapUsd + 1e-9) {
      return { allowed: false, reason: `session cap reached ($${t.sessionSpent.toFixed(4)} / $${sessionCapUsd.toFixed(2)})`, totals: t };
    }
    const chCap = channelCaps[channel];
    if (chCap) {
      const chDay = t.byChannelDay[channel] || 0;
      const chMonth = t.byChannelMonth[channel] || 0;
      if (chCap.budgetUsdPerDay != null && chDay + est > chCap.budgetUsdPerDay + 1e-9) {
        return { allowed: false, reason: `channel "${channel}" daily cap reached ($${chDay.toFixed(4)} / $${chCap.budgetUsdPerDay.toFixed(2)})`, totals: t };
      }
      if (chCap.budgetUsdPerMonth != null && chMonth + est > chCap.budgetUsdPerMonth + 1e-9) {
        return { allowed: false, reason: `channel "${channel}" monthly cap reached ($${chMonth.toFixed(4)} / $${chCap.budgetUsdPerMonth.toFixed(2)})`, totals: t };
      }
    }
    return { allowed: true, reason: "ok", totals: t };
  }

  function record({ usd, channel = "web-creations", model = "unknown", kind = "chat", meta = {}, now = new Date() }) {
    const amount = Number(Number(usd || 0).toFixed(6));
    const data = load();
    const day = nyDayKey(now);
    const month = nyMonthKey(now);
    data.days[day] ||= { total: 0, byChannel: {} };
    data.months[month] ||= { total: 0, byChannel: {} };
    data.days[day].total = Number((data.days[day].total + amount).toFixed(6));
    data.days[day].byChannel[channel] = Number(((data.days[day].byChannel[channel] || 0) + amount).toFixed(6));
    data.months[month].total = Number((data.months[month].total + amount).toFixed(6));
    data.months[month].byChannel[channel] = Number(((data.months[month].byChannel[channel] || 0) + amount).toFixed(6));
    data.entries.push({
      at: now.toISOString(),
      day,
      month,
      channel,
      model,
      kind,
      usd: amount,
      ...meta,
    });
    if (data.entries.length > 500) data.entries = data.entries.slice(-500);
    save(data);
    sessionSpentUsd = Number((sessionSpentUsd + amount).toFixed(6));
    return totals(now);
  }

  return { ledgerPath, totals, canSpend, record };
}
