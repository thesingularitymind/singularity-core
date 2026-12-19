// Build SPL Memo transactions (v0) for the journal wallet. Works in Node and (bundled) in the browser.
// No keys here. Nothing in this module signs or sends.
import { PublicKey, TransactionMessage, VersionedTransaction, TransactionInstruction, ComputeBudgetProgram } from "@solana/web3.js";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const BASE_FEE_LAMPORTS = 5000;            // per signature
export const DEFAULT_MICROLAMPORTS_PER_CU = 20000; // priority fee price (0.02 lamports per CU)
export const TX_PACKET_LIMIT = 1232;
// Measured on mainnet (simulateTransaction, Dec 3 2026): memo program ~ 41k CU at 100 B, ~276k CU at 1000 B.
export const estimateMemoCU = (bytes) => Math.ceil((30000 + 270 * bytes) * 1.15) + 1000;

export function buildMemoTx({ payer, memo, blockhash, cuLimit = null, microLamports = DEFAULT_MICROLAMPORTS_PER_CU }) {
  const payerKey = new PublicKey(payer);
  const data = new TextEncoder().encode(memo);
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit || estimateMemoCU(data.length) }),
    ...(microLamports > 0 ? [ComputeBudgetProgram.setComputeUnitPrice({ microLamports })] : []),
    new TransactionInstruction({ keys: [{ pubkey: payerKey, isSigner: true, isWritable: true }], programId: MEMO_PROGRAM_ID, data }),
  ];
  const msg = new TransactionMessage({ payerKey, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
  return new VersionedTransaction(msg);
}

export function feeLamports({ cuLimit, microLamports = DEFAULT_MICROLAMPORTS_PER_CU }) {
  return BASE_FEE_LAMPORTS + Math.ceil((cuLimit * microLamports) / 1e6);
}

// Read-only simulation. sigVerify:false lets an UNSIGNED tx be simulated; replaceRecentBlockhash avoids expiry.
export async function simulate(conn, tx) {
  const r = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "processed" });
  return { ok: !r.value.err, err: r.value.err || null, units: r.value.unitsConsumed ?? null, logs: (r.value.logs || []).slice(-4) };
}

// Decode the memo text back out of a built tx (used by the signer to show exactly what will be signed).
export function memoFromTx(tx) {
  const keys = tx.message.staticAccountKeys;
  for (const ix of tx.message.compiledInstructions) if (keys[ix.programIdIndex].equals(MEMO_PROGRAM_ID)) return new TextDecoder().decode(ix.data);
  return null;
}
