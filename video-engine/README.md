# JERUNG TIKTOK HD — video engine

This isolated Node.js video engine does not modify the existing `studio-web` frontend.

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

## Processing modes

Select the processing mode using `JERUNG_ENCODE_MODE`:

- `hq-hevc` (default): H.264 input is encoded to HEVC with libx265 using a closed 30-frame GOP and zero B-frames. HEVC input (SDR or HDR) is stream-copied with packet and decoded-frame verification. Audio is copied in both paths.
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
npm run optimize -- /path/to/input.mp4 /path/to/output.mp4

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
| `JERUNG_ENCODE_MODE` | `hq-hevc` | `hq-hevc`, `remux-first` or `adaptive` |
| `JERUNG_CRF` | auto | Optional manual x264 CRF override, 0–51 |
| `JERUNG_X264_PRESET` | `medium` | x264 speed/compression preset |

## Important limits

Re-encoding necessarily changes compressed frame data and may alter visual details. The engine validates resolution, frame rate, duration and audio presence, but these checks do not prove perceptual equivalence. Run visual quality metrics and device playback tests on representative source clips before enabling adaptive mode in production.

This does not guarantee bypassing TikTok's server-side transcoding. No such guarantee is made.


## HQ1 KilatFrame reconstruction

Run the standard HQ1 engine from the repository root with Node.js 20+, FFmpeg and FFprobe on PATH. FFmpeg must include libx265 for the H.264 input path.

```bash
npm --prefix video-engine run optimize -- input.mp4 hq1-v0.mp4
npm --prefix video-engine run optimize -- input.mp4 hq1-v4.mp4 --kilatframe V4
npm --prefix video-engine test
```

An explicit `--kilatframe V1` through `V4` enables the experimental patch after the HQ1 core succeeds. V0 is the default. The HDR and resize modes retain their original entry points. Patch variants are available only with the HQ HEVC profile.

- H.264 uses the existing adaptive HEVC bitrate, a closed GOP of up to 30 frames and zero B-frames. When packet timestamps establish integer CFR, the MP4 track timescale is set to that FPS. Other input timing uses the existing muxer selection.
- HEVC uses strict stream copy. The engine verifies per-track packet bytes and timestamps, codec configuration, signaled color and Dolby Vision information, and decoded video frames. FFmpeg is explicitly instructed to write Dolby Vision configuration when present. Unsupported or changed input is rejected. This path supports one video track and rejects dual-layer layouts with multiple video tracks.

| Variant | Structure |
| --- | --- |
| V0 | Unpatched HQ1 core output |
| V1 | Duplicate the visible MOOV in a FREE box of size `MOOV_size + 20` |
| V2 | Append a 68-byte MDAT containing four 15-byte AAC-LC silence access units. The active sample table still uses the original audio. |
| V3 | Apply V1 and V2. Position the primary media so its chunk offsets shift by `2 × MOOV_size + 64`. |
| V4 | Rebuild the AAC chunk mapping for the last four samples while applying V3. Keep their original timestamp entries and reference the four new samples. |

The patcher checks ordinary, unfragmented input generated by the core. It validates sample sizes, time and sync tables, chunk mapping, self-contained references, and every chunk's MDAT bounds before patching and validates the result again before publishing. Combined variants use an additional FREE padding box to realize the measured offset. The formula uses the **resulting visible MOOV size**, including any V4 table changes. The hidden MOOV is byte-identical to that visible MOOV. V2–V4 require a first AAC-LC mono or stereo track, and V4 requires exactly one audio track with at least four samples. Files over 512 MiB before patching are rejected.

The original KilatFrame files and audio replacement payloads were unavailable for byte-level comparison. This implementation uses valid AAC-LC silence and the supplied container geometry. Use the HQ3 variant runner for a ZIP of both engine families and FFmpeg A/V decode, timing, HDR and packet analysis.
