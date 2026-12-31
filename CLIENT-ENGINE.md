# Client-side engine — development branch only

Base: HQ merge 0516f39. Nova V3.1 remains the sole active patch. KilatFrame and V2 remain inactive.

## Implementation and guardrails

- TypeScript modules compiled by Node 22's built-in type stripping (no new download, no bundled FFmpeg). Build emits browser ES modules; Docker includes the same build.
- Original: bounded ISO-BMFF metadata scan, AVC/HEVC sample slices, preserved movie/track clocks, edit lists, codec config, packet bytes and color/HDR signaling. Output contains original AAC, one shared PCE-switch track and one shared LC-only track, 17 silence AUs, and hidden original AAC bytes. Independent reparse and packet comparisons are mandatory; WebCodecs full decode of video and all three audio tracks follows before download. Unlike HQ's FFmpeg remux, the input's clock/chunk layout is retained, so equivalent packet presentation is expected, not universal byte-for-byte equivalence.
- Worker writes batched Blob slices into OPFS where supported. Without OPFS, a 128 MiB bounded output writer fails closed. Metadata cap 16 MiB, 250,000 samples, maximum 4096 top-level boxes, 32 MiB compressed video sample. Temporary files deleted on reset/cancel/error; abrupt browser termination can leave origin-private temporary files pending browser storage eviction.
- Stereo AAC-LC 48 kHz direct; 44.1 kHz original retained, with a separate WebCodecs 48 kHz auxiliary encode. Browser-specific AAC encode/decoder behavior is not yet validated on physical hardware. Linear sample-rate conversion is bounded and not equivalent to FFmpeg's resampler.
- Optimized HEVC input is copied. AVC-to-HEVC and Change Resolution have a conservative SDR BT.709 WebCodecs route, one video encode, explicit selection, strict frame timestamps/count and color checks, no automatic fallback. Encoded intermediate is limited to 96 MiB in memory, so large transforms are not supported yet. Encoder or color mismatch fails closed. HDR/unknown-color transforms and HDR Conversion remain disabled; unverified Main 10 color conversion is not shipped as working code. Original may preserve HDR if actual decoding/validation supports it. Display HDR capability is not used.
- Silent capability probes run per input in a worker. Unsupported options remain visible/locked and resolution options intersect subscription limits. Browser config probes cannot prove sustained encode/decode or thermal performance; runtime validation still mandatory.
- Local route enabled only when the authenticated server host provides an atomic authorization adapter. Existing server processing and existing deployment behavior remain unchanged. The local-authorize endpoint accepts tiny JSON, validates existing Google auth, same-origin, plan and limits, and passes server-verified identity to the adapter. Adapter must enforce expiry, quota reservation/debit, idempotency and concurrency. Production does not wire the adapter. A public browser implementation cannot prevent a determined user from executing copied/modified processing code offline; server controls only official service authorization. The host needs an explicit reservation/settlement policy to preserve first-success trial semantics.
- GPU planner accounts for transfer+queue+GPU times and exposes a provider job lifecycle contract; hard-disabled, no provider, no billing, no network request. Provisioning/real job integration/authorization and cancellation remain future work.

## Validation

Local Linux/Node with synthetic FFmpeg samples, 0.5 s each (not physical phones). Client-port timing includes Blob output assembly and byte comparison only; HQ timing includes Python, FFprobe and full FFmpeg decode. Not equivalent end-to-end speed benchmark.

| Input | Source bytes | Browser-port output bytes | HQ output bytes | Client assembly/validation | HQ complete run |
|---|---:|---:|---:|---:|---:|
| AVC 1080p30 | 933136 | 951663 | 951663 | 31 ms | 1873 ms |
| HEVC 2K60 | 535387 | 554026 | 554026 | 26 ms | 1666 ms |
| AVC 4K60 | 6364259 | 6382906 | 6382906 | 91 ms | 2785 ms |

All three: preserved source video + AAC packet hashes/timing, FFmpeg strict decode of all streams, matching HQ packet results and file sizes. Node process RSS observations ~54.6/54.3/96.2 MB, not peak RAM and not a mobile measurement. A 44.1 kHz fixture with FFmpeg-generated 48 kHz auxiliary passed structural preservation and all-stream FFmpeg decoding; this does not validate native browser normalization. Malformed input, corrupted packets, memory budget and disabled GPU tests pass locally.

CI adds media regressions, authorization tests and browser module/disabled-option smoke tests while retaining prior tests and deployment gates. Synthetic Main 10 HEVC 1080p120 (36 frames) added to regression coverage for original-packet preservation, PQ container signaling and strict decode. Physical low-end Android/iPhone, Safari on real hardware, real-world HDR/Dolby Vision specimens, high-FPS longer clips, real WebCodecs encode/normalize end-to-end, SSIM/VMAF, battery/thermal and TikTok playback remain outstanding. Do not advertise production readiness or merge into HQ/main without approval.

Phase 2 continuation: see [CLIENT-PHASE2.md](CLIENT-PHASE2.md) for the newer implementation and deployment requirements.
