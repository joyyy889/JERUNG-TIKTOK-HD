import { inspectKilatFrame } from '../video-engine/src/kilatframe.js';
import { compare } from './media.mjs';

export async function containerEvidence(file) {
  try {
    return { structure: await inspectKilatFrame(file) };
  } catch (error) {
    return { structureError: error.message };
  }
}

export function patchIssues(base, output, variant) {
  const comparison = compare(base, output);
  const issues = [];
  if (!comparison.sameVideo || !comparison.sameVideoConfiguration || !comparison.samePixels ||
      !comparison.sameVideoTimeline) {
    issues.push('Video packets, codec configuration, decoded frames or timestamps differ from V0');
  }
  if (JSON.stringify(base.hdr) !== JSON.stringify(output.hdr)) issues.push('HDR or video side data differs from V0');
  if (base.audio.length !== output.audio.length) issues.push('Audio track count differs from V0');
  for (const [i, stream] of output.audio.entries()) {
    const original = base.audio[i];
    if (!original) continue;
    const before = base.packets.tracks[original.index];
    const after = output.packets.tracks[stream.index];
    const aacTail = variant === 'V4' && i === 0;
    const key = aacTail ? 'prefixWithoutLastFourSha256' : 'sha256';
    if (!before?.[key] || before[key] !== after?.[key] || before.count !== after.count ||
        !before.timelineSha256 || before.timelineSha256 !== after.timelineSha256 ||
        original.codec_name !== stream.codec_name || original.extradata_hash !== stream.extradata_hash) {
      issues.push(`Audio stream ${i + 1} differs outside the expected patch changes`);
    }
  }
  return { ...comparison, issues: [...new Set([...comparison.issues, ...issues])] };
}
