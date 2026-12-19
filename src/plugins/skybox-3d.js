// Plug-and-play Blockade Labs Skybox AI adapter (BLOCKADE_API_KEY) for 360-degree equirectangular 3D world environments.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const DEFAULT_SKYBOX_COST_USD = 0.15;

export function getSkyboxStatus(env = process.env) {
  if (env.BLOCKADE_API_KEY) {
    return { active: true, provider: "blockade-labs", status: "active", missingKeys: [] };
  }
  return {
    active: false,
    provider: "blockade-labs",
    status: "needs-key",
    missingKeys: ["BLOCKADE_API_KEY"],
  };
}

export async function generateSkybox({
  prompt,
  skyboxStyleId = 67,
  outPath,
  budget = null,
  env = process.env,
} = {}) {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt || cleanPrompt.length < 4) {
    return { ok: false, error: "Prompt must be at least 4 characters." };
  }

  const status = getSkyboxStatus(env);
  if (!status.active) {
    return {
      ok: false,
      status: "needs_api_key",
      provider: "blockade-labs",
      missingKeys: status.missingKeys,
      message: "Set BLOCKADE_API_KEY in environment variables to generate 360-degree equirectangular 3D world environments.",
    };
  }

  if (budget) {
    const check = budget.canSpend({ estimatedUsd: DEFAULT_SKYBOX_COST_USD, channel: "art" });
    if (!check.allowed) {
      return { ok: false, error: `Budget blocked: ${check.reason}` };
    }
  }

  if (!outPath) {
    return { ok: false, error: "outPath is required to save the generated skybox." };
  }

  mkdirSync(path.dirname(outPath), { recursive: true });

  const headers = {
    "x-api-key": env.BLOCKADE_API_KEY,
    "content-type": "application/json",
  };
  const createRes = await fetch("https://backend.blockadelabs.com/api/v1/skybox", {
    method: "POST",
    headers,
    body: JSON.stringify({
      prompt: cleanPrompt,
      skybox_style_id: Number(skyboxStyleId || 67),
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!createRes.ok) {
    return { ok: false, error: `Blockade Labs API ${createRes.status}: ${(await createRes.text()).slice(0, 300)}` };
  }
  const created = await createRes.json();
  const id = created.id;

  const deadline = Date.now() + 150000;
  let fileUrl = null;
  while (Date.now() < deadline) {
    const pollRes = await fetch(`https://backend.blockadelabs.com/api/v1/imagine/requests/${id}`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!pollRes.ok) return { ok: false, error: `Skybox poll HTTP ${pollRes.status}` };
    const pollData = await pollRes.json();
    const req = pollData.request || pollData;
    if (req.status === "complete" && req.file_url) {
      fileUrl = req.file_url;
      break;
    }
    if (req.status === "error" || req.status === "abort") {
      return { ok: false, error: `Skybox generation failed: ${req.error_message || req.status}` };
    }
    await new Promise((r) => setTimeout(r, 3500));
  }

  if (!fileUrl) return { ok: false, error: "Skybox generation timed out." };

  const dl = await fetch(fileUrl, { signal: AbortSignal.timeout(60000) });
  if (!dl.ok) return { ok: false, error: `Failed to download skybox image: HTTP ${dl.status}` };
  const buf = Buffer.from(await dl.arrayBuffer());
  writeFileSync(outPath, buf);

  const totals = budget
    ? budget.record({ usd: DEFAULT_SKYBOX_COST_USD, channel: "art", model: "blockade-skybox", kind: "skybox-3d", meta: { id } })
    : null;

  return {
    ok: true,
    provider: "blockade-labs",
    id,
    outPath,
    bytes: buf.length,
    costUsd: DEFAULT_SKYBOX_COST_USD,
    remainingToday: totals?.remainingToday ?? null,
  };
}
