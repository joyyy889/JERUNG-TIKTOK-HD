import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../public/media-info.js',import.meta.url),'utf8');
const scope=vm.createContext({Blob,Uint8Array,DataView,BigInt,Number});
vm.runInContext(source+';globalThis.read=readVideoMetadata;globalThis.inspect=inspectVideoFile;',scope);
function uint(...numbers){const b=Buffer.alloc(numbers.length*4);numbers.forEach((n,i)=>b.writeUInt32BE(n,i*4));return b}
function box(type,...groups){const content=Buffer.concat(groups);return Buffer.concat([uint(content.length+8),Buffer.from(type),content]);}
function track(kind,codec,hdr=false) {
 const handler=box('hdlr',uint(0,0),Buffer.from(kind));
 const mdhd=box('mdhd',uint(0,0,0,600,1200,0));
 const extension=hdr?box('colr',Buffer.from('nclx'),Buffer.from([0,9,0,16,0,9,0])):Buffer.alloc(0);
 const dimensions=Buffer.alloc(78);dimensions.writeUInt16BE(1920,24);dimensions.writeUInt16BE(1080,26);
 const sample=box(codec,dimensions,extension);
 const stsd=box('stsd',uint(0,1),sample);
 const stts=box('stts',uint(0,1,60,20));
 const stsz=box('stsz',uint(0,1000,60));
 return box('trak',box('mdia',handler,mdhd,box('minf',box('stbl',stsd,stts,stsz))));
}
test('bounded MP4/MOV scan reports source codecs, HDR, and average frame rate',async()=>{
 const b=new Blob([box('ftyp',Buffer.from('isom')),box('mdat',Buffer.alloc(1024)),box('moov',track('vide','hvc1',true),track('soun','mp4a'))]);
 const result=await scope.read(b);
 assert.equal(result.videoCodec,'HEVC / H.265');assert.equal(result.fps,30);
 assert.equal(result.videoBitrate,240000);assert.equal(result.width,1920);assert.equal(result.height,1080);
 assert.equal(result.range,'HDR');assert.equal(result.audio,'AAC / MPEG-4 Audio');
 assert.equal(scope.inspect(b),scope.inspect(b),'same file cached');
});
test('malformed/truncated metadata does not invent codec, audio or HDR',async()=>{
 const b=new Blob([uint(100),Buffer.from('moov'),Buffer.alloc(4)]);
 const result=await scope.read(b);
 for(const key of ['videoCodec','fps','range','audio'])assert.equal(result[key],null);
});
test('one video track with no declared audio, does not invent SDR',async()=>{
 const b=new Blob([box('moov',track('vide','avc1'))]);
 const result=await scope.read(b);
 assert.equal(result.audio,'none');assert.equal(result.videoCodec,'AVC / H.264');assert.equal(result.range,null);
});
