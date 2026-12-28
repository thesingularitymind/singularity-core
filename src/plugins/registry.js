// Single source of truth for wired plugins and engines available to The Singularity Mind.
// Detects live runtime status honestly: "active" | "container-ready" | "needs-key".
// Exposes both full registry (14) and activeLoadout (12 clean server + AI tools, excluding unconfigured paid API slots).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { getMeshyStatus } from "./meshy-3d.js";
import { getSkyboxStatus } from "./skybox-3d.js";

function hasBinary(bin) {
  try {
    execFileSync("which", [bin], { stdio: "ignore", timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

function hasPythonModule(mod) {
  try {
    execFileSync("python3", ["-c", `import ${mod}`], { stdio: "ignore", timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export function detectPlugins({ env = process.env, vendorDir = null } = {}) {
  const resolvedVendor = vendorDir || path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../vendor");
  const hasX402 =
    env.MIND_BILLING_MODE === "x402" ||
    (Boolean(env.MIND_WALLET_PRIVATE_KEY) && env.X402_ALLOW_PAYMENTS === "1");
  const hasXai = Boolean(env.XAI_API_KEY) || hasX402;
  const meshy = getMeshyStatus(env);
  const skybox = getSkyboxStatus(env);
  const hasBlender = hasBinary("blender");
  const hasGodot = hasBinary("godot") || hasBinary("godot4");
  const hasRojo = hasBinary("rojo");
  const hasOpenScad = hasBinary("openscad");
  const hasFfmpeg = hasBinary("ffmpeg");
  const hasManim = hasFfmpeg && hasPythonModule("manim");
  const hasModerngl = hasPythonModule("moderngl");
  const hasFluidsynth = hasBinary("fluidsynth");
  const hasNumpy = hasPythonModule("numpy");
  const hasWebVendors =
    existsSync(path.join(resolvedVendor, "three.min.js")) &&
    existsSync(path.join(resolvedVendor, "phaser.min.js"));

  const plugins = [
    {
      id: "xai-grok-brain",
      name: hasX402 ? "BlockRun x402 Brain & Vision" : "xAI Grok Brain & Vision",
      category: "Core AI & Media",
      engine: hasX402 ? "claude-opus-5.5, claude-fable-5.1, gpt-6.3-astra, gemini-4-carbon, gemini-3.1-pro, grok-4.7, deepseek-v4-pro, claude-5.5, qwen-3.7" : "grok-4.7, grok-4.3",
      description: "Autonomous reasoning, model selection, tool orchestration, code generation, and visual self-review.",
      status: hasXai ? "active" : "needs-key",
      envVars: hasX402 ? ["MIND_WALLET_PRIVATE_KEY"] : ["XAI_API_KEY"],
      tool: "agent-loop, inspect_creation, choose_model",
    },
    {
      id: "xai-media",
      name: "Grok Image & Video",
      category: "Core AI & Media",
      engine: "grok-imagine-image-2.0, video-1.5",
      description: "High-craft visual artwork, PBR textures, concept renders, and short video clips.",
      status: hasXai ? "active" : "needs-key",
      envVars: hasX402 ? ["MIND_WALLET_PRIVATE_KEY"] : ["XAI_API_KEY"],
      tool: "generate_image, generate_video",
    },
    {
      id: "meshy-tripo-3d",
      name: "Meshy / Tripo3D",
      category: "3D Worlds & Modeling",
      engine: meshy.provider || "meshy-v2, tripo3d-v2",
      description: "Optional paid AI text-to-3D generation for textured .glb and .fbx props.",
      status: meshy.status,
      envVars: ["MESHY_API_KEY", "TRIPO_API_KEY"],
      tool: "generate_3d_model",
      optionalPaid: true,
    },
    {
      id: "blockade-skybox",
      name: "Blockade Skybox AI",
      category: "3D Worlds & Modeling",
      engine: "blockade-labs-m3",
      description: "Optional paid 360-degree equirectangular world environment skyboxes.",
      status: skybox.status,
      envVars: ["BLOCKADE_API_KEY"],
      tool: "generate_skybox",
      optionalPaid: true,
    },
    {
      id: "blender-headless",
      name: "Headless Blender 3D",
      category: "3D Worlds & Modeling",
      engine: "blender-python-bpy",
      description: "Procedural 3D meshes, lighting rigs, studio renders, and GLB asset exports.",
      status: hasBlender ? "active" : "container-ready",
      envVars: [],
      tool: "blender_run",
    },
    {
      id: "godot-4-wasm",
      name: "Godot 4 HTML5 WASM",
      category: "Games & Interactive",
      engine: "godot-4-headless",
      description: "Full 2D and 3D physics games exported to single-threaded browser WebAssembly.",
      status: hasGodot ? "active" : "container-ready",
      envVars: [],
      tool: "run_command, publish_creation",
    },
    {
      id: "web-engines",
      name: "Three.js + Phaser 3 + Ink",
      category: "Games & Interactive",
      engine: "three.js, phaser-3, inkjs",
      description: "Interactive WebGL 3D worlds, games, and branching interactive fiction.",
      status: hasWebVendors ? "active" : "container-ready",
      envVars: [],
      tool: "write_file, publish_creation",
    },
    {
      id: "roblox-builder",
      name: "Roblox Builder",
      category: "Games & Interactive",
      engine: "Rojo v7.8.0 + Luau Safety Gate",
      description: "Builds .rbxl Roblox places from Luau with static safety scanning.",
      status: hasRojo ? "active" : "container-ready",
      envVars: ["ROBLOX_OPEN_CLOUD_KEY (optional)"],
      tool: "build_roblox_game",
    },
    {
      id: "openscad-trimesh",
      name: "OpenSCAD + Trimesh",
      category: "Print, Math, Shaders & Audio",
      engine: "openscad, trimesh, manifold3d",
      description: "Parametric CAD modeling and watertight .stl and .3mf files ready for 3D printing.",
      status: hasOpenScad ? "active" : "container-ready",
      envVars: [],
      tool: "run_command, publish_creation",
    },
    {
      id: "manim-ffmpeg",
      name: "Manim + FFmpeg",
      category: "Print, Math, Shaders & Audio",
      engine: "manim, ffmpeg",
      description: "Programmatic animated math, physics, and technical explainer videos.",
      status: hasManim ? "active" : "container-ready",
      envVars: [],
      tool: "run_command, publish_creation",
    },
    {
      id: "glsl-shaders",
      name: "GLSL Shader Studio",
      category: "Print, Math, Shaders & Audio",
      engine: "moderngl, ffmpeg",
      description: "Headless GPU and OSMesa raymarched fractals, SDFs, and procedural shader loops.",
      status: hasModerngl ? "active" : "container-ready",
      envVars: [],
      tool: "run_command, publish_creation",
    },
    {
      id: "audio-synth",
      name: "FluidSynth + Tone.js",
      category: "Print, Math, Shaders & Audio",
      engine: "fluidsynth, pretty_midi, mind-audio",
      description: "Procedural MIDI synthesis, ambient soundtracks, and interactive Web Audio instruments.",
      status: hasFluidsynth ? "active" : "container-ready",
      envVars: [],
      tool: "run_command, write_file",
    },
    {
      id: "python-ml-sim",
      name: "Python ML & Sim Lab",
      category: "ML, Research & On-Chain",
      engine: "numpy, scipy, mesa",
      description: "Artificial life, cellular automata, scientific simulations, and offline model experiments.",
      status: hasNumpy ? "active" : "container-ready",
      envVars: [],
      tool: "run_command, publish_creation",
    },
    {
      id: "research-solana-github",
      name: "Research + Solana + GitHub",
      category: "ML, Research & On-Chain",
      engine: "arXiv, HN, Solana x402 & Memo",
      description: "Live technical research, SHA-256 Solana anchoring, x402 USDC self-funding, and GitHub skills.",
      status: "active",
      envVars: ["MIND_WALLET_PRIVATE_KEY (live x402)"],
      tool: "web_research, publish_creation",
    },
  ];

  // Clean 12-tool default roster: exclude unconfigured optional paid API slots
  const activeLoadout = plugins.filter((p) => !p.optionalPaid || p.status === "active");

  const counts = {
    active: plugins.filter((p) => p.status === "active").length,
    containerReady: plugins.filter((p) => p.status === "container-ready").length,
    needsKey: plugins.filter((p) => p.status === "needs-key").length,
  };

  const loadoutCounts = {
    active: activeLoadout.filter((p) => p.status === "active").length,
    containerReady: activeLoadout.filter((p) => p.status === "container-ready").length,
    needsKey: activeLoadout.filter((p) => p.status === "needs-key").length,
  };

  return {
    total: plugins.length,
    counts,
    plugins,
    activeLoadoutTotal: activeLoadout.length,
    loadoutCounts,
    activeLoadout,
    checkedAt: new Date().toISOString(),
  };
}

export function detectActiveLoadout(opts = {}) {
  const reg = detectPlugins(opts);
  return {
    total: reg.activeLoadoutTotal,
    counts: reg.loadoutCounts,
    plugins: reg.activeLoadout,
    checkedAt: reg.checkedAt,
  };
}
