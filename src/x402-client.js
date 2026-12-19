// Native Solana USDC x402 client (v1 and v2, "exact" scheme) for OpenAI-compatible inference gateways.
//
// Budget model: the Mind's real on-chain Solana USDC balance IS its compute budget. There is no
// arbitrary daily dollar cap here; the only guards are safety guards:
//   - payTo must be on an explicit gateway treasury allowlist,
//   - one request may never quote more than maxUsdcPerRequest,
//   - the wallet must actually hold the quoted USDC,
//   - payments are DISABLED by default. A payment header is only built when allowPayments === true
//     (or X402_ALLOW_PAYMENTS=1). The gateway itself broadcasts the signed transaction.
//
// Flow: request -> HTTP 402 -> parse quote (v2 PAYMENT-REQUIRED header, else v1 JSON body)
//   -> validate -> build + sign SPL Token TransferChecked (sponsored extra.feePayer or self-paid)
//   -> retry with PAYMENT-SIGNATURE (v2) / X-PAYMENT (v1) -> log the payment
//   -> persist any prepaid session key (e.g. Dagon's x-dagon-key) so unused cents roll over.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram, Keypair,
} from "@solana/web3.js";
import bs58 from "bs58";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDC_DECIMALS = 6;
export const SOLANA_MAINNET_CAIP2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";

// Gateways verified on Dec 18, 2026 to quote Solana mainnet USDC over x402 "exact".
// payTo values are the ones those gateways actually returned (Dagon's also matches its /official page).
export const GATEWAYS = {
  blockrun: {
    id: "blockrun",
    name: "BlockRun (Solana)",
    baseUrl: "https://sol.blockrun.ai/api/v1",
    chatPath: "/chat/completions",
    payTo: ["AQqnMFBwGZEoti85aTVRy8XYpKrho7GaMDx9ZB3CEeKA"],
    sessionKeyHeader: null,
    minPaymentUsdc: 0.002,
    paymentStyle: "per-request",
  },
  dagon: {
    id: "dagon",
    name: "Dagon Inference",
    baseUrl: "https://inference.dagon.so/v1",
    chatPath: "/chat/completions",
    payTo: ["9rMdbu4KdLWH2nPXbzhm9HTKaibGZ2ckakQbW1wPh6KK"],
    sessionKeyHeader: "x-dagon-key",
    minPaymentUsdc: 0.5, // keyless payment minimum; unspent rest stays on the returned prepaid key
    paymentStyle: "prepaid-session-key",
  },
};

export class X402Error extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = "X402Error";
    this.code = code;
    Object.assign(this, details);
  }
}

export const usdcToBaseUnits = (usd) => BigInt(Math.round(Number(usd) * 10 ** USDC_DECIMALS));
export const baseUnitsToUsdc = (units) => Number(BigInt(units)) / 10 ** USDC_DECIMALS;

export function associatedTokenAddress(owner, mint = USDC_MINT) {
  const o = new PublicKey(owner), m = new PublicKey(mint);
  return PublicKey.findProgramAddressSync([o.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), m.toBuffer()], ASSOCIATED_TOKEN_PROGRAM_ID)[0];
}

// SPL Token TransferChecked: instruction 12, u64 amount LE, u8 decimals.
export function transferCheckedInstruction({ source, mint, destination, owner, amount, decimals = USDC_DECIMALS }) {
  const data = Buffer.alloc(10);
  data[0] = 12;
  data.writeBigUInt64LE(BigInt(amount), 1);
  data[9] = decimals;
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: new PublicKey(source), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(mint), isSigner: false, isWritable: false },
      { pubkey: new PublicKey(destination), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(owner), isSigner: true, isWritable: false },
    ],
    data,
  });
}

export function decodeTransferChecked(ix) {
  const d = Buffer.from(ix.data);
  if (!new PublicKey(ix.programId).equals(TOKEN_PROGRAM_ID) || d[0] !== 12) return null;
  return { amount: d.readBigUInt64LE(1), decimals: d[9] };
}

// ---------- 402 parsing ----------
function b64json(s) {
  try { return JSON.parse(Buffer.from(String(s), "base64").toString("utf8")); } catch { return null; }
}

