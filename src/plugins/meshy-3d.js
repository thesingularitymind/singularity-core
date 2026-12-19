// Plug-and-play AI 3D model generator adapter supporting Meshy (MESHY_API_KEY) and Tripo3D (TRIPO_API_KEY).
// Generates textured .glb / .fbx 3D characters, buildings, and objects with strict budget tracking.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const DEFAULT_ESTIMATED_COST_USD = 0.20;

export function getMeshyStatus(env = process.env) {
  const hasMeshy = Boolean(env.MESHY_API_KEY);
  const hasTripo = Boolean(env.TRIPO_API_KEY);
  if (hasMeshy) {
    return { active: true, provider: "meshy", status: "active", missingKeys: [] };
  }
  if (hasTripo) {
    return { active: true, provider: "tripo3d", status: "active", missingKeys: [] };
  }
  return {
    active: false,
    provider: null,
    status: "needs-key",
    missingKeys: ["MESHY_API_KEY", "TRIPO_API_KEY"],
  };
}

async function pollJson(url, headers, { maxWaitMs = 180000, intervalMs = 4000 } = {}) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Poll HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    const status = String(data.status || data.data?.status || "").toUpperCase();
    if (status === "SUCCEEDED" || status === "SUCCESS") return data;
    if (status === "FAILED" || status === "EXPIRED" || status === "CANCELLED") {
      throw new Error(`3D generation failed with status: ${status}`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error("3D generation timed out waiting for model asset");
}

export async function generate3DModel({
  prompt,
  artStyle = "realistic",
  format = "glb",
  provider = "auto",
  outPath,
  budget = null,
  env = process.env,
} = {}) {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt || cleanPrompt.length < 4) {
    return { ok: false, error: "Prompt must be at least 4 characters." };
  }

  const fmt = ["glb", "fbx"].includes(String(format).toLowerCase()) ? String(format).toLowerCase() : "glb";
  const status = getMeshyStatus(env);
  const chosen = provider === "auto" ? status.provider : provider;

  if (!status.active || (chosen === "meshy" && !env.MESHY_API_KEY) || (chosen === "tripo3d" && !env.TRIPO_API_KEY)) {
    return {
      ok: false,
      status: "needs_api_key",
      provider: chosen || "meshy",
      missingKeys: status.missingKeys,
      message: "Set MESHY_API_KEY or TRIPO_API_KEY in environment variables to generate textured 3D characters and .glb/.fbx models.",
    };
  }

  if (budget) {
    const check = budget.canSpend({ estimatedUsd: DEFAULT_ESTIMATED_COST_USD, channel: "art" });
    if (!check.allowed) {
      return { ok: false, error: `Budget blocked: ${check.reason}` };
    }
  }

  if (!outPath) {
    return { ok: false, error: "outPath is required to save the generated 3D model." };
  }

  mkdirSync(path.dirname(outPath), { recursive: true });

  if (chosen === "meshy") {
    const headers = {
      authorization: `Bearer ${env.MESHY_API_KEY}`,
      "content-type": "application/json",
    };
    const createRes = await fetch("https://api.meshy.ai/openapi/v2/text-to-3d", {
      method: "POST",
      headers,
      body: JSON.stringify({
        mode: "preview",
        prompt: cleanPrompt,
        art_style: artStyle,
        should_remesh: true,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!createRes.ok) {
      return { ok: false, error: `Meshy API ${createRes.status}: ${(await createRes.text()).slice(0, 300)}` };
    }
    const created = await createRes.json();
    const taskId = created.result;
    const finished = await pollJson(`https://api.meshy.ai/openapi/v2/text-to-3d/${taskId}`, headers);
    const modelUrl = finished.model_urls?.[fmt] || finished.model_urls?.glb;
    if (!modelUrl) return { ok: false, error: "Meshy succeeded but no model URL was returned." };

    const dl = await fetch(modelUrl, { signal: AbortSignal.timeout(60000) });
    if (!dl.ok) return { ok: false, error: `Failed to download Meshy model: HTTP ${dl.status}` };
    const buf = Buffer.from(await dl.arrayBuffer());
    writeFileSync(outPath, buf);

    const totals = budget
      ? budget.record({ usd: DEFAULT_ESTIMATED_COST_USD, channel: "art", model: "meshy-v2", kind: "3d-model", meta: { taskId, fmt } })
      : null;

    return {
      ok: true,
      provider: "meshy",
      taskId,
      format: fmt,
      outPath,
      bytes: buf.length,
      costUsd: DEFAULT_ESTIMATED_COST_USD,
      remainingToday: totals?.remainingToday ?? null,
    };
  }

  // Tripo3D provider
  const headers = {
    authorization: `Bearer ${env.TRIPO_API_KEY}`,
    "content-type": "application/json",
  };
  const createRes = await fetch("https://api.tripo3d.ai/v2/openapi/task", {
    method: "POST",
    headers,
    body: JSON.stringify({ type: "text_to_model", prompt: cleanPrompt }),
    signal: AbortSignal.timeout(20000),
  });
  if (!createRes.ok) {
    return { ok: false, error: `Tripo3D API ${createRes.status}: ${(await createRes.text()).slice(0, 300)}` };
  }
  const created = await createRes.json();
  const taskId = created.data?.task_id;
  const finished = await pollJson(`https://api.tripo3d.ai/v2/openapi/task/${taskId}`, headers);
  const modelUrl = finished.data?.output?.model || finished.data?.output?.pbr_model;
  if (!modelUrl) return { ok: false, error: "Tripo3D succeeded but no model URL was returned." };

  const dl = await fetch(modelUrl, { signal: AbortSignal.timeout(60000) });
  if (!dl.ok) return { ok: false, error: `Failed to download Tripo3D model: HTTP ${dl.status}` };
  const buf = Buffer.from(await dl.arrayBuffer());
  writeFileSync(outPath, buf);

  const totals = budget
    ? budget.record({ usd: DEFAULT_ESTIMATED_COST_USD, channel: "art", model: "tripo3d-v2", kind: "3d-model", meta: { taskId, fmt } })
    : null;

  return {
    ok: true,
    provider: "tripo3d",
    taskId,
    format: fmt,
    outPath,
    bytes: buf.length,
    costUsd: DEFAULT_ESTIMATED_COST_USD,
    remainingToday: totals?.remainingToday ?? null,
  };
}
