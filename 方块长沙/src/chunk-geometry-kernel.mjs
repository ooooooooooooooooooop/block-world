const UINT16_MAX = 65535;
const FNV_OFFSET = 2166136261 >>> 0;
const FNV_PRIME = 16777619;

function hashBytes(seed, bytes, offset, length) {
  let h = seed >>> 0;
  const end = offset + length;
  for (let i = offset; i < end; i++) {
    h ^= bytes[i];
    h = Math.imul(h, FNV_PRIME) >>> 0;
  }
  return h;
}

function collectTransferables(buffers) {
  const seen = new Set();
  const transferables = [];
  for (const buf of buffers) {
    if (!buf) continue;
    const ab = buf instanceof ArrayBuffer ? buf : ArrayBuffer.isView(buf) ? buf.buffer : null;
    if (ab && ab.byteLength > 0 && !seen.has(ab)) {
      seen.add(ab);
      transferables.push(ab);
    }
  }
  return transferables;
}

/**
 * Pure TypedArray lossless raw-bit-pattern exact indexer.
 * Mirrors exact-index.mjs semantics without DOM / Three.js dependencies.
 */
export function compactRawGeometryBuffers({
  positions,
  normals = null,
  uvs = null,
  colors = null,
  indices = null,
} = {}) {
  if (!positions || !ArrayBuffer.isView(positions) || positions.length === 0) {
    return { positions, normals, uvs, colors, indices, compacted: false, vertexCount: 0, indexCount: 0 };
  }

  const attrSpecs = [
    { key: 'positions', arr: positions, itemSize: 3 },
    normals ? { key: 'normals', arr: normals, itemSize: 3 } : null,
    uvs ? { key: 'uvs', arr: uvs, itemSize: 2 } : null,
    colors ? { key: 'colors', arr: colors, itemSize: 3 } : null,
  ].filter(Boolean).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const vertexCount = Math.floor(positions.length / 3);
  const drawCount = indices ? indices.length : vertexCount;
  if (vertexCount === 0 || drawCount === 0) {
    return { positions, normals, uvs, colors, indices, compacted: false, vertexCount, indexCount: drawCount };
  }

  const attrInfos = [];
  let bytesPerVertex = 0;
  let originalBytes = indices ? indices.byteLength : 0;

  for (let a = 0; a < attrSpecs.length; a++) {
    const spec = attrSpecs[a];
    const arr = spec.arr;
    const itemBytes = spec.itemSize * arr.BYTES_PER_ELEMENT;
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const aligned4 = (bytes.byteOffset & 3) === 0 && (itemBytes & 3) === 0;
    const u32 = aligned4 ? new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2) : null;
    const u32Len = aligned4 ? (itemBytes >> 2) : 0;
    bytesPerVertex += itemBytes;
    originalBytes += arr.byteLength;
    attrInfos.push({ key: spec.key, arr, itemSize: spec.itemSize, itemBytes, bytes, u32, u32Len });
  }

  const outIndices = new Uint32Array(drawCount);
  const uniqueSrcIds = new Int32Array(drawCount);
  let uniqueCount = 0;

  let tableSize = 16;
  while (tableSize < drawCount) tableSize <<= 1;
  const tableMask = tableSize - 1;
  const head = new Int32Array(tableSize);
  head.fill(-1);
  const next = new Int32Array(drawCount);

  const attrCount = attrInfos.length;
  const matchesUnique = (srcId, uniqueId) => {
    const prevSrcId = uniqueSrcIds[uniqueId];
    if (prevSrcId === srcId) return true;
    for (let a = 0; a < attrCount; a++) {
      const info = attrInfos[a];
      if (info.u32) {
        const u32 = info.u32;
        const len = info.u32Len;
        const pOff = prevSrcId * len;
        const cOff = srcId * len;
        for (let b = 0; b < len; b++) {
          if (u32[pOff + b] !== u32[cOff + b]) return false;
        }
      } else {
        const bytes = info.bytes;
        const len = info.itemBytes;
        const pOff = prevSrcId * len;
        const cOff = srcId * len;
        for (let b = 0; b < len; b++) {
          if (bytes[pOff + b] !== bytes[cOff + b]) return false;
        }
      }
    }
    return true;
  };

  for (let d = 0; d < drawCount; d++) {
    const srcId = indices ? indices[d] : d;
    let h = FNV_OFFSET;
    for (let a = 0; a < attrCount; a++) {
      const info = attrInfos[a];
      if (info.u32) {
        const u32 = info.u32;
        const off = srcId * info.u32Len;
        const end = off + info.u32Len;
        for (let i = off; i < end; i++) {
          h ^= u32[i];
          h = Math.imul(h, FNV_PRIME) >>> 0;
        }
      } else {
        h = hashBytes(h, info.bytes, srcId * info.itemBytes, info.itemBytes);
      }
    }

    const slot = h & tableMask;
    let uid = head[slot];
    while (uid !== -1) {
      if (matchesUnique(srcId, uid)) break;
      uid = next[uid];
    }

    if (uid === -1) {
      uid = uniqueCount++;
      uniqueSrcIds[uid] = srcId;
      next[uid] = head[slot];
      head[slot] = uid;
    }

    outIndices[d] = uid;
  }

  const indexBytesPerEl = uniqueCount <= UINT16_MAX ? 2 : 4;
  const newBytes = uniqueCount * bytesPerVertex + drawCount * indexBytesPerEl;
  if (newBytes >= originalBytes) {
    return {
      positions,
      normals,
      uvs,
      colors,
      indices,
      compacted: false,
      vertexCount,
      indexCount: drawCount,
    };
  }

  const result = {
    positions: null,
    normals: null,
    uvs: null,
    colors: null,
    indices: indexBytesPerEl === 2 ? new Uint16Array(outIndices) : outIndices,
    compacted: true,
    vertexCount: uniqueCount,
    indexCount: drawCount,
  };

  for (let a = 0; a < attrCount; a++) {
    const info = attrInfos[a];
    const Ctor = info.arr.constructor;
    const dstArr = new Ctor(uniqueCount * info.itemSize);
    const dstBytes = new Uint8Array(dstArr.buffer, dstArr.byteOffset, dstArr.byteLength);
    for (let u = 0; u < uniqueCount; u++) {
      const srcOff = uniqueSrcIds[u] * info.itemBytes;
      const dstOff = u * info.itemBytes;
      dstBytes.set(info.bytes.subarray(srcOff, srcOff + info.itemBytes), dstOff);
    }
    result[info.key] = dstArr;
  }

  return result;
}

