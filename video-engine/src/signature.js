import { writeFile } from 'node:fs/promises';
import { box, matchesV4, only, parse, readMp4, rows, sizesOf } from './kilatframe.js';

const encoder = 'JERUNG HD';
const comment = 'JHD-HQ-V1';
const child = (node, type) => only(node.children, [type]);
const table = track => child(child(child(track, 'mdia'), 'minf'), 'stbl');
const join = nodes => Buffer.concat(nodes.map(node => node.raw));

function tag(type, value) {
  const text = Buffer.concat([Buffer.from('0000000100000000', 'hex'), Buffer.from(value)]);
  return box(type, box('data', text));
}

function signedMetadata(movie) {
  const udta = only(movie.children, ['udta'], true);
  const entries = udta ? parse(udta.body) : [];
  const meta = only(entries, ['meta'], true);
  const fields = meta ? parse(meta.body, 4) : [];
  const list = only(fields, ['ilst'], true);
  const items = list ? parse(list.body).filter(item => !['©too', '©cmt'].includes(item.type)) : [];
  const handler = box('hdlr', Buffer.concat([Buffer.alloc(8), Buffer.from('mdirappl'), Buffer.alloc(9)]));
  const body = Buffer.concat([
    Buffer.alloc(4), meta ? join(fields.filter(field => field.type !== 'ilst')) : handler,
    box('ilst', Buffer.concat([join(items), tag('©too', encoder), tag('©cmt', comment)]))
  ]);
  return box('udta', Buffer.concat([join(entries.filter(entry => entry.type !== 'meta')), box('meta', body)]));
}

function layout(top) {
  const types = top.map(node => node.type).join();
  if (types === 'ftyp,moov,free,mdat') return 'nova';
  if (types === 'ftyp,moov,free,free,mdat,mdat') return 'v4';
  return null;
}

// The two Nova AAC tracks share chunks, but only track 2 switches to the
// second sample description for the last eight access units.
function matchesNova(top) {
  const [, movie, free, media] = top;
  const tracks = movie.children.filter(node => node.type === 'trak');
  if (tracks.length !== 4 || free.size !== 8) return false;
  const ids = tracks.map(track => {
    const header = child(track, 'tkhd').body;
    return header.readUInt32BE(header[0] === 1 ? 20 : 12);
  });
  if (ids.join() !== '1,4,2,3') return false;
  const [video, original, shared, duplicate] = tracks.map(table);
  const offsets = node => {
    const chunks = child(node, 'stco');
    return rows(chunks, 4).map(at => chunks.body.readUInt32BE(at));
  };
  const source = offsets(original);
  const sharedOffsets = offsets(shared);
  const count = sharedOffsets.length;
  const mapping = child(shared, 'stsc');
  const runs = rows(mapping, 12).map(at => [0, 4, 8].map(i => mapping.body.readUInt32BE(at + i)));
  const audioSizes = sizesOf(child(original, 'stsz'));
  return count >= 20 && source.length === 1 &&
    source[0] + audioSizes.reduce((sum, size) => sum + size, 0) === media.offset + media.size &&
    [offsets(video), sharedOffsets].every(list => list.length && list.every(pos =>
      pos >= media.offset + media.header && pos < source[0])) &&
    child(shared, 'stsd').body.readUInt32BE(4) === 2 &&
    child(duplicate, 'stsd').body.readUInt32BE(4) === 1 &&
    sizesOf(child(shared, 'stsz')).length === count &&
    runs.length === 2 && runs[0].join() === '1,1,1' && runs[1].join() === [count - 7, 1, 2].join() &&
    ['stco', 'stsz', 'stts'].every(type => child(shared, type).body.equals(child(duplicate, type).body));
}

function formula(data, top) {
  if (layout(top) === 'nova' && matchesNova(top)) return 'Vague Nova V2';
  if (layout(top) === 'v4' && matchesV4(data)) return 'KilatFrame V4';
  return null;
}

// Only called on private, validated HQ staging files. Never remux the media.
export async function signHQ(file) {
  const data = await readMp4(file);
  const top = parse(data);
  const pattern = formula(data, top);
  if (!pattern) throw new Error('Unrecognized HQ staging file');
  const [ftyp, movie] = top;
  const metadata = signedMetadata(movie);
  const children = movie.children.filter(node => node.type !== 'udta');
  const delta = metadata.length - (movie.children.find(node => node.type === 'udta')?.size ?? 0);
  const shadow = layout(top) === 'v4';
  const shift = shadow ? 2 * delta : delta;
  // Change absolute addresses only. Shared AAC chunks move together.
  for (const track of children.filter(node => node.type === 'trak')) {
    const offsets = child(table(track), 'stco');
    for (const at of rows(offsets, 4)) {
      offsets.body.writeUInt32BE(offsets.body.readUInt32BE(at) + shift, at);
    }
  }
  const moov = box('moov', Buffer.concat([join(children), metadata]));
  const prefix = [ftyp.raw, moov];
  if (shadow) {
    // The existing shadow uses relative addresses. Its offsets stay valid.
    const relative = parse(top[2].body, 0, top[2].body.length - 20);
    prefix.push(box('free', Buffer.concat([
      join(relative.filter(node => node.type !== 'udta')), metadata, Buffer.alloc(20)
    ])));
  }
  const result = Buffer.concat([...prefix, data.subarray(top[shadow ? 3 : 2].offset)]);
  if (formula(result, parse(result)) !== pattern) throw new Error('HQ layout changed while signing');
  await writeFile(file, result);
  return { pattern, shift, moovSize: moov.length };
}

export function hasSignature(info) {
  const tags = info.format?.tags;
  return tags?.encoder === encoder && tags.comment === comment;
}

export async function inspectSignature(file, probe) {
  const report = { detection: 'Unknown', encoder: null, comment: null, pattern: null };
  try {
    const info = await probe(file);
    report.encoder = info.format?.tags?.encoder ?? null;
    report.comment = info.format?.tags?.comment ?? null;
    const video = info.streams?.find(stream => stream.codec_type === 'video');
    if (!video) return { ...report, reason: 'Missing video stream' };
    const data = await readMp4(file);
    const top = parse(data);
    if (!top.some(node => node.type === 'moov') || !top.some(node => node.type === 'mdat')) {
      return { ...report, reason: 'Missing movie or media box' };
    }
    report.pattern = formula(data, top);
    const audio = info.streams.filter(stream => stream.codec_type === 'audio');
    const compatible = report.pattern === 'KilatFrame V4'
      ? video.codec_name === 'hevc' && audio.length === 1
      : report.pattern === 'Vague Nova V2' && ['h264', 'hevc'].includes(video.codec_name) && audio.length === 3;
    report.detection = compatible && hasSignature(info) && audio.every(stream => stream.codec_name === 'aac')
      ? 'Jerung HD Optimized' : 'Other';
  } catch (error) {
    report.reason = error.message;
  }
  return report;
}

export async function detectSignature(file, probe) {
  return (await inspectSignature(file, probe)).detection;
}
