/* JERUNG, DINI & KYLA — anime cel-shaded character rig; edge-occluded peek performances. */
(()=>{
 const ocean=document.getElementById('ocean'),app=document.getElementById('app');
 if(!ocean||!app)return;
 document.body.classList.add('ambient-ocean');
 ocean.replaceChildren();
 for(let i=0;i<8;i++){
   const bubble=document.createElement('i');bubble.className='ambient-bubble';
   bubble.style.left=(8+i*13%91)+'%';
   bubble.style.setProperty('--bubble-size',(6+(i*7)%13)+'px');
   bubble.style.setProperty('--duration',(18+i%5*3)+'s');
   bubble.style.setProperty('--delay',(-i*4)+'s');
   ocean.append(bubble);
 }
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 // One authored comic scene at a time; no independent swarm loops.
 const gestures=['smile','wave','wink','curious','shy','heart','double','nod','giggle','bubbles'];
 const palettes=[
   {name:'Joy',light:'#8ed5ed',mid:'#449ac7',deep:'#205b87',edge:'#174e70',blush:'#ff9fbc'},
   {name:'Dini',light:'#ffd9e4',mid:'#ed8ca7',deep:'#af4c73',edge:'#873554',blush:'#ff809f'},
   {name:'Kyla',light:'#ffdae9',mid:'#f482b4',deep:'#bd477d',edge:'#8c315e',blush:'#ff7ba6'}
 ];
 let active=null,timer=null,retire=null,phaseTimer=null,duoTimer=null,sceneTick=null,sceneFrame=0,exitTimer=null,scrollTimer=null,lastHost=null,lastFace=-1,serial=0,bag=[],nextAllowed=0,lastGesture='',firstReveal=true,sceneBag=[],lastScene='';
 let focusQuietUntil=0;
 function taskBusy(){try{return typeof auditBusy==='function'&&auditBusy()}catch{return false}}
 function quiet(){return taskBusy()||Date.now()<focusQuietUntil||!!document.activeElement?.matches('input:not([type=range]),textarea,select,[contenteditable=true]')}
 const still=()=>reduced.matches||navigator.connection?.saveData===true||(navigator.deviceMemory||8)<=2||typeof Element.prototype.animate!=='function';
 function nextGesture(){
   if(!bag.length){bag=[...gestures];for(let i=bag.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[bag[i],bag[j]]=[bag[j],bag[i]]}
     if(bag.at(-1)===lastGesture)[bag[0],bag[bag.length-1]]=[bag[bag.length-1],bag[0]];
   }
   return lastGesture=bag.pop();
 }
 function remove(){clearTimeout(retire);clearTimeout(phaseTimer);clearTimeout(duoTimer);clearInterval(sceneTick);cancelAnimationFrame(sceneFrame);sceneFrame=0;clearTimeout(exitTimer);if(active){active.window.getAnimations?.({subtree:true})?.forEach(a=>a.cancel());active.host.classList.remove('ambient-peek-host');active.window.remove();active=null}}
 function schedule(delay){clearTimeout(timer);if(!document.hidden)timer=setTimeout(peek,Math.max(delay,nextAllowed-Date.now(),0))}
 function rig(p,n){
   const id='universe'+n,joy=p.name==='Joy',dini=p.name==='Dini',kyla=p.name==='Kyla';
   const ink=joy?'#17466b':dini?'#863b60':'#922957';
   const highlight=joy?'#d6f6ff':dini?'#fff0ed':'#fff0f8';
   const iris=joy?'#1578b0':dini?'#a84271':'#b63180';
   const eye=(x,side)=>{
     const rx=joy?13:dini?12:14,ry=kyla?18:15;
     return `<g class="jr-eye jr-eye-${side}"><ellipse cx="${x}" cy="65" rx="${rx}" ry="${ry}" fill="#fffaff" stroke="${ink}" stroke-width="2.5"/><path d="M${x-rx} 63Q${x-rx+1} ${65-ry-1} ${x} ${65-ry}Q${x+rx-1} ${65-ry} ${x+rx} 62" fill="none" stroke="${ink}" stroke-width="3.4" stroke-linecap="round"/><g class="jr-pupil"><ellipse cx="${x+1}" cy="66" rx="${rx-4}" ry="${ry-4}" fill="${iris}"/><ellipse cx="${x+1}" cy="66" rx="${rx-7}" ry="${ry-7}" fill="#16283b"/><path d="M${x-5} 68q4 7 10 2" fill="none" stroke="${highlight}" stroke-width="2" opacity=".75"/><circle cx="${x-3}" cy="60" r="4" fill="#fff"/><circle cx="${x+4}" cy="69" r="1.8" fill="#fff"/></g>${kyla?`<path d="M${x+rx-2} 53l4-3m-2 7 5-1" stroke="${ink}" stroke-width="2" stroke-linecap="round"/>`:''}</g><path class="jr-lid jr-lid-${side}" d="M${x-12} 68Q${x} ${dini?45:43} ${x+12} 67" fill="none" stroke="${ink}" stroke-width="4.5" stroke-linecap="round" opacity="1"/>`;
   };
   const dorsal=joy?'M55 39Q58 15 85 4Q81 20 106 39Z':dini?'M53 40Q57 17 77 10Q94 17 99 40Z':'M53 40Q63 11 84 9Q83 27 104 42Z';
   const body=joy?'M23 78C20 48 44 28 78 27C119 25 142 51 137 82C133 112 113 130 81 132C51 134 24 111 23 78Z':dini?'M29 76C27 48 44 28 80 28C119 28 136 52 134 80C132 112 109 130 80 130C51 130 29 110 29 76Z':'M26 79C23 50 39 27 77 26C115 24 138 47 138 79C138 110 113 131 81 132C50 132 27 113 26 79Z';
   return `<svg viewBox="0 0 160 153" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
   <defs>
    <linearGradient id="${id}skin" x1=".12" y1="0" x2=".86" y2="1"><stop stop-color="${p.light}"/><stop offset=".36" stop-color="${p.mid}"/><stop offset=".78" stop-color="${p.mid}"/><stop offset="1" stop-color="${p.deep}"/></linearGradient>
    <linearGradient id="${id}belly" x1="0" y1="0" x2=".5" y2="1"><stop stop-color="#fffdfc"/><stop offset=".68" stop-color="${joy?'#e4f4ff':'#ffebf2'}"/><stop offset="1" stop-color="${joy?'#b5d7e8':'#e7b5cc'}"/></linearGradient>
    <linearGradient id="${id}fin" x2=".7" y2="1"><stop stop-color="${p.light}"/><stop offset=".48" stop-color="${p.mid}"/><stop offset="1" stop-color="${p.deep}"/></linearGradient>
   </defs>
   <g class="jr-body">
    <g class="jr-tail"><path d="M42 114Q18 121 10 141Q24 137 31 147Q43 135 54 120Z" fill="url(#${id}fin)" stroke="${ink}" stroke-width="2.6"/><path d="M16 140Q28 129 42 125" stroke="${highlight}" stroke-width="2.4" fill="none" stroke-linecap="round" opacity=".7"/></g>
    <g class="jr-dorsal"><path d="${dorsal}" fill="url(#${id}fin)" stroke="${ink}" stroke-width="2.6"/><path d="M63 31Q68 17 80 12" fill="none" stroke="${highlight}" stroke-width="2.7" stroke-linecap="round" opacity=".7"/></g>
    <g class="jr-fin jr-fin-left"><path d="M43 88Q25 79 7 107Q4 114 12 116Q30 120 48 102Z" fill="url(#${id}fin)" stroke="${ink}" stroke-width="2.5"/><path d="M15 110q12-13 24-14" fill="none" stroke="${highlight}" stroke-width="2.2" stroke-linecap="round" opacity=".6"/></g>
    <g class="jr-fin jr-fin-right"><path d="M114 88Q139 79 148 48Q155 48 155 59Q154 94 121 108Z" fill="url(#${id}fin)" stroke="${ink}" stroke-width="2.5"/><path d="M148 57q-4 21-20 31" fill="none" stroke="${highlight}" stroke-width="2" opacity=".65" stroke-linecap="round"/></g>
    <path d="${body}" fill="url(#${id}skin)" stroke="${ink}" stroke-width="2.9"/>
    <path d="M29 77Q38 100 80 107Q121 106 132 77Q131 119 106 128Q80 140 54 125Q30 112 29 77Z" fill="${p.deep}" opacity=".23"/>
    <path d="M33 80Q48 68 62 77Q81 87 100 77Q118 68 129 81Q129 110 108 123Q80 141 52 123Q31 109 33 80Z" fill="url(#${id}belly)"/>
    <path d="M34 54Q44 32 74 33Q58 35 42 56Q37 63 34 54Z" fill="${highlight}" opacity=".63"/>
    <path d="M37 71l-5 9m10-6-4 8m85-11 5 9m-10-6 4 8" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" opacity=".6"/>
    <g class="jr-brows" fill="none" stroke="${ink}" stroke-width="2.8" stroke-linecap="round"><path d="${dini?'M40 45Q51 36 63 43':'M41 44Q52 36 63 44'}"/><path d="${kyla?'M98 44Q111 31 119 43':'M98 44Q109 36 120 44'}"/></g>
    ${eye(52,'left')}${eye(108,'right')}
    <g class="jr-cheeks"><ellipse cx="42" cy="82" rx="12" ry="6.5" fill="${p.blush}"/><ellipse cx="118" cy="82" rx="12" ry="6.5" fill="${p.blush}"/><path d="M37 80l-2 4m7-4-2 4m76-4-2 4m7-4-2 4" stroke="#dc668b" stroke-width="1.4" stroke-linecap="round" opacity=".75"/></g>
    ${dini?'<path d="M69 37Q72 32 76 36Q80 31 84 37Q80 43 76 45Z" fill="#ffcfdf" opacity=".86"/>':kyla?'<path d="M126 40l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#ffe4ad" opacity=".88"/>':'<path d="M92 31l12 3-10 2Z" fill="#bff5ff" opacity=".8"/>'}
    <path d="M76 77q4 2 8 0" stroke="${ink}" stroke-width="1.3" stroke-linecap="round" fill="none" opacity=".6"/>
    <g class="jr-smile"><path d="${dini?'M49 90Q78 104 111 87Q105 125 80 126Q55 124 49 90Z':'M51 88Q80 101 109 88Q105 124 80 126Q55 123 51 88Z'}" fill="#182a40" stroke="${ink}" stroke-width="1.8"/><path d="M55 92Q80 103 105 91L101 101Q80 109 59 101Z" fill="#fffdf9"/><path d="M65 115Q79 105 95 115Q91 123 80 123Q70 123 65 115Z" fill="#f48eae"/><path d="M51 89q-5-2-6-5M109 89q4-2 5-5" stroke="${ink}" stroke-width="1.8" fill="none" stroke-linecap="round"/></g>
    <ellipse class="jr-round-mouth" cx="80" cy="100" rx="10.5" ry="12" fill="#25374e" stroke="${ink}" stroke-width="1.5" opacity="0"/>
    <g class="jr-guilty" opacity="0"><path d="M64 99Q80 90 96 99" fill="none" stroke="${ink}" stroke-width="3.5" stroke-linecap="round"/></g>
   </g>
   <g class="jr-effects">
    <g class="jr-panic" opacity="0"><path d="M136 12v13m0 5v1" stroke="#ffe098" stroke-width="5.7" stroke-linecap="round"/><path d="M23 43Q14 56 20 62Q28 68 30 58Q29 52 23 43Z" fill="#c0f4ff" stroke="#4eaed6" stroke-width="1.5"/></g>
    <path class="jr-heart" d="M127 18C120 8 109 17 114 25L127 38 140 25C145 16 134 9 127 18Z" fill="#ff8db5" stroke="#fff0fa" stroke-width="1.5" opacity="0"/>
    <g class="jr-spark" opacity="0" fill="#ffedb5"><path d="M19 24l3 8 8 3-8 3-3 8-3-8-8-3 8-3Z"/><path d="M143 10l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z"/></g>
    <g class="jr-air" fill="#b7f4ff" fill-opacity=".18" stroke="#d2fbff" stroke-width="1.5" opacity="0"><circle cx="124" cy="68" r="7"/><circle cx="139" cy="51" r="5"/><circle cx="128" cy="36" r="4"/></g>
   </g></svg>`;
 }
 const kraken={name:'Shash',light:'#d2c5ff',mid:'#7064b4'};
 function krakenRig(n){
   const id='kraken'+n;
   const tentacles=[
    'M49 80Q17 75 13 58Q10 48 23 47Q35 49 32 60Q25 70 52 91',
    'M43 88Q14 91 9 108Q8 122 20 123Q30 123 29 112Q26 104 52 101',
    'M58 100Q31 112 36 131Q42 143 53 135Q59 129 53 124Q48 120 67 108',
    'M69 105Q61 124 69 138Q77 146 88 137Q93 128 81 128Q77 126 83 110',
    'M90 104Q94 126 108 133Q122 137 123 126Q122 116 111 120Q104 119 102 105',
    'M105 100Q125 124 141 115Q154 107 145 96Q136 91 131 100Q129 108 118 91',
    'M114 86Q140 91 151 73Q159 58 146 53Q134 52 135 64Q140 71 121 75',
    'M107 76Q131 67 129 48Q126 37 116 42Q107 49 115 55Q120 61 102 67'
   ];
   return `<svg viewBox="0 0 160 145" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><linearGradient id="${id}skin" x2=".7" y2="1"><stop stop-color="#aaa0ee"/><stop offset=".48" stop-color="#7166b5"/><stop offset="1" stop-color="#40396f"/></linearGradient><linearGradient id="${id}arm"><stop stop-color="#8d7fd0"/><stop offset="1" stop-color="#514783"/></linearGradient></defs>
   <g class="kr-body"><g class="kr-tentacles" fill="none" stroke-linecap="round" stroke-linejoin="round">${tentacles.map((d,i)=>`<g class="kr-arm kr-arm-${i}"><path d="${d}" stroke="#30274e" stroke-width="14"/><path d="${d}" stroke="url(#${id}arm)" stroke-width="10"/><path d="${d}" stroke="#d5b6e6" stroke-width="3.2" stroke-dasharray="1 7" opacity=".87"/></g>`).join('')}</g>
   <path d="M34 77Q26 47 44 26Q53 13 63 13L79 3L95 13Q109 14 120 30Q136 52 126 77Q118 107 80 112Q42 107 34 77Z" fill="url(#${id}skin)" stroke="#29244a" stroke-width="3"/>
   <path d="M43 46Q49 25 70 15Q63 29 54 46Z" fill="#d9d0ff" opacity=".66"/><path d="M41 82Q43 100 80 105Q116 102 122 82Q100 93 80 90Q57 93 41 82Z" fill="#514784"/>
   <g class="kr-eyes"><path d="M43 56L72 65Q69 82 56 81Q44 79 43 56ZM117 56L88 65Q91 82 104 81Q116 79 117 56Z" fill="#f7eaff" stroke="#2a2045" stroke-width="2.7"/><path class="kr-pupil" d="M60 66v10M100 66v10" stroke="#70264c" stroke-width="7" stroke-linecap="round"/><path d="M39 51L73 62M121 51L87 62" stroke="#2c234b" stroke-width="6" stroke-linecap="round"/></g>
   <path d="M62 17L72 36L80 26L88 36L98 17" fill="none" stroke="#c7b3ec" stroke-width="2" opacity=".65" stroke-linecap="round"/><path class="kr-frown" d="M65 94Q80 82 95 94" stroke="#302444" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M48 86l-5 3m9-1-4 3m62-5 5 3m-9-1 4 3" stroke="#f190a6" stroke-width="2" opacity=".7"/>
   <g class="kr-anger" opacity="1" fill="none" stroke="#ff818d" stroke-width="3.5" stroke-linecap="round"><path d="M119 12q-1 9-9 12m11-8q8 2 12-5m-12 12q-1 9 7 12m-4-14q9 2 10 9"/></g>
   <g class="kr-question" opacity="0"><path d="M130 12Q145 4 148 16Q150 25 137 30V35M137 41v1" stroke="#ffe7ad" stroke-width="4" fill="none" stroke-linecap="round"/></g>
   </g></svg>`;
 }
 // V2 artwork and solo gestures; V3 authored story beats, sampled from a common clock.
 const {scenes:storyboards,sample}=window.JerungScenesV3;
 const sceneNames=storyboards.filter(s=>s.actors.length===2).map(s=>s.id);
 function nextScene(){
   if(!sceneBag.length){sceneBag=[...sceneNames];for(let i=sceneBag.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[sceneBag[i],sceneBag[j]]=[sceneBag[j],sceneBag[i]]}if(sceneBag.at(-1)===lastScene)[sceneBag[0],sceneBag[sceneBag.length-1]]=[sceneBag.at(-1),sceneBag[0]]}
   return lastScene=sceneBag.pop();
 }
 function sceneCandidates(pool){
   const w=document.documentElement.clientWidth,h=innerHeight;
   const controls=[...app.querySelectorAll('button,a,input,select,textarea,[role=button],h1')].map(el=>el.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0&&r.bottom>0&&r.top<h);
   const clear=(x,y,width,height)=>!controls.some(c=>c.left<x+width&&c.right>x&&c.top<y+height&&c.bottom>y);
   const out=[];
   for(const host of new Set(pool.map(x=>x.host))){
     const r=host.getBoundingClientRect(),width=Math.min(400,Math.floor(r.width));
     if(width>=218&&r.top-100>=66&&r.top+12<=h&&r.right>0&&r.left<w){
       const left=Math.max(1,Math.min(w-width-1,r.left+(r.width-width)/2)),top=r.top-100;
       if(clear(left,top,width,100))out.push({host,left,top,width,height:112,edge:'top',seam:100});
     }
     for(const edge of ['left','right']){
       const gutter=edge==='left'?r.left:w-r.right, height=Math.min(326,Math.floor(r.height)-8),width=100;
       if(gutter<102||height<220)continue;
       const top=Math.max(66,r.top+4),left=edge==='left'?r.left-width:r.right;
       if(left<1||left+width>w-1||top+height>h||top+height>r.bottom||!clear(left,top,width,height))continue;
       out.push({host,left,top,width,height,edge,seam:edge==='left'?width:0});
     }
   }
   return out;
 }
 function createActor(p,isKraken=false){
   const actor=document.createElement('span');actor.className='jr-actor'+(isKraken?' jr-kraken':' jr-playful');actor.innerHTML=isKraken?krakenRig(++serial):rig(p,++serial);
   const name=document.createElement('span');name.className='jr-name';name.textContent=p.name;name.style.setProperty('--name-tint',p.light);actor.prepend(name);return actor;
 }
 function actorParts(actor){
   const svg=actor.querySelector('svg'),q=s=>svg.querySelector(s),all=s=>[...svg.querySelectorAll(s)];
   return {actor,svg,name:actor.querySelector('.jr-name'),body:q('.jr-body,.kr-body'),eye:all('.jr-eye'),lid:all('.jr-lid'),pupil:all('.jr-pupil,.kr-pupil'),brows:q('.jr-brows'),smile:q('.jr-smile'),round:q('.jr-round-mouth'),guilt:q('.jr-guilty'),panic:q('.jr-panic'),spark:q('.jr-spark'),tail:q('.jr-tail'),dorsal:q('.jr-dorsal'),fins:all('.jr-fin'),arms:all('.kr-arm'),anger:q('.kr-anger'),question:q('.kr-question'),frown:q('.kr-frown')};
 }
 const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,n));
 const set=(el,k,v)=>{if(el&&el.style[k]!==String(v))el.style[k]=v};
 const alpha=(el,n)=>set(el,'opacity',clamp(n).toFixed(2));
 const rotate=(el,n)=>set(el,'transform','rotate('+n.toFixed(2)+'deg)');
 function act(parts,p,t,reverse,isShash){
   const s=p.s,dir=reverse?-1:1,breath=Math.sin(t*Math.PI*2/2.1)*.015;
   set(parts.body,'transform',`rotate(${(s.lean*12*dir).toFixed(2)}deg) scale(${(1+s.squash*.09+breath).toFixed(3)},${(1-s.squash*.1-breath).toFixed(3)})`);
   for(const el of parts.pupil)set(el,'transform',`translateX(${(s.gaze*3.6*dir).toFixed(2)}px)`);
   if(isShash){
     parts.arms.forEach((arm,i)=>{
       const phase=(t-i*.065)*Math.PI*2,side=i<4?-1:1,amp=3+12*s.swim+7*s.grab;
       rotate(arm,side*(Math.sin(phase*(1+s.swim))*amp+s.grab*(i===0||i===6?13:2)+s.fold*11));
     });
     alpha(parts.anger,s.anger*(1-s.confused));alpha(parts.question,s.confused);
     set(parts.frown,'transform',`scaleX(${(1-.18*s.confused).toFixed(2)})`);return;
   }
   parts.eye.forEach((eye,i)=>{
     const open=clamp(s.open*(1-s.blink)*(i===1?1-s.wink:1));
     alpha(eye,open);alpha(parts.lid[i],1-open);
     set(eye,'transform',`scaleY(${Math.max(.08,open).toFixed(2)})`);
   });
   alpha(parts.smile,clamp(s.smile*1.35)*(1-s.guilt)*(1-s.fear));
   alpha(parts.round,clamp(s.fear*s.mouth));alpha(parts.guilt,s.guilt);
   alpha(parts.panic,s.fear);alpha(parts.spark,s.spark);
   set(parts.brows,'transform',`translateY(${(-4*s.fear+2*s.guilt).toFixed(2)}px)`);
   rotate(parts.tail,Math.sin(t*2*Math.PI*(1.1+s.swim*2.1))*(4+18*s.swim));
   rotate(parts.dorsal,-s.lean*7*dir+Math.sin(t*3-0.7)*2);
   parts.fins.forEach((fin,i)=>rotate(fin,(i===1?1:-1)*(Math.sin(t*2*Math.PI*2.2-i*.5)*s.wave*23+Math.sin(t*4-i*.8)*s.swim*13-s.guilt*12)));
 }
 function playScene(choice,p,kind,reverse){
   const story=storyboards.find(s=>s.id===kind);if(!story)return false;
   const {host,width,height,edge,seam}=choice,windowEl=document.createElement('span');
   windowEl.className='ambient-peek peek-v2 peek-anime peek-scene';windowEl.dataset.scene=kind;windowEl.dataset.phase='entering';windowEl.dataset.engine='v2-hybrid';windowEl.setAttribute('aria-hidden','true');
   Object.assign(windowEl.style,{left:(choice.left+scrollX)+'px',top:(choice.top+scrollY)+'px',width:width+'px',height:height+'px',clipPath:edge==='top'?'inset(0 0 12px 0)':'inset(0)'});
   const cast=story.actors.map(a=>{
     const name=kind==='kraken-chase'&&a.name==='Dini'&&p.name==='Kyla'?'Kyla':a.name;
     const isShash=name==='Shash',actor=createActor(isShash?kraken:palettes.find(v=>v.name===name),isShash);
     windowEl.append(actor);return {track:{...a,name},isShash,parts:actorParts(actor)};
   });
   windowEl.dataset.mascot=cast.map(c=>c.track.name).join(' + ');
   document.body.append(windowEl);active={host,window:windowEl,actor:cast[0].parts.actor,anchorX:choice.left-host.getBoundingClientRect().left,anchorY:choice.top-host.getBoundingClientRect().top};
   let elapsed=0,last=null,lastPaint=-Infinity;
   const finish=()=>{if(active?.window!==windowEl)return;remove();const pause=12000+Math.random()*13000;nextAllowed=Date.now()+pause;schedule(pause)};
   const tick=now=>{
     if(active?.window!==windowEl)return;
     if(document.hidden||quiet()||!host.isConnected){remove();schedule(3500);return}
     if(last!==null)elapsed+=Math.min(100,Math.max(0,now-last));last=now;
     const t=Math.min(story.duration,elapsed/1000);
     if(now-lastPaint>=32||t===story.duration){
       lastPaint=now;
       for(const c of cast){
         const state=sample(c.track,t),along=reverse?1-state.x:state.x,depth=state.depth+39;let x,y;
         if(edge==='top'){x=clamp(along,-.02,1.02)*(width-82);y=8+depth*.84;}
         else {x=edge==='left'?width-82+depth*.84: -depth*.84;y=clamp(along,0,1)*(height-100);}
         const a=c.parts.actor;set(a,'transform',`translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`);alpha(a,state.s.alpha);alpha(c.parts.name,clamp((75-depth)/35));
         act(c.parts,state,t,reverse,c.isShash);
       }
       windowEl.dataset.time=t.toFixed(2);windowEl.dataset.phase=t>=story.duration*.83?'leaving':t>=story.duration*.36?'duo':t>=.65?'shown':'entering';
     }
     if(t>=story.duration){finish();return}sceneFrame=requestAnimationFrame(tick);
   };
   sceneFrame=requestAnimationFrame(tick);return true;
 }
 // Anchor to actual panel edges, not an internal placeholder. The L-shaped
 // reveal window masks the body where it would be hidden by the corner.
 function candidates(){
   const out=[],w=document.documentElement.clientWidth,h=innerHeight;
   const targets=[...app.querySelectorAll('.comparison .wipe,.jh-card,#how,#liveMonitor,.refined-methods,#uploadPanel,.membership-card,.refined-trial,#live-reviews,#ttSupport')];
   for(const host of targets){
     const r=host.getBoundingClientRect();
     if(r.width<120||r.height<60||r.bottom<100||r.top>h-70)continue;
     const add=(edge,x,y,width,height,clip,seal,actorX,actorY,dx,dy,priority=0)=>{
       if(x<1||x+width>w-1||y<66||y+height>h+4)return;
       out.push({host,edge,left:x,top:y,width,height,clip,seal,actorX,actorY,dx,dy,priority});
     };
     for(const edge of ['left','right']){
       const right=edge==='right',gutter=right?w-r.right:r.left;
       // Large side peeks on desktop, partially overlapping the border on phones.
       const outside=Math.min(78,Math.floor(gutter-3)),overlap=Math.min(34,Math.max(18,76-outside));
       if(outside>=48&&outside+overlap>=70){
         const width=outside+overlap,x=right?r.right-overlap:r.left-outside;
         for(const f of [.25,.67]){
           const y=Math.round(r.top+r.height*f-38);
           // The cut is the visual occlusion plane; the actor travels toward it.
           add(edge,x,y,width,100,'inset(0 0 0 0)',right?`inset(0 0 0 ${overlap}px)`:`inset(0 ${overlap}px 0 0)`,(width-82)/2,1,right?-118:118,0,2);
         }
       }
       // Corner peeks work even with tiny gutters; the lower body disappears
       // behind the actual box and only a small fin overlaps its face.
       const ext=Math.max(3,Math.min(30,Math.floor(gutter-3))),width=96;
       const x=right?r.right+ext-width:r.left-ext;
       const y=r.top-85, seam=right?width-ext:ext;
       const lip=12;
       const mask=right?`polygon(0 0,100% 0,100% 100%,${seam-lip}px 100%,${seam-lip}px 85px,0 85px)`:`polygon(0 0,100% 0,100% 85px,${seam+lip}px 85px,${seam+lip}px 100%,0 100%)`;
       const seal=right?`polygon(0 0,100% 0,100% 100%,${seam}px 100%,${seam}px 85px,0 85px)`:`polygon(0 0,100% 0,100% 85px,${seam}px 85px,${seam}px 100%,0 100%)`;
       add(edge+'-corner',x,y,width,109,mask,seal,right?8:6,2,right?-38:38,124,5);
     }
     // Fallback top peek: deliberate slight overlap, no artificial header slot.
     for(const x of [r.left+8,r.right-94])
       add('top',x,r.top-86,86,104,'inset(0 0 0 0)','inset(0 0 18px 0)',2,0,0,124,1);
   }
   return out;
 }
 function run(actor,character,choice,gesture){
   const duration=gesture==='double'?5900:gesture==='shy'?5400:5700;
   const anim=(el,frames,options={})=>{if(el)return el.animate(frames,{duration,fill:'both',easing:'ease-in-out',...options})};
   const edge=choice.edge;
   const move=t=>`translate3d(${choice.dx*t/100}px,${choice.dy*t/100}px,0)`;
   const hide=100;
   // Symmetric entry/exit. The card edge seals BEFORE the retreat starts,
   // so no part of the shark or name can slide visibly through its face.
   const at=(offset,t,opacity=1,easing='ease-in-out')=>({offset,transform:move(t),opacity,easing});
   const motion=[at(0,hide,0),at(.055,hide,1),at(.24,0),at(.31,0),at(.45,0),at(.72,0),at(.76,0),at(.945,hide),at(1,hide,0)];
   const masks=[{offset:0,clipPath:choice.seal},{offset:.24,clipPath:choice.seal},{offset:.31,clipPath:choice.clip},{offset:.70,clipPath:choice.clip},{offset:.76,clipPath:choice.seal},{offset:1,clipPath:choice.seal}];
   if(gesture==='double'){
     motion.splice(4,1,at(.35,0),at(.43,hide*.85),at(.49,hide*.85),at(.62,0));
     masks.splice(3,0,{offset:.35,clipPath:choice.seal},{offset:.62,clipPath:choice.seal},{offset:.67,clipPath:choice.clip});
   }
   if(gesture==='shy')motion.splice(4,1,at(.44,hide*.24),at(.60,0));
   if(gesture==='curious')motion.splice(4,1,at(.44,-3),at(.60,0));
   const rootMotion=anim(actor,motion,{easing:'linear'});
   anim(actor.parentElement,masks,{easing:'linear'});
   const name=actor.querySelector('.jr-name');
   anim(name,[{offset:0,opacity:0},{offset:.21,opacity:0},{offset:.28,opacity:1},{offset:.71,opacity:1},{offset:.76,opacity:0},{offset:1,opacity:0}]);
   const pose=(angle,x=1,y=1)=>`rotate(${angle}deg) scale(${x},${y})`;
   const body=character.querySelector('.jr-body'),leftFin=character.querySelector('.jr-fin-left'),rightFin=character.querySelector('.jr-fin-right');
   const tilt=gesture==='curious'?9:gesture==='shy'?-7:gesture==='wink'?-5:3;
   const bodyFrames=[{offset:0,transform:pose(-3,.97,1.04)},{offset:.21,transform:pose(2,1.03,.96)},{offset:.31,transform:pose(0)},{offset:.46,transform:pose(tilt,1.01,1.025)},{offset:.69,transform:pose(-tilt*.45)},{offset:.85,transform:pose(0)},{offset:1,transform:pose(-3,.98,1.03)}];
   if(gesture==='nod'||gesture==='giggle'){bodyFrames.splice(3,2,{offset:.40,transform:pose(gesture==='nod'?0:3,1.03,.93)},{offset:.49,transform:pose(-2,.98,1.05)},{offset:.59,transform:pose(2,1.03,.94)},{offset:.70,transform:pose(0)})}
   anim(body,bodyFrames);
   anim(character.querySelector('.jr-tail'),Array.from({length:13},(_,i)=>({offset:i/12,transform:`rotate(${Math.sin(i*1.9)*9}deg)` })));
   anim(character.querySelector('.jr-dorsal'),[{offset:0,transform:'rotate(-5deg)'},{offset:.25,transform:'rotate(3deg)'},{offset:.5,transform:'rotate(-2deg)'},{offset:.77,transform:'rotate(2deg)'},{offset:1,transform:'rotate(0deg)'}]);
   const fin=(el,dir)=>anim(el,[{offset:0,transform:'rotate(0deg)'},{offset:.24,transform:`rotate(${dir*6}deg)`},{offset:.43,transform:`rotate(${dir*-4}deg)`},{offset:.71,transform:`rotate(${dir*4}deg)`},{offset:1,transform:'rotate(0deg)'}]);
   fin(leftFin,-1);fin(rightFin,1);
   if(gesture==='wave'){
     const target=edge.startsWith('left')?leftFin:rightFin;
     anim(target,[{offset:0,transform:'rotate(0deg)'},{offset:.27,transform:'rotate(-10deg)'},{offset:.34,transform:'rotate(22deg)'},{offset:.42,transform:'rotate(-6deg)'},{offset:.50,transform:'rotate(25deg)'},{offset:.58,transform:'rotate(-7deg)'},{offset:.66,transform:'rotate(18deg)'},{offset:.77,transform:'rotate(0deg)'},{offset:1,transform:'rotate(0deg)'}]);
   }
   for(const eye of character.querySelectorAll('.jr-eye')){
     const lid=character.querySelector(eye.classList.contains('jr-eye-left')?'.jr-lid-left':'.jr-lid-right');
     const wink=gesture==='wink'&&eye.classList.contains(edge.startsWith('left')?'jr-eye-left':'jr-eye-right');
     const open=['curious','shy','wink','bubbles'].includes(gesture);
     const happy=[{offset:0,transform:'scaleY(.04)'},{offset:1,transform:'scaleY(.04)'}];
     const frames=!open?happy:wink?[{offset:0,transform:'scaleY(1)'},{offset:.43,transform:'scaleY(1)'},{offset:.46,transform:'scaleY(.04)'},{offset:.59,transform:'scaleY(.04)'},{offset:.63,transform:'scaleY(1)'},{offset:1,transform:'scaleY(1)'}]:[{offset:0,transform:'scaleY(1)'},{offset:.34,transform:'scaleY(1)'},{offset:.36,transform:'scaleY(.04)'},{offset:.39,transform:'scaleY(1)'},{offset:.74,transform:'scaleY(1)'},{offset:.76,transform:'scaleY(.04)'},{offset:.79,transform:'scaleY(1)'},{offset:1,transform:'scaleY(1)'}];
     anim(eye,frames.map(f=>({...f,opacity:f.transform==='scaleY(1)'?1:0})));
     anim(lid,frames.map(f=>({offset:f.offset,opacity:f.transform==='scaleY(1)'?0:1})));
   }
   if(gesture==='curious'||gesture==='shy'){
     for(const p of character.querySelectorAll('.jr-pupil'))anim(p,[{offset:0,transform:'translateX(0px)'},{offset:.26,transform:'translateX(-3px)'},{offset:.42,transform:'translateX(3px)'},{offset:.65,transform:'translateX(0px)'},{offset:1,transform:'translateX(0px)'}]);
     anim(character.querySelector('.jr-brows'),[{offset:0,transform:'translateY(0)'},{offset:.4,transform:'translateY(-3px)'},{offset:.7,transform:'translateY(0)'},{offset:1,transform:'translateY(0)'}]);
   }
   if(gesture==='giggle')anim(character.querySelector('.jr-smile'),[{offset:0,transform:'scaleY(1)'},{offset:.37,transform:'scaleY(.77)'},{offset:.43,transform:'scaleY(1.12)'},{offset:.53,transform:'scaleY(.77)'},{offset:.62,transform:'scaleY(1.12)'},{offset:.76,transform:'scaleY(1)'},{offset:1,transform:'scaleY(1)'}]);
   if(gesture==='heart'||gesture==='smile'){
     const effect=character.querySelector(gesture==='heart'?'.jr-heart':'.jr-spark');
     anim(effect,[{offset:0,opacity:0,transform:'scale(.4)'},{offset:.33,opacity:0,transform:'scale(.4)'},{offset:.43,opacity:1,transform:'scale(1.1)'},{offset:.56,opacity:1,transform:'scale(.9)'},{offset:.66,opacity:1,transform:'scale(1.05)'},{offset:.80,opacity:0,transform:'scale(.8)'},{offset:1,opacity:0}]);
   }
   if(gesture==='bubbles'){
     anim(character.querySelector('.jr-smile'),[{offset:0,opacity:1},{offset:.33,opacity:1},{offset:.37,opacity:0},{offset:.70,opacity:0},{offset:.75,opacity:1},{offset:1,opacity:1}]);
     anim(character.querySelector('.jr-round-mouth'),[{offset:0,opacity:0},{offset:.35,opacity:0},{offset:.38,opacity:1},{offset:.68,opacity:1},{offset:.74,opacity:0},{offset:1,opacity:0}]);
     anim(character.querySelector('.jr-air'),[{offset:0,opacity:0,transform:'translateY(12px) scale(.65)'},{offset:.35,opacity:0,transform:'translateY(12px) scale(.65)'},{offset:.45,opacity:1},{offset:.67,opacity:.8,transform:'translateY(-12px) scale(1.1)'},{offset:.8,opacity:0,transform:'translateY(-22px) scale(1.15)'},{offset:1,opacity:0}]);
   }
   return {duration,rootMotion};
 }
 function peek(){
   remove();if(document.hidden)return;if(quiet()){schedule(3500);return}
   const calm=still();let pool=candidates();
   if(!pool.length){schedule(1400);return}
   if(firstReveal||calm){
     const comparison=pool.filter(x=>x.host.matches('.comparison .wipe')&&x.edge.endsWith('corner'));
     const preferred=comparison.length?comparison:pool.filter(x=>x.priority>=5);
     if(preferred.length)pool=preferred;
   }else{
     const alternatives=pool.filter(x=>x.host!==lastHost);if(alternatives.length)pool=alternatives;
     const edges=pool.filter(x=>x.edge!=='top'&&x.priority>=2);
     if(edges.length&&Math.random()<.8)pool=edges;
   }
   const nextFace=(lastFace+1)%palettes.length;
   if(!calm&&nextFace>0&&!firstReveal&&Math.random()<.76){
     const allScenes=sceneCandidates(candidates());
     const comparison=allScenes.filter(x=>x.host.matches('.comparison .wipe'));
     const preferred=firstReveal&&comparison.length?comparison:allScenes.filter(x=>x.host!==lastHost);
     const locations=preferred.length?preferred:allScenes;
     if(locations.length){const stage=locations[Math.floor(Math.random()*locations.length)];lastFace=nextFace;firstReveal=false;lastHost=stage.host;try{playScene(stage,palettes[lastFace],nextScene(),Math.random()<.5);return}catch(e){remove();console.warn('Mascot scene fallback',e)}}
   }
   const choice=pool[Math.floor(Math.random()*pool.length)],{host,edge}=choice;lastHost=host;
   lastFace=firstReveal?0:nextFace;
   const gesture=firstReveal?'wave':nextGesture(),windowEl=document.createElement('span');
   firstReveal=false;
   windowEl.className='ambient-peek peek-v2 peek-anime peek-'+edge+(calm?' peek-static':'');windowEl.dataset.gesture=gesture;windowEl.dataset.mascot=palettes[lastFace].name;
   windowEl.setAttribute('aria-hidden','true');
   Object.assign(windowEl.style,{left:(choice.left+scrollX)+'px',top:(choice.top+scrollY)+'px',width:choice.width+'px',height:choice.height+'px',clipPath:choice.seal});
   const actor=document.createElement('span');actor.className='jr-actor';actor.innerHTML=rig(palettes[lastFace],++serial);
   const name=document.createElement('span');name.className='jr-name';name.textContent=palettes[lastFace].name;name.style.setProperty('--name-tint',palettes[lastFace].light);actor.prepend(name);
   Object.assign(actor.style,{left:choice.actorX+'px',top:choice.actorY+'px'});
   if(edge.startsWith('left'))actor.querySelector('.jr-effects')?.setAttribute('transform','translate(160 0) scale(-1 1)');
   windowEl.append(actor);document.body.append(windowEl);active={host,window:windowEl,actor,anchorX:choice.left-host.getBoundingClientRect().left,anchorY:choice.top-host.getBoundingClientRect().top};
   if(calm){windowEl.style.clipPath=choice.clip;actor.style.transform='none';actor.style.opacity='1';windowEl.dataset.phase='shown';return}
   let playback;try{playback=run(actor,actor.querySelector('svg'),choice,gesture)}catch(e){windowEl.getAnimations?.({subtree:true})?.forEach(a=>a.cancel());windowEl.style.clipPath=choice.clip;actor.style.transform='none';actor.style.opacity='1';windowEl.classList.add('peek-static');console.warn('Mascot animation fallback',e);return}
   const {duration,rootMotion}=playback;
   windowEl.dataset.phase='entering';
   sceneTick=setInterval(()=>{if(active?.window!==windowEl)return;if(quiet()){remove();schedule(3500);return}const q=Number(rootMotion.currentTime||0)/duration;windowEl.dataset.phase=q>=.76?'leaving':q>=.31?'shown':'entering'},180);
   const finish=()=>{if(active?.window!==windowEl)return;remove();const pause=12000+Math.random()*13000;nextAllowed=Date.now()+pause;schedule(pause)};
   rootMotion.onfinish=finish;retire=setTimeout(finish,duration*2+1000);

 }

 function refresh(){document.body.classList.toggle('ambient-still',still());document.body.classList.toggle('ambient-paused',document.hidden);remove();firstReveal=true;nextAllowed=0;schedule(700)}
 window.addEventListener('scroll',()=>{
   // The clipped actor scrolls naturally with its card; retire only when off-screen.
   if(active){const r=active.host.getBoundingClientRect();active.window.style.left=(r.left+scrollX+active.anchorX)+'px';active.window.style.top=(r.top+scrollY+active.anchorY)+'px';const a=active.window.getBoundingClientRect();if(a.bottom<68||a.top>innerHeight){remove();nextAllowed=Date.now()+1000}}
   if(!active){clearTimeout(timer);clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>schedule(450),280)}
 },{passive:true});
 window.addEventListener('resize',()=>{remove();nextAllowed=0;clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>schedule(600),250)},{passive:true});
 document.addEventListener('visibilitychange',refresh);
 for(const type of ['pointerdown','focusin','change'])app.addEventListener(type,e=>{
   if(e.target?.closest?.('#uploadPanel,#jobPanel,input,textarea,select,.wipe-controls,.method-choice,[role=slider]')){
     focusQuietUntil=Date.now()+6500;remove();schedule(6500);
   }
 },true);
 reduced.addEventListener?.('change',refresh);navigator.connection?.addEventListener?.('change',refresh);
 const observer=new MutationObserver(()=>{
   if(!active||!active.host.isConnected){remove();firstReveal=true;nextAllowed=0;schedule(700)}
 });observer.observe(app,{childList:true});
 document.getElementById('back')?.addEventListener('click',()=>{remove();firstReveal=true;nextAllowed=0;schedule(700)});
 refresh();
})();
