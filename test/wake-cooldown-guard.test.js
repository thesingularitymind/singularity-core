import test from "node:test";
import assert from "node:assert/strict";
import { computeNextWakeDelay, minWakeCooldownMinutes } from "../src/wake-pacing.js";

test("cooldown floor is 60 min under $25 and 20 min at $25 or more", () => {
  assert.equal(minWakeCooldownMinutes(19.97), 60);
  assert.equal(minWakeCooldownMinutes(24.99), 60);
  assert.equal(minWakeCooldownMinutes(25), 20);
  assert.equal(minWakeCooldownMinutes(80), 20);
});

test("short requested wakes are raised to the cooldown", () => {
  assert.equal(computeNextWakeDelay({ balanceUsd: 19.97, requestedMinutes: 3 }).nextWakeMinutes, 60);
  assert.equal(computeNextWakeDelay({ balanceUsd: 19.97, requestedMinutes: 20 }).nextWakeMinutes, 60);
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 1 }).nextWakeMinutes, 20);
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 0.5 }).nextWakeMinutes, 20);
});

test("longer requested wakes and the 240 max are kept", () => {
  assert.equal(computeNextWakeDelay({ balanceUsd: 19.97, requestedMinutes: 90 }).nextWakeMinutes, 90);
  assert.equal(computeNextWakeDelay({ balanceUsd: 40, requestedMinutes: 45 }).nextWakeMinutes, 45);
  assert.equal(computeNextWakeDelay({ balanceUsd: 10, requestedMinutes: 999 }).nextWakeMinutes, 240);
});

test("default wake with no request also respects the cooldown", () => {
  assert.equal(computeNextWakeDelay({ balanceUsd: 19.97 }).nextWakeMinutes, 60);
  assert.equal(computeNextWakeDelay({ balanceUsd: 40 }).nextWakeMinutes, 20);
});
