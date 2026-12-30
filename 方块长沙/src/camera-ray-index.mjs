import * as THREE from 'three';

const DEFAULT_LEAF_SIZE = 32;
const DEFAULT_SLAB_EPS = 1e-6;
const DEFAULT_TRI_EPS = 1e-7;
const DEFAULT_BUILD_BUDGET = 65536;
const DEFAULT_FRAME_BUILD_BUDGET_MS = 2.0;
const AUTO_FRAME_WINDOW_MS = 8.0;
const INSTANCED_GRID_MIN_COUNT = 9;
const INSTANCED_GRID_MAX_AXIS = 16;
const INSTANCED_GRID_MAX_CELLS = 4096;
const INSTANCED_OVERSIZED_CELL_LIMIT = 27;
const MAX_TRACKED_FALLBACK_OBJECTS = 256;

const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now()
  : Date.now());

let bvhCache = new WeakMap();
let instancedCache = new WeakMap();
let staticRayBounds = new WeakMap();
const pendingBvhGeometries = new Set();

function createFallbackBucket() {
  return {
    rays: 0,
    durationMs: 0,
    slowestFrameMs: 0,
    objects: new Map(),
  };
}

const fallbackBuckets = {
  unsupportedType: createFallbackBucket(),
  singularMatrix: createFallbackBucket(),
  bvhNotReady: createFallbackBucket(),
};

const frameState = {
  explicit: false,
  id: 0,
  startMs: 0,
  buildMs: 0,
  totalFallbackMs: 0,
  bucketMs: {
    unsupportedType: 0,
    singularMatrix: 0,
    bvhNotReady: 0,
  },
};

const stats = {
  rayQueries: 0,
  candidateMeshes: 0,
  slabPassed: 0,
  trianglesTested: 0,
  bvhBuilds: 0,
  bvhBuildSteps: 0,
  bvhBuildMs: 0,
  bvhHits: 0,
  fallbackCasts: 0,
  slowestFallbackFrameMs: 0,
  instancedQueries: 0,
  instancedCandidates: 0,
  instancedAabbPassed: 0,
  instancedHits: 0,
  instancedIndexBuilds: 0,
};

// Reusable scratch objects (single-threaded JS)
const _invMatrix = new THREE.Matrix4();
const _batchInvMatrix = new THREE.Matrix4();
const _instMatrix = new THREE.Matrix4();
const _instInvMatrix = new THREE.Matrix4();
const _localOrigin = new THREE.Vector3();
const _localDir = new THREE.Vector3();
const _batchOrigin = new THREE.Vector3();
const _batchDir = new THREE.Vector3();
const _hitPoint = new THREE.Vector3();
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _edge1 = new THREE.Vector3();
const _edge2 = new THREE.Vector3();
const _h = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _tmpHits = [];
const _instCandidates = [];
const _bvhNodeStack = [];

function estimateMeshTriangleCount(mesh) {
  const geo = mesh?.geometry;
  if (!geo) return 0;
  const pos = geo.attributes?.position;
  if (!pos) return 0;
  const idx = geo.index;
  const totalVerts = idx ? idx.count : pos.count;
  const drawStart = Math.max(0, geo.drawRange?.start ?? 0);
  const drawCount = geo.drawRange?.count ?? Infinity;
  const drawEnd = Math.min(totalVerts, drawStart + drawCount);
  if (drawEnd <= drawStart + 2) return 0;
  return Math.floor((drawEnd - drawStart) / 3);
}

function flushFrameFallbackPeaks() {
  if (frameState.bucketMs.unsupportedType > fallbackBuckets.unsupportedType.slowestFrameMs) {
    fallbackBuckets.unsupportedType.slowestFrameMs = frameState.bucketMs.unsupportedType;
  }
  if (frameState.bucketMs.singularMatrix > fallbackBuckets.singularMatrix.slowestFrameMs) {
    fallbackBuckets.singularMatrix.slowestFrameMs = frameState.bucketMs.singularMatrix;
  }
  if (frameState.bucketMs.bvhNotReady > fallbackBuckets.bvhNotReady.slowestFrameMs) {
    fallbackBuckets.bvhNotReady.slowestFrameMs = frameState.bucketMs.bvhNotReady;
  }
  if (frameState.totalFallbackMs > stats.slowestFallbackFrameMs) {
    stats.slowestFallbackFrameMs = frameState.totalFallbackMs;
  }
}

export function beginCameraRayFrame(frameId = frameState.id + 1) {
  flushFrameFallbackPeaks();
  frameState.explicit = true;
  frameState.id = frameId;
  frameState.startMs = nowMs();
  frameState.buildMs = 0;
  frameState.totalFallbackMs = 0;
  frameState.bucketMs.unsupportedType = 0;
  frameState.bucketMs.singularMatrix = 0;
  frameState.bucketMs.bvhNotReady = 0;
}

function ensureFrameWindow() {
  if (frameState.explicit) return;
  const now = nowMs();
  if (frameState.startMs === 0 || (now - frameState.startMs) >= AUTO_FRAME_WINDOW_MS) {
    flushFrameFallbackPeaks();
    frameState.id++;
    frameState.startMs = now;
    frameState.buildMs = 0;
    frameState.totalFallbackMs = 0;
    frameState.bucketMs.unsupportedType = 0;
    frameState.bucketMs.singularMatrix = 0;
    frameState.bucketMs.bvhNotReady = 0;
  }
}

function recordFallback(bucketName, mesh, durationMs, instanceCountOverride = null) {
  const bucket = fallbackBuckets[bucketName];
  if (!bucket) return;
  stats.fallbackCasts++;
  bucket.rays++;
  bucket.durationMs += durationMs;
  frameState.bucketMs[bucketName] += durationMs;
  frameState.totalFallbackMs += durationMs;
  if (frameState.bucketMs[bucketName] > bucket.slowestFrameMs) {
    bucket.slowestFrameMs = frameState.bucketMs[bucketName];
  }
  if (frameState.totalFallbackMs > stats.slowestFallbackFrameMs) {
    stats.slowestFallbackFrameMs = frameState.totalFallbackMs;
  }

  const key = mesh?.uuid || mesh?.name || '__anonymous__';
  let entry = bucket.objects.get(key);
  if (!entry) {
    if (bucket.objects.size >= MAX_TRACKED_FALLBACK_OBJECTS) {
      entry = bucket.objects.get('__overflow__');
      if (!entry) {
        entry = {
          uuid: '__overflow__',
          name: '__overflow__',
          type: 'Multiple',
          instanceCount: 0,
          triangleCount: 0,
          rays: 0,
          durationMs: 0,
          maxMs: 0,
        };
        bucket.objects.set('__overflow__', entry);
      }
    } else {
      entry = {
        uuid: mesh?.uuid || '',
        name: mesh?.name || '',
        type: mesh?.type || (mesh?.isInstancedMesh ? 'InstancedMesh' : mesh?.isSkinnedMesh ? 'SkinnedMesh' : 'Mesh'),
        instanceCount: instanceCountOverride !== null
          ? instanceCountOverride
          : (mesh?.isInstancedMesh ? (mesh.count ?? 0) : 1),
        triangleCount: estimateMeshTriangleCount(mesh),
        rays: 0,
        durationMs: 0,
        maxMs: 0,
      };
      bucket.objects.set(key, entry);
    }
  } else {
    entry.instanceCount = instanceCountOverride !== null
      ? instanceCountOverride
      : (mesh?.isInstancedMesh ? (mesh.count ?? 0) : 1);
    entry.triangleCount = estimateMeshTriangleCount(mesh);
  }
  entry.rays++;
  entry.durationMs += durationMs;
  if (durationMs > entry.maxMs) entry.maxMs = durationMs;
}

function serializeFallbackBucket(bucket) {
  const objects = [];
  for (const obj of bucket.objects.values()) {
    objects.push({ ...obj });
  }
  objects.sort((a, b) => b.durationMs - a.durationMs || b.rays - a.rays);
  return {
    rays: bucket.rays,
    durationMs: bucket.durationMs,
    slowestFrameMs: bucket.slowestFrameMs,
    objectCount: objects.length,
    objects,
  };
}

export function getCameraRayFallbackReport() {
  flushFrameFallbackPeaks();
  const totalCandidates = stats.candidateMeshes;
  return {
    totalCandidates,
    fallbackCasts: stats.fallbackCasts,
    fallbackRatio: totalCandidates > 0 ? stats.fallbackCasts / totalCandidates : 0,
    slowestFallbackFrameMs: stats.slowestFallbackFrameMs,
    buckets: {
      unsupportedType: serializeFallbackBucket(fallbackBuckets.unsupportedType),
      singularMatrix: serializeFallbackBucket(fallbackBuckets.singularMatrix),
      bvhNotReady: serializeFallbackBucket(fallbackBuckets.bvhNotReady),
    },
  };
}

export function getCameraRayIndexStats() {
  flushFrameFallbackPeaks();
  const totalCandidates = stats.candidateMeshes;
  return {
    ...stats,
    fallbackRatio: totalCandidates > 0 ? stats.fallbackCasts / totalCandidates : 0,
    fallbackBuckets: {
      unsupportedType: {
        rays: fallbackBuckets.unsupportedType.rays,
        durationMs: fallbackBuckets.unsupportedType.durationMs,
        slowestFrameMs: fallbackBuckets.unsupportedType.slowestFrameMs,
        objectCount: fallbackBuckets.unsupportedType.objects.size,
      },
      singularMatrix: {
        rays: fallbackBuckets.singularMatrix.rays,
        durationMs: fallbackBuckets.singularMatrix.durationMs,
        slowestFrameMs: fallbackBuckets.singularMatrix.slowestFrameMs,
        objectCount: fallbackBuckets.singularMatrix.objects.size,
      },
      bvhNotReady: {
        rays: fallbackBuckets.bvhNotReady.rays,
        durationMs: fallbackBuckets.bvhNotReady.durationMs,
        slowestFrameMs: fallbackBuckets.bvhNotReady.slowestFrameMs,
        objectCount: fallbackBuckets.bvhNotReady.objects.size,
      },
    },
  };
}

