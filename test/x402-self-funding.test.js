// Tests for the self-funding modules. Everything is mocked: no network calls, no real keys, no on-chain transactions.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair, VersionedTransaction, PublicKey } from "@solana/web3.js";
import {
  GATEWAYS, USDC_MINT, createX402Client, parsePaymentRequired, selectSolanaUsdcOption, associatedTokenAddress,
  decodeTransferChecked, loadSessionKey, readComputeLog, readWalletBudget, X402Error,
} from "../src/x402-client.js";
import { selectModel, modelCatalog, availableModels, MODEL_REGISTRY } from "../src/model-router.js";
import { runBridge, planSplit, BRIDGE_DEFAULTS } from "../src/fee-to-mind-bridge.js";

const tmp = mkdtempSync(path.join(os.tmpdir(), "x402-test-"));
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));
const BLOCKHASH = "3mNgZftXiNb4ZoJwsDyQrWrA56yjMhMPeB19G4fwetwR";

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

// Mock Dagon-style gateway: v1 body + v2 PAYMENT-REQUIRED header, returns x-dagon-key after payment.
function mockDagon({ payTo = GATEWAYS.dagon.payTo[0], amount = "500000", sessionKey = "gk_test_session_123" } = {}) {
  const calls = [];
  const rpcCalls = [];
  const acceptsV1 = [{ scheme: "exact", network: "solana", maxAmountRequired: amount, resource: GATEWAYS.dagon.baseUrl + "/chat/completions", mimeType: "application/json",
    payTo, maxTimeoutSeconds: 60, asset: USDC_MINT, extra: { feePayer: "4UZVmNWoetLmDeQnfFFCYrFuN7epN6WgchiDxJ6VVA52" } }];
  const fetchImpl = async (url, init = {}) => {
    const headers = init.headers || {};
    if (!String(url).includes("mainnet")) calls.push({ url, headers });
    if (String(url).includes("mainnet")) { // RPC mock: blockhash only
      rpcCalls.push(url);
      const req = JSON.parse(init.body);
      if (req.method === "getLatestBlockhash") return jsonResponse(200, { result: { value: { blockhash: BLOCKHASH } } });
      throw new Error("unexpected rpc " + req.method);
    }
    const paid = headers["X-PAYMENT"] || headers["PAYMENT-SIGNATURE"];
    const auth = headers.authorization;
    if (auth === "Bearer " + sessionKey) return jsonResponse(200, { choices: [{ message: { content: "second answer" } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
    if (!paid) {
      const v2 = { x402Version: 2, accepts: [{ ...acceptsV1[0], network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount, maxAmountRequired: undefined }] };
      return jsonResponse(402, { x402Version: 1, accepts: acceptsV1, error: { code: "payment_required" } }, { "payment-required": Buffer.from(JSON.stringify(v2)).toString("base64") });
    }
    return jsonResponse(200, { choices: [{ message: { content: "first answer" } }] },
      { "x-dagon-key": sessionKey, "x-dagon-transaction": "5MockSignature111", "payment-response": Buffer.from(JSON.stringify({ success: true, transaction: "5MockSignature111" })).toString("base64") });
  };
  return { fetchImpl, calls, rpcCalls };
}

test("x402: full 402 -> TransferChecked signing -> retry -> session key persisted and reused", async () => {
  const dir = mkdtempSync(path.join(tmp, "a-"));
  const kp = Keypair.generate();
  const { fetchImpl, calls, rpcCalls } = mockDagon();
  const client = createX402Client({ gateway: GATEWAYS.dagon, keypair: kp, dataDir: dir, fetchImpl, allowPayments: true, maxUsdcPerRequest: 1,
    getBudget: async () => ({ usdc: 10, usdcBaseUnits: "10000000", sol: 0 }) });

  const first = await client.chat({ model: "kimi-k3.1-pro", messages: [{ role: "user", content: "hi" }] });
  assert.equal(first.choices[0].message.content, "first answer");
  assert.equal(calls.length, 2);
  assert.equal(rpcCalls.length, 1, "fetches a blockhash because Dagon gives no hint");
  const retry = calls[1].headers;
  assert.ok(retry["PAYMENT-SIGNATURE"], "v2 retry sends PAYMENT-SIGNATURE");

  // Decode the payment header and the partially signed transaction.
  const payload = JSON.parse(Buffer.from(retry["PAYMENT-SIGNATURE"], "base64").toString("utf8"));
  assert.equal(payload.x402Version, 2);
  assert.equal(payload.accepted.payTo, GATEWAYS.dagon.payTo[0]);
  const tx = VersionedTransaction.deserialize(Buffer.from(payload.payload.transaction, "base64"));
  const keys = tx.message.staticAccountKeys;
  assert.equal(keys[0].toBase58(), "4UZVmNWoetLmDeQnfFFCYrFuN7epN6WgchiDxJ6VVA52", "sponsored fee payer is the tx payer");
  const tokenIx = tx.message.compiledInstructions.map((ix) => ({ programId: keys[ix.programIdIndex], data: ix.data, accounts: ix.accountKeyIndexes.map((i) => keys[i]) }))
    .map((ix) => ({ ...ix, decoded: decodeTransferChecked(ix) })).find((ix) => ix.decoded);
  assert.ok(tokenIx, "has TransferChecked");
  assert.equal(tokenIx.decoded.amount, 500000n);
  assert.equal(tokenIx.decoded.decimals, 6);
  assert.equal(tokenIx.accounts[0].toBase58(), associatedTokenAddress(kp.publicKey).toBase58());
  assert.equal(tokenIx.accounts[2].toBase58(), "E6dUxbCSJ3ygHSuT5DrjLDJediPzHiKQy2nJHb115nfg", "destination is Dagon treasury USDC account");
  assert.equal(tokenIx.accounts[3].toBase58(), kp.publicKey.toBase58());
  // Owner signature present, fee payer signature slot left empty for the gateway.
  const ownerIdx = keys.findIndex((k) => k.equals(kp.publicKey));
  assert.ok(tx.signatures[ownerIdx].some((b) => b !== 0), "owner signed");
  assert.ok(tx.signatures[0].every((b) => b === 0), "fee payer signature left for sponsor");

  assert.equal(loadSessionKey(dir, "dagon").key, "gk_test_session_123");

  const second = await client.chat({ model: "kimi-k3.1-pro", messages: [{ role: "user", content: "again" }] });
  assert.equal(second.choices[0].message.content, "second answer");
  assert.equal(calls.length, 3, "second request served from session credit with no new payment");
  assert.equal(calls[2].headers.authorization, "Bearer gk_test_session_123");

  const log = readComputeLog(dir);
  assert.ok(log.some((e) => e.event === "paid" && e.quotedUsdc === 0.5 && e.txSignature === "5MockSignature111" && e.gateway === "dagon"));
  assert.ok(log.some((e) => e.event === "served_from_session_credit"));
  assert.ok(!JSON.stringify(log).includes("gk_test_session_123"), "session key never written to the feed log");
});

test("x402: v1 body-only challenge is paid with X-PAYMENT (BlockRun style)", async () => {
  const dir = mkdtempSync(path.join(tmp, "v1-"));
  const kp = Keypair.generate();
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(init.headers);
    if (init.headers["X-PAYMENT"]) return jsonResponse(200, { choices: [{ message: { content: "ok" } }] });
    return jsonResponse(402, { x402Version: 1, accepts: [{ scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: "2000", payTo: GATEWAYS.blockrun.payTo[0], asset: USDC_MINT,
      extra: { feePayer: "2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4", recentBlockhash: BLOCKHASH } }] });
  };
  const client = createX402Client({ gateway: GATEWAYS.blockrun, keypair: kp, dataDir: dir, fetchImpl, allowPayments: true, getBudget: async () => ({ usdc: 1, usdcBaseUnits: "1000000" }) });
  const out = await client.chat({ model: "xai/grok-4.7", messages: [] });
  assert.equal(out.choices[0].message.content, "ok");
  const p = JSON.parse(Buffer.from(seen[1]["X-PAYMENT"], "base64").toString("utf8"));
  assert.equal(p.x402Version, 1);
  assert.equal(p.network, "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp");
  assert.equal(readComputeLog(dir).find((e) => e.event === "paid").quotedUsdc, 0.002);
});

test("x402: payments disabled by default (dry run) never signs", async () => {
  const dir = mkdtempSync(path.join(tmp, "dry-"));
  const { fetchImpl, calls } = mockDagon();
  const client = createX402Client({ gateway: GATEWAYS.dagon, keypair: Keypair.generate(), dataDir: dir, fetchImpl });
  await assert.rejects(client.chat({ model: "kimi-k3.1-pro", messages: [] }), (e) => e instanceof X402Error && e.code === "payments_disabled");
  assert.equal(calls.length, 1);
  assert.equal(loadSessionKey(dir, "dagon"), null);
});

test("x402: treasury allowlist rejects a rogue payTo", async () => {
  const dir = mkdtempSync(path.join(tmp, "rogue-"));
  const rogue = Keypair.generate().publicKey.toBase58();
  const { fetchImpl, calls } = mockDagon({ payTo: rogue });
  const client = createX402Client({ gateway: GATEWAYS.dagon, keypair: Keypair.generate(), dataDir: dir, fetchImpl, allowPayments: true, getBudget: async () => ({ usdc: 10, usdcBaseUnits: "10000000" }) });
  await assert.rejects(client.chat({ model: "kimi-k3.1-pro", messages: [] }), (e) => e.code === "payto_not_allowlisted" && e.payTo === rogue);
  assert.equal(calls.length, 1, "no retry with a payment");
});

test("x402: per-request ceiling rejects an oversized quote", async () => {
  const dir = mkdtempSync(path.join(tmp, "ceil-"));
  const { fetchImpl, calls } = mockDagon({ amount: "2500000" }); // $2.50
  const client = createX402Client({ gateway: GATEWAYS.dagon, keypair: Keypair.generate(), dataDir: dir, fetchImpl, allowPayments: true, maxUsdcPerRequest: 1,
    getBudget: async () => ({ usdc: 10, usdcBaseUnits: "10000000" }) });
  await assert.rejects(client.chat({ model: "kimi-k3.1-pro", messages: [] }), (e) => e.code === "over_request_ceiling");
  assert.equal(calls.length, 1);
});

test("x402: refuses to pay more than the on-chain USDC balance", async () => {
  const dir = mkdtempSync(path.join(tmp, "bal-"));
  const { fetchImpl } = mockDagon();
  const client = createX402Client({ gateway: GATEWAYS.dagon, keypair: Keypair.generate(), dataDir: dir, fetchImpl, allowPayments: true, getBudget: async () => ({ usdc: 0.2, usdcBaseUnits: "200000" }) });
  await assert.rejects(client.chat({ model: "kimi-k3.1-pro", messages: [] }), (e) => e.code === "insufficient_balance");
});

test("x402: readWalletBudget reads USDC token accounts and SOL via RPC", async () => {
  const owner = Keypair.generate().publicKey.toBase58();
  const fetchImpl = async (_url, init) => {
    const req = JSON.parse(init.body);
    if (req.method === "getBalance") return jsonResponse(200, { result: { value: 12345678 } });
    if (req.method === "getTokenAccountsByOwner") {
      assert.equal(req.params[1].mint, USDC_MINT);
      return jsonResponse(200, { result: { value: [{ account: { data: { parsed: { info: { tokenAmount: { amount: "4250000" } } } } } }] } });
    }
    throw new Error("unexpected");
  };
  const b = await readWalletBudget({ owner, fetchImpl });
  assert.equal(b.usdc, 4.25);
  assert.equal(b.sol, 0.012345678);
});

test("x402: parser prefers v2 header and selects the Solana USDC option", () => {
  const v2 = { x402Version: 2, accepts: [
    { scheme: "exact", network: "eip155:8453", amount: "1", asset: "0xabc", payTo: "0x1" },
    { scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: "1000", asset: USDC_MINT, payTo: GATEWAYS.blockrun.payTo[0] }] };
  const pr = parsePaymentRequired({ headers: new Headers({ "payment-required": Buffer.from(JSON.stringify(v2)).toString("base64") }), body: null });
  assert.equal(pr.version, 2);
  assert.equal(selectSolanaUsdcOption(pr.accepts).amount, "1000");
  assert.equal(new PublicKey(associatedTokenAddress(GATEWAYS.dagon.payTo[0])).toBase58(), "E6dUxbCSJ3ygHSuT5DrjLDJediPzHiKQy2nJHb115nfg");
});

// ---------- model router ----------
test("router: explicit Mind choice is honored, including provider-prefixed ids", () => {
  const a = selectModel({ explicitModel: "xai/grok-4.7", usdcBalance: 10 });
  assert.equal(a.model.id, "xai/grok-4.7");
  assert.equal(a.provider, "blockrun");
  const b = selectModel({ explicitModel: "blockrun:anthropic/claude-sonnet-5.5" });
  assert.equal(b.model.vendor, "Anthropic");
  const c = selectModel({ explicitModel: "made-up-model" });
  assert.equal(c.model, null);
});

test("router: tasks, vision, tools, and budget preference", () => {
  const code = selectModel({ task: "coding", needsTools: true, usdcBalance: 20 });
  assert.ok(code.model.capabilities.includes("coding") && code.model.tools);
  const vis = selectModel({ task: "inspect", needsVision: true, usdcBalance: 20 });
  assert.equal(vis.model.vision, true);
  const cheap = selectModel({ task: "coding", needsTools: true, preferBudget: true, usdcBalance: 20 });
  const strong = selectModel({ task: "coding", needsTools: true, usdcBalance: 20 });
  assert.ok(cheap.estimatedCallUsd <= strong.estimatedCallUsd);
  const img = selectModel({ task: "image", usdcBalance: 20 });
  assert.equal(img.model.kind, "image");
  const vid = selectModel({ task: "video", usdcBalance: 20 });
  assert.equal(vid.model.kind, "video");
  const badVision = selectModel({ explicitModel: "blockrun:qwen/qwen3.7-flash", needsVision: true });
  assert.equal(badVision.model, null);
});

test("router: low USDC balance avoids gateways whose minimum payment exceeds the balance", () => {
  const low = selectModel({ task: "fast", preferBudget: true, usdcBalance: 0.1 });
  assert.ok(low.model, "something affordable exists");
  assert.equal(low.provider, "blockrun", "Dagon's $0.50 minimum payment cannot be met with 0.1 USDC");
  const none = selectModel({ task: "coding", usdcBalance: 0.0001 });
  assert.equal(none.model, null);
});

test("router: hybrid mode adds xAI only when a key is available; catalog lists prices and balance", () => {
  assert.ok(!availableModels({ mode: "x402", xaiAvailable: true }).some((m) => m.provider === "xai"));
  assert.ok(availableModels({ mode: "hybrid", xaiAvailable: true }).some((m) => m.provider === "xai"));
  assert.ok(!availableModels({ mode: "hybrid", xaiAvailable: false }).some((m) => m.provider === "xai"));
  const cat = modelCatalog({ usdcBalance: 12.5, solBalance: 0.01, mode: "x402", xaiAvailable: false });
  assert.equal(cat.budget.usdcBalance, 12.5);
  assert.ok(cat.models.length >= 20);
  assert.ok(cat.models.every((m) => m.pricing && typeof m.estimatedCallUsd === "number"));
  assert.ok(MODEL_REGISTRY.some((m) => m.vendor === "xAI" && m.provider === "blockrun"));
});

// ---------- fee bridge ----------
const MIND = Keypair.generate().publicKey.toBase58();
const FEE = Keypair.generate().publicKey.toBase58();
function mockJupiter({ out = "14788570", min = "14640685", impact = "0.0002" } = {}) {
  const urls = [];
  const fetchImpl = async (url, init = {}) => {
    urls.push({ url: String(url), method: init.method || "GET" });
    if (String(url).includes("/swap/v1/quote")) {
      const u = new URL(url);
      assert.equal(u.searchParams.get("outputMint"), USDC_MINT);
      return jsonResponse(200, { inputMint: "So11111111111111111111111111111111111111112", outputMint: USDC_MINT, inAmount: u.searchParams.get("amount"), outAmount: out,
        otherAmountThreshold: min, slippageBps: Number(u.searchParams.get("slippageBps")), priceImpactPct: impact, routePlan: [{ swapInfo: { label: "MockPool" } }] });
    }
    if (String(url).includes("/swap/v1/swap")) return jsonResponse(200, { swapTransaction: "AAAA" });
    throw new Error("unexpected url " + url);
  };
  return { fetchImpl, urls };
}

test("bridge: dry-run plan with live-style quote, split, reserve, and USDC transfer preview", async () => {
  const { fetchImpl, urls } = mockJupiter();
  const out = await runBridge({ claimedSol: 0.5, mindWallet: MIND, feeWallet: FEE, config: { splitPct: 50 }, fetchImpl, env: {} });
  assert.equal(out.mode, "dry-run");
  assert.equal(out.broadcast, false);
  assert.equal(out.status, "planned");
  assert.equal(out.plan.routeSol, 0.245); // (0.5 - 0.01 reserve) * 50%
  assert.equal(out.quote.expectedUsdc, 14.78857);
  assert.equal(out.transferPreview.destination, associatedTokenAddress(MIND).toBase58());
  assert.equal(urls.length, 1, "only a quote is fetched in dry run");
});

test("bridge: guardrails (threshold, slippage cap, price impact, dust, bad wallet)", async () => {
  const { fetchImpl } = mockJupiter();
  const skip = await runBridge({ claimedSol: 0.01, mindWallet: MIND, fetchImpl, env: {} });
  assert.equal(skip.status, "skipped");
  await assert.rejects(runBridge({ claimedSol: 1, mindWallet: MIND, config: { slippageBps: 500 }, fetchImpl, env: {} }), (e) => e.code === "slippage_too_high");
  await assert.rejects(runBridge({ claimedSol: 1, mindWallet: MIND, fetchImpl: mockJupiter({ impact: "0.05" }).fetchImpl, env: {} }), (e) => e.code === "price_impact_too_high");
  await assert.rejects(runBridge({ claimedSol: 0.06, mindWallet: MIND, config: { splitPct: 10 }, fetchImpl: mockJupiter({ out: "100000", min: "90000" }).fetchImpl, env: {} }), (e) => e.code === "dust_swap");
  await assert.rejects(runBridge({ claimedSol: 1, mindWallet: "not-an-address", fetchImpl, env: {} }), (e) => e.code === "bad_mind_wallet");
  assert.throws(() => planSplit({ claimedSol: 1, config: { splitPct: 150 } }), (e) => e.code === "bad_split");
  assert.equal(BRIDGE_DEFAULTS.maxSlippageBps, 100);
});

test("bridge: --live refuses without FEE_BRIDGE_LIVE=1, and even live mode never signs or broadcasts", async () => {
  const { fetchImpl, urls } = mockJupiter();
  await assert.rejects(runBridge({ claimedSol: 1, mindWallet: MIND, feeWallet: FEE, live: true, fetchImpl, env: {} }), (e) => e.code === "live_not_allowed");
  const out = await runBridge({ claimedSol: 1, mindWallet: MIND, feeWallet: FEE, live: true, fetchImpl, env: { FEE_BRIDGE_LIVE: "1" } });
  assert.equal(out.mode, "live-unsigned");
  assert.equal(out.signed, false);
  assert.equal(out.broadcast, false);
  assert.equal(out.unsignedSwap.present, true);
  assert.ok(urls.some((u) => u.url.includes("/swap")));
});
