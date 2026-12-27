#!/usr/bin/env node
// Safely offload existing heavy files on /data to the GitHub creations repo.
// Usage:
//   node scripts/offload-to-github.mjs [--data /data] [--min-kb 512] [--apply] [--remove-local]
// Default is a dry run that only lists what would be uploaded. --apply uploads and verifies
// sha256 by downloading each file back. --remove-local deletes a local copy only after that
// verification passes. Requires CORE_CREATIONS_GITHUB_TOKEN for --apply.
import path from "node:path";
import { existsSync } from "node:fs";
import { openStudioStore } from "../src/studio-store.js";
import { createGithubStorage, listFilesRecursive, offloadPieces, isSecretPath } from "../src/github-storage.js";
import { runHousekeeping } from "../src/housekeeping.js";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };

const dataDir = path.resolve(opt("--data", process.env.DATA_DIR || process.env.MIND_DATA_DIR || (existsSync("/data") ? "/data" : "data")));
const minBytes = Number(opt("--min-kb", "512")) * 1024;
const apply = flag("--apply");
const removeLocal = flag("--remove-local");

const storage = createGithubStorage({ dataDir, log: (m) => console.log("[github-storage] " + m) });
const studio = openStudioStore(dataDir);

const candidates = [];
for (const f of listFilesRecursive(path.join(dataDir, "studio", "projects"))) {
  if (f.bytes < minBytes || isSecretPath(f.rel)) continue;
  candidates.push({ key: "projects/" + f.rel, repoPath: "projects/" + f.rel, localPath: f.localPath, bytes: f.bytes });
}
for (const f of listFilesRecursive(path.join(dataDir, "studio", "artifacts"))) {
  if (f.bytes < minBytes || isSecretPath(f.rel)) continue;
  candidates.push({ key: "artifacts/" + f.rel, repoPath: "artifacts/" + f.rel, localPath: f.localPath, bytes: f.bytes });
}
// Previews are small card images; offload them only if large, and keep them local unless asked,
// since they are what the studio wall loads most often. They are still uploaded as a backup.
for (const f of listFilesRecursive(path.join(dataDir, "studio", "previews"))) {
  if (f.bytes < minBytes || f.rel.includes("/")) continue;
  candidates.push({ key: "previews/" + f.rel, repoPath: "previews/" + f.rel, localPath: f.localPath, bytes: f.bytes, removable: false });
}

const piecePlan = await offloadPieces(storage, studio, { minBytes: Math.min(minBytes, 64 * 1024), dryRun: true });

console.log("data dir:", dataDir);
console.log("GitHub storage configured:", storage.enabled, "repo:", storage.config.repo);
console.log("heavy files:", candidates.length, "total MB:", (candidates.reduce((s, c) => s + c.bytes, 0) / 1048576).toFixed(2));
for (const c of candidates.sort((a, b) => b.bytes - a.bytes)) console.log("  ", (c.bytes / 1048576).toFixed(2) + " MB", c.key);
console.log("inline piece payloads:", piecePlan.planned.length, "total MB:", (piecePlan.totalBytes / 1048576).toFixed(2));

if (!apply) {
  console.log("dry run only. Re-run with --apply to upload, and add --remove-local to delete verified local copies.");
  process.exit(0);
}
if (!storage.enabled) {
  console.error("CORE_CREATIONS_GITHUB_TOKEN is not set; nothing uploaded.");
  process.exit(1);
}

let failed = 0;
for (let i = 0; i < candidates.length; i += 10) {
  const batch = candidates.slice(i, i + 10);
  const r = await storage.offloadLocalFiles(batch.map((c) => ({ ...c, removable: removeLocal && c.removable !== false })), { removeLocal, message: "Offload existing files from /data" });
  if (!r.ok) { console.error("upload failed:", r.reason || JSON.stringify(r)); failed++; break; }
  for (const x of r.results) {
    console.log(x.verified ? "verified" : "NOT VERIFIED", x.removed ? "removed locally" : "kept locally", x.key);
    if (!x.verified) failed++;
  }
}
const pr = await offloadPieces(storage, studio, { minBytes: Math.min(minBytes, 64 * 1024), dryRun: false });
console.log("piece payloads:", pr.ok ? JSON.stringify(pr.stripped || []) : JSON.stringify(pr));
if (!pr.ok && !pr.skipped) failed++;
console.log("housekeeping:", JSON.stringify(runHousekeeping(dataDir)));
process.exit(failed ? 1 : 0);
