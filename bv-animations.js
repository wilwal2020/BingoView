// ════════════════════════════════════════════════════════════════
// BINGOVIEW ANIMATIONS
// ════════════════════════════════════════════════════════════════
// The designs the user can pick between in Innstillinger, one set per moment
// (a number called, two away, bingo, …). index.html decides WHEN something
// happened and which design is picked; this file only knows how to draw it.
//
// The one contract that matters: an effect is handed an onLand callback, and
// index.html does not repaint the sheet until it is called. That is what lets
// a number jump off the paper and turn red as it lands. So onLand is called
// exactly once whatever happens: normally by the effect itself, otherwise when
// it is stopped, throws, or the phone is locked.
//
// "Original" is not in here. That is the set index.html already had, and it is
// also what plays if this file fails to load.
window.BVFX = (() => {
'use strict';

// ── Small helpers ──────────────────────────────────────────────
const clamp=(v,a=0,b=1)=>v<a?a:v>b?b:v, lerp=(a,b,t)=>a+(b-a)*t, seg=(t,a,b)=>clamp((t-a)/(b-a));
const rnd=(a=1,b)=>b===undefined?Math.random()*a:a+Math.random()*(b-a), pick=a=>a[Math.random()*a.length|0], sgn=()=>Math.random()<.5?-1:1;
const TAU=Math.PI*2, PI=Math.PI, sin=Math.sin, cos=Math.cos;
const E={in2:t=>t*t,in3:t=>t*t*t,out2:t=>1-(1-t)*(1-t),out3:t=>1-(1-t)**3,out5:t=>1-(1-t)**5,
  io:t=>t<.5?4*t*t*t:1-(-2*t+2)**3/2,ios:t=>.5-.5*cos(PI*t),
  back:(t,s=1.9)=>1+(s+1)*(t-1)**3+s*(t-1)**2,
  elastic:t=>t<=0?0:t>=1?1:2**(-9*t)*sin((t*9-.75)*TAU/3)+1, bump:t=>sin(PI*clamp(t))};

// ── The overlay ────────────────────────────────────────────────
// Two canvases with a layer of DOM actors between them, in viewport
// coordinates. Outside the sheet because .strip clips its own contents.
//
// Pixels are what a phone runs out of, so neither canvas is bigger than it has
// to be. The lower one only ever holds soft light and shade and is drawn at
// low resolution. The upper one covers just the part of the screen the running
// effects say they use (`area`, see add), and is a little coarser when that is
// the whole screen. If the phone still can't keep up, FX.low goes up a step.
const paper=document.getElementById('digital-paper'), ringWrap=document.getElementById('paper-ring-wrap'), scroller=document.getElementById('paper-canvas-wrap');
const layer=document.createElement('div');layer.id='bvx';layer.setAttribute('aria-hidden','true');
layer.innerHTML='<canvas></canvas><div class="bvx-dom"></div><canvas></canvas>';document.body.appendChild(layer);
const[cvU,dom,cvO]=layer.children, cu=cvU.getContext('2d'), co=cvO.getContext('2d');
const V={w:0,h:0,d:1,fs:22,base:.33};   // d: sharpness of the pre-drawn sprites; base: how far below the middle a digit's foot is, so drawn numbers sit exactly like the sheet's own
const FX={runs:[],raf:0,timer:0,last:0,mute:false,amp:1,low:0,moved:true,look:0};
const cutU={x:0,y:0,w:0,h:0,d:0}, cutO={x:0,y:0,w:0,h:0,d:0};   // the part of the screen each canvas covers
// Fewer pieces in the big showers on a phone that is struggling
const few=n=>Math.max(1,Math.round(n*[1,.7,.5][FX.low]));
// The shades of the game on screen, read off the sheet: m the colour of the
// newest number, l/ll lighter, d/dd darker, hl the highlight, on a called square.
const K={};
function shades(){
  const cs=getComputedStyle(paper),v=n=>cs.getPropertyValue(n).trim(),t=v('--t')||'#2a5688';if(K.m===t)return;
  const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)),mix=(a,b,p)=>{const x=rgb(a),y=rgb(b);return'#'+x.map((c,i)=>Math.round(c*p+y[i]*(1-p)).toString(16).padStart(2,'0')).join('');};
  const hl=v('--hl')||'#9cc5fb';
  Object.assign(K,{m:t,l:mix(t,'#ffffff',.74),ll:mix(t,'#ffffff',.42),d:mix(t,'#000000',.8),dd:mix(t,'#000000',.55),hl,hlr:rgb(hl).join(),on:v('--onf')||'#b8d5f9',card:v('--card')||'#fffaf2',ink:v('--dk')||'#14263d',ln:v('--ln')||'#d4d9dd'});
}
function fit(){
  shades();
  const w=window.innerWidth,h=window.innerHeight,d=Math.min(2,window.devicePixelRatio||1);
  const cell=paper.querySelector('.cell');if(cell)V.fs=parseFloat(getComputedStyle(cell).fontSize)||22;
  cu.save();cu.font="800 100px 'Nunito Sans',system-ui,sans-serif";const m=cu.measureText('0');cu.restore();if(m.fontBoundingBoxAscent)V.base=(m.fontBoundingBoxAscent-m.fontBoundingBoxDescent)/200;
  if(w===V.w&&h===V.h&&d===V.d)return;
  if(w!==V.w||d!==V.d)for(const k in cache)delete cache[k];
  Object.assign(V,{w,h,d});
}
// Lay a canvas over this part of the screen. Moving it is free, a new size is
// not, so sizes go up in steps and a bit too big is left alone.
function cover(cv,cut,x0,y0,x1,y1,d){
  x0=Math.max(0,Math.floor(x0));y0=Math.max(0,Math.floor(y0));x1=Math.min(V.w,Math.ceil(x1));y1=Math.min(V.h,Math.ceil(y1));
  if(x1<=x0||y1<=y0){x1=x0+1;y1=y0+1;}
  let w=Math.min(V.w,Math.ceil((x1-x0)/48)*48),h=Math.min(V.h,Math.ceil((y1-y0)/48)*48);
  if(cut.d===d&&cut.w>=w&&cut.h>=h&&cut.w*cut.h<=w*h*2.5&&cut.w<=V.w&&cut.h<=V.h){w=cut.w;h=cut.h;}
  const x=clamp(x0,0,V.w-w),y=clamp(y0,0,V.h-h);
  if(w!==cut.w||h!==cut.h||d!==cut.d){cv.width=Math.round(w*d);cv.height=Math.round(h*d);cv.style.width=w+'px';cv.style.height=h+'px';}
  if(x!==cut.x||y!==cut.y||w!==cut.w||h!==cut.h||d!==cut.d)cv.style.transform=`translate(${x}px,${y}px)`;
  Object.assign(cut,{x,y,w,h,d});
}

// ── Measuring ──────────────────────────────────────────────────
// Where something LIES, whatever is currently moving it: the sheet tilts and
// the squares hop while effects start on them, and a rect read mid-hop would
// pin the whole effect to the wrong place.
const moving=el=>el.getAnimations().some(a=>!a.transitionProperty);
// …or anything it lies in: the strips tilt into place when a sheet comes in,
// and a sign measured during that would stay as flat as the strip was then.
const swaying=(el,test=moving)=>{for(let e=el;e&&e!==scroller;e=e.parentElement)if(test(e))return true;return false;};
function docPos(el){let x=0,y=0;for(let e=el;e;e=e.offsetParent){x+=e.offsetLeft;y+=e.offsetTop;if(e!==el){x+=e.clientLeft;y+=e.clientTop;}}return[x,y];}
function layoutPos(el){const b=scroller.getBoundingClientRect(),[x,y]=docPos(scroller),[X,Y]=docPos(el);return[b.left-x-scroller.scrollLeft+X,b.top-y-scroller.scrollTop+Y];}
function R(el){
  let x,y,w,h;
  if(swaying(el)){[x,y]=layoutPos(el);w=el.offsetWidth;h=el.offsetHeight;}
  else{const b=el.getBoundingClientRect();x=b.left;y=b.top;w=b.width;h=b.height;}
  return{x,y,w,h,cx:x+w/2,cy:y+h/2,r:x+w,b:y+h};
}
function rowRect(row){const a=R(row[0]),b=R(row[8]);return{x:a.x,y:a.y,w:b.r-a.x,h:a.h,cx:(a.x+b.r)/2,cy:a.cy,r:b.r,b:a.b};}
// The part of the sheet you can actually see: it scrolls under the header.
function paperRect(){const r=R(paper),s=scroller.getBoundingClientRect(),y=Math.max(r.y,s.top),b=Math.max(y+1,Math.min(r.b,s.bottom,V.h));return{...r,y,b,h:b-y,cy:(y+b)/2,top:y-r.y,cut:r.b-b};}
const strips=()=>[...paper.querySelectorAll('.strip')];

// ── A run ──────────────────────────────────────────────────────
// Owns its nodes, animations, drawing and timers on one clock, so stopping it
// at any moment leaves nothing behind.
class Run{
  constructor(slot,dur,x){
    Object.assign(this,{slot,dur,x:x||null,t:0,q:[],anims:[],draws:[],ends:[],done:false,dx:0,dy:0,born:performance.now()});
    // Everything drawn on one row or square follows it if the sheet scrolls.
    this.anchor=x&&!/^(win|swap)$/.test(slot)?x.cell:null;
    if(this.anchor)this.home=layoutPos(this.anchor);
    FX.runs.push(this);wake();}
  get dom(){if(!this.box){this.box=document.createElement('div');this.box.className='bvx-run';dom.appendChild(this.box);}return this.box;}
  at(ms,fn){this.q.push({ms,fn});return this;}
  el(css,cls='',html=''){const e=document.createElement('div');e.className=cls;e.innerHTML=html;
    for(const k in css){const v=css[k];e.style[k]=typeof v==='number'&&!/opacity|zIndex/.test(k)?v+'px':v;}
    this.dom.appendChild(e);return e;}
  anim(el,kf,o){const a=el.animate(kf,{fill:'both',easing:'linear',...(typeof o==='number'?{duration:o}:o)});this.anims.push(a);return a;}
  css(el,k,v){el.style.setProperty(k,v);this.ends.push(()=>el.style.removeProperty(k));}
  draw(fn,z=5,f=null,lie=1e9){this.draws.push({fn,z,f,lie,run:this});return this;}   // z<0 goes under the DOM actors; f=[from,to] fades the layer away; from `lie` on it is drawn on the sheet itself, see below
  // The one-away sign stays for minutes, so it lies ON the sheet: a small canvas
  // of its own, centred on its square. The browser scrolls and tilts it along
  // with the paper, which no amount of moving it from here can keep up with.
  get sign(){if(this.pad)return this.pad;const cv=document.createElement('canvas'),d=V.d,e=this.x.miss[0],half=Math.ceil(this.x.r1.w*1.7+24);
    // Never past the edge of the page: it would let the page scroll sideways
    const[a,b]=docPos(scroller),[u,v]=docPos(e),[,q]=docPos(paper),cx=u-a+e.offsetWidth/2,cy=v+e.offsetHeight/2,l=Math.floor(Math.min(half,cx)),w=l+Math.floor(Math.min(half,scroller.offsetWidth-cx-1)),h=half+Math.floor(Math.min(half,q+paper.offsetHeight+8-cy));cv.className='bvx-sign';cv.setAttribute('aria-hidden','true');cv.width=Math.round(w*d);cv.height=Math.round(h*d);cv.style.width=w+'px';cv.style.height=h+'px';paper.appendChild(cv);return this.pad={cv,c:cv.getContext('2d'),l,t:half,d};}
  lay(){if(!this.pad)return;const e=this.x.miss[0],{cv,l,t}=this.pad;let x,y;
    const busy=o=>o.getAnimations().some(a=>!a.transitionProperty&&a.playState!=='finished');if(swaying(e,busy)){const[a,b]=docPos(paper),[u,v]=docPos(e);x=u-a-paper.clientLeft+e.offsetWidth/2;y=v-b-paper.clientTop+e.offsetHeight/2;if(this.at&&Math.abs(x-this.at[0])<1&&Math.abs(y-this.at[1])<1)return;}
    else{const a=paper.getBoundingClientRect(),b=e.getBoundingClientRect();x=b.left-a.left-paper.clientLeft+b.width/2;y=b.top-a.top-paper.clientTop+b.height/2;}
    if(this.at&&x===this.at[0]&&y===this.at[1])return;this.at=[x,y];cv.style.left=x-l+'px';cv.style.top=y-t+'px';}
  commit(){const f=this.onLand;this.onLand=null;if(f)f();}
  stop(){if(this.done)return;this.done=true;
    try{this.commit();}finally{
      this.anims.forEach(a=>{try{a.cancel();}catch(e){}});if(this.box)this.box.remove();if(this.pad)this.pad.cv.remove();this.ends.forEach(f=>f());this.draws=[];this.q=[];}}
  // `look`: asking whether it is visible makes the browser lay the page out,
  // so that part is only asked now and then.
  valid(look){const x=this.x;if(!x)return true;if(!x.cell.isConnected||(look&&!x.cell.offsetParent))return false;
    if(this.slot!=='hot')return true;const c=x.miss[0].classList;return c.contains('row-hot')&&!c.contains('called')&&!c.contains('latest');}
  get calm(){return this.settled&&this.t>this.settled;}
  // Nothing drawn by hand, only sheets being moved: the phone's graphics chip
  // does that by itself, and better when it isn't interrupted on every frame.
  get glides(){return this.slot==='swap'&&!this.hold&&!this.draws.length&&!this.wait;}
  // So may whatever is waiting for its turn after a sheet like that.
  get queues(){return this.slot==='lead'&&FX.runs.some(r=>r.glides&&!r.done);}
  get rests(){return this.calm||this.glides||this.queues;}
  get nap(){return this.glides?Math.min(this.dur,...this.q.map(q=>q.ms))-this.t:this.queues?1e9:this.idle?this.idle(this.t):0;}
}
const busy=()=>FX.runs.some(r=>!r.done&&(r.slot==='win'||r.slot==='swap'));
function stopSlot(slot){FX.runs.forEach(r=>{if(r.slot===slot)r.stop();});}
// Nothing may start from inside this: a run landing early repaints the sheet,
// and that repaint must not set off the next effect on a sheet that is leaving.
function stopAll(){
  FX.mute=true;
  try{for(let i=0;i<4&&FX.runs.length;i++){const rs=FX.runs;FX.runs=[];rs.forEach(r=>r.stop());}
    tintDrop();
  }finally{FX.mute=false;}
  FX.runs=[];cancelAnimationFrame(FX.raf);clearTimeout(FX.timer);FX.raf=FX.timer=FX.last=0;wipe();show(false,false);
}
// Finish whatever is still in the air on one square (a second tap on it)
function finish(cell){FX.runs.forEach(r=>{if(r.x&&r.x.cell===cell&&r.onLand)r.stop();});}

// ── The clock ──────────────────────────────────────────────────
function show(under,over){cvU.style.display=under?'':'none';cvO.style.display=over?'':'none';}
function wipe(){for(const c of[cu,co]){c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,c.canvas.width,c.canvas.height);}}
function wake(){if(FX.timer){clearTimeout(FX.timer);FX.timer=0;}if(!FX.raf)FX.raf=requestAnimationFrame(loop);}
function loop(now){
  // 60 a second is plenty: a 120 Hz phone would do all of this twice as often
  if(FX.last&&now-FX.last<10){FX.raf=requestAnimationFrame(loop);return;}
  FX.raf=0;const gap=FX.last?now-FX.last:16;FX.last=now;
  const asleep=FX.runs.length>0&&FX.runs.every(r=>r.rests);
  tick(gap);
  if(!FX.runs.length){FX.last=0;show(false,false);return;}
  if(!asleep)pace(gap);
  if(FX.raf||FX.timer)return;
  // Only the small one-away signs left: they can sit there for minutes, so
  // don't burn a phone's battery at 60 frames a second for a glint now and then.
  // The same goes for a new sheet on its way in.
  if(FX.runs.every(r=>r.rests))FX.timer=setTimeout(()=>{FX.timer=0;FX.raf=requestAnimationFrame(loop);},Math.max(24,Math.min(...FX.runs.map(r=>r.nap))));
  else FX.raf=requestAnimationFrame(loop);
}
// Too many slow frames in a row: draw coarser and with fewer pieces from now
// on. Smooth matters more than sharp for something that is moving.
let slow=0,seen=0;
function pace(gap){if(FX.low>1||gap>250)return;slow+=gap>25?1:0;if(++seen<24)return;if(slow>10)FX.low++;slow=seen=0;}
let fadeC=null;const fadeCtx=to=>{if(!fadeC)fadeC=document.createElement('canvas').getContext('2d');const k=fadeC.canvas;if(k.width!==to.width||k.height!==to.height){k.width=to.width;k.height=to.height;}return fadeC;};
const lies=d=>d.z>=0&&d.run.slot==='hot'&&(d.run.calm||d.run.t>=d.lie);
function tick(gap){
  const now=performance.now(),look=FX.moved||now-FX.look>250;if(look){FX.look=now;FX.moved=false;}
  for(const r of FX.runs.slice()){
    if(r.done)continue;
    if(!r.valid(look)){r.stop();continue;}
    if(r.hold){if(!--r.hold){r.born=now;r.anims.forEach(a=>a.play());}continue;}
    // The clock may have slept for seconds under a resting sign. That time has
    // passed for the sign, but not for a run that was only just started: it
    // would jump ahead, or straight to its end.
    r.t+=r.rests?gap:Math.min(80,gap,Math.max(16,now-r.born));
    if(r.q.length){r.q.sort((a,b)=>a.ms-b.ms);while(!r.done&&r.q.length&&r.q[0].ms<=r.t){const f=r.q.shift().fn;try{f();}catch(e){console.warn('[BV] animation',e);r.stop();}}}
    if(r.wait&&!r.done){try{r.wait();}catch(e){console.warn('[BV] animation',e);r.stop();}}
    // On a slow phone the sheets set off a little late: let them land
    if(r.t>=r.dur&&!(r.glides&&r.t<r.dur+500&&r.anims.some(a=>a.playState==='running')))r.stop();
  }
  FX.runs=FX.runs.filter(r=>!r.done);
  // Measured in one go, then moved: taking turns would lay the page out again
  // for every run.
  if(look){const on=FX.runs.filter(r=>r.anchor),ps=on.map(r=>layoutPos(r.anchor));
    on.forEach((r,i)=>{const dx=ps[i][0]-r.home[0],dy=ps[i][1]-r.home[1];if(dx===r.dx&&dy===r.dy)return;r.dx=dx;r.dy=dy;if(r.box)r.box.style.transform=dx||dy?`translate(${dx}px,${dy}px)`:'';});
  }
  const ds=[];FX.runs.forEach(r=>ds.push(...r.draws));
  const live=d=>!(d.f&&d.run.t>=d.f[1]),under=ds.some(d=>d.z<0&&!d.run.calm&&live(d)),over=ds.some(d=>d.z>=0&&!lies(d)&&live(d));
  show(under,over);
  if(!ds.length)return;
  if(under){cover(cvU,cutU,0,0,V.w,V.h,Math.min(1,V.d)*[.75,.6,.5][FX.low]);cu.setTransform(1,0,0,1,0,0);cu.clearRect(0,0,cvU.width,cvU.height);}
  if(over){
    let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
    for(const r of FX.runs){if(!r.draws.some(d=>d.z>=0&&!lies(d)))continue;const a=r.area;if(!a||FX.whole){x0=y0=0;x1=V.w;y1=V.h;break;}
      x0=Math.min(x0,a[0]+r.dx);y0=Math.min(y0,a[1]+r.dy);x1=Math.max(x1,a[2]+r.dx);y1=Math.max(y1,a[3]+r.dy);}
    const big=(Math.min(x1,V.w)-Math.max(x0,0))*(Math.min(y1,V.h)-Math.max(y0,0))>V.w*V.h*.45;
    cover(cvO,cutO,x0,y0,x1,y1,Math.min(V.d,big?[1.5,1.25,1][FX.low]:[2,1.5,1.25][FX.low]));co.setTransform(1,0,0,1,0,0);co.clearRect(0,0,cvO.width,cvO.height);}
  for(const r of FX.runs)if(r.draws.some(lies)){const p=r.sign;if(look||!r.at)r.lay();p.c.setTransform(1,0,0,1,0,0);p.c.clearRect(0,0,p.cv.width,p.cv.height);}
  ds.sort((a,b)=>a.z-b.z);
  for(const d of ds){
    const r=d.run,rt=r.t,low=d.z<0,p=lies(d)?r.sign:null,c=p?p.c:low?cu:co,cut=low?cutU:cutO;if(!live(d)||(low&&r.calm))continue;
    const k=(d.f&&rt>d.f[0]?1-E.ios(seg(rt,d.f[0],d.f[1])):1)*(r.from?E.ios(seg(rt,r.from,r.from+320)):1),s=k<1?fadeCtx(c.canvas):c;
    if(k<1){s.setTransform(1,0,0,1,0,0);s.clearRect(0,0,s.canvas.width,s.canvas.height);}
    s.save();if(p)s.setTransform(p.d,0,0,p.d,(p.l-r.x.r1.cx)*p.d,(p.t-r.x.r1.cy)*p.d);else s.setTransform(cut.d,0,0,cut.d,(r.dx-cut.x)*cut.d,(r.dy-cut.y)*cut.d);s.globalAlpha=1;s.globalCompositeOperation='source-over';
    try{d.fn(s,rt,Math.min(gap,40));}catch(e){console.warn('[BV] animation',e);r.draws=[];r.dur=0;}
    s.restore();
    if(k<1){c.setTransform(1,0,0,1,0,0);c.globalCompositeOperation='source-over';c.globalAlpha=k;c.drawImage(s.canvas,0,0);c.globalAlpha=1;}
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopAll();});
document.addEventListener('scroll',()=>{if(FX.runs.some(r=>!r.calm)){FX.moved=true;wake();}},{capture:true,passive:true});
// A phone's address bar sliding away is also a resize: keep playing through that
addEventListener('resize',()=>{if(innerWidth!==V.w&&V.w)stopAll();else if(FX.runs.length){fit();FX.moved=true;wake();}});
// The celebration covers the control number you are about to shout: any touch
// clears it away.
document.addEventListener('pointerdown',()=>{const w=FX.runs.find(r=>r.slot==='win'&&!r.done&&!r.leaving&&r.t>700);if(!w)return;
  w.leaving=true;const a=layer.animate([{opacity:1},{opacity:0}],{duration:180,fill:'forwards'});setTimeout(()=>{w.stop();a.cancel();wake();},180);},{capture:true,passive:true});

