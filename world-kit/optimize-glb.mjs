#!/usr/bin/env node
// optimize-glb.mjs : compress a Blender .glb with meshoptimizer (EXT_meshopt_compression)
// and optionally simplify meshes, so realistic worlds load fast in the browser.
//   node /app/world-kit/optimize-glb.mjs input.glb output.glb [--simplify 0.5] [--texture-size 2048]
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { meshopt, simplify, dedup, prune, weld, textureCompress } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from "meshoptimizer";

const args = process.argv.slice(2);
const files = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
if (files.length < 2) {
  console.error("usage: node optimize-glb.mjs input.glb output.glb [--simplify 0.5] [--texture-size 2048]");
  process.exit(2);
}
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const doc = await io.read(files[0]);
const steps = [dedup(), prune(), weld()];
const ratio = opt("--simplify") ? Number(opt("--simplify")) : null;
if (ratio && ratio > 0 && ratio < 1) steps.push(simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.001 }));
steps.push(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
await doc.transform(...steps);
doc.createExtension(EXTMeshoptCompression).setRequired(true);
await io.write(files[1], doc);
const fs = await import("node:fs");
console.log(JSON.stringify({ ok: true, input: files[0], output: files[1], inputBytes: fs.statSync(files[0]).size, outputBytes: fs.statSync(files[1]).size }));
