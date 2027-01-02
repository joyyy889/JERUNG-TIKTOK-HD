# Initial integration evidence — BLOCKED for client activation

Base main: `5402ed08d58b9379c353930a5d195fbb02190522`.
The core Python modules, requirements and unit test were copied byte-for-byte
from the owner-tested standalone V1.4 source archive. No private media or
compiled runtimes are included in this PR.

## Native post-conversion parity

Same two unpatched cores as the previously tested standalone outputs.
FFmpeg 7.1.6, Python 3.12, NumPy 2.3.5. Two concurrent native post-conversion jobs
on shared local CPU, not a production or mobile performance benchmark.

| Metric | HDR | 2K upscale |
|---|---:|---:|
| Video frames | 330 | 330 |
| Output bytes | 13,608,847 | 20,161,823 |
| Standalone comparison | byte-exact SHA-256 | byte-exact SHA-256 |
| Native finalizer engine wall seconds | 70.37 | 72.50 |
| Frame/packet/strict all-stream validation | PASS | PASS |
| Primary AAC preservation after preparation and shared AUX | PASS | PASS |

HDR SHA-256: `bde73ae19d7be85647f83b917031f74fa1e10bafd512821684e26961ae8e473b`.
2K SHA-256: `b4ecb9622e57abe24ae99731681c6829f0b0e2f377c8c7ccaada5a3da4d800d7`.
The two files have identical bytes to the owner-tested outputs from the same
post-conversion inputs. The full HQ transform has a separate pre-existing
color/bitrate/geometry path and is not assumed byte-identical to a standalone
conversion made with different encoder options.

Native CLI transform regressions exercise both HDR+resize on synthetic
VFR/PCM and fractional 98.8 ms/48 kHz AAC sources, with strict validation,
correct HDR signaling and preserved frames. Jerung Method tests remain
Nova V3.1. On 48 kHz AAC inputs, the primary is prepared once at 44.1 kHz
by V1.4, and the AUX is created from its presented primary; no second video
encode. Non-compatible source audio may still need the existing transform
audio normalization.

## Local regression evidence
- Native video-engine: 12/12 PASS; standalone Python unit checks: 3/3 PASS.
- Client media tests: 9/9 PASS (existing WebCodecs path unchanged).
- Frontend build: PASS; 55 frontend tests passed, 7 DB-dependent skipped
  locally. GitHub CI uses existing MySQL service.
- Existing browser suites remain required in CI; isolated WASM lab is a
  diagnostic step and requires existing cached Chromium rather than a second
  browser download.

## Client WASM candidate

Local Chromium 143 (separate test-only browser), Pyodide 0.29.3 and pinned
FFmpeg core 0.12.10. NumPy 2.2.5 loaded. Actual worker executed Python, parsed
input MP4, and invoked WASM FFprobe. The initial wrapper returned -1 despite writing a probe file. A follow-up
transport experiment checked the actual numeric C entrypoint return value,
without accepting an unknown exit status. The pipeline then reached final
AAC validation, where the WASM core rejected AUX1's SL+SR side-PCE layout
(auto_aresample returned exit 1). The bridge **refused the result**. No
candidate MP4 was returned.
Diagnostic result: `BLOCKED_RUNTIME`; strict parity has not passed.
Do not reinterpret the diagnostic test's successful completion as a passing
parity result. The strict gate is `REQUIRE_WASM_PARITY=1`. No browser method,
security header, website runtime, server upload route or production flag
has been modified. A compatible FFmpeg/FFprobe WASM build with matching native AAC/PCE
decoding and encoding behavior must be validated before activation. The
first GitHub CI pass also found that the installed FFmpeg 8.0.1 fails
the existing strict A/V sync guard on resize of a V1.4 HDR output. Native
regressions pass with the tested 7.1.6 build; the guard is not weakened.

No iOS Photos or TikTok upload was performed during this integration. The
owner's earlier standalone upload test is not a substitute for an integrated
browser parity test.