function createGeometryAccumulator() {
  const posList = [];
  const normList = [];
  const uvList = [];
  const idxList = [];
  const segments = [];

  function pushVertex(x, y, z, nx, ny, nz, u, v) {
    const id = posList.length / 3;
    posList.push(x, y, z);
    normList.push(nx, ny, nz);
    uvList.push(u, v);
    return id;
  }

  function pushTri(a, b, c) {
    idxList.push(a, b, c);
  }

  function beginSegment(kind) {
    return { kind, vertexStart: posList.length / 3, indexStart: idxList.length };
  }

  function endSegment(seg) {
    const indexCount = idxList.length - seg.indexStart;
    const vertexCount = posList.length / 3 - seg.vertexStart;
    if (indexCount > 0) {
      segments.push({
        kind: seg.kind,
        vertexStart: seg.vertexStart,
        vertexCount,
        indexStart: seg.indexStart,
        indexCount,
      });
    }
  }

  return { posList, normList, uvList, idxList, segments, pushVertex, pushTri, beginSegment, endSegment };
}

function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z);
  if (len <= 1e-8) return [0, 1, 0];
  return [x / len, y / len, z / len];
}

function appendTerrain(acc, terrain, statsTerrain) {
  let positions;
  let indices;
  let side = 0;

  if (statsTerrain?.positions instanceof Float32Array && statsTerrain?.indices) {
    positions = statsTerrain.positions;
    indices = statsTerrain.indices;
    side = Math.round(Math.sqrt(positions.length / 3));
  } else if (terrain && Number.isSafeInteger(Number(terrain.resolution)) && Number(terrain.resolution) >= 2 &&
      Number.isFinite(Number(terrain.size)) && Number(terrain.size) > 0 && Array.isArray(terrain.heights)) {
    side = Number(terrain.resolution);
    const width = Number(terrain.size);
    const spacing = width / (side - 1);
    const heights = Array.isArray(terrain.heights[0]) ? terrain.heights.flat() : terrain.heights;
    const vertexCount = side * side;
    if (heights.length !== vertexCount) return;
    positions = new Float32Array(vertexCount * 3);
    indices = new Uint32Array((side - 1) * (side - 1) * 6);
    let offset = 0;
    for (let i = 0; i < vertexCount; i++) {
      const x = i % side;
      const z = Math.floor(i / side);
      positions[i * 3] = x * spacing;
      positions[i * 3 + 1] = Number(heights[i]);
      positions[i * 3 + 2] = z * spacing;
      if (x < side - 1 && z < side - 1) {
        const lower = i + side;
        indices[offset++] = i;
        indices[offset++] = lower;
        indices[offset++] = i + 1;
        indices[offset++] = i + 1;
        indices[offset++] = lower;
        indices[offset++] = lower + 1;
      }
    }
  } else {
    return;
  }

  const vCount = positions.length / 3;
  if (vCount === 0 || indices.length === 0) return;

  const norms = new Float32Array(vCount * 3);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    norms[a] += nx; norms[a + 1] += ny; norms[a + 2] += nz;
    norms[b] += nx; norms[b + 1] += ny; norms[b + 2] += nz;
    norms[c] += nx; norms[c + 1] += ny; norms[c + 2] += nz;
  }

  const seg = acc.beginSegment('terrain');
  const base = seg.vertexStart;
  const invSide = side > 1 ? 1 / (side - 1) : 1;
  for (let i = 0; i < vCount; i++) {
    const [nx, ny, nz] = normalize3(norms[i * 3], norms[i * 3 + 1], norms[i * 3 + 2]);
    const u = side > 1 ? (i % side) * invSide : 0;
    const v = side > 1 ? Math.floor(i / side) * invSide : 0;
    acc.pushVertex(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], nx, ny, nz, u, v);
  }
  for (let i = 0; i < indices.length; i += 3) {
    acc.pushTri(base + indices[i], base + indices[i + 1], base + indices[i + 2]);
  }
  acc.endSegment(seg);
}

