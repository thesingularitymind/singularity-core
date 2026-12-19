/* Side Quests select screen: hover, tilt, and arrow keys pick a cabinet; Enter plays it. */
(function () {
  var g = document.getElementById('games'); if (!g) return;
  var cabs = [].slice.call(g.querySelectorAll('.cab'));
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = window.matchMedia && matchMedia('(hover:hover) and (min-width:641px)').matches;
  var sel = -1;
  function pick(i, focus) { sel = i; g.classList.toggle('picking', i >= 0 && fine); cabs.forEach(function (c, j) { c.classList.toggle('sel', j === i); }); if (focus && cabs[i]) cabs[i].focus({ preventScroll: false }); }
  cabs.forEach(function (c, i) {
    c.addEventListener('pointerenter', function () { if (fine) pick(i); });
    c.addEventListener('focus', function () { pick(i); });
    if (fine && !reduce) c.addEventListener('pointermove', function (e) { var r = c.getBoundingClientRect(); c.style.setProperty('--ry', (((e.clientX - r.left) / r.width - .5) * 16).toFixed(1) + 'deg'); c.style.setProperty('--rx', ((.5 - (e.clientY - r.top) / r.height) * 10).toFixed(1) + 'deg'); });
    c.addEventListener('pointerleave', function () { c.style.setProperty('--ry', '0deg'); c.style.setProperty('--rx', '0deg'); });
  });
  g.addEventListener('pointerleave', function () { if (document.activeElement && g.contains(document.activeElement)) return; pick(-1); });
  g.addEventListener('focusout', function (e) { if (!g.contains(e.relatedTarget)) pick(-1); });
  g.addEventListener('keydown', function (e) {
    var k = e.key, n = cabs.length, i = sel < 0 ? 0 : sel;
    if (k === 'ArrowRight' || k === 'ArrowDown') i = (i + 1) % n; else if (k === 'ArrowLeft' || k === 'ArrowUp') i = (i - 1 + n) % n; else return;
    e.preventDefault(); pick(i, true);
  });
})();
