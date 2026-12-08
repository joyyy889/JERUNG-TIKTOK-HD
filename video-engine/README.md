# JERUNG TIKTOK HD — video engine

This isolated Node.js video engine does not modify the existing `studio-web` frontend.

## HQ Engine 2 — experimental timestamp remux (default on this branch)

Clean-room recreation of the observed RTX Fury sample behavior, not its proprietary source code.

- Probe one H.264/HEVC video stream and optionally one AAC audio stream; reject other stream layouts rather than silently encode.
- Stream-copy video/audio using FFmpeg input timestamp scale 2, MP4 video timescale 19200, primary A/V mapping, metadata/chapter removal and faststart.
- Validate video codec, resolution, profile, pixel format, color signaling, rotation, scaled duration/FPS and SHA-256 of every compressed video packet. Verify PTS/DTS relative scaling; fail without publishing on mismatch.
- Report audio packet integrity separately (audio packet changes and playback anomalies are possible). No GPU or re-encode fallback in this mode.
- Existing HDR and resize workflows are unchanged. Existing Jerung modes remain selectable with JERUNG_ENCODE_MODE.
- Input and output stay subject to the existing input-size cap and temporary-file cleanup. No frontend, deployment, or account-policy changes.

```bash
cd video-engine
npm test
npm run optimize -- /path/to/input.mov /path/to/output.mp4
# Switch back to the prior HQ behavior:
JERUNG_ENCODE_MODE=hq-hevc npm run optimize -- input.mp4 output.mp4
```

Observed local FFmpeg 7.1.5 command reproduction on one supplied HEVC Main 10 HLG sample: 1304 identical video packets, video duration 21.748333 -> 43.480000 s, average FPS approximately 59.96 -> 29.99, nominal rate 300, video bitrate 13.33 -> 6.67 Mbps. PTS/DTS matched the reference output to FFprobe's reported precision. Audio duration differs from reference by 1 ms; audio hashes and some container side data are not identical. The samples are not committed. These are command-level results, not proof of behavior on all uploads.

**Research only:** the local playback timeline is intentionally changed, audio may sound wrong, and container Dolby Vision/ambient metadata may be lost or differ by FFmpeg version. Do not enable for customers before testing actual playback and comparing uploaded TikTok renditions. No evidence yet that TikTok skips transcoding or restores original timing.

## HDR Method

Dispatch HDR jobs to the cloud NVIDIA worker and call
`optimizeVideo(input, output, { method: 'hdr' })`, or run:

```bash
npm run optimize -- input.mov output.mp4 --method hdr
```

- SDR is converted in linear light to BT.2020 PQ with SDR reference white mapped to approximately 203 nits. Untagged SDR defaults to limited-range BT.709.
- PQ and HLG use the Smart HDR profile, with a 10% linear-light lift as the initial tuning. HLG uses a 1,000-nit nominal display reference. Dolby Vision and HDR10+ are outside this profile.
- Output is HEVC Main 10, BT.2020 PQ, standard MP4 with `hvc1` and faststart, with a 30-frame GOP target, zero B-frames, adaptive bitrate and audio stream copy. The engine validates codec, profile, color signaling, resolution, frame rate, duration and audio stream count before publishing the file.
- The worker needs FFmpeg built with `zscale`/libzimg and `hevc_nvenc`, and a supported NVIDIA GPU and driver. Color filtering uses the worker CPU and HEVC encoding uses NVENC. For local testing, set `JERUNG_HDR_ENCODER=libx265` explicitly.

Cloud worker provisioning and frontend job dispatch are handled by the application.

## Change Resolution

Dispatch resize jobs to the cloud NVIDIA worker with
`optimizeVideo(input, output, { method: 'resize', resolution: 'hd' })`, or run:

```bash
npm run optimize -- input.mov output.mp4 --method resize --resolution 2k
```

| Option | Landscape bounds | Portrait bounds |
|---|---|---|
| `hd` | 1920 × 1080 | 1080 × 1920 |
| `2k` (QHD) | 2560 × 1440 | 1440 × 2560 |
| `4k` (UHD) | 3840 × 2160 | 2160 × 3840 |

The preset fits the source display aspect ratio inside the selected bounds, with
even dimensions and square pixels. The worker upscales or downscales with FFmpeg
Lanczos scaling on the CPU, then encodes with NVIDIA NVENC. Output is HEVC MP4
with `hvc1`, faststart, adaptive bitrate, a 30-frame GOP target, zero B-frames
and audio stream copy. PQ and HLG retain their color signaling in Main 10.
Use `JERUNG_RESIZE_ENCODER=libx265` for local testing.

