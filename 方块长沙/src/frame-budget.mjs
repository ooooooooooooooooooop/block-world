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
    observeAge(started);
    return frame.id;
  }

  function observeAge(time) {
    let maxAge = 0;
    for (const task of tasks.values()) maxAge = Math.max(maxAge, time - task.createdAt);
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
    tasks.set(id, { id, kind, priority, step, onCancel, createdAt, estimatedMs, stage, runnable, strictPriority, order: ++sequence });
    return id;
  }

  function cancelTask(id, reason) {
    const task = tasks.get(id);
    if (!task) return false;
    tasks.delete(id);
    task.onCancel?.(reason);
    return true;
  }

  function setTaskPriority(id, priority) {
    if (!ranks.has(priority)) throw new TypeError('Invalid task priority');
    const task = tasks.get(id);
    if (!task) return false;
    task.priority = priority;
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

  function hasPendingUrgent(stage, time) {
    for (const task of tasks.values()) {
      if (task.stage !== stage || task.deferredFrame === frame.id) continue;
      if (task.runnable && !task.runnable()) continue;
      if (isUrgent(task, time)) return true;
    }
    return false;
  }

  function nextTask(stage, time, deadline, forceUrgent = false) {
    let best;
    let bestRank;
    for (const task of tasks.values()) {
      if (task.stage !== stage || task.deferredFrame === frame.id) continue;
      if (task.runnable && !task.runnable()) continue;
      if (enabled && frame.optionalCancelled && !isUrgent(task, time)) continue;
      if (enabled && ((degradation === 2 && task.priority === 'prefetch') ||
          (degradation > 0 && task.kind === 'decoration'))) continue;
      if (!canAdmit(task, time, deadline, forceUrgent)) {
        frame.indebted = true;
        continue;
      }
      const taskRank = rank(task, time);
      if (!best || taskRank < bestRank || (taskRank === bestRank && task.order < best.order)) {
        best = task;
        bestRank = taskRank;
      }
    }
    return best;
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
        frame.ranInStage[stage] = (frame.ranInStage[stage] ?? 0) + 1;
        try {
          outcome = task.step({
            now, deadline, frameId: frame.id,
            defer: () => { task.deferredFrame = frame.id; },
            setKind: kind => { task.kind = kind; },
          });
          if (outcome === 'cancel') {
            if (tasks.get(task.id) === task) cancelTask(task.id);
          }
          else if (outcome === 'done' && tasks.get(task.id) === task) tasks.delete(task.id);
          else if (outcome === 'continue') task.order = ++sequence;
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
