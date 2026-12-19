import { buildChunkGeometryPayload } from './chunk-geometry-kernel.mjs';

const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

function* flattenHeights(heights, batchSize) {
  const values = [];
  let remaining = batchSize;
  for (let row = 0; row < heights.length; row++) {
    if (row in heights) {
      const value = heights[row];
      if (Array.isArray(value)) {
        for (let column = 0; column < value.length; column++) {
          if (column in value) values.push(value[column]);
          if (--remaining === 0) { remaining = batchSize; yield; }
        }
      } else {
        values.push(value);
      }
    }
    if (--remaining === 0) { remaining = batchSize; yield; }
  }
  return values;
}

function* prepareTerrain({ resolution, size, heights } = {}, batchSize) {
  const side = Number(resolution);
  const width = Number(size);
  const vertexCount = side * side;
  if (!Number.isSafeInteger(side) || side < 2 || !Number.isFinite(Math.fround(width)) || width <= 0 ||
      !Array.isArray(heights)) {
    throw new Error('Invalid terrain grid');
  }
  // Preserve one-level flattening and sparse-array behavior across batches.
  const values = Array.isArray(heights[0]) ? yield* flattenHeights(heights, batchSize) : heights;
  if (values.length !== vertexCount) throw new Error('Invalid terrain grid');
  const positions = new Float32Array(vertexCount * 3);
  const IndexArray = vertexCount <= 65536 ? Uint16Array : Uint32Array;
  const indices = new IndexArray((side - 1) ** 2 * 6);
  const spacing = width / (side - 1);
  let offset = 0;
  let remaining = batchSize;

  for (let i = 0; i < vertexCount; i++) {
    const x = i % side;
    const z = Math.floor(i / side);
    const value = values[i];
    const height = Number(value);
    if (value == null || !Number.isFinite(Math.fround(height))) throw new Error('Invalid terrain height');
    positions[i * 3] = x * spacing;
    positions[i * 3 + 1] = height;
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
    if (--remaining === 0) { remaining = batchSize; yield; }
  }
  return { positions, indices };
}

function* prepareBuildingBounds(buildings = [], batchSize) {
  if (!Array.isArray(buildings)) throw new Error('Invalid buildings collection');
  const bounds = new Float64Array(buildings.length * 4);
  let remaining = batchSize;
  for (const [i, building] of buildings.entries()) {
    if (!Array.isArray(building?.polygon) || building.polygon.length < 3 ||
        (building.height != null && !Number.isFinite(building.height))) {
      throw new Error(`Invalid building at index ${i}`);
    }
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    // A single large footprint must also be interruptible.
    for (const point of building.polygon) {
      if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
        throw new Error(`Invalid building footprint at index ${i}`);
      }
      minX = Math.min(minX, point[0]);
      minZ = Math.min(minZ, point[1]);
      maxX = Math.max(maxX, point[0]);
      maxZ = Math.max(maxZ, point[1]);
      if (--remaining === 0) { remaining = batchSize; yield; }
    }
    bounds.set([minX, minZ, maxX, maxZ], i * 4);
  }
  return bounds;
}

// Binary inputs already carry their byte length. For plain object inputs, count
// the same compact JSON without serializing a second copy of the entire chunk.
function* measureObjectBytes(root, batchSize) {
  const active = new Set();
  let remaining = batchSize;
  const nativeSize = () => encoder.encode(JSON.stringify(root)).byteLength;
  // Keep native behavior for objects with custom JSON serialization.
  if ('toJSON' in Object.prototype || 'toJSON' in Array.prototype) return nativeSize();

  function* sizeOf(value) {
    if (--remaining === 0) { remaining = batchSize; yield; }
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'bigint' || typeof value === 'function') return null;
      const json = JSON.stringify(value);
      return json === undefined ? undefined : encoder.encode(json).byteLength;
    }

    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if ((prototype !== (array ? Array.prototype : Object.prototype) && prototype !== null) ||
        Object.hasOwn(value, 'toJSON') || active.has(value)) return null;
    active.add(value);
    const keys = array ? undefined : Object.keys(value);
    const length = array ? value.length : keys.length;
    let bytes = 2;
    let count = 0;
    for (let i = 0; i < length; i++) {
      const key = array ? i : keys[i];
      const property = Object.getOwnPropertyDescriptor(value, key);
      if (property ? !Object.hasOwn(property, 'value') : key in value) return null;
      const size = yield* sizeOf(property?.value);
      if (size === null) return null;
      if (!array && size === undefined) continue;
      if (count++) bytes++;
      if (!array) bytes += encoder.encode(JSON.stringify(key)).byteLength + 1;
      bytes += size ?? 4; // An omitted array value is serialized as null.
    }
    active.delete(value);
    return bytes;
  }

  const size = yield* sizeOf(root);
  return size ?? nativeSize();
}

