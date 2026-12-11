import { inspectKilatFrame } from '../video-engine/src/kilatframe.js';
import { compare, inspect, probe, rate, sha256File } from './media.mjs';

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
    const aacTail = ['V4', 'V5'].includes(variant) && i === 0;
    const key = aacTail ? 'prefixWithoutLastFourSha256' : 'sha256';
    if (!before?.[key] || before[key] !== after?.[key] || before.count !== after.count ||
        !before.timelineSha256 || before.timelineSha256 !== after.timelineSha256 ||
        original.codec_name !== stream.codec_name || original.extradata_hash !== stream.extradata_hash) {
      issues.push(`Audio stream ${i + 1} differs outside the expected patch changes`);
    }
  }
  return { ...comparison, issues: [...new Set([...comparison.issues, ...issues])] };
}

export function validatePlaybackFps(source, output, timingScale, hq1 = false) {
  const a = source.decode;
  const b = output.decode;
  const expectedCadenceFps = a.cadenceFps == null ? null : a.cadenceFps / timingScale;
  const actualCadenceFps = b.cadenceFps;
  const issues = [];
  const warnings = [];
  if (a.ok && b.ok) {
    if (a.frameCount !== b.frameCount) issues.push(`Decoded video frame count changed from ${a.frameCount} to ${b.frameCount}`);
    if (hq1) {
      const declared = meta => rate(meta.video?.avg_frame_rate) ?? rate(meta.video?.r_frame_rate);
      const pairs = [
        ['Decoded cadence', expectedCadenceFps, actualCadenceFps],
        ['Declared average FPS', declared(source), declared(output)]
      ];
      const timestampsValid = [source, output].every(meta => {
        const packet = meta.packets?.tracks[meta.video?.index];
        return packet?.count > 0 && !meta.packets.error && !packet.missingTimestamps && !packet.backwardsDts;
      });
      const gapValid = output.packets?.tracks[output.video?.index]?.maxDtsGap <=
        Math.max(0.5, (source.packets?.tracks[source.video?.index]?.maxDtsGap ?? 0) + 0.002);
      const durationValid = a.duration > 0 && b.duration > 0 && Math.abs(a.duration - b.duration) <= 0.25;
      if (!durationValid && a.duration > 0 && b.duration > 0) issues.push('HQ1 decoded video duration changed by more than 0.25 seconds');
      if (!timestampsValid || !gapValid) issues.push('HQ1 could not verify continuous video packet timestamps');
      for (const [label, expected, actual] of pairs) {
        if (expected == null) continue;
        const delta = actual == null ? Infinity : Math.abs(expected - actual);
        if (delta <= 0.01 + 1e-9) continue;
        const message = `${label}: expected ${expected.toFixed(3)}, measured ${actual?.toFixed(3) ?? 'unavailable'}`;
        if (delta <= 0.1 + 1e-9 && a.frameCount === b.frameCount && durationValid && timestampsValid && gapValid) warnings.push(message);
        else issues.push(message);
      }
    } else if (expectedCadenceFps !== null && (actualCadenceFps == null ||
        Math.abs(actualCadenceFps - expectedCadenceFps) > Math.max(0.01, expectedCadenceFps * 0.01))) {
      const measured = actualCadenceFps?.toFixed(3) ?? 'unavailable';
      issues.push(`Unexpected decoded FPS: expected ${expectedCadenceFps.toFixed(3)}, measured ${measured}`);
    }
  }
  const status = issues.length ? 'mismatch' : warnings.length ? 'warning' : a.ok && b.ok && expectedCadenceFps !== null && actualCadenceFps != null
    ? 'match' : 'unavailable';
  return { timingScale, expectedCadenceFps, actualCadenceFps, status, issues, warnings };
}

async function inspectOutput(method, source, output, engine, baselines, stage = () => {}) {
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
  const fps = validatePlaybackFps(source, media, timingScale, method.engine === 'hq1');
  const comparison = compare(source, media, { expectedTimingScale: timingScale });
  comparison.issues = [...new Set([
    ...comparison.issues, ...fps.issues, ...engineErrors(engine), ...(vsV0?.issues ?? []),
    ...(engine.patch && structure.structureError ? [structure.structureError] : [])
  ])];
  return { media, structure, comparison, fps, vsV0,
    validation: { status: comparison.issues.length ? 'failed' : fps.warnings.length ? 'warning' :
      fps.status === 'unavailable' ? 'unavailable' : 'passed', errors: comparison.issues, warnings: fps.warnings } };
}

function engineErrors(engine) {
  return [...(engine.core?.validationErrors ?? []), ...(engine.patch?.validationErrors ?? [])];
}

export async function analyzeOutput(method, source, output, engine, baselines, stage) {
  if (engine.binary) {
    return {
      comparison: { issues: [] },
      validation: { status: engine.binary.playback.status === 'DECODED' ? 'passed' : 'pending', errors: [], warnings: [] }
    };
  }
  try {
    return await inspectOutput(method, source, output, engine, baselines, stage);
  } catch (error) {
    let media;
    const errors = [...engineErrors(engine), `Playback analysis failed: ${error.message}`];
    try { media = await probe(output); }
    catch (probeError) { errors.push(`FFprobe failed: ${probeError.message}`); }
    return { media, structure: await containerEvidence(output), comparison: { issues: errors },
      validation: { status: 'failed', errors, warnings: [] } };
  }
}
