import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MODEL_MENU, FRONTIER_COST_GUIDANCE, allowedNextModels, resolveSessionModel, takeNextModelRequest } from "../src/wake-pacing.js";
import { evaluateSurvivalTier, isModelAllowedForTier } from "../src/survival-tiers.js";
import { selectModel, isHeavyModel } from "../src/model-router.js";
import { createAgentToolRunner, TOOL_DEFINITIONS } from "../src/agent-tools.js";
import { openStudioStore } from "../src/studio-store.js";
import { openBudgetLedger } from "../src/budget.js";
import { runStudioAgent } from "../src/agent-loop.js";

// Verified against https://sol.blockrun.ai/api/v1/models on Dec 27, 2026.
const FRONTIER = [
  ["anthropic/claude-opus-5.5", 4, 20],
  ["anthropic/claude-fable-5.1", 10, 50],
  ["openai/gpt-6.3-astra", 8, 40],
  ["google/gemini-4-carbon", 4, 20],
  ["google/gemini-3.1-pro", 2, 12],
  ["xai/grok-4.7", 2, 6],
  ["deepseek/deepseek-v4-pro", 1.32, 3.96],
];

test("frontier models are allowed at $80 and $20 and blocked under $20", async () => {
  for (const [id, input, output] of FRONTIER) {
    assert.deepEqual(MODEL_MENU.find((m) => m.id === id), { id, tier: "flagship", input, output });
    const picked = selectModel({ explicitModel: id, needsTools: true });
    assert.equal(picked.model?.id, id);
    assert.equal(picked.model.pricing.inputPerM, input);
    assert.equal(picked.model.pricing.outputPerM, output);
    assert.equal(isHeavyModel(id), true);
    for (const balance of [80, 20, 19.99, 15, 8, 3, 0]) {
      const allowed = balance >= 20;
      assert.equal(allowedNextModels(balance).includes(id), allowed, id + " at $" + balance);
      assert.equal(resolveSessionModel(balance, id) === id, allowed);
      assert.equal(isModelAllowedForTier(id, evaluateSurvivalTier(balance)), allowed, id + " tier at $" + balance);

      const tmp = mkdtempSync(path.join(os.tmpdir(), "frontier-"));
      try {
        let selected = null;
        const runner = createAgentToolRunner({
          dataDir: tmp,
          vendorDir: path.join(tmp, "vendor"),
          studioStore: openStudioStore(tmp),
          budget: openBudgetLedger(tmp, {}),
          apiKey: "dummy",
          billingMode: "x402",
          getSurvivalState: () => evaluateSurvivalTier(balance),
          onModelChange: (m) => { selected = m; },
          fetchImpl: async () => ({ ok: false, status: 503, json: async () => null }),
        });
        const now = await runner.execute("choose_model", { model: id, reason: "3D world" });
        assert.equal(now.ok, allowed, "choose_model " + id + " at $" + balance);
        assert.equal(selected, allowed ? id : null);
        const next = await runner.execute("set_next_wake", { minutes: 2, next_model: id, reason: "3D world" });
        assert.equal(next.ok, allowed, "set_next_wake " + id + " at $" + balance);
        assert.equal(takeNextModelRequest(tmp) || null, allowed ? id : null);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
  }
});

test("system prompt and model tools list every menu model with cost guidance", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "frontier-prompt-"));
  try {
    for (const balance of [80, 15]) {
      let first = null;
      await runStudioAgent({
        dataDir: tmp, billingMode: "x402",
        walletBudgetOverride: { usdcBalance: balance, solBalance: 0.1 },
        x402ClientOverride: { request: async ({ body }) => {
          first ??= body;
          return { body: { choices: [{ message: { role: "assistant", content: "Done.", tool_calls: [] } }], usage: {} }, paidUsdc: 0, txSignature: null };
        } },
        maxTurns: 1,
        fetchImpl: async () => ({ ok: false, status: 503, json: async () => null }),
      });
      assert.ok(first, "session sent a model request");
      const system = first.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
      const choose = TOOL_DEFINITIONS.find((t) => t.function.name === "choose_model").function;
      const wake = TOOL_DEFINITIONS.find((t) => t.function.name === "set_next_wake").function;
      for (const text of [system, choose.description, wake.description]) {
        for (const m of MODEL_MENU) assert.ok(text.includes(m.id), "missing " + m.id);
        assert.ok(text.includes(FRONTIER_COST_GUIDANCE));
      }
      assert.deepEqual(wake.parameters.properties.next_model.enum, MODEL_MENU.map((m) => m.id));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
