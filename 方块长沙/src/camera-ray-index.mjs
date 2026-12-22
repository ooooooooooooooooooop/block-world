import * as THREE from 'three';

const DEFAULT_LEAF_SIZE = 32;
const DEFAULT_SLAB_EPS = 1e-6;
const DEFAULT_TRI_EPS = 1e-7;
const DEFAULT_BUILD_BUDGET = 4096;

let bvhCache = new WeakMap();

const stats = {
  rayQueries: 0,
  candidateMeshes: 0,
  slabPassed: 0,
  trianglesTested: 0,
  bvhBuilds: 0,
  bvhBuildSteps: 0,
  bvhHits: 0,
  fallbackCasts: 0,
};

// Reusable scratch objects (single-threaded JS)
const _invMatrix = new THREE.Matrix4();
const _localOrigin = new THREE.Vector3();
const _localDir = new THREE.Vector3();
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

export function getCameraRayIndexStats() {
  return { ...stats };
}

export function clearCameraRayIndexCache() {
  bvhCache = new WeakMap();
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
  stats.bvhHits = 0;
  stats.fallbackCasts = 0;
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

export function canUseFastIndex(mesh) {
  if (!mesh || !mesh.isMesh) return false;
  if (mesh.isInstancedMesh || mesh.isSkinnedMesh) return false;
  if (mesh.raycast !== THREE.Mesh.prototype.raycast) return false;
  if (mesh.getVertexPosition !== THREE.Mesh.prototype.getVertexPosition) return false;
  const geometry = mesh.geometry;
  if (!geometry || !geometry.attributes?.position) return false;
  if (geometry.morphAttributes && Object.keys(geometry.morphAttributes).length > 0) {
    return false;
  }
  return true;
}

function collectTriangleRanges(geometry, isArrayMat) {
  const pos = geometry.attributes.position;
  const idx = geometry.index;
  const totalVerts = idx ? idx.count : pos.count;
  const drawStart = Math.max(0, geometry.drawRange?.start ?? 0);
  const drawCount = geometry.drawRange?.count ?? Infinity;
  const drawEnd = Math.min(totalVerts, drawStart + drawCount);
  if (drawEnd <= drawStart + 2) return [];

  if (isArrayMat) {
    const groups = geometry.groups;
    if (!groups || groups.length === 0) return [];
    const ranges = [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const start = Math.max(drawStart, g.start);
      const end = Math.min(drawEnd, g.start + g.count);
      const matIdx = g.materialIndex ?? 0;
      for (let v = start; v + 2 < end; v += 3) {
        ranges.push({ vStart: v, materialIndex: matIdx });
      }
    }
    return ranges;
  }

  const count = Math.floor((drawEnd - drawStart) / 3);
  const ranges = new Array(count);
  for (let i = 0; i < count; i++) {
    ranges[i] = { vStart: drawStart + i * 3, materialIndex: 0 };
  }
  return ranges;
}

function createBvhState(geometry, isArrayMat) {
  const pos = geometry.attributes.position;
  const idx = geometry.index;
  const ranges = collectTriangleRanges(geometry, isArrayMat);
  const triCount = ranges.length;
  const sig = getGeometrySignature(geometry, isArrayMat);

  const triVerts = new Int32Array(triCount * 3);
  const triMatIdx = new Int32Array(triCount);
  const triOrigOrder = new Int32Array(triCount);
  const triMin = new Float64Array(triCount * 3);
  const triMax = new Float64Array(triCount * 3);
  const triCentroid = new Float64Array(triCount * 3);

  for (let t = 0; t < triCount; t++) {
    const { vStart, materialIndex } = ranges[t];
    const i0 = idx ? idx.getX(vStart) : vStart;
    const i1 = idx ? idx.getX(vStart + 1) : vStart + 1;
    const i2 = idx ? idx.getX(vStart + 2) : vStart + 2;
    const vBase = t * 3;
    triVerts[vBase] = i0;
    triVerts[vBase + 1] = i1;
    triVerts[vBase + 2] = i2;
    triMatIdx[t] = materialIndex;
    triOrigOrder[t] = t;

    const x0 = pos.getX(i0), y0 = pos.getY(i0), z0 = pos.getZ(i0);
    const x1 = pos.getX(i1), y1 = pos.getY(i1), z1 = pos.getZ(i1);
    const x2 = pos.getX(i2), y2 = pos.getY(i2), z2 = pos.getZ(i2);

    const minX = Math.min(x0, x1, x2);
    const minY = Math.min(y0, y1, y2);
    const minZ = Math.min(z0, z1, z2);
    const maxX = Math.max(x0, x1, x2);
    const maxY = Math.max(y0, y1, y2);
    const maxZ = Math.max(z0, z1, z2);

    triMin[vBase] = minX;
    triMin[vBase + 1] = minY;
    triMin[vBase + 2] = minZ;
    triMax[vBase] = maxX;
    triMax[vBase + 1] = maxY;
    triMax[vBase + 2] = maxZ;

    triCentroid[vBase] = (minX + maxX) * 0.5;
    triCentroid[vBase + 1] = (minY + maxY) * 0.5;
    triCentroid[vBase + 2] = (minZ + maxZ) * 0.5;
  }

  // Max nodes for a binary tree with N leaves is 2N - 1
  const maxNodes = Math.max(1, triCount * 2);
  const nodeMin = new Float64Array(maxNodes * 3);
  const nodeMax = new Float64Array(maxNodes * 3);
  const nodeLeft = new Int32Array(maxNodes); // child index or tri start for leaf
  const nodeRight = new Int32Array(maxNodes); // child index or -triCount for leaf
  nodeLeft.fill(-1);
  nodeRight.fill(0);

  const rootBox = new THREE.Box3();
  if (triCount > 0) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let t = 0; t < triCount; t++) {
      const b = t * 3;
      if (triMin[b] < minX) minX = triMin[b];
      if (triMin[b + 1] < minY) minY = triMin[b + 1];
      if (triMin[b + 2] < minZ) minZ = triMin[b + 2];
      if (triMax[b] > maxX) maxX = triMax[b];
      if (triMax[b + 1] > maxY) maxY = triMax[b + 1];
      if (triMax[b + 2] > maxZ) maxZ = triMax[b + 2];
    }
    rootBox.min.set(minX, minY, minZ);
    rootBox.max.set(maxX, maxY, maxZ);
  }

  return {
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
    ready: triCount === 0,
    rootBox,
  };
}

