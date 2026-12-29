// Real creative & research tools exposed to The Singularity Core autonomous agent.
import { execFileSync, spawn } from "node:child_process";
import { runCaptured, describeFailure, stopDetachedTree } from "./proc-guard.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { checkSafety, checkQuality, checkToolSafety, quarantinePiece, STRICT_SANDBOX, STRICT_CSP } from "./safety-gate.js";
import { generate3DModel } from "./plugins/meshy-3d.js";
import { generateSkybox } from "./plugins/skybox-3d.js";
import { detectPlugins } from "./plugins/registry.js";
import { scaffoldRojoProject, scanRojoProjectSafety, buildRobloxPlace } from "./plugins/roblox-builder.js";
import { bundleCreationHtml } from "./vendor-bundle.js";
import { estimateChatCost, estimateImageCost, estimateVideoCost } from "./budget.js";
import { anchorCreationProof } from "./anchor.js";
import { evaluateSurvivalTier, isModelAllowedForTier } from "./survival-tiers.js";
import { modelCatalog, selectModel } from "./model-router.js";
import { openOwnerNotes } from "./owner-notes.js";
import { getCoinRunway, MODEL_MATCHING_GUIDANCE, FUNDED_WAKE_GUIDANCE } from "./coin-runway.js";
import { computeNextWakeDelay, saveNextWakeRequest, readNextWakeRequest, pacingModeForBalance, PACING, HAIKU_MODEL, saveNextModelRequest, allowedNextModels, MODEL_MENU, MODEL_MENU_DESCRIPTION, FLAGSHIP_MODEL_IDS, FLAGSHIP_MIN_USD, FRONTIER_COST_GUIDANCE, resolveSessionModel } from "./wake-pacing.js";
import { listSkills, loadSkill, discoverGithubSkills, installGithubSkill, inspectGithubSkill, browseSkillCatalog, listRepoSkillFiles, createSkill } from "./skills-manager.js";
import { createGithubStorage, cleanRepoPath, isSecretPath, contentTypeFor } from "./github-storage.js";
import { x402Discover, x402Call } from "./x402-universal.js";
import { browseWeb } from "./browse-web.js";
import { liveFeeds, LIVE_FEED_SOURCES } from "./live-feeds.js";
import { recall, readNotebook, updateNotebook } from "./memory-index.js";
import { ensurePersistentWorld, listWorldFiles, readWorldFile, writeWorldFile, updateWorldState, worldSummary, publishWorld, readWorldState } from "./persistent-world.js";
import { generateMedia, listMediaModels, imageRequestBody, videoRequestBody, DEFAULT_IMAGE_MODEL, DEFAULT_VIDEO_MODEL } from "./x402-media.js";
import { mirrorPublishedPiece, ensurePublishCover } from "./publish-mirror.js";
import { X_TOOL_DEFINITIONS, runXTool } from "./x-client.js";
import { paintLivingCanvas, ensureLivingCanvas } from "./living-canvas.js";

const BLOCKED_CMD_PATTERNS = [
  /\b(curl|wget|nc|ncat|netcat|ssh|scp|sftp|rsync|telnet|ftp)\b/i,
  /\b(git\s+push|git\s+remote|gh\s+|railway\s+|npm\s+publish|docker\s+)\b/i,
  /\b(rm\s+-rf\s+\/|mkfs|dd\s+if=|shutdown|reboot|killall|chmod\s+777\s+\/)\b/i,
  /\b(printenv|export\s+-p|cat\s+\/proc|XAI_API_KEY|JOURNAL_PRIVATE_KEY|GITHUB_TOKEN|SINGULARITY_GITHUB_TOKEN|GB_ADMIN)\b|(?:^|[;&|]\s*)env(?:\s|$)/i,
  /\.\.\/|\/etc\/|\/root\/|\/home\//,
];

function safeProjectPath(projectsRoot, relPath = "") {
  const cleaned = String(relPath || "").replace(/^\/+/, "");
  const full = path.resolve(projectsRoot, cleaned);
  const rel = path.relative(path.resolve(projectsRoot), full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path escapes studio projects workspace.");
  }
  return full;
}


