/* Read only the bounded MP4/MOV metadata (moov), never decode or upload the video. */
let mediaInfo=null;
const codecNames={avc1:'AVC / H.264',avc3:'AVC / H.264',hvc1:'HEVC / H.265',hev1:'HEVC / H.265',dvh1:'HEVC / Dolby Vision',dvhe:'HEVC / Dolby Vision',av01:'AV1',vp09:'VP9',mp4v:'MPEG-4',apch:'ProRes',apcn:'ProRes',ap4h:'ProRes',apcs:'ProRes',apco:'ProRes',mp4a:'AAC / MPEG-4 Audio','ac-3':'AC-3','ec-3':'E-AC-3',alac:'ALAC',lpcm:'PCM',sowt:'PCM',twos:'PCM',Opus:'Opus'};
function parseMovieMetadata(bytes) {
 const d=new DataView(bytes),n=d.byteLength;
 const u32=p=>d.getUint32(p),str=p=>String.fromCharCode(...new Uint8Array(bytes,p,4));
 const u64=p=>{const x=d.getBigUint64(p);return x<=BigInt(Number.MAX_SAFE_INTEGER)?Number(x):0};
 function boxes(start,end){const out=[];for(let p=start;p+8<=end&&out.length<100000;){let sz=u32(p),head=8,type=str(p+4);if(sz===1){if(p+16>end)break;sz=u64(p+8);head=16}else if(sz===0)sz=end-p;if(sz<head||p+sz>end)break;out.push({type,start:p+head,end:p+sz});p+=sz}return out}
 const child=(b,type)=>b&&boxes(b.start,b.end).find(x=>x.type===type);
 const info={videoCodec:null,fps:null,range:null,audio:null,videoBitrate:null,width:null,height:null,videoDuration:null};
 const movie={start:0,end:n};let video=false,audio=false;
 for(const track of boxes(movie.start,movie.end).filter(x=>x.type==='trak')){
   const mdia=child(track,'mdia'),handler=child(mdia,'hdlr'),mdhd=child(mdia,'mdhd'),stbl=child(child(mdia,'minf'),'stbl');
   if(!handler||handler.start+12>handler.end||!stbl)continue;
   const kind=str(handler.start+8);
   if(kind!=='vide'&&kind!=='soun')continue;
   if(kind==='vide'&&video||kind==='soun'&&audio)continue;
   if(kind==='vide')video=true;else audio=true;
   const stsd=child(stbl,'stsd'),entry=stsd&&stsd.start+8<=stsd.end?boxes(stsd.start+8,stsd.end)[0]:null;
   if(kind==='soun'){info.audio=entry?(codecNames[entry.type]||entry.type):null;continue}
   if(entry){
     info.videoCodec=codecNames[entry.type]||entry.type;
     if(entry.start+28<=entry.end){info.width=d.getUint16(entry.start+24)||null;info.height=d.getUint16(entry.start+26)||null;}
     const ext=entry.start+78<=entry.end?boxes(entry.start+78,entry.end):[];
     const colr=ext.find(x=>x.type==='colr');
     if(['dvh1','dvhe'].includes(entry.type)||ext.some(x=>['dvcC','dvvC','dvwC'].includes(x.type)))info.range='HDR';
     else if(colr&&colr.start+10<=colr.end&&['nclx','nclc'].includes(str(colr.start))){
       const transfer=d.getUint16(colr.start+6);
       if([16,18].includes(transfer))info.range='HDR';
       else if([1,4,5,6,7,8,11,12,13,14,15].includes(transfer))info.range='SDR';
     }
   }
   const stts=child(stbl,'stts');
   if(stts&&mdhd&&mdhd.start+24<=mdhd.end&&stts.start+8<=stts.end){
     const pos=mdhd.start+(d.getUint8(mdhd.start)===1?20:12);
     const scale=pos+4<=mdhd.end?u32(pos):0, count=u32(stts.start+4);
     if(count<=1000000&&stts.start+8+count*8<=stts.end){
       let frames=0,ticks=0;for(let i=0;i<count;i++){const pos=stts.start+8+i*8,c=u32(pos);frames+=c;ticks+=c*u32(pos+4)}
       const rate=ticks?frames*scale/ticks:0;
       if(Number.isFinite(rate)&&rate>0&&rate<1000)info.fps=Number(rate.toFixed(2));
       if(scale>0&&ticks>0)info.videoDuration=ticks/scale;
       const stsz=child(stbl,'stsz');
       if(stsz&&stsz.start+12<=stsz.end&&info.videoDuration){
         const uniform=u32(stsz.start+4), samples=u32(stsz.start+8);
         if(samples===frames && (uniform || (samples<=1000000&&stsz.start+12+samples*4<=stsz.end))){
           let bytes=uniform*samples;
           if(!uniform)for(let j=0;j<samples;j++)bytes+=u32(stsz.start+12+j*4);
           if(Number.isSafeInteger(bytes)&&bytes>0)info.videoBitrate=8*bytes/info.videoDuration;
         }
       }
     }
   }
 }
 // Only report absence when a video track was actually parsed.
 if(video&&!audio)info.audio='none';
 return info;
}
const metadataCache=new WeakMap();
function inspectVideoFile(file){if(!metadataCache.has(file))metadataCache.set(file,readVideoMetadata(file));return metadataCache.get(file)}
async function readVideoMetadata(file){
 // Top-level box scan skips media payload. Bound moov allocation for low-end phones.
 for(let p=0,i=0;p+8<=file.size&&i<4096;i++){
   const h=new DataView(await file.slice(p,Math.min(file.size,p+16)).arrayBuffer());
   let size=h.getUint32(0),head=8;
   const type=String.fromCharCode(...new Uint8Array(h.buffer,4,4));
   if(size===1){if(h.byteLength<16)break;const x=h.getBigUint64(8);if(x>BigInt(Number.MAX_SAFE_INTEGER))break;size=Number(x);head=16}
   else if(size===0)size=file.size-p;
   if(size<head||p+size>file.size)break;
   if(type==='moov'){
     if(size-head>16*1024*1024)break;
     return parseMovieMetadata(await file.slice(p+head,p+size).arrayBuffer());
   }
   p+=size;
 }
 return {videoCodec:null,fps:null,range:null,audio:null,videoBitrate:null,width:null,height:null,videoDuration:null};
}
function renderMediaDetails(){
 const el=$('mediaDetails');if(!el||!file)return;
 const m=mediaInfo||{},hdr=m.range==='HDR',sdr=m.range==='SDR';
 const range=hdr
   ?(method==='jerung'?tr('HDR video detected, compatible video will be stream copied and processed according to the system.','HDR video detected, video akan di stream copy jika serasi dan hanya diproses mengikut system.'):tr('HDR video detected, video will be processed according to the selected method.','HDR video detected, video akan diproses mengikut method yang dipilih.'))
   :sdr?tr('SDR video detected, video will be processed according to the selected method.','SDR video detected, video akan diproses mengikut method yang dipilih.')
   :tr('HDR/SDR not confirmed, the system will check during processing.','HDR/SDR belum dapat detect, system akan check masa processing.');
 const audio=m.audio==='none'
   ?tr('No audio detected, video has no audio track.','No audio detected, video ni takde audio track.')
   :m.audio?tr(m.audio+' audio detected, original audio will be retained if compatible or converted if required.',m.audio+' audio detected, audio asal akan dikekalkan jika serasi atau ditukar jika perlu.')
   :tr('Audio not confirmed, the system will check during processing.','Audio belum dapat detect, system akan check masa processing.');
 el.hidden=false;
 el.innerHTML=`<div class="media-terminal" role="status"><p><span class="terminal-prompt" aria-hidden="true">&gt;</span> <span class="terminal-message">${esc(range)}</span></p><p><span class="terminal-prompt" aria-hidden="true">&gt;</span> <span class="terminal-message">${esc(audio)}</span></p></div>`;
 updateCodecControls();
}
function updateUpgradeHint(rejectedSize){
 const el=$('upgradeHint');if(!el)return;
 const trial=packageId()==='trial', usage=customer?.usage;
 const exhausted=trial&&(auditMode?auditAccount&&auditUsed>=3:usage&&usage.remaining<=0);
 const oversized=Number.isFinite(rejectedSize)&&rejectedSize>limits[packageId()]*1000000;
 // Keep a size warning through account polling until the next valid selection.
 if(rejectedSize!==undefined)el.dataset.oversized=oversized?'1':'';
 else if(!uploadError)el.dataset.oversized='';
 const show=exhausted||el.dataset.oversized==='1'||(!trial&&usage?.plan==='monthly'&&usage.expiresAt<=Date.now()+clockOffset);
 el.hidden=!show;
 if(show)el.innerHTML=`<button type="button" data-jump="tt-packages">${tr('View available packages','Lihat pakej tersedia')}</button>`;
}

