import { readFile, stat, writeFile } from 'node:fs/promises';

export const variants = ['V0', 'V1', 'V2', 'V3', 'V4'];
const parents = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl', 'edts']);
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
  return { handler, codec, chunks, sizes, sizeTable, offsets, mapping, time, stbl, mdia, track };
}

function validate(data, native = false) {
  const top = parse(data);
  requireValid(top.every(b => ['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip'].includes(b.type)),
    'unsupported top-level box');
  only(top, ['ftyp']);
  const moov = only(top, ['moov']);
  if (native) prepareNativeHevc(moov);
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
  const relative = relativeShadow({ moov, tracks, mdats });
  const hidden = top.find(b => b.type === 'free' && b.size === moov.size + 20 &&
    (b.body.subarray(0, moov.size).equals(moov.raw) || b.body.equals(relative)));
  return {
    moovSize: moov.size,
    hiddenMoov: hidden ? { offset: hidden.offset + hidden.header, freeSize: hidden.size,
      kind: hidden.body.equals(relative) ? 'relative' : 'legacy-absolute' } : null,
    top: top.map(({ type, offset, size }) => ({ type, offset, size })),
    mdats: mdats.map(({ offset, size }) => ({ offset, size })),
    tracks: tracks.map(({ handler, codec, chunks, sizes }) => ({
      handler, codec, samples: sizes.length, chunks: chunks.length, firstChunkOffset: chunks[0].offset,
      lastChunkOffset: chunks.at(-1).offset, chunkOffsets: chunks.map(chunk => chunk.offset)
    }))
  };
}

export async function patchKilatFrame(input, output, variant, { audio = [], native = false } = {}) {
  requireValid(variants.slice(1).includes(variant), 'choose V1, V2, V3, or V4');
  if (variant === 'V4') return patchReferenceV4(input, output, audio, native);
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
  await writeFile(output, result, { flag: 'wx' });
  return { variant, moovSize, freeSize: hiddenSize || null, primaryChunkOffsetDelta: shift,
    secondaryMdatSize: dual ? 68 : null, audioSamplesReplaced: replace ? 4 : 0 };
}


// Keep the reference's 15-byte sample size with a stereo channel-pair element.
// The captured frame's program config can change the decoder's channel layout.
const referenceSilence = silenceSample(2);

function mediaClock(node) {
  const b = node.body;
  requireValid(b.length >= 20 && [0, 1].includes(b[0]), 'unsupported time header');
  const offset = b[0] === 1 ? 20 : 12;
  requireValid(b.length >= offset + (b[0] === 1 ? 12 : 8), 'short time header');
  const scale = b.readUInt32BE(offset);
  const duration = b[0] === 1 ? Number(b.readBigUInt64BE(offset + 4)) : b.readUInt32BE(offset + 4);
  requireValid(scale > 0 && Number.isSafeInteger(duration), 'invalid media clock');
  return { timescale: scale, durationTicks: duration, mediaDurationSeconds: duration / scale };
}

// A read-only metrics parser also accepts original MOV metadata tracks.
export async function measureKilatFrame(file) {
  const data = await readMp4(file);
  const top = parse(data);
  const moov = only(top, ['moov']);
  const movie = mediaClock(only(moov.children, ['mvhd']));
  const allTracks = moov.children.filter(b => b.type === 'trak');
  const tracks = [];
  for (const track of allTracks) {
    const mdia = only(track.children, ['mdia']);
    const handler = only(mdia.children, ['hdlr']).body.toString('latin1', 8, 12);
    if (!['vide', 'soun'].includes(handler)) continue;
    const stbl = only(only(mdia.children, ['minf']).children, ['stbl']).children;
    const sizes = sizesOf(only(stbl, ['stsz']));
    const offsets = only(stbl, ['stco', 'co64']);
    const sync = only(stbl, ['stss'], true);
    tracks.push({ handler, ...mediaClock(only(mdia.children, ['mdhd'])),
      samples: sizes.length, chunks: rows(offsets, offsets.type === 'stco' ? 4 : 8).length,
      payloadBytes: sizes.reduce((a,b) => a+b,0),
      keyframes: handler === 'vide' ? (sync ? rows(sync,4).length : sizes.length) : null,
      sttsEntries: rows(only(stbl,['stts']),8).length,
      cttsEntries: only(stbl,['ctts'],true) ? rows(only(stbl,['ctts']),8,[0,1]).length : 0,
      boxes: stbl.map(b => b.type) });
  }
  return { fileBytes: data.length, movieTimescale: movie.timescale,
    movieDurationSeconds: movie.mediaDurationSeconds, trackCount: allTracks.length,
    moovBytes: moov.size, mdatCount: top.filter(b=>b.type==='mdat').length,
    top: top.map(({type,size})=>({type,size})), tracks };
}