## Processing method checks

The integration tests exercise the HQ2 timestamp path, SDR-to-HDR,
Smart HDR, and Change Resolution together. Run the suite with FFmpeg and
FFprobe available. The local checks use libx264 for the source fixture,
libx265 for HDR and resize, and the normal HQ2 timestamp mode for Jerung.

```bash
npm test
# On an NVIDIA worker with zscale and NVENC enabled in FFmpeg:
JERUNG_TEST_NVENC=1 npm test
```

## Processing modes

Select the processing mode using `JERUNG_ENCODE_MODE`:

- `hq-hevc` (previous default): H.264 input is encoded to HEVC with libx265 using a closed 30-frame GOP and zero B-frames. HEVC input (SDR or HDR) is stream-copied with packet and decoded-frame verification. Audio is copied in both paths.
- `remux-first`: preserves the compressed video bitstream using stream-copy/remux. If integrity verification fails, one adaptive x264 fallback is attempted.
- `adaptive`: deliberately re-encodes every input with libx264. This rebuilds the I/P/B frame decisions and GOP layout using per-input settings.

## Adaptive encoding

In HQ HEVC mode, the target video bitrate starts at 80% of the reported source video bitrate, or 0.16 bits per pixel per frame when the source bitrate is unavailable. Resolution and frame rate set the bounds (0.08–0.4 bits per pixel per frame, with a 100 kbps floor). This is a starting heuristic for the experiment.

HQ HEVC writes a standard FFmpeg MP4 with the `hvc1` codec tag and faststart. The experimental custom atom layout (including dual `mdat`) is pending.

In adaptive mode, FFprobe metadata is used to choose a conservative starting CRF and GOP ceiling. The current heuristic considers resolution, nominal frame rate and approximate bits-per-pixel-per-frame. It is a bounded starting-point heuristic, not a claim that the mathematically optimal CRF can be known from metadata alone.

The encoder configures:

- libx264 with CRF selected per input (default range 16–22)
- B-frames enabled (3)
- GOP maximum based on input frame rate (approximately two seconds)
- minimum keyframe interval based on input frame rate (approximately half a second)
- scene-cut keyframe decisions enabled
- closed GOP
- source resolution and frame timing retained (no scaling, `-fps_mode passthrough`)
- audio stream-copy in the adaptive path

Override CRF using `JERUNG_CRF` (0–51), or preset using `JERUNG_X264_PRESET`. CRF is a quality target, not a file-size cap: output may be larger than the source. Lower CRF means higher quality and generally larger files.

## Requirements

- Node.js 20+
- FFmpeg and FFprobe installed and available in PATH
- FFmpeg build with libx265 for HQ conversion and libx264 for the legacy re-encode modes

## Run

```bash
cd video-engine
npm test

# HQ HEVC output
JERUNG_ENCODE_MODE=hq-hevc npm run optimize -- /path/to/input.mp4 /path/to/output.mp4

# Original integrity-first behavior
JERUNG_ENCODE_MODE=remux-first npm run optimize -- /path/to/input.mp4 /path/to/output.mp4

# Force re-encode and rebuild frame/GOP structure
JERUNG_ENCODE_MODE=adaptive npm run optimize -- /path/to/input.mp4 /path/to/output.mp4
```

Environment variables:

| Variable | Default | Purpose |
|---|---:|---|
| `FFMPEG_PATH` | `ffmpeg` | FFmpeg executable |
| `FFPROBE_PATH` | `ffprobe` | FFprobe executable |
| `MAX_INPUT_BYTES` | `157286400` | Maximum input size (150 MiB) |
| `FFMPEG_TIMEOUT_MS` | `900000` | Per-process timeout |
| `JERUNG_ENCODE_MODE` | `timestamp` | `timestamp`, `hq-hevc`, `remux-first` or `adaptive` |
| `JERUNG_CRF` | auto | Optional manual x264 CRF override, 0–51 |
| `JERUNG_X264_PRESET` | `medium` | x264 speed/compression preset |

## Important limits

Re-encoding necessarily changes compressed frame data and may alter visual details. The engine validates resolution, frame rate, duration and audio presence, but these checks do not prove perceptual equivalence. Run visual quality metrics and device playback tests on representative source clips before enabling adaptive mode in production.

This does not guarantee bypassing TikTok's server-side transcoding. No such guarantee is made.

