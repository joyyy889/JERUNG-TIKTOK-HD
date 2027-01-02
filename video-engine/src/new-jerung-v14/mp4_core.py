#!/usr/bin/env python3
"""NEW JERUNG 1.3 — standalone, standards-oriented post-conversion MP4 engine.

HEVC is stream-copied; the primary stereo AAC-LC track is encoded with its actual
priming/edit list. Two original AAC alternate tracks share the same stored samples. An independent ISO BMFF sample-table parser and FFmpeg
verify the result before the output is published. No production integration.
"""
from __future__ import annotations
import argparse
from collections import Counter
from fractions import Fraction
import hashlib
import json
import math
import mmap
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import time

import numpy as np
from shared_audio import add_shared_original, sample_hashes, verify_unreferenced_primary
from video_normalization import inspect_normalized

VERSION = "1.3.2"
FFMPEG = os.environ.get("FFMPEG_PATH", "ffmpeg")
FFPROBE = os.environ.get("FFPROBE_PATH", "ffprobe")
TIMEOUT = int(os.environ.get("NEW_JERUNG_TIMEOUT_SECONDS", "900"))
MAX_CLOCK = 2_147_483_647
AUDIO_RATE = 44_100
AUDIO_BITRATE = 128_000


def require(ok, message):
    if not ok:
        raise ValueError(message)


def run(args):
    try:
        answer = subprocess.run(args, check=True, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, timeout=TIMEOUT)
    except subprocess.CalledProcessError as e:
        raise RuntimeError(f"{Path(args[0]).name} failed ({e.returncode}): "
                           + e.stderr.decode(errors="replace")[-4000:]) from e
    return answer.stdout


def h(data): return hashlib.sha256(data).hexdigest()
def u32(d, p=0): return struct.unpack_from(">I", d, p)[0]
def u64(d, p=0): return struct.unpack_from(">Q", d, p)[0]
def rows(d, fmt): return list(struct.iter_unpack(">" + fmt, d))


def box_iter(buf, start=0, end=None):
    """Yield (type, start, data_start, end), accepting large-size boxes."""
    end = len(buf) if end is None else end
    p = start
    while p < end:
        require(end - p >= 8, "Truncated box header")
        size, name = struct.unpack_from(">I4s", buf, p)
        header = 8
        if size == 1:
            require(end - p >= 16, "Truncated extended box")
            size, header = u64(buf, p + 8), 16
        elif size == 0:
            size = end - p
        require(size >= header and p + size <= end, f"Invalid {name!r} box length")
        yield name, p, p + header, p + size
        p += size
    require(p == end, "Box boundary mismatch")


def children(buf, start=0, end=None):
    return [(k, bytes(buf[b:e])) for k, _, b, e in box_iter(buf, start, end)]


def one(items, key):
    values = [v for k, v in items if k == key]
    require(len(values) == 1, f"Expected exactly one {key!r} box")
    return values[0]


def optional(items, key):
    values = [v for k, v in items if k == key]
    require(len(values) <= 1, f"Duplicate {key!r} box")
    return values[0] if values else None


def summaries(items):
    return [{"name": k.decode("latin1"), "payload_bytes": len(v), "sha256": h(v)}
            for k, v in items]


def clock_header(d):
    require(len(d) >= 20 and d[0] in (0, 1), "Unsupported clock header")
    scale, dur = (u32(d, 12), u32(d, 16)) if d[0] == 0 else (u32(d, 20), u64(d, 24))
    require(scale > 0, "Zero media/movie clock")
    return scale, dur


def track_header(d):
    require(d[0] in (0, 1), "Unsupported tkhd version")
    shift = 12 if d[0] == 1 else 0
    return {"id": u32(d, 20 if shift else 12),
            "duration": u64(d, 28) if shift else u32(d, 20),
            "flags": int.from_bytes(d[1:4], "big"),
            "alternate_group": struct.unpack_from(">h", d, 34 + shift)[0],
            "matrix_hex": d[40 + shift:76 + shift].hex(),
            "display_width_fixed": u32(d, 76 + shift),
            "display_height_fixed": u32(d, 80 + shift)}


