/* Bubble Watch front end. Renders the snapshot in data/bubble-data.js (window.BUBBLE_DATA).
   Tries a fresh fetch of data/bubble.json when served over http; falls back to the bundled snapshot. */
(function () {
  var TZ = "America/New_York";
  var D = window.BUBBLE_DATA || null;
  var state = { stockKey: "change_pct", tokenCat: "all", tokenShown: 25, newsShown: 15 , stockSort: null, stockDir: -1, tokenSort: null, tokenDir: -1 };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function timeET(s) { return new Date(s).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }); }
  function dateET(s, o) { return new Date(s).toLocaleDateString("en-US", Object.assign({ month: "short", day: "numeric", timeZone: TZ }, o || {})); }
  function pct(v, d) { if (v == null || isNaN(v)) return "n/a"; d = d == null ? 2 : d; return (v > 0 ? "+" : v < 0 ? "-" : "") + Math.abs(v).toFixed(d) + "%"; }
  function cls(v) { return v == null ? "flat" : v > 0.05 ? "up" : v < -0.05 ? "down" : "flat"; }
  function money(v) {
    if (v == null) return "n/a";
    var a = Math.abs(v);
    if (a >= 1e12) return "$" + (v / 1e12).toFixed(2) + "T";
    if (a >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return "$" + (v / 1e6).toFixed(1) + "M";
    if (a >= 1e3) return "$" + (v / 1e3).toFixed(0) + "K";
    return "$" + v.toFixed(0);
  }
  function price(v) {
    if (v == null) return "n/a";
    if (v >= 1000) return "$" + v.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
    if (v >= 1) return "$" + v.toFixed(2);
    if (v >= 0.01) return "$" + v.toFixed(4);
    return "$" + v.toPrecision(3);
  }
  function heatClass(v, steps) {
    if (v == null) return "h-z";
    var a = Math.abs(v);
    if (a < steps[0]) return "h-z";
    var lvl = a < steps[1] ? 1 : a < steps[2] ? 2 : 3;
    return (v < 0 ? "h-n" : "h-p") + lvl;
  }
  function spark(values, w, h) {
    values = (values || []).filter(function (x) { return x != null; });
    if (values.length < 2) return "";
    var min = Math.min.apply(null, values), max = Math.max.apply(null, values), rng = max - min || 1;
    var pts = values.map(function (v, i) {
      var x = (i / (values.length - 1)) * (w - 4) + 2;
      var y = h - 3 - ((v - min) / rng) * (h - 6);
      return x.toFixed(1) + "," + y.toFixed(1);
    });
    var up = values[values.length - 1] >= values[0];
    var col = up ? "var(--up)" : "var(--down)";
    var last = pts[pts.length - 1].split(",");
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<polyline fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linejoin="round" points="' + pts.join(" ") + '"/>' +
      '<circle cx="' + last[0] + '" cy="' + last[1] + '" r="2.2" fill="' + col + '"/></svg>';
  }

  function legend(label, st) {
    return '<span>' + esc(label) + ':</span>' +
      '<i class="h-n3"></i><span>-' + st[2] + '% or worse</span>' +
      '<i class="h-n2"></i><span>-' + st[1] + '%</span>' +
      '<i class="h-n1"></i><span>-' + st[0] + '%</span>' +
      '<i class="h-z"></i><span>flat</span>' +
      '<i class="h-p1"></i><span>+' + st[0] + '%</span>' +
      '<i class="h-p2"></i><span>+' + st[1] + '%</span>' +
      '<i class="h-p3"></i><span>+' + st[2] + '% or better</span>';
  }

  function renderTape() {
    var items = [];
    D.stocks.items.forEach(function (s) { items.push('<span class="tp"><b>' + esc(s.symbol) + '</b>' + price(s.price) + '<span class="' + cls(s.change_pct) + '">' + pct(s.change_pct) + '</span></span>'); });
    D.tokens.items.slice(0, 15).forEach(function (t) { items.push('<span class="tp"><b>' + esc(t.symbol) + '</b>' + price(t.price) + '<span class="' + cls(t.change_24h_pct) + '">' + pct(t.change_24h_pct) + '</span></span>'); });
    $("tape").innerHTML = items.join("") + items.join("");
    var tl = document.querySelector(".tape-label");
    if (tl) tl.textContent = live.cg ? "TOKENS LIVE · STOCKS SNAPSHOT" : "SNAPSHOT · NOT LIVE";
  }

  function renderStamp() {
    var st = D.stocks.items[0];
    var mt = st ? st.market_time : D.generated_at;
    var tok = D.tokens.items[0];
    var ll = liveLabel();
    $("stamp").innerHTML = (ll ? '<b class="is-live"><i></i>Tokens live · stocks snapshot</b>' : '<b>Snapshot · not live</b>') + (ll ? '<div class="live-line">' + ll + '</div>' : '') +
      '<div>Stocks: close ' + dateET(mt, { weekday: "short" }) + ', ' + timeET(mt) + ' ET</div>' +
      (tok && tok.last_updated ? '<div>Tokens: ' + dateET(tok.last_updated) + ', ' + timeET(tok.last_updated) + ' ET</div>' : '') +
      '<div>Built: ' + dateET(D.generated_at) + ', ' + timeET(D.generated_at) + ' ET</div>';
  }

  function renderKpis() {
    var s = D.stocks.items;
    var upN = s.filter(function (x) { return x.change_pct > 0; }).length;
    var idx = D.stocks.index;
    var t = D.tokens.items;
    var tcap = t.reduce(function (a, x) { return a + (x.market_cap || 0); }, 0);
    var tUp = t.filter(function (x) { return x.change_24h_pct > 0; }).length;
    var m = D.money;
    $("kpis").innerHTML =
      '<div class="kpi"><div class="k">AI stocks up today</div><div class="v">' + upN + ' <span style="color:var(--muted);font-size:.55em">of ' + s.length + '</span></div><div class="s">Last session vs previous close</div></div>' +
      '<div class="kpi"><div class="k">S&amp;P 500, 1 day</div><div class="v ' + cls(idx && idx.change_pct) + '">' + (idx ? pct(idx.change_pct) : "n/a") + '</div><div class="s">' + (idx ? idx.price.toLocaleString("en-US") + ' · 1 month ' + pct(idx.change_1m_pct) : '') + '</div></div>' +
      '<div class="kpi"><div class="k">AI tokens tracked</div><div class="v">' + t.length + '</div><div class="s">Combined market cap ' + money(tcap) + ' · ' + tUp + ' up in 24h</div></div>' +
      '<div class="kpi"><div class="k">2026 capex guidance</div><div class="v">' + esc(m.in.headline) + '</div><div class="s">Four clouds, total capex, not AI only</div></div>';
  }

  function renderMoney() {
    var m = D.money;
    function rows(r) {
      return r.map(function (x) { return '<tr><td class="c">' + esc(x.company) + '</td><td class="v">' + esc(x.value) + '</td><td class="d">' + esc(x.detail) + '</td></tr>'; }).join("");
    }
    $("moneyGrid").innerHTML =
      '<div class="money in"><div class="tag">Money in</div><div class="big">' + esc(m.in.headline) + '</div><div class="lbl">' + esc(m.in.label) + ' · ' + esc(m.in.range) + '</div><div class="qual">' + esc(m.in.qualifier) + '</div><table>' + rows(m.in.rows) + '</table></div>' +
      '<div class="money back"><div class="tag">Money back</div><div class="big" style="font-size:clamp(34px,4.4vw,56px);line-height:1.05">Q3 2026<br>cloud sales</div><div class="qual">' + esc(m.back.qualifier) + '</div><table>' + rows(m.back.rows) + '</table></div>' +
      '<div class="money-foot">The two sides are not a ratio: the left is a full year of guided capital spending, the right is one quarter of reported cloud sales. Midpoints are used where a company gave a range. ' + esc(m.note) + '</div>';
  }

  var STOCK_STEPS = { change_pct: [0.5, 2, 5], change_5d_pct: [1, 5, 12], change_1m_pct: [2, 8, 20] };
  var STOCK_LABEL = { change_pct: "1 day", change_5d_pct: "5 days", change_1m_pct: "1 month" };


  // ---------- column sorting (click a column header; click again to flip) ----------
  function sortRows(arr, key, dir) {
    if (!key) return arr;
    return arr.slice().sort(function (a, b) {
      var x = a[key], y = b[key];
      if (typeof x === "string" || typeof y === "string") return dir * String(x || "").localeCompare(String(y || ""));
      x = (x == null || isNaN(x)) ? -Infinity : Number(x); y = (y == null || isNaN(y)) ? -Infinity : Number(y);
      return dir * (x - y);
    });
  }
  function markSort(tableId, key, dir) {
    Array.prototype.forEach.call($(tableId).querySelectorAll("th[data-sort]"), function (th) {
      var on = th.getAttribute("data-sort") === key;
      th.classList.toggle("sorted", on);
      th.setAttribute("aria-sort", on ? (dir < 0 ? "descending" : "ascending") : "none");
      var ind = th.querySelector(".sind");
      if (!ind) { ind = document.createElement("span"); ind.className = "sind"; th.appendChild(ind); }
      ind.textContent = on ? (dir < 0 ? " \u25BC" : " \u25B2") : "";
    });
  }
  function bindSort(tableId, which, rerender) {
    Array.prototype.forEach.call($(tableId).querySelectorAll("th[data-sort]"), function (th) {
      th.tabIndex = 0; th.setAttribute("role", "button");
      function go() {
        var k = th.getAttribute("data-sort");
        if (state[which + "Sort"] === k) state[which + "Dir"] = -state[which + "Dir"];
        else { state[which + "Sort"] = k; state[which + "Dir"] = (k === "symbol" || k === "name" || k === "group") ? 1 : -1; }
        rerender();
      }
      th.addEventListener("click", go);
      th.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
  }

  function renderStocks() {
    var key = state.stockKey;
    var items = D.stocks.items.slice().sort(function (a, b) { return (b[key] || 0) - (a[key] || 0); });
    $("stockHeat").innerHTML = items.map(function (s) {
      return '<div class="tile ' + heatClass(s[key], STOCK_STEPS[key]) + '" style="--m:' + Math.min(1, Math.sqrt(Math.abs(s[key] || 0) / (STOCK_STEPS[key][2] * 1.6))).toFixed(3) + '" title="' + esc(s.name) + '"><div><div class="sym">' + esc(s.symbol) + '</div><div class="nm">' + esc(s.name) + '</div></div><div class="pc">' + pct(s[key]) + '</div></div>';
    }).join("");
    var st = STOCK_STEPS[key];
    $("stockLegend").innerHTML = legend(STOCK_LABEL[key] + " change", st);
    var tb = $("stockTable").querySelector("tbody");
    var stockRows = sortRows(D.stocks.items, state.stockSort, state.stockDir);
    markSort("stockTable", state.stockSort, state.stockDir);
    tb.innerHTML = stockRows.map(function (s) {
      var h = s.history.slice(-30).map(function (b) { return b.close; });
      return '<tr><td class="sym">' + esc(s.symbol) + '</td><td class="c-name">' + esc(s.name) + '</td><td class="muted c-group">' + esc(s.group) + '</td>' +
        '<td class="num">' + price(s.price) + '</td>' +
        '<td class="num ' + cls(s.change_pct) + '">' + pct(s.change_pct) + '</td>' +
        '<td class="num c-5d ' + cls(s.change_5d_pct) + '">' + pct(s.change_5d_pct) + '</td>' +
        '<td class="num ' + cls(s.change_1m_pct) + '">' + pct(s.change_1m_pct) + '</td>' +
        '<td class="spark-c">' + spark(h, 120, 34) + '</td></tr>';
    }).join("");
    var first = D.stocks.items[0];
    $("stockNote").textContent = "Source: Yahoo Finance chart endpoint (public, unofficial, no key). Prices are the last regular-session price at the close on " +
      (first ? dateET(first.market_time, { weekday: "long", month: "long" }) + ", " + timeET(first.market_time) + " ET" : "the snapshot time") +
      ". 1 day = vs previous close. Sparklines show the last 30 daily closes. Snapshot, not live.";
  }

  function tokenList() {
    var t = D.tokens.items;
    if (state.tokenCat !== "all") t = t.filter(function (x) { return x.categories.indexOf(state.tokenCat) >= 0; });
    return t;
  }
  function renderTokens() {
    var t = tokenList();
    $("tokenHeat").innerHTML = t.slice(0, 32).map(function (x) {
      return '<div class="tile ' + heatClass(x.change_24h_pct, [1, 4, 10]) + '" style="--m:' + Math.min(1, Math.sqrt(Math.abs(x.change_24h_pct || 0) / 16)).toFixed(3) + '" title="' + esc(x.name) + '"><span class="sz">' + money(x.market_cap) + '</span><div><div class="sym">' + esc(x.symbol) + '</div><div class="nm">' + esc(x.name) + '</div></div><div class="pc">' + pct(x.change_24h_pct) + '</div></div>';
    }).join("");
    $("tokenLegend").innerHTML = legend("24h change, top " + Math.min(32, t.length) + " by market cap", [1, 4, 10]);
    var tb = $("tokenTable").querySelector("tbody");
    t = sortRows(t, state.tokenSort, state.tokenDir);
    markSort("tokenTable", state.tokenSort, state.tokenDir);
    tb.innerHTML = t.slice(0, state.tokenShown).map(function (x, i) {
      return '<tr><td class="muted c-rank">' + (i + 1) + '</td><td><div class="tok">' + (x.image_local ? '<img src="' + esc(x.image_local) + '" alt="">' : '') + '<span class="sym">' + esc(x.symbol) + '</span><span class="muted">' + esc(x.name) + '</span></div></td>' +
        '<td class="num">' + price(x.price) + '</td>' +
        '<td class="num ' + cls(x.change_24h_pct) + '">' + pct(x.change_24h_pct) + '</td>' +
        '<td class="num c-7d ' + cls(x.change_7d_pct) + '">' + pct(x.change_7d_pct) + '</td>' +
        '<td class="num">' + money(x.market_cap) + '</td>' +
        '<td class="num c-vol">' + money(x.volume_24h) + '</td>' +
        '<td class="spark-c">' + spark(x.sparkline_7d, 120, 34) + '</td></tr>';
    }).join("");
    $("tokenMore").hidden = t.length <= state.tokenShown;
  }

  function renderDex() {
    var items = D.dex.items;
    var m = D.dex.meta || {};
    $("dexMeta").textContent = (m.tokenCount ? m.tokenCount + " tokens in meta" : "") + (m.marketCapChange && m.marketCapChange.h24 != null ? " · meta market cap 24h " + pct(m.marketCapChange.h24) : "");
    $("dexGrid").innerHTML = items.map(function (x) {
      return '<a class="dx" href="' + esc(x.url || "#") + '" target="_blank" rel="noopener"><div class="top"><span class="sym">' + esc(x.symbol) + '</span><span class="chain">' + esc(x.chain) + (x.other_chains ? " +" + x.other_chains.length : "") + '</span></div>' +
        '<div class="nm">' + esc(x.name) + '</div>' +
        '<div class="row"><span>Price</span><span>' + price(parseFloat(x.price_usd)) + '</span></div>' +
        '<div class="row"><span>24h</span><span class="' + cls(x.change_24h_pct) + '">' + pct(x.change_24h_pct) + '</span></div>' +
        '<div class="row"><span>Market cap</span><span>' + money(x.market_cap) + '</span></div>' +
        '<div class="row"><span>Liquidity</span><span>' + money(x.liquidity_usd) + '</span></div></a>';
    }).join("");
  }

  function renderNews() {
    var n = D.news.items;
    var now = new Date(D.generated_at);
    var day = n.filter(function (x) { return x.published && (now - new Date(x.published)) <= 864e5; }).length;
    var outlets = {}; n.forEach(function (x) { outlets[x.outlet] = 1; });
    $("newsStats").innerHTML =
      '<div class="ns"><b>' + n.length + '</b><span>headlines in snapshot</span></div>' +
      '<div class="ns"><b>' + day + '</b><span>in the last 24 hours</span></div>' +
      '<div class="ns"><b>' + Object.keys(outlets).length + '</b><span>outlets</span></div>';
    $("newsCount").textContent = "Newest first · counts are headline counts, not a sentiment score";
    $("newsList").innerHTML = n.slice(0, state.newsShown).map(function (x) {
      return '<a class="nrow" href="' + esc(x.url) + '" target="_blank" rel="noopener"><span class="nd">' + (x.published ? dateET(x.published) + ' · ' + timeET(x.published) + ' ET' : '') + '</span><span class="no">' + esc(x.outlet) + '</span><span class="nt">' + esc(x.title) + '</span></a>';
    }).join("");
    $("newsMore").hidden = n.length <= state.newsShown;
  }

  function renderSources() {
    $("sources").innerHTML = '<h3>Data sources in this snapshot</h3><ul>' + D.sources.map(function (s) {
      return '<li class="' + (s.ok ? "" : "bad") + '">' + esc(s.source) + ": " + (s.ok ? (s.items != null ? s.items + " items" : "ok") : "unavailable in this snapshot") + '</li>';
    }).join("") + '</ul><p style="margin:12px 0 0">Informational only, not financial advice.</p>';
  }

  function bindSeg(id, attr, cb) {
    Array.prototype.forEach.call($(id).querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () {
        Array.prototype.forEach.call($(id).querySelectorAll("button"), function (x) { x.setAttribute("aria-pressed", "false"); });
        b.setAttribute("aria-pressed", "true");
        cb(b.getAttribute(attr));
      });
    });
  }


  // ---------- live token refresh (CoinGecko + DexScreener public APIs, CORS open) ----------
  // Updates AI token and onchain token prices in the browser. Stocks stay on the snapshot (Yahoo blocks browser requests).
  var live = { at: null, cg: false, dex: false, busy: false };
  function cgUrl(cat) {
    return "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&category=" + cat + "&order=market_cap_desc&per_page=100&page=1&sparkline=true&price_change_percentage=24h,7d,30d";
  }
  function liveTokens() {
    return Promise.all(["artificial-intelligence", "ai-agents"].map(function (cat) {
      return fetch(cgUrl(cat)).then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
    })).then(function (lists) {
      var byId = {};
      lists.forEach(function (l) { l.forEach(function (c) { byId[c.id] = c; }); });
      var n = 0;
      D.tokens.items.forEach(function (t) {
        var c = byId[t.id]; if (!c) return;
        n++;
        t.price = c.current_price; t.market_cap = c.market_cap; t.volume_24h = c.total_volume;
        t.change_24h_pct = c.price_change_percentage_24h_in_currency != null ? c.price_change_percentage_24h_in_currency : c.price_change_percentage_24h;
        t.change_7d_pct = c.price_change_percentage_7d_in_currency;
        t.last_updated = c.last_updated;
        var sp = (c.sparkline_in_7d || {}).price || [];
        if (sp.length) { var step = Math.max(1, Math.floor(sp.length / 42)); t.sparkline_7d = sp.filter(function (_, i) { return i % step === 0; }).map(function (x) { return Math.round(x * 1e8) / 1e8; }); }
      });
      D.tokens.items.sort(function (a, b) { return (b.market_cap || 0) - (a.market_cap || 0); });
      live.cg = n > 0;
    }).catch(function () { live.cg = false; });
  }
  function liveDex() {
    return fetch("https://api.dexscreener.com/metas/meta/v1/ai").then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }).then(function (d) {
      var pairs = d.pairs || [], n = 0;
      D.dex.items.forEach(function (x) {
        var best = null;
        pairs.forEach(function (p) {
          if ((p.baseToken || {}).address !== x.address || p.chainId !== x.chain) return;
          var liq = (p.liquidity || {}).usd || 0;
          if (!best || liq > ((best.liquidity || {}).usd || 0)) best = p;
        });
        if (!best) return;
        n++;
        x.price_usd = best.priceUsd;
        x.change_24h_pct = (best.priceChange || {}).h24;
        x.market_cap = best.marketCap;
        x.liquidity_usd = (best.liquidity || {}).usd || 0;
        x.volume_24h = (best.volume || {}).h24;
      });
      if (d.marketCapChange) D.dex.meta = Object.assign({}, D.dex.meta || {}, { marketCapChange: d.marketCapChange, tokenCount: d.tokenCount || (D.dex.meta || {}).tokenCount });
      live.dex = n > 0;
    }).catch(function () { live.dex = false; });
  }
  function refreshLive(manual) {
    if (live.busy || !D) return Promise.resolve();
    live.busy = true;
    var btn = $("liveRefresh"); if (btn) { btn.disabled = true; btn.classList.add("busy"); }
    return Promise.all([liveTokens(), liveDex()]).then(function () {
      live.busy = false;
      if (live.cg || live.dex) live.at = new Date();
      renderTape(); renderStamp(); renderKpis(); renderTokens(); renderDex();
      if (btn) {
        btn.disabled = false; btn.classList.remove("busy");
        btn.classList.toggle("ok", !!(live.cg || live.dex));
        if (manual && !(live.cg || live.dex)) btn.lastChild.textContent = "Live refresh unavailable";
        else btn.lastChild.textContent = "Refresh token prices";
      }
    });
  }
  function liveLabel() {
    if (!live.at) return "";
    var parts = []; if (live.cg) parts.push("CoinGecko"); if (live.dex) parts.push("DexScreener");
    return "Live tokens: " + parts.join(" + ") + ", " + live.at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }) + " ET";
  }

  function render() {
    if (!D) { document.querySelector("main").innerHTML = "<p>No snapshot found. Run scripts/fetch_bubble.py.</p>"; return; }
    renderTape(); renderStamp(); renderKpis(); renderMoney(); renderStocks(); renderTokens(); renderDex(); renderNews(); renderSources();
  }

  bindSort("stockTable", "stock", renderStocks);
  bindSort("tokenTable", "token", renderTokens);
  bindSeg("stockPeriod", "data-k", function (k) { state.stockKey = k; renderStocks(); });
  bindSeg("tokenCat", "data-k", function (k) { state.tokenCat = k; state.tokenShown = 25; renderTokens(); });
  $("tokenMore").addEventListener("click", function () { state.tokenShown += 25; renderTokens(); });
  $("newsMore").addEventListener("click", function () { state.newsShown += 20; renderNews(); });
  if ($("liveRefresh")) $("liveRefresh").addEventListener("click", function () { refreshLive(true); });

  if (location.protocol.indexOf("http") === 0) {
    fetch("data/bubble.json", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (j && (!D || j.generated_at > D.generated_at)) D = j;
      render();
      refreshLive(false);
    }).catch(function () { render(); });
  } else {
    render();
  }
})();
