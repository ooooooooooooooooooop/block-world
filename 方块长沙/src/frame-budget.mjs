import { createFrameMetrics } from './frame-metrics.mjs';

export const DEFAULT_FRAME_BUDGET_MS = 16.6;
export const DEFAULT_STAGE_QUOTAS_MS = Object.freeze({
  sim: 3.5, present: 2, chunks: 2, render: 5, ui: 1.1, headroom: 3,
});

const stageOrder = ['sim', 'present', 'chunks', 'render', 'ui'];
const ranks = new Map([
  ['explicit', 0], ['underfoot', 0], ['near', 1], ['visible', 2], ['prefetch', 3], ['dispose', 4],
]);
const timeToleranceMs = 1e-9;

// Intrusive min-heap helpers (zero allocations, O(log N) push/pop/remove).
function heapSiftUp(items, idx, keyProp, idxProp) {
  const item = items[idx];
  const key = item[keyProp];
  while (idx > 0) {
    const parentIdx = (idx - 1) >> 1;
    const parent = items[parentIdx];
    if (parent[keyProp] <= key) break;
    items[idx] = parent;
    parent[idxProp] = idx;
    idx = parentIdx;
  }
  items[idx] = item;
  item[idxProp] = idx;
}

function heapSiftDown(items, idx, keyProp, idxProp) {
  const len = items.length;
  const item = items[idx];
  const key = item[keyProp];
  const half = len >> 1;
  while (idx < half) {
    let childIdx = (idx << 1) + 1;
    let child = items[childIdx];
    const rightIdx = childIdx + 1;
    if (rightIdx < len && items[rightIdx][keyProp] < child[keyProp]) {
      childIdx = rightIdx;
      child = items[rightIdx];
    }
    if (key <= child[keyProp]) break;
    items[idx] = child;
    child[idxProp] = idx;
    idx = childIdx;
  }
  items[idx] = item;
  item[idxProp] = idx;
}

function heapPush(items, item, keyProp, idxProp) {
  const idx = items.length;
  items.push(item);
  item[idxProp] = idx;
  heapSiftUp(items, idx, keyProp, idxProp);
}

function heapPop(items, keyProp, idxProp) {
  const len = items.length;
  if (len === 0) return undefined;
  const top = items[0];
  top[idxProp] = -1;
  const last = items.pop();
  if (len > 1) {
    items[0] = last;
    last[idxProp] = 0;
    heapSiftDown(items, 0, keyProp, idxProp);
  }
  return top;
}

function heapRemove(items, item, keyProp, idxProp) {
  const idx = item[idxProp];
  if (idx < 0 || idx >= items.length || items[idx] !== item) return;
  item[idxProp] = -1;
  const last = items.pop();
  if (idx < items.length) {
    items[idx] = last;
    last[idxProp] = idx;
    if (idx > 0 && last[keyProp] < items[(idx - 1) >> 1][keyProp]) {
      heapSiftUp(items, idx, keyProp, idxProp);
    } else {
      heapSiftDown(items, idx, keyProp, idxProp);
    }
  }
}

function createOrderHeap() {
  return { items: [], minEst: Infinity };
}

function orderHeapPush(heap, task, idxProp) {
  if (task.estimatedMs < heap.minEst) heap.minEst = task.estimatedMs;
  heapPush(heap.items, task, 'order', idxProp);
}

function orderHeapRemove(heap, task, idxProp) {
  heapRemove(heap.items, task, 'order', idxProp);
  if (heap.items.length === 0) heap.minEst = Infinity;
}

function createStageBuckets() {
  // Slots: 0 -> rank -1 (underfoot), 1 -> rank 0, 2 -> rank 0.5, 3 -> rank 1,
  // 4 -> rank 2, 5 -> rank 3, 6 -> rank 4 (dispose).
  // Separate prefetch sub-heaps allow O(1) skipping when degradation === 2.
  const regular = [];
  const prefetch = [];
  for (let i = 0; i < 7; i++) {
    regular.push(createOrderHeap());
    prefetch.push(i >= 1 && i <= 5 ? createOrderHeap() : null);
  }
  return {
    regular,
    prefetch,
    disposeHeap: createOrderHeap(),
    promotionHeap: [],
    publishTasks: new Set(),
    lastTime: -Infinity,
  };
}

