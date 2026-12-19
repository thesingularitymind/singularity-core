/* SNN front end, redesign. Renders window.SNN_DATA; refreshes from data/snn.json over http. */
(function () {
  var TZ = "America/New_York";
  var CHANNEL_ORDER = ["Robots", "Models", "Compute", "Science", "Money", "Policy", "Driving", "Space"];
  var state = { channel: "All", q: "", todayShown: 12, earlierShown: 30 };
  var D = window.SNN_DATA || null;
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var hover = window.matchMedia && matchMedia("(hover:hover)").matches;
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function dt(s) { return new Date(s); }
  function timeET(s) { return dt(s).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }); }
  function dateET(s, o) { return dt(s).toLocaleDateString("en-US", Object.assign({ month: "short", day: "numeric", timeZone: TZ }, o || {})); }
  function ago(s, now) { var m = Math.round((now - dt(s)) / 60000); if (m < 1) return "just now"; if (m < 60) return m + "m ago"; var h = Math.floor(m / 60); if (h < 24) return h + "h ago"; return Math.floor(h / 24) + "d ago"; }
  function img(s) { return s.image_local || s.image || ""; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function setHH() { var h = document.querySelector(".sg-head"); document.documentElement.style.setProperty("--hh", (h ? h.offsetHeight : 58) + "px"); }
  window.addEventListener("sgchrome", setHH);

  var first = true;
  function render() {
    if (!D) { document.querySelector("main").innerHTML = '<p class="empty">No snapshot found. Run scripts/fetch_snn.py.</p>'; return; }
    var now = new Date(D.generated_at), stories = D.stories.slice(), byUrl = {};
    stories.forEach(function (s) { byUrl[s.url] = s; });

    if (first) {
      var tk = stories.slice(0, 24).map(function (s) { return '<a class="tk" href="' + esc(s.url) + '" target="_blank" rel="noopener"><b>' + esc(s.channel) + '</b>' + esc(s.title) + '<time>' + esc(s.outlet) + ' · ' + ago(s.published, now) + '</time></a>'; }).join("");
      $("ticker").innerHTML = tk + tk;
      if (D.breaking && byUrl[D.breaking.story_url]) {
        var b = byUrl[D.breaking.story_url];
        $("breaking").hidden = false; $("breaking").href = b.url;
        $("breakingTag").textContent = D.breaking.label; $("breakingLink").textContent = b.title;
        $("breakingMeta").textContent = b.outlet + " · " + timeET(b.published) + " ET · " + ago(b.published, now);
      }
      $("onAir").textContent = "On air · " + timeET(D.generated_at) + " ET";
    }
    var todayLabel = dt(D.today_local + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
    $("todayTitle").textContent = todayLabel + " · newest first";

    // channel band
    var counts = {}; stories.forEach(function (s) { counts[s.channel] = (counts[s.channel] || 0) + 1; });
    var chans = ["All"].concat(CHANNEL_ORDER.filter(function (c) { return counts[c]; }));
    var band = $("channels");
    if (first) {
      band.insertAdjacentHTML("beforeend", chans.map(function (c, i) {
        return '<button class="ch" role="tab" data-ch="' + esc(c) + '" aria-selected="false"><b>' + esc(c) + '</b><small>' + (i ? "CH " + pad(i) + " · " : "") + (c === "All" ? stories.length : counts[c]) + '</small></button>';
      }).join(""));
      Array.prototype.forEach.call(band.querySelectorAll(".ch"), function (btn) {
        btn.addEventListener("click", function () {
          if (state.channel === btn.dataset.ch) return;
          state.channel = btn.dataset.ch; state.todayShown = 12; state.earlierShown = 30;
          staticBurst(); render();
        });
      });
      band.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        var i = chans.indexOf(state.channel) + (e.key === "ArrowRight" ? 1 : -1); i = (i + chans.length) % chans.length;
        var nb = band.querySelector('.ch[data-ch="' + chans[i] + '"]'); nb.click(); nb.focus(); e.preventDefault();
      });
    }
    Array.prototype.forEach.call(band.querySelectorAll(".ch"), function (btn) { var on = btn.dataset.ch === state.channel; btn.setAttribute("aria-selected", on); btn.tabIndex = on ? 0 : -1; });
    moveNeedle();

    var terms = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    var matchQ = function (s) { if (!terms.length) return true; var h = (s.title + " " + (s.outlet || "") + " " + (s.summary || "") + " " + (s.channel || "")).toLowerCase(); return terms.every(function (t) { return h.indexOf(t) !== -1; }); };
    var filt = function (s) { return (state.channel === "All" || s.channel === state.channel) && matchQ(s); };
    var lead = byUrl[D.lead_url] || stories[0];
    $("leadRow").hidden = !!terms.length;
    if (state.channel !== "All" || terms.length) {
      var pool = stories.filter(filt);
      lead = pool.filter(function (s) { return s.is_today && img(s); })[0] || pool.filter(function (s) { return img(s); })[0] || pool[0] || lead;
    }
    var L = $("lead");
    if (lead) {
      L.href = lead.url;
      var words = esc(lead.title).split(" ").map(function (w, i) { return '<span class="w" style="animation-delay:' + (i * 45) + 'ms">' + w + '</span>'; }).join(" ");
      L.innerHTML = '<div class="ph">' + (img(lead) ? '<img src="' + esc(img(lead)) + '" alt="" referrerpolicy="no-referrer">' : '') + '</div>' +
        '<div class="body"><div class="kick"><b>' + (lead.is_today ? "Lead · Today" : "Lead story") + '</b><span>' + esc(lead.channel) + '</span>' + (img(lead) ? '<span>Photo: ' + esc(lead.outlet) + '</span>' : '') + '</div>' +
        '<h1>' + words + '</h1>' + (lead.summary ? '<p>' + esc(lead.summary) + '</p>' : '') +
        '<div class="meta"><span><b>' + esc(lead.outlet) + '</b></span><span>' + dateET(lead.published) + ', ' + timeET(lead.published) + ' ET</span><span>' + ago(lead.published, now) + '</span></div>' +
        '<span class="go">Read at ' + esc(lead.outlet) + ' <span aria-hidden="true">&rarr;</span></span></div>';
    }

    // brief placeholder
    var top5 = stories.filter(function (s) { return s.is_today; }).slice(0, 5); if (!top5.length) top5 = stories.slice(0, 5);
    $("briefDate").textContent = todayLabel + ".";
    $("briefList").innerHTML = top5.map(function (s) { return '<li><a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.title) + '</a><small>' + esc(s.outlet) + ' · ' + timeET(s.published) + ' ET</small></li>'; }).join("");
    $("brief").hidden = state.channel !== "All" || !!terms.length;

    // today strip
    var today = stories.filter(function (s) { return s.is_today && filt(s) && s !== lead; });
    $("todayGrid").innerHTML = today.slice(0, state.todayShown).map(function (s, i) { return slate(s, i, now); }).join("") || '<p class="empty">No stories on this channel today.</p>';
    $("todayGrid").scrollLeft = 0;
    $("todayCount").textContent = today.length + " stories";
    $("todayMore").hidden = today.length <= state.todayShown;
    bindTilt();

    // archive grouped by day
    var earlier = stories.filter(function (s) { return !s.is_today && filt(s) && s !== lead; }).slice(0, state.earlierShown);
    var days = [], byDay = {};
    earlier.forEach(function (s) { var k = s.local_date; if (!byDay[k]) { byDay[k] = []; days.push(k); } byDay[k].push(s); });
    $("earlierList").innerHTML = days.map(function (k) {
      var d = dt(k + "T12:00:00");
      return '<div class="day"><div class="day-h"><b>' + d.toLocaleDateString("en-US", { weekday: "long" }) + '</b><span>' + d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ' · ' + byDay[k].length + ' stories</span></div><div>' +
        byDay[k].map(function (s) {
          return '<a class="row" href="' + esc(s.url) + '" target="_blank" rel="noopener"' + (img(s) ? ' data-img="' + esc(img(s)) + '"' : '') + '><span class="rd">' + timeET(s.published) + '</span><span class="ro">' + esc(s.outlet) + '</span><span class="rt">' + esc(s.title) + (img(s) ? '<i class="cam" title="Has a photo"></i>' : '') + '</span><span class="rc">' + esc(s.channel) + '</span></a>';
        }).join("") + '</div></div>';
    }).join("") || '<p class="empty">No earlier stories on this channel.</p>';
    var allEarlier = stories.filter(function (s) { return !s.is_today && filt(s) && s !== lead; }).length;
    $("earlierCount").textContent = allEarlier + " stories";
    $("earlierMore").hidden = allEarlier <= state.earlierShown;

    if (first) {
      var srcs = D.sources.map(function (s) { var extra = s.google_news_links_from_minor_outlets_skipped ? ", " + s.google_news_links_from_minor_outlets_skipped + " Google News links from minor outlets skipped" : ""; return '<li class="' + (s.ok ? "" : "bad") + '">' + esc(s.source) + ": " + (s.ok ? s.items + " items" + extra : "failed") + '</li>'; }).join("");
      $("sources").innerHTML = '<h3>Sources in this snapshot · ' + dateET(D.generated_at) + ', ' + timeET(D.generated_at) + ' ET</h3><ul>' + srcs + '</ul><p style="margin-top:10px">Channels are assigned by keywords in each headline. Google News links open through Google News and redirect to the outlet.</p>';
    }
    first = false;
  }

  function slate(s, i, now) {
    var has = !!img(s), n = '<span class="num">' + pad(i + 1) + '</span>';
    var inner = '<span class="s-ch">' + esc(s.channel) + '</span><h3>' + esc(s.title) + '</h3>' + (s.summary ? '<p>' + esc(s.summary) + '</p>' : '') +
      '<span class="meta"><b>' + esc(s.outlet) + '</b><span>' + timeET(s.published) + ' ET · ' + ago(s.published, now) + '</span></span>';
    return '<a class="slate' + (has ? ' hasph' : '') + '" href="' + esc(s.url) + '" target="_blank" rel="noopener">' +
      (has ? '<span class="ph"><img src="' + esc(img(s)) + '" alt="" loading="lazy" referrerpolicy="no-referrer"></span>' + n + '<span class="in">' + inner + '</span>' : n + inner) + '</a>';
  }

  function moveNeedle() {
    var band = $("channels"), on = band.querySelector('.ch[aria-selected="true"]'), nd = $("needle");
    if (!on) return;
    nd.style.transform = "translateX(" + (on.offsetLeft + on.offsetWidth / 2 - 1) + "px)";
    if (band.scrollWidth > band.clientWidth) band.scrollTo({ left: on.offsetLeft - band.clientWidth / 2 + on.offsetWidth / 2, behavior: reduce ? "auto" : "smooth" });
  }
  window.addEventListener("resize", moveNeedle);

  // static burst on channel change
  var cv = $("static"), cx = cv.getContext("2d");
  function staticBurst() {
    if (reduce) return;
    var w = cv.width = Math.ceil(innerWidth / 3), h = cv.height = Math.ceil(innerHeight / 3), t0 = performance.now();
    cv.classList.add("on");
    (function f(t) {
      var im = cx.createImageData(w, h), d = im.data;
      for (var i = 0; i < d.length; i += 4) { var v = Math.random() * 255; d[i] = v; d[i + 1] = v * .62; d[i + 2] = v * .32; d[i + 3] = Math.random() < .5 ? 90 : 0; }
      cx.putImageData(im, 0, 0);
      if (t - t0 < 260) requestAnimationFrame(f); else cv.classList.remove("on");
    })(t0);
  }

  // slate tilt + light
  function bindTilt() {
    if (reduce || !hover) return;
    Array.prototype.forEach.call(document.querySelectorAll(".slate"), function (c) {
      c.addEventListener("pointermove", function (e) { var r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height; c.style.setProperty("--ry", ((x - .5) * 10).toFixed(1) + "deg"); c.style.setProperty("--rx", ((.5 - y) * 10).toFixed(1) + "deg"); c.style.setProperty("--lx", x * 100 + "%"); c.style.setProperty("--ly", y * 100 + "%"); });
      c.addEventListener("pointerleave", function () { c.style.setProperty("--ry", "0deg"); c.style.setProperty("--rx", "0deg"); });
    });
  }

  // drag to scroll the strip
  var strip = $("todayGrid"), down = null;
  strip.addEventListener("pointerdown", function (e) { if (e.pointerType !== "mouse") return; down = { x: e.clientX, l: strip.scrollLeft, moved: false }; });
  window.addEventListener("pointermove", function (e) { if (!down) return; var dx = e.clientX - down.x; if (Math.abs(dx) > 5) { down.moved = true; strip.classList.add("drag"); } if (down.moved) strip.scrollLeft = down.l - dx; });
  window.addEventListener("pointerup", function () { if (down && down.moved) setTimeout(function () { strip.classList.remove("drag"); }, 0); down = null; });
  function stepStrip(dir) { var c = strip.querySelector(".slate"); strip.scrollBy({ left: dir * (c ? c.offsetWidth + 18 : 300), behavior: reduce ? "auto" : "smooth" }); }
  $("stripPrev").addEventListener("click", function () { stepStrip(-1); });
  $("stripNext").addEventListener("click", function () { stepStrip(1); });

  // archive cursor preview
  var peek = $("peek"), pimg = peek.querySelector("img"), px = 0, py = 0, tx = 0, ty = 0, raf = 0;
  if (hover) {
    $("earlierList").addEventListener("pointerover", function (e) { var r = e.target.closest(".row"); if (r && r.dataset.img) { if (pimg.getAttribute("src") !== r.dataset.img) pimg.src = r.dataset.img; peek.classList.add("on"); } else if (!r || !r.dataset.img) peek.classList.remove("on"); });
    $("earlierList").addEventListener("pointerleave", function () { peek.classList.remove("on"); });
    window.addEventListener("pointermove", function (e) { tx = e.clientX + 24; ty = e.clientY - 90; if (!raf) raf = requestAnimationFrame(movePeek); });
  }
  function movePeek() { raf = 0; px += (tx - px) * (reduce ? 1 : .2); py += (ty - py) * (reduce ? 1 : .2); peek.style.transform = "translate3d(" + px.toFixed(1) + "px," + py.toFixed(1) + "px,0) rotate(" + Math.max(-6, Math.min(6, (tx - px) * .05)).toFixed(2) + "deg)"; if (Math.abs(tx - px) > .5 || Math.abs(ty - py) > .5) raf = requestAnimationFrame(movePeek); }

  // hero parallax
  if (!reduce) window.addEventListener("scroll", function () { var i = document.querySelector(".lead .ph img"); if (i && scrollY < innerHeight * 1.2) i.style.setProperty("--py", (scrollY * .25).toFixed(1) + "px"); }, { passive: true });

  var sInput = $("snnSearch"), sClear = $("snnSearchClear"), st;
  sInput.addEventListener("input", function () { clearTimeout(st); st = setTimeout(function () { state.q = sInput.value.trim(); state.todayShown = 12; state.earlierShown = 30; sClear.hidden = !state.q; var y = window.scrollY; render(); window.scrollTo(0, y); }, 140); });
  sClear.addEventListener("click", function () { sInput.value = ""; state.q = ""; sClear.hidden = true; render(); sInput.focus(); });
  $("todayMore").addEventListener("click", function () { state.todayShown += 12; render(); });
  $("earlierMore").addEventListener("click", function () { state.earlierShown += 30; render(); });

  setHH();
  if (location.protocol.indexOf("http") === 0) {
    fetch("data/snn.json", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && (!D || j.generated_at > D.generated_at)) D = j; render(); }).catch(function () { render(); });
  } else render();
})();
