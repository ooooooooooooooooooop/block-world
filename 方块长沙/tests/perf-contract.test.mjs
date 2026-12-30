import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import * as THREE from 'three';
import { createFrameBudgetScheduler } from '../src/frame-budget.mjs';
import { computePercentile, createFrameMetrics, createResourceRegistry } from '../src/frame-metrics.mjs';
import { createChunkDecodeStepper, decodeChunkPayload } from '../src/chunk-worker.mjs';
import { createChunkPipeline } from '../src/chunk-pipeline.mjs';
import { driveStartupFrames } from '../src/startup-scheduler.mjs';
import { createWorld } from '../src/world.mjs';
import { createRenderPages } from '../src/render-pages.mjs';
import { fixture as cityFixture, rendererFactory } from './helpers/city-route-world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';

const payload = key => ({
  key, terrain: { resolution: 2, size: 16, heights: [[0, 1], [2, 3]] },
  buildings: [{ id: 1, polygon: [[1, 2], [3, 2], [1, 4]], height: 5 }],
});

function virtualFrames(options = {}) {
  let time = 0;
  let raf = 0;
  const scheduler = createFrameBudgetScheduler({ ...options, now: () => time });
  return {
    scheduler,
    add: ms => { time += ms; },
    begin(lateness = 0) {
      time = Math.max(time, raf + lateness);
      const id = scheduler.beginFrame(raf);
      raf += 1000 / 60;
      return id;
    },
    drain(max = 30) {
      for (let i = 0; scheduler.pendingTasks && i < max; i++) {
        this.begin();
        scheduler.drainBudget();
      }
      assert.equal(scheduler.pendingTasks, 0, 'work must finish within the virtual frame limit');
    },
  };
}

function mockWorkers() {
  const instances = [];
  return {
    instances,
    createWorker() {
      const instance = {
        messages: [],
        postMessage(data, transfer) { this.messages.push(structuredClone(data, { transfer })); },
        reply(i) {
          const request = this.messages[i];
          this.onmessage?.({ data: decodeChunkPayload(request.payload, request) });
        },
        terminate() { this.terminated = true; },
      };
      instances.push(instance);
      return instance;
    },
  };
}

test('rAF queue time and 120-frame render tail reserve the subsequent stages', () => {
  const { scheduler, begin, add } = virtualFrames();
  for (let i = 0; i < 120; i++) {
    begin();
    scheduler.runStage('render', () => add(7));
  }
  begin(2);
  assert.ok(Math.abs(scheduler.reserveRenderMs() - 7) < 1e-9);
  scheduler.runStage('sim', () => add(2));
  scheduler.runStage('present', () => add(1));
  let ran = false;
  scheduler.enqueueTask({
    id: 'prefetch', kind: 'test', priority: 'prefetch', estimatedMs: 0.6,
    step() { ran = true; return 'done'; },
  });
  scheduler.drainBudget();
  assert.equal(ran, false);
  assert.ok(scheduler.metrics.snapshot().queuedMs.max >= 2);
  assert.equal(scheduler.metrics.snapshot().frameCount, 120);
});

test('simulation overflow preserves authoritative order and skips same-frame optional work', () => {
  const { scheduler, begin, add } = virtualFrames();
  const order = [];
  const record = name => () => { order.push(name); return 'done'; };
  scheduler.enqueueTask({ id: 'foot', kind: 'test', priority: 'underfoot', step: record('underfoot') });
  begin();
  scheduler.runStage('sim', () => { add(4); order.push('sim first'); });
  scheduler.runStage('sim', record('sim second'));
  scheduler.runStage('ui', record('optional ui'), { optional: true });
  scheduler.runStage('render', record('render'));
  assert.equal(scheduler.drainBudget(), 0);
  assert.equal(scheduler.optionalCancelled, true);
  assert.ok(scheduler.metrics.snapshot().overflowMs.sim.max >= 0.5);
  assert.deepEqual(order, ['sim first', 'sim second', 'render']);
  begin();
  scheduler.drainBudget();
  assert.equal(order.at(-1), 'underfoot');
});

test('scheduler admits each slice using its estimate and recent measured tail', () => {
  const { scheduler, begin, add } = virtualFrames();
  scheduler.enqueueTask({
    id: 1, kind: 'mesh', estimatedMs: 0.2, step() { add(0.8); return 'done'; },
  });
  begin();
  scheduler.drainBudget();
  let ran = false;
  scheduler.enqueueTask({ id: 2, kind: 'mesh', estimatedMs: 0.2, step() { ran = true; return 'done'; } });
  begin();
  scheduler.runStage('chunks', () => add(1.3));
  assert.equal(scheduler.drainBudget(), 0);
  assert.equal(ran, false);
  begin();
  scheduler.drainBudget();
  assert.equal(ran, true);
});

test('same-frame slice forecasts prevent repeating an unexpectedly expensive slice', () => {
  const { scheduler, begin, add } = virtualFrames();
  let slices = 0;
  scheduler.enqueueTask({
    id: 'heavy', kind: 'test', estimatedMs: 0.3,
    step() { add(1.1); return ++slices === 2 ? 'done' : 'continue'; },
  });
  begin();
  assert.equal(scheduler.drainBudget(), 1);
  begin();
  assert.equal(scheduler.drainBudget(), 1);
  assert.equal(slices, 2);
});

test('a 2.1 ms build tail still admits one critical slice on the next frame', () => {
  const { scheduler, begin, add } = virtualFrames({ maxSlicesPerDrain: 1, agingMs: 10 });
  const order = [];
  const enqueue = (id, priority, ms = 0, kind = 'chunk-build') => scheduler.enqueueTask({
    id, kind, priority, estimatedMs: 0.2,
    step() { add(ms); order.push(id); return 'done'; },
  });
  enqueue('cold', 'visible', 2.1);
  begin();
  assert.equal(scheduler.drainBudget(), 1);
  assert.equal(scheduler.metrics.recentP95('chunk-build'), 2.1);
  assert.ok(Math.abs(scheduler.metrics.snapshot().overflowMs.chunks.max - 0.1) < 1e-9);

  enqueue('explicit', 'explicit', 2.1);
  begin();
  assert.equal(scheduler.drainBudget(), 1);
  assert.deepEqual(order, ['cold', 'explicit']);

  enqueue('prefetch', 'prefetch', 0.2, 'chunk-fetch');
  enqueue('decoration', 'visible', 0.2, 'decoration');
  enqueue('underfoot', 'underfoot');
  enqueue('aged-visible', 'visible');
  begin();
  assert.equal(scheduler.degradation, 2);
  assert.equal(scheduler.drainBudget(), 1);
  assert.equal(order.at(-1), 'underfoot');
  assert.equal(scheduler.drainBudget(), 0, 'a second drain gets no extra admission override');
  begin();
  assert.equal(scheduler.drainBudget(), 1);
  assert.deepEqual(order, ['cold', 'explicit', 'underfoot', 'aged-visible']);
  assert.equal(scheduler.pendingTasks, 2, 'degradation still pauses prefetch and decoration');
});

test('age promotes queued work and recovery reopens prefetch before decoration', () => {
  const { scheduler, add } = virtualFrames({ agingMs: 30, maxSlicesPerDrain: 1 });
  const order = [];
  const enqueue = (id, priority, kind = 'test') => scheduler.enqueueTask({
    id, kind, priority, step: () => { order.push(id); return 'done'; },
  });
  enqueue('aged', 'prefetch');
  add(110);
  enqueue('explicit', 'explicit');
  scheduler.beginFrame(110);
  scheduler.drainBudget();
  assert.deepEqual(order, ['aged']);
  assert.equal(scheduler.metrics.snapshot().maxTaskAgeMs, 110);
  scheduler.drainBudget();
  enqueue('dispose', 'dispose');
  enqueue('foot', 'underfoot');
  scheduler.setMemoryPressure(true);
  scheduler.drainBudget();
  assert.equal(order.at(-1), 'dispose');
  scheduler.drainBudget();

  for (let i = 0; i < 2; i++) {
    scheduler.beginFrame(110 + i * 4);
    scheduler.runStage('sim', () => add(4));
  }
  scheduler.beginFrame(118);
  assert.equal(scheduler.degradation, 2);
  enqueue('prefetch', 'prefetch');
  enqueue('decoration', 'visible', 'decoration');
  assert.equal(scheduler.drainBudget(), 0);
  scheduler.beginFrame(118);
  scheduler.beginFrame(118);
  assert.equal(scheduler.degradation, 1);
  scheduler.drainBudget();
  assert.equal(order.at(-1), 'prefetch');
  scheduler.beginFrame(118);
  scheduler.beginFrame(118);
  assert.equal(scheduler.degradation, 0);
  scheduler.drainBudget();
  assert.equal(order.at(-1), 'decoration');
});

test('disabled frame budget independently preserves stage and queue execution', () => {
  const { scheduler, begin, add } = virtualFrames({ enabled: false });
  begin(20);
  scheduler.runStage('sim', () => add(50));
  let ran = false;
  scheduler.enqueueTask({ id: 'fallback', kind: 'test', estimatedMs: 50, step() { ran = true; return 'done'; } });
  scheduler.drainBudget();
  assert.equal(ran, true);
  assert.equal(scheduler.optionalCancelled, false);
});