def edit_list(track):
    edts = optional(track, b"edts")
    if edts is None:
        return []
    d = one(children(edts), b"elst")
    require(d[0] in (0, 1), "Unsupported elst version")
    r = rows(d[8:], "Ii" + "hh" if d[0] == 0 else "Qqhh")
    require(len(r) == u32(d, 4), "Invalid edit-list count")
    require(all(x[1] >= -1 and (x[2], x[3]) == (1, 0) for x in r),
            "Only normal-speed, non-dwell edit lists are supported")
    return [{"segment": a, "media": b, "rate_integer": c, "rate_fraction": d}
            for a, b, c, d in r]


def entries(d, fmt):
    require(len(d) >= 8, "Truncated sample table")
    result = rows(d[8:], fmt)
    require(len(result) == u32(d, 4), "Incorrect declared table count")
    return result


def descriptor_list(data):
    p = 0
    result = []
    while p < len(data):
        tag = data[p]; p += 1
        size = 0
        for _ in range(4):
            require(p < len(data), "Truncated MPEG-4 descriptor")
            v = data[p]; p += 1
            size = (size << 7) | (v & 127)
            if not v & 128: break
        else:
            raise ValueError("Invalid MPEG-4 descriptor length")
        require(p+size <= len(data), "Descriptor out of bounds")
        result.append((tag, data[p:p+size]))
        p += size
    return result


def esds_fields(data):
    result = {"sha256": h(data)}
    # ES descriptor and DecoderConfigDescriptor, not opaque marker scanning.
    for tag, es in descriptor_list(data[4:]):
        if tag != 3: continue
        require(len(es) >= 3, "Truncated ES descriptor")
        f,pos = es[2],3
        if f & 128: pos += 2
        if f & 64:
            require(pos < len(es), "Truncated URL descriptor")
            pos += 1 + es[pos]
        if f & 32: pos += 2
        require(pos <= len(es), "ES descriptor fields out of bounds")
        for t, d in descriptor_list(es[pos:]):
            if t != 4: continue
            require(len(d) >= 13, "Truncated decoder configuration")
            result.update(object_type_indication=d[0], stream_type=d[1] >> 2,
                          buffer_size=int.from_bytes(d[2:5],"big"),
                          max_bitrate=u32(d,5), avg_bitrate=u32(d,9))
            for tag2, asc in descriptor_list(d[13:]):
                if tag2 == 5:
                    result["asc_hex"] = asc.hex()
                    if len(asc) >= 2:
                        result["audio_object_type"] = asc[0] >> 3
                        result["sampling_frequency_index"] = ((asc[0]&7)<<1)|(asc[1]>>7)
                        result["channel_configuration"] = (asc[1]>>3)&15
    return result


def hvcc_info(data):
    require(len(data) >= 23 and data[0] == 1, "Invalid hvcC")
    length_size = (data[21] & 3) + 1
    p = 23
    arrays = []
    normalized = bytearray(data)
    for _ in range(data[22]):
        require(p+3 <= len(data), "Truncated hvcC array")
        head = data[p]
        normalized[p] &= 127  # array_completeness may change when hvc1 becomes hev1
        complete, typ = head >> 7, head & 63
        count = struct.unpack_from(">H",data,p+1)[0]; p += 3
        digests = []
        for j in range(count):
            require(p+2 <= len(data), "Truncated hvcC NAL length")
            length = struct.unpack_from(">H",data,p)[0]; p+=2
            require(length>0 and p+length<=len(data), "Invalid hvcC NAL")
            digests.append(h(data[p:p+length])); p+=length
        arrays.append({"nal_type":typ,"complete":bool(complete),"count":count,"hashes":digests})
    require(p == len(data), "Trailing hvcC bytes")
    return {"sha256": h(data), "normalized_sha256": h(normalized),
            "nal_length_size": length_size, "arrays": arrays}