export function clearCameraRayIndexCache() {
  bvhCache = new WeakMap();
  instancedCache = new WeakMap();
  staticRayBounds = new WeakMap();
  pendingBvhGeometries.clear();
}

export function isPointNearMeshAabb(mesh, point, margin = 0) {
  if (!mesh || !mesh.isMesh || !mesh.geometry) return false;
  const det = mesh.matrixWorld?.determinant?.();
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-12) return true;
  const box = mesh.isInstancedMesh
    ? (mesh.boundingBox || (mesh.computeBoundingBox(), mesh.boundingBox))
    : (mesh.geometry.boundingBox || (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox));
  if (!box || box.isEmpty()) return false;
  _invMatrix.copy(mesh.matrixWorld).invert();
  _localOrigin.copy(point).applyMatrix4(_invMatrix);
  // Scale world-space margin conservatively into local space along each axis.
  const e = _invMatrix.elements;
  const sx = Math.hypot(e[0], e[1], e[2]);
  const sy = Math.hypot(e[4], e[5], e[6]);
  const sz = Math.hypot(e[8], e[9], e[10]);
  const mx = margin * sx;
  const my = margin * sy;
  const mz = margin * sz;
  return (
    _localOrigin.x >= box.min.x - mx && _localOrigin.x <= box.max.x + mx &&
    _localOrigin.y >= box.min.y - my && _localOrigin.y <= box.max.y + my &&
    _localOrigin.z >= box.min.z - mz && _localOrigin.z <= box.max.z + mz
  );
}

export function resetCameraRayIndexStats() {
  stats.rayQueries = 0;
  stats.candidateMeshes = 0;
  stats.slabPassed = 0;
  stats.trianglesTested = 0;
  stats.bvhBuilds = 0;
  stats.bvhBuildSteps = 0;
  stats.bvhBuildMs = 0;
  stats.bvhHits = 0;
  stats.fallbackCasts = 0;
  stats.slowestFallbackFrameMs = 0;
  stats.instancedQueries = 0;
  stats.instancedCandidates = 0;
  stats.instancedAabbPassed = 0;
  stats.instancedHits = 0;
  stats.instancedIndexBuilds = 0;

  fallbackBuckets.unsupportedType = createFallbackBucket();
  fallbackBuckets.singularMatrix = createFallbackBucket();
  fallbackBuckets.bvhNotReady = createFallbackBucket();

  frameState.explicit = false;
  frameState.id = 0;
  frameState.startMs = 0;
  frameState.buildMs = 0;
  frameState.totalFallbackMs = 0;
  frameState.bucketMs.unsupportedType = 0;
  frameState.bucketMs.singularMatrix = 0;
  frameState.bucketMs.bvhNotReady = 0;
}

export function isOpaqueMaterial(material) {
  return Boolean(material && !material.transparent && material.opacity > 0);
}

export function hasOpaqueMaterial(mesh) {
  const material = mesh.material;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i++) {
      if (isOpaqueMaterial(material[i])) return true;
    }
    return false;
  }
  return isOpaqueMaterial(material);
}

function getGeometrySignature(geometry, isArrayMat) {
  const pos = geometry.attributes?.position ?? null;
  const idx = geometry.index ?? null;
  const groups = isArrayMat ? (geometry.groups || []) : [];
  const groupSnap = new Array(groups.length * 3);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const base = i * 3;
    groupSnap[base] = g.start;
    groupSnap[base + 1] = g.count;
    groupSnap[base + 2] = g.materialIndex ?? 0;
  }
  return {
    isArrayMat,
    pos,
    posVersion: pos ? pos.version : -1,
    posData: pos?.data ?? null,
    posDataVersion: pos?.data ? pos.data.version : -1,
    posInterleaved: Boolean(pos?.isInterleavedBufferAttribute),
    posStride: pos?.data?.stride ?? 0,
    posOffset: pos?.offset ?? 0,
    idx,
    idxVersion: idx ? idx.version : -1,
    idxData: idx?.data ?? null,
    idxDataVersion: idx?.data ? idx.data.version : -1,
    drawStart: geometry.drawRange ? geometry.drawRange.start : 0,
    drawCount: geometry.drawRange ? geometry.drawRange.count : Infinity,
    groupSnap,
  };
}

function isSignatureValid(sig, geometry, isArrayMat) {
  if (sig.isArrayMat !== isArrayMat) return false;
  const pos = geometry.attributes?.position ?? null;
  if (pos !== sig.pos) return false;
  if (pos && pos.version !== sig.posVersion) return false;
  const posData = pos?.data ?? null;
  if (posData !== sig.posData) return false;
  if (posData && posData.version !== sig.posDataVersion) return false;
  if (Boolean(pos?.isInterleavedBufferAttribute) !== sig.posInterleaved) return false;
  if ((pos?.data?.stride ?? 0) !== sig.posStride) return false;
  if ((pos?.offset ?? 0) !== sig.posOffset) return false;

  const idx = geometry.index ?? null;
  if (idx !== sig.idx) return false;
  if (idx && idx.version !== sig.idxVersion) return false;
  const idxData = idx?.data ?? null;
  if (idxData !== sig.idxData) return false;
  if (idxData && idxData.version !== sig.idxDataVersion) return false;

  const drawStart = geometry.drawRange ? geometry.drawRange.start : 0;
  const drawCount = geometry.drawRange ? geometry.drawRange.count : Infinity;
  if (drawStart !== sig.drawStart || drawCount !== sig.drawCount) return false;

  const groups = isArrayMat ? (geometry.groups || []) : [];
  const snap = sig.groupSnap;
  if (groups.length * 3 !== snap.length) return false;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const base = i * 3;
    if (
      g.start !== snap[base] ||
      g.count !== snap[base + 1] ||
      (g.materialIndex ?? 0) !== snap[base + 2]
    ) {
      return false;
    }
  }
  return true;
}

function hasMorphAttributes(geometry) {
  // No temporary key arrays. Morph dictionaries can be edited in place.
  const attributes = geometry.morphAttributes;
  for (const key in attributes) {
    if (Object.hasOwn(attributes, key)) return true;
  }
  return false;
}

export function canUseInstancedFastIndex(mesh) {
  if (!mesh || !mesh.isInstancedMesh || mesh.isSkinnedMesh) return false;
  if (mesh.raycast !== THREE.InstancedMesh.prototype.raycast) return false;
  if (mesh.getVertexPosition !== THREE.Mesh.prototype.getVertexPosition) return false;
  const geometry = mesh.geometry;
  if (!geometry || !geometry.attributes?.position) return false;
  if (hasMorphAttributes(geometry)) {
    return false;
  }
  if (!mesh.instanceMatrix || !mesh.instanceMatrix.array) return false;
  if (!Number.isFinite(mesh.count) || mesh.count < 0) return false;
  return true;
}

export function canUseFastIndex(mesh) {
  if (!mesh || !mesh.isMesh) return false;
  if (mesh.isSkinnedMesh) return false;
  if (mesh.isInstancedMesh) return canUseInstancedFastIndex(mesh);
  if (mesh.raycast !== THREE.Mesh.prototype.raycast) return false;
  if (mesh.getVertexPosition !== THREE.Mesh.prototype.getVertexPosition) return false;
  const geometry = mesh.geometry;
  if (!geometry || !geometry.attributes?.position) return false;
  if (hasMorphAttributes(geometry)) {
    return false;
  }
  return true;
}

function collectTriangleSpans(geometry, isArrayMat) {
  const pos = geometry.attributes.position;
  const idx = geometry.index;
  const totalVerts = idx ? idx.count : pos.count;
  const drawStart = Math.max(0, geometry.drawRange?.start ?? 0);
  const drawCount = geometry.drawRange?.count ?? Infinity;
  const drawEnd = Math.min(totalVerts, drawStart + drawCount);
  if (drawEnd <= drawStart + 2) return { spans: [], triCount: 0 };

  if (isArrayMat) {
    const groups = geometry.groups;
    if (!groups || groups.length === 0) return { spans: [], triCount: 0 };
    const spans = [];
    let triCount = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const start = Math.max(drawStart, g.start);
      const end = Math.min(drawEnd, g.start + g.count);
      const tris = Math.floor(Math.max(0, end - start) / 3);
      if (tris > 0) {
        spans.push({ vStart: start, triStart: triCount, triEnd: triCount + tris, materialIndex: g.materialIndex ?? 0 });
        triCount += tris;
      }
    }
    return { spans, triCount };
  }

  const triCount = Math.floor((drawEnd - drawStart) / 3);
  if (triCount <= 0) return { spans: [], triCount: 0 };
  return {
    spans: [{ vStart: drawStart, triStart: 0, triEnd: triCount, materialIndex: 0 }],
    triCount,
  };
}

