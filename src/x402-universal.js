// Universal Solana x402 access for The Singularity Core.
// Lets the Core discover x402 services and call any endpoint that accepts Solana mainnet USDC
// with the "exact" scheme, paying with its own wallet only when it explicitly asks (pay: true).
//
// BlockRun and Dagon inference stay in x402-client.js untouched. This module reuses its
// quote parsing, option selection, transaction building, header encoding, and balance helpers,
// so the Core only ever signs a transaction it built itself.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import path from "node:path";
import {
  parsePaymentRequired, selectSolanaUsdcOption, quoteAmountBaseUnits, buildPaymentTransaction,
  encodePaymentHeader, decodePaymentResponse, readWalletBudget, baseUnitsToUsdc, keypairFromSecret,
  appendComputeLog, USDC_MINT, DEFAULT_RPC,
} from "./x402-client.js";
import { readJsonSafe, writeJsonAtomicSafe } from "./safe-fs.js";

export const SOLANA_MAINNET_CAIP2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const DISCOVERY_TTL_MS = 60 * 60 * 1000;
const MAX_RESPONSE_BYTES = 200 * 1024;
const MAX_REDIRECTS = 4;

// ---------- SSRF-safe URL checks ----------
export function isPrivateIp(ip) {
  if (!ip) return true;
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::1" || s === "::") return true;
    if (s.startsWith("fc") || s.startsWith("fd") || s.startsWith("fe8") || s.startsWith("fe9") || s.startsWith("fea") || s.startsWith("feb")) return true;
    const m = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return isPrivateIp(m[1]);
    return false;
  }
  return true;
}

export async function assertSafeHttpsUrl(rawUrl, { lookupImpl = lookup } = {}) {
  let u;
  try { u = new URL(String(rawUrl)); } catch { throw new Error("invalid URL"); }
  if (u.protocol !== "https:") throw new Error("only https:// URLs are allowed");
  if (u.username || u.password) throw new Error("URLs with credentials are not allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("local hosts are not allowed");
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error("private or local IP addresses are not allowed");
    return u;
  }
  let addrs;
  try { addrs = await lookupImpl(host, { all: true }); } catch { throw new Error("could not resolve host " + host); }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("host resolves to a private or local address");
  return u;
}

// Fetch that follows redirects manually, re-checking every hop, and never carries payment
// headers to a different host.
export async function safeFetch(rawUrl, init = {}, { fetchImpl = fetch, lookupImpl = lookup, maxBytes = MAX_RESPONSE_BYTES } = {}) {
  let current = await assertSafeHttpsUrl(rawUrl, { lookupImpl });
  const originHost = current.host;
  let headers = { ...(init.headers || {}) };
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchImpl(current.toString(), { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(init.timeoutMs || 45000) });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      if (!loc) return { res, url: current, body: await readCapped(res, maxBytes) };
      const next = new URL(loc, current);
      await assertSafeHttpsUrl(next.toString(), { lookupImpl });
      if (next.host !== originHost) {
        headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(payment-signature|x-payment|authorization)$/i.test(k)));
      }
      if (res.status === 303) init = { ...init, method: "GET", body: undefined };
      current = next;
      continue;
    }
    return { res, url: current, body: await readCapped(res, maxBytes) };
  }
  throw new Error("too many redirects");
}

async function readCapped(res, maxBytes) {
  const buf = Buffer.from(await res.arrayBuffer());
  const truncated = buf.length > maxBytes;
  return { text: buf.subarray(0, maxBytes).toString("utf8"), bytes: buf.length, truncated, contentType: res.headers.get("content-type") || null };
}

function tryJson(text) { try { return JSON.parse(text); } catch { return null; } }

// ---------- discovery ----------
function cachePath(dataDir) { return path.join(dataDir, "x402", "discovery-cache.json"); }

