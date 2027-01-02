# JERUNG TIKTOK HD — video engine

## Native HQ formula routing — V1.4 draft integration

- Jerung Method (Nova V3.1) AVC and HEVC preserve the original video packets, timing, codec configuration, resolution, FPS, HDR and Dolby Vision signaling; mismatches fail closed.
- Input requires one AVC/HEVC video and one stereo AAC track. The original AAC samples and presentation timeline are retained. 48 kHz AAC-LC uses direct packet reuse; 44.1 kHz AAC uses one normalized 48 kHz auxiliary encode, shared by two tracks. Both use the same 17-packet V3.1 tail.
- Native HDR and Upscale retain their existing transform encoders and apply NEW JERUNG MDAT V1.4 once to the unpatched transformed core. Compatible 44.1/48 kHz stereo AAC-LC is copied during the transform; other audio is normalized. V1.4 then prepares one 44.1 kHz primary, codes one shared 48 kHz AUX sequence, and runs the authoritative validation. The browser candidate is isolated, not active (see [WASM parity lab](wasm-v14/README.md)).
- V2 and KilatFrame are inactive R&D code, not fallbacks. Explicit V0 remains a compatibility alias for Jerung Method; other variants are rejected. No environment setting can select another patch.
- Python 3, FFmpeg and FFprobe must be installed. For native HDR/resize also install `python3 -m pip install -r video-engine/src/new-jerung-v14/requirements.txt`. All three audio tracks and video must decode locally. TikTok playback and delivered quality still need actual uploads.

```bash
npm --prefix video-engine run optimize -- input.mov output.mp4 --method jerung
npm --prefix video-engine test
```

This isolated Node.js video engine does not modify the existing `studio-web` frontend.

## HDR Method

Dispatch HDR jobs to the cloud NVIDIA worker and call
`optimizeVideo(input, output, { method: 'hdr' })`, or run:

```bash
npm run optimize -- input.mov output.mp4 --method hdr
```

- SDR is converted in linear light to BT.2020 PQ with SDR reference white mapped to approximately 203 nits. Untagged SDR defaults to limited-range BT.709.
- PQ and HLG use the Smart HDR profile, with a 10% linear-light lift as the initial tuning. HLG uses a 1,000-nit nominal display reference. Dolby Vision and HDR10+ are outside this profile.
- Output is HEVC Main 10, BT.2020 PQ, standard MP4 with `hvc1` and faststart, with native NEW JERUNG V1.4 finalization.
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
with `hvc1`, faststart and native NEW JERUNG V1.4 finalization. PQ and HLG retain their color signaling in Main 10.
Use `JERUNG_RESIZE_ENCODER=libx265` for local testing.

## Native V1.4 post-conversion finalization

HDR and resize encode once with the existing adaptive bitrate, half-second GOP
target and zero B-frames. Resize scales the source-based bitrate estimate by
the target-to-source pixel ratio. Presentation timestamps and A/V sync are checked
against the source; V1.4 preserves decoded pictures and normalized coded samples, removes only verified redundant HEVC parameter sets, and validates every audio stream and MP4 reference.
A previously validated three-track output may be used as a new transform input; old shared AUX tracks are discarded by the existing transform logic and V1.4 runs once on the new two-track HEVC core. Unsupported or invalid inputs fail without a different patch. No production client or server route is changed.

## Historical R&D profiles (inactive)

The following sections document experimental code retained for future research.
They are not selectable through the active optimizer or CLI.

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

Historical reconstruction notes only. KilatFrame V1–V6 source is retained in
`src/kilatframe.js` for research, and Nova V2 is retained behind an explicit internal
Python research argument; neither is exposed through the active optimizer.
The legacy comparison and encoder helpers remain inactive.

- H.264 uses the existing adaptive HEVC bitrate, a closed GOP of up to 30 frames and zero B-frames. When packet timestamps establish integer CFR, the MP4 track timescale is set to that FPS. Other input timing uses the existing muxer selection.
- HEVC uses strict stream copy. The engine verifies per-track packet bytes and timestamps, codec configuration, signaled color and Dolby Vision information, and decoded video frames. FFmpeg is explicitly instructed to write Dolby Vision configuration when present. Unsupported or changed input is rejected. This path supports one video track and rejects dual-layer layouts with multiple video tracks.

| Variant | Structure |
| --- | --- |
| V0 | Historical Nova alias (now V3.1 only) |
| V1 | Duplicate the visible MOOV in a FREE box of size `MOOV_size + 20` |
| V2 | Append a 68-byte MDAT containing four 15-byte AAC-LC silence access units. The active sample table still uses the original audio. |
| V3 | Apply V1 and V2. Position the primary media so its chunk offsets shift by `2 × MOOV_size + 64`. |
| V4 | Reference reconstruction: adaptive HEVC core, 1000 movie timescale, rational DTS interleaving, four AAC silence replacements, secondary MDAT and relative MOOV shadow. |


