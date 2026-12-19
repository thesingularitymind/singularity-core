/* SNN front end. Renders the snapshot in data/snn-data.js (window.SNN_DATA).
   Tries a fresh fetch of data/snn.json when served over http; falls back to the bundled snapshot. */
(function () {
  var TZ = "America/New_York";
  var CHANNEL_ORDER = ["Robots", "Models", "Compute", "Science", "Money", "Policy", "Driving", "Space"];
  var state = { channel: "All", q: "", todayShown: 12, earlierShown: 15 };
  var D = window.SNN_DATA || null;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function dt(s) { return new Date(s); }
  function timeET(s) { return dt(s).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }); }
  function dateET(s, opts) { return dt(s).toLocaleDateString("en-US", Object.assign({ month: "short", day: "numeric", timeZone: TZ }, opts || {})); }
  function ago(s, now) {
    var m = Math.round((now - dt(s)) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + "m ago";
    var h = Math.floor(m / 60);
    if (h < 24) return h + "h ago";
    return Math.floor(h / 24) + "d ago";
  }
  function img(s) { return s.image_local || s.image || ""; }

  function render() {
    if (!D) { document.querySelector("main").innerHTML = "<p>No snapshot found. Run scripts/fetch_snn.py.</p>"; return; }
    var now = new Date(D.generated_at);
    var stories = D.stories.slice();
    var byUrl = {}; stories.forEach(function (s) { byUrl[s.url] = s; });

    // ticker: newest 24
    var tk = stories.slice(0, 24).map(function (s) {
      return '<a class="tk" data-ch="' + esc(s.channel) + '" href="' + esc(s.url) + '" target="_blank" rel="noopener"><b>' + esc(s.channel) + '</b>' + esc(s.title) + '<time>' + esc(s.outlet) + ' · ' + ago(s.published, now) + '</time></a>';
    }).join("");
    $("ticker").innerHTML = tk + tk;

    // breaking
    if (D.breaking && byUrl[D.breaking.story_url]) {
      var b = byUrl[D.breaking.story_url];
      $("breaking").hidden = false;
      $("breakingTag").textContent = D.breaking.label;
      $("breakingLink").textContent = b.title;
      $("breakingLink").href = b.url;
      $("breakingMeta").textContent = b.outlet + " · " + timeET(b.published) + " ET · " + ago(b.published, now);
    }

    // masthead stats
    var todayLabel = dt(D.today_local + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
    $("mastStats").innerHTML =
      '<div class="stat"><b>' + D.counts.today + '</b><span>stories today</span></div>' +
      '<div class="stat"><b>' + D.counts.stories + '</b><span>last 10 days</span></div>' +
      '<div class="stat"><b>' + timeET(D.generated_at) + '</b><span>snapshot, ET</span></div>';
    $("todayTitle").textContent = "Today's stories · " + todayLabel;

    // channels
    var counts = {};
    stories.forEach(function (s) { counts[s.channel] = (counts[s.channel] || 0) + 1; });
    var chans = ["All"].concat(CHANNEL_ORDER.filter(function (c) { return counts[c]; }));
    $("channels").innerHTML = chans.map(function (c) {
      var n = c === "All" ? stories.length : counts[c];
      return '<button class="chip" role="tab" data-ch="' + esc(c) + '" aria-selected="' + (state.channel === c) + '"><i></i>' + esc(c) + '<small>' + n + '</small></button>';
    }).join("");
    Array.prototype.forEach.call($("channels").querySelectorAll(".chip"), function (btn) {
      btn.addEventListener("click", function () {
        state.channel = btn.getAttribute("data-ch"); state.todayShown = 12; state.earlierShown = 15;
        render();
        $("channels").scrollIntoView({ block: "nearest" });
      });
    });

    var terms = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    var matchQ = function (s) {
      if (!terms.length) return true;
      var hay = (s.title + " " + (s.outlet || "") + " " + (s.summary || "") + " " + (s.channel || "")).toLowerCase();
      return terms.every(function (t) { return hay.indexOf(t) !== -1; });
    };
    var filt = function (s) { return (state.channel === "All" || s.channel === state.channel) && matchQ(s); };
    var lead = byUrl[D.lead_url] || stories[0];
    var leadRow = $("leadRow");
    if (leadRow) leadRow.hidden = !!terms.length;
    if (state.channel !== "All" || terms.length) {
      var pool = stories.filter(filt);
      lead = pool.filter(function (s) { return s.is_today && img(s); })[0] || pool.filter(function (s) { return img(s); })[0] || pool[0] || lead;
    }

    // lead
    var L = $("lead");
    if (lead) {
      L.href = lead.url;
      L.setAttribute("data-ch", lead.channel);
      L.innerHTML =
        (img(lead) ? '<div class="ph"><img src="' + esc(img(lead)) + '" alt="" referrerpolicy="no-referrer"></div>' : '<div class="ph"></div>') +
        '<div class="bug"><div class="lower3"><span>' + (lead.is_today ? "Lead story · Today" : "Lead story") + '</span><span>' + esc(lead.channel) + '</span></div></div>' +
        '<div class="body"><h2>' + esc(lead.title) + '</h2>' +
        (lead.summary ? '<p>' + esc(lead.summary) + '</p>' : '') +
        '<div class="meta"><span><b>' + esc(lead.outlet) + '</b></span><span>' + dateET(lead.published) + ', ' + timeET(lead.published) + ' ET</span><span>' + ago(lead.published, now) + '</span>' +
        (img(lead) ? '<span class="credit">Photo: ' + esc(lead.outlet) + '</span>' : '') + '</div></div>';
    }

    // nightly brief placeholder: today's 5 newest, by time only
    $("briefDate").textContent = todayLabel + " · 5 newest today";
    var top5 = stories.filter(function (s) { return s.is_today; }).slice(0, 5);
    if (!top5.length) top5 = stories.slice(0, 5);
    $("briefList").innerHTML = top5.map(function (s) {
      return '<li><div><a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.title) + '</a><small>' + esc(s.outlet) + ' · ' + timeET(s.published) + ' ET · ' + esc(s.channel) + '</small></div></li>';
    }).join("");

    // today grid
    var today = stories.filter(function (s) { return s.is_today && filt(s) && s !== lead; });
    var todayVis = today.slice(0, state.todayShown);
    $("todayGrid").innerHTML = todayVis.map(card).join("") || '<p class="count">No stories in this channel today.</p>';
    $("todayCount").textContent = today.length + " stories";
    $("todayMore").hidden = today.length <= state.todayShown;

    // earlier list
    var earlier = stories.filter(function (s) { return !s.is_today && filt(s) && s !== lead; });
    $("earlierList").innerHTML = earlier.slice(0, state.earlierShown).map(function (s) {
      return '<a class="row" data-ch="' + esc(s.channel) + '" href="' + esc(s.url) + '" target="_blank" rel="noopener">' +
        '<span class="rd">' + dateET(s.published) + ' · ' + timeET(s.published) + '</span>' +
        '<span class="ro">' + esc(s.outlet) + '</span>' +
        '<span class="rt">' + esc(s.title) + '</span>' +
        '<span class="rc">' + esc(s.channel) + '</span></a>';
    }).join("") || '<p class="count" style="padding:14px 0">No earlier stories in this channel.</p>';
    $("earlierCount").textContent = earlier.length + " stories";
    $("earlierMore").hidden = earlier.length <= state.earlierShown;

    // sources
    var srcs = D.sources.map(function (s) {
      var extra = s.google_news_links_from_minor_outlets_skipped ? ", " + s.google_news_links_from_minor_outlets_skipped + " Google News links from minor outlets skipped" : "";
      return '<li class="' + (s.ok ? "" : "bad") + '">' + esc(s.source) + ": " + (s.ok ? s.items + " items" + extra : "failed") + '</li>';
    }).join("");
    $("sources").innerHTML = '<h3>Sources in this snapshot · ' + dateET(D.generated_at) + ', ' + timeET(D.generated_at) + ' ET</h3><ul>' + srcs + '</ul>' +
      '<p style="margin:12px 0 0">Channels are assigned by keywords in each headline. Google News links open through Google News and redirect to the outlet.</p>';
  }

  function card(s) {
    var now = new Date(D.generated_at);
    var has = !!img(s);
    return '<a class="card' + (has ? "" : " noph") + '" data-ch="' + esc(s.channel) + '" href="' + esc(s.url) + '" target="_blank" rel="noopener">' +
      (has ? '<div class="ph"><img src="' + esc(img(s)) + '" alt="" referrerpolicy="no-referrer"><div class="lower3"><span>' + esc(s.channel) + '</span></div></div>' : '') +
      '<div class="txt">' + (has ? '' : '<div class="chname">' + esc(s.channel) + '</div>') +
      '<h3>' + esc(s.title) + '</h3>' +
      (s.summary ? '<p>' + esc(s.summary) + '</p>' : '') +
      '<div class="meta"><b>' + esc(s.outlet) + '</b><span>' + timeET(s.published) + ' ET · ' + ago(s.published, now) + '</span></div></div></a>';
  }

  var sInput = $("snnSearch"), sClear = $("snnSearchClear"), st;
  if (sInput) {
    sInput.addEventListener("input", function () {
      clearTimeout(st);
      st = setTimeout(function () {
        state.q = sInput.value.trim(); state.todayShown = 12; state.earlierShown = 15;
        sClear.hidden = !state.q;
        var y = window.scrollY; render(); window.scrollTo(0, y);
      }, 120);
    });
    sClear.addEventListener("click", function () { sInput.value = ""; state.q = ""; sClear.hidden = true; render(); sInput.focus(); });
  }

  $("todayMore").addEventListener("click", function () { state.todayShown += 12; render(); });
  $("earlierMore").addEventListener("click", function () { state.earlierShown += 20; render(); });

  if (location.protocol.indexOf("http") === 0) {
    fetch("data/snn.json", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (j && (!D || j.generated_at > D.generated_at)) D = j;
      render();
    }).catch(function () { render(); });
  } else {
    render();
  }
})();