function createBvhState(geometry, isArrayMat) {
  const pos = geometry.attributes.position;
  const idx = geometry.index;
  const { spans, triCount } = collectTriangleSpans(geometry, isArrayMat);
  const sig = getGeometrySignature(geometry, isArrayMat);

  const triVerts = new Int32Array(triCount * 3);
  const triMatIdx = new Int32Array(triCount);
  const triOrigOrder = new Int32Array(triCount);
  const triMin = new Float64Array(triCount * 3);
  const triMax = new Float64Array(triCount * 3);
  const triCentroid = new Float64Array(triCount * 3);

  const posArr = (!pos.isInterleavedBufferAttribute && pos.itemSize === 3 && pos.array) ? pos.array : null;
  const idxArr = (idx && !idx.isInterleavedBufferAttribute && idx.array) ? idx.array : null;

  // Max nodes for a binary tree with N leaves is 2N - 1
  const maxNodes = Math.max(1, triCount * 2);
  const nodeMin = new Float64Array(maxNodes * 3);
  const nodeMax = new Float64Array(maxNodes * 3);
  const nodeLeft = new Int32Array(maxNodes); // child index or tri start for leaf
  const nodeRight = new Int32Array(maxNodes); // child index or -triCount for leaf
  nodeLeft.fill(-1);
  nodeRight.fill(0);

  const rootBox = geometry.boundingBox ? geometry.boundingBox.clone() : new THREE.Box3();
  const ready = triCount === 0;
  const state = {
    geometry,
    sig,
    triCount,
    triVerts,
    triMatIdx,
    triOrigOrder,
    triMin,
    triMax,
    triCentroid,
    nodeMin,
    nodeMax,
    nodeLeft,
    nodeRight,
    nodeCount: triCount > 0 ? 1 : 0,
    stack: triCount > 0 ? [{ nodeIdx: 0, start: 0, end: triCount }] : [],
    queueHead: 0,
    ready,
    rootBox,
    hotHits: 0,
    nearestDistance: Infinity,
    lastTouchedFrame: frameState.id,
    // Incremental initialization state so huge merged meshes never spike a single frame.
    initReady: ready,
    initCursor: 0,
    initSpanIdx: 0,
    initSpans: spans,
    initPos: pos,
    initIdx: idx,
    initPosArr: posArr,
    initIdxArr: idxArr,
    initMinX: Infinity,
    initMinY: Infinity,
    initMinZ: Infinity,
    initMaxX: -Infinity,
    initMaxY: -Infinity,
    initMaxZ: -Infinity,
  };
  if (!ready) {
    advanceBvhInit(state, Infinity, Infinity, nowMs());
    pendingBvhGeometries.add(geometry);
  }
  return state;
}

function advanceBvhInit(state, budget, timeBudgetMs, tStart) {
  const {
    triCount,
    triVerts,
    triMatIdx,
    triOrigOrder,
    triMin,
    triMax,
    triCentroid,
    initSpans: spans,
    initPos: pos,
    initIdx: idx,
    initPosArr: posArr,
    initIdxArr: idxArr,
  } = state;

  let t = state.initCursor;
  let spanIdx = state.initSpanIdx;
  let minX = state.initMinX, minY = state.initMinY, minZ = state.initMinZ;
  let maxX = state.initMaxX, maxY = state.initMaxY, maxZ = state.initMaxZ;
  let work = 0;

  while (t < triCount && work < budget) {
    if (timeBudgetMs < Infinity && (nowMs() - tStart) >= timeBudgetMs) {
      break;
    }
    while (spanIdx < spans.length && t >= spans[spanIdx].triEnd) {
      spanIdx++;
    }
    if (spanIdx >= spans.length) break;
    const span = spans[spanIdx];
    const batchEnd = Math.min(span.triEnd, t + Math.min(2048, budget - work));
    const matIdx = span.materialIndex;
    const baseVStart = span.vStart;
    const baseTriStart = span.triStart;

    for (; t < batchEnd; t++) {
      const vStart = baseVStart + (t - baseTriStart) * 3;
      const i0 = idxArr ? idxArr[vStart] : (idx ? idx.getX(vStart) : vStart);
      const i1 = idxArr ? idxArr[vStart + 1] : (idx ? idx.getX(vStart + 1) : vStart + 1);
      const i2 = idxArr ? idxArr[vStart + 2] : (idx ? idx.getX(vStart + 2) : vStart + 2);
      const vBase = t * 3;
      triVerts[vBase] = i0;
      triVerts[vBase + 1] = i1;
      triVerts[vBase + 2] = i2;
      triMatIdx[t] = matIdx;
      triOrigOrder[t] = t;

      let x0, y0, z0, x1, y1, z1, x2, y2, z2;
      if (posArr) {
        const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3;
        x0 = posArr[p0]; y0 = posArr[p0 + 1]; z0 = posArr[p0 + 2];
        x1 = posArr[p1]; y1 = posArr[p1 + 1]; z1 = posArr[p1 + 2];
        x2 = posArr[p2]; y2 = posArr[p2 + 1]; z2 = posArr[p2 + 2];
      } else {
        x0 = pos.getX(i0); y0 = pos.getY(i0); z0 = pos.getZ(i0);
        x1 = pos.getX(i1); y1 = pos.getY(i1); z1 = pos.getZ(i1);
        x2 = pos.getX(i2); y2 = pos.getY(i2); z2 = pos.getZ(i2);
      }

      const tMinX = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
      const tMinY = y0 < y1 ? (y0 < y2 ? y0 : y2) : (y1 < y2 ? y1 : y2);
      const tMinZ = z0 < z1 ? (z0 < z2 ? z0 : z2) : (z1 < z2 ? z1 : z2);
      const tMaxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
      const tMaxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : (y1 > y2 ? y1 : y2);
      const tMaxZ = z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2);

      triMin[vBase] = tMinX;
      triMin[vBase + 1] = tMinY;
      triMin[vBase + 2] = tMinZ;
      triMax[vBase] = tMaxX;
      triMax[vBase + 1] = tMaxY;
      triMax[vBase + 2] = tMaxZ;

      triCentroid[vBase] = (tMinX + tMaxX) * 0.5;
      triCentroid[vBase + 1] = (tMinY + tMaxY) * 0.5;
      triCentroid[vBase + 2] = (tMinZ + tMaxZ) * 0.5;

      if (tMinX < minX) minX = tMinX;
      if (tMinY < minY) minY = tMinY;
      if (tMinZ < minZ) minZ = tMinZ;
      if (tMaxX > maxX) maxX = tMaxX;
      if (tMaxY > maxY) maxY = tMaxY;
      if (tMaxZ > maxZ) maxZ = tMaxZ;
    }
    work += batchEnd - state.initCursor;
    state.initCursor = t;
  }

  state.initSpanIdx = spanIdx;
  state.initMinX = minX; state.initMinY = minY; state.initMinZ = minZ;
  state.initMaxX = maxX; state.initMaxY = maxY; state.initMaxZ = maxZ;

  if (t >= triCount) {
    state.rootBox.min.set(minX, minY, minZ);
    state.rootBox.max.set(maxX, maxY, maxZ);
    state.nodeMin[0] = minX;
    state.nodeMin[1] = minY;
    state.nodeMin[2] = minZ;
    state.nodeMax[0] = maxX;
    state.nodeMax[1] = maxY;
    state.nodeMax[2] = maxZ;
    state.nodeLeft[0] = 0;
    state.nodeRight[0] = -triCount;
    state.initReady = true;
    state.initSpans = null;
    state.initPos = null;
    state.initIdx = null;
    state.initPosArr = null;
    state.initIdxArr = null;
  }
  return work;
}

