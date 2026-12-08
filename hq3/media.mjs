import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';

export function run(command, args, { onLine, env, cwd, allowFailure = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env }, cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }, 15 * 60_000);
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-6000); });
    if (onLine) {
      createInterface({ input: child.stdout }).on('line', line => {
        stdout = (stdout + line + '\n').slice(-6000);
        onLine(line);
      });
    } else {
      child.stdout.on('data', data => { stdout = (stdout + data).slice(-2_000_000); });
    }
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      if (timedOut || (code !== 0 && !allowFailure)) {
        reject(new Error(timedOut ? 'Media process exceeded 15 minutes' : (stderr || stdout || `${command} exited ${code}`).trim()));
      } else {
        resolve({ stdout, stderr: stderr.trim(), code });
      }
    });
  });
}

const number = value => value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
export function rate(value = '') {
  const [n, d = 1] = value.split('/').map(Number);
  return d > 0 && n > 0 ? n / d : null;
}
const inputFlags = ['-protocol_whitelist', 'file,pipe'];

async function boxes(file, size) {
  const fd = await open(file);
  const result = [];
  let warning = null;
  async function walk(start, end, parent) {
    const occurrences = {};
    for (let at = start; at + 8 <= end;) {
      if (result.length >= 512) {
        warning = 'Box listing limited to 512 entries';
        return;
      }
      const head = Buffer.alloc(16);
      await fd.read(head, 0, Math.min(16, end - at), at);
      const first = head.readUInt32BE();
      const length = first === 1 ? Number(head.readBigUInt64BE(8)) : first || end - at;
      const header = first === 1 ? 16 : 8;
      const type = head.toString('latin1', 4, 8);
      if (!Number.isSafeInteger(length) || length < header || at + length > end) {
        warning = `Invalid or trailing data at byte ${at}`;
        return;
      }
      occurrences[type] = (occurrences[type] || 0) + 1;
      const path = `${parent}/${type}[${occurrences[type]}]`;
      const item = { path, offset: at, size: length };
      result.push(item);
      if (['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'moof', 'traf'].includes(type)) {
        await walk(at + header, at + length, path);
      }
      if (['mvhd', 'mdhd'].includes(type) && length >= header + 20) {
        const bytes = Buffer.alloc(32);
        await fd.read(bytes, 0, Math.min(32, length - header), at + header);
        item.timescale = bytes.readUInt32BE(bytes[0] === 1 ? 20 : 12);
      }
      at += length;
      if (at < end && end - at < 8) warning = `Trailing bytes at offset ${at}`;
    }
  }
  try { await walk(0, size, ''); } finally { await fd.close(); }
  return { boxes: result, warning };
}

export async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputFlags, '-f', 'mov',
    '-show_streams', '-show_format', '-show_data_hash', 'sha256', '-of', 'json', file]);
  const { streams, format } = JSON.parse(stdout);
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!video?.width || !video?.height) throw new Error('An MP4 or MOV with a real video track is required');
  const audio = streams.filter(s => s.codec_type === 'audio');
  const size = (await stat(file)).size;
  const hdr = {
    primaries: video.color_primaries, transfer: video.color_transfer, matrix: video.color_space,
    range: video.color_range, pixelFormat: video.pix_fmt, streamSideData: video.side_data_list ?? []
  };
  return { size, format, streams, video, audio, hdr, container: await boxes(file, size) };
}