async function getJson(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { accept: "application/json", "user-agent": "SingularityCore/1.0" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return JSON.parse(await res.text());
}

export async function loadDiscoveryCatalog(dataDir, { fetchImpl = fetch, now = Date.now(), force = false } = {}) {
  const cached = readJsonSafe(cachePath(dataDir), null);
  if (!force && cached && now - Date.parse(cached.fetchedAt || 0) < DISCOVERY_TTL_MS && Array.isArray(cached.items)) return { ...cached, cached: true };
  const items = [];
  const errors = [];
  // x402-list.com (CC BY 4.0, attribution required)
  try {
    for (let page = 1; page <= 6; page++) {
      const j = await getJson("https://x402-list.com/api/v1/services?network=SOL&per_page=100&page=" + page, fetchImpl);
      for (const s of j.data || []) {
        items.push({
          source: "x402-list.com", name: s.name, url: s.base_url, description: String(s.description || "").slice(0, 240),
          category: s.category || null, priceUsd: s.min_price_usd ?? null, status: s.status || null, networks: ["solana"],
        });
      }
      if (!j.meta || page >= (j.meta.total_pages || 1)) break;
    }
  } catch (e) { errors.push("x402-list.com: " + e.message); }
  // x402.new, filtered by Solana mainnet CAIP-2
  try {
    for (let page = 1; page <= 8; page++) {
      const j = await getJson("https://x402.new/api/services?network=" + encodeURIComponent(SOLANA_MAINNET_CAIP2) + "&perPage=100&page=" + page, fetchImpl);
      for (const s of j.items || []) {
        if (!(s.networks || []).some((n) => n === SOLANA_MAINNET_CAIP2 || n === "solana")) continue;
        items.push({
          source: "x402.new", name: s.name, url: s.resource, method: s.method || null, description: String(s.description || "").slice(0, 240),
          category: s.category || null, priceUsd: s.priceUsd ?? null, schemes: s.schemes || null, networks: ["solana"],
        });
      }
      if (page >= (j.pages || 1)) break;
    }
  } catch (e) { errors.push("x402.new: " + e.message); }
  // Coinbase Agentic Market (x402 Bazaar) public discovery
  try {
    for (let offset = 0; offset < 500; offset += 100) {
      const j = await getJson("https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources?limit=100&offset=" + offset, fetchImpl);
      const list = j.items || [];
      for (const s of list) {
        const sol = (s.accepts || []).find((a) => a && (a.network === SOLANA_MAINNET_CAIP2 || a.network === "solana"));
        if (!sol) continue;
        const url = typeof s.resource === "string" ? s.resource : s.resource?.url;
        items.push({
          source: "agentic.market", name: (s.resource && s.resource.name) || url || "service", url, method: s.extensions?.bazaar?.info?.input?.method || null,
          description: String(s.description || "").slice(0, 240), category: null,
          priceUsd: sol.asset === USDC_MINT && sol.amount ? Number(sol.amount) / 1e6 : null, schemes: [sol.scheme], networks: ["solana"],
        });
      }
      if (list.length < 100) break;
    }
  } catch (e) { errors.push("agentic.market: " + e.message); }
  const out = { fetchedAt: new Date(now).toISOString(), items, errors, attribution: "Includes data from x402-list.com (CC BY 4.0)" };
  if (items.length) { try { writeJsonAtomicSafe(cachePath(dataDir), out, { backup: false }); } catch {} }
  if (!items.length && cached?.items?.length) return { ...cached, cached: true, errors };
  return { ...out, cached: false };
}

export async function x402Discover(dataDir, { query = "", category = "", maxPriceUsd = null, limit = 15 } = {}, opts = {}) {
  const cat = await loadDiscoveryCatalog(dataDir, opts);
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  let list = cat.items;
  if (category) list = list.filter((i) => String(i.category || "").toLowerCase().includes(String(category).toLowerCase()));
  if (maxPriceUsd != null) list = list.filter((i) => i.priceUsd == null || Number(i.priceUsd) <= Number(maxPriceUsd));
  if (words.length) {
    list = list.map((i) => {
      const hay = (i.name + " " + i.description + " " + (i.category || "") + " " + (i.url || "")).toLowerCase();
      return { i, score: words.reduce((s, w) => s + (hay.includes(w) ? 1 : 0), 0) };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.i);
  }
  return {
    ok: true, total: list.length, cached: Boolean(cat.cached), fetchedAt: cat.fetchedAt, errors: cat.errors?.length ? cat.errors : undefined,
    note: "Prices are directory listings. Call x402_call without pay to see the live quote before paying. " + cat.attribution,
    results: list.slice(0, Math.max(1, Math.min(50, Number(limit) || 15))),
  };
}

// ---------- spending ledger ----------
function spendPath(dataDir) { return path.join(dataDir, "x402", "universal-spend.json"); }
function today() { return new Date().toISOString().slice(0, 10); }

export function universalLimits(env = process.env) {
  const hard = Number(env.X402_UNIVERSAL_MAX_PER_CALL_USDC ?? 1.0);
  const daily = Number(env.X402_UNIVERSAL_DAILY_CAP_USDC ?? 2.0);
  return { defaultPerCall: 0.25, hardPerCall: Number.isFinite(hard) && hard > 0 ? hard : 1.0, dailyCap: Number.isFinite(daily) && daily >= 0 ? daily : 2.0 };
}

export function spentToday(dataDir) {
  const s = readJsonSafe(spendPath(dataDir), { days: {} });
  return Number(s.days?.[today()] || 0);
}

function addSpend(dataDir, usdc) {
  const s = readJsonSafe(spendPath(dataDir), { days: {} });
  s.days ||= {};
  s.days[today()] = Number((Number(s.days[today()] || 0) + usdc).toFixed(6));
  const keys = Object.keys(s.days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 60))) delete s.days[k];
  writeJsonAtomicSafe(spendPath(dataDir), s);
}