test('frame metrics expire old intervals, stage times, long tasks and cross-chunk spikes', () => {
  const metrics = createFrameMetrics({ windowSize: 2 });
  assert.equal(computePercentile([9, 1, 4, 3], 50), 3);
  metrics.beginFrame(0);
  metrics.beginFrame(50);
  metrics.recordStage('chunks', 0.6);
  metrics.recordChunkSlice('mesh', 0.6);
  metrics.markCrossChunk();
  metrics.recordLongTask(49);
  metrics.recordLongTask(50);
  metrics.beginFrame(66);
  let report = metrics.snapshot();
  assert.equal(report.frameIntervalMs.p95, 50);
  assert.equal(report.crossChunkSpikes, 1);
  assert.equal(report.longTaskCount, 1);
  assert.equal(report.chunkSliceMs.p99, 0.6);
  assert.equal(report.chunkFrameTotalMs.p99, 0.6);
  metrics.beginFrame(82);
  report = metrics.snapshot();
  assert.equal(report.crossChunkSpikes + report.longTaskCount + report.chunkSliceMs.count, 0);
});

test('worker protocol and local decoder agree on object and transferred byte inputs', async t => {
  const script = `
    import { parentPort } from 'node:worker_threads';
    globalThis.self = { postMessage: (result, transfer) => parentPort.postMessage(result, transfer) };
    await import(${JSON.stringify(new URL('../src/chunk-worker.mjs', import.meta.url).href)});
    parentPort.on('message', data => self.onmessage({ data }));
  `;
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(script)}`), { type: 'module' });
  t.after(() => worker.terminate());
  const identity = { key: '0_0', worldGen: 1, requestGen: 3 };
  const input = payload(identity.key);
  const expected = decodeChunkPayload(input, identity);
  assert.equal(expected.ok, true);
  const bytes = new TextEncoder().encode(JSON.stringify(input));
  assert.deepEqual(decodeChunkPayload(bytes, identity), expected);
  assert.deepEqual([...expected.stats.terrain.indices], [0, 2, 1, 1, 2, 3]);
  assert.deepEqual([...expected.stats.buildingBounds], [1, 2, 3, 4]);
  for (const [data, transfer] of [[new Uint8Array([255]), []], [input, []], [bytes.buffer, [bytes.buffer]]]) {
    const result = once(worker, 'message');
    const local = decodeChunkPayload(data, identity);
    worker.postMessage({ type: 'decode', payload: data, ...identity }, transfer);
    assert.deepEqual((await result)[0], local);
  }
  assert.equal(bytes.byteLength, 0);
  assert.equal(decodeChunkPayload({ ...input, terrain: { ...input.terrain, heights: [1] } }, identity).ok, false);
  assert.equal(decodeChunkPayload({ ...input, buildings: [{ polygon: [] }] }, identity).ok, false);
  assert.equal(decodeChunkPayload(input, { ...identity, key: 'wrong' }).ok, false);

  const object = { ...input, '长沙': ['"\u0000', undefined, , NaN, '🚲'], omitted: undefined };
  const stepper = createChunkDecodeStepper(object, identity, { batchSize: 1 });
  let result;
  let slices = 0;
  do {
    result = stepper.step();
    slices++;
  } while (!result && slices < 100);
  assert.ok(slices > 15);
  assert.equal(result?.byteLength, Buffer.byteLength(JSON.stringify(object)));
  assert.equal(stepper.step(), result);
  const custom = { ...input, toJSON: () => '长沙' };
  assert.equal(decodeChunkPayload(custom, identity).byteLength, Buffer.byteLength(JSON.stringify(custom)));
});

test('historic production-format fixtures decode without changing source fields', () => {
  for (const filename of ['r181-r180-chunk.json', 'r182-r181-chunk.json', 'r184-r182-chunk.json']) {
    const bytes = readFileSync(new URL(`./fixtures/${filename}`, import.meta.url));
    const original = JSON.parse(bytes);
    const result = decodeChunkPayload(bytes, { key: original.key });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(result.parsed, original);
    assert.equal(result.stats.vertexCount, original.terrain.resolution ** 2);
  }
});

test('a real main-thread decode tail is sliced and leaves the next explicit request and build runnable', async () => {
  const key = '-4_0';
  let raw;
  try {
    raw = readFileSync(new URL('../data/chunks/-4_0.json', import.meta.url));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    raw = new TextEncoder().encode(JSON.stringify({
      key,
      terrain: { resolution: 65, size: 256, heights: Array(65 ** 2).fill(0) },
      buildings: Array.from({ length: 784 }, () => ({
        polygon: Array.from({ length: 8 }, (_, i) => [i, i * 2]),
      })),
    }));
  }
  const frames = virtualFrames();
  const { scheduler, begin, add } = frames;
  const expected = decodeChunkPayload(raw, { key, worldGen: 0, requestGen: 1 });
  assert.equal(expected.ok, true);
  const enqueue = scheduler.enqueueTask;
  let cold = true;
  let validationSlices = 0;
  scheduler.enqueueTask = task => {
    let kind = task.kind;
    return enqueue({
      ...task,
      step(ctx) {
        if (kind === 'chunk-decode-fallback' && cold) {
          add(13.77); // Replay the observed parse tail independently of machine speed.
          cold = false;
        }
        if (kind === 'chunk-decode-fallback-validation') validationSlices++;
        return task.step({
          ...ctx,
          setKind(nextKind) { kind = nextKind; ctx.setKind(nextKind); },
        });
      },
    });
  };
  const built = [];
  const pipeline = createChunkPipeline({
    scheduler, useWorker: false,
    onPublish: publishedKey => publishedKey,
    stageSteps: [({ key: stagedKey, decoded }) => {
      built.push(stagedKey);
      assert.equal(decoded.parsed.key, stagedKey);
      if (stagedKey === key) assert.deepEqual(decoded, expected);
    }],
  });
  const local = pipeline.requestChunk(key, raw, { explicit: true });
  begin();
  scheduler.drainBudget();
  assert.deepEqual(built, []);
  assert.equal(validationSlices, 0);
  assert.equal(scheduler.metrics.recentP95('chunk-decode-fallback'), 13.77);
  frames.drain();
  assert.equal(await local, key);
  const footprintPoints = expected.parsed.buildings.reduce((count, { polygon }) => count + polygon.length, 0);
  assert.ok(validationSlices >= Math.ceil((expected.stats.vertexCount + footprintPoints) / 256));
  assert.equal(pipeline.degradedMainThreadDecodes, 1);
  assert.equal(scheduler.metrics.recentP95('chunk-build'), 0);

  const requestedAt = scheduler.frameId;
  const explicit = pipeline.requestChunk('next', payload('next'), { explicit: true });
  scheduler.enqueueTask({
    id: 'independent-build', kind: 'chunk-build', priority: 'visible', estimatedMs: 0.3,
    step() { add(0.25); built.push('independent-build'); return 'done'; },
  });
  begin();
  scheduler.drainBudget();
  assert.deepEqual(built, [key, 'independent-build']);
  assert.equal(pipeline.getState('next'), 'decoding');
  begin();
  scheduler.drainBudget();
  assert.equal(pipeline.getState('next'), 'ready');
  assert.equal(scheduler.frameId, requestedAt + 2);
  assert.equal(await explicit, 'next');
  assert.equal(pipeline.degradedMainThreadDecodes, 2);
  assert.equal(scheduler.metrics.recentP95('chunk-build'), 0.25);
});

test('explicit requests promote queued work without bypassing staging or frame limits', async () => {
  const frames = virtualFrames({ maxSlicesPerDrain: 1 });
  const order = [];
  const pipeline = createChunkPipeline({
    scheduler: frames.scheduler, useWorker: false, stageSteps: ['terrain', 'roads'],
    onStage: (step, { key }) => { order.push([step, key]); },
    onPublish: key => { order.push(['publish', key]); return key; },
  });
  const prefetch = pipeline.requestChunk('far', payload('far'), { priority: 'prefetch' });
  const explicit = pipeline.requestChunk('here', payload('here'), { explicit: true });
  assert.deepEqual(order, []);
  frames.begin();
  frames.scheduler.drainBudget();
  assert.deepEqual(order, []);
  frames.drain();
  assert.deepEqual(order.slice(0, 3), [['terrain', 'here'], ['roads', 'here'], ['publish', 'here']]);
  assert.deepEqual(await Promise.all([explicit, prefetch]), ['here', 'far']);
});

test('cancelled, out-of-order and pre-reset Worker replies never publish a ghost chunk', async () => {
  const frames = virtualFrames();
  const workers = mockWorkers();
  const published = [];
  const pipeline = createChunkPipeline({
    scheduler: frames.scheduler, createWorker: workers.createWorker,
    onPublish: key => published.push(key),
  });
  const pump = () => { frames.begin(); frames.scheduler.drainBudget(); };
  const first = pipeline.requestChunk('same', payload('same'));
  const firstRejected = assert.rejects(first, { name: 'AbortError' });
  pump();
  const [oldWorker] = workers.instances;
  const lateMessage = oldWorker.onmessage;
  pipeline.cancelChunk('same');
  await firstRejected;
  oldWorker.reply(0);

  const second = pipeline.requestChunk('same', payload('same'));
  const secondRejected = assert.rejects(second, { name: 'AbortError' });
  pump();
  oldWorker.reply(0);
  pump();
  assert.deepEqual(published, []);
  assert.equal(oldWorker.messages.length, 2);
  await pipeline.resetWorld();
  await secondRejected;
  assert.equal(pipeline.worldGeneration, 1);
  lateMessage({ data: decodeChunkPayload(payload('same'), oldWorker.messages[1]) });

  const fresh = pipeline.requestChunk('same', payload('same'));
  pump();
  workers.instances[1].reply(0);
  frames.drain();
  await fresh;
  assert.deepEqual(published, ['same']);
  await pipeline.dispose();
  assert.equal(pipeline.resourceRegistry.auditLeaks().ok, true);
});

test('reset aborts an in-flight source and ignores its late resolution', async () => {
  const frames = virtualFrames();
  const source = Promise.withResolvers();
  let signal;
  const pipeline = createChunkPipeline({
    scheduler: frames.scheduler, useWorker: false,
    onPublish: () => assert.fail('Stale source must never publish'),
  });
  const request = pipeline.requestChunk('a', abortSignal => {
    signal = abortSignal;
    return source.promise;
  });
  const rejection = assert.rejects(request, { name: 'AbortError' });
  frames.begin();
  frames.scheduler.drainBudget();
  assert.equal(signal.aborted, false);
  await pipeline.resetWorld();
  assert.equal(signal.aborted, true);
  source.resolve(payload('a'));
  await rejection;
  frames.drain();
  assert.equal(pipeline.getState('a'), 'disposed');
});

test('upload quotas are shared per frame across chunks and publication waits for upload', async () => {
  const frames = virtualFrames();
  const ledger = new Map();
  const published = [];
  const bytesPerChunk = 600 * 1024;
  const pipeline = createChunkPipeline({
    scheduler: frames.scheduler, useWorker: false,
    stageSteps: [({ key, queueUpload }) => queueUpload({
      bytes: bytesPerChunk, materialVariants: 2,
      upload: ({ offset, bytes, materialVariants }) => {
        const frame = frames.scheduler.frameId;
        const total = ledger.get(frame) ?? { bytes: 0, materialVariants: 0 };
        total.bytes += bytes;
        total.materialVariants += materialVariants;
        ledger.set(frame, total);
        if (bytes && offset + bytes === bytesPerChunk) published.push(`uploaded ${key}`);
      },
    })],
    onPublish: key => {
      assert.ok(published.includes(`uploaded ${key}`));
      published.push(key);
    },
  });
  const requests = ['a', 'b'].map(key => pipeline.requestChunk(key, payload(key)));
  frames.drain();
  await Promise.all(requests);
  assert.ok(ledger.size >= 4);
  assert.ok([...ledger.values()].every(l => l.bytes <= 512 * 1024 && l.materialVariants <= 1));
  assert.equal([...ledger.values()].reduce((n, l) => n + l.bytes, 0), 2 * bytesPerChunk);
  assert.equal([...ledger.values()].reduce((n, l) => n + l.materialVariants, 0), 4);
});

test('waiting chunks share a fast allowance while roaming chunks and pages share 512 KiB and one variant', async () => {
  const frames = virtualFrames();
  const writes = [];
  const background = ['near', 'visible', 'prefetch', 'page'];
  const urgent = ['underfoot', 'explicit'];
  const bytes = 1024 ** 2;
  const descriptor = key => ({
    bytes, materialVariants: urgent.includes(key) ? 80 : 2,
    upload: part => writes.push({ ...part, key, frame: frames.scheduler.frameId }),
  });
  const pipeline = createChunkPipeline({ scheduler: frames.scheduler, useWorker: false,
    stageSteps: [({ key, queueUpload }) => queueUpload(descriptor(key))],
  });
  const page = pipeline.createUploadBatch();
  page.queueUpload(descriptor('page'));
  frames.scheduler.enqueueTask({ id: 'page', kind: 'chunk-upload', priority: 'visible', step(ctx) {
    page.step(ctx);
    return page.pending ? 'continue' : 'done';
  } });
  const requests = [...urgent, ...background.slice(0, 3)].map(priority =>
    pipeline.requestChunk(priority, payload(priority), { priority }));
  frames.drain();
  await Promise.all(requests);
  for (const key of [...urgent, ...background]) {
    const rows = writes.filter(row => row.key === key);
    assert.equal(rows.reduce((sum, row) => sum + row.bytes, 0), bytes);
    assert.equal(rows.reduce((sum, row) => sum + row.materialVariants, 0), descriptor(key).materialVariants);
    if (urgent.includes(key)) assert.ok(rows.some(row => row.bytes && row.materialVariants < 80));
  }
  for (const frame of new Set(writes.map(row => row.frame))) {
    const rows = writes.filter(row => row.frame === frame);
    const roaming = rows.filter(row => background.includes(row.key));
    const waiting = rows.filter(row => urgent.includes(row.key));
    assert.ok(roaming.reduce((sum, row) => sum + row.bytes, 0) <= 512 * 1024);
    assert.ok(roaming.reduce((sum, row) => sum + row.materialVariants, 0) <= 1);
    assert.ok(waiting.reduce((sum, row) => sum + row.materialVariants, 0) <= 64);
  }
  await pipeline.dispose();
});

test('failed publication rolls back new resources and leaves the resident chunk usable', async () => {
  const frames = virtualFrames();
  const registry = createResourceRegistry();
  const events = [];
  let version = 0;
  const pipeline = createChunkPipeline({
    scheduler: frames.scheduler, resourceRegistry: registry, useWorker: false,
    stageSteps: [({ trackResource, staged }) => {
      const id = ++version;
      staged.id = id;
      trackResource({ kind: 'geometry', id, release: () => events.push(`released ${id}`) });
    }],
    onPublish: (_, staged, meta) => {
      if (meta.previous) throw new Error('publish failed');
      return staged.id;
    },
    onRollback: (_, staged, meta) => {
      assert.equal(meta.previous, 1);
      events.push(`rolled back ${staged.id}`);
    },
  });
  const initial = pipeline.requestChunk('resident', payload('resident'));
  frames.drain();
  assert.equal(await initial, 1);
  const replacement = pipeline.requestChunk('resident', payload('resident'), { replace: true });
  const rejection = assert.rejects(replacement, /publish failed/);
  frames.drain();
  await rejection;
  assert.deepEqual(events, ['rolled back 2', 'released 2']);
  assert.equal(await pipeline.requestChunk('resident'), 1);
  assert.equal(registry.auditLeaks().byKind.geometry, 1);
  await pipeline.dispose();
  assert.equal(registry.auditLeaks().byKind.geometry, 0);
});

test('upload failure is rolled back, and release failure stays visible in the registry', async () => {
  const frames = virtualFrames();
  const errors = [];
  const pipeline = createChunkPipeline({
    scheduler: frames.scheduler, useWorker: false,
    stageSteps: [({ trackResource, queueUpload }) => {
      trackResource({ kind: 'geometry', id: 1, release() { throw new Error('release failed'); } });
      trackResource({ kind: 'texture', id: 2, release() {} });
      queueUpload({ bytes: 1, upload() { throw new Error('upload failed'); } });
    }],
    onPublish: () => assert.fail('Failed uploads cannot be published'),
    onError: error => errors.push(error),
  });
  const rejection = assert.rejects(pipeline.requestChunk('a', payload('a')), /upload failed/);
  frames.drain();
  await rejection;
  assert.equal(pipeline.getState('a'), 'disposed');
  const audit = pipeline.resourceRegistry.auditLeaks();
  assert.equal(audit.ok, false);
  assert.deepEqual(audit.orphans.map(({ id }) => id), [1]);
  assert.equal(errors[0].errors[0].message, 'release failed');
});

test('Worker failures retry retained binary data and each switch is independent', async () => {
  const frames = virtualFrames();
  const workers = mockWorkers();
  const chunk = payload('a');
  const bytes = new TextEncoder().encode(JSON.stringify(chunk));
  const publishKey = (_key, staged) => staged.key;
  const stageKey = ({ staged, decoded }) => { staged.key = decoded.parsed.key; };
  const sliced = createChunkPipeline({
    scheduler: frames.scheduler, createWorker: workers.createWorker, stageSteps: [stageKey],
    onPublish: publishKey,
  });
  const first = sliced.requestChunk('a', bytes);
  frames.begin();
  frames.scheduler.drainBudget();
  workers.instances[0].onerror();
  frames.drain();
  assert.equal(await first, 'a');
  assert.equal(sliced.workerFallbacks, 1);
  assert.equal(sliced.degradedMainThreadDecodes, 1);
  assert.ok(bytes.byteLength > 0);

  const unsliced = createChunkPipeline({
    useSlicedPipeline: false, createWorker: workers.createWorker, stageSteps: [stageKey],
    onPublish: publishKey,
  });
  const cancelled = unsliced.requestChunk('a', chunk);
  const rejection = assert.rejects(cancelled, { name: 'AbortError' });
  const waiting = unsliced.requestChunk('b', payload('b'));
  unsliced.cancelChunk('a');
  workers.instances[1].reply(0);
  workers.instances[1].reply(1);
  await rejection;
  assert.equal(await waiting, 'b');
  assert.equal(unsliced.degradedMainThreadDecodes, 0);
  assert.equal(unsliced.scheduler.pendingTasks, 0);
  await unsliced.dispose();

  const local = createChunkPipeline({
    useSlicedPipeline: false, useWorker: false, stageSteps: [stageKey], onPublish: publishKey,
    createWorker: () => assert.fail('Worker disabled'),
  });
  const immediate = local.requestChunk('a', chunk);
  assert.equal(local.getState('a'), 'ready');
  assert.equal(await immediate, 'a');
  assert.equal(local.degradedMainThreadDecodes, 1);
});

test('ten load/retire cycles detach immediately and unregister every released resource', async () => {
  const frames = virtualFrames({ maxSlicesPerDrain: 2 });
  const registry = createResourceRegistry();
  const resources = ['geometry', 'material', 'texture', 'shadowTarget', 'program', 'listener'];
  const mounted = new Set();
  let releases = 0;
  const pipeline = createChunkPipeline({
    scheduler: frames.scheduler, useWorker: false, resourceRegistry: registry,
    stageSteps: [({ trackResource }) => {
      for (const kind of resources) trackResource({ kind, id: 1, release: () => { releases++; } });
    }],
    onPublish: key => mounted.add(key),
    onDetach: key => mounted.delete(key),
  });
  for (let cycle = 0; cycle < 10; cycle++) {
    const request = pipeline.requestChunk('route', payload('route'));
    frames.drain();
    await request;
    const retirement = pipeline.retireChunk('route');
    assert.equal(pipeline.getState('route'), 'retiring');
    assert.equal(mounted.size, 0);
    assert.equal(releases, cycle * resources.length);
    frames.drain();
    await retirement;
    const audit = registry.auditLeaks();
    assert.ok(audit.ok);
    assert.ok(Object.values(audit.byKind).every(count => count === 0));
  }
  assert.equal(releases, 10 * resources.length);
});

test('resource gate fails on an orphan, a newly registered light and a pool excess', () => {
  const registry = createResourceRegistry();
  registry.registerResource('geometry', 1, { owner: 'retired-chunk' });
  assert.equal(registry.auditLeaks().ok, false);
  assert.equal(registry.auditLeaks().orphans.length, 1);
  registry.unregisterResource('geometry', 1);
  registry.registerResource('pointLight', 1, { owner: 'world' });
  assert.equal(registry.auditLeaks({ allowedOwners: ['world'] }).ok, false);
  assert.equal(registry.auditLeaks({ allowedOwners: ['world'] }).addedPointLights, 1);
  assert.equal(registry.auditLeaks({ allowedOwners: ['world'], basePointLights: 1 }).ok, true);
  registry.registerResource('texture', 1, { owner: 'pool', bytes: 300 });
  assert.equal(registry.auditLeaks({ allowedOwners: ['world'], basePointLights: 1, maxPoolBytes: 299 }).ok, false);
});

for (const useWorker of [true, false]) {
  test(`world startup and explicit restore share the frame scheduler (${useWorker ? 'Worker' : 'local decode'})`, async t => {
    const frames = virtualFrames({ maxSlicesPerDrain: 1 });
    const resourceRegistry = createResourceRegistry();
    const gradient = { addColorStop() {} };
    const drawing = new Proxy({}, { get: (obj, key) => obj[key] ?? (() => gradient) });
    t.mock.method(globalThis, 'fetch', async source => {
      const key = source === 'spawn.json' ? '0_0' : '40_0';
      return Response.json({ key, terrain: { resolution: 17, size: 128, heights: Array(289).fill(10) } });
    });
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
    const messages = [];
    const workers = [];
    class ProtocolWorker {
      constructor(url) { this.url = url; workers.push(this); }
      postMessage(message, transfer) {
        const request = structuredClone(message, { transfer });
        messages.push(request);
        queueMicrotask(() => this.onmessage?.({ data: decodeChunkPayload(request.payload, request) }));
      }
      terminate() { this.terminated = true; }
    }
    if (useWorker) globalThis.Worker = ProtocolWorker;
    else delete globalThis.Worker;
    t.after(() => {
      if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
      else delete globalThis.document;
      if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
      else delete globalThis.Worker;
    });
    const canvas = { style: {}, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } };
    const manifest = { schemaVersion: 1, chunkSize: 128, start: { x: 64, z: 64 },
      chunks: { '0_0': 'spawn.json', '40_0': 'destination.json' } };
    const sourceModelFactory = options => createSourceModelKit({ ...options,
      loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }) });
    const ready = createWorld({ canvas, manifest, rendererFactory, sourceModelFactory,
      frameScheduler: frames.scheduler, resourceRegistry, visualDetails: { streamingRenderDetails: true } });
    const handles = new Map();
    let nextHandle = 0;
    const worldReady = driveStartupFrames(ready, {
      scheduler: frames.scheduler,
      requestFrame(run) { handles.set(++nextHandle, run); return nextHandle; },
      cancelFrame(id) { handles.delete(id); },
    });
    for (let i = 0; handles.size && i < 100; i++) {
      const [[id, run]] = handles;
      handles.delete(id);
      run(i * 16);
      await new Promise(setImmediate);
    }
    assert.equal(handles.size, 0, 'startup driver stops after spawn publishes');
    const world = await worldReady;
    t.after(world.dispose);
    assert.equal(world.getState().activeChunks, 1);
    assert.ok(world.getStandingSupport(world.getState()));
    const spawn = { x: 64, z: 64, y: 10 };
    const spawnGeometry = resourceRegistry.auditLeaks().byKind.geometry;
    const target = { x: 5184, z: 64, y: 10 };
    const restoring = world.restore(target);
    await new Promise(setImmediate);
    assert.equal(world.getStandingSupport(target), null);
    frames.begin();
    frames.scheduler.runStage('sim', () => frames.add(4));
    assert.equal(world.pumpStreaming(), 0, 'explicit restore obeys simulation debt');
    for (let i = 0; frames.scheduler.pendingTasks && i < 100; i++) {
      frames.begin();
      world.pumpStreaming();
      await new Promise(setImmediate);
    }
    assert.equal(frames.scheduler.pendingTasks, 0);
    assert.equal(await restoring, true);
    assert.ok(world.getStandingSupport(target));
    assert.equal(world.getStandingSupport(spawn), null);
    assert.equal(resourceRegistry.auditLeaks().byKind.geometry, spawnGeometry, 'eviction releases spawn geometry');
    assert.equal(workers.length, Number(useWorker));
    if (useWorker) {
      assert.match(workers[0].url.pathname, /\/src\/chunk-worker\.mjs$/);
      assert.deepEqual(messages.map(({ key }) => key), ['0_0', '40_0']);
      assert.ok(messages.every(({ payload }) => payload instanceof ArrayBuffer));
    }
    world.dispose();
    assert.ok(resourceRegistry.auditLeaks().ok);
    assert.ok(workers.every(worker => worker.terminated));
  });
}

test('a dirty page keeps its old draw through interrupted preparation and releases superseded work once', () => {
  const frames = virtualFrames(), releases = new Map();
  const candidates = [];
  const pages = createRenderPages({ scheduler: frames.scheduler, maxPagesPerFrame: 1,
    prepareUpload(candidate) {
      candidates.push(candidate);
      for (const resource of candidate.owned) resource.addEventListener('dispose', () => {
        releases.set(resource, (releases.get(resource) ?? 0) + 1);
      });
      let steps = 3;
      return { get pending() { return steps > 0; }, step(ctx) { steps--; ctx.defer(); } };
    } });
  const geometry = new THREE.BoxGeometry(), material = new THREE.MeshBasicMaterial();
  const items = x => [0, x].map((x, slotId) => ({ domain: 'static-shell', slotId, x,
    materialSignature: 'fixture', geometry, material }));
  pages.upsertOwner('building', items(1));
  frames.drain();
  const old = pages.getCommittedPages()[0].root;
  pages.upsertOwner('building', items(2));
  frames.begin();
  frames.scheduler.runStage('sim', () => frames.add(4));
  assert.equal(frames.scheduler.drainBudget(), 0);
  assert.equal(candidates.length, 1, 'no replacement preparation after simulation exhausts the budget');
  frames.begin();
  frames.scheduler.drainBudget();
  assert.equal(pages.getCommittedPages()[0].root, old);
  const interrupted = candidates.at(-1).owned[0];
  pages.upsertOwner('building', items(3));
  assert.equal(releases.get(interrupted), 1);
  for (let i = 0; i < 3; i++) {
    frames.begin();
    frames.scheduler.drainBudget();
    assert.equal(pages.getCommittedPages()[0].root, old);
  }
  frames.drain();
  assert.notEqual(pages.getCommittedPages()[0].root, old);
  let retired = 0;
  pages.removeOwner('building');
  pages.afterLastPage('building', () => retired++);
  assert.equal(retired, 0);
  frames.drain();
  assert.equal(retired, 1);
  pages.dispose();
  assert.ok([...releases.values()].every(count => count === 1));
  geometry.dispose();
  material.dispose();
});

function recordingGL(scheduler, { copyBytes = true } = {}) {
  const ledger = new Map(), buffers = new Set(), bindings = new Map();
  const writtenBytes = new WeakMap();
  function frame() {
    const id = scheduler.frameId;
    if (!ledger.has(id)) ledger.set(id, { bytes: 0, programs: 0, calls: 0 });
    return ledger.get(id);
  }
  const gl = {
    STATIC_DRAW: THREE.StaticDrawUsage, ARRAY_BUFFER: 1, ELEMENT_ARRAY_BUFFER: 2,
    ARRAY_BUFFER_BINDING: 3, ELEMENT_ARRAY_BUFFER_BINDING: 4,
    FLOAT: 5, UNSIGNED_SHORT: 6, UNSIGNED_INT: 7, UNSIGNED_BYTE: 8,
    BYTE: 9, SHORT: 10, INT: 11, HALF_FLOAT: 12,
    getParameter: key => bindings.get(key - 2) ?? null, isContextLost: () => false,
    createBuffer() { const b = {}; buffers.add(b); return b; },
    bindBuffer: (target, b) => bindings.set(target, b),
    deleteBuffer(b) { assert.ok(buffers.delete(b), 'each acquired buffer has one release'); },
    bufferData(target, size) { if (copyBytes) bindings.get(target).data = new Uint8Array(size); },
    bufferSubData(target, offset, data) {
      if (copyBytes) bindings.get(target).data.set(data, offset);
      writtenBytes.set(data.buffer, (writtenBytes.get(data.buffer) ?? 0) + data.byteLength);
      frame().bytes += data.byteLength;
      frame().calls++;
    },
  };
  return { gl, ledger, buffers, frame, writtenBytes };
}

test('production spawn -3_0 retains sliced construction and needs at most 30 upload frames', async t => {
  const { options, records } = cityFixture(t);
  const createEl = globalThis.document.createElement;
  globalThis.document.createElement = (...args) => {
    const el = createEl(...args);
    const getCtx = el.getContext;
    el.getContext = (...cargs) => new Proxy(getCtx(...cargs), { get: (target, key) => key === 'getImageData' ? undefined : target[key] });
    return el;
  };
  const registry = createResourceRegistry();
  // The review probe uses the real clock and one drain per tick. Ignore
  // historical tails so machine-dependent warm-up cannot starve the probe.
  let simNow = 0;
  const scheduler = createFrameBudgetScheduler({
    now: () => simNow,
    metrics: {
      beginFrame() {}, recordStage() {}, recordTaskAge() {}, recordChunkSlice() {},
      recentP95: () => 0, renderP95: () => 0,
    },
  });
  const { gl, ledger, buffers, frame, writtenBytes } = recordingGL(scheduler, { copyBytes: false });
  let spawn, world;
  const manifest = JSON.parse(readFileSync(new URL('../data/world-manifest.json', import.meta.url)));
  const canvas = { style: {}, width: 1280, height: 800,
    ownerDocument: { defaultView: { innerWidth: 1280, innerHeight: 800 } } };
  // Asset modules can provide file: URLs as well as site-root paths.
  globalThis.fetch = async path => {
    const url = new URL(String(path).replace(/^\//, ''), new URL('../', import.meta.url));
    return new Response(readFileSync(url));
  };
  const ready = createWorld({ ...options, manifest, canvas, pois: records, frameScheduler: scheduler, resourceRegistry: registry,
    visualDetails: { streamingRenderDetails: true }, useWorker: false,
    rendererFactory: () => ({ ...rendererFactory(), getContext: () => gl, compile() { frame().programs++; } }),
    async sourceModelFactory(settings) {
      const kit = await options.sourceModelFactory(settings);
      return { ...kit, decorate(entry, heightAt) {
        kit.decorate(entry, heightAt);
        if (entry.key === '-3_0') spawn = entry;
      } };
    },
  }).then(result => { world = result; });
  let count = 0;
  await new Promise(setImmediate);
  while (!world && count < 1000) {
    simNow += 16.6;
    scheduler.beginFrame(simNow);
    scheduler.drainBudget();
    count++;
    await new Promise(setImmediate);
  }
  assert.ok(world);
  await ready;
  t.after(world.dispose);
  const rows = [...ledger.values()];
  const bytes = rows.reduce((sum, row) => sum + row.bytes, 0);
  const pageSources = spawn.renderPageItems.map(item => item.sourceMesh);
  const replaced = pageSources.filter(mesh => !spawn.pageSourceGeometries.has(mesh.geometry));
  const uploadFrames = rows.filter(row => row.bytes || row.programs).length;
  t.diagnostic(JSON.stringify({ key: spawn.key, frames: count, uploadFrames,
    framesWithBytes: rows.filter(row => row.bytes).length, bytes,
    calls: rows.reduce((n, row) => n + row.calls, 0), compiles: rows.reduce((n, row) => n + row.programs, 0),
    pageSources: pageSources.length, replacedSourceGeometries: replaced.length }));
  assert.ok(uploadFrames <= 30, `spawn uploads took ${uploadFrames} frames`);
  assert.ok(count < 731, `spawn publication took ${count} frames`);
  assert.ok(pageSources.length > 0);
  for (const mesh of replaced) {
    assert.ok(!mesh.layers.isEnabled(0));
    assert.ok(!writtenBytes.has(mesh.geometry.attributes.position.array.buffer));
  }
  assert.ok(bytes > 0 && world.getStandingSupport(world.getState()));
  world.dispose();
  assert.equal(buffers.size, 0);
  assert.ok(registry.auditLeaks().ok);
});

test('world publication budgets actual buffer writes, keeps fallback draws and releases repeated visits', async t => {
  const frames = virtualFrames(), registry = createResourceRegistry();
  const bytesLimit = 128;
  const { gl, ledger, buffers, frame, writtenBytes } = recordingGL(frames.scheduler);
  const document = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, {
    get: () => () => ({ addColorStop() {} }),
  }) }) };
  t.after(() => {
    if (document) Object.defineProperty(globalThis, 'document', document);
    else delete globalThis.document;
  });
  let world;
  const fixtures = [];
  const sourceModelFactory = async options => {
    const kit = await createSourceModelKit({ ...options,
      loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }) });
    return { ...kit, decorate(entry, heightAt) {
      kit.decorate(entry, heightAt);
      const meshes = [];
      for (let i = 0; i < 4; i++) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(3, 4, 3, 6, 6, 6), new THREE.MeshBasicMaterial({ fog: false }));
        mesh.userData.renderDomain = 'static-shell';
        mesh.position.set(10 + i * 30, 12, 20);
        entry.group.add(mesh);
        meshes.push(mesh);
      }
      // Distinct source geometries on one page must merge. They are queried
      // independently throughout the replacement and may never reach the GPU.
      const merged = [0, 1].map(i => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), meshes[0].material);
        mesh.userData.renderDomain = 'static-shell';
        mesh.position.set(80 + i * 4, 12, 90);
        const facade = new THREE.Group();
        facade.add(mesh);
        entry.group.add(facade);
        return mesh;
      });
      fixtures.push({ entry, meshes, merged });
    } };
  };
  const tile = key => ({ key, terrain: { resolution: 17, size: 128, heights: Array(289).fill(10) } });
  const manifest = { schemaVersion: 1, chunkSize: 128, start: { x: 64, z: 64 },
    chunks: { '0_0': tile('0_0'), '40_0': tile('40_0') } };
  const renderer = { ...rendererFactory(), getContext: () => gl, compile() { frame().programs++; } };
  const ready = createWorld({ canvas: { style: {}, ownerDocument: { defaultView: {} } }, manifest,
    rendererFactory: () => renderer, sourceModelFactory, frameScheduler: frames.scheduler,
    resourceRegistry: registry, scenicStaticBatching: false, useWorker: false,
    visualDetails: { streamingRenderDetails: true, maxPagesPerFrame: 1, maxUploadBytesPerFrame: bytesLimit } });
  const livePages = new Set();
  let intermediate = 0;
  async function settle(promise) {
    let done = false;
    const result = promise.then(value => { done = true; return value; });
    for (let count = 0; count < 600; count++) {
      await new Promise(setImmediate);
      if (done && !frames.scheduler.pendingTasks) break;
      frames.begin();
      frames.scheduler.drainBudget();
      frames.scheduler.drainBudget(); // Multiple pumps share one page and upload allowance.
      const group = fixtures.find(f => f.entry.group.parent)?.entry.group.parent.parent.getObjectByName('static-render-pages');
      if (!group) continue;
      const pages = group.children.slice(1);
      assert.ok(pages.filter(p => !livePages.has(p)).length <= 1);
      livePages.clear();
      for (const p of pages) livePages.add(p);
      for (const { entry, meshes, merged } of fixtures) {
        if (!entry.group.parent) continue;
        for (const mesh of merged) {
          assert.equal(mesh.layers.isEnabled(0), false);
          for (const attr of [mesh.geometry.index, ...Object.values(mesh.geometry.attributes)]) {
            assert.equal(writtenBytes.has(attr.array.buffer), false, 'no original buffer was uploaded');
          }
        }
        const mergedCount = merged.reduce((n, mesh) => n + mesh.geometry.index.count, 0);
        const replacements = [...entry.group.children, ...pages.flatMap(p => p.children)].filter(mesh =>
          mesh.layers.isEnabled(0) && mesh.material === merged[0].material && mesh.geometry.index.count === mergedCount);
        assert.equal(replacements.length, 1, 'one merged draw before and after each page swap');
        assert.ok(replacements[0].geometry.attributes.position.isGLBufferAttribute);
        for (const attr of [replacements[0].geometry.index, ...Object.values(replacements[0].geometry.attributes)]) {
          assert.equal(writtenBytes.get(attr.array.buffer), attr.array.byteLength, 'one upload for each final buffer');
        }
        for (const mesh of meshes) {
          const draws = pages.flatMap(p => p.children).filter(other => other.geometry === mesh.geometry).length;
          assert.equal(Number(mesh.layers.isEnabled(0)) + draws, 1, 'source or ready replacement draws exactly once');
        }
        if (meshes.some(m => m.layers.isEnabled(0)) && meshes.some(m => !m.layers.isEnabled(0))) intermediate++;
      }
    }
    assert.ok(done, 'publication must settle');
    assert.equal(frames.scheduler.pendingTasks, 0);
    return result;
  }
  world = await settle(ready);
  t.after(world.dispose);
  for (const x of [5184, 64]) {
    assert.equal(await settle(world.restore({ x, z: 64, y: 10 })), true);
    assert.ok(world.getStandingSupport({ x, z: 64, y: 10 }));
  }
  assert.ok(intermediate > 0, 'observed partially rebuilt streets');
  const counts = [...ledger.values()];
  assert.ok(counts.some(row => row.bytes > bytesLimit), 'explicit and underfoot use their fast allowance');
  assert.ok(counts.some(row => row.programs));
  assert.ok(counts.every(row => row.bytes <= bytesLimit * 65 && row.programs <= 65));
  const geometry = fixtures.at(-1).meshes[0].geometry;
  const pos = geometry.attributes.position;
  assert.deepEqual(pos.buffer.data, new Uint8Array(pos.array.buffer, pos.array.byteOffset, pos.array.byteLength));
  geometry.computeBoundingBox();
  assert.equal(geometry.boundingBox.min.x, -1.5);
  const phases = frames.scheduler.metrics.snapshot().chunkPhaseMs;
  assert.ok(phases.publish.count && phases.pageRebuild.count && phases.upload.count);
  const priorBuffers = buffers.size, target = { x: 5184, z: 64, y: 10 };
  const cancelled = world.restore(target);
  for (let i = 0; i < 120 && buffers.size === priorBuffers; i++) {
    await new Promise(setImmediate);
    frames.begin();
    frames.scheduler.drainBudget();
  }
  assert.ok(buffers.size > priorBuffers, 'new chunk owns partially uploaded GPU buffers');
  assert.equal(world.getStandingSupport(target), null);
  assert.ok(world.getStandingSupport({ x: 64, z: 64, y: 10 }));
  world.dispose();
  assert.equal(await cancelled, false);
  world.dispose();
  assert.equal(buffers.size, 0);
  assert.equal(frames.scheduler.pendingTasks, 0);
  assert.ok(registry.auditLeaks().ok);
});

test('sustained simulation overflow still guarantees urgent forward progress while blocking prefetch', () => {
  const { scheduler, begin, add } = virtualFrames();
  const order = [];
  scheduler.enqueueTask({
    id: 'explicit-urgent', kind: 'chunk-build', priority: 'explicit', estimatedMs: 0.5,
    step() { add(0.4); order.push('explicit'); return 'done'; },
  });
  scheduler.enqueueTask({
    id: 'bg-prefetch', kind: 'chunk-build', priority: 'prefetch', estimatedMs: 0.2,
    step() { order.push('prefetch'); return 'done'; },
  });
  // Frame 1: single sim spike defers chunks for one frame.
  begin();
  scheduler.runStage('sim', () => add(4));
  assert.equal(scheduler.optionalCancelled, true);
  assert.equal(scheduler.drainBudget('chunks'), 0);
  assert.deepEqual(order, []);
  // Frame 2: sustained sim overflow must still admit one urgent slice, never starve prefetch in.
  begin();
  scheduler.runStage('sim', () => add(4));
  assert.equal(scheduler.optionalCancelled, true);
  assert.equal(scheduler.drainBudget('chunks'), 1);
  assert.deepEqual(order, ['explicit']);
  // Subsequent overflow frames keep prefetch blocked until sim recovers.
  begin();
  scheduler.runStage('sim', () => add(4));
  assert.equal(scheduler.drainBudget('chunks'), 0);
  assert.deepEqual(order, ['explicit']);
});

test('only the first starved urgent upload receives a bounded slice on a late frame', () => {
  const late = virtualFrames();
  const grants = [];
  for (const id of ['a', 'b']) late.scheduler.enqueueTask({
    id, kind: 'chunk-upload', priority: 'explicit', estimatedMs: 2,
    step({ now, deadline }) { grants.push(deadline - now()); return 'done'; },
  });
  late.begin(12);
  assert.equal(late.scheduler.drainBudget('chunks'), 0);
  late.begin(12);
  assert.equal(late.scheduler.drainBudget('chunks'), 1);
  assert.deepEqual(grants, [0.5]);
  assert.equal(late.scheduler.pendingTasks, 1);
  late.drain();
});

test('late rAF callbacks and over-budget earlier stages cannot deadlock urgent chunks', () => {
  const late = virtualFrames();
  let lateRuns = 0;
  late.scheduler.enqueueTask({
    id: 'late-explicit', kind: 'chunk-build', priority: 'explicit', estimatedMs: 0.5,
    step() { lateRuns++; return 'done'; },
  });
  late.scheduler.enqueueTask({
    id: 'late-prefetch', kind: 'chunk-build', priority: 'prefetch', estimatedMs: 0.2,
    step() { lateRuns += 100; return 'done'; },
  });
  // Every rAF arrives 12ms late (well past chunks deadline ~7.5ms).
  late.begin(12);
  assert.equal(late.scheduler.drainBudget('chunks'), 0);
  late.begin(12);
  assert.equal(late.scheduler.drainBudget('chunks'), 1);
  assert.equal(lateRuns, 1);

  // Earlier stages consume 3ms + 5ms = 8ms (> 7.5ms chunks deadline) without tripping optionalCancelled.
  const heavy = virtualFrames();
  let heavyRuns = 0;
  heavy.scheduler.enqueueTask({
    id: 'heavy-explicit', kind: 'chunk-build', priority: 'explicit', estimatedMs: 0.5,
    step() { heavyRuns++; return 'done'; },
  });
  heavy.begin();
  heavy.scheduler.runStage('sim', () => heavy.add(3));
  heavy.scheduler.runStage('present', () => heavy.add(5));
  assert.equal(heavy.scheduler.optionalCancelled, false);
  assert.equal(heavy.scheduler.drainBudget('chunks'), 0);
  heavy.begin();
  heavy.scheduler.runStage('sim', () => heavy.add(3));
  heavy.scheduler.runStage('present', () => heavy.add(5));
  assert.equal(heavy.scheduler.drainBudget('chunks'), 1);
  assert.equal(heavyRuns, 1);
});

test('driveStartupFrames completes even when every rAF arrives late on a busy main thread', async () => {
  let time = 12;
  const scheduler = createFrameBudgetScheduler({ now: () => time });
  let resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });
  let steps = 0;
  scheduler.enqueueTask({
    id: 'startup-chunk', kind: 'chunk-build', priority: 'explicit', estimatedMs: 0.5,
    step() {
      steps++;
      if (steps >= 2) {
        resolveReady('booted');
        return 'done';
      }
      return 'continue';
    },
  });
  const handles = new Map();
  let nextHandle = 1;
  const booting = driveStartupFrames(ready, {
    scheduler,
    requestFrame: fn => { const id = nextHandle++; handles.set(id, fn); return id; },
    cancelFrame: id => { handles.delete(id); },
  });
  for (let i = 0; i < 10 && handles.size; i++) {
    const [[id, run]] = handles;
    handles.delete(id);
    const raf = i * 16.6;
    time = raf + 12;
    run(raf);
    await new Promise(setImmediate);
  }
  assert.equal(await booting, 'booted');
  assert.equal(steps, 2);
  assert.equal(handles.size, 0);
});

const REGEX_PREFIX_KEYWORDS = new Set([
  'return', 'throw', 'case', 'default', 'delete', 'void', 'typeof',
  'await', 'yield', 'in', 'instanceof', 'new', 'else', 'do', 'of',
]);
function isIdentStart(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}
function isIdentPart(code) {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}
function isDigit(code) {
  return code >= 48 && code <= 57;
}
function isWhitespace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11 || code === 160;
}

function stripJsComments(source) {
  const len = source.length;
  const parts = [];
  let flushStart = 0;
  let i = 0, quote = 0, templateDepth = 0, expectRegex = true;
  const braceStack = [];
  while (i < len) {
    const code = source.charCodeAt(i);
    const next = i + 1 < len ? source.charCodeAt(i + 1) : 0;
    if (quote) {
      if (code === 92 /* \\ */ && i + 1 < len) { i += 2; continue; }
      if (quote === 96 /* ` */ && code === 36 /* $ */ && next === 123 /* { */) {
        braceStack.push(0); templateDepth++; quote = 0; expectRegex = true; i += 2; continue;
      }
      if (code === quote) { quote = 0; expectRegex = false; }
      i++; continue;
    }
    if (code === 47 /* / */ && next === 47 /* / */) {
      if (i > flushStart) parts.push(source.slice(flushStart, i));
      const start = i;
      while (i < len && source.charCodeAt(i) !== 10 /* \n */) i++;
      parts.push(' '.repeat(i - start));
      flushStart = i;
      continue;
    }
    if (code === 47 /* / */ && next === 42 /* * */) {
      if (i > flushStart) parts.push(source.slice(flushStart, i));
      const commentStart = i;
      i += 2;
      let runStart = commentStart;
      while (i < len && !(source.charCodeAt(i) === 42 && i + 1 < len && source.charCodeAt(i + 1) === 47)) {
        if (source.charCodeAt(i) === 10 /* \n */) {
          parts.push(' '.repeat(i - runStart), '\n');
          runStart = i + 1;
        }
        i++;
      }
      if (i < len) i += 2;
      if (i > runStart) parts.push(' '.repeat(i - runStart));
      flushStart = i;
      continue;
    }
    if (code === 47 /* / */ && expectRegex) {
      i++;
      let inCharClass = false;
      while (i < len) {
        const rc = source.charCodeAt(i);
        if (rc === 10 || rc === 13) break;
        i++;
        if (rc === 92 /* \\ */ && i < len) {
          const esc = source.charCodeAt(i);
          if (esc !== 10 && esc !== 13) { i++; continue; }
        }
        if (rc === 91 /* [ */ && !inCharClass) { inCharClass = true; continue; }
        if (rc === 93 /* ] */ && inCharClass) { inCharClass = false; continue; }
        if (rc === 47 /* / */ && !inCharClass) break;
      }
      while (i < len) {
        const fc = source.charCodeAt(i);
        if ((fc >= 65 && fc <= 90) || (fc >= 97 && fc <= 122)) i++;
        else break;
      }
      expectRegex = false;
      continue;
    }
    if (code === 39 /* ' */ || code === 34 /* " */ || code === 96 /* ` */) { quote = code; i++; continue; }
    if (templateDepth > 0) {
      if (code === 123 /* { */) braceStack[braceStack.length - 1]++;
      else if (code === 125 /* } */) {
        if (braceStack[braceStack.length - 1] === 0) { braceStack.pop(); templateDepth--; quote = 96; i++; continue; }
        braceStack[braceStack.length - 1]--;
      }
    }
    if (isWhitespace(code) || (code > 127 && /\s/.test(source[i]))) { i++; continue; }
    if ((code === 43 && next === 43) || (code === 45 && next === 45)) { i += 2; continue; }
    if (isIdentStart(code)) {
      const wordStart = i;
      i++;
      while (i < len && isIdentPart(source.charCodeAt(i))) i++;
      expectRegex = REGEX_PREFIX_KEYWORDS.has(source.slice(wordStart, i));
      continue;
    }
    if (isDigit(code) || (code === 46 /* . */ && isDigit(next))) {
      i++;
      while (i < len) {
        const nc = source.charCodeAt(i);
        if (isIdentPart(nc) || nc === 46) i++;
        else break;
      }
      expectRegex = false;
      continue;
    }
    expectRegex = code !== 41 /* ) */ && code !== 93 /* ] */;
    i++;
  }
  if (flushStart === 0) return source;
  if (flushStart < len) parts.push(source.slice(flushStart));
  return parts.join('');
}

