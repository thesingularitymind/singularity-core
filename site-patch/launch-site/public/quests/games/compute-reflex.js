/* Compute Reflex: 30 second reflex game on a chip grid. */
(function () {
  const shell = GameShell.create({ game: 'compute-reflex' });
  const grid = document.getElementById('crGrid');
  const comboEl = document.getElementById('crCombo');
  const DURATION = 30;

  const cells = [];
  function buildGrid() {
    grid.innerHTML = '';
    cells.length = 0;
    for (let i = 0; i < 20; i++) {
      const b = document.createElement('button');
      b.className = 'core'; b.type = 'button'; b.setAttribute('aria-label', 'Core ' + (i + 1));
      b.innerHTML = '<span class="die" aria-hidden="true"></span><span class="life"></span>';
      b.addEventListener('pointerdown', e => { e.preventDefault(); hit(i); });
      grid.appendChild(b);
      cells.push({ el: b, state: 'idle', until: 0, born: 0, life: 0 });
    }
  }
  buildGrid();

  let state = 'idle', score = 0, combo = 0, bestCombo = 0, hits = 0, faults = 0, missed = 0;
  let timeLeft = DURATION, runStart = 0, spawnTimer = 0;

  function start() {
    score = 0; combo = 0; bestCombo = 0; hits = 0; faults = 0; missed = 0; timeLeft = DURATION; spawnTimer = .3;
    cells.forEach(clear);
    state = 'play'; runStart = performance.now();
    shell.hideAll(); shell.setScore(0); comboEl.textContent = '';
  }

  function clear(c) { c.state = 'idle'; c.el.className = 'core'; c.el.querySelector('.life').style.width = '100%'; }

  function elapsed() { return DURATION - timeLeft; }

  function spawn() {
    const idle = cells.map((c, i) => c.state === 'idle' ? i : -1).filter(i => i >= 0);
    if (!idle.length) return;
    const c = cells[idle[Math.floor(Math.random() * idle.length)]];
    const p = elapsed() / DURATION;
    const r = Math.random();
    const faultChance = 0.12 + p * 0.12;
    const goldChance = 0.08;
    c.state = r < faultChance ? 'fault' : r < faultChance + goldChance ? 'gold' : 'lit';
    c.life = Math.max(.55, 1.35 - p * .6);
    c.born = performance.now() / 1000;
    c.el.className = 'core ' + c.state;
  }

  function floatText(el, txt, cls) {
    const f = document.createElement('div');
    f.className = 'float ' + cls; f.textContent = txt;
    const r = el.getBoundingClientRect(), s = shell.stage.getBoundingClientRect();
    f.style.left = (r.left - s.left + r.width / 2 - 14) + 'px';
    f.style.top = (r.top - s.top + r.height / 2 - 14) + 'px';
    shell.stage.appendChild(f);
    setTimeout(() => f.remove(), 700);
  }

  function burst(elm, color, n) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = elm.getBoundingClientRect(), st = shell.stage.getBoundingClientRect();
    const cx = r.left - st.left + r.width / 2, cy = r.top - st.top + r.height / 2;
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i'); p.className = 'cr-burst';
      p.style.left = cx + 'px'; p.style.top = cy + 'px'; p.style.background = color;
      p.style.boxShadow = '0 0 8px ' + color;
      shell.stage.appendChild(p);
      const a = Math.random() * Math.PI * 2, d = 30 + Math.random() * 60;
      p.animate([{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d}px)) scale(.3)`, opacity: 0 }],
        { duration: 420 + Math.random() * 260, easing: 'cubic-bezier(.2,.7,.2,1)' }).onfinish = () => p.remove();
    }
  }

  function multiplier() { return 1 + Math.min(Math.floor(combo / 4), 4); }

  function hit(i) {
    if (state !== 'play') return;
    const c = cells[i];
    if (c.state === 'lit' || c.state === 'gold') {
      combo++; hits++; bestCombo = Math.max(bestCombo, combo);
      const base = c.state === 'gold' ? 250 : 100;
      const gained = base * multiplier();
      score += gained;
      floatText(c.el, '+' + gained, 'good');
      burst(c.el, c.state === 'gold' ? '#FFFFFF' : '#FFB35C', c.state === 'gold' ? 22 : 12);
      c.el.classList.add('hit-ok');
      shell.beep(c.state === 'gold' ? 980 : 620 + combo * 15, .08, 'triangle', .05);
      clear(c);
    } else if (c.state === 'fault') {
      faults++; combo = 0;
      score = Math.max(0, score - 150);
      floatText(c.el, '-150', 'bad');
      burst(c.el, '#FF6A5C', 14);
      shell.beep(120, .25, 'sawtooth', .06);
      clear(c);
      shell.stage.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 250 });
    }
    shell.setScore(score);
    comboEl.textContent = combo >= 4 ? `x${multiplier()}  chain ${combo}` : '';
  }

  function tick(dt) {
    if (state !== 'play') return;
    timeLeft -= dt;
    shell.setRight('Time', Math.max(0, timeLeft).toFixed(1));
    const now = performance.now() / 1000;
    const p = elapsed() / DURATION;
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawn();
      if (p > .5 && Math.random() < .5) spawn();
      spawnTimer = Math.max(.28, .75 - p * .45);
    }
    cells.forEach(c => {
      if (c.state === 'idle') return;
      const left = 1 - (now - c.born) / c.life;
      c.el.querySelector('.life').style.width = Math.max(0, left * 100) + '%';
      if (left <= 0) {
        if (c.state !== 'fault') { missed++; if (combo > 0) combo = Math.max(0, combo - 2); }
        clear(c);
        comboEl.textContent = combo >= 4 ? `x${multiplier()}  chain ${combo}` : '';
      }
    });
    if (timeLeft <= 0) end();
  }

  function end() {
    state = 'over';
    cells.forEach(clear);
    comboEl.textContent = '';
    shell.runMs = performance.now() - runStart;
    shell.beep(440, .2, 'sine', .05); setTimeout(() => shell.beep(660, .3, 'sine', .05), 180);
    shell.gameOver(score, `${hits} cores caught, best chain ${bestCombo}, ${faults} faults hit.`);
  }

  document.getElementById('btnStart').addEventListener('click', start);
  document.getElementById('btnAgain').addEventListener('click', start);

  /* background */
  let bgT = 0;
  function drawBg(dt) {
    bgT += dt;
    const { ctx, W, H } = shell.fit();
    const T = GameShell.Theme;
    ctx.fillStyle = T.get('--bg'); ctx.fillRect(0, 0, W, H);
    // circuit traces
    ctx.strokeStyle = T.alpha('--accent', .12); ctx.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      const y = (i + .5) * H / 8;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W * .2, y); ctx.lineTo(W * .25, y + 20); ctx.lineTo(W, y + 20); ctx.stroke();
    }
  }
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    tick(dt); drawBg(dt);
    requestAnimationFrame(loop);
  }

  if (new URLSearchParams(location.search).has('demo')) {
    start();
    timeLeft = 18.4; score = 2350; combo = 9; shell.setScore(score);
    [1, 7, 12].forEach(i => { const c = cells[i]; c.state = 'lit'; c.life = 99; c.born = performance.now() / 1000; c.el.className = 'core lit'; });
    cells[18].state = 'gold'; cells[16].life = 99; cells[16].born = performance.now() / 1000; cells[16].el.className = 'core gold';
    cells[9].state = 'fault'; cells[9].life = 99; cells[9].born = performance.now() / 1000; cells[9].el.className = 'core fault';
    comboEl.textContent = `x3  chain ${combo}`;
  }
  requestAnimationFrame(loop);
})();
