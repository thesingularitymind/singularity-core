import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runStudioAgent } from "../src/agent-loop.js";
import { computeRunwayPlan } from "../src/coin-runway.js";
import { openStudioStore } from "../src/studio-store.js";

const call = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

async function run(balance, script) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "core-funded-"));
  try {
    let n = 0;
    const sent = [];
    const mockX402 = {
      request: async ({ body }) => {
        const step = script[Math.min(n++, script.length - 1)];
        sent.push(body.messages.map((m) => typeof m.content === "string" ? m.content : "").join("\n"));
        return { body: { choices: [{ message: { role: "assistant", content: step.text || "", tool_calls: step.calls || [] } }], usage: {} }, paidUsdc: 0.001, txSignature: null };
      },
    };
    const res = await runStudioAgent({
      dataDir: tmp, billingMode: "x402",
      walletBudgetOverride: { usdcBalance: balance, solBalance: 0.1 },
      x402ClientOverride: mockX402, maxTurns: script.length,
      fetchImpl: async () => ({ ok: false, status: 503, json: async () => null }),
    });
    return { res, sent, activity: openStudioStore(tmp).activity() };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("wake activity logs only the applied time once", async () => {
  const { activity } = await run(86, [
    { calls: [call("a", "set_next_wake", { minutes: 30, reason: "breather" })] },
    { calls: [call("b", "set_next_wake", { minutes: 60, reason: "breather" })] },
    { calls: [call("c", "set_next_wake", { minutes: -1, reason: "invalid" })] },
  ]);
  const wakes = activity.filter((a) => a.tool === "set_next_wake").reverse();
  assert.deepEqual(wakes.map((a) => a.action), [
    "Set its own next wake in 5 min (ACTIVE)",
    "Set its own next wake in 5 min (ACTIVE)",
    "Could not set its next wake",
  ]);
  for (const a of wakes) assert.doesNotMatch(JSON.stringify(a), /"(?:minutes|requestedMinutes)":/);

  const low = await run(8, [{ calls: [call("d", "set_next_wake", { minutes: 60, reason: "breather" })] }]);
  assert.deepEqual(low.activity.filter((a) => a.tool === "set_next_wake").map((a) => a.action), [
    "Set its own next wake in 60 min (LIGHT_BREATHING)",
  ]);
});

test("older duplicate wake entries are merged into the applied entry", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "core-old-wake-"));
  try {
    const store = openStudioStore(tmp);
    mkdirSync(path.join(tmp, "studio"), { recursive: true });
    writeFileSync(path.join(tmp, "studio", "activity.json"), JSON.stringify([
      { id: "2", tool: "set_next_wake", sessionId: "s", action: "Set its own next wake in 30 min", costUsd: 0.03 },
      { id: "1", tool: "set_next_wake", sessionId: null, action: "Set its own next wake in 5 min (ACTIVE)", costUsd: 0 },
      { id: "0", tool: "write_file", action: "Wrote a file" },
    ]));
    const list = store.activity();
    assert.deepEqual(list.map((a) => a.action), ["Set its own next wake in 5 min (ACTIVE)", "Wrote a file"]);
    assert.equal(list[0].costUsd, 0.03);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("healthy balances encourage ambitious creations during quiet volume", async () => {
  for (const balance of [25, 86]) {
    const plan = computeRunwayPlan({ usdcBalance: balance, volume24hUsd: 1000 });
    assert.equal(plan.volumeRegime, "QUIET");
    assert.match(plan.pacingGuidance, /ambitious creations/);
    assert.match(plan.pacingGuidance, /anthropic\/claude-sonnet-5\.5/);
    assert.doesNotMatch(plan.pacingGuidance, /fresh fees will be small/);
  }
  const { sent } = await run(86, [{ calls: [call("a", "check_coin_runway", {})] }, { text: "Done." }]);
  assert.match(sent[0], /only request 0\.5 to 5 minutes/);
  assert.match(sent[0], /Match the model to the moment/);
  assert.doesNotMatch(sent[0], /Never burn through your treasury in one session when volume is quiet/);
  assert.match(sent[1], /only request 0\.5 to 5 minutes/);
  const runway = JSON.parse(sent[1].split("\n").find((l) => l.includes('"selfPacing"')) || "{}");
  assert.match(runway.selfPacing.rules, /only request 0\.5 to 5 minutes/);
  assert.match(runway.selfPacing.rules, /anthropic\/claude-sonnet-5\.5/);

  const mid = await run(10, [{ text: "Done." }]);
  assert.match(mid.sent[0], /only request 0\.5 to 5 minutes/);
});

test("low balances keep conservation guidance", async () => {
  assert.match(computeRunwayPlan({ usdcBalance: 8 }).pacingGuidance, /fresh fees will be small/);
  assert.equal(computeRunwayPlan({ usdcBalance: 8 }).sessionSoftCapUsd, 0.75);
  assert.match(computeRunwayPlan({ usdcBalance: 4 }).pacingGuidance, /ultra-lean/);
  assert.equal(computeRunwayPlan({ usdcBalance: 0 }).pacingGuidance, "Wallet is empty. Wait for USDC funding.");
  const { sent } = await run(8, [{ text: "Done." }]);
  assert.match(sent[0], /Never burn through your treasury in one session when volume is quiet/);
  assert.match(sent[0], /Between \$5 and \$10 USDC you are in light breathing mode/);
  assert.doesNotMatch(sent[0], /only request 0\.5 to 5 minutes/);
});
