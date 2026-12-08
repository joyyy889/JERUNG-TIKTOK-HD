# JERUNG R&D Lab

HQ3 is a CPU-only test bench for comparing real MP4 and MOV files before and after processing and after a manual TikTok upload. Each selected method receives the original uploaded file. The lab preserves the original for comparison and records both processing failures and local playback anomalies.

The experimental branch is based on HQ2 commit `5d91af72a09e81a3b7f7cb23a055e31416c88999`. The lab lives in `hq3/`. It invokes the existing JERUNG engine using explicit profiles and has its own start command, frontend, and storage.

## Start in GitHub Codespaces

1. On GitHub, select the `jerung-hq-engine-3` branch. Open **Code → Codespaces → Create codespace**. Wait for the dev container to install FFmpeg, FFprobe, Python 3, and ZIP. The container includes Node.js 24 and Node's SQLite module.
2. In the Codespaces terminal, run the following command from the repository root.

   ```bash
   npm start
   ```

3. In **Ports**, open the forwarded HTTPS URL for port **3000**. Keep **Port Visibility** set to **Private**, the Codespaces default. On iPhone, open the same URL in Safari and sign in to GitHub with the account that owns the codespace. The app uses byte ranges and inline media controls. Safari codec and container support still applies to each individual file.

Source uploads use 1 MiB segments and retry temporary connection errors while the page is open. If Safari says the connection dropped or the private session may have expired, reopen the URL from the Codespaces **Ports** tab and verify the terminal is still running `npm start`.

A local Linux setup needs Node.js 24+, Python 3.11+, FFmpeg and FFprobe on `PATH`, the libx264 and libx265 encoders, and the Info-ZIP `zip` command. There are no npm packages to install. `PORT` and `HQ3_DATA_DIR` can override port 3000 and the data directory. The server binds to all interfaces for forwarding. On Codespaces, the private HTTPS forwarding layer supplies access control. Use a trusted network or authenticated reverse proxy for other hosts.

## Run and review experiments

1. Upload a source video up to 150 MiB. Confirm its metadata and preview, and select the methods to compare. Include **Original Video** for a byte-identical control. The method list shows what each tool changes and exposes supported upstream options.
2. Start the selected methods. The lab queues heavy jobs sequentially. Active stages come from the engine or verifier. TMD additionally reports the time FFmpeg has encoded through. A method failure does not interrupt the remaining methods.
3. Use **Reuse source in a new run** to try another method with the same uploaded file. Review the local output, engine time and total time, decoder and timing warnings, and source/output comparison. Download individual files or a ZIP of the completed outputs. Outputs flagged for playback issues remain available for research.
4. If you upload a result to TikTok, upload it manually and record the resulting video link in that output's checkpoint form. Record observations immediately, after 24 and 72 hours, and after 7 days. Checkpoints preserve their actual recording time and can be entered more than once. They do not schedule uploads or network requests.
5. Review the TikWM metadata and rendition evidence when available. You can attach a delivered MP4 or MOV yourself. Record what you observed and how you obtained the file. Checkpoint files are analyzed and then removed. The history dashboard uses the latest completed checkpoint for each method.

## Upstream audit and modules

Commit IDs pin source revisions. MIT and GPL notices are included next to their sources in `hq3/vendor/`; the TMD manifest declaration is recorded in [TMD-ISC.txt](hq3/TMD-ISC.txt). The lab uses repository-bundled defaults for the Buwryme patchers and neutral built-in branding for TK-Optimize. That avoids unpinned remote configuration. Headless adapters only remove desktop dependencies or select an explicit branch of the upstream workflow.

