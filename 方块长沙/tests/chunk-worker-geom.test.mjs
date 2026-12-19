import assert from 'node:assert/strict';
import test from 'node:test';
import { MessageChannel } from 'node:worker_threads';

import {
  buildChunkGeometryPayload,
  compactRawGeometryBuffers,
} from '../src/chunk-geometry-kernel.mjs';
import { decodeChunkPayload } from '../src/chunk-worker.mjs';
import { createChunkPipeline } from '../src/chunk-pipeline.mjs';

function makeSampleChunk() {
  return {
    key: 'c_0_0',
    terrain: {
      resolution: 3,
      size: 10,
      heights: [
        0, 1, 0,
        1, 2, 1,
        0, 1, 0,
      ],
    },
    buildings: [
      {
        polygon: [[1, 1], [4, 1], [4, 4], [1, 4]],
        baseY: 0,
        height: 8,
      },
    ],
    roads: [
      {
        points: [[0, 5], [10, 5]],
        width: 2,
        curbWidth: 0.4,
        curbHeight: 0.15,
        y: 0.05,
      },
    ],
    walkSurfaces: [
      {
        polygon: [[6, 6], [9, 6], [9, 9], [6, 9]],
        y: 0.02,
      },
    ],
  };
}

function assertTypedBytesEqual(actual, expected, label) {
  assert.equal(actual.constructor, expected.constructor, `${label}: constructor mismatch`);
  assert.equal(actual.byteLength, expected.byteLength, `${label}: byteLength mismatch`);
  const a = new Uint8Array(actual.buffer, actual.byteOffset, actual.byteLength);
  const b = new Uint8Array(expected.buffer, expected.byteOffset, expected.byteLength);
  for (let i = 0; i < a.length; i++) {
    assert.equal(a[i], b[i], `${label}: byte diff at ${i} (${a[i]} !== ${b[i]})`);
  }
}

test('buildChunkGeometryPayload produces byte-identical outputs across decoded and raw inputs', () => {
  const raw = makeSampleChunk();
  const decoded = decodeChunkPayload(raw, { key: 'c_0_0', worldGen: 0, requestGen: 1 });
  assert.equal(decoded.ok, true);

  const fromDecoded = buildChunkGeometryPayload(decoded);
  const fromRaw = buildChunkGeometryPayload(raw);

  assertTypedBytesEqual(fromDecoded.positions, fromRaw.positions, 'positions');
  assertTypedBytesEqual(fromDecoded.normals, fromRaw.normals, 'normals');
  assertTypedBytesEqual(fromDecoded.uvs, fromRaw.uvs, 'uvs');
  assertTypedBytesEqual(fromDecoded.indices, fromRaw.indices, 'indices');
  assert.deepEqual(fromDecoded.segments, fromRaw.segments);
  assert.ok(fromDecoded.segments.some(s => s.kind === 'terrain'));
  assert.ok(fromDecoded.segments.some(s => s.kind === 'buildings'));
  assert.ok(fromDecoded.segments.some(s => s.kind === 'roads'));
  assert.ok(fromDecoded.segments.some(s => s.kind === 'walkSurface'));
  assert.ok(fromDecoded.vertexCount > 0);
  assert.ok(fromDecoded.indexCount > 0);
  assert.ok(fromDecoded.transferables.length > 0);
});

test('compactRawGeometryBuffers deduplicates identical raw bit patterns losslessly', () => {
  // Two identical quads (6 vertices duplicated across 2 triangles -> 4 unique vertices)
  const positions = new Float32Array([
    0, 0, 0,  1, 0, 0,  1, 0, 1,
    0, 0, 0,  1, 0, 1,  0, 0, 1,
  ]);
  const normals = new Float32Array([
    0, 1, 0,  0, 1, 0,  0, 1, 0,
    0, 1, 0,  0, 1, 0,  0, 1, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ]);

  const compacted = compactRawGeometryBuffers({ positions, normals, uvs });
  assert.equal(compacted.compacted, true);
  assert.equal(compacted.vertexCount, 4);
  assert.equal(compacted.indexCount, 6);
  assert.equal(compacted.indices.constructor, Uint16Array);
  assert.equal(compacted.positions.length, 12);
});

