/* The Wall v2 extras: count in the event horizon. */
(function () {
  const w = document.getElementById('world'), hz = document.getElementById('hzCount');
  if (!w || !hz) return;
  const upd = () => { const n = w.querySelectorAll('.note').length; hz.textContent = n + (n === 1 ? ' note' : ' notes') + ' around it'; };
  new MutationObserver(upd).observe(w, { childList: true }); upd();
  // easy spin from the keyboard
  const board = document.getElementById('board');
  board.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); /* handled by drag only */ }
  });
})();
