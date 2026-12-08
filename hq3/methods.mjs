import { copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { rate, run } from './media.mjs';

const script = name => fileURLToPath(new URL(name, import.meta.url));
const int = (value, min, max) => ({ value, min, max, integer: true });
const numeric = (value, min, max) => ({ value, min, max });
const bitrate = value => ({ value, pattern: '^\\d{1,5}k$' });
const choice = (value, choices) => ({ value, choices });
const unsupported = reason => ({ available: false, reason });

const deliveryOptions = {
  crf: int(18, 0, 51), mbps: numeric(20, 0.1, 100),
  preset: choice('slow', ['ultrafast', 'veryfast', 'fast', 'medium', 'slow', 'slower', 'veryslow'])
};

export const methods = [
  ['original', 'Original Video', 'Byte-identical control'],
  ['hq1', 'JERUNG HQ1', 'HEVC stream copy or explicit H.264 → HEVC encode; audio copy'],
  ['hq2', 'JERUNG HQ2', 'Video and audio stream copy with timestamp remux'],
  ['noblur', 'NoBlur · Inflate', 'Container and video sample-table patch', unsupported('Source is available but no redistribution license was found')],
  ['noblur-vfi', 'NoBlur · VFI + Inflate', 'Interpolation, re-encode and sample-table patch', unsupported('Source is available but no redistribution license was found')],
  ['trace', 'TK-Optimize · Trace', 'Container patch; HEVC explicitly converted to H.264 when selected'],
  ['stealth', 'TK-Optimize · Stealth', 'Video copy, AAC re-encode, duplicate audio track and container patch', { audioBitrate: bitrate('346k') }],
  ['shadow', 'TK-Optimize · Shadow', 'Video and audio re-encode plus container patch', {
    videoBitrate: bitrate('34949k'), audioBitrate: bitrate('128k'), fps: { value: '990899/16517', pattern: '^[1-9]\\d{0,6}/[1-9]\\d{0,5}$' }
  }],
  ['bitrate', 'TK-Optimize · Delivery bitrate', 'Explicit H.264 encode with CRF and VBV cap; audio copy', deliveryOptions],
  ['trace-bitrate', 'TK-Optimize · Trace + delivery bitrate', 'Experimental combination: explicit H.264 encode, audio copy and Trace container patch', deliveryOptions],
  ['dummy-audio', 'TikTok Lossless Upload · Audio tail (OBX)', 'Default OBX patch rewrites or appends AAC samples; video copy'],
  ['tikutils-obx', 'TikUtils · OBX', 'Pinned TikUtils core; AAC tail and metadata patch'],
  ['tikutils-slsr', 'TikUtils · SLSR', 'Pinned TikUtils core; silent AAC tail'],
  ['tikutils-mvhd', 'TikUtils · MVHD', 'Pinned TikUtils core; movie header and metadata patch'],
  ['tikutils-legacy', 'TikUtils · Legacy', 'Pinned TikUtils core; MP4 tables and metadata patch', {
    inflation_rate: int(10, 1, 10), trailing_bytes: int(184100, 0, 200000)
  }],
  ['tikutils-encode', 'TikUtils · MOV encode + OBX', 'MOV input only; explicit video and audio encode then OBX', {
    crf: int(18, 0, 51), codec: choice('h264', ['h264', 'h265'])
  }],
  ['tikutils-remux', 'TikUtils · MOV remux + OBX', 'MOV input only; video and audio remux then OBX'],
  ['silent-tail', 'Open Quality Method · Silent Tail', 'Append AAC silence and validate audio prefix; video copy'],
  ['ut0ku', 'ut0ku · 120 FPS Method', 'Movie and media timescale and duration patch'],
  ['luis', 'LuisAlves10 · FPS Compression Bypasser', 'Movie and media timing patch', { scale: { ...numeric(null, 0.01, 4), optional: true } }],
  ['pascha', 'paschafps · TikTok Quality Method', 'Windows FFmpeg workflow', unsupported('Windows release batch source is available; no redistribution license was found')],
  ['tmd', 'TMD Optimizer · Controlled Encoding', 'Preset scaling, FPS conversion, video and AAC encoding. Upstream H.264 presets fail on the hvc1 tag.', {
    preset: choice('standard', ['standard', 'high', '4k', 'horizontal', 'vertical'])
  }]
].map(([id, name, operation, config = {}]) => ({
  id, name, operation, available: config.available !== false, reason: config.reason,
  input: id.startsWith('tikutils-') && /(?:encode|remux)$/.test(id) ? '.mov' : undefined,
  fields: config.available === false ? {} : config
}));

export function settings(method, supplied = {}) {
  return Object.fromEntries(Object.entries(method.fields).map(([key, field]) => {
    const value = supplied?.[key] ?? field.value;
    if (field.optional && (value === '' || value === null)) return [key, null];
    const valid = field.choices ? field.choices.includes(value) : field.pattern ?
      typeof value === 'string' && new RegExp(field.pattern).test(value) :
      typeof value === 'number' && value >= field.min && value <= field.max && (!field.integer || Number.isInteger(value));
    if (!valid) throw new Error(`Invalid ${key} for ${method.name}`);
    return [key, value];
  }));
}

// FFmpeg argv port of src/videoProcessor.js at a062075. SPDX-License-Identifier: ISC
const tmd = {
  standard: ['libx264', '4000k', '192k', 1920, 1080, 30, 23],
  high: ['libx264', '6000k', '256k', 1920, 1080, 30, 20],
  '4k': ['libx264', '15000k', '320k', 3840, 2160, 30, 20],
  horizontal: ['libx265', '8000k', '256k', 1440, 1080, 60, 23],
  vertical: ['libx265', '8000k', '256k', 1080, 1440, 60, 23]
};

export async function processMedia(id, input, output, meta, options, stage, tempDirectory) {
  const onLine = line => { if (line.trim()) stage(line.slice(0, 200)); };
  const env = { TMPDIR: tempDirectory, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' };
  if (id === 'original') return copyFile(input, output);
  if (id === 'hq1' || id === 'hq2') {
    if (id === 'hq1') stage(meta.video.codec_name === 'hevc' ? 'HEVC stream copy and integrity verification' : 'Explicit H.264 to HEVC encoding');
    return run(process.execPath, [script('hq.mjs'), input, output], {
      env: { ...env, JERUNG_ENCODE_MODE: id === 'hq1' ? 'hq-hevc' : 'timestamp' }
    });
  }
  if (id === 'tmd') {
    const [codec, video, audio, width, height, fps, crf] = tmd[options.preset];
    return run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      '-progress', 'pipe:1', '-nostats', '-i', input, '-c:v', codec, '-b:v', video,
      '-r', String(fps), '-vf', `scale=${width}:${height}:flags=lanczos`, '-preset', 'medium',
      '-pix_fmt', 'yuv420p', '-crf', String(crf), '-movflags', '+faststart', '-g', '120',
      '-tag:v', 'hvc1', '-c:a', 'aac', '-b:a', audio, '-ac', '2', '-ar', '48000', output], {
      env, onLine(line) { if (line.startsWith('out_time=')) stage(`FFmpeg encoded through ${line.slice(9)}`); }
    });
  }
  if (['trace', 'trace-bitrate', 'silent-tail', 'ut0ku', 'luis', 'dummy-audio'].includes(id) || id.startsWith('tikutils-')) {
    if (meta.container.boxes.some(box => box.path.startsWith('/moof['))) throw new Error('This method requires unfragmented MP4/MOV');
  }
  if (id === 'ut0ku') options = { fps: rate(meta.video.r_frame_rate) };
  if (id === 'shadow' && rate(options.fps) > 240) throw new Error('Frame rate exceeds the lab limit of 240 FPS');
  return run('python3', [script('process.py'), id, input, output, JSON.stringify(options)], { env, onLine });
}
