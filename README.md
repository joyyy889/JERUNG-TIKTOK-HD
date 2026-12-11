# JERUNG HQ3 R&D Lab

The HQ3 workbench offers twelve methods: the Original Video benchmark, JERUNG HQ1 V5, the nine binary experiments listed below, and the opt-in Vague Nova experiment. Only Original Video is selected by default. Each selected method starts from the same original upload.

## Codespaces

Update the `jerung-hq-engine-3` Codespace and start the lab from the repository root. The dev container installs Python 3, FFmpeg, FFprobe, and Info-ZIP and provides Node.js 24.

```bash
git pull --ff-only
npm start
```

Open the private HTTPS URL for port **3000** from **Ports**. Upload an MP4 or MOV, select individual methods or use **Select all** and **Deselect all**, then run the selection. HQ3 displays processing stages and separate validation status. **Download all as ZIP** exports every completed video and the diagnostics for all selected methods. Prior runs are available in history.

Run the same twelve-method registry and export from the terminal with:

```bash
npm run test:kilatframe -- /path/to/source.mp4 /tmp/hq3-results.zip
```

Use a new ZIP path. The archive includes the output media, a summary, source analysis, and one diagnostic report per selected method.

## Engine routing and validation

- **Original Video** keeps a compatible MP4 byte-identical. A compatible MOV is exported as a lossless MP4 benchmark, with the stored source left unchanged.
- **JERUNG HQ1 V5** runs HQ1 with source video timescale preservation, then repacks encoded samples by decode timeline. V5 writes a headerless relative MOOV shadow with 20 trailing zero bytes, one empty FREE box, and a 68-byte secondary MDAT containing four decoder-compatible 15-byte AAC replacement samples. It preserves baseline STTS/CTTS/ELST rather than guessing new timestamps, requires one mono/stereo AAC-LC track, and verifies actual and relative sample offsets. Interleaving is a heuristic and TikTok upload success is not established. V4 remains in the legacy engine code, but is no longer an executable HQ3 registry choice. Test with `HQ3_V5_TEST_VIDEO=/path/to/input.mov npm test`.
- **Binary experiments** call the same Python implementation as the standalone runner. Their structural and sample-integrity checks run in Python. An invalid binary artifact is excluded from downloads. If no independent decoder is present, playback remains pending. Every exported result is a validated MP4. The binary methods normalize compatible MOV container metadata, including file brands, local references, QuickTime URL or alias data handlers, and QuickTime AAC wrappers, and verify samples and timing before patching. Unsupported conversion produces a failure report without a video. Archived MOV results require a rerun to generate downloadable MP4s.

The source preview, HQ1, and optional post-upload checkpoint analysis continue to use the workbench media tools. HQ2 and the other HQ1 variants are no longer executable from the HQ3 registry; existing history remains available.

```bash
HQ3_TEST_VIDEO=/path/to/source.mp4 npm test
npm --prefix video-engine test
```

## Vague Nova experiment (V2)

The existing **JERUNG Vague Nova — Experimental** method now uses formula V2.
The method ID remains `vague-nova`; no additional registry entry is added.

- Stream-copy H.264/HEVC, retaining exact rational packet timing and HDR/Dolby
  Vision signaling. Increase small video clocks by powers of two until at least
  10,000 ticks/s (600 becomes 19,200; 1,000,000 stays unchanged).
- Generate one 48 kHz AAC stream with 18 frames of padding (18,432 PCM samples,
  384 ms), and normalize the final 18 sample durations to 1024 ticks each.
- Select AAC target bitrate using a bounded source-bitrate heuristic, 320–352 kbps.
- Preserve all original AAC access units, retain a physically duplicated copy
  interleaved with media, and reference a contiguous original-audio copy.
- Enable the two added tracks, sharing their sample offsets. Apply the second
  AAC sample description to the last eight samples and normalize their edit list.
- Rebuild the fast-start MP4 and reject packet, timing, signaling, shared-offset
  or decoder validation failures.

