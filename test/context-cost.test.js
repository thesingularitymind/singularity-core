import test from "node:test";
import assert from "node:assert/strict";
import { compactMessagesForTurn, validateToolPairing, splitTurnGroups } from "../src/context-compact.js";
import { FAST_DEFAULT_MODEL, isHeavyModel, MODEL_REGISTRY } from "../src/model-router.js";
import { isModelAllowedForTier, evaluateSurvivalTier } from "../src/survival-tiers.js";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runStudioAgent } from "../src/agent-loop.js";

function bigHistory(turns, toolChars = 9000) {
  const msgs = [
    { role: "system", content: "SYSTEM " + "s".repeat(3000) },
    { role: "user", content: "Build something great." },
  ];
  const names = ["list_workspace", "read_file", "web_research", "load_skill", "run_command", "write_file"];
  for (let t = 1; t <= turns; t++) {
    const n = 1 + (t % 3);
    const calls = [];
    for (let k = 0; k < n; k++) {
      const name = names[(t + k) % names.length];
      calls.push({ id: "call_" + t + "_" + k, type: "function", function: { name, arguments: JSON.stringify({ path: "proj/file" + t + "_" + k + ".js", content: name === "write_file" ? "x".repeat(5000) : undefined }) } });
    }
    msgs.push({ role: "assistant", content: "Step " + t + " thinking", tool_calls: calls });
    for (const c of calls) msgs.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify({ ok: true, data: "d".repeat(toolChars) }) });
  }
  return msgs;
}

test("pairing of the simulated history is valid before and after compaction", () => {
  const h = bigHistory(30);
  assert.equal(validateToolPairing(h).ok, true);
  const c = compactMessagesForTurn(h);
  const v = validateToolPairing(c);
  assert.equal(v.ok, true, v.errors.join("; "));
});

test("old large tool outputs are compacted, recent turns stay intact", () => {
  const h = bigHistory(12);
  const c = compactMessagesForTurn(h);
  const { groups } = splitTurnGroups(c);
  // last group is the newest turn: tool results detailed (trimmed only if giant, 9000 > 5000 cap so head+tail kept)
  const last = groups[groups.length - 1].filter((m) => m.role === "tool");
  for (const m of last) assert.ok(!m.content.startsWith("[compacted"), "fresh tool result should not be stubbed");
  // a group 3 turns back is inside recent window but older than 2 turns: stubbed
  const older = groups[groups.length - 4].filter((m) => m.role === "tool");
  for (const m of older) {
    assert.ok(m.content.startsWith("[compacted "), m.content.slice(0, 80));
    assert.ok(m.content.length < 300);
  }
  // summary exists and mentions earlier steps
  const summary = c.find((m) => m.role === "user" && String(m.content).startsWith("Working memory"));
  assert.ok(summary, "rolling summary present");
  assert.match(summary.content, /Step 1:/);
  // system + opening brief preserved
  assert.equal(c[0].role, "system");
  assert.equal(c[1].content, "Build something great.");
  // original history not mutated
  assert.ok(h[4].content.length > 5000);
});

test("recent window keeps the latest tool results usable and short histories unchanged", () => {
  const h = bigHistory(2, 1000);
  const c = compactMessagesForTurn(h);
  assert.deepEqual(c, h);
});

test("serialized window stays bounded across 40 simulated turns", () => {
  const sizes = [];
  for (let t = 1; t <= 40; t++) {
    const h = bigHistory(t);
    const c = compactMessagesForTurn(h);
    assert.equal(validateToolPairing(c).ok, true);
    sizes.push({ full: JSON.stringify(h).length, compact: JSON.stringify(c).length });
  }
  const late = sizes.slice(19).map((s) => s.compact);
  const maxLate = Math.max(...late);
  const minLate = Math.min(...late);
  assert.ok(maxLate < 110000, "late compact size " + maxLate);
  assert.ok(maxLate - minLate < 30000, "late sizes should plateau");
  assert.ok(sizes[39].full > sizes[39].compact * 4, "full " + sizes[39].full + " compact " + sizes[39].compact);
});

test("default model routing uses the verified fast cheap model, allowed in every active tier", () => {
  assert.equal(FAST_DEFAULT_MODEL, "anthropic/claude-haiku-5.5");
  const m = MODEL_REGISTRY.find((x) => x.id === FAST_DEFAULT_MODEL && x.provider === "blockrun");
  const g = MODEL_REGISTRY.find((x) => x.id === "xai/grok-4.7" && x.provider === "blockrun");
  assert.ok(m.tools);
  assert.ok(m.pricing.inputPerM <= g.pricing.inputPerM / 10);
  for (const bal of [3, 12, 43]) assert.equal(isModelAllowedForTier(FAST_DEFAULT_MODEL, evaluateSurvivalTier(bal)), true, "balance " + bal);
  assert.equal(isHeavyModel("xai/grok-4.7"), true);
  assert.equal(isHeavyModel(FAST_DEFAULT_MODEL), false);
});

test("agent loop sends compacted context, starts on the fast model, choose_model switches, burst steps down", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "core-cost-"));
  const savedEnv = process.env.MIND_AGENT_MODEL;
  delete process.env.MIND_AGENT_MODEL;
  try {
    const sent = [];
    let n = 0;
    const mockX402 = {
      request: async ({ body }) => {
        n++;
        sent.push({ model: body.model, chars: JSON.stringify(body.messages).length, pairing: validateToolPairing(body.messages).ok });
        let tool_calls = [];
        if (n <= 24) {
          const name = n === 3 ? "choose_model" : "read_file";
          const args = n === 3 ? { model: "xai/grok-4.7", reason: "design" } : { path: "a.js" };
          tool_calls = [{ id: "c" + n, type: "function", function: { name, arguments: JSON.stringify(args) } }];
        }
        return { body: { choices: [{ message: { role: "assistant", content: n > 24 ? "done" : "", tool_calls } }], usage: {} }, paidUsdc: 0.001, txSignature: null };
      },
    };
    const res = await runStudioAgent({
      dataDir: tmp,
      billingMode: "x402",
      walletBudgetOverride: { usdcBalance: 40, solBalance: 0.1 },
      x402ClientOverride: mockX402,
    });
    assert.equal(res.ok, true);
    assert.equal(sent[0].model, "anthropic/claude-sonnet-5.5", "starts on Sonnet 5.5 at $40 USDC");
    assert.equal(sent[3].model, "xai/grok-4.7", "choose_model switches to flagship");
    assert.equal(sent[8].model, "xai/grok-4.7");
    assert.equal(sent[10].model, "anthropic/claude-sonnet-5.5", "steps back down to the session default after the burst");
    for (const s of sent) assert.equal(s.pairing, true);
  } finally {
    if (savedEnv != null) process.env.MIND_AGENT_MODEL = savedEnv;
    rmSync(tmp, { recursive: true, force: true });
  }
});
