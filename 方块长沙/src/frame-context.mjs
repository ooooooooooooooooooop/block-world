import { Box3, Matrix4, Vector3 } from 'three';

// Inclusive instance indices. The caller marks changed slots and resets after upload.
export function createDirtyRangeTracker() {
  let minDirty = Infinity;
  let maxDirty = -1;
  return {
    get minDirty() { return minDirty; },
    get maxDirty() { return maxDirty; },
    get hasDirty() { return maxDirty >= minDirty; },
    mark(first, last = first) {
      if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 0 || last < first) {
        throw new RangeError('Invalid dirty instance range');
      }
      minDirty = Math.min(minDirty, first);
      maxDirty = Math.max(maxDirty, last);
    },
    reset() {
      minDirty = Infinity;
      maxDirty = -1;
    },
  };
}

function createScratchPool(Type, capacity) {
  if (!Number.isSafeInteger(capacity) || capacity < 0) throw new RangeError('Invalid frame pool capacity');
  const items = Array.from({ length: capacity }, () => new Type());
  let cursor = 0;
  return {
    take() {
      if (cursor === items.length) throw new RangeError('Frame scratch pool exhausted');
      return items[cursor++];
    },
    reset() { cursor = 0; },
  };
}

// Scratch references are frame-local. Initialize pooled values before use.
// Choose capacities during setup; acquire methods never grow their pools mid-frame.
export function createFrameContext({ vectorCapacity = 32, boxCapacity = 16, matrixCapacity = 8 } = {}) {
  const candidates = [];
  const nearActors = [];
  const shadowMovers = [];
  const friendMap = new Map();
  const vectors = createScratchPool(Vector3, vectorCapacity);
  const boxes = createScratchPool(Box3, boxCapacity);
  const matrices = createScratchPool(Matrix4, matrixCapacity);
  const dirtyRangeTracker = createDirtyRangeTracker();

  return {
    candidates, nearActors, shadowMovers, friendMap, dirtyRangeTracker,
    takeVector: vectors.take,
    takeBox: boxes.take,
    takeMatrix: matrices.take,
    beginFrame() {
      candidates.length = 0;
      nearActors.length = 0;
      shadowMovers.length = 0;
      if (friendMap.size) friendMap.clear();
      vectors.reset();
      boxes.reset();
      matrices.reset();
      // Dirty indices survive frame boundaries until the queued upload succeeds.
    },
    // Invoke at the UI handoff, outside the hot path, with a structured-cloneable DTO.
    snapshotForUI(value) { return structuredClone(value); },
  };
}

function phaseForId(id, period) {
  // IDs are stable strings or integers. Hash strings without building a cache per entity.
  let hash = 2166136261;
  if (Number.isSafeInteger(id)) {
    hash = (id | 0) ^ Math.imul(Math.floor(id / 0x100000000), 16777619);
  } else {
    for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) % period;
}

// Presentation only. The caller supplies the display frame index and sets forceImmediate
// for approach, conversation, pickup, camera cuts and network friends.
export function createVisualStaggerPolicy({
  nearDist = 35, midDist = 100, midHz = 15, farHz = 5, baseHz = 60,
} = {}) {
  if (!Number.isFinite(nearDist) || !Number.isFinite(midDist) || nearDist < 0 || midDist < nearDist ||
      !Number.isFinite(baseHz) || !Number.isFinite(midHz) || !Number.isFinite(farHz) ||
      farHz <= 0 || midHz < farHz || baseHz < midHz) {
    throw new RangeError('Invalid visual stagger policy');
  }
  const midPeriod = Math.round(baseHz / midHz);
  const farPeriod = Math.round(baseHz / farHz);
  if (!Number.isSafeInteger(farPeriod)) throw new RangeError('Invalid visual stagger period');

  return {
    shouldRefresh(id, distance, frameIndex, options) {
      if (options?.forceImmediate === true || distance <= nearDist) return true;
      const period = distance <= midDist ? midPeriod : farPeriod;
      return frameIndex % period === phaseForId(id, period);
    },
  };
}
