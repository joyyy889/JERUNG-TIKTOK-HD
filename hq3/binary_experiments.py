"""Binary transformations and independent post-write integrity checks."""
from bisect import bisect_left
from collections import Counter
from fractions import Fraction
from hashlib import sha256

from .bmff import (
    Box, Invalid, MAX_MOOV, MAX_U32, MUTABLE, MediaFile, Movie, PADDING, Unsupported, clock,
    edited_time, hash_range, header, hierarchy, only, pack, require, rows, sample_hashes, unpack,
    table, version, write_range,
)


def shift(track, multiplier):
    mdhd = track.boxes["mdhd"]
    created, modified, scale, duration, rest = clock(mdhd)
    scale *= multiplier
    duration *= multiplier
    require(scale <= MAX_U32 and duration < 2**64 - 1, "MDHD clock overflow", Unsupported)
    v = version(mdhd, (0, 1)) or int(duration >= MAX_U32)
    mdhd.body = pack("B3x", v) + pack("QQIQ" if v else "IIII", created, modified, scale, duration) + rest

    stts = track.boxes["stts"]
    table(stts, "II", ((n, delta * multiplier) for n, delta in rows(stts, "II")))
    ctts = track.boxes.get("ctts")
    if ctts:
        fmt = "Ii" if version(ctts, (0, 1)) else "II"
        table(ctts, fmt, ((n, offset * multiplier) for n, offset in rows(ctts, fmt, (0, 1))))
    elst = track.boxes.get("elst")
    if elst:
        edits = [(length, -1 if start == -1 else start * multiplier, integer, frac)
                 for length, start, integer, frac in track.edits]
        v = version(elst, (0, 1)) or int(any(start >= 2**31 for _, start, _, _ in edits))
        table(elst, "Qqhh" if v else "Iihh", edits, v)
    cslg = track.boxes.get("cslg")
    if cslg:
        values = tuple(value * multiplier for value in track.cslg)
        v = version(cslg, (0, 1)) or int(any(not -2**31 <= value < 2**31 for value in values))
        cslg.body = pack("B3x", v) + pack("5q" if v else "5i", *values)


def canonical(track, maximum):
    for kind in ("stts", "ctts"):
        box = track.boxes.get(kind)
        if box:
            fmt = "Ii" if kind == "ctts" and version(box, (0, 1)) else "II"
            split = ((min(maximum, count - i), value)
                     for count, value in rows(box, fmt, (0, 1) if kind == "ctts" else (0,))
                     for i in range(0, count, maximum))
            table(box, fmt, split)


def add_padding(box, size):
    box.children.append(Box("free", body=bytes(size - 8)))


def matrix(movie, candidate):
    changes = []
    if candidate == "padding":
        add_padding(movie.moov, 64)
        changes.append({"action": "added", "path": "/moov/free", "bytes": 64})
    if candidate == "optional-order":
        movable = {
            "moov": {"udta", "free", "skip"},
            "trak": {"udta", "free", "skip"},
            "mdia": {"elng", "udta", "free", "skip"},
            "stbl": {"free", "skip"},
        }

        def visit(box, path):
            if box.kind in movable:
                before = list(box.children)
                primary = [child for child in before if child.kind not in movable[box.kind]]
                optional = [child for child in before if child.kind in movable[box.kind]]
                insert_at = 2 if box.kind == "mdia" else 1
                box.children[:] = primary[:insert_at] + optional + primary[insert_at:]
                for child in optional:
                    first, last = before.index(child), box.children.index(child)
                    if first != last:
                        changes.append({"action": "repositioned", "path": f"{path}/{child.kind}",
                                        "originalOffset": child.start, "originalIndex": first, "newIndex": last})
                add_padding(box, 64)
                changes.append({"action": "added", "path": f"{path}/free", "bytes": 64})
            counts = Counter()
            for child in box.children or []:
                counts[child.kind] += 1
                visit(child, f"{path}/{child.kind}[{counts[child.kind]}]")

        visit(movie.moov, "/moov[1]")
    trailing = [box for box in movie.top if box not in (movie.moov, movie.mdat)]
    require(trailing and trailing[0].kind == "ftyp", "Matrix requires leading FTYP", Unsupported)
    outer = Box("free", body=bytes(1024**2 - 8))
    return [*trailing, movie.moov, outer, movie.mdat], changes


