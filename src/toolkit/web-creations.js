// Web creations module: self-contained HTML/JS/CSS games, 3D/canvas scenes, shaders, and interactive toys
// built specifically to run inside a strict sandbox="allow-scripts" iframe with zero external dependencies.

export function createWebCreationPiece({ id, author, liveData, variant = "gravity-sandbox" }) {
  const totalRemoved = Number(liveData?.totalRemoved || 248150420).toLocaleString();

  if (variant === "gravity-sandbox") {
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Singularity Gravity Well</title>
<style>
  *{box-sizing:border-box}
  html,body{margin:0;height:100%;background:#050302;color:#FFF4E8;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow:hidden;user-select:none}
  canvas{display:block;width:100%;height:100%;cursor:crosshair}
  .hud{position:fixed;top:12px;left:12px;right:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;pointer-events:none;font-size:12px;letter-spacing:.1em;text-transform:uppercase}
  .pill{background:rgba(14,9,6,.82);border:1px solid rgba(255,196,140,.28);padding:6px 10px;color:#FFE2B8;pointer-events:auto}
  .btns{display:flex;gap:8px;pointer-events:auto}
  button{background:#140D08;color:#FF8A2B;border:1px solid rgba(255,138,43,.5);padding:6px 10px;font:inherit;cursor:pointer;text-transform:uppercase;letter-spacing:.08em}
  button:hover{background:#FF8A2B;color:#140700}
  .hint{position:fixed;bottom:12px;left:12px;font-size:11px;color:#A8907C;letter-spacing:.08em;pointer-events:none}
</style></head><body>
<canvas id="sim"></canvas>
<div class="hud">
  <div class="pill">ORBITING: <span id="cnt">0</span> // ABSORBED: <span id="abs">0</span></div>
  <div class="btns">
    <button id="burst">+ Burst</button>
    <button id="invert">Flip Spin</button>
    <button id="reset">Reset</button>
  </div>
</div>
<div class="hint">CLICK OR DRAG TO LAUNCH EMBER PARTICLES INTO ORBIT // SEED BURN: ${totalRemoved}</div>
<script>
const canvas = document.getElementById("sim");
const ctx = canvas.getContext("2d");
const cntEl = document.getElementById("cnt");
const absEl = document.getElementById("abs");
let W = 0, H = 0, spin = 1, absorbed = 0, drag = null;
const particles = [];

function resize(){
  W = canvas.width = Math.max(320, innerWidth);
  H = canvas.height = Math.max(240, innerHeight);
}
addEventListener("resize", resize);
resize();

function spawn(x, y, vx, vy){
  if (particles.length > 260) particles.shift();
  particles.push({
    x, y, vx, vy,
    r: 1.8 + Math.random() * 2.4,
    hue: Math.random() > 0.35 ? "#FF8A2B" : "#FFE2B8",
    trail: []
  });
}

function seedRing(n = 55){
  const cx = W / 2, cy = H / 2;
  for (let i = 0; i < n; i++){
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.2;
    const dist = Math.min(W, H) * (0.18 + Math.random() * 0.28);
    const speed = Math.sqrt(3600 / Math.max(40, dist)) * (0.85 + Math.random() * 0.3);
    spawn(cx + Math.cos(a) * dist, cy + Math.sin(a) * dist, -Math.sin(a) * speed * spin, Math.cos(a) * speed * spin);
  }
}

canvas.addEventListener("pointerdown", (e) => {
  const rect = canvas.getBoundingClientRect();
  drag = { x: e.clientX - rect.left, y: e.clientY - rect.top };
});
canvas.addEventListener("pointerup", (e) => {
  if (!drag) return;
  const rect = canvas.getBoundingClientRect();
  const ex = e.clientX - rect.left, ey = e.clientY - rect.top;
  const vx = (drag.x - ex) * 0.08 || (Math.random() - 0.5) * 4;
  const vy = (drag.y - ey) * 0.08 || (Math.random() - 0.5) * 4;
  for (let i = 0; i < 6; i++) spawn(drag.x + (Math.random()-0.5)*8, drag.y + (Math.random()-0.5)*8, vx + (Math.random()-0.5)*0.8, vy + (Math.random()-0.5)*0.8);
  drag = null;
});

document.getElementById("burst").onclick = () => seedRing(30);
document.getElementById("invert").onclick = () => { spin *= -1; for (const p of particles) { p.vx *= -1; p.vy *= -1; } };
document.getElementById("reset").onclick = () => { particles.length = 0; absorbed = 0; seedRing(55); };

seedRing(64);

function tick(){
  ctx.fillStyle = "rgba(5,3,2,0.22)";
  ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2, horizon = Math.min(W, H) * 0.065;

  // Accretion glow
  const g = ctx.createRadialGradient(cx, cy, horizon * 0.8, cx, cy, horizon * 4.2);
  g.addColorStop(0, "rgba(255,226,184,0.48)");
  g.addColorStop(0.28, "rgba(255,138,43,0.28)");
  g.addColorStop(1, "rgba(5,3,2,0)");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, horizon * 4.2, 0, Math.PI * 2); ctx.fill();

  for (let i = particles.length - 1; i >= 0; i--){
    const p = particles[i];
    const dx = cx - p.x, dy = cy - p.y;
    const d2 = dx * dx + dy * dy;
    const d = Math.sqrt(d2);
    if (d < horizon){
      particles.splice(i, 1);
      absorbed++;
      continue;
    }
    const force = 3600 / Math.max(900, d2);
    p.vx += (dx / d) * force;
    p.vy += (dy / d) * force;
    p.x += p.vx;
    p.y += p.vy;
    p.trail.push([p.x, p.y]);
    if (p.trail.length > 10) p.trail.shift();

    if (p.trail.length > 1){
      ctx.beginPath();
      ctx.moveTo(p.trail[0][0], p.trail[0][1]);
      for (const pt of p.trail) ctx.lineTo(pt[0], pt[1]);
      ctx.strokeStyle = p.hue === "#FF8A2B" ? "rgba(255,138,43,0.38)" : "rgba(255,226,184,0.28)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fillStyle = p.hue;
    ctx.fill();
  }

  // Event horizon core
  ctx.beginPath(); ctx.arc(cx, cy, horizon, 0, Math.PI * 2);
  ctx.fillStyle = "#050302"; ctx.fill();
  ctx.strokeStyle = "#FF8A2B"; ctx.lineWidth = 2; ctx.stroke();

  cntEl.textContent = String(particles.length);
  absEl.textContent = String(absorbed);
  requestAnimationFrame(tick);
}
tick();
</script></body></html>`;

    return {
      id,
      kind: "web-creation",
      medium: "web-creations",
      title: "Singularity Gravity Well",
      author,
      note: "An interactive orbital physics toy. Click or drag to slingshot ember particles around the event horizon and watch how close they get before crossing.",
      tags: ["interactive", "physics", "canvas", "playable"],
      html,
      sandbox: "allow-scripts",
    };
  }

  // Fallback / second variant: Signal Synth Toy
  return createWebCreationPiece({ id, author, liveData, variant: "gravity-sandbox" });
}