function advanceBvhBuild(state, budget = DEFAULT_BUILD_BUDGET) {
  if (state.ready) return true;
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

  let work = 0;
  while (stack.length > 0 && work < budget) {
    const { nodeIdx, start, end } = stack.pop();
    const count = end - start;
    work += Math.max(1, count);
    stats.bvhBuildSteps++;

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
    let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

    for (let i = start; i < end; i++) {
      const b = triOrigOrder[i] * 3;
      if (triMin[b] < minX) minX = triMin[b];
      if (triMin[b + 1] < minY) minY = triMin[b + 1];
      if (triMin[b + 2] < minZ) minZ = triMin[b + 2];
      if (triMax[b] > maxX) maxX = triMax[b];
      if (triMax[b + 1] > maxY) maxY = triMax[b + 1];
      if (triMax[b + 2] > maxZ) maxZ = triMax[b + 2];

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

    // Sort slice along longest centroid axis for clean median split
    const slice = triOrigOrder.subarray(start, end);
    slice.sort((a, b) => triCentroid[a * 3 + axis] - triCentroid[b * 3 + axis]);

    const mid = start + (count >> 1);
    const leftIdx = state.nodeCount++;
    const rightIdx = state.nodeCount++;
    nodeLeft[nodeIdx] = leftIdx;
    nodeRight[nodeIdx] = rightIdx;

    stack.push({ nodeIdx: rightIdx, start: mid, end });
    stack.push({ nodeIdx: leftIdx, start, end: mid });
  }

  if (stack.length === 0) {
    state.ready = true;
    stats.bvhBuilds++;
  }
  return state.ready;
}

export function getOrBuildMeshBvh(geometry, budget = DEFAULT_BUILD_BUDGET, isArrayMat = false) {
  let state = bvhCache.get(geometry);
  if (!state || !isSignatureValid(state.sig, geometry, isArrayMat)) {
    state = createBvhState(geometry, isArrayMat);
    bvhCache.set(geometry, state);
  }
  if (!state.ready && budget > 0) {
    advanceBvhBuild(state, budget);
  }
  return state;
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
  const bMinX = minX - eps, bMaxX = maxX + eps;
  const bMinY = minY - eps, bMaxY = maxY + eps;
  const bMinZ = minZ - eps, bMaxZ = maxZ + eps;

  let tMin = near - eps;
  let tMax = far + eps;

  if (Math.abs(dx) < 1e-12) {
    if (ox < bMinX || ox > bMaxX) return false;
  } else {
    const inv = 1 / dx;
    let t1 = (bMinX - ox) * inv;
    let t2 = (bMaxX - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }

  if (Math.abs(dy) < 1e-12) {
    if (oy < bMinY || oy > bMaxY) return false;
  } else {
    const inv = 1 / dy;
    let t1 = (bMinY - oy) * inv;
    let t2 = (bMaxY - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-12) {
    if (oz < bMinZ || oz > bMaxZ) return false;
  } else {
    const inv = 1 / dz;
    let t1 = (bMinZ - oz) * inv;
    let t2 = (bMaxZ - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }

  return tMax >= near - eps && tMin <= far + eps;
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

function fallbackRaycastMesh(ray, mesh, doubleSided = false) {
  stats.fallbackCasts++;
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
  return best;
}

function raycastMeshBvh(ray, mesh, state, bestDistance, doubleSided = false) {
  const pos = mesh.geometry.attributes.position;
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

  const nodeStack = [0];
  while (nodeStack.length > 0) {
    const nodeIdx = nodeStack.pop();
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

        _va.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0));
        _vb.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1));
        _vc.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2));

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
      nodeStack.push(rightVal);
      nodeStack.push(nodeLeft[nodeIdx]);
    }
  }

  if (localBestTri === -1) return null;

  _hitPoint.copy(ray.ray.origin).addScaledVector(ray.ray.direction, localBestDist);
  stats.bvhHits++;
  return {
    distance: localBestDist,
    point: _hitPoint.clone(),
    object: mesh,
    face: {
      materialIndex: localBestMatIdx,
    },
    faceIndex: localBestTri,
  };
}

