// Model router for the Singularity Mind's self-funded compute.
//
// Registry of models verified live on Dec 18, 2026 from each gateway's public model list:
//   - BlockRun Solana  GET https://sol.blockrun.ai/api/v1/models   (x402 exact, Solana USDC, per request)
//   - Dagon Inference  GET https://inference.dagon.so/v1/models     (x402 exact, Solana USDC, prepaid key)
//   - Venice           GET https://api.venice.ai/api/v1/models     (x402 top-up on Solana, wallet sign-in)
//   - xAI              (hybrid mode only, when XAI_API_KEY is present)
// Prices are USD per 1M tokens unless marked perImage / perSecond.
//
// The Mind can pick a model itself (explicitModel) or let the router pick by task, capability,
// balance, and budget preference. Nothing here spends money.
import { GATEWAYS } from "./x402-client.js";
import { MODEL_MENU, FLAGSHIP_MODEL_IDS } from "./wake-pacing.js";

export const CAPABILITIES = ["coding", "reasoning", "vision", "fast", "writing", "tools", "image", "video"];

const chat = (provider, id, name, vendor, inputPerM, outputPerM, caps, extra = {}) => ({
  provider, id, name, vendor, kind: "chat", pricing: { inputPerM, outputPerM }, capabilities: caps, tools: caps.includes("tools"), vision: caps.includes("vision"), ...extra,
});

