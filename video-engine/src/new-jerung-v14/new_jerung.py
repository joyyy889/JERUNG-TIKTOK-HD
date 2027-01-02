#!/usr/bin/env python3
"""NEW JERUNG V1.4 standalone post-conversion engine, measured HDR research route.
No original/production engine changes. Input: ordinary unpatched HEVC/AAC MP4
or previous triple-audio JERUNG MP4. Encoder-dependent results are reported.
"""
from __future__ import annotations
import argparse, struct, math, tempfile, os, json, hashlib, mmap, time
from pathlib import Path
from fractions import Fraction
import numpy as np
import mp4_core as n
import shared_audio as s
VERSION="1.4.0"
# These two coded silence AUs were verified from the user-supplied HDR reference.
# Generate local PCM silence instead of copying encoder provenance from reference.
SIDE_PCE=bytes.fromhex("118004c040002000")
REF_PCE_MAX=259228; REF_PCE_AVG=240066
TAIL_COUNT=18
req=n.require
pack=s.pack; box=s.pack_box
def trackparts(track):
 tr=n.children(track); md=n.children(n.one(tr,b"mdia"))
 return tr,md

def write_header_clock(d,duration):
 a=bytearray(d);s.write_uint(a,24 if a[0] else 16,8 if a[0] else 4,duration);return bytes(a)

def replace_duration(track,duration,track_duration,edit_entries,tid=None,group=None):
 tr,md=trackparts(track);th=n.track_header(n.one(tr,b"tkhd"))
 tk=s.edit_tkhd(n.one(tr,b"tkhd"),tid or th["id"],track_duration,th["alternate_group"] if group is None else group,True)
 tr=s.replace_item(tr,b"tkhd",tk)
 md=s.replace_item(md,b"mdhd",write_header_clock(n.one(md,b"mdhd"),duration))
 tr=s.replace_item(tr,b"mdia",pack(md))
 ed=n.optional(tr,b"edts")
 use64=any(seg>0xffffffff or not -(1<<31)<=media<(1<<31) for seg,media in edit_entries)
 el=bytes([int(use64),0,0,0])+struct.pack(">I",len(edit_entries))+b"".join(struct.pack(">Qqhh" if use64 else ">Iihh",seg,media,1,0) for seg,media in edit_entries)
 if ed is None:tr.insert(1,(b"edts",pack([(b"elst",el)])))
 else:tr=s.replace_item(tr,b"edts",pack(s.replace_item(n.children(ed),b"elst",el)))
 return pack(tr)

def video_normalize(track,info,it,mc):
 # Honor genuine empty edit delays, not the B-picture composition lead.
 edits=info["edit_list"]
 req(edits and all(e["media"]==-1 for e in edits[:-1]) and edits[-1]["media"]>=0,"Unsupported video edit mapping")
 lead=sum(e["segment"] for e in edits[:-1]);vc=info["media_timescale"];dts=0
 comps=it["compositions"];shift=max(0,-min(comps))
 if shift:
  st=s.tables(track,n);ct=n.one(st,b"ctts")
  rows=n.entries(ct,"Ii" if ct[0] else "II")
  adjusted=[(k,v+shift) for k,v in rows]
  req(all(0<=v<=0xffffffff for k,v in adjusted),"CTTS overflow")
  track=s.set_sample_tables(track,{b"ctts":bytes(4)+struct.pack(">I",len(rows))+b"".join(struct.pack(">II",k,v) for k,v in adjusted)},n)
  comps=[v+shift for v in comps]
 lo=[];hi=[]
 for c,delta in zip(comps,it["deltas"]):
  lo.append(dts+c);hi.append(dts+c+delta);dts+=delta
 duration=math.ceil(Fraction((max(hi)-min(lo))*mc,vc))
 track=replace_duration(track,dts,lead+duration,[(e["segment"],-1) for e in edits[:-1]]+[(duration,0)])
 st=s.tables(track,n);sd=n.one(st,b"stsd");entries=n.children(sd,8)
 k,v=entries[0];nested=n.children(v,78)
 bt=n.optional(nested,b"btrt")
 if bt is not None:
  b,_,avg=struct.unpack(">III",bt)
  nested=s.replace_item(nested,b"btrt",struct.pack(">III",b,avg,avg))
  track=s.set_sample_tables(track,{b"stsd":sd[:8]+pack([(k,v[:78]+pack(nested))])},n)
 return track,{"decode_ticks":dts,"composition_start":min(lo),"composition_end":max(hi),"video_movie_ticks":lead+duration,"initial_empty_edit_ticks":lead,"ctts_unsigned_restore_shift":shift}