async function packets(file, meta) {
  const streams = new Map([meta.video, ...meta.audio].map(({ index }) => [index, {
    hash: createHash('sha256'), timingHash: createHash('sha256'), prefixHash: createHash('sha256'), tail: [], origin: null, count: 0, gops: [], keyCount: 0, lastKey: null,
    firstPts: null, endPts: null, lastDts: null, backwardsDts: 0, missingTimestamps: 0, maxDtsGap: 0, missingHashes: 0
  }]));
  const { stderr, code } = await run('ffprobe', ['-v', 'error', ...inputFlags, '-show_packets',
    '-show_data_hash', 'sha256', '-show_entries', 'packet=stream_index,pts_time,dts_time,duration_time,flags,data_hash',
    '-of', 'compact=p=0', file], { allowFailure: true, onLine(line) {
      const fields = Object.fromEntries(line.split('|').filter(s => s.includes('=')).map(s => s.split('=')));
      const track = streams.get(Number(fields.stream_index));
      if (!track) return;
      const { data_hash: hash, flags } = fields;
      if (hash?.startsWith('SHA256:')) {
        track.hash.update(hash + '\n');
        if (track.tail.length === 4) track.prefixHash.update(track.tail.shift() + '\n');
        track.tail.push(hash);
      }
      else track.missingHashes++;
      const pts = number(fields.pts_time);
      const dts = number(fields.dts_time);
      if (pts === null || dts === null) track.missingTimestamps++;
      track.origin ??= dts ?? pts;
      const relative = value => value === null ? '' : Math.round((value - track.origin) * 1e6);
      track.timingHash.update(`${relative(pts)},${relative(dts)},${fields.duration_time ?? ''}\n`);
      if (pts !== null) {
        track.firstPts = Math.min(track.firstPts ?? pts, pts);
        const end = pts + (number(fields.duration_time) ?? 0);
        track.endPts = Math.max(track.endPts ?? end, end);
      }
      if (dts !== null) {
        if (track.lastDts !== null) {
          if (dts < track.lastDts) track.backwardsDts++;
          track.maxDtsGap = Math.max(track.maxDtsGap, dts - track.lastDts);
        }
        track.lastDts = dts;
      }
      if (flags?.includes('K')) {
        if (track.lastKey !== null && track.gops.length < 300) track.gops.push(track.count - track.lastKey);
        track.lastKey = track.count;
        track.keyCount++;
      }
      track.count++;
    }
  });
  return { error: stderr || (code ? `ffprobe exited ${code}` : null),
    tracks: Object.fromEntries([...streams].map(([id, { hash, timingHash, prefixHash, origin, ...track }]) => [
      id, { ...track, sha256: track.count && !track.missingHashes ? hash.digest('hex') : null,
        prefixWithoutLastFourSha256: track.count >= 4 && !track.missingHashes ? prefixHash.digest('hex') : null, timelineSha256: track.count && origin !== null ? timingHash.digest('hex') : null }
    ])) };
}

async function decode(file, video) {
  const fullHash = createHash('sha256');
  let frameCount = 0;
  let lastHash;
  let runLength = 0;
  let longestRepeatedRun = 0;
  let duration;
  let firstPts;
  let endPts;
  let lastPts;
  let timedFrames = 0;
  let timebase;
  const { stderr, code } = await run('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '2', ...inputFlags,
    '-i', file, '-map', `0:${video.index}`, '-fps_mode', 'passthrough',
    '-enc_time_base:v', 'demux', '-noautoscale', '-c:v', 'rawvideo', '-threads:v', '1',
    '-f', 'framehash', '-hash', 'sha256', '-'], { allowFailure: true, onLine(line) {
      if (line.startsWith('#tb 0:')) timebase = rate(line.split(':')[1].trim());
      if (!/^0,/.test(line)) return;
      const [, , pts, ticks, , hash] = line.split(',').map(s => s.trim());
      if (!hash) return;
      fullHash.update(hash + '\n');
      frameCount++;
      runLength = hash === lastHash ? runLength + 1 : 1;
      longestRepeatedRun = Math.max(longestRepeatedRun, runLength);
      lastHash = hash;
      if (timebase && number(pts) !== null) {
        timedFrames++;
        firstPts = Math.min(firstPts ?? Number(pts), Number(pts));
        lastPts = Math.max(lastPts ?? Number(pts), Number(pts));
        endPts = Math.max(endPts ?? -Infinity, Number(pts) + (number(ticks) ?? 0));
        duration = (endPts - firstPts) * timebase;
      }
    }
  });
  const presentationSpan = timedFrames === frameCount && lastPts > firstPts ? (lastPts - firstPts) * timebase : null;
  return { presentationSpan, cadenceFps: presentationSpan ? (frameCount - 1) / presentationSpan : null,
    ok: code === 0 && !stderr && frameCount > 0, code, errors: stderr || null,
    frameCount, duration, actualFps: duration > 0 ? frameCount / duration : null,
    longestRepeatedRun, pixelSha256: frameCount ? fullHash.digest('hex') : null };
}

