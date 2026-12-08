#!/usr/bin/env python3
"""Run nine optional, independent HQ3 binary experiments and export the evidence."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter
from zipfile import ZipFile, ZIP_STORED

from hq3.bmff import Invalid, MediaFile, Unsupported, hash_range, hierarchy, sample_hashes
from hq3.binary_experiments import box_changes, describe, mp4_benchmark, require_mp4, validate, write_movie

METHODS = {
    "matrix_c": ("matrix", None),
    "shift_a": ("shift", 2),
    "shift_b": ("shift", 4),
    "shift_c": ("shift", 8),
    "shift_d": ("shift", 16),
    "interleave_a": ("interleave", 12),
    "interleave_b": ("interleave", 4),
    "interleave_c": ("interleave", 1),
    "canonical_b": ("canonical", None),
}
NUMBERS = {name: i for i, name in enumerate(METHODS, 1)}
ARCHIVE = "jerung-hq3-experiment-results.zip"


def decode_plan(tracks):
    inspect = shutil.which("gst-inspect-1.0")
    launch = shutil.which("gst-launch-1.0")
    if not inspect or not launch:
        return None, "GStreamer with independent native decoder plugins is unavailable"
    chain = []
    plugins = {"filesrc", "qtdemux", "queue", "fakesink"}
    audio = video = 0
    for track in tracks:
        if track.handler == "vide":
            decoder = ("h264parse", "openh264dec") if track.description.kind.startswith("avc") else ("h265parse", "libde265dec")
            pad = f"demux.video_{video}"
            video += 1
        else:
            decoder = ("aacparse", "faad")
            pad = f"demux.audio_{audio}"
            audio += 1
        plugins.update(decoder)
        chain.extend([pad, "!", "queue", "!", decoder[0], "!", decoder[1], "!", "fakesink", "sync=false"])
    try:
        for plugin in sorted(plugins):
            if subprocess.run([inspect, plugin], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                              timeout=10).returncode != 0:
                return None, f"Required non-FFmpeg GStreamer plugin unavailable: {plugin}"
    except (OSError, subprocess.TimeoutExpired) as exc:
        return None, f"Could not discover independent decoder: {exc}"
    return (launch, chain), None


def playback(file, plan, pending_reason):
    if not plan:
        return {"status": "PENDING", "reason": pending_reason}
    launch, chain = plan
    command = [launch, "-q", "filesrc", f"location={file}", "!", "qtdemux", "name=demux", *chain]
    try:
        result = subprocess.run(command, capture_output=True, text=True, errors="replace", timeout=300)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"status": "FAILED", "reason": str(exc), "decoder": "GStreamer native plugins"}
    # Native decode verifies decoder acceptance. It does not measure real-time rendering.
    return {"status": "DECODED" if result.returncode == 0 else "FAILED",
            "decoder": "GStreamer native plugins", "exitCode": result.returncode,
            "diagnostics": (result.stderr or result.stdout)[-4000:]}


def matrix_output(source, hashes, target, row, decoder, pending):
    attempts = row["candidates"] = []
    winner = None
    for name, risk in (("padding", 1), ("optional-order", 2), ("standard", 0)):
        if name == "standard" and winner is not None:
            break
        candidate = target.with_name(f".matrix-{name}")
        attempt = {"name": name, "estimatedRisk": risk}
        attempts.append(attempt)
        try:
            attempt["internalChanges"] = write_movie(source, candidate, "matrix", name)
            with MediaFile(candidate) as output:
                require_mp4(output)
                validate(source, output, hashes, "matrix", name)
                attempt["moovHierarchyAfter"] = hierarchy([output.moov])
            attempt["structuralStatus"] = "PASS"
            attempt["playback"] = playback(candidate, decoder, pending)
            if attempt["playback"]["status"] == "FAILED":
                attempt["reason"] = "Independent decoder rejected this candidate"
                continue
            if winner is None or risk < winner[0]:
                os.replace(candidate, target)
                winner = (risk, name)
        except (Invalid, Unsupported) as exc:
            attempt.update(structuralStatus="FAILED", reason=str(exc))
        finally:
            candidate.unlink(missing_ok=True)
    if winner is None:
        raise Unsupported("Matrix layout cannot be safely rebuilt; see candidate diagnostics")
    row["selectedCandidate"] = winner[1]
    row["moovHierarchyBefore"] = hierarchy([source.moov])
    outline = next(attempt for attempt in attempts if attempt["name"] == winner[1])
    row["internalMoovModifications"] = outline["internalChanges"]
    row["playback"] = outline["playback"]
    if winner[1] == "standard":
        row["fallback"] = "Advanced Matrix candidates did not pass validation; applied fast-start relocation and external FREE only."
    else:
        row["fallback"] = None
    return winner[1]


def method_result(source, original, hashes, name, target, run_length, decoder, pending, stage=lambda _: None):
    begin = perf_counter()
    engine, argument = METHODS[name]
    if engine == "canonical":
        argument = run_length
    row = {"method": name, "parameter": argument, "structuralValidation": "NOT_RUN",
           "playback": {"status": "PENDING", "reason": "No structurally valid output to decode"}}
    written = False
    try:
        stage("Applying binary patch and checking Matrix candidates" if engine == "matrix" else "Applying binary patch")
        if engine == "matrix":
            argument = matrix_output(source, hashes, target, row, decoder, pending)
        else:
            write_movie(source, target, engine, argument)
        written = True
        stage("Validating output structure, timing and encoded sample hashes")
        with MediaFile(target) as output:
            try:
                require_mp4(output)
                found = validate(source, output, hashes, engine, argument)
            except Unsupported as exc:
                raise Invalid(f"Output validation rejected the structure: {exc}") from exc
            row["structuralValidation"] = "PASS"
            row["output"] = describe(output, found)
            row["boxChanges"] = box_changes(original, row["output"])
            row["sampleHashComparison"] = [
                {"track": track.id, "type": track.handler, "samplesComparedIndividually": len(track.sizes),
                 "sha256Match": True, "trackOrderMatch": True} for track in source.tracks
            ]
            row["mdatPayloadMatches"] = row["output"]["mdatPayloadSha256"] == original["mdatPayloadSha256"]
            changed = len(source.data) != len(output.data) or hash_range(source.data, 0, len(source.data)) != hash_range(
                output.data, 0, len(output.data)
            )
        if engine != "matrix":
            stage("Checking independent playback verification availability")
            row["playback"] = playback(target, decoder, pending)
        if row["playback"]["status"] == "FAILED":
            raise Invalid("Independent decoder rejected the output; see playback diagnostics")
        row.update(status="PASS" if changed else "NO_CHANGE", file=target.name)
    except (Invalid, Unsupported, OSError) as exc:
        row["status"] = "FAILED"
        row["reason"] = str(exc)
        if (written or isinstance(exc, Invalid)) and row["structuralValidation"] != "PASS":
            row["structuralValidation"] = "FAILED"
        target.unlink(missing_ok=True)
    row["seconds"] = round(perf_counter() - begin, 6)
    return row


def reports(place, report):
    (place / "analysis_report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    original = report.get("original", {})
    comparison = ["JERUNG HQ3 original versus binary experiments"]
    validation = ["JERUNG HQ3 structural integrity and independent decode"]
    if report.get("sourceError"):
        validation.append(report["sourceError"])
    for result in report["results"]:
        name = result["method"]
        comparison.append(f'{name}: {result["status"]}, {result.get("seconds", 0):.3f} seconds')
        validation.append(f'{name}: {result["status"]}; structure {result["structuralValidation"]}; '
                          f'playback {result["playback"]["status"]}')
        for key in ("fallback", "reason"):
            if result.get(key):
                validation.append(f'  {result[key]}')
        details = result["playback"].get("reason") or result["playback"].get("diagnostics")
        if details:
            validation.append(f"  {details}")
        if "output" in result:
            output = result["output"]
            comparison.append(f'  Size {original["size"]} -> {output["size"]} bytes; '
                              f'MDAT hash matches: {result["mdatPayloadMatches"]}')
            for a, b in zip(original["tracks"], output["tracks"]):
                comparison.append(f'  Track {a["id"]} {a["type"]}: {a["samples"]} sample hashes match; '
                                  f'timescale {a["timescale"]} -> {b["timescale"]}, '
                                  f'chunks {a["chunks"]} -> {b["chunks"]}, '
                                  f'STTS runs {a["sttsEntries"]} -> {b["sttsEntries"]}, '
                                  f'CTTS runs {a["cttsEntries"]} -> {b["cttsEntries"]}')
    validation.append("Structural and decode checks do not measure real-time playback or TikTok transcoding.")
    for name, lines in (("comparison_report.txt", comparison), ("validation_report.txt", validation)):
        (place / name).write_text("\n".join(lines) + "\n", encoding="utf-8")


def run(source, selected, run_length, destination):
    if destination.exists():
        raise OSError(f"Destination already exists: {destination}. Choose a new --output-dir.")
    with TemporaryDirectory(prefix=".jerung-experiment-", dir=destination.parent) as scratch:
        staged = Path(scratch) / "run"
        staged.mkdir()
        benchmark = staged / "00_original.mp4"
        snapshot = Path(scratch) / ("source" + source.suffix.lower())
        shutil.copyfile(source, snapshot)
        report = {"source": source.name, "results": []}
        try:
            with MediaFile(snapshot) as movie:
                hashes = {track.id: sample_hashes(movie, track) for track in movie.tracks}
                report["original"] = describe(movie, hashes)
                report["benchmarkConverted"] = mp4_benchmark(movie, benchmark, hashes)
            report["benchmark"] = benchmark.name
            with MediaFile(benchmark) as movie:
                control = describe(movie, hashes)
                report["mp4Benchmark"] = control
                if report["benchmarkConverted"]:
                    report["mp4ConversionBoxChanges"] = box_changes(report["original"], control)
                plan, pending = decode_plan(movie.tracks)
                report["original"]["playback"] = playback(benchmark, plan, pending)
                for name in selected:
                    target = staged / f"{NUMBERS[name]:02}_{name}.mp4"
                    result = method_result(movie, control, hashes, name, target, run_length, plan, pending)
                    report["results"].append(result)
                    print(f'{name}: {result["status"]} · playback {result["playback"]["status"]}', flush=True)
        except (Unsupported, Invalid) as exc:
            benchmark.unlink(missing_ok=True)
            report["sourceError"] = f"Lossless MP4 output unavailable: {exc}"
            for name in selected:
                report["results"].append({"method": name, "status": "FAILED",
                                          "reason": report["sourceError"], "structuralValidation": "NOT_RUN",
                                          "playback": {"status": "PENDING", "reason": "No compatible MP4 benchmark"}})
        reports(staged, report)
        with ZipFile(staged / ARCHIVE, "x", compression=ZIP_STORED) as bundle:
            for file in sorted(staged.iterdir()):
                if file.name != ARCHIVE:
                    bundle.write(file, file.name)
        # Atomically publish a completed run. Creating the destination exclusively
        # prevents a concurrent run from overwriting a result directory.
        destination.mkdir()
        try:
            os.replace(staged, destination)
        except OSError:
            destination.rmdir()
            raise
    print(destination / ARCHIVE)
    return int(any(row["status"] in {"FAILED", "UNSUPPORTED"} for row in report["results"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--method", choices=METHODS, action="append", help="Select a method; repeat for multiple methods")
    parser.add_argument("--canonical-run-length", type=int, default=8, help="Maximum samples per STTS/CTTS run")
    parser.add_argument("--output-dir", type=Path, default=Path("jerung-hq3-experiment-results"))
    args = parser.parse_args()
    if args.input.suffix.lower() not in {".mp4", ".mov"}:
        parser.error("Expected an MP4 or MOV file.")
    if not 1 <= args.canonical_run_length <= 1_000_000:
        parser.error("--canonical-run-length must be between 1 and 1000000.")
    try:
        destination = args.output_dir.resolve()
        destination.parent.mkdir(parents=True, exist_ok=True)
        return run(args.input.resolve(), list(dict.fromkeys(args.method or METHODS)), args.canonical_run_length, destination)
    except OSError as exc:
        parser.exit(2, f"{exc}\n")


if __name__ == "__main__":
    raise SystemExit(main())