def interleave(movie, group_size):
    video = next(t for t in movie.tracks if t.handler == "vide")
    starts = range(0, len(video.sizes), group_size)
    shift = edited_time(video, movie.scale)
    video_times = [Fraction(video.dts[i], video.scale) + shift for i in starts]
    plan = [(time, video.id, i, min(i + group_size, len(video.sizes)))
            for time, i in zip(video_times, starts)]
    for track in movie.tracks:
        if track.handler != "soun":
            continue
        shift = edited_time(track, movie.scale)
        boundaries = sorted({0, len(track.sizes), *(bisect_left(track.dts, (t-shift) * track.scale)
                                                    for t in video_times)})
        for start, end in zip(boundaries, boundaries[1:]):
            for i in range(start, end, 256):
                plan.append((Fraction(track.dts[i], track.scale) + shift, track.id, i, min(i+256, end)))
    # Sort by movie-relative decode time. Track ID only breaks exact ties.
    return sorted(plan)


def offsets_box(track):
    return track.boxes.get("co64") or track.boxes["stco"]


def set_offsets(track, offsets):
    node = offsets_box(track)
    if node.kind == "co64" or any(offset > MAX_U32 for offset in offsets):
        node.kind = "co64"
        fmt = "Q"
    else:
        fmt = "I"
    table(node, fmt, ((offset,) for offset in offsets))


MP4_BRANDS = {b"isom", b"mp41", b"mp42", b"avc1", b"hvc1", b"hev1", b"dby1", b"dvh1", b"M4V ",
              *(f"iso{i}".encode() for i in range(2, 10))}


def normalize_mp4(movie):
    """Normalize understood QuickTime declarations, without touching samples or clocks."""
    ftyp = only(movie.top, "ftyp")
    major = ftyp.body[:4]
    require(major == b"qt  " or major in MP4_BRANDS,
            f"Unsupported MP4 conversion for source brand {major!r}", Unsupported)
    if major == b"qt  ":
        ftyp.body = b"isom" + pack("I", 512) + b"isomiso2mp41"
    else:
        brands = ftyp.body[8:]
        ftyp.body = ftyp.body[:8] + b"".join(brands[i:i+4] for i in range(0, len(brands), 4)
                                            if brands[i:i+4] != b"qt  ")

    def visit(box):
        if box.kind == "meta" and box.body == b"":
            box.body = bytes(4)
        if box.kind == "wide":
            require(not box.body, "Unsupported nonempty QuickTime wide box", Unsupported)
            box.kind = "free"
        for child in box.children or []:
            visit(child)

    for box in movie.top:
        visit(box)

    for track_box, track in zip((b for b in movie.moov.children if b.kind == "trak"), movie.tracks):
        mdia = only(track_box.children, "mdia")
        handler = only(mdia.children, "hdlr")
        if handler.body[4:8] == b"mhlr":
            name = handler.body[24:]
            require(not name or name[0] == len(name) - 1, "Unsupported QuickTime handler name", Unsupported)
            handler.body = bytes(8) + handler.body[8:12] + bytes(12) + name[1:] + b"\0"
        else:
            require(handler.body[:8] == bytes(8) and handler.body[12:24] == bytes(12),
                    "Unsupported media handler for MP4", Unsupported)
        minf = only(mdia.children, "minf")
        legacy_handler = only(minf.children, "hdlr", optional=True)
        dref = only(only(minf.children, "dinf").children, "dref")
        if legacy_handler is not None:
            body = legacy_handler.body
            require(len(body) >= 24 and body[:8] == bytes(4) + b"dhlr"
                    and body[8:12] in {b"url ", b"alis"},
                    f"Track {track.id}: unsupported QuickTime media data handler "
                    f"(type={body[4:8]!r}, subtype={body[8:12]!r}, version/flags={body[:4].hex()})",
                    Unsupported)
            # Movie parsing has validated every dref entry and checked that all
            # sample chunks are inside this file. MP4 addresses them via dref.
            minf.children.remove(legacy_handler)
        for ref in dref.children:
            # The parser has already required the self-contained flag and no alias payload.
            ref.kind = "url "
        sample = track.description
        if sample.kind != "mp4a":
            continue
        audio_version, = unpack("H", sample.body, 8)
        if audio_version == 1:
            frames, packet, frame, width = unpack("IIII", sample.body, 28)
            require(frames in {0, 960, 1024, 2048} and packet == frame == 0 and width in {0, 2},
                    "Cannot convert the QuickTime AAC packet description to MP4 losslessly", Unsupported)
        sample.body = sample.body[:8] + bytes(8) + sample.body[16:20] + bytes(4) + sample.body[24:28]
        wave = only(sample.children, "wave", optional=True)
        if wave is not None:
            original_format = only(wave.children, "frma", optional=True)
            marker = only(wave.children, "mp4a", optional=True)
            require(original_format is None or original_format.body == b"mp4a",
                    "Wave original format is not AAC", Unsupported)
            require(marker is None or marker.body == bytes(4), "Unsupported QuickTime wave marker", Unsupported)
            terminator = only(wave.children, "\x00\x00\x00\x00", optional=True)
            require(terminator is None or not terminator.body, "Unsupported QuickTime wave terminator", Unsupported)
            require(not any(b.kind == "esds" for b in sample.children), "Multiple AAC decoder configurations", Unsupported)
            sample.children = [b for b in sample.children if b is not wave] + [
                b for b in wave.children if b.kind in {"esds", "chan"}
            ]
        only(sample.children, "esds")
        only(sample.children, "chan", optional=True)