def sample_description(d, handler):
    desc = children(d, 8)
    require(len(desc) == u32(d,4) and len(desc)>0, "Invalid stsd count")
    result = []
    for k, payload in desc:
        require(len(payload) >= 8 and struct.unpack_from(">H",payload,6)[0] == 1,
                "Only self-contained data reference 1 is supported")
        header = 78 if handler == "vide" else 28 if handler == "soun" else None
        require(header is not None and len(payload) >= header, "Unsupported sample entry")
        if handler == "soun":
            require(struct.unpack_from(">H",payload,8)[0] == 0, "Unsupported QuickTime audio entry version")
        nested = children(payload, header)
        item = {"codec":k.decode("latin1"), "sha256":h(payload),"children":summaries(nested)}
        for name,value in nested:
            if name == b"hvcC": item["hvcc"] = hvcc_info(value)
            elif name == b"btrt":
                require(len(value)==12, "Invalid bitrate box")
                item["btrt"] = dict(zip(("buffer_size","max_bitrate","avg_bitrate"),struct.unpack(">III",value)))
            elif name == b"esds": item["esds"] = esds_fields(value)
        result.append(item)
    return result


def check_dref(minf):
    dinf=children(one(minf,b"dinf"))
    dref=one(dinf,b"dref")
    refs=children(dref,8)
    require(len(refs)==u32(dref,4) and len(refs)==1, "Expected one data reference")
    k,d=refs[0]
    require(k == b"url " and len(d)>=4 and int.from_bytes(d[1:4],"big")&1,
            "External media references unsupported")


def sample_groups(st, sample_count):
    definitions={}
    reports=[]
    for name,data in st:
        if name!=b"sgpd": continue
        require(len(data)>=12 and data[0] in (0,1,2),"Unsupported SGPD version")
        version=data[0]; typ=data[4:8].decode("latin1"); pos=8
        require(typ not in definitions,"Multiple SGPD definitions for one grouping type")
        default_len=None;default_index=0
        if version>=1:
            default_len=u32(data,pos);pos+=4
        if version>=2:
            default_index=u32(data,pos);pos+=4
        count=u32(data,pos);pos+=4
        values=[]
        if version==0 and typ not in ("roll","prol"):
            # Keep generic opaque group summaries; semantic support is limited
            # to the recovery group types encountered in the verified samples.
            definitions[typ]=count
            reports.append({"type":typ,"version":version,"description_count":count,"sha256":h(data)})
            continue
        for _ in range(count):
            if version==0:length=2
            elif default_len:length=default_len
            else:length=u32(data,pos);pos+=4
            require(length>0 and pos+length<=len(data),"Invalid SGPD entry")
            value=data[pos:pos+length];pos+=length
            if typ in ("roll","prol"):
                require(length==2,"Invalid recovery sample-group entry")
                values.append({"roll_distance":struct.unpack(">h",value)[0]})
            else:values.append({"sha256":h(value)})
        require(pos==len(data),"Trailing SGPD bytes")
        require(default_index<=count,"Invalid default sample-group index")
        definitions[typ]=count
        reports.append({"type":typ,"version":version,"description_count":count,
                        "default_length":default_len,"default_index":default_index,"entries":values})
    mappings=[]
    for name,data in st:
        if name!=b"sbgp":continue
        require(len(data)>=12 and data[0] in (0,1),"Unsupported SBGP version")
        typ=data[4:8].decode("latin1");p=12 if data[0] else 8
        count=u32(data,p);r=rows(data[p+4:],"II")
        require(len(r)==count and sum(n for n,i in r)<=sample_count,"Invalid SBGP sample coverage")
        require(all(n>0 and i<=definitions.get(typ,0) for n,i in r),"Invalid SBGP group index")
        mappings.append({"type":typ,"entries":[{"samples":n,"group_index":i} for n,i in r]})
    return {"descriptions":reports,"mappings":mappings}


