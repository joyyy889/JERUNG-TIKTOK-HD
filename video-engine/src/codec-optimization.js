// Pure policy and encoder configuration. No per-video resampling or extra encode pass.
const positive = n => Number.isFinite(n) && n > 0;
export function codecAdvice({ codec, width, height, fps, bitrate, duration, range }) {
  if (codec !== 'h264' || ![width,height,fps,bitrate].every(positive) || range === 'HDR') return null;
  const pixelsPerSecond = width * height * fps;
  const density = bitrate / pixelsPerSecond;
  // Coarse bitrate-density proxy, not a measured scene-complexity score.
  const targetDensity = fps >= 50 ? 0.095 : 0.12;
  const estimate = Math.round(Math.max(250000, pixelsPerSecond * targetDensity));
  const recommend = density > targetDensity * 1.65;
  return { density, estimate, recommend,
    estimatedVideoSavingsBytes: recommend && positive(duration) ? (bitrate-estimate)*duration/8 : null,
    crf: density > 0.27 ? 20 : density > 0.15 ? 21 : 22,
    peakBitrate: recommend ? Math.round(estimate*1.35) : null };
}

export function assertOptimizable(video) {
  // The first optimized release intentionally supports ordinary 8-bit SDR AVC.
  // Fail closed for HDR, uncommon pixel formats, or dynamic metadata; Original
  // remains available and preserves those inputs without video re-encoding.
  if (video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p' ||
      ['smpte2084','arib-std-b67'].includes(video.color_transfer) ||
      video.color_primaries === 'bt2020' ||
      video.side_data_list?.some(s=>/dovi|dolby|hdr|mastering|content light|2094/i.test(s.side_data_type))) {
    throw new Error('Optimized AVC supports 8-bit SDR only; choose Original for HDR or unsupported formats');
  }
}

export function buildCodecEncoding(video, advice, encoder='libx265') {
  const crf=advice?.crf ?? 19;
  const fps=Number(video.avg_frame_rate?.split('/')[0])/Number(video.avg_frame_rate?.split('/')[1]);
  const gop=Math.max(1,Math.round((fps||30)*2));
  const common=['-c:v',encoder,'-pix_fmt','yuv420p','-profile:v','main','-tag:v','hvc1','-g',String(gop),
    '-bf','0','-fps_mode','passthrough'];
  const peak=advice?.peakBitrate;
  const rate=peak?['-maxrate',String(peak),'-bufsize',String(Math.round(peak*0.5))]:[];
  const color=Object.entries({color_range:'-color_range',color_space:'-colorspace',color_transfer:'-color_trc',color_primaries:'-color_primaries'})
    .flatMap(([key,flag])=>video[key]&&!['unknown','unspecified'].includes(video[key])?[flag,video[key]]:[]);
  if (encoder==='libx265') return [...common,'-preset','fast','-crf',String(crf),'-x265-params','pools=2:frame-threads=2:open-gop=0',...rate,...color];
  if (encoder==='hevc_nvenc') return [...common,'-preset','p5','-rc','vbr','-cq',String(crf),'-b:v','0',...rate,...color];
  throw new Error('Unsupported codec optimization encoder');
}
