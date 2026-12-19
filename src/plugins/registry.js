// Single source of truth for all 14 connected/wired plugins and engines available to The Singularity Mind.
// Detects live runtime status honestly: "active" | "container-ready" | "needs-key".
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
  const hasXai = Boolean(env.XAI_API_KEY);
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
  const hasWebVendors = existsSync(path.join(resolvedVendor, "three.min.js")) && existsSync(path.join(resolvedVendor, "phaser.min.js"));

  const plugins = [
    {
      id: "xai-grok-brain",
      name: "xAI Grok Brain & Vision",
      category: "Core AI & Media",
      engine: "grok-4.7 / grok-4.3",
      description: "Autonomous reasoning, tool orchestration, code generation, and visual self-review.",
      status: hasXai ? "active" : "needs-key",
      envVars: ["XAI_API_KEY"],
      tool: "agent-loop / inspect_creation",
    },
    {
      id: "xai-media",
      name: "xAI Image & Video",
      category: "Core AI & Media",
      engine: "grok-imagine-image-2.0 / video-1.5",
      description: "High-craft visual artwork, textures, concept renders, and short video clips.",
      status: hasXai ? "active" : "needs-key",
      envVars: ["XAI_API_KEY"],
      tool: "generate_image / generate_video",
    },
    {
      id: "meshy-tripo-3d",
      name: "Meshy / Tripo3D",
      category: "3D Worlds & Modeling",
      engine: meshy.provider || "meshy-v2 / tripo3d-v2",
      description: "AI text-to-3D generation for textured .glb and .fbx characters, architecture, and props.",
      status: meshy.status,
      envVars: ["MESHY_API_KEY", "TRIPO_API_KEY"],
      tool: "generate_3d_model",
    },
    {
      id: "blockade-skybox",
      name: "Blockade Skybox AI",
      category: "3D Worlds & Modeling",
      engine: "blockade-skybox-v1",
      description: "360-degree equirectangular 3D world environments and seamless sky domes.",
      status: skybox.status,
      envVars: ["BLOCKADE_API_KEY"],
      tool: "generate_skybox",
    },
    {
      id: "headless-blender",
      name: "Headless Blender",
      category: "3D Worlds & Modeling",
      engine: "blender / bpy",
      description: "Programmatic 3D scenes, physically lit renders, custom geometry, and .glb export.",
      status: hasBlender ? "active" : "container-ready",
      envVars: [],
      tool: "blender_run",
    },
    {
      id: "godot-4-wasm",
      name: "Godot 4 HTML5/WASM",
      category: "Games & Interactive",
      engine: "godot-4-headless",
      description: "Full 2D and 3D physics games exported to single-threaded browser WebAssembly.",
      status: hasGodot ? "active" : "container-ready",
      envVars: [],
      tool: "run_command / publish_creation",
    },
    {
      id: "web-engines",
      name: "Three.js + Phaser 3 + Ink",
      category: "Games & Interactive",
      engine: "three.js / phaser-3 / inkjs",
      description: "Interactive WebGL 3D scenes, 2D arcade games, and branching interactive fiction.",
      status: hasWebVendors ? "active" : "container-ready",
      envVars: [],
      tool: "write_file / publish_creation",
    },
    {
      id: "roblox-builder",
      name: "Roblox Builder",
      category: "Games & Interactive",
      engine: "Rojo v7.8.0 + Luau Safety Gate",
      description: "Builds .rbxl Roblox places from Luau with static safety scanning and optional Open Cloud publish.",
      status: hasRojo ? "active" : "container-ready",
      envVars: ["ROBLOX_OPEN_CLOUD_KEY (optional)"],
      tool: "build_roblox_game",
    },
    {
      id: "openscad-trimesh",
      name: "OpenSCAD + Trimesh",
      category: "Print, Math, Shaders & Audio",
      engine: "openscad / trimesh / manifold3d",
      description: "Parametric CAD modeling and watertight .stl / .3mf files ready for real-world 3D printing.",
      status: hasOpenScad ? "active" : "container-ready",
      envVars: [],
      tool: "run_command / publish_creation",
    },
    {
      id: "manim-ffmpeg",
      name: "Manim + FFmpeg",
      category: "Print, Math, Shaders & Audio",
      engine: "manim / ffmpeg",
      description: "Programmatic animated math, physics, and technical explainer videos.",
      status: hasManim ? "active" : "container-ready",
      envVars: [],
      tool: "run_command / publish_creation",
    },
    {
      id: "glsl-shader-studio",
      name: "GLSL Shader Studio",
      category: "Print, Math, Shaders & Audio",
      engine: "moderngl / ffmpeg",
      description: "Headless GPU/OSMesa raymarched fractals, signed-distance fields, and procedural shader loops.",
      status: hasModerngl ? "active" : "container-ready",
      envVars: [],
      tool: "run_command / publish_creation",
    },
    {
      id: "audio-synth",
      name: "FluidSynth + Tone.js",
      category: "Print, Math, Shaders & Audio",
      engine: "fluidsynth / pretty_midi / mind-audio",
      description: "Procedural MIDI synthesis, ambient soundtracks, and interactive Web Audio instruments.",
      status: hasFluidsynth ? "active" : "container-ready",
      envVars: [],
      tool: "run_command / write_file",
    },
    {
      id: "python-ml-sim",
      name: "Python ML & Sim Lab",
      category: "ML, Research & On-Chain",
      engine: "numpy / scipy / mesa / pytorch hook",
      description: "Artificial life, cellular automata, scientific simulations, and small offline model experiments.",
      status: hasNumpy ? "active" : "container-ready",
      envVars: [],
      tool: "run_command / publish_creation",
    },
    {
      id: "research-solana-github",
      name: "Research + Solana + GitHub",
      category: "ML, Research & On-Chain",
      engine: "arXiv / HN / Solana Memo / @thesingularitymind",
      description: "Live scientific and tech research, SHA-256 Solana on-chain anchoring, and autonomous GitHub repos.",
      status: "active",
      envVars: ["JOURNAL_PRIVATE_KEY (for live chain tx)"],
      tool: "web_research / publish_creation",
    },
  ];

  const counts = {
    active: plugins.filter((p) => p.status === "active").length,
    containerReady: plugins.filter((p) => p.status === "container-ready").length,
    needsKey: plugins.filter((p) => p.status === "needs-key").length,
  };

  return {
    total: plugins.length,
    counts,
    plugins,
    checkedAt: new Date().toISOString(),
  };
}
