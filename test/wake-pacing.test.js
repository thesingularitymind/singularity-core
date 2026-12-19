import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeNextWakeDelay, pacingModeForBalance, saveNextWakeRequest, readNextWakeRequest, clearNextWakeRequest } from "../src/wake-pacing.js";

test("pacing modes follow the $10 and $5 balance lines", () => {
  assert.equal(pacingModeForBalance(49), "ACTIVE");
  assert.equal(pacingModeForBalance(10.01), "ACTIVE");
  assert.equal(pacingModeForBalance(10), "LIGHT_BREATHING");
  assert.equal(pacingModeForBalance(5.01), "LIGHT_BREATHING");
  assert.equal(pacingModeForBalance(5), "SURVIVAL_STANDBY");
  assert.equal(pacingModeForBalance(0), "SURVIVAL_STANDBY");
});

test("active mode uses short breathers", () => {
  const rich = computeNextWakeDelay({ balanceUsd: 49, volumeRegime: "QUIET" });
  assert.equal(rich.pacingMode, "ACTIVE");
  assert.ok(rich.nextWakeMinutes >= 5 && rich.nextWakeMinutes <= 10);
  const busy = computeNextWakeDelay({ balanceUsd: 30, volumeRegime: "ACTIVE" });
  assert.ok(busy.nextWakeMinutes >= 5 && busy.nextWakeMinutes <= 10);
  const mid = computeNextWakeDelay({ balanceUsd: 15, volumeRegime: "QUIET" });
  assert.ok(mid.nextWakeMinutes >= 15 && mid.nextWakeMinutes <= 20);
  const midBusy = computeNextWakeDelay({ balanceUsd: 15, volumeRegime: "SURGING" });
  assert.ok(midBusy.nextWakeMinutes >= 5 && midBusy.nextWakeMinutes <= 10);
});

test("active set_next_wake is honored and clamped to 3..360", () => {
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 45 }).nextWakeMinutes, 45);
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 1 }).nextWakeMinutes, 3);
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 9999 }).nextWakeMinutes, 360);
});

test("light breathing uses longer breathers and clamps requests to 30..360", () => {
  const quiet = computeNextWakeDelay({ balanceUsd: 8, volumeRegime: "QUIET" });
  assert.equal(quiet.pacingMode, "LIGHT_BREATHING");
  assert.equal(quiet.nextWakeMinutes, 90);
  assert.equal(quiet.lightOnly, true);
  assert.equal(computeNextWakeDelay({ balanceUsd: 8, volumeRegime: "ACTIVE" }).nextWakeMinutes, 45);
  assert.equal(computeNextWakeDelay({ balanceUsd: 8, requestedMinutes: 5 }).nextWakeMinutes, 30);
  assert.equal(computeNextWakeDelay({ balanceUsd: 8, requestedMinutes: 60 }).nextWakeMinutes, 60);
  assert.equal(computeNextWakeDelay({ balanceUsd: 8, requestedMinutes: 1000 }).nextWakeMinutes, 360);
});

test("survival standby checks every 3 hours regardless of requests", () => {
  const s = computeNextWakeDelay({ balanceUsd: 4, volumeRegime: "SURGING", requestedMinutes: 3 });
  assert.equal(s.pacingMode, "SURVIVAL_STANDBY");
  assert.equal(s.nextWakeMinutes, 180);
  assert.equal(s.delayMs, 180 * 60000);
});

test("next wake requests persist and clear", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wake-"));
  try {
    assert.equal(readNextWakeRequest(dir), null);
    assert.equal(saveNextWakeRequest(dir, { minutes: 12, reason: "thinking" }).ok, true);
    assert.equal(readNextWakeRequest(dir).minutes, 12);
    assert.equal(saveNextWakeRequest(dir, { minutes: -1 }).ok, false);
    clearNextWakeRequest(dir);
    assert.equal(readNextWakeRequest(dir), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
