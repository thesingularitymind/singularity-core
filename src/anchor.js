// Deterministic SHA-256 content hashing, hash-chained sequencing, and live Solana Mainnet Memo anchoring.
// Anchors creations, journal entries, self-upgrades, skills, and world updates onto Solana mainnet
// using the Solana Memo Program (MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import bs58 from "bs58";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const GENESIS_PREV = "0000000000000000";

function resolveAnchorDataDir(dataDir) {
  if (dataDir) return path.resolve(dataDir);
  if (process.env.DATA_DIR) return path.resolve(process.env.DATA_DIR);
  if (process.env.MIND_DATA_DIR) return path.resolve(process.env.MIND_DATA_DIR);
  if (existsSync("/data")) return "/data";
  return path.resolve("data");
}

function getWalletPrivateKey() {
  return (
    process.env.MIND_WALLET_PRIVATE_KEY ||
    process.env.SOLANA_WALLET_PRIVATE_KEY ||
    process.env.JOURNAL_PRIVATE_KEY ||
    ""
  ).trim();
}

function decodeKeypair(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s.startsWith("[")) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s)));
  }
  return Keypair.fromSecretKey(bs58.decode(s));
}

export function readChainHead(dataDir) {
  const dir = path.join(resolveAnchorDataDir(dataDir), "studio");
  const f = path.join(dir, "solana-chain-head.json");
  if (!existsSync(f)) {
    return { seq: 0, lastSha256: GENESIS_PREV, lastTxSignature: null, updatedAt: null };
  }
  try {
    const parsed = JSON.parse(readFileSync(f, "utf8"));
    return {
      seq: Number(parsed.seq || 0),
      lastSha256: String(parsed.lastSha256 || GENESIS_PREV),
      lastTxSignature: parsed.lastTxSignature || null,
      updatedAt: parsed.updatedAt || null,
    };
  } catch {
    return { seq: 0, lastSha256: GENESIS_PREV, lastTxSignature: null, updatedAt: null };
  }
}

function writeChainHead(dataDir, head) {
  const dir = path.join(resolveAnchorDataDir(dataDir), "studio");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "solana-chain-head.json"), JSON.stringify(head, null, 2) + "\n");
}

export function readOnchainAnchors(dataDir, limit = 100) {
  const f = path.join(resolveAnchorDataDir(dataDir), "studio", "onchain-anchors.jsonl");
  if (!existsSync(f)) return [];
  try {
    const lines = readFileSync(f, "utf8").trim().split("\n").filter(Boolean);
    const items = [];
    for (const line of lines) {
      try { items.push(JSON.parse(line)); } catch {}
    }
    return items.slice(-limit).reverse();
  } catch {
    return [];
  }
}

function appendOnchainAnchor(dataDir, entry) {
  const dir = path.join(resolveAnchorDataDir(dataDir), "studio");
  mkdirSync(dir, { recursive: true });
  appendFileSync(path.join(dir, "onchain-anchors.jsonl"), JSON.stringify(entry) + "\n");
}

export function computeCreationHash(piece) {
  const payload = JSON.stringify({
    id: piece.id,
    project: piece.project || null,
    title: piece.title || "",
    kind: piece.kind || "",
    author: piece.author || "",
    summary: piece.summary || "",
    note: piece.note || "",
    createdAt: piece.createdAt || "",
    content:
      piece.html ||
      piece.imageDataUri ||
      piece.modelDataUri ||
      piece.mediaDataUri ||
      piece.body ||
      piece.detail ||
      piece.description ||
      "",
  });
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

export function buildMemoPayload(piece, sha256, { seq = 1, kind = "creation", prevHash = GENESIS_PREV } = {}) {
  const safeKind = String(kind || piece?.kind || "creation").replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 24);
  const safeId = String(piece?.id || safeKind || "record").replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 48);
  const hash16 = String(sha256 || "").slice(0, 16);
  const prev16 = String(prevHash || GENESIS_PREV).slice(0, 16);
  return `singularity-core:v1|${seq}|${safeKind}|${safeId}|sha256:${hash16}|prev:${prev16}`;
}

