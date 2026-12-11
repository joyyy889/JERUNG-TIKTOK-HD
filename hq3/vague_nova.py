"""Experimental Vague Nova-inspired MP4 audio sharing. No video re-encoding."""
import json, struct, subprocess, tempfile, sys
from pathlib import Path
from fractions import Fraction

U = lambda n: struct.pack('>I', n)
def boxes(data):
    p = 0
    while p < len(data):
        if len(data)-p < 8: raise ValueError('Truncated MP4 box')
        n, t = struct.unpack_from('>I4s', data, p)
        if n < 8 or p+n > len(data): raise ValueError('Unsupported box size')
        yield t, data[p+8:p+n]
        p += n

def box(t, data): return U(len(data)+8)+t+data
def pack(items): return b''.join(box(t,d) for t,d in items)
def get(data,t): return dict(boxes(data))[t]
def replace(data,t,v): return pack((k,v if k==t else d) for k,d in boxes(data))
def nums(data,fmt): return list(struct.iter_unpack('>'+fmt,data))
def full(rows,fmt): return b'\0'*4+U(len(rows))+b''.join(struct.pack('>'+fmt,*r) for r in rows)
def run(*args): return subprocess.check_output(args, stderr=subprocess.PIPE)
def probe(file, *args): return json.loads(run('ffprobe','-v','error',*args,'-of','json',str(file)))
def video(file):
    s=probe(file,'-select_streams','v:0','-show_streams','-show_data_hash','sha256')['streams'][0]
    p=probe(file,'-select_streams','v:0','-show_packets','-show_data_hash','sha256','-show_entries','packet=pts,dts,duration,data_hash,flags')['packets']
    tb=Fraction(s['time_base'])
    return s, [(tuple(Fraction(int(x[k]))*tb for k in ('pts','dts','duration')), x['data_hash'], x['flags']) for x in p]

def track_info(t, raw):
    md=get(t,b'mdia'); mi=get(md,b'minf'); st=get(mi,b'stbl'); d=dict(boxes(st))
    if b'stco' not in d or b'co64' in d: raise ValueError('Only 32-bit offsets supported')
    sizes=d[b'stsz']; fixed,n=struct.unpack_from('>II',sizes,4)
    sizes=[fixed]*n if fixed else [x[0] for x in nums(sizes[12:],'I')]
    if len(sizes)!=n: raise ValueError('Invalid sample count')
    offsets=[x[0] for x in nums(d[b'stco'][8:],'I')]; rules=nums(d[b'stsc'][8:],'III'); ri=0; i=0; chunks=[]
    for j,o in enumerate(offsets,1):
        while ri+1<len(rules) and rules[ri+1][0]<=j: ri+=1
        _,count,desc=rules[ri]
        if desc!=1 or i+count>n: raise ValueError('Unsupported sample description')
        samples=[]
        for z in sizes[i:i+count]:
            if o+z>len(raw): raise ValueError('Sample out of bounds')
            samples.append((o,raw[o:o+z])); o+=z
        chunks.append(samples); i+=count
    if i!=n: raise ValueError('Unmapped samples')
    return chunks

def update(t, offsets, counts, split=None, new_id=None):
    md=get(t,b'mdia'); mi=get(md,b'minf'); st=get(mi,b'stbl'); rules=[]
    for i,n in enumerate(counts,1):
        desc=2 if split is not None and i>=split else 1
        if not rules or rules[-1][1:]!=(n,desc): rules.append((i,n,desc))
    st=replace(st,b'stco',full([(o,) for o in offsets],'I'))
    st=replace(st,b'stsc',full(rules,'III'))
    if split is not None:
        sd=get(st,b'stsd'); entries=list(boxes(sd[8:]))
        if len(entries)!=1 or entries[0][0]!=b'mp4a': raise ValueError('Expected one AAC description')
        # Reference's experimental AAC-LC 48 kHz PCE description.
        # Used only near the padded tail; full decode is mandatory.
        typ, entry=entries[0]
        second=bytes.fromhex('000000000000000100000000000000000002001000000000bb8000000000003965736473000000000380808028000200048080801a40150000000003f49c0003a9c20580808008118004c0400020000680808001020000001462747274000000000003f49c0003a9c2')
        st=replace(st,b'stsd',sd[:4]+U(2)+pack(entries+[(typ,second)]))
    t=replace(t,b'mdia',replace(md,b'minf',replace(mi,b'stbl',st)))
    if new_id is not None:
        h=get(t,b'tkhd'); at=20 if h[0]==1 else 12
        t=replace(t,b'tkhd',h[:at]+U(new_id)+h[at+4:])
    return t

