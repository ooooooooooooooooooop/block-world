export function computePercentile(samples, percentile) {
  if (!Number.isFinite(percentile) || percentile < 0 || percentile > 100) {
    throw new RangeError('Percentile must be between 0 and 100');
  }
  if (!samples.length) return 0;
  // Nearest rank keeps a measured tail sample rather than interpolating it away.
  const sorted = Array.from(samples).sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * percentile / 100) - 1)];
}

const stages = ['sim', 'present', 'chunks', 'render', 'ui'];
function summarize(samples) {
  samples.sort((a, b) => a - b);
  const at = percentile => samples[Math.ceil(samples.length * percentile / 100) - 1] ?? 0;
  return { count: samples.length, p50: at(50), p95: at(95), p99: at(99), max: at(100) };
}

export function createFrameMetrics({ windowSize = 120, crossChunkSpikeMs = 34 } = {}) {
  if (!Number.isInteger(windowSize) || windowSize < 1) throw new RangeError('Invalid frame window');
  const frames = [];
  let current;
  let previousTimestamp;
  let nextIndex = 0;

  function beginFrame(timestamp, queuedMs = 0) {
    current = {
      frameIntervalMs: previousTimestamp === undefined ? undefined : Math.max(0, timestamp - previousTimestamp),
      queuedMs, stageMs: {}, overflowMs: {}, chunkSlices: new Map(), chunkFrameTotalMs: 0,
      maxTaskAgeMs: 0, longTaskCount: 0, crossChunk: false,
    };
    previousTimestamp = timestamp;
    frames[nextIndex] = current;
    nextIndex = (nextIndex + 1) % windowSize;
  }

  function recordStage(stage, durationMs, overflowMs = 0) {
    current.stageMs[stage] = (current.stageMs[stage] ?? 0) + durationMs;
    current.overflowMs[stage] = Math.max(current.overflowMs[stage] ?? 0, overflowMs);
    if (stage === 'chunks') current.chunkFrameTotalMs += durationMs;
  }

  function recentP95(kind) {
    const samples = [];
    // Admission uses up to one window of the newest slices of this kind.
    // The report below retains every sample of every frame in the window.
    for (let age = 1; age <= frames.length && samples.length < windowSize; age++) {
      const frame = frames[(nextIndex - age + windowSize) % windowSize];
      const slices = frame.chunkSlices.get(kind);
      for (let i = (slices?.length ?? 0) - 1; i >= 0 && samples.length < windowSize; i--) {
        samples.push(slices[i]);
      }
    }
    return computePercentile(samples, 95);
  }

  function snapshot() {
    return {
      frameCount: frames.length,
      frameIntervalMs: summarize(frames.flatMap(f => f.frameIntervalMs ?? [])),
      queuedMs: summarize(frames.map(f => f.queuedMs)),
      stageMs: Object.fromEntries(stages.map(stage => [
        stage, summarize(frames.flatMap(f => f.stageMs[stage] ?? [])),
      ])),
      overflowMs: Object.fromEntries(stages.map(stage => [
        stage, summarize(frames.map(f => f.overflowMs[stage] ?? 0)),
      ])),
      chunkSliceMs: summarize(frames.flatMap(f => [...f.chunkSlices.values()].flat())),
      chunkPhaseMs: Object.fromEntries(['publish', 'pageRebuild', 'upload', 'preparePublish'].map(phase => {
        const samples = frames.flatMap(frame => frame.chunkSlices.get('chunk-' + phase) ?? []);
        return [phase, { ...summarize(samples), over8ms: samples.filter(ms => ms > 8).length }];
      })),
      chunkFrameTotalMs: summarize(frames.map(f => f.chunkFrameTotalMs)),
      maxTaskAgeMs: frames.reduce((max, frame) => Math.max(max, frame.maxTaskAgeMs), 0),
      longTaskCount: frames.reduce((count, frame) => count + frame.longTaskCount, 0),
      crossChunkSpikes: frames.filter(f => f.crossChunk && f.frameIntervalMs >= crossChunkSpikeMs).length,
    };
  }

  return {
    beginFrame, recordStage, recentP95, snapshot,
    renderP95: () => computePercentile(frames.flatMap(frame => frame.stageMs.render ?? []), 95),
    recordChunkSlice(kind, durationMs) {
      if (!current.chunkSlices.has(kind)) current.chunkSlices.set(kind, []);
      current.chunkSlices.get(kind).push(durationMs);
    },
    recordTaskAge: ageMs => { current.maxTaskAgeMs = Math.max(current.maxTaskAgeMs, ageMs); },
    // Call with browser long-task samples (including work outside the scheduler).
    recordLongTask: durationMs => { if (durationMs >= 50) current.longTaskCount++; },
    markCrossChunk: () => { current.crossChunk = true; },
  };
}

const resourceKinds = [
  'geometry', 'material', 'texture', 'shadowTarget', 'program', 'worker', 'listener', 'pointLight',
];

export function createResourceRegistry() {
  const resources = new Map(resourceKinds.map(kind => [kind, new Map()]));

  function registerResource(kind, id, { owner, bytes = 0 }) {
    const entries = resources.get(kind);
    if (!entries || id == null || owner == null || !Number.isFinite(bytes) || bytes < 0) {
      throw new TypeError('Invalid resource registration');
    }
    if (entries.has(id)) throw new Error(`Duplicate ${kind} resource: ${String(id)}`);
    entries.set(id, { owner, bytes });
  }

  // Owner "pool" is reserved for retained, reusable resources.
  function auditLeaks({ allowedOwners = [], maxPoolBytes = Infinity, basePointLights = 0 } = {}) {
    const allowed = new Set(allowedOwners);
    const orphans = [];
    const byKind = {};
    let poolBytes = 0;
    for (const [kind, entries] of resources) {
      byKind[kind] = entries.size;
      for (const [id, record] of entries) {
        if (record.owner === 'pool') poolBytes += record.bytes;
        else if (!allowed.has(record.owner)) orphans.push({ kind, id, ...record });
      }
    }
    const totalPointLights = byKind.pointLight;
    const addedPointLights = Math.max(0, totalPointLights - basePointLights);
    return {
      ok: !orphans.length && addedPointLights === 0 && poolBytes <= maxPoolBytes,
      orphans, totalPointLights, addedPointLights, poolBytes, byKind,
    };
  }

  return {
    registerResource, auditLeaks,
    unregisterResource: (kind, id) => resources.get(kind)?.delete(id) ?? false,
  };
}
