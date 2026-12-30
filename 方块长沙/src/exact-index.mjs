import * as THREE from 'three';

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

function copyCompactedAttribute(info, uniqueSrcIds, uniqueCount) {
  const { attr, arr, itemBytes, bytes, u32, u32Len } = info;
  const itemSize = attr.itemSize;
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
    } else if (u32Len === 4) {
      for (let u = 0; u < uniqueCount; u++) {
        const s = uniqueSrcIds[u] * 4;
        const d = u * 4;
        dstU32[d] = u32[s];
        dstU32[d + 1] = u32[s + 1];
        dstU32[d + 2] = u32[s + 2];
        dstU32[d + 3] = u32[s + 3];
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

function isDynamicUsage(usage) {
  return usage === THREE.DynamicDrawUsage || usage === THREE.StreamDrawUsage;
}

function canCompactGeometry(g) {
  if (!g || !g.isBufferGeometry) return false;
  if (g.userData?.__exactIndexed) return false;
  if (g.userData?.dependsOnVertexId || g.userData?.requiresNonIndexed) return false;
  if (g.morphAttributes) {
    for (const key in g.morphAttributes) {
      if (g.morphAttributes[key]?.length > 0) return false;
    }
  }
  const attrs = g.attributes;
  if (!attrs || !attrs.position || attrs.position.count === 0) return false;
  if (g.index && (g.index.isInterleavedBufferAttribute || isDynamicUsage(g.index.usage) || !ArrayBuffer.isView(g.index.array))) {
    return false;
  }
  for (const name in attrs) {
    const a = attrs[name];
    if (!a || a.isInterleavedBufferAttribute || !a.isBufferAttribute || !ArrayBuffer.isView(a.array)) {
      return false;
    }
    if (isDynamicUsage(a.usage)) return false;
  }
  return true;
}

/**
 * Lossless full-attribute raw-bit-pattern exact indexer.
 * Returns the original geometry `g` unchanged if bypassed or if indexing
 * yields no net byte savings. Never calls `dispose()` on `g`.
 *
 * @param {THREE.BufferGeometry} g
 * @returns {THREE.BufferGeometry}
 */
export function compactRenderGeometry(g) {
  if (!canCompactGeometry(g)) return g;

  const attrNames = Object.keys(g.attributes).sort();
  const attrInfos = [];
  let bytesPerVertex = 0;
  let originalBytes = g.index ? g.index.array.byteLength : 0;

  for (const name of attrNames) {
    const attr = g.attributes[name];
    const arr = attr.array;
    const itemBytes = attr.itemSize * arr.BYTES_PER_ELEMENT;
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const aligned4 = (bytes.byteOffset & 3) === 0 && (itemBytes & 3) === 0;
    const u32 = aligned4 ? new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2) : null;
    const u32Len = aligned4 ? (itemBytes >> 2) : 0;
    bytesPerVertex += itemBytes;
    originalBytes += arr.byteLength;
    attrInfos.push({ name, attr, arr, itemBytes, bytes, u32, u32Len });
  }

  const srcIndex = g.index;
  const drawCount = srcIndex ? srcIndex.count : g.attributes.position.count;
  if (drawCount === 0) return g;

  const srcIndexArr = srcIndex ? srcIndex.array : null;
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
      const srcId = srcIndexArr ? srcIndexArr[d] : d;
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
      const srcId = srcIndexArr ? srcIndexArr[d] : d;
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
  if (newBytes >= originalBytes) return g;

  const out = new THREE.BufferGeometry();
  for (let a = 0; a < attrInfos.length; a++) {
    const info = attrInfos[a];
    const { name, attr } = info;
    const dstArr = copyCompactedAttribute(info, uniqueSrcIds, uniqueCount);
    const dstAttr = new THREE.BufferAttribute(dstArr, attr.itemSize, attr.normalized);
    if (attr.gpuType !== undefined) dstAttr.gpuType = attr.gpuType;
    if (attr.usage !== undefined) dstAttr.usage = attr.usage;
    out.setAttribute(name, dstAttr);
  }

  const indexArr = indexBytesPerEl === 2 ? new Uint16Array(outIndices) : outIndices;
  const indexAttr = new THREE.BufferAttribute(indexArr, 1);
  if (srcIndex?.usage !== undefined) indexAttr.usage = srcIndex.usage;
  out.setIndex(indexAttr);

  if (g.groups?.length) {
    for (const grp of g.groups) {
      out.addGroup(grp.start, grp.count, grp.materialIndex);
    }
  }
  out.setDrawRange(g.drawRange.start, g.drawRange.count);
  if (g.boundingBox) out.boundingBox = g.boundingBox.clone();
  if (g.boundingSphere) out.boundingSphere = g.boundingSphere.clone();
  out.userData = { ...g.userData, __exactIndexed: true };

  return out;
}

function normalizeLayout(layout) {
  const entries = Array.isArray(layout)
    ? layout.map(spec => [spec.name, spec])
    : Object.entries(layout);
  let unifiedCap = 64;
  for (let i = 0; i < entries.length; i++) {
    const c = entries[i][1].initialVertices ?? 256;
    if (c > unifiedCap) unifiedCap = c;
  }
  return entries.map(([name, spec]) => {
    const ArrayType = spec.arrayType ?? spec.ArrayType ?? spec.type ?? Float32Array;
    const itemSize = spec.itemSize;
    const itemBytes = itemSize * ArrayType.BYTES_PER_ELEMENT;
    const data = new ArrayType(unifiedCap * itemSize);
    return {
      name,
      ArrayType,
      itemSize,
      itemBytes,
      normalized: Boolean(spec.normalized),
      gpuType: spec.gpuType,
      data,
      bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    };
  }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * Streaming exact-indexed batch writer for static geometry batching.
 *
 * @param {Record<string, {itemSize: number, arrayType?: TypedArrayConstructor, normalized?: boolean, gpuType?: number}> | Array<{name: string, itemSize: number, arrayType?: TypedArrayConstructor, normalized?: boolean, gpuType?: number}>} layout
 */
export function createIndexedBatchWriter(layout) {
  const specs = normalizeLayout(layout);
  let totalItemBytes = 0;
  for (let i = 0; i < specs.length; i++) totalItemBytes += specs[i].itemBytes;

  let capacity = specs.length ? Math.floor(specs[0].data.length / specs[0].itemSize) : 0;
  let uniqueCount = 0;
  const indices = [];
  const buckets = new Map();
  const scratch = new Uint8Array(totalItemBytes);

  function ensureCapacity() {
    if (uniqueCount < capacity) return;
    const nextCap = Math.max(64, capacity * 2);
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const next = new s.ArrayType(nextCap * s.itemSize);
      next.set(s.data);
      s.data = next;
      s.bytes = new Uint8Array(next.buffer, next.byteOffset, next.byteLength);
    }
    capacity = nextCap;
  }

  const srcBytesCache = new WeakMap();
  function getSrcBytes(arr) {
    let view = srcBytesCache.get(arr);
    if (!view) {
      view = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      srcBytesCache.set(arr, view);
    }
    return view;
  }

  function packVertex(attributes, index) {
    let sOff = 0;
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const src = attributes[s.name];
      const arr = src?.isBufferAttribute ? src.array : src;
      const srcOff = index * s.itemBytes;
      const srcBytes = getSrcBytes(arr);
      for (let b = 0; b < s.itemBytes; b++) {
        scratch[sOff + b] = srcBytes[srcOff + b];
      }
      sOff += s.itemBytes;
    }
  }

  function matches(uid) {
    let sOff = 0;
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const dstOff = uid * s.itemBytes;
      const bytes = s.bytes;
      for (let b = 0; b < s.itemBytes; b++) {
        if (bytes[dstOff + b] !== scratch[sOff + b]) return false;
      }
      sOff += s.itemBytes;
    }
    return true;
  }

  return {
    appendVertex(attributes, index = 0) {
      packVertex(attributes, index);
      const h = fmix32(hashBytes(MURMUR_SEED, scratch, 0, totalItemBytes));
      let uid = -1;
      const bucket = buckets.get(h);
      if (bucket !== undefined) {
        if (typeof bucket === 'number') {
          if (matches(bucket)) uid = bucket;
        } else {
          for (let k = 0; k < bucket.length; k++) {
            if (matches(bucket[k])) {
              uid = bucket[k];
              break;
            }
          }
        }
      }
      if (uid === -1) {
        ensureCapacity();
        uid = uniqueCount++;
        let sOff = 0;
        for (let i = 0; i < specs.length; i++) {
          const s = specs[i];
          const dstOff = uid * s.itemBytes;
          const bytes = s.bytes;
          for (let b = 0; b < s.itemBytes; b++) {
            bytes[dstOff + b] = scratch[sOff + b];
          }
          sOff += s.itemBytes;
        }
        if (bucket === undefined) buckets.set(h, uid);
        else if (typeof bucket === 'number') buckets.set(h, [bucket, uid]);
        else bucket.push(uid);
      }
      indices.push(uid);
      return uid;
    },

    finish() {
      const out = new THREE.BufferGeometry();
      for (let i = 0; i < specs.length; i++) {
        const s = specs[i];
        const trimmed = s.data.slice(0, uniqueCount * s.itemSize);
        const attr = new THREE.BufferAttribute(trimmed, s.itemSize, s.normalized);
        if (s.gpuType !== undefined) attr.gpuType = s.gpuType;
        out.setAttribute(s.name, attr);
      }
      const indexArr = uniqueCount <= UINT16_MAX ? new Uint16Array(indices) : new Uint32Array(indices);
      out.setIndex(new THREE.BufferAttribute(indexArr, 1));
      out.userData = { __exactIndexed: true };
      return out;
    },
  };
}