def mvhd_header(movie,dur,ids):
 d=bytearray(write_header_clock(n.one(movie,b"mvhd"),dur))
 s.write_uint(d,len(d)-4,4,max(ids)+1)
 return bytes(d)

def metadata_udta():
 # Observed mdta values; reencode refers to newly encoded audio, not video.
 hdlr=bytes(8)+b"mdta"+bytes(13)
 keys=[b"te_is_reencode",b"encoder"]
 keydata=bytes(4)+struct.pack(">I",len(keys))+b"".join(struct.pack(">I4s",8+len(k),b"mdta")+k for k in keys)
 ilst=pack([(i.to_bytes(4,"big"),box(b"data",struct.pack(">II",1,0)+v)) for i,v in enumerate((b"1",b" "*13),1)])
 return box(b"meta",bytes(4)+pack([(b"hdlr",hdlr),(b"keys",keydata),(b"ilst",ilst)]))

def serialize(output,ftyp,movie,tracks,offsets,media,metadata=None):
 # media is a list of (file-backed mmap/bytes, lo, hi) segments; no video encode.
 payload=sum(b-a for raw,a,b in media)
 dur=max(n.track_header(n.one(n.children(t),b"tkhd"))["duration"] for t in tracks)
 ids=[n.track_header(n.one(n.children(t),b"tkhd"))["id"] for t in tracks]
 hdr=mvhd_header(movie,dur,ids)
 free=box(b"free",b"")
 mh=struct.pack(">I4s",payload+8,b"mdat") if payload+8<=0xffffffff else struct.pack(">I4sQ",1,b"mdat",payload+16)
 def moov(delta,use64):
  out=[(b"mvhd",hdr)]
  for j,(track,ofs) in enumerate(zip(tracks,offsets)):
   if j==3 and metadata is not None:out.append((b"udta",metadata))
   out.append((b"trak",s.update_offsets(track,[x+delta for x in ofs],use64,n)))
  return box(b"moov",pack(out))
 use64=payload>0xffffffff-1000000
 m=moov(0,use64);delta=len(ftyp)+len(m)+len(free)+len(mh)
 if not use64 and delta+payload>0xffffffff:
  use64=True;m=moov(0,use64);delta=len(ftyp)+len(m)+len(free)+len(mh)
 final=moov(delta,use64);req(len(final)==len(m),"Unstable MOOV")
 with output.open("xb") as f:
  for b in (ftyp,final,free,mh):f.write(b)
  for raw,a,b in media:
   for off in range(a,b,8*1024*1024):f.write(raw[off:min(b,off+8*1024*1024)])
 req(output.stat().st_size==delta+payload,"Output accounting mismatch")

def set_esds(entry,asc,maximum,average):
 nested=n.children(entry,28);es=n.one(nested,b"esds")
 root=n.descriptor_list(es[4:]);req(len(root)==1 and root[0][0]==3,"Unsupported ESDS")
 body=root[0][1];req(len(body)>=3 and body[2]==0,"Unsupported ES flags")
 children=[]
 for tag,v in n.descriptor_list(body[3:]):
  if tag==4:
   req(len(v)>=13,"Invalid decoder config")
   v=v[:5]+struct.pack(">II",maximum,average)+b"".join(s.desc(tt,asc if tt==5 else vv) for tt,vv in n.descriptor_list(v[13:]))
  children.append(s.desc(tag,v))
  # Verified shared auxiliary ES_ID = 2, including AUX2.
 out=es[:4]+s.desc(3,b"\x00\x02"+body[2:3]+b"".join(children))
 nested=[(k,out if k==b"esds" else v) for k,v in nested if k!=b"btrt"]
 nested.append((b"btrt",struct.pack(">III",0,maximum,average)))
 return entry[:28]+pack(nested)

