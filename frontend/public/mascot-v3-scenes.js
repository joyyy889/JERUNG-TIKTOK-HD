/* V3 storyboard. Absolute seconds: the timings are the approved choreography.
   x is normalized travel along the card; depth is center offset from its edge. */
(() => {
  const base={open:.98,blink:0,wink:0,smile:.65,mouth:.38,fear:0,guilt:0,anger:0,angry:0,confused:0,gaze:0,lean:0,squash:0,wave:0,grip:0,swim:0,tongue:0,spark:0,grab:0,fold:0,alpha:1};
  const poses={
    idle:{smile:.76,mouth:.38,open:.64,grip:.65},
    hide:{open:.7,smile:.2,mouth:.1,grip:0,alpha:1,squash:-.7},
    peek:{open:1,smile:.35,mouth:.15,gaze:-.5,grip:1,lean:-.22},
    lookL:{open:1,smile:.3,mouth:.12,gaze:-1,lean:-.3,grip:.7},
    lookR:{open:1,smile:.3,mouth:.12,gaze:1,lean:.25,grip:.7},
    grin:{open:.15,smile:1,mouth:.8,grip:.7,spark:.15},
    wave:{open:.25,smile:1,mouth:.7,wave:1,lean:.16,grip:0},
    joywink:{open:1,wink:1,smile:.85,mouth:.55,lean:-.35,spark:1},
    shock:{open:1.1,smile:0,mouth:1,fear:1,squash:-.9,gaze:1,lean:-.5},
    freeze:{open:1,smile:0,mouth:.8,fear:1,gaze:-.6,squash:.3},
    scared:{open:1,smile:0,mouth:.8,fear:.8,lean:.48,swim:1,gaze:-1},
    swim:{open:.9,smile:.65,mouth:.36,lean:.55,swim:.8,gaze:.9},
    dive:{open:.8,smile:.1,mouth:.25,lean:.45,swim:.65,squash:-.8},
    guilty:{open:.45,smile:.14,mouth:.04,guilt:1,gaze:-.8,lean:-.25,grip:0},
    nod:{open:.45,smile:.1,mouth:.04,guilt:1,gaze:-.7,lean:.5,squash:.25},
    cheeky:{open:.65,smile:.84,mouth:.42,gaze:-.8,lean:-.38},
    tongue:{open:.25,smile:1,mouth:.68,tongue:1,lean:.3},
    angry:{open:.9,smile:0,mouth:.12,anger:1,angry:1,gaze:0,grab:.55},
    tentacle:{open:.9,smile:0,anger:.8,grab:1},
    searchL:{open:1,smile:0,anger:.7,gaze:-1,lean:-.52,grab:0},
    searchR:{open:1,smile:0,anger:.7,gaze:1,lean:.52,grab:0},
    pursue:{open:.8,smile:0,anger:1,gaze:.8,lean:.68,swim:1,grab:.25},
    scold:{open:.8,smile:0,anger:1,angry:1,gaze:-.6,grab:1,lean:-.1},
    stern:{open:.75,smile:0,anger:.45,fold:1,grab:0},
    confused:{open:1,smile:0,confused:1,gaze:-.5,lean:-.4,anger:.1},
    disappointed:{open:.4,smile:0,anger:.28,lean:.35,fold:.7}
  };
  const Z=102,V=-39,T=73;
  const K=(t,x,depth,pose,face=1)=>({t,x,depth,pose,face});
  const H=(t,x,face=1)=>K(t,x,Z,'hide',face);
  const S=(t,x,pose,face=1)=>K(t,x,V,pose,face);
  const B=(t,x,pose,face=1)=>K(t,x,V-8,pose,face);
  const char=(name,keys)=>({name,keys});
  const scenes=[
    {id:'caught-peeking',name:'Caught Peeking',duration:6.5,actors:[
      char('Dini',[H(0,0),K(.18,0,31,'peek'),S(.60,0,'peek'),S(.9,0,'lookL'),S(1.20,0,'lookR'),S(1.38,0,'grin'),S(2.10,0,'wave'),S(2.60,.08,'wave'),B(2.76,.08,'shock'),S(3,.08,'freeze'),S(3.70,.25,'freeze'),S(3.82,.18,'scared'),B(4.22,.65,'scared'),S(4.70,1,'scared'),H(5.20,1),H(6.50,1)]),
      char('Shash',[H(0,0),H(2.10,0),K(2.60,0,T,'tentacle'),K(3.00,0,30,'tentacle'),S(3.70,0,'angry'),S(3.86,.04,'pursue'),B(4.25,.37,'pursue'),S(4.70,.81,'pursue'),S(5.20,1,'angry'),S(5.50,.95,'searchL'),S(5.90,.95,'angry'),H(6.50,.95)])]},
    {id:'interrupted-wave',name:'Interrupted Wave',duration:6,actors:[
      char('Kyla',[H(0,1,-1),K(.27,1,25,'peek',-1),S(.70,1,'grin',-1),S(.95,1,'idle',-1),S(1.30,1,'grin',-1),S(2.20,1,'wave',-1),S(2.80,1,'wave',-1),B(3.02,1,'shock',-1),S(3.20,1,'freeze',-1),S(3.80,1,'guilty',-1),K(4.08,1,3,'guilty',-1),H(4.50,1,-1),H(6,1,-1)]),
      char('Shash',[H(0,0),H(2.20,0),K(2.45,0,27,'tentacle'),S(2.80,0,'angry'),S(3.20,.08,'angry'),S(3.80,.15,'scold'),S(4.50,.15,'stern'),S(4.70,.15,'disappointed'),S(4.93,.15,'searchR'),S(5.15,.15,'searchL'),S(5.30,.15,'disappointed'),H(6,.15)])]},
    {id:'kraken-chase',name:'The Kraken Chase',duration:7,actors:[
      char('Dini',[H(0,0),S(.70,0,'peek'),B(1.12,.14,'swim'),S(1.60,.26,'grin'),S(2.20,.26,'wave'),B(2.36,.26,'shock'),S(2.50,.26,'freeze'),S(2.64,.20,'scared'),B(3.15,.65,'scared'),S(3.70,1,'scared'),H(4.30,1),H(7,1)]),
      char('Shash',[H(0,0),H(1.60,0),K(1.84,0,28,'tentacle'),S(2.20,0,'angry'),S(2.80,0,'scold'),B(3.40,.46,'pursue'),S(4.00,.87,'pursue'),S(4.30,.96,'pursue'),B(4.66,1.02,'angry'),S(5.10,.94,'searchL'),S(5.55,.94,'searchR'),S(6.20,.94,'angry'),H(7,.94)])]},
    {id:'hide-and-seek',name:'Hide and Seek',duration:7.5,actors:[
      char('Kyla',[H(0,0),S(.60,0,'peek'),S(.90,0,'grin'),S(1.40,0,'lookR'),S(2.00,0,'shock'),H(2.50,0),H(3.26,0),H(3.30,1,-1),K(3.59,1,19,'peek',-1),S(4.00,1,'cheeky',-1),S(4.80,1,'wave',-1),S(5.30,1,'shock',-1),H(5.80,1,-1),H(7.50,1,-1)]),
      char('Shash',[H(0,0),H(1.40,0),K(2.00,0,65,'tentacle'),K(2.50,0,25,'angry'),S(3.30,0,'searchL'),S(4.00,0,'searchR'),S(4.80,0,'searchL'),S(5.30,.08,'searchR'),B(5.80,.57,'pursue'),S(6.10,.78,'confused'),S(6.70,.78,'confused'),H(7.50,.78)])]},
    {id:'stern-warning',name:'Stern Warning',duration:6.5,actors:[
      char('Dini',[H(0,0),S(.70,0,'grin'),S(1.50,0,'wave'),S(2.30,0,'wave'),S(2.80,0,'guilty'),S(3.70,0,'guilty'),S(3.84,0,'nod'),S(4.00,0,'guilty'),S(4.16,0,'nod'),S(4.30,0,'guilty'),H(5,0),H(6.50,0)]),
      char('Shash',[H(0,1,-1),H(1.50,1,-1),K(1.84,1,22,'tentacle',-1),S(2.30,1,'angry',-1),S(2.80,.86,'angry',-1),S(3.14,.83,'scold',-1),S(3.70,.83,'scold',-1),S(4.30,.83,'stern',-1),S(5.00,.83,'stern',-1),S(5.80,.83,'stern',-1),H(6.50,.83,-1)])]},
    {id:'fake-escape',name:'Fake Escape',duration:7,actors:[
      char('Dini',[H(0,0),S(.60,0,'peek'),S(1.40,0,'cheeky'),S(2.20,0,'cheeky'),B(2.43,0,'shock'),S(2.70,0,'freeze'),H(3.40,0),H(4.17,0),H(4.20,1,-1),K(4.53,1,20,'peek',-1),S(5,1,'tongue',-1),S(5.40,1,'shock',-1),H(5.90,1,-1),H(7,1,-1)]),
      char('Shash',[H(0,1,-1),H(1.40,1,-1),S(2.20,1,'angry',-1),S(2.70,1,'angry',-1),S(3.40,.70,'pursue',-1),S(4.20,.04,'searchL',-1),S(5,.04,'searchL',-1),S(5.40,.10,'searchR',1),B(5.90,.45,'pursue',1),S(6.30,.62,'angry',1),H(7,.62,1)])]},
    {id:'signature-greeting',name:'Joy’s Signature Greeting',duration:4.5,actors:[
      char('Joy',[H(0,.5),K(.2,.5,26,'peek'),S(.65,.5,'peek'),S(1.20,.5,'grin'),S(2.30,.5,'wave'),S(2.49,.5,'joywink'),S(2.90,.5,'joywink'),S(3.12,.5,'grin'),S(3.60,.5,'grin'),H(4.50,.5)])]}
  ];
  const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x));
  const lerp=(a,b,t)=>a+(b-a)*t;
  const smooth=x=>x*x*(3-2*x);
  const pose=k=>({...base,...poses[k]});
  function sample(actor,t){
    const k=actor.keys;let i=0;
    while(i<k.length-2&&t>=k[i+1].t)i++;
    const a=k[i],b=k[i+1],u=clamp((t-a.t)/(b.t-a.t||1));
    const hidden=a.depth>=Z&&b.depth>=Z; const travel=Math.abs(b.x-a.x)>.12&&!hidden;
    const eased=travel?u*u*(2-u):smooth(u),pa=pose(a.pose),pb=pose(b.pose);
    const s={};Object.keys(base).forEach(key=>s[key]=lerp(pa[key],pb[key],smooth(u)));
    // Character-specific 150-ms blinks with no separate timers.
    const phase=((t+(actor.name==='Kyla'?.7:actor.name==='Shash'?1.35:.1))%2.7);
    if(phase>2.50&&phase<2.66)s.blink=Math.sin((phase-2.50)/.16*Math.PI);
    const x=hidden?(u<1?a.x:b.x):lerp(a.x,b.x,eased);
    const depth=lerp(a.depth,b.depth,smooth(u))-(travel?Math.sin(Math.PI*u)*7:0);
    const facing=u<.55?a.face:b.face;
    // Hide fully behind the physical edge, never fade a visible performer.
    s.alpha=depth>Z-10?0:1;
    return {x,depth,s,facing,pose:a.pose};
  }
  window.JerungScenesV3={scenes,sample,poses,base};
})();
