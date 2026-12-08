import { inspectKilatFrame } from '../video-engine/src/kilatframe.js';
import { compare, inspect, sha256File } from './media.mjs';

export async function containerEvidence(file) {
  try {
    return { structure: await inspectKilatFrame(file) };
  } catch (error) {
    return { structureError: error.message };
  }
}

function patchIssues(base, output, variant) {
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

export function validatePlaybackFps(source, output, timingScale) {
  const a = source.decode;
  const b = output.decode;
  const expectedCadenceFps = a.cadenceFps == null ? null : a.cadenceFps / timingScale;
  const actualCadenceFps = b.cadenceFps;
  const issues = [];
  if (a.ok && b.ok) {
    if (a.frameCount !== b.frameCount) issues.push(`Decoded video frame count changed from ${a.frameCount} to ${b.frameCount}`);
    if (expectedCadenceFps !== null && (actualCadenceFps == null ||
        Math.abs(actualCadenceFps - expectedCadenceFps) > Math.max(0.01, expectedCadenceFps * 0.01))) {
      const measured = actualCadenceFps?.toFixed(3) ?? 'unavailable';
      issues.push(`Unexpected decoded FPS: expected ${expectedCadenceFps.toFixed(3)}, measured ${measured}`);
    }
  }
  const status = issues.length ? 'mismatch' : a.ok && b.ok && expectedCadenceFps !== null && actualCadenceFps != null
    ? 'match' : 'unavailable';
  return { timingScale, expectedCadenceFps, actualCadenceFps, status, issues };
}

export async function analyzeOutput(method, source, output, engine, baselines, stage = () => {}) {
  let media;
  let vsV0;
  const baseline = baselines.get(method.engine);
  if (method.id === 'original') {
    if (await sha256File(output) !== source.fileSha256) throw new Error('Benchmark copy differs from the source');
    media = source;
  } else {
    baseline.analysis ??= await inspect(baseline.base, stage);
    media = engine.patch ? await inspect(output, stage) : baseline.analysis;
    if (engine.patch) vsV0 = patchIssues(baseline.analysis, media, method.variant);
  }
  const structure = await containerEvidence(output);
  const timingScale = engine.core?.timestampScale ?? 1;
  const fps = validatePlaybackFps(source, media, timingScale);
  const comparison = compare(source, media, { expectedTimingScale: timingScale });
  comparison.issues = [...new Set([
    ...comparison.issues, ...fps.issues, ...(vsV0?.issues ?? []),
    ...(engine.patch && structure.structureError ? [structure.structureError] : [])
  ])];
  return { media, structure, comparison, fps, vsV0 };
}
