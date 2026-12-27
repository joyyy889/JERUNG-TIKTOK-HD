const PQ = 'smpte2084';
const HLG = 'arib-std-b67';

function known(value, fallback) {
  return value && value !== 'unknown' && value !== 'unspecified' ? value : fallback;
}

export function buildHdrEncoding(video, bitrate, encoder = 'hevc_nvenc', gopFrames = 30) {
  if (video.side_data_list?.some(({ side_data_type }) => /dovi|dolby vision|2094|hdr10\+/i.test(side_data_type))) {
    throw new Error('HDR Method requires an SDR, HDR10 or HLG source without dynamic HDR metadata');
  }

  const smartHdr = video.color_transfer === PQ || video.color_transfer === HLG;
  const primaries = known(video.color_primaries, smartHdr ? 'bt2020' : 'bt709');
  const transfer = known(video.color_transfer, 'bt709');
  const matrix = known(video.color_space, smartHdr ? 'bt2020nc' : 'bt709');
  const range = known(video.color_range, 'tv') === 'pc' ? 'full' : 'limited';
  const inputPeak = transfer === HLG ? 1000 : 100;
  const outputPeak = smartHdr ? inputPeak * 1.1 : 203;
  const filter = [
    `zscale=pin=${primaries}:tin=${transfer}:min=${matrix}:rin=${range}:p=${primaries}:t=linear:npl=${inputPeak}`,
    'format=gbrpf32le',
    `zscale=p=bt2020:t=${PQ}:m=bt2020nc:r=limited:npl=${outputPeak}:dither=error_diffusion`,
    'format=yuv420p10le'
  ].join(',');

  const encoderArgs = {
    hevc_nvenc: ['-preset', 'p5', '-rc', 'vbr', '-g', String(gopFrames), '-bf', '0', '-no-scenecut', '1', '-pix_fmt', 'p010le'],
    libx265: ['-preset', 'medium', '-x265-params', `keyint=${gopFrames}:min-keyint=${gopFrames}:scenecut=0:bframes=0:open-gop=0:hdr10=1`]
  };
  if (!Object.hasOwn(encoderArgs, encoder)) throw new Error('Unsupported HDR encoder');

  return {
    mode: smartHdr ? 'smart-hdr' : 'sdr-to-hdr',
    encoder,
    args: [
      '-vf', filter, '-c:v', encoder, '-profile:v', 'main10',
      '-b:v', String(bitrate), ...encoderArgs[encoder],
      '-color_primaries', 'bt2020', '-color_trc', PQ,
      '-colorspace', 'bt2020nc', '-color_range', 'tv',
      '-fps_mode', 'passthrough',
      '-tag:v', 'hvc1', '-movflags', '+faststart'
    ]
  };
}

export function validateHdrOutput(video) {
  if (video.codec_name !== 'hevc' || video.profile !== 'Main 10' ||
      video.pix_fmt !== 'yuv420p10le' || video.codec_tag_string !== 'hvc1' ||
      video.color_primaries !== 'bt2020' || video.color_transfer !== PQ ||
      video.color_space !== 'bt2020nc' || video.color_range !== 'tv') {
    throw new Error('HDR output must be HEVC Main 10 with limited-range BT.2020 PQ signaling');
  }
}
