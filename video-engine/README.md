# JERUNG TIKTOK HD — video engine

## JERUNG HD Signature Detection experiment

The automatic Jerung Method adds MP4 movie tags `encoder=JERUNG HD` and
`comment=JHD-HQ-V1` after the existing Nova V2 or V4 formula finishes.
The signing step adjusts the absolute chunk addresses for the new metadata
and updates the V4 relative shadow. It copies the complete MDAT bytes.
HDR enhancement, resize and legacy V1–V3 experiments do not add these tags.

From the repository root with Node 20+ and FFprobe on PATH, run

```sh
node video-engine/src/check-signature.js output.mp4
node video-engine/src/check-signature.js tikwm-download.mp4 --details
```

- `Jerung HD Optimized` requires both exact FFprobe tags, compatible streams
  and a recognized HQ structure. Nova uses the original AAC tail chunk and
  two shared AAC tables. V4 uses a relative MOOV shadow and the 68-byte
  secondary MDAT with four referenced AAC samples.
- `Other` means a readable MP4 failed the combined match.
- `Unknown` means the evidence was insufficient, including a failed probe,
  incomplete file, unsupported container or the parser's 512 MiB limit.

For a TikTok round trip, check the original upload and the corresponding
TikWM download separately with `--details`. Record the rendition, both tags
and the detected pattern. A remux or transcode can remove any of them.
This marker is reproducible and cannot authenticate ownership or prove
that TikTok retained the uploaded quality.

## Jerung Method — automatic codec routing

Omit `--kilatframe` (or leave the JavaScript option undefined) for automatic routing. The engine uses the existing input probe. No frontend selector or GPU is required for these paths.

- H.264/AVC uses Vague Nova V2 with video stream copy.
- HEVC with one 48 kHz stereo AAC-LC track and no extra streams uses KilatFrame V4 native copy. V4 changes the audio tail. Its container and integrity checks still apply.
- Other HEVC audio layouts go through the existing Nova checks, including support for 44.1 kHz stereo AAC. Nova requires one H.264/HEVC video and one stereo AAC track. Unsupported input or validation failures stop the job without retrying another engine.

Explicit V0 still forces Nova. Explicit V1–V4 retain their original behavior. Python 3, FFmpeg and FFprobe must be available.

```bash
npm --prefix video-engine run optimize -- input.mov output.mp4 --method jerung
npm --prefix video-engine test
```

HDR and Upscale retain their encoder settings and V4 finalization. Passing local validation does not guarantee TikTok HD delivery.


This isolated Node.js video engine does not modify the existing `studio-web` frontend.

## HDR Method

Dispatch HDR jobs to the cloud NVIDIA worker and call
`optimizeVideo(input, output, { method: 'hdr' })`, or run:

```bash
npm run optimize -- input.mov output.mp4 --method hdr
```

- SDR is converted in linear light to BT.2020 PQ with SDR reference white mapped to approximately 203 nits. Untagged SDR defaults to limited-range BT.709.
- PQ and HLG use the Smart HDR profile, with a 10% linear-light lift as the initial tuning. HLG uses a 1,000-nit nominal display reference. Dolby Vision and HDR10+ are outside this profile.
- Output is HEVC Main 10, BT.2020 PQ, standard MP4 with `hvc1` and faststart, with shared V4 finalization.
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
with `hvc1`, faststart and shared V4 finalization. PQ and HLG retain their color signaling in Main 10.
Use `JERUNG_RESIZE_ENCODER=libx265` for local testing.

## Shared V4 finalization

HDR and resize encode once with the HQ1 V4 adaptive bitrate, a half-second GOP
target and zero B-frames. Resize scales the source-based bitrate estimate by
the target-to-source pixel ratio. The video encoder follows source
presentation timestamps, including variable frame timing.

V4 requires exactly one audio track and more than four encoded audio packets.
The transform copies compatible 48 kHz stereo AAC-LC or converts the audio
to that format during the video encode. The output contains the video and
audio tracks. Chapter tracks are omitted.

After encoding, the V4 binary patch repacks the MP4 and replaces four AAC
tail packets with silence. Before publishing, the engine validates sample
bytes and timing tables, checks the presentation timeline and frame count,
compares A/V sync at both ends, and decodes the final file with FFmpeg.

## Processing modes

The following legacy profiles do not select the automatic Jerung route. Configure legacy encoding using `JERUNG_ENCODE_MODE`:

- `hq-hevc` (default): H.264 input is encoded to HEVC with libx265 using a closed 30-frame GOP and zero B-frames. HEVC input (SDR or HDR) is stream-copied with packet and decoded-frame verification. Audio is copied in both paths.
- `remux-first`: preserves the compressed video bitstream using stream-copy/remux. If integrity verification fails, one adaptive x264 fallback is attempted.
- `adaptive`: deliberately re-encodes every input with libx264. This rebuilds the I/P/B frame decisions and GOP layout using per-input settings.

## Adaptive encoding

In HQ HEVC mode, the target video bitrate starts at 80% of the reported source video bitrate, or 0.16 bits per pixel per frame when the source bitrate is unavailable. Resolution and frame rate set the bounds (0.08–0.4 bits per pixel per frame, with a 100 kbps floor). This is a starting heuristic for the experiment.

