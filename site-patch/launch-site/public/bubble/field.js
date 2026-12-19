/* Bubble field hero: each bubble is a real AI stock or token from window.BUBBLE_DATA. Vanilla canvas. */
(function(){
  "use strict";
  var D = window.BUBBLE_DATA; var cv = document.getElementById("field"); if (!D || !cv) return;
  var cx = cv.getContext("2d"), tip = document.getElementById("bhTip"), hero = document.getElementById("bhero");
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var W, H, dpr, B = [], mouse = {x: -1e4, y: -1e4}, hoverB = null, running = true, pops = [];
  function pct(v){ return (v > 0 ? "+" : v < 0 ? "-" : "") + Math.abs(v).toFixed(2) + "%"; }
  function items(){
    var out = [];
    (D.stocks.items || []).forEach(function(s){ if (s.change_pct != null) out.push({sym: s.symbol, name: s.name, ch: s.change_pct, kind: "stock", label: "1 day"}); });
    (D.tokens.items || []).slice().sort(function(a,b){ return (b.market_cap||0) - (a.market_cap||0); }).slice(0, 26).forEach(function(t){ if (t.change_24h_pct != null) out.push({sym: t.symbol, name: t.name, ch: t.change_24h_pct, kind: "token", label: "24h"}); });
    return out;
  }
  function size(){
    dpr = Math.min(2, window.devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function build(){
    size();
    var list = items(), mx = Math.max.apply(null, list.map(function(b){ return Math.abs(b.ch); })) || 1;
    var scale = Math.min(W, H * 1.6) / 1440 * (W < 700 ? 1.5 : 1);
    B = list.map(function(b){
      var r = (22 + Math.sqrt(Math.abs(b.ch) / mx) * 78) * Math.max(.55, scale);
      return Object.assign(b, { r: r, x: W > 760 ? W * (0.5 + Math.random() * 0.48) : W * Math.random(), y: Math.random() * H, vx: (Math.random() - .5) * .3, vy: -(.15 + Math.random() * .35), ph: Math.random() * 6.28, grow: reduce ? 1 : 0 });
    });
  }
  function col(b){ return b.ch > 0.05 ? [123,224,163] : b.ch < -0.05 ? [255,106,92] : [255,196,140]; }
  function step(){
    for (var i = 0; i < B.length; i++){
      var b = B[i];
      if (b.grow < 1) b.grow = Math.min(1, b.grow + 0.02 + i * 0.0004);
      b.ph += 0.012;
      b.vx += Math.sin(b.ph) * 0.004; b.vy += -0.002;
      var dx = b.x - mouse.x, dy = b.y - mouse.y, d2 = dx*dx + dy*dy, rr = b.r + 90;
      if (d2 < rr * rr){ var d = Math.sqrt(d2) || 1, f = (rr - d) / rr * 0.9; b.vx += dx / d * f; b.vy += dy / d * f; }
      for (var j = i + 1; j < B.length; j++){
        var o = B[j], ex = o.x - b.x, ey = o.y - b.y, md = b.r + o.r + 4, e2 = ex*ex + ey*ey;
        if (e2 < md * md){ var ed = Math.sqrt(e2) || 1, push = (md - ed) * 0.03; ex /= ed; ey /= ed; b.vx -= ex * push; b.vy -= ey * push; o.vx += ex * push; o.vy += ey * push; }
      }
      if (W > 760){ var zx = W * 0.46, zt = H * 0.28; if (b.x - b.r < zx && b.y + b.r > zt){ b.vx += 0.05 + (zx - (b.x - b.r)) / zx * 0.5; } }
      b.vx *= 0.96; b.vy *= 0.96;
      if (b.vy > -0.12) b.vy -= 0.01;
      b.x += b.vx; b.y += b.vy;
      if (b.x < b.r) { b.x = b.r; b.vx *= -.5; } if (b.x > W - b.r) { b.x = W - b.r; b.vx *= -.5; }
      if (b.y < -b.r * 2){ b.y = H + b.r * 2; b.x = W > 760 ? W * (0.48 + Math.random() * 0.5) : W * Math.random(); b.grow = reduce ? 1 : 0; }
    }
  }
  function draw(){
    cx.clearRect(0, 0, W, H);
    for (var i = 0; i < B.length; i++){
      var b = B[i], c = col(b), r = b.r * (b.grow < 1 ? (1 - Math.pow(1 - b.grow, 3)) : 1) * (b === hoverB ? 1.12 : 1);
      if (r < 1) continue;
      var wob = Math.sin(b.ph * 2) * .03;
      cx.save(); cx.translate(b.x, b.y); cx.scale(1 + wob, 1 - wob);
      var g = cx.createRadialGradient(-r*.3, -r*.35, r*.1, 0, 0, r);
      g.addColorStop(0, "rgba(" + c + ",0.05)"); g.addColorStop(.7, "rgba(" + c + ",0.10)"); g.addColorStop(.93, "rgba(" + c + ",0.42)"); g.addColorStop(1, "rgba(255,226,184,0.55)");
      cx.fillStyle = g; cx.beginPath(); cx.arc(0, 0, r, 0, 6.2832); cx.fill();
      cx.strokeStyle = "rgba(255,138,43,0.25)"; cx.lineWidth = 1; cx.beginPath(); cx.arc(0, 0, r * .97, 3.6, 5.2); cx.stroke();
      cx.fillStyle = "rgba(255,255,255,0.55)"; cx.beginPath(); cx.ellipse(-r*.42, -r*.45, r*.16, r*.08, -0.7, 0, 6.2832); cx.fill();
      if (r > 26){
        cx.textAlign = "center"; cx.fillStyle = "rgba(255,244,232,0.95)";
        cx.font = "700 " + Math.round(Math.min(26, r * .34)) + "px 'Chakra Petch', sans-serif"; cx.fillText(b.sym, 0, r > 40 ? -1 : 4);
        if (r > 40){ cx.font = "500 " + Math.round(Math.min(14, r * .2)) + "px 'JetBrains Mono', monospace"; cx.fillStyle = "rgb(" + c + ")"; cx.fillText(pct(b.ch), 0, Math.min(20, r * .3) + 4); }
      }
      cx.restore();
    }
    for (var k = pops.length - 1; k >= 0; k--){
      var p = pops[k]; p.t += 0.05; if (p.t >= 1){ pops.splice(k, 1); continue; }
      cx.strokeStyle = "rgba(" + p.c + "," + (1 - p.t) + ")"; cx.lineWidth = 2;
      for (var s = 0; s < 10; s++){ var a = s / 10 * 6.2832, r1 = p.r * (1 + p.t * .6), r2 = p.r * (1.1 + p.t * .9); cx.beginPath(); cx.moveTo(p.x + Math.cos(a) * r1, p.y + Math.sin(a) * r1); cx.lineTo(p.x + Math.cos(a) * r2, p.y + Math.sin(a) * r2); cx.stroke(); }
    }
  }
  function loop(){ if (running){ if (!reduce) step(); draw(); } requestAnimationFrame(loop); }
  function hit(x, y){ for (var i = B.length - 1; i >= 0; i--){ var b = B[i], dx = x - b.x, dy = y - b.y; if (dx*dx + dy*dy < b.r * b.r) return b; } return null; }
  function local(e){ var r = cv.getBoundingClientRect(); return {x: e.clientX - r.left, y: e.clientY - r.top}; }
  cv.addEventListener("pointermove", function(e){
    var p = local(e); if (e.pointerType === "mouse") { mouse.x = p.x; mouse.y = p.y; }
    var b = hit(p.x, p.y); hoverB = b; cv.style.cursor = b ? "pointer" : "default";
    if (b && e.pointerType === "mouse"){ tip.hidden = false; tip.style.left = b.x + "px"; tip.style.top = (b.y - b.r) + "px"; tip.innerHTML = "<b>" + b.sym + "</b><span>" + b.name.replace(/[<>&]/g, "") + " · " + b.label + " </span><span class=\"" + (b.ch > 0 ? "up" : b.ch < 0 ? "down" : "") + "\">" + pct(b.ch) + "</span>"; }
    else tip.hidden = true;
  });
  cv.addEventListener("pointerleave", function(){ mouse.x = mouse.y = -1e4; hoverB = null; tip.hidden = true; });
  cv.addEventListener("click", function(e){
    var p = local(e), b = hit(p.x, p.y); if (!b) return;
    pops.push({x: b.x, y: b.y, r: b.r, c: col(b), t: 0});
    b.y = H + b.r * 3; b.grow = reduce ? 1 : 0; tip.hidden = true;
    setTimeout(function(){
      var sec = document.getElementById(b.kind === "stock" ? "stocks" : "tokens"), rows = sec ? sec.querySelectorAll("tbody tr") : [];
      var row = Array.prototype.filter.call(rows, function(tr){ var s = tr.querySelector(".sym"); return s && s.textContent === b.sym; })[0];
      var target = row || sec; if (!target) return;
      target.scrollIntoView({behavior: reduce ? "auto" : "smooth", block: row ? "center" : "start"});
      if (row){ row.classList.remove("flash"); void row.offsetWidth; row.classList.add("flash"); }
    }, reduce ? 0 : 380);
  });
  new IntersectionObserver(function(es){ running = es[0].isIntersecting; }).observe(hero);
  var rt; window.addEventListener("resize", function(){ clearTimeout(rt); rt = setTimeout(build, 200); });
  function setHH(){ var h = document.querySelector(".sg-head"); document.documentElement.style.setProperty("--hh", (h ? h.offsetHeight : 58) + "px"); }
  window.addEventListener("sgchrome", function(){ setHH(); build(); });
  setHH(); build();
  if (reduce) { B.forEach(function(b){ b.y = b.r + Math.random() * (H - 2 * b.r); }); }
  else B.forEach(function(b, i){ b.y = H * .15 + Math.random() * H * .85; });
  loop();
})();
