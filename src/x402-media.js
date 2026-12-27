// Grok image and video generation through BlockRun's Solana x402 gateway.
// Endpoints verified live on Dec 27, 2026 (unpaid requests return HTTP 402 with a Solana mainnet USDC "exact" quote):
//   GET  https://sol.blockrun.ai/api/v1/images/models
//   POST https://sol.blockrun.ai/api/v1/images/generations        (+ free GET .../{id} poll for async jobs)
//   GET  https://sol.blockrun.ai/api/v1/videos/models
//   POST https://sol.blockrun.ai/api/v1/videos/generations        (+ free GET .../{id} poll; settles on first completed poll)
// Pays from the Core's own Solana USDC wallet, within the same per-call and daily caps as x402_call.
import path from "node:path";
import { lookup } from "node:dns/promises";
import {
  parsePaymentRequired, selectSolanaUsdcOption, quoteAmountBaseUnits, buildPaymentTransaction,
  encodePaymentHeader, decodePaymentResponse, readWalletBudget, baseUnitsToUsdc, keypairFromSecret,
  appendComputeLog, USDC_MINT, DEFAULT_RPC,
} from "./x402-client.js";
import { assertSafeHttpsUrl, safeFetch, universalLimits, spentToday } from "./x402-universal.js";
import { readJsonSafe, writeJsonAtomicSafe } from "./safe-fs.js";

export const BLOCKRUN_SOL_BASE = "https://sol.blockrun.ai/api/v1";
export const IMAGE_MODELS_URL = BLOCKRUN_SOL_BASE + "/images/models";
export const IMAGE_GENERATIONS_URL = BLOCKRUN_SOL_BASE + "/images/generations";
export const VIDEO_MODELS_URL = BLOCKRUN_SOL_BASE + "/videos/models";
export const VIDEO_GENERATIONS_URL = BLOCKRUN_SOL_BASE + "/videos/generations";
export const DEFAULT_IMAGE_MODEL = "xai/grok-imagine-image";
export const DEFAULT_VIDEO_MODEL = "xai/grok-imagine-video";
const MEDIA_MAX_BYTES = 40 * 1024 * 1024;

function spendPath(dataDir) { return path.join(dataDir, "x402", "universal-spend.json"); }
function today() { return new Date().toISOString().slice(0, 10); }
function addSpend(dataDir, usdc) {
  const s = readJsonSafe(spendPath(dataDir), { days: {} });
  s.days ||= {};
  s.days[today()] = Number((Number(s.days[today()] || 0) + usdc).toFixed(6));
  writeJsonAtomicSafe(spendPath(dataDir), s);
}

async function fetchJson(url, init, fetchImpl, maxBytes = MEDIA_MAX_BYTES) {
  const r = await safeFetch(url, init, { fetchImpl, maxBytes });
  let json = null;
  try { json = JSON.parse(r.body.text); } catch { json = null; }
  return { res: r.res, url: r.url, json, text: r.body.text, truncated: r.body.truncated };
}

export async function listMediaModels(kind = "image", { fetchImpl = fetch } = {}) {
  const url = kind === "video" ? VIDEO_MODELS_URL : IMAGE_MODELS_URL;
  const r = await fetchJson(url, { headers: { accept: "application/json" } }, fetchImpl, 2 * 1024 * 1024);
  if (!r.res.ok || !r.json) return { ok: false, error: "model list HTTP " + r.res.status };
  return {
    ok: true,
    kind,
    models: (r.json.data || []).map((m) => ({ id: m.id, name: m.name, pricing: m.pricing || null, description: String(m.description || "").slice(0, 160) })),
  };
}

