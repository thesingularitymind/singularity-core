// Sandboxed local tools registry (<dataDir>/tools/).
// Allows the Mind to author, safety-check, test in a restricted node:vm context, register, and reuse its own helper generators.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { checkToolSafety } from "../safety-gate.js";

function registryPath(dataDir) {
  const dir = path.join(dataDir, "tools");
  mkdirSync(dir, { recursive: true });
  return { dir, regFile: path.join(dir, "registry.json") };
}

export function listTools(dataDir) {
  const { regFile } = registryPath(dataDir);
  return existsSync(regFile) ? JSON.parse(readFileSync(regFile, "utf8")) : [];
}

export function runToolSource(source, input = {}, { timeoutMs = 500 } = {}) {
  const safety = checkToolSafety(source);
  if (!safety.pass) {
    return { ok: false, blocked: true, safety, error: "Tool failed safety gate" };
  }
  try {
    // Strictly isolated VM context: only Math, JSON, Array, Object, Number, String, Date (read-only) + input
    const sandbox = Object.create(null);
    sandbox.input = structuredClone(input);
    sandbox.result = null;
    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });
    const wrapped = '"use strict";\n' + source + '\nif (typeof run !== "function") throw new Error("Tool must define function run(input)");\nresult = run(input);';
    const script = new vm.Script(wrapped, { filename: "mind-self-tool.vm.js" });
    script.runInContext(context, { timeout: timeoutMs });
    return { ok: true, blocked: false, safety, output: structuredClone(context.result) };
  } catch (err) {
    return { ok: false, blocked: false, safety, error: String(err?.message || err) };
  }
}

export function registerTool(dataDir, { name, description, source, sampleInput = {}, version = 1 }) {
  const cleanName = String(name || "").toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/^-+|-+$/g, "");
  if (!cleanName) return { ok: false, error: "Invalid tool name" };

  const testRun = runToolSource(source, sampleInput);
  if (!testRun.ok) {
    return { ok: false, blocked: !!testRun.blocked, safety: testRun.safety, error: testRun.error };
  }

  const { dir, regFile } = registryPath(dataDir);
  const fileName = `${cleanName}.js`;
  writeFileSync(path.join(dir, fileName), source, "utf8");

  const list = listTools(dataDir);
  const idx = list.findIndex((t) => t.name === cleanName);
  const entry = {
    name: cleanName,
    description: String(description || "").slice(0, 240),
    file: fileName,
    version: idx >= 0 ? (list[idx].version || 1) + 1 : version,
    sampleOutputPreview: JSON.stringify(testRun.output).slice(0, 180),
    updatedAt: new Date().toISOString(),
  };
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  writeFileSync(regFile, JSON.stringify(list, null, 2));

  return { ok: true, tool: entry, testOutput: testRun.output };
}

export function invokeTool(dataDir, name, input = {}) {
  const { dir } = registryPath(dataDir);
  const list = listTools(dataDir);
  const meta = list.find((t) => t.name === name);
  if (!meta) return { ok: false, error: `Tool not found: ${name}` };
  const source = readFileSync(path.join(dir, meta.file), "utf8");
  return runToolSource(source, input);
}

// Built-in starter tool the Mind can author on its first self-tool cycle
export function buildStarterPaletteTool() {
  return {
    name: "ember-orbit-palette",
    description: "Generates deterministic amber-and-black orbital coordinates and color stops seeded by live burn stats.",
    sampleInput: { seed: 248150, count: 8 },
    source: `function run(input) {
  let s = Math.abs(Math.floor(Number(input.seed || 42))) || 1;
  const count = Math.min(32, Math.max(3, Math.floor(Number(input.count || 8))));
  const next = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const colors = ["#FF8A2B", "#FFE2B8", "#E8641B", "#FFB547", "#A8340A", "#FFF4E8"];
  const nodes = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + next() * 0.35;
    const radius = 0.22 + next() * 0.68;
    nodes.push({
      index: i,
      x: Number((0.5 + Math.cos(angle) * radius * 0.45).toFixed(4)),
      y: Number((0.5 + Math.sin(angle) * radius * 0.45).toFixed(4)),
      radius: Number((3 + next() * 9).toFixed(2)),
      color: colors[i % colors.length],
    });
  }
  return { seed: input.seed || 42, count: nodes.length, nodes };
}`,
  };
}