// ── The yellow ─────────────────────────────────────────────────
// Squares that have just turned yellow wait here at --tint 0 and the
// animation brings the colour in with it. If no animation comes for them
// they fade in by themselves, so a row can never be left without its colour.
const tintWait=new Map();
const bare=e=>{e.style.removeProperty('--tint');e.style.removeProperty('--was');};
function tintHold(cells,was,failsafe=620){if(FX.mute)return;for(const e of cells){tintWait.set(e,was);e.style.setProperty('--tint',0);e.style.setProperty('--was',was);}
  const r=new Run('tint',failsafe+800);r.at(failsafe,()=>tintShow(r,()=>[0,450],cells));}
function tintForget(cells){for(const e of cells)if(tintWait.delete(e))bare(e);}
function tintDrop(){for(const e of tintWait.keys())bare(e);tintWait.clear();}
function tintIn(run,e,was,delay,dur){run.anim(e,[{'--tint':0,'--was':was},{'--tint':1,'--was':was}],{duration:dur,delay,easing:'ease-in-out'});}
function tintShow(run,when,only){run.tints=run.tints||new Map();for(const[e,was]of[...tintWait]){if(only&&!only.includes(e))continue;tintWait.delete(e);const[d,u]=when(e);bare(e);run.tints.set(e,[was,d,u]);tintIn(run,e,was,d,u);}}

// ── Drawing kit ────────────────────────────────────────────────
const cache={};
const memo=(k,f)=>cache[k]||(cache[k]=f());
function sheet(w,h,fn,d=V.d){const c=document.createElement('canvas');c.width=Math.max(1,Math.ceil(w*d));c.height=Math.max(1,Math.ceil(h*d));const x=c.getContext('2d');x.scale(d,d);fn(x);c.lw=w;c.lh=h;return c;}
function glowImg(col){return memo('g'+col,()=>sheet(64,64,x=>{const g=x.createRadialGradient(32,32,0,32,32,32);g.addColorStop(0,`rgba(${col},1)`);g.addColorStop(.22,`rgba(${col},.55)`);g.addColorStop(.55,`rgba(${col},.14)`);g.addColorStop(1,`rgba(${col},0)`);x.fillStyle=g;x.fillRect(0,0,64,64);},1));}
function glow(c,x,y,r,col,a=1,add=true){if(a<=0||r<=0)return;c.save();if(add)c.globalCompositeOperation='lighter';c.globalAlpha=clamp(a);c.drawImage(glowImg(col),x-r,y-r,r*2,r*2);c.restore();}
function rr(c,x,y,w,h,r){r=Math.max(0,Math.min(r,w/2,h/2));c.beginPath();c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath();}
function num(c,n,x,y,px,col){c.font=`800 ${px}px 'Nunito Sans',system-ui,sans-serif`;c.textAlign='center';c.textBaseline='alphabetic';c.fillStyle=col;c.fillText(n,x,y+px*V.base);}
function shade(c,a,col='5,9,22'){if(a<=0)return;c.globalAlpha=1;c.fillStyle=`rgba(${col},${a})`;c.fillRect(-V.w,-V.h,V.w*3,V.h*3);}
function ring(c,x,y,r,w,col,a){if(a<=0||r<=0||w<=0)return;c.save();c.globalAlpha=clamp(a);c.strokeStyle=col;c.lineWidth=w;c.beginPath();c.arc(x,y,r,0,TAU);c.stroke();c.restore();}
// Drawn once and turned round after that; it is only ever soft light
function rays(c,x,y,rot,n,len,col,a){if(a<=0)return;const im=memo('r'+n+col,()=>sheet(400,400,q=>{const g=q.createRadialGradient(200,200,0,200,200,200);g.addColorStop(0,`rgba(${col},.75)`);g.addColorStop(.5,`rgba(${col},.22)`);g.addColorStop(1,`rgba(${col},0)`);q.fillStyle=g;q.beginPath();
    for(let i=0;i<n;i++){const a0=i*TAU/n,wd=TAU/n*(.26+.12*sin(i*2.4));q.moveTo(200,200);q.lineTo(200+cos(a0-wd)*200,200+sin(a0-wd)*200);q.lineTo(200+cos(a0+wd)*200,200+sin(a0+wd)*200);q.closePath();}q.fill();},1));
  c.save();c.globalCompositeOperation='lighter';c.globalAlpha=clamp(a);c.translate(x,y);c.rotate(rot);c.drawImage(im,-len,-len,len*2,len*2);c.restore();}

// Particles. Each one is a plain object; `paintP` decides the look.
function particles(run,ps,o={}){
  const{g=0,drag=0,z=5,add=true,paintP=sparkP,floor=null,bounce=.4}=o;
  run.draw((c,t,dt)=>{const s=dt/1000,k=Math.exp(-drag*s);if(add)c.globalCompositeOperation='lighter';
    for(const p of ps){if(p.wait>0){p.wait-=dt;continue;}p.age=(p.age||0)+dt;if(p.age>p.life)continue;
      p.vx*=k;p.vy=p.vy*k+(p.g===undefined?g:p.g)*s;p.x+=p.vx*s;p.y+=p.vy*s;
      if(floor!==null&&p.y>floor&&p.vy>0){p.y=floor;p.vy*=-bounce;p.vx*=.7;}
      paintP(c,p,1-p.age/p.life);}
    c.globalAlpha=1;},z);
  return ps;
}
function sparkP(c,p,k){c.globalAlpha=clamp(k*1.6);c.strokeStyle=p.col||'#ffd98a';c.lineWidth=p.s*(.4+.6*k);c.lineCap='round';const l=p.len||.028;c.beginPath();c.moveTo(p.x,p.y);c.lineTo(p.x-p.vx*l-.01,p.y-p.vy*l);c.stroke();}
function dotP(c,p,k){c.globalAlpha=clamp(k*1.8)*(p.a||1);c.fillStyle=p.col;c.beginPath();c.arc(p.x,p.y,p.s*(p.shrink===0?1:.3+.7*k),0,TAU);c.fill();}
function glowP(c,p,k){const r=p.s*(.5+.5*k)*3;c.globalAlpha=clamp(k*1.5)*(p.a||1);c.drawImage(glowImg(p.rgb),p.x-r,p.y-r,r*2,r*2);}
const burst=(n,x,y,v0,v1,mk)=>Array.from({length:few(Math.ceil(n*(.4+.6*FX.amp)))},()=>{const a=rnd(TAU),v=rnd(v0,v1);return{x,y,vx:cos(a)*v,vy:sin(a)*v,...mk()};});

// Bingo ball: sphere shading is fixed to the light, the number disc rolls over it.
// One that isn't rolling is drawn once and kept: a storm of them is a hundred
// clipped circles and texts per frame otherwise.
const balls=new Map();
function ball(c,x,y,r,n,o={}){
  const{col='#f1b924',a=0,b=0,alpha=1,sq=1}=o;
  if(!a&&!b&&!o.raw){const R1=r>26?48:24,k=n+col+R1;let im=balls.get(k);if(!im){if(balls.size>90)balls.clear();balls.set(k,im=sheet(R1*2+2,R1*2+2,q=>ball(q,R1+1,R1+1,R1,n,{col,raw:true})));}
    const w=r*(2-sq)*(R1+1)/R1,h=r*sq*(R1+1)/R1,g=c.globalAlpha;c.globalAlpha=g*alpha;c.drawImage(im,x-w,y-h,w*2,h*2);c.globalAlpha=g;return;}
  c.save();c.globalAlpha*=alpha;c.translate(x,y);c.scale(2-sq,sq);
  const body=memo('b'+col,()=>sheet(120,120,q=>{let g=q.createRadialGradient(42,34,4,60,60,60);g.addColorStop(0,'#fff');g.addColorStop(.16,col);g.addColorStop(.62,col);g.addColorStop(1,'#1a0d04');q.fillStyle=col;q.beginPath();q.arc(60,60,59,0,TAU);q.fill();q.globalAlpha=.8;q.fillStyle=g;q.fill();q.globalAlpha=1;g=q.createRadialGradient(72,100,2,66,84,40);g.addColorStop(0,'rgba(255,225,170,.45)');g.addColorStop(1,'rgba(255,225,170,0)');q.fillStyle=g;q.fill();},2));
  c.drawImage(body,-r,-r,r*2,r*2);
  const ca=cos(a)*cos(b);
  if(ca>.05){c.save();c.beginPath();c.arc(0,0,r*.99,0,TAU);c.clip();c.translate(sin(b)*r*.8,sin(a)*r*.8);c.scale(Math.max(.05,cos(b)),Math.max(.05,cos(a)));c.fillStyle='#fffdf6';c.beginPath();c.arc(0,0,r*.6,0,TAU);c.fill();c.strokeStyle='rgba(0,0,0,.18)';c.lineWidth=r*.04;c.stroke();num(c,n,0,0,r*(String(n).length>1&&!isNaN(n)?.72:.9),'#141a26');c.restore();}
  const hl=memo('hl',()=>sheet(120,120,q=>{const g=q.createRadialGradient(40,30,0,40,30,26);g.addColorStop(0,'rgba(255,255,255,.95)');g.addColorStop(1,'rgba(255,255,255,0)');q.fillStyle=g;q.save();q.translate(40,30);q.rotate(-.6);q.scale(1,.6);q.translate(-40,-30);q.fillRect(0,0,120,120);q.restore();},1));
  c.drawImage(hl,-r,-r,r*2,r*2);c.restore();
}
// Extruded display lettering, one sprite per letter
const LOOK={gold:{face:['#fffbe0','#ffe27a','#f5b52e','#b86a10','#ffd65c','#fff0a8'],side:['#8a4a08','#3f1d02'],edge:'#fffbe6'},
  ice:{face:['#ffffff','#e9fff6','#a9f5d8','#5fd3b4','#d6fff0','#ffffff'],side:['#1c6f68','#0a2c3a'],edge:'#ffffff'},
  red:{face:['#ffd9cc','#ff7a5c','#e2341f','#a01508','#ff5a3c','#ffb199'],side:['#5e0a04','#2a0301'],edge:'#fff'},
  pink:{face:['#fff','#ffb3d6','#f0559a','#b51e63','#ff7fb4','#ffd1e6'],side:['#6d0f3b','#33051b'],edge:'#fff'},
  blue:{face:['#fff','#aecbff','#4f86f0','#2247a8','#7fa9ff','#d5e3ff'],side:['#142a6b','#081233'],edge:'#fff'},
  green:{face:['#f4fff7','#9df0b8','#2fb863','#0d6b34','#6fdc95','#d2ffe0'],side:['#06401e','#021c0c'],edge:'#fff'}};
const word=(str,look,width)=>memo('w'+str+look+Math.round(width),()=>makeWord(str,look,width));   // built once, reused on every replay
function makeWord(str,look,width){
  const font=px=>`${px}px 'Bebas Neue','Arial Narrow',Impact,sans-serif`;
  const m=co;m.save();m.setTransform(1,0,0,1,0,0);m.font=font(100);const gap=3,ws=[...str].map(ch=>m.measureText(ch).width),tot=ws.reduce((a,b)=>a+b+gap,-gap);
  const px=Math.min(100*width/tot,190),k=px/100;m.restore();
  let x=-tot*k/2;
  return[...str].map((ch,i)=>{const w=ws[i]*k,lk=LOOK[Array.isArray(look)?look[i%look.length]:look],pad=px*.16,H=px*1.05,dep=Math.round(px*.1);
    const img=sheet(w+pad*2,H+pad*2,q=>{q.font=font(px);q.textAlign='center';q.textBaseline='alphabetic';const X=pad+w/2,Y=pad+px*.86;q.lineJoin='round';
      for(let d=dep;d>0;d--){q.fillStyle=q.strokeStyle=d>dep*.55?lk.side[1]:lk.side[0];q.lineWidth=px*.03;q.strokeText(ch,X,Y+d);q.fillText(ch,X,Y+d);}
      const g=q.createLinearGradient(0,Y-px*.72,0,Y);lk.face.forEach((f,j)=>g.addColorStop([0,.2,.46,.56,.78,1][j],f));
      q.strokeStyle=lk.edge;q.lineWidth=px*.035;q.strokeText(ch,X,Y);q.fillStyle=g;q.fillText(ch,X,Y);
    });
    const l={ch,img,x:x+w/2,w,hw:w/2+pad,H,top:pad+px*.86-px*.37,px};x+=w+gap*k;return l;});
}
const litOf=l=>l.lit||(l.lit=sheet(l.img.lw,l.img.lh,q=>{q.drawImage(l.img,0,0,l.img.lw,l.img.lh);q.globalCompositeOperation='source-in';q.fillStyle='#fff';q.fillRect(0,0,999,999);}));
function letter(c,l,x,y,s=1,rot=0,a=1,sx=1,shine=-1){if(a<=0||s<=0)return;c.save();c.globalAlpha=clamp(a);c.translate(x,y);c.rotate(rot);c.scale(s*sx,s);c.drawImage(l.img,-l.hw,-l.top,l.img.lw,l.img.lh);
  if(shine>0&&shine<1){const lit=litOf(l);
    const bx=lerp(-l.hw*1.6,l.hw*1.6,shine);c.beginPath();c.moveTo(bx-6,-l.top);c.lineTo(bx+l.w*.28,-l.top);c.lineTo(bx+l.w*.05,l.H);c.lineTo(bx-l.w*.28,l.H);c.closePath();c.clip();c.globalAlpha=clamp(a)*.8;c.drawImage(lit,-l.hw,-l.top,l.img.lw,l.img.lh);}
  c.restore();}
// Where the big word goes: clear of the winning strip
function wordY(x,px){const b=R(x.strip).b;const y=Math.max(b+px*.72,V.h*.62);return Math.min(y,V.h-px*.62);}
// Coins: 24 pre-drawn angles, so hundreds stay cheap
const coinSheet=()=>memo('coin',()=>Array.from({length:24},(_,i)=>{const a=i/24*PI,k=Math.abs(cos(a));return sheet(44,44,q=>{const w=Math.max(1.2,19*k),th=5*Math.abs(sin(a));q.translate(22,22);
  q.fillStyle='#8a5208';q.beginPath();q.ellipse(th/2,0,w,19,0,0,TAU);q.ellipse(-th/2,0,w,19,0,0,TAU);q.fill();q.fillRect(-th/2,-19,th,38);
  const g=q.createLinearGradient(-w,-19,w,19);g.addColorStop(0,'#fff6c4');g.addColorStop(.35,'#ffd352');g.addColorStop(.6,'#d9921c');g.addColorStop(1,'#ffe38c');q.translate(-th/2,0);q.fillStyle=g;q.beginPath();q.ellipse(0,0,w,19,0,0,TAU);q.fill();
  q.strokeStyle='rgba(120,66,4,.65)';q.lineWidth=1.4;q.beginPath();q.ellipse(0,0,w*.76,14.4,0,0,TAU);q.stroke();q.scale(k||.05,1);q.fillStyle='rgba(128,72,6,.8)';starPath(q,0,0,9,4);q.fill();},2);}));
// The jackpot star, centred on the top right corner of a square
function cornerStar(c,r){c.save();c.lineJoin='round';starPath(c,r.r,r.y,8.2,3.6);c.strokeStyle='#fff';c.lineWidth=3.2;c.stroke();c.fillStyle='#f0b800';c.fill();c.restore();}
function starPath(c,x,y,R0,r0,rot=-PI/2){c.beginPath();for(let i=0;i<10;i++){const a=rot+i*PI/5,r=i%2?r0:R0;c[i?'lineTo':'moveTo'](x+cos(a)*r,y+sin(a)*r);}c.closePath();}
function coinP(c,p){const im=coinSheet(),f=((p.age*p.spin+p.ph)/PI*24|0)%24,r=p.s;c.globalAlpha=1;c.translate(p.x,p.y);c.rotate(p.rot);c.drawImage(im[f],-r,-r,r*2,r*2);c.rotate(-p.rot);c.translate(-p.x,-p.y);}
const coins=(n,fn)=>Array.from({length:few(n)},(_,i)=>({s:rnd(9,16),spin:rnd(.008,.022),ph:rnd(PI),rot:rnd(-.6,.6),life:6000,...fn(i)}));
// Solid five-pointed star, lit from the top left
function star3D(c,x,y,R0,ry,rx=0,o={}){const r0=R0*.43,dp=R0*.36,P=[];for(let i=0;i<10;i++){const a=-PI/2+i*PI/5,r=i%2?r0:R0;P.push([cos(a)*r,sin(a)*r,0]);}
  const rot=([X,Y,Z])=>{const a=X*cos(ry)+Z*sin(ry),b=-X*sin(ry)+Z*cos(ry);return[a,Y*cos(rx)-b*sin(rx),Y*sin(rx)+b*cos(rx)];};
  const Q=P.map(rot),F=[rot([0,0,dp]),rot([0,0,-dp])];c.save();c.translate(x,y);c.lineJoin='round';
  F.forEach((f,s)=>{for(let i=0;i<10;i++){const a=Q[i],b=Q[(i+1)%10],u=[a[0]-f[0],a[1]-f[1],a[2]-f[2]],v=[b[0]-f[0],b[1]-f[1],b[2]-f[2]];let n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];const L=Math.hypot(...n)||1;n=n.map(q=>q/L*(s?-1:1));if(n[2]<=0)continue;
    const l=clamp(-n[0]*.5-n[1]*.55+n[2]*.62),k=l*l;c.fillStyle=c.strokeStyle=`rgb(${lerp(120,255,Math.min(1,l*1.35))|0},${lerp(62,236,k*1.1)|0},${lerp(4,150,k*k)|0})`;c.lineWidth=.8;c.beginPath();c.moveTo(f[0],f[1]);c.lineTo(a[0],a[1]);c.lineTo(b[0],b[1]);c.closePath();c.fill();c.stroke();}});c.restore();}
function twinkle(c,x,y,r,a,col='255,250,225'){if(a<=0||r<=0)return;glow(c,x,y,r*.8,col,a*.8);c.save();c.globalCompositeOperation='lighter';c.globalAlpha=clamp(a);c.fillStyle=`rgb(${col})`;c.beginPath();c.moveTo(x,y-r);c.quadraticCurveTo(x,y,x+r,y);c.quadraticCurveTo(x,y,x,y+r);c.quadraticCurveTo(x,y,x-r,y);c.quadraticCurveTo(x,y,x,y-r);c.fill();c.restore();}
function poly(c,p,close){c.beginPath();p.forEach((q,i)=>c[i?'lineTo':'moveTo'](q[0],q[1]));if(close)c.closePath();}
// ── Sheet reactions ────────────────────────────────────────────
const cellIdx=cell=>{const g=[...cell.parentElement.children],i=g.indexOf(cell);return{g,r:i/9|0,c:i%9};};
// Only the eight squares around it: each one that moves is a layer of its own
// for the phone to juggle, at the very moment the number lands.
function nudge(run,cell,delay=0,k=1){k*=FX.amp;const{g,r,c}=cellIdx(cell);g.forEach((e,i)=>{const dr=(i/9|0)-r,dc=i%9-c,d=Math.hypot(dr,dc);if(!d||d>1.5)return;
  run.anim(e,[{transform:'none'},{transform:`translate(${dc/d*5*k/d}px,${dr/d*5*k/d}px) scale(${1-.06*k/d})`,offset:.35},{transform:'none'}],{duration:360,delay:delay+d*34,easing:'cubic-bezier(.3,1.4,.5,1)'});});}
