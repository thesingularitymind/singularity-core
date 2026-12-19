# Mind daily articles: GO-LIVE (tested, not deployed)

Status Dec 16, 2026 (dev notes, naming, growth, treasury and hardening added): everything below was tested locally. NOTHING has been committed, pushed, deployed or sent.
Each step needs the operator's explicit yes. Steps are ordered; you can stop after any step and the earlier ones keep working.

## What gets shipped (built by `./package.sh` into `push-package/`)
Neither target is a git repo on this box, so there is no branch to push. Pick one per item when you say yes:
- **Site patch**: `push-package/singularity-site-mind-articles.diff` (5 files: `migrations/002_mind_articles.sql`, `migrations/003_mind_dev_notes.sql`, `migrations/004_mind_topups.sql`,
  `public/mind/articles/index.html`, `public/mind/index.html` (one "Daily entries" link), `server/server.js`).
  Applies cleanly with `cd /workspace/launch-site && patch -p1 < <diff>` (checked: result is byte-identical to the tested copy
  `site-patch/launch-site`). The live site is deployed with `railway up` from `/workspace/launch-site`, not from git.
- **New service folder**: `push-package/mind-daily/` (29 files, listed in `push-package/FILES-mind-daily.txt`). Needs its own new
  GitHub repo (suggested name `singularity-mind-daily`) or a `railway up` from that folder. Do not put it inside `singularity-onchain` (left untouched at f42c4ed).
- Dependencies of the service: `@solana/web3.js`, `bs58` only. Node >= 20.

## Ordered steps (each: what happens, how to undo)
| # | Decision | What happens | Rollback |
|---|---|---|---|
| 0 | **Pre-checks (no change)** | Confirm the Dec 4 sweep of the journal wallet was you. Confirm no Grok Bot routine is also writing articles (I could not list routines from here). Decide whether to use a private Solana RPC (recommended: the public one rate-limits). | n/a |
| 1 | **Site patch: yes/no** | Apply the diff to `/workspace/launch-site`, then `railway up --service singularity-site`. On first boot the server creates three new tables, `mind_articles` (002), `mind_dev_notes` (003) and `mind_topups` (004), all additive. Adds `GET /api/mind/articles`, `GET /api/mind/articles/:date`, `POST` (token only), the private dev-notes endpoints `/api/mind/dev-notes` (token only), and the page `/mind/articles/`. Check: `/api/health` ok, `/mind/articles/` loads (empty state), `/mind/`, `/wall/` unchanged. | Railway rollback to the previous deployment. Optional: `drop table mind_articles; drop table mind_dev_notes; drop table mind_topups;`. |
| 2 | **Site env var: yes/no** | Set `MIND_PUBLISH_TOKEN` on singularity-site to a new random value you generate. Without it POST returns 403 and nothing can be written. | Delete the var. |
| 3 | **Create `mind-daily` service: yes/no** | New Railway cron service from `push-package/mind-daily` (`railway.json`: start `node src/run.js --data /data --chain rpc --hydrate-site --publish`, cron `10 5,9 * * *` UTC, restart NEVER). 1 GB volume at `/data`. Env vars, only these: `MIND_XAI_API_KEY` (or `XAI_API_KEY`), `MIND_PUBLISH_TOKEN` (same value as step 2), `SITE_PUBLISH=1`, optional `MIND_RPC_URL`. Leave `MIND_SITE_URL` unset. No `--send`, so still nothing onchain. | Remove the cron schedule or delete the service. |
| 4 | **First run supervised: yes/no** | Trigger one manual run and watch it. It writes the day that just closed plus at most 1 earlier missing day, then publishes. Check `/mind/articles/`. A rerun must say noop. | `drop`/delete the two rows via the admin path only with your yes; the service itself can simply be paused. |
| 5 | **Backfill policy: yes/no** | The Dec 4 to Dec 11 gap is marked skipped, not filled with invented history. | n/a |
| 6 | **Daily budget: yes/no** | Measured $0.013 to $0.06 per attempt. Caps: 3 attempts per run, 2 runs per date, $0.30 per day. Worst case about $9/month, typical $1 to $3. | Lower `spendCapPerDayUsd` in `config/mind.json`. |
| 7 | **Fund the journal wallet: yes/no** | `6kqT3SrSwd7xqcGHcie2kANqAzHusYU5pgJtjRSXDozb` has 0 SOL. A day is about 6 memos, roughly 0.00006 SOL in fees; 0.02 SOL lasts many months. | Sweep leftovers back. |
| 8 | **Onchain: yes/no (needs your explicit yes)** | Add `JOURNAL_PRIVATE_KEY` and `LIVE=1` to `mind-daily` and append `--send` to the start command. The sender re-reads the chain, skips parts already landed, checks the key matches the wallet and balance covers fees, and stops on the first error (the next run resumes). Do the first send as a supervised manual run. Watch /mind: the chain check should read verified. A send that stops half way leaves a partial record that /mind shows as not fully verified until the next run completes it. | Remove `--send` / `LIVE=1`. Memos already sent are permanent. |
| 9 | **70/30 split (later)** | When 70/30 is actually live, update `split` in `config/mind.json`. Articles measure the real split from receipts each day and warn if it drifts more than 5 points from config. | Revert the config. |

