"""Conservative ISO BMFF reader and writer for the standalone experiments."""
from collections import defaultdict
from dataclasses import dataclass
from fractions import Fraction
from hashlib import sha256
from itertools import accumulate
import mmap
import struct

PARENTS = {"moov", "trak", "mdia", "minf", "edts", "dinf", "stbl", "udta", "wave", "tapt"}
TOP = {"ftyp", "moov", "mdat", "free", "skip", "wide"}
LAYOUT = {
    "moov": {"mvhd", "trak", "udta", "meta"},
    "trak": {"tkhd", "edts", "mdia", "udta", "tapt"},
    "tapt": {"clef", "prof", "enof"},
    "mdia": {"mdhd", "hdlr", "minf", "elng", "udta"},
    "minf": {"vmhd", "smhd", "hdlr", "dinf", "stbl"},
    "edts": {"elst"},
    "dinf": {"dref"},
    "stbl": {"stsd", "stts", "ctts", "cslg", "stsc", "stsz", "stco", "co64",
             "stss", "sdtp", "sbgp", "sgpd", "stps"}
}
MUTABLE = {"mdhd", "stts", "ctts", "cslg", "elst", "stsc", "stco", "co64"}
VISUAL = {"avc1", "avc3", "hvc1", "hev1", "dvh1", "dvhe"}
AUDIO = {"mp4a"}
VISUAL_EXT = {"avcC", "hvcC", "dvcC", "dvvC", "dvwC", "colr", "mdcv", "clli",
              "pasp", "clap", "fiel", "gama", "btrt", "ccst", "amve", "pixi"}
AUDIO_EXT = {"esds", "wave", "chan", "chnl", "btrt", "srat"}
PADDING = {"free", "skip", "wide"}
MAX_MOOV = 64 * 1024**2
MAX_SAMPLES = 1_000_000
MAX_BOXES = 30_000
MAX_U32 = 2**32 - 1


class Unsupported(ValueError):
    """The input is outside this deliberately limited BMFF profile."""


class Invalid(ValueError):
    """The structure is malformed or a validation invariant did not hold."""


def require(condition, message, error=Invalid):
    if not condition:
        raise error(message)


def unpack(fmt, data, offset=0):
    try:
        return struct.unpack_from(">" + fmt, data, offset)
    except struct.error as exc:
        raise Invalid(f"Truncated {fmt} field at byte {offset}") from exc


def pack(fmt, *values):
    try:
        return struct.pack(">" + fmt, *values)
    except struct.error as exc:
        raise Unsupported(f"Value cannot be represented in {fmt}: {values}") from exc


@dataclass(eq=False)
class Box:
    kind: str
    start: int = 0
    size: int = 0
    header: int = 8
    body: bytes = b""
    children: list | None = None

    def encoded(self):
        body = self.body if self.children is None else self.body + b"".join(
            child.encoded() for child in self.children
        )
        return header(self.kind, len(body), self.header) + body


def header(kind, length, preferred=8):
    tag = kind.encode("latin1")
    if preferred == 16 or length + 8 > MAX_U32:
        return pack("I4sQ", 1, tag, length + 16)
    return pack("I4s", length + 8, tag)


