"""HQ3 V5: timeline repack and relative MOOV shadow, no video encoding."""
import json, struct, sys
from pathlib import Path
from fractions import Fraction

U=lambda n:struct.pack('>I',n)
def boxes(data):
    p=0
    while p<len(data):
        if p+8>len(data): raise ValueError('Truncated box')
        n,k=struct.unpack_from('>I4s',data,p); h=8
        if n==1:
            n=struct.unpack_from('>Q',data,p+8)[0]; h=16
        if n<h or p+n>len(data): raise ValueError('Invalid box size')
        yield k,data[p+h:p+n],p,h
        p+=n

def box(k,d): return U(len(d)+8)+k+d
def get(d,k):
    a=[v for t,v,_,_ in boxes(d) if t==k]
    if len(a)!=1: raise ValueError('Expected one '+str(k))
    return a[0]
def replace(d,k,v): return b''.join(box(t,v if t==k else x) for t,x,_,_ in boxes(d))
def rows(d,fmt):
    a=list(struct.iter_unpack('>'+fmt,d[8:]))
    if len(a)!=struct.unpack_from('>I',d,4)[0]: raise ValueError('Invalid table count')
    return a
def table(a,fmt): return bytes(4)+U(len(a))+b''.join(struct.pack('>'+fmt,*r) for r in a)
def silence(channels):
    bits=''.join(f'{x:08b}' for x in bytes.fromhex('01182007' if channels==1 else '211004608c1c')).rstrip('0')[:-3]
    n=(120-len(bits)-10)//8
    bits=(bits+'110'+f'{n:04b}'+'0'*(8*n)+'111').ljust(120,'0')
    return bytes(int(bits[i:i+8],2) for i in range(0,120,8))

def inspect_track(t,raw,lo,hi):
    md=get(t,b'mdia'); mi=get(md,b'minf'); st=get(mi,b'stbl'); d=dict((k,v) for k,v,_,_ in boxes(st))
    if set(d)-{b'stsd',b'stts',b'ctts',b'stss',b'stsc',b'stsz',b'stco',b'co64',b'sdtp',b'sgpd',b'sbgp'}: raise ValueError('Unsupported sample table')
    typ=get(md,b'hdlr')[8:12]; h=get(md,b'mdhd'); clock=struct.unpack_from('>I',h,20 if h[0]==1 else 12)[0]
    if not clock or typ not in (b'vide',b'soun') or struct.unpack_from('>I',d[b'stsd'],4)[0]!=1: raise ValueError('Unsupported track')
    fixed,n=struct.unpack_from('>II',d[b'stsz'],4)
    if not 0<n<=1000000: raise ValueError('Unsupported sample count')
    sizes=[fixed]*n if fixed else list(struct.unpack('>'+str(n)+'I',d[b'stsz'][12:]))
    dur=[v for count,v in rows(d[b'stts'],'II') for _ in range(count)]
    if len(dur)!=n or min(dur)<=0: raise ValueError('Invalid timing')
    key=b'stco' if b'stco' in d else b'co64'; offsets=rows(d[key],'I' if key==b'stco' else 'Q'); rules=rows(d[b'stsc'],'III')
    if not rules or rules[0][0]!=1: raise ValueError('Invalid chunk table')
    samples=[]; i=0; j=0; time=0
    for c,(pos,) in enumerate(offsets,1):
        while j+1<len(rules) and rules[j+1][0]<=c:j+=1
        _,count,desc=rules[j]
        if desc!=1 or count<1 or i+count>n: raise ValueError('Invalid sample mapping')
        for size in sizes[i:i+count]:
            if size<1 or not lo<=pos<pos+size<=hi: raise ValueError('Sample outside MDAT')
            samples.append((Fraction(time,clock),memoryview(raw)[pos:pos+size]));time+=dur[i];pos+=size;i+=1
    if i!=n: raise ValueError('Missing samples')
    return {'track':t,'md':md,'mi':mi,'st':st,'typ':typ,'key':key,'sizes':sizes,'samples':samples,'chunks':[]}

