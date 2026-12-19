/* The Wall: hero note parallax, blank note opens compose, flashlight on the board. */
(function () {
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hover = window.matchMedia && matchMedia('(hover:hover)').matches;
  var blank = document.getElementById('heroCompose'), open = document.getElementById('openCompose');
  if (blank && open) blank.addEventListener('click', function () { open.click(); });
  var notes = document.querySelectorAll('.hn'), head = document.querySelector('.wall-head');
  if (!reduce && hover && head) head.addEventListener('pointermove', function (e) {
    var r = head.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
    notes.forEach(function (n, i) { var d = [18, 30, 12][i] || 16; n.style.setProperty('--px', (x * d).toFixed(1) + 'px'); n.style.setProperty('--py', (y * d).toFixed(1) + 'px'); });
  });
  var board = document.getElementById('board');
  if (board && hover) board.addEventListener('pointermove', function (e) { var r = board.getBoundingClientRect(); board.style.setProperty('--fx', (e.clientX - r.left) + 'px'); board.style.setProperty('--fy', (e.clientY - r.top) + 'px'); });
  // stagger the breathing so notes do not move in sync
  function stagger() { document.querySelectorAll('.world .note').forEach(function (n, i) { n.style.setProperty('--i', i % 7); }); }
  var w = document.getElementById('world'); if (w) { new MutationObserver(stagger).observe(w, { childList: true }); stagger(); }
})();