function appendBuildings(acc, buildings) {
  if (!Array.isArray(buildings) || buildings.length === 0) return;
  const seg = acc.beginSegment('buildings');
  for (let b = 0; b < buildings.length; b++) {
    const building = buildings[b];
    const poly = building?.polygon ?? building?.footprint;
    if (!Array.isArray(poly) || poly.length < 3) continue;
    const baseY = Number.isFinite(building.baseY) ? building.baseY : (Number.isFinite(building.groundY) ? building.groundY : 0);
    const height = Number.isFinite(building.height) ? Math.max(0, building.height) : 6;
    const topY = Number.isFinite(building.roofY) ? building.roofY : baseY + height;

    // Exterior wall quads
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const p0 = poly[i];
      const p1 = poly[(i + 1) % n];
      if (!Array.isArray(p0) || !Array.isArray(p1)) continue;
      const x0 = p0[0], z0 = p0[1];
      const x1 = p1[0], z1 = p1[1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const edgeLen = Math.hypot(dx, dz);
      if (edgeLen <= 1e-6) continue;
      const [nx, ny, nz] = normalize3(dz, 0, -dx);
      const uLen = edgeLen / 4;
      const vLen = (topY - baseY) / 4;
      const v0 = acc.pushVertex(x0, baseY, z0, nx, ny, nz, 0, 0);
      const v1 = acc.pushVertex(x1, baseY, z1, nx, ny, nz, uLen, 0);
      const v2 = acc.pushVertex(x1, topY, z1, nx, ny, nz, uLen, vLen);
      const v3 = acc.pushVertex(x0, topY, z0, nx, ny, nz, 0, vLen);
      acc.pushTri(v0, v1, v2);
      acc.pushTri(v0, v2, v3);
    }

    // Roof cap (fan triangulation with planar UVs)
    const r0 = acc.pushVertex(poly[0][0], topY, poly[0][1], 0, 1, 0, poly[0][0] * 0.25, poly[0][1] * 0.25);
    for (let i = 1; i < n - 1; i++) {
      const pa = poly[i];
      const pb = poly[i + 1];
      const va = acc.pushVertex(pa[0], topY, pa[1], 0, 1, 0, pa[0] * 0.25, pa[1] * 0.25);
      const vb = acc.pushVertex(pb[0], topY, pb[1], 0, 1, 0, pb[0] * 0.25, pb[1] * 0.25);
      acc.pushTri(r0, va, vb);
    }
  }
  acc.endSegment(seg);
}

