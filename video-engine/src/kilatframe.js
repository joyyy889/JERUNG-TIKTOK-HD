import { readFile, stat, writeFile } from 'node:fs/promises';

export const variants = ['V0', 'V1', 'V2', 'V3', 'V4'];
const parents = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl']);
const unsupported = new Set(['mvex', 'moof', 'mfra', 'sidx', 'ssix', 'iloc', 'saio', 'saiz', 'senc', 'pssh']);
const maxBytes = 512 * 1024 ** 2;

function requireValid(condition, message) {
  if (!condition) throw new Error(`KilatFrame: ${message}`);
}

function parse(data, start = 0, end = data.length, depth = 0) {
  requireValid(depth <= 8, 'box nesting too deep');
  const boxes = [];
  for (let offset = start; offset < end;) {
    requireValid(end - offset >= 8, 'truncated box header');
    const type = data.toString('latin1', offset + 4, offset + 8);
    const size32 = data.readUInt32BE(offset);
    const header = size32 === 1 ? 16 : 8;
    requireValid(size32 && end - offset >= header, 'open-ended or truncated box');
    const size = size32 === 1 ? Number(data.readBigUInt64BE(offset + 8)) : size32;
    requireValid(size >= header && size <= end - offset, `invalid ${type} size`);
    requireValid(!unsupported.has(type), `unsupported ${type} box`);
    const children = parents.has(type) ? parse(data, offset + header, offset + size, depth + 1) : null;
    boxes.push({ type, offset, size, header, children,
      body: data.subarray(offset + header, offset + size),
      raw: data.subarray(offset, offset + size) });
    offset += size;
  }
  return boxes;
}

function only(boxes, types, optional = false) {
  const found = boxes.filter(box => types.includes(box.type));
  requireValid(found.length === 1 || (optional && found.length === 0), `expected one ${types.join('/')}`);
  return found[0];
}

function box(type, payload) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(payload.length + 8);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, payload]);
}

function serialize(node) {
  return box(node.type, node.children ? Buffer.concat(node.children.map(serialize)) : node.body);
}

function rows(node, width, versions = [0]) {
  const b = node.body;
  requireValid(b.length >= 8 && versions.includes(b[0]) && b.readUIntBE(1, 3) === 0, `invalid ${node.type} header`);
  const count = b.readUInt32BE(4);
  requireValid(b.length === 8 + count * width, `invalid ${node.type} table length`);
  return Array.from({ length: count }, (_, i) => 8 + i * width);
}

function sizesOf(node) {
  const b = node.body;
  requireValid(b.length >= 12 && b.readUInt32BE(0) === 0, 'invalid stsz header');
  const fixed = b.readUInt32BE(4);
  const count = b.readUInt32BE(8);
  requireValid(count > 0 && count <= 2_000_000 && b.length === 12 + (fixed ? 0 : 4 * count),
    'invalid or unsupported sample count');
  return Array.from({ length: count }, (_, i) => fixed || b.readUInt32BE(12 + 4 * i));
}

