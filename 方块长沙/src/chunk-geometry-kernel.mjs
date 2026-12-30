const UINT16_MAX = 65535;
const MURMUR_SEED = 2166136261 | 0;

function fmix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function hashBytes(seed, bytes, offset, length) {
  let h = seed | 0;
  let i = offset;
  const end4 = offset + (length & ~3);
  while (i < end4) {
    let k = bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24);
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
    i += 4;
  }
  const rem = offset + length - i;
  if (rem > 0) {
    let k = 0;
    if (rem === 3) k ^= bytes[i + 2] << 16;
    if (rem >= 2) k ^= bytes[i + 1] << 8;
    k ^= bytes[i];
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
  }
  return h | 0;
}

function copyCompactedRawAttribute(info, uniqueSrcIds, uniqueCount) {
  const { arr, itemSize, itemBytes, bytes, u32, u32Len } = info;
  const Ctor = arr.constructor;
  const dstArr = new Ctor(uniqueCount * itemSize);
  if (u32) {
    const dstU32 = new Uint32Array(dstArr.buffer, dstArr.byteOffset, dstArr.byteLength >> 2);
    if (u32Len === 3) {
      for (let u = 0; u < uniqueCount; u++) {
        const s = uniqueSrcIds[u] * 3;
        const d = u * 3;
        dstU32[d] = u32[s];
        dstU32[d + 1] = u32[s + 1];
        dstU32[d + 2] = u32[s + 2];
      }
    } else if (u32Len === 2) {
      for (let u = 0; u < uniqueCount; u++) {
        const s = uniqueSrcIds[u] * 2;
        const d = u * 2;
        dstU32[d] = u32[s];
        dstU32[d + 1] = u32[s + 1];
      }
    } else if (u32Len === 1) {
      for (let u = 0; u < uniqueCount; u++) {
        dstU32[u] = u32[uniqueSrcIds[u]];
      }
    } else {
      for (let u = 0; u < uniqueCount; u++) {
        const s = uniqueSrcIds[u] * u32Len;
        const d = u * u32Len;
        for (let k = 0; k < u32Len; k++) dstU32[d + k] = u32[s + k];
      }
    }
  } else if ((arr.BYTES_PER_ELEMENT === 2 || arr.BYTES_PER_ELEMENT === 1) && itemSize === 1) {
    for (let u = 0; u < uniqueCount; u++) {
      dstArr[u] = arr[uniqueSrcIds[u]];
    }
  } else {
    const dstBytes = new Uint8Array(dstArr.buffer, dstArr.byteOffset, dstArr.byteLength);
    for (let u = 0; u < uniqueCount; u++) {
      const s = uniqueSrcIds[u] * itemBytes;
      const d = u * itemBytes;
      for (let k = 0; k < itemBytes; k++) dstBytes[d + k] = bytes[s + k];
    }
  }
  return dstArr;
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
  while (tableSize < drawCount * 2) tableSize <<= 1;
  const tableMask = tableSize - 1;
  const head = new Int32Array(tableSize);
  head.fill(-1);
  const next = new Int32Array(drawCount);

  const attrCount = attrInfos.length;
  const fast3 = attrCount === 3
    && attrInfos[0].u32 && attrInfos[0].u32Len === 3
    && attrInfos[1].u32 && attrInfos[1].u32Len === 3
    && attrInfos[2].u32 && attrInfos[2].u32Len === 2;

  if (fast3) {
    const aU32 = attrInfos[0].u32;
    const bU32 = attrInfos[1].u32;
    const cU32 = attrInfos[2].u32;
    for (let d = 0; d < drawCount; d++) {
      const srcId = indices ? indices[d] : d;
      const o3 = srcId * 3;
      const o2 = srcId * 2;
      const a0 = aU32[o3], a1 = aU32[o3 + 1], a2 = aU32[o3 + 2];
      const b0 = bU32[o3], b1 = bU32[o3 + 1], b2 = bU32[o3 + 2];
      const c0 = cU32[o2], c1 = cU32[o2 + 1];

      let h = MURMUR_SEED;
      let k = Math.imul(a0, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593); h ^= k; h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
      k = Math.imul(a1, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593); h ^= k; h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
      k = Math.imul(a2, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593); h ^= k; h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
      k = Math.imul(b0, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593); h ^= k; h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
      k = Math.imul(b1, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593); h ^= k; h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
      k = Math.imul(b2, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593); h ^= k; h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
      k = Math.imul(c0, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593); h ^= k; h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
      k = Math.imul(c1, 0xcc9e2d51); k = Math.imul((k << 15) | (k >>> 17), 0x1b873593); h ^= k; h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
      h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;

      const slot = (h >>> 0) & tableMask;
      let uid = head[slot];
      while (uid !== -1) {
        const prev = uniqueSrcIds[uid];
        if (prev === srcId) break;
        const p3 = prev * 3;
        const p2 = prev * 2;
        if (aU32[p3] === a0 && aU32[p3 + 1] === a1 && aU32[p3 + 2] === a2 &&
            bU32[p3] === b0 && bU32[p3 + 1] === b1 && bU32[p3 + 2] === b2 &&
            cU32[p2] === c0 && cU32[p2 + 1] === c1) {
          break;
        }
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
  } else {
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
      let h = MURMUR_SEED;
      for (let a = 0; a < attrCount; a++) {
        const info = attrInfos[a];
        if (info.u32) {
          const u32 = info.u32;
          const off = srcId * info.u32Len;
          const end = off + info.u32Len;
          for (let i = off; i < end; i++) {
            let k = Math.imul(u32[i], 0xcc9e2d51);
            k = (k << 15) | (k >>> 17);
            k = Math.imul(k, 0x1b873593);
            h ^= k;
            h = (h << 13) | (h >>> 19);
            h = (Math.imul(h, 5) + 0xe6546b64) | 0;
          }
        } else {
          h = hashBytes(h, info.bytes, srcId * info.itemBytes, info.itemBytes);
        }
      }

      const slot = fmix32(h) & tableMask;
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
    result[info.key] = copyCompactedRawAttribute(info, uniqueSrcIds, uniqueCount);
  }

  return result;
}

function estimateGeometryCounts(parsed, statsTerrain) {
  let vertexCap = 0;
  let indexCap = 0;

  if (statsTerrain?.positions instanceof Float32Array && statsTerrain?.indices) {
    const vc = Math.floor(statsTerrain.positions.length / 3);
    if (vc > 0 && statsTerrain.indices.length > 0) {
      vertexCap += vc;
      indexCap += statsTerrain.indices.length;
    }
  } else {
    const terrain = parsed.terrain;
    if (terrain && Number.isSafeInteger(Number(terrain.resolution)) && Number(terrain.resolution) >= 2 &&
        Number.isFinite(Number(terrain.size)) && Number(terrain.size) > 0 && Array.isArray(terrain.heights)) {
      const side = Number(terrain.resolution);
      const vc = side * side;
      vertexCap += vc;
      indexCap += (side - 1) * (side - 1) * 6;
    }
  }

  const buildings = parsed.buildings;
  if (Array.isArray(buildings)) {
    for (let b = 0; b < buildings.length; b++) {
      const poly = buildings[b]?.polygon ?? buildings[b]?.footprint;
      if (!Array.isArray(poly) || poly.length < 3) continue;
      const n = poly.length;
      vertexCap += n * 4 + 1 + (n - 2) * 2;
      indexCap += n * 6 + (n - 2) * 3;
    }
  }

  const roads = parsed.roads;
  if (Array.isArray(roads)) {
    for (let r = 0; r < roads.length; r++) {
      const road = roads[r];
      const pts = road?.points ?? road?.polyline ?? road?.centerline;
      if (!Array.isArray(pts) || pts.length < 2) continue;
      const segs = pts.length - 1;
      const hasCurb = Number.isFinite(road.curbWidth) && road.curbWidth > 0;
      vertexCap += segs * (hasCurb ? 12 : 4);
      indexCap += segs * (hasCurb ? 18 : 6);
    }
  }

  const walkSurfaces = parsed.walkSurfaces;
  if (Array.isArray(walkSurfaces)) {
    for (let w = 0; w < walkSurfaces.length; w++) {
      const poly = walkSurfaces[w]?.polygon;
      if (!Array.isArray(poly) || poly.length < 3) continue;
      const n = poly.length;
      vertexCap += 1 + (n - 2) * 2;
      indexCap += (n - 2) * 3;
    }
  }

  return { vertexCap, indexCap };
}

function createTypedGeometryAccumulator(vertexCap, indexCap) {
  const positions = new Float32Array(vertexCap * 3);
  const normals = new Float32Array(vertexCap * 3);
  const uvs = new Float32Array(vertexCap * 2);
  const indices = vertexCap <= UINT16_MAX ? new Uint16Array(indexCap) : new Uint32Array(indexCap);
  const segments = [];
  let vertexCount = 0;
  let indexCount = 0;

  function pushVertex(x, y, z, nx, ny, nz, u, v) {
    const id = vertexCount++;
    const o3 = id * 3;
    const o2 = id * 2;
    positions[o3] = x;
    positions[o3 + 1] = y;
    positions[o3 + 2] = z;
    normals[o3] = nx;
    normals[o3 + 1] = ny;
    normals[o3 + 2] = nz;
    uvs[o2] = u;
    uvs[o2 + 1] = v;
    return id;
  }

  function pushTri(a, b, c) {
    indices[indexCount++] = a;
    indices[indexCount++] = b;
    indices[indexCount++] = c;
  }

  function beginSegment(kind) {
    return { kind, vertexStart: vertexCount, indexStart: indexCount };
  }

  function endSegment(seg) {
    const segIndexCount = indexCount - seg.indexStart;
    const segVertexCount = vertexCount - seg.vertexStart;
    if (segIndexCount > 0) {
      segments.push({
        kind: seg.kind,
        vertexStart: seg.vertexStart,
        vertexCount: segVertexCount,
        indexStart: seg.indexStart,
        indexCount: segIndexCount,
      });
    }
  }

  function finalize() {
    const finalPositions = vertexCount === vertexCap ? positions : positions.slice(0, vertexCount * 3);
    const finalNormals = vertexCount === vertexCap ? normals : normals.slice(0, vertexCount * 3);
    const finalUvs = vertexCount === vertexCap ? uvs : uvs.slice(0, vertexCount * 2);
    let finalIndices;
    if (vertexCount <= UINT16_MAX && indices instanceof Uint32Array) {
      finalIndices = new Uint16Array(indexCount);
      for (let i = 0; i < indexCount; i++) finalIndices[i] = indices[i];
    } else {
      finalIndices = indexCount === indexCap ? indices : indices.slice(0, indexCount);
    }
    return { positions: finalPositions, normals: finalNormals, uvs: finalUvs, indices: finalIndices, vertexCount, indexCount };
  }

  return {
    positions,
    normals,
    uvs,
    indices,
    segments,
    pushVertex,
    pushTri,
    beginSegment,
    endSegment,
    finalize,
    advance(dv, di) {
      vertexCount += dv;
      indexCount += di;
    },
    getVertexCount() { return vertexCount; },
    getIndexCount() { return indexCount; },
  };
}

function appendTerrain(acc, terrain, statsTerrain) {
  let srcPositions;
  let srcIndices;
  let side = 0;

  if (statsTerrain?.positions instanceof Float32Array && statsTerrain?.indices) {
    srcPositions = statsTerrain.positions;
    srcIndices = statsTerrain.indices;
    side = Math.round(Math.sqrt(srcPositions.length / 3));
  } else if (terrain && Number.isSafeInteger(Number(terrain.resolution)) && Number(terrain.resolution) >= 2 &&
      Number.isFinite(Number(terrain.size)) && Number(terrain.size) > 0 && Array.isArray(terrain.heights)) {
    side = Number(terrain.resolution);
    const width = Number(terrain.size);
    const spacing = width / (side - 1);
    const heights = Array.isArray(terrain.heights[0]) ? terrain.heights.flat() : terrain.heights;
    const vertexCount = side * side;
    if (heights.length !== vertexCount) return;
    srcPositions = new Float32Array(vertexCount * 3);
    srcIndices = new Uint32Array((side - 1) * (side - 1) * 6);
    let offset = 0;
    for (let i = 0; i < vertexCount; i++) {
      const x = i % side;
      const z = Math.floor(i / side);
      srcPositions[i * 3] = x * spacing;
      srcPositions[i * 3 + 1] = Number(heights[i]);
      srcPositions[i * 3 + 2] = z * spacing;
      if (x < side - 1 && z < side - 1) {
        const lower = i + side;
        srcIndices[offset++] = i;
        srcIndices[offset++] = lower;
        srcIndices[offset++] = i + 1;
        srcIndices[offset++] = i + 1;
        srcIndices[offset++] = lower;
        srcIndices[offset++] = lower + 1;
      }
    }
  } else {
    return;
  }

  const vCount = srcPositions.length / 3;
  const iCount = srcIndices.length;
  if (vCount === 0 || iCount === 0) return;

  const seg = acc.beginSegment('terrain');
  const base = seg.vertexStart;
  const base3 = base * 3;
  const dstPos = acc.positions;
  const dstNorm = acc.normals;
  const dstUv = acc.uvs;
  const dstIdx = acc.indices;
  let iOff = seg.indexStart;

  dstPos.set(srcPositions, base3);

  for (let i = 0; i < iCount; i += 3) {
    const ia = srcIndices[i];
    const ib = srcIndices[i + 1];
    const ic = srcIndices[i + 2];
    const a = ia * 3;
    const b = ib * 3;
    const c = ic * 3;
    const abx = srcPositions[b] - srcPositions[a];
    const aby = srcPositions[b + 1] - srcPositions[a + 1];
    const abz = srcPositions[b + 2] - srcPositions[a + 2];
    const acx = srcPositions[c] - srcPositions[a];
    const acy = srcPositions[c + 1] - srcPositions[a + 1];
    const acz = srcPositions[c + 2] - srcPositions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const na = base3 + a;
    const nb = base3 + b;
    const nc = base3 + c;
    dstNorm[na] += nx; dstNorm[na + 1] += ny; dstNorm[na + 2] += nz;
    dstNorm[nb] += nx; dstNorm[nb + 1] += ny; dstNorm[nb + 2] += nz;
    dstNorm[nc] += nx; dstNorm[nc + 1] += ny; dstNorm[nc + 2] += nz;
    dstIdx[iOff++] = base + ia;
    dstIdx[iOff++] = base + ib;
    dstIdx[iOff++] = base + ic;
  }

  const invSide = side > 1 ? 1 / (side - 1) : 1;
  for (let i = 0; i < vCount; i++) {
    const o3 = base3 + i * 3;
    const o2 = (base + i) * 2;
    const nx = dstNorm[o3];
    const ny = dstNorm[o3 + 1];
    const nz = dstNorm[o3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len <= 1e-8) {
      dstNorm[o3] = 0;
      dstNorm[o3 + 1] = 1;
      dstNorm[o3 + 2] = 0;
    } else {
      dstNorm[o3] = nx / len;
      dstNorm[o3 + 1] = ny / len;
      dstNorm[o3 + 2] = nz / len;
    }
    dstUv[o2] = side > 1 ? (i % side) * invSide : 0;
    dstUv[o2 + 1] = side > 1 ? Math.floor(i / side) * invSide : 0;
  }

  acc.advance(vCount, iCount);
  acc.endSegment(seg);
}

function appendBuildings(acc, buildings) {
  if (!Array.isArray(buildings) || buildings.length === 0) return;
  const seg = acc.beginSegment('buildings');
  const pos = acc.positions;
  const norm = acc.normals;
  const uv = acc.uvs;
  const idx = acc.indices;
  let vOff = acc.getVertexCount();
  let iOff = acc.getIndexCount();

  for (let b = 0; b < buildings.length; b++) {
    const building = buildings[b];
    const poly = building?.polygon ?? building?.footprint;
    if (!Array.isArray(poly) || poly.length < 3) continue;
    const baseY = Number.isFinite(building.baseY) ? building.baseY : (Number.isFinite(building.groundY) ? building.groundY : 0);
    const height = Number.isFinite(building.height) ? Math.max(0, building.height) : 6;
    const topY = Number.isFinite(building.roofY) ? building.roofY : baseY + height;
    const vLen = (topY - baseY) * 0.25;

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
      const nx = dz / edgeLen;
      const nz = -dx / edgeLen;
      const uLen = edgeLen * 0.25;
      const v0 = vOff;
      const o3 = v0 * 3;
      const o2 = v0 * 2;
      pos[o3] = x0; pos[o3 + 1] = baseY; pos[o3 + 2] = z0;
      pos[o3 + 3] = x1; pos[o3 + 4] = baseY; pos[o3 + 5] = z1;
      pos[o3 + 6] = x1; pos[o3 + 7] = topY; pos[o3 + 8] = z1;
      pos[o3 + 9] = x0; pos[o3 + 10] = topY; pos[o3 + 11] = z0;
      norm[o3] = nx; norm[o3 + 2] = nz;
      norm[o3 + 3] = nx; norm[o3 + 5] = nz;
      norm[o3 + 6] = nx; norm[o3 + 8] = nz;
      norm[o3 + 9] = nx; norm[o3 + 11] = nz;
      uv[o2] = 0; uv[o2 + 1] = 0;
      uv[o2 + 2] = uLen; uv[o2 + 3] = 0;
      uv[o2 + 4] = uLen; uv[o2 + 5] = vLen;
      uv[o2 + 6] = 0; uv[o2 + 7] = vLen;
      idx[iOff++] = v0; idx[iOff++] = v0 + 1; idx[iOff++] = v0 + 2;
      idx[iOff++] = v0; idx[iOff++] = v0 + 2; idx[iOff++] = v0 + 3;
      vOff += 4;
    }

    // Roof cap (fan triangulation with planar UVs)
    const r0 = vOff++;
    const ro3 = r0 * 3;
    const ro2 = r0 * 2;
    const rx0 = poly[0][0], rz0 = poly[0][1];
    pos[ro3] = rx0; pos[ro3 + 1] = topY; pos[ro3 + 2] = rz0;
    norm[ro3 + 1] = 1;
    uv[ro2] = rx0 * 0.25; uv[ro2 + 1] = rz0 * 0.25;
    for (let i = 1; i < n - 1; i++) {
      const pa = poly[i];
      const pb = poly[i + 1];
      const va = vOff++;
      const vb = vOff++;
      const ao3 = va * 3, ao2 = va * 2;
      const bo3 = vb * 3, bo2 = vb * 2;
      pos[ao3] = pa[0]; pos[ao3 + 1] = topY; pos[ao3 + 2] = pa[1];
      norm[ao3 + 1] = 1;
      uv[ao2] = pa[0] * 0.25; uv[ao2 + 1] = pa[1] * 0.25;
      pos[bo3] = pb[0]; pos[bo3 + 1] = topY; pos[bo3 + 2] = pb[1];
      norm[bo3 + 1] = 1;
      uv[bo2] = pb[0] * 0.25; uv[bo2 + 1] = pb[1] * 0.25;
      idx[iOff++] = r0; idx[iOff++] = va; idx[iOff++] = vb;
    }
  }
  acc.advance(vOff - acc.getVertexCount(), iOff - acc.getIndexCount());
  acc.endSegment(seg);
}

function appendRoads(acc, roads) {
  if (!Array.isArray(roads) || roads.length === 0) return;
  const seg = acc.beginSegment('roads');
  const pos = acc.positions;
  const norm = acc.normals;
  const uv = acc.uvs;
  const idx = acc.indices;
  let vOff = acc.getVertexCount();
  let iOff = acc.getIndexCount();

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
      const l0 = vOff;
      let o3 = l0 * 3, o2 = l0 * 2;
      pos[o3] = a[0] + px * halfW; pos[o3 + 1] = y; pos[o3 + 2] = a[1] + pz * halfW;
      pos[o3 + 3] = a[0] - px * halfW; pos[o3 + 4] = y; pos[o3 + 5] = a[1] - pz * halfW;
      pos[o3 + 6] = b[0] - px * halfW; pos[o3 + 7] = y; pos[o3 + 8] = b[1] - pz * halfW;
      pos[o3 + 9] = b[0] + px * halfW; pos[o3 + 10] = y; pos[o3 + 11] = b[1] + pz * halfW;
      norm[o3 + 1] = 1; norm[o3 + 4] = 1; norm[o3 + 7] = 1; norm[o3 + 10] = 1;
      uv[o2] = 0; uv[o2 + 1] = u0; uv[o2 + 2] = 1; uv[o2 + 3] = u0;
      uv[o2 + 4] = 1; uv[o2 + 5] = u1; uv[o2 + 6] = 0; uv[o2 + 7] = u1;
      idx[iOff++] = l0; idx[iOff++] = l0 + 1; idx[iOff++] = l0 + 2;
      idx[iOff++] = l0; idx[iOff++] = l0 + 2; idx[iOff++] = l0 + 3;
      vOff += 4;

      // Optional left/right curb strips
      if (curbW > 0) {
        const cy = y + curbH;
        const outerW = halfW + curbW;
        const cl0 = vOff;
        o3 = cl0 * 3; o2 = cl0 * 2;
        pos[o3] = a[0] + px * outerW; pos[o3 + 1] = cy; pos[o3 + 2] = a[1] + pz * outerW;
        pos[o3 + 3] = a[0] + px * halfW; pos[o3 + 4] = cy; pos[o3 + 5] = a[1] + pz * halfW;
        pos[o3 + 6] = b[0] + px * halfW; pos[o3 + 7] = cy; pos[o3 + 8] = b[1] + pz * halfW;
        pos[o3 + 9] = b[0] + px * outerW; pos[o3 + 10] = cy; pos[o3 + 11] = b[1] + pz * outerW;
        norm[o3 + 1] = 1; norm[o3 + 4] = 1; norm[o3 + 7] = 1; norm[o3 + 10] = 1;
        uv[o2] = 0; uv[o2 + 1] = u0; uv[o2 + 2] = 1; uv[o2 + 3] = u0;
        uv[o2 + 4] = 1; uv[o2 + 5] = u1; uv[o2 + 6] = 0; uv[o2 + 7] = u1;
        idx[iOff++] = cl0; idx[iOff++] = cl0 + 1; idx[iOff++] = cl0 + 2;
        idx[iOff++] = cl0; idx[iOff++] = cl0 + 2; idx[iOff++] = cl0 + 3;
        vOff += 4;

        const cr0 = vOff;
        o3 = cr0 * 3; o2 = cr0 * 2;
        pos[o3] = a[0] - px * halfW; pos[o3 + 1] = cy; pos[o3 + 2] = a[1] - pz * halfW;
        pos[o3 + 3] = a[0] - px * outerW; pos[o3 + 4] = cy; pos[o3 + 5] = a[1] - pz * outerW;
        pos[o3 + 6] = b[0] - px * outerW; pos[o3 + 7] = cy; pos[o3 + 8] = b[1] - pz * outerW;
        pos[o3 + 9] = b[0] - px * halfW; pos[o3 + 10] = cy; pos[o3 + 11] = b[1] - pz * halfW;
        norm[o3 + 1] = 1; norm[o3 + 4] = 1; norm[o3 + 7] = 1; norm[o3 + 10] = 1;
        uv[o2] = 0; uv[o2 + 1] = u0; uv[o2 + 2] = 1; uv[o2 + 3] = u0;
        uv[o2 + 4] = 1; uv[o2 + 5] = u1; uv[o2 + 6] = 0; uv[o2 + 7] = u1;
        idx[iOff++] = cr0; idx[iOff++] = cr0 + 1; idx[iOff++] = cr0 + 2;
        idx[iOff++] = cr0; idx[iOff++] = cr0 + 2; idx[iOff++] = cr0 + 3;
        vOff += 4;
      }
    }
  }
  acc.advance(vOff - acc.getVertexCount(), iOff - acc.getIndexCount());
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

  const { vertexCap, indexCap } = estimateGeometryCounts(parsed, statsTerrain);
  const acc = createTypedGeometryAccumulator(vertexCap, indexCap);
  appendTerrain(acc, parsed.terrain, statsTerrain);
  appendBuildings(acc, parsed.buildings);
  appendRoads(acc, parsed.roads);
  appendWalkSurfaces(acc, parsed.walkSurfaces);

  const finalized = acc.finalize();
  let { positions, normals, uvs, indices } = finalized;
  const vertexCount = finalized.vertexCount;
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