function punch(run,r,k=1,delay=0){k*=FX.amp;const P=paperRect(),hx=clamp((r.cx-P.cx)/(P.w/2),-1,1),hy=clamp((r.cy-P.cy)/(P.h/2),-1,1),f=a=>`perspective(750px) rotateX(${-hy*4*a*k}deg) rotateY(${hx*4*a*k}deg) scale(${1-.01*a*k})`;
  run.anim(paper,[{transform:f(0)},{transform:f(1),offset:.25},{transform:f(-.4),offset:.58},{transform:f(.14),offset:.82},{transform:f(0)}],{duration:460,delay,easing:'cubic-bezier(.24,.9,.32,1)'});}
function shake(run,k=1,dur=600,delay=0){k*=FX.amp;const kf=[];for(let i=0;i<=10;i++){const d=(1-i/10)*k;kf.push({transform:i&&i<10?`translate(${(i%2?-6:6)*d}px,${(i%3-1)*4*d}px) rotate(${(i%2?-.6:.6)*d}deg)`:'none'});}run.anim(ringWrap,kf,{duration:dur,delay});}
const cloneCell=(e,cls)=>{const n=e.cloneNode(true);n.className='cell '+(cls||'')+(e.classList.contains('jackpot')?' jackpot':'');n.removeAttribute('style');return n;};

// A picture of the visible sheet, for the effects that break or crumple it
function snap(){const P=paperRect();return Object.assign(sheet(P.w,P.h,q=>{q.fillStyle=K.m;rr(q,0,0,P.w,P.h,12);q.fill();q.translate(-P.x,-P.y);const stars=[];
  strips().forEach(st=>{const s=R(st);if(s.y>P.b||s.b<P.y)return;const bn=st.querySelector('.strip-id-banner'),ide=st.querySelector('.strip-id'),id=R(ide),ics=getComputedStyle(ide);
    q.fillStyle='rgba(0,0,0,.2)';rr(q,s.x,s.y+2,s.w,s.h,12);q.fill();q.save();rr(q,s.x,s.y,s.w,s.h,12);q.clip();q.fillStyle=K.card;q.fillRect(s.x,s.y,s.w,s.h);
    if(bn.offsetHeight){const b=R(bn);q.fillStyle='#1a7a40';q.fillRect(b.x,b.y,b.w,b.h);q.fillStyle='#fff';q.textAlign='center';q.textBaseline='middle';q.font="800 23px Sansita,system-ui,sans-serif";q.fillText('🏆 '+bn.querySelector('.banner-id').textContent+'   '+bn.querySelector('.banner-num').textContent,b.cx,b.cy+2);}
    q.fillStyle=ics.backgroundColor;q.fillRect(id.x,id.y,id.w,id.h);q.save();q.translate(id.cx,id.cy);q.rotate(-PI/2);q.font="800 15px Sansita,system-ui,sans-serif";q.textAlign='center';q.textBaseline='middle';q.fillStyle=ics.color;q.fillText(ide.textContent,0,0);q.restore();
    (st._rows||[]).flat().forEach(e=>{const r=R(e),cs=getComputedStyle(e),L=e.classList,near=L.contains('row-hot')||L.contains('row-warm');q.fillStyle=cs.backgroundColor;q.fillRect(r.x,r.y,r.w,r.h);
      if(near&&e.dataset.num&&!L.contains('called')&&!L.contains('latest')){q.strokeStyle=cs.borderTopColor;q.lineWidth=5;q.strokeRect(r.x+2.5,r.y+2.5,r.w-5,r.h-5);}
      else{if(parseFloat(cs.borderRightWidth)){q.fillStyle=cs.borderRightColor;q.fillRect(r.r-1,r.y,1,r.h);}if(parseFloat(cs.borderBottomWidth)){q.fillStyle=cs.borderBottomColor;q.fillRect(r.x,r.b-1,r.w,1);}}
      if(L.contains('jackpot')){q.strokeStyle='#f0b800';q.lineWidth=3;q.strokeRect(r.x+1.5,r.y+1.5,r.w-3,r.h-3);}if(e.dataset.num)num(q,e.dataset.num,r.cx,r.cy,V.fs,cs.color);if(L.contains('jackpot')&&!L.contains('wrong'))stars.push(r);});
    q.restore();});stars.forEach(r=>cornerStar(q,r));},Math.min(V.d,[1.5,1.25,1][FX.low])),{P});}
// The outgoing sheet as a throwaway copy, cut off where the header hides it
function ghost(run){const r=R(paper),P=paperRect(),g=paper.cloneNode(true);g.removeAttribute('id');g.className='bvx-ghost';g.querySelectorAll('.bvx-sign').forEach(e=>e.remove());
  g.querySelectorAll('.latest-fresh,[class*="fx-"]').forEach(e=>[...e.classList].forEach(c=>{if(c==='latest-fresh'||c.startsWith('fx-'))e.classList.remove(c);}));
  g.style.cssText+=`;position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;margin:0`;
  if(P.top>1||P.cut>1)g.style.clipPath=`inset(${P.top>1?P.top:-40}px -40px ${P.cut>1?P.cut:-40}px -40px)`;
  run.dom.appendChild(g);return g;}


// ── Shared by several effects ──────────────────────────────────
function rowClone(run,x,extra=''){const q=x.rr,b=run.el({left:q.x,top:q.y,width:q.w,height:q.h},'a-row '+extra);x.row.forEach(e=>{const n=cloneCell(e,[...e.classList].filter(c=>/^(called|latest|row-|away-)/.test(c)).join(' '));b.appendChild(n);const w=run.tints&&run.tints.get(e);if(w)tintIn(run,n,...w);});return b;}
const LOOP=1e9;
/* After its big start, every one-away effect fades to a small, calm sign on the one square. It must never cover a neighbour or darken the sheet. */
const quiet=(run,f,fn)=>run.draw((c,t)=>{const k=E.ios(seg(t,f[0]+(f[1]-f[0])*.35,f[1]));if(k>0)fn(c,t-f[0],k);},5.5,null,0);
const rim=(c,m,col,a,w=2,z=.5)=>{c.globalAlpha=a;c.strokeStyle=col;c.lineWidth=w;rr(c,m.x-z,m.y-z,m.w+z*2,m.h+z*2,4);c.stroke();c.globalAlpha=1;};
const rimPos=(m,u,z=.5)=>{const w=m.w+z*2,h=m.h+z*2,p=2*(w+h),d=((u%1)+1)%1*p,x=m.x-z,y=m.y-z;return d<w?[x+d,y]:d<w+h?[x+w,y+d-w]:d<2*w+h?[x+w-(d-w-h),y+h]:[x,y+h-(d-2*w-h)];};
const hop=(run,el,s=1.35,d=380)=>run.anim(el,[{transform:'none'},{transform:`scale(${s})`,offset:.3},{transform:'scale(.95)',offset:.62},{transform:'none'}],{duration:d,easing:'ease-out'});
function tile(c,r,n,bg,fg,s=1,rad=4){c.save();c.translate(r.cx,r.cy);c.scale(s,s);rr(c,-r.w/2,-r.h/2,r.w,r.h,rad);c.fillStyle=bg;c.fill();if(n)num(c,n,0,0,V.fs,fg);c.restore();}
// The word belongs in the middle of the screen, and stays there if you scroll.
// Only when it would lie over the row itself does it move, the shortest way clear.
function midY(q,px){const c=V.h/2,up=px*.5+8,dn=px*.6+8;if(q.b+up<=c||q.y-dn>=c)return c;
  const a=q.y-dn,b=q.b+up,okA=a>=up,okB=b<=V.h-dn;return okA&&(!okB||c-a<b-c)?a:okB?b:c;}
function igjen(run,x,n,size,hold){const ls=word(n+' IGJEN','gold',size).filter(l=>l.ch!==' '),q=x.rr,Y0=midY(q,ls[0].px),M=x.miss.map(R),end=hold+ls.length*62+330;
  run.draw((c,t)=>{ls.forEach((l,i)=>{const t0=i*42,p=seg(t,t0,t0+230),e=hold+i*62,z=E.in2(seg(t,e,e+330)),m=M[i%M.length];if(p<=0||z>=1)return;const s=lerp(3.1,1,E.out3(p))*(1+.1*E.bump(seg(t,t0+230,t0+380))),x0=V.w/2+l.x,X=lerp(x0,m.cx,z),y=lerp(Y0-run.dy,m.cy,z)-sin(z*PI)*46;
      if(z>0)glow(c,X,y,l.px*.6*(1-z*.6),'255,190,70',.7,false);letter(c,l,X,y,s*lerp(1,.16,z),z*(i%2?2.6:-2.6),seg(p,0,.3),1,(t-520-i*45)/360);});},8);
  ls.forEach((l,i)=>run.at(hold+i*62+330,()=>{const m=M[i%M.length];hop(run,x.miss[i%M.length],1.22,240);particles(run,burst(8,m.cx,m.cy,70,230,()=>({s:rnd(1.3,2.8),col:pick(['#ffb400','#ffd95c','#e08a10']),life:rnd(200,440)})),{drag:2.4,g:260,add:false,z:7});}));
  return{end,get Y(){return Y0-run.dy;},ls,M};}
const HIT=100;
function slam(c,ls,t,t0,Y,o={}){ // letters drop in from close to your eye, one after another
  const{gap=70,dur=240,hold=1e9,out=500}=o;ls.forEach((l,i)=>{const a=t0+i*gap,p=seg(t,a,a+dur);if(p<=0)return;const e=E.in2(p),aft=t-a-dur,sq=aft>0?1+.13*Math.exp(-aft/90)*cos(aft/34):1;const X=V.w/2+l.x,q=seg(t,hold+i*40,hold+i*40+out);
    letter(c,l,X,Y+lerp(-60,0,e)-(o.wave?5*sin(t/230-i*.7)*seg(aft,0,500):0)+E.in3(q)*120,lerp(3.2,1,e)*sq,lerp((i-2)*.16,0,e)+q*(i%2?.5:-.5),Math.min(1,p*2.4)*(1-q),1,((t-t0-900)%1700-i*70)/420);});}
function winBase(run,x,o={}){run.at(HIT,()=>{shake(run,o.shake||1.1,560);run.anim(x.strip.querySelector('.strip-id-banner'),[{transform:'scale(1.5) translateY(-14px)',opacity:0},{transform:'scale(.96)',opacity:1,offset:.55},{transform:'none',opacity:1}],{duration:550,easing:'cubic-bezier(.2,1.5,.4,1)'});});
  if(o.flash!==0)run.draw((c,t)=>{const f=1-seg(t,HIT,HIT+(o.flash||320));if(t>HIT&&f>0){c.globalAlpha=f*.8;c.fillStyle='#fff';c.fillRect(0,0,V.w,V.h);}},30);}
const RAINBOW=['red','gold','green','blue','pink'];

const FXS={};
const add=(m,id,dur,run,o={})=>{(FXS[m]=FXS[m]||{})[id]={dur,run,...o};};
// How far each effect draws outside its square, or its row: left, up, right,
// down, in pixels on a 36 px square. The canvas is no bigger than this, so
// anything outside gets cut off. Not listed = the whole screen.
const AREA={leap:[130,130,130,130],balldrop:[190,330,190,130],cuberoll:[60,60,60,60],inksplash:[160,170,160,160],splitflap:[110,90,110,90],
  dabber:[160,330,240,130],keypress:[120,120,120,120],implode:[170,170,170,170],sticker:[130,150,150,150],jelly:[90,90,90,90],switch:[120,120,120,120],
  peel:[110,110,150,230],blowaway:[60,150,330,120],boing:[130,170,130,130],slash:[70,70,70,70],
  barrelroll:[60,110,60,130],goldfoil:[60,80,60,80],ribbon:[60,190,60,330]};

// ── NUMBER CALLED ──
add('call','balldrop',900,(run,x)=>{
  const r=x.r,L=330,side=r.cx>V.w/2?-1:1;run.at(L,()=>{run.commit();nudge(run,x.cell,0,1.5);punch(run,r,1.1);});
  run.draw((c,t)=>{const p=E.in2(seg(t,0,L)),px=lerp(r.cx+side*95,r.cx,seg(t,0,L)),py=lerp(r.cy-250,r.cy,p),s=lerp(2.3,1,p),rad=r.w*.56*s;
    if(t<L){const h=1-p;c.save();c.globalAlpha=.42*(1-h*.75);c.fillStyle='#0a1020';c.filter='none';const sh=glowImg('6,10,26'),sr=r.w*(.75+h*1.1);c.drawImage(sh,r.cx+side*h*46-sr,r.cy+h*62-sr*.8,sr*2,sr*1.6);c.restore();
      ball(c,px,py,rad,x.num,{a:-h*3.6,b:side*h*1.7});}
    else{const q=seg(t,L,L+150),m=E.back(q,2.6),w=lerp(r.w*1.12,r.w,m)*(1+.34*E.bump(seg(t,L,L+130))),h=r.h*(1-.2*E.bump(seg(t,L,L+130))),fade=1-seg(t,L+300,L+440);
      const k=1-seg(t,L,L+260);ring(c,r.cx,r.cy,r.w*(.6+1.9*E.out3(1-k)),5*k,'#e3a53a',k*.95);ring(c,r.cx,r.cy,r.w*(.5+1.2*E.out3(1-k)),9*k,K.m,k*.5);
      if(fade>0){c.globalAlpha=fade;c.fillStyle=K.m;rr(c,r.cx-w/2,r.cy-h/2,w,h,lerp(r.w/2,0,E.out2(q)));c.fill();c.globalAlpha=fade*(1-q)*.9;c.fillStyle='#fffdf6';c.beginPath();c.arc(r.cx,r.cy,r.w*.36*(1+q*.4),0,TAU);c.fill();c.globalAlpha=fade;num(c,x.num,r.cx,r.cy,V.fs*(1+.25*E.bump(seg(t,L,L+180))),q<.5?'#141a26':'#fff');}}
  });
  run.at(L,()=>particles(run,burst(18,r.cx,r.cy,80,260,()=>({s:rnd(1.5,3.4),col:pick(['#e3a53a',K.m,'#f1b924']),life:rnd(260,480),g:500})),{add:false,paintP:dotP,drag:3}));
},{land:330});

add('call','cuberoll',680,(run,x)=>{
  const r=x.r,s=r.w,D=520;const box=run.el({left:r.x,top:r.y,width:s,height:r.h},'');box.style.perspective='520px';
  const hole=document.createElement('div');hole.className='a-face a-hole';box.appendChild(hole);
  const sh=document.createElement('div');sh.className='a-shadow';sh.style.cssText=`position:absolute;inset:-35%`;box.appendChild(sh);
  const cube=document.createElement('div');cube.className='a-3d';box.appendChild(cube);const h=r.h/2;
  const face=(tf,cls,shd)=>{const f=document.createElement('div');f.className='a-face';f.style.transform=tf;const n=cloneCell(x.cell,cls);f.appendChild(n);const o=document.createElement('div');o.style.cssText=`position:absolute;inset:0;background:${shd||'#000'};opacity:0`;f.appendChild(o);cube.appendChild(f);return o;};
  const f1=face(`translateZ(${h}px)`,''),f2=face(`rotateX(90deg) translateZ(${h}px)`,'latest');f2.previousSibling.style.boxShadow='none';
  for(const tf of[`rotateY(90deg) translateZ(${s/2}px)`,`rotateY(-90deg) translateZ(${s/2}px)`]){const f=document.createElement('div');f.className='a-face';f.style.cssText=`inset:0 auto 0 ${s/2-h}px;width:${r.h}px;transform:${tf};background:linear-gradient(180deg,#d9d2c1,#a49a83)`;cube.appendChild(f);}
  const T=(z,a,y=0,e=1)=>`translateZ(${-h+z}px) translateY(${y}px) rotateX(${a}deg) scale(${e})`;
  run.anim(cube,[{transform:T(0,0),easing:'cubic-bezier(.2,.8,.3,1)'},{transform:T(74,-14,-7),offset:.28,easing:'cubic-bezier(.5,0,.4,1)'},{transform:T(80,-98,-7),offset:.66,easing:'cubic-bezier(.6,0,.9,.5)'},{transform:T(-6,-90),offset:.86,easing:'ease-out'},{transform:T(0,-90)}],D);
  run.anim(f1,[{opacity:0,offset:.25},{opacity:.6,offset:.6},{opacity:.6}],D);run.anim(f2,[{opacity:.65,offset:.3},{opacity:0,offset:.66},{opacity:0}],D);
  run.anim(sh,[{opacity:0,transform:'scale(.7)'},{opacity:.95,transform:'translate(5px,12px) scale(1.25)',offset:.3},{opacity:.95,transform:'translate(5px,12px) scale(1.25)',offset:.66},{opacity:0,transform:'scale(.8)',offset:.87},{opacity:0}],D);
  run.at(D*.86,()=>{run.commit();nudge(run,x.cell,0,1.3);punch(run,r,.8);});run.at(D,()=>box.remove());
  run.draw((c,t)=>{const k=1-seg(t,D*.86,D*.86+190);if(t>D*.86&&k>0){c.strokeStyle='#e3a53a';c.globalAlpha=k;c.lineWidth=4*k;const g=(1-k)*16;rr(c,r.x-g,r.y-g,s+g*2,r.h+g*2,4+g*.5);c.stroke();}});
},{land:300});

add('call','inksplash',950,(run,x)=>{
  const r=x.r,L=130,n=9,ph=rnd(TAU),arm=Array.from({length:n},(_,i)=>i%2?rnd(.9,1.6):rnd(.2,.75)),h=r.w/2;
  const drops=Array.from({length:15},()=>{const a=rnd(TAU);return{a,d:rnd(1.2,3)*r.w,s:rnd(1.8,5.4),v:rnd(.6,1)};});
  run.at(L,()=>{run.commit();nudge(run,x.cell,0,1.2);punch(run,r,.6);});
  const am0=i=>arm[i]>.8?9:3,beads=(c,out,sq,ins)=>arm.forEach((a,i)=>{if(a<.8||out<.15)return;const w=i/n*TAU-ph,d=h*(1+.42*out+a*1.15*out)-1,q=(2.2+a*1.9)*out*(1-sq)-ins;if(q>0){c.beginPath();c.arc(r.cx+cos(w)*d,r.cy+sin(w)*d,q,0,TAU);c.fill();}});
  const path=(c,out,sq,inset=0)=>{c.beginPath();const N=132;for(let i=0;i<=N;i++){const a=i/N*TAU,u=((a+ph)/TAU*n)%n,i0=u|0,f=u-i0,pk=Math.pow(cos(PI*(f<.5?f:1-f)),am0(f<.5?i0:(i0+1)%n)),am=arm[f<.5?i0:(i0+1)%n];
      const blob=h*(1.02+.42*out+.07*sin(a*3+ph))+h*am*1.15*pk*out,box=1/Math.max(Math.abs(cos(a))/h,Math.abs(sin(a))/(r.h/2)),R0=Math.max(0,lerp(blob*Math.min(1,.35+out),box,sq)-inset);c[i?'lineTo':'moveTo'](r.cx+cos(a)*R0,r.cy+sin(a)*R0);}c.closePath();};
  run.draw((c,t)=>{
    if(t<L){const p=E.in2(t/L),y=lerp(r.cy-120,r.cy,p),s=lerp(1.7,.8,p)*7;c.fillStyle=K.m;c.beginPath();c.moveTo(r.cx,y-s*2.6);c.bezierCurveTo(r.cx+s*1.4,y-s*.4,r.cx+s,y+s,r.cx,y+s);c.bezierCurveTo(r.cx-s,y+s,r.cx-s*1.4,y-s*.4,r.cx,y-s*2.6);c.fill();c.globalAlpha=.3*p;c.fillStyle='#0a1020';c.beginPath();c.ellipse(r.cx,r.cy+4,9*p+3,5*p+2,0,0,TAU);c.fill();return;}
    const out=E.out3(seg(t,L,L+150))*(1-E.io(seg(t,L+260,L+600))),sq=E.io(seg(t,L+300,L+620)),fade=1-seg(t,L+650,L+800);if(fade<=0)return;c.globalAlpha=fade;
    const pull=E.in2(seg(t,L+250,L+560));for(const d of drops){const k=E.out3(seg(t,L,L+190*d.v+60))*(1-pull),q=d.s*(1-pull*.75);if(pull<1){c.fillStyle=K.d;c.beginPath();c.ellipse(r.cx+cos(d.a)*d.d*k,r.cy+sin(d.a)*d.d*k,q*(1.35-.35*seg(t,L,L+240)),q,d.a,0,TAU);c.fill();}}
    path(c,out,sq);c.fillStyle=K.d;c.fill();beads(c,out,sq,0);path(c,out,sq,lerp(1.4,0,sq));c.fillStyle=K.m;c.fill();beads(c,out,sq,1.2);
    const wet=1-seg(t,L+300,L+620);if(wet>0){c.save();path(c,out,sq,3);c.clip();c.globalAlpha=fade*wet*.55;c.fillStyle=K.ll;c.beginPath();c.ellipse(r.cx-h*.38,r.cy-h*.62,h*.52,h*.16,-.5,0,TAU);c.fill();c.restore();c.globalAlpha=fade;}
    num(c,x.num,r.cx,r.cy,V.fs*(1+.3*E.bump(seg(t,L,L+220))),'#fff');
  });
},{land:130});