function sampleBytes(data, track) {
  const result = [];
  for (const chunk of track.chunks) {
    let p = chunk.offset;
    for (let i = chunk.first; i < chunk.first + chunk.count; i++) {
      result.push(data.subarray(p,p+track.sizes[i]));
      p += track.sizes[i];
    }
  }
  return result;
}

function decodeStarts(track) {
  const starts = [];
  let tick = 0n;
  for (const at of rows(track.time,8)) {
    const n = track.time.body.readUInt32BE(at);
    const delta = BigInt(track.time.body.readUInt32BE(at+4));
    for (let i=0; i<n; i++) { starts.push(tick); tick += delta; }
  }
  requireValid(starts.length===track.sizes.length,'timing count mismatch');
  return starts;
}

function rebuildChunkTable(track) {
  const sizes = Buffer.alloc(12+4*track.sizes.length);
  sizes.writeUInt32BE(track.sizes.length,8);
  track.sizes.forEach((size,i)=>sizes.writeUInt32BE(size,12+4*i));
  track.sizeTable.body=sizes;
  const runs=[];
  for (const [i,chunk] of track.chunks.entries()) {
    if (runs.at(-1)?.count!==chunk.count) runs.push({first:i+1,count:chunk.count});
  }
  table(track.mapping,12,runs,(b,at,run)=>{
    b.writeUInt32BE(run.first,at); b.writeUInt32BE(run.count,at+4); b.writeUInt32BE(1,at+8);
  });
  // All supported files are below the parser's 512 MiB limit.
  track.offsets.type='stco';
  writeOffsets(track,chunk=>chunk.relative);
}

function relativeShadow(base) {
  const origin=base.mdats[0].offset+base.mdats[0].header;
  if (base.tracks.some(t=>t.chunks.some(c=>c.offset<origin))) return Buffer.alloc(0);
  const body=Buffer.from(base.moov.body);
  for (const track of base.tracks) {
    const node=track.offsets, width=node.type==='stco'?4:8;
    const at=node.offset+node.header+8-(base.moov.offset+base.moov.header);
    track.chunks.forEach((chunk,i)=>{
      const value=chunk.offset-origin;
      if(width===4) body.writeUInt32BE(value,at+i*width);
      else body.writeBigUInt64BE(BigInt(value),at+i*width);
    });
  }
  return Buffer.concat([body,Buffer.alloc(20)]);
}