// WP-1B owns startup wiring. Existing UI-local loops and the startup capability
// probes are also frozen here so none of these modules can add another frame driver.
const LEGACY_RAF_ALLOWLIST = new Map([
  ['app-map.mjs', ["if(!ui.mapFrame&&!ui.appSuspended&&!document.hidden&&visible('map-panel'))ui.mapFrame=requestAnimationFrame(()=>{"]],
  ['character-creator-v2.mjs', [
    'frame = previewWindow.requestAnimationFrame(animate);',
    'frame = previewWindow.requestAnimationFrame(animate);',
    "if(deferred&&typeof previewWindow?.requestAnimationFrame==='function'){",
    'disposeFrame=previewWindow.requestAnimationFrame(runNextStage);',
    'disposeFrame=previewWindow.requestAnimationFrame(runNextStage);',
  ]],
  ['home-shell.mjs', [
    "if (typeof win?.requestAnimationFrame === 'function') {",
    'rafId = win.requestAnimationFrame(() => {',
  ]],
  ['world.mjs', [
    "if (welcomeEntry && (frameScheduler || typeof startupWindow?.requestAnimationFrame === 'function')) {",
    "if(frameScheduler||typeof startupWindow?.requestAnimationFrame==='function')streaming.beginStartup(entry.key);",
  ]],
]);

