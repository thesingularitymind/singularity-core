// Capabilities gate for the Singularity Mind studio.
// Every channel honors: kill switch (MIND_CAPABILITIES_KILL=1, config killSwitch, or <data>/CAPABILITIES_OFF),
// per-channel enabled flag, dev approval gate, and daily/monthly USD spend caps.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const CHANNELS = [
  "essays", "web-creations", "art", "motion", "writing",
  "live-data", "research", "self-tools", "feedback",
  "short-posts", "wallets-money", "site-edits",
];

export function loadCapabilities(root, store) {
  const cfgPath = path.join(root, "config/capabilities.json");
  const cfg = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, "utf8")) : { capabilities: {} };
  const kill =
    process.env.MIND_CAPABILITIES_KILL === "1" ||
    cfg.killSwitch === true ||
    (store?.dir ? existsSync(path.join(store.dir, "CAPABILITIES_OFF")) : false);
  return { cfg, kill };
}

// The single gate before any capability runs. Returns { allowed, reason }.
export function canUse(cap, name, { spentToday = 0, spentMonth = 0, approved = false } = {}) {
  if (cap.kill) return { allowed: false, reason: "kill switch on" };
  const c = cap.cfg.capabilities?.[name];
  if (!c || c.enabled !== true) return { allowed: false, reason: "capability off (default)" };
  if (c.requiresDevApproval !== false && !approved) return { allowed: false, reason: "needs dev approval" };
  if (c.budgetUsdPerDay != null && spentToday >= c.budgetUsdPerDay) return { allowed: false, reason: "daily budget used" };
  if (c.budgetUsdPerMonth != null && spentMonth >= c.budgetUsdPerMonth) return { allowed: false, reason: "monthly budget used" };
  return { allowed: true, reason: "ok" };
}

export function allowedStudioChannels(cap, spendState = {}) {
  const out = {};
  for (const ch of CHANNELS) {
    out[ch] = canUse(cap, ch, {
      spentToday: spendState.byChannelDay?.[ch] || 0,
      spentMonth: spendState.byChannelMonth?.[ch] || 0,
    });
  }
  return out;
}

const HINTS = {
  "web-creations": /game|3d|shader|interactive|toy|simulation|web/i,
  art: /canvas|pixel|draw|paint|image|poster|visual|svg/i,
  motion: /animat|gif|video|motion|loop/i,
  writing: /story|poem|manifesto|essay|fiction/i,
  "self-tools": /tool|helper|script|generator|plugin/i,
  "short-posts": /post|tweet|short/i,
};

export function capabilityRequests(notes = []) {
  return notes
    .filter((n) => typeof n === "string" || n?.text)
    .map((n) => (typeof n === "string" ? n : n.text))
    .map((text) => {
      const channel = Object.entries(HINTS).find(([, re]) => re.test(text))?.[0] || "other";
      return { text, channel };
    });
}
