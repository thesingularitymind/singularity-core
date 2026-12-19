(function(){
  "use strict";
  var SNAP = window.JOBS_SNAPSHOT || null;
  var $ = function(s, r){ return (r||document).querySelector(s); };
  var $$ = function(s, r){ return Array.prototype.slice.call((r||document).querySelectorAll(s)); };

  // Menu
  var mb = $("#menuBtn");
  if (mb) mb.addEventListener("click", function(){ var n=$("#navlinks"); var o=n.classList.toggle("open"); mb.setAttribute("aria-expanded", o?"true":"false"); });

  // Reveal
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

  function fmt(n){ return (n||0).toLocaleString("en-US"); }
  function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function initials(name){ return name.replace(/[^A-Za-z0-9 ]/g,"").split(/\s+/).filter(Boolean).slice(0,2).map(function(w){return w[0];}).join("").toUpperCase(); }
  function parseDay(s){ if(!s) return null; var p=s.split("-"); return new Date(Date.UTC(+p[0], (+p[1]||1)-1, +p[2]||1)); }
  var MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  function fmtDate(s){ var d=parseDay(s); if(!d) return ""; return MONTHS[d.getUTCMonth()]+" "+d.getUTCDate()+", "+d.getUTCFullYear(); }

  function start(data){
    var jobs = data.jobs || [];
    var cats = data.categories || [];
    var catLabel = {}; cats.forEach(function(c){ catLabel[c.id]=c.label; });
    var snapDate = new Date(data.generatedAt);

    // Hero stats
    var cosWithJobs = {};
    jobs.forEach(function(j){ cosWithJobs[j.company]=1; });
    var remote = jobs.filter(function(j){ return j.remote; }).length;
    var weekAgo = new Date(snapDate.getTime() - 7*864e5);
    var recent = jobs.filter(function(j){ var d=parseDay(j.posted); return d && d >= weekAgo && d <= new Date(snapDate.getTime()+864e5); }).length;
    countUp($("#sJobs"), jobs.length);
    countUp($("#sCos"), Object.keys(cosWithJobs).length);
    countUp($("#sRemote"), remote);
    countUp($("#sNew"), recent);
    $("#sWhen").textContent = "Snapshot " + data.generatedLabel;

    // Category tiles
    var catCount = {}; jobs.forEach(function(j){ catCount[j.category]=(catCount[j.category]||0)+1; });
    var maxCat = Math.max.apply(null, cats.map(function(c){ return catCount[c.id]||0; }));
    var grid = $("#catgrid");
    grid.innerHTML = cats.map(function(c,i){
      var n = catCount[c.id]||0;
      return '<button class="cat" data-cat="'+c.id+'" style="--w:'+(maxCat?Math.round(100*n/maxCat):0)+'%"><span class="n">'+String(i+1).padStart(2,"0")+'</span><b>'+fmt(n)+'</b><span class="l">'+esc(c.label)+'</span><span class="bar"></span></button>';
    }).join("");

    // Filters setup
    var fCompany=$("#fCompany"), fCat=$("#fCat"), fLoc=$("#fLoc"), fRemote=$("#fRemote"), q=$("#q"), sort=$("#sort");
    var compCounts = {};
    jobs.forEach(function(j){ compCounts[j.company]=(compCounts[j.company]||0)+1; });
    Object.keys(compCounts).sort(function(a,b){return a.localeCompare(b);}).forEach(function(c){
      fCompany.insertAdjacentHTML("beforeend", '<option value="'+esc(c)+'">'+esc(c)+' ('+fmt(compCounts[c])+')</option>');
    });
    cats.forEach(function(c){ fCat.insertAdjacentHTML("beforeend", '<option value="'+c.id+'">'+esc(c.label)+' ('+fmt(catCount[c.id]||0)+')</option>'); });
    var locCounts = {};
    jobs.forEach(function(j){ (j.cities||[]).concat((j.countries||[]).map(function(c){return c;})).forEach(function(l){ locCounts[l]=(locCounts[l]||0)+1; }); });
    Object.keys(locCounts).sort(function(a,b){ return locCounts[b]-locCounts[a]; }).slice(0,60).forEach(function(l){
      fLoc.insertAdjacentHTML("beforeend", '<option value="'+esc(l)+'">'+esc(l)+' ('+fmt(locCounts[l])+')</option>');
    });

    var state = {q:"", company:"", cat:"", loc:"", remote:false, sort:"new", shown:25};

    function matches(j){
      if (state.company && j.company !== state.company) return false;
      if (state.cat && j.category !== state.cat) return false;
      if (state.remote && !j.remote) return false;
      if (state.loc){ var all=(j.cities||[]).concat(j.countries||[]); if (all.indexOf(state.loc) < 0) return false; }
      if (state.q){
        var hay = (j.title+" "+j.company+" "+(j.department||"")+" "+(j.location||"")).toLowerCase();
        var terms = state.q.toLowerCase().split(/\s+/).filter(Boolean);
        for (var i=0;i<terms.length;i++) if (hay.indexOf(terms[i]) < 0) return false;
      }
      return true;
    }

    function renderBreakin(){
      var id = state.cat || "engineering";
      var b = BREAKIN[id]; if(!b) return;
      var n = catCount[id]||0;
      $("#breakin").innerHTML = '<div><div class="lbl">How to break in</div><h3>'+esc(b.title)+'</h3><p style="margin-top:10px;color:var(--muted);font-size:14px">'+fmt(n)+' open roles in this snapshot</p></div><div><p>'+esc(b.text)+'</p><ul>'+b.tips.map(function(t){return '<li>'+esc(t)+'</li>';}).join("")+'</ul></div>';
    }

    function renderList(){
      var list = jobs.filter(matches);
      var s = state.sort;
      list.sort(function(a,b){
        if (s==="company") return a.company.localeCompare(b.company) || (b.posted||"").localeCompare(a.posted||"");
        if (s==="title") return a.title.localeCompare(b.title);
        return (b.posted||"").localeCompare(a.posted||"");
      });
      $("#rCount").textContent = fmt(list.length);
      var slice = list.slice(0, state.shown);
      var html = slice.map(function(j){
        var loc = (j.cities && j.cities.length) ? j.cities.slice(0,2).join(" / ") + (j.cities.length>2 ? " +"+(j.cities.length-2) : "") : (j.location||"");
        return '<a class="job" href="'+esc(j.url)+'" target="_blank" rel="noopener">'+
          '<div><div class="co"><span class="av">'+esc(initials(j.company))+'</span><b>'+esc(j.company)+'</b>'+(j.department?'<span>&middot; '+esc(j.department.split(" / ")[0])+'</span>':'')+'</div>'+
          '<h3>'+esc(j.title)+'</h3>'+
          '<div class="meta"><span class="tag cat">'+esc(catLabel[j.category]||j.category)+'</span>'+(loc?'<span class="tag">'+esc(loc)+'</span>':'')+(j.remote?'<span class="tag rem">Remote</span>':'')+'</div></div>'+
          '<div class="right"><span class="date">'+(j.posted?'Posted '+fmtDate(j.posted):'')+'</span><span class="apply">Apply on '+esc(j.company)+' &rarr;</span></div>'+
        '</a>';
      }).join("");
      $("#jobList").innerHTML = html || '<div class="empty">No roles match these filters. Try clearing one.</div>';
      $("#moreBtn").style.display = list.length > state.shown ? "inline-flex" : "none";
      $("#moreBtn").textContent = "Show more roles (" + fmt(Math.max(0, list.length - state.shown)) + " left)";

      // chips
      var chips=[];
      if (state.q) chips.push(["q", 'Search: "'+state.q+'"']);
      if (state.company) chips.push(["company", state.company]);
      if (state.cat) chips.push(["cat", catLabel[state.cat]]);
      if (state.loc) chips.push(["loc", state.loc]);
      if (state.remote) chips.push(["remote", "Remote"]);
      $("#activeChips").innerHTML = chips.map(function(c){ return '<span class="chip">'+esc(c[1])+' <button type="button" data-clear="'+c[0]+'" aria-label="Remove filter">&times;</button></span>'; }).join("");
    }

    function renderCats(){
      $$(".cat", grid).forEach(function(b){ b.classList.toggle("on", b.dataset.cat===state.cat); });
      fCat.value = state.cat;
      renderBreakin();
    }

    // Who's hiring
    var ranked = Object.keys(compCounts).map(function(c){ return [c, compCounts[c]]; }).sort(function(a,b){ return b[1]-a[1]; });
    var maxC = ranked.length ? ranked[0][1] : 1;
    var showAll = false;
    function renderHiring(){
      var rows = showAll ? ranked : ranked.slice(0,10);
      $("#hiring").innerHTML = rows.map(function(r,i){
        return '<button type="button" data-co="'+esc(r[0])+'" class="'+(state.company===r[0]?"on":"")+'"><span class="fill" style="--w:'+Math.round(100*r[1]/maxC)+'%"></span><span class="rk">'+String(i+1).padStart(2,"0")+'</span><span class="nm">'+esc(r[0])+'</span><span class="ct">'+fmt(r[1])+'</span></button>';
      }).join("") + (ranked.length>10 ? '<button type="button" id="hiringMore" style="grid-template-columns:1fr;color:var(--accent);font-size:13.5px"><span>'+(showAll?"Show top 10":"Show all "+ranked.length+" companies")+'</span></button>' : "");
    }

    function sync(){ renderCats(); renderList(); renderHiring(); }

    // events
    var t;
    q.addEventListener("input", function(){ clearTimeout(t); t=setTimeout(function(){ state.q=q.value.trim(); state.shown=25; renderList(); }, 120); });
    fCompany.addEventListener("change", function(){ state.company=fCompany.value; state.shown=25; sync(); });
    fCat.addEventListener("change", function(){ state.cat=fCat.value; state.shown=25; sync(); });
    fLoc.addEventListener("change", function(){ state.loc=fLoc.value; state.shown=25; renderList(); });
    fRemote.addEventListener("change", function(){ state.remote=fRemote.checked; $("#fRemoteWrap").classList.toggle("on", state.remote); state.shown=25; renderList(); });
    sort.addEventListener("change", function(){ state.sort=sort.value; renderList(); });
    $("#moreBtn").addEventListener("click", function(){ state.shown += 25; renderList(); });
    grid.addEventListener("click", function(e){ var b=e.target.closest(".cat"); if(!b) return; state.cat = state.cat===b.dataset.cat ? "" : b.dataset.cat; state.shown=25; sync(); document.getElementById("openings").scrollIntoView({behavior:"smooth", block:"start"}); });
    $("#hiring").addEventListener("click", function(e){
      var more=e.target.closest("#hiringMore"); if(more){ showAll=!showAll; renderHiring(); return; }
      var b=e.target.closest("button[data-co]"); if(!b) return;
      state.company = state.company===b.dataset.co ? "" : b.dataset.co; fCompany.value=state.company; state.shown=25; sync();
    });
    $("#activeChips").addEventListener("click", function(e){
      var b=e.target.closest("button[data-clear]"); if(!b) return;
      var k=b.dataset.clear;
      if (k==="q"){ state.q=""; q.value=""; }
      if (k==="company"){ state.company=""; fCompany.value=""; }
      if (k==="cat"){ state.cat=""; fCat.value=""; }
      if (k==="loc"){ state.loc=""; fLoc.value=""; }
      if (k==="remote"){ state.remote=false; fRemote.checked=false; $("#fRemoteWrap").classList.remove("on"); }
      sync();
    });
    $("#clearBtn").addEventListener("click", function(){ state.q=""; state.company=""; state.cat=""; state.loc=""; state.remote=false; q.value=""; fCompany.value=""; fCat.value=""; fLoc.value=""; fRemote.checked=false; $("#fRemoteWrap").classList.remove("on"); state.shown=25; sync(); });

    sync();
    renderSources(data);
  }

  function renderSources(data){
    var comps = data.companies||[];
    var byAts = {};
    comps.forEach(function(c){ if(c.ats && c.ats!=="none"){ byAts[c.ats]=byAts[c.ats]||{ok:0,n:0,jobs:0}; byAts[c.ats].n++; if(c.status==="ok"){byAts[c.ats].ok++; byAts[c.ats].jobs+=c.count;} } });
    var names={greenhouse:"Greenhouse",ashby:"Ashby",lever:"Lever",workable:"Workable"};
    $("#srcgrid").innerHTML = Object.keys(byAts).map(function(a){ var x=byAts[a]; return '<div><b>'+names[a]+'</b><span>'+x.ok+' of '+x.n+' boards responded &middot; '+fmt(x.jobs)+' roles</span></div>'; }).join("");
    $("#feedTable tbody").innerHTML = comps.map(function(c){
      var st = c.status==="ok" ? (c.count>0 ? '<span class="ok">OK</span>' : '<span class="bad">Responded, 0 roles</span>') : '<span class="bad">'+esc(c.status==="unavailable"?"No public feed":"Failed")+(c.reason?": "+esc(c.reason):"")+'</span>';
      return '<tr><td>'+esc(c.name)+'</td><td>'+esc(c.ats==="none"?"none":(names[c.ats]||c.ats)+" / "+c.slug)+'</td><td>'+st+'</td><td>'+fmt(c.count)+'</td></tr>';
    }).join("");
  }

  function countUp(el, target){
    if (!el) return;
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce){ el.textContent = fmt(target); return; }
    var t0=null, dur=1100;
    function step(ts){ if(!t0) t0=ts; var p=Math.min(1,(ts-t0)/dur); var e=1-Math.pow(1-p,3); el.textContent=fmt(Math.round(target*e)); if(p<1) requestAnimationFrame(step); }
    requestAnimationFrame(step);
  }

  if (SNAP){ start(SNAP); }
  else {
    fetch("data/jobs-snapshot.json").then(function(r){ return r.json(); }).then(start).catch(function(){
      $("#jobList").innerHTML = '<div class="empty">Could not load the jobs snapshot. Run scripts/fetch_jobs.py.</div>';
    });
  }
})();