def read_track(track_data, movie_clock, mdats, raw):
    tr=children(track_data); tk=track_header(one(tr,b"tkhd"))
    md=children(one(tr,b"mdia")); scale,duration=clock_header(one(md,b"mdhd"))
    handler=one(md,b"hdlr")[8:12].decode("latin1")
    require(handler in ("vide","soun"), "Only video and audio tracks supported")
    minf=children(one(md,b"minf")); check_dref(minf)
    st=children(one(minf,b"stbl"))
    desc=sample_description(one(st,b"stsd"),handler)
    sz=one(st,b"stsz"); fixed,count=u32(sz,4),u32(sz,8)
    require(0<count<=5_000_000, "Unsupported sample count")
    sizes=[fixed]*count if fixed else [x[0] for x in rows(sz[12:],"I")]
    require(len(sizes)==count and all(s>0 for s in sizes),"Inconsistent/empty sample sizes")
    stts=entries(one(st,b"stts"),"II")
    require(sum(n for n,d in stts)==count and all(n>0 and d>0 for n,d in stts),"Invalid STTS")
    deltas=[d for n,d in stts for _ in range(n)]
    ctts_box=optional(st,b"ctts")
    if ctts_box is not None:
        require(ctts_box[0] in (0,1),"Unsupported CTTS version")
        ctts=entries(ctts_box,"Ii" if ctts_box[0] else "II")
        require(sum(n for n,d in ctts)==count and all(n>0 for n,d in ctts),"Invalid CTTS")
        compositions=[v for n,v in ctts for _ in range(n)]
    else:
        ctts=[]; compositions=[0]*count
    # MDHD may include a positive composition lead even where STTS is shorter.
    decode_end=sum(deltas); cur=0; max_comp=0
    for d,c in zip(deltas,compositions):
        max_comp=max(max_comp,cur+c+d); cur+=d
    require(duration>=decode_end,"MDHD shorter than decode timeline")
    if handler=="soun": require(duration==decode_end,"Audio MDHD/STTS mismatch")
    # Video B-picture composition bounds can exceed the declared media duration;
    # validate the actual edit interval against both decode and composition extents.
    stco=optional(st,b"stco");co64=optional(st,b"co64")
    require((stco is None)!=(co64 is None),"Expected one chunk offset table")
    offsets=[r[0] for r in entries(stco if stco is not None else co64,"I" if stco is not None else "Q")]
    stsc=entries(one(st,b"stsc"),"III")
    require(stsc and stsc[0][0]==1 and all(1<=x[0]<=len(offsets) and x[1]>0 and 1<=x[2]<=len(desc) for x in stsc)
            and all(a[0]<b[0] for a,b in zip(stsc,stsc[1:])),"Invalid STSC")
    ri=0;i=0;refs=[];descs=[]
    for ch,off in enumerate(offsets,1):
        while ri+1<len(stsc) and stsc[ri+1][0]<=ch:ri+=1
        _,num,di=stsc[ri]
        require(i+num<=count,"Chunk contains too many samples")
        for size in sizes[i:i+num]:
            require(any(a<=off and off+size<=b for a,b in mdats),"Sample outside MDAT")
            refs.append((off,off+size));descs.append(di);off+=size
        i+=num
    require(i==count,"Chunk table does not cover all samples")
    sync_box=optional(st,b"stss")
    sync=[x[0] for x in entries(sync_box,"I")] if sync_box is not None else []
    require(sync==sorted(set(sync)) and all(1<=v<=count for v in sync),"Invalid STSS")
    sdtp=optional(st,b"sdtp")
    if sdtp is not None:require(len(sdtp)-4==count,"STDP dependency count mismatch")
    edits=edit_list(tr)
    if edits:
        require(abs(sum(e["segment"] for e in edits)-tk["duration"])<=1,"Track duration/edit list mismatch")
        for e in edits:
            if e["media"]>=0:
                allowed=Fraction(e["segment"]*scale,movie_clock)
                require(e["media"]<=max(duration,max_comp) and e["media"]+allowed<=max(duration,max_comp)+max(deltas)+1,
                        "Edit extends beyond available media")
    nal_counts=Counter(); irap=[]
    if handler=="vide":
        for ix,((lo,hi),di) in enumerate(zip(refs,descs),1):
            hv=desc[di-1].get("hvcc");require(hv is not None,"Expected HEVC description")
            length_size=hv["nal_length_size"]; p=lo; has_irap=False
            while p<hi:
                require(p+length_size<=hi,"Truncated NAL length")
                length=int.from_bytes(raw[p:p+length_size],"big");p+=length_size
                require(length>=2 and p+length<=hi,"Invalid HEVC NAL size")
                typ=(raw[p]>>1)&63;nal_counts[typ]+=1
                has_irap |= 16<=typ<=23;p+=length
            if has_irap:irap.append(ix)
        if sync_box is not None:
            require(sync==irap,"HEVC random-access samples differ from STSS")
    report={"handler":handler,"tkhd":tk,"media_timescale":scale,
            "media_duration_ticks":duration,"decode_duration_ticks":decode_end,
            "composition_end_ticks":max_comp,"sample_count":count,"payload_bytes":sum(sizes),
            "sample_description_count":len(desc),"sample_descriptions":desc,
            "stts_runs":len(stts),"ctts_runs":len(ctts),"stsc_runs":len(stsc),
            "chunk_count":len(offsets),"chunk_offset_type":"stco" if stco is not None else "co64",
            "sync_sample_count":len(sync),"sync_samples":sync,"edit_list":edits,
            "sample_groups":sample_groups(st,count),
            "nal_counts":dict(sorted(nal_counts.items())),"irap_count":len(irap),
            "table_boxes":summaries(st),"track_boxes":summaries(tr),
            "media_boxes":summaries(md),"media_info_boxes":summaries(minf)}
    internal={"refs":refs,"sizes":sizes,"deltas":deltas,"compositions":compositions}
    return report,internal