test('MessageChannel transfer detaches source ArrayBuffers (zero-copy)', async () => {
  const built = buildChunkGeometryPayload(makeSampleChunk());
  const { transferables, ...geometry } = built;
  const sourceLengthsBefore = transferables.map(ab => ab.byteLength);
  assert.ok(sourceLengthsBefore.every(len => len > 0));

  const { port1, port2 } = new MessageChannel();
  const received = new Promise(resolve => {
    port2.once('message', msg => resolve(msg));
  });

  port1.postMessage({ ok: true, geometry }, transferables);

  // Zero-copy transfer must detach every source ArrayBuffer.
  for (const ab of transferables) {
    assert.equal(ab.byteLength, 0, 'source ArrayBuffer must be detached after transfer');
  }

  const msg = await received;
  assert.equal(msg.ok, true);
  assert.equal(msg.geometry.positions.byteLength, sourceLengthsBefore[0]);
  port1.close();
  port2.close();
});

test('chunk-pipeline discards stale worldGen/requestGen replies and falls back on worker timeout', async () => {
  const raw = makeSampleChunk();
  const expectedGeom = buildChunkGeometryPayload(raw);

  // 1) Stale worldGen/requestGen reply must be ignored; valid reply publishes.
  let postedMsg;
  let publishedDecoded = null;
  const pipeline1 = createChunkPipeline({
    useSlicedPipeline: false,
    useWorker: true,
    buildGeometry: true,
    workerTimeoutMs: 200,
    createWorker: () => ({
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      terminate() {},
      postMessage(msg) {
        postedMsg = msg;
        const fakeSelf = this;
        setTimeout(() => {
          // Send stale worldGen
          fakeSelf.onmessage?.({
            data: { ok: true, key: msg.key, worldGen: msg.worldGen + 99, requestGen: msg.requestGen, parsed: raw, stats: {} },
          });
          // Send stale requestGen
          fakeSelf.onmessage?.({
            data: { ok: true, key: msg.key, worldGen: msg.worldGen, requestGen: msg.requestGen + 99, parsed: raw, stats: {} },
          });
          // Send real matching reply with geometry
          const decoded = decodeChunkPayload(raw, { key: msg.key, worldGen: msg.worldGen, requestGen: msg.requestGen });
          const { transferables: _t, ...geometry } = buildChunkGeometryPayload(decoded);
          decoded.geometry = geometry;
          fakeSelf.onmessage?.({ data: decoded });
        }, 5);
      },
    }),
    onStage: () => 'done',
    stageSteps: [({ decoded }) => { publishedDecoded = decoded; }],
  });

  await pipeline1.requestChunk('c_0_0', raw);
  assert.equal(postedMsg.includeGeometry, true);
  assert.ok(publishedDecoded?.geometry);
  assertTypedBytesEqual(publishedDecoded.geometry.positions, expectedGeom.positions, 'pipeline-worker positions');
  assertTypedBytesEqual(publishedDecoded.geometry.indices, expectedGeom.indices, 'pipeline-worker indices');
  await pipeline1.dispose();

  // 2) Worker timeout falls back to main thread and yields byte-identical geometry.
  let fallbackDecoded = null;
  const pipeline2 = createChunkPipeline({
    useSlicedPipeline: false,
    useWorker: true,
    buildGeometry: true,
    workerTimeoutMs: 25,
    createWorker: () => ({
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      terminate() {},
      postMessage() {
        // Intentionally never reply to trigger timeout fallback.
      },
    }),
    stageSteps: [({ decoded }) => { fallbackDecoded = decoded; }],
  });

  await pipeline2.requestChunk('c_0_0', raw);
  assert.equal(pipeline2.workerFallbacks, 1);
  assert.equal(pipeline2.degradedMainThreadDecodes, 1);
  assert.ok(fallbackDecoded?.geometry);
  assertTypedBytesEqual(fallbackDecoded.geometry.positions, expectedGeom.positions, 'pipeline-fallback positions');
  assertTypedBytesEqual(fallbackDecoded.geometry.indices, expectedGeom.indices, 'pipeline-fallback indices');
  await pipeline2.dispose();
});
