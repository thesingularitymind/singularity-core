# mind-daily-v3 (local only, nothing deployed)
- AUDIT.md: what is running today (nothing). GO-LIVE.md: ordered yes/no steps and rollback.
- src/run.js: the daily job. src/send.js: gated onchain sender (dry run by default). src/publish.js: site publisher (export-only by default).
- config/mind.json: caps, thresholds, split (update when 70/30 goes live).
- site-patch/: patched copy of launch-site + mind-articles.diff (API, migration 002, /mind/articles page).
- data/sim/: the dry-run memory (articles, notes, status, queue, spend). dryrun/: outputs and proofs. shots/: headless screenshots.
- dryrun/run-all-offline.sh: $0 re-runnable check (mocks only).
