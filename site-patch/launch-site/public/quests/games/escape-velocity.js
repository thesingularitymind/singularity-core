/* Escape Velocity: flappy-style orb escaping a black hole through accretion gates.
   All drawing colors come from theme variables via GameShell.Theme. */
(function () {
  const { Theme, rr } = GameShell;
  const shell = GameShell.create({ game: 'escape-velocity' });
  const canvas = shell.canvas;

  let W = 0, H = 0, ctx;
  const S = { mode: 'start', score: 0, t: 0, runStart: 0, shake: 0 };
  const orb = { x: 0, y: 0, vy: 0, r: 0, rot: 0 };
  let gates = [], particles = [], stars = [], trail = [];
  let speed = 0, spawnX = 0;

  function resize() {
    ({ ctx, W, H } = shell.fit());
    orb.r = Math.max(11, W * 0.032);
    orb.x = W * 0.3;
    if (!stars.length) for (let i = 0; i < 70; i++) stars.push({ x: Math.random(), y: Math.random(), z: .3 + Math.random() * .7 });
  }
  window.addEventListener('resize', resize);

  function reset() {
    S.score = 0; S.t = 0; S.shake = 0;
    orb.y = H * 0.45; orb.vy = 0;
    gates = []; particles = []; trail = [];
    speed = W * 0.42;
    spawnX = W + W * 0.3;
    shell.setScore(0);
    shell.setRight('Best', bestCached);
  }
  let bestCached = 0;
  shell.lb.personalBest('escape-velocity').then(b => { bestCached = b; shell.setRight('Best', b); });

  function start() {
    reset();
    S.mode = 'play'; S.runStart = performance.now();
    shell.hideAll();
    flap();
  }

  function flap() {
    if (S.mode === 'start') return start();
    if (S.mode !== 'play') return;
    orb.vy = -H * 0.62;
    shell.beep(520, .08, 'sine', .05);
    for (let i = 0; i < 6; i++) particles.push({ x: orb.x - orb.r, y: orb.y, vx: -60 - Math.random() * 80, vy: (Math.random() - .5) * 120, life: .5, c: '--accent' });
  }

  function spawnGate() {
    const gap = Math.max(H * 0.24, H * 0.32 - S.score * H * 0.004);
    const margin = H * 0.12;
    const cy = margin + gap / 2 + Math.random() * (H - margin * 2 - gap);
    const moving = S.score >= 8;
    gates.push({ x: W + 40, cy, gap, w: Math.max(46, W * 0.14), passed: false, moving, phase: Math.random() * 6, base: cy });
  }

  function burst(x, y, n, c) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 60 + Math.random() * 260;
      particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: .6 + Math.random() * .4, c });
    }
  }

  let die = function () {
    if (S.mode !== 'play') return;
    S.mode = 'over'; S.shake = .4;
    burst(orb.x, orb.y, 40, '--accent-2');
    shell.beep(110, .4, 'sawtooth', .06);
    shell.runMs = performance.now() - S.runStart;
    setTimeout(async () => {
      const best = await shell.lb.personalBest('escape-velocity');
      shell.gameOver(S.score, S.score > best ? 'Gates passed. New personal best.' : 'Gates passed');
    }, 650);
  }

  function update(dt) {
    S.t += dt;
    if (S.shake > 0) S.shake -= dt;
    // particles
    particles.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; });
    particles = particles.filter(p => p.life > 0);
    if (S.mode !== 'play') return;

    const g = H * 1.75;
    orb.vy += g * dt;
    orb.y += orb.vy * dt;
    speed = W * (0.42 + Math.min(S.score, 30) * 0.012);

    trail.unshift({ x: orb.x, y: orb.y }); if (trail.length > 14) trail.pop();

    spawnX -= speed * dt;
    if (spawnX <= 0) { spawnGate(); spawnX = W * 0.62; }

    for (const gt of gates) {
      gt.x -= speed * dt;
      if (gt.moving) gt.cy = gt.base + Math.sin(S.t * 1.6 + gt.phase) * H * 0.07;
      if (!gt.passed && gt.x + gt.w < orb.x - orb.r) {
        gt.passed = true; S.score++; shell.setScore(S.score);
        shell.beep(760 + S.score * 8, .09, 'triangle', .05);
        burst(orb.x + orb.r, orb.y, 8, '--accent-2');
      }
      // collision: circle vs the two gate rectangles
      const top = gt.cy - gt.gap / 2, bot = gt.cy + gt.gap / 2;
      if (circleRect(orb.x, orb.y, orb.r * .85, gt.x, 0, gt.w, top) ||
          circleRect(orb.x, orb.y, orb.r * .85, gt.x, bot, gt.w, H - bot)) die();
    }
    gates = gates.filter(gt => gt.x + gt.w > -20);
    if (orb.y - orb.r < 0 || orb.y + orb.r > H) { orb.y = Math.max(orb.r, Math.min(H - orb.r, orb.y)); die(); }
  }

  function circleRect(cx, cy, r, rx, ry, rw, rh) {
    const nx = Math.max(rx, Math.min(cx, rx + rw)), ny = Math.max(ry, Math.min(cy, ry + rh));
    return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
  }

  function draw() {
    ctx.save();
    if (S.shake > 0) ctx.translate((Math.random() - .5) * 10 * S.shake, (Math.random() - .5) * 10 * S.shake);
    // background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, Theme.get('--bg-2')); bg.addColorStop(1, Theme.get('--bg'));
    ctx.fillStyle = bg; ctx.fillRect(-20, -20, W + 40, H + 40);

    // black hole behind-left with accretion disk
    const bx = -W * 0.16, by = H * 0.5, R = Math.min(W, H) * 0.62;
    const halo = ctx.createRadialGradient(bx, by, R * .2, bx, by, R * 1.8);
    halo.addColorStop(0, Theme.alpha('--accent', .45)); halo.addColorStop(.45, Theme.alpha('--accent', .12)); halo.addColorStop(1, 'transparent');
    ctx.fillStyle = halo; ctx.fillRect(-20, -20, W + 40, H + 40);
    ctx.save(); ctx.translate(bx, by); ctx.rotate(-0.35 + Math.sin(S.t * .3) * .03); ctx.scale(1, .28);
    const disk = ctx.createRadialGradient(0, 0, R * .5, 0, 0, R * 1.5);
    disk.addColorStop(0, Theme.alpha('--accent-2', .9)); disk.addColorStop(.35, Theme.alpha('--accent', .55)); disk.addColorStop(1, 'transparent');
    ctx.fillStyle = disk; ctx.beginPath(); ctx.arc(0, 0, R * 1.5, 0, 7); ctx.fill();
    ctx.restore();
    ctx.fillStyle = Theme.get('--bg'); ctx.beginPath(); ctx.arc(bx, by, R * .55, 0, 7); ctx.fill();
    // photon ring
    ctx.strokeStyle = Theme.alpha('--accent-2', .95); ctx.lineWidth = 2.5; ctx.shadowColor = Theme.get('--accent-2'); ctx.shadowBlur = 22;
    ctx.beginPath(); ctx.arc(bx, by, R * .57, 0, 7); ctx.stroke();
    // lensed light arcing over and under the hole
    ctx.lineWidth = 1.5; ctx.strokeStyle = Theme.alpha('--accent', .55);
    ctx.beginPath(); ctx.arc(bx, by, R * .8, -1.25, 1.25); ctx.stroke();
    ctx.strokeStyle = Theme.alpha('--accent-2', .25);
    ctx.beginPath(); ctx.arc(bx, by, R * .95, -1.0, 1.0); ctx.stroke();
    ctx.shadowBlur = 0;
    // diagonal beam (brand motif) leaving the hole toward the orb
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const beam = ctx.createLinearGradient(bx, by, bx + W * 1.1, by - H * .55);
    beam.addColorStop(0, Theme.alpha('--accent-2', .0)); beam.addColorStop(.35, Theme.alpha('--accent-2', .35)); beam.addColorStop(1, 'transparent');
    ctx.strokeStyle = beam; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(bx, by + R * .1); ctx.lineTo(bx + W * 1.1, by - H * .45); ctx.stroke();
    ctx.restore();

    // stars
    stars.forEach(s => {
      const x = ((s.x * W - S.t * 18 * s.z) % W + W) % W;
      ctx.fillStyle = Theme.alpha('--text', .2 + s.z * .5);
      ctx.fillRect(x, s.y * H, s.z > .8 ? 2 : 1, s.z > .8 ? 2 : 1);
    });

    // gates
    for (const gt of gates) {
      const top = gt.cy - gt.gap / 2, bot = gt.cy + gt.gap / 2;
      drawGate(gt.x, 0, gt.w, top, true);
      drawGate(gt.x, bot, gt.w, H - bot, false);
    }

    // trail
    trail.forEach((p, i) => {
      const a = (1 - i / trail.length) * .35;
      ctx.fillStyle = Theme.alpha('--accent', a);
      ctx.beginPath(); ctx.arc(p.x - i * 2, p.y, orb.r * (1 - i / trail.length) * .9, 0, 7); ctx.fill();
    });

    // orb
    if (!(S.mode === 'over' && S.shake <= 0)) {
      const og = ctx.createRadialGradient(orb.x - orb.r * .3, orb.y - orb.r * .3, 1, orb.x, orb.y, orb.r * 2.2);
      og.addColorStop(0, Theme.get('--accent-2')); og.addColorStop(.35, Theme.get('--accent')); og.addColorStop(1, 'transparent');
      ctx.fillStyle = og; ctx.beginPath(); ctx.arc(orb.x, orb.y, orb.r * 2.2, 0, 7); ctx.fill();
      ctx.fillStyle = Theme.get('--accent-2'); ctx.beginPath(); ctx.arc(orb.x, orb.y, orb.r * .55, 0, 7); ctx.fill();
    }

    // particles
    particles.forEach(p => {
      ctx.fillStyle = Theme.alpha(p.c, Math.max(0, p.life));
      ctx.fillRect(p.x, p.y, 3, 3);
    });

    // idle hint on start
    if (S.mode === 'start') {
      const oy = H * .45 + Math.sin(S.t * 2) * 8;
      const og = ctx.createRadialGradient(orb.x, oy, 1, orb.x, oy, orb.r * 2.2);
      og.addColorStop(0, Theme.get('--accent-2')); og.addColorStop(.35, Theme.get('--accent')); og.addColorStop(1, 'transparent');
      ctx.fillStyle = og; ctx.beginPath(); ctx.arc(orb.x, oy, orb.r * 2.2, 0, 7); ctx.fill();
    }
    ctx.restore();
  }

  function drawGate(x, y, w, h, isTop) {
    if (h <= 0) return;
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, Theme.alpha('--accent', .18)); grad.addColorStop(.5, Theme.alpha('--accent', .42)); grad.addColorStop(1, Theme.alpha('--accent', .18));
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
    // horizontal energy lines
    ctx.strokeStyle = Theme.alpha('--accent', .25); ctx.lineWidth = 1;
    for (let yy = isTop ? y + h - 14 : y + 14; isTop ? yy > y : yy < y + h; yy += isTop ? -18 : 18) {
      ctx.beginPath(); ctx.moveTo(x + 4, yy); ctx.lineTo(x + w - 4, yy); ctx.stroke();
    }
    ctx.strokeStyle = Theme.alpha('--accent', .9); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + h); ctx.moveTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.stroke();
    // gate lip
    const lipH = Math.min(16, h);
    const ly = isTop ? y + h - lipH : y;
    ctx.fillStyle = Theme.alpha('--accent-2', .85); ctx.shadowColor = Theme.get('--accent'); ctx.shadowBlur = 16;
    rr(ctx, x - 5, ly, w + 10, lipH, 5); ctx.fill();
    ctx.shadowBlur = 0;
  }

  /* input */
  function onPress(e) {
    if (e.target.closest('.overlay') || e.target.closest('button,a,input')) return;
    e.preventDefault();
    flap();
  }
  shell.stage.addEventListener('pointerdown', onPress);
  window.addEventListener('keydown', e => {
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      e.preventDefault(); flap();
    }
  });
  document.getElementById('btnStart').addEventListener('click', start);
  document.getElementById('btnAgain').addEventListener('click', start);

  /* ?demo=1 : scripted autoplay for screenshots (never dies, flaps toward next gap) */
  const DEMO = new URLSearchParams(location.search).has('demo');
  if (DEMO) {
    die = function () {};
    document.fonts.ready.then(() => setTimeout(() => {
    resize();
    document.getElementById('btnStart').click();
    setInterval(() => {
      const next = gates.find(g => g.x + g.w > orb.x - orb.r);
      const target = next ? next.cy + next.gap * 0.12 : H * 0.5;
      if (orb.y > target && orb.vy > -H * 0.1) flap();
    }, 90);
    }, 50));
  }

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(.033, (now - last) / 1000); last = now;
    if (!W) resize();
    update(dt); draw();
    requestAnimationFrame(loop);
  }
  document.fonts.ready.then(() => { Theme.refresh(); resize(); if (!DEMO) reset(); requestAnimationFrame(loop); });
})();