def require_mp4(movie):
    # A normalized reparse must already have the permitted MP4 layout. Ignore
    # padding and locations in the metadata comparison, as for the experiments.
    normalized = Movie(movie.data)
    normalize_mp4(normalized)
    require(fixed_metadata(normalized.top) == fixed_metadata(movie.top)
            and all(box.kind != "wide" for box in movie.top),
            "Output still contains QuickTime-only declarations", Unsupported)


def mp4_benchmark(source, target, hashes, *, copy_original=True):
    """Produce a lossless MP4 control; return whether container bytes changed."""
    try:
        require_mp4(source)
    except Unsupported:
        write_movie(source, target, "mp4")
        with MediaFile(target) as output:
            require_mp4(output)
            validate(source, output, hashes, "mp4", None)
        return True
    if copy_original:
        with open(target, "xb") as output:
            write_range(output, source.data, 0, len(source.data))
    return False


def write_movie(source, target, method, argument=None):
    movie = Movie(source.data)
    top = movie.top
    changes = []
    plan = None
    tracks = {t.id: t for t in movie.tracks}
    if method == "mp4":
        normalize_mp4(movie)
    elif method == "matrix":
        top, changes = matrix(movie, argument)
    elif method == "shift":
        for track in movie.tracks:
            shift(track, argument)
    elif method == "canonical":
        for track in movie.tracks:
            canonical(track, argument)
    elif method == "interleave":
        plan = interleave(movie, argument)
        chunk_lengths = {track.id: [] for track in movie.tracks}
        for _, tid, begin, end in plan:
            chunk_lengths[tid].append(end - begin)
        for track in movie.tracks:
            counts = chunk_lengths[track.id]
            runs = [(i+1, n, 1) for i, n in enumerate(counts) if i == 0 or counts[i-1] != n]
            table(track.boxes["stsc"], "III", runs)
            set_offsets(track, [0] * len(counts))
    else:
        raise ValueError("Unknown method")
    mdat = movie.mdat
    media_length = mdat.size - mdat.header if plan is None else sum(sum(t.sizes) for t in tracks.values())
    mdat_header = header("mdat", media_length, mdat.header)
    for _ in range(len(tracks) + 2):
        encoded = {box: box.encoded() for box in top if box is not mdat}
        require(len(encoded[movie.moov]) <= MAX_MOOV, "Rewritten MOOV exceeds supported size", Unsupported)
        new_start = sum(len(encoded[box]) for box in top[:top.index(mdat)]) + len(mdat_header)
        offset = new_start
        if plan is None:
            delta = new_start - (mdat.start + mdat.header)
            for track in movie.tracks:
                set_offsets(track, [start + delta for start, _, _, _ in track.chunks])
        else:
            positions = {track.id: [] for track in movie.tracks}
            for _, tid, start, end in plan:
                positions[tid].append(offset)
                offset += sum(tracks[tid].sizes[start:end])
            for track in movie.tracks:
                set_offsets(track, positions[track.id])
        updated = movie.moov.encoded()
        if len(updated) == len(encoded[movie.moov]):
            encoded[movie.moov] = updated
            break
    else:
        raise Invalid("Could not stabilize chunk offset table widths")

    with open(target, "xb") as file:
        for box in top:
            if box is not mdat:
                file.write(encoded[box])
            else:
                file.write(mdat_header)
                if plan is None:
                    write_range(file, movie.data, mdat.start + mdat.header, media_length)
                else:
                    for _, tid, start, end in plan:
                        track = tracks[tid]
                        for i in range(start, end):
                            write_range(file, movie.data, track.offsets[i], track.sizes[i])
    return changes