function advanceBvhBuild(state, budget = DEFAULT_BUILD_BUDGET, timeBudgetMs = Infinity) {
  if (state.ready) return true;
  if (budget <= 0 || timeBudgetMs <= 0) return false;

  const tStart = nowMs();
  let work = 0;
  if (!state.initReady) {
    work += advanceBvhInit(state, budget, timeBudgetMs, tStart);
    if (!state.initReady) return false;
  }

  const {
    triOrigOrder,
    triMin,
    triMax,
    triCentroid,
    nodeMin,
    nodeMax,
    nodeLeft,
    nodeRight,
    stack,
  } = state;

  while (state.queueHead < stack.length && work < budget) {
    if (timeBudgetMs < Infinity && (nowMs() - tStart) >= timeBudgetMs) {
      break;
    }
    const { nodeIdx, start, end } = stack[state.queueHead++];
    const count = end - start;
    work += Math.max(1, count);
    stats.bvhBuildSteps++;

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
    let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

    for (let i = start; i < end; i++) {
      const b = triOrigOrder[i] * 3;
      const tMinX = triMin[b], tMinY = triMin[b + 1], tMinZ = triMin[b + 2];
      const tMaxX = triMax[b], tMaxY = triMax[b + 1], tMaxZ = triMax[b + 2];
      if (tMinX < minX) minX = tMinX;
      if (tMinY < minY) minY = tMinY;
      if (tMinZ < minZ) minZ = tMinZ;
      if (tMaxX > maxX) maxX = tMaxX;
      if (tMaxY > maxY) maxY = tMaxY;
      if (tMaxZ > maxZ) maxZ = tMaxZ;

      const cx = triCentroid[b], cy = triCentroid[b + 1], cz = triCentroid[b + 2];
      if (cx < cMinX) cMinX = cx;
      if (cy < cMinY) cMinY = cy;
      if (cz < cMinZ) cMinZ = cz;
      if (cx > cMaxX) cMaxX = cx;
      if (cy > cMaxY) cMaxY = cy;
      if (cz > cMaxZ) cMaxZ = cz;
    }

    const nBase = nodeIdx * 3;
    nodeMin[nBase] = minX;
    nodeMin[nBase + 1] = minY;
    nodeMin[nBase + 2] = minZ;
    nodeMax[nBase] = maxX;
    nodeMax[nBase + 1] = maxY;
    nodeMax[nBase + 2] = maxZ;

    if (count <= DEFAULT_LEAF_SIZE) {
      nodeLeft[nodeIdx] = start;
      nodeRight[nodeIdx] = -count; // negative encodes leaf count
      continue;
    }

    const ex = cMaxX - cMinX;
    const ey = cMaxY - cMinY;
    const ez = cMaxZ - cMinZ;
    const axis = ex >= ey && ex >= ez ? 0 : (ey >= ez ? 1 : 2);
    const splitVal = axis === 0 ? (cMinX + cMaxX) * 0.5 : (axis === 1 ? (cMinY + cMaxY) * 0.5 : (cMinZ + cMaxZ) * 0.5);

    // O(N) in-place centroid-midpoint Hoare partition (no JS comparator callbacks)
    let lo = start;
    let hi = end - 1;
    while (lo <= hi) {
      while (lo <= hi && triCentroid[triOrigOrder[lo] * 3 + axis] < splitVal) lo++;
      while (lo <= hi && triCentroid[triOrigOrder[hi] * 3 + axis] >= splitVal) hi--;
      if (lo < hi) {
        const tmp = triOrigOrder[lo];
        triOrigOrder[lo] = triOrigOrder[hi];
        triOrigOrder[hi] = tmp;
        lo++;
        hi--;
      }
    }
    let mid = lo;
    if (mid <= start || mid >= end) {
      mid = start + (count >> 1);
    }

    const leftIdx = state.nodeCount++;
    const rightIdx = state.nodeCount++;
    const lBase = leftIdx * 3;
    const rBase = rightIdx * 3;
    // Initialize both children as valid conservative leaves so partial BVH is always traversable
    nodeMin[lBase] = minX; nodeMin[lBase + 1] = minY; nodeMin[lBase + 2] = minZ;
    nodeMax[lBase] = maxX; nodeMax[lBase + 1] = maxY; nodeMax[lBase + 2] = maxZ;
    nodeMin[rBase] = minX; nodeMin[rBase + 1] = minY; nodeMin[rBase + 2] = minZ;
    nodeMax[rBase] = maxX; nodeMax[rBase + 1] = maxY; nodeMax[rBase + 2] = maxZ;
    nodeLeft[leftIdx] = start;
    nodeRight[leftIdx] = -(mid - start);
    nodeLeft[rightIdx] = mid;
    nodeRight[rightIdx] = -(end - mid);

    nodeLeft[nodeIdx] = leftIdx;
    nodeRight[nodeIdx] = rightIdx;

    stack.push({ nodeIdx: leftIdx, start, end: mid });
    stack.push({ nodeIdx: rightIdx, start: mid, end });
  }

  const elapsed = nowMs() - tStart;
  stats.bvhBuildMs += elapsed;
  frameState.buildMs += elapsed;

  if (state.queueHead >= stack.length) {
    stack.length = 0;
    state.queueHead = 0;
    state.ready = true;
    stats.bvhBuilds++;
    pendingBvhGeometries.delete(state.geometry);
  }
  return state.ready;
}

export function getOrBuildMeshBvh(
  geometry,
  budget = DEFAULT_BUILD_BUDGET,
  isArrayMat = false,
  timeBudgetMs = Infinity,
) {
  let state = bvhCache.get(geometry);
  if (!state || !isSignatureValid(state.sig, geometry, isArrayMat)) {
    state = createBvhState(geometry, isArrayMat);
    bvhCache.set(geometry, state);
  }
  if (!state.ready && budget > 0 && timeBudgetMs > 0) {
    advanceBvhBuild(state, budget, timeBudgetMs);
  }
  return state;
}

export function prewarmInstancedMeshIndex(mesh) {
  if (!mesh || !mesh.isInstancedMesh || mesh.count <= 0) return false;
  if (!canUseInstancedFastIndex(mesh) || !hasOpaqueMaterial(mesh)) return false;
  const geometry = mesh.geometry;
  const isArrayMat = Array.isArray(mesh.material);
  const state = getOrBuildMeshBvh(geometry, 0, isArrayMat, 0);
  if (state.triCount === 0) return false;
  if (state.rootBox.isEmpty()) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (geometry.boundingBox) state.rootBox.copy(geometry.boundingBox);
  }
  const instAttr = mesh.instanceMatrix;
  const cached = instancedCache.get(mesh);
  if (
    cached &&
    cached.geometry === geometry &&
    cached.geoSig === state.sig &&
    cached.count === mesh.count &&
    cached.instanceMatrix === instAttr &&
    cached.instanceMatrixVersion === instAttr.version
  ) {
    return false;
  }
  getOrBuildInstancedIndex(mesh, state.rootBox, state.sig);
  return true;
}

export function enqueueCameraRayBvh(root, minTriangles = 1024, maxPerCall = Infinity) {
  if (!root || typeof root.traverse !== 'function') return 0;
  let queued = 0;
  root.traverse((obj) => {
    if (queued >= maxPerCall) return;
    if (!obj?.isMesh || obj.isInstancedMesh) return;
    if (!canUseFastIndex(obj) || !hasOpaqueMaterial(obj)) return;
    const geo = obj.geometry;
    const pos = geo?.attributes?.position;
    if (!pos) return;
    const totalVerts = geo.index ? geo.index.count : pos.count;
    if (totalVerts < minTriangles * 3) return;
    const isArrayMat = Array.isArray(obj.material);
    const existing = bvhCache.get(geo);
    if (existing && isSignatureValid(existing.sig, geo, isArrayMat)) return;
    getOrBuildMeshBvh(geo, 0, isArrayMat, 0);
    queued += 1;
  });
  return queued;
}

export function pumpCameraRayBvhQueue(
  budgetMs = DEFAULT_FRAME_BUILD_BUDGET_MS,
  workBudget = DEFAULT_BUILD_BUDGET,
) {
  if (pendingBvhGeometries.size === 0 || budgetMs <= 0) return 0;
  const candidates = [];
  for (const geo of pendingBvhGeometries) {
    const state = bvhCache.get(geo);
    if (!state || state.ready) {
      pendingBvhGeometries.delete(geo);
      continue;
    }
    candidates.push(state);
  }
  // Prioritize nearby hot geometries first, then largest untouched meshes first so heavy batches never fall back
  candidates.sort((a, b) => (
    (a.nearestDistance - b.nearestDistance) ||
    (b.hotHits - a.hotHits) ||
    (b.triCount - a.triCount)
  ));

  const tStart = nowMs();
  let completed = 0;
  for (let i = 0; i < candidates.length; i++) {
    const remaining = budgetMs - (nowMs() - tStart);
    if (remaining <= 0) break;
    if (advanceBvhBuild(candidates[i], workBudget, remaining)) {
      completed++;
    }
  }
  return completed;
}

/**
 * Conservative slab intersection test for a finite segment returning near entry distance:
 *   p(t) = origin + dir * t,  t in [near, far]
 * Returns entry distance in [near, far] when intersecting, or Infinity when disjoint.
 */
