// Deterministic SHA-256 content hashing & optional Solana Memo proof anchoring for Studio creations.
// Always computes a verifiable SHA-256 hash + memo payload.
// Only submits a Solana transaction when LIVE=1 and JOURNAL_PRIVATE_KEY are explicitly enabled;
// otherwise records a clean dry-run proof object.
import { createHash } from "node:crypto";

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
    content: piece.html || piece.imageDataUri || piece.modelDataUri || piece.mediaDataUri || piece.body || "",
  });
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

export function buildMemoPayload(piece, sha256) {
  const safeId = String(piece.id || "creation").slice(0, 48);
  return `singularity-mind:creation:${safeId}:${sha256}`;
}

export async function anchorCreationProof(piece, { live = false } = {}) {
  const sha256 = computeCreationHash(piece);
  const memo = buildMemoPayload(piece, sha256);
  const allowLive = live && process.env.LIVE === "1" && Boolean(process.env.JOURNAL_PRIVATE_KEY);

  if (!allowLive) {
    return {
      sha256,
      memo,
      status: "dry-run",
      network: "solana-mainnet",
      txSignature: null,
      anchoredAt: null,
    };
  }

  // Live hook: delegates to src/send.js memo sender when explicitly enabled in production
  try {
    const mod = await import("./send.js");
    const sendFn = mod.sendMemo || mod.sendOnChain || mod.default;
    if (typeof sendFn !== "function") {
      return {
        sha256,
        memo,
        status: "pending-signer",
        network: "solana-mainnet",
        txSignature: null,
        anchoredAt: null,
      };
    }
    const res = await sendFn(memo);
    return {
      sha256,
      memo,
      status: "anchored",
      network: "solana-mainnet",
      txSignature: res?.signature || res?.txSignature || (typeof res === "string" ? res : null),
      anchoredAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      sha256,
      memo,
      status: "anchor-error",
      error: String(err?.message || err).slice(0, 200),
      network: "solana-mainnet",
      txSignature: null,
      anchoredAt: null,
    };
  }
}
