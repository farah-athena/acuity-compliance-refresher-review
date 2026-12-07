/* Storyline trigger interpreter for the Acuity Compliance Annual Refresher review build.
   Everything (timelines, layers, states, variables, triggers, Next gating, menu gating) is read from course.json,
   which is extracted from the v4 .story XML. Seekbar is read-only, as in the Storyline player settings. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const RT=window.RT={logs:[],errors:[],cur:-1,vars:{},visited:new Set(),userPaused:false,started:false};
const log=m=>{RT.logs.push(m);if(RT.logs.length>3000)RT.logs.shift();};
let C=null, S=null; // course, current slide runtime
const stage=$('stage');
function fit(){const w=$('wrap'),k=Math.min(w.clientWidth/1920,w.clientHeight/1080);stage.style.transform=`translate(${(w.clientWidth-1920*k)/2}px,${(w.clientHeight-1080*k)/2}px) scale(${k})`;}
addEventListener('resize',fit);
function toast(t){const e=$('toast');e.textContent=t;e.classList.add('on');clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.remove('on'),1800);}
RT.toast=toast;
// ---------------------------------------------------------------- variables & conditions
function varVal(n){return RT.vars[n];}
function cond(c){
  const v=varVal(c.var); const T=RT.types[c.var];
  let rhs = T==='bool' ? (c.b==='True') : T==='num' ? c.f1 : (c.s1||'');
  switch(c.op){
    case 'eq': return T==='num'? Math.abs(v-rhs)<1e-9 : v===rhs;
    case 'noteq': return v!==rhs;
    case 'btw': return v>=c.f1 && v<=c.f2;
    case 'gt': return v>rhs; case 'lt': return v<rhs; case 'gte': return v>=rhs; case 'lte': return v<=rhs;
  } return true;
}
function conds(cs){ if(!cs||!cs.length) return true; let r=cond(cs[0]); for(let i=1;i<cs.length;i++){ const x=cond(cs[i]); r = cs[i].andOr==='or'? (r||x) : (r&&x);} return r; }
// ---------------------------------------------------------------- rendering
function visuals(d){
  const v=document.createElement('div'); v.className='vis';
  if((d.tag==='pic'||d.tag==='svgimage')&&d.src){ const i=new Image(); i.src=d.src; i.alt=''; i.draggable=false; v.appendChild(i); }
  if(d.path){ const w=d.box[2],h=d.box[3]; v.innerHTML=`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="position:absolute;inset:0;overflow:visible"><path fill-rule="evenodd" d="${d.path}" fill="${d.fill||(d.grad?d.grad[0]:'none')}" stroke="${d.line?d.line[0]:'none'}" stroke-width="${d.line?d.line[1]:0}"/></svg>`; }
  else {
    if(d.fill) v.style.background=d.fill; else if(d.grad) v.style.background=`linear-gradient(90deg,${d.grad.join(',')})`;
    if(d.line && d.tag!=='pic') v.style.border=`${Math.max(1,d.line[1])}px solid ${d.line[0]}`;
    if(d.radius) v.style.borderRadius=Math.min(d.box?d.box[3]:20,40)/2+'px';
    if(d.oval) v.style.borderRadius='50%';
    if(d.clip) v.style.clipPath=d.clip;
  }
  if(d.html){ const t=document.createElement('div'); t.className='txt'; t.innerHTML=d.html; const p=d.pad||[10,5,10,5];
    t.style.padding=`${p[1]}px ${p[2]}px ${p[3]}px ${p[0]}px`;
    const va=d.va; t.style.justifyContent = va==='m'||va==='ctr'||(va==='not'&&d.tag!=='textBox')||(!va&&d.tag!=='textBox') ? 'center' : va==='b' ? 'flex-end':'flex-start';
    v.appendChild(t); }
  return v;
}
function makeShape(d,cont){
  const el=document.createElement('div'); el.className='sh'; const b=d.box||[0,0,0,0];
  Object.assign(el.style,{left:b[0]+'px',top:b[1]+'px',width:b[2]+'px',height:b[3]+'px'});
  el.dataset.g=d.g; el.dataset.name=d.name||''; el.dataset.tag=d.tag;
  const R={d,el,cont,state:d.init||'Normal',shown:false,audio:null,mediaDone:false,animDone:false};
  if(['tts','sound'].includes(d.tag)){ el.classList.add('hid'); if(d.src){R.audio=new Audio(d.src);R.audio.preload='auto';R.audio.volume=Math.min(1,(d.vol||.5)*2);
      R.audio.addEventListener('ended',()=>{R.mediaDone=true; fire(R.d.trigs,'OnMediaComplete',R);}); R.audio.addEventListener('error',()=>RT.errors.push('audio error '+d.src));} }
  else if(d.entry){ const ta=document.createElement('textarea'); ta.addEventListener('blur',()=>fire(d.trigs,'OnLostFocus',R)); ta.addEventListener('input',()=>{R.typed=ta.value;}); el.appendChild(ta); }
  else if(d.slider){ const s=d.slider, i=document.createElement('input'); i.type='range'; i.min=s.min;i.max=s.max;i.step=s.step;i.value=RT.vars[s.var]||s.min;
      i.addEventListener('input',()=>{RT.vars[s.var]=parseFloat(i.value); log(`slider ${s.var}=${i.value}`); fire(d.trigs,'OnSliderMoves',R);}); el.appendChild(i); R.input=i; }
  else el.appendChild(visuals(d));
  const hasClick=(d.trigs||[]).some(t=>t.ev==='OnClick');
  if(hasClick){ el.classList.add('click'); el.addEventListener('click',ev=>{ev.stopPropagation(); click(R);}); }
  return R;
}
function applyState(R,name){
  const d=R.d, prev=R.state; R.state=name;
  R.el.classList.toggle('dis',name==='Disabled');
  if(d.audio||['tts','sound'].includes(d.tag)) return;
  if(name==='Hidden'){ R.hiddenState=true; } else R.hiddenState=false;
  if(d.states && !d.entry && !d.slider){
    const sd=d.states[name] || (name==='Hidden'?null:d.states.Normal);
    if(sd && sd.tag){ const old=R.el.querySelector(':scope>.vis'); const nv=visuals(Object.assign({},sd,{box:sd.box||d.box}));
      if(sd.box){ nv.style.inset='auto'; nv.style.left=sd.box[0]+'px'; nv.style.top=sd.box[1]+'px'; nv.style.width=sd.box[2]+'px'; nv.style.height=sd.box[3]+'px'; }
      for(const x of (sd.extra||[])){ const xv=visuals(x); if(x.box){ xv.style.inset='auto'; Object.assign(xv.style,{left:x.box[0]+'px',top:x.box[1]+'px',width:x.box[2]+'px',height:x.box[3]+'px'});} nv.appendChild(xv); }
      if(old) old.replaceWith(nv); else R.el.appendChild(nv); }
  }
  if(prev!==name){ log(`state ${d.name}#${d.g.slice(0,6)} ${prev}->${name}`); fire(d.trigs,'OnStateChange',R,t=>!t.whenState||t.whenState===name); }
}
// ---------------------------------------------------------------- containers
function buildContainer(c,isLayout){
  const box=document.createElement('div'); box.style.cssText='position:absolute;inset:0;pointer-events:none'; box.dataset.cont=c.name||c.kind;
  const K={c,box,t:0,visible:c.kind==='base',ended:false,shapes:[],started:false,isLayout};
  // Storyline z-order: a group's children paint at the group's own position in the stack (childLst), not where they sit in the flat list.
  const idx={}; c.shapes.forEach((d,i)=>idx[d.g]=i);
  const top=d=>{ let g=d.g,n=0; const P=g2=>{const x=c.shapes[idx[g2]];return x&&x.parent;}; while(P(g)&&idx[P(g)]!=null&&n++<20) g=P(g); return idx[g]; };
  const ordered=c.shapes.map((d,i)=>[top(d),i,d]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(x=>x[2]);
  for(const d of ordered){ const R=makeShape(d,K); R.el.style.pointerEvents='auto'; box.appendChild(R.el); K.shapes.push(R); S.byG[d.g]=R; }
  if(!K.visible) box.classList.add('hid');
  return K;
}
function loadSlide(i){
  if(S){ for(const K of S.conts) for(const R of K.shapes) if(R.audio){R.audio.pause();} }
  stage.innerHTML=''; const sd=C.slides[i]; RT.cur=i; RT.visited.add(i);
  S={sd,byG:{},conts:[],layers:{}};
  const lay=C.layouts[sd.layout];
  let own=sd.base.shapes;
  if(sd.n===1){ // Welcome: title + START show immediately, even before / without audio
    const grp=new Set(own.filter(d=>d.html&&d.parent).map(d=>d.parent));
    own=own.map(d=>(d.html||grp.has(d.parent))&&d.start>0?{...d,start:0}:d); }
  const base={c:{...sd.base,shapes:[...(lay&&!sd.hideLayout?lay.base.shapes:[]),...own],trigs:[...(lay?lay.base.trigs:[]),...sd.base.trigs]},};
  const BK=buildContainer(base.c,false); BK.layoutTrigs=lay?lay.base.trigs.length:0; S.base=BK; S.conts.push(BK); stage.appendChild(BK.box);
  const allL=[...sd.layers.map(l=>[l,false]),...(lay?lay.layers.map(l=>[l,true]):[])];
  for(const [l,isL] of allL){ const K=buildContainer(l,isL); S.conts.push(K); S.layers[l.g]=K; stage.appendChild(K.box); }
  for(const K of S.conts) for(const R of K.shapes) applyState(R,R.d.init||'Normal');
  $('stitle').textContent=sd.name; $('counter').textContent=`Slide ${sd.n} / ${C.slides.length}`;
  log(`slide ${sd.n} ${sd.name}`);
  startCont(BK);
}
function startCont(K){ K.t=0; K.ended=false; K.visible=true; K.box.classList.remove('hid'); K.started=true;
  for(const R of K.shapes){ R.shown=false; R.mediaDone=false; R.animDone=false; if(R.audio){R.audio.pause(); try{R.audio.currentTime=0}catch(e){}} }
  fire(K.c.trigs,'OnStart',{cont:K}); tickCont(K,0); }
function showLayer(g,from){
  const K=S.layers[g]; if(!K){ RT.errors.push('missing layer '+g); return; }
  if(K.c.hideOthers) for(const L of Object.values(S.layers)) if(L!==K && L.visible && !L.isLayout) hideLayer(L);
  log(`show layer ${K.c.name}`); K.box.style.zIndex=++S.z||1; startCont(K);
}
function hideLayer(K){ if(!K.visible) return; K.visible=false; K.box.classList.add('hid'); for(const R of K.shapes) if(R.audio) R.audio.pause(); log(`hide layer ${K.c.name}`); }
function basePaused(){ return Object.values(S.layers).some(L=>L.visible && L.c.pause); }
function contPlaying(K){ if(!K.visible||RT.userPaused||!RT.started) return false; if(K===S.base && basePaused()) return false; return true; }
function shapeVisible(R){ const d=R.d,K=R.cont; if(!K.visible) return false; if(R.hiddenState) return false;
  if(d.start!=null && K.t<d.start) return false; if(d.end!=null && K.t>=d.end && !['tts','sound'].includes(d.tag)) return false;
  if(d.parent && S.byG[d.parent] && S.byG[d.parent]!==R) return shapeVisible(S.byG[d.parent]); return true; }
function tickCont(K,dt){
  const playing=contPlaying(K);
  if(playing && !K.ended){ K.t+=dt; if(K.t>=K.c.min){ K.t=K.c.min; K.ended=true; log(`end ${K.c.name||'base'} @${K.c.min}`); fire(K.c.trigs,'OnEnd',{cont:K}); if(K.c.hideEnd) hideLayer(K);} }
  for(const R of K.shapes){
    const v=shapeVisible(R);
    if(R.audio){ const d=R.d; const inWin=K.visible && K.t>=d.start && K.t<d.end;
      if(inWin && playing && R.audio.paused && !R.mediaDone){ const off=(K.t-d.start)/1000; if(Math.abs(R.audio.currentTime-off)>0.35) try{R.audio.currentTime=off}catch(e){} R.audio.playbackRate=Math.min(16,RT.speed||1); const p=R.audio.play(); if(p&&p.catch)p.catch(e=>RT.errors.push('play '+e.message)); }
      if((!playing||!K.visible) && !R.audio.paused) R.audio.pause();
      continue; }
    if(v!==R.shown){ R.shown=v; R.el.classList.toggle('hid',!v);
      if(v){ const a=R.d.anim; if(a){ const dur=a[1]; const nm={fade:'fadeIn',fly:'flyIn',float:'flyIn',growShrink:'growIn',grow:'growIn',wipe:'wipeIn',zoom:'growIn',spin:'growIn'}[a[0]]||'fadeIn';
          const dx=a[2]==='r'?'60px':a[2]==='l'?'-60px':'0px', dy=a[2]==='b'||a[0]==='float'?'40px':a[2]==='t'?'-40px':'0px';
          R.el.style.setProperty('--dx',dx);R.el.style.setProperty('--dy',dy); R.el.style.animation=`${nm} ${dur}s ease-out both`;
          setTimeout(()=>{ if(!R.animDone){R.animDone=true; fire(R.d.trigs,'OnAnimationComplete',R);} },dur*1000); }
        else { R.el.style.animation=''; if(!R.animDone){R.animDone=true; fire(R.d.trigs,'OnAnimationComplete',R);} } } }
  }
}
// ---------------------------------------------------------------- triggers
function fire(trigs,ev,owner,filter){ if(!trigs) return; for(const t of trigs){ if(t.ev!==ev) continue; if(filter&&!filter(t)) continue; if(!conds(t.conds)) continue; act(t,owner); if(!S||owner.__stale) return; } }
function contOf(owner){ return owner.cont||null; }
function act(t,owner){
  const tag=`${t.ev}:${t.act}/${t.sub}`;
  switch(t.act){
    case 'jumpToSlide': { let j=-1; if(t.sub==='next') j=RT.cur+1; else if(t.sub==='prev') j=RT.cur-1; else j=C.slides.findIndex(s=>s.g===t.jump);
      if(j<0||j>=C.slides.length){ RT.errors.push(`jump target missing (${tag} ${t.jump||''}) on slide ${RT.cur+1}`); return; }
      log(`${tag} -> slide ${j+1}`); owner.__stale=true; setTimeout(()=>loadSlide(j),0); return; }
    case 'showSubSlide': if(t.hideLayer&&S.layers[t.hideLayer]&&t.hideLayer!==t.layer) hideLayer(S.layers[t.hideLayer]); if(t.layer) showLayer(t.layer,owner); return;
    case 'hideSubSlide': { if(t.sub==='me'){ const K=contOf(owner); if(K&&K!==S.base) hideLayer(K);} else if(t.layer&&S.layers[t.layer]) hideLayer(S.layers[t.layer]); return; }
    case 'changeShapeState': { const R=S.byG[t.target]; if(!t.target&&owner&&owner.d&&S.byG[owner.d.g]===owner) applyState(owner,t.state); else if(R) applyState(R,t.state); else if(t.state!=='Hidden') RT.errors.push('state target missing '+t.target); return; }
    case 'adjustVar': { const n=t.var, T=RT.types[n]; if(!n){RT.errors.push('adjustVar without var');return;}
      if(t.op==='not') RT.vars[n]=!RT.vars[n];
      else if(T==='bool') RT.vars[n]=(t.bool==='True');
      else if(T==='num'){ if(t.op==='add') RT.vars[n]+=t.dbl; else if(t.op==='sub') RT.vars[n]-=t.dbl; else RT.vars[n]=t.dbl; }
      else RT.vars[n]=t.str;
      log(`var ${n}=${RT.vars[n]}`); return; }
    case 'exitProject': $('exit').hidden=false; log('exit'); return;
    case 'Move': return;
    default: log('unhandled '+tag);
  }
}
function click(R){
  if(R.state==='Disabled'||!R.shown) return;
  if(R.d.type==='Next' && R.state==='Disabled') { toast('Next is locked until you finish this slide'); return; }
  log(`click ${R.d.name}#${R.d.g.slice(0,6)} [${R.d.type}]`);
  if(R.d.states&&R.d.states.Visited&&R.state==='Normal') applyState(R,'Visited');
  fire(R.d.trigs,'OnClick',R);
}
// ---------------------------------------------------------------- player
let last=performance.now();
function frame(now){ const dt=Math.min(100,now-last)*(RT.speed||1); last=now; if(S) for(const K of S.conts) if(K.visible) tickCont(K,dt); paintSeek(); requestAnimationFrame(frame); }
const fmt=ms=>{const s=Math.floor(ms/1000);return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};
function topTimeline(){ let K=S.base, z=-1; for(const L of Object.values(S.layers)) if(L.visible && !L.isLayout && (+L.box.style.zIndex||0)>z){K=L;z=+L.box.style.zIndex||0;} return K; }
function paintSeek(){ if(!S) return; const K=topTimeline(); const f=K.c.min?K.t/K.c.min:0; $('seekFill').style.width=(f*100)+'%'; $('seekKnob').style.left=(f*100)+'%'; $('time').textContent=fmt(K.t)+' / '+fmt(K.c.min); $('playBtn').textContent=RT.userPaused?'▶':'❚❚'; }
['pointerdown','mousedown','click'].forEach(e=>$('seek').addEventListener(e,ev=>{ev.preventDefault();toast('The seekbar is read-only');}));
$('playBtn').onclick=()=>{ RT.userPaused=!RT.userPaused; };
RT.nextState=()=>{ const n=Object.values(S.byG).find(R=>R.d.type==='Next'&&R.shown); return n?n.state:'(no Next shape visible)'; };
RT.goto=i=>loadSlide(i);
RT.layersVisible=()=>Object.values(S.layers).filter(L=>L.visible).map(L=>L.c.name);
RT.S=()=>S;
addEventListener('error',e=>RT.errors.push('js '+e.message));
fetch('course.json?v=6').then(r=>r.json()).then(c=>{ C=c; RT.C=c; RT.types={}; for(const [n,v] of Object.entries(c.vars)){ RT.types[n]=v.type; RT.vars[n]= v.type==='bool'?(v.val==='True'): v.type==='num'?parseFloat(v.val||0): (v.val||''); }
  fit(); const q=new URLSearchParams(location.search); RT.speed=q.get('qa')==='1'?Math.min(16,parseFloat(q.get('speed')||'1')):1; const s0=q.get('qa')==='1'?Math.max(0,(parseInt(q.get('slide'))||1)-1):0;
  loadSlide(s0); requestAnimationFrame(frame); });
$('startBtn').onclick=()=>{ RT.started=true; $('start').style.display='none'; fit(); };
})();
