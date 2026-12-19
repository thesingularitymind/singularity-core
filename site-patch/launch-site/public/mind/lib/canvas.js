// The Living Canvas: 256x256 pixels, 16-color palette, edited once a day by the Mind.
// Isomorphic (Node + browser). Pure functions, deterministic, no randomness except seeded.
//
// Onchain per day (record kind "canvas", letter A):
//   ops            the Mind's edit, in the op language below (the source of truth)
//   state_sha256   sha256 of the full canvas after the edit (32,768 bytes, 2 pixels per byte, high nibble first)
//   prev_state     state_sha256 of the canvas before the edit
//   diff_sha256    sha256 of the compact pixel diff (SMCD1, below) between before and after
//   diff           the SMCD1 diff itself, base64url, when it is small enough to inscribe
// Anyone can replay every day's ops from day 0 and check each state hash. Replay = verification.
//
// Op language, ops separated by ";", colors are one hex digit 0-f:
//   bg C | p x,y,C | r x,y,w,h,C | o x,y,w,h,C | e x,y,rx,ry,C | c x,y,rx,ry,C | l x,y,x2,y2,C
//   n seed,count,C[,x,y,w,h] (seeded speckles) | k F>T (recolor F to T) | g x,y,w,h,C1,C2 (vertical 2-color dither band)
//   m x,y,w,h,dx,dy (move a region; vacated pixels become 0)
//
// SMCD1 diff: bytes = "SMCD1" then repeated [varint skip][varint runLength][color byte],
// where skip counts unchanged pixels since the previous run, scanning row by row.
import { sha256 } from "./sha256.js";

export const SIZE = 256;
export const PIXELS = SIZE * SIZE;
export const MAX_OPS = 160;
export const MAX_OPS_CHARS = 2400;
export const PALETTE = [
  "#05060a", // 0 void
  "#0d0b1e", // 1 deep space
  "#1b1640", // 2 night violet
  "#2a1e5c", // 3 deep violet
  "#4b3a9c", // 4 violet
  "#6c5ce7", // 5 indigo glow
  "#a99cf5", // 6 lavender
  "#3fb6d9", // 7 cyan
  "#b8f1f5", // 8 ice
  "#fff4d6", // 9 white-gold
  "#f2c86b", // a gold
  "#e07a42", // b ember
  "#b8432f", // c deep ember
  "#4ecf72", // d signal green
  "#ff7ad1", // e pink
  "#ffffff", // f white
];
export const COLOR_NAMES = ["void", "deep space", "night violet", "deep violet", "violet", "indigo glow", "lavender", "cyan", "ice", "white-gold", "gold", "ember", "deep ember", "signal green", "pink", "white"];

const col = (s) => { const v = parseInt(String(s ?? "").trim(), 16); return Number.isFinite(v) && v >= 0 && v < 16 ? v : null; };
function rng(seed) { let a = (seed >>> 0) || 1; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const blankCanvas = () => new Uint8Array(PIXELS);
const set = (px, x, y, c) => { if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) px[y * SIZE + x] = c; };
const clampInt = (v, lo = -SIZE, hi = SIZE * 2) => Math.max(lo, Math.min(hi, v));

function line(px, x0, y0, x1, y1, c) {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let g = 0; g < 4 * SIZE; g++) { set(px, x0, y0, c); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
}
function ellipse(px, cx, cy, rx, ry, c, filled) {
  rx = Math.max(rx, 0.5); ry = Math.max(ry, 0.5);
  const span = (yy) => { const t = 1 - ((yy - cy) / (ry + 0.5)) ** 2; return t <= 0 ? -1 : (rx + 0.5) * Math.sqrt(t); };
  for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++) {
    const wo = span(y); if (wo < 0) continue;
    if (filled) { for (let x = Math.ceil(cx - wo); x <= Math.floor(cx + wo); x++) set(px, x, y, c); continue; }
    const a = span(y + 1), b = span(y - 1);
    const wi = a >= 0 && b >= 0 ? Math.min(a, b, wo - 1) : -1;
    for (let x = Math.ceil(cx - wo); x <= Math.floor(cx + wo); x++) if (wi < 0 || Math.abs(x - cx) > wi - 1e-4) set(px, x, y, c);
  }
}

