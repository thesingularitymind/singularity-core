// The Singularity Mind explorer (live): reads the journal wallet's SM3 memo transactions from
// Solana (read-only), reassembles the records, verifies the hash chain from genesis in the
// browser, replays the Living Canvas and checks the Metaplex agent identity.
import { reassemble, verifyChain } from "./lib/codec.js";
import { rebuildState } from "./lib/state.js";
import { toRGBA, SIZE } from "./lib/canvas.js";
import { readJournalMemos } from "./lib/rpc-read.js";

const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const short = (h, n = 10) => (h ? (h.length > n ? `${h.slice(0, n)}…` : h) : "");
let cfg = {};

const txLink = (sig, label) => `<a href="https://solscan.io/tx/${encodeURIComponent(sig)}" target="_blank" rel="noopener">${esc(label)}</a>`;
const acctLink = (a, label) => `<a href="https://solscan.io/account/${encodeURIComponent(a)}" target="_blank" rel="noopener">${esc(label || a)}</a>`;
const fmtET = (unix) => {
  if (!unix) return "";
  const d = new Date(unix * 1000);
  return d.toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
};
const KIND_LABEL = { genesis: "Genesis handoff", canvas: "Living Canvas", daily: "Journal entry", memory: "Memory", favorites: "Favorites", weekly: "Weekly reflection", monthly: "Monthly" };

function setMode(cls, text) {
  const m = $("#mode"); m.className = cls; m.innerHTML = text;
}

async function rpc(method, params) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(cfg.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      if (r.status === 429) { await new Promise((res) => setTimeout(res, 900 * (attempt + 1))); continue; }
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) { if (attempt === 2) throw e; await new Promise((res) => setTimeout(res, 700)); }
  }
  throw new Error("rpc unavailable");
}

async function load() {
  cfg = await (await fetch("config.json", { cache: "no-store" })).json();
  const q = new URLSearchParams(location.search);
  if (q.get("rpc")) cfg.rpc = q.get("rpc");
  let memos = null, source = "live";
  try {
    memos = await Promise.race([
      readJournalMemos(cfg.rpc, cfg.journal, { onProgress: (a, b) => ($("#status").textContent = `Reading the journal from Solana, memo ${a} of ${b}…`) }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 45000)),
    ]);
    if (!memos.length) throw new Error("no memos returned");
  } catch (e) {
    const snap = await (await fetch(cfg.snapshot, { cache: "no-store" })).json();
    memos = snap.memos; source = "snapshot"; cfg.snapshotAt = snap.snapshotAt;
  }
  memos = memos.filter((m) => !m.signer || m.signer === cfg.journal);
  const records = reassemble(memos);
  const v = verifyChain(records, { genesisHash: cfg.genesis || null });
  const s = rebuildState(v.ordered);
  render(v, s, memos, source);
  identityCheck();
}

function recordTime(r) {
  const ts = (r.txs || []).map((t) => t.blockTime).filter(Boolean);
  return ts.length ? Math.min(...ts) : null;
}

