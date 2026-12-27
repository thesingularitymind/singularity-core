// Tests for Phase 2 (safe storage, housekeeping, GitHub offload) and Phase 3 (universal x402,
// browser extraction, live feeds, recall memory, notebook). Network is mocked except where noted.
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Keypair } from "@solana/web3.js";

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? " :: " + extra : "")); }
}
const tmp = () => mkdtempSync(path.join(os.tmpdir(), "core-upgrade-test-"));
const sha = (b) => createHash("sha256").update(b).digest("hex");

// ---------- 1. atomic writes, .bak fallback, truncated JSON recovery ----------
console.log("studio-store safe writes");
{
  const { openStudioStore } = await import("../src/studio-store.js");
  const d = tmp();
  const s = openStudioStore(d);
  s.saveSession({ id: "s1", reflection: "first" });
  s.saveSession({ id: "s2", reflection: "second" });
  const f = s.path("sessions.json");
  check("sessions written", s.sessions().length === 2);
  check(".bak kept from previous good write", existsSync(f + ".bak") && JSON.parse(readFileSync(f + ".bak", "utf8")).length === 1);
  check("no temp file left", !existsSync(f + ".tmp-" + process.pid));
  // simulate a full-disk truncation mid-write
  const good = readFileSync(f, "utf8");
  writeFileSync(f, good.slice(0, Math.floor(good.length / 2)));
  let threw = false, list = null;
  try { list = s.sessions(); } catch { threw = true; }
  check("truncated sessions.json does not throw", !threw);
  check("truncated sessions.json recovered from .bak", Array.isArray(list) && list.length === 1, JSON.stringify(list));
  check("recovered file is valid JSON again", (() => { try { JSON.parse(readFileSync(f, "utf8")); return true; } catch { return false; } })());
  check("corrupt copy kept for inspection", existsSync(path.dirname(f)) && (await import("node:fs")).readdirSync(path.dirname(f)).some((n) => n.startsWith("sessions.json.corrupt-")));
  // corrupt with no bak -> default
  const pf = s.path("projects.json");
  writeFileSync(pf, "{not json");
  let p2 = null, threw2 = false;
  try { p2 = s.projects(); } catch { threw2 = true; }
  check("corrupt file without .bak falls back to default", !threw2 && Array.isArray(p2) && p2.length === 0);
  // corrupt file is not copied over a good .bak
  s.saveSession({ id: "s3" });
  const bakBefore = readFileSync(f + ".bak", "utf8");
  writeFileSync(f, "{\"broken\": ");
  s.saveSession({ id: "s4" });
  check(".bak not overwritten by a corrupt current file", readFileSync(f + ".bak", "utf8") === bakBefore);
  // snapshot survives corrupt files
  writeFileSync(s.path("journal.json"), "[{\"id\":");
  let snapOk = true;
  try { s.studioSnapshot(); } catch { snapOk = false; }
  check("studioSnapshot survives a corrupt journal", snapOk);
  // decisions.jsonl with a broken line
  s.logDecision({ action: "a" });
  (await import("node:fs")).appendFileSync(s.path("decisions.jsonl"), "{\"bad\":\n");
  let dOk = true, dl = [];
  try { dl = s.decisions(); } catch { dOk = false; }
  check("decisions.jsonl skips a broken line", dOk && dl.length === 1);
  rmSync(d, { recursive: true, force: true });
}

// low space guard
console.log("low-space guard");
{
  const safe = await import("../src/safe-fs.js");
  const d = tmp();
  const f = path.join(d, "x.json");
  safe.writeJsonAtomicSafe(f, { a: 1 });
  const prev = process.env.MIND_LOW_SPACE_BYTES;
  // threshold larger than any disk => always "low"
  const mod = await import("../src/safe-fs.js?low=" + Date.now());
  // emulate by calling with a huge threshold through isLowSpace
  check("isLowSpace detects threshold above free space", mod.isLowSpace(d, Number.MAX_SAFE_INTEGER) === true);
  check("isLowSpace false for tiny threshold", mod.isLowSpace(d, 1) === false);
  process.env.MIND_LOW_SPACE_BYTES = prev;
  rmSync(d, { recursive: true, force: true });
}