async function patchReferenceV4(input, output, audioInfo, native = false) {
  const data=await readMp4(input), base=validate(data,native);
  requireValid(base.mdats.length===1 && base.tracks.length===2,'V4 reference requires one video and one audio track, one MDAT');
  const video=base.tracks.find(t=>t.handler==='vide'), audio=base.tracks.find(t=>t.handler==='soun');
  const source=audioInfo[0];
  requireValid(video?.codec==='hvc1'||video?.codec==='hev1'||video?.codec==='dvh1'||video?.codec==='dvhe','V4 requires HEVC core output');
  requireValid(audio?.codec==='mp4a' && audioInfo.length===1 && source?.codec_name==='aac' &&
    source.profile==='LC' && Number(source.sample_rate)===48000 && source.channels===2 &&
    source.channel_layout==='stereo','reference audio patch requires 48 kHz stereo AAC-LC');
  requireValid(audio.sizes.length>4,'not enough audio samples for tail patch');
  const clock=mediaClock(only(base.moov.children,['mvhd']));
  requireValid(clock.timescale===1000,'V4 core must use 1000-tick movie timescale');
  const allowed=new Set(['stsd','stts','ctts','stsz','stsc','stco','co64','stss','sdtp','cslg','sgpd','sbgp','csgm','free']);
  for(const track of base.tracks) requireValid(track.stbl.every(b=>allowed.has(b.type)),'unsupported sample table for repacking');
  const expected=new Map(base.tracks.map(t=>[t,sampleBytes(data,t)]));
  const tailStart=audio.sizes.length-4;
  for(let i=tailStart;i<audio.sizes.length;i++) expected.get(audio)[i]=referenceSilence;
  audio.sizes.fill(referenceSilence.length,tailStart);
  const order=[video,audio];
  const schedule=order.map(track=>({track,scale:BigInt(mediaClock(only(track.mdia.children,['mdhd'])).timescale),
    starts:decodeStarts(track), limit:track===audio?tailStart:track.sizes.length, i:0}));
  for(const track of order) track.chunks=[];
  let cursor=0, previous=null;
  const payloads=[];
  while(schedule.some(s=>s.i<s.limit)){
    let chosen=null;
    for(const candidate of schedule){
      if(candidate.i>=candidate.limit)continue;
      if(!chosen || candidate.starts[candidate.i]*chosen.scale < chosen.starts[chosen.i]*candidate.scale) chosen=candidate;
    }
    const track=chosen.track, index=chosen.i++, bytes=expected.get(track)[index];
    if(previous===track) track.chunks.at(-1).count++;
    else track.chunks.push({relative:cursor,first:index,count:1});
    payloads.push(bytes);cursor+=bytes.length;previous=track;
  }
  // The final AAC chunk points across the second MDAT's 8-byte header.
  audio.chunks.push({relative:cursor+8,first:tailStart,count:4});
  for(const track of order) rebuildChunkTable(track);
  const relativeMoov=serialize(base.moov);
  const shadow=box('free',Buffer.concat([relativeMoov.subarray(8),Buffer.alloc(20)]));
  const ftyp=native ? box('ftyp',Buffer.from('69736f6d0000020069736f6d69736f326d703431','hex')) : only(base.top,['ftyp']).raw;
  const origin=ftyp.length+relativeMoov.length+shadow.length+8+8;
  for(const track of order)writeOffsets(track,chunk=>origin+chunk.relative);
  const moov=serialize(base.moov);
  requireValid(moov.length===relativeMoov.length,'offset rewrite changed MOOV size');
  const main=box('mdat',Buffer.concat(payloads,cursor));
  const extra=box('mdat',Buffer.concat(Array(4).fill(referenceSilence)));
  const result=Buffer.concat([ftyp,moov,shadow,box('free',Buffer.alloc(0)),main,extra]);
  const checked=validate(result);
  requireValid(checked.mdats.length===2 && checked.mdats[1].size===68 &&
    checked.mdats[0].offset+checked.mdats[0].header===origin &&
    relativeShadow(checked).equals(shadow.subarray(8)),'reference container geometry mismatch');
  for(let i=0;i<base.tracks.length;i++){
    const old=base.tracks[i], fresh=checked.tracks[i], wanted=expected.get(old);
    const actual=sampleBytes(result,fresh);
    requireValid(actual.length===wanted.length && actual.every((sample,j)=>sample.equals(wanted[j])),
      'encoded sample payload mismatch');
    for(const name of ['stsd','stts','ctts','stss','sdtp','cslg','sgpd','sbgp','csgm']){
      const a=old.stbl.filter(n=>n.type===name), b=fresh.stbl.filter(n=>n.type===name);
      requireValid(a.length===b.length && a.every((n,j)=>n.body.equals(b[j].body)), 'unexpected '+name+' change');
    }
    for(const name of ['tkhd','edts']){
      const a=only(old.track.children,[name],true),b=only(fresh.track.children,[name],true);
      requireValid((!a&&!b)||(a&&b&&serialize(a).equals(serialize(b))), 'presentation timeline changed: '+name);
    }
    requireValid(only(old.mdia.children,['mdhd']).body.equals(only(fresh.mdia.children,['mdhd']).body),'media duration or clock changed');
  }
  await writeFile(output,result,{flag:'wx'});
  return {variant:'V4',moovSize:moov.length,freeSize:shadow.length,
    primaryMediaBaseOffset:origin, secondaryMdatSize:extra.length,audioSamplesReplaced:4,
    audioSilenceBytes:referenceSilence.length,shadowMode:'relative-child-boxes-plus-20-zero-bytes',
    interleave:'exact-rational-decode-timestamp',videoSamplesPreservedAfterCore:true,
    audioPrefixPreservedAfterCore:true, nativeHevcRemux:native, audioTimingPreserved:true, changes:['repack primary MDAT','rebuild STSC and STCO','replace last four AAC samples and update STSZ','add relative MOOV FREE','add empty FREE','add secondary MDAT'],
    caveat:'Reference reconstruction is an experiment, not proof of the original encoder configuration or TikTok bypass.'};
}