add('call','leap',900,(run,x)=>{
  const r=x.r,Z=3.3,D=660,m=r.w*Z/2+6,tx=clamp(r.cx,m,V.w-m)-r.cx,ty=clamp(r.cy-26,m+4,V.h-m)-r.cy;
  const box=run.el({left:r.x,top:r.y,width:r.w,height:r.h}),hole=run.el({left:r.x,top:r.y,width:r.w,height:r.h},'a-hole'),sh=run.el({left:r.x-r.w*.4,top:r.y-r.h*.4,width:r.w*1.8,height:r.h*1.8},'a-shadow');run.dom.appendChild(box);
  // Built at full size and scaled down, so the big number stays sharp
  box.innerHTML='';const big=document.createElement('div');big.style.cssText=`position:absolute;left:50%;top:50%;width:${r.w*Z}px;height:${r.h*Z}px;margin:${-r.h*Z/2}px 0 0 ${-r.w*Z/2}px;background:linear-gradient(160deg,${K.l},${K.m} 45%,${K.d});border-radius:9px;display:flex;align-items:center;justify-content:center;font:800 ${V.fs*Z}px 'Nunito Sans',system-ui,sans-serif;color:#fff;box-shadow:inset 0 3px 0 rgba(255,255,255,.4),inset 0 -6px 0 rgba(0,0,0,.28)`;big.textContent=x.num;box.appendChild(big);
  const s0=1/Z,T=(a,b,s,rx,ry)=>`perspective(700px) translate(${a}px,${b}px) rotateX(${rx}deg) rotateY(${ry}deg) scale(${s})`,ry=tx?0:(r.cx<V.w/2?16:-16);
  run.anim(big,[{transform:T(0,0,s0,0,0),easing:'cubic-bezier(.15,.9,.3,1)'},{transform:T(tx,ty,1.06,18,ry),offset:.3,easing:'ease-in-out'},{transform:T(tx,ty-5,1,-6,-ry*.5),offset:.66,easing:'cubic-bezier(.7,0,.95,.6)'},{transform:T(0,0,s0*.92,0,0),offset:.95},{transform:T(0,0,s0,0,0)}],D);
  run.anim(sh,[{opacity:0},{opacity:1,transform:`translate(${tx*.6+14}px,${ty*.4+56}px) scale(2.1,1.7)`,offset:.3},{opacity:1,transform:`translate(${tx*.6+14}px,${ty*.4+60}px) scale(2.1,1.7)`,offset:.66},{opacity:0,transform:'scale(.7)',offset:.95},{opacity:0}],D);
  run.at(D*.95,()=>{run.commit();punch(run,r,1.7);nudge(run,x.cell,0,2);hole.remove();});run.at(D,()=>box.remove());
  run.draw((c,t)=>{const k=1-seg(t,D*.95,D*.95+230);if(t>D*.95&&k>0){ring(c,r.cx,r.cy,r.w*(.6+2.2*E.out3(1-k)),8*k,K.m,k*.8);ring(c,r.cx,r.cy,r.w*(.6+1.5*E.out3(1-k)),4*k,'#e3a53a',k);}});
},{land:630});

add('call','splitflap',900,(run,x)=>{
  const r=x.r,ST=62,N=6,L=ST*N,sq=[x.num,...Array.from({length:N-1},()=>1+rnd(90)|0),x.num];run.at(L,()=>{run.commit();nudge(run,x.cell,0,1.1);punch(run,r,.6);});
  const half=(c,n,top,red,w,h,sy=1,dk=0)=>{c.save();c.scale(1,sy);c.beginPath();c.rect(-w,top?-h:0,w*2,h);c.clip();c.fillStyle=red?K.m:'#1b2233';rr(c,-w,-h,w*2,h*2,5);c.fill();num(c,n,0,0,V.fs,'#fff');if(dk>0){c.fillStyle=`rgba(0,0,0,${dk})`;c.fillRect(-w,-h,w*2,h*2);}c.restore();};
  run.draw((c,t)=>{const s=1+.62*E.out3(seg(t,0,90))*(1-E.back(seg(t,L+230,L+460),1.6)),o=1-seg(t,L+470,L+540);if(o<=0)return;const i=Math.min(N,t/ST|0),p=i>=N?1:(t%ST)/ST,w=r.w/2,h=r.h/2,a=sq[Math.min(i,N)],b=sq[Math.min(i+1,N)],ra=i>=N,rb=i+1>=N;
    c.save();c.globalAlpha=o;c.translate(r.cx,r.cy);c.scale(s,s);c.fillStyle='rgba(6,10,24,.45)';rr(c,-w-1,-h+3,w*2+4,h*2+3,6);c.fill();
    if(i>=N){half(c,a,1,1,w,h);half(c,a,0,1,w,h);}else{half(c,b,1,rb,w,h);half(c,a,0,ra,w,h);if(p<.5)half(c,a,1,ra,w,h,1-p*2,p*.9);else half(c,b,0,rb,w,h,p*2-1,(1-p)*.9);}
    c.globalAlpha=o*(1-seg(t,L+260,L+440));c.fillStyle='rgba(0,0,0,.55)';c.fillRect(-w,-.8,w*2,1.6);c.fillStyle='#8d99b3';c.fillRect(-w-1.5,-3,3,6);c.fillRect(w-1.5,-3,3,6);c.restore();const k=1-seg(t,L,L+260);if(t>L)ring(c,r.cx,r.cy,r.w*(.8+1.3*E.out3(1-k)),4*k,'#e3a53a',k);},6);
},{land:372});

// ── MANUAL PLAY: MARK, UNMARK, WRONG ──
add('mark','dabber',880,(run,x)=>{
  const r=x.r,L=130,rag=Array.from({length:40},()=>rnd(-1,1)),sp=Array.from({length:9},()=>({a:rnd(TAU),d:rnd(.78,1.1)*r.w,s:rnd(.8,2.1)}));
  run.at(L,()=>{run.commit();nudge(run,x.cell,0,.8);punch(run,r,.7);});
  run.draw((c,t)=>{ // ink
    if(t<L)return;const fade=1-seg(t,640,800);if(fade<=0)return;const q=E.back(seg(t,L,L+130),1.6),sq=E.io(seg(t,440,680)),rad=r.w*.66*q;
    c.globalAlpha=fade;if(sq<1)for(const s of sp){c.fillStyle=K.m;c.globalAlpha=fade*(1-sq);c.beginPath();c.arc(r.cx+cos(s.a)*s.d*q,r.cy+sin(s.a)*s.d*q,s.s,0,TAU);c.fill();}
    c.globalAlpha=fade;c.beginPath();for(let i=0;i<=80;i++){const a=i/80*TAU,box=1/Math.max(Math.abs(cos(a))/(r.w/2),Math.abs(sin(a))/(r.h/2)),R0=lerp(rad+rag[i%40]*.9,box,sq);c[i?'lineTo':'moveTo'](r.cx+cos(a)*R0,r.cy+sin(a)*R0);}c.closePath();c.fillStyle=K.m;c.fill();
    if(sq<1){c.globalAlpha=fade*(1-sq)*.5;c.strokeStyle=K.dd;c.lineWidth=2.2;c.stroke();c.globalAlpha=fade*(1-sq)*.5*(1-seg(t,300,560));c.fillStyle=K.ll;c.beginPath();c.ellipse(r.cx-r.w*.2,r.cy-r.w*.36,r.w*.24,r.w*.07,-.5,0,TAU);c.fill();}
    c.globalAlpha=fade;num(c,x.num,r.cx,r.cy,V.fs,'#fff');},4);
  run.draw((c,t)=>{ // the dabber bottle, seen from slightly above
    const dn=E.in2(seg(t,0,L)),up=E.in2(seg(t,215,420)),h=(1-dn)+up;if(up>=1)return;const s=1+h*1.1,X=r.cx+h*44,Y=r.cy-h*96,q=t>L&&t<215?.93:1;
    const sr=r.w*(.95+h*.5);c.globalAlpha=.5*(1-h*.6);c.drawImage(glowImg('6,10,26'),r.cx+h*20+4-sr,r.cy+h*18+7-sr,sr*2,sr*2);
    c.globalAlpha=1-seg(up,.6,1);c.translate(X,Y);c.scale(s,s*q);const w=r.w*.6,H=r.w*1.75;c.rotate(.42);
    let g=c.createLinearGradient(-w,0,w,0);g.addColorStop(0,K.dd);g.addColorStop(.28,K.l);g.addColorStop(.5,K.m);g.addColorStop(1,K.dd);
    c.fillStyle='#f3ede0';rr(c,-w*.72,-w*.35,w*1.44,w*.7,5);c.fill();c.fillStyle='#cfc6b2';rr(c,-w*.72,-w*.1,w*1.44,w*.45,5);c.fill();
    c.fillStyle=g;rr(c,-w,-H,w*2,H-w*.25,9);c.fill();c.fillStyle='rgba(255,255,255,.9)';c.fillRect(-w,-H*.68,w*2,H*.27);c.fillStyle=K.m;c.font=`${H*.24}px 'Bebas Neue',sans-serif`;c.textAlign='center';c.textBaseline='middle';c.fillText('BINGO',0,-H*.535,w*1.8);
    g=c.createLinearGradient(-w*.7,0,w*.7,0);g.addColorStop(0,'#1a1f2c');g.addColorStop(.35,'#5b6684');g.addColorStop(1,'#0b0e16');c.fillStyle=g;rr(c,-w*.7,-H-w*.55,w*1.4,w*.7,5);c.fill();},6);
});

add('mark','keypress',620,(run,x)=>{
  const r=x.r,H=11;run.at(130,()=>run.commit());run.at(150,()=>{punch(run,r,.6);nudge(run,x.cell,0,.7);});
  run.draw((c,t)=>{const y=t<70?lerp(0,H,E.out3(t/70)):t<130?lerp(H,1,E.in2(seg(t,70,130))):t<190?1:t<330?1+H*1.25*E.out3(seg(t,190,330)):(1+H*1.25)*(1-E.back(seg(t,330,480),1.2)),red=t>=130,fade=1-seg(t,500,600);if(fade<=0)return;c.globalAlpha=fade;
    const lk=seg(t,100,150)*(1-seg(t,260,560));if(lk>0){c.save();const g=r.w*(1.25+.25*seg(t,130,300));c.globalCompositeOperation='multiply';c.globalAlpha=lk*.95;c.drawImage(glowImg(K.hlr),r.cx-g*1.5,r.cy-g*1.5,g*3,g*3);c.globalCompositeOperation='source-over';c.strokeStyle=K.hl;c.lineWidth=4*lk;c.globalAlpha=lk;rr(c,r.x-3,r.y-3,r.w+6,r.h+6,6);c.stroke();c.restore();}
    c.globalAlpha=fade;c.fillStyle='rgba(10,16,32,.35)';rr(c,r.x+2,r.y+4,r.w,r.h+3,6);c.fill();
    c.fillStyle=red?K.dd:'#b9b19e';rr(c,r.x,r.y-Math.max(0,y)+1,r.w,r.h+Math.max(0,y),5);c.fill();
    const g=c.createLinearGradient(0,r.y-y,0,r.b-y);if(red){g.addColorStop(0,K.l);g.addColorStop(1,K.m);}else{g.addColorStop(0,'#fff');g.addColorStop(1,'#ece7da');}c.fillStyle=g;rr(c,r.x,r.y-y,r.w,r.h,5);c.fill();c.strokeStyle=red?K.ll:'#fff';c.lineWidth=1.2;c.stroke();num(c,x.num,r.cx,r.cy-y,V.fs,red?'#fff':K.ink);});
});

add('mark','implode',780,(run,x)=>{
  const r=x.r,L=230;run.at(L,()=>{run.commit();run.anim(x.cell,[{transform:'scale(.35) rotate(-14deg)'},{transform:'scale(1.55) rotate(4deg)',offset:.32},{transform:'scale(.92) rotate(-1deg)',offset:.62},{transform:'none'}],{duration:380,easing:'ease-out'});nudge(run,x.cell,0,2);punch(run,r,1.2);
    particles(run,burst(20,r.cx,r.cy,160,400,()=>({s:rnd(2,3.6),col:pick(['#e3a53a',K.m,K.hl]),life:rnd(220,420),len:.03})),{add:false,drag:5});});
  run.anim(x.cell,[{transform:'none'},{transform:'scale(.35) rotate(-14deg)'}],{duration:L,easing:'cubic-bezier(.5,0,.9,.5)'});
  const ps=Array.from({length:44},()=>({a:rnd(TAU),d:rnd(60,125),w:rnd(0,70),s:rnd(1.6,3.4),col:pick(['#e3a53a','#c8892b',K.m,K.hl])}));
  run.draw((c,t)=>{if(t<L)for(const p of ps){const q=E.in2(seg(t,p.w,L));if(q<=0)continue;const a=p.a+q*2.4,d=p.d*(1-q),a2=p.a+Math.max(0,q-.09)*2.4,d2=p.d*(1-Math.max(0,q-.09));c.globalAlpha=Math.min(1,q*4);c.strokeStyle=p.col;c.lineWidth=p.s;c.lineCap='round';c.beginPath();c.moveTo(r.cx+cos(a)*d,r.cy+sin(a)*d);c.lineTo(r.cx+cos(a2)*d2,r.cy+sin(a2)*d2);c.stroke();}
    else{const k=1-seg(t,L,L+300);ring(c,r.cx,r.cy,r.w*(.5+2.1*E.out5(1-k)),6*k,K.m,k);ring(c,r.cx,r.cy,r.w*(.4+1.4*E.out5(1-k)),3*k,'#e3a53a',k);}});
});

add('wrong','slash',850,(run,x)=>{
  const r=x.r,m=r.w*.74;run.at(300,()=>{run.commit();});run.at(130,()=>shake(run,.45,130));run.at(250,()=>shake(run,.8,220));
  const st=[[-1,-1,1,1,90,190],[1,-1,-1,1,210,310]].map(a=>[...a,Array.from({length:14},()=>rnd(-1.2,1.2))]);
  run.draw((c,t)=>{const fade=1-seg(t,560,840);c.save();c.globalAlpha=fade*.18;c.fillStyle='#c8281e';if(t>90)c.fillRect(r.x,r.y,r.w,r.h);c.restore();
    for(const[ax,ay,bx,by,a,b,j]of st){const p=E.out2(seg(t,a,b));if(p<=0)continue;const N=13,up=[],lo=[],L=Math.hypot(bx-ax,by-ay),nx=-(by-ay)/L,ny=(bx-ax)/L;for(let i=0;i<=N;i++){const u=i/N*p,w=(1.6+4.6*Math.sqrt(sin(PI*clamp(i/N*.86+.08))))+j[i]*.6,X=r.cx+lerp(ax,bx,u)*m,Y=r.cy+lerp(ay,by,u)*m+sin(u*PI)*-3;up.push([X+nx*w,Y+ny*w]);lo.unshift([X-nx*w,Y-ny*w]);}
      c.globalAlpha=fade;c.fillStyle='#d4231a';poly(c,[...up,...lo],1);c.fill();c.globalAlpha=fade*.35;c.strokeStyle='#ff9a8c';c.lineWidth=1.4;poly(c,up.slice(1,-1));c.stroke();}});
});

add('unmark','peel',820,(run,x)=>{
  const r=x.r,cs=getComputedStyle(x.cell),fc=cs.backgroundColor,tc=cs.color,h=r.w/2,v=r.h/2;run.at(90,()=>run.commit());
  const nx=.78,ny=-.626,clipP=(p,d,s)=>{const o=[],f=q=>s*(q[0]*nx+q[1]*ny-d);p.forEach((a,i)=>{const b=p[(i+1)%p.length],u=f(a),v=f(b);if(u>=0)o.push(a);if(u*v<0){const k=u/(u-v);o.push([lerp(a[0],b[0],k),lerp(a[1],b[1],k)]);}});return o;};const sq=[[-h,-v],[h,-v],[h,v],[-h,v]],M=h*nx-v*ny;
  run.draw((c,t)=>{const p=E.io(seg(t,90,430)),d=lerp(-M,M,p),fall=E.in2(seg(t,400,800));if(fall>=1)return;c.translate(r.cx+fall*46,r.cy+fall*150-26*E.bump(seg(t,400,620)));c.rotate(fall*1.5);c.globalAlpha=1-seg(fall,.55,1);
    const rest=clipP(sq,d,1);if(rest.length>2){c.save();poly(c,rest,1);c.clip();c.fillStyle='#fff';c.fillRect(-h,-h,h*2,h*2);c.fillStyle=fc;c.fillRect(-h,-h,h*2,h*2);num(c,x.num,0,0,V.fs,tc);c.restore();}
    const fl=clipP(sq,d,-1).map(q=>{const e=2*(q[0]*nx+q[1]*ny-d);return[q[0]-e*nx,q[1]-e*ny];});if(fl.length>2){c.save();c.shadowColor='rgba(10,16,32,.5)';c.shadowBlur=9;c.shadowOffsetX=5;c.shadowOffsetY=6;poly(c,fl,1);const g=c.createLinearGradient(nx*d,ny*d,nx*(d+h*1.5),ny*(d+h*1.5));g.addColorStop(0,K.ll);g.addColorStop(.22,K.card);g.addColorStop(.6,K.on);g.addColorStop(1,K.ll);c.fillStyle=g;c.fill();c.restore();}});
});

add('unmark','blowaway',900,(run,x)=>{
  const r=x.r,n=15,s=r.w/n,late=x.cell.classList.contains('latest'),ps=[];run.at(90,()=>run.commit());for(let i=0;i<n;i++)for(let j=0;j<n;j++)ps.push({x:r.x+(i+.5)*s,y:r.y+(j+.5)*r.h/n,w:110+i*17+rnd(70),vx:rnd(110,250),vy:rnd(-90,26),ph:rnd(TAU),s:s*rnd(.8,1.25),col:late||Math.random()<.35?pick([K.m,K.l,K.d]):K.on});
  run.draw((c,t)=>{for(const p of ps){const q=(t-p.w)/520;if(q>=1)continue;const k=clamp(q);c.globalAlpha=1-k*k;c.fillStyle=p.col;const z=p.s*(1-k*.55);c.fillRect(p.x+p.vx*k*(.4+.6*k)-z/2,p.y+p.vy*k+sin(p.ph+k*7)*9*k-z/2,z,z);}});
});

add('mark','sticker',760,(run,x)=>{
  const r=x.r,L=130,a0=rnd(.35,.6)*sgn();run.at(L,()=>{run.commit();nudge(run,x.cell,0,1.1);punch(run,r,.9);});
  run.draw((c,t)=>{const p=E.in2(seg(t,0,L)),q=E.back(seg(t,L,L+150),2),s=t<L?lerp(2.6,1.12,p):lerp(1.12,1.06,q)*(1-.06*E.ios(seg(t,480,700))),an=lerp(a0,.09*Math.sign(a0),p)*(1-E.ios(seg(t,460,680))),h=1-p,o=1-seg(t,660,750),e=E.ios(seg(t,460,680)),w=r.w/2,v=r.h/2;if(o<=0)return;
    c.save();c.globalAlpha=o*Math.min(1,p*4+.2);c.translate(r.cx,r.cy-h*46);c.save();c.translate(6+h*26,8+h*62);c.rotate(an);c.scale(s,s);c.fillStyle=`rgba(8,12,28,${.34*(1-e)})`;rr(c,-w-2,-v-2,w*2+4,v*2+4,7);c.fill();c.restore();c.rotate(an);c.scale(s,s);c.fillStyle='#fff';const b=2.6*(1-e);rr(c,-w-b,-v-b,w*2+b*2,v*2+b*2,lerp(8,0,e));c.fill();const g=c.createLinearGradient(-w,-w,w,w);g.addColorStop(0,K.l);g.addColorStop(1,K.m);c.fillStyle=g;rr(c,-w,-v,w*2,v*2,lerp(6,0,e));c.fill();num(c,x.num,0,0,V.fs,'#fff');
    const k=E.ios(seg(t,190,440));c.save();rr(c,-w,-v,w*2,v*2,5);c.clip();c.globalAlpha=o*.5*(1-e);c.fillStyle='#fff';c.beginPath();c.ellipse(-w*.3,-w*.85,w*1.1,w*.42,-.25,0,TAU);c.fill();if(k>0&&k<1){c.globalAlpha=.85;const X=lerp(-w*1.8,w*1.8,k);poly(c,[[X-3,-w],[X+9,-w],[X-3,w],[X-15,w]],1);c.fill();}c.restore();c.restore();},5);
});