// ---------- 2. log rotation + temp cleanup ----------
console.log("housekeeping");
{
  const hk = await import("../src/housekeeping.js");
  const d = tmp();
  mkdirSync(path.join(d, "studio", "previews", "frames-abc"), { recursive: true });
  mkdirSync(path.join(d, "studio", "projects", "p1", "vendor"), { recursive: true });
  mkdirSync(path.join(d, "studio", "projects", "p2", "vendor"), { recursive: true });
  const log = path.join(d, "studio", "decisions.jsonl");
  writeFileSync(log, ("{\"a\":1}\n").repeat(5000));
  const r1 = hk.rotateJsonlIfNeeded(log, { maxBytes: 1000 });
  check("log over limit rotated", Boolean(r1) && existsSync(r1) && !existsSync(log));
  writeFileSync(log, "x".repeat(5000));
  await new Promise((r) => setTimeout(r, 1100));
  hk.rotateJsonlIfNeeded(log, { maxBytes: 1000 });
  check("only newest rotated chunk kept locally", hk.rotatedSiblings(log).length === 1);
  const small = path.join(d, "run-log.jsonl");
  writeFileSync(small, "small");
  check("small log not rotated", hk.rotateJsonlIfNeeded(small) === null && existsSync(small));
  const old = new Date(Date.now() - 3 * 3600 * 1000);
  const frames = path.join(d, "studio", "previews", "frames-abc");
  writeFileSync(path.join(frames, "f-000.png"), "png");
  (await import("node:fs")).utimesSync(frames, old, old);
  writeFileSync(path.join(d, "studio", "projects", "p1", "vendor", "three.min.js"), "THREE");
  writeFileSync(path.join(d, "studio", "projects", "p2", "vendor", "three.min.js"), "THREE");
  writeFileSync(path.join(d, "studio", "projects", "p2", "vendor", "three.min.js.bak"), "old");
  writeFileSync(path.join(d, "studio", "projects", "p1", "index.html"), "<html>published</html>");
  writeFileSync(path.join(d, "studio", "journal.json"), "[]");
  const c = hk.cleanupTempFiles(d);
  check("old render frames removed", !existsSync(frames));
  check("duplicate three.js copy removed, one kept", [existsSync(path.join(d, "studio", "projects", "p1", "vendor", "three.min.js")), existsSync(path.join(d, "studio", "projects", "p2", "vendor", "three.min.js"))].filter(Boolean).length === 1);
  check("vendor .bak removed", !existsSync(path.join(d, "studio", "projects", "p2", "vendor", "three.min.js.bak")));
  check("published project file untouched", existsSync(path.join(d, "studio", "projects", "p1", "index.html")));
  check("journal untouched", existsSync(path.join(d, "studio", "journal.json")));
  check("cleanup reports freed bytes", c.freedBytes > 0);
  rmSync(d, { recursive: true, force: true });
}

