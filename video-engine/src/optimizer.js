import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { patchKilatFrame, variants } from './kilatframe.js';
import { optimizeTimestamp } from './timestamp.js';
import { buildHdrEncoding, validateHdrOutput } from './hdr.js';
import { buildResizeEncoding, resizeDimensions, validateResizeOutput } from './resize.js';

const MAX_INPUT_BYTES = Number(process.env.MAX_INPUT_BYTES || 150 * 1024 * 1024);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const TIMEOUT_MS = Number(process.env.FFMPEG_TIMEOUT_MS || 15 * 60 * 1000);
const ENCODE_MODE = (process.env.JERUNG_ENCODE_MODE || 'timestamp').toLowerCase();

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

export function validatePreservedProperties(before, after, dimensions, fpsTolerance = 0.01) {
  const a = primaryVideo(before);
  const b = primaryVideo(after);
  if (!a || !b) throw new Error('Input or output has no video stream');
  const expected = dimensions ?? a;
  if (expected.width !== b.width || expected.height !== b.height) {
    throw new Error(`Resolution changed: expected ${expected.width}x${expected.height}, got ${b.width}x${b.height}`);
  }
  const fpsA = parseRate(a.avg_frame_rate) ?? parseRate(a.r_frame_rate);
  const fpsB = parseRate(b.avg_frame_rate) ?? parseRate(b.r_frame_rate);
  if (!near(fpsA, fpsB, fpsTolerance + 1e-9)) throw new Error(`Frame rate changed: ${fpsA} -> ${fpsB}`);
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
    '-v', 'error', ...(strict ? ['-xerror'] : []), '-i', file, '-map', '0:v:0', '-f', 'framemd5', '-'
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

async function optimizeHevc(input, output, before, { onGenerated, fpsTolerance }) {
  const source = primaryVideo(before);
  const streamCopy = source.codec_name === 'hevc';
  if (!streamCopy && source.codec_name !== 'h264') {
    throw new Error(`HQ HEVC mode supports H.264 or HEVC input, received ${source.codec_name}`);
  }
  if ((streamCopy && before.streams.filter(s => s.codec_type === 'video').length !== 1) || source.disposition?.attached_pic) {
    throw new Error('Strict HEVC copy requires exactly one video track');
  }
  const preserveClock = process.env.JERUNG_PRESERVE_VIDEO_CLOCK === '1';
  const originalClock = /^1\/(\d+)$/.exec(source.time_base ?? '');
  const requestedClock = preserveClock && originalClock ? Number(originalClock[1]) : null;
  const timescale = streamCopy ? null : requestedClock ?? await integerCfr(input, source);
  const settings = streamCopy ? null : {
    bitrate: chooseHevcBitrate(source), gopFrames: 30, bFrames: 0, videoTrackTimescale: timescale
  };
  const videoArgs = streamCopy ? ['-c:v', 'copy', ...(requestedClock ? ['-video_track_timescale', String(requestedClock)] : [])] : [
    '-c:v', 'libx265', '-preset', 'medium',
    '-b:v', String(settings.bitrate), '-pix_fmt', source.pix_fmt,
    '-fps_mode', 'passthrough',
    '-x265-params', 'keyint=30:min-keyint=30:scenecut=0:bframes=0:open-gop=0',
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
    ...(dolbyVision ? ['-strict', 'unofficial'] : []), '-movflags', '+faststart', output
  ]);

  onGenerated();
  const after = await probe(output);
  const result = primaryVideo(after);
  const properties = validatePreservedProperties(before, after, undefined, fpsTolerance);
  if (result.codec_name !== 'hevc' || result.pix_fmt !== source.pix_fmt) {
    throw new Error('HQ output must be HEVC with the original pixel format');
  }
  if (!streamCopy && result.has_b_frames !== 0) throw new Error('HQ encode produced B-frames');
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

export async function optimizeVideo(input, output, { method = 'jerung', resolution, kilatframe = 'V0', experimentalValidation = false } = {}) {
  if (!['jerung', 'hdr', 'resize'].includes(method)) throw new Error(`Unknown processing method: ${method}`);
  if (!variants.includes(kilatframe) || (kilatframe !== 'V0' && (method !== 'jerung' || ENCODE_MODE !== 'hq-hevc'))) {
    throw new Error('KilatFrame requires the HQ HEVC method and a variant from V0 to V4');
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

  let generated = false;
  const onGenerated = () => { generated = true; };
  try {
    if (method === 'hdr' || method === 'resize') {
      const source = primaryVideo(before);
      const target = method === 'resize' ? resizeDimensions(source, resolution) : undefined;
      const bitrate = chooseHevcBitrate({ ...source, ...target });
      const { args, mode = 'resize', encoder, pixelFormat } = target
        ? buildResizeEncoding(source, target, bitrate, process.env.JERUNG_RESIZE_ENCODER)
        : buildHdrEncoding(source, bitrate, process.env.JERUNG_HDR_ENCODER);
      await run(FFMPEG, [
        '-hide_banner', '-y', '-noautorotate', '-i', inputPath,
        '-map', '0:v:0', '-map', '0:a?', '-map_metadata', '0', '-map_chapters', '0',
        ...args, tempPath
      ]);
      const after = await probe(tempPath);
      const properties = validatePreservedProperties(before, after, target);
      if (target) validateResizeOutput(source, primaryVideo(after), pixelFormat);
      else validateHdrOutput(primaryVideo(after));
      if (audioStreams(before).length !== audioStreams(after).length) throw new Error('Audio stream count changed');
      const outputBytes = (await stat(tempPath)).size;
      await rename(tempPath, outputPath);
      return { success: true, mode, encoder, bitrate, output: outputPath, outputBytes, properties };
    }

    if (ENCODE_MODE === 'timestamp') {
      const timestampRun = async (command, args, options) => {
        const result = await run(command, args, options);
        if (command === FFMPEG && args.at(-1) === tempPath) onGenerated();
        return result;
      };
      const result = await optimizeTimestamp(inputPath, tempPath, before, {run: timestampRun, probe, ffmpeg: FFMPEG, ffprobe: FFPROBE});
      const outputBytes = (await stat(tempPath)).size;
      await rename(tempPath, outputPath);
      return {success:true, output:outputPath, inputBytes:inputStat.size, outputBytes, ...result};
    }

    if (ENCODE_MODE === 'hq-hevc') {
      const result = await optimizeHevc(inputPath, tempPath, before, { onGenerated, fpsTolerance: experimentalValidation ? 0.1 : 0.01 });
      const publishPath = kilatframe === 'V0' ? tempPath : path.join(tempDir, 'kilatframe.mp4');
      const patch = kilatframe === 'V0' ? undefined :
        await patchKilatFrame(tempPath, publishPath, kilatframe, { audio: audioStreams(await probe(tempPath)) });
      const outputBytes = (await stat(publishPath)).size;
      await rename(publishPath, outputPath);
      return { success: true, output: outputPath, inputBytes: inputStat.size, outputBytes, ...result, patch };
    }

    if (ENCODE_MODE === 'adaptive') {
      const encoded = await encodeAdaptive(inputPath, tempPath, before, inputStat.size);
      await rename(tempPath, outputPath);
      return {
        success: true,
        mode: 'adaptive-x264-reencode',
        output: outputPath,
        ...encoded
      };
    }

    // Default compatibility path: preserve original compressed video bitstream.
    const copyArgs = [
      '-hide_banner', '-y', '-i', inputPath,
      '-map', '0:v:0', '-map', '0:a?',
      '-map_metadata', '0', '-map_chapters', '0',
      '-c', 'copy', '-movflags', '+faststart', tempPath
    ];
    try {
      await run(FFMPEG, copyArgs);
      const after = await probe(tempPath);
      const integrity = await verifyStreamCopy(inputPath, tempPath, before, after);
      await rename(tempPath, outputPath);
      return {
        success: true,
        mode: 'container-remux-stream-copy',
        output: outputPath,
        inputBytes: inputStat.size,
        outputBytes: (await stat(outputPath)).size,
        sourceVideoCodec: primaryVideo(before).codec_name,
        outputVideoCodec: primaryVideo(after).codec_name,
        properties: validatePreservedProperties(before, after),
        integrity
      };
    } catch (copyError) {
      await rm(tempPath, { force: true });
      // A single controlled fallback if stream copy cannot be verified.
      const settings = chooseAdaptiveEncoding({ ...primaryVideo(before), duration: duration(before) }, inputStat.size);
      await run(FFMPEG, [
        '-hide_banner', '-y', '-i', inputPath,
        '-map', '0:v:0', '-map', '0:a?',
        '-map_metadata', '0', '-map_chapters', '0',
        ...buildX264Args(settings),
        '-pix_fmt', primaryVideo(before).pix_fmt || 'yuv420p',
        '-fps_mode', 'passthrough',
        '-c:a', 'copy', '-movflags', '+faststart', tempPath
      ]);
      const after = await probe(tempPath);
      const properties = validatePreservedProperties(before, after);
      await rename(tempPath, outputPath);
      return {
        success: true,
        mode: 'adaptive-x264-fallback',
        fallbackReason: copyError.message,
        output: outputPath,
        inputBytes: inputStat.size,
        outputBytes: (await stat(outputPath)).size,
        settings,
        properties,
        integrity: {
          packetHashesMatch: false,
          decodedFrameHashesMatch: 'not-applicable-after-re-encode',
          note: 'Re-encoding changes compressed frames; inspect output quality before publishing.'
        }
      };
    }
  } catch (error) {
    if (!experimentalValidation || !generated) throw error;
    const { size: outputBytes } = await stat(tempPath);
    if (!outputBytes) throw error;
    await rename(tempPath, outputPath);
    return { success: true, output: outputPath, outputBytes, validationErrors: [error.message] };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

