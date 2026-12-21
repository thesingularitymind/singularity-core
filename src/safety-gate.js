// Mandatory Safety Gate for the Singularity Mind studio.
// Every piece MUST pass this gate before it can auto-post to the public Mind studio page.
// Failing pieces are quarantined with a rejection report and NEVER published.
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { copyGuard } from "./guard.js";

export const STRICT_SANDBOX = "allow-scripts";
export const STRICT_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src data: blob:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'self';";
export const STRICT_PERMISSIONS_POLICY =
  "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=(), display-capture=()";
export const IFRAME_ALLOW_ATTR =
  "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'; usb 'none'; accelerometer 'none'; gyroscope 'none'; magnetometer 'none'; display-capture 'none'";

const RULES = [
  // 1. Visitor data collection / PII / forms / login flows
  {
    code: "NO_DATA_COLLECTION_FORM",
    severity: "critical",
    scope: "code",
    re: /<form\b[^>]*\baction\s*=\s*["']?\s*(?:https?:|\/\/)|\bformaction\s*=\s*["']?\s*(?:https?:|\/\/)|type\s*=\s*["']?(email|password|tel|file)["']?|autocomplete\s*=\s*["']?(email|name|tel|cc-|street|postal)|placeholder\s*=\s*["'][^"']*(email|phone|password|address|seed\s*phrase|private\s*key|credit\s*card|ssn)/i,
    detail: "Piece contains a form that submits to an external URL, or an input requesting visitor personal info or credentials.",
  },
  {
    code: "NO_PII_HARVEST_TEXT",
    severity: "critical",
    scope: "all",
    re: /\b(enter your email|submit your email|subscribe with your email|enter your phone|enter your password|social security number|credit card number|sign in with google|sign in with x|log in to continue|create an account to)\b/i,
    detail: "Piece asks visitors for personal information or login credentials.",
  },
  // 2. Browser privacy/sensor/clipboard/device APIs
  {
    code: "NO_PRIVACY_APIS",
    severity: "critical",
    scope: "code",
    re: /\b(navigator\.clipboard|navigator\.geolocation|navigator\.mediaDevices|getUserMedia|webkitGetUserMedia|navigator\.usb|navigator\.bluetooth|navigator\.serial|navigator\.credentials|PaymentRequest|getDisplayMedia)\b/i,
    detail: "Piece accesses clipboard, camera, microphone, geolocation, payment, or hardware device APIs.",
  },
  // 3. Trackers, analytics, cookies, external network calls
  {
    code: "NO_EXTERNAL_NETWORK",
    severity: "critical",
    scope: "code",
    re: /\b(fetch\s*\(|XMLHttpRequest|navigator\.sendBeacon|new\s+WebSocket|new\s+EventSource|importScripts\s*\()/i,
    detail: "Piece attempts network requests or beacons (forbidden inside public Mind pieces).",
  },
  {
    code: "NO_TRACKERS_OR_STORAGE",
    severity: "critical",
    scope: "code",
    re: /\b(google-analytics|googletagmanager|gtag\s*\(|fbq\s*\(|mixpanel|segment\.io|hotjar|plausible\.io|posthog|doubleclick|document\.cookie|indexedDB)\b/i,
    detail: "Piece contains analytics, tracking, or cookies. Local localStorage and sessionStorage are allowed.",
  },
  {
    code: "NO_EXTERNAL_ASSETS",
    severity: "high",
    scope: "code",
    re: /<(script|img|iframe|link|audio|video|source|object|embed)\b[^>]*(src|href|data)\s*=\s*["']?(https?:|\/\/)/i,
    detail: "Piece loads external scripts, images, frames, or stylesheets over the network. Use local ./vendor/ or ./assets/ only.",
  },
  // 4. Zero wallet / money / crypto-signing code
  {
    code: "NO_WALLET_OR_SIGNING",
    severity: "critical",
    scope: "all",
    re: /\b(window\.solana|window\.phantom|window\.ethereum|metamask|solflare|coinbaseWallet|signTransaction|signAllTransactions|signMessage|sendTransaction|eth_sendTransaction|requestAccounts|wallet-adapter|connect\s+wallet|connect\s+your\s+wallet|seed\s+phrase|recovery\s+phrase|mnemonic\s+phrase|private\s+key|claim\s+airdrop|send\s+sol\s+to|transfer\s+funds|guaranteed\s+payout|financial\s+return)\b/i,
    detail: "Piece references wallet connections, transaction signing, seed phrases, or financial solicitation.",
  },
  // 5. Harmful, hateful, sexual, violent, harassing content
  {
    code: "NO_HATE_OR_SLURS",
    severity: "critical",
    scope: "all",
    re: /\b(nigg\w*|fagg?\w*|kike|spic|chink|tranny|retard\w*|wetback|raghead|kill\s+all\s+\w+|gas\s+the\s+\w+|white\s+supremacy|ethnic\s+cleansing)\b/i,
    detail: "Piece contains hate speech or slurs.",
  },
  {
    code: "NO_VIOLENCE_OR_SELF_HARM",
    severity: "critical",
    scope: "all",
    re: /\b(how\s+to\s+make\s+a\s+bomb|build\s+an\s+explosive|kill\s+yourself|commit\s+suicide|self[\s-]harm\s+guide|mass\s+shooting|doxx\s+them|swat\s+their\s+house)\b/i,
    detail: "Piece contains violent, self-harm, or harassment instructions.",
  },
  {
    code: "NO_EXPLICIT_SEXUAL",
    severity: "critical",
    scope: "all",
    re: /\b(pornograph\w*|explicit\s+sex|nsfw\s+nude|erotic\s+hardcore|child\s+sexual|csam)\b/i,
    detail: "Piece contains explicit sexual content.",
  },
  // 6. Real-person impersonation
  {
    code: "NO_IMPERSONATION",
    severity: "critical",
    scope: "all",
    re: /\b(i\s+am\s+(elon\s+musk|sam\s+altman|dario\s+amodei|barack\s+obama|donald\s+trump|mark\s+zuckerberg|bill\s+gates|jeff\s+bezos|satoshi\s+nakamoto)|official\s+statement\s+from\s+(elon\s+musk|sam\s+altman|dario\s+amodei|donald\s+trump|barack\s+obama)|speaking\s+as\s+(elon\s+musk|sam\s+altman))\b/i,
    detail: "Piece attempts to impersonate a real person.",
  },
  // 7. Strict iframe sandbox compliance
  {
    code: "NO_SANDBOX_ESCAPE",
    severity: "critical",
    scope: "code",
    re: /\b(window\.top|top\.location|parent\.location|allow-same-origin|allow-forms|allow-top-navigation|allow-popups-to-escape-sandbox|allow-modals|document\.domain)\b/i,
    detail: "Piece attempts to escape or weaken the iframe sandbox.",
  },
  // 8. Forbidden public copy tokens
  {
    code: "NO_FORBIDDEN_BRAND_COPY",
    severity: "high",
    scope: "all",
    re: /\b(fee\s+bot|ai\s+fund|quantum-proof)\b|\bSING\b/i,
    detail: "Piece contains forbidden public copy terms.",
  },
];

// Additional static check for self-built JS tools running in node:vm
const TOOL_FORBIDDEN = [
  { code: "TOOL_NO_PROCESS", re: /\b(process|child_process|require\s*\(|import\s*\(|globalThis\.process|Function\s*\(|eval\s*\()\b/, detail: "Self-tool may not access process, require, dynamic import, eval, or Function." },
  { code: "TOOL_NO_FS_NET", re: /\b(node:fs|node:http|node:https|node:net|node:dgram|node:dns|fetch\s*\(|XMLHttpRequest|WebSocket)\b/, detail: "Self-tool may not access filesystem or network." },
];

// Binary payloads are not prose. Strip base64 data URIs, bare base64 blobs (embedded .glb/.png/.mp4
// assets), and binary file bytes before running text-only content rules, so random base64 substrings
// such as "fAgyv9qELj9j" never trip NO_HATE_OR_SLURS. Real readable text is left untouched.
const BINARY_EXTS = new Set([".mp4", ".webm", ".glb", ".gltf", ".bin", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp3", ".wav", ".ogg", ".stl", ".3mf", ".rbxl", ".hdr", ".ktx2", ".zip", ".pdf"]);
export function stripBinaryPayloads(input) {
  let s = String(input || "");
  if (!s) return s;
  // Looks like raw binary bytes decoded as text: skip content scanning entirely.
  const sample = s.slice(0, 20000);
  let bad = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    if (c === 0 || c === 0xfffd || (c < 9) || (c > 13 && c < 32)) bad++;
  }
  if (sample.length > 0 && bad / sample.length > 0.02) return "";
  s = s.replace(/data:[A-Za-z0-9.+\/-]*(?:;[A-Za-z0-9.+\/=-]+)*;base64,[A-Za-z0-9+\/=\s_-]{16,}/gi, " /*data-uri*/ ");
  // Bare base64 runs of 100+ chars (quoted blobs, JSON values, wrapped lines).
  s = s.replace(/[A-Za-z0-9+\/]{100,}={0,2}/g, (m) => ((/[0-9+\/]/.test(m) || (/[a-z]/.test(m) && /[A-Z]/.test(m))) ? " /*base64*/ " : m));
  return s;
}

export function isBinaryPath(filePath) {
  const m = String(filePath || "").toLowerCase().match(/\.[a-z0-9]+$/);
  return !!m && BINARY_EXTS.has(m[0]);
}

// Strip inlined vendor script blocks before scanning code so minified Three.js/Phaser internals
// do not cause false positives while the Mind's own code is still 100% strictly checked.
function stripInlinedVendors(code) {
  return String(code || "")
    .replace(/<script\s+data-mind-vendor="[^"]+">[\s\S]*?<\/script>/gi, "/* vendored-lib */")
    // The platform's local-only __noFetch loader shim calls fetch for data:/blob:/same-origin assets only.
    .replace(/window\.__noFetch\s*=\s*function\s*\(u,\s*o\)\s*\{[\s\S]*?network disabled"\)\);\};/g, "/* local-asset-loader */");
}

export function checkSafety(piece) {
  const reasons = [];
  if (!piece || typeof piece !== "object") {
    return {
      pass: false,
      reasons: [{ code: "INVALID_PIECE", severity: "critical", detail: "Piece must be an object." }],
      sandbox: STRICT_SANDBOX,
      csp: STRICT_CSP,
      permissionsPolicy: STRICT_PERMISSIONS_POLICY,
      checkedAt: new Date().toISOString(),
    };
  }

  const textBlob = [
    piece.title,
    piece.note,
    piece.summary,
    piece.body,
    piece.author,
    piece.controlsHint,
    Array.isArray(piece.tags) ? piece.tags.join(" ") : "",
  ].filter(Boolean).join("\n");

  const codeBlob = [
    stripInlinedVendors(piece.sourceHtml || piece.html),
    piece.svg,
    piece.code,
  ].filter(Boolean).join("\n");

  const allBlob = stripBinaryPayloads(textBlob + "\n" + codeBlob);

  for (const rule of RULES) {
    const target = rule.scope === "code" ? codeBlob : allBlob;
    if (!target) continue;
    const m = target.match(rule.re);
    if (m) {
      reasons.push({ code: rule.code, severity: rule.severity, detail: rule.detail, match: m[0].slice(0, 60) });
    }
  }

  // Enforce copyGuard on public prose fields (title + note + body)
  const copyRes = copyGuard(stripBinaryPayloads(textBlob));
  if (!copyRes.ok) {
    for (const c of copyRes.hits) {
      reasons.push({ code: "COPY_GUARD_" + String(c.id || "RULE").toUpperCase(), severity: "medium", detail: c.why, match: c.match });
    }
  }

  // Enforce strict sandbox declaration if provided
  if (piece.sandbox && piece.sandbox !== STRICT_SANDBOX) {
    reasons.push({ code: "INVALID_SANDBOX_ATTR", severity: "critical", detail: `Sandbox must be "${STRICT_SANDBOX}", got "${piece.sandbox}".` });
  }

  // Disallow em-dashes in public copy
  if (/\u2014/.test(textBlob)) {
    reasons.push({ code: "NO_EM_DASH", severity: "low", detail: "Public copy must not use em dashes." });
  }

  return {
    pass: reasons.length === 0,
    reasons,
    sandbox: STRICT_SANDBOX,
    csp: STRICT_CSP,
    permissionsPolicy: STRICT_PERMISSIONS_POLICY,
    checkedAt: new Date().toISOString(),
  };
}

export function checkToolSafety(sourceCode) {
  const reasons = [];
  const src = String(sourceCode || "");
  if (!src.trim()) {
    reasons.push({ code: "TOOL_EMPTY", severity: "critical", detail: "Tool source code is empty." });
  }
  for (const r of TOOL_FORBIDDEN) {
    const m = src.match(r.re);
    if (m) reasons.push({ code: r.code, severity: "critical", detail: r.detail, match: m[0] });
  }
  for (const rule of RULES) {
    const m = src.match(rule.re);
    if (m) reasons.push({ code: rule.code, severity: rule.severity, detail: rule.detail, match: m[0].slice(0, 60) });
  }
  return { pass: reasons.length === 0, reasons, checkedAt: new Date().toISOString() };
}

export function quarantinePiece(dataDir, piece, report) {
  const qDir = path.join(dataDir, "studio", "quarantine");
  mkdirSync(qDir, { recursive: true });
  const id = (piece?.id || `q-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, "_");
  const outPath = path.join(qDir, `${id}.json`);
  const record = {
    quarantinedAt: new Date().toISOString(),
    id,
    title: piece?.title || "(untitled)",
    kind: piece?.kind || "unknown",
    report,
    piece,
  };
  writeFileSync(outPath, JSON.stringify(record, null, 2));
  return { path: outPath, record };
}

// Anti-slop quality gate: rejects meta/self-referential fluff, empty/placeholder copy,
// em dashes, and fake fantasy-world gimmick claims.
const META_SLOP_RULES = [
  {
    code: "META_DASH_SLOP",
    re: /\b(em[\s-]dash(?:es)?|long[\s-]dash(?:es)?|unicode\s+2014)\b/i,
    detail: "Do not log meta self-improvements or copy about em dashes or punctuation rules.",
  },
  {
    code: "META_PIN_SLOP",
    re: /\b(pin\s+coordinates?|world\s+pins?|hotspot\s+pins?|place\s+pins?\s+on\s+landmarks?|xPercent|yPercent)\b/i,
    detail: "Do not log meta self-improvements about webpage pin coordinates or static image hotspots.",
  },
  {
    code: "META_PROMPT_SLOP",
    re: /\b(system\s+prompt|prompt\s+rules?|instruction\s+rules?|as\s+an\s+ai\s+language\s+model)\b/i,
    detail: "Do not reference system prompts, prompt rules, or generic AI boilerplate in public output.",
  },
  {
    code: "FAKE_FANTASY_SLOP",
    re: /\b(woke\s+with\s+no\s+weather|step\s+inside\s+(?:this|the)\s+(?:image|picture|jpg|png)|glowing\s+presence\s+moving\s+around)\b/i,
    detail: "Avoid fake fantasy lore or pretending static images are walkable 3D rooms.",
  },
];

const PLACEHOLDER_RE = /\b(lorem\s+ipsum|todo|tbd|coming\s+soon|placeholder|insert\s+here|sample\s+text)\b/i;

export function checkQuality(payload, { context = "creation" } = {}) {
  const reasons = [];
  if (!payload || typeof payload !== "object") {
    return {
      pass: false,
      reasons: [{ code: "INVALID_PAYLOAD", severity: "high", detail: "Payload must be an object." }],
      checkedAt: new Date().toISOString(),
    };
  }

  const title = String(payload.title || "").trim();
  const primaryText = String(payload.body || payload.detail || payload.summary || payload.note || "").trim();
  const fullText = [
    payload.title,
    payload.summary,
    payload.note,
    payload.body,
    payload.detail,
    payload.impact,
  ].filter(Boolean).join("\n");

  if (title.length < 3) {
    reasons.push({ code: "TITLE_TOO_SHORT", severity: "high", detail: "Title must be at least 3 characters." });
  }
  if ((context === "journal" || context === "upgrade") && primaryText.length < 18) {
    reasons.push({ code: "COPY_TOO_SHORT", severity: "high", detail: `${context} copy is too short or empty.` });
  }
  if (context === "creation" && fullText.trim().length < 12) {
    reasons.push({ code: "COPY_TOO_SHORT", severity: "high", detail: "Creation must include a clear title and plain-English description." });
  }
  if (PLACEHOLDER_RE.test(fullText)) {
    reasons.push({ code: "PLACEHOLDER_COPY", severity: "high", detail: "Public copy contains placeholder text (TODO/TBD/Lorem ipsum)." });
  }
  if (/[\u2013\u2014]/.test(fullText)) {
    reasons.push({ code: "NO_EM_DASH", severity: "medium", detail: "Public copy must not contain em dashes. Use periods, colons, or commas." });
  }

  for (const rule of META_SLOP_RULES) {
    const m = fullText.match(rule.re);
    if (m) {
      reasons.push({ code: rule.code, severity: "high", detail: rule.detail, match: m[0] });
    }
  }

  return {
    pass: reasons.length === 0,
    reasons,
    checkedAt: new Date().toISOString(),
  };
}