The adaptive rules are experimental approximations based on two reference
files, not a recovered universal algorithm. Original audio sample count is
preserved rather than unconditionally adding a synthetic packet. The resulting
chunk counts and AAC bitrate need not match the reference exactly. Preserving
Dolby Vision intentionally differs from the observed reference MOV conversion.
Full regression and real TikTok uploads are required before claiming success.

```bash
python3 -m hq3.vague_nova input.mov output.mp4
HQ3_NOVA_TEST_VIDEO=/path/to/input.mov npm test
npm --prefix video-engine test
```

## Standalone Python binary experiments

The standalone runner uses the same binary methods as the workbench and runs independently of HQ1 and HQ2. It uses Python 3.10 or later and the standard library for parsing, patching, validation and ZIP export. It never invokes FFmpeg or FFprobe. In a Codespace on this branch, run from the repository root:

```bash
python3 hq3_experiment.py input.mp4
```

This runs the nine methods independently on the same original snapshot. The original input is unchanged. Compatible MOV inputs are converted losslessly, and every exported video uses `.mp4`. Find `00_original`, the accepted numbered outputs, `analysis_report.json`, `comparison_report.txt`, `validation_report.txt` and `jerung-hq3-experiment-results.zip` in `jerung-hq3-experiment-results/`. Use a fresh directory for a repeated run. Individual methods retain their normal file numbers.

```bash
python3 hq3_experiment.py input.mov --method shift_d --method canonical_b \
  --canonical-run-length 4 --output-dir experiment-d
HQ3_BINARY_TEST_VIDEO=/path/to/compatible.mov python3 -m unittest hq3.test_binary_experiments
```

| Output | Binary transformation |
| --- | --- |
| `01_matrix_c` | Move MOOV ahead of MDAT and insert a 1 MiB FREE box immediately before MDAT. Evaluate internal FREE padding and optional box reorder candidates, select the structurally valid advanced candidate with the lowest estimated risk, and use the standard external layout if neither advanced candidate passes. The entire MDAT payload must match. |
| `02_shift_a` to `05_shift_d` | Multiply each media clock by 2, 4, 8 or 16. Rescale MDHD, STTS, CTTS, ELST media time and CSLG exactly. Preserve the movie clock and empty edit sentinel. Promote field versions where supported and reject overflow elsewhere. |
| `06_interleave_a` to `08_interleave_c` | Group video samples into chunks of 12, 4 or 1 and place audio chunks based on the original movie-relative decode timeline. Rebuild STSC and chunk offsets. The MDAT layout can change while each encoded sample remains intact. |
| `09_canonical_b` | Split STTS and CTTS runs into groups of at most eight samples by default. Change this with `--canonical-run-length`. |

The integrity validator checks every encoded sample SHA-256 by track and index, rational DTS and composition offsets, sample durations, edit lists, keyframes, codec and HDR/Dolby Vision data, and chunk bounds. Reports show the original and output atom positions, candidate results, box changes, exact rates and timescales, and sample and chunk counts. If the method produces byte-identical output, it reports `NO_CHANGE`. Failed outputs (including unsupported lossless conversions) are excluded from the ZIP and recorded in the reports. Their presence makes the command exit nonzero after export.

The supported profile is a self-contained, unfragmented MP4 or MOV with one H.264 or HEVC video track, optional AAC, one MDAT, and one codec description per track. QuickTime track aperture metadata (`tapt`, including `clef`, `prof`, and `enof`) is validated and preserved. Sample descriptions may point to any declared local `url ` or QuickTime `alis` reference. Complex edits, unknown position-sensitive boxes or extensions, unsupported sample groupings, encryption and external references are rejected. The parser accepts up to one million samples and eight tracks. For independent decoding, the runner can use system GStreamer with `qtdemux`, H.264 `openh264dec` or HEVC `libde265dec`, and AAC `faad` when audio is present, plus the corresponding parser plugins. If these tools or plugins are absent, playback is reported as `PENDING`. An independent decode pass establishes decoder acceptance. Real-time playback smoothness and TikTok transcoding behavior require separate tests.