def inspect_file(path):
    """Read-only independent structural inspection; no external metadata claims."""
    path=Path(path)
    with path.open("rb") as f, mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as raw:
        roots=list(box_iter(raw))
        top=[{"name":k.decode("latin1"),"offset":p,"size":e-p} for k,p,b,e in roots]
        require(not any(k in (b"moof",b"mfra") for k,_,_,_ in roots),"Fragmented MP4 unsupported")
        moovs=[bytes(raw[b:e]) for k,_,b,e in roots if k==b"moov"]
        ftyps=[bytes(raw[b:e]) for k,_,b,e in roots if k==b"ftyp"]
        require(len(moovs)==len(ftyps)==1,"Expected one MOOV and FTYP")
        mdats=[(b,e) for k,_,b,e in roots if k==b"mdat"]
        require(mdats,"No media data")
        ch=children(moovs[0]); mclock,mdur=clock_header(one(ch,b"mvhd"))
        require(not any(k==b"mvex" for k,v in ch),"Fragmented movie unsupported")
        tracks=[];internal=[]
        for k,t in ch:
            if k==b"trak":
                report,intern=read_track(t,mclock,mdats,raw)
                tracks.append(report);internal.append(intern)
        require(len(tracks)>0 and len({t["tkhd"]["id"] for t in tracks})==len(tracks),"Invalid track IDs")
        require(mdur+1>=max(t["tkhd"]["duration"] for t in tracks),"Movie duration shorter than track duration")
        refs=sorted(set(r for t in internal for r in t["refs"]))
        require(all(a[1]<=b[0] for a,b in zip(refs,refs[1:])),"Partially overlapping sample regions")
        referenced=sum(b-a for a,b in refs); mdat_bytes=sum(b-a for a,b in mdats)
        ft=ftyps[0]
        require(len(ft)>=8 and (len(ft)-8)%4==0,"Invalid FTYP")
        result={"file":path.name,"bytes":len(raw),"sha256":h(raw),
                "ftyp":{"major":ft[:4].decode("latin1"),"minor":u32(ft,4),
                        "compatible":[ft[j:j+4].decode("latin1") for j in range(8,len(ft),4)]},
                "top_boxes":top,"movie_timescale":mclock,"movie_duration_ticks":mdur,
                "movie_duration_seconds":mdur/mclock,"movie_boxes":summaries(ch),
                "mdat_count":len(mdats),"mdat_payload_bytes":mdat_bytes,
                "unique_referenced_bytes":referenced,
                "unreferenced_mdat_bytes":mdat_bytes-referenced,"tracks":tracks}
        return result,internal


def probe(path):
    return json.loads(run([FFPROBE,"-v","error","-show_streams","-show_format","-show_data_hash","sha256","-of","json",str(path)]))


def packets(path, selector, stream):
    p=json.loads(run([FFPROBE,"-v","error","-select_streams",selector,"-show_packets","-show_data_hash","sha256",
                     "-show_entries","packet=pts,dts,duration,data_hash,flags","-of","json",str(path)]))["packets"]
    tb=Fraction(stream["time_base"])
    return [(tuple(Fraction(int(x[k]))*tb for k in ("pts","dts","duration")),x["data_hash"],x["flags"]) for x in p]


def video_clock(source, minimum=10_000):
    """Independent, explicit doubling policy; threshold is not a verified proprietary formula."""
    require(0<source<=MAX_CLOCK and 0<minimum<=MAX_CLOCK,"Invalid clock")
    out=source
    while out<minimum:
        out*=2
        require(out<=MAX_CLOCK,"Clock overflow")
    return out