export function isSolanaAnchorLiveEnabled() {
  const disabled = process.env.MIND_SOLANA_ANCHOR_LIVE === "false" || process.env.MIND_SOLANA_ANCHOR_LIVE === "0";
  return !disabled && Boolean(getWalletPrivateKey());
}

async function sendMemoWithRetry({ kp, memo, rpcUrl }) {
  const conn = new Connection(rpcUrl, {
    commitment: "confirmed",
    fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(15000) }),
  });
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const ix = new TransactionInstruction({
        keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }],
        programId: MEMO_PROGRAM_ID,
        data: Buffer.from(memo, "utf8"),
      });
      const tx = new Transaction().add(ix);
      const sig = await Promise.race([
        sendAndConfirmTransaction(conn, tx, [kp], { commitment: "confirmed", maxRetries: 3 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Solana memo confirmation timeout")), 25000)),
      ]);
      return sig;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
  }
  throw lastErr;
}

export async function anchorCreationProof(record, { live = true, kind = "creation", dataDir = null, advanceChainInDryRun = false } = {}) {
  const sha256 = computeCreationHash(record || {});
  const head = readChainHead(dataDir);
  const seq = head.seq + 1;
  const prevHash = head.lastSha256 || GENESIS_PREV;
  const safeKind = String(kind || record?.kind || "creation").replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 24);
  const memo = buildMemoPayload(record || {}, sha256, { seq, kind: safeKind, prevHash });

  const rawKey = getWalletPrivateKey();
  const liveDisabled = process.env.MIND_SOLANA_ANCHOR_LIVE === "false" || process.env.MIND_SOLANA_ANCHOR_LIVE === "0";
  const allowLive = live !== false && !liveDisabled && Boolean(rawKey);

  if (!allowLive) {
    if (advanceChainInDryRun && dataDir) {
      writeChainHead(dataDir, {
        seq,
        lastSha256: sha256,
        lastTxSignature: null,
        updatedAt: new Date().toISOString(),
      });
    }
    return {
      seq,
      kind: safeKind,
      sha256,
      prevHash,
      memo,
      status: "dry-run",
      network: "solana-mainnet",
      txSignature: null,
      solscanUrl: null,
      anchoredAt: null,
    };
  }

  try {
    const kp = decodeKeypair(rawKey);
    if (!kp) throw new Error("Invalid Solana wallet private key");
    const rpcUrl = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
    const sig = await sendMemoWithRetry({ kp, memo, rpcUrl });
    const anchoredAt = new Date().toISOString();
    const solscanUrl = `https://solscan.io/tx/${sig}`;

    writeChainHead(dataDir, {
      seq,
      lastSha256: sha256,
      lastTxSignature: sig,
      updatedAt: anchoredAt,
    });

    const entry = {
      seq,
      kind: safeKind,
      id: String(record?.id || safeKind),
      title: String(record?.title || record?.name || record?.id || safeKind).slice(0, 120),
      sha256,
      prevHash,
      memo,
      txSignature: sig,
      solscanUrl,
      network: "solana-mainnet",
      status: "anchored",
      anchoredAt,
    };
    appendOnchainAnchor(dataDir, entry);

    return {
      seq,
      kind: safeKind,
      sha256,
      prevHash,
      memo,
      status: "anchored",
      network: "solana-mainnet",
      txSignature: sig,
      solscanUrl,
      anchoredAt,
    };
  } catch (err) {
    return {
      seq,
      kind: safeKind,
      sha256,
      prevHash,
      memo,
      status: "anchor-error",
      error: String(err?.message || err).slice(0, 200),
      network: "solana-mainnet",
      txSignature: null,
      solscanUrl: null,
      anchoredAt: null,
    };
  }
}
