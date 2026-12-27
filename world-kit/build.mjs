// Builds browser IIFE bundles of the 3D realism kit into vendor/.
// three.js addons are wired to the page's global THREE (vendor/three.min.js, r187).
import { build } from "../world-kit/node_modules/esbuild/lib/main.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.join(here, "..", "vendor");
const threeRoot = path.join(here, "node_modules", "three");

const threeGlobalPlugin = {
  name: "three-global",
  setup(b) {
    b.onResolve({ filter: /^three$/ }, () => ({ path: "three-global", namespace: "three-global" }));
    b.onLoad({ filter: /.*/, namespace: "three-global" }, () => ({ contents: "module.exports = globalThis.THREE;", loader: "js" }));
    b.onResolve({ filter: /^three\// }, (args) => ({ path: path.join(threeRoot, args.path.slice("three/".length)) }));
  },
};

const targets = [
  ["src/fastnoise-entry.js", "FastNoiseLite", "fastnoise-lite.js"],
  ["src/meshopt-entry.js", "Meshopt", "meshoptimizer.js"],
  ["src/recast-entry.js", "RecastNavigation", "recast-navigation.js"],
  ["src/rapier-entry.js", "RAPIER", "rapier3d.js"],
  ["src/postfx-entry.js", "THREE_POSTFX", "three-postfx.js"],
];

for (const [entry, globalName, out] of targets) {
  await build({
    entryPoints: [path.join(here, entry)],
    bundle: true,
    format: "iife",
    globalName,
    platform: "browser",
    target: "es2020",
    minify: true,
    legalComments: "inline",
    plugins: [threeGlobalPlugin],
    outfile: path.join(vendor, out),
    logLevel: "warning",
    banner: { js: "/* " + out + " : bundled for The Singularity Core 3D realism world kit */" },
  });
  console.log("built", out);
}
