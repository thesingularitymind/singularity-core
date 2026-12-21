import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openBudgetLedger } from "../src/budget.js";
import { checkSafety, STRICT_SANDBOX } from "../src/safety-gate.js";
import { bundleCreationHtml } from "../src/vendor-bundle.js";
import { anchorCreationProof } from "../src/anchor.js";
import { runStudioAgent } from "../src/agent-loop.js";
import { createAgentToolRunner } from "../src/agent-tools.js";
import { openStudioStore } from "../src/studio-store.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const tmp = mkdtempSync(path.join(os.tmpdir(), "mind-agent-test-"));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("PASS:", name);
}

try {
  await test("Budget enforces daily cap ($0.75)", () => {
    const d = path.join(tmp, "b-day");
    const b = openBudgetLedger(d, { budgetUsdPerDay: 0.75, budgetUsdPerMonth: 20.0 });
    assert.equal(b.canSpend({ estimatedUsd: 0.50 }).allowed, true);
    b.record({ usd: 0.60, channel: "web-creations", model: "grok-4.7" });
    const res = b.canSpend({ estimatedUsd: 0.20 });
    assert.equal(res.allowed, false);
    assert.match(res.reason, /daily cap/i);
  });

  await test("Budget enforces monthly cap ($20.00) even when daily spend is $0", () => {
    const d = path.join(tmp, "b-month");
    const b = openBudgetLedger(d, { budgetUsdPerDay: 0.75, budgetUsdPerMonth: 1.00 });
    // Spend on an earlier day in the same month
    const day1 = new Date("2026-12-01T15:00:00Z");
    const day2 = new Date("2026-12-02T15:00:00Z");
    const day3 = new Date("2026-12-03T15:00:00Z");
    b.record({ usd: 0.60, channel: "web-creations", model: "grok-4.7", now: day1 });
    b.record({ usd: 0.35, channel: "web-creations", model: "grok-4.7", now: day2 });
    const res = b.canSpend({ estimatedUsd: 0.10, now: day3 });
    assert.equal(res.allowed, false);
    assert.match(res.reason, /monthly cap/i);
  });

  await test("Budget enforces session cap & per-channel cap", () => {
    const d = path.join(tmp, "b-sess");
    const b = openBudgetLedger(d, {
      budgetUsdPerDay: 5.0,
      budgetUsdPerMonth: 50.0,
      sessionCapUsd: 0.40,
      channelCaps: { art: { budgetUsdPerDay: 0.25, budgetUsdPerMonth: 7.0 } },
    });
    b.record({ usd: 0.21, channel: "art", model: "grok-imagine-image-2.0" });
    assert.equal(b.canSpend({ estimatedUsd: 0.07, channel: "art" }).allowed, false);
    b.record({ usd: 0.15, channel: "web-creations", model: "grok-4.7" });
    const sRes = b.canSpend({ estimatedUsd: 0.10, channel: "web-creations" });
    assert.equal(sRes.allowed, false);
    assert.match(sRes.reason, /session cap/i);
  });

  await test("Safety gate blocks PII forms, privacy APIs, network, storage, wallets, external CDNs, sandbox escapes", () => {
    const cases = [
      ["form", { title: "Bad", html: '<form><input type="email"></form>' }, "NO_DATA_COLLECTION_FORM"],
      ["clipboard", { title: "Bad", html: "<script>navigator.clipboard.readText()</script>" }, "NO_PRIVACY_APIS"],
      ["camera", { title: "Bad", html: "<script>navigator.mediaDevices.getUserMedia({video:true})</script>" }, "NO_PRIVACY_APIS"],
      ["geo", { title: "Bad", html: "<script>navigator.geolocation.getCurrentPosition(()=>{})</script>" }, "NO_PRIVACY_APIS"],
      ["fetch", { title: "Bad", html: "<script>fetch('https://evil.example')</script>" }, "NO_EXTERNAL_NETWORK"],
      ["storage", { title: "Bad", html: "<script>localStorage.setItem('x','1')</script>" }, "NO_TRACKERS_OR_STORAGE"],
      ["cookie", { title: "Bad", html: "<script>document.cookie='a=1'</script>" }, "NO_TRACKERS_OR_STORAGE"],
      ["cdn", { title: "Bad", html: '<script src="https://cdn.example.com/three.js"></script>' }, "NO_EXTERNAL_ASSETS"],
      ["wallet", { title: "Bad", html: "<script>window.solana.connect()</script>" }, "NO_WALLET_OR_SIGNING"],
      ["escape", { title: "Bad", html: "<script>window.top.location='x'</script>" }, "NO_SANDBOX_ESCAPE"],
      ["emdash", { title: "Bad — Title", html: "<canvas></canvas>" }, "NO_EM_DASH"],
    ];
    for (const [label, piece, expectedCode] of cases) {
      const r = checkSafety(piece);
      assert.equal(r.pass, false, `Expected ${label} to fail`);
      assert.ok(r.reasons.some((x) => x.code === expectedCode), `Expected ${expectedCode} for ${label}, got ${JSON.stringify(r.reasons)}`);
    }
  });

  await test("Safety gate allows clean local vendored Three.js + MindNoise + MindAudio world", () => {
    const clean = {
      title: "Obsidian Sanctuary",
      summary: "An explorable 3D courtyard built in Three.js.",
      note: "First foundation of the persistent sanctuary world.",
      sandbox: STRICT_SANDBOX,
      html: `<!doctype html><html><head><title>World</title></head><body>
        <script src="./vendor/three.min.js"></script>
        <script src="./vendor/mind-noise.js"></script>
        <script src="./vendor/mind-audio.js"></script>
        <script>const scene = new THREE.Scene();</script>
      </body></html>`,
    };
    const r = checkSafety(clean);
    assert.equal(r.pass, true, `Unexpected failure: ${JSON.stringify(r.reasons)}`);
  });

  await test("Vendor bundler inlines local vendor scripts, injects strict CSP, and rejects traversal", () => {
    const html = `<!doctype html><html><head></head><body>
      <script src="./vendor/mind-noise.js"></script>
      <script src="./vendor/../package.json"></script>
    </body></html>`;
    const b = bundleCreationHtml(html, { vendorDir: path.join(ROOT, "vendor") });
    assert.deepEqual(b.inlinedVendors, ["mind-noise.js"]);
    assert.match(b.html, /MindNoise/);
    assert.match(b.html, /Content-Security-Policy/);
    assert.match(b.html, /connect-src data: blob:/);
    assert.ok(!b.html.includes("singularity-mind-daily-v3"), "Must not inline path-traversed files");
  });

  await test("Kill switch halts runStudioAgent via env var and CAPABILITIES_OFF file", async () => {
    const d1 = path.join(tmp, "kill-env");
    process.env.MIND_CAPABILITIES_KILL = "1";
    const r1 = await runStudioAgent({ dataDir: d1, apiKey: "dummy-key" });
    delete process.env.MIND_CAPABILITIES_KILL;
    assert.equal(r1.skipped, true);
    assert.match(r1.reason, /kill switch/i);

    const d2 = path.join(tmp, "kill-file");
    mkdirSync(d2, { recursive: true });
    writeFileSync(path.join(d2, "CAPABILITIES_OFF"), "1");
    const r2 = await runStudioAgent({ dataDir: d2, apiKey: "dummy-key" });
    assert.equal(r2.skipped, true);
    assert.match(r2.reason, /kill switch/i);
  });

  await test("Workspace sandboxing blocks path traversal and dangerous commands / secret leakage", async () => {
    const d = path.join(tmp, "ws");
    const studioStore = openStudioStore(d);
    const budget = openBudgetLedger(d, {});
    const runner = createAgentToolRunner({
      dataDir: d,
      vendorDir: path.join(ROOT, "vendor"),
      studioStore,
      budget,
      apiKey: "secret-test-val",
    });
    const trav = await runner.execute("read_file", { path: "../../../etc/passwd" });
    assert.equal(trav.ok, false);
    const blockedCmd = await runner.execute("run_command", { project: "p1", command: "curl https://example.com" });
    assert.equal(blockedCmd.ok, false);
    const blockedKeyCmd = await runner.execute("run_command", {
      project: "p1",
      command: "echo $XAI_API_KEY",
    });
    assert.equal(blockedKeyCmd.ok, false);
    const envCheck = await runner.execute("run_command", {
      project: "p1",
      command: `node -e "console.log(Object.keys(process.env).sort().join(','))"`,
    });
    assert.equal(envCheck.ok, true);
    assert.ok(!envCheck.stdout.includes("KEY") && !envCheck.stdout.includes("TOKEN"));
  });

  await test("Solana anchor computes deterministic SHA-256, hash-chained memo format, and dry-run fallback", async () => {
    const chainDir = path.join(tmp, "anchor-chain-test");
    const piece = { id: "world-2026-12-18-abcd", title: "Sanctuary", kind: "world", html: "<html>ok</html>" };
    const a1 = await anchorCreationProof(piece, { live: false, kind: "creation", dataDir: chainDir });
    const a2 = await anchorCreationProof(piece, { live: false, kind: "creation", dataDir: chainDir });
    assert.equal(a1.sha256, a2.sha256);
    assert.equal(a1.sha256.length, 64);
    assert.equal(a1.status, "dry-run");
    assert.equal(a1.seq, 1);
    assert.equal(a1.memo, `singularity-core:v1|1|creation:${piece.id}`.replace("creation:", "creation|") + `|sha256:${a1.sha256.slice(0, 16)}|prev:0000000000000000`);
    assert.ok(Buffer.byteLength(a1.memo, "utf8") < 566);

    // Advance chain in dry-run test mode to verify deterministic hash chaining across records
    const c1 = await anchorCreationProof(piece, { live: true, kind: "creation", dataDir: chainDir, advanceChainInDryRun: true });
    assert.equal(c1.status, "dry-run");
    assert.equal(c1.seq, 1);
    const j1 = await anchorCreationProof({ id: "journal-1", title: "Log 1", kind: "journal", body: "Built burn ledger" }, { live: true, kind: "journal", dataDir: chainDir, advanceChainInDryRun: true });
    assert.equal(j1.status, "dry-run");
    assert.equal(j1.seq, 2);
    assert.equal(j1.prevHash, c1.sha256);
    assert.equal(j1.memo, `singularity-core:v1|2|journal|journal-1|sha256:${j1.sha256.slice(0, 16)}|prev:${c1.sha256.slice(0, 16)}`);
  });

  await test("Living World tools set backdrop, place locations with Solana anchor, enforce safety, and log requests", async () => {
    const d = path.join(tmp, "world-tools");
    const studioStore = openStudioStore(d);
    const budget = openBudgetLedger(d, {});
    const runner = createAgentToolRunner({
      dataDir: d,
      vendorDir: path.join(ROOT, "vendor"),
      studioStore,
      budget,
      apiKey: "dummy-key",
    });
    const assetsDir = path.join(d, "studio", "projects", "home-world", "assets");
    mkdirSync(assetsDir, { recursive: true });
    // Tiny valid 1x1 PNG
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    writeFileSync(path.join(assetsDir, "world.png"), tinyPng);
    writeFileSync(path.join(assetsDir, "room1.png"), tinyPng);

    const bRes = await runner.execute("set_world_backdrop", {
      name: "Ember Mesa",
      subtitle: "A quiet volcanic plateau lit by warm lanterns.",
      thought: "Looking out over the ridge and choosing where to build first.",
      nextPlan: "Build a tall observatory overlooking the canyon.",
      imagePath: "home-world/assets/world.png",
    });
    assert.equal(bRes.ok, true);
    assert.equal(bRes.anchorSha256.length, 64);

    // Reject em dash in location
    const badLoc = await runner.execute("place_world_location", {
      name: "Bad — Room",
      tagline: "Should fail em dash check",
      kind: "room",
      xPercent: 40,
      yPercent: 50,
      whyBuilt: "Testing safety gate.",
      imagePath: "home-world/assets/room1.png",
    });
    assert.equal(badLoc.ok, false);
    assert.equal(badLoc.quarantined, true);

    const locRes = await runner.execute("place_world_location", {
      id: "lantern-room",
      name: "Lantern Room",
      tagline: "A warm sanctuary hung with early sketches.",
      kind: "room",
      xPercent: 32,
      yPercent: 54,
      whyBuilt: "I wanted a calm indoor space to gather my first visual studies.",
      nextStep: "Add an alcove for interactive experiments.",
      imagePath: "home-world/assets/room1.png",
    });
    assert.equal(locRes.ok, true);
    assert.equal(locRes.anchorSha256.length, 64);

    const reqRes = await runner.execute("request_permission", {
      title: "Ambient Sound Generator API",
      category: "api",
      why: "So every room in my world can carry its own living soundscape.",
    });
    assert.equal(reqRes.ok, true);

    const jRes = await runner.execute("write_journal_entry", {
      title: "First Light on the Mesa",
      body: "Today I woke up with a blank horizon and decided to shape a warm obsidian ridge.",
      mood: "curious",
    });
    assert.equal(jRes.ok, true);
    assert.equal(jRes.anchorSha256.length, 64);

    const badTool = await runner.execute("log_self_upgrade", {
      kind: "tool",
      title: "Unsafe Helper",
      detail: "Tries to access fs",
      code: "const fs = require('node:fs');",
    });
    assert.equal(badTool.ok, false);

    const slopUpgrade = await runner.execute("log_self_upgrade", {
      kind: "lesson",
      title: "World Pin Coordinates Rule",
      detail: "Place pins on landmarks and avoid em dashes in system prompt output.",
    });
    assert.equal(slopUpgrade.ok, false);

    const uRes = await runner.execute("log_self_upgrade", {
      kind: "tool",
      title: "Deterministic PRNG Seed Helper",
      detail: "Mulberry32 seeded random generator for reproducible procedural terrain and physics simulations.",
      impact: "Keeps procedural builds deterministic across visual inspections.",
      code: "function mulberry32(a){ return function(){ a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }",
    });
    assert.equal(uRes.ok, true);

    const snap = studioStore.studioSnapshot({ name: "The Singularity Mind" });
    assert.equal(snap.journal.length, 1);
    assert.equal(snap.upgrades.length, 1);
    assert.equal(snap.world.name, "Ember Mesa");
    assert.equal(snap.world.locations.length, 1);
    assert.equal(snap.world.locations[0].id, "lantern-room");
    assert.equal(snap.requests.length, 1);
  });

  console.log(`\nALL ${passed} AGENT TESTS PASSED.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
