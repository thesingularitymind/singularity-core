import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { bundleCreationHtml, repairNoFetchStub } from "../src/vendor-bundle.js";
import { checkSafety } from "../src/safety-gate.js";

const stub = 'window.__noFetch=function(){return Promise.reject(new Error("network disabled"))};';
const fixed = repairNoFetchStub(stub);
assert.notEqual(fixed, stub);
assert.match(fixed, /return fetch\(u,o\)/);

const dir = mkdtempSync(path.join(tmpdir(), "mind-glb-"));
mkdirSync(path.join(dir, "walk"));
writeFileSync(path.join(dir, "walk", "avatar.glb"), Buffer.from("glTF\u0002\u0000\u0000\u0000", "latin1"));
writeFileSync(path.join(dir, "walk", "three.min.js"), stub + "var THREE={};");
const html = `<html><head></head><body><script src="./three.min.js"></script><script>loader.load("./avatar.glb");</script></body></html>`;
const b = bundleCreationHtml(html, { projectDir: dir, entryDir: path.join(dir, "walk"), projectRoot: dir });
assert.ok(b.inlinedVendors.includes("./three.min.js"));
assert.ok(b.inlinedAssets.includes("./avatar.glb"));
assert.match(b.html, /data:model\/gltf-binary;base64,/);
assert.ok(!b.html.includes(stub));
assert.match(b.html, /connect-src data: blob:/);

// base64 payload containing the reported false positive passes
const blob = "QUJD".repeat(40) + "fAgyv9qELj9j" + "REVG".repeat(40);
assert.equal(checkSafety({ title: "w", sourceHtml: `<html><body><script>const __GLB={"avatar.glb":"${blob}"};</script></body></html>` }).pass, true);
assert.equal(checkSafety({ title: "w", sourceHtml: `<img src="data:image/png;base64,${blob}">` }).pass, true);
// binary bytes decoded as text pass
const bin = Buffer.concat([Buffer.from("\x00\x00\x00 ftypisom", "latin1"), Buffer.alloc(5000, 0x9a), Buffer.from("lfg fAgyv9qELj9j", "latin1")]).toString("utf8");
assert.equal(checkSafety({ title: "v", body: bin }).pass, true);
// real slurs in readable text are still caught
for (const t of ["you are a retard", "faggot", "nigger"]) {
  const r = checkSafety({ title: "t", body: t });
  assert.equal(r.pass, false, t);
  assert.ok(r.reasons.some((x) => x.code === "NO_HATE_OR_SLURS"), t);
}
console.log("local-assets-and-safety tests passed");