// Build the signed payment headers for a 402 response. Returns { headers, quote } or { error }.
async function signQuote(dataDir, first, { env, fetchImpl, maxUsdc, keypairOverride }) {
  let pr;
  try { pr = parsePaymentRequired({ headers: first.res.headers, body: first.json }); } catch (e) { return { error: "402 without readable x402 requirements: " + e.message }; }
  const option = selectSolanaUsdcOption(pr.accepts);
  if (!option) return { error: "endpoint offers no Solana mainnet USDC exact payment option" };
  if (option.extra && option.extra.splits) return { error: "quote uses extra.splits, which is not supported" };
  if (option.asset !== USDC_MINT) return { error: "quote asset is not Solana USDC" };
  const quotedUsdc = baseUnitsToUsdc(quoteAmountBaseUnits(option));
  const limits = universalLimits(env);
  const perCallCap = Math.min(maxUsdc != null && Number(maxUsdc) > 0 ? Number(maxUsdc) : limits.hardPerCall, limits.hardPerCall);
  const spent = spentToday(dataDir);
  const quote = { quotedUsdc, payTo: option.payTo, perCallCapUsdc: perCallCap, dailyCapUsdc: limits.dailyCap, spentTodayUsdc: spent, description: pr.raw?.resource?.description || option.description || null };
  if (quotedUsdc > perCallCap) return { error: "quote " + quotedUsdc + " USDC is above the per-call cap of " + perCallCap + " USDC", quote };
  if (spent + quotedUsdc > limits.dailyCap + 1e-9) return { error: "daily x402 cap reached (" + spent + " of " + limits.dailyCap + " USDC spent today)", quote };
  if (env.X402_ALLOW_PAYMENTS !== "1") return { error: "payments are disabled (X402_ALLOW_PAYMENTS is not 1)", quote };
  let keypair = keypairOverride || null;
  if (!keypair) {
    if (!env.MIND_WALLET_PRIVATE_KEY) return { error: "wallet not configured", quote };
    try { keypair = keypairFromSecret(env.MIND_WALLET_PRIVATE_KEY); } catch { return { error: "wallet key could not be loaded", quote }; }
  }
  const rpcUrl = env.SOLANA_RPC_URL || DEFAULT_RPC;
  const owner = keypair.publicKey.toBase58();
  const bal = await readWalletBudget({ owner, rpcUrl, fetchImpl });
  if (Number(bal.usdc) < quotedUsdc) return { error: "wallet holds " + bal.usdc + " USDC, quote needs " + quotedUsdc, quote };
  const sponsored = Boolean(option.extra && option.extra.feePayer);
  const blockhash = (option.extra && option.extra.recentBlockhash) || (await (async () => {
    const r = await fetchImpl(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [{ commitment: "confirmed" }] }) });
    const j = await r.json();
    return j.result.value.blockhash;
  })());
  const memo = option.extra && typeof option.extra.memo === "string" ? option.extra.memo : null;
  const built = buildPaymentTransaction({ owner: keypair.publicKey, option, amount: quoteAmountBaseUnits(option), blockhash, selfPayFees: !sponsored, memo });
  built.tx.sign([keypair]);
  const header = encodePaymentHeader({ version: pr.version, option, resource: pr.resource, transactionBase64: Buffer.from(built.tx.serialize()).toString("base64") });
  const headers = pr.version === 2 ? { "PAYMENT-SIGNATURE": header, "X-PAYMENT": header } : { "X-PAYMENT": header };
  return { headers, quote, owner, version: pr.version };
}

function jobIdOf(json) {
  if (!json || typeof json !== "object") return null;
  return json.job_id || json.id || json.request_id || (json.data && (json.data.job_id || json.data.id)) || null;
}