def movie_clock(info, streams):
    """Prefer 1000; retain exact source edit durations and presentation starts."""
    terms=[1000]
    source=info["movie_timescale"]
    for track in info["tracks"]:
        terms.append(Fraction(track["tkhd"]["duration"],source).denominator)
        terms.extend(Fraction(e["segment"],source).denominator for e in track["edit_list"])
    for stream in streams:
        start=Fraction(int(stream.get("start_pts",0)))*Fraction(stream["time_base"])
        terms.append(start.denominator)
    out=math.lcm(*terms);require(out<=MAX_CLOCK,"Exact movie clock exceeds range")
    return out


def frames(path):
    data=run([FFMPEG,"-v","error","-xerror","-i",str(path),"-map","0:v:0",
              "-fps_mode","passthrough","-f","framemd5","-"])
    return [ln.rsplit(b",",1)[-1].strip().decode() for ln in data.splitlines() if ln and not ln.startswith(b"#")]


def audio_pcm(path,sr=8000,selector="a:0"):
    data=run([FFMPEG,"-v","error","-xerror","-i",str(path),"-map","0:"+selector,"-ac","1","-ar",str(sr),
              "-f","f32le","-"])
    return np.frombuffer(data,dtype="<f4").astype(np.float64)


def native_audio_hash(path,selector):
    data=run([FFMPEG,"-v","error","-xerror","-i",str(path),"-map","0:"+selector,
              "-f","f32le","-"])
    return {"bytes":len(data),"sha256":h(data)}


def audio_alignment(a,b,sr=8000):
    n=min(len(a),len(b))
    require(n>0,"No decoded audio")
    # Select the highest-energy eight-second window, keeping source/target aligned.
    win=min(n,sr*8); candidates=list(range(0,max(1,n-win+1),max(1,sr*2)))+[n-win]
    start=max(candidates,key=lambda i:float(np.mean(a[i:i+win]**2)))
    x=a[start:start+win].copy();y=b[start:start+win].copy()
    rms0=float(np.sqrt(np.mean(x*x)));rms1=float(np.sqrt(np.mean(y*y)))
    x-=x.mean();y-=y.mean()
    if np.linalg.norm(x)<1e-8:
        require(rms1<max(1e-4,rms0*2),"Silent input became audible")
        return {"correlation":None,"lag_ms":None,"silent_analysis_window":True,
                "source_rms":rms0,"output_rms":rms1}
    require(np.linalg.norm(y)>1e-8,"Non-silent audio became silent")
    fftlen=1<<(2*win-1).bit_length()
    corr=np.fft.irfft(np.fft.rfft(y,fftlen)*np.conj(np.fft.rfft(x,fftlen)),fftlen)
    maxlag=min(sr//10,win//4)
    lags=np.arange(-maxlag,maxlag+1)
    lag=int(lags[np.argmax(corr[lags%fftlen])])
    if lag>=0:xx=x[:win-lag]; yy=y[lag:]
    else:xx=x[-lag:];yy=y[:win+lag]
    value=float(np.dot(xx,yy)/(np.linalg.norm(xx)*np.linalg.norm(yy)))
    return {"correlation":value,"lag_ms":lag/sr*1000,"silent_analysis_window":False,
            "window_start_seconds":start/sr,"window_seconds":win/sr,
            "source_rms":rms0,"output_rms":rms1}


def seconds(stream,key):
    return Fraction(int(stream[key]))*Fraction(stream["time_base"])


def video_fields(s):
    keys=("codec_name","profile","width","height","pix_fmt","sample_aspect_ratio",
          "avg_frame_rate","r_frame_rate","has_b_frames","color_range","color_space",
          "color_transfer","color_primaries","chroma_location","side_data_list")
    return {k:s.get(k) for k in keys}


def edit_semantics(track,mc):
    sc=track["media_timescale"]
    return [(Fraction(e["segment"],mc), Fraction(e["media"],sc) if e["media"]>=0 else -1,
             e["rate_integer"],e["rate_fraction"]) for e in track["edit_list"]]


def ffmpeg_version():
    return run([FFMPEG,"-version"]).decode().splitlines()[0]