def make_track(t,base):
    chunks=t['chunks']; offsets=[(p+base,) for p,n in chunks]; rules=[]
    for i,(_,n) in enumerate(chunks,1):
        if not rules or rules[-1][1]!=n:rules.append((i,n,1))
    st=replace(t['st'],t['key'],table(offsets,'I' if t['key']==b'stco' else 'Q'))
    st=replace(st,b'stsc',table(rules,'III'))
    st=replace(st,b'stsz',bytes(8)+U(len(t['sizes']))+b''.join(U(n) for n in t['sizes']))
    return replace(t['track'],b'mdia',replace(t['md'],b'minf',replace(t['mi'],b'stbl',st)))

def patch(source,output,channels):
    source=Path(source); output=Path(output)
    if source.resolve()==output.resolve() or output.exists():raise ValueError('Use a new output path')
    if source.stat().st_size>512*1024**2:raise ValueError('Input too large')
    raw=source.read_bytes(); top=list(boxes(raw)); moov=get(raw,b'moov'); ftyp=box(b'ftyp',get(raw,b'ftyp')); mdat=get(raw,b'mdat')
    if set(k for k,_,_,_ in top)-{b'ftyp',b'moov',b'mdat',b'free',b'wide',b'skip'}:raise ValueError('Unsupported top-level box')
    _,_,p,h=next(x for x in top if x[0]==b'mdat');lo=p+h;hi=lo+len(mdat)
    tracks=[inspect_track(t,raw,lo,hi) for k,t,_,_ in boxes(moov) if k==b'trak']
    if sorted(t['typ'] for t in tracks)!=[b'soun',b'vide'] or channels not in (1,2):raise ValueError('Expected video and mono/stereo AAC')
    audio=next(t for t in tracks if t['typ']==b'soun')
    if len(audio['samples'])<4 or get(audio['st'],b'stsd')[12:16]!=b'mp4a':raise ValueError('Expected at least four AAC samples')
    # Decode-time interleave. Preserve all original payloads, even the unused tail.
    events=sorted((time,0 if t['typ']==b'vide' else 1,i,j,s) for i,t in enumerate(tracks) for j,(time,s) in enumerate(t['samples']))
    payload=bytearray();last=None
    for _,_,i,j,s in events:
        t=tracks[i];pos=len(payload);payload.extend(s)
        if t is audio and j>=len(t['samples'])-4:last=None;continue
        if last==i:
            p,n=t['chunks'][-1];t['chunks'][-1]=(p,n+1)
        else:t['chunks'].append((pos,1))
        last=i
    audio['sizes'][-4:]=[15]*4
    audio['chunks'].append((len(payload)+8,4))
    secondary=box(b'mdat',silence(channels)*4)
    def movie(base):
        it=iter(tracks)
        return b''.join(box(k,make_track(next(it),base) if k==b'trak' else d) for k,d,_,_ in boxes(moov))
    shadow=movie(0); free=box(b'free',shadow+bytes(20)); padding=box(b'free',b'')
    start=len(ftyp)+8+len(shadow)+len(free)+len(padding)+8
    actual=movie(start)
    if len(actual)!=len(shadow):raise ValueError('Shadow size mismatch')
    result=ftyp+box(b'moov',actual)+free+padding+box(b'mdat',payload)+secondary
    output.write_bytes(result)
    return {'variant':'V5','moovSize':len(actual)+8,'freeSize':len(free),'secondaryMdatSize':68,'audioSamplesReplaced':4,'relativeShadow':True,'videoChunks':len(next(t for t in tracks if t['typ']==b'vide')['chunks']),'timingPreserved':True}

if __name__=='__main__':
    print(json.dumps(patch(sys.argv[1],sys.argv[2],int(sys.argv[3]))))
