import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeNextWakeDelay, pacingModeForBalance, saveNextWakeRequest, readNextWakeRequest, clearNextWakeRequest, saveNextModelRequest, takeNextModelRequest, resolveSessionModel, allowedNextModels } from "../src/wake-pacing.js";

test("pacing mode labels still follow the $10 and $5 balance lines", () => {
  assert.equal(pacingModeForBalance(49), "ACTIVE");
  assert.equal(pacingModeForBalance(10), "LIGHT_BREATHING");
  assert.equal(pacingModeForBalance(5), "SURVIVAL_STANDBY");
});

test("no forced pause: default breather is 1 minute at $2 or more", () => {
  for (const b of [49, 15, 8, 4, 2]) assert.equal(computeNextWakeDelay({ balanceUsd: b }).nextWakeMinutes, 1);
  assert.equal(computeNextWakeDelay({ balanceUsd: 1.5 }).nextWakeMinutes, 2);
  assert.equal(computeNextWakeDelay({ balanceUsd: 0.8 }).nextWakeMinutes, 5);
  assert.equal(computeNextWakeDelay({ balanceUsd: 0.3 }).nextWakeMinutes, 30);
});

test("its own set_next_wake choice is capped at 5 minutes when funded and up to 240 below $10", () => {
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 0.5 }).nextWakeMinutes, 0.5);
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 60 }).nextWakeMinutes, 5);
  assert.equal(computeNextWakeDelay({ balanceUsd: 10, requestedMinutes: 30 }).nextWakeMinutes, 5);
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 0.1 }).nextWakeMinutes, 0.5);
  assert.equal(computeNextWakeDelay({ balanceUsd: 9.99, requestedMinutes: 60 }).nextWakeMinutes, 60);
  assert.equal(computeNextWakeDelay({ balanceUsd: 4, requestedMinutes: 0.1 }).nextWakeMinutes, 0.5);
  assert.equal(computeNextWakeDelay({ balanceUsd: 4, requestedMinutes: 1000 }).nextWakeMinutes, 240);
  assert.equal(computeNextWakeDelay({ balanceUsd: 8, requestedMinutes: 3 }).nextWakeMinutes, 3);
});

test("model tiers by balance and next_model choice", () => {
  assert.equal(resolveSessionModel(25, null), "anthropic/claude-sonnet-5.5");
  assert.equal(resolveSessionModel(15, null), "anthropic/claude-haiku-5.5");
  assert.equal(resolveSessionModel(6, null), "qwen/qwen3.7-flash");
  assert.equal(resolveSessionModel(6, "anthropic/claude-sonnet-5.5"), "qwen/qwen3.7-flash");
  assert.equal(resolveSessionModel(25, "openai/gpt-4o-mini"), "openai/gpt-4o-mini");
  assert.equal(resolveSessionModel(15, "google/gemini-2.5-flash-lite"), "google/gemini-2.5-flash-lite");
  assert.ok(!allowedNextModels(15).includes("anthropic/claude-sonnet-5.5"));
});

test("next wake and next model requests persist", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wake-"));
  try {
    assert.equal(readNextWakeRequest(dir), null);
    assert.equal(saveNextWakeRequest(dir, { minutes: 12, reason: "thinking" }).ok, true);
    assert.equal(readNextWakeRequest(dir).minutes, 12);
    assert.equal(saveNextWakeRequest(dir, { minutes: -1 }).ok, false);
    assert.equal(saveNextWakeRequest(dir, { model: "qwen/qwen3.7-flash" }).ok, true);
    clearNextWakeRequest(dir);
    assert.equal(readNextWakeRequest(dir), null);
    assert.equal(saveNextModelRequest(dir, "nope/none").ok, false);
    assert.equal(saveNextModelRequest(dir, "deepseek/deepseek-v4.1-flash").ok, true);
    assert.equal(takeNextModelRequest(dir), "deepseek/deepseek-v4.1-flash");
    assert.equal(takeNextModelRequest(dir), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
