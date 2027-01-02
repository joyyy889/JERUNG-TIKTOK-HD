import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchKilatFrame, measureKilatFrame } from './kilatframe.js';
import { buildHdrEncoding, validateHdrOutput } from './hdr.js';
import { buildResizeEncoding, resizeDimensions, validateResizeOutput } from './resize.js';

const MAX_INPUT_BYTES = Number(process.env.MAX_INPUT_BYTES || 150 * 1024 * 1024);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const TIMEOUT_MS = Number(process.env.FFMPEG_TIMEOUT_MS || 15 * 60 * 1000);
const ENCODE_MODE = (process.env.JERUNG_ENCODE_MODE || 'hq-hevc').toLowerCase();

export function run(command, args, { timeoutMs = TIMEOUT_MS, maxOutput = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const collect = (target, chunk) => {
      if (target === 'stdout') stdout += chunk.toString();
      else stderr += chunk.toString();
      if (stdout.length + stderr.length > maxOutput) {
        child.kill('SIGKILL');
        finish(new Error(`${command} output exceeded safety limit`));
      }
    };
    child.stdout.on('data', chunk => collect('stdout', chunk));
    child.stderr.on('data', chunk => collect('stderr', chunk));
    child.on('error', error => finish(error));
    child.on('close', code => {
      if (code === 0) finish(null, { stdout, stderr });
      else finish(new Error(`${command} exited with code ${code}: ${stderr.slice(-4000)}`));
    });

    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result);
    }
  });
}

export async function probe(file) {
  const { stdout } = await run(FFPROBE, [
    '-v', 'error', '-show_format', '-show_streams', '-of', 'json', file
  ]);
  return JSON.parse(stdout);
}

export function parseRate(value) {
  if (!value || value === '0/0') return null;
  const [n, d] = value.split('/').map(Number);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return null;
  return n / d;
}

function primaryVideo(info) {
  return info.streams?.find(stream => stream.codec_type === 'video') ?? null;
}
function audioStreams(info) {
  return (info.streams ?? []).filter(stream => stream.codec_type === 'audio');
}
function duration(info) {
  const value = Number(info.format?.duration);
  return Number.isFinite(value) ? value : null;
}
function near(a, b, tolerance) {
  return a == null || b == null || Math.abs(a - b) <= tolerance;
}

export function validatePreservedProperties(before, after, dimensions) {
  const a = primaryVideo(before);
  const b = primaryVideo(after);
  if (!a || !b) throw new Error('Input or output has no video stream');
  const expected = dimensions ?? a;
  if (expected.width !== b.width || expected.height !== b.height) {
    throw new Error(`Resolution changed: expected ${expected.width}x${expected.height}, got ${b.width}x${b.height}`);
  }
  const fpsA = parseRate(a.avg_frame_rate) ?? parseRate(a.r_frame_rate);
  const fpsB = parseRate(b.avg_frame_rate) ?? parseRate(b.r_frame_rate);
  if (!near(fpsA, fpsB, 0.01)) throw new Error(`Frame rate changed: ${fpsA} -> ${fpsB}`);
  if (audioStreams(before).length > 0 && audioStreams(after).length === 0) {
    throw new Error('Audio stream was lost');
  }
  if (!near(duration(before), duration(after), 0.25)) {
    throw new Error(`Duration changed: ${duration(before)}s -> ${duration(after)}s`);
  }
  return { width: b.width, height: b.height, fps: fpsB, duration: duration(after) };
}

/**
 * Select an initial x264 CRF and GOP ceiling from probed source characteristics.
 * CRF is a quality target, not a file-size target. The bounded heuristics are
 * deliberately conservative; they do not claim to infer the source's true
 * optimal quality. Users can override with JERUNG_CRF.
 */
export function chooseAdaptiveEncoding(video, sourceBytes) {
  const width = Number(video.width) || 0;
  const height = Number(video.height) || 0;
  const fps = parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate) ?? 30;
  const bitrate = Number(video.bit_rate) || (sourceBytes > 0 && Number(video.duration) > 0
    ? (sourceBytes * 8) / Number(video.duration)
    : 0);

  let crf = 19;
  const pixels = width * height;
  if (pixels >= 3840 * 2160) crf = 18;
  else if (pixels >= 2560 * 1440) crf = 18.5;
  else if (pixels >= 1920 * 1080) crf = 19;
  else crf = 20;

  // Do not force aggressive quality loss on already low-bitrate inputs.
  const bitsPerPixelFrame = bitrate > 0 && pixels > 0 && fps > 0
    ? bitrate / (pixels * fps)
    : null;
  if (bitsPerPixelFrame != null && bitsPerPixelFrame < 0.035) crf = Math.max(16, crf - 1.5);
  if (bitsPerPixelFrame != null && bitsPerPixelFrame > 0.16) crf = Math.min(22, crf + 1);

  const gopSeconds = 2;
  const maxGop = Math.max(12, Math.min(300, Math.round(fps * gopSeconds)));
  const minGop = Math.max(5, Math.min(maxGop, Math.round(fps * 0.5)));
  return {
    crf: Math.max(16, Math.min(22, Number(crf.toFixed(1)))),
    preset: process.env.JERUNG_X264_PRESET || 'medium',
    maxGop,
    minGop,
    bFrames: 3,
    sceneCut: 40,
    fps
  };
}

