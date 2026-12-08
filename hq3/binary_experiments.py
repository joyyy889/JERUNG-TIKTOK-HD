"""Binary transformations and independent post-write integrity checks."""
from bisect import bisect_left
from collections import Counter
from fractions import Fraction
from hashlib import sha256

from .bmff import (
    Box, Invalid, MAX_MOOV, MAX_U32, MUTABLE, Movie, PADDING, Unsupported, clock,
    edited_time, hash_range, header, hierarchy, pack, require, rows, sample_hashes,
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


def write_movie(source, target, method, argument=None):
    movie = Movie(source.data)
    top = movie.top
    changes = []
    plan = None
    tracks = {t.id: t for t in movie.tracks}
    if method == "matrix":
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
    require(fixed_metadata(source.top) == fixed_metadata(result.top), "Fixed metadata or hierarchy changed")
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
