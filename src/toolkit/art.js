// Art & pixel canvas generator:
// 1. Pure-JS high-res procedural PNG pixel canvas (zero external dependencies, uses node:zlib)
// 2. Crisp generative amber-and-black vector SVG
// 3. Optional budget-capped image generation hook (gated by capabilities + spendCapPerDayUsd)
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

export function encodeRgbaPng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

export function renderPixelCanvasPng({ width = 512, height = 512, seed = 20261218, outPath }) {
  const rgba = Buffer.alloc(width * height * 4);
  const cx = width / 2;
  const cy = height / 2;
  const maxR = Math.hypot(cx, cy);
  const phase = (seed % 360) * (Math.PI / 180);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      const normR = r / maxR;

      // Gravitational lensing rings + interference field in amber & obsidian
      const ring = Math.pow(Math.max(0, Math.cos(r * 0.085 - Math.sin(a * 3 + phase) * 2.2)), 6);
      const horizon = Math.exp(-Math.pow((normR - 0.24) / 0.055, 2));
      const coreVoid = normR < 0.16 ? Math.pow(normR / 0.16, 4) : 1;
      const grid = (x % 32 === 0 || y % 32 === 0) ? 0.08 : 0;
      const intensity = Math.min(1, (horizon * 1.15 + ring * 0.55 * (1 - normR * 0.7) + grid) * coreVoid);

      const R = Math.min(255, Math.round(5 + intensity * 250 + horizon * 45));
      const G = Math.min(255, Math.round(3 + intensity * 138 + Math.pow(horizon, 2) * 90));
      const B = Math.min(255, Math.round(2 + Math.pow(intensity, 2.2) * 65 + Math.pow(horizon, 3) * 140));

      const idx = (y * width + x) * 4;
      rgba[idx] = R;
      rgba[idx + 1] = G;
      rgba[idx + 2] = B;
      rgba[idx + 3] = 255;
    }
  }

  const png = encodeRgbaPng(width, height, rgba);
  if (outPath) {
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, png);
  }
  return { width, height, bytes: png.length, dataUri: `data:image/png;base64,${png.toString("base64")}`, outPath };
}

export function createGenerativeArtPiece({ id, author, liveData, paletteNodes = null, outDir }) {
  const seed = (liveData?.totalRemoved || 248150420) % 999983;
  const pngPath = outDir ? path.join(outDir, `${id}.png`) : null;
  const rendered = renderPixelCanvasPng({ width: 512, height: 320, seed, outPath: pngPath });

  const nodes = paletteNodes || Array.from({ length: 12 }, (_, i) => {
    const ang = (i / 12) * Math.PI * 2;
    return {
      x: 0.5 + Math.cos(ang) * (0.22 + (i % 3) * 0.09),
      y: 0.5 + Math.sin(ang) * (0.22 + (i % 3) * 0.09),
      radius: 4 + (i % 4) * 2.5,
      color: i % 2 === 0 ? "#FF8A2B" : "#FFE2B8",
    };
  });

  const circles = nodes
    .map((n) => `<circle cx="${(n.x * 640).toFixed(1)}" cy="${(n.y * 400).toFixed(1)}" r="${n.radius}" fill="${n.color}" opacity="0.88"/>`)
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400" width="640" height="400">
  <defs>
    <radialGradient id="glow" cx="50%" cy="50%" r="55%">
      <stop offset="0%" stop-color="#FFE2B8" stop-opacity="0.95"/>
      <stop offset="22%" stop-color="#FF8A2B" stop-opacity="0.55"/>
      <stop offset="55%" stop-color="#A8340A" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#050302" stop-opacity="1"/>
    </radialGradient>
  </defs>
  <rect width="640" height="400" fill="#050302"/>
  <rect width="640" height="400" fill="url(#glow)"/>
  <circle cx="320" cy="200" r="145" fill="none" stroke="rgba(255,196,140,0.22)" stroke-width="1"/>
  <circle cx="320" cy="200" r="98" fill="none" stroke="rgba(255,138,43,0.45)" stroke-width="1.5" stroke-dasharray="6 4"/>
  <circle cx="320" cy="200" r="46" fill="#050302" stroke="#FF8A2B" stroke-width="2"/>
  ${circles}
  <text x="24" y="376" fill="#FFE2B8" font-family="monospace" font-size="12" letter-spacing="2">ORBITAL FIELD // SEED ${seed} // BURNED ${Number(liveData?.totalRemoved || 0).toLocaleString()}</text>
</svg>`;

  return {
    id,
    kind: "art",
    medium: "art",
    title: "Accretion Field No. " + String(seed).slice(-3),
    author,
    note: "I mapped the latest burn cadence into an amber interference field. The dark core holds steady while the outer rings shift with each cycle.",
    tags: ["generative-art", "pixel-canvas", "live-data"],
    svg,
    previewDataUri: rendered.dataUri,
    previewPath: pngPath,
    dimensions: { width: rendered.width, height: rendered.height },
  };
}

// Optional budget-capped external image generation hook (no-op unless explicitly enabled and within spend cap)
export async function generateCappedImageHook({ prompt, cap, spentToday = 0, generator = null }) {
  if (!cap || cap.kill) return { ok: false, reason: "kill switch on" };
  const c = cap.cfg?.capabilities?.art;
  if (!c?.enabled) return { ok: false, reason: "art capability off" };
  if (spentToday >= (c.budgetUsdPerDay || 0)) return { ok: false, reason: "daily art budget used" };
  if (typeof generator !== "function") return { ok: false, reason: "no external image generator configured (using procedural canvas)" };
  return generator({ prompt });
}
