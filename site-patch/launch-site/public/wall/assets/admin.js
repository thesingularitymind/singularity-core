/* Local moderation queue demo. Production: admin-only route, server-side auth. */
(function () {
  const store = new WallStore.LocalWallStore();
  const queue = document.getElementById('queue');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let status = 'pending';
  const TYPE = { message: 'Message', link: 'Link', hello: 'Hello' };

  function noteHTML(n) {
    const link = n.type === 'link' && n.url ? `<a class="nlink" href="${esc(n.url)}" target="_blank" rel="nofollow ugc noopener noreferrer">${esc(n.host)} &#8599;</a>` : '';
    return `<article class="note ${n.type} c${n.color || 6}" style="--rot:${n.rot || 0}deg"><span class="pin"></span>
      <div class="ntop"><span>${TYPE[n.type]}</span><span>${esc(n.id)}</span></div>
      <div class="ntext">${esc(n.text)}</div>${link}
      <div class="nbottom"><span>@${esc(n.handle || 'anon')}</span><span class="badges">${n.sample ? '<span class="badge sample">Sample</span>' : ''}</span></div></article>`;
  }

  async function render() {
    const all = await store.list();
    const count = s => all.filter(n => n.status === s).length;
    document.getElementById('cntPending').textContent = count('pending');
    document.getElementById('cntApproved').textContent = count('approved');
    document.getElementById('cntHidden').textContent = count('hidden');
    document.getElementById('cntReported').textContent = all.filter(n => n.reports > 0).length;
    const rows = status === 'reported' ? all.filter(n => n.reports > 0) : all.filter(n => n.status === status);
    if (!rows.length) { queue.innerHTML = '<div class="q-empty">Nothing here.</div>'; return; }
    queue.innerHTML = rows.map(n => {
      const flags = (n.flags || []).map(f => `<span class="flag">${esc(f)}</span>`).join('') + (n.reports ? `<span class="flag">${n.reports} report${n.reports > 1 ? 's' : ''}</span>` : '');
      const linkCheck = n.url ? `<div>Link check: <b>${esc(n.host)}</b> ${WallMod.LINK_ALLOWLIST.some(d => n.host === d || n.host.endsWith('.' + d)) ? '(allowlisted)' : '(not on allowlist, review)'}</div>` : '';
      const actions = [];
      if (n.status !== 'approved') actions.push(`<button class="btn btn-sm btn-approve" data-act="approved" data-id="${esc(n.id)}">Approve</button>`);
      if (n.status !== 'hidden') actions.push(`<button class="btn btn-sm btn-hide" data-act="hidden" data-id="${esc(n.id)}">Hide</button>`);
      if (n.status === 'approved') actions.push(`<button class="btn btn-sm btn-ghost" data-read="${esc(n.id)}">${n.mindRead ? 'Unmark Mind read' : 'Mark Mind read'}</button>`);
      return `<div class="q-item">
        <div>${noteHTML(n)}</div>
        <div class="q-meta">
          <h3>${TYPE[n.type]} ${esc(n.id)} ${n.sample ? '<span class="chip chip-sample">Sample</span>' : ''}</h3>
          <div>From <b>@${esc(n.handle || 'anon')}</b> &middot; Status <b>${esc(n.status)}</b></div>
          <div>Submitted <b>${n.createdAt ? new Date(n.createdAt).toLocaleString() : 'sample'}</b></div>
          ${linkCheck}
          <div class="flags">${flags || '<span style="color:var(--faint)">No flags</span>'}</div>
        </div>
        <div class="q-actions">${actions.join('')}</div>
      </div>`;
    }).join('');
  }

  document.getElementById('adminTabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    status = b.dataset.status;
    document.querySelectorAll('#adminTabs button').forEach(x => x.classList.toggle('on', x === b));
    render();
  });
  queue.addEventListener('click', async e => {
    const a = e.target.closest('[data-act]');
    if (a) { await store.setStatus(a.dataset.id, a.dataset.act); render(); }
    const r = e.target.closest('[data-read]');
    if (r) {
      const n = (await store.list()).find(x => x.id === r.dataset.read);
      await store.setMindRead(n.id, n.mindRead ? null : { title: 'Marked read by the Mind', url: null });
      render();
    }
  });
  const btn = document.querySelector('.menubtn'), links = document.querySelector('.navlinks');
  if (btn && links) btn.addEventListener('click', () => links.classList.toggle('open'));
  render();
})();