function trackTables(track, mdats) {
  const mdia = only(track.children, ['mdia']);
  const handler = only(mdia.children, ['hdlr']).body.toString('latin1', 8, 12);
  requireValid(['vide', 'soun'].includes(handler), `unsupported ${handler} track`);
  const minf = only(mdia.children, ['minf']);
  const dinf = only(minf.children, ['dinf']);
  const dref = only(dinf.children, ['dref']).body;
  requireValid(dref.length === 20 && dref.readUInt32BE(0) === 0 && dref.readUInt32BE(4) === 1 &&
    dref.readUInt32BE(8) === 12 && dref.toString('latin1', 12, 16) === 'url ' && dref.readUInt32BE(16) === 1,
    'external or unsupported data references');
  const stbl = only(minf.children, ['stbl']).children;
  const description = only(stbl, ['stsd']).body;
  requireValid(description.length >= 24 && description.readUInt32BE(0) === 0 &&
    description.readUInt32BE(4) === 1 && description.readUInt32BE(8) === description.length - 8 &&
    description.readUInt16BE(22) === 1, 'unsupported sample description');
  const codec = description.toString('latin1', 12, 16);
  requireValid(!['enca', 'encv'].includes(codec), 'encrypted sample description');
  const sizeTable = only(stbl, ['stsz']);
  const sizes = sizesOf(sizeTable);
  const time = only(stbl, ['stts']);
  const timing = rows(time, 8);
  requireValid(timing.every(at => time.body.readUInt32BE(at) > 0) &&
    timing.reduce((sum, at) => sum + time.body.readUInt32BE(at), 0) === sizes.length, 'stts sample count mismatch');
  const ctts = only(stbl, ['ctts'], true);
  if (ctts) requireValid(rows(ctts, 8, [0, 1]).reduce((sum, at) => sum + ctts.body.readUInt32BE(at), 0) === sizes.length,
    'ctts sample count mismatch');
  const sync = only(stbl, ['stss'], true);
  if (sync) {
    let last = 0;
    for (const at of rows(sync, 4)) {
      const index = sync.body.readUInt32BE(at);
      requireValid(index > last && index <= sizes.length, 'invalid sync sample index');
      last = index;
    }
  }
  const offsets = only(stbl, ['stco', 'co64']);
  const width = offsets.type === 'stco' ? 4 : 8;
  const positions = rows(offsets, width);
  const mapping = only(stbl, ['stsc']);
  const runs = rows(mapping, 12).map(at => ({
    first: mapping.body.readUInt32BE(at), count: mapping.body.readUInt32BE(at + 4),
    description: mapping.body.readUInt32BE(at + 8)
  }));
  requireValid(runs[0]?.first === 1 && runs.every((run, i) =>
    run.count > 0 && run.description === 1 && run.first <= positions.length &&
    (!i || run.first > runs[i - 1].first)), 'invalid stsc entries');

  let sample = 0;
  let run = 0;
  const chunks = positions.map((at, index) => {
    if (runs[run + 1]?.first === index + 1) run++;
    const count = runs[run].count;
    requireValid(sample + count <= sizes.length, 'chunk refers past stsz');
    const offset = width === 4 ? offsets.body.readUInt32BE(at) : Number(offsets.body.readBigUInt64BE(at));
    let length = 0;
    for (let i = sample; i < sample + count; i++) length += sizes[i];
    requireValid(Number.isSafeInteger(offset) && length > 0 && mdats.some(mdat =>
      offset >= mdat.offset + mdat.header && offset + length <= mdat.offset + mdat.size),
    'chunk points outside an MDAT payload');
    const chunk = { offset, count, first: sample, length };
    sample += count;
    return chunk;
  });
  requireValid(sample === sizes.length, 'some samples have no chunk');
  return { handler, codec, chunks, sizes, sizeTable, offsets, mapping };
}

function validate(data) {
  const top = parse(data);
  requireValid(top.every(b => ['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip'].includes(b.type)),
    'unsupported top-level box');
  only(top, ['ftyp']);
  const moov = only(top, ['moov']);
  const mdats = top.filter(b => b.type === 'mdat');
  requireValid(mdats.length > 0, 'missing MDAT');
  const tracks = moov.children.filter(b => b.type === 'trak').map(track => trackTables(track, mdats));
  requireValid(tracks.filter(t => t.handler === 'vide').length === 1, 'requires exactly one video track');
  const chunks = tracks.flatMap(t => t.chunks).sort((a, b) => a.offset - b.offset);
  requireValid(chunks.every((entry, i) => !i || chunks[i - 1].offset + chunks[i - 1].length <= entry.offset),
    'overlapping media chunks');
  return { top, moov, mdats, tracks };
}

function table(node, width, values, write) {
  const b = Buffer.alloc(8 + width * values.length);
  b.writeUInt32BE(values.length, 4);
  values.forEach((value, i) => write(b, 8 + width * i, value));
  node.body = b;
}

