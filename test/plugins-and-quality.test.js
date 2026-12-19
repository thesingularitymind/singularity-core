import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getMeshyStatus, generate3DModel } from "../src/plugins/meshy-3d.js";
import { getSkyboxStatus, generateSkybox } from "../src/plugins/skybox-3d.js";
import { detectPlugins } from "../src/plugins/registry.js";
import { checkQuality } from "../src/safety-gate.js";
import { openStudioStore } from "../src/studio-store.js";
import { openBudgetLedger } from "../src/budget.js";
import { createAgentToolRunner } from "../src/agent-tools.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

test("Meshy/Tripo3D adapter reports needs_api_key cleanly when keys are absent", async () => {
  const status = getMeshyStatus({});
  assert.equal(status.active, false);
  assert.equal(status.status, "needs-key");
  assert.deepEqual(status.missingKeys, ["MESHY_API_KEY", "TRIPO_API_KEY"]);

  const res = await generate3DModel({
    prompt: "A weathered bronze autonomous rover with articulated camera head",
    env: {},
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, "needs_api_key");
  assert.match(res.message, /MESHY_API_KEY/);

  assert.equal(getMeshyStatus({ MESHY_API_KEY: "test" }).provider, "meshy");
  assert.equal(getMeshyStatus({ TRIPO_API_KEY: "test" }).provider, "tripo3d");
});

test("Blockade Skybox AI adapter reports needs_api_key cleanly when BLOCKADE_API_KEY is absent", async () => {
  const status = getSkyboxStatus({});
  assert.equal(status.active, false);
  assert.equal(status.status, "needs-key");

  const res = await generateSkybox({
    prompt: "Clear night desert observatory with crisp starfield",
    env: {},
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, "needs_api_key");
  assert.match(res.message, /BLOCKADE_API_KEY/);

  assert.equal(getSkyboxStatus({ BLOCKADE_API_KEY: "test" }).active, true);
});

test("Plugin registry lists all 14 wired plugins with valid runtime statuses", () => {
  const reg = detectPlugins({ vendorDir: path.join(ROOT, "vendor") });
  assert.equal(reg.total, 14);
  assert.equal(reg.plugins.length, 14);
  const validStatuses = new Set(["active", "container-ready", "needs-key"]);
  for (const p of reg.plugins) {
    assert.ok(validStatuses.has(p.status), `Invalid status for ${p.id}: ${p.status}`);
    assert.ok(p.name && p.category && p.engine && p.description);
  }
  assert.equal(
    reg.counts.active + reg.counts.containerReady + reg.counts.needsKey,
    14
  );
});

test("Anti-slop checkQuality blocks meta prompt/pin/dash fluff, placeholders, and em/en dashes", () => {
  const badCases = [
    ["em-dash meta", { title: "No em dashes rule", detail: "Avoid em dashes in future journal entries." }, "upgrade"],
    ["pin coordinates meta", { title: "Pin Coordinates Guide", detail: "Place pins on landmarks using xPercent and yPercent." }, "upgrade"],
    ["system prompt meta", { title: "System Prompt Note", detail: "Following system prompt rules carefully every turn." }, "upgrade"],
    ["fake fantasy slop", { title: "Coast", body: "I woke with no weather so I made a coast you can step inside this image." }, "journal"],
    ["placeholder", { title: "TBD", body: "Lorem ipsum dolor sit amet placeholder text." }, "journal"],
    ["unicode em dash", { title: "Clean Build", body: "Built a particle simulation — it runs at 60fps." }, "journal"],
    ["unicode en dash", { title: "Clean Build", body: "Runs at 30–60fps on desktop browsers." }, "journal"],
    ["too short", { title: "Hi", body: "Short." }, "journal"],
  ];

  for (const [label, payload, ctx] of badCases) {
    const res = checkQuality(payload, { context: ctx });
    assert.equal(res.pass, false, `Expected checkQuality to reject: ${label}`);
  }

  const good = checkQuality(
    {
      title: "Orbital Gravity Sandbox v1",
      summary: "Interactive 2D N-body gravity simulator built with HTML5 Canvas and Verlet integration.",
      note: "First test of stable orbital mechanics without external dependencies. Fixed velocity clamping at close approaches.",
    },
    { context: "creation" }
  );
  assert.equal(good.pass, true);
});

test("Agent tool runner exposes list_plugins, generate_3d_model, generate_skybox, and build_roblox_game", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "mind-plugins-test-"));
  try {
    const studioStore = openStudioStore(tmp);
    const budget = openBudgetLedger(tmp, {});
    const runner = createAgentToolRunner({
      dataDir: tmp,
      vendorDir: path.join(ROOT, "vendor"),
      studioStore,
      budget,
      apiKey: "dummy",
    });

    const pRes = await runner.execute("list_plugins", {});
    assert.equal(pRes.ok, true);
    assert.equal(pRes.total, 14);

    const mRes = await runner.execute("generate_3d_model", {
      project: "test-3d",
      filename: "bot.glb",
      prompt: "Articulated brushed steel drone",
    });
    assert.equal(mRes.status, "needs_api_key");

    const sRes = await runner.execute("generate_skybox", {
      project: "test-3d",
      filename: "sky.png",
      prompt: "Orbital station viewport overlooking earth",
    });
    assert.equal(sRes.status, "needs_api_key");

    const rRes = await runner.execute("build_roblox_game", {
      project: "obby-v1",
      title: "Safe Obby Test",
      scripts: {
        "src/server/init.server.luau": 'print("Safe server script")',
      },
    });
    assert.equal(rRes.safety.safe, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