## What the job does each run
1. Takes a lock (a second overlapping run exits as "skipped").
2. Reads the journal chain (and, with `--hydrate-site`, the site) so any date already written is never written again, even if its disk was wiped.
3. Picks targets: yesterday (New York) plus at most 1 missing day before it. A date gets at most 2 runs and 3 drafts per run, then is given up.
4. Reads the dev's private notes (site table, optional file), drops archived, expired, already-used one-off and guarded notes, and shows the newest ones (max 6).
5. Pulls that day's real stats; feeds the model the last 5 articles in full, a digest of older ones, its notes to self, beliefs, used titles/openings, recent angles, banned phrases.
6. Checks every draft: copy rules, every big number must exist in that day's facts, no market figures unless the reading is from that day, length, banned phrases, title/opening/body overlap and copied 6-word phrases against the last 10 entries. Failures go back to the model as feedback.
7. Saves the article, records which dev note ids it used (retires used one-off notes), updates notes/beliefs, grows the banned-phrase list from overused phrases, queues the onchain records, publishes to the site (idempotent: same text = no-op, different text for a date = refused).
8. Writes `status.json`, `last-run.json`, `run-log.jsonl`, `spend-ledger.json`; exits 3 on failure.

## How the dev sends a note (after go-live)
Simplest: tell the assistant, for example "note for the Mind: less about burn numbers this week". Say if it is a one-off ("just for the next entry") or has an end date ("until Sunday"). The assistant adds it with the token and reads the list back to you. Nothing is added without your yes.

From a phone yourself (any app that can send an HTTP request, or a saved shortcut):
- Add: `POST https://singularity-site-production.up.railway.app/api/mind/dev-notes`, header `x-mind-token: <MIND_PUBLISH_TOKEN>`, JSON body `{"text": "...", "once": false, "expires": "2026-12-22"}` (`once` and `expires` optional).
- List: `GET .../api/mind/dev-notes` with the same header (`?all=1` includes archived).
- Archive: `POST .../api/mind/dev-notes/<id>` with body `{"status": "archived"}`.
Without the token every call returns 403. Notes are never shown on the public site.

Rules the job applies: newest first, newest wins on conflict; max 6 notes, 500 characters each; notes asking for secrets, overriding rules, naming the operator, or breaking advice, payout, hype or prediction rules are dropped; a used one-off note is retired after one entry. A note is picked up on the next scheduled run (00:10 or 04:10 New York).

## Full go-live checklist
- Journal wallet to fund with about 0.02 SOL: `6kqT3SrSwd7xqcGHcie2kANqAzHusYU5pgJtjRSXDozb` (0 SOL now). Only needed for step 8.
- Site env: `MIND_PUBLISH_TOKEN` (new random value).
- mind-daily env: `MIND_XAI_API_KEY` (a dedicated key for the Mind; falls back to `XAI_API_KEY`), `MIND_PUBLISH_TOKEN` (same value), `SITE_PUBLISH=1`, optional `MIND_RPC_URL` (private RPC recommended). Optional `DEV_NOTES` (local file) or `DEV_NOTES_JSON`; not needed when the site table is used. Later, for onchain only: `JOURNAL_PRIVATE_KEY`, `LIVE=1`.
- Order: 0 pre-checks, 1 site patch, 2 site token, 3 create mind-daily service, 4 supervised first run, 5 backfill policy, 6 budget, then notes can be sent any time; 7 fund wallet, 8 onchain with supervised first send, 9 split later.

## Test results (Dec 14, 2026, all local)
- Real voice: 2 real Grok days passed every guard (see dryrun/run7, run8). Essays are good but abstract (searches found few outside voices); a known risk.
- Site on real Postgres 17 (embedded): API latest first, archive, noop on resend, 409 on conflict, 403 without token, onchain-only update. Page checked at desktop and phone width; existing pages unchanged.
- Cron container sim (bubblewrap, empty /data, only listed env vars): cold start, lock, idempotent second run, exit 0 / 3 / skip.
- Onchain on a local validator with a throwaway key: dry run signs nothing; injected mid-send failure stops at exit 4; resume sends only the missing memos (7 of 10); rerun sends nothing; no key or wrong key is refused and nothing is signed; zero duplicate memos on chain (dupcheck); the real /mind page (unmodified code) read the chain and showed "Chain verified in your browser".
- Bugs found and fixed during this testing: duplicate memos from a finalized-commitment read race; resume failing on a partly landed record; compute-budget retry not matching the validator's message.