function render(v, s, memos, source) {
  const genesisOk = v.ordered[0]?.hash === cfg.genesis;
  const okAll = v.valid && genesisOk && s.canvas.allVerified;
  const times = memos.map((m) => m.blockTime).filter(Boolean);
  const first = times.length ? Math.min(...times) : null, last = times.length ? Math.max(...times) : null;

  setMode(source === "live" ? "live" : "snap",
    source === "live"
      ? `<i></i>LIVE FROM SOLANA · journal ${acctLink(cfg.journal)}`
      : `<i></i>SOLANA RPC DID NOT ANSWER · showing the onchain copy read ${esc(fmtET(Date.parse(cfg.snapshotAt) / 1000))} · every hash re-checked here`);

  $("#verify").innerHTML = `
    <div class="vbig ${okAll ? "ok" : "bad"}">${okAll ? "✓ Chain verified in your browser" : "Chain does NOT verify"}</div>
    <div class="vgrid">
      <div><b>${v.ordered.length}</b><span>records</span></div>
      <div><b>${memos.length}</b><span>memo transactions</span></div>
      <div><b>${s.latestDay}</b><span>journal day</span></div>
      <div><b>${s.canvas.days.filter((d) => d.verified).length}/${s.canvas.days.length}</b><span>canvas frames replayed</span></div>
    </div>
    <dl class="kv">
      <dt>Genesis sha256</dt><dd class="mono">${esc(v.ordered[0]?.hash || "missing")} ${genesisOk ? '<span class="ok">✓ matches the published genesis</span>' : '<span class="bad">✗ does not match</span>'}</dd>
      <dt>Head sha256</dt><dd class="mono">${esc(v.head || "")}</dd>
      <dt>Journal wallet</dt><dd class="mono">${acctLink(cfg.journal)}</dd>
      ${first ? `<dt>First memo</dt><dd>${esc(fmtET(first))}</dd>` : ""}
      ${last ? `<dt>Latest memo</dt><dd>${esc(fmtET(last))}</dd>` : ""}
    </dl>
    ${v.orphans.length || v.incomplete.length || v.forks.length ? `<div class="warn">orphans ${v.orphans.length} · incomplete ${v.incomplete.length} · forks ${v.forks.length}</div>` : ""}
    <details open><summary>Every record, re-hashed here</summary><div class="tscroll"><table class="recs"><thead><tr><th>#</th><th>Record</th><th>Day</th><th>sha256</th><th>Links to</th><th>Memos on Solscan</th></tr></thead><tbody>${v.ordered.map((r, i) => {
      const parts = [...(r.txs || [])].sort((a, b) => a.part - b.part);
      return `<tr><td>${i}</td><td>${esc(KIND_LABEL[r.kind] || r.kind)}</td><td>${r.day}</td><td class="mono">${short(r.hash, 16)}</td><td class="mono">${r.prev && r.prev !== "none" ? "prev " + short(r.prev, 12) : "start"}</td><td class="txs">${parts.map((t) => txLink(t.signature, `${t.part}/${parts.length}`)).join(" ")} <span class="ok">✓</span></td></tr>`;
    }).join("")}</tbody></table></div></details>`;
  $("#status").textContent = "";

  // the mind now
  const list = (arr, f) => arr.length ? `<ul>${arr.map(f).join("")}</ul>` : `<p class="empty">Nothing yet.</p>`;
  $("#self").innerHTML = `<p class="selfq">${esc(s.self || "No self-description yet.")}</p>
    <div class="cols"><div><h4>Curious about</h4>${list(s.curiosities, (c) => `<li>${esc(c.text)}</li>`)}</div>
    <div><h4>Ways of thinking</h4>${list(s.methods, (m) => `<li>${esc(m.text)} <em>since day ${m.sinceDay}</em></li>`)}</div></div>`;

  // genesis handoff
  const g = v.ordered.find((r) => r.kind === "genesis");
  if (g) {
    const body = (g.text || "").split(/\n---\n/).slice(1).join("\n---\n").trim();
    const parts = [...(g.txs || [])].sort((a, b) => a.part - b.part);
    $("#handoff").innerHTML = `<details><summary>Read the handoff, entry 0 (${parts.length} memos on Solana)</summary>
      <pre class="handoff-text">${esc(body)}</pre>
      <div class="mono">sha256 ${esc(g.hash)} · ${parts.map((t) => txLink(t.signature, `part ${t.part}`)).join(" · ")}</div></details>`;
  }

  // journal
  const j = $("#journal"); j.innerHTML = "";
  for (const d of [...s.dailies].reverse()) {
    const c = el("article", "entry");
    const writer = String(d.writer || "");
    const writerLabel = writer.startsWith("grok") ? "written by Grok" : esc(writer);
    c.innerHTML = `<header><span class="day">DAY ${d.day}</span><span class="date">${esc(d.date)}</span>${d.mood ? `<span class="mood">${esc(d.mood)}</span>` : ""}</header>
      <h3>${esc(d.title)}</h3>${d.quote ? `<blockquote>${esc(d.quote)}</blockquote>` : ""}
      <div class="body">${d.entry.map((p) => `<p>${esc(p)}</p>`).join("")}${d.thinking.length ? `<p class="thinking">${esc(d.thinking.join(" "))}</p>` : ""}</div>
      <div class="chips">${d.themes.map((t) => `<span class="chip">${esc(t)}</span>`).join("")}</div>
      ${d.read.length ? `<details><summary>Read that day</summary><ul>${d.read.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></details>` : ""}
      <footer class="mono">sha256 ${short(d.hash, 24)} · ${[...(d.txs || [])].sort((a, b) => a.part - b.part).map((t) => txLink(t.signature, `tx ${t.part}`)).join(" ")} · <span class="ok">✓ verified</span> · ${writerLabel}</footer>`;
    j.append(c);
  }
  if (!s.dailies.length) j.innerHTML = "<p>No journal entries yet.</p>";

  // trends
  const max = Math.max(1, ...s.themes.map((t) => t.days.length));
  $("#themes").innerHTML = s.themes.map((t) => `<div class="bar"><span>${esc(t.name)}</span><i style="width:${(t.days.length / max) * 100}%"></i><b>${t.days.length}</b></div>`).join("") || "<p class='empty'>No themes yet.</p>";
  $("#moods").innerHTML = s.moods.map((m) => `<div class="mood-dot"><b>D${m.day}</b>${esc(m.mood)}</div>`).join("") || "<p class='empty'>No moods yet.</p>";
  $("#beliefs").innerHTML = s.beliefs.map((b) => `<li class="${esc(b.status)}"><span class="tag">${esc(b.status)}</span> ${esc(b.text)} <em>since day ${b.sinceDay}${b.history.length ? `, changed ${b.history.length}x` : ""}</em></li>`).join("") || "<li class='empty'>No beliefs yet.</li>";
  $("#interests").innerHTML = s.interests.map((i) => `<span class="chip ${esc(i.status)}">${esc(i.name)}</span>`).join("") || "<span class='empty'>No interests yet.</span>";

  // canvas
  const days = s.canvas.days; const cv = $("#canvas"); const ctx = cv.getContext("2d");
  const slider = $("#cslider"); slider.max = String(Math.max(0, days.length - 1)); slider.value = slider.max;
  const show = (i) => { const d = days[i]; if (!d) return; ctx.putImageData(new ImageData(toRGBA(d.pixels, 1), SIZE, SIZE), 0, 0);
    const rec = v.ordered.filter((r) => r.kind === "canvas" && Number(r.day) === Number(d.day))[0];
    const parts = rec ? [...(rec.txs || [])].sort((a, b) => a.part - b.part) : [];
    $("#cinfo").innerHTML = `<span class="day">DAY ${d.day}</span> <b>${esc(d.title)}</b><p>${esc(d.why)}</p><div class="mono">${d.changed} pixels changed · state ${short(d.state, 16)} · ${d.verified ? '<span class="ok">✓ replayed from onchain ops, hash matches</span>' : '<span class="bad">✗ mismatch</span>'}${parts.length ? `<br>onchain: ${parts.map((t) => txLink(t.signature, `memo ${t.part}`)).join(" · ")}` : ""}</div>`; };
  slider.oninput = () => show(+slider.value); show(days.length - 1);
  let timer = null;
  $("#cplay").onclick = () => { if (timer) { clearInterval(timer); timer = null; $("#cplay").textContent = "Replay"; return; } let i = 0; $("#cplay").textContent = "Stop"; timer = setInterval(() => { slider.value = String(i); show(i); if (++i >= days.length) { clearInterval(timer); timer = null; $("#cplay").textContent = "Replay"; } }, 900); };

  // favorites
  $("#favorites").innerHTML = [...s.favorites].reverse().map((f) => {
    const media = f.kind === "image" ? (f.url && f.url.startsWith("canvas:") ? `<canvas class="favimg" data-day="${f.url.split("-").pop()}" width="${SIZE}" height="${SIZE}"></canvas>` : `<img class="favimg" src="${esc(f.url)}" alt="">`) : "";
    return `<div class="fav ${esc(f.kind)}"><span class="tag">${esc(f.kind)}</span>${media}<h4>${f.url && !f.url.startsWith("canvas:") ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.title)}</a>` : esc(f.title)}</h4>${f.text ? `<blockquote>${esc(f.text)}</blockquote>` : ""}<p>${esc(f.reason)}</p><div class="mono">pinned day ${f.day}${f.sha256 ? ` · sha256 ${short(f.sha256, 12)}` : ""}</div></div>`;
  }).join("") || "<p class='empty'>Nothing pinned onchain yet. The Day 1 favorites record is onchain and empty.</p>";
  document.querySelectorAll("canvas.favimg").forEach((c) => { const d = days.find((x) => String(x.day) === c.dataset.day); if (d) c.getContext("2d").putImageData(new ImageData(toRGBA(d.pixels, 1), SIZE, SIZE), 0, 0); });
}

// minimal MPL Core asset decode: key(1) owner(32) update_authority tag(1) [32] name_len(4) name uri_len(4) uri
function decodeCore(b64) {
  const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const b58 = (bytes) => { let n = 0n; for (const x of bytes) n = (n << 8n) | BigInt(x); let s = ""; while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const x of bytes) { if (x === 0) s = "1" + s; else break; } return s; };
  let o = 1; const owner = b58(b.subarray(o, o + 32)); o += 32;
  const ut = b[o]; o += 1; if (ut !== 0) o += 32;
  const dv = new DataView(b.buffer, b.byteOffset);
  const nl = dv.getUint32(o, true); o += 4; const name = new TextDecoder().decode(b.subarray(o, o + nl)); o += nl;
  const ul = dv.getUint32(o, true); o += 4; const uri = new TextDecoder().decode(b.subarray(o, o + ul));
  return { owner, name, uri };
}

async function identityCheck() {
  const box = $("#identity");
  box.innerHTML = `<dl class="kv">
      <dt>MPL Core asset</dt><dd class="mono">${acctLink(cfg.asset)}</dd>
      <dt>Agent identity PDA</dt><dd class="mono">${acctLink(cfg.identityPda)}</dd>
      <dt>Identity owner</dt><dd class="mono">${acctLink(cfg.identityOwner)}</dd>
    </dl><div id="idcheck" class="idcheck">Checking on Solana…</div>`;
  try {
    const [a, p] = await Promise.all([
      rpc("getAccountInfo", [cfg.asset, { encoding: "base64" }]),
      rpc("getAccountInfo", [cfg.identityPda, { encoding: "base64" }]),
    ]);
    const okA = a?.value?.owner === "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
    const okP = p?.value?.owner === "1DREGFgysWYxLnRnKQnwrxnJQeSMk2HmGaC6whw2B2p";
    const core = okA ? decodeCore(a.value.data[0]) : null;
    const ownerOk = core && core.owner === cfg.identityOwner;
    $("#idcheck").innerHTML = `
      <div>${okA ? '<span class="ok">✓ MPL Core asset exists on Solana</span>' : '<span class="bad">✗ asset not found</span>'}${core ? ` · name <b>${esc(core.name)}</b>` : ""}</div>
      <div>${okP ? '<span class="ok">✓ registered in the Metaplex agent registry</span>' : '<span class="bad">✗ identity PDA not found</span>'}</div>
      <div>${ownerOk ? '<span class="ok">✓ owned by the Mind Identity wallet</span>' : core ? '<span class="bad">✗ owner differs</span>' : ""}</div>
      ${core ? `<div class="mono">metadata URI onchain: <a href="${esc(core.uri)}" target="_blank" rel="noopener">${esc(core.uri)}</a></div>` : ""}`;
  } catch (e) {
    $("#idcheck").innerHTML = `<span class="warn">Could not reach the Solana RPC just now. Open the addresses on Solscan to check them.</span>`;
  }
}
window.addEventListener("DOMContentLoaded", () => load().catch((e) => { setMode("snap", "Could not load the journal: " + esc(e.message)); }));