V1–V3 retain the legacy patch layout. V4 uses the two paired 60 FPS KilatFrame references: H.264 -> HEVC targets 57.315% of reported source bitrate (an experimental estimate, not a guaranteed bitrate), a half-second closed GOP, zero B-frames, and timestamp passthrough (no forced CFR); use the FPS clock only for verified exact integer CFR, otherwise retain the source clock. V4 HEVC uses native binary remux directly from the original input, preserving the original media clock, video sample description and payload. Supported QuickTime AAC entries are normalized to ISO MP4 without audio re-encoding. Unsupported layouts fail closed. Movie timescale is 1000. Source color signaling and display orientation are preserved deliberately; the observed H.264 physical rotation and color conversion are not reproduced by relabeling metadata.

V4 merges the two tracks by exact rational decode time, preserving each track's sample order. It requires a single HEVC video and a single 48 kHz stereo AAC-LC audio track, with more than four packets. Four final AAC packets are replaced by a 15-byte stereo AAC-LC digital-silence packet, and the sample table retains the core's sample count and timing. The second MDAT is 68 bytes. The first FREE contains the MOOV child-box bytes with offsets relative to the primary MDAT payload plus 20 zero bytes; a second empty FREE precedes the primary MDAT. Active offsets are absolute. The engine validates media bounds, sample bytes, timing tables and decoder success before publishing. It rejects unsupported sample tables rather than corrupting the output.

The historical experimental comparison helper includes comparison.fields with original value, processed value, signed delta, percentage change and status for every reported metric. Percent change = 100 * (processed - original) / original; zero/unknown denominators are null. The report includes increased, decreased and changed fields, original and final box layouts, and local decode status. It does not claim TikTok-side verification.

Reference observations (not fixed output targets): H.264 video chunks 6 -> 256 (+4166.67%), HEVC 47 -> 1019 (+2068.09%), H.264 video bitrate 32,197,886 -> 18,454,216 bps (-42.685%), and total file size 22,319,135 -> 12,878,252 bytes (-42.2995%). HEVC total file size 37,004,633 -> 36,798,572 bytes (-0.5569%). Actual output depends on input and encoder. The observed removal of one H.264 source audio packet is not forced; preserve the remuxed sample count and report it. V4 uses FFmpeg for the existing codec core and local decode verification; the binary repacking itself is Node.js without re-encoding.

Run V4 on representative clips and manually check playback and delivered TikTok streams. No universal transcoding bypass has been established.


### V4 stability update

H.264 never uses forced CFR duplication/drop; the final video sample count and presentation timestamps are checked against source. The native HEVC route preserves the entire video stsd and all media sample timing/configuration tables, including Dolby Vision. Movie and track presentation durations and edit-list segment durations are rescaled to 1000 ticks/s with cumulative rounding; media times and rates remain unchanged. The audio tail still replaces exactly four AAC packets without altering their timing. Final output must pass structural sample checks, presentation timeline checks, packet/configuration checks, decoded frame comparison and strict A/V decoding before publication. Unsupported or incompatible layouts fail with a diagnostic; no transcoding bypass guarantee.

Regression tests cover ordinary H.264 and HEVC files; run the actual Dolby Vision MOV and jittered H.264 reference files separately before deployment.

## Fractional presentation timing and full-range compatibility

Transform and Nova remux movie clocks are chosen from exact rational presentation
starts (including the 98.8 ms delayed video fixture). Original compatible AAC is
packet- and timestamp-checked before finalization. Full-range 8-bit HEVC may be
reported as `yuvj420p` by FFprobe: this alias is accepted only when both source
and output are explicitly full range; 10-bit and color signaling checks remain
strict. Large Nova outputs use a bounded extended probe when the initial probe
does not reach the original AAC track. Existing HDR/resize GPU defaults remain
unchanged; local CPU testing uses the documented `libx265` overrides.

Historical Nova V3.1 results (before this draft integration): a reused 1080p60 sample (330 frames, 48 kHz AAC) was validated using the prior
HDR, 2K and 4K encoded video packets plus the original AAC packets, recovered by
stream copy. All outputs preserved their transformed video packet hashes and
original 261 AAC samples, exact presentation timestamps and A/V sync; all three
passed Nova V3.1 and strict all-track FFmpeg decode. Patch-only wall times were
6.275, 6.195 and 9.198 seconds respectively (local CPU environment, not GPU
encode or production benchmarks). Actual TikTok playback remains untested.