function appendRoads(acc, roads) {
  if (!Array.isArray(roads) || roads.length === 0) return;
  const seg = acc.beginSegment('roads');
  for (let r = 0; r < roads.length; r++) {
    const road = roads[r];
    const pts = road?.points ?? road?.polyline ?? road?.centerline;
    if (!Array.isArray(pts) || pts.length < 2) continue;
    const halfW = (Number.isFinite(road.width) ? road.width : 4) * 0.5;
    const curbW = Number.isFinite(road.curbWidth) ? Math.max(0, road.curbWidth) : 0;
    const curbH = Number.isFinite(road.curbHeight) ? Math.max(0, road.curbHeight) : 0;
    const y = Number.isFinite(road.y) ? road.y : (Number.isFinite(road.elevation) ? road.elevation : 0.02);

    let dist = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len <= 1e-6) continue;
      const px = -dz / len;
      const pz = dx / len;
      const u0 = dist * 0.25;
      const u1 = (dist + len) * 0.25;
      dist += len;

      // Road deck ribbon
      const l0 = acc.pushVertex(a[0] + px * halfW, y, a[1] + pz * halfW, 0, 1, 0, 0, u0);
      const r0 = acc.pushVertex(a[0] - px * halfW, y, a[1] - pz * halfW, 0, 1, 0, 1, u0);
      const r1 = acc.pushVertex(b[0] - px * halfW, y, b[1] - pz * halfW, 0, 1, 0, 1, u1);
      const l1 = acc.pushVertex(b[0] + px * halfW, y, b[1] + pz * halfW, 0, 1, 0, 0, u1);
      acc.pushTri(l0, r0, r1);
      acc.pushTri(l0, r1, l1);

      // Optional left/right curb strips
      if (curbW > 0) {
        const cy = y + curbH;
        const outerW = halfW + curbW;
        const cl0 = acc.pushVertex(a[0] + px * outerW, cy, a[1] + pz * outerW, 0, 1, 0, 0, u0);
        const cl1 = acc.pushVertex(a[0] + px * halfW, cy, a[1] + pz * halfW, 0, 1, 0, 1, u0);
        const cl2 = acc.pushVertex(b[0] + px * halfW, cy, b[1] + pz * halfW, 0, 1, 0, 1, u1);
        const cl3 = acc.pushVertex(b[0] + px * outerW, cy, b[1] + pz * outerW, 0, 1, 0, 0, u1);
        acc.pushTri(cl0, cl1, cl2);
        acc.pushTri(cl0, cl2, cl3);

        const cr0 = acc.pushVertex(a[0] - px * halfW, cy, a[1] - pz * halfW, 0, 1, 0, 0, u0);
        const cr1 = acc.pushVertex(a[0] - px * outerW, cy, a[1] - pz * outerW, 0, 1, 0, 1, u0);
        const cr2 = acc.pushVertex(b[0] - px * outerW, cy, b[1] - pz * outerW, 0, 1, 0, 1, u1);
        const cr3 = acc.pushVertex(b[0] - px * halfW, cy, b[1] - pz * halfW, 0, 1, 0, 0, u1);
        acc.pushTri(cr0, cr1, cr2);
        acc.pushTri(cr0, cr2, cr3);
      }
    }
  }
  acc.endSegment(seg);
}

function appendWalkSurfaces(acc, walkSurfaces) {
  if (!Array.isArray(walkSurfaces) || walkSurfaces.length === 0) return;
  const seg = acc.beginSegment('walkSurface');
  for (let w = 0; w < walkSurfaces.length; w++) {
    const surface = walkSurfaces[w];
    const poly = surface?.polygon;
    if (Array.isArray(poly) && poly.length >= 3) {
      const y = Number.isFinite(surface.y) ? surface.y : (Number.isFinite(surface.elevation) ? surface.elevation : 0);
      const p0 = poly[0];
      const v0 = acc.pushVertex(p0[0], y, p0[1], 0, 1, 0, p0[0] * 0.25, p0[1] * 0.25);
      for (let i = 1; i < poly.length - 1; i++) {
        const pa = poly[i];
        const pb = poly[i + 1];
        const va = acc.pushVertex(pa[0], y, pa[1], 0, 1, 0, pa[0] * 0.25, pa[1] * 0.25);
        const vb = acc.pushVertex(pb[0], y, pb[1], 0, 1, 0, pb[0] * 0.25, pb[1] * 0.25);
        acc.pushTri(v0, va, vb);
      }
    }
  }
  acc.endSegment(seg);
}

/**
 * Pure chunk geometry builder usable identically in Web Worker and main thread.
 * Generates flat TypedArray buffers + segment descriptors + deduplicated transferables.
 */
export function buildChunkGeometryPayload(decodedChunk, options = {}) {
  const parsed = decodedChunk?.parsed ?? decodedChunk ?? {};
  const statsTerrain = decodedChunk?.stats?.terrain ?? null;
  const compact = options.compact !== false;

  const acc = createGeometryAccumulator();
  appendTerrain(acc, parsed.terrain, statsTerrain);
  appendBuildings(acc, parsed.buildings);
  appendRoads(acc, parsed.roads);
  appendWalkSurfaces(acc, parsed.walkSurfaces);

  const vertexCount = acc.posList.length / 3;
  let positions = new Float32Array(acc.posList);
  let normals = new Float32Array(acc.normList);
  let uvs = new Float32Array(acc.uvList);
  let indices = vertexCount <= UINT16_MAX
    ? new Uint16Array(acc.idxList)
    : new Uint32Array(acc.idxList);
  let compacted = false;

  if (compact && vertexCount > 0 && indices.length > 0) {
    const res = compactRawGeometryBuffers({ positions, normals, uvs, indices });
    positions = res.positions;
    normals = res.normals;
    uvs = res.uvs;
    indices = res.indices;
    compacted = res.compacted;
  }

  const transferables = collectTransferables([positions, normals, uvs, indices]);

  return {
    positions,
    normals,
    uvs,
    indices,
    segments: acc.segments,
    vertexCount: positions.length / 3,
    indexCount: indices.length,
    compacted,
    transferables,
  };
}
