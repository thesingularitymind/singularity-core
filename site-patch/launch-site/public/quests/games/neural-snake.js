/* Neural Snake: snake on a grid styled as a growing neural pathway. */
(function () {
  const { Theme, rr } = GameShell;
  const shell = GameShell.create({ game: 'neural-snake' });
  const COLS = 18, ROWS = 22;
  let W = 0, H = 0, ctx, cell = 0, ox = 0, oy = 0;

  let snake = [], dir = { x: 1, y: 0 }, queue = [], food = null, bonus = null;
  let state = 'idle', score = 0, stepMs = 170, countdown = 0, acc = 0, t = 0, runStart = 0, pulses = [], eaten = 0;
  let best = 0;
  let parts = [], shake = 0, flash = 0, floats = [], stars = [];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  shell.lb.personalBest('neural-snake').then(b => { best = b; shell.setRight('Best', b); });

  function resize() {
    ({ ctx, W, H } = shell.fit());
    const top = 56;
    cell = Math.floor(Math.min((W - 16) / COLS, (H - top - 12) / ROWS));
    ox = Math.floor((W - cell * COLS) / 2);
    oy = top + Math.floor((H - top - 12 - cell * ROWS) / 2);
    if (!stars.length) { let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 70; i++) stars.push({ x: rnd(), y: rnd(), r: .4 + rnd() * 1.1, a: .15 + rnd() * .45, ph: rnd() * 6.28 }); }
  }
  window.addEventListener('resize', resize);

  function reset() {
    const cy = Math.floor(ROWS / 2);
    snake = [{ x: 6, y: cy }, { x: 5, y: cy }, { x: 4, y: cy }, { x: 3, y: cy }];
    dir = { x: 1, y: 0 }; queue = []; score = 0; eaten = 0; stepMs = 150; acc = 0; pulses = [];
    placeFood(); bonus = null;
    shell.setScore(0);
  }

  function free(x, y) {
    if (snake.some(s => s.x === x && s.y === y)) return false;
    if (food && food.x === x && food.y === y) return false;
    if (bonus && bonus.x === x && bonus.y === y) return false;
    return true;
  }
  function randFree() {
    for (let k = 0; k < 500; k++) {
      const x = Math.floor(Math.random() * COLS), y = Math.floor(Math.random() * ROWS);
      if (free(x, y)) return { x, y };
    }
    return null;
  }
  function placeFood() { food = randFree(); }

  function start() {
    reset(); state = 'countdown'; countdown = 3; runStart = performance.now(); shell.hideAll();
  }

  function turn(nx, ny) {
    const last = queue.length ? queue[queue.length - 1] : dir;
    if (nx === -last.x && ny === -last.y) return;
    if (nx === last.x && ny === last.y) return;
    if (queue.length < 2) queue.push({ x: nx, y: ny });
  }

  function step() {
    if (queue.length) dir = queue.shift();
    const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
    if (head.x < 0 || head.y < 0 || head.x >= COLS || head.y >= ROWS) return die();
    // tail moves unless growing; ignore last segment for collision
    const willGrow = (food && head.x === food.x && head.y === food.y) || (bonus && head.x === bonus.x && head.y === bonus.y);
    const body = willGrow ? snake : snake.slice(0, -1);
    if (body.some(s => s.x === head.x && s.y === head.y)) return die();
    snake.unshift(head);
    if (food && head.x === food.x && head.y === food.y) {
      score += 1; eaten++; shell.setScore(score);
      shell.beep(640 + eaten * 10, .08, 'triangle', .05);
      pulse(head, '--up'); burst(head, '--up', 14); floatText(head, '+1');
      placeFood();
      if (eaten % 5 === 0 && !bonus) { bonus = randFree(); if (bonus) bonus.until = t + 6; }
      stepMs = Math.max(80, 170 - eaten * 3.5);
    } else if (bonus && head.x === bonus.x && head.y === bonus.y) {
      score += 3; shell.setScore(score);
      shell.beep(1100, .15, 'sine', .06);
      pulse(head, '--accent-2'); burst(head, '--accent-2', 26); floatText(head, '+3');
      bonus = null;
    } else {
      snake.pop();
    }
  }

  function pulse(p, c) { pulses.push({ x: p.x, y: p.y, r: 0, life: .5, c }); }
  function burst(p, c, n) {
    const x = cx(p.x) + cell / 2, y = cy(p.y) + cell / 2;
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, v = cell * (2 + Math.random() * 5);
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: .45 + Math.random() * .4, max: .85, c, s: 1 + Math.random() * 2.2 }); }
  }
  function floatText(p, txt) { floats.push({ x: cx(p.x) + cell / 2, y: cy(p.y) + cell / 2, txt, life: .9 }); }

  let die = function () {
    state = 'over'; shake = reduce ? 0 : .45; flash = .25;
    burst(snake[0], '--down', 30);
    shell.beep(100, .45, 'sawtooth', .06);
    shell.runMs = performance.now() - runStart;
    setTimeout(() => shell.gameOver(score, `Signals collected: ${eaten}. Network length: ${snake.length}.`), 500);
  };

  function update(dt) {
    t += dt;
    parts.forEach(q => { q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= .94; q.vy *= .94; q.life -= dt; });
    parts = parts.filter(q => q.life > 0);
    floats.forEach(f => { f.y -= dt * cell * 1.6; f.life -= dt; });
    floats = floats.filter(f => f.life > 0);
    shake = Math.max(0, shake - dt); flash = Math.max(0, flash - dt);
    pulses.forEach(p => { p.r += dt * cell * 6; p.life -= dt; });
    pulses = pulses.filter(p => p.life > 0);
    if (bonus && t > bonus.until) bonus = null;
    if (state === 'countdown') {
      countdown -= dt;
      if (countdown <= 0) state = 'play';
      return;
    }
    if (state !== 'play') return;
    acc += dt * 1000;
    while (acc >= stepMs) { acc -= stepMs; step(); if (state !== 'play') break; }
  }

  function cx(x) { return ox + x * cell; }
  function cy(y) { return oy + y * cell; }

  function draw() {
    ctx.fillStyle = Theme.get('--bg'); ctx.fillRect(0, 0, W, H);
    ctx.save();
    if (shake > 0) { const k = shake / .45 * cell * .35; ctx.translate((Math.random() - .5) * k, (Math.random() - .5) * k); }
    // deep space behind the board
    stars.forEach(st => {
      const tw = .7 + .3 * Math.sin(t * 1.7 + st.ph);
      ctx.fillStyle = `rgba(255,226,184,${(st.a * tw).toFixed(3)})`;
      ctx.fillRect(st.x * W, st.y * H, st.r, st.r);
    });
    const bw = cell * COLS, bh = cell * ROWS;
    const g = ctx.createRadialGradient(ox + bw / 2, oy + bh / 2, 10, ox + bw / 2, oy + bh * .6, bw * 1.1);
    g.addColorStop(0, Theme.alpha('--accent', .10)); g.addColorStop(1, 'transparent');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    // board: dark glass with fine dot lattice (neural substrate)
    const bg = ctx.createLinearGradient(0, oy, 0, oy + bh);
    bg.addColorStop(0, 'rgba(20,13,8,.92)'); bg.addColorStop(1, 'rgba(8,5,3,.96)');
    ctx.fillStyle = bg; rr(ctx, ox, oy, bw, bh, 12); ctx.fill();
    ctx.fillStyle = Theme.alpha('--accent', .16);
    for (let i = 0; i <= COLS; i++) for (let j = 0; j <= ROWS; j++) { ctx.beginPath(); ctx.arc(cx(i), cy(j), .9, 0, 7); ctx.fill(); }
    // frame with corner brackets
    ctx.strokeStyle = Theme.alpha('--accent', .38); ctx.lineWidth = 1.2; rr(ctx, ox, oy, bw, bh, 12); ctx.stroke();
    const L = Math.max(14, cell * 1.2);
    ctx.strokeStyle = Theme.get('--accent'); ctx.lineWidth = 2;
    [[ox, oy, 1, 1], [ox + bw, oy, -1, 1], [ox, oy + bh, 1, -1], [ox + bw, oy + bh, -1, -1]].forEach(([x, y, sx, sy]) => {
      ctx.beginPath(); ctx.moveTo(x + sx * L, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * L); ctx.stroke();
    });

    // food: signal node (hot core + orbit ring)
    if (food) {
      const fx = cx(food.x) + cell / 2, fy = cy(food.y) + cell / 2;
      const pr = cell * (.27 + .04 * Math.sin(t * 6));
      const fg = ctx.createRadialGradient(fx, fy, 0, fx, fy, cell * 1.1);
      fg.addColorStop(0, 'rgba(123,224,163,.55)'); fg.addColorStop(1, 'rgba(123,224,163,0)');
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(fx, fy, cell * 1.1, 0, 7); ctx.fill();
      ctx.save(); ctx.translate(fx, fy); ctx.rotate(t * 1.4);
      ctx.strokeStyle = 'rgba(123,224,163,.55)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.ellipse(0, 0, cell * .62, cell * .24, 0, 0, 7); ctx.stroke(); ctx.restore();
      ctx.fillStyle = '#D9FFE8'; ctx.beginPath(); ctx.arc(fx, fy, pr, 0, 7); ctx.fill();
      ctx.fillStyle = Theme.get('--up'); ctx.beginPath(); ctx.arc(fx, fy, pr * .62, 0, 7); ctx.fill();
    }
    if (bonus) {
      const fx = cx(bonus.x) + cell / 2, fy = cy(bonus.y) + cell / 2;
      ctx.save(); ctx.translate(fx, fy); ctx.rotate(t * 1.1);
      ctx.shadowColor = Theme.get('--accent'); ctx.shadowBlur = 18;
      ctx.fillStyle = Theme.get('--accent-2');
      ctx.beginPath(); for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4, r = k % 2 ? cell * .2 : cell * .42; k ? ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      ctx.closePath(); ctx.fill(); ctx.restore(); ctx.shadowBlur = 0;
    }

    // snake as a glowing neural pathway with traveling signal
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const pts = snake.map(s => [cx(s.x) + cell / 2, cy(s.y) + cell / 2]);
    const path = () => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); };
    ctx.strokeStyle = Theme.alpha('--accent', .18); ctx.lineWidth = cell * .95; path(); ctx.stroke();
    ctx.strokeStyle = Theme.alpha('--accent', .55); ctx.lineWidth = cell * .58; path(); ctx.stroke();
    if (pts.length) {
      const body = ctx.createLinearGradient(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]);
      body.addColorStop(0, '#FFE2B8'); body.addColorStop(.35, '#FF9A3D'); body.addColorStop(1, '#A8340A');
      ctx.strokeStyle = body; ctx.lineWidth = cell * .36; path(); ctx.stroke();
      // neuron nodes
      pts.forEach(([x, y], i) => {
        if (i === 0 || i % 2) return;
        ctx.fillStyle = '#FFF6E3'; ctx.beginPath(); ctx.arc(x, y, cell * .11, 0, 7); ctx.fill();
      });
      // traveling signal pulse along the body
      if (pts.length > 2 && state !== 'over') {
        const f = (t * 4) % (pts.length - 1); const i = Math.floor(f), k = f - i;
        if (pts[i] && pts[i + 1]) {
        const sx = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, sy = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k;
        ctx.fillStyle = '#FFFFFF'; ctx.shadowColor = '#FFE2B8'; ctx.shadowBlur = 12;
        ctx.beginPath(); ctx.arc(sx, sy, cell * .12, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
        }
      }
      // head: glowing core with a sensing ring and directional eyes
    }
    if (pts.length) {
      const [x, y] = pts[0];
      const hg = ctx.createRadialGradient(x, y, 0, x, y, cell * 1.3);
      hg.addColorStop(0, 'rgba(255,226,184,.55)'); hg.addColorStop(1, 'rgba(255,138,43,0)');
      ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(x, y, cell * 1.3, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,226,184,.45)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(x, y, cell * (.66 + .04 * Math.sin(t * 5)), 0, 7); ctx.stroke();
      const core = ctx.createRadialGradient(x - cell * .12, y - cell * .12, 0, x, y, cell * .5);
      core.addColorStop(0, '#FFFFFF'); core.addColorStop(.45, '#FFE2B8'); core.addColorStop(1, '#FF8A2B');
      ctx.fillStyle = core; ctx.beginPath(); ctx.arc(x, y, cell * .47, 0, 7); ctx.fill();
      ctx.fillStyle = '#140700';
      const ex = dir.x * cell * .15, ey = dir.y * cell * .15;
      const px = -dir.y * cell * .17, py = dir.x * cell * .17;
      ctx.beginPath(); ctx.arc(x + ex + px, y + ey + py, cell * .075, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(x + ex - px, y + ey - py, cell * .075, 0, 7); ctx.fill();
    }

    if (state === 'countdown') {
      ctx.fillStyle = Theme.get('--accent-2');
      ctx.font = `${Math.round(cell * 3)}px ${Theme.font('--font-pixel')}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = Theme.get('--accent'); ctx.shadowBlur = 24;
      ctx.fillText(String(Math.ceil(countdown)), ox + bw / 2, oy + bh / 2);
      ctx.shadowBlur = 0;
    }

    pulses.forEach(p => {
      ctx.strokeStyle = Theme.alpha(p.c, Math.max(0, p.life * 2)); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx(p.x) + cell / 2, cy(p.y) + cell / 2, p.r, 0, 7); ctx.stroke();
    });
    parts.forEach(q => {
      const a = Math.max(0, q.life / q.max);
      ctx.globalAlpha = a; ctx.fillStyle = Theme.get(q.c);
      ctx.fillRect(q.x - q.s / 2, q.y - q.s / 2, q.s, q.s);
    });
    ctx.globalAlpha = 1;
    floats.forEach(f => {
      ctx.globalAlpha = Math.min(1, f.life / .4);
      ctx.fillStyle = Theme.get('--accent-2'); ctx.font = `700 ${Math.round(cell * .9)}px ${Theme.font('--font-display')}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(f.txt, f.x, f.y - cell * .6);
    });
    ctx.globalAlpha = 1;
    ctx.restore();
    if (flash > 0) { ctx.fillStyle = `rgba(255,106,92,${(flash * 1.2).toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
  }

  /* input */
  const KEYS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0], W: [0, -1], S: [0, 1], A: [-1, 0], D: [1, 0] };
  window.addEventListener('keydown', e => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    const k = KEYS[e.key];
    if (k) { e.preventDefault(); if (state === 'start' || state === 'idle') return; turn(k[0], k[1]); }
  });
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  document.querySelectorAll('.dpad button').forEach(b => b.addEventListener('pointerdown', e => { e.preventDefault(); const d = DIRS[b.dataset.dir]; turn(d[0], d[1]); }));

  let ts = null;
  shell.stage.addEventListener('touchstart', e => { const t0 = e.changedTouches[0]; ts = { x: t0.clientX, y: t0.clientY }; }, { passive: true });
  shell.stage.addEventListener('touchend', e => {
    if (!ts) return;
    const t0 = e.changedTouches[0];
    const dx = t0.clientX - ts.x, dy = t0.clientY - ts.y; ts = null;
    if (Math.hypot(dx, dy) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) turn(Math.sign(dx), 0); else turn(0, Math.sign(dy));
  }, { passive: true });

  document.getElementById('btnStart').addEventListener('click', start);
  document.getElementById('btnAgain').addEventListener('click', start);

  /* demo for screenshots: a longer network, paused */
  const DEMO = new URLSearchParams(location.search).has('demo');
  function demoSetup() {
    reset();
    snake = [];
    const cy0 = 13;
    for (let x = 13; x >= 5; x--) snake.push({ x, y: cy0 });
    for (let y = cy0 - 1; y >= 8; y--) snake.push({ x: 5, y });
    for (let x = 6; x <= 11; x++) snake.push({ x, y: 8 });
    for (let y = 9; y <= 10; y++) snake.push({ x: 11, y });
    dir = { x: 0, y: 1 };
    score = 14; eaten = 14; shell.setScore(score);
    food = { x: 15, y: 4 }; bonus = { x: 3, y: 18, until: 1e9 };
    state = 'demo';
    shell.hideAll();
  }

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (!W) resize();
    update(dt); draw();
    requestAnimationFrame(loop);
  }
  document.fonts.ready.then(() => { Theme.refresh(); resize(); if (DEMO) demoSetup(); else reset(); requestAnimationFrame(loop); });
})();