def make_aux(track,base_info,base_it,tail,mc,tid,pce):
 info=base_info;deltas=list(base_it["deltas"])+[1024]*len(tail);sizes=list(base_it["sizes"])+list(map(len,tail));count=len(sizes)
 duration=sum(deltas);movie_dur=math.ceil(Fraction(duration*mc,48000))
 track=replace_duration(track,duration,movie_dur,[(movie_dur,0)],tid,1)
 track=s.label_audio(track,"SoundHandler",n)
 st=s.tables(track,n);sd=n.one(st,b"stsd");entry=n.children(sd,8)[0][1]
 bitrate=int(Fraction(info["payload_bytes"]*8*48000,info["media_duration_ticks"]))
 first=set_esds(entry,bytes.fromhex("119056e500"),bitrate,bitrate)
 entries=[(b"mp4a",first)]
 rules=[(1,1,1)]
 if pce:
  second=set_esds(entry,SIDE_PCE,REF_PCE_MAX,REF_PCE_AVG)
  entries.append((b"mp4a",second));rules.append((count-7,1,2))
 # Keep the final 18 AUs as a separate STTS run even if equal to previous delta.
 real=n.entries(n.one(st,b"stts"),"II")
 runs=real+[(len(tail),1024)]
 off=b"stco" if n.optional(st,b"stco") is not None else b"co64"
 sbgp=n.one(st,b"sbgp")
 req(len(sbgp)==20 and sbgp[4:8]==b"roll" and n.u32(sbgp,8)==1,"Unexpected AAC roll mapping")
 changes={b"stsd":sd[:4]+struct.pack(">I",len(entries))+pack(entries),
  b"stts":bytes(4)+struct.pack(">I",len(runs))+b"".join(struct.pack(">II",*r) for r in runs),
  b"stsc":bytes(4)+struct.pack(">I",len(rules))+b"".join(struct.pack(">III",*r) for r in rules),
  b"stsz":bytes(8)+struct.pack(">I",count)+b"".join(struct.pack(">I",v) for v in sizes),
  off:bytes(4)+struct.pack(">I",count)+bytes(count*(4 if off==b"stco" else 8)),
  b"sbgp":sbgp[:12]+struct.pack(">II",count,1)}
 return s.set_sample_tables(track,changes,n),deltas,bitrate

def ffprobe_packets(path,selector):
 return json.loads(n.run([n.FFPROBE,"-v","error","-select_streams",selector,"-show_packets","-show_data_hash","sha256","-of","json",str(path)]))["packets"]

def choose_aux(view,tmp,target):
 # Observed coded bitrate ~320 kb/s; local encoder differs. Rate calibration
 # is an explicit independent hypothesis, not a claim of KilatFrame options.
 choices=[]
 for rate in (320000,384000,448000,512000):
  p=tmp/f"aux_{rate}.m4a"
  n.run([n.FFMPEG,"-v","error","-xerror","-i",str(view),"-map","0:a:0","-ar","48000","-ac","2","-c:a","aac","-b:a",str(rate),"-movflags","+faststart",str(p)])
  info,it=n.inspect_file(p);t=info["tracks"][0]
  actual=int(Fraction(t["payload_bytes"]*8*48000,t["media_duration_ticks"]))
  choices.append((abs(actual-target),rate,p,info,it,actual))
  if abs(actual-target)<=target*0.005:break
 best=min(choices,key=lambda x:(x[0],x[1]))
 return best, [{"requested_bps":x[1],"actual_coded_bps":x[5],"samples":x[3]["tracks"][0]["sample_count"]} for x in choices]

