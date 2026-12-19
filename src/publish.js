// Site side. Articles are upserted by date, so publishing twice is a no-op.
// Dry run: writes data/<sim>/site-export/articles.json in exactly the shape GET /api/mind/articles returns.
// Live (only with --publish, SITE_PUBLISH=1 and MIND_PUBLISH_TOKEN): POST to the site, one article at a time.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const toSite = (a) => ({ date: a.date, day: a.day, title: a.title, headline: a.headline, summary: a.summary, quote: a.quote, mood: a.mood,
  name: a.name || null, naming: a.naming || null, angle: a.angle, theme: a.theme, revisits_theme: a.revisits_theme, mind: a.mind || null, builds_on: a.builds_on, themes: a.themes, body: a.body, read_today: a.read_today, writer: a.writer,
  facts: a.facts || null, onchain: { status: a.onchain?.status || "pending", dailyHash: a.onchain?.dailyHash || a.onchain?.hash || null, txs: a.onchain?.txs || [] },
  createdAt: a.createdAt });

export async function publishPending({ store, cfg, live = false, fetchImpl = fetch }) {
  const arts = store.articles();
  const lastA = arts.at(-1); if (lastA && !lastA.mind && store.mind().views) lastA.mind = { views: store.mind().views, open_questions: store.mind().open_questions, revised_positions: store.mind().revised_positions, interests: store.mind().interests, self_description: store.mind().self_description, notes: store.notes(), dev_notes_acted: store.readJ("dev-notes-acted.json", {}), name_state: store.readJ("name-state.json", null), growth: store.readJ("growth.json", null), treasury: store.readJ("treasury.json", null), playbook: store.readJ("playbook.json", null) }; // current state belongs to the newest article
  const dir = path.join(store.dir, "site-export"); mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "articles.json"), JSON.stringify({ articles: [...arts].reverse().map(toSite) }, null, 1));
  if (!live) return { mode: "export-only", file: path.relative(process.cwd(), path.join(dir, "articles.json")), count: arts.length };
  if (process.env.SITE_PUBLISH !== "1" || !process.env.MIND_PUBLISH_TOKEN) return { mode: "blocked", reason: "SITE_PUBLISH=1 and MIND_PUBLISH_TOKEN are required" };
  const results = [];
  for (const a of arts.filter((x) => x.site?.status !== "published" || x.site?.onchainStatus !== x.onchain?.status)) {
    try {
      const r = await fetchImpl(`${cfg.siteUrl}/api/mind/articles`, { method: "POST", signal: AbortSignal.timeout(cfg.networkTimeoutMs),
        headers: { "content-type": "application/json", "x-mind-token": process.env.MIND_PUBLISH_TOKEN }, body: JSON.stringify(toSite(a)) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { results.push({ date: a.date, ok: false, status: r.status, error: j.error }); break; }
      a.site = { status: "published", at: new Date().toISOString(), onchainStatus: a.onchain?.status }; store.put(a); results.push({ date: a.date, ok: true, op: j.op });
    } catch (e) { results.push({ date: a.date, ok: false, error: String(e.message || e).slice(0, 200) }); break; }
  }
  return { mode: "live", results };
}