export const MODEL_REGISTRY = [
  // ---- BlockRun on Solana (pay per request, $0.002 minimum per request, $0.001 tx fee included in quote) ----
  chat("blockrun", "xai/grok-4.7", "Grok 4.7", "xAI", 2.0, 6.0, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "xai/grok-4.3", "Grok 4.3", "xAI", 1.25, 2.5, ["coding", "reasoning", "vision", "writing", "tools", "fast"]),
  chat("blockrun", "xai/grok-build-0.1", "Grok Build 0.1", "xAI", 1.0, 2.0, ["coding", "tools"]),
  chat("blockrun", "anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5", "Anthropic", 2.0, 10.0, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "anthropic/claude-fable-5.1", "Claude Fable 5.1", "Anthropic", MODEL_MENU.find((m) => m.id === "anthropic/claude-fable-5.1").input, MODEL_MENU.find((m) => m.id === "anthropic/claude-fable-5.1").output, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "openai/gpt-6.3-astra", "GPT-6.3 Astra", "OpenAI", MODEL_MENU.find((m) => m.id === "openai/gpt-6.3-astra").input, MODEL_MENU.find((m) => m.id === "openai/gpt-6.3-astra").output, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "google/gemini-4-carbon", "Gemini 4 Carbon", "Google", MODEL_MENU.find((m) => m.id === "google/gemini-4-carbon").input, MODEL_MENU.find((m) => m.id === "google/gemini-4-carbon").output, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "google/gemini-3.1-pro", "Gemini 3.1 Pro", "Google", MODEL_MENU.find((m) => m.id === "google/gemini-3.1-pro").input, MODEL_MENU.find((m) => m.id === "google/gemini-3.1-pro").output, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "deepseek/deepseek-v4-pro", "DeepSeek V4 Pro", "DeepSeek", MODEL_MENU.find((m) => m.id === "deepseek/deepseek-v4-pro").input, MODEL_MENU.find((m) => m.id === "deepseek/deepseek-v4-pro").output, ["coding", "reasoning", "writing", "tools"]),
  chat("blockrun", "anthropic/claude-opus-5.5", "Claude Opus 5.5", "Anthropic", 4.0, 20.0, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "anthropic/claude-haiku-5.5", "Claude Haiku 5.5", "Anthropic", 0.1, 0.5, ["coding", "reasoning", "vision", "writing", "tools", "fast"]),
  chat("blockrun", "openai/gpt-6.2-sol", "GPT-6.2 Sol", "OpenAI", 2.0, 10.0, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "openai/gpt-6-luna", "GPT-6 Luna", "OpenAI", 0.1, 0.5, ["coding", "reasoning", "vision", "writing", "tools", "fast"]),
  chat("blockrun", "openai/gpt-5.3-codex", "GPT-5.3 Codex", "OpenAI", 1.75, 14.0, ["coding", "reasoning", "tools"]),
  chat("blockrun", "google/gemini-3.8-flash", "Gemini 3.8 Flash", "Google", 0.75, 3.75, ["coding", "reasoning", "vision", "writing", "tools", "fast"]),
  chat("blockrun", "deepseek/deepseek-v4.1-flash", "DeepSeek V4.1 Flash", "DeepSeek", 0.093, 0.186, ["coding", "vision", "writing", "tools", "fast"]),
  chat("blockrun", "moonshot/kimi-k3.1-pro", "Kimi K3.1 Pro", "Moonshot", 2.0, 10.0, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("blockrun", "zai/glm-5.3-flash", "GLM 5.3 Flash", "Z.AI", 0.15, 0.5, ["coding", "reasoning", "vision", "tools", "fast"]),
  chat("blockrun", "google/gemini-2.5-flash-lite", "Gemini 2.5 Flash-Lite", "Google", 0.1, 0.4, ["coding", "reasoning", "vision", "writing", "tools", "fast"]),
  chat("blockrun", "openai/gpt-4o-mini", "GPT-4o mini", "OpenAI", 0.15, 0.6, ["coding", "reasoning", "vision", "writing", "tools", "fast"]),
  chat("blockrun", "qwen/qwen3.7-flash", "Qwen 3.7 Flash", "Qwen", 0.03, 0.13, ["coding", "reasoning", "tools", "fast"]),
  { provider: "blockrun", id: "xai/grok-imagine-image-2.0", name: "Grok Imagine Image 2.0", vendor: "xAI", kind: "image", pricing: { perImage: 0.04 }, capabilities: ["image"] },
  { provider: "blockrun", id: "xai/grok-imagine-image", name: "Grok Imagine Image", vendor: "xAI", kind: "image", pricing: { perImage: 0.02 }, capabilities: ["image"] },
  { provider: "blockrun", id: "google/nano-banana-2", name: "Nano Banana 2", vendor: "Google", kind: "image", pricing: { perImage: 0.09 }, capabilities: ["image"] },
  { provider: "blockrun", id: "xai/grok-imagine-video-1.5", name: "Grok Imagine Video 1.5", vendor: "xAI", kind: "video", pricing: { perSecond: 0.08, perCallSurcharge: 0.001 }, capabilities: ["video"] },
  { provider: "blockrun", id: "xai/grok-imagine-video", name: "Grok Imagine Video", vendor: "xAI", kind: "video", pricing: { perSecond: 0.05, perCallSurcharge: 0.001 }, capabilities: ["video"] },

  // ---- Dagon Inference (open models only; keyless payment minimum $0.50, rest kept on x-dagon-key) ----
  chat("dagon", "deepseek-v4.1-flash-fast", "DeepSeek V4.1 Flash Fast", "DeepSeek", 0.0154, 0.099, ["coding", "reasoning", "vision", "tools", "fast"]),
  chat("dagon", "minimax-m3.1-flash", "MiniMax M3.1 Flash", "MiniMax", 0.022, 0.088, ["reasoning", "vision", "writing", "tools", "fast"]),
  chat("dagon", "deepseek-v4.1-flash", "DeepSeek V4.1 Flash", "DeepSeek", 0.0352, 0.22, ["coding", "reasoning", "vision", "tools", "fast"]),
  chat("dagon", "qwen4-35b-a3b-uncensored", "Qwen4 35B A3B", "Qwen", 0.044, 0.165, ["tools", "fast"]),
  chat("dagon", "glm-5.3-flash", "GLM 5.3 Flash", "Z.AI", 0.1155, 0.385, ["coding", "reasoning", "vision", "tools", "fast"]),
  chat("dagon", "kimi-k3.1-pro", "Kimi K3.1 Pro", "Moonshot", 0.275, 2.75, ["coding", "reasoning", "vision", "writing", "tools"]),
  chat("dagon", "abliterated-model-large-flash", "Abliterated Large Flash", "abliteration.ai", 1.1, 2.2, ["reasoning", "vision", "writing", "tools"]),

  // ---- Venice via x402 (Solana USDC top-up, $5 minimum top-up, SIGN-IN-WITH-X auth; adapter not wired yet) ----
  chat("venice", "grok-4-7", "Grok 4.7", "xAI", 2.27, 6.8, ["coding", "reasoning", "vision", "writing", "tools"], { adapterReady: false }),
  chat("venice", "claude-sonnet-5-5", "Claude Sonnet 5.5", "Anthropic", 2.0, 10.0, ["coding", "reasoning", "vision", "writing", "tools"], { adapterReady: false }),
  chat("venice", "openai-gpt-6-luna", "GPT-6 Luna", "OpenAI", 0.1, 0.5, ["coding", "reasoning", "vision", "tools", "fast"], { adapterReady: false }),
  { provider: "venice", id: "grok-imagine-image-2-0", name: "Grok Imagine 2.0", vendor: "xAI", kind: "image", pricing: { perImage: 0.07 }, capabilities: ["image"], adapterReady: false },

  // ---- xAI direct (hybrid mode only, card/credit balance, not Solana) ----
  chat("xai", "grok-4.7", "Grok 4.7", "xAI", 3.0, 15.0, ["coding", "reasoning", "vision", "writing", "tools"], { funding: "xai-credits" }),
  { provider: "xai", id: "grok-imagine-image-2.0", name: "Grok Imagine Image 2.0", vendor: "xAI", kind: "image", pricing: { perImage: 0.07 }, capabilities: ["image"], funding: "xai-credits" },
  { provider: "xai", id: "grok-imagine-video-1.5", name: "Grok Imagine Video 1.5", vendor: "xAI", kind: "video", pricing: { perVideo: 0.25 }, capabilities: ["video"], funding: "xai-credits" },
];

export const PROVIDERS = {
  blockrun: { ...GATEWAYS.blockrun, funding: "solana-usdc-x402", wired: true },
  dagon: { ...GATEWAYS.dagon, funding: "solana-usdc-x402", wired: true },
  venice: { id: "venice", name: "Venice", baseUrl: "https://api.venice.ai/api/v1", funding: "solana-usdc-x402-topup", wired: false, minPaymentUsdc: 5 },
  xai: { id: "xai", name: "xAI", baseUrl: "https://api.x.ai/v1", funding: "xai-credits", wired: true },
};

// Rough cost of one typical agent step, used only to compare models and to skip ones the balance cannot cover.
export function estimateCallCost(m, { inputTokens = 8000, outputTokens = 2000, images = 1, seconds = 8 } = {}) {
  const p = m.pricing || {};
  if (m.kind === "image") return Number(((p.perImage || 0) * images).toFixed(6));
  if (m.kind === "video") return Number(((p.perSecond ? p.perSecond * seconds + (p.perCallSurcharge || 0) : p.perVideo) || 0).toFixed(6));
  return Number(((inputTokens * (p.inputPerM || 0) + outputTokens * (p.outputPerM || 0)) / 1e6).toFixed(6));
}

const TASK_CAPS = {
  code: ["coding", "tools"],
  coding: ["coding", "tools"],
  build: ["coding", "tools"],
  "3d": ["coding", "tools"],
  reasoning: ["reasoning"],
  plan: ["reasoning"],
  vision: ["vision"],
  inspect: ["vision"],
  writing: ["writing"],
  journal: ["writing"],
  fast: ["fast"],
  cheap: ["fast"],
  image: ["image"],
  video: ["video"],
};

export function availableModels({ mode = "x402", xaiAvailable = Boolean(process.env.XAI_API_KEY), includeUnwired = false, registry = MODEL_REGISTRY } = {}) {
  return registry.filter((m) => {
    if (m.provider === "xai") return mode === "hybrid" && xaiAvailable;
    if (m.provider === "venice") return includeUnwired && mode !== "xai-only";
    return true;
  });
}

function matchesId(m, want) {
  const w = String(want).trim().toLowerCase();
  return m.id.toLowerCase() === w || (m.provider + ":" + m.id).toLowerCase() === w;
}

/**
 * selectModel({ task, needsVision, needsTools, preferBudget, explicitModel, usdcBalance, mode, preferProvider })
 * Returns { model, provider, reason, estimatedCallUsd, alternatives }.
 */
export function selectModel(req = {}) {
  const { task = "coding", needsVision = false, needsTools = false, preferBudget = false, explicitModel = null, usdcBalance = null,
    mode = "x402", preferProvider = null, xaiAvailable } = req;
  const pool = availableModels({ mode, xaiAvailable, registry: req.registry });
  const bal = usdcBalance == null ? null : Number(usdcBalance);

  if (explicitModel) {
    const found = pool.find((m) => matchesId(m, explicitModel)) || MODEL_REGISTRY.find((m) => matchesId(m, explicitModel));
    if (!found) return { model: null, reason: "explicit model " + explicitModel + " is not in the verified registry", alternatives: [] };
    if (!pool.includes(found)) return { model: null, reason: "explicit model " + explicitModel + " is not available in " + mode + " mode", alternatives: [] };
    if (needsVision && found.kind === "chat" && !found.vision) return { model: null, reason: found.id + " does not accept image input", alternatives: [] };
    if (needsTools && found.kind === "chat" && !found.tools) return { model: null, reason: found.id + " does not support tool calling", alternatives: [] };
    return { model: found, provider: found.provider, reason: "chosen by the Mind", estimatedCallUsd: estimateCallCost(found, req.estimate), alternatives: [] };
  }

  const need = new Set(TASK_CAPS[String(task).toLowerCase()] || []);
  if (needsVision) need.add("vision");
  if (needsTools) need.add("tools");
  const media = need.has("image") ? "image" : need.has("video") ? "video" : "chat";

  let cands = pool.filter((m) => (m.kind || "chat") === media);
  for (const c of need) if (c !== "image" && c !== "video") cands = cands.filter((m) => (m.capabilities || []).includes(c));
  if (preferProvider) { const p = cands.filter((m) => m.provider === preferProvider); if (p.length) cands = p; }

  // Balance guard: skip models whose gateway minimum payment is more than the wallet holds,
  // and models whose typical call costs more than the balance. xAI models are funded by xAI credits, not USDC.
  if (bal != null) {
    cands = cands.filter((m) => {
      if (m.provider === "xai") return true;
      const minPay = PROVIDERS[m.provider]?.minPaymentUsdc || 0;
      return bal >= minPay && bal >= estimateCallCost(m, req.estimate);
    });
  }
  if (!cands.length) return { model: null, reason: "no available model fits task=" + task + (bal != null ? " with balance " + bal + " USDC" : ""), alternatives: [] };

  const lowBalance = bal != null && bal < 2;
  if (preferBudget || lowBalance || need.has("fast")) {
    cands.sort((a, b) => estimateCallCost(a, req.estimate) - estimateCallCost(b, req.estimate));
  } else if (media !== "chat") {
    // Media default: Grok Imagine first (matches the Mind's existing image/video style), then cheapest.
    cands.sort((a, b) => (b.vendor === "xAI") - (a.vendor === "xAI") || estimateCallCost(a, req.estimate) - estimateCallCost(b, req.estimate));
  } else {
    // Default chat brain: Grok first when it meets the requirements, otherwise the strongest tier by price.
    const tier = (m) => (m.pricing.inputPerM || 0) + (m.pricing.outputPerM || 0) / 4;
    cands.sort((a, b) => (b.vendor === "xAI") - (a.vendor === "xAI") || tier(b) - tier(a));
  }
  const [best, ...rest] = cands;
  const why = preferBudget || lowBalance ? "lowest cost that meets the requirements" : need.has("fast") ? "fast, low-cost option" : best.vendor === "xAI" ? "default Grok choice for " + task : "strongest fit for " + task;
  return { model: best, provider: best.provider, reason: why, estimatedCallUsd: estimateCallCost(best, req.estimate),
    alternatives: rest.slice(0, 5).map((m) => ({ provider: m.provider, id: m.id, estimatedCallUsd: estimateCallCost(m, req.estimate) })) };
}

// Catalog the Mind can read to see its options, prices, and live balance.
export function modelCatalog({ usdcBalance = null, solBalance = null, mode = "x402", xaiAvailable } = {}) {
  const models = availableModels({ mode, xaiAvailable }).map((m) => ({
    provider: m.provider, id: m.id, name: m.name, kind: m.kind, capabilities: m.capabilities,
    pricing: m.pricing, estimatedCallUsd: estimateCallCost(m),
  }));
  return {
    mode,
    budget: { usdcBalance, solBalance, note: "The on-chain Solana USDC balance is the compute budget." },
    providers: Object.values(PROVIDERS).filter((p) => p.id !== "xai" || (mode === "hybrid" && (xaiAvailable ?? Boolean(process.env.XAI_API_KEY))))
      .map((p) => ({ id: p.id, name: p.name, funding: p.funding, minPaymentUsdc: p.minPaymentUsdc ?? null, wired: p.wired })),
    models,
    howToChoose: "Pass explicitModel to pick one yourself, or let selectModel choose by task, vision, tools, and budget.",
  };
}

// Cost-aware default routing for the autonomous Core.
// Claude Haiku 5.5 on BlockRun Solana: $0.10 / $0.50 per 1M tokens (vs Grok 4.7 at $2 / $6),
// verified Dec 18, 2026 against GET https://sol.blockrun.ai/api/v1/models. Flagship models stay
// available through choose_model for high-craft work.
export const FAST_DEFAULT_MODEL = "anthropic/claude-haiku-5.5";
export const FAST_DEFAULT_LABEL = "Claude Haiku 5.5";
export const HEAVY_BURST_TURNS = 15;
const HEAVY_MODELS = new Set([
  "xai/grok-4.7", "xai/grok-4.6", "xai/grok-4.5", "xai/grok-4.3",
  "anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5",
  "openai/gpt-6.2-sol", "openai/gpt-5.3-codex", "moonshot/kimi-k3.1-pro",
  ...FLAGSHIP_MODEL_IDS,
]);
export function isHeavyModel(id) {
  const s = String(id || "").trim().toLowerCase();
  return HEAVY_MODELS.has(s) || HEAVY_MODELS.has("xai/" + s);
}