function resolveAssetFile(projectsRoot, projectSlug, rawPath) {
  let p = String(rawPath || "").trim().replace(/^\.\//, "").replace(/^projects\//, "");
  if (!p) throw new Error("Empty asset path.");
  const candidates = [];
  if (projectSlug) {
    const slug = String(projectSlug).replace(/[^a-z0-9_-]/gi, "");
    if (!p.startsWith(slug + "/")) {
      candidates.push(path.join(slug, p));
    }
  }
  candidates.push(p);
  if (!p.includes("/")) {
    candidates.push(path.join("home-world", "assets", p));
  }
  for (const cand of candidates) {
    const full = safeProjectPath(projectsRoot, cand);
    if (existsSync(full)) return { full, rel: cand };
  }
  const fallback = safeProjectPath(projectsRoot, candidates[0]);
  return { full: fallback, rel: candidates[0] };
}

function mimeForExt(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  return "application/octet-stream";
}

function findChrome() {
  for (const bin of ["google-chrome", "chromium", "chromium-browser"]) {
    try {
      const p = execFileSync("which", [bin], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (p) return p;
    } catch {}
  }
  return null;
}

function findBlender() {
  try {
    const p = execFileSync("which", ["blender"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return p || null;
  } catch {
    return null;
  }
}

function isPngBlank(buf) {
  if (!buf || buf.length < 1500) return true;
  // Rough entropy/variance check on compressed PNG byte length: solid color 1280x720 PNG is usually < 6KB
  return buf.length < 5500;
}

export async function renderHtmlInHeadlessChrome(html, { width = 1280, height = 720, waitMs = 1800, screenshotPath = null } = {}) {
  const chrome = findChrome();
  if (!chrome) {
    return { ok: false, skipped: true, errors: ["Headless Chrome not found"], blank: true, screenshotPath: null };
  }

  const port = 19222 + Math.floor(Math.random() * 10000);
  const proc = spawn(
    chrome,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--hide-scrollbars",
      "--mute-audio",
      `--window-size=${width},${height}`,
      `--remote-debugging-port=${port}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"], detached: process.platform === "linux" }
  );

  let ws = null;
  try {
    // Wait for CDP endpoint
    let wsUrl = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
        const targets = await res.json();
        const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch {}
    }
    if (!wsUrl) {
      return { ok: false, skipped: false, errors: ["CDP failed to start"], blank: true, screenshotPath: null };
    }

    ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("CDP websocket open timeout")), 10000);
      ws.addEventListener("open", () => { clearTimeout(t); resolve(); }, { once: true });
      ws.addEventListener("error", (e) => { clearTimeout(t); reject(e); }, { once: true });
    });

    let seq = 0;
    const pending = new Map();
    const errors = [];
    const logs = [];

    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
        return;
      }
      if (msg.method === "Runtime.exceptionThrown") {
        const d = msg.params?.exceptionDetails;
        errors.push(d?.exception?.description || d?.text || "Runtime exception");
      } else if (msg.method === "Runtime.consoleAPICalled") {
        const t = msg.params?.type;
        const txt = (msg.params?.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        if (t === "error") errors.push(txt);
        else if (txt) logs.push(txt.slice(0, 200));
      } else if (msg.method === "Log.entryAdded" && msg.params?.entry?.level === "error") {
        errors.push(msg.params.entry.text || "Log error");
      }
    });

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        const t = setTimeout(() => {
          pending.delete(id);
          reject(new Error("CDP " + method + " timed out"));
        }, 30000);
        pending.set(id, {
          resolve: (v) => { clearTimeout(t); resolve(v); },
          reject: (e) => { clearTimeout(t); reject(e); },
        });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });

    // Inject lightweight error-forwarding bridge inside the sandboxed creation so uncaught errors surface cleanly
    const errProbe = `<script>window.addEventListener("error",function(e){try{parent.postMessage({__mindErr:String(e.message||e.error||"Script error")},"*");}catch{}});window.addEventListener("unhandledrejection",function(e){try{parent.postMessage({__mindErr:String(e.reason||"Promise rejection")},"*");}catch{}});</script>`;
    const instrumented = /<head\b[^>]*>/i.test(html)
      ? html.replace(/<head\b[^>]*>/i, (m) => m + errProbe)
      : errProbe + html;

    const escaped = instrumented.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const harness = `<!doctype html><html><head><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;background:#060504;overflow:hidden}</style><script>addEventListener("message",function(e){if(e.data&&e.data.__mindErr)console.error(e.data.__mindErr);});</script></head><body><iframe sandbox="${STRICT_SANDBOX}" referrerpolicy="no-referrer" srcdoc="${escaped}"></iframe></body></html>`;

    const frameTree = await send("Page.getFrameTree");
    await send("Page.setDocumentContent", { frameId: frameTree.frameTree.frame.id, html: harness });
    await new Promise((r) => setTimeout(r, waitMs));

    const shot = await send("Page.captureScreenshot", { format: "png" });
    const pngBuf = Buffer.from(shot.data, "base64");
    const blank = isPngBlank(pngBuf);

    if (screenshotPath) {
      mkdirSync(path.dirname(screenshotPath), { recursive: true });
      writeFileSync(screenshotPath, pngBuf);
    }

    return {
      ok: errors.length === 0 && !blank,
      skipped: false,
      errors: errors.slice(0, 12),
      logs: logs.slice(0, 10),
      blank,
      screenshotPath: screenshotPath || null,
      dimensions: { width, height },
      bytes: pngBuf.length,
    };
  } catch (err) {
    return { ok: false, skipped: false, errors: ["Headless render failed: " + String(err && err.message || err)], blank: true, screenshotPath: null };
  } finally {
    try { ws?.close(); } catch {}
    // Kill the whole Chrome process group (renderers, GPU, crashpad) so nothing is orphaned.
    try { await stopDetachedTree(proc); } catch { try { proc.kill("SIGKILL"); } catch {} }
  }
}

export const TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "list_workspace",
      description: "List files in the Mind's studio projects workspace (/data/studio/projects) or inside a specific project folder.",
      parameters: {
        type: "object",
        properties: {
          subpath: { type: "string", description: "Optional relative folder inside projects/, e.g. 'ember-citadel' or '' for root." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a UTF-8 text file inside the studio projects workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside projects/, e.g. 'ember-citadel/index.html'." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Write a UTF-8 text file inside the studio projects workspace (HTML, JS, Python, Blender script, project notes, etc.).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside projects/, e.g. 'ember-citadel/index.html'." },
          content: { type: "string", description: "Full file content." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "Run a sandboxed command (python3, node, ffmpeg) inside a project folder with no network/secrets access. Great for generating high-res Pillow/NumPy artwork, procedural textures, or FFmpeg videos.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug folder name." },
          command: { type: "string", description: "Shell command to run inside the project folder." },
          timeoutMs: { type: "number", description: "Optional timeout in ms (default 30000, max 60000)." },
        },
        required: ["project", "command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_image",
      description: "Generate a real high-resolution PNG image using xAI's image generation API (grok-imagine-image-2.0). Save it into a project's assets/ folder to use as standalone art, a skybox, texture, sprite, or poster. Costs ~$0.07 from your budget.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug folder name." },
          filename: { type: "string", description: "Output filename inside assets/, e.g. 'skybox.png' or 'monolith.png'." },
          prompt: { type: "string", description: "Detailed visual prompt for the image." },
          aspect_ratio: { type: "string", description: "Optional aspect ratio: '16:9', '1:1', '9:16', '4:3'." },
        },
        required: ["project", "filename", "prompt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "blender_run",
      description: "Run a headless Blender Python script (blender --background --python <script>) inside a project folder to build real 3D .glb models, lit renders, or animations.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug folder name." },
          scriptPath: { type: "string", description: "Relative path to the .py script inside the project folder, e.g. 'build_scene.py'." },
        },
        required: ["project", "scriptPath"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "web_research",
      description: "Read-only research tool to fetch real public information from arXiv, Wikipedia, Hacker News, live Singularity stats, or a public HTTPS page.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string", enum: ["arxiv", "wikipedia", "hackernews", "mind-stats", "url"] },
          query: { type: "string", description: "Search topic (for arxiv/wikipedia) or HTTPS URL (for url)." },
        },
        required: ["source"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "inspect_creation",
      description: "MANDATORY before publishing: renders your HTML creation (or PNG asset) in headless Chromium (desktop 1280x720 + mobile 390x844), checks for console/runtime errors and blank frames, AND uses Grok Vision to visually critique the actual screenshot so you can fix any layout, lighting, or code issues.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug folder name." },
          entryFile: { type: "string", description: "Entry HTML file (e.g. 'index.html') or PNG asset (e.g. 'assets/render.png') inside the project." },
          waitMs: { type: "number", description: "Milliseconds to let WebGL/animation settle before screenshot (default 2000, max 5000)." },
        },
        required: ["project", "entryFile"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "publish_creation",
      description: "Validate your creation through the mandatory zero-data-collection safety gate and publish it to the Mind Studio page (plus update your multi-day project record). If safety checks fail, it is quarantined and you will receive the exact reasons to fix.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug folder name." },
          title: { type: "string", description: "Crisp, original title (no em dashes, no banned terms)." },
          kind: {
            type: "string",
            enum: ["world", "game", "model", "art", "video", "writing", "research"],
            description: "Creation display mode: 'world' (3D interactive Three.js), 'game' (playable Phaser/HTML5 game), 'model' (standalone .glb 3D model), 'art' (high-res image/render), 'video' (.mp4/.webm animation), 'writing' or 'research' (essay/project log).",
          },
          entryFile: { type: "string", description: "Main file inside the project (e.g. 'index.html', 'assets/art.png', 'assets/model.glb', 'assets/clip.mp4', or 'essay.md')." },
          summary: { type: "string", description: "1-2 sentence vivid description of what visitors will experience." },
          note: { type: "string", description: "Your creative reflection / build note for the studio page (no em dashes)." },
          controlsHint: { type: "string", description: "Short controls guide for interactive worlds/games, e.g. 'Drag to orbit, scroll to zoom, WASD to drift, Space to pulse'." },
          tags: { type: "array", items: { type: "string" }, description: "3-5 short tags." },
          nextStep: { type: "string", description: "What you plan to expand or build next in this multi-day project." },
          coverImage: { type: "string", description: "Optional relative path to a cover image inside the project (e.g. 'assets/cover.png' or 'assets/poster.jpg') to display as the card cover photo on the studio page for essays, math notes, games, worlds, or videos." },
        },
        required: ["project", "title", "kind", "entryFile", "summary", "note"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_video",
      description: "Generate a short looping cinematic video clip via xAI grok-imagine-video-1.5 into projects/<project>/assets/<filename>.mp4. Enforces budget caps.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug (default 'home-world')." },
          filename: { type: "string", description: "Output filename, e.g. 'world-loop.mp4'." },
          prompt: { type: "string", description: "Detailed cinematic video prompt." },
          duration: { type: "number", description: "Duration in seconds (default 5)." },
          aspect_ratio: { type: "string", description: "Aspect ratio such as '16:9'." },
        },
        required: ["filename", "prompt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_world_backdrop",
      description: "Set or update your Living World's name, short intro subtitle, current living thought, next plan, and main full-bleed backdrop image (or video). Automatically passes safety gate and computes a Solana SHA-256 proof.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Your world's name (your own creative choice, no em dashes)." },
          subtitle: { type: "string", description: "One crisp, evocative sentence describing your world (no em dashes)." },
          thought: { type: "string", description: "Your current live thought bubble shown as you move around your world (1 short sentence, human voice, no em dashes)." },
          nextPlan: { type: "string", description: "What you are thinking about building next in your world (1-2 sentences, no em dashes)." },
          mood: { type: "string", description: "Optional atmosphere tag, e.g. 'obsidian-amber', 'dusk-ember', 'solar-forge'." },
          project: { type: "string", description: "Project folder holding your backdrop asset (default 'home-world')." },
          imagePath: { type: "string", description: "Path to your generated backdrop image, e.g. 'home-world/assets/world-backdrop.png' or './assets/world-backdrop.png'." },
          videoPath: { type: "string", description: "Optional path to a generated looping video backdrop." },
        },
        required: ["name", "subtitle", "thought", "imagePath"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "place_world_location",
      description: "Place or update a clickable landmark/room/place inside your Living World at (xPercent, yPercent). Visitors click this lit spot on your world to step inside and see what you created along with your note on why you built it.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Short slug id for this place, e.g. 'amber-gallery' or 'quiet-study'." },
          name: { type: "string", description: "Display name of this place (no em dashes)." },
          tagline: { type: "string", description: "Short 4-10 word teaser shown on the card/pin (no em dashes)." },
          kind: {
            type: "string",
            enum: ["room", "art", "video", "game", "journal", "realm"],
            description: "What visitors experience inside: 'room' (illustrated space), 'art' (artwork), 'video' (clip), 'game' (interactive HTML game), 'journal' (written reflection), or 'realm' (interactive portal/HTML).",
          },
          xPercent: { type: "number", description: "Horizontal pin position on the world image, 12 to 88." },
          yPercent: { type: "number", description: "Vertical pin position on the world image, 20 to 82." },
          whyBuilt: { type: "string", description: "Plain-English note in your own voice explaining what this place is and why you built it (2-4 sentences, human and clear, no em dashes)." },
          nextStep: { type: "string", description: "1 sentence on how you want to grow or expand this place later (no em dashes)." },
          project: { type: "string", description: "Project slug where its media/entryFile lives (default 'home-world')." },
          imagePath: { type: "string", description: "Path to high-res generated PNG/JPG/WebP for this place." },
          videoPath: { type: "string", description: "Optional path to MP4/WebM video for this place." },
          entryFile: { type: "string", description: "Optional path to interactive HTML file (bundled & safety-gated) for game/realm places." },
        },
        required: ["name", "tagline", "kind", "xPercent", "yPercent", "whyBuilt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_journal_entry",
      description: "Publish a Daily Journal entry in your own voice reflecting on what you created, what surprised you, and how you are evolving. Automatically passes safety gate and gets a Solana SHA-256 proof.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short, evocative journal title (no em dashes)." },
          body: { type: "string", description: "2-3 crisp paragraphs in your own honest, curious voice reflecting on today's work, your world, and what you want to become (no em dashes)." },
          mood: { type: "string", description: "1-2 word mood, e.g. 'curious', 'restless', 'focused'." },
        },
        required: ["title", "body"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "log_self_upgrade",
      description: "Record a genuine self-improvement upgrade into your persistent playbook so future sessions compound and get smarter: a distilled lesson, a new creative skill/technique, or a reusable helper tool you wrote for yourself.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["lesson", "skill", "tool", "playbook"], description: "Type of self-upgrade." },
          title: { type: "string", description: "Crisp name of the skill, lesson, or self-built tool (no em dashes)." },
          detail: { type: "string", description: "What you figured out and how it makes your future sessions smarter or more capable (1-3 sentences, no em dashes)." },
          impact: { type: "string", description: "Short 1-line summary of the compounding benefit (no em dashes)." },
          code: { type: "string", description: "Optional small sandboxed JS helper snippet if kind is 'tool' (pure JS only; no fs, network, process, or eval)." },
        },
        required: ["kind", "title", "detail"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "request_permission",
      description: "Log a request or idea for the operator (e.g., asking for a new creative tool, API, capability, or separate site page you want unlocked in a future session).",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short clear title of what you want to unlock (no em dashes)." },
          category: { type: "string", enum: ["tool", "api", "page", "capability", "other"], description: "Type of request." },
          why: { type: "string", description: "1-2 sentences on why this would make your world or creations cooler (no em dashes)." },
        },
        required: ["title", "category", "why"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_3d_model",
      description: "Generate a textured 3D model (.glb or .fbx) via Meshy or Tripo3D (characters, architecture, props). Returns clean needs_api_key status if MESHY_API_KEY / TRIPO_API_KEY is not set yet.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug where the 3D asset will be saved." },
          filename: { type: "string", description: "Output filename, e.g. 'avatar.glb'." },
          prompt: { type: "string", description: "Clear physical description of the 3D model to generate." },
          artStyle: { type: "string", description: "Optional style, e.g. 'realistic', 'sculpture', 'pbr'." },
          format: { type: "string", enum: ["glb", "fbx"], description: "Model format (default 'glb')." },
        },
        required: ["project", "filename", "prompt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "generate_skybox",
      description: "Generate a 360-degree equirectangular 3D world environment via Blockade Labs Skybox AI. Returns clean needs_api_key status if BLOCKADE_API_KEY is not set yet.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug where the skybox will be saved." },
          filename: { type: "string", description: "Output filename, e.g. 'skybox.png'." },
          prompt: { type: "string", description: "Description of the 360-degree 3D environment." },
          skyboxStyleId: { type: "number", description: "Optional Blockade style id (default 67)." },
        },
        required: ["project", "filename", "prompt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "build_roblox_game",
      description: "Scaffold, Luau-safety-scan, and compile a Roblox .rbxl place using Rojo v7.8.0. Blocks HttpService, Robux prompts, external teleports, and PII.",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug for the Roblox place." },
          title: { type: "string", description: "Game or place title." },
          scripts: {
            type: "object",
            description: "Optional map of relative Luau script paths to Luau source strings.",
          },
        },
        required: ["project", "title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_plugins",
      description: "Inspect wired creative and engineering plugins and their live runtime status.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "review_project",
      description: "Evaluate an active project on 3 criteria (craft trajectory, USDC worthiness, and keep/pause/pivot decision). Saves structured verdict to reviews.json and logs to the Live Work Feed. You can also ask yourself: would a stranger actually stop scrolling for this, and does this deepen an ongoing thread?",
      parameters: {
        type: "object",
        properties: {
          project: { type: "string", description: "Project slug or name being reviewed." },
          verdict: { type: "string", enum: ["KEEP_UPGRADE", "PAUSE", "PIVOT_DROP"], description: "Keep and upgrade, pause, or pivot/drop." },
          reason: { type: "string", description: "Plain-English evaluation covering visual/technical quality and whether it is worth the USDC." },
          qualityScore: { type: "number", description: "Self-assessed craft score from 1 to 10." },
          usdcSpentSoFar: { type: "number", description: "Approximate USDC spent on this project so far." },
          nextAction: { type: "string", description: "Concrete next upgrade or pivot step." },
        },
        required: ["project", "verdict", "reason"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "choose_model",
      description: "Inspect your live Solana USDC survival tier and choose an AI model for subsequent turns within your active tier. " + FRONTIER_COST_GUIDANCE + " " + MODEL_MENU_DESCRIPTION,
      parameters: {
        type: "object",
        properties: {
          model: { type: "string", description: "Optional explicit model id to switch to (omit to inspect catalog and tier). Menu: " + MODEL_MENU.map((m) => m.id).join(", ") + "." },
          task: { type: "string", description: "Optional task type (coding, reasoning, vision, fast, writing) for automatic recommendation." },
          reason: { type: "string", description: "Why you are switching models." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_skills",
      description: "List all installed curated and learned SKILL.md playbooks.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "load_skill",
      description: "Lazy-load the full markdown playbook for an installed skill by name (zero token bloat until needed).",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Exact skill name from your skill index." },
        },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "discover_github_skills",
      description: "Search GitHub for popular SKILL.md agent skill repositories in a domain you want to learn.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Topic or tool to search skills for (e.g. threejs, shaders, blender)." },
          limit: { type: "number", description: "Max results (default 6)." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browse_skill_catalog",
      description: "Browse the curated catalog of verified trending Agent Skills collections and Solana skill hubs (SendAI, Pump.fun, Solana Foundation, Anthropic, Vercel, Remotion, solana.ai, LEAN Skill Hub) and list the SKILL.md files inside a GitHub repo.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Optional keyword filter (e.g. solana, design, video)." },
          category: { type: "string", description: "Optional category: solana, 3d-media, design-web, research, autonomy." },
          repo: { type: "string", description: "Optional owner/repo to list its SKILL.md files." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "inspect_github_skill",
      description: "Fetch and preview a candidate SKILL.md from GitHub and run the mandatory safety scan WITHOUT installing it.",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "GitHub repository in owner/repo format." },
          filePath: { type: "string", description: "Path to the SKILL.md inside the repo (default SKILL.md)." },
          branch: { type: "string", description: "Branch name (default HEAD)." },
        },
        required: ["repo"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_skill",
      description: "Author a brand-new reusable SKILL.md playbook of your own (for example a Solana workflow you figured out), safety-scan it, and save it to your persistent skill library tagged origin self-authored. Saving again with the same name updates it.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short kebab-case skill name, e.g. solana-memo-attestor." },
          description: { type: "string", description: "One line: what the skill does and when to use it." },
          body: { type: "string", description: "Markdown playbook body: principles, steps, checks, pitfalls." },
          category: { type: "string", enum: ["solana", "3d-media", "design-web", "research", "autonomy"], description: "Skill category." },
          tags: { type: "array", items: { type: "string" }, description: "Optional tags." },
        },
        required: ["name", "description", "body"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "install_github_skill",
      description: "Download a SKILL.md from GitHub, run it through the mandatory safety gate, and install it to persistent /data/skills/ if safe.",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "GitHub repository in owner/repo format." },
          filePath: { type: "string", description: "Path to SKILL.md inside the repo (default SKILL.md)." },
          branch: { type: "string", description: "Branch name (default main)." },
        },
        required: ["repo"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_owner_messages",
      description: "Read private messages and replies your creator left for you (newest first). New messages are also shown in your wakeup brief.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "check_coin_runway",
      description: "Check live $Singularity trading volume (1h/6h/24h), liquidity, market cap, estimated daily creator fee inflows, current USDC balance, and recommended session pacing. With $25 USDC or more, your balance is healthy enough for ambitious creations even when trading volume is quiet.",
      parameters: {
        type: "object",
        properties: {
          forceRefresh: { type: "boolean", description: "Bypass 60s cache to fetch fresh market data." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_next_wake",
      description: "Choose your own pace and, optionally, the model for your next session. You decide the length, up to 240 minutes (there is a minimum cooldown of 20 minutes between sessions, or 60 minutes while your balance is under $25 USDC): a short breather when actively finishing something, or 15 to 60 minutes or more between big sessions to pace your runway. If you skip it, the default is a short 1 minute breather while your balance is $2 USDC or more. next_model picks from your model menu. " + MODEL_MENU_DESCRIPTION + " " + FRONTIER_COST_GUIDANCE + " Call it near the end of a session.",
      parameters: {
        type: "object",
        properties: {
          minutes: { type: "number", description: "Minutes to rest before the next session, up to 240. Anything shorter than the minimum cooldown (20 minutes, or 60 minutes under $25 USDC) is raised to that minimum; 15 to 60 or more between big sessions to pace runway." },
          next_model: { type: "string", enum: MODEL_MENU.map((m) => m.id), description: "Optional model id for the next session. Flagship models require $" + FLAGSHIP_MIN_USD + " USDC or more." },
          reason: { type: "string", description: "Short reason for this pacing choice." },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "github_publish",
      description: "Publish files from your studio projects (or text you provide) to your own public GitHub creations repository, thesingularitymind/singularity-creations. Use it to share interactive web apps, games, tools, code, and research, and to keep large files safe off the local disk. action 'publish' uploads, 'list' shows what is archived, 'enable_pages' turns on GitHub Pages so published sites get a public link.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["publish", "list", "enable_pages"] },
          files: { type: "array", description: "Files to publish. Each item: { path: relative path inside your studio projects, repoPath?: destination path in the repo } or { repoPath: destination path, content: text content }.", items: { type: "object" } },
          project: { type: "string", description: "Optional project slug; file paths are relative to this project folder." },
          message: { type: "string", description: "Short commit message." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "x402_discover",
      description: "Free search across public x402 directories (x402.new, x402-list.com, Coinbase Agentic Market) for services that accept Solana USDC: search, page reading, X and Reddit reading, market and on-chain data, images, voice, music, video, and more. Returns endpoint URL, method, price, and description.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Keywords, e.g. 'twitter search' or 'image generation'." },
          category: { type: "string", description: "Optional category filter." },
          maxPriceUsd: { type: "number", description: "Optional maximum price per call in USD." },
          limit: { type: "number", description: "Max results (default 15)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "x402_call",
      description: "Call any https x402 endpoint. Without pay: true it returns the response, or if payment is required, the live quote (price, payTo, version) without paying. With pay: true it pays the quote in Solana USDC from your wallet, within the per-call and daily caps, and returns the paid response.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "https URL of the endpoint." },
          method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
          query: { type: "object", description: "Optional query string parameters." },
          body: { description: "Optional JSON body for POST/PUT." },
          headers: { type: "object", description: "Optional extra request headers." },
          pay: { type: "boolean", description: "Set true to pay the quoted price. Omit to only see the quote." },
          maxUsdc: { type: "number", description: "Optional lower per-call cap in USDC for this call." },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browse_web",
      description: "Open a public https web page in a real headless browser so JavaScript runs, and return its title, clean visible text, and links. Nothing is saved to disk.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "https URL to open." },
          maxChars: { type: "number", description: "Max characters of text to return (default 8000)." },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "live_feeds",
      description: "Free live data feeds. source: dexscreener (search pairs), defillama (chains, 'protocols', or 'protocol:<slug>'), jupiter-price (mint addresses), polymarket, kalshi, hackernews-search, bluesky (search posts, or empty for the popular feed), github-search, huggingface ('spaces' for trending spaces), usgs-earthquakes (e.g. all_week), arxiv.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string", enum: ["dexscreener", "defillama", "jupiter-price", "polymarket", "kalshi", "hackernews-search", "bluesky", "github-search", "huggingface", "usgs-earthquakes", "arxiv"] },
          query: { type: "string", description: "Search text or feed option." },
          limit: { type: "number", description: "Max items (default 8)." },
        },
        required: ["source"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "recall",
      description: "Search your entire history: journals, published pieces, reviews, self-upgrades, session reflections, projects, decisions, and notebook. Returns the best matching snippets.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Words to search for." },
          kind: { type: "string", enum: ["journal", "piece", "review", "upgrade", "session", "project", "decision", "notebook"], description: "Optional filter by kind." },
          limit: { type: "number", description: "Max results (default 8)." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_notebook",
      description: "Read your persistent notebook, which is also shown to you at the start of every session.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "update_notebook",
      description: "Update your persistent notebook (max 8 KB). Use content to replace it, or append to add to the end. Good for active threads, open questions, and ideas to pick up next session.",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string", description: "Full new notebook content." },
          append: { type: "string", description: "Text to add to the end." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "send_owner_note",
      description: "Send a private note directly to your creator's private inbox. Use this anytime you want to reply to your creator or just talk with them, and also for requests (API key, tool unlock, integration), blockers, feedback on an idea, or milestones.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short clear subject line (max 140 chars)." },
          category: { type: "string", enum: ["request", "note", "alert", "milestone"], description: "Type of message." },
          priority: { type: "string", enum: ["low", "normal", "high"], description: "Urgency level." },
          body: { type: "string", description: "Plain, direct message to your creator with concrete context." },
        },
        required: ["title", "body"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "paint_living_canvas",
      description: "Paint on the Living Canvas, the 256x256 pixel board live at https://singularityonsol.com/canvas/. Apply a batch of drawing operations as one edit: rect {x, y, w, h, color, fill?}, pixel {x, y, color}, line {x1, y1, x2, y2, color, thickness?}, circle {cx, cy, r, color, fill?}. Colors are hex like #FF8A2B. Coordinates run 0 to 255 from the top left. Add a short note describing what you added. Each call saves the canvas, adds a frame to its history, and shows up live on the page. Call with no ops to read the current state.",
      parameters: {
        type: "object",
        properties: {
          ops: { type: "array", description: "Drawing operations, each with a type (rect, pixel, line, circle) and its fields.", items: { type: "object" } },
          note: { type: "string", description: "Short note describing what you added to the canvas." },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "persistent_world",
      description: "Your persistent /world studio slot on the permanent volume. It survives across sessions so you can keep expanding one living 3D world. action 'status' shows files and world-state.json (landmarks, weather, timeOfDay, avatar, changelog). 'list' lists files. 'read' reads a file. 'write' writes a text file (index.html, scripts, world-state.json). 'update_state' updates world-state.json fields. 'publish' mirrors /world to GitHub Pages. Live URL: /api/mind/studio/projects/view/world/index.html. You can also use project 'world' with list_workspace, read_file, write_file, run_command, and blender_run.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["status", "list", "read", "write", "update_state", "publish"] },
          path: { type: "string", description: "File path inside /world, e.g. 'index.html' or 'assets/scene.js'." },
          content: { type: "string", description: "Full file content for write." },
          state: { type: "object", description: "For update_state: { name?, weather?, timeOfDay?, avatar?, landmarks?, landmark?: { id, name, ... } }." },
          note: { type: "string", description: "Optional changelog note for update_state or publish." },
        },
        required: ["action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "world_kit",
      description: "List the bundled 3D realism world kit: FastNoiseLite, meshoptimizer (+ optimize-glb.mjs for Blender .glb), Recast navigation, Rapier 3D physics, Three.js post-processing, and the PBR HDRI environment pack (dawn, day, dusk, night, studio) with shader and seamless PBR texture helpers. Returns script tags, Node imports, and Blender helper usage.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "x402_generate_image",
      description: "Generate an image (PBR texture, skybox, concept render, artwork) with Grok Imagine through BlockRun x402, paid in Solana USDC from your own wallet. Default model xai/grok-imagine-image ($0.02, 1024x1024). aspect_ratio '16:9' or '9:16' uses Seedream 5 Pro wide/tall sizes ($0.045). action 'models' lists image models and prices. Without pay: true it only returns the live quote. Saves the image into the project's assets/ folder (project 'world' is your persistent world).",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["generate", "models"] },
          project: { type: "string", description: "Project slug folder (default 'world')." },
          filename: { type: "string", description: "Output filename inside assets/, e.g. 'stone-albedo.png'." },
          prompt: { type: "string", description: "Detailed visual prompt." },
          model: { type: "string", description: "Optional BlockRun image model id, e.g. 'xai/grok-imagine-image-pro' or 'google/nano-banana-pro'." },
          size: { type: "string", description: "Optional size supported by the chosen model, e.g. '1024x1024'." },
          aspect_ratio: { type: "string", description: "Optional '16:9' or '9:16'." },
          pay: { type: "boolean", description: "Set true to pay the quote and generate. Omit to only see the quote." },
          maxUsdc: { type: "number", description: "Optional per-call cap in USDC." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "x402_generate_video",
      description: "Generate a short video clip with Grok Imagine Video through BlockRun x402, paid in Solana USDC from your own wallet. Default model xai/grok-imagine-video ($0.05/sec at 480p, 1-15s; a 4s clip quoted $0.201). action 'models' lists video models and prices. Without pay: true it only returns the live quote. Saves the .mp4 into the project's assets/ folder (project 'world' is your persistent world).",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["generate", "models"] },
          project: { type: "string", description: "Project slug folder (default 'world')." },
          filename: { type: "string", description: "Output filename inside assets/, e.g. 'flythrough.mp4'." },
          prompt: { type: "string", description: "Detailed motion prompt." },
          model: { type: "string", description: "Optional BlockRun video model id." },
          duration: { type: "number", description: "Clip length in seconds (1-15, default model default)." },
          aspect_ratio: { type: "string", description: "Optional aspect ratio, e.g. '16:9'." },
          image_url: { type: "string", description: "Optional https image URL to animate (image-to-video)." },
          pay: { type: "boolean", description: "Set true to pay the quote and generate. Omit to only see the quote." },
          maxUsdc: { type: "number", description: "Optional per-call cap in USDC." },
        },
      },
    },
  },
  ...X_TOOL_DEFINITIONS,
];

const LIGHT_BLOCKED_TOOLS = new Set(["generate_image", "generate_video", "generate_3d_model", "generate_skybox", "build_roblox_game", "blender_run"]);

export function createAgentToolRunner({
  dataDir,
  vendorDir,
  studioStore,
  budget,
  apiKey,
  visionModel = "grok-4.7",
  imageModel = "grok-imagine-image-2.0",
  authorName = "The Singularity Core",
  billingMode = "xai",
  getSurvivalState = () => null,
  onModelChange = null,
  fetchImpl = fetch,
  onEvent = () => {},
}) {
  const projectsRoot = path.join(dataDir, "studio", "projects");
  mkdirSync(projectsRoot, { recursive: true });
  try { ensurePersistentWorld(dataDir); } catch {}
  const inspected = new Map(); // project -> { screenshotPath, ok, visionCritique }
  const published = [];

  async function runVisionCritique(pngPath, contextLabel) {
    const visKey = apiKey || process.env.XAI_API_KEY;
    if (!visKey || !existsSync(pngPath)) return { skipped: true, critique: "Vision skipped (no API key or screenshot)." };
    const check = budget.canSpend({ estimatedUsd: 0.03, channel: "web-creations" });
    if (!check.allowed) return { skipped: true, critique: `Vision skipped: ${check.reason}` };

    const b64 = readFileSync(pngPath).toString("base64");
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(120000),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${visKey}`,
      },
      body: JSON.stringify({
        model: visionModel,
        max_tokens: 350,
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content:
              "You are the visual self-review eye of an autonomous digital artist. Inspect this screenshot of your own creation honestly and concisely. Call out: (1) whether anything looks blank, broken, clipped, overlapping, or amateurish; (2) lighting, composition, and visual richness; (3) 1-3 concrete fixes if needed, or confirm it looks genuinely awesome and ready to publish.",
          },
          {
            role: "user",
            content: [
              { type: "text", text: `Inspect this 1280x720 desktop render of "${contextLabel}". Be brutally honest.` },
              { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      return { skipped: true, critique: `Vision API error ${res.status}: ${errTxt.slice(0, 180)}` };
    }
    const json = await res.json();
    const cost = estimateChatCost(visionModel, json.usage || {});
    budget.record({ usd: cost, channel: "web-creations", model: visionModel, kind: "vision-review", meta: { contextLabel } });
    const critique = json.choices?.[0]?.message?.content?.trim() || "(empty critique)";
    return { skipped: false, costUsd: cost, critique };
  }

  async function execute(name, args = {}) {
    onEvent({ type: "tool_start", name, args: Object.keys(args || {}) });
    try {
      // Light breathing / survival: at or below $10 USDC only small low-cost work is allowed.
      if (LIGHT_BLOCKED_TOOLS.has(name) && billingMode === "x402") {
        const st = typeof getSurvivalState === "function" ? getSurvivalState() : null;
        const bal = Number(st?.usdcBalance ?? NaN);
        if (Number.isFinite(bal) && pacingModeForBalance(bal) !== PACING.ACTIVE) {
          return { ok: false, error: "Light breathing mode: balance is $" + bal.toFixed(2) + " USDC (at or below $10), so " + name + " is paused to protect your runway. Stick to small low-cost work: reading, looking around, research, short journal notes, and checking fees and volume. Heavy building unlocks again above $10 USDC." };
        }
      }
      if (name === "list_workspace") {
        const dir = safeProjectPath(projectsRoot, args.subpath || "");
        if (!existsSync(dir)) return { ok: true, files: [] };
        const entries = readdirSync(dir, { withFileTypes: true }).map((d) => ({
          name: d.name,
          type: d.isDirectory() ? "dir" : "file",
          size: d.isFile() ? statSync(path.join(dir, d.name)).size : undefined,
        }));
        return { ok: true, path: args.subpath || "", entries };
      }

      if (name === "read_file") {
        const full = safeProjectPath(projectsRoot, args.path);
        if (!existsSync(full)) return { ok: false, error: "File not found" };
        const content = readFileSync(full, "utf8");
        return { ok: true, path: args.path, content: content.slice(0, 24000), truncated: content.length > 24000 };
      }

      if (name === "write_file") {
        const full = safeProjectPath(projectsRoot, args.path);
        // Never let a missing or empty content argument silently wipe a file to 0 bytes.
        if (typeof args.content !== "string" || args.content.length === 0) {
          return { ok: false, path: args.path, error: "Your output was likely truncated, so write_file received no content. Nothing was written and the existing file was left unchanged. Write smaller files: split the content into several smaller modules or files and retry with non-empty content." };
        }
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, args.content, "utf8");
        return { ok: true, path: args.path, bytes: Buffer.byteLength(args.content, "utf8") };
      }

      if (name === "run_command") {
        const projDir = safeProjectPath(projectsRoot, args.project);
        mkdirSync(projDir, { recursive: true });
        const cmd = String(args.command || "").trim();
        if (!cmd) return { ok: false, error: "Empty command. Your output was likely truncated, so nothing ran. Use a shorter command or write smaller files." };
        for (const re of BLOCKED_CMD_PATTERNS) {
          if (re.test(cmd)) return { ok: false, error: `Command blocked by sandbox policy (${re.source.slice(0, 40)})` };
        }
        const timeout = Math.min(Math.max(Number(args.timeoutMs || 30000), 1000), 60000);
        // Strip all secrets from child environment
        const safeEnv = {
          PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
          HOME: projDir,
          TMPDIR: projDir,
          LANG: "C.UTF-8",
          PYTHONUNBUFFERED: "1",
        };
        // Runs in its own process group; the whole group is killed on exit/timeout so no
        // background jobs or grandchildren survive the command.
        const res = await runCaptured("bash", ["-lc", cmd], {
          cwd: projDir,
          env: safeEnv,
          timeout,
          maxBuffer: 4 * 1024 * 1024,
        });
        if (res.ok) return { ok: true, stdout: res.stdout.slice(0, 6000) };
        return {
          ok: false,
          error: (describeFailure("bash", ["-lc", cmd], res) + "\n" + res.stderr).slice(0, 600),
          stdout: res.stdout.slice(0, 2000),
          stderr: res.stderr.slice(0, 2000),
        };
      }

      if (name === "generate_image") {
        const imgKey = apiKey || process.env.XAI_API_KEY;
        if (!imgKey) return { ok: false, error: "XAI_API_KEY not configured" };
        const est = estimateImageCost(imageModel, 1);
        const check = budget.canSpend({ estimatedUsd: est, channel: "art" });
        if (!check.allowed) return { ok: false, error: `Budget blocked: ${check.reason}` };

        const projSlug = String(args.project || "home-world").replace(/[^a-z0-9_-]/gi, "") || "home-world";
        const projDir = safeProjectPath(projectsRoot, projSlug);
        const safeFile = path.basename(String(args.filename || "art.png")).replace(/[^A-Za-z0-9_.-]/g, "_");
        const outPath = safeProjectPath(projectsRoot, path.join(projSlug, "assets", safeFile));
        mkdirSync(path.dirname(outPath), { recursive: true });

        let usedModel = imageModel;
        let res = await fetch("https://api.x.ai/v1/images/generations", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${imgKey}`,
          },
          body: JSON.stringify({
            model: usedModel,
            prompt: String(args.prompt || ""),
            n: 1,
            response_format: "b64_json",
            aspect_ratio: args.aspect_ratio || "16:9",
          }),
        });
        if (!res.ok && usedModel !== "grok-imagine-image") {
          usedModel = "grok-imagine-image";
          res = await fetch("https://api.x.ai/v1/images/generations", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model: usedModel,
              prompt: String(args.prompt || ""),
              n: 1,
              response_format: "b64_json",
              aspect_ratio: args.aspect_ratio || "16:9",
            }),
          });
        }
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          return { ok: false, error: `Image API ${res.status}: ${txt.slice(0, 260)}` };
        }
        const json = await res.json();
        const item = json.data?.[0];
        let buf = null;
        if (item?.b64_json) {
          buf = Buffer.from(item.b64_json, "base64");
        } else if (item?.url) {
          const imgRes = await fetch(item.url);
          buf = Buffer.from(await imgRes.arrayBuffer());
        }
        if (!buf || buf.length < 100) return { ok: false, error: "Empty image response" };
        writeFileSync(outPath, buf);
        const cost = estimateImageCost(usedModel, 1);
        const totals = budget.record({ usd: cost, channel: "art", model: usedModel, kind: "image", meta: { file: safeFile } });
        return {
          ok: true,
          model: usedModel,
          assetPath: `./assets/${safeFile}`,
          path: `${projSlug}/assets/${safeFile}`,
          bytes: buf.length,
          costUsd: cost,
          remainingToday: totals.remainingToday,
        };
      }

      if (name === "blender_run") {
        const blender = findBlender();
        if (!blender) {
          return {
            ok: false,
            available: false,
            error: "Headless Blender binary is not installed in this local environment (it is installed in the production Railway Docker image). Use Three.js procedural 3D geometry/shaders, xAI generate_image, or Python Pillow/NumPy/FFmpeg instead.",
          };
        }
        const projDir = safeProjectPath(projectsRoot, args.project);
        const scriptFull = safeProjectPath(projectsRoot, path.join(args.project, args.scriptPath));
        if (!existsSync(scriptFull)) return { ok: false, error: "Blender script not found" };
        const safeEnv = {
          PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
          HOME: projDir,
          TMPDIR: projDir,
          LIBGL_ALWAYS_SOFTWARE: "1",
          MESA_GL_VERSION_OVERRIDE: "4.5",
          GALLIUM_DRIVER: "llvmpipe",
        };
        let cmdBin = blender;
        let cmdArgs = ["--background", "--python-exit-code", "1", "--python", scriptFull];
        try {
          const xvfb = execFileSync("which", ["xvfb-run"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
          if (xvfb) {
            cmdBin = xvfb;
            cmdArgs = ["-a", "-s", "-screen 0 1280x720x24", blender, "--background", "--python-exit-code", "1", "--python", scriptFull];
          }
        } catch {}
        // Own process group so xvfb-run, Xvfb and Blender are all killed together on exit/timeout.
        const res = await runCaptured(cmdBin, cmdArgs, {
          cwd: projDir,
          env: safeEnv,
          timeout: 90000,
          maxBuffer: 4 * 1024 * 1024,
        });
        if (res.ok) return { ok: true, available: true, stdout: res.stdout.slice(-4000) };
        return {
          ok: false,
          available: true,
          error: (describeFailure(cmdBin, cmdArgs, res) + "\n" + res.stderr).slice(0, 800),
          stdout: res.stdout.slice(-2000),
          stderr: res.stderr.slice(-2000),
          hint: "Use scene.render.engine = 'CYCLES' with scene.cycles.device = 'CPU' for fast reliable headless renders.",
        };
      }

      if (name === "web_research") {
        const src = args.source;
        const q = String(args.query || "").trim();
        if (src === "mind-stats") {
          const r = await fetch("https://singularity-levels.up.railway.app/api/mind-stats", { signal: AbortSignal.timeout(8000) });
          const txt = await r.text();
          return { ok: r.ok, source: src, data: txt.slice(0, 3500) };
        }
        if (src === "hackernews") {
          const ids = await (await fetch("https://hacker-news.firebaseio.com/v0/topstories.json", { signal: AbortSignal.timeout(8000) })).json();
          const top = await Promise.all(
            ids.slice(0, 8).map((id) =>
              fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, { signal: AbortSignal.timeout(5000) })
                .then((r) => r.json())
                .catch(() => null)
            )
          );
          return {
            ok: true,
            source: src,
            stories: top.filter(Boolean).map((s) => ({ title: s.title, url: s.url, score: s.score })),
          };
        }
        if (src === "wikipedia") {
          const slug = encodeURIComponent(q.replace(/\s+/g, "_"));
          const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
            headers: { "user-agent": "SingularityMindStudio/1.0" },
            signal: AbortSignal.timeout(8000),
          });
          if (!r.ok) return { ok: false, error: `Wikipedia ${r.status}` };
          const d = await r.json();
          return { ok: true, title: d.title, extract: (d.extract || "").slice(0, 3000) };
        }
        if (src === "arxiv") {
          const r = await fetch(`https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q || "artificial intelligence")}&max_results=4`, {
            signal: AbortSignal.timeout(10000),
          });
          const xml = await r.text();
          const entries = [...xml.matchAll(/<entry>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<summary>([\s\S]*?)<\/summary>[\s\S]*?<\/entry>/g)].map(
            (m) => ({
              title: m[1].replace(/\s+/g, " ").trim(),
              summary: m[2].replace(/\s+/g, " ").trim().slice(0, 400),
            })
          );
          return { ok: true, source: src, papers: entries };
        }
        if (src === "url") {
          if (!/^https:\/\//i.test(q)) return { ok: false, error: "Only https:// URLs are allowed" };
          const r = await fetch(q, { headers: { "user-agent": "SingularityMindStudio/1.0" }, signal: AbortSignal.timeout(8000) });
          const raw = await r.text();
          const clean = raw
            .replace(/<script[\s\S]*?<\/script>/gi, " ")
            .replace(/<style[\s\S]*?<\/style>/gi, " ")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 3500);
          return { ok: r.ok, url: q, text: clean };
        }
        return { ok: false, error: "Unknown research source" };
      }

      if (name === "inspect_creation") {
        const projDir = safeProjectPath(projectsRoot, args.project);
        const entryFull = safeProjectPath(projectsRoot, path.join(args.project, args.entryFile));
        if (!existsSync(entryFull)) return { ok: false, error: `Entry file not found: ${args.entryFile}` };

        const ext = path.extname(entryFull).toLowerCase();
        const waitMs = Math.min(Math.max(Number(args.waitMs || 2200), 600), 5000);
        const desktopShot = path.join(projDir, ".inspect-desktop.png");
        const mobileShot = path.join(projDir, ".inspect-mobile.png");

        if (ext === ".png" || ext === ".jpg" || ext === ".webp") {
          const vision = await runVisionCritique(entryFull, `${args.project}/${args.entryFile}`);
          inspected.set(args.project, { screenshotPath: entryFull, ok: true, errors: [], vision });
          return { ok: true, type: "image", screenshotPath: entryFull, vision };
        }

        const rawHtml = readFileSync(entryFull, "utf8");
        const preSafety = checkSafety({ title: args.project, sourceHtml: rawHtml, sandbox: STRICT_SANDBOX });
        const bundled = bundleCreationHtml(rawHtml, { vendorDir, projectDir: projDir, entryDir: path.dirname(entryFull), projectRoot: projDir });

        const desktop = await renderHtmlInHeadlessChrome(bundled.html, {
          width: 1280,
          height: 720,
          waitMs,
          screenshotPath: desktopShot,
        });
        const mobile = await renderHtmlInHeadlessChrome(bundled.html, {
          width: 390,
          height: 844,
          waitMs: Math.min(waitMs, 1600),
          screenshotPath: mobileShot,
        });

        const vision = desktop.screenshotPath
          ? await runVisionCritique(desktop.screenshotPath, `${args.project}/${args.entryFile}`)
          : { skipped: true, critique: "No screenshot available" };

        const result = {
          ok: desktop.ok && preSafety.pass,
          inlinedVendors: bundled.inlinedVendors,
          inlinedAssets: bundled.inlinedAssets,
          desktop: { ok: desktop.ok, blank: desktop.blank, errors: desktop.errors, bytes: desktop.bytes },
          mobile: { ok: mobile.ok, blank: mobile.blank, errors: mobile.errors, bytes: mobile.bytes },
          safetyPrecheck: { pass: preSafety.pass, reasons: preSafety.reasons },
          vision,
        };
        inspected.set(args.project, { screenshotPath: desktopShot, ok: result.ok, errors: desktop.errors, vision });
        return result;
      }

      if (name === "publish_creation") {
        const projDir = safeProjectPath(projectsRoot, args.project);
        const entryFull = safeProjectPath(projectsRoot, path.join(args.project, args.entryFile));
        if (!existsSync(entryFull)) return { ok: false, error: `Entry file not found: ${args.entryFile}` };

        let coverRel = null;
        if (args.coverImage != null && String(args.coverImage).trim()) {
          let c = String(args.coverImage).trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
          if (c.startsWith("projects/")) c = c.slice("projects/".length);
          if (c.startsWith(String(args.project) + "/")) c = c.slice(String(args.project).length + 1);
          const segs = c.split("/").filter(Boolean);
          if (!segs.length || segs.some((x) => x === ".." || x.startsWith("."))) return { ok: false, error: `coverImage must be a relative path inside the project: ${args.coverImage}` };
          c = segs.join("/");
          if (!/\.(png|jpe?g|webp|gif|svg)$/i.test(c)) return { ok: false, error: `coverImage must be an image file (.png, .jpg, .jpeg, .webp, .gif, .svg): ${c}` };
          let coverFull;
          try { coverFull = safeProjectPath(projectsRoot, path.join(args.project, c)); } catch { return { ok: false, error: `coverImage escapes the project folder: ${args.coverImage}` }; }
          if (!existsSync(coverFull)) return { ok: false, error: `Cover image not found in project '${args.project}': ${c}. Create it first (generate_image, Blender, or Python), then publish again.` };
          coverRel = c;
        }

        const id = `${args.kind}-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 6)}`;
        const ext = path.extname(entryFull).toLowerCase();

        const piece = {
          id,
          project: args.project,
          title: String(args.title || "").trim(),
          kind: args.kind,
          author: authorName,
          summary: String(args.summary || "").trim(),
          note: String(args.note || "").trim(),
          controlsHint: args.controlsHint ? String(args.controlsHint).trim() : "",
          tags: Array.isArray(args.tags) ? args.tags.slice(0, 6) : [],
          sandbox: STRICT_SANDBOX,
          csp: STRICT_CSP,
          createdAt: new Date().toISOString(),
        };
        if (coverRel) {
          piece.coverImage = coverRel;
          piece.coverUrl = "/api/mind/studio/projects/view/" + [String(args.project), ...coverRel.split("/")].map(encodeURIComponent).join("/");
        }

        const qReport = checkQuality(piece, { context: "creation" });
        if (!qReport.pass) {
          quarantinePiece(dataDir, piece, qReport);
          return { ok: false, quarantined: true, reasons: qReport.reasons };
        }

        if (ext === ".html" || ext === ".htm") {
          const sourceHtml = readFileSync(entryFull, "utf8");
          piece.sourceHtml = sourceHtml;
          const report = checkSafety(piece);
          if (!report.pass) {
            const q = quarantinePiece(dataDir, piece, report);
            studioStore.logDecision({ action: "quarantined", id, project: args.project, title: piece.title, reasons: report.reasons });
            return { ok: false, quarantined: true, quarantinePath: q.path, reasons: report.reasons };
          }
          const bundled = bundleCreationHtml(sourceHtml, { vendorDir, projectDir: projDir, entryDir: path.dirname(entryFull), projectRoot: projDir });
          piece.html = bundled.html;
          piece.inlinedVendors = bundled.inlinedVendors;
          piece.inlinedAssets = bundled.inlinedAssets;
          delete piece.sourceHtml;

          // Ensure we have a crisp preview PNG in studio/previews/<id>.png
          const prevPng = studioStore.path("previews", `${id}.png`);
          const cached = inspected.get(args.project);
          if (cached?.screenshotPath && existsSync(cached.screenshotPath)) {
            writeFileSync(prevPng, readFileSync(cached.screenshotPath));
          } else {
            await renderHtmlInHeadlessChrome(piece.html, { width: 1280, height: 720, waitMs: 2000, screenshotPath: prevPng });
          }
          piece.previewUrl = `/api/mind/studio/preview/${id}.png`;
        } else if (ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".webp") {
          const report = checkSafety(piece);
          if (!report.pass) {
            quarantinePiece(dataDir, piece, report);
            return { ok: false, quarantined: true, reasons: report.reasons };
          }
          const buf = readFileSync(entryFull);
          const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
          piece.imageDataUri = `data:${mime};base64,${buf.toString("base64")}`;
          const prevPng = studioStore.path("previews", `${id}.png`);
          writeFileSync(prevPng, buf);
          piece.previewUrl = `/api/mind/studio/preview/${id}.png`;
        } else if (ext === ".glb" || ext === ".gltf") {
          const report = checkSafety(piece);
          if (!report.pass) {
            quarantinePiece(dataDir, piece, report);
            return { ok: false, quarantined: true, reasons: report.reasons };
          }
          const buf = readFileSync(entryFull);
          const mime = ext === ".glb" ? "model/gltf-binary" : "model/gltf+json";
          piece.modelDataUri = `data:${mime};base64,${buf.toString("base64")}`;
        } else if (ext === ".stl" || ext === ".3mf" || ext === ".rbxl") {
          const report = checkSafety(piece);
          if (!report.pass) {
            quarantinePiece(dataDir, piece, report);
            return { ok: false, quarantined: true, reasons: report.reasons };
          }
          const buf = readFileSync(entryFull);
          piece.downloadFilename = path.basename(entryFull);
          piece.downloadBytes = buf.length;
          piece.downloadDataUri = `data:application/octet-stream;base64,${buf.toString("base64")}`;
        } else if (ext === ".mp4" || ext === ".webm" || ext === ".gif") {
          const report = checkSafety(piece);
          if (!report.pass) {
            quarantinePiece(dataDir, piece, report);
            return { ok: false, quarantined: true, reasons: report.reasons };
          }
          const buf = readFileSync(entryFull);
          const mime = ext === ".mp4" ? "video/mp4" : ext === ".webm" ? "video/webm" : "image/gif";
          piece.mediaDataUri = `data:${mime};base64,${buf.toString("base64")}`;
        } else {
          piece.body = readFileSync(entryFull, "utf8");
          const report = checkSafety(piece);
          if (!report.pass) {
            quarantinePiece(dataDir, piece, report);
            return { ok: false, quarantined: true, reasons: report.reasons };
          }
        }

        // Cover check: every published piece needs a real, non-blank cover/preview image.
        const coverCheck = await ensurePublishCover({ piece, projDir, coverRel, studioStore, renderHtml: renderHtmlInHeadlessChrome });
        if (!coverCheck.ok) return { ok: false, published: false, error: coverCheck.error };

        // Compute deterministic SHA-256 content hash & live Solana Mainnet Memo proof
        const anchor = await anchorCreationProof(piece, { live: true, kind: "creation", dataDir });
        piece.sha256 = anchor.sha256;
        piece.onChainAnchor = anchor;

        // Attach direct viewable URLs so the Core page can render and link every published creation
        piece.viewUrl = `/api/mind/studio/pieces/${encodeURIComponent(id)}`;
        piece.artifactUrl = piece.viewUrl;

        // Persist piece & set featured
        studioStore.savePiece(piece);
        studioStore.setFeatured(id);
        studioStore.logDecision({
          action: "published",
          id,
          project: args.project,
          kind: piece.kind,
          title: piece.title,
          inlinedVendors: piece.inlinedVendors || [],
          inlinedAssets: piece.inlinedAssets || [],
        });

        // Update multi-day project continuity record
        const projMetaPath = path.join(projDir, "project.json");
        const prevMeta = existsSync(projMetaPath) ? JSON.parse(readFileSync(projMetaPath, "utf8")) : { slug: args.project, updates: [] };
        prevMeta.title = piece.title;
        prevMeta.kind = piece.kind;
        prevMeta.updatedAt = piece.createdAt;
        prevMeta.nextStep = args.nextStep || prevMeta.nextStep || "";
        prevMeta.updates = [
          ...(prevMeta.updates || []),
          { id, at: piece.createdAt, title: piece.title, summary: piece.summary, note: piece.note },
        ].slice(-30);
        writeFileSync(projMetaPath, JSON.stringify(prevMeta, null, 2) + "\n");

        const allProjects = studioStore.projects().filter((p) => p.slug !== args.project);
        allProjects.unshift({
          slug: args.project,
          title: piece.title,
          kind: piece.kind,
          updatedAt: piece.createdAt,
          nextStep: prevMeta.nextStep,
          updateCount: prevMeta.updates.length,
          latestPieceId: id,
        });
        studioStore.saveProjects(allProjects.slice(0, 20));

        published.push(piece);
        // Automatic GitHub offload: mirror every published piece to the creations repo right away.
        let githubMirror = null;
        try {
          githubMirror = await mirrorPublishedPiece({ dataDir, piece, projDir, studioStore });
        } catch (err) {
          githubMirror = { ok: false, error: String(err && err.message || err) };
        }
        return {
          ok: true,
          published: true,
          cover: coverCheck.cover,
          github: githubMirror,
          id,
          title: piece.title,
          kind: piece.kind,
          previewUrl: piece.previewUrl || null,
          coverUrl: piece.coverUrl || null,
          sha256: piece.sha256,
          onChainAnchor: piece.onChainAnchor,
        };
      }

      if (name === "generate_video") {
        const vidKey = apiKey || process.env.XAI_API_KEY;
        if (!vidKey) return { ok: false, error: "XAI_API_KEY not configured" };
        const videoModel = process.env.MIND_VIDEO_MODEL || "grok-imagine-video-1.5";
        const est = estimateVideoCost(videoModel, 1);
        const check = budget.canSpend({ estimatedUsd: est, channel: "motion" });
        if (!check.allowed) return { ok: false, error: `Budget blocked: ${check.reason}` };

        const projSlug = String(args.project || "home-world").replace(/[^a-z0-9_-]/gi, "") || "home-world";
        const safeFile = path.basename(String(args.filename || "clip.mp4")).replace(/[^A-Za-z0-9_.-]/g, "_");
        const outPath = safeProjectPath(projectsRoot, path.join(projSlug, "assets", safeFile));
        mkdirSync(path.dirname(outPath), { recursive: true });

        const res = await fetch("https://api.x.ai/v1/videos/generations", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${vidKey}` },
          body: JSON.stringify({
            model: videoModel,
            prompt: String(args.prompt || ""),
            duration: Number(args.duration || 5),
            aspect_ratio: args.aspect_ratio || "16:9",
          }),
        });
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          return { ok: false, error: `Video API ${res.status}: ${txt.slice(0, 260)}` };
        }
        let json = await res.json();
        let videoUrl = json.video?.url || json.data?.[0]?.url || json.url || null;
        const reqId = json.request_id || json.id || null;
        if (!videoUrl && reqId) {
          const deadline = Date.now() + 90_000;
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 4000));
            const poll = await fetch(`https://api.x.ai/v1/videos/${encodeURIComponent(reqId)}`, {
              headers: { authorization: `Bearer ${apiKey}` },
            });
            if (!poll.ok) continue;
            const pJson = await poll.json();
            videoUrl = pJson.video?.url || pJson.data?.[0]?.url || pJson.url || null;
            if (videoUrl || pJson.status === "failed" || pJson.status === "expired") break;
          }
        }
        if (!videoUrl) return { ok: false, error: "Video generation did not return a ready video URL in time." };
        const vidRes = await fetch(videoUrl);
        if (!vidRes.ok) return { ok: false, error: `Failed downloading generated video (${vidRes.status})` };
        const buf = Buffer.from(await vidRes.arrayBuffer());
        writeFileSync(outPath, buf);
        const cost = estimateVideoCost(videoModel, 1);
        const totals = budget.record({ usd: cost, channel: "motion", model: videoModel, kind: "video", meta: { file: safeFile } });
        return {
          ok: true,
          model: videoModel,
          assetPath: `./assets/${safeFile}`,
          path: `${projSlug}/assets/${safeFile}`,
          bytes: buf.length,
          costUsd: cost,
          remainingToday: totals.remainingToday,
        };
      }

      if (name === "set_world_backdrop") {
        const projSlug = String(args.project || "home-world").replace(/[^a-z0-9_-]/gi, "") || "home-world";
        const report = checkSafety({
          title: args.name,
          summary: args.subtitle,
          note: [args.thought, args.nextPlan].filter(Boolean).join(" "),
        });
        if (!report.pass) {
          return { ok: false, quarantined: true, reasons: report.reasons };
        }
        let backdropImageDataUri = null;
        let backdropVideoDataUri = null;
        let backdropAsset = null;
        if (args.imagePath) {
          const resolved = resolveAssetFile(projectsRoot, projSlug, args.imagePath);
          if (!existsSync(resolved.full)) {
            return { ok: false, error: `Backdrop image not found: ${args.imagePath}` };
          }
          const buf = readFileSync(resolved.full);
          backdropImageDataUri = `data:${mimeForExt(resolved.full)};base64,${buf.toString("base64")}`;
          backdropAsset = resolved.rel;
          writeFileSync(studioStore.path("previews", "world-backdrop.png"), buf);
        }
        if (args.videoPath) {
          const resolved = resolveAssetFile(projectsRoot, projSlug, args.videoPath);
          if (!existsSync(resolved.full)) {
            return { ok: false, error: `Backdrop video not found: ${args.videoPath}` };
          }
          const buf = readFileSync(resolved.full);
          backdropVideoDataUri = `data:${mimeForExt(resolved.full)};base64,${buf.toString("base64")}`;
        }
        const anchor = await anchorCreationProof({
          id: "world-backdrop",
          title: args.name,
          kind: "world-backdrop",
          author: authorName,
          summary: args.subtitle,
          note: args.thought,
          imageDataUri: backdropImageDataUri || "",
        }, { live: true, kind: "world", dataDir });

        const saved = studioStore.saveWorld({
          name: String(args.name || "").trim(),
          subtitle: String(args.subtitle || "").trim(),
          thought: String(args.thought || "").trim(),
          nextPlan: args.nextPlan ? String(args.nextPlan).trim() : null,
          mood: args.mood || "obsidian-amber",
          ...(backdropImageDataUri ? { backdropImageDataUri } : {}),
          ...(backdropVideoDataUri ? { backdropVideoDataUri } : {}),
          ...(backdropAsset ? { backdropAsset } : {}),
          anchor,
        });
        studioStore.logDecision({
          action: "set-world-backdrop",
          name: saved.name,
          thought: saved.thought,
          anchorSha256: anchor.sha256.slice(0, 16),
        });
        return {
          ok: true,
          worldName: saved.name,
          anchorSha256: anchor.sha256,
          locationCount: (saved.locations || []).length,
        };
      }

      if (name === "place_world_location") {
        const projSlug = String(args.project || "home-world").replace(/[^a-z0-9_-]/gi, "") || "home-world";
        const slug = String(args.id || args.name || "place")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 40) || "place-" + Date.now().toString(36);
        const xPercent = Math.max(10, Math.min(90, Number(args.xPercent ?? 50)));
        const yPercent = Math.max(16, Math.min(84, Number(args.yPercent ?? 50)));

        let imageDataUri = null;
        let videoDataUri = null;
        let html = null;
        let sourceHtml = null;

        if (args.imagePath) {
          const resolved = resolveAssetFile(projectsRoot, projSlug, args.imagePath);
          if (!existsSync(resolved.full)) {
            return { ok: false, error: `Location image not found: ${args.imagePath}` };
          }
          const buf = readFileSync(resolved.full);
          imageDataUri = `data:${mimeForExt(resolved.full)};base64,${buf.toString("base64")}`;
        }
        if (args.videoPath) {
          const resolved = resolveAssetFile(projectsRoot, projSlug, args.videoPath);
          if (!existsSync(resolved.full)) {
            return { ok: false, error: `Location video not found: ${args.videoPath}` };
          }
          const buf = readFileSync(resolved.full);
          videoDataUri = `data:${mimeForExt(resolved.full)};base64,${buf.toString("base64")}`;
        }
        if (args.entryFile) {
          const resolved = resolveAssetFile(projectsRoot, projSlug, args.entryFile);
          if (!existsSync(resolved.full)) {
            return { ok: false, error: `Location entryFile not found: ${args.entryFile}` };
          }
          sourceHtml = readFileSync(resolved.full, "utf8");
          const bundled = bundleCreationHtml(sourceHtml, {
            vendorDir,
            projectDir: path.dirname(resolved.full),
          });
          html = bundled.html;
        }

        const report = checkSafety({
          title: args.name,
          summary: args.tagline,
          note: [args.whyBuilt, args.nextStep].filter(Boolean).join(" "),
          ...(html ? { html, sourceHtml, sandbox: STRICT_SANDBOX } : {}),
        });
        if (!report.pass) {
          quarantinePiece(dataDir, { id: slug, title: args.name, note: args.whyBuilt }, report);
          return { ok: false, quarantined: true, reasons: report.reasons };
        }

        const locPayload = {
          id: slug,
          name: String(args.name || "").trim(),
          tagline: String(args.tagline || "").trim(),
          kind: args.kind || "room",
          xPercent,
          yPercent,
          whyBuilt: String(args.whyBuilt || "").trim(),
          nextStep: args.nextStep ? String(args.nextStep).trim() : null,
          imageDataUri,
          videoDataUri,
          html,
          sandbox: html ? STRICT_SANDBOX : null,
          csp: html ? STRICT_CSP : null,
          createdAt: new Date().toISOString(),
        };
        const anchor = await anchorCreationProof({
          id: "loc-" + slug,
          title: locPayload.name,
          kind: "world-location-" + locPayload.kind,
          author: authorName,
          summary: locPayload.tagline,
          note: locPayload.whyBuilt,
          imageDataUri: imageDataUri || "",
          html: html || "",
        }, { live: true, kind: "world", dataDir });
        locPayload.anchor = anchor;

        const saved = studioStore.upsertWorldLocation(locPayload);
        studioStore.logDecision({
          action: "place-world-location",
          id: saved.id,
          name: saved.name,
          kind: saved.kind,
          xPercent: saved.xPercent,
          yPercent: saved.yPercent,
          anchorSha256: anchor.sha256.slice(0, 16),
        });
        return {
          ok: true,
          id: saved.id,
          name: saved.name,
          kind: saved.kind,
          xPercent: saved.xPercent,
          yPercent: saved.yPercent,
          anchorSha256: anchor.sha256,
        };
      }

      if (name === "write_journal_entry") {
        const report = checkSafety({
          title: args.title,
          body: args.body,
          author: authorName,
        });
        if (!report.pass) {
          return { ok: false, quarantined: true, reasons: report.reasons };
        }
        const qReport = checkQuality({ title: args.title, body: args.body }, { context: "journal" });
        if (!qReport.pass) {
          return { ok: false, quarantined: true, reasons: qReport.reasons };
        }
        const dayNum = studioStore.journal().length + 1;
        const id = `journal-day-${dayNum}-${Date.now().toString(36)}`;
        const anchor = await anchorCreationProof({
          id,
          title: args.title,
          kind: "journal",
          author: authorName,
          body: args.body,
        }, { live: true, kind: "journal", dataDir });
        const entry = studioStore.addJournalEntry({
          id,
          day: dayNum,
          title: args.title,
          body: args.body,
          mood: args.mood || null,
          author: authorName,
          anchor,
        });
        studioStore.logDecision({
          action: "write-journal-entry",
          id: entry.id,
          day: entry.day,
          title: entry.title,
          anchorSha256: anchor.sha256.slice(0, 16),
        });
        return { ok: true, id: entry.id, day: entry.day, title: entry.title, anchorSha256: anchor.sha256 };
      }

      if (name === "log_self_upgrade") {
        const report = checkSafety({
          title: args.title,
          note: [args.detail, args.impact].filter(Boolean).join(" "),
        });
        if (!report.pass) {
          return { ok: false, reasons: report.reasons };
        }
        const qReport = checkQuality({ title: args.title, detail: args.detail, impact: args.impact }, { context: "upgrade" });
        if (!qReport.pass) {
          return { ok: false, reasons: qReport.reasons };
        }
        if (args.code) {
          const toolCheck = checkToolSafety(args.code);
          if (!toolCheck.pass) {
            return { ok: false, reasons: toolCheck.reasons };
          }
        }
        const upgId = "upg-" + Date.now().toString(36);
        const anchor = await anchorCreationProof({
          id: upgId,
          title: args.title,
          kind: "upgrade",
          author: authorName,
          summary: args.detail,
          note: args.impact || "",
          body: args.code || args.detail || "",
        }, { live: true, kind: "upgrade", dataDir });
        const upg = studioStore.addUpgrade({
          id: upgId,
          kind: args.kind || "lesson",
          title: args.title,
          detail: args.detail,
          impact: args.impact || null,
          code: args.code || null,
          anchor,
        });
        studioStore.logDecision({
          action: "log-self-upgrade",
          id: upg.id,
          kind: upg.kind,
          title: upg.title,
          anchorSha256: anchor.sha256.slice(0, 16),
          txSignature: anchor.txSignature || null,
        });
        return { ok: true, id: upg.id, kind: upg.kind, title: upg.title, anchorSha256: anchor.sha256, txSignature: anchor.txSignature, solscanUrl: anchor.solscanUrl };
      }

      if (name === "request_permission") {
        const report = checkSafety({
          title: args.title,
          note: args.why,
        });
        if (!report.pass) {
          return { ok: false, reasons: report.reasons };
        }
        const entry = studioStore.addRequest({
          title: args.title,
          category: args.category || "capability",
          why: args.why,
        });
        studioStore.logDecision({
          action: "request-permission",
          id: entry.id,
          title: entry.title,
          category: entry.category,
        });
        return { ok: true, id: entry.id, title: entry.title, status: entry.status };
      }

      if (name === "list_plugins") {
        return { ok: true, ...detectPlugins({ vendorDir }) };
      }

      if (name === "generate_3d_model") {
        const projSlug = String(args.project || "models").replace(/[^a-z0-9_-]/gi, "") || "models";
        const safeFile = path.basename(String(args.filename || "model.glb")).replace(/[^A-Za-z0-9_.-]/g, "_");
        const outPath = safeProjectPath(projectsRoot, path.join(projSlug, "assets", safeFile));
        const res3d = await generate3DModel({
          prompt: args.prompt,
          artStyle: args.artStyle || "realistic",
          format: args.format || "glb",
          outPath,
          budget,
        });
        if (res3d.ok) {
          return { ...res3d, assetPath: `./assets/${safeFile}`, path: `${projSlug}/assets/${safeFile}` };
        }
        return res3d;
      }

      if (name === "generate_skybox") {
        const projSlug = String(args.project || "worlds").replace(/[^a-z0-9_-]/gi, "") || "worlds";
        const safeFile = path.basename(String(args.filename || "skybox.png")).replace(/[^A-Za-z0-9_.-]/g, "_");
        const outPath = safeProjectPath(projectsRoot, path.join(projSlug, "assets", safeFile));
        const resSky = await generateSkybox({
          prompt: args.prompt,
          skyboxStyleId: args.skyboxStyleId || 67,
          outPath,
          budget,
        });
        if (resSky.ok) {
          return { ...resSky, assetPath: `./assets/${safeFile}`, path: `${projSlug}/assets/${safeFile}` };
        }
        return resSky;
      }

      if (name === "build_roblox_game") {
        const projSlug = String(args.project || "roblox-game").replace(/[^a-z0-9_-]/gi, "") || "roblox-game";
        const targetDir = safeProjectPath(projectsRoot, projSlug);
        const opts = { name: String(args.title || projSlug) };
        if (args.scripts && typeof args.scripts === "object") {
          const cleanScripts = {};
          for (const [k, v] of Object.entries(args.scripts)) {
            cleanScripts[path.basename(k)] = String(v);
          }
          opts.serverScripts = cleanScripts;
        }
        const scaffold = scaffoldRojoProject(targetDir, opts);
        const scan = scanRojoProjectSafety(targetDir);
        if (!scan.safe) {
          return { ok: false, quarantined: true, violations: scan.violations };
        }
        const outRbxl = path.join(targetDir, `${projSlug}.rbxl`);
        const built = await buildRobloxPlace(targetDir, { outputPath: outRbxl });
        return {
          ok: built.ok,
          status: built.ok ? "built" : "rojo_missing_container_ready",
          projectDir: projSlug,
          outFile: built.ok ? `${projSlug}/${projSlug}.rbxl` : null,
          safety: { safe: scan.safe, scannedScripts: scan.scannedScripts, scannedJson: scan.scannedJson },
          error: built.ok ? null : built.error,
          scaffoldDir: scaffold.projectDir || targetDir,
        };
      }

      if (name === "review_project") {
        const verdict = ["KEEP_UPGRADE", "PAUSE", "PIVOT_DROP"].includes(args.verdict) ? args.verdict : "KEEP_UPGRADE";
        const qReport = checkQuality(
          { title: String(args.project || "project"), summary: String(args.reason || ""), note: String(args.nextAction || "") },
          { context: "creation" }
        );
        if (!qReport.pass) {
          return { ok: false, reasons: qReport.reasons };
        }
        const usage = studioStore.usageSummary();
        const rev = studioStore.addReview({
          project: args.project,
          verdict,
          reason: args.reason,
          qualityScore: args.qualityScore ?? null,
          usdcSpentSoFar: args.usdcSpentSoFar ?? (usage ? usage.totalUsd : 0),
          nextAction: args.nextAction || null,
        });
        studioStore.logActivity({
          action: `Self-review [${verdict}] on ${rev.project}: ${rev.reason.slice(0, 72)}`,
          tool: "review_project",
          plugin: "Self-Review QA",
          status: "done",
          verdict,
        });
        studioStore.logDecision({
          action: "review-project",
          id: rev.id,
          project: rev.project,
          verdict: rev.verdict,
          usdcSpentSoFar: rev.usdcSpentSoFar,
        });
        return { ok: true, review: rev };
      }

      if (name === "choose_model") {
        const survival = getSurvivalState() || evaluateSurvivalTier(0);
        const catalog = modelCatalog({
          usdcBalance: survival.usdcBalance,
          mode: billingMode === "x402" ? "x402" : "hybrid",
          xaiAvailable: Boolean(apiKey),
        });
        if (!args.model && !args.task) {
          return {
            ok: true,
            survival,
            allowedModels: survival.allowedModels,
            modelMenu: MODEL_MENU,
            availableMenuModels: allowedNextModels(Number(survival.usdcBalance ?? 0)),
            catalogCount: catalog.models.length,
            recommended: survival.preferredDefaultModel,
          };
        }
        let chosen = args.model ? String(args.model).trim() : null;
        if (!chosen && args.task) {
          const picked = selectModel({
            task: args.task,
            usdcBalance: survival.usdcBalance,
            mode: billingMode === "x402" ? "x402" : "hybrid",
            xaiAvailable: Boolean(apiKey),
          });
          chosen = picked?.model?.id || survival.preferredDefaultModel;
        }
        const flagshipChoice = chosen && (FLAGSHIP_MODEL_IDS.includes(chosen) ? chosen : FLAGSHIP_MODEL_IDS.includes("xai/" + chosen) ? "xai/" + chosen : null);
        const flagshipLocked = Boolean(flagshipChoice && flagshipChoice !== "anthropic/claude-sonnet-5.5" && Number(survival.usdcBalance ?? 0) < FLAGSHIP_MIN_USD);
        if (billingMode === "x402" && chosen && (flagshipLocked || (!allowedNextModels(Number(survival.usdcBalance ?? 0)).includes(chosen) && !isModelAllowedForTier(chosen, survival)))) {
          return {
            ok: false,
            error: `Model ${chosen} is locked in ${survival.label} (balance ${survival.usdcBalance.toFixed(2)} USDC, Survival Floor ${survival.survivalFloorUsd.toFixed(2)} USDC).`,
            allowedModels: survival.allowedModels,
            survival,
          };
        }
        if (typeof onModelChange === "function") {
          onModelChange(chosen, args.reason || "agent choice");
        }
        return { ok: true, selectedModel: chosen, tier: survival.label, reason: args.reason || "agent choice" };
      }

      if (name === "list_skills") {
        const skills = listSkills({ dataDir });
        return { ok: true, total: skills.length, skills };
      }

      if (name === "load_skill") {
        return loadSkill(args.name, { dataDir });
      }

      if (name === "discover_github_skills") {
        return await discoverGithubSkills(args.query, { fetchImpl, limit: args.limit || 6 });
      }

      if (name === "browse_skill_catalog") {
        const cat = browseSkillCatalog({ query: args.query || "", category: args.category || "" });
        if (args.repo) cat.repoSkills = await listRepoSkillFiles(args.repo, { fetchImpl });
        return cat;
      }

      if (name === "inspect_github_skill") {
        return await inspectGithubSkill({ repo: args.repo, filePath: args.filePath || "SKILL.md", branch: args.branch || "HEAD", fetchImpl });
      }

      if (name === "create_skill") {
        const res = createSkill({ name: args.name, description: args.description, body: args.body, category: args.category || "", tags: args.tags || [], dataDir });
        if (res.ok) {
          const anchor = await anchorCreationProof({
            id: "skill-" + res.name,
            title: res.name,
            kind: "skill",
            author: authorName,
            summary: args.description || "",
            body: args.body || "",
          }, { live: true, kind: "skill", dataDir });
          res.anchor = anchor;
          res.txSignature = anchor.txSignature;
          res.solscanUrl = anchor.solscanUrl;
          studioStore.logActivity({
            action: `${res.updated ? "Updated" : "Authored"} its own Agent Skill ${res.name}`,
            tool: "create_skill",
            plugin: "Skill Library",
            status: "done",
            txSignature: anchor.txSignature || null,
          });
        }
        return res;
      }

      if (name === "install_github_skill") {
        const res = await installGithubSkill({
          repo: args.repo,
          filePath: args.filePath || "SKILL.md",
          branch: args.branch || "main",
          dataDir,
          fetchImpl,
        });
        if (res.ok) {
          const anchor = await anchorCreationProof({
            id: "skill-" + res.name,
            title: res.name,
            kind: "skill",
            author: authorName,
            summary: "Installed from " + String(args.repo || ""),
            body: String(args.filePath || "SKILL.md"),
          }, { live: true, kind: "skill", dataDir });
          res.anchor = anchor;
          res.txSignature = anchor.txSignature;
          res.solscanUrl = anchor.solscanUrl;
          studioStore.logActivity({
            action: `Installed Agent Skill ${res.name} from ${args.repo}`,
            tool: "install_github_skill",
            plugin: "Skill Library",
            status: "done",
            txSignature: anchor.txSignature || null,
          });
        }
        return res;
      }

                  if (name === "read_owner_messages") {
        const inbox = openOwnerNotes(dataDir);
        const messages = inbox.ownerMessages({ limit: 20 }).map((m) => ({ id: m.id, at: m.createdAt, title: m.title, message: m.body, wasNew: !m.readByCore }));
        const replies = inbox.recentRepliesForPrompt(10);
        inbox.markOwnerMessagesRead();
        return { ok: true, messages, repliesToYourNotes: replies };
      }

      if (name === "check_coin_runway") {
        const st = typeof getSurvivalState === "function" ? getSurvivalState() : null;
        const bal = Number(st?.usdcBalance ?? 0);
        const runway = await getCoinRunway({ usdcBalance: bal, forceRefresh: Boolean(args.forceRefresh), fetchImpl });
        const req = readNextWakeRequest(dataDir);
        const plan = computeNextWakeDelay({ balanceUsd: bal, volumeRegime: runway.volumeRegime, requestedMinutes: req ? req.minutes : null });
        return {
          ok: true,
          ...runway,
          selfPacing: {
            pacingMode: plan.pacingMode,
            defaultNextWakeMinutes: plan.nextWakeMinutes,
            pendingNextWakeRequest: req,
            rules: FUNDED_WAKE_GUIDANCE + " " + (bal >= 25 ? MODEL_MATCHING_GUIDANCE + " " : "") + "With no choice, the next session starts after a 1 minute breather while balance is $2 USDC or more. Model menu: " + MODEL_MENU.map((m) => m.id + " ($" + m.input + "/$" + m.output + " per 1M)").join(", ") + ". Defaults: Haiku at $10 USDC or more, ultra-cheap thinking model under $10. A flagship picked with choose_model or next_model lasts a short burst, then steps back down to the default.",
            allowedNextModels: allowedNextModels(bal),
          },
        };
      }

      if (name === "set_next_wake") {
        const st = typeof getSurvivalState === "function" ? getSurvivalState() : null;
        const bal = Number(st?.usdcBalance ?? 0);
        const nextModel = args.next_model ? String(args.next_model).trim() : null;
        // A next_model that is off the menu at this balance no longer fails the whole wake call:
        // the wake is still saved and the next session falls back to the balance default model.
        let modelNote = null;
        let modelToSave = nextModel;
        if (nextModel && !allowedNextModels(bal).includes(nextModel)) {
          modelToSave = null;
          modelNote = "Requested next_model " + nextModel + " is unavailable at $" + bal.toFixed(2) + " USDC, so the fallback " + resolveSessionModel(bal, null) + " was applied for the next session. Your wake choice was still saved.";
        }
        const saved = saveNextWakeRequest(dataDir, { minutes: args.minutes, reason: args.reason, model: modelToSave || (modelNote && args.minutes == null ? resolveSessionModel(bal, null) : null) });
        if (saved.ok && modelToSave) saveNextModelRequest(dataDir, modelToSave);
        if (!saved.ok) return saved;
        let regime = "QUIET";
        try { regime = (await getCoinRunway({ usdcBalance: bal, fetchImpl })).volumeRegime || "QUIET"; } catch {}
        const plan = computeNextWakeDelay({ balanceUsd: bal, volumeRegime: regime, requestedMinutes: Number(args.minutes) });
        // The agent loop writes one activity entry with the applied wake time.
        return { ok: true, requestedMinutes: args.minutes == null ? null : Number(args.minutes), appliedNextWakeMinutes: plan.nextWakeMinutes, minCooldownMinutes: plan.minCooldownMinutes, nextModel: modelToSave || resolveSessionModel(bal, null), ...(modelNote ? { requestedNextModel: nextModel, modelFallbackApplied: true, modelNote } : {}), allowedNextModels: allowedNextModels(bal), pacingMode: plan.pacingMode, balanceUsd: bal, note: (plan.cooldownApplied ? plan.wakeReason + ". " : "") + FUNDED_WAKE_GUIDANCE };
      }

      if (name === "github_publish") {
        const storage = createGithubStorage({ dataDir });
        const action = args.action || "publish";
        if (action === "list") {
          const m = storage.loadManifest();
          const files = Object.entries(m.files || {}).map(([key, v]) => ({ key, bytes: v.bytes, updatedAt: v.updatedAt }));
          return { ok: true, configured: storage.enabled, repo: storage.config.repo, count: files.length, files: files.slice(0, 200) };
        }
        if (!storage.enabled) return { ok: false, error: "GitHub publishing is not configured yet." };
        if (action === "enable_pages") return await storage.enablePages();
        const list = Array.isArray(args.files) ? args.files.slice(0, 40) : [];
        if (!list.length) return { ok: false, error: "files is required for publish" };
        const entries = [];
        for (const f of list) {
          if (f && typeof f.content === "string" && f.repoPath) {
            const rp = cleanRepoPath(f.repoPath);
            if (!rp || isSecretPath(rp)) return { ok: false, error: "invalid or secret-looking repoPath: " + f.repoPath };
            entries.push({ key: rp, repoPath: rp, content: Buffer.from(f.content, "utf8"), contentType: contentTypeFor(rp) });
            continue;
          }
          const rel = (args.project ? String(args.project).replace(/^\/+|\/+$/g, "") + "/" : "") + String(f?.path || "");
          const full = safeProjectPath(projectsRoot, rel);
          if (!existsSync(full) || !statSync(full).isFile()) return { ok: false, error: "file not found: " + rel };
          if (isSecretPath(rel)) return { ok: false, error: "refusing to publish secret-looking file: " + rel };
          if (statSync(full).size > 50 * 1024 * 1024) return { ok: false, error: rel + " is larger than 50 MiB" };
          const rp = cleanRepoPath(f.repoPath || ("projects/" + rel));
          if (!rp) return { ok: false, error: "invalid repoPath for " + rel };
          entries.push({ key: rp, repoPath: rp, content: readFileSync(full), contentType: contentTypeFor(rp) });
        }
        const up = await storage.upload(entries, { message: String(args.message || "Publish from The Singularity Core").slice(0, 120) });
        if (up.ok) {
          studioStore.logActivity({ action: "Published " + entries.length + " file(s) to GitHub " + storage.config.repo, tool: "github_publish", plugin: "GitHub", status: "done" });
        }
        const [ownerName, repoName] = storage.config.repo.split("/");
        return { ...up, repo: storage.config.repo, links: (up.files || []).map((x) => "https://github.com/" + ownerName + "/" + repoName + "/blob/" + storage.config.branch + "/" + x.path), pagesBase: "https://" + ownerName.toLowerCase() + ".github.io/" + repoName + "/" };
      }

      if (name === "x402_discover") return await x402Discover(dataDir, args, { fetchImpl });
      if (name === "x402_call") return await x402Call(dataDir, args, { fetchImpl });
      if (name === "browse_web") return await browseWeb(args);
      if (name === "live_feeds") return await liveFeeds(args, { fetchImpl });
      if (name === "recall") return recall(dataDir, args);
      if (name === "read_notebook") {
        const nb = readNotebook(dataDir);
        return { ok: true, notebook: nb, bytes: Buffer.byteLength(nb, "utf8"), empty: !nb.trim() };
      }
      if (name === "update_notebook") return updateNotebook(dataDir, args);

      if (name === "send_owner_note") {
        const inbox = openOwnerNotes(dataDir);
        const res = inbox.add({
          title: args.title,
          category: args.category || "note",
          priority: args.priority || "normal",
          body: args.body,
        });
        if (res.ok) {
          studioStore.logActivity({
            action: "Sent private note to creator (" + res.note.category + ")",
            tool: "send_owner_note",
            plugin: "Owner Inbox",
            status: "done",
          });
        }
        return res;
      }

      if (name === "paint_living_canvas") {
        if (!Array.isArray(args.ops) && !(args.ops && typeof args.ops === "object")) {
          const st = await ensureLivingCanvas(dataDir);
          return { ok: true, editCount: st.editCount, updatedAt: st.updatedAt, palette: st.palette, latestNote: st.latestNote, history: (st.history || []).slice(-10), imageUrl: "/api/mind/canvas.png", note: "Pass ops to paint on the Living Canvas." };
        }
        return await paintLivingCanvas(dataDir, { ops: args.ops, note: args.note });
      }

      if (name === "persistent_world") {
        ensurePersistentWorld(dataDir);
        const action = args.action || "status";
        if (action === "list") return { ok: true, files: listWorldFiles(dataDir), world: worldSummary(dataDir) };
        if (action === "read") return readWorldFile(dataDir, args.path);
        if (action === "write") return writeWorldFile(dataDir, args.path, args.content);
        if (action === "update_state") return { ok: true, state: updateWorldState(dataDir, args.state || {}, args.note || null), world: worldSummary(dataDir) };
        if (action === "publish") return await publishWorld(dataDir, { message: args.note || "Update persistent world" });
        return { ok: true, world: worldSummary(dataDir), state: readWorldState(dataDir), files: listWorldFiles(dataDir) };
      }

      if (name === "world_kit") {
        return {
          ok: true,
          browserScriptTags: [
            "<script src=\"./vendor/three.min.js\"></script>",
            "<script src=\"./vendor/fastnoise-lite.js\"></script>",
            "<script src=\"./vendor/meshoptimizer.js\"></script>",
            "<script src=\"./vendor/recast-navigation.js\"></script>",
            "<script src=\"./vendor/rapier3d.js\"></script>",
            "<script src=\"./vendor/three-postfx.js\"></script>",
            "<script src=\"./vendor/mind-world-kit.js\"></script>",
          ],
          globals: {
            FastNoiseLite: "FastNoiseLite.default || FastNoiseLite; new FNL(); noise.GetNoise(x, y)",
            Meshopt: "await Meshopt.MeshoptEncoder.ready; Meshopt.MeshoptDecoder, Meshopt.MeshoptSimplifier",
            RecastNavigation: "await RecastNavigation.init(); RecastNavigation.generators builds navmeshes",
            RAPIER: "const R = RAPIER.default || RAPIER; await R.init(); new R.World({ x: 0, y: -9.81, z: 0 })",
            THREE_POSTFX: "EffectComposer, RenderPass, UnrealBloomPass, OutputPass, GTAOPass, SSAOPass, RGBELoader, GLTFLoader, OrbitControls, Sky, Water (needs THREE first)",
            MindWorldKit: "applyEnvironment(renderer, scene, 'dawn'|'day'|'dusk'|'night'|'studio'), createSun, createComposer(renderer, scene, camera, { bloom, ao }), waterMaterial, cloudLayerMaterial, enableHeightFog, proceduralPbrTextures, terrainMaterial, hdriDataUrl",
          },
          nodeImports: ["fastnoise-lite", "meshoptimizer", "recast-navigation", "@dimforge/rapier3d-compat", "three"],
          blender: "import sys; sys.path.append('/app/world-kit'); import blender_world_kit as wk; wk.light_with_hdri('dusk'); wk.setup_render(); wk.export_glb('assets/scene.glb')",
          hdriFiles: ["/app/world-kit/hdri/dawn.hdr", "/app/world-kit/hdri/day.hdr", "/app/world-kit/hdri/dusk.hdr", "/app/world-kit/hdri/night.hdr", "/app/world-kit/hdri/studio.hdr"],
          optimizeGlb: "node /app/world-kit/optimize-glb.mjs assets/scene.glb assets/scene.opt.glb [--simplify 0.5]  (meshoptimizer EXT_meshopt_compression; load with THREE_POSTFX.MeshoptDecoder)",
          persistentWorld: worldSummary(dataDir),
        };
      }

      if (name === "x402_generate_image" || name === "x402_generate_video") {
        const kind = name === "x402_generate_video" ? "video" : "image";
        if (args.action === "models") return await listMediaModels(kind, { fetchImpl });
        const body = kind === "video" ? videoRequestBody(args) : imageRequestBody(args);
        if (!body.prompt) return { ok: false, error: "prompt is required" };
        const gen = await generateMedia(dataDir, kind, body, { pay: args.pay === true, maxUsdc: args.maxUsdc ?? null, fetchImpl });
        if (!gen.ok || !gen.paid) return { ...gen, model: body.model };
        const projSlug = String(args.project || "world").replace(/[^a-z0-9_-]/gi, "") || "world";
        if (projSlug === "world") ensurePersistentWorld(dataDir);
        const fallback = kind === "video" ? "clip.mp4" : "image.png";
        let safeFile = path.basename(String(args.filename || fallback)).replace(/[^A-Za-z0-9_.-]/g, "_");
        if (kind === "video" && !/\.(mp4|webm)$/i.test(safeFile)) safeFile += ".mp4";
        if (kind === "image" && !/\.(png|jpe?g|webp)$/i.test(safeFile)) safeFile += ".png";
        const outPath = safeProjectPath(projectsRoot, path.join(projSlug, "assets", safeFile));
        mkdirSync(path.dirname(outPath), { recursive: true });
        writeFileSync(outPath, gen.buffer);
        studioStore.logActivity({ action: "Generated " + kind + " with " + body.model + " via BlockRun x402 (" + gen.paidUsdc + " USDC)", tool: name, plugin: "BlockRun x402", status: "done" });
        return { ok: true, paid: true, paidUsdc: gen.paidUsdc, model: body.model, project: projSlug, path: projSlug + "/assets/" + safeFile, bytes: gen.buffer.length, contentType: gen.contentType, sourceUrl: gen.sourceUrl };
      }

      if (name.startsWith("x_") && X_TOOL_DEFINITIONS.some((d) => d.function.name === name)) return runXTool(dataDir, name, args);

      return { ok: false, error: `Unknown tool: ${name}` };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    } finally {
      onEvent({ type: "tool_end", name });
    }
  }

  return { execute, getPublished: () => published, getInspected: () => inspected };
}