export function splitOps(opsString) { return String(opsString || "").split(";").map((s) => s.trim()).filter(Boolean); }

export function validateOps(opsString) {
  const problems = [];
  const s = String(opsString || "");
  if (s.length > MAX_OPS_CHARS) problems.push(`ops too long (${s.length} > ${MAX_OPS_CHARS} chars)`);
  const ops = splitOps(s);
  if (ops.length > MAX_OPS) problems.push(`too many ops (${ops.length} > ${MAX_OPS})`);
  if (!/^[a-z0-9 ,;>\-]*$/i.test(s)) problems.push("ops contain characters outside the op language");
  return { ok: !problems.length, problems, count: ops.length };
}

export function applyOps(prevPixels, opsString) {
  const px = Uint8Array.from(prevPixels || blankCanvas());
  const errors = [];
  for (const op of splitOps(opsString).slice(0, MAX_OPS)) {
    const m = /^([a-z]+)\s*(.*)$/i.exec(op);
    if (!m) { errors.push(op); continue; }
    const k = m[1].toLowerCase();
    const a = m[2].split(",").map((s) => s.trim()).filter((s) => s !== "");
    const n = (i) => { const v = parseInt(a[i], 10); return Number.isFinite(v) ? clampInt(v) : 0; };
    const need = (cnt, ci) => { if (a.length < cnt) return null; const c = col(a[ci]); return c; };
    let c;
    if (k === "bg") { c = col(a[0]); if (c == null) { errors.push(op); continue; } px.fill(c); }
    else if (k === "p") { if ((c = need(3, 2)) == null) { errors.push(op); continue; } set(px, n(0), n(1), c); }
    else if (k === "r" || k === "o") {
      if ((c = need(5, 4)) == null) { errors.push(op); continue; }
      const x = n(0), y = n(1), w = Math.min(n(2), SIZE), h = Math.min(n(3), SIZE);
      if (k === "r") { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) set(px, xx, yy, c); }
      else { for (let i = 0; i < w; i++) { set(px, x + i, y, c); set(px, x + i, y + h - 1, c); } for (let j = 0; j < h; j++) { set(px, x, y + j, c); set(px, x + w - 1, y + j, c); } }
    }
    else if (k === "e" || k === "c") {
      if (a.length >= 5) { if ((c = col(a[4])) == null) { errors.push(op); continue; } ellipse(px, n(0), n(1), Math.min(n(2), SIZE), Math.min(n(3), SIZE), c, k === "e"); }
      else if (a.length === 4) { if ((c = col(a[3])) == null) { errors.push(op); continue; } ellipse(px, n(0), n(1), Math.min(n(2), SIZE), Math.min(n(2), SIZE), c, k === "e"); }
      else errors.push(op);
    }
    else if (k === "l") { if ((c = need(5, 4)) == null) { errors.push(op); continue; } line(px, n(0), n(1), n(2), n(3), c); }
    else if (k === "n") {
      if ((c = need(3, 2)) == null) { errors.push(op); continue; }
      const r = rng(n(0)), count = Math.min(Math.max(n(1), 0), 4000);
      const box = a.length >= 7 ? [n(3), n(4), Math.min(n(5), SIZE), Math.min(n(6), SIZE)] : [0, 0, SIZE, SIZE];
      for (let i = 0; i < count; i++) set(px, box[0] + Math.floor(r() * box[2]), box[1] + Math.floor(r() * box[3]), c);
    }
    else if (k === "k") { const [f, t] = m[2].split(">").map(col); if (f == null || t == null) { errors.push(op); continue; } for (let i = 0; i < px.length; i++) if (px[i] === f) px[i] = t; }
    else if (k === "g") {
      if (a.length < 6 || col(a[4]) == null || col(a[5]) == null) { errors.push(op); continue; }
      const x = n(0), y = n(1), w = Math.min(n(2), SIZE), h = Math.min(n(3), SIZE), c1 = col(a[4]), c2 = col(a[5]);
      for (let yy = 0; yy < h; yy++) { const t = h <= 1 ? 1 : yy / (h - 1); for (let xx = 0; xx < w; xx++) { const thr = ((xx & 1) * 2 + (yy & 1) * 3 + ((xx >> 1) & 1)) / 6; set(px, x + xx, y + yy, t > thr ? c2 : c1); } }
    }
    else if (k === "m") {
      if (a.length < 6) { errors.push(op); continue; }
      const x = n(0), y = n(1), w = Math.min(n(2), SIZE), h = Math.min(n(3), SIZE), dx = n(4), dy = n(5);
      const src = Uint8Array.from(px);
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) set(px, xx, yy, 0);
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (xx >= 0 && yy >= 0 && xx < SIZE && yy < SIZE) set(px, xx + dx, yy + dy, src[yy * SIZE + xx]);
    }
    else errors.push(op);
  }
  return { pixels: px, errors };
}