// ---------- 3. GitHub storage with a mocked GitHub API ----------
console.log("github storage");
{
  const gh = await import("../src/github-storage.js");
  const d = tmp();
  const off = gh.createGithubStorage({ dataDir: d, env: {} });
  check("no-op when token missing", off.enabled === false && (await off.upload([{ key: "a.txt", content: Buffer.from("x") }])).skipped === true);

  const blobs = new Map(); const files = new Map(); let commits = 0;
  const mock = async (url, init = {}) => {
    const u = new URL(url); const p = u.pathname; const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    const J = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (p.endsWith("/git/ref/heads/main")) return files.size ? J(200, { object: { sha: "head" } }) : J(404, {});
    if (p.includes("/contents/README.md") && method === "PUT") { files.set("README.md", Buffer.from(body.content, "base64")); return J(201, {}); }
    if (p.includes("/contents/manifest.json")) { const m = files.get("manifest.json"); return m ? J(200, { content: m.toString("base64") }) : J(404, {}); }
    const cm = p.match(/\/contents\/(.+)$/);
    if (cm && method === "GET") { const f = files.get(decodeURIComponent(cm[1])); return f ? new Response(f, { status: 200 }) : new Response("", { status: 404 }); }
    if (p.endsWith("/git/commits/head")) return J(200, { tree: { sha: "basetree" } });
    if (p.endsWith("/git/blobs")) { const id = "blob" + blobs.size; blobs.set(id, Buffer.from(body.content, "base64")); return J(201, { sha: id }); }
    if (p.endsWith("/git/trees")) { for (const t of body.tree) files.set(t.path, blobs.get(t.sha)); return J(201, { sha: "tree" }); }
    if (p.endsWith("/git/commits") && method === "POST") { commits++; return J(201, { sha: "commit" + commits }); }
    if (p.includes("/git/refs/heads/")) return J(200, {});
    return J(404, { path: p });
  };
  const st = gh.createGithubStorage({ dataDir: d, env: { CORE_CREATIONS_GITHUB_TOKEN: "test-token" }, fetchImpl: mock });
  mkdirSync(path.join(d, "studio", "projects", "demo"), { recursive: true });
  const local = path.join(d, "studio", "projects", "demo", "big.obj");
  writeFileSync(local, "v 0 0 0\n".repeat(1000));
  const r = await st.offloadLocalFiles([{ key: "projects/demo/big.obj", localPath: local }], { removeLocal: true });
  check("offload uploads and verifies", r.ok && r.results[0].verified === true, JSON.stringify(r));
  check("local removed only after verification", r.results[0].removed === true && !existsSync(local));
  check("manifest records sha256", st.loadManifest().files["projects/demo/big.obj"].sha256 === sha("v 0 0 0\n".repeat(1000)));
  const got = await st.fetchByKey("projects/demo/big.obj");
  check("fetchByKey returns verified bytes", got && got.buf.toString() === "v 0 0 0\n".repeat(1000));
  let secretBlocked = false;
  try { await st.upload([{ key: "wallet-secret.json", content: Buffer.from("{}") }]); } catch { secretBlocked = true; }
  check("secret-looking paths refused", secretBlocked);

  // tampered remote: verification fails and local copy stays
  const local2 = path.join(d, "studio", "projects", "demo", "keep.bin");
  writeFileSync(local2, "original");
  const tamper = async (url, init = {}) => {
    const res = await mock(url, init);
    if ((init.headers?.accept === "application/vnd.github.raw") && url.includes("keep.bin")) return new Response("tampered", { status: 200 });
    return res;
  };
  const st2 = gh.createGithubStorage({ dataDir: d, env: { CORE_CREATIONS_GITHUB_TOKEN: "t" }, fetchImpl: tamper });
  const r2 = await st2.offloadLocalFiles([{ key: "projects/demo/keep.bin", localPath: local2 }], { removeLocal: true });
  check("sha mismatch keeps local file", r2.results[0].verified === false && existsSync(local2));

  // piece payload offload
  const { openStudioStore } = await import("../src/studio-store.js");
  const studio = openStudioStore(d);
  const png = Buffer.from("fakepngdata".repeat(10000));
  studio.savePiece({ id: "art-1", title: "A", kind: "art", imageDataUri: "data:image/png;base64," + png.toString("base64") });
  studio.savePiece({ id: "web-1", title: "W", kind: "world", html: "<html>" + "x".repeat(100000) + "</html>" });
  const before = statSync(studio.path("pieces.json")).size;
  const po = await gh.offloadPieces(st, studio, { minBytes: 1024 });
  const after = statSync(studio.path("pieces.json")).size;
  check("piece payloads offloaded", po.ok && po.stripped.length === 2 && po.stripped.every((x) => x.verified), JSON.stringify(po).slice(0, 200));
  check("pieces.json shrank", after < before / 2, before + " -> " + after);
  const rec = gh.pieceOffloadRecord(d, "art-1");
  check("piece offload record saved", rec && rec.imageDataUri && rec.imageDataUri.dataUriMime === "image/png");
  const img = await st.fetchByKey(rec.imageDataUri.key);
  check("offloaded image bytes recoverable", img && sha(img.buf) === sha(png));
  rmSync(d, { recursive: true, force: true });
}

