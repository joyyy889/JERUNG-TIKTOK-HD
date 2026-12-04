// Experimental clean-room reconstruction of the observed timing/remux method.
const SCALE = 2;
const TIMESCALE = 19200;
const PACKET_LIMIT = 64 * 1024 * 1024;

function video(info) {
  return info.streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
}
function audios(info) {
  return (info.streams ?? []).filter(s => s.codec_type === 'audio');
}
function rotation(s) {
  return s.side_data_list?.find(x => x.rotation !== undefined)?.rotation ?? 0;
}
function rate(s) {
  const [n,d] = String(s.avg_frame_rate).split('/').map(Number);
  return d > 0 && n > 0 ? n/d : null;
}
export function timestampArgs(input, output) {
  return ['-hide_banner','-nostdin','-v','error','-y',
    '-itsscale', String(SCALE), '-i', input,
    '-map','0:v:0','-map','0:a:0?',
    '-map_metadata','-1','-map_chapters','-1',
    '-c','copy','-movflags','+faststart',
    '-video_track_timescale',String(TIMESCALE), output];
}
async function packets(run, ffprobe, file, selector) {
  const { stdout } = await run(ffprobe, ['-v','error','-select_streams',selector,
    '-show_packets','-show_data_hash','sha256','-show_entries',
    'packet=pts_time,dts_time,data_hash','-of','json',file], {maxOutput:PACKET_LIMIT});
  return JSON.parse(stdout).packets ?? [];
}
export function verifyTimestampPackets(a,b) {
  if (!a.length || a.length !== b.length) throw new Error('Video packet count changed');
  let maxTimingErrorSeconds = 0;
  for (let i=0; i<a.length; i++) {
    if (!a[i].data_hash || a[i].data_hash !== b[i].data_hash) {
      throw new Error('Video packet hash mismatch at packet '+i);
    }
    for (const k of ['pts_time','dts_time']) {
      if ([a[i][k],b[i][k],a[0][k],b[0][k]].some(v => v == null || v === 'N/A')) {
        throw new Error('Missing packet timestamp: '+k);
      }
      // The muxer can shift the timeline origin, but relative timing must scale.
      const delta = Math.abs((Number(b[i][k])-Number(b[0][k])) -
        SCALE*(Number(a[i][k])-Number(a[0][k])));
      if (!Number.isFinite(delta) || delta > 0.002) throw new Error('Timestamp scaling mismatch at packet '+i);
      maxTimingErrorSeconds = Math.max(maxTimingErrorSeconds,delta);
    }
  }
  return {videoPacketHashesMatch:true,videoPacketCount:a.length,maxTimingErrorSeconds};
}
export async function optimizeTimestamp(input, output, before, {run,probe,ffmpeg,ffprobe}) {
  const source = video(before);
  if (!source || before.streams.filter(s=>s.codec_type==='video').length !== 1 ||
      !['h264','hevc'].includes(source.codec_name)) {
    throw new Error('Timestamp experiment requires one H.264 or HEVC video stream');
  }
  const audio = audios(before);
  if (audio.length > 1 || audio.some(s=>s.codec_name!=='aac')) {
    throw new Error('Timestamp experiment supports one AAC audio stream or silent video');
  }
  await run(ffmpeg,timestampArgs(input,output));
  const after = await probe(output);
  const result = video(after);
  if (!result || audios(after).length !== audio.length) throw new Error('Required stream lost');
  for (const k of ['codec_name','profile','width','height','pix_fmt','color_range','color_space','color_transfer','color_primaries']) {
    if (source[k] !== undefined && source[k] !== 'unknown' && source[k] !== result[k]) throw new Error('Video property changed: '+k);
  }
  if (rotation(source)!==rotation(result)) throw new Error('Display rotation changed');
  if (result.time_base !== '1/'+TIMESCALE) throw new Error('Unexpected output video timescale');
  const originalDuration = Number(source.duration ?? before.format?.duration);
  const outputDuration = Number(result.duration ?? after.format?.duration);
  const fpsIn = rate(source), fpsOut = rate(result);
  if (!(originalDuration>0 && outputDuration>0 && fpsIn>0 && fpsOut>0)) throw new Error('Missing duration or frame rate');
  // FFmpeg may retain the final sample's original duration.
  const durationTolerance = Math.max(0.05,2/fpsIn);
  if (Math.abs(outputDuration-SCALE*originalDuration)>durationTolerance) throw new Error('Unexpected scaled video duration');
  if (Math.abs(fpsOut-fpsIn/SCALE)>Math.max(0.05,fpsIn*0.01)) throw new Error('Unexpected scaled average frame rate');
  const [a,b] = await Promise.all([packets(run,ffprobe,input,'v:0'),packets(run,ffprobe,output,'v:0')]);
  const integrity = verifyTimestampPackets(a,b);
  if (audio.length) {
    const [aa,ab] = await Promise.all([packets(run,ffprobe,input,'a:0'),packets(run,ffprobe,output,'a:0')]);
    if (!aa.length || !ab.length) throw new Error('Audio packet stream empty');
    integrity.audioInputPacketCount = aa.length;
    integrity.audioOutputPacketCount = ab.length;
    integrity.audioMatchingPacketCount = aa.filter((p,i)=>p.data_hash && p.data_hash===ab[i]?.data_hash).length;
    integrity.audioPacketHashesMatch = aa.length===ab.length && integrity.audioMatchingPacketCount===aa.length;
  }
  return {mode:'lossless-video-timestamp-experimental', reencodedVideo:false,
    timestampScale:SCALE, videoTrackTimescale:TIMESCALE, integrity,
    sourceVideoCodec:source.codec_name,outputVideoCodec:result.codec_name,
    properties:{width:result.width,height:result.height,rotation:rotation(result),
      sourceFps:fpsIn,fps:fpsOut,nominalFps:result.r_frame_rate,
      sourceDuration:originalDuration,duration:outputDuration,
      sourceBitrate:Number(source.bit_rate)||null,bitrate:Number(result.bit_rate)||null},
    warning:'Experimental: local playback duration is changed; audio timing/packets and container HDR side data may differ. TikTok playback and transcoding are not verified.'};
}