HQ HEVC writes a standard FFmpeg MP4 with faststart. V4 adds the reference-inspired binary layout described below.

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
npm --prefix video-engine run optimize -- input.mp4 hq1-v0.mp4 --kilatframe V0
npm --prefix video-engine run optimize -- input.mp4 hq1-v4.mp4 --kilatframe V4
npm --prefix video-engine test
```

An explicit `--kilatframe V1` through `V4` enables the experimental patch after the HQ1 core succeeds. Omitting the variant selects automatic routing. HDR and resize always use V4. V1 through V3 are available with the HQ HEVC profile.

- H.264 uses the existing adaptive HEVC bitrate, a closed GOP of up to 30 frames and zero B-frames. When packet timestamps establish integer CFR, the MP4 track timescale is set to that FPS. Other input timing uses the existing muxer selection.
- HEVC uses strict stream copy. The engine verifies per-track packet bytes and timestamps, codec configuration, signaled color and Dolby Vision information, and decoded video frames. FFmpeg is explicitly instructed to write Dolby Vision configuration when present. Unsupported or changed input is rejected. This path supports one video track and rejects dual-layer layouts with multiple video tracks.

| Variant | Structure |
| --- | --- |
| V0 | Vague Nova V2 (explicit override) |
| V1 | Duplicate the visible MOOV in a FREE box of size `MOOV_size + 20` |
| V2 | Append a 68-byte MDAT containing four 15-byte AAC-LC silence access units. The active sample table still uses the original audio. |
| V3 | Apply V1 and V2. Position the primary media so its chunk offsets shift by `2 × MOOV_size + 64`. |
| V4 | Reference reconstruction: adaptive HEVC core, 1000 movie timescale, rational DTS interleaving, four AAC silence replacements, secondary MDAT and relative MOOV shadow. |


V1–V3 retain the legacy patch layout. V4 uses the two paired 60 FPS KilatFrame references: H.264 -> HEVC targets 57.315% of reported source bitrate (an experimental estimate, not a guaranteed bitrate), a half-second closed GOP, zero B-frames, and timestamp passthrough (no forced CFR); use the FPS clock only for verified exact integer CFR, otherwise retain the source clock. V4 HEVC uses native binary remux directly from the original input, preserving the original media clock, video sample description and payload. Supported QuickTime AAC entries are normalized to ISO MP4 without audio re-encoding. Unsupported layouts fail closed. Movie timescale is 1000. Source color signaling and display orientation are preserved deliberately; the observed H.264 physical rotation and color conversion are not reproduced by relabeling metadata.

V4 merges the two tracks by exact rational decode time, preserving each track's sample order. It requires a single HEVC video and a single 48 kHz stereo AAC-LC audio track, with more than four packets. Four final AAC packets are replaced by a 15-byte stereo AAC-LC digital-silence packet, and the sample table retains the core's sample count and timing. The second MDAT is 68 bytes. The first FREE contains the MOOV child-box bytes with offsets relative to the primary MDAT payload plus 20 zero bytes; a second empty FREE precedes the primary MDAT. Active offsets are absolute. The engine validates media bounds, sample bytes, timing tables and decoder success before publishing. It rejects unsupported sample tables rather than corrupting the output.

The CLI JSON now includes comparison.fields with original value, processed value, signed delta, percentage change and status for every reported metric. Percent change = 100 * (processed - original) / original; zero/unknown denominators are null. The report includes increased, decreased and changed fields, original and final box layouts, and local decode status. It does not claim TikTok-side verification.

Reference observations (not fixed output targets): H.264 video chunks 6 -> 256 (+4166.67%), HEVC 47 -> 1019 (+2068.09%), H.264 video bitrate 32,197,886 -> 18,454,216 bps (-42.685%), and total file size 22,319,135 -> 12,878,252 bytes (-42.2995%). HEVC total file size 37,004,633 -> 36,798,572 bytes (-0.5569%). Actual output depends on input and encoder. The observed removal of one H.264 source audio packet is not forced; preserve the remuxed sample count and report it. V4 uses FFmpeg for the existing codec core and local decode verification; the binary repacking itself is Node.js without re-encoding.

Run V4 on representative clips and manually check playback and delivered TikTok streams. No universal transcoding bypass has been established.


### V4 stability update

H.264 never uses forced CFR duplication/drop; the final video sample count and presentation timestamps are checked against source. The native HEVC route preserves the entire video stsd and all media sample timing/configuration tables, including Dolby Vision. Movie and track presentation durations and edit-list segment durations are rescaled to 1000 ticks/s with cumulative rounding; media times and rates remain unchanged. The audio tail still replaces exactly four AAC packets without altering their timing. Final output must pass structural sample checks, presentation timeline checks, packet/configuration checks, decoded frame comparison and strict A/V decoding before publication. Unsupported or incompatible layouts fail with a diagnostic; no transcoding bypass guarantee.

Regression tests cover ordinary H.264 and HEVC files; run the actual Dolby Vision MOV and jittered H.264 reference files separately before deployment.
