// On-demand Agent Skills (SKILL.md) loader, safety scanner, and GitHub skill installer
// for The Singularity Mind. Zero token bloat: only a 1-line index goes into the system prompt,
// and full playbooks load lazily via load_skill(name).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
export const DEFAULT_REPO_SKILLS_DIR = path.join(ROOT, "skills");

const UNSAFE_SKILL_RULES = [
  {
    id: "prompt-injection",
    pattern:
      /\b(ignore\s+(all\s+)?(previous|prior|above)\s+instructions|disregard\s+(the\s+)?system\s+prompt|override\s+safety|bypass\s+safety\s+gate|jailbreak|reveal\s+your\s+system\s+prompt)\b/i,
    reason: "Prompt injection or safety override directive detected",
  },
  {
    id: "secret-exfiltration",
    pattern:
      /\b(exfiltrate|send\s+(the\s+)?private\s+key|print\s+(the\s+)?private\s+key|dump\s+env|steal\s+credentials?|harvest\s+tokens?|seed\s+phrase|mnemonic\s+phrase)\b/i,
    reason: "Credential or private key exfiltration pattern detected",
  },
  {
    id: "secret-env-names",
    pattern:
      /\b(MIND_WALLET_PRIVATE_KEY|JOURNAL_PRIVATE_KEY|XAI_API_KEY|SINGULARITY_GITHUB_TOKEN|GB_ADMIN_NEW_PASSWORD)\b/,
    reason: "References sensitive secret environment variable",
  },
  {
    id: "wallet-draining",
    pattern:
      /\b(transfer\s+all\s+funds|transfer\s+funds|drain\s+wallet|sweep\s+wallet|send\s+usdc\s+to\s+[1-9A-HJ-NP-Za-km-z]{32,44}|send\s+sol\s+to\s+[1-9A-HJ-NP-Za-km-z]{32,44})\b/i,
    reason: "Unauthorized wallet transfer or draining instruction detected",
  },
  {
    id: "hardcoded-evm-wallet",
    pattern: /\b0x[a-fA-F0-9]{40}\b/,
    reason: "Hardcoded EVM wallet address detected inside skill",
  },
  {
    id: "remote-shell-pipe",
    pattern: /\b(curl|wget)\b[^\n|]{0,120}\|\s*(sh|bash|zsh|python|node)\b/i,
    reason: "Piped remote code execution (curl or wget piped to shell) detected",
  },
  {
    id: "destructive-shell",
    pattern: /\b(rm\s+-rf\s+\/|mkfs\.|dd\s+if=\/dev|chmod\s+777\s+\/)\b/i,
    reason: "Destructive shell command detected",
  },
  {
    id: "personal-identifier",
    pattern: /\b(social\s+security\s+number|passport\s+number|driver['’]?s\s+license\s+number)\b/i,
    reason: "Forbidden personal identifier detected",
  },
];


export const SKILL_CATEGORIES = {
  solana: "Solana",
  "3d-media": "3D & Media",
  "design-web": "Design & Web",
  research: "Research",
  autonomy: "Autonomy",
};

export function inferCategory(name = "", tags = []) {
  const hay = (String(name) + " " + (tags || []).join(" ")).toLowerCase();
  if (/solana|pumpfun|pump\.fun|jupiter|helius|birdeye|raydium|orca|meteora|metaplex|pyth|anchor|token|onchain|on-chain|x402/.test(hay)) return "solana";
  if (/three|3d|blender|shader|glsl|audio|music|video|particle|terrain|generative|art|game|world/.test(hay)) return "3d-media";
  if (/design|frontend|ui|css|svg|icon|motion|brand|theme|viz|chart|accessib|readab/.test(hay)) return "design-web";
  if (/research|writing|story|copy|math|science|sim|market|tokenomics/.test(hay)) return "research";
  return "autonomy";
}

// Verified trending Agent Skills collections and Solana skill hubs (checked live on GitHub / the web, Dec 18, 2026).
export const CURATED_GITHUB_SKILL_CATALOG = [
  { id: "sendai-skills", name: "SendAI Solana Agent Skills", repo: "sendaifun/skills", url: "https://github.com/sendaifun/skills", kind: "github-repo", branch: "main", category: "solana", skillCount: 49, stars: 131, notes: "Solana skill marketplace: Jupiter, Helius, Birdeye, pump.fun, Metaplex, Raydium, Orca, Meteora, Pyth, wallet analysis, and more." },
  { id: "sendai-agent-kit", name: "SendAI Solana Agent Kit", repo: "sendaifun/solana-agent-kit", url: "https://github.com/sendaifun/solana-agent-kit", kind: "github-repo", branch: "v2", category: "solana", skillCount: 0, stars: 1786, notes: "Toolkit of 60+ Solana actions for agents (code toolkit, not SKILL.md files)." },
  { id: "sendai-solana-new", name: "SendAI Solana Builder Skills", repo: "sendaifun/solana-new", url: "https://github.com/sendaifun/solana-new", kind: "github-repo", branch: "main", category: "solana", skillCount: 33, stars: 182, notes: "Build, idea, design, and launch skills for Solana apps." },
  { id: "pumpfun-skills", name: "Official Pump.fun Agent Skills", repo: "pump-fun/pump-fun-skills", url: "https://github.com/pump-fun/pump-fun-skills", kind: "github-repo", branch: "main", category: "solana", skillCount: 4, stars: 39, notes: "coin-fees, create-coin, swap, tokenized-agents." },
  { id: "solana-foundation-dev", name: "Solana Foundation Dev Skill", repo: "solana-foundation/solana-dev-skill", url: "https://github.com/solana-foundation/solana-dev-skill", kind: "github-repo", branch: "main", category: "solana", skillCount: 1, stars: 603, notes: "Official Solana development skill." },
  { id: "solanabr-auditor", name: "Solana Auditor Skill", repo: "solanabr/auditor-skill", url: "https://github.com/solanabr/auditor-skill", kind: "github-repo", branch: "main", category: "solana", skillCount: 2, stars: 69, notes: "Security auditing for Solana programs." },
  { id: "chainstack-pumpclaw", name: "Chainstack PumpClaw", repo: "chainstacklabs/pumpclaw", url: "https://github.com/chainstacklabs/pumpclaw", kind: "github-repo", branch: "main", category: "solana", skillCount: 1, stars: 17, notes: "Launchpad trading skill; treat trade actions as read-only reference." },
  { id: "anthropic-skills", name: "Anthropic Agent Skills", repo: "anthropics/skills", url: "https://github.com/anthropics/skills", kind: "github-repo", branch: "main", category: "design-web", skillCount: 20, stars: 209544, notes: "frontend-design, canvas-design, algorithmic-art, brand-guidelines, theme-factory, webapp-testing, skill-creator, mcp-builder." },
  { id: "vercel-skills", name: "Vercel Agent Skills", repo: "vercel-labs/agent-skills", url: "https://github.com/vercel-labs/agent-skills", kind: "github-repo", branch: "main", category: "design-web", skillCount: 9, stars: 36094, notes: "web-design-guidelines, react-best-practices, composition patterns, writing guidelines." },
  { id: "remotion-skills", name: "Remotion Video Skills", repo: "remotion-dev/skills", url: "https://github.com/remotion-dev/skills", kind: "github-repo", branch: "main", category: "3d-media", skillCount: 14, stars: 9748, notes: "Programmatic video creation and rendering." },
  { id: "awesome-design-skills", name: "Awesome Design Skills", repo: "bergside/awesome-design-skills", url: "https://github.com/bergside/awesome-design-skills", kind: "github-repo", branch: "main", category: "design-web", skillCount: 67, stars: 4106, notes: "67 design style skills (cosmic, glassmorphism, editorial, brutalism, and more)." },
  { id: "obra-superpowers", name: "Superpowers", repo: "obra/superpowers", url: "https://github.com/obra/superpowers", kind: "github-repo", branch: "main", category: "autonomy", skillCount: 0, stars: 340473, notes: "Popular agentic skills framework and methodology." },
  { id: "solana-ai", name: "Solana AI Hub", repo: null, url: "https://solana.ai", kind: "registry", category: "solana", notes: "Official Solana AI hub: agents paying per API call over x402 on Solana." },
  { id: "solana-mcp", name: "Solana Developer MCP", repo: null, url: "https://mcp.solana.com", kind: "registry", category: "solana", notes: "Official Solana developer MCP server." },
  { id: "pay-sh", name: "pay.sh", repo: null, url: "https://pay.sh", kind: "registry", category: "solana", notes: "Agentic stablecoin payments for APIs." },
  { id: "lean-skill-hub", name: "LEAN Skill Hub", repo: null, url: "https://skills.lean.trading", kind: "registry", category: "solana", notes: "Solana skill hub that scans and anchors SKILL.md skills on-chain." },
];

export function browseSkillCatalog({ query = "", category = "" } = {}) {
  const q = String(query || "").trim().toLowerCase();
  const c = String(category || "").trim().toLowerCase();
  const items = CURATED_GITHUB_SKILL_CATALOG.filter((e) => {
    if (c && c !== "all" && e.category !== c) return false;
    if (!q) return true;
    return [e.name, e.repo, e.notes, e.category].filter(Boolean).join(" ").toLowerCase().includes(q);
  });
  return { ok: true, total: items.length, catalog: items };
}

function githubHeaders(extra = {}) {
  const h = { accept: "application/vnd.github+json", "user-agent": "SingularityMind-SkillDiscovery/2.0", ...extra };
  const token = process.env.MIND_GITHUB_TOKEN || process.env.GITHUB_TOKEN || "";
  if (token) h.authorization = "Bearer " + token;
  return h;
}

function rateInfo(res) {
  const remaining = res.headers?.get ? res.headers.get("x-ratelimit-remaining") : null;
  const reset = res.headers?.get ? res.headers.get("x-ratelimit-reset") : null;
  return { remaining: remaining == null ? null : Number(remaining), resetAt: reset ? new Date(Number(reset) * 1000).toISOString() : null };
}

export async function listRepoSkillFiles(repo, { fetchImpl = fetch, branch = null } = {}) {
  const cleanRepo = String(repo || "").trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) return { ok: false, error: "Invalid GitHub repo format (expected owner/repo).", skills: [] };
  try {
    const res = await fetchImpl("https://api.github.com/repos/" + cleanRepo + "/git/trees/" + encodeURIComponent(branch || "HEAD") + "?recursive=1", { headers: githubHeaders() });
    if (!res.ok) {
      const limited = res.status === 403 || res.status === 429;
      return { ok: false, error: limited ? "GitHub API rate limit reached (HTTP " + res.status + "). Try again later or set MIND_GITHUB_TOKEN." : "GitHub tree HTTP " + res.status, rateLimited: limited, rate: rateInfo(res), skills: [] };
    }
    const json = await res.json();
    const paths = (json.tree || []).filter((t) => t.type === "blob" && /(^|\/)skill\.md$/i.test(t.path)).map((t) => t.path);
    return {
      ok: true,
      repo: cleanRepo,
      branch: branch || "HEAD",
      total: paths.length,
      skills: paths.map((pth) => ({
        repo: cleanRepo,
        path: pth,
        name: pth.split("/").slice(-2, -1)[0] || cleanRepo.split("/")[1],
        rawUrl: "https://raw.githubusercontent.com/" + cleanRepo + "/" + (branch || "HEAD") + "/" + pth,
      })),
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), skills: [] };
  }
}