function writeOffsets(track, position) {
  const width = track.offsets.type === 'stco' ? 4 : 8;
  table(track.offsets, width, track.chunks, (b, at, chunk) => {
    const offset = position(chunk);
    if (width === 4) b.writeUInt32BE(offset, at);
    else b.writeBigUInt64BE(BigInt(offset), at);
  });
}

function replaceTail(audio) {
  const first = audio.sizes.length - 4;
  requireValid(first >= 0, 'requires at least four AAC samples');
  audio.chunks = audio.chunks.filter(chunk => chunk.first < first).map(chunk => ({
    ...chunk, count: Math.min(chunk.count, first - chunk.first)
  }));
  audio.chunks.push({ secondary: true, first, count: 4 });
  audio.sizes.fill(15, first);
  const sizes = Buffer.alloc(12 + audio.sizes.length * 4);
  sizes.writeUInt32BE(audio.sizes.length, 8);
  audio.sizes.forEach((size, index) => sizes.writeUInt32BE(size, 12 + 4 * index));
  audio.sizeTable.body = sizes;
  const runs = [];
  for (const [i, chunk] of audio.chunks.entries()) {
    if (runs.at(-1)?.count !== chunk.count) runs.push({ first: i + 1, count: chunk.count });
  }
  table(audio.mapping, 12, runs, (b, at, run) => {
    b.writeUInt32BE(run.first, at);
    b.writeUInt32BE(run.count, at + 4);
    b.writeUInt32BE(1, at + 8);
  });
  writeOffsets(audio, () => 0);
}

// Native AAC-LC silence raw_data_blocks emitted by FFmpeg, padded with an AAC
// fill element before ID_END so each access unit is exactly 15 bytes.
function silenceSample(channels) {
  const sample = Buffer.from(channels === 1 ? '01182007' : '211004608c1c', 'hex');
  const bits = [...sample].map(byte => byte.toString(2).padStart(8, '0')).join('').replace(/0+$/, '');
  const data = bits.slice(0, -3);
  const fill = Math.floor((120 - data.length - 10) / 8);
  const padded = (data + '110' + fill.toString(2).padStart(4, '0') + '0'.repeat(fill * 8) + '111').padEnd(120, '0');
  return Buffer.from(padded.match(/.{8}/g).map(byte => parseInt(byte, 2)));
}

async function readMp4(file) {
  requireValid((await stat(file)).size <= maxBytes, 'MP4 exceeds the 512 MiB limit');
  return readFile(file);
}

export async function inspectKilatFrame(file) {
  const data = await readMp4(file);
  const { top, moov, mdats, tracks } = validate(data);
  const absolute = top.find(b => b.type === 'free' && b.size === moov.size + 20 &&
    b.body.subarray(0, moov.size).equals(moov.raw));
  let relative;
  if (!absolute && mdats.length === 2) {
    const payload = mdats[0].offset + mdats[0].header;
    if (tracks.every(t => t.chunks.every(c => c.offset >= payload))) {
      const clone = parse(moov.raw)[0];
      for (const node of clone.children.filter(b => b.type === 'trak')) {
        const track = trackTables(node, mdats);
        writeOffsets(track, chunk => chunk.offset - payload);
      }
      const expected = serialize(clone).subarray(8);
      relative = top.find(b => b.type === 'free' && b.size === moov.size + 20 &&
        b.body.subarray(0, expected.length).equals(expected) &&
        b.body.subarray(expected.length).equals(Buffer.alloc(20)));
    }
  }
  const hidden = absolute ?? relative;
  return {
    moovSize: moov.size,
    hiddenMoov: hidden ? { offset: hidden.offset + hidden.header, freeSize: hidden.size, ...(relative ? { relativeOffsets: true } : {}) } : null,
    top: top.map(({ type, offset, size }) => ({ type, offset, size })),
    mdats: mdats.map(({ offset, size }) => ({ offset, size })),
    tracks: tracks.map(({ handler, codec, chunks, sizes }) => ({
      handler, codec, samples: sizes.length, chunks: chunks.length, firstChunkOffset: chunks[0].offset,
      lastChunkOffset: chunks.at(-1).offset, chunkOffsets: chunks.map(chunk => chunk.offset)
    }))
  };
}

