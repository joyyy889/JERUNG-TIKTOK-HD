import {type Writer,type Sample,type Bytes} from './nova.mjs';
// Serial writes; only a few encoded access units can be in flight. After
// finish the sample records are file slices, not an array of resident packets.
export function sampleSpool(writer:Writer,maxPending=8){
 let offset=0,pending=0,error:unknown,chain=Promise.resolve();const records:{offset:number;size:number}[]=[];
 return {
  push(data:Bytes){if(error)throw error;if(pending>=maxPending)throw Error('Encoded sample queue budget exceeded');if(!data.length)throw Error('Empty encoded sample');
   records.push({offset,size:data.length});offset+=data.length;pending++;
   chain=chain.then(async()=>{if(!error)await writer.write(data)}).catch(e=>{error=e}).finally(()=>{pending--});
  },
  async drain(){await chain;if(error)throw error},
  async finish():Promise<Sample[]>{await chain;if(error)throw error;const file=await writer.finish();if(file.size!==offset)throw Error('Spool length changed');return records.map(r=>({...r,desc:1,blob:file.slice(r.offset,r.offset+r.size)}))},
  async abort(){await chain;await writer.abort()}
 };
}