| Method | Source and license | Implementation |
| --- | --- | --- |
| Original Video | HQ3 control | Byte-for-byte copy, including a MOV source's extension. |
| JERUNG HQ1 | [JERUNG HQ1](https://github.com/joyyy889/JERUNG-TIKTOK-HD/tree/0aa77216bbf950bb49bc70574f94b968372d2ece/video-engine), existing project code | Calls the `hq-hevc` path inherited unchanged from HQ1. H.264 is explicitly encoded as HEVC with x265. HEVC is stream-copied with verification. Audio is copied. |
| HQ3 Verified HEVC A/V remux | HQ3 experimental method | Copies the primary HEVC track and all audio to MP4 and omits other streams. Verifies retained payloads, relative packet timelines, codec configuration, frame hashes, and A/V offsets before publishing. Select separately if HQ1 rejects the global packet list. |
| JERUNG HQ2 | [JERUNG HQ2](https://github.com/joyyy889/JERUNG-TIKTOK-HD/tree/5d91af72a09e81a3b7f7cb23a055e31416c88999/video-engine), existing project code | Calls the timestamp engine, which stream-copies primary A/V, scales timing by two and sets the video timescale to 19200. It verifies video packets and timestamps. |
| Trace | [TK-Optimize](https://github.com/motebaya/tk-optimize/tree/51c78b4ca4b9c3ae6739879566ad22170c5d9886), MIT | Runs `workflow.process_file` with optional bitrate preprocessing disabled. Transforms H.264 MP4 sample tables and metadata directly. Upstream-required HEVC-to-H.264 preprocessing is explicit in the method description. |
| Stealth | [TK-Optimize](https://github.com/motebaya/tk-optimize/blob/51c78b4ca4b9c3ae6739879566ad22170c5d9886/tk_optimize/method_stream.py), MIT | Copies primary video, re-encodes AAC at the upstream 346 kb/s default, and applies the upstream duplicate-audio-track and sample-table changes. |
| Shadow | [TK-Optimize](https://github.com/motebaya/tk-optimize/blob/51c78b4ca4b9c3ae6739879566ad22170c5d9886/tk_optimize/method_patch.py), MIT | Re-encodes H.264 and AAC, remuxes, then patches. Defaults are 34949 kb/s video, 128 kb/s audio, and `990899/16517` FPS. |
| Delivery bitrate | [TK-Optimize](https://github.com/motebaya/tk-optimize/blob/51c78b4ca4b9c3ae6739879566ad22170c5d9886/tk_optimize/preprocess.py), MIT | Standalone explicit H.264 delivery encode, upstream verification, audio copy. Defaults are CRF 18, slow preset, and 20 Mb/s VBV maxrate/buffer. |
| Trace + delivery bitrate | [TK-Optimize](https://github.com/motebaya/tk-optimize/blob/51c78b4ca4b9c3ae6739879566ad22170c5d9886/tk_optimize/workflow.py), MIT | Independent combination using the upstream forced delivery-encode branch followed by Trace. |
| Audio tail (OBX) | [TikTok Lossless Upload](https://github.com/buwryme/tiktok-lossless-upload/tree/0a1868ff0530ac523d969ce7272532b26a1d14c4), MIT | The pinned source calls this method OBX. It rewrites the final AAC samples or adds four tail samples, then patches container structures and metadata. It preserves the video payload. The upstream source has no independent method named Dummy Audio Track. |
| OBX, SLSR, MVHD, Legacy | [TikUtils](https://github.com/buwryme/tikutils/tree/2c5b3c6d7a8fd10114756a2ffac48666a7d8ecf2), MIT with [pinned MIT core](https://github.com/buwryme/tiktok-lossless-upload/tree/c5041379669fb0b6212ec72b46eb836f8167b10c) | Calls the exact submodule revision through separate configurations. OBX modifies the AAC tail, SLSR appends silence, MVHD modifies header and metadata, and Legacy inflates tables and edits metadata. TikUtils' network analyzer is outside the lab; TikWM supplies TikTok metadata. |
| MOV encode + OBX, MOV remux + OBX | [TikUtils core](https://github.com/buwryme/tiktok-lossless-upload/tree/c5041379669fb0b6212ec72b46eb836f8167b10c), MIT | The upstream non-MP4 preparation paths exposed explicitly for MOV. Encode defaults to AVC CRF 18 with AAC, and the remux path copies audio and video before OBX. |
| Silent Tail | [Open Quality Method](https://github.com/naveen-gunawardana/open-quality-method/tree/1bd4383c091f3b68b37e19198954118cd141d1d7/program/oqm), MIT | Calls the pinned silent-tail algorithm and checks the original AAC packet prefix, appended silence and timing. Requires unfragmented input with one video and one AAC-LC stereo track. |
| ut0ku 120 FPS | [120fps-method](https://github.com/ut0ku/120fps-method/blob/65db9786d02bb7c9838042c9feab947d9465a519/mainwindow.cpp), GPL-3.0 | Headless port of the Qt timing functions for exact nominal 60 or 120 FPS. It divides movie and media timescales and durations with upstream integer arithmetic. Version-1 movie headers are rejected because the original uses version-0 offsets for them. |
| LuisAlves10 FPS Compression Bypasser | [Public patcher.py](https://github.com/LuisAlves10/TikTok-FPS-Compression-Bypasser/blob/44bf299f40755508435672a980bd99e68f692e47/patcher.py), MIT | Runs the public Python patcher, with automatic `30 / source FPS` or an explicit scale. This uses neither the Windows executables nor the compiled desktop backend. |
| TMD Controlled Encoding | [TMD Optimizer](https://github.com/yelllsit/tmd-optimizer/blob/a0620757bbb36eb40c54cd95f0abb4881ed5c482/src/videoProcessor.js), ISC per package manifest | Ports the actual encoding presets and FFmpeg settings. Horizontal and vertical HEVC modes use 60 FPS, Lanczos scaling, GOP 120, AAC stereo, and `hvc1`. The standard, high and 4k H.264 presets use the same `hvc1` tag upstream, which FFmpeg rejects. The lab reports that failure. |
| NoBlur Inflate and VFI + Inflate | [NoBlur](https://github.com/irgifebry/NoBlur/tree/0f9c3797222c0dcd8960d8bd5bf7f283e39bff2e), no redistribution license found | Audited normalization and 10× sample-table inflation in JS, plus the optional FFmpeg WASM 60 FPS motion interpolation before inflation. Both are listed as unavailable. |
| paschafps TikTok Quality Method | [Source repository](https://github.com/paschafps/TikTok-Quality-Method/tree/071cd9c929375d2a2c8ec4422d24bbe79a0206a7) and [v2.0 release](https://github.com/paschafps/TikTok-Quality-Method/releases/tag/v2.0), no redistribution license found | Both release archives contained Windows batch source using FFmpeg timestamp scaling and A/V stream copy. Both map input rates of 60, 120 and 240 FPS to scaling factors of 2, 6 and 12. Listed as unavailable. |

## Interpreting evidence

The verifier records FFprobe nominal and average FPS, decoded FPS from frame timing, codec and color signaling, sizes, bitrates, aspect ratios, duration, declared and decoded frame counts, GOP intervals, A/V and MP4 timescales, packet timing, audio layout, HDR stream side data and bounded frame-side-data sampling, and the MP4 box layout. It hashes the ordered encoded packet digests per track, codec initialization bytes, the relative video packet timeline, decoded video frame digests, and the whole file. A mismatch can reflect packetization, added decoys, or timing changes. Looking at packet and decoded hashes together helps identify what changed.

The lab flags FFmpeg decode errors and FFprobe packet errors, abrupt decode timestamp jumps, possible slow motion, new sustained runs of identical decoded frames, and A/V start or end disagreement. Timeline offsets are a proxy for sync and include intentional silent tails. Checking lip sync, freezes, and device compatibility still requires playback. Dolby Vision or dynamic HDR metadata may be absent from the sampled frames or omitted by the installed tools. FFmpeg and browser decoder behavior can differ. The lab preserves original-format previews and displays the browser's playback failure if a rendition cannot play.

TikWM is the only metadata API. If it exposes a downloadable same-service rendition, HQ3 compares its actual packets and decoded frames with the uploaded file and the original source. Redirects and unrelated download hosts are skipped. A TikWM rendition is one delivered artifact and may itself have been remuxed or encoded. It is not evidence about TikTok's entire rendition ladder.

| Classification | Evidence required |
| --- | --- |
| Confirmed Passthrough | Matching video packet sequence, codec configuration, relative timeline and decoded pixel hashes on the compared delivered artifact, with usable packet and decode evidence. This is scoped to video for that file. |
| Transcoded | Readable delivered video with a different codec, or both encoded payload and decoded pixels differ from the uploaded file. This describes the artifact being analyzed. |
| Quality Retained | Operator visual assessment with supporting notes where available. |
| Playback Issue | Decoder or timing evidence, or a manual playback observation. |
| Inconclusive | Missing, limited, or ambiguous evidence, including metadata-only comparisons. |
| Processing Failed | The engine or verification could not produce a usable research artifact. Failed jobs retain their error and timing. |

Matching resolution, FPS, and bitrate alone never establishes passthrough. No upload method guarantees that TikTok will serve the source bitstream.

## Real-video test report

Local Linux validation used Node 24.22.3, Python 3.12.14, and FFmpeg 7.1.5. The primary fixture was MDN's 320×240, 30 FPS H.264/AAC rabbit footage, 234 frames over 7.8 seconds. Its SHA-256 is `d0502ba7824940e90424847cd6094c858bab778703e382a0fbb71db533e4ad30`. The video is downloaded for testing and is excluded from the repository. [Fixture](https://raw.githubusercontent.com/mdn/learning-area/main/html/multimedia-and-embedding/video-and-audio-content/rabbit320.mp4)

Two short derivatives used the same footage: an H.264/AAC MOV trimmed to 3 seconds for the MOV paths, and an H.264/AAC MP4 at 60 FPS and 48 kHz for the timing patches. The 60 FPS derivative is for compatibility testing and repeats source frames. HQ1's generated HEVC file was reprocessed to test its HEVC-copy path.

| Method tested | Observed locally |
| --- | --- |
| Original | Exact file, packets, pixels and timing. 234 frames at 30 FPS. |
| HQ1 H.264 and HEVC inputs | H.264 converted to HEVC with 234 decoded frames at 30 FPS. HEVC input retained encoded packets and decoded pixels. Both decoded cleanly. |
| HQ2 MP4 and MOV inputs | Matching video packet and pixel hashes. MP4 decoded at 15.03 FPS and MOV at 15.08 FPS; both flagged for slow motion. |
| Trace | 234 original decoded video frames from the H.264 input. Extra encoded packets, FFmpeg and FFprobe errors, and an A/V timing flag. |
| Stealth | 234 original decoded video frames and matching video packet hash. AAC decode errors in the modified audio tracks. |
| Shadow | 468 decoded frames at about 59.99 FPS. Encoded and decoded hashes changed. FFmpeg and FFprobe reported errors around inserted samples. |
| Delivery bitrate | Clean decode, 234 frames at 30 FPS. Video packets and decoded pixels changed. |
| Trace + delivery bitrate | 234 decoded frames at 30 FPS. Video packets and pixels changed. Decode, packet-read and A/V timing flags. |
| TikTok Lossless Upload OBX, TikUtils OBX | Matching video packet and pixel hashes. FFmpeg reported audio decode errors. |
| TikUtils SLSR, OQM Silent Tail | Matching video packets and pixels with clean decode. The intended extra audio tail tripped the A/V timing threshold. |
| TikUtils MVHD | Matching video packets and pixels with clean decode. |
| TikUtils Legacy | Matching video packets and pixels. FFmpeg reported decode errors. |
| TikUtils MOV encode and remux | Both yielded 90 decoded frames. Only the remux preserved video packet and pixel hashes. OBX audio triggered decode errors in both. |
| ut0ku, LuisAlves10 | Matching video packet and pixel hashes. 180 frames decoded at about 30.08 FPS from the 60 FPS derivative and flagged for slow motion. ut0ku also correctly rejected the 30 FPS master. |
| TMD standard, horizontal | Standard failed with FFmpeg's H.264/`hvc1` incompatibility. Horizontal yielded clean 1440×1080 HEVC at 60 FPS, 468 frames, in approximately 98 seconds on the test CPU. |

An additional multitrack MOV test used the same HEVC footage with a second video track. It reproduced the HQ1 packet-hash rejection. HQ3 Verified HEVC A/V remux preserved the primary video and audio packet hashes, video timeline and decoded pixels on that file.

The mobile-width Chromium workflow tested source upload, selection, sequential processing, a method failure alongside successful results, MP4 byte-range response, ZIP contents, metadata comparison, and SQLite history. It tested the delivered-file checkpoint path with the exact local control as evidence. That test exercised classification logic and did not represent a TikTok upload. The existing HQ engine suite also passed. Live TikWM rendition availability, physical iPhone Safari playback, and a new Codespaces build were not verified in this environment.

To reproduce the local control test and compare arbitrary real videos:

```bash
curl -fL 'https://raw.githubusercontent.com/mdn/learning-area/main/html/multimedia-and-embedding/video-and-audio-content/rabbit320.mp4' -o /tmp/rabbit320.mp4
HQ3_TEST_VIDEO=/tmp/rabbit320.mp4 npm test
npm start
```

Then select the desired methods in the Workbench. For the 60 FPS tests, make the fixture first:

```bash
ffmpeg -i /tmp/rabbit320.mp4 -t 3 -c:v libx264 -threads 2 -r 60 -pix_fmt yuv420p -c:a aac -ar 48000 -ac 2 -movflags +faststart /tmp/rabbit60.mp4
ffmpeg -i /tmp/rabbit320.mp4 -t 3 -c copy -movflags +faststart /tmp/rabbit.mov
```

## Storage and limits

SQLite history and media are stored under `hq3/data/` by default. Do not commit test footage or the SQLite database. Codespaces storage persists across restarts of the same codespace and is lost when that codespace is deleted. Stop the app before taking a filesystem backup of the complete data directory.

The lab checks available disk space and the 5 GiB media admission threshold before uploads and method runs. In-flight jobs may briefly exceed that threshold. Temporary workspaces are removed after each method, and abandoned temporary files are removed on startup. Media is cleared after 14 days, or immediately using **History → Clear video files**. History survives cleanup. In-progress jobs interrupted by a restart are marked failed. Individual child commands time out after 15 minutes.

Decoded frame hashing and CPU encoders can be slow on long, high-resolution sources. Unsupported codecs, layouts, fragmented containers and failed patch recipes are reported. Algorithms that intentionally alter timing, FPS, geometry or sample tables may produce outputs that some players reject. The lab does not silently repair or re-encode those outputs. Use the metadata, algorithm description and observed playback together when comparing results.
