# JERUNG HQ3 R&D Lab

HQ3 compares the byte-identical Original Video benchmark, HQ1 V0–V4, and the original HQ2 engine. The workbench selects Original Video and HQ1 V0 by default. Choosing an HQ1 patch or running the terminal matrix opts into the experiments.

## Codespaces

Create or update a Codespace from `jerung-hq-engine-3`. The dev container installs FFmpeg, FFprobe, and Info-ZIP and includes Node.js 24. Rebuild the container if the tools are absent. Local Linux uses the same tools and needs an FFmpeg build with libx265.

Test all seven outputs from the same MP4 or MOV with one command from the repository root:

```bash
npm run test:kilatframe -- /path/to/source.mp4 /tmp/kilatframe-results.zip
```

Omit the ZIP path to create a timestamped ZIP in the current directory. The path must be new. The archive includes published MP4s, `summary.json`, `source-analysis.json`, and one JSON analysis or failure log per variant. Download the ZIP from the Codespaces file explorer or choose a workspace path for easier access. Variants that fail to generate files return a nonzero exit code after export. Generated files stay available even when playback validation fails. Web ZIP downloads include diagnostics for every selected method, including generation failures.

For the private web workbench, run `npm start`, then open the forwarded HTTPS port **3000** from **Ports**. Safari requires the GitHub account with access to the Codespace. The workbench retains segmented uploads, a sequential test queue, previews, history, same-source reuse and output downloads. The terminal command exports the detailed analysis with the media.

## Engine cores

- **HQ1** retains its adaptive-bitrate H.264-to-HEVC and strict HEVC stream-copy paths. H.264 encoding uses a closed 30-frame GOP, zero B-frames and video track timescale equal to FPS when packet timestamps establish integer CFR. HEVC verifies per-track packets and timestamps, codec configuration, HDR and Dolby Vision signaling, and decoded frames. Multitrack dual-layer HEVC is rejected.
- **HQ2** uses its original timestamp module. It copies the primary video and optional AAC and changes playback duration and video FPS. HQ3 checks its decoded cadence against half of the source rate, the expected result of its original 2× timestamp scaling.
- Each engine runs once per source for the terminal matrix or a web run. V1–V4 independently patch the same HQ1 V0 output.

## Container variants

| Variant | Hidden MOOV | Secondary MDAT | Audio sample table |
| --- | --- | --- | --- |
| V0 | — | — | Unpatched HQ1 output |
| V1 | FREE of size `MOOV_size + 20` | — | Original audio samples |
| V2 | — | 68 bytes | Four valid AAC-LC silence units are present and unreferenced |
| V3 | FREE of size `MOOV_size + 20` | 68 bytes | Same audio mapping as V2 |
| V4 | FREE of size `MOOV_size + 20` | 68 bytes | Redirect the last four AAC samples to the new access units, preserving timestamp entries |

The hidden box contains a complete duplicate of the final visible MOOV. V3 and V4 use an additional FREE box to make the measured primary chunk offset delta `(2 × MOOV_size) + 64`. The secondary MDAT is an 8-byte header plus four 15-byte samples. The patcher validates the actual sample and timing tables and chunks before modifying the container and verifies all resulting offsets before writing it.

V2–V4 require mono or stereo AAC-LC. V4 requires a single audio track with at least four samples. The patcher rejects unsupported structures such as fragmentation, external references, encryption, overlapping chunks, and pre-patch media over 512 MiB. This reconstruction uses AAC-LC silence for the replacement experiment. The original KilatFrame payload was unavailable for byte-level comparison.

## Evidence and test results

The report includes video and audio decoder outcomes, packet and codec configuration hashes, decoded video hashes, FPS, frame count, timestamps and GOPs, A/V offsets, HDR and Dolby Vision side data, top-level boxes, and per-track chunk offsets. FPS validation uses the decoded presentation interval from the first to last frame. This avoids counting the final frame's duration in the cadence check. The report still includes decoded average FPS for playback duration and FFprobe's declared rates. HQ1 treats a difference above 0.01 and up to 0.1 FPS as a warning when decoded frame count, duration and packet timestamps pass. Larger FPS differences, changes in frame count, and invalid duration or timestamps are flagged. The HQ2 validator still checks its original expected half-speed cadence. V1–V4 are also compared with HQ1 V0. V4 verifies the audio prefix up to the last four packets and the original audio timeline.

The seven-output matrix was tested on a 320×240, 30 FPS H.264/AAC MP4. The benchmark matched the source byte for byte. HQ1 V0–V4 decoded at a 30 FPS cadence. Original HQ2 decoded at the expected 15 FPS cadence. All outputs decoded successfully. HQ1's patched outputs retained the V0 video packet hashes, decoded video and video timing. V4 changed the last four audio packets and passed audio decoding. HQ1 strict HEVC also passed real Dolby Vision Profile 5 and 8.1 fixtures. [MP4 test footage](https://raw.githubusercontent.com/mdn/learning-area/main/html/multimedia-and-embedding/video-and-audio-content/rabbit320.mp4) · [Dolby Vision fixtures](https://fate-suite.ffmpeg.org/mov/)

```bash
HQ3_TEST_VIDEO=/path/to/source.mp4 npm test
npm --prefix video-engine test
```

No TikTok transcoding or playback behavior is inferred from the container formulas. Private web jobs continue to store history in `hq3/data/` and clear media after 14 days by default. Prior runs remain available as archived records. TikTok observation tools are separate from the optimization methods.

## Standalone Python binary experiments

The binary experiment runner is separate from the workbench and the HQ1/HQ2 engines. It uses Python 3.10 or later and the standard library for parsing, patching, validation and ZIP export. It never invokes FFmpeg or FFprobe. In a Codespace on this branch, run from the repository root:

```bash
python3 hq3_experiment.py input.mp4
```

This runs the nine methods independently on the same original snapshot. A MOV keeps its `.mov` extension. Find `00_original`, the accepted numbered outputs, `analysis_report.json`, `comparison_report.txt`, `validation_report.txt` and `jerung-hq3-experiment-results.zip` in `jerung-hq3-experiment-results/`. Use a fresh directory for a repeated run. Individual methods retain their normal file numbers.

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

The integrity validator checks every encoded sample SHA-256 by track and index, rational DTS and composition offsets, sample durations, edit lists, keyframes, codec and HDR/Dolby Vision data, and chunk bounds. Reports show the original and output atom positions, candidate results, box changes, exact rates and timescales, and sample and chunk counts. If the method produces byte-identical output, it reports `NO_CHANGE`. Failed and unsupported outputs are excluded from the ZIP and recorded in the reports. Their presence makes the command exit nonzero after export.

The supported profile is a self-contained, unfragmented MP4 or MOV with one H.264 or HEVC video track, optional AAC, one MDAT, and one codec description per track. Complex edits, unknown position-sensitive boxes or extensions, unsupported sample groupings, encryption and external references are rejected. The parser accepts up to one million samples and eight tracks. For independent decoding, the runner can use system GStreamer with `qtdemux`, H.264 `openh264dec` or HEVC `libde265dec`, and AAC `faad` when audio is present, plus the corresponding parser plugins. If these tools or plugins are absent, playback is reported as `PENDING`. An independent decode pass establishes decoder acceptance. Real-time playback smoothness and TikTok transcoding behavior require separate tests.
