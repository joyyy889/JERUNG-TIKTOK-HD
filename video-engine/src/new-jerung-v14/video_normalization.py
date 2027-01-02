"""HEVC hvc1 normalization: remove only redundant parameter sets."""
from __future__ import annotations
import hashlib
import mmap
from pathlib import Path
from collections import Counter
PARAMETER_SET_TYPES = frozenset((32,33,34))

def inspect_normalized(path, report, internal, require_no_inband=False):
    """Return sample digests/sizes excluding verified extradata-duplicate VPS/SPS/PPS.
    Any in-band parameter set that differs from the decoder configuration fails closed.
    """
    cfg=report["sample_descriptions"][0]["hvcc"]
    expected={a["nal_type"]:set(a["hashes"]) for a in cfg["arrays"]}
    for t in PARAMETER_SET_TYPES:
        if not expected.get(t):
            raise ValueError("Missing VPS/SPS/PPS in decoder configuration")
    nls=cfg["nal_length_size"]
    sizes=[];digests=[];removed=Counter();retained=Counter()
    with Path(path).open("rb") as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as raw:
        for lo,hi in internal["refs"]:
            sha=hashlib.sha256();size=0
            while lo<hi:
                start=lo
                if lo+nls>hi:raise ValueError("Truncated NAL length")
                length=int.from_bytes(raw[lo:lo+nls],"big");lo+=nls
                if length<2 or lo+length>hi:raise ValueError("Invalid NAL size")
                typ=(raw[lo]>>1)&63
                if typ in PARAMETER_SET_TYPES:
                    if require_no_inband:
                        raise ValueError("hvc1 still contains in-band parameter sets")
                    if hashlib.sha256(raw[lo:lo+length]).hexdigest() not in expected[typ]:
                        raise ValueError("In-band parameter set differs from decoder configuration; cannot safely strip it")
                    removed[typ]+=1
                else:
                    sha.update(raw[start:lo+length]);size+=nls+length;retained[typ]+=1
                lo+=length
            if not size:raise ValueError("Parameter-set-only video sample cannot be normalized")
            sizes.append(size);digests.append(sha.hexdigest())
    return {"sizes":sizes,"hashes":digests,"removed":dict(removed),"retained":dict(retained)}
