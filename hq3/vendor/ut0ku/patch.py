# SPDX-License-Identifier: GPL-3.0-only
"""Headless Python port of ut0ku/120fps-method mainwindow.cpp (65db978).
GPLv3, see LICENSE. Preserves upstream integer timing arithmetic and search order.
Adds bounds checks and rejects version-1 mvhd, whose upstream offsets are version-0.
"""

def patch(data, fps):
    divider = {60: 2, 120: 4}.get(fps)
    if not divider:
        raise ValueError("ut0ku requires a 60 or 120 FPS source")

    def field(offset, size, minimum=0):
        if offset + size > len(data):
            raise ValueError("Truncated timing header")
        old = int.from_bytes(data[offset:offset + size], "big")
        data[offset:offset + size] = max(minimum, old // divider).to_bytes(size, "big")

    for kind in (b"mvhd", b"mdhd"):
        offset, count = 0, 0
        while (index := data.find(kind, offset)) >= 0:
            offset = index + 4
            if index < 4 or index + 20 >= len(data):
                raise ValueError("Truncated timing header")
            version = data[index + 4]
            if version not in (0, 1) or (version and kind == b"mvhd"):
                raise ValueError("Unsupported timing header version")
            timescale = index + (24 if version else 16)
            field(timescale, 4, 1)
            field(timescale + 4, 8 if version else 4)
            count += 1
        if count == 0:
            raise ValueError(f"Missing {kind.decode()} header")
    return data