// Native HEVC path: preserve original video sample description and encoded media.
// Only the movie clock, presentation-time units and container-specific headers
// are normalized. Unsupported layouts fail closed rather than altering hvcC.
function prepareNativeHevc(moov) {
  const mvhd=only(moov.children,['mvhd']);
  const original=mediaClock(mvhd).timescale;
  const target=1000;
  const rescale=value=>(value*1000n+BigInt(original)/2n)/BigInt(original);
  function readUnsigned(b,p,w){return w===8?b.readBigUInt64BE(p):BigInt(b.readUInt32BE(p));}
  function putUnsigned(b,p,w,v){
    requireValid(v>=0n && v<=(w===8?0xffffffffffffffffn:0xffffffffn),'movie clock duration overflow');
    if(w===8)b.writeBigUInt64BE(v,p);else b.writeUInt32BE(Number(v),p);
  }
  function updateDuration(node,position){
    const b=Buffer.from(node.body),w=b[0]===1?8:4;
    requireValid([0,1].includes(b[0]) && b.length>=position+w,'invalid duration header');
    const old=readUnsigned(b,position,w);
    requireValid(old!==(w===8?0xffffffffffffffffn:0xffffffffn),'unknown movie duration');
    const now=rescale(old);putUnsigned(b,position,w,now);node.body=b;return now;
  }
  const mediaTracks=moov.children.filter(n=>n.type==='trak').filter(tr=>{
    const md=only(tr.children,['mdia']);
    const kind=only(md.children,['hdlr']).body.toString('latin1',8,12);
    requireValid(['vide','soun','meta','mdta','tmcd'].includes(kind),'unsupported native track '+kind);
    return ['vide','soun'].includes(kind);
  });
  requireValid(mediaTracks.length===2,'native V4 requires one video and one audio track');
  // Discard auxiliary metadata tracks and QuickTime-only movie metadata. Track
  // headers and the actual media descriptions remain, including HDR signaling.
  moov.children=[mvhd,...mediaTracks];
  let longest=0n;
  for(const tr of mediaTracks){
    const md=only(tr.children,['mdia']), hd=only(md.children,['hdlr']);
    const kind=hd.body.toString('latin1',8,12);
    requireValid(!tr.children.some(n=>n.type==='tref'),'media track references another track');
    requireValid(tr.children.every(n=>['tkhd','edts','mdia','tapt','meta','udta'].includes(n.type)),'unsupported native track box');
    // Preserve tkhd display matrix; tapt is omitted only when it has no
    // required presentation effect (checked by final decoded/stream checks).
    tr.children=tr.children.filter(n=>['tkhd','edts','mdia','tapt'].includes(n.type));
    const tk=only(tr.children,['tkhd']);
    const dur=updateDuration(tk,tk.body[0]===1?28:20);
    if(dur>longest)longest=dur;
    const ed=only(tr.children,['edts'],true);
    if(ed){
      requireValid(ed.children.length===1,'unsupported edit container');
      const el=only(ed.children,['elst']), b=Buffer.from(el.body);
      requireValid(b.length>=8 && [0,1].includes(b[0]),'invalid edit list');
      const w=b[0]===1?8:4, step=2*w+4, count=b.readUInt32BE(4);
      requireValid(count>0&&b.length===8+count*step,'invalid edit entries');
      let total=0n,previous=0n;
      for(let i=0;i<count;i++){
        const p=8+i*step;
        requireValid(b.readInt16BE(p+2*w)===1&&b.readInt16BE(p+2*w+2)===0,'unsupported edit playback rate');
        total+=readUnsigned(b,p,w);
        const next=rescale(total);putUnsigned(b,p,w,next-previous);previous=next;
      }
      requireValid(previous===dur || (previous>dur?previous-dur:dur-previous)<=1n,'edit and track duration mismatch');
      el.body=b;
    }
    // QuickTime uses a component-type/name field; ISO BMFF expects reserved
    // words followed by a null-terminated UTF-8 handler name.
    if(hd.body.toString('latin1',4,8)==='mhlr'){
      const head=Buffer.from(hd.body.subarray(0,24));head.fill(0,4,8);head.fill(0,12,24);
      const len=hd.body[24]||0;
      hd.body=Buffer.concat([head,hd.body.subarray(25,25+len),Buffer.from([0])]);
    }
    const minf=only(md.children,['minf']);
    minf.children=minf.children.filter(n=>n.type!=='hdlr');
    const dinf=only(minf.children,['dinf']),dr=only(dinf.children,['dref']);
    if(dr.body.length===20&&dr.body.toString('latin1',12,16)==='alis'&&dr.body.readUInt32BE(16)===1){
      dr.body=Buffer.from(dr.body);dr.body.write('url ',12,'latin1');
    }
    const stbl=only(minf.children,['stbl']).children,sd=only(stbl,['stsd']);
    if(kind==='vide'){
      requireValid(['hvc1','hev1','dvh1','dvhe'].includes(sd.body.toString('latin1',12,16)),'native source is not HEVC');
      // Do not rewrite stsd, hvcC, dvcC/dvvC, colr or any video configuration.
    }else{
      const b=sd.body;
      requireValid(b.length>=44&&b.readUInt32BE(4)===1&&b.toString('latin1',12,16)==='mp4a','unsupported native audio entry');
      const version=b.readUInt16BE(24);
      if(version===1){
        requireValid(b.length>=60&&b.readUInt32BE(8)===b.length-8,'invalid QuickTime audio entry');
        const children=parse(b,60,b.length),wave=only(children,['wave']);
        const descriptors=parse(wave.body),esds=only(descriptors,['esds']);
        // Keep the original ES descriptor bytes, but use ISO version-0
        // AudioSampleEntry rather than QuickTime version-1/wave.
        const head=Buffer.from(b.subarray(8,44));head.fill(0,16,24);
        head.writeUInt16BE(0,28);head.writeUInt16BE(0,30);
        const entry=Buffer.concat([head,esds.raw,...children.filter(n=>n.type!=='wave').map(n=>n.raw)]);
        entry.writeUInt32BE(entry.length,0);
        sd.body=Buffer.concat([b.subarray(0,8),entry]);
      }else requireValid(version===0,'unsupported audio sample entry version');
    }
  }
  const m=Buffer.from(mvhd.body),w=m[0]===1?8:4,p=m[0]===1?20:12;
  m.writeUInt32BE(target,p);putUnsigned(m,p+4,w,longest);mvhd.body=m;
}

// Shared binary primitives for inspecting the two HQ layouts.
export { box, only, parse, readMp4, rows, sizesOf };

export function matchesV4(data) {
  const base = validate(data);
  const { top, moov, mdats, tracks } = base;
  const audio = tracks.find(track => track.handler === 'soun');
  return tracks.length === 2 && audio?.codec === 'mp4a' &&
    top.map(node => node.type).join() === 'ftyp,moov,free,free,mdat,mdat' &&
    top[2].size === moov.size + 20 && top[2].body.equals(relativeShadow(base)) &&
    top[3].size === 8 && mdats[1].size === 68 &&
    mdats[1].body.equals(Buffer.concat(Array(4).fill(referenceSilence))) &&
    audio.chunks.at(-1)?.offset === mdats[1].offset + 8 &&
    audio.chunks.at(-1).count === 4 && audio.sizes.slice(-4).every(size => size === 15);
}
