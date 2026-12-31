"""Experimental Vague Nova-inspired MP4 audio sharing. No video re-encoding."""
import json, struct, subprocess, tempfile, sys, math
from pathlib import Path
from fractions import Fraction

U = lambda n: struct.pack('>I', n)
def boxes(data):
    p = 0
    while p < len(data):
        if len(data)-p < 8: raise ValueError('Truncated MP4 box')
        n, t = struct.unpack_from('>I4s', data, p)
        header=8
        if n==1:
            if len(data)-p<16: raise ValueError('Truncated extended box')
            n=struct.unpack_from('>Q',data,p+8)[0]; header=16
        if n < header or p+n > len(data): raise ValueError('Unsupported box size')
        yield t, data[p+header:p+n]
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
    if (b'stco' in d)==(b'co64' in d): raise ValueError('Expected one chunk offset table')
    sizes=d[b'stsz']; fixed,n=struct.unpack_from('>II',sizes,4)
    sizes=[fixed]*n if fixed else [x[0] for x in nums(sizes[12:],'I')]
    if len(sizes)!=n: raise ValueError('Invalid sample count')
    offsets=[x[0] for x in nums(d.get(b'stco',d.get(b'co64'))[8:],'I' if b'stco' in d else 'Q')]; rules=nums(d[b'stsc'][8:],'III'); ri=0; i=0; chunks=[]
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
        h=h[:1]+(int.from_bytes(h[1:4],'big')|3).to_bytes(3,'big')+h[4:]
        t=replace(t,b'tkhd',h[:at]+U(new_id)+h[at+4:])
    return t

def table_of(t):
    return get(get(get(t,b'mdia'),b'minf'),b'stbl')

def with_table(t, st):
    md=get(t,b'mdia'); mi=get(md,b'minf')
    return replace(t,b'mdia',replace(md,b'minf',replace(mi,b'stbl',st)))

def clock_duration(h, value):
    if h[0]==0: at=16; width=4
    elif h[0]==1: at=24; width=8
    else: raise ValueError('Unsupported media clock version')
    return h[:at]+value.to_bytes(width,'big')+h[at+width:]

def track_duration(h, value):
    if h[0]==0: at=20; width=4
    elif h[0]==1: at=28; width=8
    else: raise ValueError('Unsupported track clock version')
    return h[:at]+value.to_bytes(width,'big')+h[at+width:]

def source_audio(source):
    raw=source.read_bytes()
    tracks=[t for k,t in boxes(get(raw,b'moov')) if k==b'trak' and get(get(t,b'mdia'),b'hdlr')[8:12]==b'soun']
    if len(tracks)!=1: raise ValueError('Expected one source audio track')
    track=tracks[0]; st=table_of(track)
    return [s for c in track_info(track,raw) for s in c], get(st,b'stsz'), get(st,b'stts')

def movie_timescale(h):
    return struct.unpack_from('>I',h,20 if h[0]==1 else 12)[0]

def normalize_added(t, movie_clock):
    st=table_of(t); rows=nums(get(st,b'stts')[8:],'II')
    durations=[d for n,d in rows for _ in range(n)]
    if len(durations)<20 or any(d!=1024 for d in durations[:-1]) or not 0<durations[-1]<=1024:
        raise ValueError('Unexpected encoded AAC timing')
    # Keep total duration, move the final fractional sample before the 18 full tail samples.
    partial=durations[-1]; durations[-19]=partial; durations[-1]=1024
    runs=[]
    for d in durations:
        if runs and runs[-1][1]==d: runs[-1]=(runs[-1][0]+1,d)
        else: runs.append((1,d))
    t=with_table(t,replace(st,b'stts',full(runs,'II')))
    total=sum(durations); movie_duration=round(Fraction(total*movie_clock,48000))
    # Reference uses a single edit starting at media time zero.
    edit=box(b'elst',b'\0'*4+U(1)+struct.pack('>IiHH',movie_duration,0,1,0))
    if b'edts' in dict(boxes(t)): t=replace(t,b'edts',edit)
    else: t=pack(list(boxes(t))+[(b'edts',edit)])
    t=replace(t,b'tkhd',track_duration(get(t,b'tkhd'),movie_duration))
    return t,movie_duration

