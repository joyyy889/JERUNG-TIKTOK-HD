// Candidate-only browser experiment. Strict parity is a separate gate; a
// candidate is never offered for download by the production site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {run,probe,finalizeJerungV14} from '../src/optimizer.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const hash=b=>createHash('sha256').update(b).digest('hex');
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.json':'application/json','.whl':'application/octet-stream','.py':'text/plain','.zip':'application/zip'};
function server(fixture){
  return createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://localhost');
      if(url.pathname==='/fixture.mp4'){
        res.setHeader('Content-Type','video/mp4');return res.end(await readFile(fixture));
      }
      // Serve only experiment files and the authoritative Python modules.
      const p=path.resolve(root,'.'+decodeURIComponent(url.pathname));
      const allowed=[path.join(root,'wasm-v14')+path.sep,path.join(root,'src','new-jerung-v14')+path.sep];
      if(!allowed.some(d=>p.startsWith(d)))return res.writeHead(404).end();
      res.setHeader('Content-Type',types[path.extname(p)]||'application/octet-stream');
      res.end(await readFile(p));
    }catch{return res.writeHead(404).end()}
  });
}
async function fixture(file){
  await run('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=96x64:rate=30',
    '-f','lavfi','-i','anoisesrc=color=pink:sample_rate=48000:seed=123','-t','1.2','-c:v','libx265',
    '-x265-params','pools=1:frame-threads=1:bframes=0:repeat-headers=0','-pix_fmt','yuv420p10le',
    '-color_primaries','bt2020','-color_trc','smpte2084','-colorspace','bt2020nc','-color_range','tv',
    '-tag:v','hvc1','-c:a','aac','-ac','2','-b:a','192k','-movflags','+faststart',file]);
}
test('isolated browser WASM candidate versus native V1.4, production activation stays blocked', {timeout:300000},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'jerung-v14-wasm-'));
 let browser,http;
 try{
  const input=process.env.JERUNG_WASM_FIXTURE ? path.resolve(process.env.JERUNG_WASM_FIXTURE) : path.join(dir,'fixture.mp4');
  if(!process.env.JERUNG_WASM_FIXTURE)await fixture(input);
  const native=path.join(dir,'native.mp4');
  const nativeResult=await finalizeJerungV14(input,native,await probe(input));
  http=server(input);await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
  const executablePath=process.env.CHROMIUM_PATH||undefined;
  browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{}),args:['--no-sandbox']});
  const page=await browser.newPage();
  page.on('console',msg=>console.log('browser:',msg.text()));
  page.on('pageerror',e=>console.log('browser page error:',e.message));
  await page.goto('http://127.0.0.1:'+http.address().port+'/wasm-v14/harness.html');
  await page.waitForFunction(()=>typeof window.runCandidate==='function');
  const result=await page.evaluate(async()=>{
    const response=await fetch('/fixture.mp4');
    const r=await window.runCandidate(await response.arrayBuffer());
    if(r.type!=='candidate')return r;
    const bytes=new Uint8Array(r.output);let str='';
    for(let i=0;i<bytes.length;i+=16384)str+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return {...r,output:btoa(str)};
  });
  const nativeBytes=await readFile(native);
  let evidence={nativeSha256:hash(nativeBytes),nativeMs:1000*nativeResult.patch.elapsedSeconds,activationAllowed:false};
  if(result.type==='candidate'){
    const bytes=Buffer.from(result.output,'base64'),out=path.join(dir,'wasm.mp4');
    await writeFile(out,bytes);
    let strict=false;
    try{await run('ffmpeg',['-v','error','-xerror','-i',out,'-map','0:v:0','-map','0:a','-f','null','-']);strict=true}catch(e){console.log(String(e))}
    evidence={...evidence,candidateSha256:hash(bytes),nativeBytes:nativeBytes.length,candidateBytes:bytes.length,
      candidateMs:result.elapsedMs,initMs:result.initMs,candidateStrictExternalDecode:strict,
      candidateEncoder:result.report.encoder,exactBytes:nativeBytes.equals(bytes),
      candidateValidation:result.report.validation,
      nativeAux: nativeResult.patch.aux.measured_base_coded_bps,
      candidateAux:result.report.aux.measured_base_coded_bps};
    evidence.parityStatus=evidence.exactBytes&&strict?'PASS_SINGLE_FIXTURE':'BLOCKED_DIFFERENT_OUTPUT';
  }else evidence={...evidence,parityStatus:'BLOCKED_RUNTIME',error:result.message};
  console.log('WASM_PARITY_EVIDENCE '+JSON.stringify(evidence));
  assert.equal(evidence.activationAllowed,false);
  // A draft experiment can record a blocked result; the explicit parity gate
  // is strict and may be invoked before any future activation PR.
  if(process.env.REQUIRE_WASM_PARITY==='1')assert.equal(evidence.parityStatus,'PASS_SINGLE_FIXTURE');
 }finally{
  await browser?.close();http?.close();await rm(dir,{recursive:true,force:true});
 }
});