def presentation(track, movie_scale):
    shift = edited_time(track, movie_scale)
    earliest = min(dts + cts for dts, cts in zip(track.dts, track.composition))
    latest = max(dts + cts + delta for dts, cts, delta in zip(track.dts, track.composition, track.deltas))
    return Fraction(earliest, track.scale) + shift, Fraction(latest, track.scale) + shift


def describe(movie, hashes):
    entries = hierarchy(movie.top)
    tracks = []
    for track in movie.tracks:
        count = len(track.sizes)
        duration = Fraction(sum(track.deltas), track.scale)
        at, end = presentation(track, movie.scale)
        description = [entry for entry in hierarchy([track.description]) if entry["type"] in
                       {"avcC", "hvcC", "dvcC", "dvvC", "dvwC", "colr", "mdcv", "clli", "esds"}]
        tracks.append({"id": track.id, "type": track.handler, "codec": track.description.kind,
                       "sampleDescriptionSha256": sha256(track.description.encoded()).hexdigest(),
                       "codecAndHdrBoxes": description, "codedDimensions": track.dimensions,
                       "timescale": track.scale, "mediaDuration": str(Fraction(track.duration, track.scale)),
                       "fps": str(Fraction(count) / duration) if track.handler == "vide" else None,
                       "encodedPayloadBitrate": str(Fraction(sum(track.sizes) * 8) / duration),
                       "samples": count, "chunks": len(track.chunks), "chunkOffsetType": offsets_box(track).kind,
                       "sttsEntries": len(rows(track.boxes["stts"], "II")),
                       "cttsEntries": len(rows(track.boxes["ctts"], "II", (0, 1))) if "ctts" in track.boxes else 0,
                       "keyframes": list(track.sync) if "stss" in track.boxes else "all",
                       "presentationStart": str(at), "presentationEnd": str(end),
                       "orderedSampleHashesSha256": sha256(b"".join(hashes[track.id])).hexdigest()})
    return {"size": len(movie.data), "movieTimescale": movie.scale,
            "movieDuration": str(Fraction(movie.duration, movie.scale)),
            "mdatPayloadSha256": mdat_hash(movie).hex(), "hierarchy": entries, "tracks": tracks}


def mdat_hash(movie):
    box = movie.mdat
    return hash_range(movie.data, box.start + box.header, box.size - box.header)


def fixed_metadata(boxes, prefix=""):
    """Ignore position and padding, but preserve every other opaque leaf."""
    leaves = Counter()
    counts = Counter()
    for box in boxes:
        if box.kind in MUTABLE | PADDING | {"mdat"}:
            continue
        counts[box.kind] += 1
        key = f"{prefix}/{box.kind}[{counts[box.kind]}]"
        leaves[key, box.body] += 1
        if box.children is not None:
            leaves.update(fixed_metadata(box.children, key))
    return leaves