function auditSourceBoundary(filename, source, legacyRaf = LEGACY_RAF_ALLOWLIST) {
  const normalized = filename.replaceAll('\\', '/');
  const needsWorkerCheck = normalized === 'chunk-worker.mjs';
  const hasRafToken = normalized !== 'app.mjs' && source.includes('requestAnimationFrame');
  const hasPointLightToken = source.includes('PointLight');
  // Stripping comments never synthesizes a contiguous identifier token that was
  // absent from the raw source, so files lacking all target tokens pass directly.
  if (!needsWorkerCheck && !hasRafToken && !hasPointLightToken) return;
  const code = stripJsComments(source);
  if (needsWorkerCheck) {
    assert.doesNotMatch(code, /\b(?:window|document)\s*(?:\?\.|[.\[])|['"`]three(?:[/\w.-]*)['"`]/);
  }
  if (hasRafToken) {
    const allowed = [...(legacyRaf.get(normalized) ?? [])];
    for (const line of code.split(/\r?\n/).filter(line => /\brequestAnimationFrame\b/.test(line))) {
      const match = allowed.indexOf(line.trim());
      assert.ok(match >= 0, `${normalized} adds an rAF reference: ${line.trim()}`);
      allowed.splice(match, 1);
    }
  }
  if (hasPointLightToken) {
    const lights = [...code.matchAll(/\bnew\s+(?:THREE\s*\.\s*)?PointLight\b/g)].length;
    assert.equal(lights, 0, `${normalized} adds a PointLight constructor`);
  }
}

test('source boundaries freeze existing rAF call sites and prohibit PointLight constructors', () => {
  const src = new URL('../src/', import.meta.url);
  for (const filename of readdirSync(src, { recursive: true }).filter(name => String(name).endsWith('.mjs'))) {
    const source = readFileSync(new URL(String(filename).replaceAll('\\', '/'), src), 'utf8');
    auditSourceBoundary(String(filename), source);
  }
});

test('source boundary guard allows frozen capability probes and rejects new rAF or PointLight usage', () => {
  // Positive: frozen world.mjs startup capability probes and comment-only mentions pass.
  assert.doesNotThrow(() => auditSourceBoundary('world.mjs', [
    "if (welcomeEntry && (frameScheduler || typeof startupWindow?.requestAnimationFrame === 'function')) {",
    "if(frameScheduler||typeof startupWindow?.requestAnimationFrame==='function')streaming.beginStartup(entry.key);",
  ].join('\n')));
  assert.doesNotThrow(() => auditSourceBoundary('app/hud-presenter.mjs', '/* zero PointLight, zero requestAnimationFrame */ export const x = 1;'));

  // Negative: any new rAF call or unfrozen reference in world.mjs or other modules is rejected.
  assert.throws(() => auditSourceBoundary('world.mjs', 'startupWindow.requestAnimationFrame(tick);'), /adds an rAF reference/);
  assert.throws(() => auditSourceBoundary('app/hud-presenter.mjs', 'const id = requestAnimationFrame(step);'), /adds an rAF reference/);
  // Negative: PointLight constructors are always rejected.
  assert.throws(() => auditSourceBoundary('world.mjs', 'const light = new THREE.PointLight(0xffffff, 1);'), /PointLight constructor/);
  assert.throws(() => auditSourceBoundary('app/hud-presenter.mjs', 'const light = new PointLight(0xffffff, 1);'), /PointLight constructor/);
  // Negative: regex literal containing // inside [...] does not swallow subsequent PointLight or rAF calls.
  assert.throws(() => auditSourceBoundary('app/hud-presenter.mjs', 'const r = /[//]/; new PointLight();'), /PointLight constructor/);
  assert.throws(() => auditSourceBoundary('app/hud-presenter.mjs', 'const r = /[//]/; requestAnimationFrame(fn);'), /adds an rAF reference/);
  assert.throws(() => auditSourceBoundary('app/hud-presenter.mjs', '/[//]/; new PointLight(); requestAnimationFrame(fn);'), /adds an rAF reference/);
  // Positive: division followed by line comment still strips the comment.
  assert.doesNotThrow(() => auditSourceBoundary('app/hud-presenter.mjs', 'const x = a / b; // new PointLight(); requestAnimationFrame(fn);'));
  // Negative: chunk-worker.mjs cannot touch DOM or three.
  assert.throws(() => auditSourceBoundary('chunk-worker.mjs', "import * as THREE from 'three';"));
  assert.throws(() => auditSourceBoundary('chunk-worker.mjs', 'const w = window.innerWidth;'));
});

test('WP-G4-INT unlocks ultra tier, wires G4 passes in order, keeps route-b/legacy zero-regression, and zeroes memory on dispose', async t => {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({ measureText: text => ({ width: text.length * 10 }) }, {
    get: (obj, key) => (key === 'getImageData' ? undefined : obj[key] ?? (() => gradient)),
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    key: '0_0',
    terrain: { resolution: 17, size: 128, heights: Array(289).fill(10) },
  }));
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  });

  let activeTarget = null;
  let capturedScene = null;
  let capturedCamera = null;
  let drawWidth = 640;
  let drawHeight = 360;
  let dpr = 1;
  const renderInfo = { calls: 0, triangles: 0 };
  const info = { render: renderInfo, autoReset: true, reset() { renderInfo.calls = 0; renderInfo.triangles = 0; } };
  const gl = {
    FRAMEBUFFER: 1,
    FRAMEBUFFER_COMPLETE: 2,
    getExtension: () => null,
    getParameter: () => false,
    checkFramebufferStatus: () => 2,
  };
  const hdrRendererFactory = () => ({
    shadowMap: {},
    xr: { enabled: false },
    autoClear: true,
    toneMapping: THREE.AgXToneMapping,
    toneMappingExposure: 1,
    info,
    capabilities: { getMaxAnisotropy: () => 1, maxSamples: 4 },
    extensions: { has: name => name === 'EXT_color_buffer_float' },
    state: { buffers: { depth: { getReversed: () => false } } },
    getContext: () => gl,
    getDrawingBufferSize: size => size.set(Math.round(drawWidth * dpr), Math.round(drawHeight * dpr)),
    getRenderTarget: () => activeTarget,
    setRenderTarget(target) { activeTarget = target; },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0),
    render(scene, camera) {
      if (info.autoReset) info.reset();
      renderInfo.calls++;
      if (!capturedScene && camera?.isPerspectiveCamera) {
        capturedScene = scene;
        capturedCamera = camera;
      }
    },
    clearDepth() {},
    setPixelRatio(ratio) { dpr = ratio; },
    setSize(w, h) { drawWidth = w; drawHeight = h; },
    dispose() {},
  });

  const canvas = {
    style: {},
    width: 640,
    height: 360,
    ownerDocument: { defaultView: { innerWidth: 640, innerHeight: 360, devicePixelRatio: 2 } },
  };
  const sourceModelFactory = options => createSourceModelKit({
    ...options,
    loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
  });
  const world = await createWorld({
    canvas,
    manifest: { schemaVersion: 1, start: { x: 64, z: 64 }, chunkSize: 128, chunks: { '0_0': 'spawn.json' } },
    pois: [],
    rendererFactory: hdrRendererFactory,
    sourceModelFactory,
    visualDetails: { canopyFoliage: false, streetPresence: false },
  });
  t.after(() => world.dispose());

  const countPointLights = () => {
    let count = 0;
    capturedScene?.traverse(obj => {
      if (obj?.isPointLight || obj?.type === 'PointLight') count++;
    });
    return count;
  };

  // 1. Default next-gen4-preview (default medium tier): G4 immediately active on startup without manual setArtProfile,
  //    TAA replaces MSAA, GI/TAA/WaterMicro/CityLife allocated, projection matrix restored, PointLight === 0
  assert.equal(world.debug.artLayerHost.getProfile().id, 'next-gen4-preview');
  assert.equal(world.debug.g4CinemaHud.isVisible(), false);
  world.setTime('day');
  world.setClockHour(11);
  world.setClockSuspended(true);
  world.setWeather('clear');
  world.update(0.05, {}, false);
  world.render();
  const projBeforeStartup = capturedCamera.projectionMatrix.clone();
  world.update(0.05, {}, false);
  world.render();
  assert.deepEqual(capturedCamera.projectionMatrix.elements, projBeforeStartup.elements);

  const startupG4Evidence = world.getSceneEvidence().colourPipeline.pipeline;
  assert.equal(startupG4Evidence.msaa, 0);
  assert.equal(startupG4Evidence.fxaa, false);
  assert.equal(startupG4Evidence.taa, true);
  assert.equal(startupG4Evidence.includesG4Bytes, false);
  assert.ok(startupG4Evidence.g4AllocatedBytes.total > 0);
  assert.ok(startupG4Evidence.g4AllocatedBytes.gi > 0);
  assert.ok(startupG4Evidence.g4AllocatedBytes.taa > 0);
  assert.ok(startupG4Evidence.g4AllocatedBytes.waterMicro > 0);
  assert.ok(startupG4Evidence.g4AllocatedBytes.cityLife > 0);
  assert.equal(countPointLights(), 0);

  // 2. Unlock ultra tier (no longer downgraded to high), staying on next-gen4-preview:
  //    all 6 G4 modules active in G4-a -> G4-b -> D3 -> G4-c order, projection matrix restored, PointLight === 0
  world.setQuality('ultra');
  assert.equal(world.getBetaRenderState().activeQuality, 'ultra');
  assert.equal(world.getBetaRenderState().dpr, 2);
  assert.equal(world.debug.qualityGovernor.getTierConfig().tier, 'ultra');
  assert.equal(world.debug.artLayerHost.getProfile().id, 'next-gen4-preview');
  const projBefore = capturedCamera.projectionMatrix.clone();
  world.update(0.05, {}, false);
  world.render();
  assert.deepEqual(capturedCamera.projectionMatrix.elements, projBefore.elements);

  const g4Evidence = world.getSceneEvidence().colourPipeline.pipeline;
  assert.equal(g4Evidence.msaa, 0);
  assert.equal(g4Evidence.fxaa, false);
  assert.equal(g4Evidence.taa, true);
  assert.equal(g4Evidence.includesG4Bytes, false);
  assert.ok(g4Evidence.g4AllocatedBytes.total > 0);
  assert.ok(g4Evidence.g4AllocatedBytes.gi > 0);
  assert.ok(g4Evidence.g4AllocatedBytes.volumetric > 0);
  assert.ok(g4Evidence.g4AllocatedBytes.taa > 0);
  assert.ok(g4Evidence.g4AllocatedBytes.cloudShadows > 0);
  assert.ok(g4Evidence.g4AllocatedBytes.waterMicro > 0);
  assert.ok(g4Evidence.g4AllocatedBytes.cityLife > 0);
  assert.equal(
    g4Evidence.g4AllocatedBytes.total,
    g4Evidence.g4AllocatedBytes.gi
      + g4Evidence.g4AllocatedBytes.volumetric
      + g4Evidence.g4AllocatedBytes.taa
      + g4Evidence.g4AllocatedBytes.cloudShadows
      + g4Evidence.g4AllocatedBytes.contactShadows
      + g4Evidence.g4AllocatedBytes.waterMicro
      + g4Evidence.g4AllocatedBytes.cityLife,
  );
  const giIdx = g4Evidence.passes.indexOf('afterScene:g4-simplified-gi');
  const volIdx = g4Evidence.passes.indexOf('afterScene:g4-volumetric-atmosphere');
  const cloudIdx = g4Evidence.passes.indexOf('afterScene:g4-cloud-shadows');
  const taaIdx = g4Evidence.passes.indexOf('beforeComposite:g4TaaTiltShift');
  assert.ok(giIdx >= 0 && volIdx > giIdx && cloudIdx > volIdx && taaIdx > cloudIdx,
    `Expected G4 pass order GI -> Volumetric -> CloudShadows -> TAA, got: ${JSON.stringify(g4Evidence.passes)}`);
  assert.equal(countPointLights(), 0);

  // 3. Rollback to route-b-2024 and legacy-gen1 restores 0 G4 bytes & disables TAA
  assert.equal(world.setArtProfile('route-b-2024'), 'route-b-2024');
  world.render();
  assert.equal(world.getSceneEvidence().colourPipeline.pipeline.includesG4Bytes, false);
  assert.equal(world.getSceneEvidence().colourPipeline.pipeline.g4AllocatedBytes.total, 0);
  assert.equal(world.getSceneEvidence().colourPipeline.pipeline.taa, false);
  assert.equal(countPointLights(), 0);

  assert.equal(world.setArtProfile('legacy-gen1'), 'legacy-gen1');
  world.render();
  assert.equal(world.getSceneEvidence().colourPipeline.pipeline.g4AllocatedBytes.total, 0);
  assert.equal(world.getSceneEvidence().colourPipeline.pipeline.taa, false);
  assert.equal(countPointLights(), 0);

  // 4. Re-enable next-gen4-preview, allocate G4 resources, then dispose() -> strictly 0 bytes
  world.setArtProfile('next-gen4-preview');
  world.render();
  assert.ok(world.getSceneEvidence().colourPipeline.pipeline.g4AllocatedBytes.total > 0);
  world.dispose();
  assert.deepEqual(world.getSceneEvidence().colourPipeline.pipeline.g4AllocatedBytes, {
    gi: 0, volumetric: 0, taa: 0, cloudShadows: 0, contactShadows: 0, waterMicro: 0, cityLife: 0, total: 0,
  });

  // 5. Explicit startup override to route-b-2024 / legacy-gen1 stays at 0 G4 bytes & TAA disabled
  for (const fallbackProfile of ['route-b-2024', 'legacy-gen1']) {
    const fallbackWorld = await createWorld({
      canvas,
      manifest: { schemaVersion: 1, start: { x: 64, z: 64 }, chunkSize: 128, chunks: { '0_0': 'spawn.json' } },
      pois: [],
      rendererFactory: hdrRendererFactory,
      sourceModelFactory,
      visualDetails: { canopyFoliage: false, streetPresence: false, artProfile: fallbackProfile },
    });
    assert.equal(fallbackWorld.debug.artLayerHost.getProfile().id, fallbackProfile);
    fallbackWorld.render();
    const fbEvidence = fallbackWorld.getSceneEvidence().colourPipeline.pipeline;
    assert.equal(fbEvidence.g4AllocatedBytes.total, 0);
    assert.equal(fbEvidence.taa, false);
    fallbackWorld.dispose();
  }
});
