(function(){
  "use strict";
  var areaD = [], areaSampleX = [];
  function sampleIdxAtX(x){ var lo=0, hi=areaSampleX.length-1; while (lo<hi){ var mid=(lo+hi+1)>>1; if (areaSampleX[mid] <= x) lo=mid; else hi=mid-1; } return lo; }
  var hudLayer;
  var D = window.CURVE_DATA;
  var $ = function(s, r){ return (r||document).querySelector(s); };
  var $$ = function(s, r){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); };
  var NS = "http://www.w3.org/2000/svg";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var mb = $("#menuBtn");
  if (mb) mb.addEventListener("click", function(){ var n=$("#navlinks"); var o=n.classList.toggle("open"); mb.setAttribute("aria-expanded", o?"true":"false"); });
  var io = new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ e.target.classList.add("in"); io.unobserve(e.target);} }); }, {threshold:.12});
  $$(".rv").forEach(function(el){ io.observe(el); });

  if (!D){ return; }

  // Category colors read from theme variables (never hardcoded here)
  var CAT_VAR = {origins:"--cat-6", milestones:"--cat-7", models:"--cat-1", math:"--cat-2", science:"--cat-3", robotics:"--cat-4", flying:"--cat-5", autonomy:"--up", compute:"--warn", agents:"--cat-5", onchain:"--cat-2"};
  var catLabel = {}; D.categories.forEach(function(c){ catLabel[c.id]=c.label; });
  function catColor(id){ return "var(" + (CAT_VAR[id]||"--accent") + ")"; }

  var MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  function fracYear(s){
    var p = s.split("-").map(Number);
    var y = p[0], m = p[1] || 7, d = p[2] || 15;
    var start = Date.UTC(y,0,1), end = Date.UTC(y+1,0,1);
    return y + (Date.UTC(y, m-1, d) - start) / (end - start);
  }
  function fmtDate(s){
    var p = s.split("-");
    if (p.length === 1) return p[0];
    if (p.length === 2) return MONTHS[+p[1]-1] + " " + p[0];
    return MONTHS[+p[1]-1] + " " + (+p[2]) + ", " + p[0];
  }
  function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function el(tag, attrs, parent){ var e=document.createElementNS(NS, tag); for (var k in (attrs||{})) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }

  var events = D.events.map(function(e, i){ var o = Object.assign({}, e); o.i = i; o.fy = fracYear(e.date); o.cat = e.category; return o; });
  events.sort(function(a,b){ return a.fy - b.fy; });
  events.forEach(function(e, i){ e.i = i; });

  // Hero stats
  var mindCount = events.filter(function(e){ return e.mind; }).length;
  var y0 = Math.floor(events[0].fy), y1 = Math.floor(events[events.length-1].fy);
  $("#hEvents").textContent = events.length;
  $("#hYears").textContent = (y1 - y0);
  $("#hMind").textContent = mindCount;
  $("#mindNote").textContent = mindCount + " of them come from the Mind timeline.";

  // Legend
  var hidden = {};
  var counts = {}; events.forEach(function(e){ counts[e.cat]=(counts[e.cat]||0)+1; });
  $("#legend").innerHTML = D.categories.map(function(c){
    return '<button type="button" data-cat="'+c.id+'" style="--c:'+catColor(c.id)+'"><i></i>'+esc(c.label)+' <b>'+(counts[c.id]||0)+'</b></button>';
  }).join("");
  $("#legend").addEventListener("click", function(ev){
    var b = ev.target.closest("button[data-cat]"); if(!b) return;
    var id = b.dataset.cat; hidden[id] = !hidden[id]; b.classList.toggle("off", hidden[id]);
    $$(".ev").forEach(function(g){ g.classList.toggle("dim", !!hidden[g.dataset.cat]); });
    $$(".clist li[data-cat]").forEach(function(li){ li.style.display = hidden[li.dataset.cat] ? "none" : ""; });
  });

  // ---------- Journey geometry ----------
  var journey = $("#journey"), stage = $("#stage"), svg = $("#curveSvg");
  var W = 0, H = 0, mobile = false;
  var zoom = 1, ZOOM_MIN = 0.5, ZOOM_MAX = 3;
  var PAD_L = 0, PAD_R = 0, SLOT = 0, TOP = 0, BOT = 0, RISE = 0, HEAD_Y = 0;
  var camY = 0;
  var pts = []; // event world coords
  var worldLen = 0;
  var pathEl, glowEl, areaEl, baseEl, headEl, headGlowEl;
  var evGroups = [];
  var metrEls = [];
  var lenCache = [];
  var totalLen = 0;

  function xForYear(fy){
    // piecewise linear over event order would be wrong; map by year using the event slots
    // Build mapping: find surrounding events
    if (fy <= events[0].fy) return pts[0].x;
    for (var i=1;i<events.length;i++){
      if (fy <= events[i].fy){
        var a = events[i-1], b = events[i];
        var t = (b.fy === a.fy) ? 0 : (fy - a.fy) / (b.fy - a.fy);
        return pts[i-1].x + t * (pts[i].x - pts[i-1].x);
      }
    }
    return pts[pts.length-1].x;
  }

  var P_EXP = 3.2, MIX = 0.7;
  function curveY(xn){
    // xn 0..1 along the world. Exponential with a power-law lift so the early decades already climb.
    var ex = (Math.exp(P_EXP*xn) - 1) / (Math.exp(P_EXP) - 1);
    var pw = Math.pow(xn, 1.15);
    var v = MIX * ex + (1 - MIX) * pw;
    return BOT - (BOT - TOP) * v;
  }
  function layout(){
    W = stage.clientWidth; H = stage.clientHeight;
    mobile = W < 760;
    var headFrac = mobile ? 0.55 : 0.62;
    PAD_L = W * headFrac - 3;   // progress 0: the head starts on the first event
    PAD_R = W * (1 - headFrac) + 60;   // at full scroll the head sits just past the last event
    SLOT = (mobile ? 170 : 190) * zoom;
    RISE = mobile ? H * 2.2 : H * 3.0;          // how far the curve climbs in world space
    HEAD_Y = mobile ? H * 0.66 : H * 0.70;         // where the head sits on screen
    BOT = HEAD_Y;                                   // curve starts at the head line
    TOP = BOT - RISE;
    pts = events.map(function(e, i){
      var x = PAD_L + i * SLOT;
      return {x:x};
    });
    // compute y on curve
    var xStart = 0, xEnd = PAD_L + (events.length - 1) * SLOT + PAD_R;
    worldLen = xEnd - xStart;
    pts.forEach(function(p){
      var xn = p.x / worldLen;
      p.xn = xn;
      p.y = curveY(xn);
    });
    journey.style.setProperty("--journey-h", (H + worldLen) + "px");
  }

  function buildSvg(){
    svg.innerHTML = "";
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    var defs = el("defs", {}, svg);
    var lg = el("linearGradient", {id:"lineGrad", x1:"0", y1:"1", x2:"1", y2:"0"}, defs);
    el("stop", {offset:"0", "stop-color":"var(--accent)"}, lg);
    el("stop", {offset:"1", "stop-color":"var(--accent-2)"}, lg);
    var ag = el("linearGradient", {id:"areaGrad", gradientUnits:"userSpaceOnUse", x1:"0", y1:TOP, x2:"0", y2:BOT + H * 0.6}, defs);
    el("stop", {offset:"0", "stop-color":"var(--accent)", "stop-opacity":".28"}, ag);
    el("stop", {offset:"1", "stop-color":"var(--accent)", "stop-opacity":"0"}, ag);
    var hg = el("radialGradient", {id:"headGlow"}, defs);
    el("stop", {offset:"0", "stop-color":"var(--accent-2)", "stop-opacity":".9"}, hg);
    el("stop", {offset:".35", "stop-color":"var(--accent)", "stop-opacity":".35"}, hg);
    el("stop", {offset:"1", "stop-color":"var(--accent)", "stop-opacity":"0"}, hg);

    // mask: fade out lines that pass behind the top-left HUD
    var mask = el("mask", {id:"hudMask", maskUnits:"userSpaceOnUse", x:-50, y:-50, width:W+100, height:H+100}, defs);
    el("rect", {x:-50, y:-50, width:W+100, height:H+100, fill:"#fff"}, mask);
    el("rect", {x:0, y:0, width:W, height:H, fill:"#fff"}, mask);
    var hudW = mobile ? 330 : 500, hudH = mobile ? 200 : 320;
    var mg = el("radialGradient", {id:"hudMaskGrad", gradientUnits:"userSpaceOnUse", cx:0, cy:0, r:1,
      gradientTransform:"translate(0 0) scale(" + hudW + " " + hudH + ")"}, defs);
    el("stop", {offset:"0", "stop-color":"#000"}, mg);
    el("stop", {offset:".62", "stop-color":"#000"}, mg);
    el("stop", {offset:"1", "stop-color":"#fff"}, mg);
    el("rect", {x:-hudW, y:-hudH, width:hudW*2, height:hudH*2, fill:"url(#hudMaskGrad)"}, mask);
    world = el("g", {id:"world"}, svg);
    hudLayer = el("g", {"class":"hud-masked"}, world);
    svg.setAttribute("mask", "url(#hudMask)");

    // year gridlines
    var years = [];
    for (var y = y0; y <= y1; y++) years.push(y);
    var grid = el("g", {}, hudLayer);
    var lastLabelX = -1e9;
    years.forEach(function(y){
      var x = xForYear(y + 0.001);
      el("line", {x1:x, x2:x, y1:TOP - H, y2:BOT + H, "class":"c-grid"}, grid);
      if (x - lastLabelX > (mobile ? 70 : 60)){
        var t = el("text", {x:x + 6, y:BOT + 44, "class":"c-year"}, grid); t.textContent = y;
        lastLabelX = x;
      }
    });

    // curve path sampled densely
    var N = 600;
    var d = "", area = "";
    var samples = [];
    for (var i=0;i<=N;i++){
      var x = worldLen * i / N;
      var yy = curveY(i / N);
      samples.push([x, yy]);
      d += (i ? "L" : "M") + x.toFixed(1) + " " + yy.toFixed(1) + " ";
    }
    areaD = [];
    for (var q=0;q<samples.length;q++) areaD.push((q ? "L" : "M") + samples[q][0].toFixed(1) + " " + samples[q][1].toFixed(1));
    areaSampleX = samples.map(function(s){ return s[0]; });
    area = d + "L" + worldLen.toFixed(1) + " " + (H + 4000) + " L0 " + (H + 4000) + " Z";
    baseEl = el("path", {d:d, "class":"c-base"}, hudLayer);
    areaEl = el("path", {d:area, fill:"url(#areaGrad)", "class":"c-area"}, hudLayer);
    glowEl = el("path", {d:d, "class":"c-line-glow", stroke:"url(#lineGrad)"}, hudLayer);
    pathEl = el("path", {d:d, "class":"c-line", stroke:"url(#lineGrad)"}, hudLayer);

    totalLen = pathEl.getTotalLength();
    [glowEl, pathEl].forEach(function(p){ p.style.strokeDasharray = totalLen; p.style.strokeDashoffset = totalLen; });
    // area revealed by clip
    var clip = el("clipPath", {id:"areaClip"}, defs);
    areaClipRect = el("rect", {x:-100, y:TOP - 4*H, width:0, height:BOT - TOP + 8*H}, clip);
    // area is trimmed to the head by rebuilding its path (clipPath misbehaves inside the transformed world)

    // METR layer
    buildMetr();

    // events: cards in lanes above the curve, collision-checked
    evGroups = [];
    var cardW = mobile ? 168 : 212, cardH = mobile ? 64 : 74;
    var placed = [];
    var laneGaps = mobile ? [26, 100, 174, 248, 322, 396, 470] : [34, 124, 214, 304, 394, 484, 574, 664];
    var hudBox = {x1:0, y1:0, x2: mobile ? 230 : 420, y2: mobile ? 150 : 250}; // top-left HUD, in screen space handled later
    events.forEach(function(e, i){
      var p = pts[i];
      var g = el("g", {"class":"ev future", "data-i":i, "data-cat":e.cat, tabindex:"0", role:"button"}, world);
      g.style.setProperty("--c", catColor(e.cat));
      var chosen = null;
      for (var li=0; li<laneGaps.length && !chosen; li++){
        var bottom = p.y - laneGaps[li];
        var top = bottom - cardH;
        if (top < TOP - H) continue;
        var rect = {x1:p.x - cardW/2 - 8, x2:p.x + cardW/2 + 8, y1:top - 6, y2:bottom + 6};
        var hit = placed.some(function(r){ return !(rect.x2 < r.x1 || rect.x1 > r.x2 || rect.y2 < r.y1 || rect.y1 > r.y2); });
        if (!hit) chosen = {top:top, bottom:bottom, rect:rect, below:false};
      }
      if (!chosen){
        var b2 = p.y + 30;
        chosen = {top:b2, bottom:b2 + cardH, rect:{x1:p.x-cardW/2, x2:p.x+cardW/2, y1:b2, y2:b2+cardH}, below:true};
      }
      placed.push(chosen.rect);
      var stemEnd = chosen.below ? chosen.top : chosen.bottom;
      el("line", {x1:p.x, x2:p.x, y1:p.y, y2: stemEnd, "class":"stem"}, g);
      el("circle", {cx:p.x, cy:p.y, r:16, "class":"halo"}, g);
      el("circle", {cx:p.x, cy:p.y, r:5.5, "class":"dot"}, g);
      var top = chosen.top;
      var card = el("g", {"class":"card"}, g);
      el("rect", {x:p.x - cardW/2, y:top, width:cardW, height:cardH, rx:14, "class":"card-bg"}, card);
      var td = el("text", {x:p.x - cardW/2 + 14, y:top + 21, "class":"t-date"}, card); td.textContent = fmtDate(e.date).toUpperCase();
      var lines = wrapText(e.title, mobile ? 19 : 24, 2);
      lines.forEach(function(ln, k){
        var tt = el("text", {x:p.x - cardW/2 + 14, y:top + 43 + k*18, "class":"t-title"}, card); tt.textContent = ln;
      });
      g.addEventListener("click", function(){ openDetail(i); });
      g.addEventListener("keydown", function(ke){ if (ke.key === "Enter" || ke.key === " "){ ke.preventDefault(); openDetail(i); } });
      var cbTop = Math.min(p.y, top), cbBot = Math.max(p.y + 8, chosen.bottom);
      g.setAttribute("data-top", cbTop.toFixed(1)); g.setAttribute("data-bot", cbBot.toFixed(1));
      evGroups.push({g:g, x:p.x, y:p.y, top:cbTop, bot:cbBot});
    });

    var lastP = pts[pts.length-1];
    var nowT = el("text", {x:lastP.x + 70, y:lastP.y - 14, "class":"c-now"}, world); nowT.textContent = "NOW";
    headGlowEl = el("circle", {r: mobile ? 60 : 90, "class":"head-glow"}, world);
    headEl = el("circle", {r: 7, fill:"var(--accent-2)"}, world);
  }

  var world, areaClipRect;

  function wrapText(s, max, maxLines){
    var words = s.split(/\s+/), lines = [], cur = "";
    words.forEach(function(w){
      if ((cur + " " + w).trim().length <= max) cur = (cur + " " + w).trim();
      else { if (cur) lines.push(cur); cur = w; }
    });
    if (cur) lines.push(cur);
    if (lines.length > maxLines){ lines = lines.slice(0, maxLines); lines[maxLines-1] = lines[maxLines-1].replace(/[.,]?$/, "") + "..."; }
    return lines;
  }

  function buildMetr(){
    metrEls = [];
    if (!D.metr || !D.metr.frontier) return;
    var f = D.metr.frontier;
    var vals = f.map(function(p){ return Math.log10(Math.max(p.value, 1e-3)); });
    var vmin = Math.min.apply(null, vals), vmax = Math.max.apply(null, vals);
    var g = el("g", {"class":"metr-layer", opacity: metrOn ? 1 : 0}, hudLayer);
    g.style.transition = "opacity .4s";
    var d = "";
    f.forEach(function(p, i){
      var x = xForYear(fracYear(p.date));
      var t = (Math.log10(Math.max(p.value, 1e-3)) - vmin) / (vmax - vmin || 1);
      var y = BOT - (BOT - TOP) * t;
      d += (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1) + " ";
      el("circle", {cx:x, cy:y, r:3.5, "class":"c-metr-pt"}, g);
    });
    el("path", {d:d, "class":"c-metr"}, g);
    metrEls.push(g);
  }

  // ---------- scroll ----------
  var metrOn = false;
  var progress = 0;
  function onScroll(){
    var navEl = document.querySelector(".sg-head") || document.querySelector(".nav");
    var navH = navEl ? navEl.offsetHeight : 0;
    var top = journey.getBoundingClientRect().top - navH;
    var total = journey.offsetHeight - stage.offsetHeight;
    var p = total > 0 ? (-top) / total : 0;
    progress = Math.max(0, Math.min(1, p));
    update();
  }

  function update(){
    var travel = Math.max(0, worldLen - W);
    var camX = progress * travel;
    // head position: a point on screen, e.g. 62% across
    var headScreen = mobile ? W * 0.55 : W * 0.62;
    var headProbe = Math.min(worldLen, camX + headScreen);
    var headWorldY = curveY(headProbe / worldLen);
    camY = HEAD_Y - headWorldY;
    // keep every on-screen event and its card inside the stage
    var minTop = 1e9, maxBot = -1e9;
    evGroups.forEach(function(o){
      var sx = o.x - camX;
      if (sx < -60 || sx > W + 60) return;
      minTop = Math.min(minTop, o.top); maxBot = Math.max(maxBot, o.bot);
    });
    if (maxBot > -1e9){
      var lo = (mobile ? 70 : 96) - minTop;          // highest card stays below the HUD
      var hi = H - (mobile ? 26 : 44) - maxBot;      // lowest dot/card stays above the bottom
      if (camY > hi) camY = hi;
      if (camY < lo) camY = lo;
    }
    world.setAttribute("transform", "translate(" + (-camX).toFixed(1) + " " + camY.toFixed(1) + ")");
    var headWorld = Math.min(worldLen, camX + headScreen);
    // find path length at headWorld x (path is monotonic in x)
    var L = pathLengthAtX(headWorld);
    var off = (totalLen - L).toFixed(1);
    pathEl.style.strokeDashoffset = off;
    glowEl.style.strokeDashoffset = off;
    areaEl.setAttribute("d", areaD.slice(0, sampleIdxAtX(headWorld) + 1).join(" ") + " L" + headWorld.toFixed(1) + " " + curveY(headWorld / worldLen).toFixed(1) + " L" + headWorld.toFixed(1) + " " + (H + 4000) + " L0 " + (H + 4000) + " Z");
    var hp = pathEl.getPointAtLength(L);
    headEl.setAttribute("cx", hp.x); headEl.setAttribute("cy", hp.y);
    headGlowEl.setAttribute("cx", hp.x); headGlowEl.setAttribute("cy", hp.y);

    var passed = 0, lastIdx = -1;
    evGroups.forEach(function(o, i){
      var lit = o.x <= headWorld + 1;
      o.g.classList.toggle("lit", lit);
      o.g.classList.toggle("future", !lit);
      if (lit){ passed++; lastIdx = i; }
    });
    // active = nearest passed event
    evGroups.forEach(function(o, i){ o.g.classList.toggle("active", i === lastIdx && selected < 0); });
    var yr = yearAtX(headWorld);
    $("#hudYear").textContent = yr; $("#hudYear").setAttribute("data-yr", yr);
    $("#hudCount").textContent = passed + " of " + events.length + " events";
    $("#railFill").style.width = (progress*100).toFixed(2) + "%";
    $("#scrollHint").classList.toggle("hide", progress > 0.02);
  }

  function pathLengthAtX(x){
    // binary search along path
    var lo = 0, hi = totalLen;
    for (var k=0;k<28;k++){
      var mid = (lo+hi)/2;
      if (pathEl.getPointAtLength(mid).x < x) lo = mid; else hi = mid;
    }
    return (lo+hi)/2;
  }
  function yearAtX(x){
    if (x <= pts[0].x) return Math.floor(events[0].fy);
    for (var i=1;i<pts.length;i++){
      if (x <= pts[i].x){
        var a = events[i-1], b = events[i];
        var t = (pts[i].x === pts[i-1].x) ? 0 : (x - pts[i-1].x) / (pts[i].x - pts[i-1].x);
        return Math.floor(a.fy + t * (b.fy - a.fy));
      }
    }
    return Math.floor(events[events.length-1].fy);
  }

  // ---------- detail ----------
  var detail = $("#detail"), selected = -1;
  function openDetail(i){
    selected = i;
    var e = events[i];
    detail.hidden = false;
    requestAnimationFrame(function(){ detail.classList.add("show"); });
    $("#dDate").textContent = fmtDate(e.date);
    var c = $("#dCat"); c.textContent = catLabel[e.cat] || e.cat; c.style.setProperty("--c", catColor(e.cat));
    $("#dTitle").textContent = e.title;
    $("#dText").textContent = e.text;
    var q = $("#dQuote");
    if (e.quote){ q.hidden = false; q.textContent = "\u201C" + e.quote + "\u201D" + (e.by ? " " + e.by : ""); } else { q.hidden = true; }
    $("#dLink").href = e.url;
    $("#dSrc").textContent = "Source: " + e.source + (e.mind ? "  ·  Mind timeline" : "");
    $("#dPrev").disabled = i === 0; $("#dNext").disabled = i === events.length - 1;
    evGroups.forEach(function(o, k){ o.g.classList.toggle("sel", k === i); });
    // bring into view along the journey if off screen
    var travel = Math.max(0, worldLen - W);
    var camX = progress * travel;
    var screenX = pts[i].x - camX;
    if (screenX < 40 || screenX > W - 40){
      var targetCam = pts[i].x - (mobile ? W * 0.5 : W * 0.55);
      var p = travel > 0 ? targetCam / travel : 0;
      p = Math.max(0, Math.min(1, p));
      var top = journey.offsetTop + p * (journey.offsetHeight - stage.offsetHeight);
      window.scrollTo({top: top, behavior: reduce ? "auto" : "smooth"});
    }
  }
  function closeDetail(){ selected = -1; detail.classList.remove("show"); setTimeout(function(){ if (selected < 0) detail.hidden = true; }, 350); evGroups.forEach(function(o){ o.g.classList.remove("sel"); }); update(); }
  $("#dClose").addEventListener("click", closeDetail);
  $("#dPrev").addEventListener("click", function(){ if (selected > 0) openDetail(selected - 1); });
  $("#dNext").addEventListener("click", function(){ if (selected < events.length - 1) openDetail(selected + 1); });
  document.addEventListener("keydown", function(e){ if (e.key === "Escape" && selected >= 0) closeDetail(); });

  $("#metrToggle").addEventListener("click", function(){
    metrOn = !metrOn;
    this.setAttribute("aria-pressed", metrOn ? "true" : "false");
    $("#metrNote").hidden = !metrOn;
    metrEls.forEach(function(g){ g.setAttribute("opacity", metrOn ? 1 : 0); });
  });

  // ---------- chronicle list ----------
  var listHtml = "", era = null;
  events.forEach(function(e, i){
    var y = Math.floor(e.fy);
    var er = y < 1990 ? "1958 to 1989" : y < 2010 ? "1990 to 2009" : y < 2020 ? "2010 to 2019" : y < 2023 ? "2020 to 2022" : y < 2025 ? "2023 to 2024" : "2025 to 2026";
    if (er !== era){ era = er; listHtml += '<li class="era"><span>'+er+'</span></li>'; }
    listHtml += '<li data-cat="'+e.cat+'" style="--c:'+catColor(e.cat)+'"><button type="button" class="crow" data-i="'+i+'">'+
      '<span class="dt">'+esc(fmtDate(e.date))+'</span>'+
      '<span><h3>'+esc(e.title)+'</h3><p>'+esc(e.text)+'</p></span>'+
      '<span class="cc"><span class="pill">'+esc(catLabel[e.cat]||e.cat)+'</span><a class="srcl" href="'+esc(e.url)+'" target="_blank" rel="noopener" onclick="event.stopPropagation()">'+esc(e.source)+' &nearr;</a>'+(e.mind?'<span class="mind">MIND TIMELINE</span>':'')+'</span>'+
      '</button></li>';
  });
  $("#clist").innerHTML = listHtml;
  $("#clist").addEventListener("click", function(e){
    var b = e.target.closest(".crow"); if(!b) return;
    if (e.target.closest("a")) return;
    var i = +b.dataset.i;
    var total = journey.offsetHeight - stage.offsetHeight;
    var travel = Math.max(0, worldLen - W);
    var targetCam = pts[i].x - (mobile ? W * 0.5 : W * 0.55);
    var p = travel > 0 ? Math.max(0, Math.min(1, targetCam / travel)) : 0;
    window.scrollTo({top: journey.offsetTop + p * total - 76, behavior: reduce ? "auto" : "smooth"});
    setTimeout(function(){ openDetail(i); }, reduce ? 0 : 700);
  });

  function rebuild(){ layout(); buildSvg(); update(); }

  // ---------- zoom (buttons, Ctrl/Cmd + wheel, pinch) ----------
  function scrollForProgress(p){
    var navEl = document.querySelector(".sg-head") || document.querySelector(".nav");
    var navH = navEl ? navEl.offsetHeight : 0;
    var journeyTop = journey.getBoundingClientRect().top + window.scrollY;
    return journeyTop - navH + p * (journey.offsetHeight - stage.offsetHeight);
  }
  function setZoom(z){
    z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    if (Math.abs(z - zoom) < 0.001) return;
    var keep = progress;
    zoom = z;
    rebuild();
    window.scrollTo(0, scrollForProgress(keep));
    onScroll();
    var lvl = $("#zoomLvl"); if (lvl) lvl.textContent = (Math.round(zoom * 100) / 100) + "\u00D7";
    var zo = document.querySelector('#zoomCtl [data-zoom="out"]'), zi = document.querySelector('#zoomCtl [data-zoom="in"]');
    if (zo) zo.disabled = zoom <= ZOOM_MIN + 0.001;
    if (zi) zi.disabled = zoom >= ZOOM_MAX - 0.001;
  }
  var zc = $("#zoomCtl");
  if (zc) zc.addEventListener("click", function(e){
    var b = e.target.closest("button[data-zoom]"); if (!b) return;
    var k = b.dataset.zoom;
    setZoom(k === "in" ? zoom * 1.4 : k === "out" ? zoom / 1.4 : 1);
  });
  stage.addEventListener("wheel", function(e){
    if (!(e.ctrlKey || e.metaKey)) return;   // plain wheel keeps scrolling the page along the curve
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY * 0.0025));
  }, {passive:false});
  // pinch to zoom on touch screens
  var pinch = null;
  function tdist(t){ var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.sqrt(dx*dx + dy*dy); }
  stage.addEventListener("touchstart", function(e){ if (e.touches.length === 2) pinch = {d: tdist(e.touches), z: zoom}; }, {passive:true});
  stage.addEventListener("touchmove", function(e){
    if (pinch && e.touches.length === 2){ e.preventDefault(); setZoom(pinch.z * tdist(e.touches) / pinch.d); }
  }, {passive:false});
  stage.addEventListener("touchend", function(){ pinch = null; }, {passive:true});

  var rt; window.addEventListener("resize", function(){ clearTimeout(rt); rt = setTimeout(rebuild, 150); });
  window.addEventListener("scroll", onScroll, {passive:true});
  rebuild();
  onScroll();
})();