def validate(source, result, source_hashes, method, argument):
    require((source.scale, source.duration) == (result.scale, result.duration), "Movie clock changed")
    reference = source
    if method == "mp4":
        reference = Movie(source.data)
        normalize_mp4(reference)
    require(fixed_metadata(reference.top) == fixed_metadata(result.top), "Fixed metadata or hierarchy changed")
    require([t.id for t in source.tracks] == [t.id for t in result.tracks], "Track order changed")
    if method != "interleave":
        require(mdat_hash(source) == mdat_hash(result), "Original MDAT payload changed")
    if method == "matrix":
        require(result.moov.start < result.mdat.start, "Matrix output is missing fast-start MOOV")
        require(any(b.kind == "free" and b.size == 1024**2 and b.start + b.size == result.mdat.start
                    for b in result.top), "Matrix output is missing the 1 MiB FREE box")
    if method == "interleave":
        wanted = [(tid, start, end-start) for _, tid, start, end in interleave(source, argument)]
        packets = sorted((pos, track.id, start, count) for track in result.tracks
                         for pos, _, start, count in track.chunks)
        require(wanted == [(tid, start, count) for _, tid, start, count in packets],
                "Physical chunk order differs from the original media timeline plan")
    hashes = {}
    for before, after in zip(source.tracks, result.tracks):
        label = f"Track {before.id}"
        def table_order(track):
            return ["offsets" if kind in {"co64", "stco"} else kind
                    for kind in track.boxes if kind not in PADDING]
        require(table_order(before) == table_order(after), f"{label}: sample table ordering changed")
        require(before.sizes == after.sizes, f"{label}: sample sizes, count or order changed")
        require(before.sync == after.sync, f"{label}: keyframe index changed")
        require(clock(before.boxes["mdhd"])[:2] == clock(after.boxes["mdhd"])[:2]
                and clock(before.boxes["mdhd"])[4] == clock(after.boxes["mdhd"])[4],
                f"{label}: MDHD metadata changed")
        require(after.scale == before.scale * (argument if method == "shift" else 1),
                f"{label}: unexpected media timescale")
        require(before.duration * after.scale == after.duration * before.scale, f"{label}: media duration changed")
        for field in ("dts", "composition", "deltas", "cslg"):
            a, b = getattr(before, field), getattr(after, field)
            require(len(a) == len(b) and all(x * after.scale == y * before.scale for x, y in zip(a, b)),
                    f"{label}: exact rational {field} changed")
        edits = lambda t: [(n, None if x == -1 else Fraction(x, t.scale), i, f) for n, x, i, f in t.edits]
        require(edits(before) == edits(after), f"{label}: edit timeline changed")
        require(presentation(before, source.scale) == presentation(after, result.scale),
                f"{label}: presentation or A/V synchronization changed")
        if method == "interleave" and before.handler == "vide":
            actual = [n for _, _, _, n in after.chunks]
            count = len(before.sizes)
            require(actual == [min(argument, count-i) for i in range(0, count, argument)],
                    f"{label}: unexpected video chunk sizes")
        if method == "canonical":
            for name in ("stts", "ctts"):
                if name in after.boxes:
                    require(all(n <= argument for n, _ in rows(after.boxes[name], "II", (0, 1))),
                            f"{label}: {name} run cap exceeded")
        actual = sample_hashes(result, after)
        for i, (a, b) in enumerate(zip(source_hashes[before.id], actual), 1):
            require(a == b, f"{label}: encoded sample {i} hash changed")
        hashes[before.id] = actual
    return hashes


def box_changes(before, after):
    def lookup(report):
        return {entry["path"]: entry for entry in report["hierarchy"]}
    original, patched = lookup(before), lookup(after)
    edits = []
    for path in sorted(original.keys() | patched.keys()):
        a, b = original.get(path), patched.get(path)
        payload_changed = (a is not None and b is not None and a["type"] == "mdat" and
                           before["mdatPayloadSha256"] != after["mdatPayloadSha256"])
        if a != b or payload_changed:
            actions = []
            if a is None:
                actions.append("added")
            elif b is None:
                actions.append("removed")
            else:
                if a["offset"] != b["offset"]:
                    actions.append("relocated")
                if a["size"] != b["size"] or a["sha256"] != b["sha256"] or payload_changed:
                    actions.append("modified")
            edits.append({"path": path, "actions": actions, "before": a, "after": b})
    return edits