export function segmentIntersectsAabbNear(
  ox, oy, oz,
  dx, dy, dz,
  near, far,
  minX, minY, minZ,
  maxX, maxY, maxZ,
  eps = DEFAULT_SLAB_EPS,
) {
  const bMinX = minX - eps, bMaxX = maxX + eps;
  const bMinY = minY - eps, bMaxY = maxY + eps;
  const bMinZ = minZ - eps, bMaxZ = maxZ + eps;

  let tMin = near - eps;
  let tMax = far + eps;

  if (Math.abs(dx) < 1e-12) {
    if (ox < bMinX || ox > bMaxX) return Infinity;
  } else {
    const inv = 1 / dx;
    let t1 = (bMinX - ox) * inv;
    let t2 = (bMaxX - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return Infinity;
  }

  if (Math.abs(dy) < 1e-12) {
    if (oy < bMinY || oy > bMaxY) return Infinity;
  } else {
    const inv = 1 / dy;
    let t1 = (bMinY - oy) * inv;
    let t2 = (bMaxY - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return Infinity;
  }

  if (Math.abs(dz) < 1e-12) {
    if (oz < bMinZ || oz > bMaxZ) return Infinity;
  } else {
    const inv = 1 / dz;
    let t1 = (bMinZ - oz) * inv;
    let t2 = (bMaxZ - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return Infinity;
  }

  if (tMax < near - eps || tMin > far + eps) return Infinity;
  return tMin < near ? near : tMin;
}

/**
 * Conservative slab intersection test for a finite segment:
 *   p(t) = origin + dir * t,  t in [near, far]
 * Handles origin inside box, zero direction components, negative direction,
 * and boundary tolerance. Only returns false when definitely disjoint.
 */
export function segmentIntersectsAabb(
  ox, oy, oz,
  dx, dy, dz,
  near, far,
  minX, minY, minZ,
  maxX, maxY, maxZ,
  eps = DEFAULT_SLAB_EPS,
) {
  return segmentIntersectsAabbNear(
    ox, oy, oz,
    dx, dy, dz,
    near, far,
    minX, minY, minZ,
    maxX, maxY, maxZ,
    eps,
  ) !== Infinity;
}

function getOrBuildInstancedIndex(mesh, geoBox, geoSig) {
  const count = mesh.count;
  const instAttr = mesh.instanceMatrix;
  const instVersion = instAttr.version;
  const cached = instancedCache.get(mesh);
  if (
    cached &&
    cached.geometry === mesh.geometry &&
    cached.geoSig === geoSig &&
    cached.count === count &&
    cached.instanceMatrix === instAttr &&
    cached.instanceMatrixVersion === instVersion
  ) {
    return cached;
  }

  stats.instancedIndexBuilds++;

  const gMinX = geoBox.min.x, gMinY = geoBox.min.y, gMinZ = geoBox.min.z;
  const gMaxX = geoBox.max.x, gMaxY = geoBox.max.y, gMaxZ = geoBox.max.z;
  const arr = instAttr.array;

  const instMin = new Float64Array(count * 3);
  const instMax = new Float64Array(count * 3);
  const instValid = new Uint8Array(count);
  const singularIds = [];

  let validCount = 0;
  let batchMinX = Infinity, batchMinY = Infinity, batchMinZ = Infinity;
  let batchMaxX = -Infinity, batchMaxY = -Infinity, batchMaxZ = -Infinity;
  let sumSizeX = 0, sumSizeY = 0, sumSizeZ = 0;

  if (!geoBox.isEmpty() && count > 0) {
    for (let id = 0; id < count; id++) {
      const off = id * 16;
      const m0 = arr[off], m1 = arr[off + 1], m2 = arr[off + 2];
      const m4 = arr[off + 4], m5 = arr[off + 5], m6 = arr[off + 6];
      const m8 = arr[off + 8], m9 = arr[off + 9], m10 = arr[off + 10];
      const m12 = arr[off + 12], m13 = arr[off + 13], m14 = arr[off + 14];

      // 3x3 determinant of upper-left block (column-major)
      const det =
        m0 * (m5 * m10 - m6 * m9) -
        m4 * (m1 * m10 - m2 * m9) +
        m8 * (m1 * m6 - m2 * m5);
      if (
        !Number.isFinite(det) ||
        Math.abs(det) <= 1e-12 ||
        !Number.isFinite(m12) ||
        !Number.isFinite(m13) ||
        !Number.isFinite(m14)
      ) {
        singularIds.push(id);
        continue;
      }

      // Arvo's tight AABB transform into batch-local space
      const ax0 = m0 * gMinX, bx0 = m0 * gMaxX;
      const ax1 = m4 * gMinY, bx1 = m4 * gMaxY;
      const ax2 = m8 * gMinZ, bx2 = m8 * gMaxZ;
      const minX = m12 + (ax0 < bx0 ? ax0 : bx0) + (ax1 < bx1 ? ax1 : bx1) + (ax2 < bx2 ? ax2 : bx2);
      const maxX = m12 + (ax0 > bx0 ? ax0 : bx0) + (ax1 > bx1 ? ax1 : bx1) + (ax2 > bx2 ? ax2 : bx2);

      const ay0 = m1 * gMinX, by0 = m1 * gMaxX;
      const ay1 = m5 * gMinY, by1 = m5 * gMaxY;
      const ay2 = m9 * gMinZ, by2 = m9 * gMaxZ;
      const minY = m13 + (ay0 < by0 ? ay0 : by0) + (ay1 < by1 ? ay1 : by1) + (ay2 < by2 ? ay2 : by2);
      const maxY = m13 + (ay0 > by0 ? ay0 : by0) + (ay1 > by1 ? ay1 : by1) + (ay2 > by2 ? ay2 : by2);

      const az0 = m2 * gMinX, bz0 = m2 * gMaxX;
      const az1 = m6 * gMinY, bz1 = m6 * gMaxY;
      const az2 = m10 * gMinZ, bz2 = m10 * gMaxZ;
      const minZ = m14 + (az0 < bz0 ? az0 : bz0) + (az1 < bz1 ? az1 : bz1) + (az2 < bz2 ? az2 : bz2);
      const maxZ = m14 + (az0 > bz0 ? az0 : bz0) + (az1 > bz1 ? az1 : bz1) + (az2 > bz2 ? az2 : bz2);

      const base = id * 3;
      instMin[base] = minX;
      instMin[base + 1] = minY;
      instMin[base + 2] = minZ;
      instMax[base] = maxX;
      instMax[base + 1] = maxY;
      instMax[base + 2] = maxZ;
      instValid[id] = 1;
      validCount++;

      if (minX < batchMinX) batchMinX = minX;
      if (minY < batchMinY) batchMinY = minY;
      if (minZ < batchMinZ) batchMinZ = minZ;
      if (maxX > batchMaxX) batchMaxX = maxX;
      if (maxY > batchMaxY) batchMaxY = maxY;
      if (maxZ > batchMaxZ) batchMaxZ = maxZ;

      sumSizeX += (maxX - minX);
      sumSizeY += (maxY - minY);
      sumSizeZ += (maxZ - minZ);
    }
  }

  let grid = null;
  if (validCount >= INSTANCED_GRID_MIN_COUNT) {
    const spanX = Math.max(0, batchMaxX - batchMinX);
    const spanY = Math.max(0, batchMaxY - batchMinY);
    const spanZ = Math.max(0, batchMaxZ - batchMinZ);
    const avgX = Math.max(1e-3, sumSizeX / validCount);
    const avgY = Math.max(1e-3, sumSizeY / validCount);
    const avgZ = Math.max(1e-3, sumSizeZ / validCount);

    let nx = spanX <= 1e-4 ? 1 : Math.max(1, Math.min(INSTANCED_GRID_MAX_AXIS, Math.round(spanX / (avgX * 2))));
    let ny = spanY <= 1e-4 ? 1 : Math.max(1, Math.min(INSTANCED_GRID_MAX_AXIS, Math.round(spanY / (avgY * 2))));
    let nz = spanZ <= 1e-4 ? 1 : Math.max(1, Math.min(INSTANCED_GRID_MAX_AXIS, Math.round(spanZ / (avgZ * 2))));

    while (nx * ny * nz > INSTANCED_GRID_MAX_CELLS) {
      if (nx >= ny && nx >= nz && nx > 1) nx = Math.max(1, nx >> 1);
      else if (ny >= nz && ny > 1) ny = Math.max(1, ny >> 1);
      else if (nz > 1) nz = Math.max(1, nz >> 1);
      else break;
    }

    const totalCells = nx * ny * nz;
    if (totalCells > 1) {
      const cells = new Array(totalCells);
      const cellMin = new Float64Array(totalCells * 3);
      const cellMax = new Float64Array(totalCells * 3);
      for (let c = 0; c < totalCells; c++) {
        const cb = c * 3;
        cellMin[cb] = Infinity;
        cellMin[cb + 1] = Infinity;
        cellMin[cb + 2] = Infinity;
        cellMax[cb] = -Infinity;
        cellMax[cb + 1] = -Infinity;
        cellMax[cb + 2] = -Infinity;
      }

      const invSpanX = spanX > 1e-9 ? nx / spanX : 0;
      const invSpanY = spanY > 1e-9 ? ny / spanY : 0;
      const invSpanZ = spanZ > 1e-9 ? nz / spanZ : 0;
      const oversizedIds = [];

      for (let id = 0; id < count; id++) {
        if (!instValid[id]) continue;
        const b = id * 3;
        const minX = instMin[b], minY = instMin[b + 1], minZ = instMin[b + 2];
        const maxX = instMax[b], maxY = instMax[b + 1], maxZ = instMax[b + 2];

        const ix0 = Math.max(0, Math.min(nx - 1, Math.floor((minX - batchMinX) * invSpanX)));
        const ix1 = Math.max(0, Math.min(nx - 1, Math.floor((maxX - batchMinX) * invSpanX)));
        const iy0 = Math.max(0, Math.min(ny - 1, Math.floor((minY - batchMinY) * invSpanY)));
        const iy1 = Math.max(0, Math.min(ny - 1, Math.floor((maxY - batchMinY) * invSpanY)));
        const iz0 = Math.max(0, Math.min(nz - 1, Math.floor((minZ - batchMinZ) * invSpanZ)));
        const iz1 = Math.max(0, Math.min(nz - 1, Math.floor((maxZ - batchMinZ) * invSpanZ)));

        const cellSpan = (ix1 - ix0 + 1) * (iy1 - iy0 + 1) * (iz1 - iz0 + 1);
        if (cellSpan > INSTANCED_OVERSIZED_CELL_LIMIT) {
          oversizedIds.push(id);
          continue;
        }

        for (let iz = iz0; iz <= iz1; iz++) {
          const zOff = iz * ny * nx;
          for (let iy = iy0; iy <= iy1; iy++) {
            const yOff = zOff + iy * nx;
            for (let ix = ix0; ix <= ix1; ix++) {
              const ci = yOff + ix;
              let bucket = cells[ci];
              if (!bucket) {
                bucket = [];
                cells[ci] = bucket;
              }
              bucket.push(id);
              const cb = ci * 3;
              if (minX < cellMin[cb]) cellMin[cb] = minX;
              if (minY < cellMin[cb + 1]) cellMin[cb + 1] = minY;
              if (minZ < cellMin[cb + 2]) cellMin[cb + 2] = minZ;
              if (maxX > cellMax[cb]) cellMax[cb] = maxX;
              if (maxY > cellMax[cb + 1]) cellMax[cb + 1] = maxY;
              if (maxZ > cellMax[cb + 2]) cellMax[cb + 2] = maxZ;
            }
          }
        }
      }

      grid = {
        nx,
        ny,
        nz,
        cells,
        cellMin,
        cellMax,
        oversizedIds,
        invSpanX,
        invSpanY,
        invSpanZ,
        visitedStamp: new Uint32Array(count),
        stamp: 0,
      };
    }
  }

  const index = {
    geometry: mesh.geometry,
    geoSig,
    count,
    validCount,
    instanceMatrix: instAttr,
    instanceMatrixVersion: instVersion,
    instMin,
    instMax,
    instValid,
    singularIds,
    batchMinX,
    batchMinY,
    batchMinZ,
    batchMaxX,
    batchMaxY,
    batchMaxZ,
    grid,
  };
  instancedCache.set(mesh, index);
  return index;
}

function intersectTriangleLocal(
  ox, oy, oz,
  dx, dy, dz,
  va, vb, vc,
  side,
) {
  _edge1.subVectors(vb, va);
  _edge2.subVectors(vc, va);

  // Match Three.js backface culling semantics in local space
  if (side !== THREE.DoubleSide) {
    _normal.crossVectors(_edge1, _edge2);
    const dot = _normal.x * dx + _normal.y * dy + _normal.z * dz;
    if (side === THREE.FrontSide) {
      if (dot > 0) return -1;
    } else if (side === THREE.BackSide) {
      if (dot < 0) return -1;
    }
  }

  _h.set(
    dy * _edge2.z - dz * _edge2.y,
    dz * _edge2.x - dx * _edge2.z,
    dx * _edge2.y - dy * _edge2.x,
  );
  const a = _edge1.x * _h.x + _edge1.y * _h.y + _edge1.z * _h.z;
  if (a === 0 || !Number.isFinite(a)) return -1;

  const f = 1 / a;
  _s.set(ox - va.x, oy - va.y, oz - va.z);
  const u = f * (_s.x * _h.x + _s.y * _h.y + _s.z * _h.z);
  if (u < -DEFAULT_TRI_EPS || u > 1 + DEFAULT_TRI_EPS) return -1;

  _q.set(
    _s.y * _edge1.z - _s.z * _edge1.y,
    _s.z * _edge1.x - _s.x * _edge1.z,
    _s.x * _edge1.y - _s.y * _edge1.x,
  );
  const v = f * (dx * _q.x + dy * _q.y + dz * _q.z);
  if (v < -DEFAULT_TRI_EPS || u + v > 1 + DEFAULT_TRI_EPS) return -1;

  const t = f * (_edge2.x * _q.x + _edge2.y * _q.y + _edge2.z * _q.z);
  return t >= 0 ? t : -1;
}

function fallbackRaycastMesh(ray, mesh, doubleSided = false, bucketName = 'unsupportedType') {
  const tStart = nowMs();
  _tmpHits.length = 0;
  const materials = doubleSided ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : null;
  const savedSides = doubleSided ? materials.map(m => m?.side) : null;
  if (doubleSided) {
    for (let i = 0; i < materials.length; i++) {
      if (materials[i]) materials[i].side = THREE.DoubleSide;
    }
  }
  try {
    mesh.raycast(ray, _tmpHits);
  } finally {
    if (doubleSided) {
      for (let i = 0; i < materials.length; i++) {
        if (materials[i]) materials[i].side = savedSides[i];
      }
    }
  }
  let best = null;
  for (let i = 0; i < _tmpHits.length; i++) {
    const hit = _tmpHits[i];
    const material = Array.isArray(mesh.material)
      ? mesh.material[hit.face?.materialIndex ?? 0]
      : mesh.material;
    if (!isOpaqueMaterial(material)) continue;
    if (!best || hit.distance < best.distance) {
      best = hit;
    }
  }
  _tmpHits.length = 0;
  recordFallback(bucketName, mesh, nowMs() - tStart);
  return best;
}

function raycastMeshTrianglesDirect(ray, mesh, state, bestDistance, doubleSided = false, instanceId = undefined) {
  const pos = mesh.geometry.attributes.position;
  const posArr = (!pos.isInterleavedBufferAttribute && pos.itemSize === 3 && pos.array) ? pos.array : null;
  const mat = mesh.material;
  const isArrayMat = Array.isArray(mat);

  const ox = _localOrigin.x, oy = _localOrigin.y, oz = _localOrigin.z;
  const dx = _localDir.x, dy = _localDir.y, dz = _localDir.z;
  const near = ray.near;
  const far = Math.min(ray.far, bestDistance);

  const { triCount, triVerts, triMatIdx } = state;

  let localBestDist = far;
  let localBestTri = -1;
  let localBestMatIdx = 0;

  for (let tri = 0; tri < triCount; tri++) {
    const matIdx = triMatIdx[tri];
    const material = isArrayMat ? mat[matIdx] : mat;
    if (!isOpaqueMaterial(material)) continue;

    const vBase = tri * 3;
    const i0 = triVerts[vBase];
    const i1 = triVerts[vBase + 1];
    const i2 = triVerts[vBase + 2];

    if (posArr) {
      const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3;
      _va.set(posArr[p0], posArr[p0 + 1], posArr[p0 + 2]);
      _vb.set(posArr[p1], posArr[p1 + 1], posArr[p1 + 2]);
      _vc.set(posArr[p2], posArr[p2 + 1], posArr[p2 + 2]);
    } else {
      _va.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0));
      _vb.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1));
      _vc.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2));
    }

    stats.trianglesTested++;
    const t = intersectTriangleLocal(
      ox, oy, oz,
      dx, dy, dz,
      _va, _vb, _vc,
      doubleSided ? THREE.DoubleSide : material.side,
    );
    if (t < near || t > localBestDist) continue;
    if (t < localBestDist || (t === localBestDist && (localBestTri === -1 || tri < localBestTri))) {
      localBestDist = t;
      localBestTri = tri;
      localBestMatIdx = matIdx;
    }
  }

  if (localBestTri === -1) return null;

  _hitPoint.copy(ray.ray.origin).addScaledVector(ray.ray.direction, localBestDist);
  const hit = {
    distance: localBestDist,
    point: _hitPoint.clone(),
    object: mesh,
    face: {
      materialIndex: localBestMatIdx,
    },
    faceIndex: localBestTri,
  };
  if (instanceId !== undefined) hit.instanceId = instanceId;
  return hit;
}

