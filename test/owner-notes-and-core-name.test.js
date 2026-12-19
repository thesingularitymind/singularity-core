import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { openOwnerNotes, verifyOwnerToken } from "../src/owner-notes.js";
import { createAgentToolRunner, TOOL_DEFINITIONS } from "../src/agent-tools.js";
import { openStudioStore } from "../src/studio-store.js";
import { openBudgetLedger } from "../src/budget.js";

function waitForServer(child) {
  return new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error("Server startup timeout: " + out)), 8000);
    child.stdout.on("data", (d) => {
      out += d.toString();
      if (out.includes("listening on")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on("data", (d) => { out += d.toString(); });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("Server exited early " + code + ": " + out));
    });
  });
}

test("send_owner_note tool is registered and persists private notes", async () => {
  const def = TOOL_DEFINITIONS.find((t) => t.function?.name === "send_owner_note");
  assert.ok(def, "send_owner_note must be in TOOL_DEFINITIONS");

  const tmp = mkdtempSync(path.join(os.tmpdir(), "core-notes-"));
  try {
    const studioStore = openStudioStore(tmp);
    const budget = openBudgetLedger(tmp);
    const runner = createAgentToolRunner({ dataDir: tmp, vendorDir: tmp, studioStore, budget });

    const bad = await runner.execute("send_owner_note", { title: "", body: "" });
    assert.equal(bad.ok, false);

    const res = await runner.execute("send_owner_note", {
      title: "Need Helius RPC upgrade",
      category: "request",
      priority: "high",
      body: "Requesting a higher RPC rate limit — would speed up Solana analytics.",
    });
    assert.equal(res.ok, true);
    assert.equal(res.note.category, "request");
    assert.equal(res.note.priority, "high");
    assert.equal(res.note.status, "unread");
    assert.ok(!res.note.body.includes("\u2014"), "em dash stripped");

    const inbox = openOwnerNotes(tmp);
    const listed = inbox.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, res.note.id);

    const acked = inbox.ack(res.note.id, { reply: "Approved, adding key tonight." });
    assert.equal(acked.ok, true);
    assert.equal(acked.note.status, "replied");
    assert.equal(acked.note.reply, "Approved, adding key tonight.");

    const promptReplies = inbox.recentRepliesForPrompt(5);
    assert.equal(promptReplies.length, 1);
    assert.equal(promptReplies[0].reply, "Approved, adding key tonight.");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("verifyOwnerToken enforces 503 when unset, 401 when wrong/missing, 200 when valid", () => {
  assert.equal(verifyOwnerToken({ headers: {} }, "").status, 503);
  assert.equal(verifyOwnerToken({ headers: {} }, "secret-tok").status, 401);
  assert.equal(verifyOwnerToken({ headers: { authorization: "Bearer wrong" } }, "secret-tok").status, 401);
  assert.equal(verifyOwnerToken({ headers: { authorization: "Bearer secret-tok" } }, "secret-tok").ok, true);
  assert.equal(verifyOwnerToken({ headers: { "x-owner-token": "secret-tok" } }, "secret-tok").ok, true);
});

test("permanent name The Singularity Core is locked with zero self-naming", () => {
  const loopSrc = readFileSync(path.resolve("src/agent-loop.js"), "utf8");
  assert.ok(loopSrc.includes("Your permanent name is The Singularity Core. Never rename yourself."));
  assert.ok(!loopSrc.includes("resolveAuthorName"));

  const tmp = mkdtempSync(path.join(os.tmpdir(), "core-name-"));
  try {
    const snap = openStudioStore(tmp).studioSnapshot();
    assert.equal(snap.mind.name, "The Singularity Core");
    assert.equal(snap.mind.namingPhase, "permanent");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("HTTP server /api/mind/owner-notes auth, /api/mind/studio, and / & /mind page", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "core-http-"));
  const port = 34000 + Math.floor(Math.random() * 10000);
  const token = "test-owner-token-987654321";

  // Seed one note
  const seeded = openOwnerNotes(tmp).add({
    title: "First milestone shipped",
    category: "milestone",
    priority: "normal",
    body: "Completed initial Solana telemetry viewer.",
  });

  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: path.resolve("."),
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: tmp,
      MIND_OWNER_TOKEN: token,
      MIND_STARTUP_RUN: "0",
      MIND_SCHEDULE_ENABLED: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    await waitForServer(child);
    const base = `http://127.0.0.1:${port}`;

    // 1. Unauthorized owner-notes -> 401
    const r401 = await fetch(base + "/api/mind/owner-notes");
    assert.equal(r401.status, 401);

    const r401b = await fetch(base + "/api/mind/owner-notes", { headers: { "x-owner-token": "nope" } });
    assert.equal(r401b.status, 401);

    // 2. Authorized GET owner-notes -> 200
    const r200 = await fetch(base + "/api/mind/owner-notes", { headers: { authorization: "Bearer " + token } });
    assert.equal(r200.status, 200);
    const listData = await r200.json();
    assert.equal(listData.ok, true);
    assert.equal(listData.count, 1);
    assert.equal(listData.notes[0].id, seeded.note.id);

    // 3. Authorized POST ack -> 200
    const rAck = await fetch(base + `/api/mind/owner-notes/${seeded.note.id}/ack`, {
      method: "POST",
      headers: { "x-owner-token": token, "content-type": "application/json" },
      body: JSON.stringify({ reply: "Nice work, keep building." }),
    });
    assert.equal(rAck.status, 200);
    const ackData = await rAck.json();
    assert.equal(ackData.ok, true);
    assert.equal(ackData.note.status, "replied");
    assert.equal(ackData.note.reply, "Nice work, keep building.");

    // 4. /api/mind/studio -> permanent name + 53 skills
    const rStudio = await fetch(base + "/api/mind/studio");
    assert.equal(rStudio.status, 200);
    const studioData = await rStudio.json();
    assert.equal(studioData.mind.name, "The Singularity Core");
    assert.ok(studioData.skills.length >= 53);

    // 5. / and /mind -> 200 and serve The Singularity Core page
    for (const route of ["/", "/mind"]) {
      const rPage = await fetch(base + route);
      assert.equal(rPage.status, 200);
      const html = await rPage.text();
      assert.ok(html.includes("The Singularity<span class=\"thin\">Core</span>"));
      assert.ok(!html.includes("backdrop-filter"));
    }
  } finally {
    child.kill("SIGTERM");
    rmSync(tmp, { recursive: true, force: true });
  }
});