async function inspectFrameSideData(file, index) {
  // Bounded first sample for HDR mastering and content-light metadata.
  const { stdout } = await run('ffprobe', ['-v', 'error', ...inputFlags, '-select_streams', String(index),
    '-read_intervals', '%+#24', '-show_frames', '-show_entries', 'frame=side_data_list:frame_side_data',
    '-of', 'json', file], { allowFailure: true });
  const frames = JSON.parse(stdout || '{}').frames ?? [];
  return [...new Map(frames.flatMap(f => f.side_data_list ?? [])
    .filter(s => !/unregistered/i.test(s.side_data_type))
    .map(s => [JSON.stringify(s), s])).values()];
}

export async function inspect(file, stage = () => {}) {
  stage('Reading container and stream metadata');
  const meta = await probe(file);
  stage('Hashing encoded video and audio packets');
  meta.packets = await packets(file, meta);
  stage('Decoding frames and checking playback timing');
  meta.decode = await decode(file, meta.video);
  meta.audioDecode = [];
  for (const audio of meta.audio) {
    const { code, stderr } = await run('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', ...inputFlags,
      '-i', file, '-map', `0:${audio.index}`, '-f', 'null', '-'], { allowFailure: true });
    meta.audioDecode.push({ index: audio.index, ok: code === 0 && !stderr, code, errors: stderr || null });
  }
  meta.hdr.sampledFrameSideData = await inspectFrameSideData(file, meta.video.index);
  const video = meta.packets.tracks[meta.video.index];
  meta.audioSync = meta.audio.map(stream => {
    const track = meta.packets.tracks[stream.index];
    return { index: stream.index,
      startDeltaSeconds: offset(track.firstPts, video.firstPts),
      endDeltaSeconds: offset(track.endPts, video.endPts) };
  });
  meta.fileSha256 = await sha256File(file);
  return meta;
}

function offset(a, b) { return a === null || b === null ? null : a - b; }
export async function sha256File(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

const payload = (meta, stream) => meta.packets?.tracks?.[stream.index];
function equalHash(a, b) { return a && b ? a === b : null; }

export function compare(before, after, { expectedTimingScale } = {}) {
  const v1 = payload(before, before.video);
  const v2 = payload(after, after.video);
  const a = before.decode;
  const b = after.decode;
  const sameVideo = equalHash(v1?.sha256, v2?.sha256);
  const samePixels = equalHash(a?.pixelSha256, b?.pixelSha256);
  const issues = [];
  if (!b?.ok) issues.push('FFmpeg video decoding failed or produced no frames');
  for (const audio of after.audioDecode ?? []) {
    if (!audio.ok) issues.push(`FFmpeg audio decoding failed for stream ${audio.index}`);
  }
  if (after.packets?.error) issues.push('FFprobe reported packet-read errors');
  const expectedMaxGap = expectedTimingScale && v1 ? v1.maxDtsGap * expectedTimingScale + 0.002 : 0;
  if (v2?.backwardsDts || v2?.maxDtsGap > Math.max(0.5, expectedMaxGap)) {
    issues.push('Unexpected video decode timestamp discontinuity or gap over 500 ms');
  }
  if (expectedTimingScale === undefined && a?.actualFps && b?.actualFps && b.actualFps < a.actualFps * 0.8 &&
      b.duration > a.duration * 1.15) issues.push('Possible slow motion relative to source');
  if (b?.actualFps && b.longestRepeatedRun >= b.actualFps &&
      b.longestRepeatedRun > (a?.longestRepeatedRun ?? 0)) issues.push('New run of identical decoded frames lasting about a second or more');
  if (after.audioSync?.some((track, i) => ['startDeltaSeconds', 'endDeltaSeconds'].some(key =>
    Math.abs(track[key] ?? 0) > 0.15 && Math.abs((track[key] ?? 0) - (before.audioSync?.[i]?.[key] ?? 0)) > 0.12))) {
    issues.push('Audio track timing differs from video by more than 150 ms');
  }
  return { sameVideoTimeline: equalHash(v1?.timelineSha256, v2?.timelineSha256),
    sameFile: equalHash(before.fileSha256, after.fileSha256), sameVideo, samePixels,
    sameVideoConfiguration: equalHash(before.video.extradata_hash, after.video.extradata_hash),
    audioPayloadMatches: after.audio.map((stream, i) => before.audio[i] ?
      equalHash(payload(before, before.audio[i])?.sha256, payload(after, stream)?.sha256) : null),
    issues };
}