class Reader:
    def __init__(self, data):
        self.data = data
        self.count = 0

    def boxes(self, start, end, parent="root", depth=0):
        require(depth <= 12, "Box nesting too deep", Unsupported)
        result = []
        while start < end:
            self.count += 1
            require(self.count <= MAX_BOXES, "Too many boxes", Unsupported)
            require(end - start >= 8, f"Truncated {parent} box header")
            size, tag = unpack("I4s", self.data, start)
            kind = tag.decode("latin1")
            n = 16 if size == 1 else 8
            require(size != 0, f"Open-ended {kind} box", Unsupported)
            if n == 16:
                require(end - start >= 16, f"Truncated extended {kind} box")
                size, = unpack("Q", self.data, start + 8)
            require(n <= size <= end - start, f"Invalid {kind} box size {size} at {start}")
            if parent == "root":
                require(kind in TOP, f"Unsupported top-level {kind} box", Unsupported)
            elif parent in LAYOUT:
                require(kind in LAYOUT[parent] | PADDING, f"Unsupported {parent}/{kind} box", Unsupported)
            elif parent == "reference":
                require(kind in {"url ", "alis"}, f"Unsupported data reference type {kind!r}", Unsupported)
            elif parent in VISUAL:
                require(kind in VISUAL_EXT | PADDING, f"Unsupported visual extension {kind}", Unsupported)
            elif parent in AUDIO:
                require(kind in AUDIO_EXT | PADDING, f"Unsupported audio extension {kind}", Unsupported)
            elif parent == "wave":
                require(kind in {"frma", "mp4a", "esds", "chan", "\x00\x00\x00\x00"} | PADDING,
                        f"Unsupported QuickTime wave extension {kind}", Unsupported)
            elif parent == "meta":
                require(kind in {"hdlr", "keys", "ilst"} | PADDING,
                        f"Unsupported metadata box {kind}", Unsupported)
            elif parent in {"udta", "ilst", "tag"}:
                supported = kind in {"meta", "ilst", "data", "mean", "name", "©too", "©swr",
                                     "©nam", "©cmt", "©ART", "©day", "©xyz", "©des", "©alb",
                                     "©gen", "©wrt", "©grp", "©lyr", "©enc", "©mak", "©mod", "chpl"} | PADDING
                require(supported or parent == "ilst" and kind.isprintable() or
                        parent == "ilst" and tag[:3] == bytes(3),
                        f"Unsupported metadata child {kind!r}", Unsupported)
            lo, hi = start + n, start + size
            if kind != "mdat":
                require(size <= MAX_MOOV, f"{kind} box exceeds the metadata size limit", Unsupported)
            children = None
            if kind in PARENTS or kind in {"meta", "ilst"} or parent == "ilst":
                prefix = 4 if kind == "meta" and self.data[lo:lo+4] == bytes(4) else 0
                child_context = "tag" if parent == "ilst" else kind
                children = self.boxes(lo + prefix, hi, child_context, depth + 1)
                body = self.data[lo:lo + prefix]
            elif kind == "dref":
                require(hi - lo >= 8, "Truncated dref header")
                flags, count = unpack("II", self.data, lo)
                require(flags == 0, "Unsupported dref version or flags", Unsupported)
                require(0 < count <= 65535, "Invalid data reference count")
                children = self.boxes(lo + 8, hi, "reference", depth + 1)
                require(len(children) == count, "Data reference count does not match dref entries")
                body = self.data[lo:lo+8]
            elif kind == "stsd":
                require(hi - lo >= 8 and unpack("II", self.data, lo) == (0, 1),
                        "Only one sample description per track is supported", Unsupported)
                children = self.boxes(lo + 8, hi, "description", depth + 1)
                require(len(children) == 1, "Invalid sample description count")
                body = self.data[lo:lo+8]
            elif parent == "description":
                require(kind in VISUAL | AUDIO, f"Unsupported or encrypted sample description {kind}", Unsupported)
                sample_version = unpack("H", self.data, lo + 8)[0] if kind in AUDIO else 0
                require(sample_version in (0, 1), "Unsupported audio sample entry version", Unsupported)
                fixed = 78 if kind in VISUAL else 28 + 16 * sample_version
                require(hi - lo >= fixed, f"Truncated {kind} sample description")
                body = self.data[lo:lo+fixed]
                children = self.boxes(lo + fixed, hi, kind, depth + 1)
            else:
                body = b"" if kind == "mdat" else self.data[lo:hi]
            result.append(Box(kind, start, size, n, body, children))
            start = hi
        return result


def only(parent, kinds, optional=False):
    kinds = {kinds} if isinstance(kinds, str) else kinds
    matches = [b for b in parent if b.kind in kinds]
    require(len(matches) == 1 or optional and not matches, f"Expected one {'/'.join(sorted(kinds))}")
    return matches[0] if matches else None


def ordered(nodes, names):
    indices = [nodes.index(only(nodes, name)) for name in names]
    require(indices == sorted(indices), f"Unsupported box order: {', '.join(names)}", Unsupported)


def version(box, valid=(0,), flags=0):
    require(len(box.body) >= 4 and box.body[0] in valid, f"Unsupported {box.kind} version", Unsupported)
    require(flags is None or int.from_bytes(box.body[1:4], "big") == flags, f"Unexpected {box.kind} flags")
    return box.body[0]


