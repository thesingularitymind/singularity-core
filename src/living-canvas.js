// Living Canvas: a 256x256 pixel board on singularityonsol.com/canvas/ that The Singularity Core paints with paint_living_canvas.
// State lives in <dataDir>/living-canvas: state.json, current.png, frames/edit-000.png ...
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, renameSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import sharp from "sharp";

export const CANVAS_SIZE = 256;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DAY0_SEED = path.join(ROOT, "assets", "living-canvas-day0.png");
const MAX_OPS = 400;
const MAX_HISTORY = 500;

export function canvasDir(dataDir) {
  return path.join(dataDir, "living-canvas");
}

function statePath(dataDir) { return path.join(canvasDir(dataDir), "state.json"); }
function currentPath(dataDir) { return path.join(canvasDir(dataDir), "current.png"); }

function writeAtomic(file, buf) {
  const tmp = file + ".tmp";
  writeFileSync(tmp, buf);
  renameSync(tmp, file);
}

function hexOf(r, g, b) {
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
}

async function readPixels(file) {
  const { data, info } = await sharp(file).resize(CANVAS_SIZE, CANVAS_SIZE, { kernel: "nearest", fit: "fill" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: Buffer.from(data), channels: info.channels };
}

async function encodePng(pixels) {
  return sharp(pixels, { raw: { width: CANVAS_SIZE, height: CANVAS_SIZE, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
}

function paletteOf(pixels) {
  const counts = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 10) continue;
    const h = hexOf(pixels[i], pixels[i + 1], pixels[i + 2]);
    counts.set(h, (counts.get(h) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map((e) => e[0]);
}

function readState(dataDir) {
  try { return JSON.parse(readFileSync(statePath(dataDir), "utf8")); } catch { return null; }
}

// Seed current.png from the Day 0 image the first time, and make sure state.json exists.
export async function ensureLivingCanvas(dataDir) {
  const dir = canvasDir(dataDir);
  mkdirSync(path.join(dir, "frames"), { recursive: true });
  let seeded = false;
  if (!existsSync(currentPath(dataDir))) {
    const { data } = await readPixels(DAY0_SEED);
    writeAtomic(currentPath(dataDir), await encodePng(data));
    seeded = true;
  }
  let state = readState(dataDir);
  if (!state || seeded) {
    const png = readFileSync(currentPath(dataDir));
    const { data } = await readPixels(currentPath(dataDir));
    const frame0 = path.join(dir, "frames", "edit-000.png");
    if (!existsSync(frame0)) writeAtomic(frame0, png);
    const at = new Date().toISOString();
    state = {
      width: CANVAS_SIZE,
      height: CANVAS_SIZE,
      editCount: state?.editCount || 0,
      updatedAt: state?.updatedAt || at,
      palette: paletteOf(data),
      latestNote: state?.latestNote || "Day 0 seed",
      history: Array.isArray(state?.history) && state.history.length ? state.history : [{ edit: 0, at, note: "Day 0 seed", opsCount: 0, hash: createHash("sha256").update(png).digest("hex").slice(0, 16) }],
    };
    writeAtomic(statePath(dataDir), JSON.stringify(state, null, 2));
  }
  return state;
}

export async function livingCanvasSnapshot(dataDir) {
  const state = await ensureLivingCanvas(dataDir);
  const history = Array.isArray(state.history) ? state.history : [];
  const stamp = Date.parse(state.updatedAt) || Date.now();
  return {
    ok: true,
    width: CANVAS_SIZE,
    height: CANVAS_SIZE,
    editCount: Number(state.editCount || 0),
    updatedAt: state.updatedAt,
    palette: state.palette || [],
    latestNote: state.latestNote || null,
    history: history.slice(-30),
    imageUrl: "/api/mind/canvas.png?t=" + stamp,
  };
}

export async function livingCanvasPng(dataDir) {
  await ensureLivingCanvas(dataDir);
  return readFileSync(currentPath(dataDir));
}

function parseColor(c) {
  if (typeof c !== "string") return null;
  let s = c.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.split("").map((ch) => ch + ch).join("");
  if (!/^[0-9a-f]{6}$/i.test(s)) return null;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);

function painter(px) {
  let painted = 0;
  const put = (x, y, col) => {
    if (x < 0 || y < 0 || x >= CANVAS_SIZE || y >= CANVAS_SIZE) return;
    const i = (y * CANVAS_SIZE + x) * 4;
    px[i] = col[0]; px[i + 1] = col[1]; px[i + 2] = col[2]; px[i + 3] = 255;
    painted++;
  };
  return { put, count: () => painted };
}

function drawOp(p, op) {
  const col = parseColor(op.color);
  if (!col) return "color must be a hex color like #FF8A2B";
  const type = String(op.type || op.op || "").toLowerCase();
  if (type === "pixel") {
    p.put(num(op.x), num(op.y), col);
  } else if (type === "rect") {
    const x = num(op.x), y = num(op.y), w = Math.max(0, num(op.w, 1)), h = Math.max(0, num(op.h, 1));
    const fill = op.fill !== false;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      if (fill || yy === y || yy === y + h - 1 || xx === x || xx === x + w - 1) p.put(xx, yy, col);
    }
  } else if (type === "line") {
    let x1 = num(op.x1), y1 = num(op.y1);
    const x2 = num(op.x2), y2 = num(op.y2);
    const t = Math.max(1, Math.min(32, num(op.thickness, 1)));
    const off = Math.floor((t - 1) / 2);
    const dx = Math.abs(x2 - x1), dy = -Math.abs(y2 - y1);
    const sx = x1 < x2 ? 1 : -1, sy = y1 < y2 ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 4096; guard++) {
      for (let ty = 0; ty < t; ty++) for (let tx = 0; tx < t; tx++) p.put(x1 + tx - off, y1 + ty - off, col);
      if (x1 === x2 && y1 === y2) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x1 += sx; }
      if (e2 <= dx) { err += dx; y1 += sy; }
    }
  } else if (type === "circle") {
    const cx = num(op.cx), cy = num(op.cy), r = Math.max(0, Math.min(CANVAS_SIZE, num(op.r, 1)));
    const fill = op.fill !== false;
    for (let yy = cy - r; yy <= cy + r; yy++) for (let xx = cx - r; xx <= cx + r; xx++) {
      const d = Math.sqrt((xx - cx) ** 2 + (yy - cy) ** 2);
      if (fill ? d <= r + 0.5 : Math.abs(d - r) <= 0.6) p.put(xx, yy, col);
    }
  } else {
    return "unknown op type " + JSON.stringify(type) + " (use rect, pixel, line, or circle)";
  }
  return null;
}

// Apply a batch of drawing operations as one edit.
export async function paintLivingCanvas(dataDir, { ops, note } = {}) {
  const list = Array.isArray(ops) ? ops : (ops && typeof ops === "object" ? [ops] : []);
  if (!list.length) return { ok: false, error: "give ops: an array of drawing operations (rect, pixel, line, circle)" };
  if (list.length > MAX_OPS) return { ok: false, error: "at most " + MAX_OPS + " operations per edit" };
  const state = await ensureLivingCanvas(dataDir);
  const { data } = await readPixels(currentPath(dataDir));
  const p = painter(data);
  const problems = [];
  list.forEach((op, i) => {
    if (!op || typeof op !== "object") { problems.push("op " + i + ": not an object"); return; }
    const err = drawOp(p, op);
    if (err) problems.push("op " + i + ": " + err);
  });
  if (problems.length === list.length) return { ok: false, error: "no operation could be applied", problems };
  const png = await encodePng(data);
  const edit = Number(state.editCount || 0) + 1;
  const at = new Date().toISOString();
  const cleanNote = String(note || "").replace(/[\u2013\u2014]/g, ",").trim().slice(0, 240) || "Painted on the Living Canvas";
  writeAtomic(currentPath(dataDir), png);
  writeAtomic(path.join(canvasDir(dataDir), "frames", "edit-" + String(edit).padStart(3, "0") + ".png"), png);
  const next = {
    ...state,
    editCount: edit,
    updatedAt: at,
    palette: paletteOf(data),
    latestNote: cleanNote,
    history: [...(state.history || []), { edit, at, note: cleanNote, opsCount: list.length - problems.length, hash: createHash("sha256").update(png).digest("hex").slice(0, 16) }].slice(-MAX_HISTORY),
  };
  writeAtomic(statePath(dataDir), JSON.stringify(next, null, 2));
  return { ok: true, editCount: edit, updatedAt: at, appliedOps: list.length - problems.length, pixelsPainted: p.count(), note: cleanNote, ...(problems.length ? { skipped: problems } : {}), imageUrl: "/api/mind/canvas.png?t=" + (Date.parse(at) || Date.now()), page: "https://singularityonsol.com/canvas/" };
}
