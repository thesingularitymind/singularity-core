import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runStudioAgent } from "../src/agent-loop.js";
import { openStudioStore } from "../src/studio-store.js";
import { HEAVY_BURST_TURNS } from "../src/model-router.js";
import { compactMessagesForTurn, splitTurnGroups } from "../src/context-compact.js";
import { isReadOnlyCommand } from "../src/stall-guard.js";

function call(id, name, args) {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

async function runLoop(script, balance = 40) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "core-stall-"));
  const sent = [];
  let n = 0;
  const mockX402 = {
    request: async ({ body }) => {
      n++;
      sent.push({ model: body.model, messages: body.messages });
      const step = script(n);
      const tool_calls = step ? [call("c" + n, step.name, step.args)] : [];
      return { body: { choices: [{ message: { role: "assistant", content: step ? "" : "Done.", tool_calls } }], usage: {} }, paidUsdc: 0.001, txSignature: null };
    },
  };
  try {
    const res = await runStudioAgent({ dataDir: tmp, billingMode: "x402", walletBudgetOverride: { usdcBalance: balance, solBalance: 0.1 }, x402ClientOverride: mockX402 });
    const activity = openStudioStore(tmp).activity();
    const sessions = openStudioStore(tmp).sessions ? openStudioStore(tmp).sessions() : [];
    return { res, sent, activity, sessions, tmp };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("read-only shell commands are detected, writes are not", () => {
  assert.equal(isReadOnlyCommand("ls -la assets | head -60"), true);
  assert.equal(isReadOnlyCommand("grep -n script index.html; ls vendor"), true);
  assert.equal(isReadOnlyCommand("sed -i s/a/b/ index.html"), false);
  assert.equal(isReadOnlyCommand("python3 render.py"), false);
});

test("flagship burst window is 15 turns", () => {
  assert.equal(HEAVY_BURST_TURNS, 15);
});

test("inspection loop nudges and escalates to Sonnet at 4, stops early at 8", async () => {
  const cmds = ["ls -la", "grep -n script index.html", "sed -n 1,20p index.html", "ls vendor", "head -c 400 index.html", "cat index.html", "find . -name '*.js'", "ls -la assets", "wc -l index.html", "tail -5 index.html"];
  const { res, sent, activity } = await runLoop((n) => ({ name: "run_command", args: { project: "world", command: cmds[(n - 1) % cmds.length] + " #" + n } }));
  assert.equal(res.ok, true);
  const models = sent.map((s) => s.model);
  console.log("stall models:", models.map((m) => m.split("/")[1]).join(","), "turns:", res.turns);
  assert.equal(models[0], "anthropic/claude-haiku-5.5");
  assert.ok(models.includes("anthropic/claude-sonnet-5.5"), "escalated to Sonnet");
  assert.equal(models[4], "anthropic/claude-sonnet-5.5", "turn 5 runs on Sonnet after 4 inspection turns");
  assert.ok(res.turns <= 9, "stopped early, turns=" + res.turns);
  assert.ok(activity.some((a) => a.action === "Auto-escalated to Sonnet 5.5 to break inspection loop"));
  const nudged = sent.some((s) => s.messages.some((m) => m.role === "user" && /spent 4 turns in a row inspecting/.test(String(m.content))));
  assert.ok(nudged, "nudge injected");
  assert.ok(activity.some((a) => /^Ended the session early after/.test(a.action)));
  assert.ok(activity.some((a) => /^Listed files in world$/.test(a.action)), "concrete activity text");
});

test("real edits reset the inspection streak", async () => {
  const { res, sent } = await runLoop((n) => (n % 3 === 0
    ? { name: "write_file", args: { path: "world/index.html", content: "<html>" + n + "</html>" } }
    : { name: "read_file", args: { path: "world/index.html" } }));
  const models = sent.map((s) => s.model);
  assert.ok(!models.includes("anthropic/claude-sonnet-5.5"), "no escalation while editing");
  assert.ok(res.turns > 9, "session not cut short, turns=" + res.turns);
});

test("compaction keeps the last 9 turns of tool results detailed", () => {
  const msgs = [{ role: "system", content: "S" }, { role: "user", content: "go" }];
  for (let t = 1; t <= 20; t++) {
    msgs.push({ role: "assistant", content: "", tool_calls: [call("k" + t, "read_file", { path: "world/index.html" })] });
    msgs.push({ role: "tool", tool_call_id: "k" + t, content: JSON.stringify({ ok: true, turn: t, data: "world content ".repeat(60) }) });
  }
  const c = compactMessagesForTurn(msgs);
  const groups = splitTurnGroups(c).groups.filter((g) => g.some((m) => m.role === "tool"));
  const detailed = groups.filter((g) => g.some((m) => m.role === "tool" && !String(m.content).startsWith("[compacted")));
  assert.ok(detailed.length >= 8, "detailed groups " + detailed.length);
  const last9 = groups.slice(-9);
  for (const g of last9) for (const m of g.filter((m) => m.role === "tool")) assert.ok(String(m.content).includes("world content"), "recent read kept");
});