def rows(box, fmt, versions=(0,)):
    version(box, versions)
    count, = unpack("I", box.body, 4)
    pattern = struct.Struct(">" + fmt)
    require(count <= MAX_SAMPLES and len(box.body) == 8 + count * pattern.size,
            f"Invalid {box.kind} entry count or size")
    return list(pattern.iter_unpack(box.body[8:]))


def table(box, fmt, entries, v=None):
    entries = list(entries)
    require(len(entries) <= MAX_SAMPLES, f"Too many {box.kind} entries", Unsupported)
    v = box.body[0] if v is None else v
    box.body = pack("B3xI", v, len(entries)) + b"".join(pack(fmt, *entry) for entry in entries)


def clock(box):
    v = version(box, (0, 1))
    fmt = "QQIQ" if v else "IIII"
    creation, modified, scale, duration = unpack(fmt, box.body, 4)
    require(scale and duration != (2**64-1 if v else MAX_U32),
            f"Unsupported {box.kind} timescale or unknown duration", Unsupported)
    return creation, modified, scale, duration, box.body[4 + struct.calcsize(">" + fmt):]


def expanded(entries, count, kind, *, positive=False):
    require(sum(n for n, _ in entries) == count and all(n > 0 for n, _ in entries),
            f"{kind} does not cover the sample count")
    require(not positive or all(value > 0 for _, value in entries),
            f"Zero {kind} delta is outside the supported profile", Unsupported)
    return tuple(value for n, value in entries for _ in range(n))


def edited_time(track, movie_scale):
    if not track.edits:
        return Fraction(0)
    leading = sum(duration for duration, start, _, _ in track.edits if start == -1)
    return Fraction(leading, movie_scale) - Fraction(track.edits[-1][1], track.scale)


@dataclass
class Track:
    id: int
    handler: str
    description: Box
    scale: int
    duration: int
    edits: list
    boxes: dict
    sizes: tuple
    offsets: tuple
    chunks: list
    deltas: tuple
    composition: tuple
    dts: tuple
    sync: tuple
    cslg: tuple
    dimensions: tuple


def visual_config(box):
    data = box.body
    require(len(data) >= (7 if box.kind == "avcC" else 23) and data[0] == 1,
            f"Invalid codec configuration {box.kind}")

    def consume(at, count):
        for _ in range(count):
            length, = unpack("H", data, at)
            at += 2 + length
            require(length > 0 and at <= len(data), f"Invalid NAL length in {box.kind}")
        return at

    if box.kind == "avcC":
        require((data[4] & 3) != 2, "Reserved AVC sample NAL length size")
        at = consume(6, data[5] & 31)
        require(at < len(data), "Missing AVC PPS count")
        at = consume(at + 1, data[at])
        if at < len(data):
            require(len(data) >= at + 4, "Invalid AVC configuration extensions")
            at = consume(at + 4, data[at + 3])
    else:
        require((data[21] & 3) != 2, "Reserved HEVC sample NAL length size")
        at = 23
        for _ in range(data[22]):
            require(at + 3 <= len(data), "Truncated HEVC NAL array")
            count, = unpack("H", data, at + 1)
            at = consume(at + 3, count)
    require(at == len(data), f"Unexpected trailing {box.kind} payload")


def aac_config(box):
    version(box)

    def descriptor(data, at):
        require(at < len(data), "Missing MPEG-4 descriptor")
        tag = data[at]
        length = 0
        for index in range(at + 1, min(at + 5, len(data))):
            byte = data[index]
            length = (length << 7) | (byte & 0x7f)
            if byte < 128:
                begin = index + 1
                require(begin + length <= len(data), "Truncated MPEG-4 descriptor")
                return tag, data[begin:begin+length]
        raise Invalid("Unterminated MPEG-4 descriptor length")

    tag, es = descriptor(box.body, 4)
    require(tag == 3 and len(es) >= 3, "Invalid ES descriptor")
    flags = es[2]
    at = 3 + (2 if flags & 128 else 0)
    if flags & 64:
        require(at < len(es), "Truncated ES URL descriptor")
        raise Unsupported("External ES URL")
    at += 2 if flags & 32 else 0
    tag, config = descriptor(es, at)
    require(tag == 4 and len(config) >= 13, "Invalid audio decoder descriptor")
    require(config[0] in {0x40, 0x66, 0x67, 0x68} and config[1] >> 2 == 5,
            "Non-AAC MPEG-4 audio configuration", Unsupported)
    tag, audio = descriptor(config, 13)
    require(tag == 5 and len(audio) >= 2, "Missing AudioSpecificConfig")
    object_type = audio[0] >> 3
    require(object_type in {1, 2, 3, 4, 5, 6, 17, 19, 20, 23, 29, 39, 42},
            f"Unsupported MPEG-4 audio object type {object_type}", Unsupported)


