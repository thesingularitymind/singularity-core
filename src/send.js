// Onchain step: inscribe queued records as memo transactions signed by the journal wallet.
// SAFETY: sends only when LIVE=1, DRY_RUN is not "true", --send was passed, JOURNAL_PRIVATE_KEY is set
// AND matches the configured journal wallet, AND the wallet balance covers the fees. Otherwise it only
// plans (and, with --simulate, builds one unsigned tx). It works from the chain it was handed (re-read at the
// start of the run) and skips every memo part that already landed, so a crash halfway never double-posts.
// Memos are sent one at a time, in order, each confirmed before the next; the first error stops the run
// and the next run resumes from what the chain says has landed.
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { buildMemoTx, feeLamports, estimateMemoCU } from "../lib/memo-tx.js";

const HDR = /^SM3 [A-Z]\d+ (\d+)\/(\d+) h:([0-9a-f]{12})/;

export async function sendQueue({ store, cfg, chain, simulateOnly = process.argv.includes("--simulate") }) {
  const live = process.env.LIVE === "1" && process.env.DRY_RUN !== "true" && process.argv.includes("--send");
  const q = store.queue();
  const conn = new Connection(cfg.rpc, { commitment: "confirmed", fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(cfg.networkTimeoutMs) }) });
  // signatures already on chain, by record and part
  const sigByPart = new Map();
  for (const m of chain.memos) { const h = HDR.exec(m.memo); if (h) sigByPart.set(`${h[3]}:${h[1]}/${h[2]}`, m.signature); }
  const todo = [];
  for (const item of q) {
    const total = item.memos.length, h12 = item.hash.slice(0, 12);
    const have = item.memos.map((_, i) => sigByPart.get(`${h12}:${i + 1}/${total}`) || null);
    if (have.every(Boolean)) { item.status = "landed"; item.txs = have; continue; }
    item.memos.forEach((memo, i) => { if (!have[i]) todo.push({ item, memo, i, key: `${h12}:${i + 1}/${total}` }); });
  }
  store.setQueue(q);
  const finalize = () => { // articles become "landed" (with tx links) once every record of theirs has landed
    for (const a of store.articles()) {
      const items = q.filter((x) => x.date === a.date);
      if (items.length && items.every((x) => x.status === "landed") && a.onchain?.status !== "landed") { a.onchain = { ...a.onchain, status: "landed", txs: items.flatMap((x) => x.txs || []) }; store.put(a); }
    }
  };
  finalize();
  const fees = todo.reduce((a, t) => a + feeLamports({ cuLimit: estimateMemoCU(Buffer.byteLength(t.memo)) }), 0);
  const summary = { mode: live ? "LIVE" : "DRY_RUN", memosToSend: todo.length, feeLamports: fees, feeSol: fees / 1e9 };
  if (!todo.length) return { ...summary, note: "nothing pending" };
  if (!live) {
    if (simulateOnly) {
      const { blockhash } = await conn.getLatestBlockhash();
      const t = todo[0]; const tx = buildMemoTx({ payer: cfg.journalWallet, memo: t.memo, blockhash, cuLimit: estimateMemoCU(Buffer.byteLength(t.memo)) });
      summary.firstTxBytes = tx.serialize().length;
    }
    return { ...summary, note: "dry run: nothing signed or sent" };
  }
  const sk = process.env.JOURNAL_PRIVATE_KEY; if (!sk) return { ...summary, blocked: "JOURNAL_PRIVATE_KEY missing" };
  let kp; try { kp = Keypair.fromSecretKey(sk.trim().startsWith("[") ? Uint8Array.from(JSON.parse(sk)) : bs58.decode(sk.trim())); } catch { return { ...summary, blocked: "JOURNAL_PRIVATE_KEY is not a valid key" }; }
  if (kp.publicKey.toBase58() !== cfg.journalWallet) return { ...summary, blocked: "JOURNAL_PRIVATE_KEY does not match the journal wallet" };
  const bal = await conn.getBalance(new PublicKey(cfg.journalWallet));
  if (bal < fees + 900000) return { ...summary, blocked: `journal wallet balance ${bal / 1e9} SOL is below fees + rent buffer` };
  const sent = [];
  for (const t of todo) {
    try {
      if (process.env.INJECT_SEND_FAIL_AFTER && sent.length >= Number(process.env.INJECT_SEND_FAIL_AFTER)) throw new Error("INJECTED FAILURE: connection lost mid-sequence");
      // If the compute estimate is too tight the preflight fails with "exceeded CUs"; nothing is charged for that,
      // so retry the same memo with more headroom (x1.5, then x2.2, max 1.4M units). Any other error stops the run.
      let sig = null, last = null;
      for (const mult of [1, 1.5, 2.2]) {
        const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
        const cu = Math.min(1400000, Math.ceil(estimateMemoCU(Buffer.byteLength(t.memo)) * mult));
        const tx = buildMemoTx({ payer: cfg.journalWallet, memo: t.memo, blockhash, cuLimit: cu });
        tx.sign([kp]);
        try {
          sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
          const c = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
          if (c.value.err) throw new Error("tx failed: " + JSON.stringify(c.value.err));
          break;
        } catch (e) { last = e; sig = null; if (!/exceeded CUs|computational budget exceeded|ComputationalBudgetExceeded/i.test(String(e.message) + String(e.transactionLogs || ""))) throw e; }
      }
      if (!sig) throw last;
      sent.push(sig); (t.item.txs ||= [])[t.i] = sig;
      if (t.item.memos.every((_, i) => t.item.txs[i])) t.item.status = "landed";
      store.setQueue(q);
    } catch (e) { store.setQueue(q); finalize(); return { ...summary, sent: sent.length, stopped: String(e.message || e).slice(0, 200) }; } // stop cleanly; next run resumes
  }
  finalize();
  return { ...summary, sent: sent.length };
}
