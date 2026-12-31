const PRESETS = { hd: [1920, 1080], '2k': [2560, 1440], '4k': [3840, 2160] };

export function resizeDimensions(video, resolution) {
  if (!Object.hasOwn(PRESETS, resolution)) throw new Error('Resolution must be hd, 2k or 4k');
  const [longEdge, shortEdge] = PRESETS[resolution];
  const [sarWidth, sarHeight] = (video.sample_aspect_ratio ?? '').split(':').map(Number);
  const sar = sarWidth > 0 && sarHeight > 0 ? sarWidth / sarHeight : 1;
  const aspect = video.width * sar / video.height;
  if (!Number.isFinite(aspect) || aspect <= 0) throw new Error('Invalid source dimensions');
  const [maxWidth, maxHeight] = aspect >= 1 ? [longEdge, shortEdge] : [shortEdge, longEdge];
  const width = Math.min(maxWidth, maxHeight * aspect);
  return {
    width: Math.max(2, Math.round(width / 2) * 2),
    height: Math.max(2, Math.round(width / aspect / 2) * 2)
  };
}

const COLOR_ARGS = {
  color_primaries: '-color_primaries',
  color_transfer: '-color_trc',
  color_space: '-colorspace',
  color_range: '-color_range'
};

function hasColorValue(value) {
  return value && value !== 'unknown' && value !== 'unspecified';
}

export function buildResizeEncoding(video, target, bitrate, encoder = 'hevc_nvenc', gopFrames = 30) {
  if (video.side_data_list?.some(({ side_data_type }) => /dovi|dolby vision|2094|hdr10\+/i.test(side_data_type))) {
    throw new Error('Resize does not support sources with dynamic HDR metadata');
  }
  const main10 = ['smpte2084', 'arib-std-b67'].includes(video.color_transfer) ||
    /(?:9|10|12|14|16)(?:le|be)$|^p0(?:10|12|16)/.test(video.pix_fmt ?? '');
  const pixelFormat = main10 ? 'yuv420p10le' : 'yuv420p';
  const colorArgs = Object.entries(COLOR_ARGS).flatMap(([key, flag]) =>
    hasColorValue(video[key]) ? [flag, video[key]] : []);
  const encoderArgs = {
    hevc_nvenc: ['-preset', 'p5', '-rc', 'vbr', '-g', String(gopFrames), '-bf', '0', '-no-scenecut', '1',
      '-pix_fmt', main10 ? 'p010le' : pixelFormat],
    libx265: ['-preset', 'medium', '-x265-params', `keyint=${gopFrames}:min-keyint=${gopFrames}:scenecut=0:bframes=0:open-gop=0`,
      '-pix_fmt', pixelFormat]
  };
  if (!Object.hasOwn(encoderArgs, encoder)) throw new Error('Unsupported resize encoder');
  return {
    encoder,
    pixelFormat,
    args: [
      '-vf', `scale=${target.width}:${target.height}:flags=lanczos,setsar=1`,
      '-c:v', encoder, '-profile:v', main10 ? 'main10' : 'main',
      '-b:v', String(bitrate), ...encoderArgs[encoder], ...colorArgs,
      '-fps_mode', 'passthrough',
      '-tag:v', 'hvc1', '-movflags', '+faststart'
    ]
  };
}

export function validateResizeOutput(source, output, pixelFormat) {
  // FFmpeg reports the full-range 8-bit 4:2:0 alias as yuvj420p.
  // Accept only this exact equivalence when the source AND output are full-range.
  const formatMatches = output.pix_fmt === pixelFormat ||
    (pixelFormat === 'yuv420p' && output.pix_fmt === 'yuvj420p' &&
      source.color_range === 'pc' && output.color_range === 'pc');
  if (output.codec_name !== 'hevc' || output.codec_tag_string !== 'hvc1' || !formatMatches) {
    throw new Error('Resize output must be HEVC with the requested pixel format and hvc1 tag');
  }
  for (const field of Object.keys(COLOR_ARGS)) {
    if (hasColorValue(source[field]) && source[field] !== output[field]) {
      throw new Error(`Resize output changed video ${field}`);
    }
  }
  const rotation = video => video.side_data_list?.find(data => Number.isFinite(data.rotation))?.rotation ?? 0;
  if (rotation(source) !== rotation(output)) throw new Error('Resize output changed video rotation');
}
