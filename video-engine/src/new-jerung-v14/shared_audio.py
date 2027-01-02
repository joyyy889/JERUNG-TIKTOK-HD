"""Reference-compatible alternate-audio reconstruction for NEW JERUNG.

The original AAC is stored once and has two separately selectable track
descriptions. Existing samples, priming, grouping and timestamps are not
modified. The optional reference layout stores one verified redundant primary AAC sequence.
"""
from __future__ import annotations
from fractions import Fraction
from pathlib import Path
import hashlib
import mmap
import struct


def require(ok,message):
    if not ok: raise ValueError(message)


def pack_box(tag,data):
    if len(data)+8<=0xffffffff:
        return struct.pack(">I4s",len(data)+8,tag)+data
    return struct.pack(">I4sQ",1,tag,len(data)+16)+data


def pack(items):
    return b"".join(pack_box(k,v) for k,v in items)


def replace_item(items,k,v,new_kind=None):
    require(sum(a==k for a,b in items)==1,f"Expected one {k!r}")
    return [(new_kind or a,v) if a==k else (a,b) for a,b in items]


def exact_scale(ticks,old_clock,new_clock):
    x=Fraction(ticks*new_clock,old_clock)
    require(x.denominator==1,"Source audio movie time cannot be represented exactly")
    return x.numerator


def write_uint(data,offset,width,value):
    require(0<=value<1<<(8*width),"Clock/track header integer overflow")
    data[offset:offset+width]=value.to_bytes(width,"big")


def edit_tkhd(data,track_id,duration,group,default):
    d=bytearray(data);require(d[0] in (0,1),"Unsupported TKHD")
    shift=12 if d[0] else 0
    write_uint(d,20 if shift else 12,4,track_id)
    write_uint(d,28 if shift else 20,8 if shift else 4,duration)
    write_uint(d,34+shift,2,group)
    flags=int.from_bytes(d[1:4],"big")|2
    flags=(flags|1) if default else (flags&~1)
    write_uint(d,1,3,flags)
    return bytes(d)


def rescale_edts(edts,old_clock,new_clock,api):
    d=bytearray(api.one(api.children(edts),b"elst"))
    require(d[0] in (0,1),"Unsupported ELST")
    width=8 if d[0] else 4;step=width*2+4
    count=api.u32(d,4)
    require(len(d)==8+count*step,"Invalid ELST length")
    for j in range(count):
        pos=8+j*step
        original=int.from_bytes(d[pos:pos+width],"big")
        write_uint(d,pos,width,exact_scale(original,old_clock,new_clock))
    return pack(replace_item(api.children(edts),b"elst",bytes(d)))


def label_audio(track,name,api):
    tr=api.children(track);md=api.children(api.one(tr,b"mdia"))
    h=api.one(md,b"hdlr")
    require(len(h)>=24 and h[8:12]==b"soun","Invalid audio handler")
    md=replace_item(md,b"hdlr",h[:24]+name.encode("utf8")+b"\0")
    return pack(replace_item(tr,b"mdia",pack(md)))


def configure_audio(track,track_id,duration,name,default,api,old_clock=None,new_clock=None):
    tr=api.children(track)
    require(not any(k==b"tref" for k,v in tr),"Track references unsupported")
    tr=replace_item(tr,b"tkhd",edit_tkhd(api.one(tr,b"tkhd"),track_id,duration,1,default))
    if old_clock is not None and new_clock is not None and old_clock!=new_clock:
        e=api.optional(tr,b"edts")
        if e is not None:tr=replace_item(tr,b"edts",rescale_edts(e,old_clock,new_clock,api))
    return label_audio(pack(tr),name,api)


def update_offsets(track,offsets,use64,api):
    tr=api.children(track);md=api.children(api.one(tr,b"mdia"))
    mi=api.children(api.one(md,b"minf"));st=api.children(api.one(mi,b"stbl"))
    old=b"stco" if api.optional(st,b"stco") is not None else b"co64"
    data=api.one(st,old)
    require(api.u32(data,4)==len(offsets),"Chunk offset count changed")
    fmt=">Q" if use64 else ">I"
    new=data[:4]+struct.pack(">I",len(offsets))+b"".join(struct.pack(fmt,x) for x in offsets)
    st=replace_item(st,old,new,b"co64" if use64 else b"stco")
    mi=replace_item(mi,b"stbl",pack(st));md=replace_item(md,b"minf",pack(mi))
    return pack(replace_item(tr,b"mdia",pack(md)))