def generate_tail(tmp):
 # Local native encode of PCM silence, no protected source audio added.
 path=tmp/"silence.m4a"
 n.run([n.FFMPEG,"-v","error","-xerror","-f","lavfi","-i","anullsrc=r=48000:cl=stereo","-t","0.5","-c:a","aac","-b:a","320k","-movflags","+faststart",str(path)])
 info,it=n.inspect_file(path)
 raw=path.read_bytes();au=[raw[a:b] for a,b in it[0]["refs"]]
 req(len(au)>=TAIL_COUNT+1 and len(set(au[1:TAIL_COUNT+1]))==1,"Unexpected silence AAC shape")
 return au[:TAIL_COUNT],au[TAIL_COUNT]

def prepare(source,tmp):
 info,it=n.inspect_file(source);p=n.probe(source)
 req(info["tracks"][0]["handler"]=="vide" and p["streams"][0]["codec_name"]=="hevc","Post-conversion input must be HEVC")
 if len(info["tracks"])==4:
  req([t["handler"] for t in info["tracks"]]==["vide","soun","soun","soun"],"Unsupported track layout")
  req(info["tracks"][1]["media_timescale"]==44100 and p["streams"][1]["profile"]=="LC","Primary must be 44.1 kHz AAC-LC")
  return source,info,it,{"route":"existing primary reused, original AUX discarded"}
 req(len(info["tracks"])==2 and info["unreferenced_mdat_bytes"]==0,"Use ordinary 2-track source or prior JERUNG triple")
 v,a=p["streams"];req(a["codec_name"]=="aac" and a["profile"]=="LC" and a["channels"]==2,"Requires AAC-LC stereo")
 vc=n.video_clock(info["tracks"][0]["media_timescale"]);mc=n.movie_clock(info,p["streams"])
 ni=n.inspect_normalized(source,info["tracks"][0],it[0]);inband=bool(ni["removed"])
 base=tmp/"prepared.mp4"
 cmd=[n.FFMPEG,"-v","error","-xerror","-copyts","-noautorotate","-i",str(source),"-map","0:v:0","-map","0:a:0","-c:v","copy","-tag:v","hvc1",
      *(["-bsf:v","filter_units=remove_types=32|33|34"] if inband else []),"-c:a","aac","-ar","44100","-ac","2","-b:a","128k","-video_track_timescale",str(vc),"-movie_timescale",str(mc),"-avoid_negative_ts","disabled","-map_metadata","-1","-map_chapters","-1","-movflags","+faststart",str(base)]
 n.run(cmd);bi,bint=n.inspect_file(base)
 nn=n.inspect_normalized(base,bi["tracks"][0],bint[0],True)
 req(ni["hashes"]==nn["hashes"],"Prepared video payload changed")
 return base,bi,bint,{"route":"unpatched input: video stream-copy, primary encoded once to 44.1k AAC","normalized_redundant_nals":ni["removed"],"source_audio_duration":float(n.seconds(a,"duration_ts"))}

def verify_gaps(path,ints,prefix,tail):
 with path.open("rb") as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as raw:
  refs=sorted(set(z for t in ints for z in t["refs"]));lo,hi=next((b,e) for k,_,b,e in n.box_iter(raw) if k==b"mdat")
  gaps=[];cur=lo
  for a,b in refs:
   if a>cur:gaps.append((cur,a))
   cur=b
  if cur<hi:gaps.append((cur,hi))
  expected=[raw[a:b] for a,b in ints[1]["refs"][:prefix]]+[tail]
  data=b"".join(raw[a:b] for a,b in gaps)
  req(data==b"".join(expected),"Unexpected unindexed MDAT payload")
  return {"intervals":len(gaps),"bytes":len(data),"primary_prefix_samples":prefix,"primary_prefix_bytes":sum(map(len,expected[:-1])),"extra_silence_bytes":len(tail),"sha256":hashlib.sha256(data).hexdigest()}

