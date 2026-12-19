/* Shared game shell: stage sizing, overlays, score submit + mini leaderboard.
   Each game calls GameShell.create({ game, ... }) and uses the returned helpers. */
(function (global) {
  const { Theme } = SQ;

  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function fitCanvas(canvas) {
    const r = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = Math.round(r.width), H = Math.round(r.height);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, W, H, dpr };
  }

  function create(opts) {
    const lb = SQ.leaderboard();
    const game = opts.game;
    const stage = document.querySelector('.stage');
    const canvas = stage.querySelector('canvas');
    const overlays = {
      start: document.getElementById('ovStart'),
      over: document.getElementById('ovOver'),
      pause: document.getElementById('ovPause'),
    };
    const hudScore = document.getElementById('hudScore');
    const hudRight = document.getElementById('hudRight');
    const soundBtn = document.getElementById('soundBtn');

    let lastScore = 0;

    function show(which) {
      Object.entries(overlays).forEach(([k, el]) => { if (el) el.hidden = k !== which; });
    }
    function hideAll() { Object.values(overlays).forEach(el => { if (el) el.hidden = true; }); }

    async function renderMini() {
      const body = document.getElementById('miniBody');
      if (!body) return;
      let rows = [], failed = false;
      try { rows = await lb.list(game, { limit: 8 }); } catch (e) { failed = true; }
      body.innerHTML = rows.length ? rows.map((r, i) => `<tr class="${i < 3 ? 'top' : ''}">
        <td class="rank">${String(i + 1).padStart(2, '0')}</td>
        <td>${esc(r.handle)}</td>
        <td class="score">${r.score.toLocaleString()}</td></tr>`).join('')
        : `<tr><td colspan="3" style="color:var(--muted)">${failed ? 'The leaderboard could not load.' : 'No scores yet. Be the first.'}</td></tr>`;
      const best = document.getElementById('yourBest');
      if (best) best.textContent = (await lb.personalBest(game)).toLocaleString();
    }

    function wireSubmit() {
      const form = document.getElementById('nameForm');
      if (!form) return;
      const input = form.querySelector('input');
      const msg = document.getElementById('formMsg');
      input.value = SQ.savedHandle();
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const v = SQ.Handle.validate(input.value);
        if (!v.ok) { msg.textContent = v.error; msg.className = 'formmsg err'; return; }
        const res = await lb.submit({ game, handle: v.handle, score: lastScore, durationMs: shell.runMs });
        if (!res.ok) { msg.textContent = res.error; msg.className = 'formmsg err'; return; }
        msg.textContent = `Saved. ${v.handle} is #${res.rank} on the leaderboard.`;
        msg.className = 'formmsg ok';
        form.querySelector('button').disabled = true;
        renderMini();
      });
    }

    function gameOver(score, detail) {
      lastScore = Math.floor(score);
      const s = document.getElementById('finalScore'); if (s) s.textContent = lastScore.toLocaleString();
      const d = document.getElementById('finalDetail'); if (d && detail) d.textContent = detail;
      const form = document.getElementById('nameForm');
      if (form) { form.querySelector('button').disabled = false; }
      const msg = document.getElementById('formMsg'); if (msg) { msg.textContent = ''; msg.className = 'formmsg'; }
      show('over');
    }

    if (soundBtn) soundBtn.addEventListener('click', () => {
      const on = SQ.Sound.toggle();
      soundBtn.textContent = on ? 'Sound on' : 'Sound off';
      soundBtn.setAttribute('aria-pressed', on);
    });

    const shell = {
      stage, canvas, lb, runMs: 0,
      show, hideAll, gameOver, renderMini,
      setScore(n) { if (hudScore) hudScore.textContent = Number(n).toLocaleString(); },
      setRight(label, n) {
        if (!hudRight) return;
        hudRight.innerHTML = `<small>${esc(label)}</small>${esc(n)}`;
      },
      fit: () => fitCanvas(canvas),
      beep: (...a) => SQ.Sound.beep(...a),
    };
    // Run token from the server when a run starts (one score per run).
    ['btnStart', 'btnAgain'].forEach(id => { const b = document.getElementById(id); if (b) b.addEventListener('click', () => { if (lb.startRun) lb.startRun(game); }); });
    wireSubmit();
    renderMini();
    return shell;
  }

  /** Rounded rect helper */
  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  global.GameShell = { create, fitCanvas, rr, esc, Theme };
})(window);