export function isSolanaNetwork(n) {
  return n === "solana" || n === SOLANA_MAINNET_CAIP2 || n === "solana-mainnet" || n === "solana:mainnet";
}

// Returns { version, resource, accepts, raw } or throws.
export function parsePaymentRequired({ headers, body }) {
  const hdr = headers && typeof headers.get === "function" ? headers.get("payment-required") : headers?.["payment-required"];
  const v2 = hdr ? b64json(hdr) : null;
  let obj = null, version = null;
  if (v2 && Array.isArray(v2.accepts)) { obj = v2; version = 2; }
  else if (body && Array.isArray(body.accepts)) { obj = body; version = Number(body.x402Version) === 2 ? 2 : 1; }
  else if (v2) { obj = v2; version = Number(v2.x402Version) || 2; }
  if (!obj) throw new X402Error("402 response carried no x402 payment requirements", "no_requirements");
  return { version, resource: obj.resource || null, accepts: obj.accepts || [], error: obj.error || null, raw: obj };
}

// Pick the Solana mainnet USDC "exact" option.
export function selectSolanaUsdcOption(accepts) {
  return (accepts || []).find((a) => a && a.scheme === "exact" && isSolanaNetwork(a.network) && a.asset === USDC_MINT) || null;
}

export function quoteAmountBaseUnits(option) {
  const v = option?.amount ?? option?.maxAmountRequired;
  if (v == null || !/^\d+$/.test(String(v))) throw new X402Error("quote has no valid amount", "bad_amount");
  return BigInt(v);
}

// ---------- safety checks ----------
export function validateQuote(option, { allowlist, maxUsdcPerRequest }) {
  if (!option) throw new X402Error("gateway offered no Solana mainnet USDC exact payment option", "no_solana_option");
  if (option.asset !== USDC_MINT) throw new X402Error("quote asset is not Solana USDC", "wrong_asset");
  const list = (allowlist || []).map(String);
  if (!list.length) throw new X402Error("no treasury allowlist configured; refusing to pay", "no_allowlist");
  if (!list.includes(String(option.payTo))) {
    throw new X402Error("quote payTo " + option.payTo + " is not on the gateway treasury allowlist", "payto_not_allowlisted", { payTo: option.payTo });
  }
  try { new PublicKey(option.payTo); } catch { throw new X402Error("quote payTo is not a valid Solana address", "bad_payto"); }
  const amount = quoteAmountBaseUnits(option);
  if (amount <= 0n) throw new X402Error("quote amount must be positive", "bad_amount");
  const ceiling = usdcToBaseUnits(maxUsdcPerRequest);
  if (amount > ceiling) {
    throw new X402Error("quote " + baseUnitsToUsdc(amount) + " USDC is above the per-request ceiling of " + maxUsdcPerRequest + " USDC", "over_request_ceiling", { quotedUsdc: baseUnitsToUsdc(amount), maxUsdcPerRequest });
  }
  return amount;
}