// ---------- call ----------
export async function x402Call(dataDir, args = {}, opts = {}) {
  const env = opts.env || process.env;
  const fetchImpl = opts.fetchImpl || fetch;
  const lookupImpl = opts.lookupImpl || lookup;
  const method = String(args.method || (args.body != null ? "POST" : "GET")).toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return { ok: false, error: "unsupported method " + method };
  let url;
  try { url = await assertSafeHttpsUrl(args.url, { lookupImpl }); } catch (e) { return { ok: false, error: e.message }; }
  if (args.query && typeof args.query === "object") {
    for (const [k, v] of Object.entries(args.query)) url.searchParams.set(k, String(v));
  }
  const headers = { accept: "application/json, text/plain, */*", "user-agent": "SingularityCore-x402/1.0" };
  if (args.headers && typeof args.headers === "object") {
    for (const [k, v] of Object.entries(args.headers)) {
      if (/^(payment-signature|x-payment|authorization|cookie|host)$/i.test(k)) continue;
      headers[k.toLowerCase()] = String(v);
    }
  }
  let body;
  if (args.body != null && method !== "GET") {
    body = typeof args.body === "string" ? args.body : JSON.stringify(args.body);
    if (!headers["content-type"]) headers["content-type"] = "application/json";
  }
  const init = { method, headers, body };
  let first;
  try { first = await safeFetch(url.toString(), init, { fetchImpl, lookupImpl }); } catch (e) { return { ok: false, error: e.message }; }
  const { res } = first;
  const parsedBody = tryJson(first.body.text);
  const shape = (r, b) => ({ status: r.res.status, ok: r.res.ok, contentType: b.contentType, truncated: b.truncated, body: tryJson(b.text) ?? b.text });

  if (res.status !== 402) return { ...shape(first, first.body), paid: false };

  let pr;
  try { pr = parsePaymentRequired({ headers: res.headers, body: parsedBody }); } catch (e) { return { ok: false, status: 402, error: "402 without readable x402 requirements: " + e.message }; }
  const option = selectSolanaUsdcOption(pr.accepts);
  const offered = (pr.accepts || []).map((a) => ({ scheme: a.scheme, network: a.network, asset: a.asset }));
  if (!option) return { ok: false, status: 402, error: "this endpoint offers no Solana mainnet USDC exact payment option", offered, x402Version: pr.version };
  if (option.extra && option.extra.splits) return { ok: false, status: 402, error: "quote uses extra.splits, which is not supported yet", x402Version: pr.version };
  if (option.asset !== USDC_MINT) return { ok: false, status: 402, error: "quote asset is not Solana USDC" };
  let amount;
  try { amount = quoteAmountBaseUnits(option); } catch (e) { return { ok: false, error: e.message }; }
  const quotedUsdc = baseUnitsToUsdc(amount);
  const limits = universalLimits(env);
  const requestedCap = args.maxUsdc != null ? Number(args.maxUsdc) : limits.defaultPerCall;
  const perCallCap = Math.min(Number.isFinite(requestedCap) && requestedCap > 0 ? requestedCap : limits.defaultPerCall, limits.hardPerCall);
  const spent = spentToday(dataDir);
  const quote = {
    x402Version: pr.version, quotedUsdc, payTo: option.payTo, network: option.network, scheme: option.scheme,
    description: pr.raw?.resource?.description || option.description || null, perCallCapUsdc: perCallCap,
    dailyCapUsdc: limits.dailyCap, spentTodayUsdc: spent, sponsoredFee: Boolean(option.extra && option.extra.feePayer),
  };

  if (args.pay !== true) return { ok: true, status: 402, paid: false, quote, hint: "Call again with pay: true to pay this quote with your USDC and get the response." };
  if (quotedUsdc > perCallCap) return { ok: false, paid: false, quote, error: "quote " + quotedUsdc + " USDC is above the per-call cap of " + perCallCap + " USDC" };
  if (spent + quotedUsdc > limits.dailyCap + 1e-9) return { ok: false, paid: false, quote, error: "daily outside-x402 cap reached (" + spent + " of " + limits.dailyCap + " USDC spent today)" };
  if (env.X402_ALLOW_PAYMENTS !== "1") return { ok: false, paid: false, quote, error: "payments are disabled (X402_ALLOW_PAYMENTS is not 1)" };

  let keypair = opts.keypair || null;
  if (!keypair) {
    if (!env.MIND_WALLET_PRIVATE_KEY) return { ok: false, paid: false, quote, error: "wallet not configured" };
    try { keypair = keypairFromSecret(env.MIND_WALLET_PRIVATE_KEY); } catch { return { ok: false, paid: false, quote, error: "wallet key could not be loaded" }; }
  }
  const rpcUrl = opts.rpcUrl || env.SOLANA_RPC_URL || DEFAULT_RPC;
  const owner = keypair.publicKey.toBase58();
  const getBudget = opts.getBudget || (() => readWalletBudget({ owner, rpcUrl, fetchImpl }));
  const bal = await getBudget();
  if (Number(bal.usdc) < quotedUsdc) return { ok: false, paid: false, quote, error: "wallet holds " + bal.usdc + " USDC, quote needs " + quotedUsdc };
  const sponsored = Boolean(option.extra && option.extra.feePayer);
  if (!sponsored && Number(bal.sol || 0) < 0.0001) return { ok: false, paid: false, quote, error: "quote has no sponsored fee payer and the wallet has too little SOL for the network fee" };

  const blockhash = (option.extra && option.extra.recentBlockhash) || (await (opts.getBlockhash || defaultBlockhash)(rpcUrl, fetchImpl));
  const memo = option.extra && typeof option.extra.memo === "string" ? option.extra.memo : null;
  const built = buildPaymentTransaction({ owner: keypair.publicKey, option, amount, blockhash, selfPayFees: !sponsored, memo });
  built.tx.sign([keypair]);
  const txB64 = Buffer.from(built.tx.serialize()).toString("base64");
  const header = encodePaymentHeader({ version: pr.version, option, resource: pr.resource, transactionBase64: txB64 });
  const payHeaders = pr.version === 2 ? { ...headers, "PAYMENT-SIGNATURE": header, "X-PAYMENT": header } : { ...headers, "X-PAYMENT": header };

  // Retry against the URL that actually returned the 402 (same host as the quote).
  const payUrl = first.url.toString();
  let paid;
  try { paid = await safeFetch(payUrl, { ...init, headers: payHeaders }, { fetchImpl, lookupImpl }); } catch (e) { return { ok: false, paid: false, quote, error: "paid retry failed: " + e.message }; }
  const settle = decodePaymentResponse(paid.res.headers);
  const success = paid.res.status < 400;
  if (success) addSpend(dataDir, quotedUsdc);
  try {
    appendComputeLog(dataDir, {
      event: success ? "paid" : "payment_failed", gateway: "universal", purpose: "x402_call", endpoint: payUrl, wallet: owner,
      quotedUsdc, usdc: success ? quotedUsdc : 0, payTo: option.payTo, x402Version: pr.version, httpStatus: paid.res.status,
      txSignature: settle?.transaction || null, sponsoredFee: sponsored,
    });
  } catch {}
  return { ...shape(paid, paid.body), paid: success, paidUsdc: success ? quotedUsdc : 0, quote, settlement: settle ? { success: settle.success, transaction: settle.transaction } : null };
}

async function defaultBlockhash(rpcUrl, fetchImpl) {
  const r = await fetchImpl(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [{ commitment: "confirmed" }] }) });
  const j = await r.json();
  return j.result.value.blockhash;
}
