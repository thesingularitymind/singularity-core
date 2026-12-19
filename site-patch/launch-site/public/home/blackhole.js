// Ray-marched Schwarzschild black hole: gravitational lensing, photon ring,
// Doppler-boosted accretion disk. Renders to any <canvas data-bh>.
(function(){
const VS=`attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
const FS=`precision highp float;
uniform vec2 uRes;uniform float uTime;uniform vec2 uCenter;uniform float uScale;
uniform vec3 uHot;uniform vec3 uMid;uniform vec3 uCool;uniform float uIncl;uniform float uExposure;
uniform float uJet;uniform vec3 uJetCol;uniform float uSteps;uniform float uInfall;uniform float uRing;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 float a=hash(i),b=hash(i+vec2(1,0)),c=hash(i+vec2(0,1)),d=hash(i+vec2(1,1));
 return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*noise(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}
vec3 stars(vec3 d){vec3 c=vec3(0.);
 for(int k=0;k<2;k++){float s=k==0?180.:420.;
  vec2 uv=vec2(atan(d.z,d.x),asin(clamp(d.y,-1.,1.)))*s;
  vec2 id=floor(uv),f=fract(uv)-.5;float h=hash(id+float(k)*17.);
  if(h>.993){float b=(h-.985)/.015;float dd=length(f);c+=vec3(.85,.9,1.)*b*smoothstep(.35,.0,dd)*(k==0?1.:.5);}}
 return c;}
void main(){
 vec2 uv=(gl_FragCoord.xy-uCenter)/uScale;
 float camR=26.;
 vec3 ro=vec3(0.,camR*sin(uIncl),-camR*cos(uIncl));
 vec3 fw=normalize(-ro);vec3 rt=normalize(cross(fw,vec3(0,1,0)));vec3 up=cross(rt,fw);
 float fov=1./1.55;
 vec3 rd=normalize(fw*fov+rt*uv.x+up*uv.y);
 vec3 pos=ro,dir=rd;
 vec3 hv=cross(pos,dir);float h2=dot(hv,hv);
 vec3 col=vec3(0.);float alpha=0.;
 float Rin=3.1,Rout=15.;
 
 for(int i=0;i<220;i++){
  if(float(i)>uSteps) break;
  float r2=dot(pos,pos);float r=sqrt(r2);
  if(r<.98){alpha=1.;break;}
  if(r>60.&&dot(pos,dir)>0.) break;
  float dt=clamp(r*.09,.02,.9);
  vec3 acc=-1.5*h2*pos/(r2*r2*r);
  vec3 np=pos+dir*dt+.5*acc*dt*dt;
  // disk crossing
  if(pos.y*np.y<0.){
   float t=-pos.y/(np.y-pos.y);vec3 hit=mix(pos,np,t);
   float hr=length(hit.xz);
   if(hr>Rin&&hr<Rout){
    float ang=atan(hit.z,hit.x);
    float rot=uTime*.35/pow(hr/6.,1.5);
    float n1=fbm(vec2(hr*1.15,(ang+rot)*2.4));
    float n2=fbm(vec2(hr*3.1,(ang+rot)*5.0+3.));
    float dens=pow(n1*.7+n2*.4,1.3)*1.5;
    float edge=smoothstep(Rin,Rin+.35,hr)*smoothstep(Rout,Rout-5.,hr);
    dens*=edge;
    float temp=pow(Rin/hr,.75);
    vec3 dc=mix(uCool,uMid,smoothstep(.25,.6,temp));dc=mix(dc,uHot,smoothstep(.6,1.,temp));
    // Doppler beaming: orbital velocity direction
    vec3 vel=normalize(cross(vec3(0,1,0),hit));
    float beta=.5*sqrt(3./hr);
    float dop=1./(1.-beta*dot(vel,-dir)*2.2);
    dop=clamp(dop,.35,2.6);
    float g=sqrt(max(1.-1./hr,.01));
    float I=dens*temp*temp*1.6*pow(dop,3.2)*g;
    col+=dc*I*(1.-alpha);
    // the near side of the disk occludes what is behind it
   }
  }
  // relativistic jet along axis
  if(uJet>0.){float ax=length(pos.xz);float j=exp(-ax*ax*1.4)*exp(-abs(pos.y)*.18);col+=uJetCol*j*dt*.08*uJet*(1.-alpha);}
  pos=np;dir=normalize(dir+acc*dt);
  if(uRing>0.){float rr2=sqrt(dot(pos,pos));float ph=exp(-pow((rr2-1.5)*7.,2.));col+=mix(uMid,uHot,.7)*ph*dt*uRing*(1.-alpha);}
 }
 if(alpha<1.){col+=stars(dir)*(1.-alpha);}
 col=vec3(1.)-exp(-col*uExposure);
 col=pow(col,vec3(.92));
 gl_FragColor=vec4(col,1.);
}`;
function compile(gl,t,src){const s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))console.error(gl.getShaderInfoLog(s));return s;}
function hex(h){h=h.trim().replace('#','');if(h.length===3)h=h.split('').map(c=>c+c).join('');return [0,2,4].map(i=>parseInt(h.substr(i,2),16)/255);}
window.initBlackHoles=function(){
 document.querySelectorAll('canvas[data-bh]').forEach(cv=>{
  const gl=cv.getContext('webgl',{antialias:false,preserveDrawingBuffer:true});
  if(!gl){console.error('no webgl');return;}
  const pr=gl.createProgram();gl.attachShader(pr,compile(gl,gl.VERTEX_SHADER,VS));gl.attachShader(pr,compile(gl,gl.FRAGMENT_SHADER,FS));gl.linkProgram(pr);gl.useProgram(pr);
  const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  const loc=gl.getAttribLocation(pr,'p');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  const U=n=>gl.getUniformLocation(pr,n);
  const d=cv.dataset;
  const q=parseFloat(d.quality||'0.6');
  function size(){const w=cv.clientWidth,h=cv.clientHeight;cv.width=Math.max(1,Math.round(w*q));cv.height=Math.max(1,Math.round(h*q));gl.viewport(0,0,cv.width,cv.height);}
  size();addEventListener('resize',size);
  const t0=performance.now();
  const hot=hex(d.hot||'#FFF4DE'),mid=hex(d.mid||'#FF9A3D'),cool=hex(d.cool||'#B33A08'),jet=hex(d.jetcol||'#9B8CFF');
  function draw(t){
   gl.uniform2f(U('uRes'),cv.width,cv.height);
   gl.uniform1f(U('uTime'),t);
   gl.uniform2f(U('uCenter'),cv.width*parseFloat(d.cx||'0.5'),cv.height*(1-parseFloat(d.cy||'0.5')));
   gl.uniform1f(U('uScale'),cv.height*parseFloat(d.scale||'0.42'));
   gl.uniform3fv(U('uHot'),hot);gl.uniform3fv(U('uMid'),mid);gl.uniform3fv(U('uCool'),cool);
   gl.uniform1f(U('uIncl'),parseFloat(d.incl||'0.13'));
   gl.uniform1f(U('uExposure'),parseFloat(d.exposure||'1.0'));
   gl.uniform1f(U('uJet'),parseFloat(d.jet||'0'));
   gl.uniform3fv(U('uJetCol'),jet);
   gl.uniform1f(U('uSteps'),parseFloat(d.steps||'220'));
   gl.drawArrays(gl.TRIANGLES,0,3);
  }
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animate=d.animate==='1'&&!reduce;
  draw(parseFloat(d.t||'3'));
  if(animate){(function loop(){draw(parseFloat(d.t||'3')+(performance.now()-t0)/1000);requestAnimationFrame(loop);})();}
 });
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>window.initBlackHoles());else window.initBlackHoles();
})();