function raycastMeshBvh(ray, mesh, state, bestDistance, doubleSided = false, instanceId = undefined, isPartial = false) {
  const pos = mesh.geometry.attributes.position;
  const posArr = (!pos.isInterleavedBufferAttribute && pos.itemSize === 3 && pos.array) ? pos.array : null;
  const mat = mesh.material;
  const isArrayMat = Array.isArray(mat);

  const ox = _localOrigin.x, oy = _localOrigin.y, oz = _localOrigin.z;
  const dx = _localDir.x, dy = _localDir.y, dz = _localDir.z;
  const near = ray.near;
  const far = Math.min(ray.far, bestDistance);

  const {
    triVerts,
    triMatIdx,
    triOrigOrder,
    nodeMin,
    nodeMax,
    nodeLeft,
    nodeRight,
  } = state;

  let localBestDist = far;
  let localBestTri = -1;
  let localBestMatIdx = 0;

  _bvhNodeStack.length = 0;
  _bvhNodeStack.push(0);
  while (_bvhNodeStack.length > 0) {
    const nodeIdx = _bvhNodeStack.pop();
    const nBase = nodeIdx * 3;
    if (
      !segmentIntersectsAabb(
        ox, oy, oz,
        dx, dy, dz,
        near, localBestDist,
        nodeMin[nBase], nodeMin[nBase + 1], nodeMin[nBase + 2],
        nodeMax[nBase], nodeMax[nBase + 1], nodeMax[nBase + 2],
      )
    ) {
      continue;
    }

    const rightVal = nodeRight[nodeIdx];
    if (rightVal < 0) {
      // Leaf node
      const start = nodeLeft[nodeIdx];
      const end = start - rightVal;
      for (let i = start; i < end; i++) {
        const tri = triOrigOrder[i];
        const matIdx = triMatIdx[tri];
        const material = isArrayMat ? mat[matIdx] : mat;
        if (!isOpaqueMaterial(material)) continue;

        const vBase = tri * 3;
        const i0 = triVerts[vBase];
        const i1 = triVerts[vBase + 1];
        const i2 = triVerts[vBase + 2];

        if (posArr) {
          const p0 = i0 * 3, p1 = i1 * 3, p2 = i2 * 3;
          _va.set(posArr[p0], posArr[p0 + 1], posArr[p0 + 2]);
          _vb.set(posArr[p1], posArr[p1 + 1], posArr[p1 + 2]);
          _vc.set(posArr[p2], posArr[p2 + 1], posArr[p2 + 2]);
        } else {
          _va.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0));
          _vb.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1));
          _vc.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2));
        }

        stats.trianglesTested++;
        const t = intersectTriangleLocal(
          ox, oy, oz,
          dx, dy, dz,
          _va, _vb, _vc,
          doubleSided ? THREE.DoubleSide : material.side,
        );
        if (t < near || t > localBestDist) continue;
        if (t < localBestDist || (t === localBestDist && (localBestTri === -1 || tri < localBestTri))) {
          localBestDist = t;
          localBestTri = tri;
          localBestMatIdx = matIdx;
        }
      }
    } else {
      _bvhNodeStack.push(rightVal);
      _bvhNodeStack.push(nodeLeft[nodeIdx]);
    }
  }

  if (localBestTri === -1) return null;

  _hitPoint.copy(ray.ray.origin).addScaledVector(ray.ray.direction, localBestDist);
  if (!isPartial) {
    stats.bvhHits++;
    if (instanceId !== undefined) stats.instancedHits++;
  }
  const hit = {
    distance: localBestDist,
    point: _hitPoint.clone(),
    object: mesh,
    face: {
      materialIndex: localBestMatIdx,
    },
    faceIndex: localBestTri,
  };
  if (instanceId !== undefined) hit.instanceId = instanceId;
  return hit;
}

