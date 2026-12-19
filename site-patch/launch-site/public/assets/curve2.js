/* The Singularity Curve: pinned scroll ride. Vanilla JS, no dependencies. */
(function(){
  "use strict";
  var D = window.CURVE_DATA; if (!D) return;
  var $ = function(s, r){ return (r||document).querySelector(s); };
  var $$ = function(s, r){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); };
  var NS = "http://www.w3.org/2000/svg";
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var CAT_VAR = {origins:"--cat-6", milestones:"--cat-7", models:"--cat-1", math:"--cat-2", science:"--cat-3", robotics:"--cat-4", flying:"--cat-5", autonomy:"--up", compute:"--warn", agents:"--cat-5", onchain:"--cat-2"};
  var catLabel = {}; D.categories.forEach(function(c){ catLabel[c.id] = c.label; });
  function catColor(id){ return "var(" + (CAT_VAR[id] || "--accent") + ")"; }
  var MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  function fracYear(s){ var p = s.split("-").map(Number), y = p[0], m = p[1] || 7, d = p[2] || 15; var a = Date.UTC(y,0,1), b = Date.UTC(y+1,0,1); return y + (Date.UTC(y,m-1,d) - a) / (b - a); }
  function fmtDate(s){ var p = s.split("-"); if (p.length === 1) return p[0]; if (p.length === 2) return MONTHS[+p[1]-1] + " " + p[0]; return MONTHS[+p[1]-1] + " " + (+p[2]) + ", " + p[0]; }
  function fmtShort(s){ var p = s.split("-"); if (p.length === 1) return ""; if (p.length === 2) return MONTHS[+p[1]-1]; return MONTHS[+p[1]-1] + " " + (+p[2]); }
  function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function sv(tag, attrs, parent){ var e = document.createElementNS(NS, tag); for (var k in (attrs||{})) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
  function clamp(v, a, b){ return v < a ? a : v > b ? b : v; }
  function pad(n){ return (n < 10 ? "0" : "") + n; }

  var events = D.events.map(function(e){ var o = Object.assign({}, e); o.fy = fracYear(e.date); o.cat = e.category; o.year = e.date.slice(0,4); return o; });
  events.sort(function(a,b){ return a.fy - b.fy; });
  events.forEach(function(e, i){ e.i = i; });
  var N = events.length;
  var mindCount = events.filter(function(e){ return e.mind; }).length;
  $("#nEvents").textContent = N;
  $("#nYears").textContent = Math.floor(events[N-1].fy) - Math.floor(events[0].fy);
  $("#hudTot").textContent = pad(N);
  $("#mindNote").textContent = mindCount + " of them come from the Mind timeline, marked with a dot.";

  // header height for sticky math
  function setHH(){ var h = $(".sg-head"); var v = h ? h.offsetHeight : 58; document.documentElement.style.setProperty("--hh", v + "px"); return v; }
  var HH = setHH(); window.addEventListener("sgchrome", function(){ HH = setHH(); layout(); });

  var journey = $("#journey"), stage = $("#stage"), world = $("#world"), svg = $("#curveSvg"), cardsEl = $("#cards");
  var bigYear = $("#bigYear"), intro = $("#intro"), d1 = $(".dust.d1"), d2 = $(".dust.d2");
  var W, H, mobile, SLOT, PAD_L, worldW, TOP, BOT, INTRO, TRAVEL, OUTRO, pts = [], segs = [];
  var clipDrawn, clipHot, headG, nodes = [], cards = [], metrG;
  var hidden = {};

  function gOf(t){ var a = 0.12; return (1 / (a + 1 - t) - 1 / (a + 1)) / (1 / a - 1 / (a + 1)); } // hyperbolic: it blows up at the end
  function yAt(t){ return BOT - (BOT - TOP) * gOf(t); }
  function bez(s, t){ var u = 1 - t; return {
    x: u*u*u*s[0].x + 3*u*u*t*s[1].x + 3*u*t*t*s[2].x + t*t*t*s[3].x,
    y: u*u*u*s[0].y + 3*u*u*t*s[1].y + 3*u*t*t*s[2].y + t*t*t*s[3].y }; }
  function xOfFy(fy){
    if (fy <= events[0].fy) return pts[0].x - (events[0].fy - fy) * 4;
    for (var i = 1; i < N; i++) if (events[i].fy >= fy) { var a = events[i-1], b = events[i]; var t = (fy - a.fy) / Math.max(1e-6, b.fy - a.fy); return pts[i-1].x + t * (pts[i].x - pts[i-1].x); }
    return pts[N-1].x + (fy - events[N-1].fy) * SLOT * 4;
  }

  function layout(){
    W = stage.clientWidth; H = stage.clientHeight; mobile = W < 720;
    SLOT = mobile ? 158 : 236;
    PAD_L = W * (mobile ? 0.5 : 0.42);
    worldW = PAD_L + SLOT * (N - 1) + W;
    TOP = H * (mobile ? 0.30 : 0.24); BOT = H - (mobile ? 128 : 136);
    INTRO = H * 0.85; TRAVEL = (N - 1) * (mobile ? 64 : 84); OUTRO = H * 0.45;
    journey.style.height = (INTRO + TRAVEL + OUTRO + H) + "px";
    world.style.width = worldW + "px";
    pts = events.map(function(e, i){ return { x: PAD_L + i * SLOT, y: yAt(i / (N - 1)) }; });
    segs = [];
    var d = "M" + (pts[0].x - W) + " " + (BOT + 6) + " C" + (pts[0].x - W*0.4) + " " + (BOT + 4) + " " + (pts[0].x - 80) + " " + pts[0].y + " " + pts[0].x + " " + pts[0].y;
    for (var i = 0; i < N - 1; i++){
      var p0 = pts[i-1] || pts[i], p1 = pts[i], p2 = pts[i+1], p3 = pts[i+2] || {x: p2.x + SLOT, y: p2.y - (p1.y - p2.y) * 1.3};
      var c1 = {x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6}, c2 = {x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6};
      segs.push([p1, c1, c2, p2]);
      d += " C" + c1.x + " " + c1.y + " " + c2.x + " " + c2.y + " " + p2.x + " " + p2.y;
    }
    var L = pts[N-1];
    svg.setAttribute("width", worldW); svg.setAttribute("height", H); svg.setAttribute("viewBox", "0 0 " + worldW + " " + H);
    svg.innerHTML = "";
    var defs = sv("defs", {}, svg);
    defs.innerHTML = '<linearGradient id="cvStroke" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#A8340A"/><stop offset=".55" stop-color="#FF8A2B"/><stop offset="1" stop-color="#FFE2B8"/></linearGradient>' +
      '<linearGradient id="cvArea" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="rgba(255,138,43,.16)"/><stop offset=".45" stop-color="rgba(255,138,43,.03)"/><stop offset="1" stop-color="rgba(255,138,43,0)"/></linearGradient>' +
      '<radialGradient id="cvHalo"><stop offset="0" stop-color="rgba(255,246,227,.95)"/><stop offset=".25" stop-color="rgba(255,154,61,.55)"/><stop offset="1" stop-color="rgba(255,138,43,0)"/></radialGradient>' +
      '<clipPath id="cvDrawn"><rect x="0" y="-50" height="' + (H + 100) + '" width="0"/></clipPath>' +
      '<clipPath id="cvHot"><rect x="0" y="-50" height="' + (H + 100) + '" width="0"/></clipPath>';
    clipDrawn = defs.querySelector("#cvDrawn rect"); clipHot = defs.querySelector("#cvHot rect");
    // axis: years where the year changes, skipping crowded labels
    var ax = sv("g", {"class": "axis"}, svg), lastX = -1e9, prevY = "";
    events.forEach(function(e, i){ if (e.year !== prevY){ prevY = e.year; if (pts[i].x - lastX > (mobile ? 56 : 70)){ lastX = pts[i].x; sv("line", {x1: pts[i].x, x2: pts[i].x, y1: BOT + 22, y2: BOT + 32}, ax); var t = sv("text", {x: pts[i].x, y: BOT + 48, "text-anchor": "middle"}, ax); t.textContent = e.year; } } });
    sv("path", {d: d, "class": "ghost"}, svg);
    sv("path", {d: "M" + L.x + " " + L.y + " C" + (L.x + SLOT*0.5) + " " + (L.y - 60) + " " + (L.x + SLOT*0.9) + " " + (-H*0.2) + " " + (L.x + SLOT) + " " + (-H*0.6), "class": "future"}, svg);
    var g = sv("g", {"clip-path": "url(#cvDrawn)"}, svg);
    sv("path", {d: d, "class": "drawn-glow"}, g);
    sv("path", {d: d, "class": "drawn"}, g);
    var hg = sv("g", {"clip-path": "url(#cvHot)"}, svg); sv("path", {d: d, "class": "hotglow"}, hg); sv("path", {d: d, "class": "hotseg"}, hg);
    // METR overlay
    metrG = sv("g", {"class": "metr-g", "clip-path": "url(#cvDrawn)"}, svg);
    if (D.metr && D.metr.frontier && D.metr.frontier.length){
      var F = D.metr.frontier, lo = Math.log10(F[0].value), hi = Math.log10(F[0].value);
      F.forEach(function(f){ var v = Math.log10(f.value); lo = Math.min(lo, v); hi = Math.max(hi, v); });
      var md = "", mp = F.map(function(f){ return { x: xOfFy(fracYear(f.date)), y: (BOT - 30) - (Math.log10(f.value) - lo) / (hi - lo) * (BOT - 30 - TOP * 0.55), f: f }; });
      mp.forEach(function(p, i){ md += (i ? " L" : "M") + p.x + " " + p.y; });
      sv("path", {d: md, "class": "metr"}, metrG);
      mp.forEach(function(p){ var c = sv("circle", {cx: p.x, cy: p.y, r: 3, "class": "metr-dot"}, metrG); var t = sv("title", {}, c); t.textContent = p.f.model + ": " + (p.f.value < 1 ? (p.f.value * 60).toFixed(0) + " sec" : p.f.value < 120 ? p.f.value.toFixed(0) + " min" : (p.f.value / 60).toFixed(1) + " hr"); });
    }
    nodes = events.map(function(e, i){ var c = sv("circle", {cx: pts[i].x, cy: pts[i].y, r: 4.5, "class": "node", style: "--c:" + catColor(e.cat)}, svg); return c; });
    headG = sv("g", {}, svg);
    sv("circle", {r: 34, "class": "head-halo"}, headG); sv("circle", {r: 9, "class": "head-ring"}, headG); sv("circle", {r: 5, "class": "head-core"}, headG);
    buildCards();
    applyHidden();
    lastIdx = -1; lastF = -1; target = readScroll(); if (reduce) cur = target; render(true);
  }

  function buildCards(){
    cardsEl.innerHTML = "";
    var topLim = mobile ? 78 : 82, botLim = BOT + 14, need = mobile ? 118 : 150;
    cards = events.map(function(e, i){
      var p = pts[i], up = p.y - topLim, dn = botLim - p.y, side;
      if (up >= need && dn >= need) side = i % 2 ? "down" : "up"; else side = up > dn ? "up" : "down";
      var lead = (mobile ? 22 : 30) + (i % 3) * (mobile ? 12 : 18);
      var b = document.createElement("button");
      b.type = "button"; b.className = "card " + side; b.dataset.i = i; b.dataset.cat = e.cat;
      b.style.cssText = "--c:" + catColor(e.cat) + ";--lead:" + lead + "px;left:" + p.x + "px;" + (side === "up" ? "bottom:" + (H - p.y + lead) + "px" : "top:" + (p.y + lead) + "px");
      b.innerHTML = '<span class="c-meta"><span>' + esc(fmtDate(e.date)) + '</span><i>' + esc(catLabel[e.cat] || e.cat) + '</i></span><span class="c-title">' + esc(e.title) + '</span><span class="c-text">' + esc(e.text) + '</span>' + (e.mind ? '<span class="c-mind" title="From the Mind timeline"></span>' : "");
      b.setAttribute("aria-label", fmtDate(e.date) + ": " + e.title);
      b.addEventListener("click", function(){ openDetail(i); goTo(i, true); });
      if (!reduce && matchMedia("(hover:hover)").matches){
        b.addEventListener("pointermove", function(ev){ var r = b.getBoundingClientRect(); var px = (ev.clientX - r.left) / r.width - .5, py = (ev.clientY - r.top) / r.height - .5; b.style.setProperty("--ry", (px * 14).toFixed(1) + "deg"); b.style.setProperty("--rx", (-py * 14).toFixed(1) + "deg"); });
        b.addEventListener("pointerleave", function(){ b.style.setProperty("--ry", "0deg"); b.style.setProperty("--rx", "0deg"); });
      }
      cardsEl.appendChild(b); return b;
    });
  }

  // ---------- scroll state ----------
  var target = 0, cur = 0, lastIdx = -1, lastF = -1, lastYear = "", phase = {pi: 0, po: 0};
  function journeyTop(){ return journey.getBoundingClientRect().top + window.scrollY; }
  function readScroll(){
    var s = window.scrollY + HH - journeyTop();
    phase.pi = clamp(s / INTRO, 0, 1);
    phase.po = clamp((s - INTRO - TRAVEL) / OUTRO, 0, 1);
    var r = clamp((s - INTRO) / TRAVEL, 0, 1) * (N - 1), i = Math.floor(r), t = r - i;
    if (i >= N - 1) return N - 1;
    t = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; // dwell at each event
    return i + t;
  }
  function scrollForF(f){ return journeyTop() - HH + INTRO + (f / (N - 1)) * TRAVEL; }
  function goTo(i, smooth){ window.scrollTo({top: scrollForF(i) + 1, behavior: smooth && !reduce ? "smooth" : "instant"}); }

  var sThumb = $("#sThumb"), sFill = $("#sFill"), sYear = $("#sYear"), hudIdx = $("#hudIdx"), hudCat = $("#hudCat"), hudTl = $("#hudTl");
  function headAt(f){ var i = Math.min(Math.floor(f), N - 2), t = f - i; if (f >= N - 1) return pts[N-1]; return bez(segs[i], t); }

  function render(force){
    var f = cur;
    if (!force && Math.abs(f - lastF) < 0.0004 && !phaseDirty) return;
    phaseDirty = false; lastF = f;
    var h = headAt(f), camX = h.x - PAD_L;
    world.style.transform = "translate3d(" + (-camX).toFixed(1) + "px,0,0)";
    clipDrawn.setAttribute("width", Math.max(0, h.x));
    clipHot.setAttribute("x", h.x - (mobile ? 140 : 240)); clipHot.setAttribute("width", mobile ? 140 : 240);
    headG.setAttribute("transform", "translate(" + h.x.toFixed(1) + "," + h.y.toFixed(1) + ")");
    d1.style.transform = "translate3d(" + (-(camX * 0.12) % 300).toFixed(1) + "px," + ((h.y - BOT) * 0.05).toFixed(1) + "px,0)";
    d2.style.transform = "translate3d(" + (-(camX * 0.3) % 560).toFixed(1) + "px," + ((h.y - BOT) * 0.12).toFixed(1) + "px,0)";
    bigYear.style.transform = "translate(" + (-50 - (f % 1) * 3).toFixed(2) + "%,-56%)";
    // intro
    var pi = phase.pi;
    intro.style.opacity = (1 - pi * 1.5).toFixed(3);
    intro.style.transform = "translate3d(0," + (-pi * 90).toFixed(1) + "px,0)";
    intro.style.visibility = pi >= .7 ? "hidden" : "visible";
    stage.classList.toggle("pre", pi < .55);
    stage.classList.toggle("at-end", phase.po > .25);
    // index state
    var idx = Math.round(f);
    var pct = (f / (N - 1)) * 100;
    sThumb.style.left = pct + "%"; sFill.style.width = pct + "%"; if (sClipR) sClipR.setAttribute("width", pct * 10);
    if (idx !== lastIdx){
      lastIdx = idx; var e = events[idx];
      cards.forEach(function(c, i){ c.classList.toggle("seen", i <= idx + 0.0001 || reduce); c.classList.toggle("cur", i === idx); });
      nodes.forEach(function(n, i){ n.classList.toggle("past", i <= idx); n.classList.toggle("cur", i === idx); n.setAttribute("r", i === idx ? 7 : 4.5); });
      $$(".s-ticks i").forEach(function(t, i){ t.classList.toggle("cur", i === idx); });
      hudIdx.textContent = pad(idx + 1); hudCat.textContent = catLabel[e.cat] || e.cat; hudTl.style.setProperty("--c", catColor(e.cat));
      sYear.textContent = e.year; sThumb.setAttribute("aria-valuenow", idx + 1); sThumb.setAttribute("aria-valuetext", fmtDate(e.date) + ", " + e.title);
      if (e.year !== lastYear){ lastYear = e.year; bigYear.textContent = e.year; if (!reduce){ bigYear.classList.remove("tick"); void bigYear.offsetWidth; bigYear.classList.add("tick"); } }
    }
  }
  var phaseDirty = true;
  function loop(){
    var opi = phase.pi, opo = phase.po;
    target = readScroll(); if (opi !== phase.pi || opo !== phase.po) phaseDirty = true;
    if (reduce) cur = target; else { cur += (target - cur) * 0.14; if (Math.abs(target - cur) < 0.0005) cur = target; }
    render(false);
    requestAnimationFrame(loop);
  }

  // cursor light
  stage.addEventListener("pointermove", function(ev){ var r = stage.getBoundingClientRect(); stage.style.setProperty("--mx", (ev.clientX - r.left) + "px"); stage.style.setProperty("--my", (ev.clientY - r.top) + "px"); });

  // ---------- scrubber ----------
  var sTrack = $("#sTrack"), sTicks = $("#sTicks"), sYears = $("#sYears"), sTip = $("#sTip");
  sTicks.innerHTML = events.map(function(e, i){ return '<i data-i="' + i + '" data-cat="' + e.cat + '" style="left:' + (i / (N - 1) * 100) + '%;--c:' + catColor(e.cat) + '"></i>'; }).join("");
  (function(){ var seen = {}, lastPct = -100, out = ""; events.forEach(function(e, i){ var y = e.year, p = i / (N - 1) * 100; if (!seen[y] && p - lastPct > 7){ seen[y] = 1; lastPct = p; out += '<span style="left:' + p + '%">' + y + '</span>'; } else seen[y] = 1; }); sYears.innerHTML = out; })();
  sThumb.setAttribute("aria-valuemax", N);
  (function(){ var d = ""; for (var j = 0; j <= 100; j++){ var t = j / 100, y = 100 - 100 * gOf(t); d += (j ? " L" : "M") + (t * 1000).toFixed(1) + " " + y.toFixed(1); }
    var m = document.createElement("div"); m.className = "s-curve"; m.setAttribute("aria-hidden", "true");
    m.innerHTML = '<svg viewBox="0 0 1000 100" preserveAspectRatio="none"><defs><clipPath id="sClip"><rect id="sClipR" x="0" y="-10" width="0" height="120"/></clipPath></defs><path d="' + d + ' L1000 100 L0 100 Z" class="sc-area" clip-path="url(#sClip)"/><path d="' + d + '" class="sc-ghost"/><path d="' + d + '" class="sc-line" clip-path="url(#sClip)"/></svg>';
    sTrack.insertBefore(m, sTrack.firstChild); })();
  var sClipR = document.getElementById("sClipR");
  function fracFromX(x){ var r = sTrack.getBoundingClientRect(); return clamp((x - r.left) / r.width, 0, 1); }
  var dragging = false;
  sTrack.addEventListener("pointerdown", function(ev){ dragging = true; stage.classList.add("dragging"); sTrack.setPointerCapture(ev.pointerId); window.scrollTo({top: scrollForF(fracFromX(ev.clientX) * (N - 1)), behavior: "instant"}); ev.preventDefault(); });
  sTrack.addEventListener("pointermove", function(ev){
    var fr = fracFromX(ev.clientX), i = Math.round(fr * (N - 1)), e = events[i];
    if (dragging) window.scrollTo({top: scrollForF(fr * (N - 1)), behavior: "instant"});
    if (ev.pointerType === "mouse" || dragging){ sTip.hidden = false; sTip.style.left = (i / (N - 1) * 100) + "%"; sTip.innerHTML = "<b>" + esc(fmtDate(e.date)) + "</b>" + esc(e.title); }
  });
  function endDrag(){ if (!dragging) return; dragging = false; stage.classList.remove("dragging"); goTo(Math.round(cur), true); }
  sTrack.addEventListener("pointerup", endDrag); sTrack.addEventListener("pointercancel", endDrag);
  sTrack.addEventListener("pointerleave", function(){ if (!dragging) sTip.hidden = true; });
  sThumb.addEventListener("keydown", function(ev){
    var i = Math.round(cur), k = ev.key;
    if (k === "ArrowRight" || k === "ArrowUp") i++; else if (k === "ArrowLeft" || k === "ArrowDown") i--; else if (k === "Home") i = 0; else if (k === "End") i = N - 1; else if (k === "Enter" || k === " "){ openDetail(Math.round(cur)); ev.preventDefault(); return; } else return;
    ev.preventDefault(); goTo(clamp(i, 0, N - 1), true);
  });

  // ---------- METR ----------
  var mt = $("#metrToggle");
  mt.addEventListener("click", function(){ var on = mt.getAttribute("aria-pressed") !== "true"; mt.setAttribute("aria-pressed", on ? "true" : "false"); stage.classList.toggle("metr-on", on); $("#metrNote").hidden = !on; });

  // ---------- ledger ----------
  var counts = {}; events.forEach(function(e){ counts[e.cat] = (counts[e.cat] || 0) + 1; });
  $("#legend").innerHTML = D.categories.filter(function(c){ return counts[c.id]; }).map(function(c){ return '<button type="button" data-cat="' + c.id + '" aria-pressed="true" style="--c:' + catColor(c.id) + '">' + esc(c.label) + '<sup>' + counts[c.id] + '</sup></button>'; }).join("");
  var years = [], byYear = {};
  events.forEach(function(e){ if (!byYear[e.year]){ byYear[e.year] = []; years.push(e.year); } byYear[e.year].push(e); });
  $("#clist").innerHTML = years.map(function(y){
    return '<div class="yb" data-year="' + y + '"><div class="yb-num">' + y + '</div><ol>' + byYear[y].map(function(e){
      return '<li class="row-li" data-cat="' + e.cat + '"><button type="button" class="row" data-i="' + e.i + '" style="--c:' + catColor(e.cat) + '"><span class="r-date">' + esc(fmtShort(e.date)) + '</span><span class="r-title">' + esc(e.title) + '<small>' + esc(e.source) + '</small></span><span class="r-cat"><i></i>' + esc(catLabel[e.cat] || e.cat) + (e.mind ? '<em title="From the Mind timeline">&#9679;</em>' : "") + '</span><span class="r-go" aria-hidden="true">&rarr;</span></button></li>';
    }).join("") + '</ol></div>';
  }).join("");
  $("#clist").addEventListener("click", function(ev){ var b = ev.target.closest(".row"); if (b) openDetail(+b.dataset.i); });
  $("#legend").addEventListener("click", function(ev){
    var b = ev.target.closest("button[data-cat]"); if (!b) return;
    var id = b.dataset.cat; hidden[id] = !hidden[id]; b.classList.toggle("off", hidden[id]); b.setAttribute("aria-pressed", hidden[id] ? "false" : "true"); applyHidden();
  });
  function applyHidden(){
    cards.forEach(function(c){ c.classList.toggle("dim", !!hidden[c.dataset.cat]); });
    nodes.forEach(function(n, i){ n.classList.toggle("dim", !!hidden[events[i].cat]); });
    $$(".s-ticks i").forEach(function(t){ t.classList.toggle("dim", !!hidden[t.dataset.cat]); });
    $$(".row-li").forEach(function(li){ li.classList.toggle("gone", !!hidden[li.dataset.cat]); });
    $$(".yb").forEach(function(b){ b.classList.toggle("gone", !b.querySelector(".row-li:not(.gone)")); });
  }
  var io = new IntersectionObserver(function(es){ es.forEach(function(e){ if (e.isIntersecting){ e.target.classList.add("in"); io.unobserve(e.target); } }); }, {threshold: .12});
  $$(".rv").forEach(function(el){ io.observe(el); });
  var yio = new IntersectionObserver(function(es){ es.forEach(function(e){ e.target.classList.toggle("lit", e.isIntersecting); }); }, {rootMargin: "-35% 0px -45% 0px"});
  $$(".yb").forEach(function(el){ yio.observe(el); });

  // ---------- detail ----------
  var det = $("#detail"), scrim = $("#scrim"), curD = -1, lastFocus = null;
  function openDetail(i){
    var e = events[i]; curD = i;
    if (det.hidden) lastFocus = document.activeElement;
    det.style.setProperty("--c", catColor(e.cat));
    $("#dGlyph").setAttribute("data-y", e.year);
    $("#dDate").textContent = fmtDate(e.date); $("#dCat").textContent = catLabel[e.cat] || e.cat;
    $("#dTitle").textContent = e.title; $("#dText").textContent = e.text;
    var q = $("#dQuote"); if (e.quote){ q.hidden = false; q.textContent = "\u201C" + e.quote + "\u201D" + (e.by ? " (" + e.by + ")" : ""); } else q.hidden = true;
    var a = $("#dLink"); a.href = e.url; $("#dSrc").textContent = e.source + (e.mind ? ". From the Mind timeline." : "");
    $("#dPrev").disabled = i === 0; $("#dNext").disabled = i === N - 1; $("#dPos").textContent = pad(i + 1) + " / " + pad(N);
    if (det.hidden){ det.hidden = false; scrim.hidden = false; requestAnimationFrame(function(){ det.classList.add("open"); scrim.classList.add("open"); }); setTimeout(function(){ $("#dClose").focus({preventScroll: true}); }, 60); }
  }
  function closeDetail(){
    if (det.hidden) return; det.classList.remove("open"); scrim.classList.remove("open");
    setTimeout(function(){ det.hidden = true; scrim.hidden = true; }, reduce ? 0 : 420);
    if (lastFocus && lastFocus.focus) lastFocus.focus({preventScroll: true});
  }
  $("#dClose").addEventListener("click", closeDetail); scrim.addEventListener("click", closeDetail);
  $("#dPrev").addEventListener("click", function(){ if (curD > 0) openDetail(curD - 1); });
  $("#dNext").addEventListener("click", function(){ if (curD < N - 1) openDetail(curD + 1); });
  document.addEventListener("keydown", function(ev){
    if (ev.key === "Escape") closeDetail();
    if (!det.hidden && (ev.key === "ArrowLeft" || ev.key === "ArrowRight") && document.activeElement !== sThumb){ if (ev.key === "ArrowLeft" && curD > 0) openDetail(curD - 1); if (ev.key === "ArrowRight" && curD < N - 1) openDetail(curD + 1); }
  });

  var rt; window.addEventListener("resize", function(){ clearTimeout(rt); rt = setTimeout(function(){ var keep = cur; HH = setHH(); layout(); cur = keep; }, 150); });
  window.__cvSnap = function(){ target = readScroll(); cur = target; phaseDirty = true; render(true); };
  layout();
  requestAnimationFrame(loop);
})();