function* decodeSteps(raw, { key, worldGen, requestGen }, batchSize) {
  const identity = { key, worldGen, requestGen };
  try {
    const binary = raw instanceof ArrayBuffer || raw instanceof Uint8Array;
    const parsed = binary ? JSON.parse(decoder.decode(raw)) : raw;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Chunk payload must be an object');
    }
    if (parsed.key != null && key != null && parsed.key !== key) {
      throw new Error(`Chunk key mismatch: expected ${key}, received ${parsed.key}`);
    }
    yield;
    // Local X/Z and ungraded height. World grading still owns the final Y coordinates.
    const terrain = yield* prepareTerrain(parsed.terrain, batchSize);
    yield;
    const buildingBounds = yield* prepareBuildingBounds(parsed.buildings, batchSize);
    // Object callers have no source byte length, so size their JSON in batches.
    if (!binary) yield;
    const byteLength = binary ? raw.byteLength : yield* measureObjectBytes(parsed, batchSize);
    const stats = {
      vertexCount: terrain.positions.length / 3,
      buildingCount: buildingBounds.length / 4,
      terrain,
      buildingBounds,
    };
    return { ok: true, ...identity, parsed, byteLength, stats };
  } catch (error) {
    return { ok: false, ...identity, error: error.message };
  }
}

export function createChunkDecodeStepper(raw, meta = {}, { batchSize = 256 } = {}) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new RangeError('Invalid decode batch size');
  const steps = decodeSteps(raw, meta, batchSize);
  let result;
  return {
    // Each call advances one slice; undefined means there is work left.
    step() {
      result ??= steps.next().value;
      return result;
    },
  };
}

export function decodeChunkPayload(raw, meta) {
  const decoder = createChunkDecodeStepper(raw, meta);
  let result;
  while (!(result = decoder.step())) {}
  return result;
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = ({ data }) => {
    const type = data?.type;
    if (type === 'build-geometry') {
      try {
        const built = buildChunkGeometryPayload(data.payload, data.options);
        const { transferables, ...geometry } = built;
        self.postMessage({
          ok: true,
          type: 'build-geometry',
          key: data.key,
          worldGen: data.worldGen,
          requestGen: data.requestGen,
          geometry,
        }, transferables);
      } catch (error) {
        self.postMessage({
          ok: false,
          type: 'error',
          key: data?.key,
          worldGen: data?.worldGen,
          requestGen: data?.requestGen,
          message: error?.message ?? String(error),
        });
      }
      return;
    }
    if (type !== 'decode') return;
    try {
      const result = decodeChunkPayload(data.payload, data);
      const transfer = [];
      if (result.ok) {
        transfer.push(
          result.stats.terrain.positions.buffer,
          result.stats.terrain.indices.buffer,
          result.stats.buildingBounds.buffer,
        );
        if (data.includeGeometry) {
          const built = buildChunkGeometryPayload(result, data.geometryOptions);
          const { transferables, ...geometry } = built;
          result.geometry = geometry;
          for (const ab of transferables) {
            if (!transfer.includes(ab)) transfer.push(ab);
          }
        }
      }
      self.postMessage(result, transfer);
    } catch (error) {
      self.postMessage({
        ok: false,
        type: 'error',
        key: data?.key,
        worldGen: data?.worldGen,
        requestGen: data?.requestGen,
        message: error?.message ?? String(error),
      });
    }
  };
}