def rebuild(base, output, source, direct, legacy_v2=False):
    raw=base.read_bytes(); ft=get(raw,b'ftyp'); moov=get(raw,b'moov'); children=list(boxes(moov)); tracks=[v for t,v in children if t==b'trak']
    if direct: tracks.append(tracks[1])
    if len(tracks)!=3: raise ValueError('Expected video and two audio tracks')
    chunks=[track_info(t,raw) for t in tracks]
    original, sizes, timing=source_audio(source)
    # Reuse the original remux positions as timeline anchors, but keep all source
    # AAC access units, including any trimmed by the remux edit list.
    hidden_anchors=[p for c in chunks[1] for p,_ in c]
    if not hidden_anchors: raise ValueError('No original audio anchors')
    hidden=[(hidden_anchors[min(i,len(hidden_anchors)-1)],3,i,[sample]) for i,sample in enumerate(original)]
    chunks[1]=[original]
    chunks[2]=[[s] for c in chunks[2] for s in c]
    if not legacy_v2:
        # V3.1 shares 48 kHz LC packets plus exactly 17 silence units.
        # For 44.1 kHz, only the added shared track is normalized; retain source AAC.
        if direct:
            chunks[2]=[[(hidden_anchors[min(i,len(hidden_anchors)-1)],x[1])] for i,x in enumerate(original)]
        chunks[2] += [[(len(raw)+j,bytes.fromhex('211004608c1c'))] for j in range(17)]
    order=sorted([(c[0][0],i,j,c) for i in (0,2) for j,c in enumerate(chunks[i])]+hidden)
    offsets=[[0]*len(c) for c in chunks]; payload=bytearray(); hidden_bytes=0
    for _,i,j,c in order:
        if i!=3: offsets[i][j]=len(payload)
        for _,sample in c:
            payload.extend(sample)
            if i==3: hidden_bytes+=len(sample)
    offsets[1][0]=len(payload)
    for _,sample in original: payload.extend(sample)
    counts=[[len(c) for c in track] for track in chunks]
    st=table_of(tracks[1])
    tracks[1]=with_table(tracks[1],replace(replace(st,b'stsz',sizes),b'stts',timing))
    md=get(tracks[1],b'mdia')
    tracks[1]=replace(tracks[1],b'mdia',replace(md,b'mdhd',clock_duration(get(md,b'mdhd'),sum(n*d for n,d in nums(timing[8:],'II')))))
    header=get(moov,b'mvhd')
    if not legacy_v2:
        t=tracks[1] if direct else tracks[2]
        rows=nums(get(table_of(t),b'stts')[8:],'II')
        total=sum(n*d for n,d in rows)+17*1024
        if rows[-1][1]==1024: rows[-1]=(rows[-1][0]+17,1024)
        else: rows.append((17,1024))
        lengths=[len(x[0][1]) for x in chunks[2]]
        st=replace(table_of(t),b'stts',full(rows,'II'))
        st=replace(st,b'stsz',U(0)+U(0)+U(len(lengths))+b''.join(map(U,lengths)))
        # Source grouping metadata may not cover the added samples.
        st=pack((k,d) for k,d in boxes(st) if k not in (b'sbgp',b'sgpd'))
        t=with_table(t,st)
        md=get(t,b'mdia')
        t=replace(t,b'mdia',replace(md,b'mdhd',clock_duration(get(md,b'mdhd'),total)))
        movie_duration=round(Fraction(total*movie_timescale(header),48000))
        edit=box(b'elst',U(0)+U(1)+U(movie_duration)+U(0)+U(65536))
        t=replace(t,b'edts',edit) if b'edts' in dict(boxes(t)) else t+box(b'edts',edit)
        tracks[2]=replace(t,b'tkhd',track_duration(get(t,b'tkhd'),movie_duration))
    else:
        tracks[2],movie_duration=normalize_added(tracks[2],movie_timescale(header))
    split=len(chunks[2])-7
    def make(delta):
        off=[[o+delta for o in track] for track in offsets]
        result=[update(tracks[0],off[0],counts[0],new_id=1),update(tracks[1],off[1],counts[1],new_id=4),update(tracks[2],off[2],counts[2],split=split,new_id=2),update(tracks[2],off[2],counts[2],new_id=3)]
        header_duration=int.from_bytes(header[24:32] if header[0]==1 else header[16:20],'big')
        h=clock_duration(header,max(header_duration,movie_duration)); h=h[:-4]+U(5)
        return pack([(b'mvhd',h)]+[(b'trak',t) for t in result]+[(k,d) for k,d in children if k not in (b'mvhd',b'trak')])
    free=box(b'free',b''); prefix=box(b'ftyp',ft); m=make(0); m=make(len(prefix)+len(m)+8+len(free)+8)
    output.write_bytes(prefix+box(b'moov',m)+free+box(b'mdat',payload))
    return {'videoChunks':len(chunks[0]),'originalAudioChunks':1,'originalAudioSamples':len(original),'hiddenAudioBytes':hidden_bytes,'sharedAudioChunks':len(chunks[2]),'descriptionSwitchSample':split,'silenceTailSamples':18 if legacy_v2 else 17}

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

