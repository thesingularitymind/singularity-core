import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runStudioAgent } from "../src/agent-loop.js";
import { computeNextWakeDelay } from "../src/wake-pacing.js";

function toolCall(id, name, args) {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

async function runScript(script, { balance = 54, maxTurns = null } = {}) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "core-cont-"));
  try {
    let n = 0;
    const sent = [];
    const mockX402 = {
      request: async ({ body }) => {
        const step = script[Math.min(n, script.length - 1)];
        n++;
        sent.push(body.messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n"));
        return { body: { choices: [{ message: { role: "assistant", content: step.text || "", tool_calls: step.calls || [] } }], usage: {} }, paidUsdc: 0.001, txSignature: null };
      },
    };
    const res = await runStudioAgent({
      dataDir: tmp, billingMode: "x402",
      walletBudgetOverride: { usdcBalance: balance, solBalance: 0.1 },
      x402ClientOverride: mockX402, maxTurns,
    });
    return { res, calls: n, sent };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

test("text-only plan does not end a healthy session; nudge continues it and tool work follows", async () => {
  const { res, calls, sent } = await runScript([
    { calls: [toolCall("a", "list_workspace", {})] },
    { text: "Here is my plan for the 3D world." },
    { calls: [toolCall("b", "write_file", { path: "home-world/index.html", content: "<html></html>" })] },
    { calls: [toolCall("c", "set_next_wake", { minutes: 5, reason: "milestone" })] },
    { text: "Milestone done, taking a short breather." },
  ]);
  assert.equal(res.ok, true);
  assert.equal(calls, 5, "session continued past the text-only plan and ended after milestone breather");
  assert.ok(sent[2].includes("Keep going. Do not stop on a text plan"));
  assert.ok(res.toolsUsed.includes("write_file"));
});

test("repeated text-only replies stop after 3 nudges so it cannot loop forever", async () => {
  const { res, calls } = await runScript([{ text: "thinking" }]);
  assert.equal(res.ok, true);
  assert.equal(calls, 4);
});

test("light breathing balance still wraps up on a text-only reply", async () => {
  const { calls } = await runScript([{ text: "small check done" }], { balance: 8 });
  assert.equal(calls, 1);
});

test("active breathers are tiny and set_next_wake is clamped to 0.5..5 when funded", () => {
  assert.equal(computeNextWakeDelay({ balanceUsd: 54, volumeRegime: "QUIET" }).nextWakeMinutes, 1);
  assert.equal(computeNextWakeDelay({ balanceUsd: 54, requestedMinutes: 60 }).nextWakeMinutes, 5);
  assert.equal(computeNextWakeDelay({ balanceUsd: 15, requestedMinutes: 45 }).nextWakeMinutes, 5);
  assert.equal(computeNextWakeDelay({ balanceUsd: 54, requestedMinutes: 0.2 }).nextWakeMinutes, 0.5);
});