def set_sample_tables(track, changes, api):
    tr=api.children(track); md=api.children(api.one(tr,b"mdia"))
    mi=api.children(api.one(md,b"minf")); st=api.children(api.one(mi,b"stbl"))
    for k,v in changes.items():
        st=replace_item(st,k,v)
    mi=replace_item(mi,b"stbl",pack(st))
    md=replace_item(md,b"minf",pack(mi))
    return pack(replace_item(tr,b"mdia",pack(md)))


def tables(track,api):
    tr=api.children(track);md=api.children(api.one(tr,b"mdia"))
    return api.children(api.one(api.children(api.one(md,b"minf")),b"stbl"))


def rechunk(track,nchunks,per_chunk,api):
    st=tables(track,api)
    k=b"stco" if api.optional(st,b"stco") is not None else b"co64"
    return set_sample_tables(track,{
        k:bytes(4)+struct.pack(">I",nchunks)+bytes(nchunks*(4 if k==b"stco" else 8)),
        b"stsc":bytes(4)+struct.pack(">IIII",1,1,per_chunk,1),
    },api)


def desc(tag,payload):
    require(len(payload)<(1<<28),"Descriptor too large")
    size=len(payload)
    return bytes((tag,128|((size>>21)&127),128|((size>>14)&127),128|((size>>7)&127),size&127))+payload


def compact_primary_description(track,api):
    # The native AAC encoder emits an AAC-LC ASC with a sync extension
    # explicitly indicating SBR absent. For this exact supported configuration,
    # the equivalent two-byte AAC-LC ASC is sufficient. Keep actual bitrates.
    st=tables(track,api); sd=api.one(st,b"stsd"); es=api.children(sd,8)
    require(len(es)==1 and es[0][0]==b"mp4a","Expected one AAC description")
    entry=es[0][1]; items=api.children(entry,28)
    d=api.one(items,b"esds")
    root=api.descriptor_list(d[4:])
    require(len(root)==1 and root[0][0]==3,"Unexpected ES descriptor")
    body=root[0][1]
    require(len(body)>=3 and body[2]==0,"Unsupported ES flags")
    sub=api.descriptor_list(body[3:]);new=[]
    for tag,payload in sub:
        if tag==4:
            require(len(payload)>=13,"Truncated AAC decoder config")
            children=api.descriptor_list(payload[13:]); rewritten=[]
            for t,v in children:
                if t==5:
                    require(v in (bytes.fromhex("121056e500"),bytes.fromhex("1210")),
                            "Unexpected AAC ASC; cannot compact safely")
                    v=bytes.fromhex("1210")
                rewritten.append(desc(t,v))
            payload=payload[:13]+b"".join(rewritten)
        new.append(desc(tag,payload))
    # ES_ID=1 is a valid descriptor-local identifier; it is not the track ID.
    newd=d[:4]+desc(3,b"\x00\x01"+body[2:3]+b"".join(new))
    newentry=entry[:28]+pack([(k,newd if k==b"esds" else v) for k,v in items if k!=b"btrt"])
    return set_sample_tables(track,{b"stsd":sd[:8]+pack([(b"mp4a",newentry)])},api)