// ---------- 4. universal x402 ----------
console.log("universal x402");
{
  const ux = await import("../src/x402-universal.js");
  const d = tmp();
  const pub = async () => [{ address: "8.8.8.8", family: 4 }];
  const priv = async () => [{ address: "10.0.0.5", family: 4 }];
  const rejects = async (u, l = pub) => { try { await ux.assertSafeHttpsUrl(u, { lookupImpl: l }); return false; } catch { return true; } };
  check("http rejected", await rejects("http://example.com"));
  check("localhost rejected", await rejects("https://localhost/x"));
  check("127.0.0.1 rejected", await rejects("https://127.0.0.1/x"));
  check("169.254 metadata rejected", await rejects("https://169.254.169.254/latest"));
  check("private DNS result rejected", await rejects("https://evil.example", priv));
  check("public https allowed", !(await rejects("https://api.example.com/x")));
  check("isPrivateIp 192.168", ux.isPrivateIp("192.168.1.1") && ux.isPrivateIp("172.16.0.1") && !ux.isPrivateIp("1.1.1.1"));

  const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const payTo = Keypair.generate().publicKey.toBase58();
  const feePayer = Keypair.generate().publicKey.toBase58();
  const quoteV2 = (extra = {}, over = {}) => ({ x402Version: 2, accepts: [{ scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", asset: USDC, amount: "10000", payTo, maxTimeoutSeconds: 60, extra: { feePayer, ...extra }, ...over }] });
  const kp = Keypair.generate();
  const mkFetch = (quote, version, seen) => async (url, init = {}) => {
    const h = init.headers || {};
    const paid = h["PAYMENT-SIGNATURE"] || h["X-PAYMENT"];
    seen.push({ url: String(url), paid: Boolean(paid), headers: h });
    if (String(url).includes("mainnet")) return new Response(JSON.stringify({ result: { value: { blockhash: Keypair.generate().publicKey.toBase58() } } }), { status: 200 });
    if (!paid) {
      if (version === 2) return new Response("{}", { status: 402, headers: { "payment-required": Buffer.from(JSON.stringify(quote)).toString("base64") } });
      return new Response(JSON.stringify({ ...quote, x402Version: 1 }), { status: 402 });
    }
    const decoded = JSON.parse(Buffer.from(paid, "base64").toString());
    seen.decoded = decoded;
    return new Response(JSON.stringify({ result: "paid content" }), { status: 200, headers: { "payment-response": Buffer.from(JSON.stringify({ success: true, transaction: "sig123" })).toString("base64") } });
  };
  const env = { X402_ALLOW_PAYMENTS: "1" };
  const budget = async () => ({ usdc: 100, sol: 1 });

  let seen = [];
  const q1 = await ux.x402Call(d, { url: "https://svc.example/api" }, { fetchImpl: mkFetch(quoteV2(), 2, seen), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("v2 quote parsed from PAYMENT-REQUIRED header", q1.status === 402 && q1.quote?.x402Version === 2 && q1.quote.quotedUsdc === 0.01, JSON.stringify(q1));
  check("quote-first does not pay", q1.paid === false && seen.every((s) => !s.paid));

  seen = [];
  const p2 = await ux.x402Call(d, { url: "https://svc.example/api", pay: true }, { fetchImpl: mkFetch(quoteV2(), 2, seen), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("v2 pay succeeds", p2.paid === true && p2.body?.result === "paid content", JSON.stringify(p2).slice(0, 300));
  check("v2 payment payload has accepted + transaction", seen.decoded?.x402Version === 2 && Boolean(seen.decoded?.payload?.transaction) && Boolean(seen.decoded?.accepted));
  check("daily spend recorded", Math.abs(ux.spentToday(d) - 0.01) < 1e-9);

  const v1quote = { x402Version: 1, accepts: [{ scheme: "exact", network: "solana", asset: USDC, maxAmountRequired: "5000", payTo, extra: { feePayer } }] };
  seen = [];
  const qv1 = await ux.x402Call(d, { url: "https://svc.example/v1" }, { fetchImpl: mkFetch(v1quote, 1, seen), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("v1 quote parsed from body", qv1.quote?.x402Version === 1 && qv1.quote.quotedUsdc === 0.005, JSON.stringify(qv1));
  seen = [];
  const pv1 = await ux.x402Call(d, { url: "https://svc.example/v1", pay: true }, { fetchImpl: mkFetch(v1quote, 1, seen), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("v1 pay succeeds with X-PAYMENT", pv1.paid === true && seen.decoded?.x402Version === 1 && seen.decoded?.scheme === "exact", JSON.stringify(pv1).slice(0, 200));

  const upto = await ux.x402Call(d, { url: "https://svc.example/upto", pay: true }, { fetchImpl: mkFetch(quoteV2({}, { scheme: "upto" }), 2, []), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("upto scheme rejected", upto.ok === false && /no Solana/.test(upto.error));
  const splits = await ux.x402Call(d, { url: "https://svc.example/splits", pay: true }, { fetchImpl: mkFetch(quoteV2({ splits: [{ payTo, amount: "1" }] }), 2, []), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("extra.splits rejected", splits.ok === false && /splits/.test(splits.error));
  const wrongAsset = await ux.x402Call(d, { url: "https://svc.example/asset", pay: true }, { fetchImpl: mkFetch(quoteV2({}, { asset: Keypair.generate().publicKey.toBase58() }), 2, []), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("non-USDC asset rejected", wrongAsset.ok === false);
  const over = await ux.x402Call(d, { url: "https://svc.example/big", pay: true }, { fetchImpl: mkFetch(quoteV2({}, { amount: "300000" }), 2, []), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("per-call cap (default 0.25) enforced", over.ok === false && /per-call cap/.test(over.error), JSON.stringify(over));
  const lowered = await ux.x402Call(d, { url: "https://svc.example/m", pay: true, maxUsdc: 0.005 }, { fetchImpl: mkFetch(quoteV2(), 2, []), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("caller maxUsdc lowers cap", lowered.ok === false && /per-call cap/.test(lowered.error));
  const hard = await ux.x402Call(d, { url: "https://svc.example/h", pay: true, maxUsdc: 5 }, { fetchImpl: mkFetch(quoteV2({}, { amount: "1500000" }), 2, []), lookupImpl: pub, env, keypair: kp, getBudget: budget });
  check("hard ceiling 1.0 enforced even if maxUsdc higher", hard.ok === false && /per-call cap of 1 /.test(hard.error), JSON.stringify(hard));
  const daily = await ux.x402Call(d, { url: "https://svc.example/d", pay: true, maxUsdc: 0.5 }, { fetchImpl: mkFetch(quoteV2({}, { amount: "200000" }), 2, []), lookupImpl: pub, env: { ...env, X402_UNIVERSAL_DAILY_CAP_USDC: "0.1" }, keypair: kp, getBudget: budget });
  check("daily cap enforced", daily.ok === false && /daily/.test(daily.error), JSON.stringify(daily));
  const disabled = await ux.x402Call(d, { url: "https://svc.example/x", pay: true }, { fetchImpl: mkFetch(quoteV2(), 2, []), lookupImpl: pub, env: {}, keypair: kp, getBudget: budget });
  check("payments disabled without X402_ALLOW_PAYMENTS", disabled.ok === false && /disabled/.test(disabled.error));
  const poor = await ux.x402Call(d, { url: "https://svc.example/x", pay: true }, { fetchImpl: mkFetch(quoteV2(), 2, []), lookupImpl: pub, env, keypair: kp, getBudget: async () => ({ usdc: 0, sol: 1 }) });
  check("insufficient USDC refused", poor.ok === false && /wallet holds/.test(poor.error));
  const noFee = await ux.x402Call(d, { url: "https://svc.example/x", pay: true }, { fetchImpl: mkFetch({ x402Version: 2, accepts: [{ scheme: "exact", network: "solana", asset: USDC, amount: "1000", payTo }] }, 2, []), lookupImpl: pub, env, keypair: kp, getBudget: async () => ({ usdc: 5, sol: 0 }) });
  check("no feePayer and no SOL refused", noFee.ok === false && /SOL/.test(noFee.error), JSON.stringify(noFee));
  const ssrf = await ux.x402Call(d, { url: "https://internal.example/x" }, { fetchImpl: mkFetch(quoteV2(), 2, []), lookupImpl: priv, env });
  check("x402_call blocks private hosts", ssrf.ok === false && /private/.test(ssrf.error));

  // redirect to private host blocked; cross-host redirect strips payment header
  const redir = async (url) => {
    if (String(url).startsWith("https://a.example")) return new Response("", { status: 302, headers: { location: "https://b.example/next" } });
    return new Response("ok", { status: 200 });
  };
  const seenHop = {};
  const rr = await ux.safeFetch("https://a.example/x", { headers: { "X-PAYMENT": "abc" } }, { fetchImpl: async (u, i) => { if (String(u).startsWith("https://b.example")) { seenHop.headers = i.headers; } return redir(u); }, lookupImpl: pub });
  check("cross-host redirect strips payment header", rr.res.status === 200 && !seenHop.headers["X-PAYMENT"]);
  let blocked = false;
  try { await ux.safeFetch("https://a.example/x", {}, { fetchImpl: async () => new Response("", { status: 302, headers: { location: "https://127.0.0.1/admin" } }), lookupImpl: pub }); } catch { blocked = true; }
  check("redirect to private address blocked", blocked);

  // discovery with mocked directories + cache
  let calls = 0;
  const dirFetch = async (url) => {
    calls++;
    const u = String(url);
    if (u.includes("x402-list.com")) return new Response(JSON.stringify({ data: [{ name: "Sol Price API", base_url: "https://p.example", description: "token price", min_price_usd: 0.001 }], meta: { total_pages: 1 } }), { status: 200 });
    if (u.includes("x402.new")) return new Response(JSON.stringify({ items: [{ name: "Exa Search", resource: "https://api.exa.ai/search", method: "POST", description: "web search", priceUsd: 0.007, networks: ["solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"] }], pages: 1 }), { status: 200 });
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  };
  const dd = await ux.x402Discover(d, { query: "search" }, { fetchImpl: dirFetch });
  check("discover merges directories and filters by keyword", dd.ok && dd.results.length === 1 && dd.results[0].name === "Exa Search", JSON.stringify(dd));
  const before = calls;
  const dd2 = await ux.x402Discover(d, {}, { fetchImpl: dirFetch });
  check("discovery cached for ~1 hour", dd2.cached === true && calls === before && dd2.total === 2);
  rmSync(d, { recursive: true, force: true });
}

// ---------- 5. recall + notebook ----------
console.log("memory");
{
  const mem = await import("../src/memory-index.js");
  const { openStudioStore } = await import("../src/studio-store.js");
  const d = tmp();
  const s = openStudioStore(d);
  s.addJournalEntry({ title: "Gyroid notes", body: "The gyroid minimal surface resists height fields." });
  s.addJournalEntry({ title: "Other", body: "Something unrelated about music." });
  s.savePiece({ id: "p1", title: "Gyroid Dusk", kind: "art", summary: "ray marched gyroid gallery" });
  s.addReview({ project: "gyroid-dusk", verdict: "KEEP_UPGRADE", reason: "gyroid shading improved" });
  const r = mem.recall(d, { query: "gyroid" });
  check("recall finds matches across kinds", r.ok && r.results.length >= 3 && new Set(r.results.map((x) => x.kind)).size >= 3, JSON.stringify(r));
  const rk = mem.recall(d, { query: "gyroid", kind: "journal" });
  check("recall kind filter", rk.ok && rk.results.every((x) => x.kind === "journal"));
  check("recall handles punctuation safely", mem.recall(d, { query: 'gyroid" OR (x*' }).ok === true);
  s.addJournalEntry({ title: "Later", body: "A new entry about quasicrystals." });
  const r2 = mem.recall(d, { query: "quasicrystals" });
  check("index refreshes after new entries", r2.ok && r2.results.length === 1);

  check("notebook starts empty", mem.readNotebook(d) === "");
  check("notebook append", mem.updateNotebook(d, { append: "Thread: gyroids" }).ok && mem.readNotebook(d).includes("Thread: gyroids"));
  mem.updateNotebook(d, { append: "Next: lighting" });
  check("notebook persists appends", mem.readNotebook(d).includes("Next: lighting") && mem.readNotebook(d).includes("Thread: gyroids"));
  const big = mem.updateNotebook(d, { content: "x".repeat(9000) });
  check("notebook cap enforced", big.ok === false && mem.readNotebook(d).includes("Thread: gyroids"));
  check("notebook replace", mem.updateNotebook(d, { content: "fresh" }).ok && mem.readNotebook(d) === "fresh");
  rmSync(d, { recursive: true, force: true });
}

// ---------- 6. browser extraction + live feeds ----------
console.log("browse_web + live_feeds");
{
  const bw = await import("../src/browse-web.js");
  const ex = bw.extractFromHtml("<html><head><title>Hello &amp; World</title><style>x{}</style></head><body><h1>Hi</h1><script>bad()</script><p>Body text</p><a href=\"/a\">Link A</a><a href=\"https://x.org/b\">B</a></body></html>", "https://example.com/");
  check("extract title", ex.title === "Hello & World");
  check("extract text drops scripts", ex.text.includes("Body text") && !ex.text.includes("bad()"));
  check("extract resolves links", ex.links.length === 2 && ex.links[0].href === "https://example.com/a");
  const blocked = await bw.browseWeb({ url: "https://localhost/" });
  check("browse_web blocks localhost", blocked.ok === false);
  const live = await bw.browseWeb({ url: "https://example.com/", timeoutMs: 30000 });
  check("browse_web renders a live page (real Chromium)", live.ok && /Example Domain/i.test(live.title + live.text), JSON.stringify(live).slice(0, 200));

  const lf = await import("../src/live-feeds.js");
  const mockJson = (obj) => async () => new Response(JSON.stringify(obj), { status: 200 });
  const dx = await lf.liveFeeds({ source: "dexscreener", query: "sol" }, { fetchImpl: mockJson({ pairs: [{ chainId: "solana", baseToken: { symbol: "A" }, quoteToken: { symbol: "SOL" }, priceUsd: "1" }] }) });
  check("dexscreener handler", dx.ok && dx.pairs[0].pair === "A/SOL");
  const pm = await lf.liveFeeds({ source: "polymarket" }, { fetchImpl: mockJson([{ question: "Q?", outcomes: "[\"Yes\",\"No\"]", outcomePrices: "[\"0.4\",\"0.6\"]" }]) });
  check("polymarket handler parses outcomes", pm.ok && pm.markets[0].prices[0] === "0.4");
  const bad = await lf.liveFeeds({ source: "nope" });
  check("unknown feed source rejected", bad.ok === false && Array.isArray(bad.sources));
  const err = await lf.liveFeeds({ source: "kalshi" }, { fetchImpl: async () => new Response("", { status: 503 }) });
  check("feed HTTP error returned cleanly", err.ok === false && /503/.test(err.error));
  if (process.env.LIVE_FEEDS_NETWORK === "1") {
    for (const s of lf.LIVE_FEED_SOURCES) {
      const r = await lf.liveFeeds({ source: s, limit: 2 });
      console.log("  live " + s + ": " + (r.ok ? "ok" : "fail " + r.error));
    }
  }
}

// ---------- 7. tool registration ----------
console.log("tool registration");
{
  const at = await import("../src/agent-tools.js");
  const names = at.TOOL_DEFINITIONS.map((t) => t.function.name);
  for (const n of ["github_publish", "x402_discover", "x402_call", "browse_web", "live_feeds", "recall", "read_notebook", "update_notebook"]) check("tool defined: " + n, names.includes(n));
  const d = tmp();
  const { openStudioStore } = await import("../src/studio-store.js");
  const runner = at.createAgentToolRunner({ dataDir: d, vendorDir: d, studioStore: openStudioStore(d), budget: { totals: () => ({}) } });
  const nb = await runner.execute("update_notebook", { content: "hello notebook" });
  const rb = await runner.execute("read_notebook", {});
  check("notebook tools wired", nb.ok && rb.notebook === "hello notebook");
  const rc = await runner.execute("recall", { query: "anything" });
  check("recall tool wired", rc.ok === true);
  const gp = await runner.execute("github_publish", { action: "publish", files: [{ repoPath: "a.txt", content: "x" }] });
  check("github_publish no-ops without token", gp.ok === false && /not configured/.test(gp.error));
  const xc = await runner.execute("x402_call", { url: "http://example.com" });
  check("x402_call tool wired and blocks http", xc.ok === false);
  rmSync(d, { recursive: true, force: true });
}

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