def process(source,output, experimental_v2=False):
    source=Path(source);output=Path(output)
    if source.resolve()==output.resolve() or output.exists(): raise ValueError('Use a new output path')
    before, packets=video(source); meta=probe(source,'-show_streams')['streams']; aud=[s for s in meta if s['codec_type']=='audio']
    if len(meta)!=2 or len(aud)!=1 or aud[0]['codec_name']!='aac' or aud[0]['channels']!=2 or before['codec_name'] not in ('h264','hevc'): raise ValueError('Requires one H.264/HEVC video and one stereo AAC track')
    tb=Fraction(before['time_base'])
    if tb.numerator!=1: raise ValueError('Unsupported video clock')
    # Observed on the two reference files; this is a conservative heuristic.
    clock=tb.denominator
    while clock<10000: clock*=2
    # Preserve the exact fractional track starts when remuxing into the
    # Nova core; a 1000-tick movie clock truncates edit-list offsets.
    movie_clock=1000
    for stream in (before,aud[0]):
        start=Fraction(int(stream.get('start_pts',0)))*Fraction(stream['time_base'])
        movie_clock=math.lcm(movie_clock,start.denominator)
    if movie_clock>2147483647: raise ValueError('Unsupported exact movie clock')
    target_bitrate=max(320000,min(352000,round(int(aud[0].get('bit_rate') or 120000)*2.75/1000)*1000))
    try:
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp)/'base.mp4'
            direct=not experimental_v2 and aud[0].get('sample_rate')=='48000' and aud[0].get('profile')=='LC' and aud[0].get('channel_layout')=='stereo'
            if direct:
                run('ffmpeg','-v','error','-copyts','-i',str(source),'-map','0:v:0','-map','0:a:0','-c','copy','-tag:v',before['codec_tag_string'],'-video_track_timescale',str(clock),'-movie_timescale',str(movie_clock),'-strict','unofficial','-movflags','+faststart',str(base))
            else:
                run('ffmpeg','-v','error','-copyts','-i',str(source),'-filter_complex','[0:a:0]aresample=48000,apad=pad_len=18432[a]' if experimental_v2 else '[0:a:0]aresample=48000[a]','-map','0:v:0','-map','0:a:0','-map','[a]','-c:v','copy','-c:a:0','copy','-c:a:1','aac','-b:a:1',str(target_bitrate),'-ar:a:1','48000','-video_track_timescale',str(clock),'-movie_timescale',str(movie_clock),'-tag:v',before['codec_tag_string'],'-strict','unofficial','-movflags','+faststart',str(base))
            if direct:
                expected_shared=[x for _,x in source_audio(source)[0]]
            else:
                base_raw=base.read_bytes()
                normalized_track=[t for k,t in boxes(get(base_raw,b'moov')) if k==b'trak'][2]
                expected_shared=[sample for chunk in track_info(normalized_track,base_raw) for _,sample in chunk]
                del base_raw
            report=rebuild(base,output,source,direct,legacy_v2=experimental_v2)
        after, result=video(output)
        if packets!=result or before.get('extradata_hash')!=after.get('extradata_hash'): raise ValueError('Video packet/timing/configuration mismatch')
        if before.get('side_data_list',[])!=after.get('side_data_list',[]) or any(before.get(k)!=after.get(k) for k in ('color_space','color_transfer','color_primaries','color_range')): raise ValueError('HDR/Dolby Vision signaling mismatch')
        s=probe(output,'-show_streams')['streams']
        # The original audio chunk sits after the video payload. For large
        # files the default FFprobe byte budget may not reach it, leaving
        # AAC profile unknown. Increase the bounded probe only when needed,
        # never skip validation or change the formula.
        probe_bytes=min(2147483647,max(5000000,output.stat().st_size))
        if len(s)==4 and aud[0].get('profile') and not s[1].get('profile'):
            s=probe(output,'-probesize',str(probe_bytes),'-analyzeduration','20000000','-show_streams')['streams']
        if len(s)!=4 or [a.get('sample_rate') for a in s[2:]]!=['48000','48000']: raise ValueError('Audio layout mismatch')
        a=probe(output,'-select_streams','a:1','-show_packets','-show_data_hash','sha256','-show_entries','packet=pos,size,data_hash,pts,dts,duration')['packets']; b=probe(output,'-select_streams','a:2','-show_packets','-show_data_hash','sha256','-show_entries','packet=pos,size,data_hash,pts,dts,duration')['packets']
        if [{k:v for k,v in x.items() if k!='side_data_list'} for x in a]!=[{k:v for k,v in x.items() if k!='side_data_list'} for x in b]: raise ValueError('Shared audio references mismatch')
        if not experimental_v2:
            raw=output.read_bytes()
            shared=[v for k,v in boxes(get(raw,b'moov')) if k==b'trak'][3]
            actual=[x for chunk in track_info(shared,raw) for _,x in chunk]
            if actual!=expected_shared+[bytes.fromhex('211004608c1c')]*17: raise ValueError('Shared AAC mismatch')
        raw=output.read_bytes()
        original_track=[v for k,v in boxes(get(raw,b'moov')) if k==b'trak'][1]
        original_packets, _, original_timing=source_audio(source)
        if [sample for chunk in track_info(original_track,raw) for _,sample in chunk]!=[sample for _,sample in original_packets] or get(table_of(original_track),b'stts')!=original_timing:
            raise ValueError('Original AAC preservation mismatch')
        if any(s[1].get(k)!=aud[0].get(k) for k in ('sample_rate','profile','channels','channel_layout','time_base')):
            raise ValueError('Original audio configuration changed')
        def presented_audio(file):
            return [ {k:v for k,v in p.items() if k!='side_data_list'} for p in probe(file,'-select_streams','a:0','-show_packets','-show_data_hash','sha256','-show_entries','packet=pts,dts,duration,data_hash')['packets']]
        if presented_audio(source)!=presented_audio(output): raise ValueError('Original audio presentation timing changed')
        if any(before.get(k)!=after.get(k) for k in ('codec_name','codec_tag_string','profile','width','height','pix_fmt','sample_aspect_ratio','avg_frame_rate')):
            raise ValueError('Video properties mismatch')
        run('ffmpeg','-v','error','-xerror','-probesize',str(probe_bytes),'-i',str(output),'-map','0:v:0','-map','0:a','-f','null','-')
        return {'status':'PASS','playback':{'status':'DECODED','decoder':'FFmpeg'},'structuralValidation':'PASS','original':evidence(source,before,len(packets),source_chunks(source)),'output':evidence(output,after,len(result),report['videoChunks']),'formulaVersion':2 if experimental_v2 else 3.1,'sharedAudioNormalized':not direct,'originalAudioPreserved':True,'audioTargetBitrate':None if direct else target_bitrate,'videoPackets':len(result),'videoPreserved':True,'sharedAudio':True,'audioTracks':3,'limitations':['Reference PCE sample description is experimental; decoder acceptance is not playback guarantee','All source AAC samples retained; no unconditional synthetic extra packet','Adaptive clock and bitrate are heuristics, not a recovered universal reference formula','TikTok upload untested'],**report}
    except Exception:
        output.unlink(missing_ok=True); raise

if __name__=='__main__':
    if len(sys.argv)!=3: sys.exit('Usage: vague_nova.py INPUT OUTPUT (V3.1 only)')
    try: print(json.dumps(process(sys.argv[1],sys.argv[2])))
    except subprocess.CalledProcessError as e: sys.exit(e.stderr.decode(errors='replace'))