def read_track(node, mdat):
    children = node.children
    ordered(children, ["tkhd", "mdia"])
    tkhd = only(children, "tkhd")
    tk_v = version(tkhd, (0, 1), flags=None)
    require(len(tkhd.body) == (96 if tk_v else 84), "Invalid tkhd length")
    track_id, = unpack("I", tkhd.body, 20 if tk_v else 12)
    aperture = only(children, "tapt", optional=True)
    if aperture is not None:
        entries = [only(aperture.children, kind, optional=True) for kind in ("clef", "prof", "enof")]
        require(any(entries), "Missing aperture dimensions in tapt")
        for entry in entries:
            if entry is not None:
                version(entry)
                require(len(entry.body) == 12, f"Invalid {entry.kind} aperture dimensions")
    mdia = only(children, "mdia").children
    ordered(mdia, ["mdhd", "hdlr", "minf"])
    mdhd = only(mdia, "mdhd")
    _, _, scale, duration, trailing = clock(mdhd)
    require(len(trailing) == 4, "Invalid mdhd length")
    handler_box = only(mdia, "hdlr")
    require(len(handler_box.body) >= 24, "Truncated media handler")
    handler = handler_box.body[8:12].decode("latin1")
    require(handler in {"vide", "soun"}, f"Unsupported {handler} track", Unsupported)
    minf = only(mdia, "minf").children
    media_header = "vmhd" if handler == "vide" else "smhd"
    ordered(minf, [media_header, "dinf", "stbl"])
    require(len(only(minf, media_header).body) == (12 if handler == "vide" else 8),
            "Invalid media information header")
    require(not any(entry.kind == ("smhd" if handler == "vide" else "vmhd") for entry in minf),
            "Conflicting media headers")
    dref = only(only(minf, "dinf").children, "dref")
    for index, entry in enumerate(dref.children, 1):
        require(entry.body == pack("I", 1),
                f"Track {track_id} data reference {index} ({entry.kind.strip()}) is not a supported self-contained reference",
                Unsupported)
    stbl = only(minf, "stbl").children
    mandatory = ("stsd", "stts", "stsc", "stsz")
    for name in mandatory:
        only(stbl, name)
    offset_box = only(stbl, {"stco", "co64"})
    require(stbl[0].kind == "stsd" or all(b.kind in PADDING for b in stbl[:stbl.index(only(stbl, "stsd"))]),
            "Sample description must precede sample tables", Unsupported)
    for name in ("ctts", "cslg", "stss", "sdtp", "stps"):
        only(stbl, name, optional=True)
    description = only(stbl, "stsd").children[0]
    reference_index, = unpack("H", description.body, 6)
    require(1 <= reference_index <= len(dref.children),
            f"Track {track_id} sample description points to missing data reference {reference_index}")
    require((description.kind in VISUAL) == (handler == "vide"), "Codec does not match handler")
    if handler == "vide":
        configuration = only(description.children, "avcC" if description.kind.startswith("avc") else "hvcC")
        visual_config(configuration)
        dimensions = unpack("HH", description.body, 24)
        require(all(dimensions), "Empty coded dimensions")
    else:
        wave = only(description.children, "wave", optional=True)
        config = only(wave.children if wave else description.children, "esds")
        aac_config(config)
        dimensions = ()
    stsz = only(stbl, "stsz")
    version(stsz)
    fixed, count = unpack("II", stsz.body, 4)
    require(0 < count <= MAX_SAMPLES and len(stsz.body) == 12 + (0 if fixed else count * 4),
            "Invalid or unsupported stsz sample count")
    sizes = (fixed,) * count if fixed else tuple(n for n, in struct.iter_unpack(">I", stsz.body[12:]))
    require(all(sizes), "Zero-sized samples are unsupported", Unsupported)
    deltas = expanded(rows(only(stbl, "stts"), "II"), count, "stts", positive=True)
    ctts = only(stbl, "ctts", optional=True)
    composition = expanded(rows(ctts, "Ii" if version(ctts, (0, 1)) else "II", (0, 1)), count, "ctts") if ctts else (0,) * count
    cslg = only(stbl, "cslg", optional=True)
    cslg_values = ()
    if cslg:
        fmt = "5q" if version(cslg, (0, 1)) else "5i"
        require(len(cslg.body) == 4 + struct.calcsize(">" + fmt), "Invalid cslg length")
        cslg_values = unpack(fmt, cslg.body, 4)
    sync = ()
    for kind in ("stss", "stps"):
        sync_box = only(stbl, kind, optional=True)
        if sync_box:
            indices = tuple(n for n, in rows(sync_box, "I"))
            require(indices == tuple(sorted(set(indices))) and all(0 < n <= count for n in indices),
                    f"Invalid {kind} sample indexes")
            if kind == "stss":
                sync = indices
    sdtp = only(stbl, "sdtp", optional=True)
    if sdtp:
        version(sdtp)
        require(len(sdtp.body) == count + 4, "sdtp sample count mismatch")
    groups = {}
    for group in [b for b in stbl if b.kind == "sgpd"]:
        v = version(group, (0, 1, 2))
        code = group.body[4:8]
        require(code in {b"roll", b"prol", b"rap "} and code not in groups,
                "Unsupported or duplicate sample group description", Unsupported)
        default_length = unpack("I", group.body, 8)[0] if v else None
        default_index = unpack("I", group.body, 12)[0] if v == 2 else 0
        at = 8 + v * 4
        entries, = unpack("I", group.body, at)
        require(entries <= MAX_SAMPLES and default_index <= entries, "Invalid sgpd defaults")
        at += 4
        for _ in range(entries):
            length = default_length if v else (1 if code == b"rap " else 2)
            if length == 0:
                length, = unpack("I", group.body, at)
                at += 4
            require(length == (1 if code == b"rap " else 2) and at + length <= len(group.body),
                    "Invalid sample group description entry")
            at += length
        require(at == len(group.body), "Invalid sgpd entry count")
        groups[code] = entries
    seen_groups = set()
    for group in [b for b in stbl if b.kind == "sbgp"]:
        v = version(group, (0, 1))
        code = group.body[4:8]
        key = (code, unpack("I", group.body, 8)[0] if v else 0)
        require(code in groups and key not in seen_groups, "Unsupported or duplicate sample group mapping", Unsupported)
        seen_groups.add(key)
        group_count, = unpack("I", group.body, 8 + v * 4)
        start = 12 + v * 4
        require(len(group.body) == start + group_count * 8, "Malformed sbgp runs")
        covered = 0
        for n, index in struct.iter_unpack(">II", group.body[start:]):
            require(n > 0 and index <= groups[code], "Invalid sbgp sample group index")
            covered += n
        require(covered <= count, "sbgp sample count exceeds track")
    chunk_offsets = [n for n, in rows(offset_box, "Q" if offset_box.kind == "co64" else "I")]
    stsc = only(stbl, "stsc")
    mapping = rows(stsc, "III")
    require(mapping and mapping[0][0] == 1 and all(
        n > 0 and desc == 1 and 1 <= index <= len(chunk_offsets)
        and (i == 0 or index > mapping[i-1][0])
        for i, (index, n, desc) in enumerate(mapping)), "Invalid stsc chunk runs")
    offsets, chunks = [], []
    run, sample = 0, 0
    for i, position in enumerate(chunk_offsets, 1):
        if run + 1 < len(mapping) and mapping[run + 1][0] == i:
            run += 1
        _, length, _ = mapping[run]
        require(sample + length <= count, "Chunk sample count exceeds stsz")
        end = position + sum(sizes[sample:sample+length])
        require(mdat.start + mdat.header <= position < end <= mdat.start + mdat.size,
                f"Track {track_id} chunk {i} lies outside MDAT")
        chunks.append((position, end, sample, length))
        offsets.extend(accumulate(sizes[sample:sample+length-1], initial=position))
        sample += length
    require(sample == count, "Chunk mapping does not cover all samples")
    edits = []
    edts = only(children, "edts", optional=True)
    elst = only(edts.children, "elst") if edts else None
    if elst:
        edits = rows(elst, "Qqhh" if version(elst, (0, 1)) else "Iihh", (0, 1))
        require(edits and edits[-1][1] >= 0 and all(
            (integer, frac) == (1, 0) and (i == len(edits) - 1 or start == -1)
            for i, (_, start, integer, frac) in enumerate(edits)), "Complex edit list", Unsupported)
    boxes = {b.kind: b for b in [mdhd, *stbl]}
    if elst:
        boxes["elst"] = elst
    return Track(track_id, handler, description, scale, duration, edits, boxes, sizes, tuple(offsets),
                 chunks, deltas, composition, tuple(accumulate(deltas[:-1], initial=0)),
                 sync, cslg_values, dimensions)


