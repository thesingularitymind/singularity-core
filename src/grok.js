// Grok writer via the xAI Responses API. Reads X and the web once per attempt, never posts.
// Never prints the key. Every call has a hard timeout; the caller enforces spend caps.
export const XAI_URL = "https://api.x.ai/v1/responses";
// Prices from docs.x.ai (checked Dec 3, 2026). Used to estimate and cap spend.
export const PRICES = { inputPerM: 1.25, outputPerM: 2.5, xPostEach: 5 / 1000, xProfileEach: 10 / 1000, webSearchEach: 5 / 1000 };
export const ATTEMPT_PREFLIGHT_USD = 0.08; // conservative cost of one attempt, checked against the caps before calling

export function estimateCost(usage = {}, toolUsage = {}) {
  const d = usage.server_side_tool_usage_details || {};
  const posts = d.x_posts_fetched || 0, profiles = d.x_users_fetched || 0;
  const web = toolUsage.SERVER_SIDE_TOOL_WEB_SEARCH || d.web_search_calls || 0;
  const xs = toolUsage.SERVER_SIDE_TOOL_X_SEARCH || 0;
  const usd = ((usage.input_tokens || 0) * PRICES.inputPerM + (usage.output_tokens || 0) * PRICES.outputPerM) / 1e6
    + posts * PRICES.xPostEach + profiles * PRICES.xProfileEach + web * PRICES.webSearchEach;
  return { usd: Math.round(usd * 1e5) / 1e5, inputTokens: usage.input_tokens || 0, outputTokens: usage.output_tokens || 0, xPostsFetched: posts, xSearchCalls: xs, webSearchCalls: web };
}
function outputText(resp) {
  if (typeof resp.output_text === "string" && resp.output_text) return resp.output_text;
  const parts = [];
  for (const it of resp.output || []) if (it.type === "message") for (const c of it.content || []) if (c.type === "output_text" && c.text) parts.push(c.text);
  return parts.join("\n");
}
function citations(resp) {
  const urls = new Set();
  for (const it of resp.output || []) if (it.type === "message") for (const c of it.content || []) for (const a of c.annotations || []) if (a.url) urls.add(a.url);
  for (const u of resp.citations || []) urls.add(typeof u === "string" ? u : u.url);
  return [...urls].filter(Boolean).slice(0, 20);
}
export async function callGrok({ apiKey, model, system, user, fromDate, toDate, timeoutMs = 180000, fetchImpl = fetch }) {
  const body = { model, input: [{ role: "system", content: system }, { role: "user", content: user }],
    tools: [{ type: "x_search", from_date: fromDate, to_date: toDate }, { type: "web_search" }] };
  const res = await fetchImpl(XAI_URL, { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) { const t = await res.text().catch(() => ""); throw new Error(`xAI HTTP ${res.status}: ${t.replace(/Bearer\s+\S+/g, "Bearer ***").slice(0, 200)}`); }
  const resp = await res.json();
  return { text: outputText(resp), citations: citations(resp), cost: estimateCost(resp.usage || {}, resp.server_side_tool_usage || {}), model: resp.model || model };
}
export function extractJson(text) {
  const t = String(text || "").trim();
  try { return JSON.parse(t); } catch {}
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(t); if (fence) { try { return JSON.parse(fence[1]); } catch {} }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("no JSON in model output");
}
