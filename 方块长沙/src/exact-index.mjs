import * as THREE from 'three';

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
    const srcId = srcIndexArr ? srcIndexArr[d] : d;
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
  if (newBytes >= originalBytes) return g;

  const out = new THREE.BufferGeometry();
  for (let a = 0; a < attrInfos.length; a++) {
    const { name, attr, arr, itemBytes, bytes } = attrInfos[a];
    const Ctor = arr.constructor;
    const dstArr = new Ctor(uniqueCount * attr.itemSize);
    const dstBytes = new Uint8Array(dstArr.buffer, dstArr.byteOffset, dstArr.byteLength);
    for (let u = 0; u < uniqueCount; u++) {
      const srcOff = uniqueSrcIds[u] * itemBytes;
      const dstOff = u * itemBytes;
      dstBytes.set(bytes.subarray(srcOff, srcOff + itemBytes), dstOff);
    }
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

  function packVertex(attributes, index) {
    let sOff = 0;
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const src = attributes[s.name];
      const arr = src?.isBufferAttribute ? src.array : src;
      const srcOff = index * s.itemBytes;
      const srcBytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      scratch.set(srcBytes.subarray(srcOff, srcOff + s.itemBytes), sOff);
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
      const h = hashBytes(FNV_OFFSET, scratch, 0, totalItemBytes);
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
          s.bytes.set(scratch.subarray(sOff, sOff + s.itemBytes), uid * s.itemBytes);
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