class Movie:
    def __init__(self, data):
        self.data = data
        self.top = Reader(data).boxes(0, len(data))
        ftyp = only(self.top, "ftyp")
        require(len(ftyp.body) >= 8 and len(ftyp.body) % 4 == 0, "Invalid file type declaration")
        self.moov = only(self.top, "moov")
        mdats = [box for box in self.top if box.kind == "mdat"]
        require(len(mdats) == 1, "Only single-MDAT input is supported", Unsupported)
        self.mdat = mdats[0]
        mvhd = only(self.moov.children, "mvhd")
        require(all(box.start > mvhd.start for box in self.moov.children if box.kind == "trak"),
                "Movie header must precede tracks", Unsupported)
        _, _, self.scale, self.duration, trailing = clock(mvhd)
        require(len(trailing) == 80, "Invalid mvhd length")
        tracks = [box for box in self.moov.children if box.kind == "trak"]
        require(1 <= len(tracks) <= 8, "Unsupported track count", Unsupported)
        self.tracks = []
        remaining = MAX_SAMPLES
        for box in tracks:
            track = read_track(box, self.mdat)
            remaining -= len(track.sizes)
            require(remaining >= 0, "Too many samples", Unsupported)
            self.tracks.append(track)
        require(sum(t.handler == "vide" for t in self.tracks) == 1,
                "Exactly one video track is required", Unsupported)
        ids = [t.id for t in self.tracks]
        require(0 not in ids and len(set(ids)) == len(ids), "Invalid or duplicate track IDs")
        ranges = sorted((start, end) for track in self.tracks for start, end, _, _ in track.chunks)
        require(all(a[1] <= b[0] for a, b in zip(ranges, ranges[1:])), "Overlapping sample chunks")