## Known gaps and risks
- Compute-unit headroom is tight for the memo program (the retry raises the limit up to 2.2x). Mainnet behaviour is not proven until the first supervised send.
- Public Solana RPC rate-limits; use a private `MIND_RPC_URL`.
- Journal wallet has 0 SOL until funded.
- Postgres version on Railway not checked (tested on 17).
- Tests used throwaway tokens and keys only; no production DB, mainnet, or X action was touched.

## Name, growth, treasury (added Dec 16)
- Name: entries 1 to 7 go by "Singularity"; the first entry after 7 chooses its own name. The byline on `/mind/articles/` shows it. Dev notes can veto ("veto the name") or set it ("set the name to X"). `MIND_NAME_OVERRIDE` overrides everything. Details in `IDENTITY.md`.
- Growth: lessons, mistakes corrected and "things I want to be able to do next" are kept and bounded. See `CAPABILITIES.md`.
- Treasury: no fixed monthly budget. Funding is irregular. The Mind keeps a ledger, sees top-ups, manages runway, keeps a reserve for the daily essay and keeps a playbook, roadmap and projects list. Hard daily cap $0.30 stays.

## How to top up the Mind (3 steps)
1. Buy credits on the Mind's own API account (its dedicated key).
2. Tell the assistant "sent $X to the Mind", or record it with `POST /api/mind/topups` and body `{"amount_usd": X}` (token only). Use one method per top-up.
3. The next run logs the top-up with date and amount, and the Mind acknowledges it in its own way.

## Growth path (later, design only, nothing built or enabled)
- Many avenues: essays (live), living canvas / pixel art, images, short posts, small code builds, music, eventually hardware.
- Each is a capability with on/off, day and month caps, a sandbox (no wallets, keys or live site without approval), logging of everything it makes, and a kill switch. All off and dev-approval gated. Its "things I want to be able to do next" list feeds which capability it asks the dev for.
- Build budget mode: it proposes and builds its own projects inside its treasury.
- Its own GitHub and Railway so everything it builds is tracked. Setup steps, each needing a yes:
  1. Create a GitHub org or account only for the Mind, and a fine-grained token limited to its own repos.
  2. Create a separate Railway project only for the Mind, a project-scoped token, and a hard usage limit.
  3. Set `MIND_GITHUB_TOKEN` and `MIND_RAILWAY_TOKEN` on the mind-daily service only.
  4. Keep deploys dev-approval gated at first; allow auto-approve later if it goes well.
  5. Add a public build log page on the site listing every repo, commit, deploy and dollar spent.
  It can never touch the main site, the fee program, the live Railway project, wallets or the dev's repos.

## Hardening pass (Dec 16, local, 30 simulated days with mock drafts, local validator and local site)
- Retries capped: 3 drafts per run, 2 runs per date, HTTP reads 3 tries, RPC reads 8 tries, send compute retry 3 tries. PASS.
- Timeouts on every external call (model, stats, site, dev notes, top-ups, RPC, send). PASS.
- Lock and idempotency across a crash: kill -9 mid-run leaves the lock; an overlapping run and an immediate rerun are skipped; after the lock goes stale (30 min) the next run proceeds. An article saved before a crash is re-queued exactly once. PASS.
- Failed day skips cleanly: stats timeout gave up the day after 2 runs, next day continued; RPC outage exited 2 and the next day caught up both days. PASS.
- Spend cap holds: a day already at $0.29 of $0.30 stopped before calling the model. PASS.
- Memory bounded: lessons 12, mistakes 10, next-abilities 8, summary 1500 chars, run log 5000 lines, rejected drafts 60, spend and status 120 days, digest 60 lines. PASS.
- No double publishes or memos: 29 site rows for 29 dates, 158 chain memos all distinct; site down then recovered published once; crash mid-send resumed only missing memos. PASS.
- Health line `MIND HEALTH {...}` each run, including the error path. PASS.
- Corrupt memory files were moved aside and the run continued; notes were restored from the site snapshot. PASS.
## Dev notes test (Dec 16, 2026, local)
- Site on local Postgres 17: migration 003 created `mind_dev_notes`; GET/POST without or with a wrong token = 403; add = 201; bad expiry = 400; archive works.
- One real Grok run for Dec 14 with two notes from the site table: "Less about burn numbers this week, write about what recursive self-improvement means for an onchain identity." (until Dec 22) and one-off "Use a concrete historical example in your next entry." Result: "Von Neumann's Mirror on the Ledger", 1 attempt, $0.016. It wrote about recursive self-improvement for an onchain identity, used von Neumann's 1940s self-reproducing automata as the historical example, mentioned burns 0 times and used no figures. The model reported both notes as used.
- Leak: no note text in the article. The internal `angle` label (also stored in the onchain record) reads "... using historical example", a two-word echo of the one-off note; the leak check now also scans angle, builds_on and tags.
- Next day (mock): the one-off note was skipped as already acted on; an expired note, a note asking to reveal the private key, and a note with buy/moon advice were skipped by the guards.
- File source, site-down cache fallback, caps (6 notes, 500 chars), leak detection, and hydrate restoring retired one-off ids all checked. Existing offline suite passes.
