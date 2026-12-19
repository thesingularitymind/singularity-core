#!/usr/bin/env node
// Singularity Mind: daily article job. DRY RUN unless told otherwise.
//   node src/run.js --data data/sim --chain file --chain-file data/live-journal-copy.json [--now 2026-12-14T05:10:00Z] [--mock mocks]
//   node src/run.js --plan-only                       (show which dates it would write, change nothing)
// Production (only after operator approval): cron 10 5 * * *  ->  node src/run.js --chain rpc --publish --send
//   --publish needs SITE_PUBLISH=1 + MIND_PUBLISH_TOKEN; --send needs LIVE=1 + JOURNAL_PRIVATE_KEY (see src/send.js).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { openStore, acquireLock } from "./store.js";
import { collectFacts, allowedNumbers } from "./facts.js";
import { copyGuard, numberCheck } from "./guard.js";
import { compare, minePhrases, bannedHits, firstSentence, words, themeCheck, recentThemes } from "./similarity.js";
import { callGrok, extractJson, ATTEMPT_PREFLIGHT_USD } from "./grok.js";
import { systemPrompt, userPrompt } from "./prompt.js";
import { loadChain, importFromChain, articleRecordText, memoryText, enqueue, queueTail } from "./chain.js";
import { publishPending } from "./publish.js";
import { sha256 } from "../lib/codec.js";
import { nyDate, addDays } from "./util.js";
import { loadDevNotes, noteLeak } from "./devnotes.js";
import { planName, nameGuard, PLACEHOLDER } from "./name.js";
import { loadGrowth, updateGrowth } from "./growth.js";
import { loadCapabilities, capabilityRequests } from "./capabilities.js";
import { loadTreasury, topupsFromNotes, fetchSiteTopups, recordTopups, treasuryView } from "./treasury.js";
import { loadPlaybook, updatePlaybook } from "./treasury.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const args = process.argv.slice(2);
const arg = (k, d = null) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes(k);
const cfg = JSON.parse(readFileSync(path.resolve(ROOT, arg("--config", "config/mind.json")), "utf8"));
if (process.env.MIND_SITE_URL) cfg.siteUrl = process.env.MIND_SITE_URL.replace(/\/+$/, ""); // optional overrides (tests, private RPC); unset in production
if (process.env.MIND_RPC_URL) cfg.rpc = process.env.MIND_RPC_URL;
const DATA = path.resolve(ROOT, arg("--data", "data/live"));
const NOW = new Date(arg("--now", new Date().toISOString()));
const MOCK = arg("--mock") ? path.resolve(ROOT, arg("--mock")) : null;
const INJECT = process.env.INJECT_FAIL || "";
const mindKey = () => process.env.MIND_XAI_API_KEY || process.env.XAI_API_KEY || "";
const SEED_BANNED = ["the new york day closed", "in the grand scheme", "a testament to", "rich tapestry", "delve into", "only time will tell", "buckle up", "here's the thing", "let that sink in", "the ledger itself"];

function out(o) { console.log(JSON.stringify(o, null, 1)); }

function planTargets(store) {
  const covers = addDays(nyDate(NOW), -1);
  const arts = store.articles();
  const last = arts.at(-1)?.date || "0000-00-00";
  const st = store.status();
  const runsOn = (d) => st.days[d]?.runs || 0;
  const targets = [], skipped = [];
  for (let i = cfg.maxCatchUpDays; i >= 1; i--) {
    const d = addDays(covers, -i);