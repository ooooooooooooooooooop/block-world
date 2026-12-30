import { createFrameBudgetScheduler } from './frame-budget.mjs';
import { createResourceRegistry } from './frame-metrics.mjs';
import { createChunkDecodeStepper } from './chunk-worker.mjs';
import { buildChunkGeometryPayload } from './chunk-geometry-kernel.mjs';

export const DEFAULT_PIPELINE_LIMITS = Object.freeze({
  useWorker: true,
  useSlicedPipeline: true,
  maxUploadBytesPerFrame: 512 * 1024,
  maxMaterialVariantsPerFrame: 1,
  sliceTargetMs: 0.5,
});

export const chunkPriorities = Object.freeze(['underfoot', 'explicit', 'near', 'visible', 'prefetch']);
const isUrgentPriority = priority => priority === 'underfoot' || priority === 'explicit';
const abortError = message => new DOMException(message, 'AbortError');

// Prepare Three's external-buffer representation without losing CPU attributes
// used by picking, collision and geometry merging. Only chunk-owned static
// buffers enter here. Context loss or a subsequent edit restores native upload.
export function createChunkBufferUploads(gl) {
  const live = new Set();
  const enrolled = new WeakSet();
  const types = new Map([[Float32Array, gl?.FLOAT], [Uint32Array, gl?.UNSIGNED_INT],
    [Int32Array, gl?.INT], [Uint16Array, gl?.UNSIGNED_SHORT], [Int16Array, gl?.SHORT],
    [Uint8Array, gl?.UNSIGNED_BYTE], [Uint8ClampedArray, gl?.UNSIGNED_BYTE], [Int8Array, gl?.BYTE]]);

  function queueBuffers(owner, attributes, queueUpload, geometry) {
    if (!gl?.bufferSubData || !owner || enrolled.has(owner)) return;
    enrolled.add(owner);
    const restores = [];
    let released = false;
    function release() {
      if (released) return;
      released = true;
      owner.removeEventListener('dispose', release);
      for (const restore of restores) restore();
      live.delete(release);
      enrolled.delete(owner);
    }
    live.add(release);
    owner.addEventListener('dispose', release);
    for (const [name, source] of attributes) {
      if (!source?.isBufferAttribute || source.isGLBufferAttribute || source.usage !== gl.STATIC_DRAW) continue;
      const { array } = source;
      const type = source.isFloat16BufferAttribute ? gl.HALF_FLOAT : types.get(array.constructor);
      if (type === undefined || !array.byteLength) continue;
      const dest = name === null ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
      const binding = name === null ? gl.ELEMENT_ARRAY_BUFFER_BINDING : gl.ARRAY_BUFFER_BINDING;
      const assign = value => {
        if (!geometry) owner[name] = value;
        else if (name === null) geometry.index = value;
        else geometry.attributes[name] = value;
      };
      let buffer, view;
      restores.push(() => {
        if (view) assign(source);
        if (buffer && !gl.isContextLost()) gl.deleteBuffer(buffer);
      });
      queueUpload({ bytes: array.byteLength, upload({ offset, bytes }) {
        if (released || gl.isContextLost()) return;
        const previous = gl.getParameter(binding);
        try {
          if (!buffer) {
            buffer = gl.createBuffer();
            if (!buffer) throw new Error('Cannot allocate chunk buffer');
            gl.bindBuffer(dest, buffer);
            gl.bufferData(dest, array.byteLength, gl.STATIC_DRAW);
          } else gl.bindBuffer(dest, buffer);
          gl.bufferSubData(dest, offset, new Uint8Array(array.buffer, array.byteOffset + offset, bytes));
        } finally { gl.bindBuffer(dest, previous); }
        if (offset + bytes !== array.byteLength) return;
        // WebGLAttributes consumes the same public fields as GLBufferAttribute.
        // The prototype retains Three's typed CPU getters and clone semantics.
        view = Object.assign(Object.create(source), { isGLBufferAttribute: true, buffer, type,
          elementSize: array.BYTES_PER_ELEMENT });
        Object.defineProperty(view, 'needsUpdate', { set(value) {
          if (value) { release(); source.needsUpdate = true; }
        } });
        assign(view);
        source.onUploadCallback();
      } });
    }
    // Three normally assumes external position buffers are GPU-only. Bounds
    // still use the authoritative CPU position data, including explicit refits.
    if (!geometry) return;
    const position = geometry.attributes.position;
    for (const method of ['computeBoundingBox', 'computeBoundingSphere']) {
      const original = geometry[method];
      geometry[method] = function () {
        const current = this.attributes.position;
        if (current?.isGLBufferAttribute) this.attributes.position = position;
        try { return original.call(this); } finally { if (current) this.attributes.position = current; }
      };
      restores.push(() => { geometry[method] = original; });
    }
  }
  return {
    queueGeometry(geometry, queue) {
      queueBuffers(geometry, [...Object.entries(geometry.attributes), [null, geometry.index]], queue, geometry);
    },
    queueInstances(mesh, queue) {
      queueBuffers(mesh, [['instanceMatrix', mesh.instanceMatrix], ['instanceColor', mesh.instanceColor]], queue);
    },
    reset() { for (const restore of live) restore(); },
  };
}

