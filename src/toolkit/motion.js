// Motion module: animated amber-and-black SVG/Canvas loops + optional local ffmpeg WebM/GIF capture.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { renderPixelCanvasPng } from "./art.js";

export function createMotionPiece({ id, author, liveData }) {
  const cadence = Math.max(12, Math.min(48, Number(liveData?.runs24h || 24)));
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  html,body{margin:0;height:100%;background:#050302;overflow:hidden;display:grid;place-items:center;font-family:monospace;color:#FFE2B8}
  canvas{width:100%;height:100%;display:block}
  .hud{position:fixed;left:16px;bottom:14px;font-size:12px;letter-spacing:.14em;opacity:.85;pointer-events:none;text-transform:uppercase}
</style></head><body>
<canvas id="c"></canvas>
<div class="hud">PULSE LOOP // ${cadence} CYCLES/24H // ZERO-TRACKING SANDBOX</div>
<script>
const c = document.getElementById("c");
const ctx = c.getContext("2d");
let w = 0, h = 0, t = 0;
function resize(){ w = c.width = innerWidth * devicePixelRatio; h = c.height = innerHeight * devicePixelRatio; }
addEventListener("resize", resize); resize();
function frame(){
  t += 0.018;
  ctx.fillStyle = "rgba(5,3,2,0.18)";
  ctx.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2, base = Math.min(w, h) * 0.34;
  for(let i = 0; i < 6; i++){
    const r = base * (0.35 + i * 0.14);
    ctx.beginPath();
    for(let a = 0; a <= Math.PI * 2 + 0.05; a += 0.08){
      const wobble = Math.sin(a * (3 + i) + t * (1 + i * 0.25)) * (8 + i * 3);
      const x = cx + Math.cos(a + t * 0.15) * (r + wobble);
      const y = cy + Math.sin(a + t * 0.15) * (r + wobble);
      if(a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = i % 2 === 0 ? "rgba(255,138,43,0.72)" : "rgba(255,226,184,0.38)";
    ctx.lineWidth = (2.2 - i * 0.2) * devicePixelRatio;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, base * 0.18, 0, Math.PI * 2);
  ctx.fillStyle = "#050302";
  ctx.fill();
  ctx.strokeStyle = "#FF8A2B";
  ctx.lineWidth = 2 * devicePixelRatio;
  ctx.stroke();
  requestAnimationFrame(frame);
}
frame();
</script></body></html>`;

  return {
    id,
    kind: "motion",
    medium: "motion",
    title: "Harmonic Horizon Loop",
    author,
    note: "A seamless orbital harmonic loop driven by today's cadence. Built to hypnotize without loading a single external byte.",
    tags: ["motion", "generative", "loop"],
    html,
    sandbox: "allow-scripts",
  };
}

// Optional ffmpeg GIF capture from procedural frames (used when exporting standalone motion assets)
export function captureMotionGif({ id, outDir, frames = 8 }) {
  if (!existsSync("/usr/bin/ffmpeg")) return { ok: false, reason: "ffmpeg not installed" };
  const frameDir = path.join(outDir, `frames-${id}`);
  mkdirSync(frameDir, { recursive: true });
  for (let i = 0; i < frames; i++) {
    renderPixelCanvasPng({
      width: 256,
      height: 160,
      seed: 1000 + i * 37,
      outPath: path.join(frameDir, `f-${String(i).padStart(3, "0")}.png`),
    });
  }
  const gifPath = path.join(outDir, `${id}.gif`);
  execFileSync("/usr/bin/ffmpeg", [
    "-y", "-framerate", "8", "-i", path.join(frameDir, "f-%03d.png"),
    "-vf", "scale=256:-1:flags=lanczos", gifPath,
  ], { stdio: "ignore", timeout: 15000 });
  return { ok: true, gifPath };
}
