# NEW JERUNG MDAT V1.4 — isolated client-side WASM parity lab

**Not activated.** No production worker, frontend build, capability selector,
server upload route, Docker image, flag or quota/API has been changed. The
existing WebCodecs conversion/resize implementation and Jerung Method are
unchanged in production. Do not merge/activate as full client integration
without explicit owner approval and a successful strict parity gate.

The original standalone V1.4 Python implementation in
`../src/new-jerung-v14/` is the byte-identical authority. The native HQ CLI
now invokes it once after HDR/resize, replacing the old finalizer in only those
two branches. The experimental browser Worker runs the same Python modules in
Pyodide, with a bounded read-only mmap adapter and a synchronous local FFmpeg
WASM subprocess replacement (files mirrored between in-memory filesystems).
No video is transmitted to a server. The candidate dependencies are pinned and
installed only in this lab. The lab uses its own local test harness, not the
website. Dependencies are not shipped by production build/Docker.

## Reproduce
Install native FFmpeg/FFprobe and Python requirements, and use Node 22+.
```sh
python3 -m pip install -r video-engine/src/new-jerung-v14/requirements.txt
npm ci --prefix video-engine/wasm-v14
node video-engine/wasm-v14/prepare-runtime.mjs
# Reuse an existing Playwright Chromium, or set CHROMIUM_PATH to a local one.
npm test --prefix video-engine/wasm-v14
# Strict gate: nonzero unless the actual candidate bytes and external decode match:
REQUIRE_WASM_PARITY=1 npm test --prefix video-engine/wasm-v14
```
Optionally set `JERUNG_WASM_FIXTURE` to an existing unpatched HEVC/AAC MP4
(up to 32 MiB), including the audited original conversion outputs. Default
fixture is a small synthetic PQ HEVC/AAC clip. Do not commit user media.

The candidate can fail due to FFmpeg core version/flags, AAC encoder, Python/
NumPy runtime, decoder or memory limitations. **No approximation is promoted.**
Diagnostic CI emits `WASM_PARITY_EVIDENCE` and always keeps activation false.
A diagnostic pass does not imply parity; the strict gate checks full bytes and
strict external decode on the tested source. A single successful fixture is
also not sufficient to activate. The remaining work is matching the native
FFmpeg build/encoder, validating both actual conversion outputs (and a broad
fixture/device matrix), bounded large-file storage and performance, security
headers and asset delivery/licensing for an approved production build, then
wiring the verified finalizer after the existing WebCodecs transform once.
No automatic server fallback, no production flags changed.
