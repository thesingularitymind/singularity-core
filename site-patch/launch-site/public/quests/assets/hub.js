/* Arcade hub: animated cabinet previews (procedural, theme colors) + leaderboard tabs */
(function () {
  const { Theme } = SQ;
  const lb = SQ.leaderboard();

  /* ---------- personal bests ---------- */
  document.querySelectorAll('[data-best]').forEach(async el => {
    el.textContent = await lb.personalBest(el.dataset.best);
  });

  /* ---------- marquee ---------- */
  const items = ['ESCAPE VELOCITY', 'TURING TEST', 'COMPUTE REFLEX', 'NEURAL SNAKE'];
  const one = items.map(t => `<span><b>&#9654;</b> ${t}</span>`).join('');
  const marq = document.getElementById('marq'); if (marq) marq.innerHTML = one + one + one + one;

  /* ---------- leaderboard ---------- */
  let game = 'escape-velocity', scope = 'all';
  const body = document.getElementById('lbBody');
  async function renderLB() {
    let rows = [], failed = false;
    try { rows = await lb.list(game, { scope, limit: 10 }); } catch (e) { failed = true; }
    body.innerHTML = rows.length ? rows.map((r, i) => `<tr class="${i < 3 ? 'top' : ''}">
      <td class="rank">${String(i + 1).padStart(2, '0')}</td>
      <td><span class="h">${escapeHtml(r.handle)}</span></td>
      <td class="score">${r.score.toLocaleString()}</td></tr>`).join('')
      : `<tr><td colspan="3" style="color:var(--muted)">${failed ? 'The leaderboard could not load. Reload to try again.' : scope === 'daily' ? 'No scores yet today. Be the first.' : 'No scores yet. Be the first on the board.'}</td></tr>`;
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  document.getElementById('lbTabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    game = b.dataset.game;
    document.querySelectorAll('#lbTabs button').forEach(x => x.classList.toggle('on', x === b));
    renderLB();
  });
  document.getElementById('lbScope').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    scope = b.dataset.scope;
    document.querySelectorAll('#lbScope button').forEach(x => x.classList.toggle('on', x === b));
    renderLB();
  });
  renderLB();

  /* ---------- cabinet previews ---------- */
  const previews = [...document.querySelectorAll('canvas[data-preview]')];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function fit(c) {
    const r = c.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
      c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    }
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: r.width, h: r.height };
  }
  function stars(ctx, w, h, t, seed) {
    ctx.fillStyle = Theme.alpha('--text', .5);
    for (let i = 0; i < 40; i++) {
      const x = ((i * 97 + seed * 31) % 100) / 100 * w - (t * (8 + i % 5)) % w;
      const y = ((i * 53 + seed * 17) % 100) / 100 * h;
      ctx.globalAlpha = .25 + (i % 4) * .15;
      ctx.fillRect((x + w) % w, y, i % 7 === 0 ? 2 : 1, i % 7 === 0 ? 2 : 1);
    }
    ctx.globalAlpha = 1;
  }
  const draw = {
    'escape-velocity'(ctx, w, h, t) {
      ctx.fillStyle = Theme.get('--bg'); ctx.fillRect(0, 0, w, h);
      stars(ctx, w, h, t * 20, 1);
      // black hole on the left
      const bx = w * .08, by = h * .55;
      const g = ctx.createRadialGradient(bx, by, 4, bx, by, h * .55);
      g.addColorStop(0, Theme.alpha('--bg', 1)); g.addColorStop(.35, Theme.alpha('--accent', .35)); g.addColorStop(.6, Theme.alpha('--accent-2', .12)); g.addColorStop(1, 'transparent');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(bx, by, h * .55, 0, 7); ctx.fill();
      ctx.fillStyle = Theme.get('--bg'); ctx.beginPath(); ctx.arc(bx, by, h * .13, 0, 7); ctx.fill();
      ctx.strokeStyle = Theme.alpha('--accent-2', .8); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(bx, by, h * .15, 0, 7); ctx.stroke();
      // gates
      const speed = 60, gap = w * .42;
      for (let k = 0; k < 3; k++) {
        const x = w + 80 - ((t * speed + k * gap) % (w + 160));
        const gy = h * (.35 + .25 * Math.sin(k * 2.1 + 1));
        const gs = h * .34;
        ctx.fillStyle = Theme.alpha('--accent', .22); ctx.strokeStyle = Theme.alpha('--accent', .9); ctx.lineWidth = 1.5;
        [[0, gy - gs / 2], [gy + gs / 2, h]].forEach(([a, b]) => {
          ctx.fillRect(x, a, 26, b - a); ctx.strokeRect(x, a, 26, b - a);
        });
      }
      // orb with trail
      const oy = h * .5 + Math.sin(t * 2.2) * h * .14, ox = w * .38;
      for (let i = 6; i > 0; i--) {
        ctx.fillStyle = Theme.alpha('--accent-2', .05 * (7 - i));
        ctx.beginPath(); ctx.arc(ox - i * 9, oy + Math.sin(t * 2.2 - i * .25) * h * .14 - Math.sin(t * 2.2) * h * .14, 9 - i, 0, 7); ctx.fill();
      }
      const og = ctx.createRadialGradient(ox, oy, 1, ox, oy, 26);
      og.addColorStop(0, Theme.get('--accent-2')); og.addColorStop(.4, Theme.get('--accent')); og.addColorStop(1, 'transparent');
      ctx.fillStyle = og; ctx.beginPath(); ctx.arc(ox, oy, 26, 0, 7); ctx.fill();
    },
    'turing-test'(ctx, w, h, t) {
      ctx.fillStyle = Theme.get('--bg'); ctx.fillRect(0, 0, w, h);
      // quote card
      const cw = w * .62, ch = h * .46, cx = (w - cw) / 2, cy = h * .1;
      ctx.fillStyle = Theme.get('--surface'); ctx.strokeStyle = Theme.get('--line-strong'); ctx.lineWidth = 1;
      rr(ctx, cx, cy, cw, ch, 12); ctx.fill(); ctx.stroke();
      ctx.font = `italic ${Math.round(h * .11)}px ${Theme.font('--font-serif')}`;
      ctx.fillStyle = Theme.get('--text'); ctx.textAlign = 'center';
      ctx.fillText('\u201C ? \u201D', w / 2, cy + ch * .62);
      // two buttons that pulse alternately
      const bw = w * .26, bh = h * .2, by = h * .7;
      ['HUMAN', 'AI'].forEach((lab, i) => {
        const x = w / 2 + (i ? 10 : -bw - 10);
        const on = Math.floor(t / 1.4) % 2 === i;
        ctx.fillStyle = on ? Theme.get('--accent') : Theme.get('--surface-2');
        ctx.strokeStyle = Theme.get('--line-strong');
        rr(ctx, x, by, bw, bh, bh / 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = on ? Theme.get('--on-accent') : Theme.get('--muted');
        ctx.font = `${Math.round(h * .065)}px ${Theme.font('--font-mono')}`;
        ctx.fillText(lab, x + bw / 2, by + bh * .64);
      });
    },
    'compute-reflex'(ctx, w, h, t) {
      ctx.fillStyle = Theme.get('--bg'); ctx.fillRect(0, 0, w, h);
      const cols = 7, rows = 4, pad = w * .08;
      const cw = (w - pad * 2) / cols, ch = (h - pad) / rows;
      const step = Math.floor(t / .6);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = pad + c * cw + 4, y = pad / 2 + r * ch + 4;
        const idx = r * cols + c;
        const lit = (idx * 7 + step * 5) % 11 === 0, fault = (idx * 3 + step) % 17 === 0;
        ctx.fillStyle = lit ? Theme.get('--accent') : fault ? Theme.alpha('--down', .8) : Theme.get('--surface-2');
        ctx.strokeStyle = Theme.get('--line');
        if (lit) { ctx.shadowColor = Theme.get('--accent'); ctx.shadowBlur = 18; }
        rr(ctx, x, y, cw - 8, ch - 8, 6); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;
        // chip pins
        ctx.fillStyle = Theme.alpha('--text', .12);
        for (let p = 0; p < 3; p++) { ctx.fillRect(x + 6 + p * ((cw - 16) / 3), y - 3, 3, 3); ctx.fillRect(x + 6 + p * ((cw - 16) / 3), y + ch - 8, 3, 3); }
      }
    },
    'neural-snake'(ctx, w, h, t) {
      ctx.fillStyle = Theme.get('--bg'); ctx.fillRect(0, 0, w, h);
      const n = 16, m = 9, s = Math.min(w / (n + 2), h / (m + 2));
      const ox = (w - n * s) / 2, oy = (h - m * s) / 2;
      ctx.strokeStyle = Theme.get('--line'); ctx.lineWidth = 1;
      for (let i = 0; i <= n; i++) { ctx.beginPath(); ctx.moveTo(ox + i * s, oy); ctx.lineTo(ox + i * s, oy + m * s); ctx.stroke(); }
      for (let j = 0; j <= m; j++) { ctx.beginPath(); ctx.moveTo(ox, oy + j * s); ctx.lineTo(ox + n * s, oy + j * s); ctx.stroke(); }
      // a looping snake path
      const path = [];
      for (let x = 2; x <= 12; x++) path.push([x, 2]);
      for (let y = 3; y <= 6; y++) path.push([12, y]);
      for (let x = 11; x >= 4; x--) path.push([x, 6]);
      for (let y = 5; y >= 4; y--) path.push([4, y]);
      const head = Math.floor(t * 5) % path.length;
      const len = 9;
      for (let i = 0; i < len; i++) {
        const p = path[(head - i + path.length * 2) % path.length];
        const a = 1 - i / len;
        ctx.fillStyle = i === 0 ? Theme.get('--accent-2') : Theme.alpha('--accent', .25 + a * .6);
        if (i === 0) { ctx.shadowColor = Theme.get('--accent'); ctx.shadowBlur = 16; }
        rr(ctx, ox + p[0] * s + 2, oy + p[1] * s + 2, s - 4, s - 4, 4); ctx.fill();
        ctx.shadowBlur = 0;
      }
      // signal
      const sg = [7, 4];
      ctx.fillStyle = Theme.get('--up'); ctx.shadowColor = Theme.get('--up'); ctx.shadowBlur = 14;
      ctx.beginPath(); ctx.arc(ox + (sg[0] + .5) * s, oy + (sg[1] + .5) * s, s * .28 * (1 + .15 * Math.sin(t * 6)), 0, 7); ctx.fill();
      ctx.shadowBlur = 0;
    },
  };
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  const start = performance.now();
  function frame(now) {
    const t = reduce ? 1.2 : (now - start) / 1000;
    previews.forEach(c => { const { ctx, w, h } = fit(c); if (w && h) draw[c.dataset.preview](ctx, w, h, t); });
    if (!reduce) requestAnimationFrame(frame);
  }
  document.fonts.ready.then(() => { Theme.refresh(); requestAnimationFrame(frame); });
})();
