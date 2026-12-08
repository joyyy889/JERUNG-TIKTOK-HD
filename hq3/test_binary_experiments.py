"""Regression checks for exact timing, rejected files, and the standalone export."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from zipfile import ZipFile

import hq3_experiment
from hq3.bmff import Box, Invalid, MediaFile, Unsupported, clock, pack, rows, sample_hashes, unpack
from hq3.binary_experiments import canonical, mp4_benchmark, require_mp4, set_offsets, shift, validate, write_movie


class TimingTests(TestCase):
    def track(self):
        return SimpleNamespace(
            boxes={
                "mdhd": Box("mdhd", body=pack("5I", 0, 10, 20, 1000, 2**31) + bytes(4)),
                "stts": Box("stts", body=pack("4I", 0, 1, 10, 50)),
                "ctts": Box("ctts", body=pack("3Ii", 1 << 24, 1, 10, -2)),
                "elst": Box("elst", body=pack("IIIihhIihh", 0, 2, 9, -1, 1, 0, 100, 2**30, 1, 0)),
                "cslg": Box("cslg", body=pack("I5i", 0, -1, -2**30, 40, 0, 500)),
                "stco": Box("stco", body=pack("3I", 0, 1, 320)),
            },
            edits=[(9, -1, 1, 0), (100, 2**30, 1, 0)],
            cslg=(-1, -2**30, 40, 0, 500),
        )

    def test_signed_fields_and_safe_version_upgrades(self):
        track = self.track()
        shift(track, 4)
        self.assertEqual(clock(track.boxes["mdhd"])[:4], (10, 20, 4000, 2**33))
        self.assertEqual(rows(track.boxes["ctts"], "Ii", (1,)), [(10, -8)])
        self.assertEqual(rows(track.boxes["elst"], "Qqhh", (1,)), [(9, -1, 1, 0), (100, 2**32, 1, 0)])
        self.assertEqual(unpack("5q", track.boxes["cslg"].body, 4), (-4, -(2**32), 160, 0, 2000))

    def test_unrepresentable_composition_offset_is_rejected(self):
        track = self.track()
        track.boxes["ctts"].body = pack("3Ii", 1 << 24, 1, 10, -(2**30))
        with self.assertRaises(Unsupported):
            shift(track, 16)

    def test_canonical_splits_signed_runs_and_offsets_promote(self):
        track = self.track()
        canonical(track, 3)
        self.assertEqual(rows(track.boxes["stts"], "II"), [(3, 50)] * 3 + [(1, 50)])
        self.assertEqual(rows(track.boxes["ctts"], "Ii", (1,)), [(3, -2)] * 3 + [(1, -2)])
        set_offsets(track, [2**32 + 7])
        self.assertEqual(track.boxes["stco"].kind, "co64")
        self.assertEqual(rows(track.boxes["stco"], "Q"), [(2**32 + 7,)])


class MediaTests(TestCase):
    def setUp(self):
        sample = os.environ.get("HQ3_BINARY_TEST_VIDEO")
        if not sample:
            self.skipTest("Set HQ3_BINARY_TEST_VIDEO to a supported real H.264/AAC or HEVC/AAC file")
        self.source = Path(sample).resolve()
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.work = Path(directory.name)

    def test_all_independent_outputs_and_archive(self):
        target = self.work / "export"
        with patch.object(hq3_experiment, "decode_plan", return_value=(None, "decoder disabled in unit test")):
            self.assertEqual(hq3_experiment.run(self.source, list(hq3_experiment.METHODS), 5, target), 0)
        with ZipFile(target / hq3_experiment.ARCHIVE) as archive:
            self.assertIsNone(archive.testzip())
            report = json.loads(archive.read("analysis_report.json"))
            self.assertEqual(report["benchmark"], "00_original.mp4")
            self.assertFalse(any(name.endswith(".mov") for name in archive.namelist()))
            if not report["benchmarkConverted"]:
                self.assertEqual(archive.read(report["benchmark"]), self.source.read_bytes())
            with MediaFile(self.source) as original:
                hashes = {track.id: sample_hashes(original, track) for track in original.tracks}
                with MediaFile(target / report["benchmark"]) as benchmark:
                    require_mp4(benchmark)
                    validate(original, benchmark, hashes, "mp4", None)
            self.assertEqual(len(report["results"]), 9)
            for result in report["results"]:
                self.assertIn(result["status"], ("PASS", "NO_CHANGE"))
                self.assertTrue(all(track["sha256Match"] for track in result["sampleHashComparison"]))
                self.assertIn(result["file"], archive.namelist())
                with MediaFile(target / result["file"]) as output:
                    require_mp4(output)
                    self.assertEqual({track.id: sample_hashes(output, track) for track in output.tracks}, hashes)
            matrix = report["results"][0]
            self.assertTrue(matrix["mdatPayloadMatches"])
            self.assertEqual(matrix["selectedCandidate"], "padding")
            self.assertEqual(len(matrix["candidates"]), 2)

    def test_matrix_fallback_and_hash_mismatch(self):
        def reject_advanced(source, target, method, argument):
            if argument != "standard":
                raise Unsupported("test rejection")
            return write_movie(source, target, method, argument)

        output = self.work / "matrix.mp4"
        benchmark = self.work / "benchmark.mp4"
        with MediaFile(self.source) as source:
            hashes = {track.id: sample_hashes(source, track) for track in source.tracks}
            mp4_benchmark(source, benchmark, hashes)
        with MediaFile(benchmark) as source:
            with patch.object(hq3_experiment, "write_movie", side_effect=reject_advanced):
                result = {}
                self.assertEqual(hq3_experiment.matrix_output(source, hashes, output, result, None, "test"), "standard")
                self.assertTrue(result["fallback"])
            repacked = self.work / "repacked.mp4"
            write_movie(source, repacked, "interleave", 4)
            with MediaFile(repacked) as changed:
                offset = changed.tracks[0].offsets[0]
            with repacked.open("r+b") as file:
                file.seek(offset)
                old = file.read(1)
                file.seek(offset)
                file.write(bytes([old[0] ^ 1]))
            with MediaFile(repacked) as changed, self.assertRaisesRegex(Invalid, "sample 1 hash changed"):
                validate(source, changed, hashes, "interleave", 4)

    def test_fragmented_input_reports_unsupported(self):
        source = self.work / "fragmented.mov"
        source.write_bytes(self.source.read_bytes() + pack("I4s", 8, b"moof"))
        destination = self.work / "export"
        self.assertEqual(hq3_experiment.run(source, ["matrix_c"], 8, destination), 1)
        report = json.loads((destination / "analysis_report.json").read_text())
        self.assertEqual(report["results"][0]["status"], "FAILED")
        self.assertFalse(list(destination.glob("*.mp4")))
        with ZipFile(destination / hq3_experiment.ARCHIVE) as archive:
            self.assertFalse(any(name.endswith((".mov", ".mp4")) for name in archive.namelist()))

    def save_modified_source(self, source, path):
        if source.moov.start < source.mdat.start:
            delta = len(source.moov.encoded()) - source.moov.size
            for media in source.tracks:
                set_offsets(media, [offset + delta for offset, _, _, _ in media.chunks])
        with path.open("xb") as file:
            for box in source.top:
                if box is source.moov:
                    file.write(box.encoded())
                else:
                    file.write(source.data[box.start:box.start + box.size])

    def source_with_aperture(self, path, *, malformed=False):
        with MediaFile(self.source) as source:
            video = next(track for track in source.tracks if track.handler == "vide")
            track = next(box for box in source.moov.children if box.kind == "trak"
                         and video.boxes["mdhd"].start in range(box.start, box.start + box.size))
            width, height = video.dimensions
            dimensions = pack("III", 0, width << 16, height << 16)
            aperture = Box("tapt", children=[
                Box(kind, body=dimensions[:-4] if malformed and kind == "clef" else dimensions)
                for kind in ("clef", "prof", "enof")
            ])
            track.children[:] = [box for box in track.children if box.kind != "tapt"]
            track.children.append(aperture)
            self.save_modified_source(source, path)
        return aperture.encoded()

    def source_with_references(self, path, references, sample_reference, *, count=None, handler_type=None):
        with MediaFile(self.source) as source:
            video = next(track for track in source.tracks if track.handler == "vide")
            track = next(box for box in source.moov.children if box.kind == "trak"
                         and video.boxes["mdhd"].start in range(box.start, box.start + box.size))
            minf = track
            for kind in ("mdia", "minf"):
                minf = next(box for box in minf.children if box.kind == kind)
            if handler_type is not None:
                minf.children[:] = [box for box in minf.children if box.kind != "hdlr"]
                minf.children.append(Box("hdlr", body=bytes(4) + b"dhlr" + handler_type + bytes(13)))
            dinf = next(box for box in minf.children if box.kind == "dinf")
            dref = next(box for box in dinf.children if box.kind == "dref")
            dref.children = references
            dref.body = pack("II", 0, len(references) if count is None else count)
            body = video.description.body
            video.description.body = body[:6] + pack("H", sample_reference) + body[8:]
            self.save_modified_source(source, path)
        return dref.encoded()

    def test_all_nine_methods_preserve_quicktime_track_aperture(self):
        input_file = self.work / "aperture.mov"
        original_aperture = self.source_with_aperture(input_file)
        target = self.work / "aperture-results"
        with patch.object(hq3_experiment, "decode_plan", return_value=(None, "decoder disabled in unit test")):
            self.assertEqual(hq3_experiment.run(input_file, list(hq3_experiment.METHODS), 8, target), 0)
        report = json.loads((target / "analysis_report.json").read_text())
        self.assertEqual(len(report["results"]), 9)
        for item in report["results"]:
            self.assertEqual(item["structuralValidation"], "PASS")
            with MediaFile(target / item["file"]) as output:
                apertures = [child.encoded() for track in output.moov.children if track.kind == "trak"
                             for child in track.children if child.kind == "tapt"]
            self.assertEqual(apertures, [original_aperture])

    def test_truncated_aperture_is_rejected(self):
        input_file = self.work / "malformed-aperture.mov"
        self.source_with_aperture(input_file, malformed=True)
        with self.assertRaisesRegex(Invalid, "Invalid clef aperture dimensions"), MediaFile(input_file):
            self.fail("Malformed tapt unexpectedly accepted")

    def test_local_quicktime_alias_and_multiple_local_references(self):
        for kinds in [("alis",), ("url ", "alis")]:
            with self.subTest(kinds=kinds):
                input_file = self.work / f"local-{len(kinds)}.mov"
                target = self.work / f"results-{len(kinds)}"
                self.source_with_references(input_file, [
                    Box(kind, body=pack("I", 1)) for kind in kinds
                ], len(kinds), handler_type=b"alis")
                with patch.object(hq3_experiment, "decode_plan", return_value=(None, "decoder disabled in unit test")):
                    self.assertEqual(hq3_experiment.run(input_file, list(hq3_experiment.METHODS), 8, target), 0)
                report = json.loads((target / "analysis_report.json").read_text())
                self.assertEqual(len(report["results"]), 9)
                for result in report["results"]:
                    self.assertEqual(result["structuralValidation"], "PASS")
                    dref = Box("dref", body=pack("II", 0, len(kinds)), children=[
                        Box("url ", body=pack("I", 1)) for _ in kinds
                    ])
                    self.assertIn(dref.encoded(), (target / result["file"]).read_bytes())

    def test_external_and_inconsistent_references_remain_rejected(self):
        local = Box("alis", body=pack("I", 1))
        external = Box("url ", body=pack("I", 0) + b"separate.mov\0")
        for i, (entries, index, count, error, message) in enumerate([
            ([external], 1, None, Unsupported, "not a supported self-contained reference"),
            ([local, external], 1, None, Unsupported, "not a supported self-contained reference"),
            ([local], 2, None, Invalid, "missing data reference 2"),
            ([local], 1, 2, Invalid, "count does not match"),
        ]):
            with self.subTest(case=i):
                input_file = self.work / f"invalid-reference-{i}.mov"
                self.source_with_references(input_file, entries, index, count=count)
                with self.assertRaisesRegex(error, message), MediaFile(input_file):
                    self.fail("Invalid sample data reference unexpectedly accepted")

    def test_unknown_quicktime_handler_reports_subtype_and_exports_no_video(self):
        input_file = self.work / "unknown-handler.mov"
        self.source_with_references(input_file, [Box("alis", body=pack("I", 1))], 1, handler_type=b"zzzz")
        target = self.work / "rejected"
        self.assertEqual(hq3_experiment.run(input_file, ["matrix_c"], 8, target), 1)
        report = json.loads((target / "analysis_report.json").read_text())
        self.assertEqual(report["results"][0]["status"], "FAILED")
        self.assertIn("subtype=b'zzzz'", report["results"][0]["reason"])
        self.assertFalse(list(target.glob("*.mp4")))
