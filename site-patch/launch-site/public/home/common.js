// infalling particles around the black hole (2D overlay). data-cx/cy are fractions, data-r is shadow radius in px-at-900h scaled
(function(){
function start(){
 document.querySelectorAll('canvas[data-infall]').forEach(cv=>{
  const ctx=cv.getContext('2d');const d=cv.dataset;let W,H,dpr;
  const N=parseInt(d.n||'420');
  const col=d.color||'255,170,90', col2=d.color2||'255,240,210';
  function size(){dpr=Math.min(devicePixelRatio||1,1.5);W=cv.clientWidth;H=cv.clientHeight;cv.width=W*dpr;cv.height=H*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);}
  size();addEventListener('resize',size);
  const ps=[];
  function spawn(p,init){p.r=init?(0.12+Math.random()*1.05):1.05+Math.random()*.2;p.a=Math.random()*Math.PI*2;p.s=.10+Math.random()*.25;p.sz=.5+Math.random()*1.4;p.life=0;return p;}
  for(let i=0;i<N;i++)ps.push(spawn({},true));
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let last=performance.now();
  function frame(now){
   const dt=Math.min(.05,(now-last)/1000);last=now;
   const cx=W*parseFloat(d.cx||'.5'), cy=H*parseFloat(d.cy||'.5');
   const R=H*parseFloat(d.r||'.2'); // event-horizon shadow radius in px
   const tilt=parseFloat(d.tilt||'.32');
   ctx.clearRect(0,0,W,H);
   for(const p of ps){
    const rr=p.r*R*3.6;
    // screen position with perspective flattening on the disk plane
    const x=cx+Math.cos(p.a)*rr, y=cy+Math.sin(p.a)*rr*tilt;
    const behind=Math.sin(p.a)<0;
    const distShadow=Math.hypot(x-cx,y-cy);
    if(!(behind&&distShadow<R*1.02)){
     const near=1-Math.min(1,(p.r-.1)/1.1);
     const tail=Math.min(.25,.02+near*.25);
     const x2=cx+Math.cos(p.a-tail)*Math.min(1.3,p.r+tail*.6)*R*3.6, y2=cy+Math.sin(p.a-tail)*Math.min(1.3,p.r+tail*.6)*R*3.6*tilt;
     const a=(.15+.75*near)*(behind?.55:1);
     const g=ctx.createLinearGradient(x2,y2,x,y);
     g.addColorStop(0,`rgba(${col},0)`);g.addColorStop(1,`rgba(${near>.6?col2:col},${a})`);
     ctx.strokeStyle=g;ctx.lineWidth=p.sz;ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x,y);ctx.stroke();
    }
    if(!reduce){p.r-=dt*(.03+ .09/Math.max(p.r,.15));p.a+=dt*(.25+.55/Math.max(p.r,.2));}
    if(p.r<.1)spawn(p,false);
   }
   if(!reduce)requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
 });
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