/**
 * Accelerated replacement for:
 *   ray.intersectObjects(meshes, false).find(hit => opaque)
 *
 * Preserves layers, world distance ordering (tie-break by original order),
 * transparent-material pass-through, groups/drawRange, material.side,
 * and falls back cleanly for dynamic/unsupported meshes or incomplete BVHs.
 */
export function findFirstOpaqueHit(ray, meshes, options = {}) {
  stats.rayQueries++;
  const list = meshes || [];
  const buildBudget = options.buildBudget ?? DEFAULT_BUILD_BUDGET;
  const doubleSided = Boolean(options.doubleSided);

  let bestHit = null;
  let bestDistance = ray.far;

  for (let i = 0; i < list.length; i++) {
    const mesh = list[i];
    if (!mesh) continue;
    if (!mesh.layers.test(ray.layers)) continue;
    if (!hasOpaqueMaterial(mesh)) continue;
    stats.candidateMeshes++;

    if (!canUseFastIndex(mesh)) {
      const hit = fallbackRaycastMesh(ray, mesh, doubleSided);
      if (hit && hit.distance >= ray.near && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
        bestDistance = hit.distance;
        bestHit = hit;
      }
      continue;
    }

    const det = mesh.matrixWorld.determinant();
    if (!Number.isFinite(det) || Math.abs(det) <= 1e-12) {
      const hit = fallbackRaycastMesh(ray, mesh, doubleSided);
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
    if (geometry.boundingBox) {
      const b = geometry.boundingBox;
      if (
        !segmentIntersectsAabb(
          _localOrigin.x, _localOrigin.y, _localOrigin.z,
          _localDir.x, _localDir.y, _localDir.z,
          ray.near, bestDistance,
          b.min.x, b.min.y, b.min.z,
          b.max.x, b.max.y, b.max.z,
        )
      ) {
        continue;
      }
    }

    const isArrayMat = Array.isArray(mesh.material);
    const state = getOrBuildMeshBvh(geometry, buildBudget, isArrayMat);
    if (!state.ready) {
      const hit = fallbackRaycastMesh(ray, mesh, doubleSided);
      if (hit && hit.distance >= ray.near && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
        bestDistance = hit.distance;
        bestHit = hit;
      }
      continue;
    }

    if (state.triCount === 0) continue;

    const rb = state.rootBox;
    if (
      !segmentIntersectsAabb(
        _localOrigin.x, _localOrigin.y, _localOrigin.z,
        _localDir.x, _localDir.y, _localDir.z,
        ray.near, bestDistance,
        rb.min.x, rb.min.y, rb.min.z,
        rb.max.x, rb.max.y, rb.max.z,
      )
    ) {
      continue;
    }
    stats.slabPassed++;

    const hit = raycastMeshBvh(ray, mesh, state, bestDistance, doubleSided);
    if (hit && (bestHit === null ? hit.distance <= bestDistance : hit.distance < bestDistance)) {
      bestDistance = hit.distance;
      bestHit = hit;
    }
  }

  return bestHit;
}