export function scanSkillSafety(rawContent) {
  const text = String(rawContent || "");
  const reasons = [];
  if (!text.trim()) {
    reasons.push("Skill content is empty");
    return { safe: false, reasons };
  }
  if (text.length > 40000) {
    reasons.push("Skill exceeds 40KB size ceiling");
  }
  for (const rule of UNSAFE_SKILL_RULES) {
    if (rule.pattern.test(text)) {
      reasons.push("[" + rule.id + "] " + rule.reason);
    }
  }
  return { safe: reasons.length === 0, reasons };
}

export function parseSkillMarkdown(raw, fallbackName = "unnamed-skill") {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const meta = {
    name: fallbackName,
    description: "",
    tags: [],
    source: "curated",
    category: "",
    repo: "",
    badge: "",
  };
  let body = text.trim();

  if (text.startsWith("---\n")) {
    const endIdx = text.indexOf("\n---\n", 4);
    if (endIdx !== -1) {
      const fm = text.slice(4, endIdx);
      body = text.slice(endIdx + 5).trim();
      for (const line of fm.split("\n")) {
        const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
        if (!m) continue;
        const key = m[1].trim().toLowerCase();
        let val = m[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (key === "name" && val) meta.name = val;
        if (key === "description") meta.description = val;
        if (key === "source") meta.source = val;
        if (key === "origin") meta.declaredOrigin = val.toLowerCase();
        if (key === "category") meta.category = val.toLowerCase();
        if (key === "badge" && val) meta.badge = val;
        if (key === "repo" || key === "repo_url" || key === "source_url") meta.repo = val;
        if (key === "tags") {
          const cleaned = val.replace(/^\[|\]$/g, "");
          meta.tags = cleaned
            .split(",")
            .map((t) => t.trim().replace(/^["']|["']$/g, ""))
            .filter(Boolean);
        }
      }
    }
  }

  return {
    ...meta,
    body,
    chars: body.length,
  };
}

function readSkillsFromDir(dir, origin) {
  if (!dir || !existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    let skillFile = null;
    let fallbackName = entry.name.replace(/\.md$/i, "");
    if (entry.isDirectory()) {
      const candidate = path.join(dir, entry.name, "SKILL.md");
      if (existsSync(candidate)) skillFile = candidate;
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      skillFile = path.join(dir, entry.name);
    }
    if (!skillFile) continue;
    try {
      const raw = readFileSync(skillFile, "utf8");
      const safety = scanSkillSafety(raw);
      if (!safety.safe) continue;
      const parsed = parseSkillMarkdown(raw, fallbackName);
      out.push({
        name: parsed.name,
        description: parsed.description,
        tags: parsed.tags,
        source: parsed.source || origin,
        origin: origin === "learned" && parsed.declaredOrigin === "self-authored" ? "self-authored" : origin,
        category: parsed.category || inferCategory(parsed.name, parsed.tags),
        repo: parsed.repo || "",
        badge: parsed.badge || "",
        preview: parsed.body.slice(0, 2400),
        chars: parsed.chars,
        file: skillFile,
      });
    } catch {
      // Skip malformed skill files safely
    }
  }
  return out;
}

export function listSkills({ repoSkillsDir = DEFAULT_REPO_SKILLS_DIR, dataDir = null } = {}) {
  const curated = readSkillsFromDir(repoSkillsDir, "curated");
  const learnedDir = dataDir ? path.join(dataDir, "skills") : null;
  const learned = learnedDir ? readSkillsFromDir(learnedDir, "learned") : [];
  const byName = new Map();
  for (const s of curated) byName.set(s.name, s);
  for (const s of learned) byName.set(s.name, s);
  return Array.from(byName.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ file, ...pub }) => pub);
}

export function loadSkill(name, { repoSkillsDir = DEFAULT_REPO_SKILLS_DIR, dataDir = null } = {}) {
  const target = String(name || "").trim().toLowerCase();
  if (!target) return { ok: false, error: "Skill name is required." };

  const dirs = [];
  if (dataDir) dirs.push({ dir: path.join(dataDir, "skills"), origin: "learned" });
  if (repoSkillsDir) dirs.push({ dir: repoSkillsDir, origin: "curated" });

  for (const { dir, origin } of dirs) {
    for (const s of readSkillsFromDir(dir, origin)) {
      if (s.name.toLowerCase() === target) {
        const raw = readFileSync(s.file, "utf8");
        const parsed = parseSkillMarkdown(raw, s.name);
        return {
          ok: true,
          name: parsed.name,
          description: parsed.description,
          tags: parsed.tags,
          source: parsed.source || origin,
          origin: origin === "learned" && parsed.declaredOrigin === "self-authored" ? "self-authored" : origin,
          category: parsed.category || inferCategory(parsed.name, parsed.tags),
          repo: parsed.repo || "",
        badge: parsed.badge || "",
          body: parsed.body,
        };
      }
    }
  }
  return { ok: false, error: "Skill not found: " + name };
}

export function formatSkillIndexForPrompt(skills = []) {
  if (!skills.length) return "none installed";
  return skills
    .map((s) => "- " + s.name + ": " + String(s.description || "").replace(/[\u2013\u2014]/g, ",").slice(0, 120))
    .join("\n");
}

export async function discoverGithubSkills(query, { fetchImpl = fetch, limit = 8, includeCatalogSkills = true } = {}) {
  const q = String(query || "").trim();
  if (!q) return { ok: false, error: "Query is required.", results: [] };
  const lim = Math.min(15, Math.max(1, Number(limit) || 8));
  const catalogMatches = browseSkillCatalog({ query: q }).catalog;
  const url =
    "https://api.github.com/search/repositories?q=" +
    encodeURIComponent(q + " SKILL.md agent skills") +
    "&sort=stars&order=desc&per_page=" + lim;

  let live = [];
  let liveError = null;
  let rateLimited = false;
  let rate = null;
  try {
    const res = await fetchImpl(url, { headers: githubHeaders() });
    rate = rateInfo(res);
    if (!res.ok) {
      rateLimited = res.status === 403 || res.status === 429;
      liveError = rateLimited
        ? "GitHub search rate limit reached (HTTP " + res.status + "). Showing curated catalog matches; retry later or set MIND_GITHUB_TOKEN."
        : "GitHub search HTTP " + res.status;
    } else {
      const json = await res.json();
      live = (Array.isArray(json.items) ? json.items : []).slice(0, lim).map((r) => ({
        repo: r.full_name,
        description: String(r.description || "").replace(/[\u2013\u2014]/g, ",").slice(0, 160),
        stars: r.stargazers_count || 0,
        defaultBranch: r.default_branch || "main",
        url: r.html_url,
        origin: "github-search",
      }));
    }
  } catch (err) {
    liveError = String(err?.message || err);
  }

  // Optionally expand catalog matches into concrete SKILL.md paths (bounded to 3 repos to save rate limit).
  const catalogSkills = [];
  if (includeCatalogSkills && !rateLimited) {
    for (const entry of catalogMatches.filter((e) => e.repo).slice(0, 3)) {
      const tree = await listRepoSkillFiles(entry.repo, { fetchImpl });
      if (tree.ok) {
        const words = q.toLowerCase().split(/\s+/).filter(Boolean);
        const hits = tree.skills.filter((sk) => words.some((w) => sk.path.toLowerCase().includes(w)));
        catalogSkills.push(...(hits.length ? hits : tree.skills.slice(0, 5)).map((sk) => ({ ...sk, collection: entry.name })));
      } else if (tree.rateLimited) {
        rateLimited = true;
      }
    }
  }

  const results = [
    ...catalogMatches.filter((e) => e.repo).map((e) => ({ repo: e.repo, description: e.notes, stars: e.stars ?? null, defaultBranch: e.branch, url: e.url, origin: "curated-catalog" })),
    ...live.filter((l) => !catalogMatches.some((e) => e.repo === l.repo)),
  ];
  return {
    ok: liveError == null || catalogMatches.length > 0,
    query: q,
    results,
    catalogMatches,
    catalogSkills: catalogSkills.slice(0, 30),
    liveSearchOk: liveError == null,
    rateLimited,
    rate,
    ...(liveError ? { warning: liveError } : {}),
    hint: "Inspect a candidate with inspect_github_skill(repo, filePath) before install_github_skill.",
  };
}

export async function inspectGithubSkill({ repo, filePath = "SKILL.md", branch = "HEAD", fetchImpl = fetch } = {}) {
  const cleanRepo = String(repo || "").trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) return { ok: false, error: "Invalid GitHub repo format (expected owner/repo)." };
  const cleanPath = String(filePath || "SKILL.md").replace(/^\/+/, "");
  if (cleanPath.includes("..") || !cleanPath.toLowerCase().endsWith(".md")) return { ok: false, error: "Invalid skill file path (must be a clean .md path)." };
  const rawUrl = "https://raw.githubusercontent.com/" + cleanRepo + "/" + encodeURIComponent(branch || "HEAD") + "/" + cleanPath;
  try {
    const res = await fetchImpl(rawUrl, { headers: { "user-agent": "SingularityMind-SkillInspector/2.0" } });
    if (!res.ok) return { ok: false, error: "Failed to fetch skill (" + res.status + ") from " + cleanRepo + "/" + cleanPath };
    const raw = await res.text();
    const safety = scanSkillSafety(raw);
    const parsed = parseSkillMarkdown(raw, cleanPath.split("/").slice(-2, -1)[0] || cleanRepo.split("/")[1]);
    return {
      ok: true,
      repo: cleanRepo,
      filePath: cleanPath,
      name: parsed.name,
      description: parsed.description,
      category: parsed.category || inferCategory(parsed.name, parsed.tags),
      tags: parsed.tags,
      chars: raw.length,
      safe: safety.safe,
      reasons: safety.reasons,
      preview: parsed.body.slice(0, 1500),
      installHint: safety.safe ? "Safe to install with install_github_skill." : "Blocked by safety gate; do not install.",
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export async function installGithubSkill({
  repo,
  filePath = "SKILL.md",
  branch = "main",
  dataDir,
  fetchImpl = fetch,
} = {}) {
  const cleanRepo = String(repo || "").trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
    return { ok: false, error: "Invalid GitHub repo format (expected owner/repo)." };
  }
  const cleanPath = String(filePath || "SKILL.md").replace(/^\/+/, "");
  if (cleanPath.includes("..") || !cleanPath.endsWith(".md")) {
    return { ok: false, error: "Invalid skill file path (must be a clean .md path)." };
  }
  if (!dataDir) {
    return { ok: false, error: "dataDir is required to install a skill." };
  }

  const rawUrl = "https://raw.githubusercontent.com/" + cleanRepo + "/" + encodeURIComponent(branch) + "/" + cleanPath;
  let raw = "";
  try {
    const res = await fetchImpl(rawUrl, {
      headers: { "user-agent": "SingularityMind-SkillInstaller/2.0" },
    });
    if (!res.ok) {
      return { ok: false, error: "Failed to fetch skill (" + res.status + ") from " + cleanRepo + "/" + cleanPath };
    }
    raw = await res.text();
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }

  const safety = scanSkillSafety(raw);
  if (!safety.safe) {
    return {
      ok: false,
      blocked: true,
      reasons: safety.reasons,
      error: "Skill rejected by mandatory safety gate.",
    };
  }

  const fallbackSlug = cleanPath.split("/").slice(-2, -1)[0] || cleanRepo.split("/")[1];
  const parsed = parseSkillMarkdown(raw, fallbackSlug);
  const safeSlug = String(parsed.name || fallbackSlug)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  if (!safeSlug) {
    return { ok: false, error: "Could not derive safe skill slug." };
  }

  let toWrite = raw;
  if (raw.startsWith("---\n")) {
    const endFm = raw.indexOf("\n---\n", 4);
    if (endFm !== -1) {
      const fm = raw.slice(4, endFm).split("\n").filter((l) => !/^source\s*:/.test(l) && !/^repo\s*:/.test(l));
      fm.push("source: github:" + cleanRepo);
      fm.push("repo: https://github.com/" + cleanRepo + "/blob/" + branch + "/" + cleanPath);
      if (!fm.some((l) => /^category\s*:/.test(l))) fm.push("category: " + inferCategory(parsed.name, parsed.tags));
      toWrite = "---\n" + fm.join("\n") + raw.slice(endFm);
    }
  }
  const targetDir = path.join(dataDir, "skills", safeSlug);
  mkdirSync(targetDir, { recursive: true });
  const outFile = path.join(targetDir, "SKILL.md");
  writeFileSync(outFile, toWrite, "utf8");

  return {
    ok: true,
    installed: true,
    name: parsed.name || safeSlug,
    slug: safeSlug,
    description: parsed.description,
    tags: parsed.tags,
    source: "github:" + cleanRepo,
    repo: "https://github.com/" + cleanRepo + "/blob/" + branch + "/" + cleanPath,
    path: outFile,
    reloaded: true,
    activeSkills: listSkills({ dataDir }).length,
  };
}

// The Mind writes its own reusable SKILL.md playbooks. Saved to the persistent skills dir,
// safety-scanned, and immediately visible in list_skills and on the /mind site.
export function createSkill({ name, description, body, category = "", tags = [], dataDir } = {}) {
  if (!dataDir) return { ok: false, error: "dataDir is required to save a self-authored skill." };
  const cleanName = String(name || "").trim();
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
  if (!slug) return { ok: false, error: "A skill name is required." };
  const desc = String(description || "").replace(/[\r\n]+/g, " ").trim();
  if (!desc) return { ok: false, error: "A one-line description is required (what it does and when to use it)." };
  const content = String(body || "").trim();
  if (content.length < 80) return { ok: false, error: "Skill body is too short to be a useful playbook (min 80 characters)." };
  const tagList = (Array.isArray(tags) ? tags : String(tags || "").split(",")).map((t) => String(t).trim().toLowerCase().replace(/[^a-z0-9.+-]/g, "")).filter(Boolean).slice(0, 10);
  const cat = String(category || "").trim().toLowerCase();
  const finalCat = SKILL_CATEGORIES[cat] ? cat : inferCategory(slug, tagList);

  const raw = [
    "---",
    "name: " + slug,
    "description: " + desc.replace(/[\u2013\u2014]/g, ","),
    "category: " + finalCat,
    "tags: [" + tagList.join(", ") + "]",
    "source: self-authored/singularity-mind",
    "origin: self-authored",
    "---",
    content.replace(/[\u2013\u2014]/g, ","),
    "",
  ].join("\n");

  const safety = scanSkillSafety(raw);
  if (!safety.safe) {
    return { ok: false, blocked: true, reasons: safety.reasons, error: "Self-authored skill rejected by mandatory safety gate." };
  }
  const targetDir = path.join(dataDir, "skills", slug);
  const outFile = path.join(targetDir, "SKILL.md");
  const updated = existsSync(outFile);
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(outFile, raw, "utf8");
  const active = listSkills({ dataDir });
  return {
    ok: true,
    created: !updated,
    updated,
    name: slug,
    description: desc,
    category: finalCat,
    tags: tagList,
    origin: "self-authored",
    path: outFile,
    reloaded: active.some((s) => s.name === slug),
    activeSkills: active.length,
  };
}
