#!/usr/bin/env node
// CLI & Railway cron runner for the autonomous Singularity Mind studio agent.
import path from "node:path";
import { runStudioAgent } from "./agent-loop.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const args = process.argv.slice(2);
const arg = (k, d = null) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};

const dataDir = path.resolve(ROOT, arg("--data", process.env.MIND_DATA_DIR || "/data"));
// Hard cap of 45 turns per session (MIND_HARD_TURN_CAP). 0, unset, or non-numeric = the hard cap.
// A smaller --max-turns is honored; a larger one is clamped to the hard cap.
const rawMaxTurns = Number(arg("--max-turns", process.env.MIND_MAX_TURNS || "0"));
const maxTurns = Number.isFinite(rawMaxTurns) && rawMaxTurns > 0 ? rawMaxTurns : null;
const sessionCapUsd = arg("--max-usd") != null ? Number(arg("--max-usd")) : (process.env.MIND_SESSION_CAP_USD ? Number(process.env.MIND_SESSION_CAP_USD) : null);
const model = arg("--model", process.env.MIND_AGENT_MODEL || null);
const directive = arg("--directive", null);

const result = await runStudioAgent({
  dataDir,
  root: ROOT,
  model,
  maxTurns,
  sessionCapUsd,
  directive,
  onEvent: (ev) => {
    if (ev.type === "turn_start") {
      console.error(`[mind-studio] turn ${ev.turn} (rem today: $${ev.remainingToday?.toFixed(3)})`);
    } else if (ev.type === "tool_start") {
      console.error(`[mind-studio] -> tool: ${ev.name}(${(ev.args || []).join(", ")})`);
    } else if (ev.type === "budget_stop") {
      console.error(`[mind-studio] budget stop: ${ev.reason}`);
    }
  },
});

console.log(JSON.stringify({
  ok: result.ok,
  skipped: result.skipped || false,
  reason: result.reason || null,
  error: result.error || null,
  turns: result.turns || 0,
  model: result.model || model,
  toolsUsed: result.toolsUsed || [],
  published: (result.published || []).map((p) => ({ id: p.id, title: p.title, kind: p.kind, project: p.project })),
  budget: result.budget || null,
  summary: (result.finalText || "").slice(0, 600),
}, null, 2));

if (!result.ok && !result.skipped) process.exit(1);