def process(source,output,report):
 source=Path(source).resolve();output=Path(output).resolve();report=Path(report).resolve()
 req(source.is_file() and not output.exists() and not report.exists() and output!=report,"Use new output and report")
 t0=time.monotonic()
 with tempfile.TemporaryDirectory(prefix=".v14-",dir=output.parent) as td:
  tmp=Path(td);base,bi,ii,route=prepare(source,tmp)
  mc=bi["movie_timescale"];vi,pi=bi["tracks"][:2];vc=vi["media_timescale"]
  with base.open("rb") as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as raw:
   ftyp,movie=s.root_parts(raw,n);tracks=[t for k,t in movie if k==b"trak"];bv,pa=tracks[:2]
   bv,vt=video_normalize(bv,vi,ii[0],mc)
   # Source primary gets one contiguous chunk; preserve existing raw AAC.
   # With a genuine initial video delay, retain that delay to preserve sync.
   pe=pi["edit_list"];req(pe and all(e["media"]==-1 for e in pe[:-1]) and pe[-1]["media"]>=0,"Unsupported primary edit")
   if len(tracks)==2:
    origdur=route["source_audio_duration"]
    pa=s.normalize_primary_timing(pa,pi,round(origdur*mc),n)
    pa=s.compact_primary_description(pa,n)
    pe=n.edit_list(n.children(pa))
   lead=sum(e["segment"] for e in pe[:-1]);duration=min(pe[-1]["segment"],max(1,math.ceil(Fraction(vt["decode_ticks"]*mc,vc))+vt["initial_empty_edit_ticks"]-lead))
   st=s.tables(pa,n);pruns=n.entries(n.one(st,b"stts"),"II");pd=[d for k,d in pruns for _ in range(k)]
   pa=replace_duration(pa,sum(pd),lead+duration,[(e["segment"],-1) for e in pe[:-1]]+[(duration,pe[-1]["media"])],4,1)
   pa=s.label_audio(pa,"SoundHandler",n);pa=s.rechunk(pa,1,pi["sample_count"],n)
   primary_segments=[(raw,a,b) for a,b in ii[1]["refs"]]
   view=tmp/"primary_view.mp4";serialize(view,ftyp,movie,[pa],[[0]],primary_segments)
   pp=ffprobe_packets(view,"a:0");prefix=len(pp)
   req(0<prefix<=pi["sample_count"],"Invalid presented primary packet count")
   # Confirm packet prefix, not merely a count, including encoder priming.
   req([x["data_hash"].split(":")[-1] for x in pp]==s.sample_hashes(base,ii[1]["refs"][:prefix]),"Primary demux not contiguous prefix")
   chosen,attempts=choose_aux(view,tmp,320000);_,rate,aux,ari,ai,actual=chosen
   tails,extra=generate_tail(tmp)
   with aux.open("rb") as af,mmap.mmap(af.fileno(),0,access=mmap.ACCESS_READ) as ar:
    _,am=s.root_parts(ar,n);at=n.one(am,b"trak")
    a1,ad,abr=make_aux(at,ari["tracks"][0],ai[0],tails,mc,2,True)
    a2,_,_=make_aux(at,ari["tracks"][0],ai[0],tails,mc,3,False)
    a_segments=[(ar,a,b) for a,b in ai[0]["refs"]]+[(x,0,len(x)) for x in tails]
    # Measured raw-clock merge (video, shared AUX, presented primary).
    v_segments=[(raw,a,b) for a,b in ii[0]["refs"]]
    events=[]
    for tid,ds,clock in [(0,ii[0]["deltas"],vc),(1,ad,48000),(2,pd[:prefix],44100)]:
     pos=0
     for j,d in enumerate(ds):
      events.append((Fraction(pos,clock),tid,j));pos+=d
    order=sorted(events);media=[];vcounts=[];vo=[];ao=[];off=0;last=-1
    for ts,tid,j in order:
     seg=(v_segments,a_segments,primary_segments)[tid][j]
     if tid==0:
      if last!=0:vo.append(off);vcounts.append(0)
      vcounts[-1]+=1
     elif tid==1:ao.append(off)
     media.append(seg);off+=seg[2]-seg[1];last=tid
    media.append((extra,0,len(extra)));off+=len(extra)
    po=off;media.extend(primary_segments)
    bv=s.rechunk_variable(bv,vcounts,n)
    candidate=tmp/"out.mp4"
    serialize(candidate,ftyp,movie,[bv,pa,a1,a2],[vo,[po],ao,ao],media,metadata_udta())
    out,oi=n.inspect_file(candidate);op=n.probe(candidate);bp=n.probe(base)
    req(out["mdat_count"]==1 and oi[2]["refs"]==oi[3]["refs"],"Aux references invalid")
    req(s.sample_hashes(base,ii[0]["refs"])==s.sample_hashes(candidate,oi[0]["refs"]),"Video samples altered")
    req(s.sample_hashes(base,ii[1]["refs"])==s.sample_hashes(candidate,oi[1]["refs"]),"Primary samples altered")
    req(n.video_fields(bp["streams"][0])==n.video_fields(op["streams"][0]),"Video configuration changed")
    vp0=n.packets(base,"v:0",bp["streams"][0]);vp1=n.packets(candidate,"v:0",op["streams"][0])
    req(vp0==vp1,"Video playback packet timing or flags changed")
    f0=n.frames(source);f1=n.frames(candidate);req(f0==f1 and len(f1)>0,"Decoded video frames differ")
    req(out["tracks"][2]["sample_description_count"]==2 and out["tracks"][3]["sample_description_count"]==1,"PCE sample descriptions invalid")
    ppcm0=n.native_audio_hash(view,"a:0");ppcm1=n.native_audio_hash(candidate,"a:0");req(ppcm0==ppcm1,"Primary presented audio changed")
    a_pcm=n.native_audio_hash(candidate,"a:1");b_pcm=n.native_audio_hash(candidate,"a:2");req(a_pcm==b_pcm,"Aux PCE decode differs from second track")
    gap=verify_gaps(candidate,oi,prefix,extra)
    # Strict PCM alignment, allow one real AAC priming frame in zero-edit AUX.
    primary_pcm=n.audio_pcm(candidate,8000,"a:0");aux_pcm=n.audio_pcm(candidate,8000,"a:1")
    alignment=n.audio_alignment(primary_pcm,aux_pcm)
    req(alignment["correlation"] is None or (alignment["correlation"]>=0.9 and abs(alignment["lag_ms"])<=30),"Aux waveform alignment outside AAC-frame tolerance")
    report_data={"engine":"NEW JERUNG","version":VERSION,"status":"PASS","source":str(source),"source_sha256":n.inspect_file(source)[0]["sha256"],"route":route,"encoder":n.ffmpeg_version(),"video":vt,"primary":{"stored_samples":pi["sample_count"],"presented_packets":prefix,"edit_segment_movie_ticks":duration,"priming_ticks":pe[-1]["media"],"base_payload_preserved":True},
      "aux":{"rate_trials":attempts,"chosen_requested_bps":rate,"measured_base_coded_bps":abr,"base_samples":ari["tracks"][0]["sample_count"],"base_payload_bytes":ari["tracks"][0]["payload_bytes"],"base_stts":n.entries(n.one(s.tables(at,n),b"stts"),"II"),"tail_samples":len(tails),"tail_sizes":[len(x) for x in tails],"tail_sha256":[hashlib.sha256(x).hexdigest() for x in tails],"side_pce_asc":SIDE_PCE.hex(),"pce_first_chunk":len(a_segments)-7,"indexed_aux_pcm":a_pcm,"alignment_to_primary":alignment},"unreferenced":gap,
      "validation":{"strict_video_decode":True,"strict_all_audio_decode":True,"video_frame_count":len(f1),"source_decoded_picture_hashes_match":True,"base_video_packets_pts_dts_flags_match":True,"indexed_primary_hashes_match_base":True,"presented_primary_pcm_match_view":True,"aux_pcm_equal":True,"shared_aux_ranges":True},"output":out,"elapsed_seconds":time.monotonic()-t0}
    report_data["output"]["file"]=output.name
    report.write_text(json.dumps(report_data,indent=2)+"\n");os.replace(candidate,output)
 return report_data

def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument("input",type=Path);ap.add_argument("output",type=Path);ap.add_argument("--report",type=Path,required=True)
 a=ap.parse_args();r=process(a.input,a.output,a.report);print(json.dumps({k:v for k,v in r.items() if k!="output"},indent=2))
if __name__=="__main__":main()
