/* Jobs redesign. Same snapshot, same filters; the filter is a sentence. */
(function(){
  "use strict";
  var SNAP = window.JOBS_SNAPSHOT || null;
  var $ = function(s, r){ return (r||document).querySelector(s); };
  var $$ = function(s, r){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); };
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var hover = window.matchMedia && matchMedia("(hover:hover)").matches;
  var io = new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ e.target.classList.add("in"); io.unobserve(e.target);} }); }, {threshold:.12});
  $$(".rv").forEach(function(el){ io.observe(el); });
  var BREAKIN = {
    research: {title:"Research", text:"Labs hire researchers and research engineers who can turn ideas into experiments and ship them.", tips:["Publish or open-source something real: a paper, a replication, a training run write-up.","Show strong math and ML fundamentals, and be ready to explain your experiments in depth.","Research engineer roles often weigh strong software and systems skills as much as papers."]},
    engineering: {title:"Engineering", text:"The biggest lane. Software, ML, security and infrastructure engineers who build and scale AI products.", tips:["Build with model APIs: agents, evals, retrieval. Put the code and a short write-up on GitHub.","Be fluent in one backend stack and comfortable reading other people's code.","Prepare for practical coding interviews and system design."]},
    robotics: {title:"Robotics", text:"Humanoid, robot learning, autonomy and drone companies hiring across hardware and software.", tips:["Show hands-on work: a robot project, simulation results, or teleoperation and data collection experience.","Learn the stack: ROS, controls, perception, and robot learning frameworks.","Hardware roles value CAD, electronics and test experience you can show."]},
    compute: {title:"Compute and infra", text:"Data centers, GPU clouds and chip companies that power model training and inference.", tips:["Know GPUs, networking and distributed training or inference at a systems level.","Chip roles look for RTL, verification, physical design or compiler experience.","Data center roles span electrical, mechanical, cooling and construction engineering."]},
    safety: {title:"Safety and policy", text:"AI safety, alignment, trust and safety, and public policy teams at labs and policy organizations.", tips:["Write clearly about real safety or policy questions and share it publicly.","Fellowships and residencies are a common way in for career switchers.","Policy roles value government, legal or research experience."]},
    design: {title:"Design", text:"Product, brand and motion designers shaping how people use AI.", tips:["Build a portfolio with case studies that show the problem, your process and the outcome.","Design AI-native interactions: chat, agents, voice, and generative tools.","Show you can prototype, not just mock up."]},
    product: {title:"Product", text:"Product managers who decide what gets built and why.", tips:["Ship something and write about the decisions behind it.","Learn how models behave: evals, latency, cost and failure modes.","Technical PM roles expect comfort with APIs and data."]},
    gtm: {title:"Go-to-market", text:"Sales, marketing, partnerships, customer success and forward deployed roles.", tips:["Learn the product deeply enough to demo it and explain it to a technical buyer.","Forward deployed roles blend engineering with customer work.","Show results: pipeline, revenue, launches or campaigns."]},
    ops: {title:"Operations", text:"Operations, program management, recruiting, supply chain and manufacturing roles that keep AI companies running.", tips:["Show you can run a process end to end and improve it with data.","Program and technical program manager roles value cross-team coordination.","Manufacturing and supply chain roles are growing fast at robotics and compute companies."]},
    nontech: {title:"Non-technical", text:"Finance, legal, people, communications and other roles that every AI company needs.", tips:["Highlight experience at fast-moving startups or in regulated fields.","Show comfort with AI tools in your own workflow.","Many of these teams hire for judgment and clarity as much as credentials."]}
  };
  var IC = {
    research: '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="4.2"/><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(120 12 12)"/>',
    engineering: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
    robotics: '<rect x="5" y="9" width="14" height="10" rx="2"/><path d="M12 9V5M9 5h6"/><circle cx="9.5" cy="14" r="1.3"/><circle cx="14.5" cy="14" r="1.3"/>',
    compute: '<rect x="7" y="7" width="10" height="10"/><path d="M4 10h3M4 14h3M17 10h3M17 14h3M10 4v3M14 4v3M10 17v3M14 17v3"/>',
    safety: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    design: '<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M13 8l3 3"/>',
    product: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12l9 5 9-5M3 16l9 5 9-5"/>',
    gtm: '<path d="M4 14v-4l12-5v14z"/><path d="M16 8h3v8h-3M7 14l1 6h3l-1-5"/>',
    ops: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
    nontech: '<rect x="4" y="8" width="16" height="12" rx="1.5"/><path d="M9 8V5h6v3M4 13h16"/>'
  };
  function icon(id){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + (IC[id] || IC.engineering) + '</svg>'; }
  function fmt(n){ return (n||0).toLocaleString("en-US"); }
  function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function initials(name){ return name.replace(/[^A-Za-z0-9 ]/g,"").split(/\s+/).filter(Boolean).slice(0,2).map(function(w){return w[0];}).join("").toUpperCase(); }
  function parseDay(s){ if(!s) return null; var p=s.split("-"); return new Date(Date.UTC(+p[0], (+p[1]||1)-1, +p[2]||1)); }
  var MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  function fmtDate(s){ var d=parseDay(s); if(!d) return ""; return MONTHS[d.getUTCMonth()]+" "+d.getUTCDate()+", "+d.getUTCFullYear(); }
  function countUp(el, target){ if (!el) return; if (reduce){ el.textContent = fmt(target); return; } var t0=null, dur=1200; function step(ts){ if(!t0) t0=ts; var p=Math.min(1,(ts-t0)/dur), e=1-Math.pow(1-p,3); el.textContent=fmt(Math.round(target*e)); if(p<1) requestAnimationFrame(step); } requestAnimationFrame(step); }

  // auto-size a select to its chosen option's text
  var meas = document.createElement("span"); meas.style.cssText = "position:absolute;visibility:hidden;white-space:pre;left:-9999px"; document.body.appendChild(meas);
  function fit(sel){ var cs = getComputedStyle(sel); meas.style.font = cs.font; meas.style.letterSpacing = cs.letterSpacing; var o = sel.options[sel.selectedIndex]; meas.textContent = o ? o.text : ""; sel.style.width = Math.ceil(meas.getBoundingClientRect().width + 44) + "px"; }

  function start(data){
    var jobs = data.jobs || [], cats = data.categories || [];
    var catLabel = {}; cats.forEach(function(c){ catLabel[c.id]=c.label; });
    var snapDate = new Date(data.generatedAt);
    var cosWithJobs = {}; jobs.forEach(function(j){ cosWithJobs[j.company]=1; });
    var weekAgo = new Date(snapDate.getTime() - 7*864e5);
    countUp($("#sJobs"), jobs.length); countUp($("#sCos"), Object.keys(cosWithJobs).length);
    countUp($("#sRemote"), jobs.filter(function(j){ return j.remote; }).length);
    countUp($("#sNew"), jobs.filter(function(j){ var d=parseDay(j.posted); return d && d >= weekAgo && d <= new Date(snapDate.getTime()+864e5); }).length);
    $("#sWhen").textContent = "Snapshot " + data.generatedLabel;

    var catCount = {}; jobs.forEach(function(j){ catCount[j.category]=(catCount[j.category]||0)+1; });
    var maxCat = Math.max.apply(null, cats.map(function(c){ return catCount[c.id]||0; }));
    var grid = $("#catgrid");
    var tips = $("#breakin");
    grid.innerHTML = cats.map(function(c,i){
      var n = catCount[c.id]||0;
      return '<button type="button" class="ct" data-cat="'+c.id+'" aria-pressed="false" style="--h:'+(maxCat?Math.max(3,Math.round(100*n/maxCat)):0)+'%">'+
        '<span class="ct-ico" aria-hidden="true">'+icon(c.id)+'</span><span class="ct-n">'+String(i+1).padStart(2,"0")+'</span>'+
        '<span class="ct-l">'+esc(c.label)+'</span><span class="ct-c"><b>'+fmt(n)+'</b> roles</span><span class="ct-bar" aria-hidden="true"></span></button>';
    }).join("");
    tips.innerHTML = cats.map(function(c){
      var b = BREAKIN[c.id] || {title:c.label, text:"", tips:[]};
      return '<div class="bt" data-cat="'+c.id+'"><div class="bt-k"><span class="ct-ico" aria-hidden="true">'+icon(c.id)+'</span>How to break in</div><h3>'+esc(b.title)+'</h3><p>'+esc(b.text)+'</p><ul>'+b.tips.map(function(t){return '<li>'+esc(t)+'</li>';}).join("")+'</ul></div>';
    }).join("");

    var fCompany=$("#fCompany"), fCat=$("#fCat"), fLoc=$("#fLoc"), fRemote=$("#fRemote"), q=$("#q"), sort=$("#sort");
    var compCounts = {}; jobs.forEach(function(j){ compCounts[j.company]=(compCounts[j.company]||0)+1; });
    Object.keys(compCounts).sort(function(a,b){return a.localeCompare(b);}).forEach(function(c){ fCompany.insertAdjacentHTML("beforeend", '<option value="'+esc(c)+'">'+esc(c)+'</option>'); });
    cats.forEach(function(c){ fCat.insertAdjacentHTML("beforeend", '<option value="'+c.id+'">'+esc(c.label)+'</option>'); });
    var locCounts = {}; jobs.forEach(function(j){ (j.cities||[]).concat(j.countries||[]).forEach(function(l){ locCounts[l]=(locCounts[l]||0)+1; }); });
    Object.keys(locCounts).sort(function(a,b){ return locCounts[b]-locCounts[a]; }).slice(0,60).forEach(function(l){ fLoc.insertAdjacentHTML("beforeend", '<option value="'+esc(l)+'">'+esc(l)+'</option>'); });
    

    var state = {q:"", company:"", cat:"", loc:"", remote:false, sort:"new", shown:25, shownCats:{}};
    function matches(j){
      if (state.company && j.company !== state.company) return false;
      if (state.cat && j.category !== state.cat) return false;
      if (state.remote && !j.remote) return false;
      if (state.loc){ var all=(j.cities||[]).concat(j.countries||[]); if (all.indexOf(state.loc) < 0) return false; }
      if (state.q){ var hay = (j.title+" "+j.company+" "+(j.department||"")+" "+(j.location||"")).toLowerCase(); var terms = state.q.toLowerCase().split(/\s+/).filter(Boolean); for (var i=0;i<terms.length;i++) if (hay.indexOf(terms[i]) < 0) return false; }
      return true;
    }
    var lastShown = 0;
    function renderList(){
      var list = jobs.filter(matches), s = state.sort;
      list.sort(function(a,b){ if (s==="company") return a.company.localeCompare(b.company) || (b.posted||"").localeCompare(a.posted||""); if (s==="title") return a.title.localeCompare(b.title); return (b.posted||"").localeCompare(a.posted||""); });
      $("#rCount").textContent = fmt(list.length); $("#rCountHero").textContent = fmt(list.length);
      var groups = {}, order = [], PER = 5;
      list.forEach(function(j){ (groups[j.category] = groups[j.category] || []).push(j); });
      var catIds = cats.map(function(c){ return c.id; });
      order = Object.keys(groups).sort(function(x, y){ var ix = catIds.indexOf(x), iy = catIds.indexOf(y); return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy); });
      var totalBy = {}; order.forEach(function(cid){ totalBy[cid] = groups[cid].length; groups[cid] = groups[cid].slice(0, state.shownCats[cid] || PER); });
      var k = 0;
      $("#jobList").innerHTML = order.map(function(cid){
        var gi = cats.findIndex(function(c){ return c.id === cid; });
        var more = totalBy[cid] - groups[cid].length;
        return '<div class="grp" data-cat="' + cid + '"><div class="grp-h"><span class="ct-ico" aria-hidden="true">' + icon(cid) + '</span><h3>' + esc(catLabel[cid] || cid) + '</h3><span class="grp-c">' + fmt(groups[cid].length) + (groups[cid].length < totalBy[cid] ? ' of ' + fmt(totalBy[cid]) : '') + ' roles</span>' + (more > 0 ? '<button type="button" class="grp-more" data-more="' + cid + '" aria-label="Show more in ' + esc(catLabel[cid] || cid) + '"><span class="gm-long">Show more in ' + esc(catLabel[cid] || cid) + '</span><span class="gm-short">More</span> <span aria-hidden="true">&darr;</span></button>' : '') + '</div><div class="grp-list">' +
          groups[cid].map(function(j){
            var i = k++;
            var loc = (j.cities && j.cities.length) ? j.cities.slice(0,2).join(" / ") + (j.cities.length>2 ? " +"+(j.cities.length-2) : "") : (j.location||"");
            var anim = i >= lastShown ? ' in" style="animation-delay:'+Math.min(400,(i-lastShown)*25)+'ms' : '';
            return '<a class="job'+anim+'" href="'+esc(j.url)+'" target="_blank" rel="noopener"><div class="co"><span class="av">'+esc(initials(j.company))+'</span><b>'+esc(j.company)+'</b></div>'+
              '<div><h3>'+esc(j.title)+'</h3><div class="meta">'+(j.department?'<span>'+esc(j.department.split(" / ")[0])+'</span>':'')+(loc?'<span>'+esc(loc)+'</span>':'')+(j.remote?'<span class="rem">Remote</span>':'')+'</div></div>'+
              '<div class="right"><span class="date">'+(j.posted?'Posted '+fmtDate(j.posted):'')+'</span><span class="apply">Apply on '+esc(j.company)+' &rarr;</span></div></a>';
          }).join("") + '</div></div>';
      }).join("") || '<div class="empty">No roles match these filters. Try clearing one.</div>';
      lastShown = k;
      var left = order.reduce(function(a, cid){ return a + Math.max(0, totalBy[cid] - groups[cid].length); }, 0);
      $("#moreBtn").style.display = left > 0 ? "inline-flex" : "none";
      $("#moreBtn").textContent = "Show " + PER + " more per category (" + fmt(left) + " left)";
      var chips=[];
      if (state.q) chips.push(["q", 'Search: "'+state.q+'"']); if (state.company) chips.push(["company", state.company]); if (state.cat) chips.push(["cat", catLabel[state.cat]]); if (state.loc) chips.push(["loc", state.loc]); if (state.remote) chips.push(["remote", "Remote"]);
      $("#activeChips").innerHTML = chips.map(function(c){ return '<span class="chip">'+esc(c[1])+' <button type="button" data-clear="'+c[0]+'" aria-label="Remove filter">&times;</button></span>'; }).join("");
    }
    var hoverCat = "";
    function renderLanes(){
      var tip = hoverCat || state.cat;
      $$(".ct", grid).forEach(function(b){ b.classList.toggle("on", b.dataset.cat === state.cat); b.setAttribute("aria-pressed", b.dataset.cat === state.cat); });
      $$(".bt").forEach(function(b){ b.classList.toggle("on", b.dataset.cat === (tip || "engineering")); });
      fCat.value = state.cat;
    }
    var ranked = Object.keys(compCounts).map(function(c){ return [c, compCounts[c]]; }).sort(function(a,b){ return b[1]-a[1]; });
    var maxC = ranked.length ? ranked[0][1] : 1, showAll = false;
    $("#hiringSub").textContent = ranked.length + " companies.";
    function renderHiring(){
      var rows = showAll ? ranked : ranked.slice(0, 36);
      $("#hiring").innerHTML = rows.map(function(r){ var fs = 15 + Math.sqrt(r[1]/maxC) * 61; return '<button type="button" data-co="'+esc(r[0])+'" class="'+(state.company===r[0]?"on":(state.company?"dimc":""))+'" style="--fs:'+fs.toFixed(1)+'px">'+esc(r[0])+'<sup>'+fmt(r[1])+'</sup></button>'; }).join("") +
        (ranked.length > 36 ? '<button type="button" id="hiringMore" class="cm">'+(showAll?"Show fewer":"+ "+(ranked.length-36)+" more")+'</button>' : "");
    }
    function sync(){ renderLanes(); renderList(); renderHiring(); fCompany.value = state.company; fLoc.value = state.loc; }

    var t;
    q.addEventListener("input", function(){ clearTimeout(t); t=setTimeout(function(){ state.q=q.value.trim(); state.shown=25; state.shownCats={}; lastShown=0; renderList(); }, 120); });
    fCompany.addEventListener("change", function(){ state.company=fCompany.value; state.shown=25; state.shownCats={}; lastShown=0; sync(); });
    fCat.addEventListener("change", function(){ state.cat=fCat.value; state.shown=25; state.shownCats={}; lastShown=0; sync(); });
    fLoc.addEventListener("change", function(){ state.loc=fLoc.value; state.shown=25; state.shownCats={}; lastShown=0; sync(); });
    fRemote.addEventListener("change", function(){ state.remote=fRemote.checked; $("#fRemoteWrap").classList.toggle("on", state.remote); state.shown=25; state.shownCats={}; lastShown=0; renderList(); });
    sort.addEventListener("change", function(){ state.sort=sort.value; lastShown=0; renderList(); });
    $("#moreBtn").addEventListener("click", function(){ order0().forEach(function(cid){ state.shownCats[cid] = (state.shownCats[cid] || 5) + 5; }); renderList(); });
    function order0(){ return cats.map(function(c){ return c.id; }).concat(Object.keys(state.shownCats)); }
    $("#jobList").addEventListener("click", function(e){ var b = e.target.closest(".grp-more"); if (!b) return; var cid = b.dataset.more; state.shownCats[cid] = (state.shownCats[cid] || 5) + 10; renderList(); });
    function laneAct(b){ state.cat = state.cat===b.dataset.cat ? "" : b.dataset.cat; state.shown=25; state.shownCats={}; lastShown=0; sync(); }
    grid.addEventListener("click", function(e){ var b=e.target.closest(".ct"); if(b) laneAct(b); });
    grid.addEventListener("keydown", function(e){ var b=e.target.closest(".ct"); if(b && (e.key==="Enter"||e.key===" ")){ e.preventDefault(); laneAct(b); } });
    if (hover) {
      grid.addEventListener("pointerover", function(e){ var b=e.target.closest(".ct"); if(b && hoverCat!==b.dataset.cat){ hoverCat=b.dataset.cat; renderLanes(); } });
      grid.addEventListener("pointerleave", function(){ hoverCat=""; renderLanes(); });
    }
    grid.addEventListener("focusin", function(e){ var b=e.target.closest(".ct"); if(b){ hoverCat=b.dataset.cat; renderLanes(); } });
    grid.addEventListener("focusout", function(){ hoverCat=""; renderLanes(); });
    $("#hiring").addEventListener("click", function(e){
      if (e.target.closest("#hiringMore")){ showAll=!showAll; renderHiring(); return; }
      var b=e.target.closest("button[data-co]"); if(!b) return;
      state.company = state.company===b.dataset.co ? "" : b.dataset.co; state.shown=25; state.shownCats={}; lastShown=0; sync();
    });
    $("#activeChips").addEventListener("click", function(e){
      var b=e.target.closest("button[data-clear]"); if(!b) return; var k=b.dataset.clear;
      if (k==="q"){ state.q=""; q.value=""; } if (k==="company") state.company=""; if (k==="cat") state.cat=""; if (k==="loc") state.loc="";
      if (k==="remote"){ state.remote=false; fRemote.checked=false; $("#fRemoteWrap").classList.remove("on"); }
      lastShown=0; sync();
    });
    $("#clearBtn").addEventListener("click", function(){ state.q=""; state.company=""; state.cat=""; state.loc=""; state.remote=false; q.value=""; fRemote.checked=false; $("#fRemoteWrap").classList.remove("on"); state.shown=25; state.shownCats={}; lastShown=0; sync(); });
    
    
    sync(); renderSources(data);
  }

  function renderSources(data){
    var comps = data.companies||[], byAts = {};
    comps.forEach(function(c){ if(c.ats && c.ats!=="none"){ byAts[c.ats]=byAts[c.ats]||{ok:0,n:0,jobs:0}; byAts[c.ats].n++; if(c.status==="ok"){byAts[c.ats].ok++; byAts[c.ats].jobs+=c.count;} } });
    var names={greenhouse:"Greenhouse",ashby:"Ashby",lever:"Lever",workable:"Workable"};
    $("#srcgrid").innerHTML = Object.keys(byAts).map(function(a){ var x=byAts[a]; return '<div><b>'+names[a]+'</b><span>'+x.ok+' of '+x.n+' boards responded &middot; '+fmt(x.jobs)+' roles</span></div>'; }).join("");
    $("#feedTable tbody").innerHTML = comps.map(function(c){
      var st = c.status==="ok" ? (c.count>0 ? '<span class="ok">OK</span>' : '<span class="bad">Responded, 0 roles</span>') : '<span class="bad">'+esc(c.status==="unavailable"?"No public feed":"Failed")+(c.reason?": "+esc(c.reason):"")+'</span>';
      return '<tr><td>'+esc(c.name)+'</td><td>'+esc(c.ats==="none"?"none":(names[c.ats]||c.ats)+" / "+c.slug)+'</td><td>'+st+'</td><td>'+fmt(c.count)+'</td></tr>';
    }).join("");
  }

  if (SNAP) start(SNAP);
  else fetch("data/jobs-snapshot.json").then(function(r){ return r.json(); }).then(start).catch(function(){ $("#jobList").innerHTML = '<div class="empty">Could not load the jobs snapshot. Run scripts/fetch_jobs.py.</div>'; });
})();