add('mark','jelly',1000,(run,x)=>{
  const r=x.r,L=120,h=r.w/2,v=r.h/2;run.at(L,()=>{run.commit();nudge(run,x.cell,0,1);});
  run.draw((c,t)=>{const w=t-L,d=Math.exp(-Math.max(0,w)/230),sq=t<L?.34*E.out2(t/L):.4*d*cos(w/46),sk=t<L?0:.24*d*sin(w/62),o=1-seg(t,860,980),red=seg(t,30,L),rd=lerp(9,0,seg(t,560,860));if(o<=0)return;const X=h*(1+sq*.55),Y=v*(1-sq*.6),bt=v,N=10,P=[];
    const sd=(ax,ay,bx,by,nx,ny,ph)=>{for(let i=0;i<N;i++){const f=i/N,b=E.bump(f)*h*.2*(t<L?sq*2:d*sin(w/52+ph));P.push([lerp(ax,bx,f)+nx*b,lerp(ay,by,f)+ny*b]);}};const t0=bt-Y*2;sd(-X+sk*h,t0,X+sk*h,t0,0,-1,0);sd(X+sk*h,t0,X,bt,1,0,1.4);sd(X,bt,-X,bt,0,1,2.8);sd(-X,bt,-X+sk*h,t0,-1,0,4.2);
    c.save();c.translate(r.cx,r.cy);c.lineJoin='round';c.globalAlpha=o*.3*Math.min(1,d*2);c.fillStyle='#0a1020';c.beginPath();c.ellipse(2,v+2,X*1.05,6,0,0,TAU);c.fill();c.globalAlpha=o;poly(c,P,1);const g=c.createLinearGradient(0,t0,0,bt);g.addColorStop(0,red>.5?K.l:'#fff');g.addColorStop(1,red>.5?K.m:K.on);c.fillStyle=c.strokeStyle=g;c.lineWidth=rd*.7;if(rd>.3)c.stroke();c.fill();c.save();poly(c,P,1);c.clip();c.globalAlpha=o*.6*seg(rd,0,5);c.fillStyle=K.ll;c.beginPath();c.ellipse(sk*h-X*.35,t0+Y*.35,X*.42,Y*.17,-.18,0,TAU);c.fill();c.globalAlpha=o*.35*seg(rd,0,5);c.fillStyle=K.dd;c.fillRect(-X*2,bt-4,X*4,8);c.restore();c.globalAlpha=o;c.translate(sk*h*.5,(t0+bt)/2);c.scale(1+sq*.4,1-sq*.5);num(c,x.num,0,0,V.fs,red>.5?'#fff':K.ink);c.restore();},5);
});

add('mark','switch',800,(run,x)=>{
  const r=x.r,L=130;run.at(L,()=>{run.commit();punch(run,r,.6);nudge(run,x.cell,0,.8);});
  run.draw((c,t)=>{const a=t<L?lerp(-1,-.1,E.in2(t/L)):lerp(-.1,1,E.back(seg(t,L,L+130),2.2)),fl=1-E.ios(seg(t,470,650)),o=1-seg(t,660,770),on=t>=L,g=r.w/2,v=r.h/2,z=a*fl*(t<60?seg(t,0,60):1);if(o<=0)return;const li=on?(1-.5*seg(t,L+80,650)):0;glow(c,r.cx,r.cy,r.w*(1.5+.4*li),K.hlr,li*.85*o,false);c.save();c.globalAlpha=o;c.translate(r.cx,r.cy);const fr=3*fl*seg(t,0,60);c.fillStyle='#d9d4c6';rr(c,-g-fr,-v-fr,g*2+fr*2,v*2+fr*2,6);c.fill();c.strokeStyle='rgba(60,50,30,.45)';c.lineWidth=1;c.stroke();c.fillStyle='#4a4436';c.fillRect(-g,-v,g*2,v*2);
      const w0=g*(1+.11*z),w1=g*(1-.11*z),y0=-v-(z<0?0:3*z),y1=v+(z>0?0:-3*z*-1);poly(c,[[-w0,y0],[w0,y0],[w1,y1],[-w1,y1]],1);const q=c.createLinearGradient(0,-v,0,v),A=on?[K.l,K.m,K.dd]:['#ffffff','#f3efe4','#c9c2b0'];if(z<0)A.reverse();q.addColorStop(0,fl<.05?A[1]:A[0]);q.addColorStop(.5,A[1]);q.addColorStop(1,fl<.05?A[1]:A[2]);c.fillStyle=q;c.fill();num(c,x.num,0,0,V.fs,on?'#fff':K.ink);c.restore();if(on){const k=1-seg(t,L,L+260);c.strokeStyle=K.hl;c.lineCap='round';c.lineWidth=3*k;c.globalAlpha=k;for(let i=0;i<12;i++){const b=i/12*TAU,d=r.w*(.85+.7*(1-k));c.beginPath();c.moveTo(r.cx+cos(b)*d,r.cy+sin(b)*d);c.lineTo(r.cx+cos(b)*(d+9*k),r.cy+sin(b)*(d+9*k));c.stroke();}}},5);
});

add('wrong','boing',950,(run,x)=>{
  const r=x.r,L=100;run.at(L,()=>run.commit());run.css(x.cell,'z-index','6');run.anim(x.cell,[{transform:'none'},{transform:'scale(1.12,.62)',offset:.12,easing:'ease-out'},{transform:'scale(.78,1.42) translateY(-5px)',offset:.27},{transform:'scale(1.2,.78)',offset:.42},{transform:'scale(.9,1.14)',offset:.57},{transform:'scale(1.06,.95)',offset:.74},{transform:'none'}],{duration:820,easing:'ease-in-out'});nudge(run,x.cell,L,1.6);
  run.draw((c,t)=>{const w=t-L;if(w<0)return;for(let i=0;i<3;i++){const k=seg(w,i*80,i*80+380);if(k>0&&k<1){c.globalAlpha=(1-k)*.8;c.strokeStyle='#d4231a';c.lineWidth=2.6*(1-k)+.5;const d=r.w*(.55+k*.75);rr(c,r.cx-d,r.cy-d*(1-.2*cos(w/40)),d*2,d*2*(1-.2*cos(w/40)),8+k*14);c.stroke();}}
    const k=seg(w,60,820);if(k<1){const s=E.back(seg(w,60,220),2.6)*1.15,X=r.cx+(r.cx>V.w/2?-1:1)*k*34,Y=r.cy-r.h*.6-118*k*(1.35-k);c.save();c.globalAlpha=1-seg(k,.75,1);c.translate(X,Y);c.rotate(k*2.2);c.scale(s,s);for(const[wd,col]of[[12,'#fff'],[7.5,'#d4231a']]){c.strokeStyle=col;c.lineWidth=wd;c.lineCap='round';c.beginPath();c.moveTo(-8,-8);c.lineTo(8,8);c.moveTo(8,-8);c.lineTo(-8,8);c.stroke();}c.restore();}},7);
});

// ── ROWS: TWO AWAY, ONE AWAY, FULL ──
add('warm','raise',1150,(run,x)=>{
  const q=x.rr,sh=run.el({left:q.x-6,top:q.y+2,width:q.w+12,height:q.h});sh.style.cssText+=';background:rgba(10,16,32,.5);border-radius:10px;box-shadow:0 0 18px 5px rgba(10,16,32,.5)';const hl=run.el({left:q.x,top:q.y,width:q.w,height:q.h},'a-hole');run.dom.insertBefore(hl,sh);const b=rowClone(run,x);b.style.borderRadius='5px';b.style.overflow='hidden';b.style.boxShadow='0 0 0 1.5px #ecc080';
  const D=1080,T=(y,rx,s)=>`perspective(620px) translateY(${y}px) rotateX(${rx}deg) scale(${s})`;
  const gl=document.createElement('div');gl.style.cssText='position:absolute;inset:0;background:linear-gradient(105deg,transparent 40%,rgba(255,240,190,.95) 50%,transparent 60%)';b.appendChild(gl);
  run.anim(b,[{transform:T(0,0,1),easing:'cubic-bezier(.2,.9,.3,1)'},{transform:T(-17,26,1.055),offset:.28,easing:'ease-in-out'},{transform:T(-19,-15,1.06),offset:.68,easing:'cubic-bezier(.6,0,.9,.6)'},{transform:T(0,0,1),offset:.93},{transform:T(0,0,1)}],D);
  run.anim(gl,[{transform:'translateX(-70%)',offset:0},{transform:'translateX(-60%)',offset:.2},{transform:'translateX(70%)',offset:.72},{transform:'translateX(70%)'}],D);
  run.anim(sh,[{opacity:0},{opacity:.95,transform:'translateY(13px)',offset:.28},{opacity:.95,transform:'translateY(15px)',offset:.68},{opacity:0,transform:'none',offset:.93},{opacity:0}],D);
},{tint:i=>[170+i*30,380]});