export function createFrameBudgetScheduler({
  enabled = true,
  now = () => performance.now(),
  frameBudgetMs = DEFAULT_FRAME_BUDGET_MS,
  quotas = {},
  metrics = createFrameMetrics(),
  agingMs = 250,
  starvationMs = agingMs * 8,
  maxSlicesPerDrain = 64,
  maxCommitsPerFrame = 1,
  traceLimit = 64,
} = {}) {
  const limits = { ...DEFAULT_STAGE_QUOTAS_MS, ...quotas };
  if (![frameBudgetMs, agingMs, starvationMs].every(n => Number.isFinite(n) && n > 0) ||
      !Object.values(limits).every(n => Number.isFinite(n) && n >= 0) ||
      !Number.isSafeInteger(maxSlicesPerDrain) || maxSlicesPerDrain < 1 ||
      !Number.isSafeInteger(maxCommitsPerFrame) || maxCommitsPerFrame < 1 ||
      !Number.isSafeInteger(traceLimit) || traceLimit < 0) {
    throw new RangeError('Invalid frame budget configuration');
  }
  const tasks = new Map();
  const ageHeap = [];
  const stageBuckets = Object.fromEntries(stageOrder.map(s => [s, createStageBuckets()]));
  const deferredTasks = [];
  const skippedA = [];
  const skippedB = [];
  const traces = [];
  let frame;
  let frameId = 0;
  let sequence = 0;
  let renderReservation = limits.render;
  let debtStreak = 0;
  let recovery = 0;
  let degradation = 0;
  let memoryPressure = false;
  const urgentStarvedFrames = {};

  function computeRankSlotAndPromote(task, time) {
    if (task.priority === 'underfoot') return { slot: 0, promoteAt: Infinity };
    const baseRank = ranks.get(task.priority);
    if (baseRank === 0) return { slot: 1, promoteAt: Infinity };
    const age = Math.max(0, time - task.createdAt);
    if (task.strictPriority) {
      if (baseRank > 1) {
        if (age >= starvationMs) return { slot: 2, promoteAt: Infinity };
        let promoteAt = task.createdAt + starvationMs;
        if (promoteAt <= time) promoteAt = time + Math.max(1e-9, Math.abs(time) * 1e-12);
        return { slot: baseRank + 2, promoteAt };
      }
      return { slot: 3, promoteAt: Infinity };
    }
    const steps = Math.floor(age / agingMs);
    const effRank = Math.max(0, baseRank - steps);
    if (effRank === 0) return { slot: 1, promoteAt: Infinity };
    let promoteAt = task.createdAt + (steps + 1) * agingMs;
    if (promoteAt <= time) promoteAt = time + Math.max(1e-9, Math.abs(time) * 1e-12);
    return { slot: effRank + 2, promoteAt };
  }

  function bucketFor(stageState, slot, isPrefetch) {
    return (isPrefetch && stageState.prefetch[slot]) ? stageState.prefetch[slot] : stageState.regular[slot];
  }

  function insertIntoStageActive(task, time) {
    const stageState = stageBuckets[task.stage];
    const refTime = Number.isFinite(time) ? time : (stageState.lastTime > -Infinity ? stageState.lastTime : task.createdAt);
    const { slot, promoteAt } = computeRankSlotAndPromote(task, refTime);
    const isPrefetch = task.priority === 'prefetch';
    const heap = bucketFor(stageState, slot, isPrefetch);
    task._slot = slot;
    task._isPrefetch = isPrefetch;
    task._heap = heap;
    orderHeapPush(heap, task, '_rankIdx');
    if (promoteAt < Infinity) {
      task._promoteAt = promoteAt;
      heapPush(stageState.promotionHeap, task, '_promoteAt', '_promoIdx');
    } else {
      task._promoteAt = Infinity;
      task._promoIdx = -1;
    }
    if (task.priority === 'dispose') {
      orderHeapPush(stageState.disposeHeap, task, '_dispIdx');
    } else {
      task._dispIdx = -1;
    }
  }

  function removeFromStageActive(task) {
    const stageState = stageBuckets[task.stage];
    if (task._heap) {
      orderHeapRemove(task._heap, task, '_rankIdx');
      task._heap = null;
    }
    if (task._promoIdx >= 0) {
      heapRemove(stageState.promotionHeap, task, '_promoteAt', '_promoIdx');
    }
    if (task._dispIdx >= 0) {
      orderHeapRemove(stageState.disposeHeap, task, '_dispIdx');
    }
    task._slot = -1;
  }

  function restoreDeferredTasks(time) {
    const n = deferredTasks.length;
    if (n === 0) return;
    for (let i = 0; i < n; i++) {
      const task = deferredTasks[i];
      task._deferred = false;
      if (!task._removed) insertIntoStageActive(task, time);
    }
    deferredTasks.length = 0;
  }

  function syncStageAging(stageState, stage, time) {
    if (time < stageState.lastTime) {
      // Clock moved backwards (e.g., synthetic test clock); re-bucket active tasks cleanly.
      for (const task of tasks.values()) {
        if (task.stage !== stage || task._deferred) continue;
        removeFromStageActive(task);
      }
      stageState.lastTime = time;
      for (const task of tasks.values()) {
        if (task.stage !== stage || task._deferred) continue;
        insertIntoStageActive(task, time);
      }
      return;
    }
    stageState.lastTime = time;
    const promo = stageState.promotionHeap;
    while (promo.length > 0 && promo[0]._promoteAt <= time) {
      const task = heapPop(promo, '_promoteAt', '_promoIdx');
      const { slot, promoteAt } = computeRankSlotAndPromote(task, time);
      if (slot !== task._slot) {
        if (task._heap) orderHeapRemove(task._heap, task, '_rankIdx');
        const nextHeap = bucketFor(stageState, slot, task._isPrefetch);
        task._slot = slot;
        task._heap = nextHeap;
        orderHeapPush(nextHeap, task, '_rankIdx');
      }
      if (promoteAt < Infinity) {
        task._promoteAt = promoteAt;
        heapPush(promo, task, '_promoteAt', '_promoIdx');
      } else {
        task._promoteAt = Infinity;
      }
    }
  }

  function beginFrame(rafTimestamp = now()) {
    const started = now();
    if (frame) {
      if (frame.indebted) {
        debtStreak++;
        recovery = 0;
        if (debtStreak >= 2) degradation = 2;
      } else {
        debtStreak = 0;
        if (degradation && ++recovery >= 2) {
          degradation--;
          recovery = 0;
        }
      }
    }
    const timestamp = Math.min(rafTimestamp, started);
    renderReservation = Math.max(limits.render, metrics.renderP95());
    metrics.beginFrame(timestamp, started - timestamp);
    frame = {
      id: ++frameId, deadline: timestamp + frameBudgetMs, spent: {}, ranInStage: {}, p95: new Map(),
      commits: 0, optionalCancelled: false, indebted: enabled && started - timestamp >= frameBudgetMs,
    };
    restoreDeferredTasks(started);
    observeAge(started);
    return frame.id;
  }

  function observeAge(time) {
    const maxAge = ageHeap.length > 0 ? Math.max(0, time - ageHeap[0].createdAt) : 0;
    metrics.recordTaskAge(maxAge);
  }

  function stageDeadline(stage, started) {
    const stageIndex = stageOrder.indexOf(stage);
    if (!frame || stageIndex < 0) throw new Error(`No active budget for stage ${stage}`);
    if (!enabled) return Infinity;
    let reserved = limits.headroom;
    for (let i = stageIndex + 1; i < stageOrder.length; i++) {
      const later = stageOrder[i];
      const quota = later === 'render' ? renderReservation : limits[later];
      reserved += Math.max(0, quota - (frame.spent[later] ?? 0));
    }
    const quota = stage === 'render' ? renderReservation : limits[stage];
    return Math.min(frame.deadline - reserved, started + quota - (frame.spent[stage] ?? 0));
  }

  function recordStage(stage, started, deadline) {
    const ended = now();
    const elapsed = Math.max(0, ended - started);
    const overflow = Math.max(0, ended - Math.max(deadline, started));
    frame.spent[stage] = (frame.spent[stage] ?? 0) + elapsed;
    metrics.recordStage(stage, elapsed, overflow);
    if (overflow > timeToleranceMs) {
      frame.indebted = true;
      if (stage === 'sim') frame.optionalCancelled = true;
    }
  }

  function runStage(stage, fn, { optional = stage === 'chunks' } = {}) {
    const started = now();
    const deadline = stageDeadline(stage, started);
    if (enabled && optional && (frame.optionalCancelled || deadline <= started)) return;
    try {
      return fn();
    } finally {
      recordStage(stage, started, deadline);
    }
  }

  function enqueueTask({
    id, kind, priority = 'visible', step, onCancel,
    createdAt = now(), estimatedMs = 0.5, stage = 'chunks', runnable, strictPriority = false,
  }) {
    if (id == null || typeof kind !== 'string' || tasks.has(id) || typeof step !== 'function' ||
        !ranks.has(priority) || !stageOrder.includes(stage) ||
        !Number.isFinite(createdAt) || !Number.isFinite(estimatedMs) || estimatedMs <= 0) {
      throw new TypeError('Invalid or duplicate frame budget task');
    }
    const task = {
      id, kind, priority, step, onCancel, createdAt, estimatedMs, stage, runnable, strictPriority,
      order: ++sequence,
      deferredFrame: -1,
      _removed: false,
      _deferred: false,
      _ageIdx: -1,
      _rankIdx: -1,
      _promoIdx: -1,
      _dispIdx: -1,
      _slot: -1,
      _isPrefetch: false,
      _heap: null,
      _promoteAt: Infinity,
    };
    tasks.set(id, task);
    heapPush(ageHeap, task, 'createdAt', '_ageIdx');
    const stageState = stageBuckets[stage];
    if (kind === 'chunk-publish') stageState.publishTasks.add(task);
    const refTime = stageState.lastTime > -Infinity ? stageState.lastTime : createdAt;
    insertIntoStageActive(task, refTime);
    return id;
  }

  function removeTaskInternal(task) {
    task._removed = true;
    tasks.delete(task.id);
    stageBuckets[task.stage].publishTasks.delete(task);
    heapRemove(ageHeap, task, 'createdAt', '_ageIdx');
    if (!task._deferred) {
      removeFromStageActive(task);
    }
  }

  function cancelTask(id, reason) {
    const task = tasks.get(id);
    if (!task) return false;
    removeTaskInternal(task);
    task.onCancel?.(reason);
    return true;
  }

  function setTaskPriority(id, priority) {
    if (!ranks.has(priority)) throw new TypeError('Invalid task priority');
    const task = tasks.get(id);
    if (!task) return false;
    if (task.priority === priority) return true;
    task.priority = priority;
    if (!task._deferred) {
      const stageState = stageBuckets[task.stage];
      removeFromStageActive(task);
      const refTime = stageState.lastTime > -Infinity ? stageState.lastTime : task.createdAt;
      insertIntoStageActive(task, refTime);
    }
    return true;
  }

  function rank(task, time) {
    if (memoryPressure && task.priority === 'dispose') return -2;
    if (task.priority === 'underfoot') return -1;
    const baseRank = ranks.get(task.priority);
    const age = Math.max(0, time - task.createdAt);
    if (task.strictPriority) {
      // Prevent far-view / background chunks from starving indefinitely during
      // continuous movement, while keeping underfoot (-1) and explicit (0) first.
      if (baseRank > 1 && age >= starvationMs) return 0.5;
      return baseRank;
    }
    return Math.max(0, baseRank - Math.floor(age / agingMs));
  }

  function isUrgent(task, time) {
    return rank(task, time) <= 0 || time - task.createdAt >= agingMs;
  }

  function isTaskEligible(task, time, skipDispose) {
    if (task.deferredFrame === frame.id) return false;
    if (skipDispose && task.priority === 'dispose') return false;
    if (enabled && ((degradation === 2 && task.priority === 'prefetch') ||
        (degradation > 0 && task.kind === 'decoration'))) return false;
    if (enabled && frame.optionalCancelled && !isUrgent(task, time)) return false;
    if (task.runnable && !task.runnable()) return false;
    return true;
  }

  function heapHasEligible(heap, time, skipDispose) {
    const items = heap.items;
    for (let i = 0; i < items.length; i++) {
      if (isTaskEligible(items[i], time, skipDispose)) return true;
    }
    return false;
  }

  function hasPendingUrgent(stage, time) {
    const stageState = stageBuckets[stage];
    syncStageAging(stageState, stage, time);
    const checkHeap = (heap, requireAged) => {
      const items = heap.items;
      for (let i = 0; i < items.length; i++) {
        const task = items[i];
        if (task.deferredFrame === frame.id) continue;
        if (requireAged && time - task.createdAt < agingMs) continue;
        if (task.runnable && !task.runnable()) continue;
        return true;
      }
      return false;
    };
    if (memoryPressure && checkHeap(stageState.disposeHeap, false)) return true;
    if (checkHeap(stageState.regular[0], false)) return true;
    if (checkHeap(stageState.regular[1], false)) return true;
    if (checkHeap(stageState.prefetch[1], false)) return true;
    // Fast O(1) exit if NO task in the scheduler has aged >= agingMs.
    if (ageHeap.length === 0 || time - ageHeap[0].createdAt < agingMs) return false;
    for (let slot = 2; slot < 7; slot++) {
      if (checkHeap(stageState.regular[slot], true)) return true;
      const pre = stageState.prefetch[slot];
      if (pre && checkHeap(pre, true)) return true;
    }
    return false;
  }

  function selectFromSingleHeap(heap, idxProp, time, deadline, forceUrgent, allowUrgentOverride, skipDispose) {
    const items = heap.items;
    if (items.length === 0) return undefined;
    if (enabled && !allowUrgentOverride && time + heap.minEst > deadline + timeToleranceMs) {
      if (!frame.indebted && heapHasEligible(heap, time, skipDispose)) {
        frame.indebted = true;
      }
      return undefined;
    }
    // O(1) fast path: check the minimum-order head without mutating the heap.
    const head = items[0];
    if (isTaskEligible(head, time, skipDispose)) {
      if (canAdmit(head, time, deadline, forceUrgent)) return head;
      frame.indebted = true;
    }
    // Slow path: pop strictly in ascending order until an admissible task is found.
    skippedA.length = 0;
    let found;
    let minEstSeen = Infinity;
    try {
      while (items.length > 0) {
        const task = heapPop(items, 'order', idxProp);
        skippedA.push(task);
        if (task.estimatedMs < minEstSeen) minEstSeen = task.estimatedMs;
        if (!isTaskEligible(task, time, skipDispose)) continue;
        if (canAdmit(task, time, deadline, forceUrgent)) {
          found = task;
          break;
        }
        frame.indebted = true;
      }
      if (!found && items.length === 0) {
        heap.minEst = minEstSeen;
      }
      return found;
    } finally {
      for (let i = 0; i < skippedA.length; i++) {
        heapPush(items, skippedA[i], 'order', idxProp);
      }
      skippedA.length = 0;
    }
  }

  function selectFromBucketPair(reg, pre, time, deadline, forceUrgent, allowUrgentOverride, skipDispose) {
    const regLen = reg.items.length;
    const preLen = pre ? pre.items.length : 0;
    if (regLen === 0 && preLen === 0) return undefined;
    if (preLen === 0) {
      return selectFromSingleHeap(reg, '_rankIdx', time, deadline, forceUrgent, allowUrgentOverride, skipDispose);
    }
    if (regLen === 0) {
      return selectFromSingleHeap(pre, '_rankIdx', time, deadline, forceUrgent, allowUrgentOverride, skipDispose);
    }
    const regPruned = enabled && !allowUrgentOverride && time + reg.minEst > deadline + timeToleranceMs;
    const prePruned = enabled && !allowUrgentOverride && time + pre.minEst > deadline + timeToleranceMs;
    if (regPruned && prePruned) {
      if (!frame.indebted && (heapHasEligible(reg, time, skipDispose) || heapHasEligible(pre, time, skipDispose))) {
        frame.indebted = true;
      }
      return undefined;
    }
    if (regPruned) {
      if (!frame.indebted && heapHasEligible(reg, time, skipDispose)) frame.indebted = true;
      return selectFromSingleHeap(pre, '_rankIdx', time, deadline, forceUrgent, allowUrgentOverride, skipDispose);
    }
    if (prePruned) {
      if (!frame.indebted && heapHasEligible(pre, time, skipDispose)) frame.indebted = true;
      return selectFromSingleHeap(reg, '_rankIdx', time, deadline, forceUrgent, allowUrgentOverride, skipDispose);
    }

    // O(1) fast path: check the overall minimum-order head across both heaps.
    const head = reg.items[0].order < pre.items[0].order ? reg.items[0] : pre.items[0];
    if (isTaskEligible(head, time, skipDispose)) {
      if (canAdmit(head, time, deadline, forceUrgent)) return head;
      frame.indebted = true;
    }

    // Slow path: merge-pop strictly in ascending task.order across both heaps.
    skippedA.length = 0;
    skippedB.length = 0;
    let found;
    let minRegEst = Infinity;
    let minPreEst = Infinity;
    try {
      while (reg.items.length > 0 || pre.items.length > 0) {
        const takeReg = pre.items.length === 0 || (reg.items.length > 0 && reg.items[0].order < pre.items[0].order);
        const task = takeReg
          ? heapPop(reg.items, 'order', '_rankIdx')
          : heapPop(pre.items, 'order', '_rankIdx');
        if (takeReg) {
          skippedA.push(task);
          if (task.estimatedMs < minRegEst) minRegEst = task.estimatedMs;
        } else {
          skippedB.push(task);
          if (task.estimatedMs < minPreEst) minPreEst = task.estimatedMs;
        }
        if (!isTaskEligible(task, time, skipDispose)) continue;
        if (canAdmit(task, time, deadline, forceUrgent)) {
          found = task;
          break;
        }
        frame.indebted = true;
      }
      if (!found) {
        if (reg.items.length === 0) reg.minEst = minRegEst;
        if (pre.items.length === 0) pre.minEst = minPreEst;
      }
      return found;
    } finally {
      for (let i = 0; i < skippedA.length; i++) heapPush(reg.items, skippedA[i], 'order', '_rankIdx');
      for (let i = 0; i < skippedB.length; i++) heapPush(pre.items, skippedB[i], 'order', '_rankIdx');
      skippedA.length = 0;
      skippedB.length = 0;
    }
  }

  function nextTask(stage, time, deadline, forceUrgent = false) {
    const stageState = stageBuckets[stage];
    syncStageAging(stageState, stage, time);

    const firstInStage = !frame.ranInStage[stage];
    if (enabled && frame.optionalCancelled && (!firstInStage || !forceUrgent)) {
      return undefined;
    }

    if (enabled && frame.commits >= maxCommitsPerFrame && !frame.indebted && stageState.publishTasks.size > 0) {
      for (const pub of stageState.publishTasks) {
        if (!pub._deferred && isTaskEligible(pub, time, false)) {
          frame.indebted = true;
          break;
        }
      }
    }

    const urgentOverrideBase = firstInStage && (time < deadline || forceUrgent);
    const anyTaskAged = ageHeap.length > 0 && time - ageHeap[0].createdAt >= agingMs;
    const pausePrefetch = enabled && degradation === 2;

    // Rank -2: dispose tasks under memory pressure.
    if (memoryPressure) {
      const disp = selectFromSingleHeap(
        stageState.disposeHeap, '_dispIdx', time, deadline, forceUrgent, urgentOverrideBase, false,
      );
      if (disp) return disp;
    }

    // Rank -1 (slot 0: underfoot) and Rank 0 (slot 1: explicit + aged-to-0).
    for (let slot = 0; slot <= 1; slot++) {
      const best = selectFromBucketPair(
        stageState.regular[slot],
        pausePrefetch ? null : stageState.prefetch[slot],
        time, deadline, forceUrgent, urgentOverrideBase, memoryPressure,
      );
      if (best) return best;
    }

    // If optional work is cancelled and no task in the scheduler has aged >= agingMs,
    // no higher-rank bucket can possibly contain an urgent task.
    if (enabled && frame.optionalCancelled && !anyTaskAged) {
      return undefined;
    }

    // Ranks 0.5, 1, 2, 3, 4 (slots 2..6).
    const higherUrgentOverride = urgentOverrideBase && anyTaskAged;
    const maxSlot = memoryPressure ? 5 : 6;
    for (let slot = 2; slot <= maxSlot; slot++) {
      const best = selectFromBucketPair(
        stageState.regular[slot],
        pausePrefetch ? null : stageState.prefetch[slot],
        time, deadline, forceUrgent, higherUrgentOverride, memoryPressure,
      );
      if (best) return best;
    }
    return undefined;
  }

  function canAdmit(task, time, deadline, forceUrgent = false) {
    if (!frame.p95.has(task.kind)) frame.p95.set(task.kind, metrics.recentP95(task.kind));
    if (!enabled) return true;
    if (task.kind === 'chunk-publish' && frame.commits >= maxCommitsPerFrame) return false;
    const urgent = isUrgent(task, time);
    if (frame.optionalCancelled) {
      return !frame.ranInStage[task.stage] && forceUrgent && urgent;
    }
    // Reserve one chance per stage per frame for urgent or promoted work.
    // After one starved frame (or when explicitly forced), admit one urgent slice
    // even if rAF arrived late or earlier stages crossed the deadline.
    if (!frame.ranInStage[task.stage] && urgent && (time < deadline || forceUrgent)) return true;
    const minEstimate = task.kind === 'chunk-publish' ? Math.max(task.estimatedMs, 1.5) : task.estimatedMs;
    return time + Math.max(frame.p95.get(task.kind), minEstimate) <= deadline + timeToleranceMs;
  }

  function recordTrace(entry) {
    if (traceLimit === 0) return;
    traces.push(entry);
    if (traces.length > traceLimit) traces.shift();
  }

  function drainBudget(stage = 'chunks', { forceUrgent = false, budgetMs = null } = {}) {
    const started = now();
    const hasBurstBudget = Number.isFinite(budgetMs) && budgetMs > 0;
    const allowStarvedUrgent = forceUrgent || (urgentStarvedFrames[stage] ?? 0) >= 1;
    if (enabled && frame.optionalCancelled && !allowStarvedUrgent) {
      if (hasPendingUrgent(stage, started)) {
        urgentStarvedFrames[stage] = (urgentStarvedFrames[stage] ?? 0) + 1;
      }
      return 0;
    }
    let deadline = hasBurstBudget ? started + budgetMs : stageDeadline(stage, started);
    if (enabled && hasBurstBudget && frame.optionalCancelled) {
      deadline = Math.min(deadline, Math.max(started, frame.deadline - limits.headroom));
    }
    observeAge(started);
    let slices = 0;
    const sliceCap = hasBurstBudget ? Math.max(maxSlicesPerDrain, 64) : maxSlicesPerDrain;
    try {
      while (slices < sliceCap) {
        const time = now();
        const allowUrgent = allowStarvedUrgent || (hasBurstBudget && !frame.ranInStage[stage] && !frame.optionalCancelled);
        if (hasBurstBudget && time >= deadline && !allowUrgent) break;
        const task = nextTask(stage, time, deadline, allowUrgent);
        if (!task) break;
        // Account for queue selection work before admitting the callback.
        const sliceStart = now();
        if (!canAdmit(task, sliceStart, deadline, allowUrgent)) {
          frame.indebted = true;
          break;
        }
        let outcome;
        const sliceKind = task.kind;
        const slicePriority = task.priority;
        const queueAgeMs = Math.max(0, sliceStart - task.createdAt);
        // Only the scheduler may grant a late upload. Keep the original deadline
        // for debt accounting and all subsequent admissions in this frame.
        const lateUpload = sliceKind === 'chunk-upload' && !frame.ranInStage[stage] &&
          allowUrgent && isUrgent(task, sliceStart) && sliceStart >= deadline;
        frame.ranInStage[stage] = (frame.ranInStage[stage] ?? 0) + 1;
        try {
          outcome = task.step({
            now, deadline: lateUpload ? sliceStart + Math.min(task.estimatedMs, 0.5) : deadline, frameId: frame.id,
            defer: () => { task.deferredFrame = frame.id; },
            setKind: kind => {
              if (task.kind !== kind) {
                const pubSet = stageBuckets[task.stage].publishTasks;
                if (task.kind === 'chunk-publish') pubSet.delete(task);
                task.kind = kind;
                if (kind === 'chunk-publish' && !task._removed) pubSet.add(task);
              }
            },
          });
          if (outcome === 'cancel') {
            if (tasks.get(task.id) === task) cancelTask(task.id);
          }
          else if (outcome === 'done' && tasks.get(task.id) === task) removeTaskInternal(task);
          else if (outcome === 'continue') {
            task.order = ++sequence;
            if (tasks.get(task.id) === task && !task._deferred) {
              if (task.deferredFrame === frame.id) {
                removeFromStageActive(task);
                task._deferred = true;
                deferredTasks.push(task);
              } else {
                if (task._heap && task._rankIdx >= 0) {
                  heapSiftDown(task._heap.items, task._rankIdx, 'order', '_rankIdx');
                }
                if (task._dispIdx >= 0) {
                  heapSiftDown(stageBuckets[task.stage].disposeHeap.items, task._dispIdx, 'order', '_dispIdx');
                }
              }
            }
          }
          else if (outcome !== 'done') throw new Error(`Invalid result from task ${String(task.id)}`);
        } catch (error) {
          if (tasks.get(task.id) === task) cancelTask(task.id, error);
          else throw error;
        } finally {
          const elapsed = Math.max(0, now() - sliceStart);
          if (sliceKind === 'chunk-publish') frame.commits++;
          if (stage === 'chunks') metrics.recordChunkSlice(sliceKind, elapsed);
          recordTrace({
            frameId: frame.id,
            stage,
            taskId: typeof task.id === 'object' && task.id !== null ? (task.id.key ?? String(task.id)) : String(task.id),
            kind: sliceKind,
            priority: slicePriority,
            durationMs: elapsed,
            queueAgeMs,
            overBudget: sliceStart + elapsed > deadline + timeToleranceMs,
          });
          // A slow slice updates this frame's admission immediately. The next
          // frame resumes using the rolling tail instead of a permanent maximum.
          frame.p95.set(sliceKind, Math.max(frame.p95.get(sliceKind), elapsed));
          slices++;
        }
      }
      return slices;
    } finally {
      const finished = now();
      if (slices > 0) urgentStarvedFrames[stage] = 0;
      else if (hasPendingUrgent(stage, finished)) {
        urgentStarvedFrames[stage] = (urgentStarvedFrames[stage] ?? 0) + 1;
      } else {
        urgentStarvedFrames[stage] = 0;
      }
      if (slices > 0 || finished > started) recordStage(stage, started, deadline);
      observeAge(finished);
    }
  }

  return {
    beginFrame, runStage, enqueueTask, cancelTask, setTaskPriority, drainBudget, metrics,
    reserveRenderMs: () => renderReservation,
    getRecentTraces: () => [...traces],
    getLongSliceTraces: (thresholdMs = 8) => traces.filter(entry => entry.durationMs >= thresholdMs),
    get frameBudgetMs() { return frameBudgetMs; },
    setMemoryPressure: high => { memoryPressure = Boolean(high); },
    get frameId() { return frame?.id; },
    get commitsThisFrame() { return frame?.commits ?? 0; },
    get optionalCancelled() { return frame?.optionalCancelled ?? false; },
    get degradation() { return degradation; },
    get pendingTasks() { return tasks.size; },
  };
}