function mediaUrls(json) {
  const out = [];
  const visit = (v) => {
    if (!v) return;
    if (typeof v === "string") { if (/^https:\/\//.test(v) || /^data:(image|video)\//.test(v)) out.push(v); return; }
    if (Array.isArray(v)) { v.forEach(visit); return; }
    if (typeof v === "object") {
      if (typeof v.b64_json === "string") out.push("data:image/png;base64," + v.b64_json);
      for (const k of ["url", "video_url", "image_url", "output_url", "result_url"]) if (typeof v[k] === "string") visit(v[k]);
      for (const k of ["data", "output", "result", "video", "videos", "images", "results"]) if (v[k]) visit(v[k]);
    }
  };
  visit(json);
  return [...new Set(out)];
}

function statusOf(json) {
  return String((json && (json.status || (json.data && json.data.status))) || "").toLowerCase();
}

async function downloadMedia(url, fetchImpl) {
  if (url.startsWith("data:")) {
    const m = url.match(/^data:([^;]+);base64,(.*)$/s);
    if (!m) throw new Error("bad data url");
    return { buf: Buffer.from(m[2], "base64"), contentType: m[1] };
  }
  await assertSafeHttpsUrl(url, { lookupImpl: lookup });
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error("download HTTP " + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MEDIA_MAX_BYTES) throw new Error("media larger than 40 MiB");
  return { buf, contentType: res.headers.get("content-type") || null };
}

// Shared paid generation. kind: "image" | "video". pay=false returns the live quote only.
export async function generateMedia(dataDir, kind, body, { pay = false, maxUsdc = null, pollMs = null, fetchImpl = fetch, env = process.env, keypair = null } = {}) {
  const url = kind === "video" ? VIDEO_GENERATIONS_URL : IMAGE_GENERATIONS_URL;
  const baseHeaders = { accept: "application/json", "content-type": "application/json", "user-agent": "SingularityCore-x402/1.0" };
  const init = { method: "POST", headers: baseHeaders, body: JSON.stringify(body), timeoutMs: 120000 };
  let first;
  try { first = await fetchJson(url, init, fetchImpl); } catch (e) { return { ok: false, error: e.message }; }
  if (first.res.status !== 402) {
    return { ok: false, status: first.res.status, error: "expected a 402 quote, got HTTP " + first.res.status, response: first.json || first.text.slice(0, 400) };
  }
  if (!pay) {
    let pr;
    try { pr = parsePaymentRequired({ headers: first.res.headers, body: first.json }); } catch (e) { return { ok: false, error: e.message }; }
    const option = selectSolanaUsdcOption(pr.accepts);
    if (!option) return { ok: false, error: "no Solana USDC quote" };
    return { ok: true, paid: false, quote: { quotedUsdc: baseUnitsToUsdc(quoteAmountBaseUnits(option)), description: pr.raw?.resource?.description || null }, hint: "Call again with pay: true to pay from your USDC wallet and generate." };
  }
  const signed = await signQuote(dataDir, first, { env, fetchImpl, maxUsdc, keypairOverride: keypair });
  if (signed.error) return { ok: false, paid: false, quote: signed.quote || null, error: signed.error };
  let paid;
  try { paid = await fetchJson(url, { ...init, headers: { ...baseHeaders, ...signed.headers } }, fetchImpl); } catch (e) { return { ok: false, paid: false, quote: signed.quote, error: "paid request failed: " + e.message }; }
  let json = paid.json;
  let settled = decodePaymentResponse(paid.res.headers);
  const id = jobIdOf(json);
  const pending = paid.res.status === 202 || (id && !mediaUrls(json).length && !/fail|error/.test(statusOf(json)));
  if (paid.res.status >= 400 && paid.res.status !== 402) {
    return { ok: false, paid: false, status: paid.res.status, quote: signed.quote, error: "generation HTTP " + paid.res.status, response: json || paid.text.slice(0, 400) };
  }
  if (pending && id) {
    const pollUrl = (kind === "video" ? VIDEO_GENERATIONS_URL : IMAGE_GENERATIONS_URL) + "/" + encodeURIComponent(id);
    const deadline = Date.now() + (pollMs || (kind === "video" ? 8 * 60 * 1000 : 3 * 60 * 1000));
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, kind === "video" ? 10000 : 4000));
      let p;
      try { p = await fetchJson(pollUrl, { headers: { accept: "application/json", ...signed.headers } }, fetchImpl); } catch { continue; }
      const st = statusOf(p.json);
      if (p.json && (mediaUrls(p.json).length || /complet|succeed|success|done/.test(st))) { json = p.json; settled = decodePaymentResponse(p.res.headers) || settled; break; }
      if (/fail|error|cancel/.test(st)) return { ok: false, quote: signed.quote, error: "generation " + st, response: p.json };
      json = p.json || json;
    }
  }
  const urls = mediaUrls(json);
  if (!urls.length) return { ok: false, quote: signed.quote, error: "no media URL in the response", response: json || (paid.text || "").slice(0, 400) };
  let media;
  try { media = await downloadMedia(urls[0], fetchImpl); } catch (e) { return { ok: false, quote: signed.quote, error: "could not download result: " + e.message, url: urls[0] }; }
  addSpend(dataDir, signed.quote.quotedUsdc);
  try {
    appendComputeLog(dataDir, {
      event: "paid", gateway: "blockrun", purpose: kind === "video" ? "x402_generate_video" : "x402_generate_image", endpoint: url,
      wallet: signed.owner, quotedUsdc: signed.quote.quotedUsdc, usdc: signed.quote.quotedUsdc, model: body.model,
      txSignature: settled?.transaction || null,
    });
  } catch {}
  return { ok: true, paid: true, paidUsdc: signed.quote.quotedUsdc, quote: signed.quote, sourceUrl: urls[0].startsWith("data:") ? null : urls[0], contentType: media.contentType, buffer: media.buf, jobId: id };
}

export function imageRequestBody({ prompt, model, size, aspect_ratio }) {
  const body = { model: model || DEFAULT_IMAGE_MODEL, prompt: String(prompt || ""), n: 1 };
  if (size) body.size = String(size);
  else if (!model && (aspect_ratio === "16:9" || aspect_ratio === "9:16")) {
    // Grok Imagine image only offers 1024x1024; Seedream 5 Pro offers wide and tall sizes at $0.045.
    body.model = "bytedance/seedream-5-pro";
    body.size = aspect_ratio === "16:9" ? "1280x720" : "1728x2304";
  }
  return body;
}

export function videoRequestBody({ prompt, model, duration, aspect_ratio, image_url }) {
  const body = { model: model || DEFAULT_VIDEO_MODEL, prompt: String(prompt || "") };
  if (duration != null) body.duration_seconds = Math.max(1, Math.min(15, Number(duration) || 5));
  if (aspect_ratio) body.aspect_ratio = String(aspect_ratio);
  if (image_url) body.image_url = String(image_url);
  return body;
}