async function packetHashes(file) {
  const { stdout } = await run(FFPROBE, [
    '-v', 'error', '-show_packets', '-show_data_hash', 'sha256',
    '-show_entries', 'packet=codec_type,data_hash', '-of', 'json', file
  ], { timeoutMs: TIMEOUT_MS, maxOutput: 64 * 1024 * 1024 });
  const parsed = JSON.parse(stdout);
  return (parsed.packets ?? []).map(packet => `${packet.codec_type}:${packet.data_hash ?? 'missing'}`);
}

async function frameHashes(file, strict = false) {
  const { stdout } = await run(FFMPEG, [
    '-v', 'error', ...(strict ? ['-xerror'] : []), '-i', file, '-map', '0:v:0', ...(strict ? ['-fps_mode', 'passthrough'] : []), '-f', 'framemd5', '-'
  ], { timeoutMs: TIMEOUT_MS, maxOutput: 64 * 1024 * 1024 });
  return stdout.split(/\r?\n/)
    .filter(line => line && !line.startsWith('#'))
    .map(line => line.split(',').at(-1).trim())
    .filter(Boolean);
}

function sameList(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

async function verifyStreamCopy(input, output, before, after) {
  validatePreservedProperties(before, after);
  const [inputPackets, outputPackets, inputFrames, outputFrames] = await Promise.all([
    packetHashes(input), packetHashes(output), frameHashes(input), frameHashes(output)
  ]);
  if (!sameList(inputPackets, outputPackets)) throw new Error('Compressed packet hashes differ; stream-copy integrity check failed');
  if (!sameList(inputFrames, outputFrames)) throw new Error('Decoded frame hashes differ; visual-frame integrity check failed');
  return { packetHashesMatch: true, decodedFrameHashesMatch: true, videoFrameCount: inputFrames.length, packetCount: inputPackets.length };
}

function buildX264Args(settings) {
  const params = [
    `keyint=${settings.maxGop}`,
    `min-keyint=${settings.minGop}`,
    `scenecut=${settings.sceneCut}`,
    `bframes=${settings.bFrames}`,
    'open-gop=0',
    'rc-lookahead=40'
  ].join(':');
  return [
    '-c:v', 'libx264',
    '-preset', settings.preset,
    '-crf', String(settings.crf),
    '-bf', String(settings.bFrames),
    '-g', String(settings.maxGop),
    '-keyint_min', String(settings.minGop),
    '-sc_threshold', String(settings.sceneCut),
    '-x264-params', params
  ];
}

export async function encodeAdaptive(input, output, before, inputBytes) {
  const sourceVideo = primaryVideo(before);
  const settings = {
    ...chooseAdaptiveEncoding({ ...sourceVideo, duration: duration(before) }, inputBytes),
    ...(process.env.JERUNG_CRF ? { crf: Number(process.env.JERUNG_CRF) } : {})
  };
  if (!Number.isFinite(settings.crf) || settings.crf < 0 || settings.crf > 51) {
    throw new Error('JERUNG_CRF must be between 0 and 51');
  }
  const args = [
    '-hide_banner', '-y', '-i', input,
    '-map', '0:v:0', '-map', '0:a?',
    '-map_metadata', '0', '-map_chapters', '0',
    ...buildX264Args(settings),
    '-pix_fmt', sourceVideo.pix_fmt || 'yuv420p',
    '-fps_mode', 'passthrough',
    '-c:a', 'copy',
    '-movflags', '+faststart',
    output
  ];
  await run(FFMPEG, args);
  const after = await probe(output);
  const properties = validatePreservedProperties(before, after);
  return {
    settings,
    properties,
    outputBytes: (await stat(output)).size,
    sourceBytes: inputBytes,
    sizeDeltaBytes: (await stat(output)).size - inputBytes,
    note: 'CRF targets visual quality; output size can be larger or smaller than source.'
  };
}

export function chooseHevcBitrate(video) {
  const fps = parseRate(video.avg_frame_rate) || parseRate(video.r_frame_rate) || 30;
  const pixelsPerSecond = video.width * video.height * fps;
  const sourceBitrate = Number(video.bit_rate);
  const estimate = Number.isFinite(sourceBitrate) && sourceBitrate > 0
    ? sourceBitrate * 0.8
    : pixelsPerSecond * 0.16;
  return Math.round(Math.max(100_000, pixelsPerSecond * 0.08, Math.min(pixelsPerSecond * 0.4, estimate)));
}

const V4_BITRATE_RATIO = 18454216 / 32197886;

function chooseV4Encoding(source, target) {
  const sourceBitrate = Number(source.bit_rate);
  const pixelRatio = target ? target.width * target.height / (source.width * source.height) : 1;
  const fps = parseRate(source.r_frame_rate) || parseRate(source.avg_frame_rate) || 30;
  return {
    bitrate: Number.isFinite(sourceBitrate) && sourceBitrate > 0
      ? Math.max(100_000, Math.round(sourceBitrate * V4_BITRATE_RATIO * pixelRatio))
      : chooseHevcBitrate({ ...source, ...target }),
    gopFrames: Math.max(1, Math.round(fps * 0.5)),
    bFrames: 0
  };
}

async function finalizeV4(original, core, output, sourceInfo, coreInfo, options) {
  const patch = await patchKilatFrame(core, output, 'V4', { audio: audioStreams(coreInfo), native: options.native });
  const final = await probe(output);
  const integrity = await verifyFinalV4(original, core, output, sourceInfo, coreInfo, final, options);
  return { patch, final, integrity };
}

async function trackPackets(file, index) {
  const { stdout, stderr } = await run(FFPROBE, [
    '-v', 'error', '-select_streams', String(index), '-show_packets', '-show_data_hash', 'sha256',
    '-show_entries', 'packet=pts_time,dts_time,duration_time,data_hash', '-of', 'json', file
  ], { maxOutput: 64 * 1024 * 1024 });
  if (stderr) throw new Error(`Packet inspection failed: ${stderr.trim()}`);
  return JSON.parse(stdout).packets ?? [];
}

async function integerCfr(file, video) {
  const fps = parseRate(video.r_frame_rate);
  if (!Number.isInteger(fps) || fps <= 0 || fps > 1000) return null;
  const packets = await trackPackets(file, video.index);
  const pts = packets.map(packet => Number(packet.pts_time ?? NaN)).sort((a, b) => a - b);
  return pts.length > 1 && pts.every((time, i) =>
    Number.isFinite(time) && (!i || Math.abs(time - pts[i - 1] - 1 / fps) <= 0.0000011)) ? fps : null;
}

async function streamDetails(file) {
  const { stdout } = await run(FFPROBE, [
    '-v', 'error', '-show_streams', '-show_data_hash', 'sha256', '-of', 'json', file
  ]);
  return JSON.parse(stdout).streams;
}

async function verifyHevcCopy(input, output) {
  const before = await streamDetails(input);
  const after = await streamDetails(output);
  const media = streams => streams.filter(s => ['video', 'audio'].includes(s.codec_type));
  const inputStreams = media(before);
  const outputStreams = media(after);
  if (inputStreams.length !== outputStreams.length) throw new Error('HEVC copy changed the A/V track count');
  let timelineShift;
  let packetCount = 0;
  const ordered = streams => ['video', 'audio'].flatMap(type => streams.filter(s => s.codec_type === type));
  for (const [i, source] of ordered(inputStreams).entries()) {
    const target = ordered(outputStreams)[i];
    for (const field of ['codec_name', 'codec_tag_string', 'profile', 'extradata_hash', 'sample_aspect_ratio',
      'sample_rate', 'channels', 'channel_layout', 'color_range', 'color_space', 'color_transfer', 'color_primaries']) {
      if (source[field] !== target[field]) throw new Error(`HEVC copy changed stream ${i} ${field}`);
    }
    if (JSON.stringify(source.side_data_list ?? []) !== JSON.stringify(target.side_data_list ?? [])) {
      throw new Error(`HEVC copy changed stream ${i} side data, including possible HDR/Dolby Vision signaling`);
    }
    const a = await trackPackets(input, source.index);
    const b = await trackPackets(output, target.index);
    if (!a.length || a.length !== b.length) throw new Error(`HEVC copy changed stream ${i} packet count`);
    for (const [index, packet] of a.entries()) {
      const other = b[index];
      if (!packet.data_hash || packet.data_hash !== other.data_hash) {
        throw new Error(`HEVC copy changed stream ${i} payload at packet ${index}`);
      }
      for (const key of ['pts_time', 'dts_time', 'duration_time']) {
        if (packet[key] === undefined && other[key] === undefined) continue;
        const difference = Number(other[key]) - Number(packet[key]);
        if (key !== 'duration_time') timelineShift ??= difference;
        const expected = key === 'duration_time' ? 0 : timelineShift;
        if (!Number.isFinite(difference) || Math.abs(difference - expected) > 0.0000021) {
          throw new Error(`HEVC copy changed stream ${i} ${key} at packet ${index}`);
        }
      }
    }
    packetCount += a.length;
  }
  const [inputFrames, outputFrames] = await Promise.all([frameHashes(input, true), frameHashes(output, true)]);
  if (!inputFrames.length || !sameList(inputFrames, outputFrames)) {
    throw new Error('HEVC copy changed decoded video frame hashes');
  }
  return { packetHashesMatch: true, decodedFrameHashesMatch: true, codecAndSideDataMatch: true,
    videoFrameCount: inputFrames.length, packetCount, timelineShift };
}

async function optimizeHevc(input, output, before, referenceMode = false) {
  const source = primaryVideo(before);
  const streamCopy = source.codec_name === 'hevc';
  if (!streamCopy && source.codec_name !== 'h264') {
    throw new Error(`HQ HEVC mode supports H.264 or HEVC input, received ${source.codec_name}`);
  }
  if ((streamCopy && before.streams.filter(s => s.codec_type === 'video').length !== 1) || source.disposition?.attached_pic) {
    throw new Error('Strict HEVC copy requires exactly one video track');
  }
  const exactCfr = streamCopy ? null : await integerCfr(input, source);
  const sourceClock = /^1\/\d+$/.test(source.time_base || '') ? Number(source.time_base.split('/')[1]) : null;
  const timescale = streamCopy ? null : (exactCfr || (referenceMode ? sourceClock : null));
  const settings = streamCopy ? null : {
    ...(referenceMode ? chooseV4Encoding(source) : { bitrate: chooseHevcBitrate(source), gopFrames: 30, bFrames: 0 }),
    videoTrackTimescale: timescale,
    ...(referenceMode ? { referenceBitrateRatio: V4_BITRATE_RATIO, cfrNormalization: false, exactCfr: Boolean(exactCfr), timingMode: 'timestamp-passthrough' } : {})
  };
  const videoArgs = streamCopy ? ['-c:v', 'copy'] : [
    '-c:v', 'libx265', '-preset', 'medium',
    '-b:v', String(settings.bitrate), '-pix_fmt', source.pix_fmt,
    '-fps_mode', 'passthrough',
    '-x265-params', `keyint=${settings.gopFrames}:min-keyint=${settings.gopFrames}:scenecut=0:bframes=0:open-gop=0`,
    ...(timescale ? ['-enc_time_base:v', `1/${timescale}`, '-video_track_timescale', String(timescale)] : [])
  ];
  const dolbyVision = streamCopy && source.side_data_list?.some(side => side.side_data_type === 'DOVI configuration record');
  const tag = streamCopy && ['hvc1', 'hev1', 'dvh1', 'dvhe'].includes(source.codec_tag_string)
    ? source.codec_tag_string : 'hvc1';
  await run(FFMPEG, [
    '-hide_banner', '-y', '-noautorotate', '-i', input,
    '-map', '0:v:0', '-map', '0:a?',
    '-map_metadata', '0', '-map_chapters', '0',
    ...videoArgs, '-c:a', 'copy', '-tag:v', tag,
    ...(dolbyVision ? ['-strict', 'unofficial'] : []),
    ...(referenceMode ? ['-movie_timescale','1000'] : []),
    ...(referenceMode && streamCopy && /^1\/\d+$/.test(source.time_base || '') ? ['-video_track_timescale',source.time_base.split('/')[1]] : []),
    '-movflags', '+faststart', output
  ]);

  const after = await probe(output);
  const result = primaryVideo(after);
  const properties = validatePreservedProperties(before, after);
  if (result.codec_name !== 'hevc' || result.pix_fmt !== source.pix_fmt) {
    throw new Error('HQ output must be HEVC with the original pixel format');
  }
  if (!streamCopy && result.has_b_frames !== 0) throw new Error('HQ encode produced B-frames');
  if (referenceMode && !streamCopy) {
    const original = await trackPackets(input,source.index), encoded=await trackPackets(output,result.index);
    verifyVideoTimeline(original,encoded,Math.max(0.001,2/(timescale||90000)),false);
  }
  if (timescale && result.time_base !== `1/${timescale}`) {
    throw new Error('HQ encode did not produce the requested CFR timescale');
  }
  for (const field of ['color_range', 'color_space', 'color_transfer', 'color_primaries']) {
    if (source[field] && source[field] !== 'unknown' && source[field] !== result[field]) {
      throw new Error(`HQ output changed video ${field}`);
    }
  }
  if (audioStreams(before).length !== audioStreams(after).length) throw new Error('Audio stream count changed');
  const integrity = streamCopy ? await verifyHevcCopy(input, output) : undefined;
  return {
    mode: streamCopy ? 'hq-hevc-stream-copy' : 'hq-hevc-reencode',
    sourceVideoCodec: source.codec_name,
    outputVideoCodec: result.codec_name,
    properties,
    settings,
    integrity
  };
}

async function finalizeNova(input, output, before) {
  const worker = fileURLToPath(new URL('./vague_nova.py', import.meta.url));
  const { stdout } = await run(process.env.PYTHON_PATH || 'python3', [worker, input, output]);
  const patch = JSON.parse(stdout);
  if (patch.formulaVersion !== 3.1 || patch.status !== 'PASS' ||
      patch.playback?.status !== 'DECODED' || !patch.videoPreserved ||
      !patch.originalAudioPreserved || !patch.sharedAudio || patch.audioTracks !== 3 ||
      patch.silenceTailSamples !== 17) throw new Error('Nova V3.1 validation failed');
  const final = await probe(output);
  const source = primaryVideo(before), target = primaryVideo(final);
  if (!target || target.codec_name !== source.codec_name || target.width !== source.width ||
      target.height !== source.height || audioStreams(final).length !== 3 ||
      !near(parseRate(source.avg_frame_rate), parseRate(target.avg_frame_rate), 0.01)) {
    throw new Error('Nova V3.1 output stream mismatch');
  }
  return { patch, final, integrity: { videoPacketHashesMatch: true, videoTimelineMatch: true,
    videoConfigMatch: true, videoFrameCount: patch.videoPackets, sharedAudio: true,
    localDecodePassed: true, tiktokVerification: 'not-tested-for-this-output' } };
}

// Native post-conversion entry point only. The browser worker has a separate
// WebCodecs implementation and must not be silently routed through this helper.
export async function finalizeJerungV14(input, output, before) {
  const worker = fileURLToPath(new URL('./new-jerung-v14/new_jerung.py', import.meta.url));
  const reportFile = output + '.validation.json';
  if (audioStreams(before).length !== 1 || primaryVideo(before)?.codec_name !== 'hevc') {
    throw new Error('V1.4 requires unpatched HEVC with one original audio track');
  }
  await run(process.env.PYTHON_PATH || 'python3', [worker, input, output, '--report', reportFile]);
  const report = JSON.parse(await readFile(reportFile, 'utf8'));
  const v = report.validation;
  const checks = ['strict_video_decode', 'strict_all_audio_decode', 'source_decoded_picture_hashes_match',
    'base_video_packets_pts_dts_flags_match', 'indexed_primary_hashes_match_base',
    'presented_primary_pcm_match_view', 'aux_pcm_equal', 'shared_aux_ranges'];
  if (report.engine !== 'NEW JERUNG' || report.version !== '1.4.0' || report.status !== 'PASS' ||
      checks.some(key => v?.[key] !== true) ||
      !Number.isSafeInteger(v.video_frame_count) || v.video_frame_count <= 0 ||
      report.aux?.tail_samples !== 18 || report.unreferenced?.extra_silence_bytes !== 6 ||
      report.output?.mdat_count !== 1 || report.output?.tracks?.length !== 4) {
    throw new Error('NEW JERUNG V1.4 validation failed');
  }
  const final = await probe(output);
  const source = primaryVideo(before), target = primaryVideo(final);
  const audios = audioStreams(final);
  if (!target || target.codec_name !== source.codec_name || target.width !== source.width ||
      target.height !== source.height || audios.length !== 3 ||
      audios.map(a => Number(a.sample_rate)).join(',') !== '44100,48000,48000' ||
      audios.map(a => a.id).join(',') !== '0x4,0x2,0x3' ||
      !near(parseRate(source.avg_frame_rate), parseRate(target.avg_frame_rate), 0.01)) {
    throw new Error('NEW JERUNG V1.4 output stream mismatch');
  }
  for (const field of ['profile', 'pix_fmt', 'color_range', 'color_space', 'color_transfer', 'color_primaries']) {
    if (source[field] !== target[field]) throw new Error('V1.4 changed converted video ' + field);
  }
  // Check the original converted presentation against the published file, not
  // merely against V1.4's internal normalization/remux intermediate.
  const [a,b] = await Promise.all([trackPackets(input,source.index),trackPackets(output,target.index)]);
  verifyVideoTimeline(a,b,0.0000021,false);
  for (const [i, packet] of a.entries()) {
    for (const key of ['pts_time','dts_time','duration_time']) {
      if (packet[key] === undefined && b[i][key] === undefined) continue;
      const drift = Number(b[i][key]) - Number(packet[key]);
      if (!Number.isFinite(drift) || Math.abs(drift) > 0.0000021)
        throw new Error('V1.4 changed converted video ' + key + ' at packet ' + i);
    }
  }
  const rotation = stream => stream.side_data_list?.find(x => Number.isFinite(x.rotation))?.rotation ?? 0;
  if (rotation(source) !== rotation(target)) throw new Error('V1.4 changed converted display rotation');
  if (b.length !== v.video_frame_count) throw new Error('V1.4 frame count mismatch');
  return { patch: { engine: report.engine, version: report.version, status: report.status,
    video: report.video, primary: report.primary, aux: report.aux, unreferenced: report.unreferenced,
    validation: v, elapsedSeconds: report.elapsed_seconds },
    final, integrity: { videoDecodedFrameHashesMatch: true,
      normalizedVideoPacketHashesMatch: true, videoTimelineMatch: true, videoConfigMatch: true,
      videoFrameCount: v.video_frame_count, sharedAudio: true, localDecodePassed: true,
      tiktokVerification: 'not-tested-for-this-output' } };
}

export async function optimizeVideo(input, output, { method = 'jerung', resolution, kilatframe: requestedVariant } = {}) {
  if (!['jerung', 'hdr', 'resize'].includes(method)) throw new Error(`Unknown processing method: ${method}`);
  // V0 is a legacy alias for Nova; other experimental variants cannot be routed.
  if (requestedVariant !== undefined && requestedVariant !== 'V0') {
    throw new Error(method === 'jerung' ? 'KilatFrame routing disabled; Nova V3.1 is the only active formula' : 'KilatFrame routing disabled; HDR and resize use NEW JERUNG V1.4');
  }
  const inputPath = path.resolve(input);
  const outputPath = path.resolve(output);
  if (inputPath === outputPath) throw new Error('Input and output paths must be different');
  if (!/\.(mp4|mov)$/i.test(inputPath)) throw new Error('Only MP4 and MOV input files are supported');
  if (!/\.mp4$/i.test(outputPath)) throw new Error('Output filename must end in .mp4');

  const inputStat = await stat(inputPath);
  if (inputStat.size > MAX_INPUT_BYTES) throw new Error(`Input exceeds limit of ${Math.round(MAX_INPUT_BYTES / 1024 / 1024)} MB`);
  await access(inputPath);
  await mkdir(path.dirname(outputPath), { recursive: true });

  const before = await probe(inputPath);
  if (!primaryVideo(before)) throw new Error('Input contains no video stream');
  const tempDir = await mkdtemp(path.join(path.dirname(outputPath), '.jerung-'));
  const tempPath = path.join(tempDir, 'output.mp4');

  try {
    if (method === 'hdr' || method === 'resize') {
      const source = primaryVideo(before);
      const target = method === 'resize' ? resizeDimensions(source, resolution) : undefined;
      const [audio, ...extraAudio] = audioStreams(before);
      // Reprocessing an existing Nova output may discard only its verified duplicate
      // shared tracks; never discard unrelated source tracks.
      if (!audio || (extraAudio.length && !(extraAudio.length === 2 &&
          audio.id === '0x4' && extraAudio[0].id === '0x2' && extraAudio[1].id === '0x3' &&
          JSON.stringify((await trackPackets(inputPath, extraAudio[0].index)).map(({side_data_list, ...packet}) => packet)) ===
          JSON.stringify((await trackPackets(inputPath, extraAudio[1].index)).map(({side_data_list, ...packet}) => packet))))) {
        throw new Error('HDR and Upscale require exactly one original audio track');
      }
      const settings = chooseV4Encoding(source, target);
      const { bitrate, gopFrames } = settings;
      const { args, mode = 'resize', encoder, pixelFormat } = target
        ? buildResizeEncoding(source, target, bitrate, process.env.JERUNG_RESIZE_ENCODER, gopFrames)
        : buildHdrEncoding(source, bitrate, process.env.JERUNG_HDR_ENCODER, gopFrames);
      const copyAudio = audio.codec_name === 'aac' && audio.profile === 'LC' &&
        [44100, 48000].includes(Number(audio.sample_rate)) && audio.channels === 2 && audio.channel_layout === 'stereo';
      const audioArgs = copyAudio ? ['-c:a', 'copy'] :
        ['-c:a', 'aac', '-profile:a', 'aac_low', '-ar', '48000', '-ac', '2', '-b:a', '192k'];
      const clock = /^1\/\d+$/.test(source.time_base) ? source.time_base.split('/')[1] : '90000';
      // Movie edit-list precision must represent fractional presentation starts.
      // Use exact rational clock denominators without a fixed 1000-tick rounding.
      const gcd = (a,b) => b ? gcd(b,a%b) : a;
      const lcm = (a,b) => a/gcd(a,b)*b;
      const startDenominator = stream => {
        const match = /^1\/(\d+)$/.exec(stream.time_base || '');
        const pts = Number(stream.start_pts || 0);
        if (!match || !Number.isSafeInteger(pts)) throw new Error('Unsupported source presentation clock');
        const scale = Number(match[1]);
        return scale/gcd(scale,Math.abs(pts));
      };
      const movieClock = lcm(lcm(1000,startDenominator(source)),startDenominator(audio));
      if (!Number.isSafeInteger(movieClock) || movieClock > 2147483647) throw new Error('Unsupported exact movie clock');
      await run(FFMPEG, [
        '-hide_banner', '-y', '-xerror', '-copyts', '-noautorotate', '-i', inputPath,
        '-map', '0:v:0', '-map', '0:a:0', '-map_metadata', '0', '-map_chapters', '-1',
        ...args, ...audioArgs, '-enc_time_base:v', `1/${clock}`, '-video_track_timescale', clock,
        '-force_key_frames', 'expr:gte(t,prev_forced_t+0.5)+isnan(prev_forced_t)',
        '-movie_timescale', String(movieClock), tempPath
      ]);
      const core = await probe(tempPath);
      const coreVideo = primaryVideo(core);
      const sourcePackets = await trackPackets(inputPath, source.index);
      const corePackets = await trackPackets(tempPath, coreVideo.index);
      verifyVideoTimeline(sourcePackets, corePackets, 0.0000021, false);
      const pts = sortedPresentation(corePackets);
      if (pts.some((time, i) => i > 0 && time === pts[i-1])) throw new Error('Duplicate transformed video timestamp');
      const coreAudio = audioStreams(core)[0];
      if (copyAudio) {
        const canonical = packets => packets.map(({side_data_list,...packet}) => packet);
        const [a,b] = await Promise.all([trackPackets(inputPath,audio.index),trackPackets(tempPath,coreAudio.index)]);
        if (JSON.stringify(canonical(a)) !== JSON.stringify(canonical(b)))
          throw new Error('Transformed original AAC packets or timing changed');
      }
      const syncTolerance = copyAudio ? 0.0021 : 1024 / 48000 + 0.0021;
      const start = stream => Number(stream.start_time ?? 0);
      const end = stream => start(stream) + Number(stream.duration);
      for (const [label, clock] of [['start', start], ['end', end]]) {
        const originalOffset = clock(audio) - clock(source);
        const coreOffset = clock(coreAudio) - clock(coreVideo);
        const drift = coreOffset - originalOffset;
        if (!Number.isFinite(drift) || Math.abs(drift) > syncTolerance) {
          throw new Error(`Transformed original A/V sync changed at ${label}: original=${originalOffset}s, transformed=${coreOffset}s, drift=${drift}s, tolerance=${syncTolerance}s`);
        }
      }
      const publishPath = path.join(tempDir, 'jerung-v14.mp4');
      const { patch, integrity, final } = await finalizeJerungV14(tempPath, publishPath, core);
      // Check the intentionally transformed video against its source, not the
      // padded V1.4 container duration.
      const videoTimed = info => ({ ...info, format: { ...info.format, duration: primaryVideo(info).duration ?? info.format.duration } });
      const properties = validatePreservedProperties(videoTimed(before), videoTimed(core), target);
      const video = primaryVideo(final);
      if (video.has_b_frames !== 0) throw new Error('Transformed output contains B-frames');
      if (target) validateResizeOutput(source, video, pixelFormat);
      else validateHdrOutput(video);
      const outputBytes = (await stat(publishPath)).size;
      await rename(publishPath, outputPath);
      return { success: true, method, mode, encoder, bitrate, settings, audioMode: copyAudio ? 'copy' : 'aac-lc',
        output: outputPath, outputBytes, properties, patch, integrity, postProcessingAudioMode: 'v14-primary-and-shared-aux' };
    }
    const { patch, integrity, final } = await finalizeNova(inputPath, tempPath, before);
    const source = primaryVideo(before);
    const target = primaryVideo(final);
    const outputBytes = (await stat(tempPath)).size;
    await rename(tempPath, outputPath);
    return { success: true, method, mode: 'vague-nova-v3.1', output: outputPath,
      inputBytes: inputStat.size, outputBytes, sourceVideoCodec: source.codec_name,
      outputVideoCodec: target.codec_name,
      properties: { width: target.width, height: target.height,
        fps: parseRate(target.avg_frame_rate) ?? parseRate(target.r_frame_rate), duration: duration(final) },
      patch, integrity };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}



// Signed change percentages always use the actual original input as denominator.
// A zero/unknown denominator produces null, not a misleading percentage.
async function referenceComparison(input, output, before, after, inputBytes, outputBytes) {
  const safeMeasure=async file=>{try{return await measureKilatFrame(file)}catch(error){return {metricsUnavailable:error.message}}};
  const [a,b]=await Promise.all([safeMeasure(input),safeMeasure(output)]);
  const fields={};
  function record(name, original, processed) {
    const numeric=typeof original==='number' && typeof processed==='number' && Number.isFinite(original) && Number.isFinite(processed);
    const comparable=original!=null&&processed!=null;
    const delta=numeric?processed-original:null;
    fields[name]={original:original??null,processed:processed??null,delta,
      percentChange:numeric&&original!==0?Number((100*delta/original).toFixed(4)):null,
      status:!comparable?'unknown':numeric?(delta>0?'increased':delta<0?'decreased':'unchanged'):
        original===processed?'unchanged':'changed'};
  }
  record('fileBytes',inputBytes,outputBytes);
  for(const name of ['movieTimescale','movieDurationSeconds','trackCount','moovBytes','mdatCount'])record(name,a[name],b[name]);
  for(const [kind,prefix] of [['vide','video'],['soun','audio']]){
    const x=a.tracks?.find(t=>t.handler===kind),y=b.tracks?.find(t=>t.handler===kind);
    for(const name of ['timescale','mediaDurationSeconds','samples','chunks','payloadBytes','keyframes','sttsEntries','cttsEntries'])
      record(prefix+'.'+name,x?.[name],y?.[name]);
    const s=kind==='vide'?primaryVideo(before):audioStreams(before)[0];
    const z=kind==='vide'?primaryVideo(after):audioStreams(after)[0];
    for(const name of ['codec_name','codec_tag_string','profile','pix_fmt','color_range','color_space','color_transfer','color_primaries'])
      record(prefix+'.'+name,s?.[name],z?.[name]);
    for(const name of ['width','height','bit_rate','sample_rate','channels']){
      if(s?.[name]!=null||z?.[name]!=null)record(prefix+'.'+name,s?.[name]!=null?Number(s[name]):null,z?.[name]!=null?Number(z[name]):null);
    }
    if(kind==='vide')record('video.fps',parseRate(s?.avg_frame_rate),parseRate(z?.avg_frame_rate));
  }
  return {fields,originalStructure:a,processedStructure:b,
    increased:Object.keys(fields).filter(k=>fields[k].status==='increased'),
    decreased:Object.keys(fields).filter(k=>fields[k].status==='decreased'),
    changed:Object.keys(fields).filter(k=>fields[k].status==='changed'),
    playbackDecode:'passed-local-strict-decode',tiktokVerification:'not-tested'};
}


function sortedPresentation(packets){
  return packets.map(p=>Number(p.pts_time)).sort((a,b)=>a-b);
}
function verifyVideoTimeline(a,b,tolerance,copy){
  if(!a.length||a.length!==b.length)throw new Error('V4 video sample count changed: '+a.length+' -> '+b.length);
  const ap=sortedPresentation(a),bp=sortedPresentation(b);
  const shift=bp[0]-ap[0];
  if(!Number.isFinite(shift)||Math.abs(shift)>tolerance)throw new Error('V4 video presentation start changed');
  for(let i=0;i<ap.length;i++){
    if(!Number.isFinite(ap[i])||!Number.isFinite(bp[i])||Math.abs(bp[i]-ap[i])>tolerance)
      throw new Error('V4 video presentation timestamp changed at '+i);
    if(copy){
      if(!a[i].data_hash||a[i].data_hash!==b[i].data_hash)throw new Error('V4 video packet changed at '+i);
      for(const key of ['dts_time','duration_time']){
        if(a[i][key]===undefined&&b[i][key]===undefined)continue;
        const diff=Number(b[i][key])-Number(a[i][key]);
        if(!Number.isFinite(diff)||Math.abs(diff)>(key==='duration_time'?0.0000021:tolerance))
          throw new Error('V4 video '+key+' changed at '+i);
      }
    }
  }
}
async function verifyFinalV4(original,core,output,sourceInfo,coreInfo,finalInfo,{native, transformed, audioTranscoded}){
  const s=primaryVideo(sourceInfo),c=primaryVideo(coreInfo),v=primaryVideo(finalInfo);
  const originalAudio=audioStreams(sourceInfo),coreAudio=audioStreams(coreInfo),finalAudio=audioStreams(finalInfo);
  if(originalAudio.length!==1||coreAudio.length!==1||finalAudio.length!==1)throw new Error('V4 requires exactly one audio track');
  const [cs,fs]=await Promise.all([streamDetails(core),streamDetails(output)]);
  const cv=cs.find(x=>x.codec_type==='video'),fv=fs.find(x=>x.codec_type==='video');
  for(const key of ['codec_name','codec_tag_string','profile','extradata_hash','pix_fmt','sample_aspect_ratio','color_range','color_space','color_transfer','color_primaries','time_base']){
    if(cv[key]!==fv[key])throw new Error('V4 final video configuration changed: '+key);
  }
  // Compare side data by type rather than incidental enumeration order.
  const canonical=value=>JSON.stringify(value,(key,val)=>val&&typeof val==='object'&&!Array.isArray(val)?
    Object.fromEntries(Object.keys(val).sort().map(k=>[k,val[k]])):val);
  const sides=stream=>(stream.side_data_list||[]).map(canonical).sort();
  if(!sameList(sides(cv),sides(fv)))throw new Error('V4 final HDR or display signaling changed');
  const [vp0,vp1,va0,va1]=await Promise.all([trackPackets(core,c.index),trackPackets(output,v.index),
    trackPackets(core,coreAudio[0].index),trackPackets(output,finalAudio[0].index)]);
  verifyVideoTimeline(vp0,vp1,0.0011,true);
  if (transformed) {
    const outputPts = sortedPresentation(vp1);
    if (outputPts.some((pts, i) => i > 0 && pts === outputPts[i - 1])) {
      throw new Error('V4 transformed output contains duplicate presentation timestamps');
    }
  }
  if (!native) {
    const sourcePackets = await trackPackets(original, s.index);
    verifyVideoTimeline(sourcePackets, vp1, transformed ? 0.0000021 : 0.0011, false);
  }
  const a=coreAudio[0],b=finalAudio[0];
  for(const field of ['codec_name','profile','sample_rate','channels','channel_layout','time_base']){
    if(a[field]!==b[field])throw new Error('V4 audio configuration changed: '+field);
  }
  if(va0.length!==va1.length||!va0.length)throw new Error('V4 audio packet count changed');
  for(let i=0;i<va0.length;i++){
    for(const key of ['pts_time','dts_time','duration_time']){
      if(va0[i][key]===undefined&&va1[i][key]===undefined)continue;
      const delta=Number(va1[i][key])-Number(va0[i][key]);
      if(!Number.isFinite(delta)||Math.abs(delta)>(key==='duration_time'?0.0000021:0.0011))
        throw new Error('V4 audio timing changed: '+key+' at '+i);
    }
  }
  const deltaStart=(x,y)=>Number(x.start_time||0)-Number(y.start_time||0);
  const syncTolerance = audioTranscoded ? 1024 / 48000 + 0.0021 : 0.0021;
  if(Math.abs(deltaStart(b,v)-deltaStart(originalAudio[0],s))>syncTolerance)
    throw new Error('V4 A/V presentation start sync changed');
  if (transformed) {
    const end = stream => Number(stream.start_time ?? 0) + Number(stream.duration);
    const drift = (end(b) - end(v)) - (end(originalAudio[0]) - end(s));
    if (!Number.isFinite(drift) || Math.abs(drift) > syncTolerance) {
      throw new Error('V4 A/V presentation end sync changed');
    }
  }
  // Validate the actual published file, not just the temporary mux.
  await run(FFMPEG,['-v','error','-xerror','-i',output,'-map','0:v:0','-map','0:a:0','-f','null','-']);
  const [framesA,framesB]=await Promise.all([frameHashes(core,true),frameHashes(output,true)]);
  if (!framesA.length || !sameList(framesA, framesB)) throw new Error('V4 final decoded video differs from core');
  if (transformed && framesB.length !== vp1.length) {
    throw new Error(`V4 decoded ${framesB.length} frames from ${vp1.length} video samples`);
  }
  return {videoPacketHashesMatch:true,decodedFrameHashesMatch:true,videoConfigMatch:true,
    audioTimingMatch:true,videoFrameCount:framesB.length,audioPacketCount:va1.length,
    videoComparedAgainst:native?'original':'encoded-core',audioTailChangedIntentionally:4,
    localDecodePassed:true,tiktokVerification:'not-tested'};
}