class MediaFile:
    def __init__(self, filename):
        self.filename = filename

    def __enter__(self):
        self.file = open(self.filename, "rb")
        try:
            require(self.file.seek(0, 2) > 0, "Empty media file")
            self.data = mmap.mmap(self.file.fileno(), 0, access=mmap.ACCESS_READ)
            self.movie = Movie(self.data)
            return self.movie
        except BaseException:
            if hasattr(self, "data"):
                self.data.close()
            self.file.close()
            raise

    def __exit__(self, *exc):
        self.data.close()
        self.file.close()


def hierarchy(boxes, prefix=""):
    counts = defaultdict(int)
    result = []
    for box in boxes:
        counts[box.kind] += 1
        path = f"{prefix}/{box.kind}[{counts[box.kind]}]"
        result.append({"path": path, "type": box.kind, "offset": box.start, "size": box.size,
                       "sha256": None if box.kind == "mdat" else sha256(box.encoded()).hexdigest()})
        if box.children is not None:
            result.extend(hierarchy(box.children, path))
    return result


def hash_range(data, start, length):
    h = sha256()
    for offset in range(start, start + length, 1024**2):
        h.update(data[offset:min(offset + 1024**2, start + length)])
    return h.digest()


def sample_hashes(movie, track):
    return [hash_range(movie.data, offset, size) for offset, size in zip(track.offsets, track.sizes)]


def write_range(io, data, start, size):
    for offset in range(start, start + size, 1024**2):
        io.write(data[offset:min(offset + 1024**2, start + size)])