// ---------- transaction building ----------
export function buildPaymentTransaction({ owner, option, amount, blockhash, selfPayFees = false, memo = null }) {
  const ownerKey = new PublicKey(owner);
  const mint = new PublicKey(option.asset);
  const source = associatedTokenAddress(ownerKey, mint);
  const destination = associatedTokenAddress(option.payTo, mint);
  const sponsored = !selfPayFees && option.extra && option.extra.feePayer;
  const feePayer = sponsored ? new PublicKey(option.extra.feePayer) : ownerKey;
  if (sponsored && feePayer.equals(ownerKey)) { /* gateway named us; fine */ }
  const memoText = memo ?? (option.extra && option.extra.memo) ?? randomBytes(16).toString("hex");
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 30000 }),
    // Sponsored payments on Dagon allow at most 10,000 microlamports per CU; keep it tiny.
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }),
    transferCheckedInstruction({ source, mint, destination, owner: ownerKey, amount }),
    new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [], data: Buffer.from(memoText, "utf8") }),
  ];
  const msg = new TransactionMessage({ payerKey: feePayer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
  return { tx: new VersionedTransaction(msg), feePayer: feePayer.toBase58(), sponsored: Boolean(sponsored), source: source.toBase58(), destination: destination.toBase58(), memo: memoText };
}

export function encodePaymentHeader({ version, option, resource, transactionBase64 }) {
  const payload = { transaction: transactionBase64 };
  const obj = version === 2
    ? { x402Version: 2, ...(resource ? { resource } : {}), accepted: option, payload }
    : { x402Version: 1, scheme: option.scheme, network: option.network, payload };
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

export function decodePaymentResponse(headers) {
  const h = headers.get("payment-response") || headers.get("x-payment-response");
  return h ? b64json(h) : null;
}

// ---------- persisted state (session keys + compute feed) ----------
export function x402StateDir(dataDir) {
  const d = path.join(dataDir, "x402");
  mkdirSync(d, { recursive: true });
  return d;
}

function readJson(p, fallback) { try { return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : fallback; } catch { return fallback; } }
function writeJsonAtomic(p, v) { const t = p + ".tmp"; writeFileSync(t, JSON.stringify(v, null, 2) + "\n", { mode: 0o600 }); renameSync(t, p); }

export function loadSessionKey(dataDir, gatewayId) {
  const all = readJson(path.join(x402StateDir(dataDir), "session-keys.json"), {});
  return all[gatewayId] || null;
}
export function saveSessionKey(dataDir, gatewayId, key) {
  const p = path.join(x402StateDir(dataDir), "session-keys.json");
  const all = readJson(p, {});
  all[gatewayId] = { key, savedAt: new Date().toISOString() };
  writeJsonAtomic(p, all);
}
export function clearSessionKey(dataDir, gatewayId) {
  const p = path.join(x402StateDir(dataDir), "session-keys.json");
  const all = readJson(p, {});
  delete all[gatewayId];
  writeJsonAtomic(p, all);
}

// Append-only compute spend log for the Mind's Live Work & Compute Feed. Never contains keys.
export function appendComputeLog(dataDir, entry) {
  const p = path.join(x402StateDir(dataDir), "compute-payments.jsonl");
  appendFileSync(p, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}
export function readComputeLog(dataDir, limit = 100) {
  const p = path.join(x402StateDir(dataDir), "compute-payments.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).slice(-limit);
}
export function summarizeComputeLog(dataDir) {
  const p = path.join(x402StateDir(dataDir), "compute-payments.jsonl");
  if (!existsSync(p)) return { totalUsdcSpent: 0, paidCalls: 0, totalCalls: 0, byModel: {}, lastPaymentAt: null };
  const rows = readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  let totalUsdcSpent = 0;
  let paidCalls = 0;
  const byModel = {};
  let lastPaymentAt = null;
  for (const r of rows) {
    if (r.event === "paid") {
      const amt = Number(r.quotedUsdc ?? r.usdc ?? 0);
      totalUsdcSpent += amt;
      paidCalls++;
      const m = r.model || "unknown";
      byModel[m] = Number(((byModel[m] || 0) + amt).toFixed(6));
      if (r.at) lastPaymentAt = r.at;
    }
  }
  return { totalUsdcSpent: Number(totalUsdcSpent.toFixed(6)), paidCalls, totalCalls: rows.length, byModel, lastPaymentAt };
}

// ---------- balances (read-only RPC) ----------
export async function rpcCall(rpcUrl, method, params, fetchImpl = fetch) {
  const r = await fetchImpl(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new X402Error("RPC " + method + " HTTP " + r.status, "rpc_error");
  const j = await r.json();
  if (j.error) throw new X402Error("RPC " + method + ": " + j.error.message, "rpc_error");
  return j.result;
}

// The Mind's live budget: USDC in its token accounts for the USDC mint, plus SOL (lamports).
export async function readWalletBudget({ owner, rpcUrl = DEFAULT_RPC, fetchImpl = fetch }) {
  const [sol, toks] = await Promise.all([
    rpcCall(rpcUrl, "getBalance", [owner, { commitment: "confirmed" }], fetchImpl),
    rpcCall(rpcUrl, "getTokenAccountsByOwner", [owner, { mint: USDC_MINT }, { encoding: "jsonParsed", commitment: "confirmed" }], fetchImpl),
  ]);
  let usdcUnits = 0n;
  for (const a of toks?.value || []) {
    const amt = a?.account?.data?.parsed?.info?.tokenAmount?.amount;
    if (amt) usdcUnits += BigInt(amt);
  }
  const lamports = Number(sol?.value || 0);
  return { owner, usdc: baseUnitsToUsdc(usdcUnits), usdcBaseUnits: usdcUnits.toString(), sol: lamports / 1e9, lamports };
}

async function latestBlockhash(rpcUrl, fetchImpl) {
  const r = await rpcCall(rpcUrl, "getLatestBlockhash", [{ commitment: "confirmed" }], fetchImpl);
  return r.value.blockhash;
}

// ---------- client ----------
/**
 * createX402Client(options)
 *  gateway: GATEWAYS entry or { id, baseUrl, payTo: [...], sessionKeyHeader }
 *  keypair: Solana Keypair of the Mind's wallet (only needed when payments are allowed)
 *  dataDir: where session keys and the compute log live (defaults to DATA_DIR or ./data)
 *  maxUsdcPerRequest: per-request safety ceiling in USDC (default 1.00)
 *  allowPayments: must be true (or X402_ALLOW_PAYMENTS=1) before any payment is signed
 *  treasuryAllowlist: overrides gateway.payTo
 *  getBudget: optional async () => ({ usdc }) to supply the balance (tests / custom RPC)
 */
export function createX402Client(opts = {}) {
  const gateway = opts.gateway || GATEWAYS.blockrun;
  const dataDir = path.resolve(opts.dataDir || process.env.DATA_DIR || process.env.MIND_DATA_DIR || "data");
  const rpcUrl = opts.rpcUrl || process.env.SOLANA_RPC_URL || DEFAULT_RPC;
  const fetchImpl = opts.fetchImpl || fetch;
  const keypair = opts.keypair || null;
  const maxUsdcPerRequest = Number(opts.maxUsdcPerRequest ?? process.env.X402_MAX_USDC_PER_REQUEST ?? 1.0);
  const allowPayments = opts.allowPayments === true || (opts.allowPayments == null && process.env.X402_ALLOW_PAYMENTS === "1");
  const allowlist = opts.treasuryAllowlist || gateway.payTo || [];
  const selfPayFees = Boolean(opts.selfPayFees);
  const owner = keypair ? keypair.publicKey.toBase58() : (opts.owner || null);

  async function budget() {
    if (opts.getBudget) return opts.getBudget();
    if (!owner) return { owner: null, usdc: 0, sol: 0 };
    return readWalletBudget({ owner, rpcUrl, fetchImpl });
  }

  function sessionAuthHeaders() {
    if (!gateway.sessionKeyHeader) return {};
    const s = loadSessionKey(dataDir, gateway.id);
    return s?.key ? { authorization: "Bearer " + s.key } : {};
  }

  async function post(url, body, extraHeaders = {}) {
    return fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...sessionAuthHeaders(), ...extraHeaders },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs || 180000),
    });
  }

  async function readBody(res) {
    const text = await res.text();
    try { return JSON.parse(text); } catch { return { raw: text }; }
  }

  function logPayment(entry) { appendComputeLog(dataDir, { gateway: gateway.id, wallet: owner, ...entry }); }

  async function payAndRetry(url, body, res402, firstBody, model, meta = {}) {
    const pr = parsePaymentRequired({ headers: res402.headers, body: firstBody });
    const option = selectSolanaUsdcOption(pr.accepts);
    const amount = validateQuote(option, { allowlist, maxUsdcPerRequest });
    const quotedUsdc = baseUnitsToUsdc(amount);

    if (!allowPayments) {
      logPayment({ event: "payment_required_dry_run", model, quotedUsdc, payTo: option.payTo, x402Version: pr.version });
      throw new X402Error("payment required (" + quotedUsdc + " USDC) but payments are disabled (dry run)", "payments_disabled", { quotedUsdc, quote: option, x402Version: pr.version });
    }
    if (!keypair) throw new X402Error("no wallet keypair configured for x402 payments", "no_keypair");

    const b = await budget();
    if (BigInt(b.usdcBaseUnits ?? usdcToBaseUnits(b.usdc || 0)) < amount) {
      logPayment({ event: "insufficient_balance", model, quotedUsdc, balanceUsdc: b.usdc });
      throw new X402Error("wallet holds " + b.usdc + " USDC, quote needs " + quotedUsdc + " USDC", "insufficient_balance", { quotedUsdc, balanceUsdc: b.usdc });
    }

    const hinted = option.extra && option.extra.recentBlockhash;
    const blockhash = hinted || await latestBlockhash(rpcUrl, fetchImpl);
    const built = buildPaymentTransaction({ owner: keypair.publicKey, option, amount, blockhash, selfPayFees });
    built.tx.sign([keypair]);
    const txB64 = Buffer.from(built.tx.serialize()).toString("base64");
    const header = encodePaymentHeader({ version: pr.version, option, resource: pr.resource, transactionBase64: txB64 });
    const payHeaders = pr.version === 2 ? { "PAYMENT-SIGNATURE": header, "X-PAYMENT": header } : { "X-PAYMENT": header };

    const res = await post(url, body, payHeaders);
    const out = await readBody(res);

    const newKey = gateway.sessionKeyHeader ? res.headers.get(gateway.sessionKeyHeader) : null;
    if (newKey) saveSessionKey(dataDir, gateway.id, newKey);
    const settle = decodePaymentResponse(res.headers);
    const txSignature = settle?.transaction || res.headers.get("x-dagon-transaction") || null;
    logPayment({
      event: res.ok ? "paid" : "payment_failed",
      model,
      endpoint: meta.endpoint || null,
      purpose: meta.purpose || "inference",
      quotedUsdc,
      usdc: quotedUsdc,
      payTo: option.payTo,
      sponsoredFee: built.sponsored,
      x402Version: pr.version,
      httpStatus: res.status,
      txSignature,
      sessionKeySaved: Boolean(newKey),
    });
    return { res, out, quotedUsdc, txSignature, settlement: settle };
  }

  /**
   * chat({ model, messages, ...rest }) -> OpenAI-style chat completion JSON.
   * Uses a stored prepaid session key first when the gateway supports one.
   */
  async function request({ path: pathSuffix = gateway.chatPath || "/chat/completions", body, model = null, purpose = "inference" } = {}) {
    const url = gateway.baseUrl.replace(/\/$/, "") + pathSuffix;
    const resolvedModel = model || body?.model || null;
    let res = await post(url, body);
    let out = await readBody(res);
    if (res.status !== 402) {
      if (!res.ok) throw new X402Error("gateway HTTP " + res.status + ": " + JSON.stringify(out).slice(0, 300), "gateway_error", { status: res.status });
      logPayment({ event: "served_from_session_credit", model: resolvedModel, endpoint: pathSuffix, purpose, quotedUsdc: 0, usdc: 0 });
      return { body: out, paidUsdc: 0, txSignature: null, settlement: null, gateway: gateway.id };
    }
    // A stored prepaid key that ran dry gets 402 insufficient_credits; paying tops that same key up.
    const paid = await payAndRetry(url, body, res, out, resolvedModel, { endpoint: pathSuffix, purpose });
    if (paid.res.status === 402 && paid.out?.error?.code === "settlement_pending") {
      throw new X402Error("settlement pending; retry later with the same payment", "settlement_pending");
    }
    if (!paid.res.ok) throw new X402Error("gateway HTTP " + paid.res.status + " after payment: " + JSON.stringify(paid.out).slice(0, 300), "paid_request_failed", { status: paid.res.status });
    return { body: paid.out, paidUsdc: paid.quotedUsdc, txSignature: paid.txSignature, settlement: paid.settlement, gateway: gateway.id };
  }

  async function chat(body, { pathSuffix = gateway.chatPath || "/chat/completions", purpose = "chat" } = {}) {
    const r = await request({ path: pathSuffix, body, model: body?.model || null, purpose });
    return r.body;
  }

  return { chat, request, budget, gateway, dataDir, allowPayments, maxUsdcPerRequest, owner };
}

export function keypairFromSecret(secret) {
  // Accepts a base58 secret or a JSON byte array. Never logs the secret.
  const s = String(secret || "").trim();
  return Keypair.fromSecretKey(s.startsWith("[") ? Uint8Array.from(JSON.parse(s)) : bs58.decode(s));
}