def rebuild(base, output):
    raw=base.read_bytes(); ft=get(raw,b'ftyp'); moov=get(raw,b'moov'); children=list(boxes(moov)); tracks=[v for t,v in children if t==b'trak']
    if len(tracks)!=3: raise ValueError('Expected video and two audio tracks')
    chunks=[track_info(t,raw) for t in tracks]
    # Existing remux interleaves video and generated audio. Keep video grouping,
    # make each generated audio sample a chunk and original audio one chunk.
    chunks[1]=[[s for c in chunks[1] for s in c]]
    chunks[2]=[[s] for c in chunks[2] for s in c]
    order=sorted([(c[0][0],i,j,c) for i in (0,2) for j,c in enumerate(chunks[i])])+[(0,1,0,chunks[1][0])]
    offsets=[[0]*len(c) for c in chunks]; payload=bytearray()
    for _,i,j,c in order:
        offsets[i][j]=len(payload)
        for _,sample in c: payload.extend(sample)
    counts=[[len(c) for c in track] for track in chunks]
    split=max(2,len(chunks[2])-7)
    def make(delta):
        off=[[o+delta for o in track] for track in offsets]
        result=[update(tracks[0],off[0],counts[0],new_id=1),update(tracks[1],off[1],counts[1],new_id=4),update(tracks[2],off[2],counts[2],split=split,new_id=2),update(tracks[2],off[2],counts[2],new_id=3)]
        header=get(moov,b'mvhd'); header=header[:-4]+U(5)
        return pack([(b'mvhd',header)]+[(b'trak',t) for t in result]+[(k,d) for k,d in children if k not in (b'mvhd',b'trak')])
    free=box(b'free',b''); prefix=box(b'ftyp',ft); m=make(0); m=make(len(prefix)+len(m)+8+len(free)+8)
    output.write_bytes(prefix+box(b'moov',m)+free+box(b'mdat',payload))
    return {'videoChunks':len(chunks[0]),'originalAudioChunks':1,'sharedAudioChunks':len(chunks[2]),'descriptionSwitchSample':split}

def evidence(file, stream, packet_count, chunks):
    meta=probe(file,'-show_format')['format']
    return {'size':file.stat().st_size,'movieDuration':float(meta['duration']),
            'tracks':[{'type':'vide','codedDimensions':[stream['width'],stream['height']],
                       'codec':stream.get('codec_tag_string',stream['codec_name']),
                       'fps':stream['avg_frame_rate'],'samples':packet_count,
                       'timescale':Fraction(stream['time_base']).denominator,'chunks':chunks}]}

def source_chunks(file):
    try:
        movie=get(file.read_bytes(),b'moov')
        for kind, track in boxes(movie):
            if kind!=b'trak': continue
            media=get(track,b'mdia')
            if get(media,b'hdlr')[8:12]!=b'vide': continue
            table=dict(boxes(get(get(media,b'minf'),b'stbl')))
            return struct.unpack_from('>I',table.get(b'stco',table.get(b'co64')),4)[0]
    except (ValueError, KeyError, TypeError, struct.error):
        return None

def process(source,output):
    source=Path(source);output=Path(output)
    if source.resolve()==output.resolve() or output.exists(): raise ValueError('Use a new output path')
    before, packets=video(source); meta=probe(source,'-show_streams')['streams']; aud=[s for s in meta if s['codec_type']=='audio']
    if len(meta)!=2 or len(aud)!=1 or aud[0]['codec_name']!='aac' or aud[0]['channels']!=2 or before['codec_name'] not in ('h264','hevc'): raise ValueError('Requires one H.264/HEVC video and one stereo AAC track')
    tb=Fraction(before['time_base'])
    if tb.numerator!=1: raise ValueError('Unsupported video clock')
    target=Fraction(before['duration_ts'])*tb+Fraction(401,1000)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp)/'base.mp4'
            run('ffmpeg','-v','error','-i',str(source),'-filter_complex',f'[0:a:0]aresample=48000,apad,atrim=duration={float(target):.9f}[a]','-map','0:v:0','-map','0:a:0','-map','[a]','-c:v','copy','-c:a:0','copy','-c:a:1','aac','-b:a:1','320k','-ar:a:1','48000','-video_track_timescale',str(tb.denominator),'-movflags','+faststart',str(base))
            report=rebuild(base,output)
        after, result=video(output)
        if packets!=result or before.get('extradata_hash')!=after.get('extradata_hash'): raise ValueError('Video packet/timing/configuration mismatch')
        s=probe(output,'-show_streams')['streams']
        if len(s)!=4 or [a.get('sample_rate') for a in s[2:]]!=['48000','48000']: raise ValueError('Audio layout mismatch')
        a=probe(output,'-select_streams','a:1','-show_packets','-show_data_hash','sha256','-show_entries','packet=pos,size,data_hash,pts,dts,duration')['packets']; b=probe(output,'-select_streams','a:2','-show_packets','-show_data_hash','sha256','-show_entries','packet=pos,size,data_hash,pts,dts,duration')['packets']
        if [{k:v for k,v in x.items() if k!='side_data_list'} for x in a]!=[{k:v for k,v in x.items() if k!='side_data_list'} for x in b]: raise ValueError('Shared audio references mismatch')
        run('ffmpeg','-v','error','-xerror','-i',str(output),'-map','0:v:0','-map','0:a','-f','null','-')
        return {'status':'PASS','playback':{'status':'DECODED','decoder':'FFmpeg'},'structuralValidation':'PASS','original':evidence(source,before,len(packets),source_chunks(source)),'output':evidence(output,after,len(result),report['videoChunks']),'videoPackets':len(result),'videoPreserved':True,'sharedAudio':True,'audioTracks':3,'limitations':['Reference PCE sample description is experimental; decoder acceptance is not playback guarantee','Original AAC packet count preserved; no synthetic extra packet','TikTok upload untested'],**report}
    except Exception:
        output.unlink(missing_ok=True); raise

if __name__=='__main__':
    try: print(json.dumps(process(*sys.argv[1:])))
    except subprocess.CalledProcessError as e: sys.exit(e.stderr.decode(errors='replace'))
