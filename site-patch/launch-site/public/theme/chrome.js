/* ==========================================================================
   Shared inner-page chrome: header (logo, back to home, page switcher) and
   footer (the same 9-tile dock as the home page).
   Include in <head>:  <link rel="stylesheet" href="{root}theme/chrome.css">
                       <script src="{root}theme/chrome.js" data-root="{root}" data-page="jobs"></script>
   Page ids: jobs, curve, snn, bubble, canvas, wall, quests, orbital, mind
   ========================================================================== */
(function () {
  var me = document.currentScript;
  var root = me.getAttribute('data-root') || '';
  var page = me.getAttribute('data-page') || '';
  var up = root + '../'; // parent of the site folder (where mind-onchain lives)

  var LOGO = '<svg viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="6" fill="#000" stroke="var(--accent)" stroke-width="1.4"/><ellipse cx="15" cy="15" rx="13.5" ry="4" fill="none" stroke="var(--accent-2)" stroke-width="1" transform="rotate(-18 15 15)"/><path d="M2 15h5M23 15h5" stroke="var(--accent)" stroke-width="1"/></svg>';

  var PAGES = [
    { id: 'jobs',    n: '01', name: 'Jobs',         href: root + 'jobs.html' },
    { id: 'curve',   n: '02', name: 'Curve',        href: root + 'curve.html' },
    { id: 'snn',     n: '03', name: 'SNN',          href: root + 'snn/index.html' },
    { id: 'bubble',  n: '04', name: 'Bubble Watch', href: root + 'bubble/index.html' },
    { id: 'canvas',  n: '05', name: 'Living Canvas',href: root + 'canvas/' },
    { id: 'wall',    n: '06', name: 'The Wall',     href: root + 'wall/index.html' },
    { id: 'quests',  n: '07', name: 'Side Quests',  href: root + 'quests/index.html' },
    { id: 'orbital', n: '08', name: 'Orbital',      href: root + 'orbital/' },
    { id: 'mind',    n: '09', name: 'Onchain Mind', href: root + "mind/index.html" }
  ];
  var TILE = { jobs: 'jobs.png', curve: 'curve.png', snn: 'snn.png', bubble: 'bubble.png', canvas: 'canvas.png', wall: 'wall.png', quests: 'quests.png', orbital: 'orbital.jpg', mind: 'mind.png' };
  var HOME = root + 'index.html';

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function headerHTML() {
    var cur = PAGES.filter(function (p) { return p.id === page; })[0];
    var list = PAGES.map(function (p) {
      return '<a class="sg-sw-item' + (p.id === page ? ' on' : '') + '" href="' + p.href + '"' + (p.id === page ? ' aria-current="page"' : '') + '>' +
        '<i>' + p.n + '</i><span class="sg-sw-thumb"><img src="' + root + 'home/tiles/' + TILE[p.id] + '" alt=""></span><b>' + esc(p.name) + '</b></a>';
    }).join('');
    return '<div class="sg-head-in">' +
      '<a class="sg-logo" href="' + HOME + '" aria-label="The Singularity home">' + LOGO + '<span>THE SINGULARITY</span></a>' +
      '<div class="sg-head-right">' +
        '<a class="sg-back" href="' + HOME + '"><span aria-hidden="true">&larr;</span> <span class="sg-back-t">Back to home</span></a>' +
        '<div class="sg-switch">' +
          '<button class="sg-sw-btn" type="button" aria-expanded="false" aria-controls="sgSwitchPanel">' +
            (cur ? '<i>' + cur.n + '</i>' : '') + '<span>' + (cur ? esc(cur.name) : 'Pages') + '</span><em aria-hidden="true"></em></button>' +
          '<div class="sg-sw-panel" id="sgSwitchPanel" hidden><div class="sg-sw-k">Nine live pages</div><div class="sg-sw-grid">' + list + '</div></div>' +
        '</div>' +
      '</div></div>';
  }

  function footerHTML() {
    var tiles = PAGES.map(function (p) {
      return '<a class="ditem' + (p.id === page ? ' on' : '') + '" href="' + p.href + '"' + (p.id === page ? ' aria-current="page"' : '') + '>' +
        '<span class="thumb"><img src="' + root + 'home/tiles/' + TILE[p.id] + '" alt=""></span>' +
        '<span class="cap"><b>' + esc(p.name) + '</b><i>' + p.n + '</i></span></a>';
    }).join('');
    return '<div class="sg-foot-top"><a class="sg-logo" href="' + HOME + '">' + LOGO + '<span>THE SINGULARITY</span></a>' +
      '<a class="sg-back" href="' + HOME + '"><span aria-hidden="true">&larr;</span> Back to home</a></div>' +
      '<p class="dock-kicker">Nine live pages</p>' +
      '<nav class="dock" aria-label="Pages">' + tiles + '</nav>' +
      '<div class="sg-foot-bottom"><span>singularityonsol.com</span><span>Built with Grok. Not affiliated with or endorsed by xAI.</span><span>&copy; 2026</span></div>';
  }

  function findOldHeader() {
    var b = document.body;
    for (var i = 0; i < b.children.length; i++) {
      var el = b.children[i];
      if (el.matches('header.nav, div.topbar, nav.nav')) return el;
    }
    return null;
  }
  function findOldFooter() {
    var f = document.querySelectorAll('body > footer');
    return f.length ? f[f.length - 1] : null;
  }

  function build() {
    var old = findOldHeader();
    var head = document.createElement('header');
    head.className = 'sg-head';
    head.innerHTML = headerHTML();
    if (old) old.replaceWith(head); else document.body.insertBefore(head, document.body.firstChild);

    var oldF = findOldFooter();
    var foot = document.createElement('footer');
    foot.className = 'sg-foot';
    foot.innerHTML = footerHTML();
    if (oldF) oldF.replaceWith(foot); else document.body.appendChild(foot);

    // switcher behaviour
    var btn = head.querySelector('.sg-sw-btn'), panel = head.querySelector('.sg-sw-panel');
    function setOpen(o) { btn.setAttribute('aria-expanded', o ? 'true' : 'false'); panel.hidden = !o; head.classList.toggle('sw-open', o); }
    btn.addEventListener('click', function (e) { e.stopPropagation(); setOpen(panel.hidden); });
    document.addEventListener('click', function (e) { if (!panel.hidden && !panel.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) { setOpen(false); btn.focus(); } });

    // dock neighbour-lift, same as home
    var items = [].slice.call(foot.querySelectorAll('.ditem'));
    items.forEach(function (it, i) {
      it.addEventListener('mouseenter', function () { items.forEach(function (o, j) { o.classList.toggle('near', Math.abs(i - j) === 1); }); });
      it.addEventListener('mouseleave', function () { items.forEach(function (o) { o.classList.remove('near'); }); });
    });
    // mobile: scroll the dock so the current page tile is visible
    var dock = foot.querySelector('.dock'), on = dock.querySelector('.ditem.on');
    if (on && dock.scrollWidth > dock.clientWidth) {
      var padL = parseFloat(getComputedStyle(dock).paddingLeft) || 0;
      dock.scrollLeft = Math.max(0, on.getBoundingClientRect().left - dock.getBoundingClientRect().left + dock.scrollLeft - dock.clientLeft - 14);
    }

    window.dispatchEvent(new Event('sgchrome'));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
