import { compare } from './media.mjs';

const tiktokHosts = new Set(['www.tiktok.com', 'tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com']);
const tikwmHosts = new Set(['www.tikwm.com', 'tikwm.com']);

export function tiktokUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Enter a valid TikTok video link'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !tiktokHosts.has(url.hostname)) {
    throw new Error('Use an HTTPS link on tiktok.com');
  }
  if (!/\/video\/\d+/.test(url.pathname) && !/^\/(?:t\/)?[\w-]+\/?$/.test(url.pathname)) {
    throw new Error('Enter a TikTok video or share link');
  }
  url.search = '';
  url.hash = '';
  return url.href;
}

export async function tikwm(url) {
  const endpoint = new URL('/api/', 'https://www.tikwm.com');
  endpoint.searchParams.set('url', tiktokUrl(url));
  endpoint.searchParams.set('hd', '1');
  const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`TikWM returned HTTP ${response.status}`);
  const body = await response.json();
  if (body.code !== 0 || !body.data) throw new Error(String(body.msg ?? 'TikWM did not return metadata').slice(0, 300));
  const { id, title, duration, size, hd_size, wm_size, hdplay, play, wmplay, create_time } = body.data;
  return { id, title, duration, size, hd_size, wm_size, hdplay, play, wmplay, create_time };
}

export async function rendition(metadata) {
  const address = metadata.hdplay || metadata.play;
  if (!address) throw new Error('TikWM did not expose a playable rendition');
  const url = new URL(address, 'https://www.tikwm.com');
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !tikwmHosts.has(url.hostname)) {
    throw new Error('TikWM returned a rendition on a different host. Attach the rendition manually.');
  }
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(90_000) });
  if (!response.ok || !response.body) throw new Error(`Rendition returned HTTP ${response.status}`);
  if (/text\/|json/i.test(response.headers.get('content-type') || '')) throw new Error('Rendition did not return video');
  return response.body;
}

export function classify(output, delivered, observed) {
  if (observed === 'Playback Issue') return 'Playback Issue';
  if (!delivered) return observed === 'Quality Retained' ? 'Quality Retained' : 'Inconclusive';
  const c = compare(output, delivered);
  if (c.issues.length || !delivered.decode.ok) return 'Playback Issue';
  const track = meta => meta.packets.tracks[meta.video.index];
  const a = track(output);
  const b = track(delivered);
  const valid = a.count > 0 && b.count > 0 && !output.packets.error && !delivered.packets.error;
  if (valid && c.sameVideo && c.sameVideoConfiguration && c.samePixels && c.sameVideoTimeline) {
    return 'Confirmed Passthrough';
  }
  if (valid && (output.video.codec_name !== delivered.video.codec_name ||
      (c.sameVideo === false && c.samePixels === false))) return 'Transcoded';
  return observed === 'Quality Retained' ? 'Quality Retained' : 'Inconclusive';
}