function collectInstancedCandidates(index, ox, oy, oz, dx, dy, dz, near, far) {
  _instCandidates.length = 0;
  const { instMin, instMax, instValid, grid } = index;

  if (!grid) {
    for (let id = 0; id < index.count; id++) {
      if (!instValid[id]) continue;
      const b = id * 3;
      const tNear = segmentIntersectsAabbNear(
        ox, oy, oz,
        dx, dy, dz,
        near, far,
        instMin[b], instMin[b + 1], instMin[b + 2],
        instMax[b], instMax[b + 1], instMax[b + 2],
      );
      if (tNear !== Infinity) {
        _instCandidates.push({ id, tNear });
      }
    }
    return;
  }

  // Advance deduplication stamp
  grid.stamp = (grid.stamp + 1) >>> 0;
  if (grid.stamp === 0) {
    grid.visitedStamp.fill(0);
    grid.stamp = 1;
  }
  const stamp = grid.stamp;
  const visited = grid.visitedStamp;

  // Test oversized instances directly
  const oversized = grid.oversizedIds;
  for (let i = 0; i < oversized.length; i++) {
    const id = oversized[i];
    visited[id] = stamp;
    const b = id * 3;
    const tNear = segmentIntersectsAabbNear(
      ox, oy, oz,
      dx, dy, dz,
      near, far,
      instMin[b], instMin[b + 1], instMin[b + 2],
      instMax[b], instMax[b + 1], instMax[b + 2],
    );
    if (tNear !== Infinity) {
      _instCandidates.push({ id, tNear });
    }
  }

  // Compute segment clipped to batch AABB so we only traverse intersecting cells
  const eps = 1e-4;
  const bMinX = index.batchMinX - eps, bMaxX = index.batchMaxX + eps;
  const bMinY = index.batchMinY - eps, bMaxY = index.batchMaxY + eps;
  const bMinZ = index.batchMinZ - eps, bMaxZ = index.batchMaxZ + eps;

  let tMin = near;
  let tMax = far;
  if (Math.abs(dx) < 1e-12) {
    if (ox < bMinX || ox > bMaxX) return;
  } else {
    const inv = 1 / dx;
    let t1 = (bMinX - ox) * inv;
    let t2 = (bMaxX - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return;
  }
  if (Math.abs(dy) < 1e-12) {
    if (oy < bMinY || oy > bMaxY) return;
  } else {
    const inv = 1 / dy;
    let t1 = (bMinY - oy) * inv;
    let t2 = (bMaxY - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return;
  }
  if (Math.abs(dz) < 1e-12) {
    if (oz < bMinZ || oz > bMaxZ) return;
  } else {
    const inv = 1 / dz;
    let t1 = (bMinZ - oz) * inv;
    let t2 = (bMaxZ - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return;
  }

  const { nx, ny, nz, cells, cellMin, cellMax, invSpanX, invSpanY, invSpanZ } = grid;
  const p0x = ox + dx * tMin, p0y = oy + dy * tMin, p0z = oz + dz * tMin;
  const p1x = ox + dx * tMax, p1y = oy + dy * tMax, p1z = oz + dz * tMax;

  const segMinX = p0x < p1x ? p0x : p1x;
  const segMaxX = p0x > p1x ? p0x : p1x;
  const segMinY = p0y < p1y ? p0y : p1y;
  const segMaxY = p0y > p1y ? p0y : p1y;
  const segMinZ = p0z < p1z ? p0z : p1z;
  const segMaxZ = p0z > p1z ? p0z : p1z;

  const ix0 = Math.max(0, Math.min(nx - 1, Math.floor((segMinX - index.batchMinX - eps) * invSpanX)));
  const ix1 = Math.max(0, Math.min(nx - 1, Math.floor((segMaxX - index.batchMinX + eps) * invSpanX)));
  const iy0 = Math.max(0, Math.min(ny - 1, Math.floor((segMinY - index.batchMinY - eps) * invSpanY)));
  const iy1 = Math.max(0, Math.min(ny - 1, Math.floor((segMaxY - index.batchMinY + eps) * invSpanY)));
  const iz0 = Math.max(0, Math.min(nz - 1, Math.floor((segMinZ - index.batchMinZ - eps) * invSpanZ)));
  const iz1 = Math.max(0, Math.min(nz - 1, Math.floor((segMaxZ - index.batchMinZ + eps) * invSpanZ)));

  for (let iz = iz0; iz <= iz1; iz++) {
    const zOff = iz * ny * nx;
    for (let iy = iy0; iy <= iy1; iy++) {
      const yOff = zOff + iy * nx;
      for (let ix = ix0; ix <= ix1; ix++) {
        const ci = yOff + ix;
        const bucket = cells[ci];
        if (!bucket) continue;
        const cb = ci * 3;
        if (
          !segmentIntersectsAabb(
            ox, oy, oz,
            dx, dy, dz,
            near, far,
            cellMin[cb], cellMin[cb + 1], cellMin[cb + 2],
            cellMax[cb], cellMax[cb + 1], cellMax[cb + 2],
          )
        ) {
          continue;
        }
        for (let k = 0; k < bucket.length; k++) {
          const id = bucket[k];
          if (visited[id] === stamp) continue;
          visited[id] = stamp;
          const b = id * 3;
          const tNear = segmentIntersectsAabbNear(
            ox, oy, oz,
            dx, dy, dz,
            near, far,
            instMin[b], instMin[b + 1], instMin[b + 2],
            instMax[b], instMax[b + 1], instMax[b + 2],
          );
          if (tNear !== Infinity) {
            _instCandidates.push({ id, tNear });
          }
        }
      }
    }
  }
}

function raycastInstancedMeshFast(
  ray,
  mesh,
  bestDistance,
  doubleSided,
  buildBudget,
  frameBuildBudgetMs,
) {
  stats.instancedQueries++;
  if (mesh.count <= 0) return null;

  const det = mesh.matrixWorld.determinant();
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-12) {
    return fallbackRaycastMesh(ray, mesh, doubleSided, 'singularMatrix');
  }

  const geometry = mesh.geometry;
  const isArrayMat = Array.isArray(mesh.material);
  // Obtain geometry state without advancing BVH build yet (defer build until coarse culling passes)
  const state = getOrBuildMeshBvh(geometry, 0, isArrayMat, 0);
  if (state.triCount === 0) return null;
  if (state.rootBox.isEmpty()) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (geometry.boundingBox) state.rootBox.copy(geometry.boundingBox);
  }

  const instIndex = getOrBuildInstancedIndex(mesh, state.rootBox, state.sig);

  // Transform finite ray into batch-local space (unnormalized dir => t === world distance)
  _batchInvMatrix.copy(mesh.matrixWorld).invert();
  _batchOrigin.copy(ray.ray.origin).applyMatrix4(_batchInvMatrix);
  const be = _batchInvMatrix.elements;
  const rdx = ray.ray.direction.x, rdy = ray.ray.direction.y, rdz = ray.ray.direction.z;
  _batchDir.set(
    be[0] * rdx + be[4] * rdy + be[8] * rdz,
    be[1] * rdx + be[5] * rdy + be[9] * rdz,
    be[2] * rdx + be[6] * rdy + be[10] * rdz,
  );

  let bestInstHit = null;
  let localBestDist = bestDistance;

  // If any instance has a singular matrix, fall back precisely to match Three.js
  if (instIndex.singularIds.length > 0) {
    return fallbackRaycastMesh(ray, mesh, doubleSided, 'singularMatrix');
  }

  if (instIndex.validCount > 0) {
    const batchTNear = segmentIntersectsAabbNear(
      _batchOrigin.x, _batchOrigin.y, _batchOrigin.z,
      _batchDir.x, _batchDir.y, _batchDir.z,
      ray.near, localBestDist,
      instIndex.batchMinX, instIndex.batchMinY, instIndex.batchMinZ,
      instIndex.batchMaxX, instIndex.batchMaxY, instIndex.batchMaxZ,
    );
    if (batchTNear === Infinity) {
      return bestInstHit;
    }

    collectInstancedCandidates(
      instIndex,
      _batchOrigin.x, _batchOrigin.y, _batchOrigin.z,
      _batchDir.x, _batchDir.y, _batchDir.z,
      ray.near, localBestDist,
    );
    if (_instCandidates.length === 0) {
      return bestInstHit;
    }

    stats.instancedCandidates += _instCandidates.length;
    stats.slabPassed++;

    // Sort candidates front-to-back by entry distance (tie-break by instanceId)
    if (_instCandidates.length > 1) {
      _instCandidates.sort((a, b) => (a.tNear - b.tNear) || (a.id - b.id));
    }

    // Mark shared geometry hot and advance BVH within shared per-frame soft budget
    state.hotHits++;
    state.lastTouchedFrame = frameState.id;
    const nearestT = _instCandidates[0].tNear;
    if (nearestT < state.nearestDistance) state.nearestDistance = nearestT;

    if (!state.ready && buildBudget > 0) {
      const remainingMs = Math.max(0, frameBuildBudgetMs - frameState.buildMs);
      if (remainingMs > 0) {
        advanceBvhBuild(state, buildBudget, remainingMs);
      }
      if (!state.ready && state.initReady && state.nodeCount < 31 && state.triCount > 2048) {
        // Ensure at least 4 levels of coarse spatial splits (~1.5ms) so large meshes
        // never fall back to testing 36k+ triangles per ray across 16 camera rays.
        advanceBvhBuild(state, state.triCount * 5, 1.5);
      }
    }

    const instArr = mesh.instanceMatrix.array;
    const bx = _batchOrigin.x, by = _batchOrigin.y, bz = _batchOrigin.z;
    const bdx = _batchDir.x, bdy = _batchDir.y, bdz = _batchDir.z;

    for (let i = 0; i < _instCandidates.length; i++) {
      const cand = _instCandidates[i];
      if (cand.tNear > localBestDist + DEFAULT_SLAB_EPS) {
        break;
      }
      stats.instancedAabbPassed++;

      const id = cand.id;
      _instMatrix.fromArray(instArr, id * 16);
      _instInvMatrix.copy(_instMatrix).invert();

      // Compose inv(M_inst) * (inv(M_world) * ray) === inv(M_world * M_inst) * ray
      _localOrigin.set(bx, by, bz).applyMatrix4(_instInvMatrix);
      const ie = _instInvMatrix.elements;
      _localDir.set(
        ie[0] * bdx + ie[4] * bdy + ie[8] * bdz,
        ie[1] * bdx + ie[5] * bdy + ie[9] * bdz,
        ie[2] * bdx + ie[6] * bdy + ie[10] * bdz,
      );

      let hit = null;
      if (state.ready) {
        hit = raycastMeshBvh(ray, mesh, state, localBestDist, doubleSided, id);
      } else if (!state.initReady) {
        advanceBvhInit(state, Infinity, Infinity, nowMs());
        const tStart = nowMs();
        hit = raycastMeshTrianglesDirect(ray, mesh, state, localBestDist, doubleSided, id);
        recordFallback('bvhNotReady', mesh, nowMs() - tStart, 1);
      } else {
        // BVH not ready: traverse partial BVH if split, else direct triangles for this coarse-culled instance
        const tStart = nowMs();
        hit = state.nodeCount > 1
          ? raycastMeshBvh(ray, mesh, state, localBestDist, doubleSided, id, true)
          : raycastMeshTrianglesDirect(ray, mesh, state, localBestDist, doubleSided, id);
        recordFallback('bvhNotReady', mesh, nowMs() - tStart, 1);
      }

      if (
        hit &&
        hit.distance >= ray.near &&
        (
          bestInstHit === null
            ? hit.distance <= localBestDist
            : (hit.distance < localBestDist || (hit.distance === localBestDist && id < bestInstHit.instanceId))
        )
      ) {
        localBestDist = hit.distance;
        bestInstHit = hit;
      }
    }
    _instCandidates.length = 0;
  }

  return bestInstHit;
}

// Only opt in with an immutable camera-occluder snapshot. A new list is
// required after a rebase, spatial edit or transform change. General camera
// queries keep their live transforms and the existing exact fallback paths.
function snapshotRayBounds(list) {
  let bounds = staticRayBounds.get(list);
  if (bounds) return bounds;
  bounds = new Float64Array(list.length * 6);
  const worldBox = new THREE.Box3();
  for (let i = 0; i < list.length; i++) {
    const mesh = list[i], offset = i * 6;
    const box = mesh?.geometry?.boundingBox;
    // A geometry box does not include instance transforms or custom vertices.
    if (!box || box.isEmpty() || mesh.isInstancedMesh || !canUseFastIndex(mesh)) {
      bounds[offset] = NaN;
      continue;
    }
    worldBox.copy(box).applyMatrix4(mesh.matrixWorld);
    worldBox.min.toArray(bounds, offset);
    worldBox.max.toArray(bounds, offset + 3);
  }
  staticRayBounds.set(list, bounds);
  return bounds;
}

/**
 * Accelerated replacement for:
 *   ray.intersectObjects(meshes, false).find(hit => opaque)
 *
 * Preserves layers, world distance ordering (tie-break by original order),
 * transparent-material pass-through, groups/drawRange, material.side,
 * InstancedMesh spatial grid + shared geometry BVH with instanceId preservation,
 * shared per-frame BVH build soft budget, and 3-bucket fallback telemetry.
 */
export function findFirstOpaqueHit(ray, meshes, options = {}) {
  ensureFrameWindow();
  stats.rayQueries++;
  const list = meshes || [];
  const bounds = options.staticSnapshot ? snapshotRayBounds(list) : null;
  const { origin, direction } = ray.ray;
  const buildBudget = options.buildBudget ?? DEFAULT_BUILD_BUDGET;
  const frameBuildBudgetMs = options.frameBuildBudgetMs ?? DEFAULT_FRAME_BUILD_BUDGET_MS;
  const doubleSided = Boolean(options.doubleSided);

  let bestHit = null;
  let bestDistance = ray.far;

  for (let i = 0; i < list.length; i++) {
    // Existence-only callers do not need global nearest-hit ordering.
    if (bestHit && options.anyHit) return bestHit;
    const offset = i * 6;
    if (bounds && !Number.isNaN(bounds[offset]) && segmentIntersectsAabbNear(
      origin.x, origin.y, origin.z, direction.x, direction.y, direction.z,
      ray.near, bestDistance, bounds[offset], bounds[offset + 1], bounds[offset + 2],
      bounds[offset + 3], bounds[offset + 4], bounds[offset + 5],
    ) === Infinity) continue;
    const mesh = list[i];
    if (!mesh) continue;
    if (!mesh.layers.test(ray.layers)) continue;
    if (!hasOpaqueMaterial(mesh)) continue;
    stats.candidateMeshes++;

    if (mesh.isInstancedMesh) {
      if (!canUseInstancedFastIndex(mesh)) {
        const hit = fallbackRaycastMesh(ray, mesh, doubleSided, 'unsupportedType');
        if (hit && hit.distance >= ray.near && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
          bestDistance = hit.distance;
          bestHit = hit;
        }
        continue;
      }
      const hit = raycastInstancedMeshFast(
        ray,
        mesh,
        bestDistance,
        doubleSided,
        buildBudget,
        frameBuildBudgetMs,
      );
      if (hit && hit.distance >= ray.near && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
        bestDistance = hit.distance;
        bestHit = hit;
      }
      continue;
    }

    if (!canUseFastIndex(mesh)) {
      const hit = fallbackRaycastMesh(ray, mesh, doubleSided, 'unsupportedType');
      if (hit && hit.distance >= ray.near && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
        bestDistance = hit.distance;
        bestHit = hit;
      }
      continue;
    }

    const det = mesh.matrixWorld.determinant();
    if (!Number.isFinite(det) || Math.abs(det) <= 1e-12) {
      const hit = fallbackRaycastMesh(ray, mesh, doubleSided, 'singularMatrix');
      if (hit && hit.distance >= ray.near && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
        bestDistance = hit.distance;
        bestHit = hit;
      }
      continue;
    }

    // Transform finite segment to mesh local space (unnormalized direction so t === world distance)
    _invMatrix.copy(mesh.matrixWorld).invert();
    _localOrigin.copy(ray.ray.origin).applyMatrix4(_invMatrix);
    const e = _invMatrix.elements;
    const rdx = ray.ray.direction.x, rdy = ray.ray.direction.y, rdz = ray.ray.direction.z;
    _localDir.set(
      e[0] * rdx + e[4] * rdy + e[8] * rdz,
      e[1] * rdx + e[5] * rdy + e[9] * rdz,
      e[2] * rdx + e[6] * rdy + e[10] * rdz,
    );

    const geometry = mesh.geometry;
    let coarseTNear = ray.near;
    if (geometry.boundingBox) {
      const b = geometry.boundingBox;
      coarseTNear = segmentIntersectsAabbNear(
        _localOrigin.x, _localOrigin.y, _localOrigin.z,
        _localDir.x, _localDir.y, _localDir.z,
        ray.near, bestDistance,
        b.min.x, b.min.y, b.min.z,
        b.max.x, b.max.y, b.max.z,
      );
      if (coarseTNear === Infinity) {
        continue;
      }
    }

    const isArrayMat = Array.isArray(mesh.material);
    const state = getOrBuildMeshBvh(geometry, 0, isArrayMat, 0);
    if (state.triCount === 0) continue;

    const rb = state.rootBox;
    const rootTNear = rb.isEmpty()
      ? ray.near
      : segmentIntersectsAabbNear(
          _localOrigin.x, _localOrigin.y, _localOrigin.z,
          _localDir.x, _localDir.y, _localDir.z,
          ray.near, bestDistance,
          rb.min.x, rb.min.y, rb.min.z,
          rb.max.x, rb.max.y, rb.max.z,
        );
    if (rootTNear === Infinity) {
      continue;
    }
    stats.slabPassed++;

    state.hotHits++;
    state.lastTouchedFrame = frameState.id;
    const effectiveTNear = Math.max(coarseTNear, rootTNear);
    if (effectiveTNear < state.nearestDistance) state.nearestDistance = effectiveTNear;

    if (!state.ready && buildBudget > 0) {
      const remainingMs = Math.max(0, frameBuildBudgetMs - frameState.buildMs);
      if (remainingMs > 0) {
        advanceBvhBuild(state, buildBudget, remainingMs);
      }
      if (!state.ready && state.initReady && state.nodeCount < 31 && state.triCount > 2048) {
        // Ensure at least 4 levels of coarse spatial splits (~1.5ms) so large meshes
        // never fall back to testing 36k+ triangles per ray across 16 camera rays.
        advanceBvhBuild(state, state.triCount * 5, 1.5);
      }
    }

    if (!state.ready) {
      const hit = !state.initReady
        ? fallbackRaycastMesh(ray, mesh, doubleSided, 'bvhNotReady')
        : (() => {
            const tStart = nowMs();
            const h = state.nodeCount > 1
              ? raycastMeshBvh(ray, mesh, state, bestDistance, doubleSided, undefined, true)
              : raycastMeshTrianglesDirect(ray, mesh, state, bestDistance, doubleSided);
            recordFallback('bvhNotReady', mesh, nowMs() - tStart, 1);
            return h;
          })();
      if (hit && hit.distance >= ray.near && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
        bestDistance = hit.distance;
        bestHit = hit;
      }
      continue;
    }

    const hit = raycastMeshBvh(ray, mesh, state, bestDistance, doubleSided);
    if (hit && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
      bestDistance = hit.distance;
      bestHit = hit;
    }
  }

  return bestHit;
}
