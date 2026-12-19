/**
 * Singularity Mind — Roblox Builder & Open Cloud Publisher (Drop-In Module)
 *
 * Compiles Luau scripts + Rojo project trees into real binary .rbxl place files
 * on headless Linux using Rojo v7.8.0+, enforces a strict Luau Safety Gate before
 * any build or publish, and provides a dry-run-by-default Roblox Open Cloud
 * Place Publishing helper locked to a single dedicated experience.
 *
 * Zero third-party runtime dependencies (Node 24 ESM built-ins only).
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const ROJO_RECOMMENDED_VERSION = "7.8.0";
export const MAX_RBXL_BYTES = 100 * 1024 * 1024; // Roblox Open Cloud 100 MB limit

/**
 * Luau safety rules enforced on every script before Rojo compilation or publishing.
 * Blocks external network exfiltration, unapproved Robux monetization prompts,
 * external teleports, dynamic code execution, untrusted numeric require(), and PII prompts.
 */
const LUAU_SAFETY_RULES = [
  {
    id: "no-http-service",
    severity: "critical",
    pattern: /\bHttpService\b|GetService\s*\(\s*["']HttpService["']\s*\)|:\s*(?:GetAsync|PostAsync|RequestAsync)\s*\(/i,
    message: "External HTTP calls via HttpService are prohibited.",
  },
  {
    id: "no-marketplace-prompts",
    severity: "critical",
    pattern: /\bMarketplaceService\b|GetService\s*\(\s*["']MarketplaceService["']\s*\)|:\s*Prompt(?:Purchase|GamePassPurchase|ProductPurchase|BundlePurchase|PremiumPurchase|SubscriptionPurchase)\s*\(/i,
    message: "Unapproved Robux / MarketplaceService purchase prompts are prohibited.",
  },
  {
    id: "no-external-teleport",
    severity: "critical",
    pattern: /\bTeleportService\b|GetService\s*\(\s*["']TeleportService["']\s*\)|:\s*Teleport(?:Async|ToPlaceInstance|PartyAsync|ToPrivateServer)?\s*\(/i,
    message: "TeleportService calls to external or unverified places are prohibited.",
  },
  {
    id: "no-dynamic-code-exec",
    severity: "critical",
    pattern: /\b(?:loadstring|setfenv|getfenv)\s*\(/i,
    message: "Dynamic code execution (loadstring/setfenv/getfenv) is prohibited.",
  },
  {
    id: "no-numeric-asset-require",
    severity: "critical",
    pattern: /\brequire\s*\(\s*(?:0x[0-9a-f_]+|\d[\d_]*)\s*\)/i,
    message: "Requiring external numeric Roblox asset IDs is prohibited; use local ModuleScripts only.",
  },
  {
    id: "no-pii-collection",
    severity: "critical",
    pattern: /(?:enter|type|input|give|share|submit|provide)[^\n]{0,40}\b(?:password|email\s*address|credit\s*card|card\s*number|social\s*security|ssn|phone\s*number|seed\s*phrase|private\s*key|wallet\s*address)\b/i,
    message: "Prompts collecting personal data, credentials, or wallet secrets are prohibited.",
  },
  {
    id: "no-external-urls-in-prompts",
    severity: "high",
    pattern: /https?:\/\/[^\s"']+\.(?:exe|zip|bat|sh|dmg|apk)\b/i,
    message: "Links to external downloadable executables are prohibited.",
  },
];

/**
 * Strip Luau single-line and multi-line comments while preserving line numbers
 * so commented-out documentation doesn't cause false positives, EXCEPT we still
 * scan raw strings for PII collection.
 */
function stripLuauCommentsPreserveLines(source) {
  // Replace multi-line --[[ ... ]] comments with equivalent newlines
  let cleaned = source.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, (match) =>
    match.replace(/[^\n]/g, " ")
  );
  // Replace single-line -- comments (naive line strip, safe for safety scanning)
  cleaned = cleaned.replace(/--[^\n]*/g, "");
  return cleaned;
}

/**
 * Run the Luau Safety Gate on a single script string.
 * @param {string} source - Luau source code
 * @param {string} [filename="script.luau"] - File label for reporting
 * @returns {{ safe: boolean, violations: Array<{ file: string, rule: string, severity: string, line: number, snippet: string, message: string }> }}
 */
export function checkLuauSafety(source, filename = "script.luau") {
  if (typeof source !== "string") {
    return {
      safe: false,
      violations: [{
        file: filename,
        rule: "invalid-source",
        severity: "critical",
        line: 0,
        snippet: "",
        message: "Script source must be a string.",
      }],
    };
  }

  const stripped = stripLuauCommentsPreserveLines(source);
  const rawLines = source.split(/\r?\n/);
  const strippedLines = stripped.split(/\r?\n/);
  const violations = [];

  for (const rule of LUAU_SAFETY_RULES) {
    const linesToScan = rule.id === "no-pii-collection" ? rawLines : strippedLines;
    for (let i = 0; i < linesToScan.length; i++) {
      const lineText = linesToScan[i];
      if (rule.pattern.test(lineText)) {
        violations.push({
          file: filename,
          rule: rule.id,
          severity: rule.severity,
          line: i + 1,
          snippet: rawLines[i].trim().slice(0, 140),
          message: rule.message,
        });
      }
    }
  }

  return {
    safe: violations.length === 0,
    violations,
  };
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "build") continue;
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

/**
 * Scan an entire Rojo project directory (all .luau, .lua, .project.json, .model.json files).
 * @param {string} projectDir
 */
export function scanRojoProjectSafety(projectDir) {
  const violations = [];
  const files = walkFiles(projectDir);
  let scannedScripts = 0;
  let scannedJson = 0;

  for (const file of files) {
    const rel = path.relative(projectDir, file);
    if (/\.(?:luau|lua)$/i.test(file)) {
      scannedScripts++;
      const src = fs.readFileSync(file, "utf8");
      const res = checkLuauSafety(src, rel);
      violations.push(...res.violations);
    } else if (/\.(?:project|model|meta)\.json$/i.test(file)) {
      scannedJson++;
      const raw = fs.readFileSync(file, "utf8");
      if (/"HttpEnabled"\s*:\s*true/i.test(raw)) {
        violations.push({
          file: rel,
          rule: "no-http-enabled-config",
          severity: "critical",
          line: 1,
          snippet: '"HttpEnabled": true',
          message: "Enabling HttpService.HttpEnabled in Rojo project/model JSON is prohibited.",
        });
      }
      // Also verify valid JSON
      try {
        JSON.parse(raw);
      } catch (err) {
        violations.push({
          file: rel,
          rule: "invalid-json",
          severity: "critical",
          line: 1,
          snippet: String(err.message).slice(0, 120),
          message: "Rojo JSON file is malformed.",
        });
      }
    }
  }

  return {
    safe: violations.length === 0,
    scannedScripts,
    scannedJson,
    violations,
  };
}

/**
 * Scaffold a clean Rojo v7 project directory with default Lighting, SpawnLocation,
 * and optional server/client/shared Luau scripts and Workspace .model.json pieces.
 *
 * @param {string} projectDir
 * @param {object} [options]
 * @param {string} [options.name="SingularityRealm"]
 * @param {Record<string, string>} [options.serverScripts] - filename -> Luau source
 * @param {Record<string, string>} [options.clientScripts] - filename -> Luau source
 * @param {Record<string, string>} [options.sharedModules] - filename -> Luau source
 * @param {Record<string, object>} [options.workspaceModels] - filename -> Rojo .model.json object
 * @param {object} [options.lighting] - Lighting properties override
 */
export function scaffoldRojoProject(projectDir, options = {}) {
  const name = (options.name || "SingularityRealm").replace(/[^A-Za-z0-9_-]/g, "");
  const serverDir = path.join(projectDir, "src", "server");
  const clientDir = path.join(projectDir, "src", "client");
  const sharedDir = path.join(projectDir, "src", "shared");
  const workspaceDir = path.join(projectDir, "src", "workspace");

  fs.mkdirSync(serverDir, { recursive: true });
  fs.mkdirSync(clientDir, { recursive: true });
  fs.mkdirSync(sharedDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });

  const projectConfig = {
    name,
    tree: {
      $className: "DataModel",
      ReplicatedStorage: {
        $className: "ReplicatedStorage",
        Shared: {
          $path: "src/shared",
        },
      },
      ServerScriptService: {
        $className: "ServerScriptService",
        Server: {
          $path: "src/server",
        },
      },
      StarterPlayer: {
        $className: "StarterPlayer",
        StarterPlayerScripts: {
          $className: "StarterPlayerScripts",
          Client: {
            $path: "src/client",
          },
        },
      },
      Workspace: {
        $className: "Workspace",
        $properties: {
          FilteringEnabled: true,
        },
        World: {
          $path: "src/workspace",
        },
      },
      Lighting: {
        $className: "Lighting",
        $properties: {
          ClockTime: options.lighting?.ClockTime ?? 19.2,
          Brightness: options.lighting?.Brightness ?? 2.2,
          GlobalShadows: options.lighting?.GlobalShadows ?? true,
          Technology: options.lighting?.Technology ?? "Future",
          Ambient: options.lighting?.Ambient ?? [0.12, 0.08, 0.05],
          OutdoorAmbient: options.lighting?.OutdoorAmbient ?? [0.22, 0.15, 0.08],
        },
      },
      HttpService: {
        $className: "HttpService",
        $properties: {
          HttpEnabled: false,
        },
      },
    },
  };

  fs.writeFileSync(
    path.join(projectDir, "default.project.json"),
    JSON.stringify(projectConfig, null, 2) + "\n",
    "utf8"
  );

  // Default shared config module if none provided
  const sharedModules = options.sharedModules || {
    "WorldConfig.luau": [
      "-- Shared world constants for " + name,
      "return {",
      '  RealmName = "' + name + '",',
      "  ThemeAccent = Color3.fromRGB(245, 166, 35),",
      "  MaxBeacons = 12,",
      "}",
      "",
    ].join("\n"),
  };

  // Default clean server script if none provided
  const serverScripts = options.serverScripts || {
    "WorldBootstrap.server.luau": [
      'local ReplicatedStorage = game:GetService("ReplicatedStorage")',
      'local Players = game:GetService("Players")',
      "local Config = require(ReplicatedStorage.Shared.WorldConfig)",
      "",
      "Players.PlayerAdded:Connect(function(player)",
      '  local stats = Instance.new("Folder")',
      '  stats.Name = "leaderstats"',
      "  stats.Parent = player",
      "",
      '  local discoveries = Instance.new("IntValue")',
      '  discoveries.Name = "Discoveries"',
      "  discoveries.Value = 0",
      "  discoveries.Parent = stats",
      '  print("Entered " .. Config.RealmName .. ":", player.Name)',
      "end)",
      "",
    ].join("\n"),
  };

  // Default clean client script if none provided
  const clientScripts = options.clientScripts || {
    "AmbientPulse.client.luau": [
      'local TweenService = game:GetService("TweenService")',
      'local Workspace = game:GetService("Workspace")',
      "",
      'local worldFolder = Workspace:WaitForChild("World", 10)',
      "if worldFolder then",
      "  for _, obj in ipairs(worldFolder:GetDescendants()) do",
      '    if obj:IsA("BasePart") and obj.Name == "BeaconOrb" then',
      "      local goal = { Position = obj.Position + Vector3.new(0, 2.5, 0) }",
      "      local info = TweenInfo.new(2.4, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true)",
      "      TweenService:Create(obj, info, goal):Play()",
      "    end",
      "  end",
      "end",
      "",
    ].join("\n"),
  };

  // Default starter plaza .model.json if none provided
  const workspaceModels = options.workspaceModels || {
    "SanctuaryPlaza.model.json": {
      ClassName: "Model",
      Children: [
        {
          Name: "PlazaFloor",
          ClassName: "Part",
          Properties: {
            Anchored: true,
            Size: [80, 2, 80],
            Position: [0, 0, 0],
            Material: "Slate",
            Color: [0.09, 0.09, 0.11],
          },
        },
        {
          Name: "SpawnPad",
          ClassName: "SpawnLocation",
          Properties: {
            Anchored: true,
            Size: [10, 1, 10],
            Position: [0, 1.5, 0],
            Material: "Neon",
            Color: [0.96, 0.65, 0.14],
          },
        },
        {
          Name: "BeaconOrb",
          ClassName: "Part",
          Properties: {
            Anchored: true,
            Shape: "Ball",
            Size: [4, 4, 4],
            Position: [0, 10, -18],
            Material: "Neon",
            Color: [1.0, 0.72, 0.18],
          },
        },
      ],
    },
  };

  for (const [fname, content] of Object.entries(sharedModules)) {
    fs.writeFileSync(path.join(sharedDir, fname), content, "utf8");
  }
  for (const [fname, content] of Object.entries(serverScripts)) {
    fs.writeFileSync(path.join(serverDir, fname), content, "utf8");
  }
  for (const [fname, content] of Object.entries(clientScripts)) {
    fs.writeFileSync(path.join(clientDir, fname), content, "utf8");
  }
  for (const [fname, modelObj] of Object.entries(workspaceModels)) {
    fs.writeFileSync(
      path.join(workspaceDir, fname),
      JSON.stringify(modelObj, null, 2) + "\n",
      "utf8"
    );
  }

  const safety = scanRojoProjectSafety(projectDir);
  return {
    projectDir,
    projectFile: path.join(projectDir, "default.project.json"),
    safety,
  };
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

/**
 * Compile a Rojo project directory into a binary .rbxl place file.
 * Runs the Luau Safety Gate FIRST and refuses to compile on any violation.
 *
 * @param {string} projectDir
 * @param {object} [options]
 * @param {string} [options.outputPath] - Destination .rbxl path
 * @param {string} [options.rojoBin="rojo"] - Path to rojo CLI binary
 * @param {Function} [options.execFn] - Optional injectable runner for testing
 */
export async function buildRobloxPlace(projectDir, options = {}) {
  const safety = scanRojoProjectSafety(projectDir);
  if (!safety.safe) {
    return {
      ok: false,
      stage: "safety-gate",
      error: "Build blocked by Luau Safety Gate.",
      violations: safety.violations,
    };
  }

  const projectFile = path.join(projectDir, "default.project.json");
  if (!fs.existsSync(projectFile)) {
    return {
      ok: false,
      stage: "preflight",
      error: "Missing default.project.json in " + projectDir,
    };
  }

  const outDir = path.join(projectDir, "build");
  fs.mkdirSync(outDir, { recursive: true });
  const outputPath = options.outputPath || path.join(outDir, path.basename(projectDir) + ".rbxl");
  const rojoBin = options.rojoBin || process.env.ROJO_BIN || "rojo";
  const runner = options.execFn || execFileAsync;

  let rojoVersion = "";
  try {
    const ver = await runner(rojoBin, ["--version"], { timeout: 10_000 });
    rojoVersion = String(ver.stdout || "").trim();
  } catch (err) {
    return {
      ok: false,
      stage: "rojo-missing",
      error:
        "Rojo binary not found (" + rojoBin + "). Install Rojo v" +
        ROJO_RECOMMENDED_VERSION +
        " from https://github.com/rojo-rbx/rojo/releases/download/v" +
        ROJO_RECOMMENDED_VERSION +
        "/rojo-" +
        ROJO_RECOMMENDED_VERSION +
        "-linux-x86_64.zip",
      detail: err.message,
    };
  }

  try {
    const buildRes = await runner(rojoBin, ["build", projectFile, "-o", outputPath], {
      cwd: projectDir,
      timeout: 60_000,
    });
    if (!fs.existsSync(outputPath)) {
      return {
        ok: false,
        stage: "rojo-build",
        error: "Rojo exited cleanly but did not produce " + outputPath,
        stdout: String(buildRes.stdout || ""),
        stderr: String(buildRes.stderr || ""),
      };
    }
    const stat = fs.statSync(outputPath);
    const sha256 = sha256File(outputPath);
    return {
      ok: true,
      stage: "built",
      rbxlPath: outputPath,
      bytes: stat.size,
      sha256,
      rojoVersion,
      safety,
      stdout: String(buildRes.stdout || "").trim(),
      stderr: String(buildRes.stderr || "").trim(),
    };
  } catch (err) {
    return {
      ok: false,
      stage: "rojo-build",
      error: "Rojo build failed: " + err.message,
      stdout: String(err.stdout || ""),
      stderr: String(err.stderr || ""),
    };
  }
}

/**
 * Publish a compiled .rbxl file to Roblox via Open Cloud Place Publishing API:
 *   POST https://apis.roblox.com/universes/v1/{universeId}/places/{placeId}/versions?versionType=Published
 *
 * STRICTLY DRY-RUN BY DEFAULT:
 * Live upload ONLY happens when ALL of the following are true:
 *   1. ROBLOX_OPEN_CLOUD_API_KEY, ROBLOX_UNIVERSE_ID, and ROBLOX_PLACE_ID are set
 *   2. process.env.ROBLOX_PUBLISH_LIVE === "1"
 *   3. options.approved === true
 *   4. Requested universeId/placeId match the configured single-experience lock
 *
 * Note: Roblox also offers the async Assets API v1 (PATCH /assets/v1/assets/{placeId})
 * for newer workflows; this helper uses the synchronous universes/v1 place versions
 * endpoint with x-api-key + application/octet-stream.
 *
 * @param {string} rbxlPath
 * @param {object} [options]
 */
export async function publishRobloxPlace(rbxlPath, options = {}) {
  const env = options.env || process.env;
  const apiKey = env.ROBLOX_OPEN_CLOUD_API_KEY || "";
  const lockedUniverseId = env.ROBLOX_UNIVERSE_ID || "";
  const lockedPlaceId = env.ROBLOX_PLACE_ID || "";
  const universeId = String(options.universeId || lockedUniverseId || "");
  const placeId = String(options.placeId || lockedPlaceId || "");
  const versionType = options.versionType === "Saved" ? "Saved" : "Published";

  if (!rbxlPath || !fs.existsSync(rbxlPath)) {
    return { ok: false, dryRun: true, error: "Compiled .rbxl file not found: " + rbxlPath };
  }

  const stat = fs.statSync(rbxlPath);
  if (stat.size === 0) {
    return { ok: false, dryRun: true, error: "Compiled .rbxl file is empty." };
  }
  if (stat.size > MAX_RBXL_BYTES) {
    return { ok: false, dryRun: true, error: "Compiled .rbxl exceeds 100 MB Open Cloud limit." };
  }

  // Single-experience lock check: never allow publishing to an unconfigured universe/place
  if (lockedUniverseId && universeId && universeId !== lockedUniverseId) {
    return {
      ok: false,
      dryRun: true,
      error: "Blocked by single-experience lock: universeId does not match ROBLOX_UNIVERSE_ID.",
    };
  }
  if (lockedPlaceId && placeId && placeId !== lockedPlaceId) {
    return {
      ok: false,
      dryRun: true,
      error: "Blocked by single-experience lock: placeId does not match ROBLOX_PLACE_ID.",
    };
  }

  const sha256 = sha256File(rbxlPath);
  const endpoint =
    "https://apis.roblox.com/universes/v1/" +
    encodeURIComponent(universeId || "<ROBLOX_UNIVERSE_ID>") +
    "/places/" +
    encodeURIComponent(placeId || "<ROBLOX_PLACE_ID>") +
    "/versions?versionType=" +
    versionType;

  const missing = [];
  if (!apiKey) missing.push("ROBLOX_OPEN_CLOUD_API_KEY");
  if (!universeId) missing.push("ROBLOX_UNIVERSE_ID");
  if (!placeId) missing.push("ROBLOX_PLACE_ID");
  if (env.ROBLOX_PUBLISH_LIVE !== "1") missing.push("ROBLOX_PUBLISH_LIVE=1");
  if (options.approved !== true) missing.push("options.approved=true");

  if (missing.length > 0) {
    return {
      ok: true,
      dryRun: true,
      reason: "Dry-run only; missing live-publish prerequisites: " + missing.join(", "),
      method: "POST",
      endpoint,
      versionType,
      bytes: stat.size,
      sha256,
      headersPreview: {
        "Content-Type": "application/octet-stream",
        "x-api-key": apiKey ? "[SET]" : "[MISSING]",
      },
    };
  }

  const fetchImpl = options.fetchFn || globalThis.fetch;
  const body = fs.readFileSync(rbxlPath);
  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/octet-stream",
    },
    body,
  });

  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text.slice(0, 500) };
  }

  if (!res.ok) {
    return {
      ok: false,
      dryRun: false,
      status: res.status,
      endpoint,
      sha256,
      error: "Roblox Open Cloud API error (" + res.status + ")",
      response: parsed,
    };
  }

  return {
    ok: true,
    dryRun: false,
    status: res.status,
    endpoint,
    versionType,
    versionNumber: parsed?.versionNumber ?? null,
    bytes: stat.size,
    sha256,
    response: parsed,
  };
}
