"""Run one binary experiment for the HQ3 workbench."""
import json
from pathlib import Path
import sys

from hq3.bmff import Invalid, MediaFile, Unsupported, sample_hashes
from hq3.binary_experiments import describe
from hq3_experiment import METHODS, decode_plan, method_result


def main(source, method, target, report):
    if method not in METHODS:
        raise ValueError("Unknown binary experiment")
    try:
        print("Reading MP4 structure and hashing original samples", flush=True)
        with MediaFile(source) as movie:
            hashes = {track.id: sample_hashes(movie, track) for track in movie.tracks}
            original = describe(movie, hashes)
            decoder, pending = decode_plan(movie.tracks)
            result = method_result(movie, original, hashes, method, Path(target), 8, decoder, pending,
                                   stage=lambda message: print(message, flush=True))
            result["original"] = original
    except (Unsupported, Invalid) as exc:
        result = {"method": method, "status": "UNSUPPORTED" if isinstance(exc, Unsupported) else "FAILED",
                  "structuralValidation": "NOT_RUN", "reason": str(exc)}
    Path(report).write_text(json.dumps(result), encoding="utf-8")


if __name__ == "__main__":
    main(*sys.argv[1:])
