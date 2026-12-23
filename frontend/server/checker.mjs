import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';

const exec = promisify(execFile);
function parseURL(value,origin) { try { return new URL(value,origin); } catch { return null; } }
const base = 'https://www.tikwm.com/';
const mediaHosts = ['tikwm.com','tiktokcdn.com','tiktokcdn-us.com','tiktokcdn-eu.com','tiktokv.com'];
function mediaURL(value) {
  if (!value || typeof value !== 'string') return null;
  const u = parseURL(value,base);
  if (!u || u.protocol !== 'https:' || u.port || u.username || u.password ||
      !mediaHosts.some(h=>u.hostname===h || u.hostname.endsWith('.'+h))) return null;
  return u.href;
}

export function videoLink(value) {
  if (typeof value !== 'string' || value.length>2048) return false;
  const u = parseURL(value);
  return Boolean(u && u.protocol==='https:' && !u.port && !u.username && !u.password &&
    ['tiktok.com','www.tiktok.com','m.tiktok.com','vm.tiktok.com','vt.tiktok.com'].includes(u.hostname) &&
    u.pathname!=='/');
}

export async function probe(path) {
  const {stdout} = await exec('ffprobe',[
    '-v','error','-protocol_whitelist','file','-f','mov','-select_streams','v:0',
    '-show_entries','stream=codec_name,width,height,avg_frame_rate,bit_rate:format=bit_rate,duration',
    '-of','json',path
  ],{timeout:12000,maxBuffer:65536});
  const {streams:[video],format} = JSON.parse(stdout);
  const [num,den] = video.avg_frame_rate.split('/').map(Number);
  return {
    width:video.width,height:video.height,codec:video.codec_name,
    fps:den ? Number((num/den).toFixed(2)) : null,
    bitrate:Number(video.bit_rate || format.bit_rate) || null,
    duration:Number(format.duration) || null
  };
}

async function inspect(url,signal) {
  const response = await fetch(url,{signal,redirect:'error'});
  const max = 256*1024*1024;
  if (!response.ok || Number(response.headers.get('content-length'))>max) {
    await response.body?.cancel();
    throw new Error('No media');
  }
  const dir = await mkdtemp(join(tmpdir(),'jerung-probe-'));
  try {
    const path = join(dir,'video.mp4');
    await pipeline(response.body,async function* (source) {
      let size = 0;
      for await (const bytes of source) {
        size += bytes.length;
        if (size>max) throw new Error('Media too large');
        yield bytes;
      }
    },createWriteStream(path),{signal});
    return await probe(path);
  } finally { await rm(dir,{recursive:true,force:true}); }
}

export function summary(d,technical) {
  const metric = n => Number.isSafeInteger(n) && n>=0 ? n : null;
  const views = metric(d.play_count), likes = metric(d.digg_count);
  const comments = metric(d.comment_count), shares = metric(d.share_count);
  const engagement = views && [likes,comments,shares].every(n=>n!==null)
    ? Number(((likes+comments+shares)*100/views).toFixed(2)) : null;
  return {
    thumbnail:mediaURL(d.cover),username:d.author?.unique_id,caption:d.title,
    uploaded:d.create_time,music:d.music_info?.title,duration:technical?.duration ?? d.duration,
    stats:{views,likes,comments,shares,saves:metric(d.collect_count),engagement},technical
  };
}

let active = 0;
export async function checker(req,res) {
  const link = req.body?.url;
  if (!videoLink(link)) return res.sendStatus(400);
  if (active>=3) return res.sendStatus(429);
  active++;
  const abort = new AbortController();
  res.once('close',()=>abort.abort());
  const signal = AbortSignal.any([abort.signal,AbortSignal.timeout(45000)]);
  try {
    const result = await fetch(base+'api/?'+new URLSearchParams({url:link}),{signal,redirect:'error'});
    if (!result.ok) return res.sendStatus(502);
    const {code,data} = await result.json();
    if (code!==0 || !data?.id) return res.sendStatus(404);
    const media = mediaURL(data.play);
    const technical = media ? await inspect(media,signal).catch(()=>null) : null;
    res.json(summary(data,technical));
  } catch { if (!res.destroyed) res.sendStatus(502); }
  finally { active--; }
}