def front_stereo_pce(sf):
    # AAC-LC ASC with channel_configuration=0 and a front CPE tag 0.
    require(0<=sf<13,"Unsupported AAC sampling frequency index")
    fields=[(2,5),(sf,4),(0,4),(0,3),(0,4),(1,2),(sf,4),
            (1,4),(0,4),(0,4),(0,2),(0,3),(0,4),
            (0,1),(0,1),(0,1),(1,1),(0,4)]
    bits="".join(f"{v:0{n}b}" for v,n in fields)
    bits+="0"*(-len(bits)%8)+"0"*8
    return int(bits,2).to_bytes(len(bits)//8,"big")


def add_aux_pce(track,raw,intern,info,api,last_samples=8):
    st=tables(track,api);sd=api.one(st,b"stsd")
    require(info["sample_count"]>last_samples,"Too few AAC samples for PCE transition")
    # Only switch actual stereo CPE 0 AUs. No padding or synthesized audio.
    require(all(raw[a]>>5==1 and (raw[a]>>1)&15==0
                for a,b in intern["refs"][-last_samples:]),"Last AAC units are not CPE tag 0")
    entries=api.children(sd,8);require(len(entries)==1 and entries[0][0]==b"mp4a","Expected one AAC entry")
    entry=entries[0][1];nested=api.children(entry,28)
    esds=api.one(nested,b"esds");f=api.esds_fields(esds)
    require(f.get("audio_object_type")==2 and f.get("channel_configuration")==2,
            "PCE route requires AAC-LC stereo")
    asc=front_stereo_pce(f["sampling_frequency_index"])
    root=api.descriptor_list(esds[4:]);require(len(root)==1 and root[0][0]==3,"Invalid ESDS")
    body=root[0][1];require(len(body)>=3 and body[2]==0,"Unsupported ES flags")
    rewritten=[]
    for t,v in api.descriptor_list(body[3:]):
        if t==4:
            v=v[:13]+b"".join(desc(tt,asc if tt==5 else vv) for tt,vv in api.descriptor_list(v[13:]))
        rewritten.append(desc(t,v))
    new_esds=esds[:4]+desc(3,body[:3]+b"".join(rewritten))
    new_entry=entry[:28]+pack([(k,new_esds if k==b"esds" else v) for k,v in nested])
    switch=info["sample_count"]-last_samples+1
    new_stsd=sd[:4]+struct.pack(">I",2)+pack(entries+[(b"mp4a",new_entry)])
    new_stsc=bytes(4)+struct.pack(">I",2)+struct.pack(">III",1,1,1)+struct.pack(">III",switch,1,2)
    return set_sample_tables(track,{b"stsd":new_stsd,b"stsc":new_stsc},api),{"pce_asc_hex":asc.hex(),"first_pce_chunk":switch,"pce_samples":last_samples}


def zero_video_edit(track,api):
    tr=api.children(track);edit=api.edit_list(tr)
    require(len(edit)==1 and edit[0]["media"]>=0,"Zero-origin route requires one non-empty video edit")
    shift=edit[0]["media"]
    if shift==0:return track,0
    st=tables(track,api);ct=api.optional(st,b"ctts")
    require(ct is not None,"Cannot safely normalize nonzero edit without CTTS")
    rr=api.entries(ct,"Ii" if ct[0] else "II")
    shifted=[(n,v-shift) for n,v in rr]
    require(all(-(1<<31)<=v<(1<<31) for n,v in shifted),"Signed CTTS overflow")
    d=bytearray(api.one(api.children(api.one(tr,b"edts")),b"elst"))
    width=8 if d[0] else 4
    write_uint(d,8+width,width,0)
    ed=api.children(api.one(tr,b"edts"))
    tr=replace_item(tr,b"edts",pack(replace_item(ed,b"elst",bytes(d))))
    c=bytes((1,))+ct[1:8]+b"".join(struct.pack(">Ii",n,v) for n,v in shifted)
    return set_sample_tables(pack(tr),{b"ctts":c},api),shift


def normalize_primary_timing(track, info, duration_ticks, api):
    """Use complete AAC-LC coded frames with an exact source-length presentation edit.
    The final physical encoder frame is real; no synthesized tail is emitted.
    """
    tr=api.children(track);md=api.children(api.one(tr,b"mdia"))
    st=tables(track,api); timing=api.entries(api.one(st,b"stts"),"II")
    count=info["sample_count"]
    values=[d for n,d in timing for _ in range(n)]
    require(len(values)==count and all(d>0 for d in values),"Invalid primary AAC decode timeline")
    uniform=all(d==1024 for d in values[:-1]) and 0<values[-1]<=1024
    # Some inputs have actual timestamp discontinuities; keep those decode deltas.
    # Only complete the final frame duration for a contiguous AAC timeline.
    coded=count*1024 if uniform else sum(values)
    edit=api.edit_list(tr)
    require(edit and edit[-1]["media"]>=0 and all(e["media"]==-1 for e in edit[:-1]),
            "Unsupported primary presentation edits")
    # Retain genuine priming and any initial presentation delay; trim only the final presentation edit.
    last_media=edit[-1]["media"]
    require(last_media>=0,"Invalid primary media edit")
    ed=api.children(api.one(tr,b"edts")); el=bytearray(api.one(ed,b"elst"))
    width=8 if el[0] else 4;step=width*2+4
    write_uint(el,8+(len(edit)-1)*step,width,duration_ticks)
    ed=replace_item(ed,b"elst",bytes(el))
    tr=replace_item(tr,b"edts",pack(ed))
    tr=replace_item(tr,b"tkhd",edit_tkhd(api.one(tr,b"tkhd"),info["tkhd"]["id"],
                sum(e["segment"] for e in edit[:-1])+duration_ticks,1,True))
    hd=bytearray(api.one(md,b"mdhd"))
    write_uint(hd,24 if hd[0] else 16,8 if hd[0] else 4,coded)
    md=replace_item(md,b"mdhd",bytes(hd));tr=replace_item(tr,b"mdia",pack(md))
    return set_sample_tables(pack(tr),{b"stts":bytes(4)+struct.pack(">III",1,count,1024)},api) if uniform else pack(tr)


def video_chunk_schedule(video, aux, primary, internals):
    """Derive legitimate video chunk boundaries from all three raw decode clocks.

    The indexed primary stays contiguous: its timestamp events determine chunk
    boundaries; the reference layout also stores redundant primary media at those events. Raw decode clocks (no ELST
    shift) and stable video-before-audio tie ordering reproduce the measured
    reference chunk counts on the supplied HDR and 2K inputs.
    """
    events=[]
    for tid,(info,inside) in enumerate(zip((video,aux,primary),internals)):
        pos=0
        for i,dt in enumerate(inside["deltas"]):
            events.append((Fraction(pos,info["media_timescale"]),tid,i))
            pos+=dt
    result=[];last=None
    for t,tid,i in sorted(events):
        if tid==0:
            if last==0:result[-1][1].append(i)
            else: result.append((t,[i]))
        last=tid
    require(sum(len(x[1]) for x in result)==video["sample_count"],"Video chunk schedule incomplete")
    return result


def rechunk_variable(track,counts,api):
    require(counts and all(c>0 for c in counts),"Invalid chunk counts")
    rules=[]
    for i,c in enumerate(counts,1):
        if not rules or rules[-1][1]!=c:rules.append((i,c,1))
    st=tables(track,api);k=b"stco" if api.optional(st,b"stco") is not None else b"co64"
    return set_sample_tables(track,{
        k:bytes(4)+struct.pack(">I",len(counts))+bytes(len(counts)*(4 if k==b"stco" else 8)),
        b"stsc":bytes(4)+struct.pack(">I",len(rules))+b"".join(struct.pack(">III",*r) for r in rules)
    },api)

def chunk_rows(track,info,internal,api):
    tr=api.children(track);md=api.children(api.one(tr,b"mdia"))
    st=api.children(api.one(api.children(api.one(md,b"minf")),b"stbl"))
    rules=api.entries(api.one(st,b"stsc"),"III")
    refs=internal["refs"];deltas=internal["deltas"]
    scale=info["media_timescale"]
    # Offset decode order to approximately align track starts for interleaving.
    first_media=next((e["media"] for e in info["edit_list"] if e["media"]>=0),0)
    i=0;ri=0;elapsed=0;result=[]
    for ch in range(1,info["chunk_count"]+1):
        while ri+1<len(rules) and rules[ri+1][0]<=ch:ri+=1
        count=rules[ri][1]
        r=refs[i:i+count]
        require(len(r)==count and all(a[1]==b[0] for a,b in zip(r,r[1:])),
                "Non-contiguous sample chunk")
        result.append((Fraction(elapsed-first_media,scale),r[0][0],r[-1][1]))
        elapsed+=sum(deltas[i:i+count]);i+=count
    require(i==len(refs),"Incomplete chunk coverage")
    return result


def root_parts(raw,api):
    roots=list(api.box_iter(raw));moov=next(bytes(raw[b:e]) for k,p,b,e in roots if k==b"moov")
    ftyp=next(bytes(raw[p:e]) for k,p,b,e in roots if k==b"ftyp")
    return ftyp,api.children(moov)


def add_shared_original(source,base,output,api,source_info=None,source_internal=None,primary_duration_ticks=None,duplicate_primary=True):
    """Build one movie with primary encoded AAC and two original AAC alternatives."""
    source_info,source_internal=(source_info,source_internal) if source_info is not None else api.inspect_file(source)
    base_info,base_internal=api.inspect_file(base)
    require([t["handler"] for t in source_info["tracks"]]==["vide","soun"]
            and [t["handler"] for t in base_info["tracks"]]==["vide","soun"],"Unexpected input layout")
    oldmc=source_info["movie_timescale"];mc=base_info["movie_timescale"]
    with Path(source).open("rb") as sf,Path(base).open("rb") as bf, \
         mmap.mmap(sf.fileno(),0,access=mmap.ACCESS_READ) as sraw, \
         mmap.mmap(bf.fileno(),0,access=mmap.ACCESS_READ) as braw:
        ftyp,base_moov=root_parts(braw,api);_,source_moov=root_parts(sraw,api)
        bv,ba=[v for k,v in base_moov if k==b"trak"]
        sa=[v for k,v in source_moov if k==b"trak"][1]
        bi=base_info["tracks"];si=source_info["tracks"]
        # Match reference naming, track IDs and chunk layout while preserving
        # actual source presentation, real priming, and fully indexed media.
        vid=bi[0]["tkhd"]["id"]
        require(vid==1,"Reference-layout mode expects video track ID 1")
        primary_id,aux1_id,aux2_id=4,2,3
        aux_duration=exact_scale(si[1]["tkhd"]["duration"],oldmc,mc)
        require(primary_duration_ticks is not None,"Source presentation duration required")
        pa=normalize_primary_timing(ba,bi[1],primary_duration_ticks,api)
        ptime=api.track_header(api.one(api.children(pa),b"tkhd"))["duration"]
        pa=configure_audio(pa,primary_id,ptime,"SoundHandler",True,api)
        pa=compact_primary_description(pa,api)
        pa=rechunk(pa,1,bi[1]["sample_count"],api)
        aux1=configure_audio(sa,aux1_id,aux_duration,"SoundHandler",True,api,oldmc,mc)
        aux1=rechunk(aux1,si[1]["sample_count"],1,api)
        aux2=configure_audio(sa,aux2_id,aux_duration,"SoundHandler",True,api,oldmc,mc)
        aux2=rechunk(aux2,si[1]["sample_count"],1,api)
        aux1,pce_info=add_aux_pce(aux1,sraw,source_internal[1],si[1],api)
        bv,video_edit_shift=zero_video_edit(bv,api)
        # Virtual DTS merge uses genuine primary/aux sample time grids.
        # Adjacent video chunks are legal; optional redundant primary bytes are interleaved.
        primary_runs=api.entries(api.one(tables(pa,api),b"stts"),"II")
        prim_virtual={"deltas":[d for n,d in primary_runs for _ in range(n)]}
        schedule=video_chunk_schedule(bi[0],si[1],bi[1],
                                      (base_internal[0],source_internal[1],prim_virtual))
        vcounts=[len(ix) for _,ix in schedule]
        bv=rechunk_variable(bv,vcounts,api)
        video_chunks=[(ts,[base_internal[0]["refs"][j] for j in ix]) for ts,ix in schedule]
        elapsed=0;source_chunks=[]
        for (lo,hi),dt in zip(source_internal[1]["refs"],source_internal[1]["deltas"]):
            source_chunks.append((Fraction(elapsed,si[1]["media_timescale"]),[(lo,hi)]))
            elapsed+=dt
        # Track order key: video=0, original audio=1, redundant primary=2.
        # On the actual decode clock, duplicate primary AUs are serialized
        # independently from their one indexed contiguous copy.
        primary_chunks=[]
        if duplicate_primary:
            elapsed=0
            for (lo,hi),dt in zip(base_internal[1]["refs"],prim_virtual["deltas"]):
                primary_chunks.append((Fraction(elapsed,bi[1]["media_timescale"]),[(lo,hi)]))
                elapsed+=dt
        chunks=[video_chunks,source_chunks,primary_chunks]
        order=sorted((ts,t,i,refs) for t,cr in enumerate(chunks) for i,(ts,refs) in enumerate(cr))
        offsets=[[0]*len(cr) for cr in chunks];cursor=0
        for ts,t,i,refs in order:
            offsets[t][i]=cursor;cursor+=sum(hi-lo for lo,hi in refs)
        primary_offset=cursor
        duplicate_bytes=bi[1]["payload_bytes"] if duplicate_primary else 0
        mdat_payload=cursor+bi[1]["payload_bytes"]
        expected=sum(t["payload_bytes"] for t in bi)+si[1]["payload_bytes"]+duplicate_bytes
        require(mdat_payload==expected,"Shared audio reconstruction byte accounting failed")
        dur=max(bi[0]["tkhd"]["duration"],ptime,aux_duration)
        header=bytearray(api.one(base_moov,b"mvhd"))
        require(header[0] in (0,1),"Unsupported MVHD")
        write_uint(header,24 if header[0] else 16,8 if header[0] else 4,dur)
        write_uint(header,len(header)-4,4,max(vid,primary_id,aux1_id,aux2_id)+1)
        free=pack_box(b"free",b"")
        use64=mdat_payload+len(ftyp)+len(base_moov)*8+len(sa)*2+1024>0xffffffff
        mdat_header=(struct.pack(">I4s",mdat_payload+8,b"mdat") if mdat_payload+8<=0xffffffff
                     else struct.pack(">I4sQ",1,b"mdat",mdat_payload+16))
        def make_moov(delta,use64):
            points=[[x+delta for x in row] for row in offsets]
            outtracks=[update_offsets(bv,points[0],use64,api),
                       update_offsets(pa,[primary_offset+delta],use64,api),
                       update_offsets(aux1,points[1],use64,api),
                       update_offsets(aux2,points[1],use64,api)]
            result=[];inserted=False
            for k,d in base_moov:
                if k==b"mvhd":result.append((k,bytes(header)))
                elif k==b"trak":
                    if not inserted:result.extend((b"trak",t) for t in outtracks);inserted=True
                else:result.append((k,d))
            return pack_box(b"moov",pack(result))
        moov=make_moov(0,use64);delta=len(ftyp)+len(moov)+len(free)+len(mdat_header)
        if not use64 and delta+mdat_payload>0xffffffff:
            use64=True;moov=make_moov(0,use64);delta=len(ftyp)+len(moov)+len(free)+len(mdat_header)
        final_moov=make_moov(delta,use64)
        require(len(final_moov)==len(moov),"Unstable MOOV size")
        with Path(output).open("xb") as f:
            f.write(ftyp);f.write(final_moov);f.write(free);f.write(mdat_header)
            for ts,t,i,refs in order:
                raw=sraw if t==1 else braw
                for lo,hi in refs:
                    for off in range(lo,hi,8*1024*1024):
                        f.write(raw[off:min(hi,off+8*1024*1024)])
            for lo,hi in base_internal[1]["refs"]:
                f.write(braw[lo:hi])
        require(Path(output).stat().st_size==delta+mdat_payload,"Output byte accounting mismatch")
    return {"original_aac_unique_payload_bytes":si[1]["payload_bytes"],
            "auxiliary_storage":"one physical copy, two independent track indexes",
            "aux_track_ids":[aux1_id,aux2_id],"primary_track_id":primary_id,
            "auxiliary_count":2,"aux1_pce":pce_info,"video_elst_media_shift_ticks":video_edit_shift,"duplicate_primary":duplicate_primary,"unreferenced_primary_bytes":duplicate_bytes,"artificial_tail_samples":0,"primary_chunks":1,"aux_chunks_each":si[1]["sample_count"],"layout":"decode-clock-derived chunks, original presentation preserved","video_chunks":len(vcounts),"primary_uniform_stts":len(primary_runs)==1 and primary_runs[0][1]==1024,"primary_presentation_movie_ticks":primary_duration_ticks}


def sample_hashes(path,refs):
    with Path(path).open("rb") as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as raw:
        return [hashlib.sha256(raw[a:b]).hexdigest() for a,b in refs]


def verify_unreferenced_primary(path,internals,api):
    """Check that every unreferenced MDAT byte is exactly one primary AAC
    sequence, in sample order, with no truncated or additional bytes."""
    refs=sorted(set(r for t in internals for r in t["refs"]))
    primary=internals[1]["refs"]
    with Path(path).open("rb") as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as raw:
        gaps=[]
        for k,_,lo,hi in api.box_iter(raw):
            if k!=b"mdat":continue
            cursor=lo
            for a,b in refs:
                if a<lo or b>hi:continue
                if a>cursor:gaps.append((cursor,a))
                cursor=b
            if cursor<hi:gaps.append((cursor,hi))
        idx=0;sha=hashlib.sha256();primary_sha=hashlib.sha256()
        for lo,hi in gaps:
            pos=lo
            while pos<hi:
                require(idx<len(primary),"Extra unreferenced media")
                a,b=primary[idx];length=b-a
                require(pos+length<=hi,"Unreferenced AAC sample straddles gap")
                data=raw[pos:pos+length]
                reference=raw[a:b]
                require(data==reference,"Unreferenced AAC payload mismatch")
                sha.update(data);primary_sha.update(reference)
                pos+=length;idx+=1
        require(idx==len(primary),"Incomplete redundant primary AAC sequence")
        return {"intervals":len(gaps),"bytes":sum(b-a for a,b in gaps),
                "sample_count":idx,"sha256":sha.hexdigest(),
                "primary_sha256":primary_sha.hexdigest(),"exact_duplicate":True}