// Match the worker's bitrate-density advisory. This never selects a mode.
function bitrateAdvice(m){
 if(m?.videoCodec!=='AVC / H.264'||m.range==='HDR'||![m.width,m.height,m.fps,m.videoBitrate].every(n=>Number.isFinite(n)&&n>0))return null;
 const pixels=m.width*m.height*m.fps, density=m.videoBitrate/pixels, target=m.fps>=50?.095:.12;
 const estimate=Math.max(250000,pixels*target);
 return {recommend:density>target*1.65,videoMbps:m.videoBitrate/1000000,estimatedSavingsMB:Number.isFinite(m.videoDuration)?Math.max(0,(m.videoBitrate-estimate)*m.videoDuration/8000000):null};
}
function updateCodecControls(){
 const panel=$('codecModePanel');if(!panel)return;
 panel.hidden=method!=='jerung';
 const local=localEnabled();
 const enabled=auditMode||(local?localCaps()?.optimized===true:customer?.codecOptimization===true);
 for(const radio of panel.querySelectorAll('input')){
   radio.disabled=auditBusy()||(radio.value==='optimized'&&!enabled);
   radio.checked=radio.value===codecMode;
 }
 const status=$('codecModeStatus');
 if(local&&localCaps()&&!enabled)status.textContent=tr('🔒 Not supported on this device','🔒 Tidak disokong pada peranti ini');
 else if(!enabled)status.textContent=tr('Optimized mode is not available on the connected worker yet.','Mod Optimized belum tersedia pada worker.');
 else if(codecMode==='optimized')status.textContent=tr('AVC is re-encoded to HEVC (lossy). HEVC is copied. HDR AVC must use Original.','AVC dikod semula ke HEVC (lossy). HEVC disalin. AVC HDR mesti guna Original.');
 else status.textContent=tr('Keep the original video codec and packets.','Kekalkan codec dan paket video asal.');
 const advice=$('bitrateAdvice');
 const m=bitrateAdvice(mediaInfo);
 advice.hidden=!m?.recommend||!file||method!=='jerung';
 if(localEnabled()&&localCaps()&&!localCaps().optimized)advice.hidden=true;
 if(!advice.hidden)advice.textContent=tr(
   'High AVC bitrate ('+m.videoMbps.toFixed(1)+' Mbps). Optimized may reduce video data by ~'+(m.estimatedSavingsMB?.toFixed(1)??'—')+' MB; final file size and quality vary.',
   'Bitrate AVC tinggi ('+m.videoMbps.toFixed(1)+' Mbps). Optimized mungkin kurangkan data video ~'+(m.estimatedSavingsMB?.toFixed(1)??'—')+' MB; saiz akhir dan kualiti berbeza.');
}