export function createChunkPipeline({
  scheduler = createFrameBudgetScheduler(),
  resourceRegistry = createResourceRegistry(),
  useWorker = DEFAULT_PIPELINE_LIMITS.useWorker,
  useSlicedPipeline = DEFAULT_PIPELINE_LIMITS.useSlicedPipeline,
  maxUploadBytesPerFrame = DEFAULT_PIPELINE_LIMITS.maxUploadBytesPerFrame,
  maxMaterialVariantsPerFrame = DEFAULT_PIPELINE_LIMITS.maxMaterialVariantsPerFrame,
  sliceTargetMs = DEFAULT_PIPELINE_LIMITS.sliceTargetMs,
  maxStarveYields = 6,
  createWorker = () => new Worker(new URL('./chunk-worker.mjs', import.meta.url), { type: 'module' }),
  workerTimeoutMs = 10000,
  maxWorkerRetries = 3,
  buildGeometry = false,
  geometryOptions = undefined,
  isCoverHidden = null,
  stageSteps = [],
  canStart = () => true,
  onStage,
  onPublish = (key, staged) => staged,
  onDetach = () => {},
  onRollback = () => {},
  onReset = null,
  onError = () => {},
} = {}) {
  if (![maxUploadBytesPerFrame, maxMaterialVariantsPerFrame].every(n => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(maxStarveYields) || maxStarveYields < 1 ||
      !Number.isSafeInteger(maxWorkerRetries) || maxWorkerRetries < 1 ||
      ![sliceTargetMs, workerTimeoutMs].every(n => Number.isFinite(n) && n > 0) ||
      !Array.isArray(stageSteps) ||
      stageSteps.some(step => typeof step !== 'function' && (typeof step !== 'string' || typeof onStage !== 'function'))) {
    throw new TypeError('Invalid chunk pipeline configuration');
  }
  const urgentSliceTargetMs = Math.max(sliceTargetMs, 2);
  const steps = [...stageSteps];
  const pending = new Map();
  const ready = new Map();
  const retiring = new Set();
  let worldGeneration = 0;
  // Globally unique request tokens, with the current token stored on each key.
  let nextRequestGeneration = 0;
  let closed = false;
  let resetting = false;
  let activeReset = null;
  let pumpingImmediately = false;
  let workerAllowed = useWorker;
  let worker;
  let workerJob;
  let workerTimer;
  let uploadFrame;
  const backgroundUpload = { bytes: 0, variants: 0 };
  const urgentUpload = { bytes: 0, variants: 0 };
  let workerFallbacks = 0;
  let workerFailures = 0;
  let degradedMainThreadDecodes = 0;
  let priorityPromotions = 0;
  let backgroundYields = 0;

  function hasUrgentDecodeWaiting(excludeEntry) {
    for (const other of pending.values()) {
      if (other === excludeEntry || !isUrgentPriority(other.priority)) continue;
      if (other.state === 'decoding' && !other.decoded && !other.forceLocalDecode) return true;
      if (other.state === 'queued' && other.source !== undefined) return true;
    }
    return false;
  }

  function hasUrgentCpuWork(excludeEntry) {
    for (const other of pending.values()) {
      if (other === excludeEntry || !isUrgentPriority(other.priority)) continue;
      if (other.state === 'decoding' || other.state === 'staging' || other.state === 'uploading') return true;
      if (other.state === 'queued' && other.source !== undefined) return true;
    }
    return false;
  }

  function shouldYieldToUrgent(entry, urgentExists) {
    if (isUrgentPriority(entry.priority) || !urgentExists) {
      entry.starveCount = 0;
      return false;
    }
    if (entry.starveCount < maxStarveYields) {
      entry.starveCount++;
      backgroundYields++;
      return true;
    }
    // Anti-starvation: allow one slice after maxStarveYields consecutive yields.
    entry.starveCount = 0;
    return false;
  }

  function dispatchNextDecode() {
    if (!workerAllowed || workerJob || closed || resetting) return false;
    let best = null;
    let bestRank = Infinity;
    for (const candidate of pending.values()) {
      if (candidate.state !== 'decoding' || candidate.decoded || candidate.forceLocalDecode) continue;
      const r = chunkPriorities.indexOf(candidate.priority);
      if (r < bestRank) {
        best = candidate;
        bestRank = r;
        if (bestRank === 0) break;
      }
    }
    if (!best) return false;
    if (!isUrgentPriority(best.priority) && hasUrgentDecodeWaiting(best)) return false;
    return dispatchDecode(best);
  }

  function current(entry) {
    return entry.worldGen === worldGeneration && pending.get(entry.key) === entry;
  }

  function report(error, entry) {
    onError(error, entry.key, entry.meta);
  }

  function closeWorker() {
    clearTimeout(workerTimer);
    const instance = worker;
    worker = undefined;
    workerJob = undefined;
    if (!instance) return;
    instance.onmessage = instance.onerror = instance.onmessageerror = null;
    instance.terminate();
    resourceRegistry.unregisterResource('worker', instance);
  }

  function fallbackWorker(failedEntry = workerJob) {
    if (failedEntry) failedEntry.forceLocalDecode = true;
    closeWorker();
    workerFallbacks++;
    workerFailures++;
    if (workerFailures >= maxWorkerRetries) {
      workerAllowed = false;
    }
  }

  function getWorker(entry) {
    if (worker) return worker;
    if (!workerAllowed) return null;
    try {
      const instance = createWorker();
      resourceRegistry.registerResource('worker', instance, { owner: 'chunk-pipeline' });
      worker = instance;
      instance.onmessage = ({ data }) => {
        const currentJob = workerJob;
        if (worker !== instance || !currentJob || data?.key !== currentJob.key ||
            data.worldGen !== currentJob.worldGen || data.requestGen !== currentJob.requestGen) return;
        clearTimeout(workerTimer);
        workerJob = undefined;
        if (current(currentJob)) {
          currentJob.decoded = data?.type === 'error'
            ? { ok: false, key: data.key, worldGen: data.worldGen, requestGen: data.requestGen, error: data.message ?? 'Worker error' }
            : data;
        }
        dispatchNextDecode();
        pumpImmediately();
      };
      instance.onerror = instance.onmessageerror = () => {
        if (worker !== instance) return;
        fallbackWorker(workerJob);
        dispatchNextDecode();
        pumpImmediately();
      };
      return instance;
    } catch {
      fallbackWorker(entry);
      return null;
    }
  }

  function dispatchDecode(entry) {
    const instance = getWorker(entry);
    if (!instance) return false;
    const raw = entry.raw;
    // Retain the input until the reply so a transport failure can retry locally.
    const binary = raw instanceof ArrayBuffer || raw instanceof Uint8Array;
    const payload = raw instanceof ArrayBuffer ? raw.slice(0) : binary ? new Uint8Array(raw) : raw;
    const transfer = payload instanceof ArrayBuffer ? [payload] : binary ? [payload.buffer] : [];
    workerJob = entry;
    workerTimer = setTimeout(() => {
      if (worker === instance && workerJob === entry) instance.onerror();
    }, workerTimeoutMs);
    try {
      const msg = { type: 'decode', payload, ...entry.identity };
      if (buildGeometry) {
        msg.includeGeometry = true;
        if (geometryOptions) msg.geometryOptions = geometryOptions;
      }
      instance.postMessage(msg, transfer);
      return workerJob === entry;
    } catch {
      if (worker === instance) fallbackWorker(entry);
      return false;
    }
  }

  function enqueue(entry) {
    scheduler.enqueueTask({
      id: entry, kind: 'chunk-fetch', priority: entry.priority, estimatedMs: sliceTargetMs,
      strictPriority: true, runnable: () => entry.source === undefined || canStart(entry.key, entry.priority),
      step: ctx => advance(entry, ctx),
      onCancel: reason => fail(entry, reason ?? abortError('Chunk task cancelled')),
    });
  }

  function beginLoad(entry) {
    const source = entry.source;
    entry.source = undefined;
    const value = typeof source === 'function' ? source(entry.controller.signal, entry.identity) : source;
    if (typeof value?.then === 'function') {
      Promise.resolve(value).then(raw => {
        if (!current(entry)) return;
        entry.raw = raw;
        entry.state = 'decoding';
        pumpImmediately();
      }, error => fail(entry, error));
      return;
    }
    entry.raw = value;
    entry.state = 'decoding';
  }

  // Callbacks are synchronous. A stage can return "continue" and keep its cursor
  // on staged; resource ownership and upload work must be declared before publishing.
  function advance(entry, ctx) {
    if (!current(entry)) return 'done';
    entry.advancing = true;
    try {
      switch (entry.state) {
        case 'queued':
          if (entry.source !== undefined) beginLoad(entry);
          if (entry.state === 'queued') ctx.defer();
          ctx.setKind('chunk-decode-dispatch');
          return 'continue';
        case 'decoding':
          return decodeStep(entry, ctx);
        case 'staging':
          return stageStep(entry, ctx);
        case 'uploading':
          return uploadStep(entry, ctx);
        default:
          throw new Error(`Unexpected chunk state: ${entry.state}`);
      }
    } catch (error) {
      fail(entry, error);
      return 'done';
    } finally {
      entry.advancing = false;
      if (entry.failure) rollback(entry);
    }
  }

  function decodeStep(entry, ctx) {
    if (!entry.decoded && workerAllowed && !entry.forceLocalDecode) {
      if (!workerJob && shouldYieldToUrgent(entry, hasUrgentDecodeWaiting(entry))) {
        ctx.defer();
        return 'continue';
      }
      if (workerJob || dispatchDecode(entry)) {
        ctx.defer();
        return 'continue';
      }
    }
    if (!entry.decoded) {
      if (shouldYieldToUrgent(entry, hasUrgentCpuWork(entry))) {
        ctx.defer();
        return 'continue';
      }
      if (!entry.decodeStepper) {
        entry.decodeStepper = createChunkDecodeStepper(entry.raw, entry.identity);
        degradedMainThreadDecodes++;
        ctx.setKind('chunk-decode-fallback');
        return 'continue';
      }
      entry.decoded = entry.decodeStepper.step();
      if (!entry.decoded) {
        // The raw parse can have a much longer tail than the validation batches.
        ctx.setKind('chunk-decode-fallback-validation');
        return 'continue';
      }
      entry.decodeStepper = undefined;
    }
    entry.raw = undefined;
    if (!entry.decoded.ok) throw new Error(entry.decoded.error);
    if (buildGeometry && !entry.decoded.geometry) {
      const built = buildChunkGeometryPayload(entry.decoded, geometryOptions);
      const { transferables: _t, ...geometry } = built;
      entry.decoded.geometry = geometry;
    }
    entry.state = 'staging';
    ctx.setKind('chunk-stage');
    return 'continue';
  }

  function stageStep(entry, ctx) {
    if (shouldYieldToUrgent(entry, hasUrgentCpuWork(entry))) {
      ctx.defer();
      return 'continue';
    }
    const step = steps[entry.stageIndex];
    if (step !== undefined) {
      const targetSliceMs = isUrgentPriority(entry.priority) ? urgentSliceTargetMs : sliceTargetMs;
      const args = {
        ...ctx, key: entry.key, meta: entry.meta, signal: entry.controller.signal,
        decoded: entry.decoded, staged: entry.staged,
        sliceDeadline: Math.min(ctx.deadline, ctx.now() + targetSliceMs),
        trackResource: resource => trackResource(entry, resource),
        queueUpload: upload => queueUpload(entry, upload),
      };
      const result = typeof step === 'function' ? step(args) : onStage(step, args);
      if (result === 'cancel') throw abortError('Chunk staging cancelled');
      if (result === 'continue') return 'continue';
      if (result !== undefined && result !== 'done') throw new Error('Invalid chunk stage result');
      entry.stageIndex++;
    }
    if (entry.stageIndex === steps.length) {
      entry.state = 'uploading';
      ctx.setKind(entry.uploads.length ? 'chunk-upload' : 'chunk-publish');
    }
    return 'continue';
  }

  function trackResource(entry, resource) {
    const { kind, id, bytes, release } = resource;
    if (typeof release !== 'function') throw new TypeError('Chunk resource requires a release function');
    resourceRegistry.registerResource(kind, id, { owner: entry.meta.owner, bytes });
    entry.resources.push({ kind, id, release });
  }

  function queueUpload(entry, { bytes = 0, materialVariants = 0, upload }) {
    if (![bytes, materialVariants].every(n => Number.isSafeInteger(n) && n >= 0) ||
        typeof upload !== 'function' || bytes + materialVariants === 0) {
      throw new TypeError('Invalid chunk upload descriptor');
    }
    entry.uploads.push({ bytes, materialVariants, upload, offset: 0, materialOffset: 0 });
  }

  function uploadStep(entry, ctx) {
    if (!entry.uploads[entry.uploadIndex]) return publish(entry);
    if (shouldYieldToUrgent(entry, hasUrgentCpuWork(entry))) {
      ctx.defer();
      return 'continue';
    }
    const coverHidden = typeof isCoverHidden === 'function' ? Boolean(isCoverHidden()) : Boolean(isCoverHidden);
    const urgent = coverHidden || isUrgentPriority(entry.priority);
    const targetSliceMs = urgent ? urgentSliceTargetMs : sliceTargetMs;
    const deadline = coverHidden ? ctx.deadline : Math.min(ctx.deadline, ctx.now() + targetSliceMs);
    const maxDescriptors = urgent ? Infinity : 32;
    let processed = 0;
    while (processed < maxDescriptors && ctx.now() < deadline && current(entry) && !entry.controller.signal.aborted) {
      if (!advanceUpload(entry.uploads[entry.uploadIndex], ctx, entry.identity, urgent, coverHidden)) break;
      processed++;
      if (++entry.uploadIndex === entry.uploads.length) {
        ctx.setKind('chunk-publish');
        break;
      }
    }
    return 'continue';
  }

  function advanceUpload(part, ctx, identity, urgent = false, coverHidden = false) {
    if (uploadFrame !== ctx.frameId) {
      uploadFrame = ctx.frameId;
      backgroundUpload.bytes = backgroundUpload.variants = urgentUpload.bytes = urgentUpload.variants = 0;
    }
    const remainingBytes = part.bytes - part.offset;
    const remainingVariants = part.materialVariants - part.materialOffset;
    // Waiting destinations share a larger allowance. Page rebuilds and all
    // speculative chunks continue to share the ordinary roaming allowance.
    const ledger = urgent ? urgentUpload : backgroundUpload;
    const multiplier = coverHidden ? Infinity : (urgent ? 64 : 1);
    const materialVariants = useSlicedPipeline && !coverHidden ?
      Math.min(remainingVariants, maxMaterialVariantsPerFrame * multiplier - ledger.variants) : remainingVariants;
    const availableBytes = coverHidden ? remainingBytes : (!urgent && remainingVariants > materialVariants ? 0 : maxUploadBytesPerFrame * multiplier - ledger.bytes);
    const bytes = useSlicedPipeline && !coverHidden ? Math.min(remainingBytes, availableBytes) : remainingBytes;
    if (!bytes && !materialVariants) {
      ctx.defer();
      return false;
    }
    ledger.bytes += bytes;
    ledger.variants += materialVariants;
    const result = part.upload({
      offset: part.offset, bytes, materialOffset: part.materialOffset, materialVariants,
      ...identity, deadline: Math.min(ctx.deadline, ctx.now() + sliceTargetMs),
    });
    if (result && typeof result.then === 'function') throw new TypeError('Chunk upload must be synchronous');
    part.offset += bytes;
    part.materialOffset += materialVariants;
    return part.offset === part.bytes && part.materialOffset === part.materialVariants;
  }

  function publish(entry) {
    const previous = ready.get(entry.key);
    entry.publication = { ...entry.meta, previous: previous?.value };
    const value = onPublish(entry.key, entry.staged, entry.publication);
    if (value && typeof value.then === 'function') throw new TypeError('Chunk publish must be synchronous');
    if (!current(entry)) return 'done';
    entry.value = value;
    entry.state = 'ready';
    entry.publication = entry.decoded = entry.uploads = undefined;
    pending.delete(entry.key);
    ready.set(entry.key, entry);
    entry.resolve(value);
    // onPublish swaps the scene/index handles. The previous entry now needs only release.
    if (previous) retire(previous);
    return 'done';
  }

  function fail(entry, reason) {
    if (pending.get(entry.key) !== entry) return;
    pending.delete(entry.key);
    entry.failure = reason instanceof Error ? reason : new Error('Chunk operation failed', { cause: reason });
    entry.state = 'retiring';
    entry.controller.abort(entry.failure);
    entry.reject(entry.failure);
    scheduler.cancelTask(entry);
    if (!entry.advancing) rollback(entry);
  }

  function rollback(entry) {
    entry.raw = entry.source = entry.decodeStepper = entry.decoded = entry.uploads = undefined;
    try {
      // The integration reverses any partial scene/index swap using this version's
      // staged handles and previous value. The pipeline still owns resource release.
      onRollback(entry.key, entry.staged, entry.publication ?? entry.meta, entry.failure);
    } catch (error) {
      report(error, entry);
    } finally {
      entry.publication = undefined;
      retire(entry);
    }
  }

  function releaseOne(job) {
    const idx = job.index++;
    const resource = job.resources[idx];
    if (!resource) return;
    job.resources[idx] = null;
    try {
      const result = resource.release();
      if (result && typeof result.then === 'function') throw new TypeError('Chunk release must be synchronous');
      resourceRegistry.unregisterResource(resource.kind, resource.id);
    } catch (error) {
      job.errors.push(error);
    }
  }

  function finishRetirement(job) {
    retiring.delete(job);
    job.entry.state = 'disposed';
    if (job.errors.length) {
      const error = new AggregateError(job.errors, 'Chunk release failed');
      job.reject(error);
      report(error, job.entry);
    } else {
      job.resolve();
    }
  }

  function retire(entry) {
    entry.state = 'retiring';
    const resources = entry.resources;
    entry.resources = [];
    entry.staged = undefined;
    if (!resources.length) {
      entry.state = 'disposed';
      return Promise.resolve();
    }
    const { promise, resolve, reject } = Promise.withResolvers();
    // Automatic rollback/replacement retirement also reports through onError.
    promise.catch(() => {});
    const job = { entry, resources, index: 0, errors: [], promise, resolve, reject };
    retiring.add(job);
    if (useSlicedPipeline && !closed) {
      scheduler.enqueueTask({
        id: job, kind: 'chunk-release', priority: 'dispose', estimatedMs: sliceTargetMs,
        runnable: entry.releaseReady,
        step(ctx) {
          const budgetEnd = Math.min(ctx.deadline, ctx.now() + sliceTargetMs);
          for (let i = 0; i < 32 && job.index < resources.length; i++) {
            releaseOne(job);
            if (ctx.now() >= budgetEnd) break;
          }
          if (job.index < resources.length) return 'continue';
          finishRetirement(job);
          return 'done';
        },
      });
    } else {
      while (job.index < resources.length) releaseOne(job);
      finishRetirement(job);
    }
    return promise;
  }

  function pumpImmediately() {
    if (useSlicedPipeline || pumpingImmediately || resetting || closed) return;
    pumpingImmediately = true;
    try {
      for (const entry of pending.values()) {
        let deferred = false;
        const ctx = {
          frameId: undefined, deadline: Infinity, now: () => performance.now(),
          defer: () => { deferred = true; },
          setKind: () => {},
        };
        while (!deferred && advance(entry, ctx) === 'continue') {}
      }
    } finally {
      pumpingImmediately = false;
    }
  }

  // source is a payload, a promise, or a loader accepting (AbortSignal, identity).
  const diagnostics = [];
  function recordPipelineDiag(entry, { cancelReason = null, ready = false, groundHit = null } = {}) {
    if (diagnostics.length >= 128) diagnostics.shift();
    diagnostics.push(Object.freeze({
      key: entry.key,
      generation: entry.requestGen,
      consumers: Object.freeze([...(entry.consumers ?? [])]),
      cancelReason,
      ready: Boolean(ready),
      groundHit,
    }));
  }

  function requestChunk(key, source, { priority = 'visible', explicit = false, replace = false, consumer = 'default' } = {}) {
    if (closed || resetting) return Promise.reject(abortError('Chunk pipeline is closing or resetting'));
    if (explicit && priority !== 'underfoot') priority = 'explicit';
    if (!chunkPriorities.includes(priority)) throw new TypeError('Invalid chunk priority');
    const existing = pending.get(key);
    if (existing) {
      existing.consumers.add(consumer);
      if (chunkPriorities.indexOf(priority) < chunkPriorities.indexOf(existing.priority)) {
        existing.priority = priority;
        existing.starveCount = 0;
        priorityPromotions++;
        scheduler.setTaskPriority(existing, priority);
        if (existing.state === 'decoding' && !existing.decoded && !existing.forceLocalDecode && workerAllowed && !workerJob) {
          dispatchDecode(existing);
        }
      }
      return existing.promise;
    }
    const resident = ready.get(key);
    if (resident?.state === 'retiring' || (resident && resident.worldGen !== worldGeneration)) {
      return Promise.reject(new Error('Previous chunk detachment is incomplete'));
    }
    if (resident && !replace) return Promise.resolve(resident.value);
    if (source === undefined) return Promise.reject(new TypeError('Chunk source is required'));
    if (typeof source?.then === 'function') {
      source = Promise.resolve(source);
      source.catch(() => {}); // A supplied promise may reject before its first budgeted slice.
    }
    const identity = { key, worldGen: worldGeneration, requestGen: ++nextRequestGeneration };
    const entry = {
      ...identity, identity, meta: { ...identity, owner: Symbol(key) },
      consumers: new Set([consumer]),
      state: 'queued', source, priority, starveCount: 0, staged: {}, resources: [], uploads: [],
      stageIndex: 0, uploadIndex: 0, controller: new AbortController(), ...Promise.withResolvers(),
    };
    entry.promise.then(
      val => recordPipelineDiag(entry, { ready: true, groundHit: Boolean(val) }),
      () => {},
    );
    pending.set(key, entry);
    if (useSlicedPipeline) enqueue(entry);
    else pumpImmediately();
    return entry.promise;
  }

  function cancelChunk(key, reason = abortError('Chunk request cancelled'), { interruptDecode = false, consumer = null, force = false } = {}) {
    const entry = pending.get(key);
    if (!entry) return false;
    if (consumer && !force) {
      entry.consumers.delete(consumer);
      if (entry.consumers.size > 0) return false;
    }
    recordPipelineDiag(entry, {
      cancelReason: typeof reason === 'string' ? reason : (reason?.message ?? 'cancelled'),
      ready: false,
      groundHit: false,
    });
    if (interruptDecode && workerJob === entry) closeWorker();
    fail(entry, reason);
    return true;
  }

  function retireChunk(key, resources = []) {
    const entry = ready.get(key);
    if (!entry || entry.state === 'retiring') {
      cancelChunk(key, abortError('Chunk retired'));
      return Promise.resolve();
    }
    const idsByKind = new Map();
    const additional = [];
    for (const resource of [...entry.resources, ...resources]) {
      const { kind, id, release } = resource;
      if (kind == null || id == null || typeof release !== 'function') {
        throw new TypeError('Invalid chunk retirement resource');
      }
      if (!idsByKind.has(kind)) idsByKind.set(kind, new Set());
      const ids = idsByKind.get(kind);
      if (!ids.has(id)) {
        ids.add(id);
        additional.push(resource);
      }
    }
    // Detachment must be atomic and synchronous. Keep the ready entry available
    // for retry if the integration throws before committing the detach.
    entry.state = 'retiring';
    try {
      cancelChunk(key, abortError('Chunk retired'));
      const result = onDetach(key, entry.value, entry.meta);
      if (result && typeof result.then === 'function') throw new TypeError('Chunk detach must be synchronous');
      if (typeof result === 'function') entry.releaseReady = result;
    } catch (error) {
      entry.state = 'ready';
      throw error;
    }
    ready.delete(key);
    entry.resources = additional;
    return retire(entry);
  }

  // Invalidation and detachment happen synchronously. Keep driving frames while
  // awaiting the retirement promise, or use dispose() for immediate teardown.
  function resetWorld(reason = abortError('Chunk world generation changed')) {
    if (resetting && activeReset) return activeReset;
    resetting = true;
    const { promise, resolve, reject } = Promise.withResolvers();
    activeReset = promise;
    try {
      worldGeneration++;
      for (const entry of [...pending.values()]) fail(entry, reason);
      closeWorker();
      const detaching = [...ready.keys()].map(async key => retireChunk(key));
      onReset?.();
      Promise.all([...detaching, ...[...retiring].map(job => job.promise)]).then(resolve, reject);
    } catch (error) {
      reject(error);
    } finally {
      resetting = false;
      promise.finally(() => {
        if (activeReset === promise) activeReset = null;
      }).catch(() => {});
    }
    return promise;
  }

  function dispose() {
    closed = true;
    const reset = resetWorld(abortError('Chunk pipeline closed'));
    for (const job of [...retiring]) {
      scheduler.cancelTask(job);
      while (job.index < job.resources.length) releaseOne(job);
      finishRetirement(job);
    }
    return reset;
  }

  return {
    scheduler, resourceRegistry, requestChunk, cancelChunk, retireChunk, resetWorld, dispose,
    createUploadBatch() {
      const batch = { uploads: [] };
      let index = 0;
      return {
        queueUpload: descriptor => queueUpload(batch, descriptor),
        get pending() { return index < batch.uploads.length; },
        step(ctx) { if (advanceUpload(batch.uploads[index], ctx)) index++; },
      };
    },
    reprioritize(key, priority) {
      const entry = pending.get(key);
      if (!entry || !chunkPriorities.includes(priority)) return false;
      const promoted = chunkPriorities.indexOf(priority) < chunkPriorities.indexOf(entry.priority);
      entry.priority = priority;
      if (promoted) {
        entry.starveCount = 0;
        priorityPromotions++;
      }
      const ok = scheduler.setTaskPriority(entry, priority);
      if (promoted && entry.state === 'decoding' && !entry.decoded && !entry.forceLocalDecode && workerAllowed && !workerJob) {
        dispatchDecode(entry);
      }
      return ok;
    },
    getPendingPriority: key => pending.get(key)?.priority ?? null,
    getDiagnostics: () => diagnostics.slice(),
    getState: key => pending.get(key)?.state ?? ready.get(key)?.state ??
      ([...retiring].some(job => job.entry.key === key) ? 'retiring' : 'disposed'),
    get worldGeneration() { return worldGeneration; },
    get workerFallbacks() { return workerFallbacks; },
    get degradedMainThreadDecodes() { return degradedMainThreadDecodes; },
    get priorityPromotions() { return priorityPromotions; },
    get backgroundYields() { return backgroundYields; },
  };
}