export function packPixels(px) { const out = new Uint8Array(PIXELS / 2); for (let i = 0; i < PIXELS; i += 2) out[i >> 1] = ((px[i] & 15) << 4) | (px[i + 1] & 15); return out; }
export function unpackPixels(b) { const px = new Uint8Array(PIXELS); for (let i = 0; i < b.length; i++) { px[2 * i] = b[i] >> 4; px[2 * i + 1] = b[i] & 15; } return px; }
export const stateHash = (px) => sha256(packPixels(px));

function pushVarint(arr, v) { while (v >= 0x80) { arr.push((v & 0x7f) | 0x80); v >>>= 7; } arr.push(v); }
function readVarint(b, o) { let v = 0, s = 0, x; do { x = b[o.i++]; v |= (x & 0x7f) << s; s += 7; } while (x & 0x80); return v >>> 0; }
const MAGIC_CD = [83, 77, 67, 68, 49]; // "SMCD1"

export function encodeDiff(before, after) {
  const out = [...MAGIC_CD]; let skip = 0, changed = 0, i = 0;
  while (i < PIXELS) {
    if (before[i] === after[i]) { skip++; i++; continue; }
    const c = after[i]; let len = 0;
    while (i < PIXELS && before[i] !== after[i] && after[i] === c) { len++; i++; }
    pushVarint(out, skip); pushVarint(out, len); out.push(c); changed += len; skip = 0;
  }
  return { bytes: Uint8Array.from(out), changed };
}
export function applyDiff(before, bytes) {
  for (let k = 0; k < 5; k++) if (bytes[k] !== MAGIC_CD[k]) throw new Error("not an SMCD1 diff");
  const px = Uint8Array.from(before); const o = { i: 5 }; let pos = 0;
  while (o.i < bytes.length) { pos += readVarint(bytes, o); const len = readVarint(bytes, o); const c = bytes[o.i++]; if (c > 15 || pos + len > PIXELS) throw new Error("bad diff"); px.fill(c, pos, pos + len); pos += len; }
  return px;
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function b64url(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 3) { const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0); s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "") + (i + 2 < bytes.length ? B64[n & 63] : ""); } return s; }
export function unb64url(s) { const out = []; let buf = 0, bits = 0; for (const ch of s) { const v = B64.indexOf(ch); if (v < 0) throw new Error("bad base64url"); buf = (buf << 6) | v; bits += 6; if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); } } return Uint8Array.from(out); }

// One day's edit -> everything that goes onchain for it.
export const INLINE_DIFF_MAX_B64 = 2600; // ~3 memos; larger diffs are inscribed as hash only (ops still replay exactly)
export function canvasStep(before, ops) {
  const { pixels, errors } = applyOps(before, ops);
  const diff = encodeDiff(before, pixels);
  const diffB64 = b64url(diff.bytes);
  return { pixels, errors, prevState: stateHash(before), state: stateHash(pixels), diffSha256: sha256(diff.bytes), diffBytes: diff.bytes.length, changed: diff.changed, diffB64, inlineDiff: diffB64.length <= INLINE_DIFF_MAX_B64 };
}

export function toRGBA(px, scale = 1) {
  const S = SIZE * scale, out = new Uint8ClampedArray(S * S * 4);
  const rgb = PALETTE.map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const c = rgb[px[((y / scale) | 0) * SIZE + ((x / scale) | 0)]]; const o = (y * S + x) * 4; out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255; }
  return out;
}