export async function patchKilatFrame(input, output, variant, { audio = [], retainInvalid = false } = {}) {
  requireValid(variants.slice(1).includes(variant), 'choose V1, V2, V3, or V4');
  const data = await readMp4(input);
  const base = validate(data);
  requireValid(base.mdats.length === 1, 'source must have one MDAT');
  const hidden = variant !== 'V2';
  const dual = variant !== 'V1';
  const replace = variant === 'V4';
  const primary = base.mdats[0];
  let secondary = Buffer.alloc(0);
  if (dual) {
    const track = base.tracks.find(t => t.handler === 'soun');
    const source = audio[0];
    requireValid(track?.codec === 'mp4a' && source?.codec_name === 'aac' && source.profile === 'LC' &&
      [1, 2].includes(source.channels) && source.channel_layout === (source.channels === 1 ? 'mono' : 'stereo'),
    'V2–V4 require a matching mono or stereo AAC-LC track');
    const frame = silenceSample(source.channels);
    secondary = box('mdat', Buffer.concat([frame, frame, frame, frame]));
    if (replace) {
      requireValid(audio.length === 1, 'V4 requires exactly one AAC audio track');
      replaceTail(track);
    }
  }

  const moovSize = serialize(base.moov).length;
  const moovGrowth = moovSize - base.moov.size;
  const hiddenSize = hidden ? moovSize + 20 : 0;
  const shift = hidden && dual ? 2 * moovSize + 64 : hiddenSize;
  const padding = shift - hiddenSize - (base.moov.offset < primary.offset ? moovGrowth : 0);
  requireValid(padding === 0 || padding >= 8, 'cannot fit offset delta in a valid FREE box');
  const secondaryOffset = data.length + moovGrowth + hiddenSize + padding;
  for (const track of base.tracks) {
    writeOffsets(track, chunk => chunk.secondary ? secondaryOffset + 8 : chunk.offset + shift);
  }
  const moov = serialize(base.moov);
  requireValid(moov.length === moovSize, 'MOOV size changed after offset assignment');

  const parts = [];
  for (const top of base.top) {
    if (top === primary) {
      if (hidden) parts.push(box('free', Buffer.concat([moov, Buffer.alloc(12)])));
      if (padding) parts.push(box('free', Buffer.alloc(padding - 8)));
    }
    parts.push(top === base.moov ? moov : top.raw);
  }
  if (dual) parts.push(secondary);
  const result = Buffer.concat(parts);
  let validationErrors;
  try {
    const checked = validate(result);
    requireValid(checked.mdats[0].offset - primary.offset === shift, 'primary MDAT delta mismatch');
    requireValid(checked.mdats.length === (dual ? 2 : 1) && (!dual || checked.mdats[1].size === 68),
      'secondary MDAT size mismatch');
    if (hidden) requireValid(checked.top.some(b => b.type === 'free' && b.size === hiddenSize &&
      b.body.subarray(0, moovSize).equals(moov)), 'invalid hidden MOOV');
    for (const [i, source] of base.tracks.entries()) {
      const target = checked.tracks[i];
      requireValid(target.chunks.length === source.chunks.length && target.sizes.length === source.sizes.length,
        'sample or chunk count changed unexpectedly');
      for (const [j, chunk] of source.chunks.entries()) {
        const wanted = chunk.secondary ? secondaryOffset + 8 : chunk.offset + shift;
        requireValid(target.chunks[j].offset === wanted && target.chunks[j].count === chunk.count, 'chunk offset mismatch');
      }
    }
  } catch (error) {
    if (!retainInvalid) throw error;
    validationErrors = [error.message];
  }
  await writeFile(output, result, { flag: 'wx' });
  return { variant, moovSize, freeSize: hiddenSize || null, primaryChunkOffsetDelta: shift,
    secondaryMdatSize: dual ? 68 : null, audioSamplesReplaced: replace ? 4 : 0, validationErrors };
}
