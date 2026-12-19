/* Turing Test: 10 rounds, Human vs AI. */
(function () {
  const { esc } = GameShell;
  const shell = GameShell.create({ game: 'turing-test' });
  const canvas = shell.canvas;
  const ROUNDS = 10, ROUND_TIME = 12;

  const prog = document.getElementById('ttProg');
  const card = document.getElementById('ttQuote');
  const text = document.getElementById('ttText');
  const reveal = document.getElementById('ttReveal');
  const timer = document.getElementById('ttTimer');
  const choices = [...document.querySelectorAll('.tt-choices button')];
  const tt = document.getElementById('tt');

  let deck = [], round = 0, score = 0, streak = 0, bestStreak = 0, correct = 0;
  let tLeft = ROUND_TIME, state = 'idle', runStart = 0, results = [];
  let W = 0, H = 0, ctx, bgT = 0;

  function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  function buildDeck() {
    const all = window.TURING_QUOTES;
    const humans = shuffle(all.filter(q => q.kind === 'human'));
    const ais = shuffle(all.filter(q => q.kind === 'ai'));
    // balance: 5 human, 5 AI where possible
    const pick = humans.slice(0, 5).concat(ais.slice(0, 5));
    return shuffle(pick);
  }

  function start() {
    deck = buildDeck(); round = 0; score = 0; streak = 0; bestStreak = 0; correct = 0; results = [];
    runStart = performance.now();
    shell.hideAll();
    shell.setScore(0);
    nextRound();
  }

  function nextRound() {
    if (round >= ROUNDS) return finish();
    state = 'question';
    const q = deck[round];
    text.textContent = q.text;
    card.classList.remove('right', 'wrong');
    reveal.innerHTML = '';
    choices.forEach(b => { b.disabled = false; });
    tLeft = ROUND_TIME;
    prog.innerHTML = Array.from({ length: ROUNDS }, (_, i) => `<i class="${i < round ? (results[i] ? 'done' : 'bad') : ''}"></i>`).join('');
    shell.setRight('Round', `${round + 1}/${ROUNDS}`);
  }

  function answer(kind) {
    if (state !== 'question') return;
    state = 'reveal';
    const q = deck[round];
    const ok = kind === q.kind;
    results[round] = ok;
    let gained = 0;
    if (ok) {
      streak++; bestStreak = Math.max(bestStreak, streak); correct++;
      const speedBonus = Math.round(50 * Math.max(0, tLeft / ROUND_TIME));
      const streakBonus = Math.min(streak - 1, 5) * 10;
      gained = 100 + speedBonus + streakBonus;
      score += gained;
      shell.beep(700 + streak * 40, .12, 'triangle', .05);
    } else {
      streak = 0;
      shell.beep(160, .25, 'sawtooth', .05);
    }
    shell.setScore(score);
    card.classList.add(ok ? 'right' : 'wrong');
    choices.forEach(b => { b.disabled = true; });
    const verdict = ok ? `<span class="verdict ok">Correct +${gained}${streak > 1 ? ` &middot; streak x${streak}` : ''}</span>`
      : `<span class="verdict no">${kind ? 'Wrong' : 'Time up'}</span>`;
    const label = q.kind === 'human' ? 'Human' : 'AI';
    const who = q.who ? `<b>${esc(q.who)}</b>, ` : '';
    const gen = q.generated ? ' <span class="chip chip-sample">Generated for this quiz</span>' : '';
    const src = q.url ? `<a href="${esc(q.url)}" target="_blank" rel="nofollow noopener noreferrer">${esc(q.source)}</a>` : esc(q.source);
    reveal.innerHTML = `${verdict}This one is <b>${label}</b>: ${who}${src}${gen}`;
    prog.innerHTML = Array.from({ length: ROUNDS }, (_, i) => `<i class="${i <= round ? (results[i] ? 'done' : 'bad') : ''}"></i>`).join('');
    round++;
    if (!DEMO) setTimeout(nextRound, 2600);
  }

  function finish() {
    state = 'done';
    shell.runMs = performance.now() - runStart;
    shell.gameOver(score, `${correct} of ${ROUNDS} correct. Best streak ${bestStreak}.`);
  }

  choices.forEach(b => b.addEventListener('click', () => answer(b.dataset.kind)));
  window.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') answer('human');
    if (e.key === 'ArrowRight') answer('ai');
  });
  document.getElementById('btnStart').addEventListener('click', start);
  document.getElementById('btnAgain').addEventListener('click', start);

  /* subtle animated backdrop on the canvas behind the DOM */
  function drawBg(dt) {
    bgT += dt;
    ({ ctx, W, H } = shell.fit());
    const T = GameShell.Theme;
    ctx.fillStyle = T.get('--bg'); ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = T.get('--line'); ctx.lineWidth = 1;
    const s = 36;
    for (let x = 0; x < W; x += s) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += s) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    const g = ctx.createRadialGradient(W / 2, H * .45, 10, W / 2, H * .45, W * .7);
    g.addColorStop(0, T.alpha('--accent', .14 + Math.sin(bgT) * .03)); g.addColorStop(1, 'transparent');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (state === 'question') {
      tLeft -= dt;
      timer.style.transform = `scaleX(${Math.max(0, tLeft / ROUND_TIME)})`;
      if (tLeft <= 0) answer(null);
    } else if (state !== 'reveal') {
      timer.style.transform = 'scaleX(1)';
    }
    drawBg(dt);
    requestAnimationFrame(loop);
  }

  /* demo for screenshots: start and reveal an answer */
  const DEMO = new URLSearchParams(location.search).has('demo');
  if (DEMO) {
    start();
    setTimeout(() => answer(deck[0].kind), 400);
  }
  requestAnimationFrame(loop);
})();
