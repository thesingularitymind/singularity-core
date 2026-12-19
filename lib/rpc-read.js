// Read the journal wallet's SM3 memos over plain JSON-RPC (fetch only; Node + browser).
// SECURITY: anyone can put a memo in a tx that merely mentions the journal address, so a memo
// only counts if the journal wallet SIGNED that transaction (fee payer / signer check below).
async function rpcCall(rpc, method, params, fetchImpl = fetch) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await fetchImpl(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20000) });
    if (r.status === 429) { await new Promise((res) => setTimeout(res, 1500 * (attempt + 1))); continue; }
    const j = await r.json();
    if (j.error) throw new Error(`${method}: ${j.error.message}`);
    return j.result;
  }
  throw new Error(`${method}: rate limited`);
}

export async function readJournalMemos(rpc, journal, { maxSigs = 5000, concurrency = 2, onProgress = () => {}, fetchImpl = fetch, cache = null } = {}) {
  const sigs = []; let before;
  while (sigs.length < maxSigs) {
    const page = await rpcCall(rpc, "getSignaturesForAddress", [journal, { limit: 1000, commitment: "confirmed", ...(before ? { before } : {}) }], fetchImpl);
    if (!page.length) break;
    sigs.push(...page); before = page.at(-1).signature;
    if (page.length < 1000) break;
  }
  const candidates = sigs.filter((s) => !s.err && s.memo && /\bSM3 [GDMAFWQI]\d+ /.test(s.memo)).reverse();
  const out = []; let done = 0;
  const queue = [...candidates];
  async function worker() {
    while (queue.length) {
      const s = queue.shift();
      const hit = cache?.get(s.signature); // confirmed signed memo txs never change, so a cache hit is safe
      if (hit) { out.push(...hit); done++; continue; }
      const tx = await rpcCall(rpc, "getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }], fetchImpl);
      done++; onProgress(done, candidates.length);
      if (!tx) continue;
      const mine = [];
      const keys = tx.transaction.message.accountKeys;
      const signer = keys.find((k) => k.signer)?.pubkey;
      if (signer !== journal || !keys[0] || keys[0].pubkey !== journal) continue; // must be signed + paid by journal
      for (const ix of tx.transaction.message.instructions) {
        if ((ix.program === "spl-memo" || ix.programId === "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr") && typeof ix.parsed === "string")
          mine.push({ memo: ix.parsed, signature: s.signature, slot: tx.slot, blockTime: tx.blockTime, signer });
      }
      out.push(...mine); cache?.set(s.signature, mine);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return out.sort((a, b) => a.slot - b.slot);
}