add('full','barrelroll',1500,(run,x)=>{
  const q=x.rr,h=q.h/2,D=1300,box=run.el({left:q.x,top:q.y,width:q.w,height:q.h});box.style.perspective='700px';const hole=document.createElement('div');hole.className='a-face a-hole';box.appendChild(hole);
  const sh=document.createElement('div');sh.style.cssText='position:absolute;inset:9px -1px -7px;background:rgba(10,16,32,.55);border-radius:12px;box-shadow:0 0 18px 4px rgba(10,16,32,.55)';box.appendChild(sh);
  const bar=document.createElement('div');bar.className='a-3d';box.appendChild(bar);const src=rowClone(run,x);src.remove();const sd=[];
  [0,1,2,3].forEach(i=>{const f=document.createElement('div');f.className='a-face'+(i%2?' a-goldface':'');f.style.transform=`rotateX(${i*90}deg) translateZ(${h}px)`;if(i%2)f.innerHTML='<span>★</span><span>FULL REKKE</span><span>★</span>';else{const n=src.cloneNode(true);n.style.cssText='position:absolute;inset:0';f.appendChild(n);}
    const o=document.createElement('div');o.style.cssText='position:absolute;inset:0;background:#1a0d00;opacity:0';f.appendChild(o);bar.appendChild(f);sd.push(o);});
  const T=(z,a)=>`translateZ(${-h+z}px) rotateX(${a}deg)`;
  run.anim(bar,[{transform:T(0,0),easing:'cubic-bezier(.3,.6,.3,1)'},{transform:T(46,-10),offset:.13,easing:'cubic-bezier(.5,0,.3,1.25)'},{transform:T(52,-90),offset:.36,easing:'linear'},{transform:T(54,-93),offset:.64,easing:'cubic-bezier(.6,-.2,.5,1)'},{transform:T(30,-352),offset:.88,easing:'cubic-bezier(.6,0,.9,.6)'},{transform:T(-4,-360),offset:.95},{transform:T(0,-360)}],D);
  run.anim(sd[0],[{opacity:0},{opacity:.6,offset:.34},{opacity:.5,offset:.7},{opacity:0,offset:.88},{opacity:0}],D);run.anim(sd[1],[{opacity:.65,offset:0},{opacity:0,offset:.36},{opacity:0,offset:.64},{opacity:.6,offset:.74},{opacity:0}],D);
  run.anim(sh,[{opacity:0},{opacity:1,transform:'translateY(10px)',offset:.13},{opacity:1,transform:'translateY(10px)',offset:.85},{opacity:0,transform:'none',offset:.95},{opacity:0}],D);
  run.at(D,()=>box.remove());run.at(D*.95,()=>{shake(run,.8,240);particles(run,Array.from({length:30},()=>{const s=sgn();return{x:s>0?q.r:q.x,y:q.cy+rnd(-h,h),vx:s*rnd(20,200),vy:rnd(-190,40),s:rnd(1.4,2.8),col:pick(['#e3a53a','#ffd45e','#c8892b']),life:rnd(240,520)};}),{g:600,drag:2,add:false});});
  run.draw((c,t)=>{const k=seg(t,D*.38,D*.62);if(k>0&&k<1){const X=lerp(q.x-20,q.r+20,k);c.save();c.beginPath();c.rect(q.x-8,q.y-6,q.w+16,q.h+12);c.clip();c.globalAlpha=.85;const g=c.createLinearGradient(X-34,0,X+34,0);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.5,'rgba(255,255,255,.95)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(X-34,q.y-6,68,q.h+12);c.restore();twinkle(c,X,q.y-3,16*E.bump(k),E.bump(k));}});
});

add('full','goldfoil',1700,(run,x)=>{
  const cs=x.row.map(R),q=x.rr,foil=memo('foil'+Math.round(cs[0].w),()=>sheet(cs[0].w,cs[0].h,c=>{const w=cs[0].w,g=c.createLinearGradient(0,0,w*.6,w);g.addColorStop(0,'#fff2b0');g.addColorStop(.3,'#f2c14a');g.addColorStop(.55,'#c98a1d');g.addColorStop(.75,'#f6cf62');g.addColorStop(1,'#a56a10');c.fillStyle=g;c.fillRect(0,0,w,w);for(let i=0;i<70;i++){c.globalAlpha=rnd(.05,.2);c.fillStyle=pick(['#fff','#8a5208']);c.beginPath();c.ellipse(rnd(w),rnd(w),rnd(1,6),rnd(.5,2),rnd(TAU),0,TAU);c.fill();}c.globalAlpha=1;c.strokeStyle='rgba(255,250,215,.9)';c.lineWidth=1.6;c.beginPath();c.moveTo(1,w-1);c.lineTo(1,1);c.lineTo(w-1,1);c.stroke();c.strokeStyle='rgba(98,56,4,.75)';c.beginPath();c.moveTo(w-1,1);c.lineTo(w-1,w-1);c.lineTo(1,w-1);c.stroke();}));
  const tw=Array.from({length:9},()=>({x:rnd(q.x,q.r),y:rnd(q.y,q.b),t:rnd(480,1250),r:rnd(8,17)}));
  run.draw((c,t)=>{cs.forEach((r,i)=>{const p=E.back(seg(t,i*46,i*46+230),2.6),o=1-E.ios(seg(t,1200+i*34,1420+i*34));if(p<=0||o<=0)return;const e=x.row[i],late=e.classList.contains('latest');c.save();c.globalAlpha=o*seg(t,i*46,i*46+90);c.translate(r.cx,r.cy);const z=lerp(1.75,1,p);c.scale(z,z);c.drawImage(foil,-r.w/2,-r.h/2,r.w,r.h);if(e.dataset.num){num(c,e.dataset.num,0,1.2,V.fs,'rgba(255,248,205,.95)');num(c,e.dataset.num,0,0,V.fs,late?K.dd:'#5a3403');}c.restore();
      const f=1-seg(t,i*46+120,i*46+330);if(t>i*46+120&&f>0)glow(c,r.cx,r.cy,r.w*.95,'255,240,190',f*.8);});
    const k=E.ios(seg(t,620,1080));if(k>0&&k<1){c.save();c.beginPath();c.rect(q.x,q.y,q.w,q.h);c.clip();const X=lerp(q.x-50,q.r+50,k);c.translate(X,q.cy);c.transform(1,0,-.5,1,0,0);const g=c.createLinearGradient(-36,0,36,0);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.5,'rgba(255,255,255,1)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(-36,-q.h,72,q.h*2);c.restore();}
    for(const s of tw){const a=E.bump(seg(t,s.t,s.t+330));twinkle(c,s.x,s.y,s.r*a,a);}});
});

add('warm','twinstars',1650,(run,x)=>{
  const M=x.miss.map(R),st=M.map((m,i)=>({m,t0:i*170,t1:430+i*170,sx:m.cx+(m.cx<V.w/2?-1:1)*-V.w*.42,sy:-30,ph:rnd(TAU)}));
  const at=(s,p)=>[lerp(s.sx,s.m.cx,p),lerp(s.sy,s.m.cy,p)-sin(p*PI)*38];const dust=particles(run,[],{g:70,drag:1.4,add:false,z:6,paintP:(c,p,k)=>{c.globalAlpha=clamp(k*1.6);c.fillStyle=p.col;starPath(c,p.x,p.y,p.s*(.5+.5*k),p.s*.4*(.5+.5*k),p.age/160+p.ph);c.fill();}});
  const cols=['#ffb400','#ffd23c','#ff8a1f','#5b78ff'];
  st.forEach((s,i)=>run.at(s.t1,()=>{hop(run,x.miss[i],1.5,460);nudge(run,x.miss[i],0,.7);for(let k=0;k<16;k++){const a=k/16*TAU,v=rnd(90,230);dust.push({x:s.m.cx,y:s.m.cy,vx:cos(a)*v,vy:sin(a)*v-30,s:rnd(3,6.5),ph:rnd(TAU),col:pick(cols),life:rnd(420,820)});}}));
  run.draw((c,t)=>shade(c,.34*seg(t,0,140)*(1-seg(t,650,1050))),-1);
  run.draw((c,t)=>st.forEach(s=>{const p=E.in2(seg(t,s.t0,s.t1));
    if(t>s.t0&&t<s.t1+130){c.lineCap='round';const lo=Math.max(0,p-.42),f=1-seg(t,s.t1,s.t1+130);for(const[w,col,al]of[[15,'255,150,30',.4],[8,'255,205,80',.8],[3,'255,253,235',1]])for(let i=0;i<14;i++){const a=at(s,lerp(lo,p,i/14)),b=at(s,lerp(lo,p,(i+1)/14));c.globalAlpha=1;c.strokeStyle=`rgba(${col},${al*(i+1)/14*f})`;c.lineWidth=w*(i+2)/15;c.beginPath();c.moveTo(...a);c.lineTo(...b);c.stroke();}
      if(t<s.t1){const[a,b]=at(s,p);glow(c,a,b,34,'255,215,110',.9);star3D(c,a,b,15,t/90);if(Math.random()<.7)dust.push({x:a,y:b,vx:rnd(-40,40),vy:rnd(-40,40),s:rnd(2,4.5),ph:rnd(TAU),col:pick(cols),life:rnd(260,560)});}}
    if(t>=s.t1){const w=t-s.t1,m=s.m;glow(c,m.cx,m.cy,m.w*2.1,'255,215,110',1-seg(w,0,300),false);ring(c,m.cx,m.cy,m.w*(.5+1.2*E.out3(seg(w,0,420))),5*(1-seg(w,0,420)),'#ffb400',1);
      const k=E.back(seg(w,60,330),2.4)*(1-E.in3(seg(w,720,930)));if(k>0){star3D(c,m.r-3,m.y+3,10.5*k,w/210);twinkle(c,m.r-3,m.y+3,17*E.bump(seg(w,300,700)),E.bump(seg(w,300,700)));}
      rr(c,m.x-1,m.y-1,m.w+2,m.h+2,4);c.globalAlpha=1-seg(w,700,950);c.strokeStyle='#ffb400';c.lineWidth=2.6;c.stroke();}}),5);
},{tint:(i,d)=>[430+d*65,380]});

add('warm','toigjen',1900,(run,x)=>{
  const o=igjen(run,x,x.left,V.w*.62,640);run.at(180,()=>shake(run,.4,260));
  run.draw((c,t)=>{shade(c,.46*seg(t,0,140)*(1-seg(t,900,1300)));glow(c,V.w/2,o.Y,V.w*.55,'255,170,50',.5*seg(t,80,260)*(1-seg(t,650,900)));},-1);
  run.draw((c,t)=>{const k=seg(t,980,1080)*(1-seg(t,1600,1880));if(k>0)o.M.forEach(m=>{const p=.5+.5*sin((t-980)/70);c.globalAlpha=k;rr(c,m.x-1.5,m.y-1.5,m.w+3,m.h+3,5);c.lineWidth=3+p*1.6;c.strokeStyle='#f0a51a';c.stroke();});},5);
},{tint:(i,d)=>[980+d*60,380]});

add('hot','enigjen',LOOP,(run,x)=>{
  const o=igjen(run,x,x.left,V.w*.86,820),m=o.M[0],n=x.miss[0].dataset.num,T=820+330;run.at(200,()=>{shake(run,1.1,420);punch(run,x.rr,.8);});
  run.draw((c,t)=>{shade(c,.7*seg(t,0,130)*(1-seg(t,1300,1900)));const k=seg(t,60,260)*(1-seg(t,820,1200));if(k>0)rays(c,V.w/2,o.Y,t/2600,14,V.w*.8,'255,190,80',.75*k);},-1);
  const gt=memo('gtile',()=>sheet(60,54,c=>{const g=c.createLinearGradient(0,0,46,60);[['#fff3b0',0],['#ffcf45',.3],['#d8911a',.55],['#ffe27a',.78],['#c47d10',1]].forEach(([a,b])=>g.addColorStop(b,a));c.fillStyle=g;rr(c,0,0,60,54,7);c.fill();c.lineWidth=3;c.strokeStyle='rgba(255,252,220,.9)';rr(c,2.5,2.5,55,49,5);c.stroke();c.strokeStyle='rgba(110,60,0,.75)';c.lineWidth=2;rr(c,1,1,58,52,7);c.stroke();},2));
  run.draw((c,t)=>{const a=seg(t,T,o.end);if(a<=0)return;const w=t-o.end,first=w<1700,u=first?((w%1700)+1700)%1700:(w-1700)%4600,b=w>0&&first?E.bump(seg(u,0,420)):0,cl=E.ios(seg(w,1500,2300)),s=lerp(1.08,.98,cl)+.13*b+(w<0?.16*a:.16*(1-E.out3(seg(w,0,300)))),g=(m.w+3)*s,h=(m.h+3)*s;
    if(w>0&&first)for(const d of[0,160]){const k=seg(u,d,d+760);if(k>0&&k<1){c.globalAlpha=(1-k)*.95;const z=g/2+k*21,v=h/2+k*21;rr(c,m.cx-z,m.cy-v,z*2,v*2,5+k*9);c.lineWidth=3.6*(1-k)+.4;c.strokeStyle='#e8a020';c.stroke();}}
    c.globalAlpha=a;c.fillStyle='rgba(60,30,0,.4)';rr(c,m.cx-g/2,m.cy-h/2+2,g,h,5);c.fill();c.drawImage(gt,m.cx-g/2,m.cy-h/2,g,h);num(c,n,m.cx,m.cy+1,V.fs*1.02*s,'rgba(255,248,205,.9)');num(c,n,m.cx,m.cy,V.fs*1.02*s,'#4a2500');
    if(x.miss[0].classList.contains('jackpot'))cornerStar(c,m);
    const sh=seg(u,520,980);if(w>0&&sh>0&&sh<1){c.save();rr(c,m.cx-g/2,m.cy-h/2,g,h,5);c.clip();c.globalAlpha=.85;c.fillStyle='#fffbe4';const X=lerp(m.cx-g,m.cx+g,sh);poly(c,[[X-3,m.cy-g],[X+8,m.cy-g],[X-6,m.cy+g],[X-17,m.cy+g]],1);c.fill();c.restore();}
    if(w>0)(first?[[.5,-.5,600],[-.46,.42,1000]]:[[.42,-.42,1000]]).forEach(([i,j,d])=>{const k=E.bump(seg(u,d,d+420));twinkle(c,m.cx+i*g,m.cy+j*h,(first?13:8)*k,k,'255,236,170');});},6,null,1900);
},{tint:(i,d)=>[1150+d*50,380],settled:3950,idle:t=>{const u=(t-1522-1700)%4600;return u<500?500-u:u<1450?0:5100-u;}});

add('hot','orbit',LOOP,(run,x)=>{
  const m=R(x.miss[0]),n=x.miss[0].dataset.num,own=x.row.filter(e=>e.dataset.num&&e!==x.miss[0]),col=['#e2341f','#f1b924','#2a9d57','#3d6fe0','#e0559a'],B=own.map((e,i)=>({e,r:R(e),n:e.dataset.num,col:col[i%5],t0:80+i*130,ph:i/own.length*TAU})),D=560,end=80+own.length*130+D,Z=[end+1900,end+2700];
  const rx=Math.min(m.w*1.62,V.w-m.cx-15,m.cx-15),tl=-.2,orb=(b,t)=>{const a=b.ph+t/520,X=cos(a)*rx,Y=sin(a)*m.h*.62;return[m.cx+X*cos(tl)-Y*sin(tl),m.cy+X*sin(tl)+Y*cos(tl),sin(a)];};
  B.forEach(b=>run.at(b.t0,()=>hop(run,b.e,1.2,260)));
  run.draw((c,t)=>shade(c,.5*seg(t,0,200)*(1-seg(t,end,end+700))),-1);
  run.draw((c,t)=>{const L=B.map(b=>{const k=E.ios(seg(t,b.t0,b.t0+D)),[X,Y,z]=orb(b,t),x0=lerp(b.r.cx,X,k),y0=lerp(b.r.cy,Y,k)-sin(k*PI)*74;return{b,k,x:x0,y:y0,z:k<1?1:z,s:E.out3(seg(t,b.t0,b.t0+160))*(1+.2*(k<1?sin(k*PI):0))*(1+.2*(k<1?0:z))};}).sort((a,b)=>a.z-b.z);
    const oa=seg(t,end-300,end+200);c.save();c.translate(m.cx,m.cy);c.rotate(tl);c.globalAlpha=oa*.6;c.strokeStyle='#5b6fb8';c.lineWidth=1.3;c.setLineDash([2.5,5]);c.lineDashOffset=-t/60;c.beginPath();c.ellipse(0,0,rx,m.h*.62,0,PI,TAU);c.stroke();c.restore();
    const put=o=>{if(o.s<=0)return;if(o.k>=1)for(let i=5;i>0;i--){const[X,Y,z]=orb(o.b,t-i*30);c.globalAlpha=.09*(6-i)*(z*o.z<0?0:1);c.fillStyle=o.b.col;c.beginPath();c.arc(X,Y,12.5*(1+.2*z)*(1-i*.1),0,TAU);c.fill();}c.globalAlpha=1;if(o.z>0){c.globalAlpha=.25;c.fillStyle='#0a1020';c.beginPath();c.ellipse(o.x+3,o.y+14*o.s,11*o.s,4.5*o.s,0,0,TAU);c.fill();c.globalAlpha=1;}ball(c,o.x,o.y,12.5*o.s,o.b.n,{col:o.b.col,a:o.k<1?(1-o.k)*-6.28:0});if(o.z<0&&o.k>=1){c.globalAlpha=-o.z*.32;c.fillStyle='#10182e';c.beginPath();c.arc(o.x,o.y,12.5*o.s,0,TAU);c.fill();c.globalAlpha=1;}};
    L.filter(o=>o.z<=0).forEach(put);const u=t%1300,s=1.12+.09*E.bump(seg(u,0,380));if(t>300){const a=seg(t,300,600);c.save();c.globalAlpha=a;c.fillStyle='rgba(20,28,60,.35)';rr(c,m.cx-m.w*s/2+1,m.cy-m.h*s/2+4,m.w*s,m.h*s,5);c.fill();c.restore();c.globalAlpha=a;tile(c,m,n,'#fff','#16235c',s,5);c.globalAlpha=a;rr(c,m.cx-m.w*s/2,m.cy-m.h*s/2,m.w*s,m.h*s,5);c.lineWidth=3;c.strokeStyle='#e3a53a';c.stroke();}
    L.filter(o=>o.z>0).forEach(put);},6,Z,end+700);
  quiet(run,Z,(c,t,k)=>{rim(c,m,'#e3a53a',.8*k,2);const a=t/900,z=sin(a),X=m.cx+cos(a)*m.w*.56,Y=m.cy+z*m.h*.3-cos(a)*3;c.save();if(z<0){c.beginPath();c.rect(m.x-30,m.y-30,m.w+60,m.h+60);c.rect(m.x-1,m.y-1,m.w+2,m.h+2);c.clip('evenodd');}ball(c,X,Y,4.6+.7*z,'',{col:'#f1b924',a:-a*2,alpha:k});c.restore();});
},{tint:i=>[200+i*70,380],settled:4100});

add('full','ribbon',1900,(run,x)=>{
  const q=x.rr,h=q.h*.86,T0=420;run.at(T0,()=>{shake(run,.35,200);particles(run,Array.from({length:26},()=>({x:rnd(q.x,q.r),y:q.cy,vx:rnd(-60,60),vy:rnd(-190,-40),s:rnd(1.4,3),col:pick(['#ffd45e','#e3a53a','#fff3c4']),life:rnd(300,650)})),{g:420,drag:1.6,add:false,z:7});});
  run.draw((c,t)=>{const a=E.io(seg(t,0,T0)),z=E.in3(seg(t,1420,1860)),W=q.w/2+14;if(a<=0||z>=1)return;const x0=q.cx-W*a,x1=q.cx+W*a,wv=v=>q.cy+sin(v/34+t/170)*2.4*(1-.4*seg(t,T0,900))+z*z*170+z*(v-q.cx)*.35;c.save();c.globalAlpha=1-seg(z,.6,1);
    for(const s of[-1,1]){const e=s<0?x0:x1,y=wv(e);c.fillStyle='#7c0f08';poly(c,[[e-s*16,y-h/2+7],[e+s*13,y-h/2+7],[e+s*5,y+6],[e+s*13,y+h/2+6],[e-s*16,y+h/2+6]],1);c.fill();}
    const band=(o0,o1)=>{c.beginPath();for(let i=0;i<=30;i++){const v=lerp(x0,x1,i/30);c[i?'lineTo':'moveTo'](v,wv(v)+o0);}for(let i=30;i>=0;i--){const v=lerp(x0,x1,i/30);c.lineTo(v,wv(v)+o1);}c.closePath();};
    c.fillStyle='rgba(8,12,28,.35)';c.save();c.translate(2,6);band(-h/2,h/2);c.fill();c.restore();const g=c.createLinearGradient(x0,0,x1+.1,0);for(let i=0;i<=8;i++)g.addColorStop(i/8,(i+(t/420|0))%2?'#e2341f':'#b81d12');c.fillStyle=g;band(-h/2,h/2);c.fill();c.fillStyle='#ffd45e';band(-h/2+2.5,-h/2+4.5);c.fill();band(h/2-4.5,h/2-2.5);c.fill();
    c.save();band(-h/2,h/2);c.clip();const s='★ FULL REKKE ★',px=h*.82;c.font=`${px}px 'Bebas Neue',sans-serif`;c.textBaseline='middle';c.textAlign='left';const gap=2.4,wd=[...s].map(k=>c.measureText(k).width),tw=wd.reduce((m,n)=>m+n+gap,-gap);let X=q.cx-tw/2;[...s].forEach((k,i)=>{const m=X+wd[i]/2,y=wv(m)+px*.05;c.fillStyle='rgba(70,4,0,.75)';c.fillText(k,X,y+1.6);c.fillStyle='#fff1c2';c.fillText(k,X,y);X+=wd[i]+gap;});
    const k=E.ios(seg(t,700,1200));if(k>0&&k<1){const X=lerp(q.x-40,q.r+40,k),g=c.createLinearGradient(X-30,0,X+30,0);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.5,'rgba(255,255,255,.75)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(X-30,q.y-30,60,q.h+60);}c.restore();c.restore();},6);
});

// ── BINGO AND JACKPOT ──
add('win','goldrush',4700,(run,x)=>{
  winBase(run,x);const q=x.rr,ls=word('BINGO','gold',V.w*.86),Y=wordY(x,ls[0].px);
  run.draw((c,t)=>{shade(c,.7*seg(t,HIT,HIT+200)*(1-seg(t,3700,4600)));const k=seg(t,HIT,500)*(1-seg(t,3500,4300));rays(c,V.w/2,Y,t/2600,14,V.h*.75,'255,190,70',k*.62);glow(c,V.w/2,Y,V.w*.62,'255,170,50',k*.5);},-1);
  const C=coins(130,i=>{const e=i<70;return{x:rnd(q.x,q.r),y:q.cy,vx:rnd(-190,190),vy:rnd(-820,-330),wait:e?rnd(60):rnd(150,1500)};});
  run.at(HIT,()=>{particles(run,C.filter((_,i)=>i%3),{g:1250,drag:.25,z:4,add:false,paintP:coinP,floor:V.h-11,bounce:.42});particles(run,C.filter((_,i)=>i%3===0).map(p=>({...p,s:p.s*1.75,vx:p.vx*1.3})),{g:1400,z:9,add:false,paintP:coinP});
    particles(run,Array.from({length:60},()=>({x:rnd(q.x,q.r),y:q.cy,vx:rnd(-260,260),vy:rnd(-520,-60),s:rnd(1.2,3),col:pick(['#ffe08a','#fff6d0','#ffb83c']),life:rnd(400,1000)})),{g:500,drag:1.4});});
  run.draw((c,t)=>{const f=E.bump(seg(t,HIT,1500));c.globalCompositeOperation='lighter';c.globalAlpha=f*.8;c.drawImage(glowImg('255,190,70'),q.x-40,q.cy-90,q.w+80,180);},3);
  const tw=Array.from({length:16},()=>({x:rnd(V.w*.08,V.w*.92),y:Y+rnd(-50,40),t:rnd(1000,3500),r:rnd(9,22)}));
  run.draw((c,t)=>{slam(c,ls,t,420,Y,{hold:3700});for(const s of tw){const a=E.bump(seg(t,s.t,s.t+380));twinkle(c,s.x,s.y,s.r*a,a);}},7);run.at(660+280,()=>shake(run,.9,380));
});

add('win','shatter',4300,(run,x)=>{
  const pic=snap(),P=pic.P,cx=x.r.cx-P.x,cy=x.r.cy-P.y,ls=word('BINGO','gold',V.w*.88),Y=clamp(wordY(x,ls[0].px),V.h*.4,V.h*.64),T1=430,T2=2850,T3=3500;
  const rad=[0,42,92,160,250,370,540,1000],N=11,ang=Array.from({length:N},(_,i)=>i/N*TAU+rnd(-.17,.17)),jit=rad.map(()=>ang.map(()=>[rnd(-.14,.14),rnd(.84,1.16)]));const V0=(r,a)=>{const k=a%N,w=ang[k]+(a>=N?TAU:0)+(r>1?jit[r][k][0]:0),d=rad[r]*(r&&r<7?jit[r][k][1]:1);return[cx+cos(w)*d,cy+sin(w)*d];};
  const box=(p)=>{for(const[i,v,s]of[[0,0,1],[0,P.w,-1],[1,0,1],[1,P.h,-1]]){const o=[];p.forEach((a,j)=>{const b=p[(j+1)%p.length],u=(a[i]-v)*s,w=(b[i]-v)*s;if(u>=0)o.push(a);if(u*w<0){const k=u/(u-w);o.push([lerp(a[0],b[0],k),lerp(a[1],b[1],k)]);}});p=o;if(p.length<3)return null;}return p;};
  const sh=[];for(let r=0;r<7;r++)for(let a=0;a<N;a++){const p=box(r?[V0(r,a),V0(r+1,a),V0(r+1,a+1),V0(r,a+1)]:[V0(0,a),V0(1,a),V0(1,a+1)]);if(!p)continue;const gx=p.reduce((s,q)=>s+q[0],0)/p.length,gy=p.reduce((s,q)=>s+q[1],0)/p.length,dx=gx-cx,dy=gy-cy,d=Math.hypot(dx,dy)||1,X0=gx+P.x,Y0=gy+P.y,up=Y0<Y?-1:1,tx=V.w/2+(X0-V.w/2)*rnd(1.02,1.5)+rnd(-22,22),ty=Y+up*(ls[0].px*.66+Math.abs(Y0-Y)*rnd(.62,1.12)+rnd(30));sh.push({p:p.map(q=>[q[0]-gx,q[1]-gy]),x:gx+P.x,y:gy+P.y,ox:gx,oy:gy,vx:tx-X0,vy:ty-Y0,vz:rnd(-330,130),rx:rnd(-2.6,2.6),ry:rnd(-2.6,2.6),rz:rnd(-1.3,1.3)});}
  const cracks=ang.map((a,k)=>rad.slice(0,7).map((_,r)=>V0(r,k))),webs=[1,2,3,4].map(r=>ang.map((_,a)=>V0(r,a)));
  run.at(T1,()=>{run.css(paper,'opacity','0');});run.at(T3,()=>{paper.style.removeProperty('opacity');shake(run,1.3,420);particles(run,burst(40,x.r.cx,x.r.cy,100,460,()=>({s:rnd(1.4,3),col:pick(['#fff','#ffe39a','#bfe0ff']),life:rnd(300,700)})),{drag:2});});run.at(HIT,()=>shake(run,.8,300));
  run.draw((c,t)=>{shade(c,.8*seg(t,T1-60,T1+60)*(1-seg(t,T3,T3+650)));const k=seg(t,T1,T1+120)*(1-seg(t,T2+250,T3));if(k>0){glow(c,V.w/2,Y,V.h*.6,'255,170,60',k*.8);rays(c,V.w/2,Y,t/3000,16,V.h*.9,'255,205,110',k*.7);glow(c,V.w/2,Y,V.w*.5,'255,246,214',k*(.45+.55*(1-seg(t,T1,T1+500))));}},-2);
  run.draw((c,t)=>{const k=seg(t,T1,T1+100)*(1-seg(t,T2+350,T3-40));if(k<=0)return;const s=lerp(.5,1,E.out5(seg(t,T1,T1+700)))*lerp(1,.7,E.in3(seg(t,T2,T3)));ls.forEach((l,i)=>letter(c,l,V.w/2+l.x*s,Y+4*sin(t/260-i*.6),s,0,k,1,((t-T1-750)%1500-i*70)/420));},8.5);
  run.draw((c,t)=>{
    if(t>=HIT*.6&&t<T1){const g=E.out3(seg(t,HIT*.6,T1-90));c.save();c.translate(P.x,P.y);rr(c,0,0,P.w,P.h,12);c.clip();const ln=(p,w)=>{c.lineJoin='bevel';poly(c,p.map(v=>[v[0]+1.4,v[1]+1.4]));c.strokeStyle='#fff';c.lineWidth=w+1.6;c.stroke();poly(c,p);c.strokeStyle='#1e2c4a';c.lineWidth=w;c.stroke();};
        cracks.forEach(p=>{const n=g*6,i=n|0,q=p.slice(0,i+1);if(i<6)q.push([lerp(p[i][0],p[i+1][0],n-i),lerp(p[i][1],p[i+1][1],n-i)]);ln(q,1.7);});webs.forEach((w,i)=>{if(g>.25+i*.2)ln([...w,w[0]],1);});const lt=seg(t,T1-170,T1);if(lt>0){c.globalCompositeOperation='source-over';glow(c,cx,cy,P.w*lt,'255,226,150',lt,false);cracks.forEach(p=>{poly(c,p);c.strokeStyle=`rgba(255,190,80,${lt})`;c.lineWidth=5*lt;c.stroke();});}c.restore();return;}
    if(t<T1||t>T3){if(t>T3){const f=1-seg(t,T3,T3+420);c.save();c.translate(P.x,P.y);rr(c,0,0,P.w,P.h,12);c.clip();cracks.forEach(p=>{poly(c,p);c.strokeStyle=`rgba(255,184,60,${f})`;c.lineWidth=4*f;c.stroke();});webs.forEach(p=>{poly(c,p,1);c.stroke();});c.restore();glow(c,x.r.cx,x.r.cy,V.w*(1.1-f*.3),'255,226,160',f,false);}return;}
    const back=E.io(seg(t,T2,T3)),out=E.out5(seg(t,T1,T1+900))+.12*seg(t,T1,T2),s=out*(1-back);sh.sort((a,b)=>a.vz-b.vz);
    for(const f of sh){const z=f.vz*s,k=620/(620-z),ax=f.rx*s,ay=f.ry*s,az=f.rz*s,CX=V.w/2,CY=V.h/2,X=CX+(f.x+f.vx*s-CX)*k,Yy=CY+(f.y+f.vy*s-CY)*lerp(1,k,.45)+5*sin(t/420+f.rz*3)*s;const ca=cos(ay),sa=sin(ay),cb=cos(ax),sb=sin(ax),cc=cos(az),sc=sin(az),nz=ca*cb;
      c.save();c.translate(X,Yy);c.scale(k,k);c.transform(cc*ca,sc*ca,-sc*cb+cc*sa*sb,cc*cb+sc*sa*sb,0,0);poly(c,f.p,1);if(nz>0){c.save();c.clip();c.drawImage(pic,-f.ox,-f.oy,P.w,P.h);c.restore();}else{c.fillStyle='#c4cbdb';c.fill();}
      const li=clamp(.5+.5*(sa*.8+sb*.6));c.globalAlpha=clamp(Math.abs(s)*1.2)*.5;c.fillStyle=li>.5?`rgba(255,226,150,${(li-.5)*1.5})`:`rgba(6,12,34,${(.5-li)*1.7})`;c.fill();c.globalAlpha=clamp(s*3);c.strokeStyle='rgba(235,245,255,.9)';c.lineWidth=1.1;c.stroke();c.restore();}
    const f=1-seg(t,T1,T1+190);if(f>0){c.globalAlpha=f*.85;c.fillStyle='#fff7df';c.fillRect(0,0,V.w,V.h);}
  },8);
});

add('win','ballstorm',5200,(run,x)=>{
  winBase(run,x,{shake:.8,flash:220});const rB=Math.min(V.w*.093,40),Y=clamp(wordY(x,rB*2),0,V.h-rB*1.6),col=['#e2341f','#f1b924','#2a9d57','#3d6fe0','#e0559a'],T=[330,520,710,900,1090],End=4150;
  const B=[...'BINGO'].map((ch,i)=>({ch,x:V.w/2+(i-2)*(Math.min(V.w,520)*.86/5),col:col[i],t:T[i],r:rB*1.03}));
  const pos=(b,i,t)=>{const D=300;if(t<b.t)return null;const u=t-b.t;let h=0;if(u<D)h=(1-(u/D)**2)*(Y+90);else{const v=u-D;const bs=[[300,88],[210,34],[140,11]];let a=0;for(const[d,H]of bs){if(v<a+d){h=4*H*((v-a)/d)*(1-(v-a)/d);break;}a+=d;}}
      const w=(t-2300-i*95);if(w>0&&w<1900){const p=w%950;if(p<380)h=Math.max(h,4*46*(p/380)*(1-p/380));}const f=Math.max(0,t-End-i*70)/1000;const sq=h<2&&u>D&&u<D+110?1-.24*(1-(u-D)/110):1;return{y:Y-h+(f?-240*f+1500*f*f:0),sq,a:u<D?-(1-u/D)*5:0,h};};
  B.forEach(b=>run.at(b.t+300,()=>{shake(run,1.1,260);particles(run,burst(12,b.x,Y+rB*.9,60,260,()=>({s:rnd(1.5,3),col:pick(['#fff','#ffe2a0',b.col]),life:rnd(220,460)})),{g:500,drag:2,add:false});}));
  const S2=Array.from({length:few(44)},(_,i)=>({x:rnd(20,V.w-20),y:-30-rnd(60),vx:rnd(-60,60),vy:rnd(40,240),r:rnd(11,19),n:1+rnd(90)|0,col:pick(col),a:rnd(TAU),w:0,wait:HIT+80+i*62,b:rnd(TAU)}));
  run.draw((c,t)=>{const k=seg(t,HIT,HIT+250)*(1-seg(t,4500,5100));shade(c,.72*k);glow(c,V.w/2,Y,V.w*.8,'90,130,230',k*.45);B.forEach((b,i)=>{const p=pos(b,i,t);if(p&&t>b.t+200){const q=1-clamp(p.h/120),w=rB*(1.5+.4*(1-q));c.globalAlpha=.75*q*(1-seg(t,End,End+300));c.drawImage(glowImg('0,0,8'),b.x-w,Y+rB*.95-w*.3,w*2,w*.6);}});},-1);
  run.draw((c,t,dt)=>{const s=dt/1000;for(const p of S2){if(t<p.wait)continue;p.vy+=1150*s;p.x+=p.vx*s;p.y+=p.vy*s;p.a+=p.vx*s/p.r;if(p.x<p.r&&p.vx<0||p.x>V.w-p.r&&p.vx>0)p.vx*=-.7;
      B.forEach((b,i)=>{const q=pos(b,i,t);if(!q)return;const dx=p.x-b.x,dy=p.y-q.y,d=Math.hypot(dx,dy)||1,m=p.r+b.r;if(d<m){const nx=dx/d,ny=dy/d,v=p.vx*nx+p.vy*ny;p.x=b.x+nx*m;p.y=q.y+ny*m;if(v<0){p.vx-=1.62*v*nx;p.vy-=1.62*v*ny;p.vx+=rnd(-24,24);}}});}
    for(let i=0;i<S2.length;i++)for(let j=i+1;j<S2.length;j++){const a=S2[i],b=S2[j];if(t<a.wait||t<b.wait)continue;const dx=b.x-a.x,dy=b.y-a.y,m=a.r+b.r;if(Math.abs(dx)<m&&Math.abs(dy)<m){const d=Math.hypot(dx,dy)||1;if(d<m){const nx=dx/d,ny=dy/d,o=(m-d)/2;a.x-=nx*o;a.y-=ny*o;b.x+=nx*o;b.y+=ny*o;const v=(b.vx-a.vx)*nx+(b.vy-a.vy)*ny;if(v<0){a.vx+=v*.8*nx;a.vy+=v*.8*ny;b.vx-=v*.8*nx;b.vy-=v*.8*ny;}}}}
    for(const p of S2)if(t>p.wait&&p.y<V.h+40){c.save();c.translate(p.x,p.y);c.rotate(p.a*.6);c.translate(-p.x,-p.y);ball(c,p.x,p.y,p.r,p.n,{col:p.col});c.restore();}
    B.forEach((b,i)=>{const p=pos(b,i,t);if(p)ball(c,b.x,p.y+(1-p.sq)*rB,b.r,b.ch,{col:b.col,sq:p.sq,a:p.a});});},7);
});

add('win','cannons',5000,(run,x)=>{
  winBase(run,x,{flash:240});const ls=word('BINGO',['red','gold','green','blue','pink'],V.w*.86),Y=wordY(x,ls[0].px),cols=[[226,52,31],[241,185,36],[42,170,92],[72,120,236],[230,86,156],[245,240,225]].map(c=>Array.from({length:20},(_,i)=>`rgb(${c.map(v=>Math.min(255,v*(.4+i*.05))|0)})`)),tone=(p,m)=>p.c[clamp(Math.round((m-.4)*20),0,19)],foil=[],rib=[];
  const fire=(t0,n,m)=>run.at(t0,()=>{shake(run,.8,260);for(const s of[-1,1]){const X0=s<0?-6:V.w+6,Y0=V.h*.96;for(let i=0;i<n;i++){const a=-PI/2-s*rnd(.08,.78),v=rnd(520,1450);foil.push({x:X0,y:Y0,vx:cos(a)*v,vy:sin(a)*v,w:rnd(6,12),h:rnd(4,8),a:rnd(TAU),b:rnd(TAU),wa:rnd(5,14)*sgn(),wb:rnd(2,8)*sgn(),c:pick(cols),ph:rnd(TAU),o:Math.random()<.3,t:0});}
      for(let i=0;i<m;i++){const a=-PI/2-s*rnd(.12,.72),v=rnd(700,1350);rib.push({c:pick(cols),h:Array.from({length:13},()=>[X0,Y0]),x:X0,y:Y0,vx:cos(a)*v,vy:sin(a)*v,ph:rnd(TAU),fr:rnd(9,15),am:rnd(6,12),acc:0});}
      particles(run,Array.from({length:14},()=>({x:X0,y:Y0,vx:-s*rnd(40,330),vy:rnd(-430,-80),s:rnd(14,34),rgb:'225,230,245',a:.42,life:rnd(500,1000)})),{drag:3,paintP:glowP,add:false});run.draw((c,t)=>{const f=1-seg(t,t0,t0+180);if(f>0)glow(c,X0,Y0,190,'255,205,120',f);});}});
  fire(HIT,few(52),few(4));fire(1150,few(30),few(3));fire(2050,few(22),2);
  run.draw((c,t)=>shade(c,.55*seg(t,HIT,350)*(1-seg(t,4100,4900))),-1);
  const step=(p,s,g,dr,mx)=>{const k=Math.exp(-dr*s);p.vx*=k;p.vy=p.vy*k+g*s;if(p.vy>mx)p.vy=mx;p.x+=p.vx*s;p.y+=p.vy*s;};
  const drawF=(c,near)=>{const M=c.getTransform();for(const p of foil){if((p.w>9.6)!==near||p.y>V.h+20)continue;const ca=cos(p.a),cb=cos(p.b),li=Math.abs(sin(p.a*1.0+p.b*.5)),sp=li>.955?1:0,m=ca>0?.72+.4*li:.5+.25*li,z=near?1.5:1,sb=sin(p.b),ky=z*(Math.abs(ca)*.94+.06);c.setTransform(M.a*z*cb,M.a*z*sb,-M.a*ky*sb,M.a*ky*cb,M.e+p.x*M.a,M.f+p.y*M.a);c.fillStyle=sp?'#fffdf0':tone(p,m);if(p.o){c.beginPath();c.arc(0,0,p.w*.5,0,TAU);c.fill();}else c.fillRect(-p.w/2,-p.h/2,p.w,p.h);if(sp){c.setTransform(M);glow(c,p.x,p.y,12,'255,255,240',.8);}}c.setTransform(M);};
  run.draw((c,t,dt)=>{const s=dt/1000,fd=1-seg(t,4300,4950);for(const p of foil){if(p.y>V.h+30&&p.vy>0)continue;p.t+=dt;step(p,s,620,2.1,150);p.x+=sin(p.t/260+p.ph)*42*s;p.a+=p.wa*s;p.b+=p.wb*s;}
    for(const r of rib){if(r.h[r.h.length-1][1]>V.h+40&&r.vy>0)continue;step(r,s,520,1.5,210);r.acc+=dt;while(r.acc>30){r.acc-=30;r.h.pop();r.h.unshift([r.x,r.y]);}const n=r.h.length;c.globalAlpha=fd;for(let i=0;i<n-1;i++){const w0=sin(i/n*r.fr+r.ph+t/210),w1=sin((i+1)/n*r.fr+r.ph+t/210),A=r.am*Math.min(1,i/4),dx=r.h[i][0]-r.h[i+1][0],dy=r.h[i][1]-r.h[i+1][1],l=Math.hypot(dx,dy)||1,nx=-dy/l,ny=dx/l,m=.6+.5*(.5+.5*cos(i/n*r.fr+r.ph+t/210));if(l<.05)continue;c.strokeStyle=tone(r,m);c.lineWidth=5;c.lineCap='round';c.beginPath();c.moveTo(r.h[i][0]+nx*w0*A,r.h[i][1]+ny*w0*A);c.lineTo(r.h[i+1][0]+nx*w1*A,r.h[i+1][1]+ny*w1*A);c.stroke();}}
    c.globalAlpha=fd;drawF(c,false);},5);
  run.draw((c,t)=>{ls.forEach((l,i)=>{const a=380+i*95,p=seg(t,a,a+620);if(p<=0)return;const e=E.elastic(p),o=E.in3(seg(t,4100+i*55,4600+i*55)),hop=t>1500?Math.max(0,sin((t-1500)/190-i*.75))*13*(1-seg(t,3700,4100)):0;letter(c,l,V.w/2+l.x,Y-hop+o*V.h*.6,Math.max(.01,e),(1-e)*(i%2?.7:-.7)+.05*sin(t/300+i)-o*(i-2)*.4,1,1,((t-1500)%1800-i*80)/450);});},7);
  run.draw((c,t)=>{c.globalAlpha=1-seg(t,4300,4950);drawF(c,true);},9);
});

add('jackpot','supernova',6000,(run,x)=>{
  winBase(run,x,{flash:0,shake:.3});const s=x.r,ls=word('JACKPOT','gold',V.w*.94),CX=V.w/2,CY=clamp(R(x.strip).b+V.h*.13,V.h*.42,V.h*.6),Y=Math.min(CY+Math.min(V.h*.24,150),V.h-ls[0].px*.6),T1=1750,T2=2020,RS=Math.min(V.w*.2,84);
  const sw=Array.from({length:few(170)},()=>({a:rnd(TAU),d:rnd(120,V.h*.72),t:rnd(260,1250),s:rnd(1,2.8),c:pick(['255,214,120','255,250,225','160,190,255'])})),st=Array.from({length:few(150)},()=>({a:rnd(TAU),o:rnd(),v:rnd(.4,1.2),s:rnd(.8,2.2)}));
  const pos=t=>{const p=E.io(seg(t,250,1100));return[lerp(s.r-4,CX,p),lerp(s.y+2,CY,p)-60*sin(p*PI)];};
  run.at(T2,()=>{shake(run,2.4,900);particles(run,burst(120,CX,CY,140,900,()=>({s:rnd(1.4,3.8),col:pick(['#ffe39a','#fff','#ffb03a','#bcd2ff']),life:rnd(600,1500),len:.05})),{drag:1.6,g:60});particles(run,coins(34,()=>{const a=rnd(TAU),v=rnd(240,720);return{x:CX,y:CY,vx:cos(a)*v,vy:sin(a)*v-160};}),{g:620,drag:.7,add:false,paintP:coinP,z:6});});
  run.anim(ringWrap,[{transform:'none'},{transform:'none',offset:.15},{transform:'perspective(700px) translateY(8px) scale(.93)',offset:.97},{transform:'none'}],{duration:T2,easing:'ease-in'});
  run.draw((c,t)=>{shade(c,t<T2?.95*E.ios(seg(t,250,1500)):.86*(1-seg(t,5000,5900)));if(t>T2){const k=1-seg(t,4900,5600);rays(c,CX,CY,t/2200,18,V.h*.95,'255,180,70',k*.62);rays(c,CX,CY,-t/3100,11,V.h*.8,'120,150,255',k*.42);glow(c,CX,CY,V.w*.85,'255,160,60',k*.6);}},-1);
  run.draw((c,t)=>{c.globalCompositeOperation='lighter';
    if(t<T1)for(const p of sw){const q=E.in3(seg(t,p.t,Math.min(T1,p.t+620)));if(q<=0||q>=1)continue;const at=k=>{const a=p.a+k*3.1,d=p.d*(1-k),[u,v]=pos(t);return[u+cos(a)*d,v+sin(a)*d];},a=at(q),b=at(Math.max(0,q-.045));c.globalAlpha=Math.min(1,q*7);c.strokeStyle=`rgb(${p.c})`;c.lineWidth=p.s;c.lineCap='round';c.beginPath();c.moveTo(...a);c.lineTo(...b);c.stroke();}
    if(t>T2){const u=(t-T2)/1000,k=1-seg(t,4700,5500);for(const p of st){const d=((p.o+u*p.v*.55)%1)**2*V.h*.85+RS,l=10+d*.13*(1+2*(1-seg(t,T2,T2+700)));c.globalAlpha=k*seg(d,RS,RS*2.5);c.strokeStyle='#ffedc2';c.lineWidth=p.s;c.beginPath();c.moveTo(CX+cos(p.a)*d,CY+sin(p.a)*d);c.lineTo(CX+cos(p.a)*(d+l),CY+sin(p.a)*(d+l));c.stroke();}}
  },4);
  run.draw((c,t)=>{const[u,v]=pos(t);
    if(t<T1){const g=E.back(seg(t,80,700),1.6),sq=E.in3(seg(t,1250,T1)),r=lerp(5,46,g)*(1-sq);glow(c,u,v,r*3.2,'255,200,90',.8*seg(t,80,300));if(r>1)star3D(c,u,v,r,t/210+t*t/900000,.25);c.save();c.globalAlpha=sq;ring(c,u,v,60*(1-sq)+3,2.4,'#cfe0ff',sq);c.restore();}
    else if(t<T2){const p=seg(t,T1,T2),r=2.5+1.5*sin(t/14);glow(c,CX,CY,16+16*p,'255,255,255',1);c.fillStyle='#fff';c.beginPath();c.arc(CX,CY,r,0,TAU);c.fill();}
    else{const p=seg(t,T2,T2+850),fl=1-seg(t,T2,T2+330);for(const[o,col,w]of[[0,'255,255,255',22],[26,'255,170,70',16],[-24,'110,170,255',16]]){const r=E.out3(p)*V.h*.85+o;if(r>0&&p<1){c.save();c.globalCompositeOperation='lighter';ring(c,CX,CY,r,w*(1-p)+1,`rgb(${col})`,(1-p)*.95);c.restore();}}
      const e=E.elastic(seg(t,T2+60,T2+1100)),o=E.in3(seg(t,4900,5450)),r=RS*e*(1-o)*(1+.035*sin(t/170));if(r>1){glow(c,CX,CY,r*2.6,'255,190,80',.8);star3D(c,CX,CY,r,(t-T2)/560+4*Math.exp(-(t-T2)/420),.14);const a=E.bump(((t-T2)%900)/500);twinkle(c,CX-r*.3,CY-r*.5,26*a,a);}
      if(fl>0){c.globalAlpha=fl*.92;c.fillStyle='#fffbee';c.fillRect(0,0,V.w,V.h);}}
  },7);
  run.draw((c,t)=>{if(t>T2)slam(c,ls,t,T2+430,Y,{gap:60,hold:4850,wave:1});},8);
});

add('win','disco',5200,(run,x)=>{
  winBase(run,x,{shake:.7,flash:240});const W=V.w,cx=W/2,R0=Math.min(58,W*.14),cy=Math.min(V.h*.2,118),ls=word('BINGO',RAINBOW,W*.86),Y=wordY(x,ls[0].px),END=4500,col=['255,70,90','255,190,60','70,230,140','80,150,255','240,90,220','90,230,240'];
  const sp=Array.from({length:46},(_,i)=>({a:rnd(TAU),e:rnd(.06,1.25),c:col[i%6],s:rnd(11,23)})),fc=[];for(let i=0;i<11;i++)for(let j=0;j<18;j++)fc.push([i,j,rnd()]);
  run.draw((c,t)=>{const k=seg(t,HIT,HIT+350)*(1-seg(t,END,END+650));shade(c,.8*k,'8,4,26');if(k<=0)return;const on=k*seg(t,500,900);c.save();c.globalCompositeOperation='lighter';
    for(let i=0;i<7;i++){const a=PI/2+sin(t/900+i*1.7)*1.15,l=V.h*1.15,g=c.createLinearGradient(cx,cy,cx+cos(a)*l,cy+sin(a)*l),q=col[i%6];g.addColorStop(0,`rgba(${q},${.5*on})`);g.addColorStop(1,`rgba(${q},0)`);c.fillStyle=g;poly(c,[[cx,cy],[cx+cos(a-.07)*l,cy+sin(a-.07)*l],[cx+cos(a+.07)*l,cy+sin(a+.07)*l]],1);c.fill();}
    for(const s of sp){const a=s.a+t/1500,z=cos(a);if(z<-.15)continue;const X=cx+sin(a)*W*.78*(.35+s.e*.65),y=cy+s.e*V.h*.74,b=.75+.25*sin(t/120+s.a*5);c.globalAlpha=on*b*clamp(z+.3);c.drawImage(glowImg(s.c),X-s.s*1.5,y-s.s,s.s*3,s.s*2);c.fillStyle=`rgba(${s.c},.55)`;c.beginPath();c.ellipse(X,y,s.s*.55,s.s*.36,sin(a)*.5,0,TAU);c.fill();}c.restore();},-1);
  run.draw((c,t)=>{const d=E.back(seg(t,200,720),1.2),u=E.in3(seg(t,END-100,END+500)),y=lerp(-R0*2,cy,d)-u*(cy+R0*2.4),ro=t/850;c.strokeStyle='#aab6cc';c.lineWidth=2;c.beginPath();c.moveTo(cx,-5);c.lineTo(cx,y-R0);c.stroke();c.fillStyle='#7f8ba3';c.fillRect(cx-7,y-R0-5,14,8);glow(c,cx,y,R0*2.6,'190,210,255',.55);c.fillStyle='#1d2436';c.beginPath();c.arc(cx,y,R0,0,TAU);c.fill();
    for(const[i,j,r]of fc){const p0=-PI/2+i/11*PI,p1=p0+PI/11*.88,a0=((j/18*TAU+ro)%TAU+TAU)%TAU,a1=a0+TAU/18*.86;if(cos((a0+a1)/2)<.02)continue;const P=(p,a)=>[cx+sin(a)*cos(p)*R0*.985,y+sin(p)*R0*.985],l=clamp(.22+.5*cos((a0+a1)/2+.7)*cos(p0+.5)+.5*Math.pow(Math.max(0,sin(r*40+t/190)),5)+r*.16),tn=r>.8?col[(r*600|0)%6].split(',').map(Number):[220,232,255];c.fillStyle=`rgb(${tn.map(v=>v*(.18+.95*l)|0).join()})`;poly(c,[P(p0,a0),P(p0,a1),P(p1,a1),P(p1,a0)],1);c.fill();}
    const k=(t/240|0)%4;for(let i=0;i<3;i++){const a=E.bump((t%480)/480);twinkle(c,cx+R0*[-.5,.35,.1][(i+k)%3],y+R0*[-.4,-.1,.45][i],R0*.55*a,a*(1-u));}},6);
  run.draw((c,t)=>ls.forEach((l,i)=>{const p=E.back(seg(t,760+i*110,1080+i*110),1.8),u=seg(t,END-150+i*40,END+350+i*40),b=((t-760)/480+i*.5)%2,h=t>1500?Math.abs(sin(b*PI))*20:0;if(p<=0||u>=1)return;letter(c,l,cx+l.x,Y-h+E.in3(u)*160,Math.max(0,p)*(1-.05*(h<3)),(t>1500?sin((t-760)/480*PI+i*PI)*.13:0)+u*.6,1-u,1,((t-1500)%1500-i*70)/420);}),8);
});

// ── NEW SHEET ──
add('swap','tearoff',1150,(run,x)=>{
  const r=R(paper),g=ghost(run);run.commit();g.style.transformOrigin='50% 0';const lit=document.createElement('div');lit.style.cssText='position:absolute;inset:0;border-radius:12px;background:linear-gradient(180deg,rgba(10,16,32,0) 10%,rgba(10,16,32,.34) 58%,rgba(255,255,255,.2) 84%,rgba(10,16,32,.3))';g.appendChild(lit);
  const T=(a,y,x2,z,s=1)=>`perspective(900px) translate(${x2}px,${y}px) rotateX(${a}deg) rotateZ(${z}deg) scale(${s})`;run.anim(g,[{transform:T(0,0,0,0),easing:'cubic-bezier(.3,.2,.3,1)'},{transform:T(24,0,0,-.4),offset:.25,easing:'cubic-bezier(.5,0,.8,.6)'},{transform:T(31,9,3,-2.6),offset:.4,easing:'cubic-bezier(.5,0,.9,.7)'},{transform:T(46,V.h*1.08,58,-22,1.06)}],{duration:1000});run.anim(lit,[{opacity:0},{opacity:1,offset:.3},{opacity:1}],1000);
  const P=paperRect(),dim=run.el({left:P.x,top:P.y,width:P.w,height:P.h,background:'#000',borderRadius:'12px'});run.dom.insertBefore(dim,g);run.anim(dim,[{opacity:.38},{opacity:.25,offset:.4},{opacity:0}],{duration:900});
  run.at(250,()=>{const ps=[];for(let i=0;i<46;i++)ps.push({x:r.x+i/45*r.w,y:Math.max(r.y,scroller.getBoundingClientRect().top)+2,wait:i*3.4,vx:rnd(-40,70),vy:rnd(-150,-20),s:rnd(1.3,3.4),col:pick(['#fff','#efe9dc','#d9dfec']),life:rnd(350,720)});particles(run,ps,{g:620,drag:1.5,add:false,paintP:(c,p,k)=>{c.globalAlpha=Math.min(1,k*2);c.fillStyle=p.col;c.fillRect(p.x,p.y,p.s*1.5,p.s);}});});
});

add('swap','cubeturn',720,(run,x)=>{
  const r=R(paper),a=ghost(run);run.commit();const b=ghost(run),box=run.el({left:r.x,top:r.y,width:r.w,height:Math.min(r.h,V.h)});box.style.perspective='1100px';box.style.perspectiveOrigin='50% 40%';const cube=document.createElement('div');cube.className='a-3d';box.appendChild(cube);const sd=[];[a,b].forEach((g,i)=>{g.style.left=g.style.top='0';g.style.backfaceVisibility='hidden';g.style.transform=`rotateY(${i*90}deg) translateZ(${r.w/2}px)`;const o=document.createElement('div');o.style.cssText='position:absolute;inset:0;background:#050a18;border-radius:8px';g.appendChild(o);cube.appendChild(g);sd.push(o);});
  run.css(paper,'opacity','0');const T=(z,y)=>`translateZ(${-r.w/2+z}px) rotateY(${y}deg)`;run.anim(cube,[{transform:T(0,0),easing:'cubic-bezier(.5,0,.4,1)'},{transform:T(-90,-48),offset:.5,easing:'cubic-bezier(.3,.3,.3,1.25)'},{transform:T(0,-90)}],620);run.anim(sd[0],[{opacity:0},{opacity:.75}],480);run.anim(sd[1],[{opacity:.75},{opacity:0}],600);run.at(630,()=>{paper.style.removeProperty('opacity');box.remove();});
});

// Every strip gets one movement of the same length, with its waiting built in.
// A delay instead would keep the page itself awake on every frame until the
// last strip has set off, and that is what made the switch stutter on a phone.
add('swap','deal',1050,(run,x)=>{
  const T=1020,go=(s,d,ms,kf)=>run.anim(s,[{...kf[0],offset:0,easing:'linear'},...kf.map((k,i)=>({...k,offset:(d+ms*(k.offset===undefined?i/(kf.length-1):k.offset))/T})),{...kf[kf.length-1],offset:1}],T);
  const g=ghost(run);run.commit();g.style.background='transparent';g.style.boxShadow='none';[...g.querySelectorAll('.strip')].forEach((s,i)=>go(s,i*32,300,[{transform:'translate(0px,0px) rotate(0deg)',easing:'cubic-bezier(.6,0,.9,.6)'},{transform:`translate(${-V.w*1.15}px,${rnd(-26,26)}px) rotate(${rnd(-16,-6)}deg)`}]));
  strips().forEach((s,i)=>{const k=i%2?1:-1;go(s,210+i*82,400,[{transform:`translate(${V.w*1.1}px,${-90}px) rotate(${26*k}deg) scale(1.1)`,easing:'cubic-bezier(.15,.7,.3,1)'},{transform:`translate(0px,-3px) rotate(${-1.6*k}deg) scale(1.02)`,offset:.72,easing:'ease-in'},{transform:'translate(0px,0px) rotate(0deg) scale(1)'}]);run.css(s,'position','relative');run.css(s,'z-index',10+i);});
});

add('swap','pageturn',900,(run,x)=>{
  const r=R(paper),g=ghost(run);run.commit();const h=Math.min(r.h,V.h-r.y+30),box=run.el({left:r.x,top:r.y,width:r.w,height:h});box.style.perspective='1300px';box.style.perspectiveOrigin='60% 30%';const pg=document.createElement('div');pg.className='a-3d';pg.style.transformOrigin='0 50%';box.appendChild(pg);g.style.left=g.style.top='0';g.style.backfaceVisibility='hidden';g.style.webkitBackfaceVisibility='hidden';pg.appendChild(g);
  const lit=document.createElement('div');lit.style.cssText='position:absolute;inset:0;border-radius:12px;background:linear-gradient(90deg,rgba(10,16,32,.5),rgba(255,255,255,.35) 45%,rgba(10,16,32,.42))';g.appendChild(lit);const bk=document.createElement('div');bk.style.cssText=`position:absolute;left:0;top:0;width:${r.w}px;height:${r.h}px;border-radius:8px;transform:rotateY(180deg);backface-visibility:hidden;-webkit-backface-visibility:hidden;background:linear-gradient(270deg,#b9b3a5,#f6f2e8 30%,#e4decf 70%,#c4bdac)`;pg.appendChild(bk);
  const D=820;run.anim(pg,[{transform:'rotateY(0deg) skewY(0deg)',easing:'cubic-bezier(.45,0,.7,.6)'},{transform:'rotateY(-62deg) skewY(-3deg)',offset:.45,easing:'linear'},{transform:'rotateY(-118deg) skewY(-2deg)',offset:.75,easing:'cubic-bezier(.3,.4,.5,1)'},{transform:'rotateY(-172deg) skewY(0deg)'}],D);run.anim(lit,[{opacity:0},{opacity:1,offset:.45},{opacity:1}],D);run.anim(box,[{opacity:1,offset:.8},{opacity:0}],D);
  const sh=run.el({left:r.x,top:r.y,width:r.w,height:h,borderRadius:'12px',background:'linear-gradient(90deg,rgba(8,12,28,.6),rgba(8,12,28,.12))'});run.dom.insertBefore(sh,box);run.anim(sh,[{opacity:1},{opacity:.85,offset:.4},{opacity:0,offset:.85},{opacity:0}],D);
});

add('swap','crumple',1150,(run,x)=>{
  const pic=snap(),P=pic.P;run.commit();const nx=5,ny=Math.max(5,Math.round(P.h/P.w*5)),pd=pic.width/P.w,RB=P.w*.17,X0=P.x+P.w/2,Y0=P.y+P.h*.46,G=[];for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){const u=i/nx,v=j/ny,a=rnd(TAU),z=rnd(-1,1),q=Math.sqrt(1-z*z);G.push({x:u*P.w,y:v*P.h,b:[lerp(cos(a)*q,(u-.5)*2,.35)*RB,lerp(sin(a)*q,(v-.5)*2,.35)*RB,z*RB],m:[rnd(-.11,.11)*P.w,rnd(-.08,.08)*P.w,rnd(-40,40)],d:rnd(0,.22)});}
  const T=[];for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){const a=j*(nx+1)+i,b=a+1,c=a+nx+1,d=c+1;T.push(...((i+j)%2?[[a,b,c],[b,d,c]]:[[a,b,d],[a,d,c]]));}
  run.draw((c,t)=>{const p=seg(t,20,560),th=seg(t,620,1120),e=E.in2(th);if(th>=1)return;const cx=X0+e*V.w*.62,cy=Y0-150*E.bump(th*.9)+e*e*V.h*.75,sp=th*7,cs=cos(sp),sn=sin(sp),sc=1-.25*th,Q=G.map(g=>{const k=E.io(clamp((p-g.d)/(1-.22))),m=E.bump(k),X=lerp(g.x-P.w/2,g.b[0],k)+g.m[0]*m,Y=lerp(g.y-P.h*.46,g.b[1],k)+g.m[1]*m;return[cx+(X*cs-Y*sn)*sc,cy+(X*sn+Y*cs)*sc,g.b[2]*k+g.m[2]*m];});
    const h=E.io(p);{const a=lerp(P.w*.62,RB*1.45,h),b=lerp(P.h*.55,RB*1.45,h);c.globalAlpha=.6*seg(h,.1,.6);c.drawImage(glowImg('8,12,28'),cx+12-a,cy+20+34*th-b,a*2,b*2);c.globalAlpha=1;}
    for(const f of T.map(f=>({f,z:Q[f[0]][2]+Q[f[1]][2]+Q[f[2]][2]})).sort((a,b)=>a.z-b.z)){const[a,b,d]=f.f.map(k=>Q[k]),[A,B,D]=f.f.map(k=>G[k]),u1=B.x-A.x,v1=B.y-A.y,u2=D.x-A.x,v2=D.y-A.y,dt=u1*v2-u2*v1;const m11=((b[0]-a[0])*v2-(d[0]-a[0])*v1)/dt,m12=((b[1]-a[1])*v2-(d[1]-a[1])*v1)/dt,m21=((d[0]-a[0])*u1-(b[0]-a[0])*u2)/dt,m22=((d[1]-a[1])*u1-(b[1]-a[1])*u2)/dt;const mx=(a[0]+b[0]+d[0])/3,my=(a[1]+b[1]+d[1])/3,gr=q=>{const l=Math.hypot(q[0]-mx,q[1]-my)||1;return[q[0]+(q[0]-mx)/l*.7,q[1]+(q[1]-my)/l*.7];};
      c.save();poly(c,[gr(a),gr(b),gr(d)],1);c.clip();c.transform(m11,m12,m21,m22,a[0]-m11*A.x-m21*A.y,a[1]-m12*A.x-m22*A.y);const ax=Math.max(0,Math.min(A.x,B.x,D.x)-2),ay=Math.max(0,Math.min(A.y,B.y,D.y)-2),aw=Math.min(P.w,Math.max(A.x,B.x,D.x)+2)-ax,ah=Math.min(P.h,Math.max(A.y,B.y,D.y)+2)-ay;c.drawImage(pic,ax*pd,ay*pd,aw*pd,ah*pd,ax,ay,aw,ah);c.restore();const e1=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],e2=[d[0]-a[0],d[1]-a[1],d[2]-a[2]],nn=[e1[1]*e2[2]-e1[2]*e2[1],e1[2]*e2[0]-e1[0]*e2[2],e1[0]*e2[1]-e1[1]*e2[0]],l=Math.hypot(...nn)||1,s=(nn[0]*-.5+nn[1]*-.6)/l*Math.sign(nn[2]||1);poly(c,[gr(a),gr(b),gr(d)],1);c.fillStyle=s>0?`rgba(255,255,255,${s*.75})`:`rgba(16,22,44,${-s*.7})`;c.fill();}},6);
});

// ── What there is to choose from ───────────────────────────────
// The first design in each list is the default. 'original' is always offered
// and always last; index.html adds nothing and hides nothing.
const MOMENTS=[
  {id:'call',   name:'Nytt tall',         designs:[['leap','Hopp'],['balldrop','Bingoball'],['cuberoll','Terning'],['inksplash','Blekkflekk'],['splitflap','Flipptavle']]},
  {id:'warm',   name:'2 igjen',           designs:[['toigjen','«2 igjen»'],['twinstars','Stjerneskudd'],['raise','Løft']]},
  {id:'hot',    name:'1 igjen',           designs:[['enigjen','«1 igjen»'],['orbit','Baller i bane']]},
  {id:'full',   name:'Full rekke',        designs:[['barrelroll','Rullende rekke'],['goldfoil','Bladgull'],['ribbon','Silkebånd']]},
  {id:'win',    name:'Bingo',             designs:[['goldrush','Gullregn'],['shatter','Knust glass'],['ballstorm','Ballstorm'],['cannons','Konfettikanoner'],['disco','Disko']]},
  {id:'jackpot',name:'Jackpot',           designs:[['supernova','Supernova']]},
  {id:'mark',   name:'Du merker et tall', designs:[['keypress','Tastetrykk'],['dabber','Bingotusj'],['implode','Implosjon'],['sticker','Klistremerke'],['jelly','Gelé'],['switch','Lysbryter']]},
  {id:'unmark', name:'Du fjerner et merke',designs:[['peel','Skrelles av'],['blowaway','Blåses bort']]},
  {id:'wrong',  name:'Feil tall',         designs:[['boing','Sprett'],['slash','Overstreking']]},
  {id:'swap',   name:'Bytte av ark',      designs:[['deal','Deles ut'],['tearoff','Rives av'],['cubeturn','Kube'],['pageturn','Bla om'],['crumple','Krølles sammen']]},
].map(m=>({...m,designs:[...m.designs,['original','Original']].map(([id,name])=>({id,name}))}));

// ── Playing ────────────────────────────────────────────────────
// at: {cell, num, strip, row?, miss?, left?}   o: {onLand, amp, calm}
function start(m,id,at,o={}){
  const fx=FXS[m]&&FXS[m][id];if(!fx||FX.mute)return null;
  fit();FX.amp=o.amp===undefined?1:o.amp;
  const cell=at.cell,row=at.row||(at.strip&&at.strip._rows||[]).find(r=>r.includes(cell))||null;
  if(m==='win'||m==='jackpot')['hot','row','call','win'].forEach(stopSlot);
  if(m==='full')stopSlot('row');if(m==='hot')stopSlot('row');
  const slot=m==='warm'||m==='full'?'row':m==='jackpot'?'win':m;
  const live=FX.runs.filter(r=>r.slot===slot&&!r.done);if(slot!=='hot'&&live.length>3)live[0].stop();   // never more than four on top of each other
  FX.runs.forEach(r=>{if(!r.done&&r.slot===slot&&r.x&&(slot==='hot'?r.x.miss[0]===at.miss[0]:r.x.cell===cell))r.stop();});
  const x={cell,num:at.num,strip:at.strip,row,miss:at.miss||[],left:at.left||(at.miss||[]).length,r:cell?R(cell):null,get rr(){return rowRect(row);}};
  if(slot==='hot')x.r1=R(x.miss[0]);
  const run=new Run(slot,fx.dur,cell?x:null);FX.moved=true;run.onLand=o.onLand||null;
  if(slot!=='hot'&&row)[cell,...row].forEach(c=>run.css(c,'transition','none'));
  if((m==='warm'||m==='hot'||m==='full')&&tintWait.size&&row){
    const cols=x.miss.map(e=>row.indexOf(e)).filter(i=>i>=0);
    if(m!=='full')tintShow(run,e=>{const w=x.strip._rows.find(r=>r.includes(e)),i=w?w.indexOf(e):0,d=cols.length?Math.min(...cols.map(c=>Math.abs(c-i))):0;return fx.tint?fx.tint(i,d,x):[i*30,420];});
    else if(!o.more)tintShow(run,()=>[Math.max(0,fx.dur-450),450]);}
  if(slot==='wrong')run.css(cell,'--x','0');   // the sheet's own cross waits for the drawn one
  if(slot==='hot'){run.settled=fx.settled;run.idle=fx.idle;}
  if(AREA[id]&&cell){const a=AREA[id],r=slot==='row'?x.rr:x.r,k=Math.max(1,x.r.w/36);run.area=[r.x-a[0]*k,r.y-a[1]*k,r.r+a[2]*k,r.b+a[3]*k];}
  try{fx.run(run,x);}catch(e){console.warn('[BV] animation',e);run.stop();return null;}
  // A new sheet is a lot to draw. Let it be drawn while everything lies still,
  // and only then start moving: otherwise the first part of the animation is
  // over before the phone has got as far as showing it.
  if(slot==='swap'&&!run.done){run.hold=2;run.anims.forEach(a=>a.pause());}
  // Just the quiet sign, without the entrance: for a row that was already there
  if(o.calm&&run.settled){run.t=run.from=run.settled+1;run.q=[];run.anims.forEach(a=>{try{a.finish();}catch(e){}});}
  return run;
}
// Hold something back until the screen is free: no "1 igjen" under a bingo.
// `drop` runs instead of fn if everything is stopped before its turn comes.
// `after`: also wait for the number (or the tap) that caused it to finish its
// own animation, so the two are seen one after the other.
const MARKS=/^(call|mark|unmark|wrong)$/;
function whenFree(ms,fn,drop,after){if(FX.mute){if(drop)drop();return null;}const r=new Run('lead',1e9);r.onLand=drop||null;let calmAt=0;
  r.wait=()=>{if(after&&r.t<4000){if(FX.runs.some(q=>!q.done&&MARKS.test(q.slot))){calmAt=0;return;}if(!calmAt)calmAt=r.t;if(r.t-calmAt<after)return;}
    if(r.t>=ms&&!busy()){r.onLand=null;r.stop();fn();}};return r;}
const hotCells=()=>new Set(FX.runs.filter(r=>r.slot==='hot'&&!r.done).map(r=>r.x.miss[0]));

// Build the heavy sprites while nothing is happening, so the big moments
// start without a hitch.
let warmed='';
function prewarm(picks){
  const key=JSON.stringify(picks)+innerWidth;if(key===warmed)return;warmed=key;
  const go=()=>{fit();const W=V.w,jobs=[()=>glowImg('255,190,70')];
    // The light that sweeps over the letters is a sprite as well
    const shine=(...a)=>{jobs.push(()=>word(...a));for(let i=0;i<8;i++)jobs.push(()=>{const l=word(...a)[i];if(l&&l.ch!==' ')litOf(l);});};
    if(picks.warm==='toigjen')shine('2 IGJEN','gold',W*.62);
    if(picks.hot==='enigjen')shine('1 IGJEN','gold',W*.86);
    if(picks.win==='goldrush'||picks.jackpot==='supernova')jobs.push(()=>coinSheet());
    if(picks.win==='goldrush')shine('BINGO','gold',W*.86);
    if(picks.win==='shatter')shine('BINGO','gold',W*.88);
    if(picks.win==='cannons'||picks.win==='disco')shine('BINGO',RAINBOW,W*.86);
    if(picks.jackpot==='supernova')shine('JACKPOT','gold',W*.94);
    const next=()=>{const j=jobs.shift();if(!j)return;if(FX.runs.some(r=>!r.calm))jobs.unshift(j);else j();setTimeout(next,90);};next();};
  document.fonts&&document.fonts.load?Promise.all([document.fonts.load("20px 'Bebas Neue'"),document.fonts.load('800 20px Manrope')]).then(()=>setTimeout(go,900),()=>{}):setTimeout(go,2000);
}

return{MOMENTS,start,stopAll,finish,whenFree,busy,swapping:()=>FX.runs.some(r=>r.slot==='swap'&&!r.done),hotCells,tintHold,tintForget,prewarm,
  wake:()=>{if(FX.runs.length){FX.moved=true;wake();}},has:(m,id)=>!!(FXS[m]&&FXS[m][id]),dur:(m,id)=>{const f=FXS[m]&&FXS[m][id];return f?(f.dur>1e6?f.settled+1200:f.dur):0;},_fx:FX};
})();
