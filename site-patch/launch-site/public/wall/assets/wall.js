/* The Wall: board layout, pan/zoom, filters, compose drawer, note detail. */
(function () {
  const store = new WallStore.RemoteWallStore('/api/wall');
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const board = $('#board'), world = $('#world'), masonry = $('#masonry');
  let notes = [];
  let filter = 'all', view = 'board';
  const WORLD = { w: 2400, h: 1500 };
  let COLS = 5, CELL_W = 400, CELL_H = 330;
  function computeWorld() {
    const r = board.getBoundingClientRect();
    COLS = r.width < 700 ? 3 : 5;
    CELL_W = 400; CELL_H = 330;
    WORLD.w = COLS * CELL_W;
    WORLD.h = 90 + Math.ceil(notes.length / COLS) * CELL_H + 120;
  }
  const cam = { x: 0, y: 0, z: 1 };

  const TYPE_LABEL = { message: 'Message', link: 'Link', hello: 'Hello' };

  function dateLabel(n) {
    if (n.sample) return 'Sample';
    if (!n.createdAt) return '';
    return new Date(n.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function noteHTML(n, opts = {}) {
    const badges = [];
    if (n.sample) badges.push('<span class="badge sample">Sample</span>');
    if (n.mindRead) badges.push('<span class="badge read">&#9673; Mind read this</span>');
    if (n.mindReply) badges.push('<span class="badge replied">Mind replied</span>');
    const link = n.type === 'link' && n.url
      ? `<a class="nlink" href="${esc(n.url)}" target="_blank" rel="nofollow ugc noopener noreferrer" onclick="event.stopPropagation()">${esc(n.host || n.url)} &#8599;</a>` : '';
    const reply = opts.showReply && n.mindReply ? `<div class="reply"><b>The Mind</b>${esc(n.mindReply)}</div>` : '';
    const tape = (parseInt(n.id.replace(/\D/g, ''), 10) % 3 === 0) ? ' tape' : '';
    return `<article class="note ${n.type} c${n.color || 6}${tape}${opts.cls || ''}" data-id="${esc(n.id)}" style="--rot:${n.rot || 0}deg;${opts.style || ''}" tabindex="0">
      <span class="pin"></span>
      <div class="ntop"><span>${TYPE_LABEL[n.type]}</span><span>${esc(n.id)}</span></div>
      <div class="ntext">${esc(n.text) || (n.type === 'link' ? '' : '')}</div>
      ${link}
      ${reply}
      <div class="nbottom"><span>@${esc(n.handle || 'anon')}</span><span class="badges">${badges.join('')}</span></div>
    </article>`;
  }

  /* ---------- layout: loose grid with jitter ---------- */
  /* ---------- layout: concentric rings around the Mind ---------- */
  let RINGS = [];
  let NW = 250, NH = 250;
  function computeWorld() {
    const r = board.getBoundingClientRect();
    const D = Math.min(r.width, r.height) || 800;
    WORLD.w = D; WORLD.h = D;
    const n = notes.length;
    const hzR = D * 0.145, pad = D * 0.015, limit = D * 0.455;
    // rings allowed to overlap a little, like notes pinned on a real board
    const kR = 0.76, kA = 0.7;
    let best = null;
    for (let rings = (n > 6 ? 2 : 1); rings <= 3; rings++) {
      const counts = [];
      if (rings === 1) counts.push(n);
      else {
        const inner = Math.min(n, Math.max(3, Math.round(n * (rings === 2 ? 0.4 : 0.22))));
        counts.push(inner);
        let left = n - inner;
        for (let j = 1; j < rings; j++) { const t = Math.ceil(left / (rings - j)); counts.push(t); left -= t; }
      }
      const slots = Math.max.apply(null, counts);
      const sRad = (limit - hzR - pad) / (1 + kR * (rings - 1));
      let s = Math.min(sRad, 250);
      for (let it = 0; it < 8; it++) {
        let sa = 1e9;
        for (let j = 0; j < rings; j++) {
          const Ri = hzR + pad + s / 2;
          sa = Math.min(sa, 2 * Math.PI * (Ri + kR * s * j) / (slots * kA));
        }
        s = Math.min(sRad, sa, 250);
      }
      if (!best || s > best.s) best = { s, counts };
    }
    NW = best.s; NH = best.s;
    const Ri = hzR + pad + best.s / 2;
    RINGS = best.counts.filter(c => c > 0).map((c, j) => ({ R: Ri + kR * best.s * j, n: c }));
   
  }

  function layout(list) {
    computeWorld();
    const c = WORLD.w / 2, out = [];
    let i = 0;
    RINGS.forEach((ring, k) => {
      const off = k % 2 ? Math.PI / ring.n : 0;
      for (let j = 0; j < ring.n && i < list.length; j++, i++) {
        const a = -Math.PI / 2 + off + j * 2 * Math.PI / ring.n, n = list[i];
        const seed = (parseInt(n.id.replace(/\D/g, ''), 10) || i) * 9301 + 49297;
        const tilt = ((seed % 100) / 100 - .5) * 10;
        out.push({ n, x: c + Math.cos(a) * ring.R - NW / 2, y: c + Math.sin(a) * ring.R - NH / 2, rot: (tilt).toFixed(1) });
      }
    });
    return out;
  }

  let justAdded = null;

  function renderBoard() {
    computeWorld();
    const placed = layout(notes);
    world.style.width = WORLD.w + 'px'; world.style.height = WORLD.h + 'px';
    world.innerHTML = placed.map((p, i) => noteHTML(p.n, {
      cls: 'drop' + (p.n.id === justAdded ? ' pulse' : ''),
      style: `left:${p.x}px;top:${p.y}px;width:${NW}px;height:${NW}px;--nw:${NW}px;--rot:${p.rot || 0}deg;--d:${Math.min(i * 0.06, 1.2)}s`,
      showReply: true,
    })).join('');
    applyFilter();
  }

  function renderMasonry() {
    masonry.innerHTML = notes.map((n, i) => noteHTML(n, { cls: 'drop', style: `--d:${Math.min(i * 0.05, 1)}s`, showReply: true })).join('');
    applyFilter();
  }

  function matches(n) {
    if (filter === 'all') return true;
    if (filter === 'replied') return !!n.mindReply;
    return n.type === filter;
  }

  function applyFilter() {
    document.querySelectorAll('.note[data-id]').forEach(el => {
      const n = notes.find(x => x.id === el.dataset.id);
      el.classList.toggle('dim', !(n && matches(n)));
    });
  }

  function counts() {
    const c = { all: notes.length, message: 0, link: 0, hello: 0, replied: 0 };
    notes.forEach(n => { c[n.type]++; if (n.mindReply) c.replied++; });
    document.querySelectorAll('[data-cnt]').forEach(el => { el.textContent = c[el.dataset.cnt]; });
    const read = notes.filter(n => n.mindRead).length;
    $('#wallStats').innerHTML = `<b>${c.all}</b> notes pinned, <b>${c.link}</b> of them links. The Mind read <b>${read}</b> and replied to <b>${c.replied}</b>.`;
  }

  function renderReplies() {
    const rs = notes.filter(n => n.mindReply);
    const strip = $('#repliedStrip'); if (strip) strip.hidden = rs.length === 0;
    const rf = document.querySelector('[data-filter="replied"]'); if (rf) rf.hidden = rs.length === 0;
    $('#replyCards').innerHTML = rs.map(n => `<div class="reply-card reveal in">
      ${noteHTML(n)}
      <div class="mind"><div class="k">The Mind replied${n.sample ? ' &middot; sample reply' : ''}</div><p>&ldquo;${esc(n.mindReply)}&rdquo;</p></div>
    </div>`).join('') || '<p style="color:var(--muted)">No replies yet.</p>';
  }

  let loadError = false;
  function renderEmpty() {
    const e = $('#wallEmpty'); if (!e) return;
    const show = loadError || notes.length === 0;
    e.hidden = !show;
    if (loadError) e.innerHTML = '<b>The Wall could not load.</b><span>Check your connection and reload the page.</span>';
    else if (notes.length === 0) e.innerHTML = '<b>The Wall is empty.</b><span>Be the first to leave the Mind a note.</span><button type="button" class="btn btn-primary btn-sm" id="emptyCompose">Pin a note</button>';
    const b = $('#emptyCompose'); if (b) b.addEventListener('click', () => { const o = $('#openCompose'); if (o) o.click(); });
  }

  async function reload() {
    try { notes = await store.list({ status: 'approved' }); loadError = false; }
    catch (e) { notes = []; loadError = true; }
    renderBoard(); renderMasonry(); counts(); renderReplies(); renderEmpty();
  }

  /* ---------- pan / zoom ---------- */
  let rot = 0;
  function applyCam() {
    const r = board.getBoundingClientRect();
    const d = Math.min(r.width, r.height) || 1;
    cam.z = 1;
    world.style.transform = `rotate(${rot}deg) scale(${cam.z})`;
    world.querySelectorAll('.note').forEach(el => { el.style.setProperty('--spin', (-rot) + 'deg'); });
  }
  function fitCam() { rot = 0; applyCam(); }
  function zoomAt() {}

  const pointers = new Map();
  let moved = false, pinchDist = 0;
  board.addEventListener('pointerdown', e => {
    board.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    board.classList.add('dragging');
  });
  board.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
    { const r = board.getBoundingClientRect(); const a0 = Math.atan2(prev.y - (r.top + r.height / 2), prev.x - (r.left + r.width / 2)); const a1 = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); let d = (a1 - a0) * 180 / Math.PI; if (d > 180) d -= 360; if (d < -180) d += 360; rot += d; }
    applyCam();
    $('#boardHint').style.opacity = 0;
  });
  function up(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (!pointers.size) board.classList.remove('dragging');
    if (!moved) {
      const under = document.elementFromPoint(e.clientX, e.clientY) || e.target;
      const el = under.closest('.note[data-id]');
      if (el && !e.target.closest('a')) openNote(el.dataset.id);
    }
  }
  board.addEventListener('pointerup', up);
  board.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); });
  board.addEventListener('wheel', e => {
    if (!e.ctrlKey && Math.abs(e.deltaY) < 1) return;
    e.preventDefault();
    const r = board.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  $('#zoomCtl').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.zoom === 'in') zoomAt(1.25);
    if (b.dataset.zoom === 'out') zoomAt(0.8);
    if (b.dataset.zoom === 'reset') fitCam();
  });
  window.addEventListener('resize', () => { if (view === 'board') applyCam(); });

  /* ---------- filters / view ---------- */
  $('#filters').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    filter = b.dataset.filter;
    document.querySelectorAll('#filters button').forEach(x => x.classList.toggle('on', x === b));
    applyFilter();
  });
  function setView(v) {
    view = v;
    document.querySelectorAll('#viewToggle button').forEach(x => x.classList.toggle('on', x.dataset.view === v));
    board.hidden = v !== 'board';
    masonry.hidden = v !== 'grid';
    $('#zoomCtl').style.display = v === 'board' ? '' : 'none';
  }
  $('#viewToggle').addEventListener('click', e => {
    const b = e.target.closest('button'); if (b) setView(b.dataset.view);
  });
  masonry.addEventListener('click', e => {
    const el = e.target.closest('.note[data-id]');
    if (el && !e.target.closest('a')) openNote(el.dataset.id);
  });
  $('#replyCards').addEventListener('click', e => {
    const el = e.target.closest('.note[data-id]');
    if (el && !e.target.closest('a')) openNote(el.dataset.id);
  });

  /* ---------- note detail ---------- */
  const modal = $('#noteModal');
  function openNote(id) {
    const n = notes.find(x => x.id === id); if (!n) return;
    const link = n.url ? `<div>Link: <a href="${esc(n.url)}" target="_blank" rel="nofollow ugc noopener noreferrer"><b>${esc(n.host)}</b> &#8599;</a></div>` : '';
    const read = n.mindRead ? `<div><span class="chip chip-accent">&#9673; Mind read this</span> ${n.mindRead.url ? `<a href="${esc(n.mindRead.url)}"><b>${esc(n.mindRead.title)}</b></a>` : esc(n.mindRead.title)}</div>` : '';
    const reply = n.mindReply ? `<div class="mind-reply"><div class="k">The Mind replied${n.sample ? ' &middot; sample reply' : ''}</div><p>&ldquo;${esc(n.mindReply)}&rdquo;</p></div>` : '';
    modal.querySelector('.modal').innerHTML = `
      <div>${noteHTML(n)}</div>
      <div>
        <h3>${TYPE_LABEL[n.type]} ${esc(n.id)}</h3>
        <div class="meta">
          <div>From <b>@${esc(n.handle || 'anon')}</b>${n.sample ? ' <span class="chip chip-sample">Sample note</span>' : ''}</div>
          <div>Posted <b>${n.createdAt ? new Date(n.createdAt).toLocaleString() : 'sample'}</b></div>
          ${link}${read}
        </div>
        ${reply}
        <div class="row">
          <button class="btn btn-ghost btn-sm" data-report="${esc(n.id)}">Report</button>
          <button class="btn btn-ghost btn-sm" data-close>Close</button>
        </div>
      </div>`;
    modal.hidden = false;
  }
  modal.addEventListener('click', async e => {
    if (e.target === modal || e.target.closest('[data-close]')) modal.hidden = true;
    const rep = e.target.closest('[data-report]');
    if (rep) { await store.report(rep.dataset.report); toast('Reported. It goes to the review queue.'); modal.hidden = true; }
  });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') { modal.hidden = true; closeDrawer(); } });

  /* ---------- compose ---------- */
  const drawer = $('#drawer'), backdrop = $('#drawerBackdrop'), form = $('#composeForm');
  let type = 'message';
  function openDrawer() { drawer.classList.add('open'); drawer.setAttribute('aria-hidden', 'false'); backdrop.hidden = false; setTimeout(() => form.handle.focus(), 300); }
  function closeDrawer() { drawer.classList.remove('open'); drawer.setAttribute('aria-hidden', 'true'); backdrop.hidden = true; }
  $('#openCompose').addEventListener('click', openDrawer);
  $('#closeCompose').addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);

  const maxFor = t => t === 'hello' ? WallMod.LIMITS.hello : t === 'link' ? WallMod.LIMITS.linkText : WallMod.LIMITS.message;
  $('#typePick').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    type = b.dataset.type;
    document.querySelectorAll('#typePick button').forEach(x => x.classList.toggle('on', x === b));
    $('#urlFld').hidden = type !== 'link';
    $('#textLabel').textContent = type === 'hello' ? 'Your hello' : type === 'link' ? 'Why share it (optional)' : 'Your message';
    form.text.maxLength = maxFor(type);
    updatePreview();
  });
  function updatePreview() {
    const text = form.text.value;
    const max = maxFor(type);
    $('#charCount').textContent = `${text.length} / ${max}`;
    const u = type === 'link' ? WallMod.sanitizeUrl(form.url.value) : null;
    $('#notePreview').outerHTML = noteHTML({
      id: 'W-NEW', type, text: text || (type === 'hello' ? 'Hello, Mind.' : 'Your note goes here'),
      handle: WallMod.validateHandle(form.handle.value).handle || 'anon', color: 2, rot: -2,
      url: u && u.ok ? u.url : null, host: u && u.ok ? u.host : (type === 'link' ? 'your-link' : null),
    }, {}).replace('class="note ', 'id="notePreview" class="note preview ');
  }
  form.addEventListener('input', updatePreview);

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#composeMsg');
    const res = await store.submit({ type, text: form.text.value, url: form.url.value, handle: form.handle.value });
    if (!res.ok) { msg.textContent = res.errors.join(' '); msg.className = 'formmsg err'; return; }
    form.reset(); updatePreview();
    if (res.route === 'pending') {
      msg.textContent = `Thanks. Note ${res.note.id} is in the review queue and appears once approved.`;
      msg.className = 'formmsg ok';
      setTimeout(closeDrawer, 2200);
    } else {
      justAdded = res.note.id;
      closeDrawer();
      await reload();
      toast(`Note ${res.note.id} is on the Wall.`);
      focusNote(res.note.id);
    }
  });

  function focusNote(id) {
    if (view !== 'board') return;
    const el = world.querySelector(`.note[data-id="${id}"]`); if (!el) return;
    const c = WORLD.w / 2, nx = el.offsetLeft + 125 - c, ny = el.offsetTop + 110 - c;
    const ang = Math.atan2(ny, nx) * 180 / Math.PI;
    rot = -90 - ang; while (rot > 180) rot -= 360; while (rot < -180) rot += 360;
    applyCam();
  }

  let toastT;
  function toast(t) {
    const el = $('#toast'); el.textContent = t; el.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 3200);
  }

  // chrome: mobile menu (shell.js is arcade-only; do it here)
  const btn = document.querySelector('.menubtn'), links = document.querySelector('.navlinks');
  if (btn && links) btn.addEventListener('click', () => links.classList.toggle('open'));

  reload().then(() => {
    fitCam(); updatePreview();
    const q = new URLSearchParams(location.search);
    if (q.get('view') === 'grid') setView('grid');
    if (q.has('compose')) openDrawer();
    if (q.get('filter')) { const b = document.querySelector(`#filters button[data-filter="${q.get('filter')}"]`); if (b) b.click(); }
  });
})();
