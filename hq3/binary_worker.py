"""Run one binary experiment for the HQ3 workbench."""
import json
from pathlib import Path
import sys
from contextlib import nullcontext

from hq3.bmff import Invalid, MediaFile, Unsupported, sample_hashes
from hq3.binary_experiments import box_changes, describe, mp4_benchmark, validate
from hq3_experiment import METHODS, decode_plan, method_result


def main(source, method, target, report):
    if method != "original" and method not in METHODS:
        raise ValueError("Unknown binary experiment")
    target = Path(target)
    normalized = target.with_name(f".{target.stem}-input.mp4")
    try:
        print("Reading container structure and hashing original samples", flush=True)
        with MediaFile(source) as movie:
            hashes = {track.id: sample_hashes(movie, track) for track in movie.tracks}
            original = describe(movie, hashes)
            print("Preparing a compatible MP4 without re-encoding", flush=True)
            if method == "original":
                converted = mp4_benchmark(movie, target, hashes)
                with MediaFile(target) as output:
                    if not converted:
                        validate(movie, output, hashes, "mp4", None)
                    result = {"method": method, "status": "PASS" if converted else "NO_CHANGE",
                              "structuralValidation": "PASS", "output": describe(output, hashes),
                              "sampleHashComparison": [
                                  {"track": track.id, "type": track.handler,
                                   "samplesComparedIndividually": len(track.sizes), "sha256Match": True,
                                   "trackOrderMatch": True} for track in movie.tracks
                              ],
                              "playback": {"status": "PENDING", "reason": "Benchmark was structurally verified"}}
            else:
                converted = mp4_benchmark(movie, normalized, hashes, copy_original=False)
                with (MediaFile(normalized) if converted else nullcontext(movie)) as baseline:
                    decoder, pending = decode_plan(baseline.tracks)
                    result = method_result(baseline, describe(baseline, hashes), hashes, method, target, 8,
                                           decoder, pending, stage=lambda message: print(message, flush=True))
            result["original"] = original
            result["containerConverted"] = converted
            if converted and "output" in result:
                result["boxChanges"] = box_changes(original, result["output"])
            if converted and result["status"] == "NO_CHANGE":
                result["status"] = "PASS"
    except (Unsupported, Invalid) as exc:
        result = {"method": method, "status": "FAILED", "structuralValidation": "NOT_RUN",
                  "reason": f"Lossless MP4 output unavailable: {exc}"}
        target.unlink(missing_ok=True)
    finally:
        normalized.unlink(missing_ok=True)
    Path(report).write_text(json.dumps(result), encoding="utf-8")


if __name__ == "__main__":
    main(*sys.argv[1:])
